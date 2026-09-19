"""Reserva para inyectar paquetes puros y adaptadores; sin proceso de arranque."""

from __future__ import annotations

from typing import Any, Callable

from .adaptadores.fuentes.integridad import inspeccionar_evidencias
from .pixelguard import computar_phash, preparar_contextos_duplicados


def construir_productores_configurados(
    perfil: Any,
    *,
    registro: Any,
    configuracion_worker: Any,
    proveedores_ia: Any = None,
    catnet: Any = None,
    catnet_callbacks: Any = None,
) -> dict[str, list[Any]]:
    """Puente único de composición: config → fábrica → adaptador DINOv2."""
    from .adaptadores.inferencia import construir_productores_por_etapa

    kwargs: dict[str, Any] = {
        "registro": registro,
        "dinov2_modelo_dir": getattr(configuracion_worker, "dinov2_modelo_dir", None),
    }
    if proveedores_ia is not None:
        kwargs["proveedores_ia"] = proveedores_ia
    if catnet is not None:
        kwargs["catnet"] = catnet
    if catnet_callbacks is not None:
        kwargs["catnet_callbacks"] = catnet_callbacks
    return construir_productores_por_etapa(perfil, **kwargs)


def componer_dependencias(
    tomar_analisis: Callable[..., Any],
    perfil_por_id: Callable[..., Any],
    almacen: Any,
    repositorio: Any,
    llamar_pixelguard: Callable[..., Any],
    completar: Callable[..., Any],
    reintentar: Callable[..., Any],
    marcar_incompleto: Callable[..., Any],
    inspeccionar: Callable[..., Any] | None = None,
    metadatos_por_evidencia: Callable[..., Any] | None = None,
    origenes_por_evidencia: Callable[..., Any] | None = None,
    buscar_vecinos: Callable[..., Any] | None = None,
    latir: Callable[..., Any] | None = None,
    validar: Callable[..., Any] | None = None,
    calcular_phash: Callable[[bytes], int] | None = None,
    persistir_phash: Callable[[str, str], Any] | None = None,
    buscar_vecinos_estructurado: Callable[[str, int, int], list[dict[str, Any]]] | None = None,
    construir_productores: Callable[..., Any] | None = None,
    obtener_embedding_ca5: Callable[..., Any] | None = None,
    fijar_embedding_ca5: Callable[..., Any] | None = None,
    buscar_near_duplicates_ca5: Callable[..., Any] | None = None,
    generar_embeddings_ca5: Callable[..., Any] | None = None,
    configuracion_worker: Any | None = None,
    obtener_contexto_geotemporal_reporte: Callable[..., Any] | None = None,
    coordinar_contexto: Callable[..., Any] | None = None,
    persistir_contexto_geotemporal_reporte: Callable[..., Any] | None = None,
    preparar_benchmark_recaptura: Callable[..., Any] | None = None,
    registrar_evaluacion_corrida: Callable[..., Any] | None = None,
) -> dict[str, Callable[..., Any]]:
    """Inyecta paquetes puros + adaptadores para `procesar_corrida`.

    PixelGuard se invoca como callable puro (imágenes en memoria + perfil);
    el repositorio y el almacén son los únicos que tocan persistencia/Storage.
    Sin proceso de arranque: solo construcción de objetos.
    """
    deps = {
        "tomar_analisis": tomar_analisis,
        "perfil_por_id": perfil_por_id,
        "registrar_acceso": almacen.registrar_acceso,
        "descargar_origen": (
            lambda ids: [almacen.descargar_origen(eid) for eid in ids]
        ),
        "inspeccionar_integridad": inspeccionar or inspeccionar_evidencias,
        "metadatos_por_evidencia": metadatos_por_evidencia or (lambda _ids: []),
        "origenes_por_evidencia": origenes_por_evidencia,
        "buscar_vecinos": buscar_vecinos or (lambda _ids: []),
        "llamar_pixelguard": llamar_pixelguard,
        "persistir": repositorio.persistir_resultado,
        "completar": completar,
        "reintentar": reintentar,
        "marcar_incompleto": marcar_incompleto,
        "latir": latir or (lambda _aid: None),
    }
    if validar is not None:
        deps["validar"] = validar
    if (
        callable(persistir_phash)
        and callable(buscar_vecinos_estructurado)
    ):
        deps["preparar_duplicados"] = (
            lambda ids, originales, perfil, metas=None: preparar_contextos_duplicados(
                ids,
                originales,
                perfil,
                metadatos=metas,
                calcular=calcular_phash or computar_phash,
                persistir=persistir_phash,
                buscar=buscar_vecinos_estructurado,
            )
        )
    if construir_productores is not None:
        deps["productores_por_etapa"] = construir_productores
    for nombre, callable_ in (
        ("obtener_embedding_ca5", obtener_embedding_ca5),
        ("fijar_embedding_ca5", fijar_embedding_ca5),
        ("buscar_near_duplicates_ca5", buscar_near_duplicates_ca5),
        ("generar_embeddings_ca5", generar_embeddings_ca5),
    ):
        if callable(callable_):
            deps[nombre] = callable_
    if configuracion_worker is not None:
        deps["configuracion_worker"] = configuracion_worker
        puertos_contexto_geotemporal = (
            obtener_contexto_geotemporal_reporte,
            coordinar_contexto,
            persistir_contexto_geotemporal_reporte,
        )
        if any(puerto is not None for puerto in puertos_contexto_geotemporal) and not all(
            callable(puerto) for puerto in puertos_contexto_geotemporal
        ):
            raise ValueError("puertos_contexto_geotemporal_incompletos")
        if not all(callable(puerto) for puerto in puertos_contexto_geotemporal):
            raise ValueError("puertos_contexto_geotemporal_no_inyectados")
    if obtener_contexto_geotemporal_reporte is not None:
        if not callable(obtener_contexto_geotemporal_reporte):
            raise ValueError("obtener_contexto_geotemporal_reporte_invalido")
        deps["obtener_contexto_geotemporal_reporte"] = obtener_contexto_geotemporal_reporte
    if coordinar_contexto is not None:
        if not callable(coordinar_contexto):
            raise ValueError("coordinar_contexto_invalido")
        deps["coordinar_contexto"] = coordinar_contexto
    if persistir_contexto_geotemporal_reporte is not None:
        if not callable(persistir_contexto_geotemporal_reporte):
            raise ValueError("persistir_contexto_geotemporal_reporte_invalido")
        deps["persistir_contexto_geotemporal_reporte"] = persistir_contexto_geotemporal_reporte
    if preparar_benchmark_recaptura is not None:
        deps["preparar_benchmark_recaptura"] = preparar_benchmark_recaptura
    if registrar_evaluacion_corrida is not None:
        deps["registrar_evaluacion_corrida"] = registrar_evaluacion_corrida
    return deps
