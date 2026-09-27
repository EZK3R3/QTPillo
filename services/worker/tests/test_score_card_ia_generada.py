"""Costura productiva de la score card con la señal de IA generada en sombra.

El productor `ia_generada_remota_shadow` publica en `detalle` los campos de CA8 (`servicio`,
`prompt_version`, `categorias_ia`), que `senal_detalle.v1` admite y `senales_antifraude.detalle`
persiste. `score_card.v3` y su CHECK vigente en la base (`scores_card_esquema`, última migración que
lo redefine) no los admiten: la score card debe proyectar el detalle a su propio contrato en vez de
hacer fallar la corrida completa. La prueba valida contra el JSON Schema y contra el literal SQL que
aplica Postgres, que es donde la corrida real se rompía.
"""
from __future__ import annotations

import json
import re
import unittest
import uuid
from pathlib import Path
from types import SimpleNamespace

import jsonschema

from qtpillo_worker.adaptadores.persistencia.postgres import _construir_score_card

RAIZ = Path(__file__).resolve().parents[3]
CAMPOS_CA8 = {"servicio", "prompt_version", "categorias_ia"}


def _check_vigente_score_card() -> dict:
    """Esquema literal del último `scores_card_esquema` de supabase/migrations (el que aplica la base)."""
    ultimo = None
    for migracion in sorted((RAIZ / "supabase" / "migrations").glob("*.sql")):
        texto = migracion.read_text(encoding="utf-8")
        for m in re.finditer(r"scores_card_esquema check \(extensions\.json_matches_schema\('(.*?)'::json", texto, re.S):
            ultimo = m.group(1)
    assert ultimo is not None, "ninguna migración define scores_card_esquema"
    return json.loads(ultimo.replace("''", "'"))


def _senal_ia_generada() -> dict:
    return {
        "clave": "ia_generada_prob", "familia": "ia_generada", "estado_evaluacion": "shadow",
        "motivo_omision": None, "valor": 0.12, "valor_bool": None, "puntaje": None, "confianza": 0.8,
        "peso_nominal": 0.0, "peso": 0.0, "contribucion": 0.0, "penalizacion": 0.0,
        "umbral_aplicado": None, "modelo_id": None, "explicacion": "Medición en sombra de IA generada.",
        "evidencia_salida_id": None,
        "detalle": {
            "servicio": "innti-dev", "prompt_version": "ia-generada.v2", "categorias_ia": ["ia_generada"],
            "revision_modelo": "innti-dev+prompt:ia-generada.v2", "estado_detector": "evaluada",
            "causa": None, "modo": "shadow", "pipeline": "v10", "productor_id": "ia_generada_remota_shadow",
            "origen_dato": "real", "duracion_ms": 3484.0,
        },
    }


def _resultado() -> dict:
    evidencia_id = str(uuid.uuid4())
    return {
        "score": 80.0, "score_bruto": 80.0, "decision_umbral": "revisar",
        "perfil_id": str(uuid.uuid4()), "probabilidad_plagio": None, "probabilidad_fraude": None,
        "revision_sugerida": False, "evidencia_determinante_id": evidencia_id,
        "agregacion": {"metodo": "minimo_con_consenso", "promedio": 80.0, "divergencia": 0.0,
                       "revision_sugerida": False, "evidencia_determinante_id": evidencia_id},
        "senales_catalogo": 17,
        "evidencias": [{
            "evidencia_id": evidencia_id, "score": 80.0, "score_bruto": 80.0, "decision_umbral": "revisar",
            "probabilidad_plagio": None, "senales_evaluadas": 0, "confianza_media": None,
            "senales": [_senal_ia_generada()], "vetos_aplicados": [], "senales_omitidas": [],
        }],
    }


PERFIL = SimpleNamespace(clave="perfil-2026-09-v11", umbral_bajo=40, umbral_alto=70, calibrado=False, umbrales={})


class TestScoreCardConIAGenerada(unittest.TestCase):
    def test_la_score_card_cumple_su_contrato_y_el_check_de_la_base(self):
        score_card = _construir_score_card(_resultado(), PERFIL)
        detalle = score_card["evidencias"][0]["senales"][0]["detalle"]
        self.assertFalse(CAMPOS_CA8 & detalle.keys(), "score_card.v3 no declara los campos de CA8")
        self.assertEqual(detalle["productor_id"], "ia_generada_remota_shadow")
        self.assertEqual(detalle["estado_detector"], "evaluada")
        jsonschema.validate(score_card, _check_vigente_score_card())

    def test_sin_proyeccion_el_check_de_la_base_la_rechaza(self):
        # La costura: el detalle completo de la señal no cabe en el CHECK vigente de la score card.
        senal = _senal_ia_generada()
        with self.assertRaises(jsonschema.ValidationError):
            jsonschema.validate(senal["detalle"], _check_vigente_score_card()["$defs"]["senal"]["properties"]["detalle"])

    def test_la_proyeccion_no_altera_la_senal_ni_otros_detalles(self):
        resultado = _resultado()
        original = json.loads(json.dumps(resultado))
        _construir_score_card(resultado, PERFIL)
        self.assertEqual(resultado, original, "el resultado que persiste senales_antifraude no se muta")


if __name__ == "__main__":
    unittest.main()
