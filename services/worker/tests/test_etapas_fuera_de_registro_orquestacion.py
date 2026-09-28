"""CA-estado-etapas-analisis/T2: re-aplicación post-fusión en `procesar_corrida`.

Los artefactos `redactada`/`miniatura` de `coordinar_redaccion` se fusionan
DESPUÉS de `llamar_pixelguard`, así que el pipeline solo no puede verlos. La
orquestación re-aplica el helper con los artefactos combinados: las etapas
`redaccion`/`miniatura` omitidas con evidencia se reportan `ok` con
`metricas.via_ejecucion=orquestacion_redaccion`; las etapas sin evidencia siguen
`omitida`. Sin red, sin base y sin `.env.remota.local`.
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "packages", "pixelguard", "src")))
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "packages", "pixelguard", "tests")))

from qtpillo_worker.adaptadores.fuentes.integridad import inspeccionar_evidencias  # noqa: E402
from qtpillo_worker.adaptadores.storage import AlmacenDerivadas  # noqa: E402
from qtpillo_worker.orquestacion.analisis import procesar_corrida  # noqa: E402

from qtpillo_pixelguard.contratos import OutcomeCorrida  # noqa: E402
from qtpillo_pixelguard.perfil import cargar_perfil  # noqa: E402
from qtpillo_pixelguard.pipeline import (  # noqa: E402
    construir_registro_etapa,
    construir_resultado,
)
from qtpillo_pixelguard.score import calcular_evidencia  # noqa: E402

from test_frontera_contractual import (  # noqa: E402
    EV1,
    EV2,
    mediciones_evidencia,
    perfil_valido,
)
from test_frontera_pixelguard import trabajo_base  # noqa: E402
from test_senales_integridad_worker import png  # noqa: E402

HASH_PNG = "2bccf83d988ac1eec92c1daed239ad9aefdc88171394de939598a81e66871ab4"
MODELO_REDACCION = "505e425d-9083-4980-bfc8-b8ec71160b49"

ETAPAS = [
    "integridad", "redaccion", "miniatura", "deteccion",
    "ocr_placa", "runt", "clasificacion_vlm", "score",
]
ETAPAS_SIN_EVIDENCIA = ("deteccion", "ocr_placa", "runt", "clasificacion_vlm")


def _perfil():
    data = perfil_valido(minimo_senales=1, familias_obligatorias=[])
    data["pipeline"]["etapas"] = ETAPAS
    # Sin productores declarados: las etapas quedan omitidas por configuración.
    data["modelos"] = []
    return cargar_perfil(data)


def _etapas_omitidas(perfil):
    return [
        construir_registro_etapa(
            etapa, orden, "omitida",
            iniciado_en="2026-09-28T10:00:00+00:00",
            finalizado_en="2026-09-28T10:00:01+00:00",
            motivo_omision="desactivada_por_configuracion",
        )
        for orden, etapa in enumerate(perfil.pipeline_etapas, start=1)
    ]


def _pixelguard_omitido(originales, vecinos, perfil_recibido, mediciones=None,
                        origen="simulado", **kwargs):
    """Devuelve un resultado válido con `redaccion`/`miniatura` omitidas."""
    if mediciones is None:
        mediciones = {EV1: mediciones_evidencia(), EV2: mediciones_evidencia()}
    calc = [
        calcular_evidencia(eid, mediciones_evidencia(), perfil_recibido)
        for eid in (EV1, EV2)
    ]
    return construir_resultado(
        perfil_recibido, calc, _etapas_omitidas(perfil_recibido),
        origen_dato=origen,
    )


def _deps(perfil, almacen, capturado):
    def _coordinar(evidencia_id, original_bytes, **kwargs):
        escribir = kwargs["escribir_derivada"]
        confirmar = kwargs["confirmar_registro"]
        artefactos = []
        for tipo, modelo in (("redactada", MODELO_REDACCION), ("miniatura", None)):
            arte = escribir(
                evidencia_id, tipo, b"\x89PNG" + bytes(16),
                ancho_px=8, alto_px=6, modelo_id=modelo,
            )
            confirmar(arte["ruta_storage"])
            artefactos.append(arte)
        return {"evidencia_id": evidencia_id, "artefactos": artefactos,
                "ocr_entrega": None}

    return {
        "tomar_analisis": lambda: trabajo_base(),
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
        "llamar_pixelguard": _pixelguard_omitido,
        "persistir": lambda res, trab, perf: capturado.update(res),
        "completar": lambda _aid: None,
        "reintentar": lambda *_a: None,
        "marcar_incompleto": lambda *_a: None,
        "latir": lambda _aid: None,
        "coordinar_redaccion": _coordinar,
        "escribir_derivada": almacen.escribir_derivada,
        "confirmar_registro": almacen.confirmar_registro,
    }


def _por_etapa(etapas):
    return {e["etapa"]: e for e in etapas}


def test_artefactos_fusionados_voltean_redaccion_y_miniatura():
    perfil = _perfil()
    almacen = AlmacenDerivadas()
    capturado: dict = {}
    decision = procesar_corrida(_deps(perfil, almacen, capturado))

    assert decision.accion == "completar", decision
    por_etapa = _por_etapa(capturado["etapas"])
    for etapa in ("redaccion", "miniatura"):
        assert por_etapa[etapa]["estado"] == "ok", por_etapa[etapa]
        assert por_etapa[etapa]["motivo_omision"] is None
        assert por_etapa[etapa]["error"] is None
        assert por_etapa[etapa]["metricas"]["via_ejecucion"] == "orquestacion_redaccion"
    # Las etapas sin evidencia siguen omitidas con su motivo.
    for etapa in ETAPAS_SIN_EVIDENCIA:
        assert por_etapa[etapa]["estado"] == "omitida", por_etapa[etapa]
        assert por_etapa[etapa]["motivo_omision"] == "desactivada_por_configuracion"
    # Invariante estado-error.
    for etapa in capturado["etapas"]:
        if etapa["estado"] in ("ok", "omitida"):
            assert etapa["error"] is None


def test_sin_artefactos_no_se_inventa_redaccion():
    """Redacción sin artefactos (fallo o sin puerto) no produce `ok`."""
    perfil = _perfil()
    almacen = AlmacenDerivadas()
    capturado: dict = {}
    deps = _deps(perfil, almacen, capturado)

    def _coordinar_falla(*_a, **_k):
        raise RuntimeError("redacción caída")

    deps["coordinar_redaccion"] = _coordinar_falla
    decision = procesar_corrida(deps)

    # La corrida sigue su tratamiento existente (no completa el score global).
    assert decision.accion != "completar"
    por_etapa = _por_etapa(capturado.get("etapas", []))
    assert "redaccion" not in por_etapa or por_etapa["redaccion"]["estado"] != "ok"


def test_etapas_deterministicas_tambien_reconciliadas_por_el_pipeline():
    """La costura completa: integridad (señales) y score (agregado) se voltean."""
    perfil = _perfil()
    almacen = AlmacenDerivadas()
    capturado: dict = {}
    deps = _deps(perfil, almacen, capturado)
    # El stub devuelve etapas omitidas; el pipeline real de la orquestación
    # reconcilia integridad/score antes de la fusión de artefactos.
    deps["llamar_pixelguard"] = _pixelguard_con_reconciliacion_real(perfil)
    decision = procesar_corrida(deps)

    assert decision.accion == "completar", decision
    por_etapa = _por_etapa(capturado["etapas"])
    assert por_etapa["integridad"]["estado"] == "ok"
    assert por_etapa["score"]["estado"] == "ok"


def _pixelguard_con_reconciliacion_real(perfil):
    """Stub que ejercita `componer_corrida` real (legacy) con mediciones."""
    from qtpillo_pixelguard.pipeline import componer_corrida

    def _llamar(originales, vecinos, perfil_recibido, mediciones=None,
                origen="simulado", **kwargs):
        resultado = componer_corrida(
            perfil_recibido, mediciones, None,
            intento=1, origen_dato=origen,
            ejecutores={},
        )
        assert isinstance(resultado, dict) and not isinstance(resultado, OutcomeCorrida)
        return resultado

    return _llamar
