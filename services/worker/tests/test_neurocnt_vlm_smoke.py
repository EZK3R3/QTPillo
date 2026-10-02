"""Pruebas del CLI smoke; el caso live está marcado y excluido del gate."""

from __future__ import annotations

import json
import os

import httpx
import pytest

from qtpillo_worker import neurocnt_vlm_smoke_cli as cli


def _config_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("NEUROCNT_VLM_SMOKE_LIVE", "1")
    monkeypatch.setenv("NEUROCNT_VLM_HABILITADO", "1")
    monkeypatch.setenv("NEUROCNT_VLM_BASE_URL", "https://litellm.quipux.com/v1")
    monkeypatch.setenv("NEUROCNT_VLM_MODELO_ID", "11111111-1111-4111-8111-111111111111")
    monkeypatch.setenv("INNTI_DEV_API_KEY", "smoke-test-key")
    monkeypatch.setenv("NEUROCNT_VLM_SMOKE_PROMPT_VERSION", "neurocnt-percepcion.v3")
    monkeypatch.delenv("QTPILLO_DATABASE_URL", raising=False)


def _respuesta() -> httpx.Response:
    return httpx.Response(200, json={"choices": [{"message": {"content": '{"schema_version":"neurocnt_hechos_visuales.v1","hechos":[]}'}}]})


def test_sin_opt_in_sale_3_sin_cargar_configuracion(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    monkeypatch.delenv("NEUROCNT_VLM_SMOKE_LIVE", raising=False)
    monkeypatch.setattr(cli, "cargar_configuracion_neurocnt_vlm", lambda: (_ for _ in ()).throw(AssertionError("no debe cargar")))
    assert cli.main() == 3
    salida = json.loads(capsys.readouterr().out)
    assert salida["ok"] is False
    assert "key" not in json.dumps(salida).lower()


def test_smoke_mock_exitoso_sale_0(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    _config_env(monkeypatch)
    transporte = httpx.MockTransport(lambda _request: _respuesta())
    original = cli.NeuroCNTVLMInntiDev
    monkeypatch.setattr(cli, "NeuroCNTVLMInntiDev", lambda **kwargs: original(transporte=transporte, **kwargs))
    assert cli.main() == 0
    salida = json.loads(capsys.readouterr().out)
    assert salida["ok"] is True
    assert salida["hechos"] == 0
    assert "data:" not in json.dumps(salida)
    assert "smoke-test-key" not in json.dumps(salida)


def test_smoke_externo_agotado_sale_4(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    _config_env(monkeypatch)
    transporte = httpx.MockTransport(lambda _request: httpx.Response(503))
    original = cli.NeuroCNTVLMInntiDev
    monkeypatch.setattr(cli, "NeuroCNTVLMInntiDev", lambda **kwargs: original(transporte=transporte, **kwargs))
    assert cli.main() == 4
    salida = json.loads(capsys.readouterr().out)
    assert salida["codigo"] == "neurocnt_vlm_no_disponible"
    assert salida["reintentable"] is True


def _respuesta_hecho_ajeno() -> httpx.Response:
    hecho = {
        "clave": "conductor.casco", "catalogo_version": 1, "valor": "presente", "indeterminado": False, "confianza": 0.9,
        "soportes": [{"evidencia_id": "99999999-9999-4999-8999-999999999999", "bbox": [0.1, 0.1, 0.2, 0.2], "descripcion": "casco visible"}],
    }
    contenido = json.dumps({"schema_version": "neurocnt_hechos_visuales.v1", "hechos": [hecho]})
    return httpx.Response(200, json={"choices": [{"message": {"content": contenido}}]})


def test_rechazo_del_nucleo_sale_2_con_codigo_y_etapa_propios(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    _config_env(monkeypatch)
    transporte = httpx.MockTransport(lambda _request: _respuesta_hecho_ajeno())
    original = cli.NeuroCNTVLMInntiDev
    monkeypatch.setattr(cli, "NeuroCNTVLMInntiDev", lambda **kwargs: original(transporte=transporte, **kwargs))
    assert cli.main() == 2
    salida = json.loads(capsys.readouterr().out)
    assert salida["ok"] is False
    assert salida["resultado"] == "defecto_integracion"
    assert salida["codigo"] == "neurocnt_vlm_hechos_invalidos"
    assert salida["etapa"] == "validacion_nucleo"
    assert salida["reintentable"] is False
    assert salida["intentos"] == 1
    assert salida["trace_id"]
    assert any("evidencia_ajena" in motivo for motivo in salida["motivos"])
    texto = json.dumps(salida)
    assert "casco visible" not in texto
    assert "data:" not in texto
    assert "smoke-test-key" not in texto
    assert "litellm.quipux.com" not in texto


def test_salida_invalida_sale_2_con_motivos_sin_texto(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    _config_env(monkeypatch)
    transporte = httpx.MockTransport(lambda _request: httpx.Response(200, json={
        "choices": [{"finish_reason": "stop", "message": {"content": "No puedo describir la imagen."}}]}))
    original = cli.NeuroCNTVLMInntiDev
    monkeypatch.setattr(cli, "NeuroCNTVLMInntiDev", lambda **kwargs: original(transporte=transporte, **kwargs))
    assert cli.main() == 2
    salida = json.loads(capsys.readouterr().out)
    assert salida["codigo"] == "neurocnt_vlm_salida_invalida"
    assert salida["motivos"] == ["contenido_no_json"]
    assert "No puedo" not in json.dumps(salida)


def test_catalogo_del_smoke_es_el_de_la_base() -> None:
    """Con `personas.cantidad` múltiple el smoke no detectaría la cardinalidad que exige producción."""
    assert {entrada["cardinalidad"] for entrada in cli._catalogo()} == {"unico"}


def test_sin_version_fijada_ni_base_falla_cerrado_sin_abrir_red(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    _config_env(monkeypatch)
    monkeypatch.delenv("NEUROCNT_VLM_SMOKE_PROMPT_VERSION")
    llamadas: list[httpx.Request] = []
    transporte = httpx.MockTransport(lambda request: llamadas.append(request) or _respuesta())
    original = cli.NeuroCNTVLMInntiDev
    monkeypatch.setattr(cli, "NeuroCNTVLMInntiDev", lambda **kwargs: original(transporte=transporte, **kwargs))
    assert cli.main() == 2
    assert json.loads(capsys.readouterr().out)["codigo"] == "neurocnt_vlm_configuracion_invalida"
    assert llamadas == []


def test_usa_la_version_de_la_identidad_publicada(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    """Con la base, el smoke prueba el prompt que corre producción (hoy v2 hasta el lote 146)."""
    _config_env(monkeypatch)
    monkeypatch.delenv("NEUROCNT_VLM_SMOKE_PROMPT_VERSION")
    monkeypatch.setenv("QTPILLO_DATABASE_URL", "postgresql://solo-lectura.invalid/db")
    monkeypatch.setattr(cli, "_leer_identidad", lambda _url: {
        "id": "11111111-1111-4111-8111-111111111111", "tipo": "vlm", "activo": True,
        "prompt_version": "neurocnt-percepcion.v2"})
    from qtpillo_worker.adaptadores.inferencia.neurocnt_vlm import PROMPTS_VISUALES

    enviados: list[httpx.Request] = []
    transporte = httpx.MockTransport(lambda request: enviados.append(request) or _respuesta())
    original = cli.NeuroCNTVLMInntiDev
    monkeypatch.setattr(cli, "NeuroCNTVLMInntiDev", lambda **kwargs: original(transporte=transporte, **kwargs))
    assert cli.main() == 0
    salida = json.loads(capsys.readouterr().out)
    assert (salida["prompt_version"], salida["origen_prompt"]) == ("neurocnt-percepcion.v2", "modelos_ia")
    assert json.loads(enviados[0].content)["messages"][0]["content"] == PROMPTS_VISUALES["neurocnt-percepcion.v2"]


def test_identidad_publicada_de_otro_modelo_falla_cerrado(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    _config_env(monkeypatch)
    monkeypatch.delenv("NEUROCNT_VLM_SMOKE_PROMPT_VERSION")
    monkeypatch.setenv("QTPILLO_DATABASE_URL", "postgresql://solo-lectura.invalid/db")
    monkeypatch.setattr(cli, "_leer_identidad", lambda _url: {
        "id": "99999999-9999-4999-8999-999999999999", "tipo": "vlm", "activo": True,
        "prompt_version": "neurocnt-percepcion.v3"})
    assert cli.main() == 2
    assert json.loads(capsys.readouterr().out)["codigo"] == "neurocnt_vlm_configuracion_invalida"


@pytest.mark.integracion
def test_live_smoke_opt_in(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    """Se ejecuta solo con credenciales y gate live provistos por el operador."""
    if os.environ.get("NEUROCNT_VLM_SMOKE_LIVE") != "1":
        pytest.skip("NEUROCNT_VLM_SMOKE_LIVE=1 no fue solicitado")
    required = ("NEUROCNT_VLM_HABILITADO", "NEUROCNT_VLM_BASE_URL", "NEUROCNT_VLM_MODELO_ID", "INNTI_DEV_API_KEY")
    if any(not os.environ.get(nombre) for nombre in required):
        pytest.skip("faltan variables autorizadas del proveedor innti-dev")

    codigo = cli.main()
    salida = json.loads(capsys.readouterr().out)
    assert codigo in (0, 4), "una configuración o respuesta incompatible bloquea el smoke"
    if codigo == 0:
        assert salida["ok"] is True
        assert salida["schema_version"] == "neurocnt_hechos_visuales.v1"
    else:
        assert salida["reintentable"] is True
