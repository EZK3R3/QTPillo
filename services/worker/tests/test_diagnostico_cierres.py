"""Diagnosabilidad de cierres: proyección, sanitización y puerto fail-safe (T4)."""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from qtpillo_pixelguard.contratos import ErrorCorrida, OutcomeCorrida

from qtpillo_worker.adaptadores.persistencia.etapas import proyectar_etapa, proyectar_etapas
from qtpillo_worker.orquestacion.analisis import (
    _persistir_etapas_cierre,
    procesar_corrida,
)


def _etapa_fallida():
    return {
        "etapa": "motor_reglas", "orden": 12, "estado": "fallido",
        "motivo_omision": None,
        "error": "productor 'motor-reglas-pico-placa' sin adaptador",
        "metricas": {"latencia_modelo_ms": 3.0},
        "senales_omitidas": ["x"],
        "senales_fallidas": ["gps_en_ciudad", "exif_gps_desvio"],
        "trazabilidad": [{
            "productor_id": "motor-reglas-pico-placa", "modelo_id": "00000000-0000-4000-8000-000000000001",
            "categoria_fallo": "fallo_productor", "duracion_ms": 3.0, "intento": 1,
        }],
    }


def test_proyeccion_detallado_conserva_motivo_y_senales():
    fila = proyectar_etapa(_etapa_fallida(), "detallado")
    assert fila["error"].startswith("fallo_productor:")
    assert fila["metricas"]["categoria_fallo"] == "fallo_productor"
    assert fila["metricas"]["productor_fallido"] == "motor-reglas-pico-placa"
    assert fila["metricas"]["senales_fallidas"] == ["gps_en_ciudad", "exif_gps_desvio"]
    assert fila["metricas"]["intento_fallo"] == 1
    assert fila["senales_omitidas"] == ["x"]


def test_proyeccion_minimo_no_expone_mensaje_ni_lista():
    fila = proyectar_etapa(_etapa_fallida(), "minimo")
    assert fila["error"] == "fallo_productor"
    assert fila["metricas"]["senales_fallidas_n"] == 2
    assert "senales_fallidas" not in fila["metricas"]
    assert "intento_fallo" not in fila["metricas"]


def test_proyeccion_no_toca_etapas_no_fallidas():
    etapa = {"etapa": "integridad", "estado": "ok", "error": None, "metricas": {}}
    assert proyectar_etapa(etapa, "detallado") == etapa


def _etapa_omitida():
    return {
        "etapa": "deteccion", "orden": 9, "estado": "omitida",
        "motivo_omision": "desactivada_por_configuracion", "error": None,
        "metricas": {"causa": "adaptador_no_disponible",
                     "productores_no_disponibles": 1},
        "senales_omitidas": ["calidad_imagen"], "senales_fallidas": [],
        "trazabilidad": [{
            "productor_id": "deteccion-objetos",
            "modelo_id": "00000000-0000-4000-8000-000000000009",
            "categoria_fallo": None, "duracion_ms": 0.0, "intento": 1,
        }],
    }


def test_proyeccion_omitida_pasa_intacta_sin_error_ni_reservadas():
    """CA-productores-sin-adaptador: `omitida` no gana error ni claves reservadas.

    CA-capacidades-vlm-innti: la proyección deriva `modelo_id` del único
    productor de la trazabilidad; el resto de la fila queda intacto.
    """
    etapa = _etapa_omitida()
    for detalle in ("detallado", "minimo"):
        fila = proyectar_etapa(etapa, detalle)
        assert fila == {
            **etapa, "modelo_id": "00000000-0000-4000-8000-000000000009",
        }
        assert fila["error"] is None
        assert "productor_fallido" not in fila["metricas"]
        assert fila["metricas"]["causa"] == "adaptador_no_disponible"


def test_barrido_proyeccion_ok_omitida_nunca_con_error():
    etapas = [
        _etapa_fallida(),
        _etapa_omitida(),
        {"etapa": "integridad", "estado": "ok", "error": None, "metricas": {}},
    ]
    for detalle in ("detallado", "minimo"):
        for fila in proyectar_etapas(etapas, detalle):
            if fila["estado"] in ("ok", "omitida"):
                assert fila.get("error") is None


def _etapa_ok_reconciliada():
    """Forma real de una etapa `omitida` re-emitida `ok` por el motor."""
    return {
        "etapa": "redaccion", "orden": 8, "estado": "ok",
        "motivo_omision": None, "error": None,
        "metricas": {"via_ejecucion": "orquestacion_redaccion"},
        "senales_omitidas": [], "senales_fallidas": [],
        "trazabilidad": [{
            "productor_id": "redaccion-egoblur-gen2",
            "modelo_id": "505e425d-9083-4980-bfc8-b8ec71160b49",
            "categoria_fallo": None, "duracion_ms": 0.0, "intento": 1,
        }],
    }


def test_proyeccion_ok_reconciliada_pasa_intacta():
    """CA-estado-etapas-analisis/T3: el `ok` reconciliado conserva su detalle.

    CA-capacidades-vlm-innti: se añade `modelo_id` derivado del único productor.
    """
    etapa = _etapa_ok_reconciliada()
    for detalle in ("detallado", "minimo"):
        assert proyectar_etapa(etapa, detalle) == {
            **etapa, "modelo_id": "505e425d-9083-4980-bfc8-b8ec71160b49",
        }


def test_proyeccion_fallido_real_conserva_error_fail_closed():
    """Regresión fail-closed: un fallo real sigue proyectando su categoría."""
    etapa = _etapa_fallida()
    detallado = proyectar_etapa(etapa, "detallado")
    minimo = proyectar_etapa(etapa, "minimo")
    assert detallado["error"].startswith("fallo_productor:")
    assert minimo["error"] == "fallo_productor"
    assert minimo["metricas"]["productor_fallido"] == "motor-reglas-pico-placa"



def test_persistir_etapas_cierre_sanea_y_no_enmascara():
    recibidas = []

    def puerto(analisis_id, etapas, *, detalle):
        recibidas.append((analisis_id, etapas, detalle))

    deps = {"persistir_etapas_cierre": puerto, "detalle_cierre": "detallado"}
    etapas = [{"etapa": "motor_reglas", "estado": "fallido",
               "error": "falla en /home/usuario/privado y correo a@b.com", "metricas": {}}]
    _persistir_etapas_cierre(deps, "a1", etapas)
    assert len(recibidas) == 1
    error = recibidas[0][1][0]["error"]
    assert "/home/usuario" not in error
    assert "a@b.com" not in error


def test_persistir_etapas_cierre_no_falla_si_el_puerto_lanza():
    def puerto(*_a, **_k):
        raise RuntimeError("bd caída")

    # No debe propagar: el cierre jamás depende de la persistencia del post-mortem.
    _persistir_etapas_cierre({"persistir_etapas_cierre": puerto}, "a1", _etapa_fallida())


def test_persistir_etapas_cierre_sin_puerto_no_falla():
    _persistir_etapas_cierre({}, "a1", _etapa_fallida())
    _persistir_etapas_cierre({"persistir_etapas_cierre": None}, "a1", _etapa_fallida())


class _Perfil(SimpleNamespace):
    pass


def _deps_outcome_incompleto(*, puerto):
    etapas = [_etapa_fallida()]
    trabajo = {
        "analisis_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        "reporte_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        "perfil_ejecucion_id": "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        "evidencia_ids": ["dddddddd-dddd-4ddd-8ddd-dddddddddddd"],
    }
    perfil = _Perfil(productores_por_etapa={}, embebido=None)
    marcados = []
    deps = {
        "tomar_analisis": lambda: trabajo,
        "perfil_por_id": lambda _pid: perfil,
        "registrar_acceso": lambda *_a: None,
        "descargar_origen": lambda ids: [b"x" for _ in ids],
        "buscar_vecinos": lambda _ids: [],
        "llamar_pixelguard": lambda *_a, **_k: OutcomeCorrida.incompleta(
            ErrorCorrida(codigo="corrida_incompleta", mensaje="señal bloqueante"),
            etapas=etapas,
        ),
        "marcar_incompleto": lambda *a: marcados.append(a),
        "reintentar": lambda *_a: None,
        "persistir_etapas_cierre": puerto,
        "detalle_cierre": "detallado",
        "latir": lambda _a: None,
    }
    return deps, marcados


def test_procesar_corrida_incompleto_persiste_etapas_y_cierra():
    recibidas = []

    def puerto(analisis_id, etapas, *, detalle):
        recibidas.append((analisis_id, etapas, detalle))

    deps, marcados = _deps_outcome_incompleto(puerto=puerto)
    decision = procesar_corrida(deps)
    assert decision.accion == "marcar_analisis_incompleto"
    assert decision.codigo == "corrida_incompleta"
    assert recibidas and recibidas[0][1][0]["etapa"] == "motor_reglas"
    assert marcados


def test_procesar_corrida_no_falla_si_la_persistencia_de_etapas_lanza():
    def puerto(*_a, **_k):
        raise RuntimeError("bd caída")

    deps, marcados = _deps_outcome_incompleto(puerto=puerto)
    decision = procesar_corrida(deps)
    assert decision.accion == "marcar_analisis_incompleto"
    assert marcados