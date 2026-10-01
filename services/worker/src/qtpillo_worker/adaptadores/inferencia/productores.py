"""Fábrica productiva de productores PixelGuard con degradación fail-closed."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any

from qtpillo_pixelguard.contratos import ProductorDeclaracion, ProductorEjecutor


class ProductorNoDisponible(RuntimeError):
    """Compat: excepción histórica del productor sin adaptador.

    La ruta sin adaptador ya no la lanza: materializa mediciones `omitida` con
    causa (CA-productores-sin-adaptador). Se conserva exportada para no romper
    importadores históricos.
    """


ProductorCallable = Callable[[dict[str, dict[str, Any]]], dict[str, Any]]

#: Causa distintiva por `modelo_clave` para un productor declarado sin adaptador.
#: No introduce taxonomía: es texto de explicación; el motivo contractual sigue
#: siendo `desactivada_por_configuracion` y el slug interno `adaptador_no_disponible`.
CAUSA_SIN_ADAPTADOR_POR_MODELO: dict[str, str] = {
    "deteccion-objetos": (
        "modelo pendiente de aprovisionamiento/licencia "
        "(placeholder [RF-DETR o D-FINE, A FIJAR EN APPLY])"
    ),
    "redaccion-egoblur-gen2": "sin adaptador implementado",
    "ocr-fast-alpr": "sin adaptador implementado",
}

_CAUSA_SIN_ADAPTADOR_DEFAULT = "sin adaptador implementado"

#: Claves de productores cuya ejecución real vive en el puente post-boundary de
#: `coordinar_redaccion` (VLM innti / OCR Plate Recognizer), no en el pipeline.
#: Sus stubs de «sin adaptador» NO deben emitir la medición omitida: colisionaría
#: en `fusionar_mediciones` con la medición evaluada que inyecta el puente.
#: `deteccion-objetos` convive en el perfil v12 y emitiría la misma omitida.
CLAVES_EJECUCION_DIFERIDA: frozenset[str] = frozenset({
    "vlm-innti-dev",
    "vlm-innti-dsp",
    "ocr-plate-recognizer",
    "deteccion-objetos",
})


def _causa_sin_adaptador(modelo_clave: Any) -> str:
    """Causa legible por modelo; default con la clave para modelos futuros."""
    if isinstance(modelo_clave, str) and modelo_clave:
        return CAUSA_SIN_ADAPTADOR_POR_MODELO.get(
            modelo_clave, f"{_CAUSA_SIN_ADAPTADOR_DEFAULT}: {modelo_clave}"
        )
    return _CAUSA_SIN_ADAPTADOR_DEFAULT


def _productor_no_disponible(
    declaracion: ProductorDeclaracion,
    familias_por_senal: Mapping[str, str] | None = None,
    *,
    sin_mediciones: bool = False,
) -> ProductorCallable:
    """Stub omitido para una capacidad declarada sin adaptador registrado.

    Regla general (presente y futuro): un productor declarado sin adaptador no
    fabrica valores ni pinta un fallo. Retorna mediciones `omitida` con causa
    distinguible por modelo. La marca `no_disponible=True` queda como única
    autoridad para que el pipeline colapse la etapa a `omitida` sin ejecutar ni
    parsear excepciones.

    Con ``sin_mediciones=True`` (claves diferidas al puente post-boundary) el
    stub conserva `senales_omitidas`/`trazabilidad`/métricas pero entrega
    ``mediciones_por_evidencia`` VACÍAS: la señal real la produce el puente y
    una omitida ficticia colisionaría en la fusión.
    """
    familias = dict(familias_por_senal or {})
    causa = _causa_sin_adaptador(getattr(declaracion, "modelo_clave", None))
    productor_id = str(getattr(declaracion, "productor_id", "") or "")
    modelo_clave = getattr(declaracion, "modelo_clave", None)
    senales = tuple(getattr(declaracion, "senales_esperadas", ()) or ())

    def _omitir(contextos: dict[str, dict[str, Any]]) -> dict[str, Any]:
        if sin_mediciones:
            mediciones_por_evidencia: dict[str, list[dict[str, Any]]] = {
                evidencia_id: [] for evidencia_id in contextos
            }
            return {
                "mediciones_por_evidencia": mediciones_por_evidencia,
                "embeddings": [],
                "artefactos": [],
                "metricas": {
                    "estado_detector": "no_disponible",
                    "causa": "adaptador_no_disponible",
                    "via_ejecucion": "orquestacion_worker",
                },
            }
        mediciones_por_evidencia: dict[str, list[dict[str, Any]]] = {}
        for evidencia_id, ctx in contextos.items():
            mediciones_por_evidencia[evidencia_id] = [
                {
                    "clave": senal,
                    "familia": familias.get(senal, "calidad"),
                    "estado": "omitida",
                    "motivo_omision": "desactivada_por_configuracion",
                    "valor": None,
                    "valor_bool": None,
                    "confianza": None,
                    "modelo_clave": modelo_clave,
                    "explicacion": f"{causa} (productor {productor_id})",
                    "detalle": {
                        "estado_detector": "no_disponible",
                        "causa": "adaptador_no_disponible",
                        "modo": "sin_adaptador",
                        "productor_id": productor_id,
                        "modelo_clave": modelo_clave,
                        "origen_dato": str(ctx.get("origen_dato") or "real"),
                    },
                }
                for senal in senales
            ]
        return {
            "mediciones_por_evidencia": mediciones_por_evidencia,
            "embeddings": [],
            "artefactos": [],
            "metricas": {
                "estado_detector": "no_disponible",
                "causa": "adaptador_no_disponible",
            },
        }

    _omitir.no_disponible = True
    return _omitir


def construir_productores_por_etapa(
    perfil: Any,
    registro: Mapping[str, ProductorCallable] | None = None,
    *,
    dinov2_modelo_dir: str | None = None,
    proveedores_ia: Mapping[str, Any] | None = None,
    catnet: Any | None = None,
    catnet_callbacks: Mapping[str, Any] | None = None,
    config_runt: Any | None = None,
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
                consultar_mapa=catnet_callbacks.get("consultar_mapa"),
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
    # RUNT simulado: solo se registra en modo `mock`. En `desactivado` no se
    # registra nada y el resolver instala el stub `_productor_no_disponible`, que
    # deja la etapa `omitida/desactivada_por_configuracion` sin ejecutar el
    # generador (fail-closed). Se registra por productor_id y por modelo_clave
    # para cubrir perfiles históricos y enriquecidos.
    if config_runt is not None and getattr(config_runt, "modo", "mock") == "mock":
        from .runt_mock import (
            MODELO_RUNT_MOCK,
            PRODUCTOR_RUNT_MOCK,
            productor_runt_mock,
        )
        implementaciones.setdefault(PRODUCTOR_RUNT_MOCK, productor_runt_mock)
        implementaciones.setdefault(MODELO_RUNT_MOCK, productor_runt_mock)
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
    familias_por_senal = {
        clave: str(configuracion["familia"])
        for clave, configuracion in (getattr(perfil, "umbrales", {}) or {}).items()
        if isinstance(configuracion, dict) and configuracion.get("familia")
    }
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
                implementacion = _productor_no_disponible(
                    declaracion, familias_por_senal,
                    sin_mediciones=(
                        getattr(declaracion, "modelo_clave", None) in CLAVES_EJECUCION_DIFERIDA
                    ),
                )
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
