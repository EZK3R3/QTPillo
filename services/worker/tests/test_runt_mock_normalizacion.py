"""CA-runt-ficha-mock — normalizador minimizado L07 (T3).

Verifica que la ficha persistible sale SOLO con la lista blanca de
`runt_snapshot.v1` (+ color/marca registrales), que VIN/serie/motor/chasis/
pólizas/CDA/modo no cruzan la frontera y que L07 elimina propietario/documento/
histórico aunque el crudo los trajera. Preserva ausencia y antigüedad. Valida
contra el schema canónico con `jsonschema`. Sin red ni base.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import jsonschema
import pytest

from qtpillo_worker.adaptadores.inferencia.runt_mock import (
    CASOS_RUNT,
    CLAVES_RUNT_SNAPSHOT,
    generar_respuesta_cruda,
    normalizar_ficha,
)

PLACA = "AAA123"
SEMILLA = 42
RUTA_SCHEMA = (
    Path(__file__).resolve().parents[3]
    / "packages" / "contracts" / "schemas" / "runt_snapshot.v1.json"
)

#: Identificadores y números que solo pueden vivir en el crudo efímero.
CLAVES_EFIMERAS = (
    "vin", "noVin", "serie", "noMotor", "noChasis", "cilindraje",
    "numeroPoliza", "numeroCertificado", "entidad", "cda", "mode",
)


@pytest.fixture(scope="module")
def schema() -> dict:
    return json.loads(RUTA_SCHEMA.read_text(encoding="utf-8"))


def _crudo(caso: str, semilla: int = SEMILLA) -> dict:
    return generar_respuesta_cruda(
        PLACA, semilla, caso, ahora=datetime.now(timezone.utc),
    )


class TestWhitelistMinimizada:
    def test_ficha_solo_tiene_whitelist(self, schema):
        ficha = normalizar_ficha(_crudo("coincidencia"), caso="coincidencia")
        assert set(ficha["runt_snapshot"]) == set(CLAVES_RUNT_SNAPSHOT)
        jsonschema.validate(ficha["runt_snapshot"], schema)
        assert ficha["runt_fuente"] == "mock"
        # color y marca viven en la ficha, fuera del snapshot.
        assert ficha["color"] is not None
        assert ficha["marca"] is not None
        assert ficha["color"] not in ficha["runt_snapshot"].values()

    def test_identificadores_efimeros_no_cruzan(self):
        ficha = normalizar_ficha(_crudo("coincidencia"), caso="coincidencia")
        serializado = json.dumps(ficha, ensure_ascii=False, default=str)
        for clave in CLAVES_EFIMERAS:
            assert clave not in serializado, f"{clave} no debe estar en la ficha"

    def test_estado_registral_no_entra_al_snapshot(self):
        crudo = _crudo("coincidencia")
        ficha = normalizar_ficha(crudo, caso="coincidencia")
        assert "estado_registral" not in ficha["runt_snapshot"]
        # Pero sí se conserva para las métricas/retorno (nunca en la columna).
        assert isinstance(ficha["_etapa"]["estado_registral"], dict)

    def test_clave_extra_del_crudo_no_contamina_snapshot(self, schema):
        crudo = _crudo("coincidencia")
        crudo["extra_desconocido"] = "x"
        ficha = normalizar_ficha(crudo, caso="coincidencia")
        assert set(ficha["runt_snapshot"]) == set(CLAVES_RUNT_SNAPSHOT)
        jsonschema.validate(ficha["runt_snapshot"], schema)


class TestL07:
    def test_propietario_documento_historico_se_descartan(self, schema):
        crudo = _crudo("coincidencia")
        crudo["propietario"] = {"nombre": "Fulano", "documento": "123"}
        crudo["documento"] = "123"
        crudo["historico_propietarios"] = [{"nombre": "Fulano"}]
        ficha = normalizar_ficha(crudo, caso="coincidencia")
        assert ficha["_etapa"]["l07_filtrado"] is True
        serializado = json.dumps(ficha, ensure_ascii=False, default=str)
        for clave in ("propietario", "documento", "historico_propietarios"):
            assert clave not in serializado
        jsonschema.validate(ficha["runt_snapshot"], schema)

    def test_generador_limpio_no_marca_l07(self):
        ficha = normalizar_ficha(_crudo("coincidencia"), caso="coincidencia")
        assert ficha["_etapa"]["l07_filtrado"] is False


class TestVariantesPreservadas:
    def test_atributo_ausente_preserva_nulls(self):
        ficha = normalizar_ficha(_crudo("atributo_ausente"), caso="atributo_ausente")
        assert ficha["color"] is None
        assert ficha["runt_snapshot"]["soat_vigente"] is None
        assert ficha["runt_snapshot"]["soat_vence"] is None

    def test_ficha_antigua_preserva_antiguedad(self):
        ficha = normalizar_ficha(_crudo("ficha_antigua"), caso="ficha_antigua")
        assert ficha["_etapa"]["antiguedad_dias"] == pytest.approx(400, abs=1)

    def test_sin_resultado_devuelve_snapshot_nulo(self):
        ficha = normalizar_ficha(_crudo("placa_no_encontrada"), caso="placa_no_encontrada")
        assert ficha["runt_snapshot"] is None
        assert ficha["runt_fuente"] is None
        assert ficha["_etapa"]["resultado"] == "placa_sin_resultado"


@pytest.mark.parametrize("caso", [c for c in CASOS_RUNT if c != "proveedor_caido"])
def test_cada_caso_normaliza_sin_violar_schema(caso, schema):
    ficha = normalizar_ficha(_crudo(caso), caso=caso)
    if ficha["runt_snapshot"] is not None:
        jsonschema.validate(ficha["runt_snapshot"], schema)


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-q"]))
