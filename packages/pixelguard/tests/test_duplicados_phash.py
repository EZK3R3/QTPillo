"""Señales CA4, política informativa y score reproducible."""

from types import SimpleNamespace

import pytest

from qtpillo_pixelguard.contratos import PerfilInvalido
from qtpillo_pixelguard.perfil import _preflight_numericos
from qtpillo_pixelguard.score import calcular_evidencia
from qtpillo_pixelguard.senales.duplicados import evaluar_duplicado_exacto, evaluar_phash


EVIDENCIA = "00000000-0000-4000-8000-000000000001"
VECINO = "00000000-0000-4000-8000-000000000002"
SHA = ""  # se completa en cada caso para evitar hashes literales en fixtures


def _perfil(phash_info=True):
    return SimpleNamespace(
        phash_hamming_max=6,
        umbrales={
            "sha256_dup": {"familia": "duplicado", "politica": "bloqueante"},
            "phash_dup": {"familia": "duplicado", "politica": "informativa" if phash_info else "bloqueante"},
        },
    )


def test_sha_exacto_y_consulta_vacia():
    import hashlib
    digest = hashlib.sha256(b"original").hexdigest()
    ctx = {"original": b"original", "vecinos": {"estado": "ok", "candidatos": [{"evidencia_id": VECINO, "sha256_servidor": digest}]}}
    assert evaluar_duplicado_exacto(ctx, _perfil())["valor_bool"] is True
    assert evaluar_duplicado_exacto({"original": b"original", "vecinos": {"estado": "ok", "candidatos": []}}, _perfil())["valor_bool"] is False


def test_fallback_legacy_no_se_convierte_en_falso():
    medicion = evaluar_duplicado_exacto({"original": b"original", "vecinos": []}, _perfil())
    assert medicion["estado"] == "fallida"
    assert medicion["valor_bool"] is None


def test_phash_minimo_y_politica_informativa_no_afecta_plagio():
    ctx = {"original": b"original", "vecinos": {"estado": "ok", "phash_actual": 0, "candidatos": [{"evidencia_id": VECINO, "phash": 3}]}}
    med = evaluar_phash(ctx, _perfil(), EVIDENCIA)
    assert med["valor"] == 2.0
    assert med["detalle"]["hamming"] == 2
    # CA9: el UUID de referencia es un identificador contractual, no PII; el
    # detalle seguro lo preserva para no romper el enlace registro↔derivada.
    assert med["detalle"]["evidencia_similar_id"] == VECINO


def test_phash_sin_candidatos_es_omitida():
    med = evaluar_phash({"vecinos": {"estado": "ok", "phash_actual": 0, "candidatos": []}}, _perfil(), EVIDENCIA)
    assert med["estado"] == "omitida"
    assert med["motivo_omision"] == "dato_ausente"


def test_preflight_acepta_maximos_contractuales_y_rechaza_excesos():
    _preflight_numericos({
        "pipeline": {
            "duplicados_ventana_dias": 3650,
            "duplicados_limite_candidatos": 1000,
        }
    })

    for campo, valor in (
        ("duplicados_ventana_dias", 0),
        ("duplicados_limite_candidatos", 0),
        ("duplicados_ventana_dias", 3651),
        ("duplicados_limite_candidatos", 1001),
    ):
        with pytest.raises(PerfilInvalido):
            _preflight_numericos({"pipeline": {campo: valor}})
