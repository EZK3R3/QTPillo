"""Suite del CLI de corrida controlada NeuroCNT: modos, precedencia y salida segura."""

from __future__ import annotations

import io
import json
from contextlib import redirect_stdout
from unittest import mock

import pytest

from qtpillo_worker import neurocnt_corrida_cli as cli


def _correr(env: dict[str, str]) -> tuple[int, dict]:
    buffer = io.StringIO()
    with mock.patch.dict("os.environ", env, clear=True), redirect_stdout(buffer):
        codigo = cli.main([])
    return codigo, json.loads(buffer.getvalue())


def test_sin_opt_in_sale_3_sin_cargar_configuracion(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("NEUROCNT_CORRIDA", raising=False)
    monkeypatch.delenv("NEUROCNT_CORRIDA_FIXTURES", raising=False)
    monkeypatch.setattr(
        cli, "cargar_configuracion",
        lambda: (_ for _ in ()).throw(AssertionError("no debe cargar configuración")))
    codigo, salida = _correr({})
    assert codigo == 3
    assert salida["ok"] is False
    assert salida["resultado"] == "no_habilitado"
    assert salida["codigo"] == "neurocnt_corrida_no_habilitada"


def test_fixtures_sale_0_sin_desvios() -> None:
    codigo, salida = _correr({"NEUROCNT_CORRIDA_FIXTURES": "1"})
    assert codigo == 0
    assert salida["ok"] is True
    assert salida["desviados"] == 0
    assert salida["casos"] >= 6


def test_fixtures_sin_contenido_sensible() -> None:
    codigo, salida = _correr({"NEUROCNT_CORRIDA_FIXTURES": "1"})
    assert codigo == 0
    serializado = json.dumps(salida)
    assert cli._FRAGMENTO not in serializado
    assert "normativa.pruebas.test" not in serializado
    assert "clave" not in serializado.lower()
    assert "token" not in serializado.lower()
    assert "placa" not in serializado.lower()
    assert "prompt" not in serializado.lower()
    assert "/Users/" not in serializado


def test_fixtures_desvio_sale_2() -> None:
    original = cli._casos

    def casos_desviados() -> list[dict]:
        casos = original()
        casos[0]["esperado"] = {"accion": "imposible"}
        return casos

    with mock.patch.object(cli, "_casos", casos_desviados):
        codigo, salida = _correr({"NEUROCNT_CORRIDA_FIXTURES": "1"})
    assert codigo == 2
    assert salida["ok"] is False
    assert salida["desviados"] == 1


def test_precedencia_real_sobre_fixtures() -> None:
    codigo, salida = _correr({"NEUROCNT_CORRIDA": "1", "NEUROCNT_CORRIDA_FIXTURES": "1"})
    assert codigo == 2
    assert salida["resultado"] == "defecto_integracion"
    assert salida["codigo"] == "neurocnt_corrida_configuracion_invalida"


def test_real_con_configuracion_completa_invalida_sale_2() -> None:
    codigo, salida = _correr({
        "NEUROCNT_CORRIDA": "1",
        "QTPILLO_WORKER_ID": "w", "QTPILLO_DATABASE_URL": "postgres://x",
        "SUPABASE_URL": "https://supabase.test", "SUPABASE_SERVICE_ROLE_KEY": "k",
        "NEUROCNT_MAX_INTENTOS": "99",
    })
    assert codigo == 2
    assert salida["codigo"] == "neurocnt_corrida_configuracion_invalida"


def test_real_sin_configuracion_sale_2() -> None:
    codigo, salida = _correr({"NEUROCNT_CORRIDA": "1"})
    assert codigo == 2
    assert salida["resultado"] == "defecto_integracion"


def test_lectura_de_opt_in_por_el_cli() -> None:
    """Los opt-in `NEUROCNT_CORRIDA*` solo los lee el CLI, no la configuración."""
    from qtpillo_worker.config import cargar_configuracion_neurocnt

    config = cargar_configuracion_neurocnt({
        "NEUROCNT_CORRIDA": "1", "NEUROCNT_CORRIDA_FIXTURES": "1",
    })
    assert config.habilitado_consulta is False
    assert config.incluir_simuladas is False
    assert config.max_intentos == 3
