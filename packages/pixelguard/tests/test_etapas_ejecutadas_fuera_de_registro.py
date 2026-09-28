"""CA-estado-etapas-analisis: reconciliación de etapas ejecutadas fuera de registro.

Una comprobación `omitida/desactivada_por_configuracion` que dejó evidencia
verificable —señal `evaluada`, artefacto `redactada`/`miniatura` o el agregado
`score`— se re-emite `ok` con `metricas.via_ejecucion` como detalle interno.
Sin evidencia sigue `omitida`; `fallido` y la compuerta `sin_sospecha_previa`
nunca se voltean. Regla general por TIPO de evidencia, no por etapa.

Sin red, sin base y sin migraciones: solo el helper puro y `componer_corrida`.
"""

from __future__ import annotations

import os
import sys
from types import SimpleNamespace

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "..", "services", "worker", "src"))

from qtpillo_pixelguard.contratos import (  # noqa: E402
    ProductorDeclaracion,
    ProductorEjecutor,
)
from qtpillo_pixelguard.perfil import cargar_perfil  # noqa: E402
from qtpillo_pixelguard.pipeline import (  # noqa: E402
    componer_corrida,
    construir_registro_etapa,
    reconciliar_etapas_ejecutadas_fuera_de_registro,
)

from test_frontera_contractual import (  # noqa: E402
    EV1,
    PERFIL_ID,
    mediciones_evidencia,
    perfil_valido,
)

M1 = "55555555-5555-4555-8555-555555555555"


def _medicion(clave: str, estado: str = "evaluada") -> dict:
    return {
        "clave": clave, "familia": "calidad", "estado": estado,
        "motivo_omision": None, "valor": None, "valor_bool": None,
        "confianza": 0.9, "modelo_id": None, "explicacion": "x", "detalle": {},
    }


def _omitida(etapa: str, orden: int, motivo: str = "desactivada_por_configuracion") -> dict:
    return construir_registro_etapa(
        etapa, orden, "omitida",
        iniciado_en="2026-09-28T10:00:00+00:00",
        finalizado_en="2026-09-28T10:00:01+00:00",
        motivo_omision=motivo,
    )


def _por_etapa(etapas: list[dict]) -> dict[str, dict]:
    return {registro["etapa"]: registro for registro in etapas}


class TestEvidenciaPorSenal:
    def test_senal_evaluada_voltea_integridad(self):
        etapas = [_omitida("integridad", 1), _omitida("deteccion", 2)]
        mediciones = {EV1: [_medicion("hash_coincide")]}
        salida = reconciliar_etapas_ejecutadas_fuera_de_registro(etapas, mediciones, [])
        integridad = _por_etapa(salida)["integridad"]
        assert integridad["estado"] == "ok"
        assert integridad["motivo_omision"] is None
        assert integridad["error"] is None
        assert integridad["metricas"]["via_ejecucion"] == "deterministica_previa"
        # Sin evidencia, la otra etapa sigue omitida con su motivo.
        deteccion = _por_etapa(salida)["deteccion"]
        assert deteccion["estado"] == "omitida"
        assert deteccion["motivo_omision"] == "desactivada_por_configuracion"

    def test_senal_exif_voltea_exif_gps(self):
        etapas = [_omitida("exif_gps", 2)]
        mediciones = {EV1: [_medicion("exif_consistente")]}
        salida = reconciliar_etapas_ejecutadas_fuera_de_registro(etapas, mediciones, [])
        assert _por_etapa(salida)["exif_gps"]["estado"] == "ok"

    def test_senal_shadow_no_es_evidencia(self):
        etapas = [_omitida("integridad", 1)]
        mediciones = {EV1: [_medicion("hash_coincide", estado="shadow")]}
        salida = reconciliar_etapas_ejecutadas_fuera_de_registro(etapas, mediciones, [])
        assert _por_etapa(salida)["integridad"]["estado"] == "omitida"

    def test_clave_desconocida_no_voltea_ninguna_etapa(self):
        etapas = [_omitida("runt", 11), _omitida("deteccion", 9)]
        mediciones = {EV1: [_medicion("senal_futura_desconocida")]}
        salida = reconciliar_etapas_ejecutadas_fuera_de_registro(etapas, mediciones, [])
        assert all(r["estado"] == "omitida" for r in salida)

    def test_perfil_extiende_mapa_dinamico(self):
        etapa = SimpleNamespace(senales_esperadas=("senal_declarada_futura",))
        perfil = SimpleNamespace(productores_por_etapa={"runt": (etapa,)})
        etapas = [_omitida("runt", 11)]
        mediciones = {EV1: [_medicion("senal_declarada_futura")]}
        salida = reconciliar_etapas_ejecutadas_fuera_de_registro(
            etapas, mediciones, [], perfil=perfil
        )
        assert _por_etapa(salida)["runt"]["estado"] == "ok"


class TestEvidenciaPorArtefacto:
    def test_artefacto_redactada_voltea_redaccion(self):
        etapas = [_omitida("redaccion", 8), _omitida("miniatura", 15)]
        salida = reconciliar_etapas_ejecutadas_fuera_de_registro(
            etapas, {}, [{"tipo": "redactada", "ruta_storage": "x"}]
        )
        por_etapa = _por_etapa(salida)
        assert por_etapa["redaccion"]["estado"] == "ok"
        assert por_etapa["redaccion"]["metricas"]["via_ejecucion"] == "orquestacion_redaccion"
        assert por_etapa["miniatura"]["estado"] == "omitida"

    def test_artefacto_miniatura_voltea_miniatura(self):
        etapas = [_omitida("miniatura", 15)]
        salida = reconciliar_etapas_ejecutadas_fuera_de_registro(
            etapas, {}, [{"tipo": "miniatura"}]
        )
        assert _por_etapa(salida)["miniatura"]["estado"] == "ok"

    def test_mapa_forense_no_voltea_splicing(self):
        # `mapa_forense` pertenece a splicing, que no entra en esta ruta.
        etapas = [_omitida("splicing", 7)]
        salida = reconciliar_etapas_ejecutadas_fuera_de_registro(
            etapas, {}, [{"tipo": "mapa_forense"}]
        )
        assert _por_etapa(salida)["splicing"]["estado"] == "omitida"


class TestEvidenciaPorScore:
    def test_score_calculado_voltea_score(self):
        etapas = [_omitida("score", 16)]
        salida = reconciliar_etapas_ejecutadas_fuera_de_registro(
            etapas, {}, [], {"score": 12.0, "score_bruto": 12.0, "evidencias": [{}]},
        )
        score = _por_etapa(salida)["score"]
        assert score["estado"] == "ok"
        assert score["metricas"]["via_ejecucion"] == "calculo_agregacion"

    def test_score_incompleto_no_voltea(self):
        etapas = [_omitida("score", 16)]
        salida = reconciliar_etapas_ejecutadas_fuera_de_registro(
            etapas, {}, [], {"score": None, "score_bruto": None, "evidencias": []},
        )
        assert _por_etapa(salida)["score"]["estado"] == "omitida"


class TestNoSeVoltea:
    def test_compuerta_sin_sospecha_previa_intacta(self):
        etapas = [
            _omitida("splicing", 7, motivo="sin_sospecha_previa"),
        ]
        mediciones = {EV1: [_medicion("hash_coincide")]}
        salida = reconciliar_etapas_ejecutadas_fuera_de_registro(etapas, mediciones, [])
        splicing = _por_etapa(salida)["splicing"]
        assert splicing["estado"] == "omitida"
        assert splicing["motivo_omision"] == "sin_sospecha_previa"

    def test_fallido_con_evidencia_sigue_fallido(self):
        fallido = construir_registro_etapa(
            "integridad", 1, "fallido",
            error="fallo_productor", metricas={"latencia_modelo_ms": 1.0},
        )
        mediciones = {EV1: [_medicion("hash_coincide")]}
        salida = reconciliar_etapas_ejecutadas_fuera_de_registro(
            [fallido], mediciones, [{"tipo": "redactada"}],
            {"score": 1.0, "score_bruto": 1.0, "evidencias": [{}]},
        )
        assert _por_etapa(salida)["integridad"]["estado"] == "fallido"
        assert _por_etapa(salida)["integridad"]["error"] == "fallo_productor"

    def test_ok_no_se_retoca(self):
        ok = construir_registro_etapa("redaccion", 8, "ok", metricas={"k": 1.0})
        salida = reconciliar_etapas_ejecutadas_fuera_de_registro(
            [ok], {}, [{"tipo": "redactada"}]
        )
        assert salida[0] == ok
        assert "via_ejecucion" not in salida[0]["metricas"]

    def test_trazabilidad_original_se_conserva(self):
        omitida = construir_registro_etapa(
            "redaccion", 8, "omitida",
            motivo_omision="desactivada_por_configuracion",
            trazabilidad=[{
                "productor_id": "redaccion-egoblur-gen2",
                "modelo_id": M1,
                "categoria_fallo": None,
                "duracion_ms": 0.0,
                "intento": 1,
            }],
        )
        salida = reconciliar_etapas_ejecutadas_fuera_de_registro(
            [omitida], {}, [{"tipo": "redactada"}]
        )
        assert salida[0]["trazabilidad"][0]["productor_id"] == "redaccion-egoblur-gen2"
        assert salida[0]["trazabilidad"][0]["categoria_fallo"] is None

    def test_idempotente(self):
        etapas = [_omitida("integridad", 1)]
        mediciones = {EV1: [_medicion("hash_coincide")]}
        primera = reconciliar_etapas_ejecutadas_fuera_de_registro(etapas, mediciones, [])
        segunda = reconciliar_etapas_ejecutadas_fuera_de_registro(primera, mediciones, [])
        assert primera == segunda

    def test_barrido_ok_omitida_sin_error(self):
        etapas = [
            _omitida("integridad", 1), _omitida("exif_gps", 2),
            _omitida("redaccion", 8), _omitida("miniatura", 15),
            _omitida("score", 16), _omitida("deteccion", 9),
            _omitida("splicing", 7, motivo="sin_sospecha_previa"),
        ]
        mediciones = {EV1: [_medicion("hash_coincide"), _medicion("exif_consistente")]}
        salida = reconciliar_etapas_ejecutadas_fuera_de_registro(
            etapas, mediciones,
            [{"tipo": "redactada"}, {"tipo": "miniatura"}],
            {"score": 10.0, "score_bruto": 10.0, "evidencias": [{}]},
        )
        for registro in salida:
            if registro["estado"] in ("ok", "omitida"):
                assert registro["error"] is None
            if registro["estado"] == "ok":
                assert registro["motivo_omision"] is None


class TestIntegracionComponerCorrida:
    """El call-site productivo `componer_corrida` aplica la reconciliación."""

    def _perfil(self):
        data = perfil_valido(minimo_senales=1, familias_obligatorias=[])
        data["pipeline"]["etapas"] = ["integridad", "duplicados", "score"]
        data["modelos"] = [{"etapa": "duplicados", "modelo_id": M1}]
        return cargar_perfil(data)

    def test_componer_voltea_integridad_y_score(self):
        perfil = self._perfil()
        productor = ProductorEjecutor(
            declaracion=ProductorDeclaracion(
                productor_id="dup_p", modelo_id=M1, senales_esperadas=(),
            ),
            callable=lambda ctxs: {"mediciones_por_evidencia": {eid: [] for eid in ctxs}},
        )
        resultado = componer_corrida(
            perfil,
            {EV1: mediciones_evidencia()},
            {"duplicados": [productor]},
            {EV1: {"original": b"PNG", "origen_dato": "real"}},
            intento=1,
        )
        assert isinstance(resultado, dict), resultado
        por_etapa = {e["etapa"]: e for e in resultado["etapas"]}
        assert por_etapa["integridad"]["estado"] == "ok"
        assert por_etapa["integridad"]["metricas"]["via_ejecucion"] == "deterministica_previa"
        assert por_etapa["score"]["estado"] == "ok"
        assert por_etapa["score"]["metricas"]["via_ejecucion"] == "calculo_agregacion"
        assert por_etapa["duplicados"]["estado"] == "ok"
        # Invariante: ningún `ok` con motivo/error.
        for registro in resultado["etapas"]:
            assert registro["estado"] in ("ok", "omitida", "fallido")
            if registro["estado"] == "ok":
                assert registro["motivo_omision"] is None
                assert registro["error"] is None


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(pytest.main([__file__, "-q"]))
