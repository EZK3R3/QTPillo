"""E-webhook: aviso saliente de una decisión humana final hacia el destino configurable.

Dominio puro (solo `json`, `uuid`, `pydantic` y `qtpillo_contratos`; puertos `Protocol` para lo externo):
- decide qué estados son notificables (`aprobado`, `rechazado`, `duplicado`);
- construye los cinco bloques cerrados del contrato `aviso_decision.v1`;
- canoniza el cuerpo (misma forma siempre) y calcula el mensaje firmado con separación de dominio;
- delega la firma Ed25519 detached en `FirmadorAviso` y el hashing en `Huella` (nunca importa criptografía);
- crea el aviso una sola vez por `(reporte_id, evento_id)` (idempotencia) y conserva el mismo `aviso_id` entre intentos.

La firma del aviso acredita el cuerpo saliente y es distinta de la firma del evento de custodia; si no puede
producirse, el aviso se registra como no enviable y no se transmite. Un fallo de entrega nunca revierte la decisión.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import datetime
from typing import Protocol
from uuid import UUID, uuid4

from qtpillo_dominio.modelos import a_iso8601
from qtpillo_dominio.puertos import Huella

# --- mapeo notificable (CA §1) -----------------------------------------------------------------------------------

ES_NOTIFICABLES = frozenset({"aprobado", "rechazado", "duplicado"})
MAP_ACCION: Mapping[str, str] = {
    "aprobado": "aprobar",
    "rechazado": "rechazar",
    "duplicado": "marcar_duplicado",
}
# Estados que jamás generan aviso (intermedios, devuelto, omitido, purgado y el descartado automático del worker).
ES_NO_NOTIFICABLES = frozenset(
    {"recibido", "en_analisis", "error_analisis", "en_revision", "devuelto", "purgado", "descartado", "omitido"}
)

SEPARADOR_FIRMA = b"qtpillo.webhook.v1:"
RESULTADO_PENDIENTE = "pendiente"
RESULTADO_ENVIADO = "enviado"
RESULTADO_NO_ENVIADO = "no_enviado"
DESTINOS = ("mock", "real")
MAX_INTENTOS = 3
# Backoff fijo entre intentos (segundos): intento 2 a +60s, intento 3 a +300s.
BACKOFF_SEGUNDOS = (60, 300)

CABECERA_AVISO_ID = "X-Qtpillo-Aviso-Id"
CABECERA_FIRMA = "X-Qtpillo-Firma"
CABECERA_HASH = "X-Qtpillo-Hash-Cuerpo"


def es_notificable(estado: str | None) -> bool:
    """`True` solo para los estados finales que representan una decisión humana notificable."""
    return estado in ES_NOTIFICABLES


def accion_de_estado(estado: str) -> str:
    """`aprobado→aprobar`, `rechazado→rechazar`, `duplicado→marcar_duplicado`."""
    return MAP_ACCION[estado]


def canonizar_cuerpo(cuerpo: Mapping[str, object]) -> bytes:
    """Forma canónica byte-estable: claves ordenadas, separadores compactos, UTF-8 y sin ASCII escapado."""
    return json.dumps(cuerpo, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def mensaje_a_firmar(hash_hex: str) -> bytes:
    """Separación de dominio + los 32 bytes crudos del SHA-256 del cuerpo canónico (no el hex)."""
    return SEPARADOR_FIRMA + bytes.fromhex(hash_hex)


def cabecera_firma(kid: str, huella: str, firma_b64: str) -> str:
    """Valor de `X-Qtpillo-Firma`: `ed25519 kid=<id> huella=<hex64> sig=<b64>`."""
    return f"ed25519 kid={kid} huella={huella} sig={firma_b64}"


# --- bloques -----------------------------------------------------------------------------------------------------


def _opcional(destino: dict[str, object], clave: str, valor: object) -> None:
    """Incluye la clave solo si el valor existe; los opcionales sin valor se omiten (nunca `null`)."""
    if valor is not None:
        destino[clave] = valor


def bloque_sobre(*, aviso_id: UUID, numero_expediente: str, estado_notificado: str, decidido_en: datetime) -> dict[str, object]:
    return {
        "version": 1,
        "aviso_id": str(aviso_id),
        "numero_expediente": numero_expediente,
        "estado_notificado": estado_notificado,
        "decidido_en": a_iso8601(decidido_en),
    }


def bloque_recomendacion(datos: Mapping[str, object] | None) -> dict[str, object]:
    """Declara `disponible` o `no_disponible`; los campos opcionales solo viajan si tienen valor."""
    if not datos:
        return {"disponible": "no_disponible"}
    bloque: dict[str, object] = {"disponible": "disponible"}
    for clave in ("codigo", "literal", "confianza", "puntaje", "banda", "sugerencia"):
        _opcional(bloque, clave, datos.get(clave))
    return bloque


def bloque_decision(
    *, accion: str, decidido_en: datetime, codigo_confirmado: object = None, categoria_motivo: object = None
) -> dict[str, object]:
    """Acción e instante obligatorios; nunca el texto libre del motivo ni la identidad del validador."""
    bloque: dict[str, object] = {"accion": accion, "decidido_en": a_iso8601(decidido_en)}
    _opcional(bloque, "codigo_confirmado", codigo_confirmado)
    _opcional(bloque, "categoria_motivo", categoria_motivo)
    return bloque


def bloque_vehiculo(datos: Mapping[str, object] | None) -> dict[str, object]:
    """Declara disponibilidad; solo `tipo_vehiculo`, `placa`, `placa_legible`, `marca` y `color` (sin propietario)."""
    if not datos:
        return {"disponible": "no_disponible"}
    bloque: dict[str, object] = {"disponible": "disponible"}
    for clave in ("tipo_vehiculo", "placa", "placa_legible", "marca", "color"):
        _opcional(bloque, clave, datos.get(clave))
    return bloque


def bloque_integridad(
    *, evento_id: int, secuencia: int, hash_evento: str, sello_estado: object = None, sello_id: object = None
) -> dict[str, object]:
    """Referencia la custodia existente; el sello es opcional y su ausencia no bloquea el aviso."""
    bloque: dict[str, object] = {"evento_id": evento_id, "secuencia": secuencia, "hash": hash_evento}
    _opcional(bloque, "sello_estado", None if sello_id is None else sello_estado)
    _opcional(bloque, "sello_id", sello_id)
    return bloque


def construir_cuerpo_aviso(
    *,
    aviso_id: UUID,
    numero_expediente: str,
    estado_notificado: str,
    decidido_en: datetime,
    accion: str,
    evento_id: int,
    secuencia: int,
    hash_evento: str,
    codigo_confirmado: object = None,
    categoria_motivo: object = None,
    recomendacion: Mapping[str, object] | None = None,
    vehiculo: Mapping[str, object] | None = None,
    sello_estado: object = None,
    sello_id: object = None,
) -> dict[str, object]:
    """Los cinco bloques cerrados, en orden estable; los opcionales sin valor se omiten."""
    return {
        "sobre": bloque_sobre(
            aviso_id=aviso_id,
            numero_expediente=numero_expediente,
            estado_notificado=estado_notificado,
            decidido_en=decidido_en,
        ),
        "recomendacion": bloque_recomendacion(recomendacion),
        "decision": bloque_decision(
            accion=accion, decidido_en=decidido_en, codigo_confirmado=codigo_confirmado, categoria_motivo=categoria_motivo
        ),
        "vehiculo": bloque_vehiculo(vehiculo),
        "integridad": bloque_integridad(
            evento_id=evento_id, secuencia=secuencia, hash_evento=hash_evento, sello_estado=sello_estado, sello_id=sello_id
        ),
    }


# --- puertos -----------------------------------------------------------------------------------------------------


class FirmadorAviso(Protocol):
    """Firma Ed25519 detached del cuerpo saliente; `huella` localiza la clave vigente de custodia."""

    huella: str

    def kid(self) -> str: ...

    def firmar(self, mensaje: bytes) -> bytes: ...


class RepositorioAvisos(Protocol):
    """Persistencia de `avisos_salientes` (seudocódigo de las RPCs de T3); siempre fuera de la transacción de decisión."""

    def aviso_por_evento(self, reporte_id: UUID, evento_id: int) -> "AvisoSaliente | None": ...

    def crear_aviso(self, aviso: "AvisoSaliente", *, firma: bytes | None) -> "AvisoSaliente": ...


@dataclass(frozen=True)
class AvisoSaliente:
    """Estado de un aviso persistido; `firma_b64` es la firma detached (nunca la clave privada)."""

    aviso_id: UUID
    reporte_id: UUID
    evento_id: int
    numero_expediente: str
    estado_notificado: str
    accion: str
    cuerpo: Mapping[str, object]
    hash_cuerpo: str
    firma_b64: str | None
    kid: str | None
    huella: str | None
    destino: str
    url: str | None
    resultado: str = RESULTADO_PENDIENTE
    intentos: int = 0
    proximo_intento_en: datetime | None = None
    ultimo_error: str | None = None
    actualizado_en: datetime | None = None
    extra: Mapping[str, object] = field(default_factory=dict)


def crear_aviso_si_notificable(
    *,
    reporte_id: UUID,
    numero_expediente: str,
    estado_reporte: str,
    decidido_en: datetime,
    evento_id: int,
    secuencia: int,
    hash_evento: str,
    destino: str,
    url: str | None,
    repositorio: RepositorioAvisos,
    firmador: FirmadorAviso | None,
    huella: Huella,
    aviso_id: UUID | None = None,
    codigo_confirmado: object = None,
    categoria_motivo: object = None,
    recomendacion: Mapping[str, object] | None = None,
    vehiculo: Mapping[str, object] | None = None,
    sello_estado: object = None,
    sello_id: object = None,
) -> AvisoSaliente | None:
    """Crea el aviso una sola vez por `(reporte_id, evento_id)`.

    Devuelve `None` si el estado no es notificable. Si ya existe el aviso del evento, devuelve el mismo sin crear
    otro (idempotencia). Si la firma no puede producirse, persiste el aviso con `firma_b64 = None` (no enviable):
    nunca se transmite un cuerpo sin firmar y la decisión no se revierte.
    """
    if not es_notificable(estado_reporte):
        return None
    existente = repositorio.aviso_por_evento(reporte_id, evento_id)
    if existente is not None:
        return existente

    identificador = uuid4() if aviso_id is None else aviso_id
    accion = accion_de_estado(estado_reporte)
    cuerpo = construir_cuerpo_aviso(
        aviso_id=identificador,
        numero_expediente=numero_expediente,
        estado_notificado=estado_reporte,
        decidido_en=decidido_en,
        accion=accion,
        evento_id=evento_id,
        secuencia=secuencia,
        hash_evento=hash_evento,
        codigo_confirmado=codigo_confirmado,
        categoria_motivo=categoria_motivo,
        recomendacion=recomendacion,
        vehiculo=vehiculo,
        sello_estado=sello_estado,
        sello_id=sello_id,
    )
    canonico = canonizar_cuerpo(cuerpo)
    hash_cuerpo = huella.sha256_hex(canonico)
    firma: bytes | None = None
    kid: str | None = None
    if firmador is not None:
        try:
            firma = firmador.firmar(mensaje_a_firmar(hash_cuerpo))
            kid = firmador.kid()
        except Exception:  # noqa: BLE001 — firma imposible: el aviso no se transmite, pero se registra
            firma = None
            kid = None
    aviso = AvisoSaliente(
        aviso_id=identificador,
        reporte_id=reporte_id,
        evento_id=evento_id,
        numero_expediente=numero_expediente,
        estado_notificado=estado_reporte,
        accion=accion,
        cuerpo=cuerpo,
        hash_cuerpo=hash_cuerpo,
        firma_b64=None,
        kid=kid,
        huella=None if firma is None or firmador is None else firmador.huella,
        destino=destino,
        url=url,
        resultado=RESULTADO_PENDIENTE,
        intentos=0,
    )
    return repositorio.crear_aviso(aviso, firma=firma)


__all__ = [
    "BACKOFF_SEGUNDOS",
    "CABECERA_AVISO_ID",
    "CABECERA_FIRMA",
    "CABECERA_HASH",
    "DESTINOS",
    "ES_NOTIFICABLES",
    "ES_NO_NOTIFICABLES",
    "MAP_ACCION",
    "MAX_INTENTOS",
    "RESULTADO_ENVIADO",
    "RESULTADO_NO_ENVIADO",
    "RESULTADO_PENDIENTE",
    "SEPARADOR_FIRMA",
    "AvisoSaliente",
    "FirmadorAviso",
    "RepositorioAvisos",
    "accion_de_estado",
    "bloque_decision",
    "bloque_integridad",
    "bloque_recomendacion",
    "bloque_sobre",
    "bloque_vehiculo",
    "cabecera_firma",
    "canonizar_cuerpo",
    "construir_cuerpo_aviso",
    "crear_aviso_si_notificable",
    "es_notificable",
    "mensaje_a_firmar",
]
