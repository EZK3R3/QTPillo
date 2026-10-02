"""Validación del superconjunto de hechos de video: hechos de imagen + hechos temporales.

El contrato ``neurocnt_hechos_video.v1`` reutiliza verbatim el vocabulario de hechos de imagen
(mismas 5 claves, mismos tipos y valores) y añade la duración del clip y los hechos temporales.
Este módulo comprueba lo que el esquema no puede expresar por sí solo:

- el tiempo de un hecho temporal queda dentro de la duración del clip (instante o intervalo);
- el intervalo no está invertido (``inicio_ms <= fin_ms``);
- cada fotograma cita una evidencia **entregada** en el manifiesto y su ``t_ms`` cae dentro de
  la duración;
- ``indeterminado`` conserva ``tiempo`` y ``fotogramas`` (región temporal examinada) aunque el
  ``valor`` sea nulo, espejo de la bbox ``[0,0,1,1]`` de imagen;
- ningún texto temporal transcribe código/literal CNT, placa completa, lenguaje sancionatorio ni
  razonamiento interno.

Una salida inválida nunca se normaliza: se rechaza con ``HechosInvalidos`` y motivos seguros
(rutas y códigos, nunca el valor rechazado ni texto del proveedor). La extracción vacía
(``hechos == []`` y ``hechos_temporales == []``) es un resultado válido: completado sin hechos.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from qtpillo_clasificador.contratos import ContratoInvalido, HechosInvalidos, validar_contrato
from qtpillo_clasificador.validacion import errores_cardinalidad, errores_catalogo, errores_soportes

#: Catálogo de hechos v1 (orden estable): 5 claves de imagen verbatim + 10 observacionales
#: temporales que permiten valorar las 10 conductas de video sin que el VLM emita código jurídico.
CLAVES_CATALOGO: tuple[str, ...] = (
    "conductor.casco",
    "vehiculo.tipo",
    "vehiculo.posicion",
    "calzada.bloqueada",
    "personas.cantidad",
    "adelantamiento.trayectoria",
    "sentido.contrario_indicio",
    "detencion.pasajeros_lugar",
    "peaton.cruce_relacion",
    "senal.detencion_secuencia",
    "ceda_paso.conducta",
    "espacio.prohibido_trayectoria",
    "adelantamiento.lugar_restringido",
    "senal_agente.respuesta",
    "emergencia.respuesta",
)

#: Duración mínima y máxima de un clip (coherente con el límite CA-2 de 1–23 s).
DURACION_MIN_MS = 1000
DURACION_MAX_MS = 23000

#: Tipado declarado por clave para un hecho determinado (espejo del catálogo v1).
_TIPO_POR_CLAVE: dict[str, str] = {
    "conductor.casco": "texto",
    "vehiculo.tipo": "texto",
    "vehiculo.posicion": "texto",
    "calzada.bloqueada": "booleano",
    "personas.cantidad": "numero",
    "adelantamiento.trayectoria": "texto",
    "sentido.contrario_indicio": "booleano",
    "detencion.pasajeros_lugar": "texto",
    "peaton.cruce_relacion": "texto",
    "senal.detencion_secuencia": "texto",
    "ceda_paso.conducta": "texto",
    "espacio.prohibido_trayectoria": "texto",
    "adelantamiento.lugar_restringido": "texto",
    "senal_agente.respuesta": "texto",
    "emergencia.respuesta": "texto",
}

#: Valores permitidos por clave cuando el catálogo los restringe (`personas.cantidad` es abierto).
_VALORES_PERMITIDOS: dict[str, tuple[Any, ...] | None] = {
    "conductor.casco": ("presente", "ausente"),
    "vehiculo.tipo": ("motocicleta", "automovil", "camion", "bus", "bicicleta", "otro"),
    "vehiculo.posicion": ("calzada", "anden", "cicloruta", "zona_prohibida", "otro"),
    "calzada.bloqueada": (True, False),
    "personas.cantidad": None,
    "adelantamiento.trayectoria": ("por_derecha", "entre_vehiculos", "otro"),
    "sentido.contrario_indicio": (True, False),
    "detencion.pasajeros_lugar": ("lugar_no_demarcado", "paradero_autorizado", "otro"),
    "peaton.cruce_relacion": ("en_cruce", "fuera_cruce", "otro"),
    "senal.detencion_secuencia": ("roja", "amarilla", "pare", "rojo_intermitente"),
    "ceda_paso.conducta": ("reduce", "detiene", "continua_sin_ceder", "otro"),
    "espacio.prohibido_trayectoria": (
        "acera", "plaza", "via_peatonal", "separador", "berma",
        "canalizacion", "zona_verde", "via_no_motorizados", "otro",
    ),
    "adelantamiento.lugar_restringido": (
        "berma", "tunel", "puente", "curva", "paso_nivel",
        "cruce_no_regulado", "cima_cuesta", "senal_restriccion", "otro",
    ),
    "senal_agente.respuesta": ("atiende", "no_atiende", "otro"),
    "emergencia.respuesta": ("orilla", "detiene", "continua", "otro"),
}

#: Espejo de los patrones impropios del adaptador visual: códigos, lenguaje sancionatorio y placas.
_PATRONES_IMPROPIOS = (
    re.compile(r"\b[A-Fa-f](?:\.?\s?)\d{2}\b", re.IGNORECASE),
    re.compile(r"\b(?:c[oó]digo|literal)\s+(?:cnt|[A-Fa-f](?:\.?\s?)\d{2})\b", re.IGNORECASE),
    re.compile(r"\b(?:recomendaci[oó]n|multa|comparendo|sanci[oó]n|infracci[oó]n)\b", re.IGNORECASE),
    re.compile(r"\b(?:cadena\s+de\s+pensamiento|chain\s+of\s+thought|razonamiento\s+interno)\b", re.IGNORECASE),
    re.compile(r"\b[A-Z]{3}(?:-?\d{3}|\d{2}[A-Z])\b", re.IGNORECASE),
)

_UUID_RE = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
_MIMES_VIDEO = frozenset({"video/mp4", "video/webm"})
_MIMES_IMAGEN = frozenset({"image/jpeg", "image/png", "image/webp"})
_MAX_CLIP_BYTES = 33554432


def _es_entero(valor: object) -> bool:
    return isinstance(valor, int) and not isinstance(valor, bool)


def _tipo_coincide(tipo: str | None, valor: object) -> bool:
    if tipo == "texto":
        return isinstance(valor, str)
    if tipo == "booleano":
        return isinstance(valor, bool)
    if tipo == "numero":
        return isinstance(valor, (int, float)) and not isinstance(valor, bool)
    return False


def _ids_evidencias(evidencias: Iterable[object]) -> set[str]:
    ids: set[str] = set()
    for evidencia in evidencias:
        if isinstance(evidencia, Mapping):
            ids.add(str(evidencia.get("evidencia_id")))
        else:
            ids.add(str(evidencia))
    return ids


def _errores_tiempo(tiempo: object, duracion: int | None, ruta: str) -> list[str]:
    """Exactamente una variante de tiempo, localizable dentro de la duración del clip."""
    if not isinstance(tiempo, Mapping):
        return [f"{ruta}.tiempo_faltante"]
    tiene_instante = "instante_ms" in tiempo
    tiene_intervalo = "intervalo" in tiempo
    if tiene_instante == tiene_intervalo:  # ninguna o ambas: no hay una única variante localizable
        return [f"{ruta}.tiempo_faltante"]
    if tiene_instante:
        instante = tiempo.get("instante_ms")
        if not _es_entero(instante) or instante < 0 or (duracion is not None and instante > duracion):
            return [f"{ruta}.tiempo_fuera_duracion"]
        return []
    intervalo = tiempo.get("intervalo")
    if not isinstance(intervalo, Mapping):
        return [f"{ruta}.intervalo_invertido"]
    inicio, fin = intervalo.get("inicio_ms"), intervalo.get("fin_ms")
    if not _es_entero(inicio) or not _es_entero(fin) or inicio < 0 or fin < 0:
        return [f"{ruta}.tiempo_fuera_duracion"]
    if inicio > fin:
        return [f"{ruta}.intervalo_invertido"]
    if duracion is not None and fin > duracion:
        return [f"{ruta}.tiempo_fuera_duracion"]
    return []


def _errores_fotogramas(fotogramas: object, entregadas: set[str], duracion: int | None, ruta: str) -> list[str]:
    if not isinstance(fotogramas, list) or not fotogramas:
        return [f"{ruta}.fotogramas_vacios"]
    errores: list[str] = []
    for posicion, fotograma in enumerate(fotogramas):
        base = f"{ruta}.fotogramas[{posicion}]"
        if not isinstance(fotograma, Mapping):
            errores.append(f"{base}.fotograma_desconocido")
            continue
        if str(fotograma.get("evidencia_id")) not in entregadas:
            errores.append(f"{base}.fotograma_desconocido")
        t_ms = fotograma.get("t_ms")
        if not _es_entero(t_ms) or t_ms < 0 or (duracion is not None and t_ms > duracion):
            errores.append(f"{base}.fotograma_fuera_duracion")
    return errores


def errores_temporales(
    hechos_temporales: Sequence[Mapping[str, Any]],
    duracion_clip_ms: object,
    evidencias: Iterable[object],
) -> list[str]:
    """Motivos seguros de rechazo de los hechos temporales (rutas y códigos, nunca valores)."""
    entregadas = _ids_evidencias(evidencias)
    duracion = duracion_clip_ms if _es_entero(duracion_clip_ms) and duracion_clip_ms >= 0 else None
    errores: list[str] = []
    for posicion, hecho in enumerate(hechos_temporales or []):
        ruta = f"hechos_temporales[{posicion}]"
        if not isinstance(hecho, Mapping):
            errores.append(f"{ruta}.hecho_invalido")
            continue
        clave = hecho.get("clave")
        if clave not in CLAVES_CATALOGO:
            errores.append(f"{ruta}.clave_desconocida")
        indeterminado = hecho.get("indeterminado")
        valor = hecho.get("valor")
        if indeterminado is True:
            if valor is not None:
                errores.append(f"{ruta}.valor_tipo_invalido")
        elif indeterminado is False:
            if valor is None or not _tipo_coincide(_TIPO_POR_CLAVE.get(clave), valor):
                errores.append(f"{ruta}.valor_tipo_invalido")
            else:
                permitidos = _VALORES_PERMITIDOS.get(clave)
                if permitidos is not None and valor not in permitidos:
                    errores.append(f"{ruta}.valor_tipo_invalido")
        errores.extend(_errores_tiempo(hecho.get("tiempo"), duracion, ruta))
        errores.extend(_errores_fotogramas(hecho.get("fotogramas"), entregadas, duracion, ruta))
        descripcion = hecho.get("descripcion")
        if isinstance(descripcion, str) and any(patron.search(descripcion) for patron in _PATRONES_IMPROPIOS):
            errores.append(f"{ruta}.descripcion_impropia")
    return errores


def _errores_impropios_hechos(hechos: Sequence[Mapping[str, Any]]) -> list[str]:
    """Los soportes de los hechos de imagen no pueden transcribir contenido impropio."""
    errores: list[str] = []
    for posicion, hecho in enumerate(hechos or []):
        for indice, soporte in enumerate(hecho.get("soportes") or []):
            descripcion = soporte.get("descripcion") if isinstance(soporte, Mapping) else None
            if isinstance(descripcion, str) and any(patron.search(descripcion) for patron in _PATRONES_IMPROPIOS):
                errores.append(f"hechos[{posicion}].soportes[{indice}].descripcion_impropia")
    return errores


def validar_salida_video(salida: object, solicitud: Mapping[str, Any]) -> dict[str, Any]:
    """Valida el superconjunto de video completo; devuelve el payload intacto o lanza `HechosInvalidos`.

    Encadena: contrato ``hechos_video`` → catálogo/cardinalidad/soportes de los ``hechos`` de
    imagen → validación temporal dedicada → patrones impropios. Nunca normaliza un resultado
    inválido ni lo convierte en vacío.
    """
    if not isinstance(salida, Mapping):
        raise HechosInvalidos(detalle={"errores": ("respuesta_no_mapeable",)})
    payload = dict(salida)
    try:
        validar_contrato("hechos_video", payload)
    except ContratoInvalido as exc:
        raise HechosInvalidos(detalle={"esquema": tuple(exc.detalle.get("errores", ()))}) from exc

    hechos: Sequence[Mapping[str, Any]] = payload.get("hechos") or []
    temporales: Sequence[Mapping[str, Any]] = payload.get("hechos_temporales") or []
    catalogo: Sequence[Mapping[str, Any]] = solicitud.get("catalogo") or []
    evidencias = solicitud.get("evidencias") or []

    errores: list[str] = []
    errores.extend(errores_catalogo(hechos, catalogo=catalogo))
    errores.extend(errores_cardinalidad(hechos, catalogo=catalogo))
    errores.extend(errores_soportes(hechos, evidencias=evidencias))
    errores.extend(_errores_impropios_hechos(hechos))
    errores.extend(errores_temporales(temporales, payload.get("duracion_clip_ms"), evidencias))
    if errores:
        raise HechosInvalidos(detalle={"errores": tuple(errores)})
    return payload


def errores_manifiesto_video(solicitud: Mapping[str, Any]) -> list[str]:
    """Invariantes del manifiesto de video (seguro, sin bytes ni URLs) que el esquema no fija.

    Reutiliza la forma de `neurocnt_solicitud_visual.v1` marcando `schema_salida`
    `neurocnt_hechos_video.v1`: exige exactamente una evidencia de video (el clip), mimes
    válidos, ids/órdenes únicos y ordenados, y una duración dentro del límite del clip.
    Devuelve motivos seguros; vacío si el manifiesto es válido.
    """
    errores: list[str] = []
    if solicitud.get("schema_version") != "neurocnt_solicitud_visual.v1":
        errores.append("manifiesto.schema_version")
    if solicitud.get("schema_salida") != "neurocnt_hechos_video.v1":
        errores.append("manifiesto.schema_salida")
    if not _es_entero(solicitud.get("catalogo_version")) or solicitud.get("catalogo_version") < 1:
        errores.append("manifiesto.catalogo_version")
    duracion = solicitud.get("duracion_clip_ms")
    if not _es_entero(duracion) or not DURACION_MIN_MS <= duracion <= DURACION_MAX_MS:
        errores.append("manifiesto.duracion_clip_ms")
    for campo in ("extraccion_id", "modelo_id"):
        if not isinstance(solicitud.get(campo), str) or not _UUID_RE.match(str(solicitud.get(campo))):
            errores.append(f"manifiesto.{campo}")
    prompt_version = solicitud.get("prompt_version")
    if not isinstance(prompt_version, str) or not 1 <= len(prompt_version) <= 120:
        errores.append("manifiesto.prompt_version")

    evidencias = solicitud.get("evidencias")
    if not isinstance(evidencias, list) or not evidencias:
        errores.append("manifiesto.evidencias")
        return errores
    ids = [evidencia.get("evidencia_id") for evidencia in evidencias if isinstance(evidencia, Mapping)]
    ordenes = [evidencia.get("orden") for evidencia in evidencias if isinstance(evidencia, Mapping)]
    if len(ids) != len(set(ids)):
        errores.append("manifiesto.evidencias_id_repetido")
    if len(ordenes) != len(set(ordenes)):
        errores.append("manifiesto.evidencias_orden_repetido")
    elif ordenes != sorted(ordenes):
        errores.append("manifiesto.evidencias_orden_desordenado")
    videos = 0
    for posicion, evidencia in enumerate(evidencias):
        ruta = f"manifiesto.evidencias[{posicion}]"
        if not isinstance(evidencia, Mapping):
            errores.append(f"{ruta}.invalida")
            continue
        if not isinstance(evidencia.get("evidencia_id"), str) or not _UUID_RE.match(str(evidencia.get("evidencia_id"))):
            errores.append(f"{ruta}.evidencia_id")
        mime = evidencia.get("mime_type")
        if mime in _MIMES_VIDEO:
            videos += 1
        elif mime not in _MIMES_IMAGEN:
            errores.append(f"{ruta}.mime_type")
        tamano = evidencia.get("bytes")
        if not _es_entero(tamano) or not 1 <= tamano <= _MAX_CLIP_BYTES:
            errores.append(f"{ruta}.bytes")
    if videos != 1:
        errores.append("manifiesto.video_evidencia")
    catalogo = solicitud.get("catalogo")
    if not isinstance(catalogo, list) or tuple(
        entrada.get("clave") for entrada in catalogo if isinstance(entrada, Mapping)
    ) != CLAVES_CATALOGO:
        errores.append("manifiesto.catalogo")
    return errores


__all__ = [
    "CLAVES_CATALOGO",
    "DURACION_MAX_MS",
    "DURACION_MIN_MS",
    "errores_manifiesto_video",
    "errores_temporales",
    "validar_salida_video",
]
