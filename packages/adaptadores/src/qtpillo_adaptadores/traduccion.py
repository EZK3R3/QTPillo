"""Traducción de errores de la base a `ErrorDominio` (§3): prefijo del mensaje en lista blanca, si no SQLSTATE.

Regla común a PostgREST y psycopg: `^([a-z_]{3,60}):` en la lista blanca de la ruta → ese `code`; `42501` sin prefijo
→ `acceso_denegado`; `23505` → conflicto de la ruta; `22P02`, `22023`, `23502`, `23503`, `23514` → `contrato_invalido`;
el resto → `base_datos_no_disponible` sin detalle. Los mensajes de la base nunca llegan al cliente.

En `crear_reporte()`, una coordenada, precisión o fecha de captura fuera de rango llega con SQLSTATE `22023`
(`invalid_parameter_value`) y sea cual sea su texto es `contrato_invalido` (422 en la ingesta); `evidencia_no_subida`
(la evidencia citada no está en Storage) es un conflicto con el estado del servidor (409).
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping

from qtpillo_dominio.errores import ErrorDominio, TipoError

PATRON_PREFIJO = re.compile(r"^([a-z_]{3,60}):")
SQLSTATE_CONTRATO = frozenset({"22P02", "22023", "23502", "23503", "23514"})
SQLSTATE_PROHIBIDO = "42501"
SQLSTATE_DUPLICADO = "23505"
CLAVES_LIMITE = ("eje", "ventana_minutos", "maximo")

ListaBlanca = Mapping[str, tuple[str, TipoError]]

LISTA_CREAR_REPORTE: ListaBlanca = {
    "limite_ingesta": ("limite_ingesta", "limite"),
    "sesion_requerida": ("token_invalido", "no_autenticado"),
    "evidencias_invalidas": ("evidencias_invalidas", "invalido"),
    "ruta_storage_invalida": ("ruta_storage_invalida", "invalido"),
    "metadatos_incoherentes": ("metadatos_incoherentes", "invalido"),
    "consentimiento_invalido": ("consentimiento_invalido", "invalido"),
    "aviso_legal_no_vigente": ("aviso_legal_no_vigente", "invalido"),
    # Ingesta del clip (lote 121): la idempotencia se verifica por material, nunca por un 409 a ciegas.
    "reporte_ya_recibido": ("reporte_ya_recibido", "conflicto"),
    "clip_original_invalido": ("clip_original_invalido", "invalido"),
    # La evidencia citada no existe en Storage: el cliente debe subir el original antes de crear el reporte (409).
    "evidencia_no_subida": ("evidencia_no_subida", "conflicto"),
}
LISTA_ACCESO_EVIDENCIA: ListaBlanca = {
    "evidencia_inexistente": ("evidencia_no_encontrada", "no_encontrado"),
    "acceso_denegado": ("acceso_denegado", "prohibido"),
    "motivo_no_codificado": ("motivo_invalido", "invalido"),
}
LISTA_VIDEO_TEMPORAL: ListaBlanca = {
    "acceso_denegado": ("no_autorizado", "prohibido"),
    "reporte_sin_clip": ("video_no_disponible", "no_encontrado"),
    "sin_fotogramas": ("sin_fotogramas", "no_encontrado"),
    "video_no_disponible": ("video_no_disponible", "no_encontrado"),
    "video_vencido": ("video_vencido", "no_encontrado"),
    "video_en_proceso": ("video_en_proceso", "conflicto"),
    "solicitud_inexistente": ("video_no_disponible", "no_encontrado"),
    "fotograma_inexistente": ("video_no_disponible", "no_encontrado"),
}
LISTA_DECISION: ListaBlanca = {
    "decision_sin_identidad": ("decision_sin_identidad", "no_autenticado"),
    "decision_no_autorizada": ("decision_no_autorizada", "prohibido"),
    "decision_autoevaluacion": ("decision_autoevaluacion", "prohibido"),
    "decision_solicitud_invalida": ("decision_solicitud_invalida", "invalido"),
    "reporte_no_encontrado": ("reporte_no_encontrado", "no_encontrado"),
    "reporte_inexistente": ("reporte_no_encontrado", "no_encontrado"),
    "score_desactualizado": ("score_desactualizado", "conflicto"),
    "decision_estado_invalido": ("decision_estado_invalido", "conflicto"),
}
LISTA_FIRMA: ListaBlanca = {
    "custodia_inmutable": ("custodia_inmutable", "conflicto"),
    "evento_inexistente": ("evento_no_encontrado", "no_encontrado"),
}
LISTA_SELLO: ListaBlanca = {
    "sello_hash_invalido": ("sello_hash_invalido", "invalido"),
    "sello_hash_ajeno": ("sello_hash_ajeno", "invalido"),
    "sello_detalle_invalido": ("sello_detalle_invalido", "invalido"),
    "sello_prueba_invalida": ("sello_prueba_invalida", "invalido"),
}
LISTA_VACIA: ListaBlanca = {}
# Avisos salientes: la entrega exige el reclamo vigente del aviso y nunca toca un aviso purgado o cerrado.
LISTA_AVISOS: ListaBlanca = {
    "aviso_sin_reclamo": ("aviso_ocupado", "conflicto"),
    "aviso_purgado": ("reporte_purgado", "conflicto"),
    "aviso_transicion_invalida": ("aviso_no_reenviable", "invalido"),
    "aviso_cerrado": ("aviso_no_reenviable", "invalido"),
    "aviso_intentos_agotados": ("aviso_no_reenviable", "invalido"),
    "aviso_inexistente": ("aviso_no_encontrado", "no_encontrado"),
}


def detalle_limite(detalle_bruto: object) -> dict[str, object]:
    """`{eje, ventana_minutos, maximo}` del DETAIL JSON de `limite_ingesta`; lo que no cuadre se descarta."""
    datos: object = detalle_bruto
    if isinstance(datos, (str, bytes)):
        try:
            datos = json.loads(datos)
        except ValueError:
            return {}
    if not isinstance(datos, Mapping):
        return {}
    limpio: dict[str, object] = {}
    if isinstance(datos.get("eje"), str) and datos["eje"] in {"autor", "dispositivo"}:
        limpio["eje"] = datos["eje"]
    for clave in ("ventana_minutos", "maximo"):
        valor = datos.get(clave)
        if isinstance(valor, int) and not isinstance(valor, bool) and 0 < valor <= 1_000_000:
            limpio[clave] = valor
    return limpio


def traducir(
    *,
    sqlstate: str | None,
    mensaje: str | None,
    detalle: object = None,
    lista: ListaBlanca,
    code_duplicado: str = "conflicto",
) -> ErrorDominio:
    """Aplica la regla común; `detalle` solo se conserva para `limite_ingesta` (§3, DA-08)."""
    coincidencia = PATRON_PREFIJO.match(mensaje or "")
    if coincidencia is not None and coincidencia.group(1) in lista:
        code, tipo = lista[coincidencia.group(1)]
        if tipo == "limite":
            return ErrorDominio(code, tipo, detalle_limite(detalle))
        return ErrorDominio(code, tipo)
    if sqlstate == SQLSTATE_PROHIBIDO:
        return ErrorDominio("acceso_denegado", "prohibido")
    if sqlstate == SQLSTATE_DUPLICADO:
        return ErrorDominio(code_duplicado, "conflicto")
    if sqlstate in SQLSTATE_CONTRATO:
        return ErrorDominio("contrato_invalido", "invalido")
    return ErrorDominio("base_datos_no_disponible", "dependencia")


def traducir_excepcion(exc: BaseException, lista: ListaBlanca) -> ErrorDominio:
    """`traducir` sobre una excepción de psycopg (o cualquiera con `sqlstate` y `diag.message_primary`), para los
    adaptadores que dejan pasar el error de la base; sin SQLSTATE ni prefijo conocido, `base_datos_no_disponible`."""
    diag = getattr(exc, "diag", None)
    mensaje = getattr(diag, "message_primary", None) or str(exc)
    return traducir(sqlstate=getattr(exc, "sqlstate", None), mensaje=mensaje, lista=lista)


__all__ = [
    "LISTA_ACCESO_EVIDENCIA",
    "LISTA_AVISOS",
    "LISTA_CREAR_REPORTE",
    "LISTA_DECISION",
    "LISTA_FIRMA",
    "LISTA_SELLO",
    "LISTA_VACIA",
    "LISTA_VIDEO_TEMPORAL",
    "ListaBlanca",
    "PATRON_PREFIJO",
    "detalle_limite",
    "traducir",
    "traducir_excepcion",
]
