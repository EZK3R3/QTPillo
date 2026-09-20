"""Consulta normativa: compone la solicitud y valida en memoria el resultado antes de evaluarlo.

La red, la allowlist, DNS y redirecciones pertenecen al adaptador (posición 5). Aquí solo se contrasta el
resultado con los datos autorizados de la corrida: consultas registradas, fuente vigente, jurisdicción y
alcance de URL. El texto recuperado es dato no confiable, nunca una instrucción.
"""

from __future__ import annotations

import hashlib
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

from qtpillo_clasificador.contratos import ConsultaInvalida, ContratoInvalido, validar_contrato
from qtpillo_clasificador.puertos import ProveedorConsultaNormativa


@dataclass(frozen=True)
class FuenteAutorizada:
    """Datos autorizados de la fuente que entrega el adaptador o la corrida; el núcleo los contrasta sin red."""

    fuente_id: str
    vigente: bool
    host_permitido: str
    jurisdiccion: str | None = None
    ruta_permitida: str | None = None


def componer_solicitud_consulta(
    *,
    ejecucion_id: object,
    fuente_id: object,
    hechos: Iterable[Mapping[str, Any]],
    jurisdiccion: str | None,
    fecha: str | None,
    codigos_habilitados: Iterable[str],
) -> dict[str, Any]:
    """Solicitud sin placa, imágenes, coordenadas, texto libre ni campos de modelo ajenos al contrato."""
    payload: dict[str, Any] = {
        "schema_version": "neurocnt_solicitud_consulta_normativa.v1",
        "ejecucion_id": ejecucion_id if isinstance(ejecucion_id, str) else str(ejecucion_id),
        "fuente_id": fuente_id if isinstance(fuente_id, str) else str(fuente_id),
        "hechos": [dict(hecho) for hecho in hechos],
        "jurisdiccion": jurisdiccion,
        "fecha": fecha,
        "codigos_habilitados": list(codigos_habilitados),
    }
    validar_contrato("solicitud_consulta_normativa", payload)
    return payload


def _alcance_url(url: str) -> tuple[str, str]:
    partes = urlparse(url)
    return (partes.hostname or "").lower(), partes.path or "/"


def _segmentos_ruta(camino: str) -> tuple[str, ...] | None:
    """Segmentos no vacíos de una ruta absoluta; `None` si contiene `.`/`..` (traversal)."""
    if not camino.startswith("/"):
        return None
    segmentos = camino.split("/")
    if any(segmento in (".", "..") for segmento in segmentos):
        return None
    return tuple(segmento for segmento in segmentos if segmento)


def _ruta_dentro_de_alcance(camino: str, ruta_permitida: str) -> bool:
    """Contención por límite de segmento: `/permitido` no autoriza `/permitido-ajeno` ni un `..` colado."""
    segmentos = _segmentos_ruta(camino)
    autorizados = _segmentos_ruta(ruta_permitida)
    if segmentos is None or autorizados is None:
        return False
    return segmentos[: len(autorizados)] == autorizados


def _instante(texto: str) -> datetime | None:
    """Parsea un instante ISO-8601; `None` si la forma es válida pero la fecha/hora es imposible."""
    try:
        instante = datetime.fromisoformat(texto)
    except ValueError:
        return None
    if instante.tzinfo is None:
        instante = instante.replace(tzinfo=timezone.utc)
    return instante


def _ahora_utc(ahora: datetime) -> datetime:
    return ahora.replace(tzinfo=timezone.utc) if ahora.tzinfo is None else ahora


def validar_resultado_consulta(
    resultado: Mapping[str, Any],
    *,
    solicitud: Mapping[str, Any],
    fuente: FuenteAutorizada,
    consultas_autorizadas: Sequence[object],
    ahora: datetime | None = None,
) -> Mapping[str, Any]:
    """Comprueba esquema, autorización, fuente, órdenes, vigencia, jurisdicción, alcance, huella y coherencia."""
    try:
        validar_contrato("resultado_consulta_normativa", resultado)
    except ContratoInvalido as exc:
        raise ConsultaInvalida(detalle={"esquema": tuple(exc.detalle.get("errores", ()))}) from exc

    autorizadas = [str(consulta_id) for consulta_id in consultas_autorizadas]
    autorizadas_unicas = set(autorizadas)
    errores: list[str] = []
    if len(autorizadas) != len(autorizadas_unicas):
        errores.append("consultas_autorizadas_duplicadas")
    if not fuente.vigente:
        errores.append("fuente_no_vigente")
    jurisdiccion_solicitud = solicitud.get("jurisdiccion")
    if fuente.jurisdiccion is not None and jurisdiccion_solicitud is not None and fuente.jurisdiccion != jurisdiccion_solicitud:
        errores.append("jurisdiccion_incompatible")

    consultas = resultado.get("consultas") or []
    vistas: set[object] = set()
    ordenes_por_consulta: dict[object, set[object]] = {}
    for posicion, consulta in enumerate(consultas):
        consulta_id = consulta.get("consulta_id")
        if consulta_id not in autorizadas_unicas:
            errores.append(f"consultas[{posicion}].consulta_id_no_autorizado")
        if consulta_id in vistas:
            errores.append(f"consultas[{posicion}].consulta_id_duplicado")
        vistas.add(consulta_id)
        if consulta.get("fuente_id") != solicitud.get("fuente_id"):
            errores.append(f"consultas[{posicion}].fuente_ajena")
        if consulta.get("fuente_id") != fuente.fuente_id:
            errores.append(f"consultas[{posicion}].fuente_no_coincide")
        # `orden` es único por consulta lógica: el mismo `consulta_id` puede venir repartido en más de un elemento.
        ordenes = [fragmento.get("orden") for fragmento in consulta.get("resultados") or []]
        usados = ordenes_por_consulta.setdefault(consulta_id, set())
        if len(ordenes) != len(set(ordenes)) or any(orden in usados for orden in ordenes):
            errores.append(f"consultas[{posicion}].orden_duplicado")
        usados.update(ordenes)
        for indice, fragmento in enumerate(consulta.get("resultados") or []):
            ruta = f"consultas[{posicion}].resultados[{indice}]"
            snapshot = fragmento.get("fragmento_snapshot")
            if isinstance(snapshot, str) and hashlib.sha256(snapshot.encode("utf-8")).hexdigest() != fragmento.get("hash_fragmento"):
                errores.append(f"{ruta}.hash_inconsistente")
            host, camino = _alcance_url(str(fragmento.get("url_final")))
            if host != fuente.host_permitido.lower():
                errores.append(f"{ruta}.host_fuera_de_alcance")
            elif fuente.ruta_permitida is not None and not _ruta_dentro_de_alcance(camino, fuente.ruta_permitida):
                errores.append(f"{ruta}.ruta_fuera_de_alcance")
            recuperado_en = _instante(str(fragmento.get("recuperado_en")))
            if recuperado_en is None:
                errores.append(f"{ruta}.recuperado_en_invalido")
            elif ahora is not None and recuperado_en > _ahora_utc(ahora):
                errores.append(f"{ruta}.recuperado_en_futuro")

    if errores:
        raise ConsultaInvalida(detalle={"errores": tuple(errores)})
    return resultado


def consultar_normativa(
    solicitud: Mapping[str, Any],
    *,
    proveedor: ProveedorConsultaNormativa,
    fuente: FuenteAutorizada,
    consultas_autorizadas: Sequence[object],
    ahora: datetime | None = None,
) -> dict[str, Any]:
    """Caso de uso puro: invoca el puerto, valida el resultado y lo devuelve; sin red ni persistencia."""
    crudo = proveedor.consultar(solicitud)
    if not isinstance(crudo, Mapping):
        raise ConsultaInvalida(detalle={"errores": ("respuesta_no_mapeable",)})
    resultado = dict(crudo)
    validar_resultado_consulta(
        resultado,
        solicitud=solicitud,
        fuente=fuente,
        consultas_autorizadas=consultas_autorizadas,
        ahora=ahora,
    )
    return resultado


__all__ = ["FuenteAutorizada", "componer_solicitud_consulta", "consultar_normativa", "validar_resultado_consulta"]
