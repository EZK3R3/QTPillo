"""Outcome incompleto con etapas parciales (T4, CA-robustez-bucle-live)."""

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from qtpillo_pixelguard.contratos import (  # noqa: E402
    OutcomeCorrida,
    ProductorDeclaracion,
    ProductorEjecutor,
)
from qtpillo_pixelguard.perfil import cargar_perfil  # noqa: E402
from qtpillo_pixelguard.pipeline import componer_corrida  # noqa: E402

from test_frontera_contractual import EV1, perfil_valido  # noqa: E402

MODELO = "11111111-1111-4111-8111-111111111111"


def _ejecutor(productor_id, senales, callable_):
    return ProductorEjecutor(
        declaracion=ProductorDeclaracion(
            productor_id=productor_id, modelo_id=MODELO,
            senales_esperadas=tuple(senales),
        ),
        callable=callable_,
    )


def _falla(_contextos):
    raise RuntimeError("sin adaptador de inferencia")


def _ok_embedding(_contextos):
    return {
        "mediciones_por_evidencia": {EV1: [{
            "clave": "embedding_near_dup", "familia": "duplicado",
            "estado": "evaluada", "valor": 0.5, "valor_bool": None,
            "confianza": 0.9, "explicacion": "x", "detalle": {},
        }]},
        "embeddings": [], "artefactos": [], "metricas": {},
    }


def test_outcome_incompleto_por_senal_bloqueante_conserva_etapas():
    perfil = cargar_perfil(perfil_valido())
    productores = {"duplicados": [
        _ejecutor("p-falla", ("embedding_near_dup",), _falla),
    ]}
    resultado = componer_corrida(
        perfil, productores=productores, contextos_por_evidencia={EV1: {}},
    )
    assert isinstance(resultado, OutcomeCorrida)
    assert resultado.estado == "incompleta"
    assert resultado.error.codigo == "corrida_incompleta"
    assert resultado.etapas
    etapas = {e["etapa"]: e for e in resultado.etapas}
    assert etapas["duplicados"]["estado"] == "fallido"


def test_outcome_incompleto_por_piso_preserva_codigo():
    perfil = cargar_perfil(perfil_valido(minimo_senales=99))
    productores = {"duplicados": [
        _ejecutor("p-ok", ("embedding_near_dup",), _ok_embedding),
    ]}
    resultado = componer_corrida(
        perfil, productores=productores, contextos_por_evidencia={EV1: {}},
    )
    assert isinstance(resultado, OutcomeCorrida)
    assert resultado.estado == "incompleta"
    assert resultado.error.codigo == "senales_insuficientes"
    assert resultado.etapas


def test_outcome_completa_no_lleva_etapas():
    resultado = OutcomeCorrida.completa({"score": 1.0})
    assert resultado.etapas is None
    try:
        OutcomeCorrida(estado="completa", resultado={"score": 1.0}, etapas=[])
        assert False, "completa no admite etapas"
    except ValueError:
        pass
