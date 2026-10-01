"""Contratos del productor local CAT-Net de splicing/copy-move (CA9).

Cubren el perfil v9, el detalle forense cerrado, el bloque de benchmark
gobernado y la oficialidad. Ningun caso declara ganador, activa peso ni fija
umbral productivo.
"""

from __future__ import annotations

import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator

import splicing_contracts
from check_contracts import SCHEMAS, expand


ROOT = Path(__file__).resolve().parents[2]


def _validator(name: str) -> Draft202012Validator:
    document = json.loads((SCHEMAS / name).read_text(encoding="utf-8"))
    return Draft202012Validator(expand(document, document))


def _bloque_splicing(**overrides) -> dict:
    base = {
        "servicio": "splicing-catnet",
        "revision": "331b8059c3f55efec1d9075de79dd153413f2061",
        "revision_pesos_sha256": "a" * 64,
        "modo": "shadow",
        "origen_dato": "simulado",
        "corte_evaluacion": 0.5,
        "resultados": [{
            "candidato": "splicing-catnet", "tipo": "local", "corte_evaluacion": 0.5,
            "tp": 1, "tn": 2, "fp": 0, "fn": 0,
            "abstenciones": 0, "no_evaluables": 0, "fallos": 0,
            "cobertura": 1.0, "latencias_ms": {"p50": 10.0, "p95": 20.0, "max": 25.0},
            "costo_usd": 0.0, "volumen_bytes": 0,
            "por_categoria": [{
                "categoria": "splicing", "muestras": 1, "evaluadas": 1,
                "tp": 1, "tn": 0, "fp": 0, "fn": 0,
                "abstenciones": 0, "no_evaluables": 0, "fallos": 0,
            }],
            "por_variante": [{
                "eje": "variante", "valor": "sin_variante",
                "muestras": 1, "evaluadas": 1, "cobertura": 1.0,
            }],
            "localizacion": {
                "muestras_con_mapa": 1, "muestras_con_zona": 1,
                "cobertura_mapa": 1.0, "iou_media": 0.8, "iou_p50": 0.8,
            },
        }],
        "variantes": [{
            "eje": "variante", "valor": "sin_variante",
            "muestras": 1, "evaluadas": 1, "cobertura": 1.0,
        }],
        "localizacion": {
            "muestras_con_mapa": 1, "muestras_con_zona": 1,
            "cobertura_mapa": 1.0, "iou_media": 0.8, "iou_p50": 0.8,
        },
        "oficialidad": "no_oficial",
        "causas_no_oficialidad": ["origen_no_real"],
        "candidatos_excluidos": [
            {"candidato": "turbolens", "causa": "autorizacion_ausente"},
            {"candidato": "splicing-trufor", "causa": "licencia_no_aprobada"},
        ],
    }
    base.update(overrides)
    return base


class TestPipelineV9(unittest.TestCase):
    def _pipeline(self) -> dict:
        return {
            "version": "v9",
            "etapas": ["integridad", "duplicados", "recaptura", "ia_generada", "splicing", "score"],
            "compuertas": {
                "splicing": {"todas": [
                    {"clave": "embedding_near_dup", "operador": "gte", "valor": 0.92}
                ]}
            },
            "minimo_senales": 1,
            "familias_obligatorias": [],
            "near_dup_umbral": 0.92,
            "recaptura": {
                "modo": "shadow", "revision_autorizada": "recaptura_fft_cpu.v1",
                "categorias_visibles": ["moire", "cuadricula_pixeles", "bandas_refresco", "reflejos"],
                "timeout_ms_por_evidencia": 500, "timeout_ms_corrida": 1500,
                "licencia_aprobada": True,
            },
            "ia_generada": {
                "modo": "shadow", "servicio": "innti-dev",
                "revision_autorizada": "innti-dev+prompt:ia-generada.v1",
                "prompt_version": "ia-generada.v1",
                "timeout_ms_por_evidencia": 10000, "timeout_ms_corrida": 30000,
            },
            "splicing": {
                "modo": "shadow",
                "revision_autorizada": "331b8059c3f55efec1d9075de79dd153413f2061",
                "pesos_clave": "CAT_full_v2",
                "timeout_ms_por_evidencia": 150000, "timeout_ms_corrida": 450000,
                "indicador_agregacion": "percentil_99", "corte_localizacion": 0.5,
                "mapa_max_lado_px": 1024, "categorias_visibles": ["splicing", "copy_move"],
            },
        }

    def test_v9_valido(self) -> None:
        _validator("pipeline.v1.json").validate(self._pipeline())

    def test_v9_sin_splicing_falla(self) -> None:
        payload = self._pipeline()
        del payload["splicing"]
        self.assertFalse(_validator("pipeline.v1.json").is_valid(payload))

    def test_modo_activo_falla(self) -> None:
        payload = self._pipeline()
        payload["splicing"]["modo"] = "activo"
        self.assertFalse(_validator("pipeline.v1.json").is_valid(payload))

    def test_corte_distinto_falla(self) -> None:
        payload = self._pipeline()
        payload["splicing"]["corte_localizacion"] = 0.7
        self.assertFalse(_validator("pipeline.v1.json").is_valid(payload))

    def test_revision_distinta_falla(self) -> None:
        payload = self._pipeline()
        payload["splicing"]["revision_autorizada"] = "main"
        self.assertFalse(_validator("pipeline.v1.json").is_valid(payload))


class TestSenalDetalleForense(unittest.TestCase):
    def test_campos_forenses_admitidos(self) -> None:
        _validator("senal_detalle.v1.json").validate({
            "revision_modelo": "331b8059c3f55efec1d9075de79dd153413f2061",
            "revision_pesos_sha256": "b" * 64,
            "estado_detector": "evaluada", "causa": None, "modo": "shadow",
            "pipeline": "v9", "productor_id": "catnet_splicing_shadow",
            "categorias_forenses": ["splicing", "copy_move"],
            "indicador_agregacion": "percentil_99", "formato_entrada": "jpeg",
            "area_sospechosa_pct": 12.5,
            "mapa_evidencia_id": "55555555-5555-4555-8555-555555555555",
            "origen_dato": "real",
        })

    def test_categoria_forense_desconocida_rechazada(self) -> None:
        self.assertFalse(_validator("senal_detalle.v1.json").is_valid({
            "estado_detector": "evaluada", "modo": "shadow",
            "categorias_forenses": ["inpainting"],
        }))

    def test_formato_no_jpeg_rechazado(self) -> None:
        self.assertFalse(_validator("senal_detalle.v1.json").is_valid({
            "estado_detector": "evaluada", "modo": "shadow",
            "formato_entrada": "png",
        }))

    def test_revision_pesos_invalida_rechazada(self) -> None:
        self.assertFalse(_validator("senal_detalle.v1.json").is_valid({
            "estado_detector": "evaluada", "modo": "shadow",
            "revision_pesos_sha256": "no-hex",
        }))


class TestReporteSplicing(unittest.TestCase):
    def test_benchmark_valido(self) -> None:
        _validator("benchmark_reporte.v1.json").validate({
            "version": 1, "dataset_version": "ds-2026-09-v1", "dataset_hash": "a" * 64,
            "particion": "test", "semilla": 1, "fecha": "2026-09-19T00:00:00Z",
            "estado": "incompleto", "mvp": False, "candidatos": [],
            "splicing_shadow": _bloque_splicing(),
        })

    def test_evaluacion_corrida_valida(self) -> None:
        _validator("evaluacion_corrida.v1.json").validate({
            "version": 1, "ejecutada_en": "2026-09-19T00:00:00Z",
            "perfil_ejecucion_id": "11111111-1111-4111-8111-111111111111",
            "prompt_version": None,
            "dataset": {"version": "ds-2026-09-v1", "hash": "a" * 64,
                        "particion": "test", "semilla": 1},
            "origen_dato": "real",
            "herramienta": {"nombre": "benchmark-splicing", "version": "1", "commit": None},
            "mvp": False, "estado": "incompleto",
            "resultados": {
                "fraude": [], "clasificacion": [],
                "ocr": None,
                "latencias": [],
                "integridad": None, "guardrails": None, "cobertura": None,
                "splicing_shadow": _bloque_splicing(),
                "candidatos_excluidos": [
                    {"candidato": "turbolens", "causa": "autorizacion_ausente"}
                ],
            },
        })

    def test_causa_exclusion_desconocida_rechazada(self) -> None:
        bloque = _bloque_splicing(candidatos_excluidos=[
            {"candidato": "turbolens", "causa": "otra_causa"}
        ])
        self.assertFalse(_validator("benchmark_reporte.v1.json").is_valid({
            "version": 1, "dataset_version": "ds-2026-09-v1", "dataset_hash": "a" * 64,
            "particion": "test", "semilla": 1, "fecha": "2026-09-19T00:00:00Z",
            "estado": "incompleto", "mvp": False, "candidatos": [],
            "splicing_shadow": bloque,
        }))


class TestValidadorYMeta(unittest.TestCase):
    def test_validador_detecta_candidato_no_autorizado(self) -> None:
        payload = {"resultados": {"splicing_shadow": _bloque_splicing(
            resultados=[{
                "candidato": "trufor", "tipo": "local", "corte_evaluacion": 0.5,
                "tp": 1, "tn": 0, "fp": 0, "fn": 0,
                "abstenciones": 0, "no_evaluables": 0, "fallos": 0,
                "cobertura": 1.0, "latencias_ms": {}, "costo_usd": 0.0,
                "volumen_bytes": 0,
                "por_categoria": [], "por_variante": [],
                "localizacion": {"muestras_con_mapa": 0, "muestras_con_zona": 0,
                                 "cobertura_mapa": 0.0, "iou_media": None, "iou_p50": None},
            }],
        )}}
        errores = splicing_contracts.validar_splicing_shadow(payload)
        self.assertIn("candidato_no_autorizado", errores)

    def test_validador_detecta_corte_no_tecnico(self) -> None:
        errores = splicing_contracts.validar_splicing_shadow(
            {"resultados": {"splicing_shadow": _bloque_splicing(corte_evaluacion=0.7)}}
        )
        self.assertIn("corte_no_tecnico", errores)

    def test_oficialidad_exige_condiciones(self) -> None:
        self.assertFalse(splicing_contracts.es_oficial(
            dataset_listo=True, dataset_activo=True, hash_coincide=True,
            particion="test", origen_dato="simulado", catalogo_completo=True,
            transferencias_cerradas=True,
        ))
        self.assertTrue(splicing_contracts.es_oficial(
            dataset_listo=True, dataset_activo=True, hash_coincide=True,
            particion="test", origen_dato="real", catalogo_completo=True,
            transferencias_cerradas=True,
        ))

    def test_oficialidad_por_productor_gobernanza_no_bloquea(self) -> None:
        """Espejo Python: la exclusión de gobernanza no bloquea al principal."""
        bloque = _bloque_splicing(
            origen_dato="real", oficialidad="oficial", causas_no_oficialidad=[],
            candidatos_excluidos=[
                {"candidato": "turbolens", "causa": "autorizacion_ausente"},
                {"candidato": "splicing-trufor", "causa": "licencia_no_aprobada"},
            ],
        )
        errores = splicing_contracts.validar_splicing_shadow(
            {"resultados": {"splicing_shadow": bloque}}
        )
        self.assertNotIn("oficialidad_no_respaldada", errores)

    def test_oficialidad_por_productor_operativa_bloquea(self) -> None:
        bloque = _bloque_splicing(
            origen_dato="real", oficialidad="oficial", causas_no_oficialidad=[],
            candidatos_excluidos=[
                {"candidato": "turbolens", "causa": "adaptador_no_disponible"}
            ],
        )
        errores = splicing_contracts.validar_splicing_shadow(
            {"resultados": {"splicing_shadow": bloque}}
        )
        self.assertIn("oficialidad_no_respaldada", errores)

    def test_causas_no_oficialidad_por_productor(self) -> None:
        self.assertNotIn("remoto_no_autorizado", splicing_contracts.CAUSAS_NO_OFICIALIDAD)
        self.assertIn("transferencia_no_cerrada", splicing_contracts.CAUSAS_NO_OFICIALIDAD)

    def test_migracion_y_pgtap_canonicos(self) -> None:
        splicing_contracts.check()
        self.assertTrue((ROOT / "supabase/migrations/20260919001100_72_splicing_shadow_contrato.sql").exists())
        self.assertTrue((ROOT / "supabase/tests/50_splicing_shadow_contrato.sql").exists())
        self.assertTrue(
            (ROOT / "supabase/migrations/20260926000100_88_splicing_oficialidad_por_productor.sql").exists()
        )
        self.assertTrue(
            (ROOT / "supabase/tests/66_splicing_oficialidad_por_productor.sql").exists()
        )
        self.assertTrue(
            (ROOT / "supabase/migrations/20261002000500_106_splicing_compuerta_amplia_shadow.sql").exists()
        )
        self.assertTrue(
            (ROOT / "supabase/tests/106_splicing_compuerta_amplia_shadow.sql").exists()
        )


class TestPerfilV13Contract(unittest.TestCase):
    """La compuerta amplia vive en el perfil v13 y la taxonomía gana edicion_sitio."""

    def _validator_etiquetas(self) -> Draft202012Validator:
        return Draft202012Validator(splicing_contracts._etiquetas_splicing_schema())

    def test_esquema_etiquetas_acepta_edicion_sitio_manual(self) -> None:
        self._validator_etiquetas().validate(splicing_contracts._etiqueta_edicion_sitio())

    def test_esquema_etiquetas_conserva_splicing(self) -> None:
        self._validator_etiquetas().validate(splicing_contracts._etiqueta_splicing())

    def test_esquema_etiquetas_rechaza_metodo_cruzado(self) -> None:
        invalido = {
            **splicing_contracts._etiqueta_edicion_sitio(),
            "metodo": "splicing-controlado.v1",
        }
        self.assertFalse(self._validator_etiquetas().is_valid(invalido))

    def test_esquema_etiquetas_rechaza_tipo_desconocido(self) -> None:
        invalido = {**splicing_contracts._etiqueta_edicion_sitio(), "tipo": "pegado"}
        self.assertFalse(self._validator_etiquetas().is_valid(invalido))

    def test_esquema_etiquetas_rechaza_splicing_manual(self) -> None:
        invalido = {
            **splicing_contracts._etiqueta_splicing(),
            "metodo": "edicion-sitio-manual.v1",
        }
        self.assertFalse(self._validator_etiquetas().is_valid(invalido))

    def test_perfil_v13_declara_v10_y_clave(self) -> None:
        self.assertEqual(splicing_contracts.PERFIL_V13_CLAVE, "perfil-2026-09-v13")
        migracion = splicing_contracts.render_perfil_v13()
        self.assertIn("'perfil-2026-09-v13'", migracion)
        self.assertIn('"v10"', migracion)
        self.assertIn("#- '{compuertas,splicing}'", migracion)
        self.assertIn("20261002000500_106", str(splicing_contracts.MIGRATION_PERFIL_V13))

    def test_test_106_refleja_v14_vigente_tras_la_117(self) -> None:
        """Costura generador↔prueba: el pgTAP 106 debe verificar el estado final v14.

        La 117 retira a v13 y publica v14; el generador renderiza ese estado y el
        archivo versionado coincide byte a byte (evita el drift que rechazó el arnés).
        """
        self.assertEqual(splicing_contracts.PERFIL_VIGENTE_CLAVE, "perfil-2026-09-v14")
        prueba = splicing_contracts.render_test_perfil_v13()
        self.assertIn("'perfil-2026-09-v14'", prueba)
        self.assertIn("v14 es el perfil vigente", prueba)
        self.assertNotIn("'v13 es el perfil vigente'", prueba)
        self.assertEqual(
            splicing_contracts.SQL_TEST_PERFIL_V13.read_text(encoding="utf-8"), prueba
        )

    def test_categoria_edicion_sitio_admitida_en_reporte(self) -> None:
        bloque = _bloque_splicing()
        bloque["resultados"][0]["por_categoria"] = [{
            "categoria": "edicion_sitio", "muestras": 0, "evaluadas": 0,
            "tp": 0, "tn": 0, "fp": 0, "fn": 0,
            "abstenciones": 0, "no_evaluables": 0, "fallos": 0,
        }]
        _validator("benchmark_reporte.v1.json").validate({
            "version": 1, "dataset_version": "ds-2026-09-v1", "dataset_hash": "a" * 64,
            "particion": "test", "semilla": 1, "fecha": "2026-09-19T00:00:00Z",
            "estado": "incompleto", "mvp": False, "candidatos": [],
            "splicing_shadow": bloque,
        })

    def test_categoria_splicing_desconocida_rechazada(self) -> None:
        bloque = _bloque_splicing()
        bloque["resultados"][0]["por_categoria"] = [{
            "categoria": "inpainting", "muestras": 0, "evaluadas": 0,
            "tp": 0, "tn": 0, "fp": 0, "fn": 0,
            "abstenciones": 0, "no_evaluables": 0, "fallos": 0,
        }]
        self.assertFalse(_validator("benchmark_reporte.v1.json").is_valid({
            "version": 1, "dataset_version": "ds-2026-09-v1", "dataset_hash": "a" * 64,
            "particion": "test", "semilla": 1, "fecha": "2026-09-19T00:00:00Z",
            "estado": "incompleto", "mvp": False, "candidatos": [],
            "splicing_shadow": bloque,
        }))


if __name__ == "__main__":
    unittest.main()
