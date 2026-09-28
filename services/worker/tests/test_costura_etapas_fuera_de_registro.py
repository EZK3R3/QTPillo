"""CA-estado-etapas-analisis/T4: costura productiva del conteo 11/5 + regresión.

Perfil mínimo de 16 etapas (orden §9.2) + `cargar_perfil` real +
`construir_productores_por_etapa` real + inspección determinística real
(`inspeccionar_evidencias` → `evaluar_integridad`/`evaluar_captura`) +
`procesar_corrida` real (T1 + T2). Seis etapas ejecutan por adaptador
(contexto, duplicados, recaptura, ia_generada, motor_reglas, embeddings), cinco
se reconcilian por evidencia (integridad, exif_gps, redacción, miniatura,
score) y cinco no se evaluaron de verdad (empalme/splicing, detección,
lectura de placa, RUNT, VLM). El resumen cuenta 11 completadas, 5 omitidas.

Sin red, sin Supabase, sin `.env.remota.local` y sin migraciones.
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "packages", "pixelguard", "src")))
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "packages", "pixelguard", "tests")))

from qtpillo_worker.adaptadores.fuentes.integridad import inspeccionar_evidencias  # noqa: E402
from qtpillo_worker.adaptadores.inferencia.productores import (  # noqa: E402
    construir_productores_por_etapa,
)
from qtpillo_worker.adaptadores.storage import AlmacenDerivadas  # noqa: E402
from qtpillo_worker.orquestacion.analisis import procesar_corrida  # noqa: E402

from qtpillo_pixelguard.contratos import ProductorEjecutor  # noqa: E402
from qtpillo_pixelguard.perfil import cargar_perfil  # noqa: E402
from qtpillo_pixelguard.pipeline import (  # noqa: E402
    reconciliar_etapas_ejecutadas_fuera_de_registro,
)

from test_frontera_contractual import (  # noqa: E402
    EV1,
    EV2,
    perfil_valido,
)
from test_frontera_pixelguard import trabajo_base  # noqa: E402
from test_senales_integridad_worker import png  # noqa: E402

HASH_PNG = "2bccf83d988ac1eec92c1daed239ad9aefdc88171394de939598a81e66871ab4"
PERFIL_ID = "11111111-1111-4111-8111-111111111111"
MODELO_REDACCION = "505e425d-9083-4980-bfc8-b8ec71160b49"

ETAPAS16 = [
    "integridad", "exif_gps", "contexto", "duplicados", "recaptura",
    "ia_generada", "splicing", "redaccion", "deteccion", "ocr_placa",
    "runt", "motor_reglas", "clasificacion_vlm", "embeddings",
    "miniatura", "score",
]

VOLTEADAS = ("integridad", "exif_gps", "redaccion", "miniatura", "score")
EJECUTADAS = ("contexto", "duplicados", "recaptura", "ia_generada", "motor_reglas", "embeddings")
NO_EVALUADAS = ("splicing", "deteccion", "ocr_placa", "runt", "clasificacion_vlm")


def _uuid(n: int) -> str:
    return f"{n:08d}-0000-4000-8000-000000000000"


MODELOS16 = [
    {"etapa": "contexto", "productor_id": "ctx_ok", "clave": "ctx_ok",
     "modelo_id": _uuid(1), "insumos": ["contexto"],
     "senales_esperadas": ["hora_vs_sol", "clima_coherente", "osm_coherente"]},
    {"etapa": "duplicados", "productor_id": "dup_ok", "clave": "dup_ok",
     "modelo_id": _uuid(2), "insumos": ["original"],
     "senales_esperadas": ["phash_dup", "embedding_near_dup"]},
    {"etapa": "recaptura", "productor_id": "rec_ok", "clave": "rec_ok",
     "modelo_id": _uuid(3), "insumos": ["original"],
     "senales_esperadas": ["moire_fft"]},
    {"etapa": "ia_generada", "productor_id": "ia_ok", "clave": "ia_ok",
     "modelo_id": _uuid(4), "insumos": ["original"],
     "senales_esperadas": ["ia_generada_prob"]},
    {"etapa": "motor_reglas", "productor_id": "mr_ok", "clave": "mr_ok",
     "modelo_id": _uuid(5), "insumos": ["metadatos"],
     "senales_esperadas": ["gps_en_ciudad", "exif_gps_desvio"]},
    {"etapa": "embeddings", "productor_id": "emb_ok", "clave": "emb_ok",
     "modelo_id": _uuid(6), "insumos": ["original"], "senales_esperadas": []},
    # Declaradas sin adaptador: quedan omitidas (redacción se reconcilia luego).
    {"etapa": "redaccion", "productor_id": "redaccion-egoblur-gen2",
     "clave": "redaccion-egoblur-gen2", "modelo_id": MODELO_REDACCION,
     "insumos": ["original"], "senales_esperadas": []},
    {"etapa": "deteccion", "productor_id": "det_ok", "clave": "det_ok",
     "modelo_id": _uuid(8), "insumos": ["original"],
     "senales_esperadas": ["calidad_imagen"]},
    {"etapa": "ocr_placa", "productor_id": "ocr_ok", "clave": "ocr_ok",
     "modelo_id": _uuid(9), "insumos": ["original"], "senales_esperadas": []},
    {"etapa": "clasificacion_vlm", "productor_id": "vlm_ok", "clave": "vlm_ok",
     "modelo_id": _uuid(10), "insumos": ["original"], "senales_esperadas": []},
    {"etapa": "splicing", "productor_id": "spl_ok", "clave": "spl_ok",
     "modelo_id": _uuid(11), "insumos": ["original"],
     "senales_esperadas": ["splicing_prob", "trufor_prob"]},
]


def _perfil():
    data = perfil_valido(minimo_senales=1, familias_obligatorias=[])
    data["pipeline"]["etapas"] = ETAPAS16
    data["pipeline"]["compuertas"] = {}
    data["modelos"] = MODELOS16
    return cargar_perfil(data)


def _med(clave, familia, valor=None, valor_bool=None):
    return {
        "clave": clave, "familia": familia, "estado": "evaluada",
        "motivo_omision": None, "valor": valor, "valor_bool": valor_bool,
        "confianza": 0.9, "modelo_id": None, "explicacion": "doble",
        "detalle": {},
    }


def _contexto_doble(_ctxs):
    return {"mediciones_por_evidencia": {
        eid: [
            _med("hora_vs_sol", "gps_hora", valor=5.0),
            _med("clima_coherente", "contexto", valor=0.1),
            _med("osm_coherente", "contexto", valor=0.1),
        ] for eid in _ctxs
    }}


def _duplicados_doble(_ctxs):
    return {"mediciones_por_evidencia": {
        eid: [
            _med("phash_dup", "duplicado", valor=21.0),
            _med("embedding_near_dup", "duplicado", valor=0.34),
        ] for eid in _ctxs
    }}


def _recaptura_doble(_ctxs):
    return {"mediciones_por_evidencia": {
        eid: [_med("moire_fft", "recaptura", valor=0.12)] for eid in _ctxs
    }}


def _ia_doble(_ctxs):
    return {"mediciones_por_evidencia": {
        eid: [_med("ia_generada_prob", "ia_generada", valor=0.10)] for eid in _ctxs
    }}


def _motor_reglas_doble(_ctxs):
    return {"mediciones_por_evidencia": {
        eid: [
            _med("gps_en_ciudad", "gps_hora", valor_bool=True),
            _med("exif_gps_desvio", "gps_hora", valor=100.0),
        ] for eid in _ctxs
    }}


def _embeddings_doble(ctxs):
    vector = [1.0] + [0.0] * 767
    return {
        "mediciones_por_evidencia": {eid: [] for eid in ctxs},
        "embeddings": [
            {"evidencia_id": eid, "modelo_id": _uuid(6),
             "revision_modelo": "emb-rev-1", "embedding": vector}
            for eid in ctxs
        ],
    }


def _registro(explotar: str | None = None):
    registro = {
        "ctx_ok": _contexto_doble,
        "dup_ok": _duplicados_doble,
        "rec_ok": _recaptura_doble,
        "ia_ok": _ia_doble,
        "mr_ok": _motor_reglas_doble,
        "emb_ok": _embeddings_doble,
    }

    def _explota(_ctxs):
        raise ValueError("adaptador roto")

    if explotar:
        registro[explotar] = _explota
    return registro


def _deps(perfil, almacen, capturado, registro):
    def _coordinar(evidencia_id, original_bytes, **kwargs):
        escribir = kwargs["escribir_derivada"]
        confirmar = kwargs["confirmar_registro"]
        artefactos = []
        for tipo, modelo in (("redactada", MODELO_REDACCION), ("miniatura", None)):
            arte = escribir(evidencia_id, tipo, b"\x89PNG" + bytes(16),
                             ancho_px=8, alto_px=6, modelo_id=modelo)
            confirmar(arte["ruta_storage"])
            artefactos.append(arte)
        return {"evidencia_id": evidencia_id, "artefactos": artefactos,
                "ocr_entrega": None}

    def _fabrica(perfil_arg):
        return construir_productores_por_etapa(perfil_arg, registro)

    return {
        "tomar_analisis": lambda: trabajo_base(intento=1),
        "perfil_por_id": lambda _pid: perfil,
        "registrar_acceso": lambda *_a: None,
        "descargar_origen": lambda ids: [png() for _ in ids],
        "metadatos_por_evidencia": lambda ids: [
            {"coherentes": True, "hash_cliente": HASH_PNG, "hash_servidor": HASH_PNG}
            for _ in ids
        ],
        "origenes_por_evidencia": lambda ids: ["real"] * len(ids),
        "inspeccionar_integridad": inspeccionar_evidencias,
        "buscar_vecinos": lambda _ids: [],
        "productores_por_etapa": _fabrica,
        "llamar_pixelguard": _llamar_real,
        "persistir": lambda res, trab, perf: capturado.update(res),
        "completar": lambda _aid: None,
        "reintentar": lambda *_a: None,
        "marcar_incompleto": lambda *_a: None,
        "latir": lambda _aid: None,
        "coordinar_redaccion": _coordinar,
        "escribir_derivada": almacen.escribir_derivada,
        "confirmar_registro": almacen.confirmar_registro,
    }


def _llamar_real(originales, vecinos, perfil_recibido, mediciones=None,
                 origen="simulado", **kwargs):
    from qtpillo_worker.pixelguard import ejecutar_pixelguard

    kwargs.setdefault("evidencias_ids", [EV1, EV2])
    kwargs.setdefault("contextos_por_evidencia", {
        EV1: {"original": b"PNG", "origen_dato": "real"},
        EV2: {"original": b"PNG", "origen_dato": "real"},
    })
    return ejecutar_pixelguard(
        originales, vecinos, perfil_recibido, mediciones, origen, **kwargs
    )


def _por_etapa(etapas):
    return {e["etapa"]: e for e in etapas}


def _resumen_etapas(etapas):
    """Réplica verbatim de `resumenEtapas` (trazabilidad.logica.ts:82-91)."""
    return {
        "total": len(etapas),
        "ok": sum(1 for e in etapas if e["estado"] == "ok"),
        "fallidas": sum(1 for e in etapas if e["estado"] == "fallido"),
        "omitidas": sum(1 for e in etapas if e["estado"] == "omitida"),
        "pendientes": sum(1 for e in etapas if e["estado"] == "pendiente"),
    }


def test_costura_probabilistica_conteo_11_5():
    perfil = _perfil()
    almacen = AlmacenDerivadas()
    capturado: dict = {}
    decision = procesar_corrida(_deps(perfil, almacen, capturado, _registro()))

    assert decision.accion == "completar", decision
    etapas = capturado["etapas"]
    por_etapa = _por_etapa(etapas)

    # Cinco volteadas con su vía como detalle interno.
    vias = {
        "integridad": "deterministica_previa",
        "exif_gps": "deterministica_previa",
        "redaccion": "orquestacion_redaccion",
        "miniatura": "orquestacion_redaccion",
        "score": "calculo_agregacion",
    }
    for etapa, via in vias.items():
        assert por_etapa[etapa]["estado"] == "ok", por_etapa[etapa]
        assert por_etapa[etapa]["motivo_omision"] is None
        assert por_etapa[etapa]["error"] is None
        assert por_etapa[etapa]["metricas"]["via_ejecucion"] == via

    # Seis ejecutadas por adaptador.
    for etapa in EJECUTADAS:
        assert por_etapa[etapa]["estado"] == "ok", por_etapa[etapa]

    # Cinco no evaluadas de verdad: conservan estado y motivo.
    for etapa in NO_EVALUADAS:
        assert por_etapa[etapa]["estado"] == "omitida", por_etapa[etapa]
        assert por_etapa[etapa]["motivo_omision"] == "desactivada_por_configuracion"

    # Resumen backoffice (oráculo verbatim).
    resumen = _resumen_etapas(etapas)
    assert resumen["ok"] == 11
    assert resumen["omitidas"] == 5
    assert resumen["fallidas"] == 0
    assert resumen["total"] == 16

    # Invariante: ningún `ok`/`omitida` con error; `ok` sin motivo.
    for etapa in etapas:
        if etapa["estado"] in ("ok", "omitida"):
            assert etapa["error"] is None, etapa
        if etapa["estado"] == "ok":
            assert etapa["motivo_omision"] is None, etapa


def test_regresion_fail_closed_adaptador_que_falla():
    perfil = _perfil()
    almacen = AlmacenDerivadas()
    capturado: dict = {}
    # `det_ok` falla en runtime: la etapa debe quedar `fallido`, no `ok`.
    decision = procesar_corrida(
        _deps(perfil, almacen, capturado, _registro(explotar="det_ok"))
    )

    assert decision.accion == "completar", decision
    deteccion = _por_etapa(capturado["etapas"])["deteccion"]
    assert deteccion["estado"] == "fallido"
    assert deteccion["error"] is not None
    assert deteccion["trazabilidad"][0]["categoria_fallo"] == "fallo_productor"
    # El rojo real no se degrada ni se promueve.

    # Las cinco no evaluadas genuinas siguen omitidas.
    por_etapa = _por_etapa(capturado["etapas"])
    for etapa in ("splicing", "ocr_placa", "runt", "clasificacion_vlm"):
        assert por_etapa[etapa]["estado"] == "omitida", por_etapa[etapa]


def test_etapa_futura_con_clave_desconocida_sigue_omitida():
    """La regla general sub-reporta: una clave desconocida no voltea nada."""
    from qtpillo_pixelguard.pipeline import construir_registro_etapa

    etapas = [
        construir_registro_etapa(
            "deteccion", 9, "omitida",
            motivo_omision="desactivada_por_configuracion",
        )
    ]
    mediciones = {EV1: [_med("senal_futura_desconocida", "futura", valor=1.0)]}
    salida = reconciliar_etapas_ejecutadas_fuera_de_registro(etapas, mediciones, [])
    assert salida[0]["estado"] == "omitida"
    assert "via_ejecucion" not in (salida[0]["metricas"] or {})
