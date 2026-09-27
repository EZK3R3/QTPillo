"""Fábrica productiva de productores PixelGuard con degradación fail-closed."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any

from qtpillo_pixelguard.contratos import ProductorEjecutor


class ProductorNoDisponible(RuntimeError):
    """La implementación registrada para un productor no está disponible."""


ProductorCallable = Callable[[dict[str, dict[str, Any]]], dict[str, Any]]


def _productor_no_disponible(productor_id: str) -> ProductorCallable:
    def _fallar(_contextos: dict[str, dict[str, Any]]) -> dict[str, Any]:
        raise ProductorNoDisponible(
            f"productor {productor_id!r} no tiene adaptador de inferencia registrado"
        )

    # Marca distinguible para la verificación barata de capacidad (T3): permite
    # reportar lo declarado sin capacidad real sin ejecutar el productor ni
    # depender del texto de la excepción.
    _fallar.no_disponible = True
    return _fallar


def construir_productores_por_etapa(
    perfil: Any,
    registro: Mapping[str, ProductorCallable] | None = None,
    *,
    dinov2_modelo_dir: str | None = None,
    proveedores_ia: Mapping[str, Any] | None = None,
    catnet: Any | None = None,
    catnet_callbacks: Mapping[str, Any] | None = None,
) -> dict[str, list[ProductorEjecutor]]:
    """Materializa todas las declaraciones del perfil como ejecutores reales.

    El registro se indexa por ``productor_id``, ``modelo_clave`` o ``modelo_id``.
    La resolución sigue ese orden exacto. Una entrada
    ausente no se reemplaza por un productor vacío: se instala un ejecutor que
    falla y deja que el pipeline materialice las señales contractuales como
    ``fallida``. Así el resultado nunca parece válido por omisión de wiring.
    """

    implementaciones = dict(registro or {})
    recaptura_config = getattr(perfil, "recaptura", None) or {}
    if recaptura_config.get("modo") == "shadow":
        from .recaptura import RecapturaDetectorCPU
        detector_recaptura = RecapturaDetectorCPU(
            revision=recaptura_config["revision_autorizada"],
            licencia_aprobada=recaptura_config["licencia_aprobada"],
            timeout_ms_por_evidencia=recaptura_config["timeout_ms_por_evidencia"],
            timeout_ms_corrida=recaptura_config["timeout_ms_corrida"],
        )
        implementaciones.setdefault("recaptura_pantalla_shadow", detector_recaptura)
        implementaciones.setdefault("recaptura-qtpillo-fft-v1", detector_recaptura)
    elif recaptura_config.get("modo") == "desactivado":
        implementaciones.setdefault(
            "recaptura_pantalla_shadow", _productor_recaptura_desactivado
        )
        implementaciones.setdefault(
            "recaptura-qtpillo-fft-v1", _productor_recaptura_desactivado
        )
    ia_config = getattr(perfil, "ia_generada", None) or {}
    if ia_config.get("modo") == "shadow":
        from .ia_generada import IAGeneradaRemota, productor_ia_generada_desactivado
        if not proveedores_ia:
            # Fail-closed: sin callbacks de gobierno inyectados no se abre red.
            implementaciones.setdefault("ia_generada_remota_shadow", productor_ia_generada_desactivado)
            implementaciones.setdefault("innti-dev", productor_ia_generada_desactivado)
        else:
            adaptador = IAGeneradaRemota(
                servicio=ia_config.get("servicio", "innti-dev"),
                revision=ia_config["revision_autorizada"],
                prompt_version=ia_config["prompt_version"],
                api_key=str(proveedores_ia.get("api_key", "") or ""),
                transporte=proveedores_ia.get("transporte"),
                gobierno=proveedores_ia.get("gobierno"),
                timeout_ms_por_evidencia=ia_config["timeout_ms_por_evidencia"],
                timeout_ms_corrida=ia_config["timeout_ms_corrida"],
                version_dataset=proveedores_ia.get("version_dataset"),
                # Hosts del proveedor dueño de `api_key`, declarados por quien la eligió.
                hosts_aprobados=proveedores_ia.get("hosts_aprobados"),
            )
            implementaciones.setdefault("ia_generada_remota_shadow", adaptador)
            implementaciones.setdefault("innti-dev", adaptador)
    elif ia_config.get("modo") == "desactivado":
        from .ia_generada import productor_ia_generada_desactivado
        implementaciones.setdefault("ia_generada_remota_shadow", productor_ia_generada_desactivado)
        implementaciones.setdefault("innti-dev", productor_ia_generada_desactivado)
    splicing_config = getattr(perfil, "splicing", None) or {}
    if splicing_config:
        from .catnet import (
            CATNetProductor,
            FronteraCATNet,
            productor_catnet_desactivado,
        )
        modelo_catnet = _modelo_id_de(perfil, "splicing", "splicing-catnet")
        if splicing_config.get("modo") == "shadow" and catnet_callbacks:
            frontera = (
                catnet if catnet is not None and hasattr(catnet, "inferir")
                else FronteraCATNet(configuracion=catnet)
            )
            productor_catnet = CATNetProductor(
                frontera=frontera,
                modelo_id=modelo_catnet,
                escribir_derivada=catnet_callbacks.get("escribir_derivada"),
                confirmar_registro=catnet_callbacks.get("confirmar_registro"),
                borrar_derivada=catnet_callbacks.get("borrar_derivada"),
                log=catnet_callbacks.get("log"),
            )
            implementaciones.setdefault("catnet_splicing_shadow", productor_catnet)
            implementaciones.setdefault("splicing-catnet", productor_catnet)
        elif splicing_config.get("modo") == "shadow":
            # Sin callbacks de Storage/registro no se publica ni se mide: fail-closed.
            implementaciones.setdefault("catnet_splicing_shadow", productor_catnet_desactivado)
            implementaciones.setdefault("splicing-catnet", productor_catnet_desactivado)
        else:
            implementaciones.setdefault("catnet_splicing_shadow", productor_catnet_desactivado)
            implementaciones.setdefault("splicing-catnet", productor_catnet_desactivado)
        # TruFor permanece visible pero inactivo: causa licencia no aprobada.
        implementaciones.setdefault("splicing_trufor_shadow", _productor_trufor_desactivado)
        implementaciones.setdefault("splicing-trufor", _productor_trufor_desactivado)
    if dinov2_modelo_dir and "dinov2_embeddings" not in implementaciones:
        from .dinov2 import DinoV2Inferencia
        adaptador = DinoV2Inferencia(dinov2_modelo_dir)

        def _embeddings(ctxs: dict[str, dict[str, Any]]) -> dict[str, Any]:
            resultado = adaptador(ctxs)
            modelo_id = next(
                (prod.modelo_id for prod in perfil.productores_por_etapa.get("embeddings", ())
                 if prod.productor_id == "dinov2_embeddings"),
                None,
            )
            for item in resultado.get("embeddings", []):
                if item.get("modelo_id") is None:
                    item["modelo_id"] = modelo_id
            return resultado

        implementaciones["dinov2_embeddings"] = _embeddings
    # La señal near-duplicate consume la capacidad DINOv2 —el adaptador de
    # embeddings o su pre-siembra productiva—, no el adaptador en sí: registrar
    # el productor no puede depender de que este bloque haya construido el
    # adaptador. Sin capacidad DINOv2 se conserva el fail-closed del resolver.
    if dinov2_modelo_dir or "dinov2_embeddings" in implementaciones:
        implementaciones.setdefault("dinov2_near_duplicates", _productor_near_duplicates)
    # CA4 is a local deterministic producer, not a remote inference adapter.
    # Register it by both stable producer id and model key so historical and
    # enriched profile rows resolve to the same implementation.
    if "duplicados_hashes" not in implementaciones and "hash-phash-imagehash" not in implementaciones:
        from ...pixelguard import productor_duplicados_hashes
        implementaciones["duplicados_hashes"] = productor_duplicados_hashes
        implementaciones["hash-phash-imagehash"] = productor_duplicados_hashes
    if "contexto_geotemporal_reporte" not in implementaciones and "contexto-geotemporal-reporte" not in implementaciones:
        from qtpillo_pixelguard.senales import productor_contexto_geotemporal_reporte
        implementaciones["contexto_geotemporal_reporte"] = productor_contexto_geotemporal_reporte
        implementaciones["contexto-geotemporal-reporte"] = productor_contexto_geotemporal_reporte
    # gps_en_ciudad y exif_gps_desvio: el perfil los declara en el productor
    # `motor-reglas-pico-placa` (insumo `metadatos`). Evaluación determinística
    # sobre la ciudad asignada por la base y el EXIF saneado; sin pesos.
    if "motor-reglas-pico-placa" not in implementaciones:
        from qtpillo_pixelguard.senales import productor_ubicacion_reporte
        implementaciones["motor-reglas-pico-placa"] = productor_ubicacion_reporte
    salida: dict[str, list[ProductorEjecutor]] = {}
    for etapa, declaraciones in perfil.productores_por_etapa.items():
        ejecutores: list[ProductorEjecutor] = []
        for declaracion in declaraciones:
            implementacion = None
            for clave in (
                declaracion.productor_id,
                declaracion.modelo_clave,
                declaracion.modelo_id,
            ):
                if clave and clave in implementaciones:
                    implementacion = implementaciones[clave]
                    break
            if implementacion is None:
                implementacion = _productor_no_disponible(declaracion.productor_id)
            ejecutores.append(
                ProductorEjecutor(
                    declaracion=declaracion,
                    callable=implementacion,
                )
            )
        if ejecutores:
            salida[etapa] = ejecutores
    return salida


def _productor_recaptura_desactivado(
    contextos: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    return {
        "mediciones_por_evidencia": {
            evidencia_id: [{
                "clave": "moire_fft", "familia": "recaptura", "estado": "omitida",
                "motivo_omision": "desactivada_por_configuracion", "valor": None,
                "valor_bool": None, "confianza": None,
                "modelo_clave": "recaptura-qtpillo-fft-v1",
                "explicacion": "recaptura desactivada por configuración",
                "detalle": {
                    "estado_detector": "desactivada", "causa": "desactivada_por_configuracion",
                    "modo": "desactivado", "revision_modelo": "recaptura_fft_cpu.v1",
                    "productor_id": "recaptura_pantalla_shadow", "pipeline": "v7",
                    "origen_dato": str(ctx.get("origen_dato", "real")),
                },
            }]
            for evidencia_id, ctx in contextos.items()
        },
        "embeddings": [], "artefactos": [],
        "metricas": {"estado_detector": "desactivada"},
    }


def _productor_near_duplicates(
    contextos: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    from qtpillo_pixelguard.senales import evaluar_near_duplicates
    mediciones = {
        evidencia_id: [evaluar_near_duplicates(ctx, None, evidencia_id)]
        for evidencia_id, ctx in contextos.items()
    }
    return {"mediciones_por_evidencia": mediciones,
            "metricas": {"candidatos_consultados": sum(
                len((ctx.get("near_duplicates") or {}).get("candidatos", []))
                for ctx in contextos.values())}}


def _modelo_id_de(perfil: Any, etapa: str, modelo_clave: str) -> str:
    for declaracion in perfil.productores_por_etapa.get(etapa, ()):
        if getattr(declaracion, "modelo_clave", None) == modelo_clave:
            return str(declaracion.modelo_id)
    return "00000000-0000-4000-8000-000000000000"


def _productor_trufor_desactivado(
    contextos: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Stub explícito de TruFor: visible, inactivo y sin valor neutral fabricado."""
    mediciones = {
        evidencia_id: [{
            "clave": "trufor_prob", "familia": "splicing", "estado": "omitida",
            "motivo_omision": "desactivada_por_configuracion", "valor": None,
            "valor_bool": None, "confianza": None,
            "modelo_clave": "splicing-trufor",
            "explicacion": "splicing-trufor desactivada: licencia no aprobada",
            "detalle": {
                "estado_detector": "desactivada", "causa": "licencia_no_aprobada",
                "modo": "desactivado", "pipeline": "v9",
                "productor_id": "splicing_trufor_shadow",
                "origen_dato": str(ctx.get("origen_dato", "real")),
            },
        }]
        for evidencia_id, ctx in contextos.items()
    }
    return {
        "mediciones_por_evidencia": mediciones,
        "embeddings": [], "artefactos": [],
        "metricas": {"estado_detector": "desactivada"},
    }
