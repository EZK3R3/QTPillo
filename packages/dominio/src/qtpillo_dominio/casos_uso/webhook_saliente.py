"""E-webhook: aviso saliente de una decisión humana final hacia el destino configurable.

Dominio puro (solo `json`, `uuid`, `pydantic` y `qtpillo_contratos`; puertos `Protocol` para lo externo):
- decide qué estados son notificables (`aprobado`, `rechazado`, `duplicado`);
- construye los cinco bloques cerrados del contrato `aviso_decision.v1`;
- canoniza el cuerpo (misma forma siempre) y calcula el mensaje firmado con separación de dominio;
- delega la firma Ed25519 detached en `FirmadorAviso` y el hashing en `Huella` (nunca importa criptografía);
- crea el aviso una sola vez por `(reporte_id, evento_id)` (idempotencia) y conserva el mismo `aviso_id` entre intentos.

La firma del aviso acredita el cuerpo saliente y es distinta de la firma del evento de custodia; si no puede
producirse, el aviso se registra como no enviable y no se transmite. Un fallo de entrega nunca revierte la decisión.

Vía manual (CA-avisos-envio-manual): además del ciclo automático (tres intentos del worker, intactos), una persona
autorizada puede enviar o reintentar un aviso por una vía separada y auditada. `no_enviado` deja de ser terminal:
significa «falló; recuperable por acción humana explícita». La vía manual **no** consume ni amplía los tres intentos
automáticos y un aviso `enviado` nunca se reenvía por vía ordinaria. `es_reintentable_manualmente`,
`clasificar_origen_intento` y `causa_visible_desde` son puras y no filtran secretos.
"""

from __future__ import annotations

import json
import re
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

# --- vía manual (CA-avisos-envio-manual) -------------------------------------------------------------------------
# El reintento manual es una intervención humana auditada, separada del presupuesto automático (tres intentos del
# worker). `no_enviado` deja de ser un callejón sin salida: significa «falló; recuperable por acción humana
# explícita». La vía manual nunca consume ni amplía los intentos automáticos y nunca reenvía un aviso `enviado`.
ORIGEN_AUTO = "auto"
ORIGEN_MANUAL = "manual"
ORIGENES_INTENTO = (ORIGEN_AUTO, ORIGEN_MANUAL)
ACCIONES_MANUALES = ("enviar", "reintentar", "envio_masivo")
CAUSAS_VISIBLES = (
    "destino_no_disponible",
    "timeout",
    "firma_no_disponible",
    "http_5xx",
    "http_4xx",
    "red",
    "desconocido",
)
_PATRON_HTTP_5XX = re.compile(r"http[_\- ]?5\d\d")
_PATRON_HTTP_4XX = re.compile(r"http[_\- ]?4\d\d")
_ERRORES_4XX = frozenset({"contrato_invalido", "cabeceras_incompletas"})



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


# --- vía manual (CA-avisos-envio-manual) -------------------------------------------------------------------------


def es_reintentable_manualmente(resultado: str, intentos_auto: int = 0) -> bool:
    """`True` si una persona autorizada puede intervenir el aviso por la vía manual.

    Solo `pendiente` (fallo previo) y `no_enviado` (falló; recuperable por acción humana explícita) son
    reintentables. Un aviso `enviado` nunca se ofrece para reenvío ordinario. `intentos_auto` se recibe para
    dejar explícito que el presupuesto automático **no** condiciona la vía manual: un aviso con tres automáticos
    agotados sigue siendo reintentable.
    """
    del intentos_auto  # el tope automático no limita la intervención manual
    return resultado in (RESULTADO_PENDIENTE, RESULTADO_NO_ENVIADO)


def clasificar_origen_intento(origen: str) -> str:
    """Normaliza el origen de un registro de historial a `auto` o `manual`; rechaza cualquier otro valor."""
    if origen not in ORIGENES_INTENTO:
        raise ValueError(f"origen de intento desconocido: {origen!r}")
    return origen


def causa_visible_desde(error: str | None) -> str:
    """Causa comprensible del fallo, derivada del último error y **sin** eco de secretos ni cuerpos.

    Devuelve siempre una de `CAUSAS_VISIBLES`. Un error desconocido —o que pudiera contener una credencial, una
    URL con secreto o un cuerpo— cae en `desconocido`: la función nunca devuelve el texto de entrada.
    """
    texto = (error or "").strip().lower()
    if not texto:
        return "desconocido"
    if "firma" in texto:
        return "firma_no_disponible"
    if "timeout" in texto or "timed out" in texto:
        return "timeout"
    if "destino_no_disponible" in texto:
        return "destino_no_disponible"
    if _PATRON_HTTP_5XX.search(texto):
        return "http_5xx"
    if _PATRON_HTTP_4XX.search(texto) or texto in _ERRORES_4XX:
        return "http_4xx"
    if "red" in texto or "network" in texto or "connection" in texto:
        return "red"
    return "desconocido"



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
    """Estado de un aviso persistido; `firma_b64` es la firma detached (nunca la clave privada). `hash_cuerpo` es None
    en un aviso purgado (la retención lo anula): ese aviso no se transmite."""

    aviso_id: UUID
    reporte_id: UUID
    evento_id: int
    numero_expediente: str
    estado_notificado: str
    accion: str
    cuerpo: Mapping[str, object]
    hash_cuerpo: str | None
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
    "ACCIONES_MANUALES",
    "BACKOFF_SEGUNDOS",
    "CABECERA_AVISO_ID",
    "CABECERA_FIRMA",
    "CABECERA_HASH",
    "CAUSAS_VISIBLES",
    "DESTINOS",
    "ES_NOTIFICABLES",
    "ES_NO_NOTIFICABLES",
    "MAP_ACCION",
    "MAX_INTENTOS",
    "ORIGENES_INTENTO",
    "ORIGEN_AUTO",
    "ORIGEN_MANUAL",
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
    "causa_visible_desde",
    "clasificar_origen_intento",
    "construir_cuerpo_aviso",
    "crear_aviso_si_notificable",
    "es_notificable",
    "es_reintentable_manualmente",
    "mensaje_a_firmar",
]
