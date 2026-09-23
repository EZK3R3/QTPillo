"""Contratos del productor remoto de IA generada en shadow (CA8).

Cubren el perfil v8, el detalle seguro de la senal, la autorizacion enriquecida
y el reporte del benchmark. Ningun caso declara ganador ni activa el productor.
"""

from __future__ import annotations

import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator

import ia_generada_contracts
from check_contracts import SCHEMAS, expand


ROOT = Path(__file__).resolve().parents[2]


def _validator(name: str) -> Draft202012Validator:
    document = json.loads((SCHEMAS / name).read_text(encoding="utf-8"))
    return Draft202012Validator(expand(document, document))


class TestPipelineV8(unittest.TestCase):
    def _pipeline(self) -> dict:
        return {
            "version": "v8",
            "etapas": ["integridad", "recaptura", "ia_generada", "score"],
            "compuertas": {},
            "minimo_senales": 1,
            "familias_obligatorias": [],
            "recaptura": {
                "modo": "shadow",
                "revision_autorizada": "recaptura_fft_cpu.v1",
                "categorias_visibles": ["moire", "cuadricula_pixeles", "bandas_refresco", "reflejos"],
                "timeout_ms_por_evidencia": 500,
                "timeout_ms_corrida": 1500,
                "licencia_aprobada": True,
            },
            "ia_generada": {
                "modo": "shadow",
                "servicio": "innti-dev",
                "revision_autorizada": "innti-dev+prompt:ia-generada.v2",
                "prompt_version": "ia-generada.v2",
                "timeout_ms_por_evidencia": 10000,
                "timeout_ms_corrida": 30000,
            },
        }

    def test_v8_valido(self) -> None:
        _validator("pipeline.v1.json").validate(self._pipeline())

    def test_v8_sin_ia_generada_falla(self) -> None:
        payload = self._pipeline()
        del payload["ia_generada"]
        self.assertFalse(_validator("pipeline.v1.json").is_valid(payload))

    def test_candidato_arbitrario_falla(self) -> None:
        payload = self._pipeline()
        payload["ia_generada"]["servicio"] = "kimi-k3"
        self.assertFalse(_validator("pipeline.v1.json").is_valid(payload))

    def test_modo_activo_falla(self) -> None:
        payload = self._pipeline()
        payload["ia_generada"]["modo"] = "activo"
        self.assertFalse(_validator("pipeline.v1.json").is_valid(payload))


class TestPipelineV10(unittest.TestCase):
    def _pipeline(self) -> dict:
        return {
            "version": "v10",
            "etapas": ["integridad", "recaptura", "ia_generada", "splicing", "score"],
            "compuertas": {},
            "minimo_senales": 1,
            "familias_obligatorias": [],
            "recaptura": {
                "modo": "shadow",
                "revision_autorizada": "recaptura_fft_cpu.v1",
                "categorias_visibles": ["moire", "cuadricula_pixeles", "bandas_refresco", "reflejos"],
                "timeout_ms_por_evidencia": 500,
                "timeout_ms_corrida": 1500,
                "licencia_aprobada": True,
            },
            "ia_generada": {
                "modo": "shadow", "servicio": "innti-dev",
                "revision_autorizada": "innti-dev+prompt:ia-generada.v2",
                "prompt_version": "ia-generada.v2",
                "timeout_ms_por_evidencia": 10000, "timeout_ms_corrida": 30000,
            },
            "splicing": {
                "modo": "shadow",
                "revision_autorizada": "331b8059c3f55efec1d9075de79dd153413f2061",
                "pesos_clave": "CAT_full_v2",
                "timeout_ms_por_evidencia": 150000, "timeout_ms_corrida": 450000,
                "indicador_agregacion": "percentil_99", "corte_localizacion": 0.5,
                "mapa_max_lado_px": 1024,
                "categorias_visibles": ["splicing", "copy_move"],
            },
        }

    def test_v10_valido(self) -> None:
        _validator("pipeline.v1.json").validate(self._pipeline())

    def test_v10_sin_splicing_falla(self) -> None:
        payload = self._pipeline()
        del payload["splicing"]
        self.assertFalse(_validator("pipeline.v1.json").is_valid(payload))

    def test_v10_revision_desconocida_falla(self) -> None:
        payload = self._pipeline()
        payload["ia_generada"]["revision_autorizada"] = "innti-dev+prompt:ia-generada.v9"
        payload["ia_generada"]["prompt_version"] = "ia-generada.v9"
        self.assertFalse(_validator("pipeline.v1.json").is_valid(payload))


class TestSenalDetalleSeguro(unittest.TestCase):
    def test_campos_seguros_admitidos(self) -> None:
        detalle = {
            "servicio": "innti-dev", "prompt_version": "ia-generada.v2",
            "categorias_ia": ["ia_generada"], "estado_detector": "evaluada",
            "modo": "shadow", "pipeline": "v8",
            "productor_id": "ia_generada_remota_shadow", "origen_dato": "real",
        }
        _validator("senal_detalle.v1.json").validate(detalle)

    def test_respuesta_cruda_rechazada(self) -> None:
        detalle = {
            "estado_detector": "evaluada", "modo": "shadow",
            "respuesta_cruda": '{"estado":"evaluada"}',
        }
        self.assertFalse(_validator("senal_detalle.v1.json").is_valid(detalle))


class TestAutorizacionEnriquecida(unittest.TestCase):
    def _base(self) -> dict:
        return {
            "version": 1, "nombre": "innti-dev", "autorizado": True,
            "proposito": "Indicios de imagen generada por IA",
            "datos_transferidos": ["imagen_original", "metadatos_saneados"],
            "condiciones_retencion": "Retencion cero bajo contrato",
            "limite_costo_usd": 0.0, "limite_segundos": 30,
        }

    def test_imagen_original_exige_destino_y_retencion(self) -> None:
        self.assertFalse(_validator("proveedor_remoto_autorizacion.v1.json").is_valid(self._base()))

    def test_imagen_original_con_campos_completos(self) -> None:
        payload = {
            **self._base(),
            "destino_base_url": "https://api.innti.dev",
            "retencion_modo": "zdr_contrato", "retencion_dias": 0,
            "retencion_vigencia": "2026-09-30",
        }
        _validator("proveedor_remoto_autorizacion.v1.json").validate(payload)

    def test_solo_miniatura_no_exige_destino(self) -> None:
        payload = {**self._base(), "datos_transferidos": ["imagen_miniatura"]}
        _validator("proveedor_remoto_autorizacion.v1.json").validate(payload)


class TestReporteIAGenerada(unittest.TestCase):
    def _resultado(self, candidato: str) -> dict:
        return {
            "candidato": candidato, "tipo": "remoto",
            "tp": 1, "tn": 2, "fp": 0, "fn": 0,
            "abstenciones": 0, "no_evaluables": 0, "fallos": 0,
            "cobertura": 1.0, "latencias_ms": {"p50": 10.0, "p95": 20.0, "max": 25.0},
            "costo_usd": 0.01, "volumen_bytes": 1234,
            "por_categoria": [{
                "categoria": "ia_generada", "muestras": 2, "evaluadas": 2,
                "tp": 1, "tn": 1, "fp": 0, "fn": 0,
                "abstenciones": 0, "no_evaluables": 0, "fallos": 0,
            }],
        }

    def test_bloque_valido(self) -> None:
        bloque = {
            "servicio": "innti-dev", "revision": "innti-dev+prompt:ia-generada.v2",
            "modo": "shadow", "origen_dato": "simulado",
            "resultados": [self._resultado("innti-dev"), self._resultado("deepseek-v4-flash-vision-exp")],
            "variantes": [{"eje": "variante", "valor": "recompresion", "muestras": 1, "evaluadas": 1, "cobertura": 1.0}],
            "oficialidad": "no_oficial", "causas_no_oficialidad": ["smoke_ausente"],
        }
        _validator("benchmark_reporte.v1.json").validate(
            {"version": 1, "dataset_version": "ds-2026-09-v1", "dataset_hash": "a" * 64,
             "particion": "test", "semilla": 1, "fecha": "2026-09-19T00:00:00Z",
             "estado": "incompleto", "mvp": False, "candidatos": [], "ia_generada_shadow": bloque}
        )


class TestValidadorYMeta(unittest.TestCase):
    def test_validador_detecta_candidato_no_autorizado(self) -> None:
        payload = {
            "resultados": {"ia_generada_shadow": {
                "servicio": "innti-dev", "revision": "innti-dev+prompt:ia-generada.v2",
                "modo": "shadow", "origen_dato": "simulado",
                "resultados": [{"candidato": "kimi-k3", "latencias_ms": {"p50": 0, "p95": 0},
                                "costo_usd": 0, "volumen_bytes": 0}],
                "oficialidad": "no_oficial", "causas_no_oficialidad": [],
            }}
        }
        errores = ia_generada_contracts.validar_ia_generada_shadow(payload)
        self.assertIn("candidato_no_autorizado", errores)

    def test_validador_rechaza_revision_anterior(self) -> None:
        payload = {
            "resultados": {"ia_generada_shadow": {
                "servicio": "innti-dev", "revision": "innti-dev+prompt:ia-generada.v1",
                "modo": "shadow", "origen_dato": "simulado",
                "resultados": [{"candidato": "innti-dev", "latencias_ms": {"p50": 0, "p95": 0},
                                "costo_usd": 0, "volumen_bytes": 0}],
                "oficialidad": "no_oficial", "causas_no_oficialidad": [],
            }}
        }
        errores = ia_generada_contracts.validar_ia_generada_shadow(payload)
        self.assertIn("servicio_no_autorizado", errores)

    def test_oficialidad_exige_condiciones(self) -> None:
        self.assertFalse(ia_generada_contracts.es_oficial(
            dataset_listo=True, dataset_activo=True, hash_coincide=True,
            particion="test", origen_dato="real", servicio="innti-dev",
            smoke_vigente=False, autorizacion_vigente=True,
            transferencias_cerradas=True,
        ))
        self.assertTrue(ia_generada_contracts.es_oficial(
            dataset_listo=True, dataset_activo=True, hash_coincide=True,
            particion="test", origen_dato="real", servicio="innti-dev",
            smoke_vigente=True, autorizacion_vigente=True,
            transferencias_cerradas=True,
        ))

    def test_migracion_y_pgtap_canonicos(self) -> None:
        ia_generada_contracts.check()
        self.assertTrue((ROOT / "supabase/migrations/20260919000700_68_ia_generada_shadow_contrato.sql").exists())
        self.assertTrue((ROOT / "supabase/tests/47_ia_generada_shadow_contrato.sql").exists())
        self.assertTrue((ROOT / "supabase/migrations/20260922000400_80_ia_generada_v2_contrato.sql").exists())
        self.assertTrue((ROOT / "supabase/tests/58_ia_generada_v2_contrato.sql").exists())


if __name__ == "__main__":
    unittest.main()
