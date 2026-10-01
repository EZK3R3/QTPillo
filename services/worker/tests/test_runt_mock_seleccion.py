"""CA-runt-activacion-produccion — selección automática reproducible (T1).

Cubre la función pura ``seleccionar_caso_runt``: reproducibilidad por
placa+semilla, estabilidad de la respuesta generada, que el sorteo solo devuelva
los cinco casos de éxito, que los casos de fallo queden fuera del sorteo y que
L07 siga intacto en el crudo y en la ficha. Sin red, sin base, sin credenciales.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone

import pytest

from qtpillo_worker.adaptadores.inferencia.runt_mock import (
    CASOS_RUNT,
    CASO_DEFAULT,
    POOL_AUTO_RUNT,
    RuntMockError,
    generar_respuesta_cruda,
    normalizar_ficha,
    seleccionar_caso_runt,
)

PLACA = "AAA123"
SEMILLA = 42
AHORA = datetime(2026, 10, 1, 12, 0, 0, tzinfo=timezone.utc)

#: Claves que L07 prohíbe incluso en el payload crudo efímero.
CLAVES_L07_PROHIBIDAS = ("propietario", "documento", "historial", "historico")

LETRAS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
DIGITOS = "0123456789"


def _placa(i: int) -> str:
    """Placa sintética válida ``^[A-Z]{3}[0-9]{2}[0-9A-Z]$`` (nunca una real)."""
    return (
        LETRAS[i % 26]
        + LETRAS[(i // 26) % 26]
        + LETRAS[(i // 676) % 26]
        + DIGITOS[(i // 10) % 10]
        + DIGITOS[i % 10]
        + LETRAS[(i * 7) % 26]
    )


class TestReproducibilidad:
    def test_misma_placa_y_semilla_mismo_caso_50_veces(self):
        casos = {seleccionar_caso_runt(PLACA, SEMILLA) for _ in range(50)}
        assert len(casos) == 1

    def test_indice_estable_entre_placas(self):
        # El caso elegido depende de (placa, semilla): cambia la placa, puede
        # cambiar el caso, pero para una placa fija es siempre el mismo.
        esperado = seleccionar_caso_runt(PLACA, SEMILLA)
        for _ in range(20):
            assert seleccionar_caso_runt(PLACA, SEMILLA) == esperado

    def test_respuesta_estable_con_ahora_fijo(self):
        caso = seleccionar_caso_runt(PLACA, SEMILLA)
        a = generar_respuesta_cruda(PLACA, SEMILLA, caso, ahora=AHORA)
        b = generar_respuesta_cruda(PLACA, SEMILLA, caso, ahora=AHORA)
        assert a == b


class TestPool:
    def test_200_placas_solo_devuelven_el_pool(self):
        for i in range(200):
            for semilla in (0, 1, 2, 7):
                caso = seleccionar_caso_runt(_placa(i), semilla)
                assert caso in POOL_AUTO_RUNT, f"{_placa(i)}/{semilla} → {caso}"

    def test_el_pool_no_contiene_casos_de_fallo(self):
        assert "placa_no_encontrada" not in POOL_AUTO_RUNT
        assert "proveedor_caido" not in POOL_AUTO_RUNT
        assert set(POOL_AUTO_RUNT) == set(CASOS_RUNT) - {
            "placa_no_encontrada", "proveedor_caido",
        }

    def test_los_cinco_casos_aparecen(self):
        vistos = {
            seleccionar_caso_runt(_placa(i), semilla)
            for i in range(50)
            for semilla in range(8)
        }
        assert vistos == set(POOL_AUTO_RUNT)
        assert len(POOL_AUTO_RUNT) == 5

    def test_pool_en_orden_fijo(self):
        assert POOL_AUTO_RUNT == (
            "coincidencia",
            "color_discrepante",
            "clase_discrepante",
            "atributo_ausente",
            "ficha_antigua",
        )


class TestExplicitoIntacto:
    def test_placa_no_encontrada_sin_resultado(self):
        crudo = generar_respuesta_cruda(
            PLACA, SEMILLA, "placa_no_encontrada", ahora=AHORA,
        )
        assert crudo.get("sin_resultado") is True
        ficha = normalizar_ficha(crudo, caso="placa_no_encontrada")
        assert ficha["runt_snapshot"] is None

    def test_proveedor_caido_levanta_error(self):
        with pytest.raises(RuntMockError) as excinfo:
            generar_respuesta_cruda(PLACA, SEMILLA, "proveedor_caido", ahora=AHORA)
        assert excinfo.value.causa == "proveedor_simulado_caido"

    def test_caso_default_es_explicito_valido(self):
        assert CASO_DEFAULT == "coincidencia"
        # `coincidencia` es un caso explícito válido; NO es el sentinel de auto.
        crudo = generar_respuesta_cruda(PLACA, SEMILLA, CASO_DEFAULT, ahora=AHORA)
        assert crudo["metadatos"]["fuente"] == "mock"


class TestFronteraYCerteza:
    def test_placa_ilegible_no_sortea(self):
        for ilegible in ("XX", "", "AAA12", 123, None, "AAA-123!"):
            with pytest.raises(ValueError, match="placa_no_legible"):
                seleccionar_caso_runt(ilegible, SEMILLA)

    def test_l07_ausente_en_crudo_y_ficha(self):
        for caso in POOL_AUTO_RUNT:
            crudo = generar_respuesta_cruda(PLACA, SEMILLA, caso, ahora=AHORA)
            ficha = normalizar_ficha(crudo, caso=caso)
            crudo_txt = repr(crudo)
            ficha_txt = json.dumps(ficha, default=str)
            for clave in CLAVES_L07_PROHIBIDAS:
                assert clave not in crudo_txt, f"{caso}: {clave} en crudo"
                assert clave not in ficha_txt, f"{caso}: {clave} en ficha"


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-q"]))
