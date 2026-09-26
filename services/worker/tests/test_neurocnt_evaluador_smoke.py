"""Pruebas del smoke del evaluador; el caso live está marcado y excluido del gate."""

from __future__ import annotations

import io
import json
import os
from contextlib import redirect_stdout
from unittest import mock

import httpx
import pytest

from qtpillo_worker import neurocnt_evaluador_smoke_cli as cli


def _correr(env: dict[str, str]) -> tuple[int, dict]:
    buffer = io.StringIO()
    with mock.patch.dict("os.environ", env, clear=True), redirect_stdout(buffer):
        codigo = cli.main([])
    return codigo, json.loads(buffer.getvalue())


def test_sin_opt_in_sale_3_sin_cargar_configuracion(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    monkeypatch.delenv("NEUROCNT_EVALUADOR_SMOKE", raising=False)
    monkeypatch.delenv("NEUROCNT_EVALUADOR_SMOKE_LIVE", raising=False)
    monkeypatch.setattr(cli, "cargar_configuracion_neurocnt_evaluador", lambda: (_ for _ in ()).throw(AssertionError("no debe cargar")))
    assert cli.main() == 3
    salida = json.loads(capsys.readouterr().out)
    assert salida["ok"] is False
    assert salida["codigo"] == "neurocnt_evaluador_smoke_no_habilitado"
    assert "key" not in json.dumps(salida).lower()


def test_offline_con_opt_in_sale_0_y_sin_contenido_crudo() -> None:
    codigo, salida = _correr({"NEUROCNT_EVALUADOR_SMOKE": "1"})
    assert codigo == 0
    assert salida["ok"] is True
    assert salida["desviados"] == 0
    assert salida["casos"] >= 8
    serializado = json.dumps(salida)
    assert "clave-smoke" not in serializado
    assert "litellm.quipux.com" not in serializado
    assert cli._FRAGMENTO not in serializado
    assert cli._FRAGMENTO_INSTRUCCION not in serializado


def test_desvio_sale_2() -> None:
    original = cli._casos

    def casos_desviados() -> list[dict]:
        casos = original()
        casos[0]["esperado"] = {"estado": "imposible"}
        return casos

    with mock.patch.object(cli, "_casos", casos_desviados):
        codigo, salida = _correr({"NEUROCNT_EVALUADOR_SMOKE": "1"})
    assert codigo == 2
    assert salida["ok"] is False
    assert salida["desviados"] == 1


def test_precedencia_live_sobre_smoke() -> None:
    codigo, salida = _correr({"NEUROCNT_EVALUADOR_SMOKE": "1", "NEUROCNT_EVALUADOR_SMOKE_LIVE": "1"})
    assert codigo == 2
    assert salida["codigo"] == "neurocnt_evaluador_configuracion_invalida"
    assert salida["etapa"] == "configuracion"


def test_live_configuracion_incompleta_sale_2() -> None:
    codigo, salida = _correr({"NEUROCNT_EVALUADOR_SMOKE_LIVE": "1"})
    assert codigo == 2
    assert salida["codigo"] == "neurocnt_evaluador_configuracion_invalida"
    assert salida["reintentable"] is False


def _env_live() -> dict[str, str]:
    return {
        "NEUROCNT_EVALUADOR_SMOKE_LIVE": "1",
        "NEUROCNT_EVALUADOR_HABILITADO": "1",
        "NEUROCNT_EVALUADOR_BASE_URL": "https://litellm.quipux.com/v1",
        "NEUROCNT_EVALUADOR_MODELO_ID": cli._MODELO_SMOKE,
        "INNTI_DEV_API_KEY": "clave-smoke",
        "QTPILLO_ENTORNO": "desarrollo",
    }


def test_live_rechazo_del_nucleo_sale_2_con_codigo_y_etapa_propios(monkeypatch: pytest.MonkeyPatch) -> None:
    transporte = httpx.MockTransport(lambda _r: cli._respuesta(cli._resultado("datos_insuficientes", [])))
    original = cli.NeuroCNTEvaluadorInntiDev
    monkeypatch.setattr(cli, "NeuroCNTEvaluadorInntiDev", lambda **kwargs: original(transporte=transporte, **kwargs))
    codigo, salida = _correr(_env_live())
    assert codigo == 2
    assert salida["ok"] is False
    assert salida["resultado"] == "defecto_integracion"
    assert salida["codigo"] == "neurocnt_evaluador_evaluacion_invalida"
    assert salida["etapa"] == "validacion_nucleo"
    assert salida["reintentable"] is False
    assert any("datos_insuficientes_sin_insuficiencia_relevante" in motivo for motivo in salida["motivos"])
    serializado = json.dumps(salida)
    assert "clave-smoke" not in serializado
    assert "litellm.quipux.com" not in serializado
    assert cli._FRAGMENTO not in serializado


def test_live_exitoso_sale_0(monkeypatch: pytest.MonkeyPatch) -> None:
    transporte = httpx.MockTransport(lambda _r: cli._respuesta(cli._resultado("con_candidatas", [cli._candidata()])))
    original = cli.NeuroCNTEvaluadorInntiDev
    monkeypatch.setattr(cli, "NeuroCNTEvaluadorInntiDev", lambda **kwargs: original(transporte=transporte, **kwargs))
    codigo, salida = _correr(_env_live())
    assert codigo == 0
    assert salida["ok"] is True
    assert salida["resultado"] == "valido"
    assert salida["schema_version"] == "neurocnt_resultado_normativo.v1"
    assert salida["candidatas"] == 1
    assert salida["trace_id"]


@pytest.mark.integracion
def test_live_smoke_opt_in(capsys: pytest.CaptureFixture[str]) -> None:
    """Se ejecuta solo con credenciales y gate live provistos por el operador."""
    if os.environ.get("NEUROCNT_EVALUADOR_SMOKE_LIVE") != "1":
        pytest.skip("NEUROCNT_EVALUADOR_SMOKE_LIVE=1 no fue solicitado")
    required = ("NEUROCNT_EVALUADOR_HABILITADO", "NEUROCNT_EVALUADOR_BASE_URL", "NEUROCNT_EVALUADOR_MODELO_ID", "INNTI_DEV_API_KEY")
    if any(not os.environ.get(nombre) for nombre in required):
        pytest.skip("faltan variables autorizadas del proveedor innti-dev")

    codigo = cli.main()
    salida = json.loads(capsys.readouterr().out)
    assert codigo in (0, 4), "una configuración o respuesta incompatible bloquea el smoke"
    if codigo == 0:
        assert salida["ok"] is True
        assert salida["schema_version"] == "neurocnt_resultado_normativo.v1"
    else:
        assert salida["reintentable"] is True
