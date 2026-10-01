"""CA-runt-ficha-mock — generador crudo del proveedor simulado (T2).

Cubre: crudo completo (seis grupos), semilla reproducible, los siete casos,
L07 (nunca propietario/documento/histórico) y las fronteras de placa ilegible /
sin resultado / proveedor caído. Sin red, sin base, sin credenciales.

Incluye la verificación de `ConfiguracionRunt` fail-closed (T1), prerequisito
del generador.
"""

from __future__ import annotations

from datetime import datetime, timezone

import pytest

from qtpillo_worker.adaptadores.inferencia.runt_mock import (
    CASOS_RUNT,
    RuntMockError,
    generar_respuesta_cruda,
)
from qtpillo_worker.config import ConfiguracionRunt, cargar_configuracion_runt

PLACA = "AAA123"
SEMILLA = 42
AHORA = datetime(2026, 10, 1, 12, 0, 0, tzinfo=timezone.utc)

GRUPOS_CRUDOS = {
    "identificacion", "caracteristicas", "estado_registral",
    "soat", "tecnomecanica", "metadatos",
}

#: Claves que L07 prohíbe incluso en el payload crudo efímero.
CLAVES_L07 = ("propietario", "documento", "historico_propietarios")


class TestConfiguracionRunt:
    def test_default_mock_sin_env(self):
        config = cargar_configuracion_runt({})
        assert config == ConfiguracionRunt(modo="mock", semilla_default=0)

    def test_modo_desactivado(self):
        assert cargar_configuracion_runt({"RUNT_MODO": "desactivado"}).modo == "desactivado"

    def test_modo_raro_cae_a_mock_sin_lanzar(self):
        assert cargar_configuracion_runt({"RUNT_MODO": "raro"}).modo == "mock"

    def test_semilla_invalida_cae_a_cero_sin_lanzar(self):
        assert cargar_configuracion_runt({"RUNT_SEMILLA": "abc"}).semilla_default == 0

    def test_semilla_valida(self):
        assert cargar_configuracion_runt({"RUNT_SEMILLA": "42"}).semilla_default == 42

    def test_repr_sin_credenciales(self):
        # El modo mock no lee `PLACAPI_KEY`; el repr no debe exponer nada.
        assert "PLACAPI_KEY" not in repr(cargar_configuracion_runt({"PLACAPI_KEY": "secreta"}))


class TestGeneradorReproducible:
    def test_misma_semilla_mismo_crudo(self):
        a = generar_respuesta_cruda(PLACA, SEMILLA, "coincidencia", ahora=AHORA)
        b = generar_respuesta_cruda(PLACA, SEMILLA, "coincidencia", ahora=AHORA)
        assert a == b

    def test_otra_semilla_misma_forma(self):
        a = generar_respuesta_cruda(PLACA, SEMILLA, "coincidencia", ahora=AHORA)
        b = generar_respuesta_cruda(PLACA, SEMILLA + 1, "coincidencia", ahora=AHORA)
        assert set(a) == set(b)
        assert set(a["caracteristicas"]) == set(b["caracteristicas"])

    def test_crudo_completo_tiene_seis_grupos(self):
        crudo = generar_respuesta_cruda(PLACA, SEMILLA, "coincidencia", ahora=AHORA)
        assert set(crudo) == GRUPOS_CRUDOS
        assert len(crudo["soat"]) == 1
        assert len(crudo["tecnomecanica"]) == 1
        assert crudo["metadatos"]["fuente"] == "mock"
        assert set(crudo["identificacion"]) >= {"placa", "noVin", "noMotor", "noChasis"}

    def test_crudo_nunca_trae_l07(self):
        for caso in CASOS_RUNT:
            if caso == "proveedor_caido":
                continue
            crudo = generar_respuesta_cruda(PLACA, SEMILLA, caso, ahora=AHORA)
            serializado = repr(crudo)
            for clave in CLAVES_L07:
                assert clave not in serializado, f"{caso}: {clave} no debe existir"

    @pytest.mark.parametrize("caso", CASOS_RUNT)
    def test_siete_casos(self, caso):
        if caso == "proveedor_caido":
            with pytest.raises(RuntMockError) as excinfo:
                generar_respuesta_cruda(PLACA, SEMILLA, caso, ahora=AHORA)
            assert excinfo.value.causa == "proveedor_simulado_caido"
            assert excinfo.value.reintentable is False
            return
        if caso == "placa_no_encontrada":
            crudo = generar_respuesta_cruda(PLACA, SEMILLA, caso, ahora=AHORA)
            assert crudo == {"sin_resultado": True, "placa": PLACA}
            return
        crudo = generar_respuesta_cruda(PLACA, SEMILLA, caso, ahora=AHORA)
        assert set(crudo) == GRUPOS_CRUDOS
        assert crudo["identificacion"]["placa"] == PLACA


class TestFronteras:
    def test_placa_ilegible_no_consulta(self):
        with pytest.raises(ValueError, match="placa_no_legible"):
            generar_respuesta_cruda("XX", SEMILLA, "coincidencia", ahora=AHORA)

    def test_caso_desconocido(self):
        with pytest.raises(ValueError, match="caso_no_admitido"):
            generar_respuesta_cruda(PLACA, SEMILLA, "inexistente", ahora=AHORA)

    def test_placa_no_encontrada_distinguible_de_exito(self):
        sin_resultado = generar_respuesta_cruda(PLACA, SEMILLA, "placa_no_encontrada", ahora=AHORA)
        exito = generar_respuesta_cruda(PLACA, SEMILLA, "coincidencia", ahora=AHORA)
        assert sin_resultado.get("sin_resultado") is True
        assert "sin_resultado" not in exito


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-q"]))
