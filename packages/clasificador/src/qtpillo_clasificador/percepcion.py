"""Percepción: prepara la solicitud visual y convierte la respuesta del proveedor en hechos validados.

Una salida inválida no se normaliza ni se convierte en hechos: se rechaza con `HechosInvalidos` y un
diagnóstico seguro. La extracción vacía es un resultado válido. El texto y las instrucciones de la imagen
y del proveedor son siempre datos, nunca órdenes.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from qtpillo_clasificador.contratos import ContratoInvalido, HechosInvalidos, validar_contrato
from qtpillo_clasificador.puertos import ProveedorPercepcion
from qtpillo_clasificador.validacion import (
    errores_cardinalidad,
    errores_catalogo,
    errores_soporte_por_evidencia,
    errores_soportes,
)
from qtpillo_clasificador.video_temporal import errores_manifiesto_video, validar_salida_video


def componer_solicitud_visual(
    *,
    extraccion_id: object,
    modelo_id: object,
    prompt_version: str,
    catalogo_version: int,
    evidencias: Iterable[Mapping[str, Any]],
    catalogo: Iterable[Mapping[str, Any]],
) -> dict[str, Any]:
    """Manifiesto seguro de la invocación visual: no lleva bytes, URLs firmadas ni datos personales."""
    payload: dict[str, Any] = {
        "schema_version": "neurocnt_solicitud_visual.v1",
        "extraccion_id": extraccion_id if isinstance(extraccion_id, str) else str(extraccion_id),
        "modelo_id": modelo_id if isinstance(modelo_id, str) else str(modelo_id),
        "prompt_version": prompt_version,
        "schema_salida": "neurocnt_hechos_visuales.v1",
        "catalogo_version": catalogo_version,
        "evidencias": [dict(evidencia) for evidencia in evidencias],
        "catalogo": [dict(entrada) for entrada in catalogo],
    }
    validar_contrato("solicitud_visual", payload)
    return payload


def extraer_hechos(solicitud: Mapping[str, Any], *, proveedor: ProveedorPercepcion) -> dict[str, Any]:
    """Invoca al proveedor visual y valida estructura, catálogo, cardinalidad y soportes sin normalizar.

    Un soporte por evidencia y por hecho: la extracción que no cumple se rechaza antes de persistir.
    """
    crudo = proveedor.observar(solicitud)
    if not isinstance(crudo, Mapping):
        raise HechosInvalidos(detalle={"errores": ("respuesta_no_mapeable",)})
    payload = dict(crudo)
    try:
        validar_contrato("hechos_visuales", payload)
    except ContratoInvalido as exc:
        raise HechosInvalidos(detalle={"esquema": tuple(exc.detalle.get("errores", ()))}) from exc

    hechos: Sequence[Mapping[str, Any]] = payload.get("hechos") or []
    catalogo: Sequence[Mapping[str, Any]] = solicitud.get("catalogo") or []
    evidencias = solicitud.get("evidencias") or []
    errores: list[str] = []
    errores.extend(errores_catalogo(hechos, catalogo=catalogo))
    errores.extend(errores_cardinalidad(hechos, catalogo=catalogo))
    errores.extend(errores_soportes(hechos, evidencias=evidencias))
    errores.extend(errores_soporte_por_evidencia(hechos))
    if errores:
        raise HechosInvalidos(detalle={"errores": tuple(errores)})
    return payload


def componer_solicitud_video(
    *,
    extraccion_id: object,
    modelo_id: object,
    prompt_version: str = "neurocnt-percepcion-video.v2",
    catalogo_version: int = 1,
    evidencias: Iterable[Mapping[str, Any]],
    catalogo: Iterable[Mapping[str, Any]],
    duracion_clip_ms: int,
) -> dict[str, Any]:
    """Manifiesto seguro de la invocación de video: superconjunto con duración y evidencia de clip.

    Conserva la forma de ``neurocnt_solicitud_visual.v1`` (mismo ``schema_version``) pero declara
    ``schema_salida`` = ``neurocnt_hechos_video.v1``. No lleva bytes, URLs firmadas ni datos
    personales. Un manifiesto sin exactamente una evidencia de video se rechaza.
    """
    payload: dict[str, Any] = {
        "schema_version": "neurocnt_solicitud_visual.v1",
        "extraccion_id": extraccion_id if isinstance(extraccion_id, str) else str(extraccion_id),
        "modelo_id": modelo_id if isinstance(modelo_id, str) else str(modelo_id),
        "prompt_version": prompt_version,
        "schema_salida": "neurocnt_hechos_video.v1",
        "catalogo_version": catalogo_version,
        "duracion_clip_ms": duracion_clip_ms,
        "evidencias": [dict(evidencia) for evidencia in evidencias],
        "catalogo": [dict(entrada) for entrada in catalogo],
    }
    errores = errores_manifiesto_video(payload)
    if errores:
        raise ContratoInvalido(detalle={"contrato": "solicitud_video", "errores": tuple(errores)})
    return payload


def extraer_hechos_video(solicitud: Mapping[str, Any], *, proveedor: ProveedorPercepcion) -> dict[str, Any]:
    """Invoca al proveedor de video y valida el superconjunto (hechos imagen + temporales).

    Reutiliza la cadena de validación de imagen para ``hechos`` y añade la validación temporal
    dedicada. Una salida inválida nunca se normaliza ni se convierte en vacío.
    """
    crudo = proveedor.observar(solicitud)
    if not isinstance(crudo, Mapping):
        raise HechosInvalidos(detalle={"errores": ("respuesta_no_mapeable",)})
    return validar_salida_video(crudo, solicitud)


__all__ = ["componer_solicitud_video", "componer_solicitud_visual", "extraer_hechos", "extraer_hechos_video"]
