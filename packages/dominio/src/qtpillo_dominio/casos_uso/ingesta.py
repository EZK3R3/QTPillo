"""E1 y E2: recibo del original (DA-20) e ingesta write-first por `crear_reporte()` (DA-08).

`recibir_original`: la API hashea y sube con el JWT del usuario, deja constancia y firma un recibo de 7 días.
`ingerir_reporte`: cada evidencia exige un recibo válido del mismo uid, ruta, tamaño y MIME, y `metadatos_captura`,
si viene, debe describir la misma vía que `origen_captura` (`camara` ⇔ `live`, `galeria` ⇔ `galeria`); si algo no
cuadra, la base no se toca. Idempotencia, límites de tasa y la barrera final de coherencia los decide la base
(`reporte_ya_recibido`, `limite_ingesta`, `metadatos_incoherentes`). La respuesta trae el `numero_expediente` que la
base asigna al crear el reporte.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from datetime import timedelta
from uuid import UUID, uuid4

from pydantic import ValidationError

from qtpillo_dominio.casos_uso.comun import auditar_sin_fallar
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario
from qtpillo_dominio.modelos import (
    DatosRecibo,
    IngestaReporteV1,
    ReciboOriginalV1,
    RegistroAuditoria,
    ReporteCreadoV1,
    a_iso8601,
)
from qtpillo_dominio.puertos import (
    AlmacenOriginales,
    Auditor,
    EmisorRecibos,
    Huella,
    Reloj,
    RepositorioServicio,
    RepositorioUsuario,
    VerificadorRecibos,
)

TAMANO_MAXIMO_ORIGINAL = 1_572_864
VIGENCIA_RECIBO = timedelta(days=7)
EXTENSION_POR_MIME: dict[str, str] = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic"}
MIME_POR_EXTENSION: dict[str, str] = {extension: mime for mime, extension in EXTENSION_POR_MIME.items()}
ORIGEN_POR_VIA: dict[str, str] = {"camara": "live", "galeria": "galeria"}
_UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
PATRON_NOMBRE = re.compile(rf"^{_UUID}\.(jpg|png|webp|heic)$")
_MARCAS_HEIC = (b"heic", b"heix", b"mif1")


def detectar_mime(contenido: bytes) -> str | None:
    """MIME por bytes mágicos: JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, WEBP `RIFF….WEBP`, HEIC `ftyp heic|heix|mif1`."""
    if contenido.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if contenido.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(contenido) >= 12 and contenido[:4] == b"RIFF" and contenido[8:12] == b"WEBP":
        return "image/webp"
    if len(contenido) >= 12 and contenido[4:8] == b"ftyp" and contenido[8:12] in _MARCAS_HEIC:
        return "image/heic"
    return None


def recibir_original(
    usuario: Usuario,
    reporte_id: UUID,
    contenido: bytes,
    mime_declarado: str,
    nombre: str | None,
    *,
    almacen: AlmacenOriginales,
    servicio: RepositorioServicio,
    huella: Huella,
    emisor: EmisorRecibos,
    reloj: Reloj,
) -> tuple[ReciboOriginalV1, bool]:
    """Sube el original con el JWT del usuario y devuelve `(recibo, creado)`; `creado=False` reemite por el mismo contenido."""
    tamano = len(contenido)
    if tamano == 0:
        raise ErrorDominio("contrato_invalido", "invalido", {"campo": "archivo"})
    if tamano > TAMANO_MAXIMO_ORIGINAL:
        raise ErrorDominio("original_demasiado_grande", "invalido", {"maximo": TAMANO_MAXIMO_ORIGINAL})

    mime = detectar_mime(contenido)
    declarado = mime_declarado.split(";", 1)[0].strip().lower()
    if mime is None or declarado != mime:
        raise ErrorDominio("mime_no_permitido", "invalido")
    if nombre is None:
        nombre = f"{uuid4()}.{EXTENSION_POR_MIME[mime]}"
    elif not PATRON_NOMBRE.fullmatch(nombre):
        raise ErrorDominio("contrato_invalido", "invalido", {"campo": "nombre"})
    if MIME_POR_EXTENSION[nombre.rsplit(".", 1)[1]] != mime:
        raise ErrorDominio("mime_no_permitido", "invalido")

    ruta = f"{usuario.uid}/{reporte_id}/{nombre}"
    sha256 = huella.sha256_hex(contenido)
    ruta_sha256 = huella.sha256_hex(ruta.encode("utf-8"))

    try:
        resultado = almacen.subir(usuario, ruta, contenido, mime)
    except ErrorDominio:
        raise
    except Exception as exc:
        raise ErrorDominio("storage_no_disponible", "dependencia") from exc

    if resultado == "creado":
        try:
            servicio.registrar_constancia_original(usuario.uid, sha256=sha256, ruta_sha256=ruta_sha256, tamano=tamano, mime=mime)
        except ErrorDominio:
            raise
        except Exception as exc:
            raise ErrorDominio("auditoria_no_disponible", "dependencia") from exc
        creado = True
    elif resultado == "existente":
        try:
            previo = servicio.constancia_original(usuario.uid, ruta_sha256)
        except ErrorDominio:
            raise
        except Exception as exc:
            raise ErrorDominio("auditoria_no_disponible", "dependencia") from exc
        if previo != sha256:
            raise ErrorDominio("original_ya_subido", "conflicto")
        creado = False
        auditar_sin_fallar(
            servicio,
            RegistroAuditoria(
                accion="api.recibo_reemitido",
                actor_tipo="sistema",
                resultado="ok",
                actor_id=usuario.uid,
                detalle={"tamano_bytes": tamano, "mime": mime},
            ),
        )
    else:
        raise ErrorDominio("respuesta_invalida", "dependencia")

    expira_en = reloj.ahora() + VIGENCIA_RECIBO
    datos = DatosRecibo(uid=usuario.uid, ruta=ruta, sha256=sha256, tamano=tamano, mime=mime, expira_en=expira_en)
    try:
        recibo = ReciboOriginalV1(
            ruta_storage=ruta,
            sha256_servidor=sha256,
            tamano_bytes=tamano,
            mime=mime,
            recibo=emisor.emitir(datos),
            expira_en=a_iso8601(expira_en),
        )
    except ValidationError as exc:
        raise ErrorDominio("respuesta_invalida", "dependencia") from exc
    return recibo, creado


def argumentos_crear_reporte(cuerpo: IngestaReporteV1, evidencias: Sequence[dict[str, object]]) -> dict[str, object]:
    """Mapeo 1:1 de `ingesta_reporte.v1` a los 16 argumentos `p_*` de `crear_reporte`; los opcionales solo si vienen.

    `p_metadatos_captura` viaja sin claves nulas: el CHECK de la base valida la copia literal de `metadatos_captura.v1`,
    que no admite `null` en ningún campo opcional (una clave `camara: null` rompería la regla vía ⇔ camara/archivo).
    `p_excluir_fotos_entrenamiento` viaja solo cuando la persona excluyó sus fotos (`true`): ausente y `false` equivalen
    al `default false` de la base (DA-88).
    """
    argumentos: dict[str, object] = {
        "p_reporte_id": cuerpo.reporte_id,
        "p_ubicacion": {"lat": cuerpo.ubicacion.lat, "lon": cuerpo.ubicacion.lon},
        "p_aviso_legal_id": cuerpo.aviso_legal_id,
        "p_consentimiento_hash": cuerpo.consentimiento_hash,
        "p_origen_captura": cuerpo.origen_captura,
        "p_evidencias": list(evidencias),
    }
    opcionales: dict[str, object | None] = {
        "p_precision_gps_m": cuerpo.precision_gps_m,
        "p_capturado_en": cuerpo.capturado_en,
        "p_tap": None if cuerpo.tap is None else {"x": cuerpo.tap.x, "y": cuerpo.tap.y},
        "p_tipo_vehiculo": cuerpo.tipo_vehiculo,
        "p_descripcion": cuerpo.descripcion,
        "p_cliente_version": cuerpo.cliente_version,
        "p_fingerprint_dispositivo": cuerpo.fingerprint_dispositivo,
        "p_reporte_externo_id": cuerpo.reporte_externo_id,
        "p_metadatos_captura": (
            None if cuerpo.metadatos_captura is None else cuerpo.metadatos_captura.model_dump(mode="json", exclude_none=True)
        ),
    }
    argumentos.update({clave: valor for clave, valor in opcionales.items() if valor is not None})
    if cuerpo.excluir_fotos_entrenamiento is True:
        argumentos["p_excluir_fotos_entrenamiento"] = True
    return argumentos


def _recibo_invalido(motivo: str) -> ErrorDominio:
    return ErrorDominio("recibo_original_invalido", "invalido", {"motivo": motivo})


def validar_metadatos_captura(cuerpo: IngestaReporteV1) -> None:
    """`metadatos_captura.via` debe corresponder a `origen_captura`; si no, `metadatos_incoherentes` (422) sin tocar la base."""
    metadatos = cuerpo.metadatos_captura
    if metadatos is None:
        return
    if ORIGEN_POR_VIA.get(metadatos.via) != cuerpo.origen_captura:
        raise ErrorDominio("metadatos_incoherentes", "invalido", {"campo": "metadatos_captura/via"})


def ingerir_reporte(
    usuario: Usuario,
    cuerpo: IngestaReporteV1,
    recibos: Sequence[str],
    *,
    repo: RepositorioUsuario,
    verificador: VerificadorRecibos,
    reloj: Reloj,
    auditor: Auditor,
) -> ReporteCreadoV1:
    """Verifica un recibo por evidencia y llama `crear_reporte()` con el JWT; toda incoherencia se rechaza antes de la base."""
    validar_metadatos_captura(cuerpo)
    if len(recibos) != len(cuerpo.evidencias):
        raise _recibo_invalido("cantidad")

    ahora = reloj.ahora()
    prefijo = f"{usuario.uid}/{cuerpo.reporte_id}/"
    por_ruta: dict[str, DatosRecibo] = {}
    for recibo in recibos:
        try:
            datos = verificador.verificar(recibo, ahora)
        except ErrorDominio:
            raise
        except Exception as exc:
            raise _recibo_invalido("formato") from exc
        if datos.expira_en <= ahora:
            raise _recibo_invalido("vencido")
        if datos.uid != usuario.uid:
            raise _recibo_invalido("ajeno")
        if not datos.ruta.startswith(prefijo):
            raise _recibo_invalido("ruta")
        por_ruta[datos.ruta] = datos

    evidencias: list[dict[str, object]] = []
    for evidencia in cuerpo.evidencias:
        datos = por_ruta.get(evidencia.ruta_storage)
        if datos is None:
            raise _recibo_invalido("ruta")
        if datos.tamano != evidencia.tamano_bytes or datos.mime != evidencia.mime:
            raise _recibo_invalido("contenido")
        evidencias.append(evidencia.model_dump(mode="json") | {"sha256_servidor": datos.sha256})

    creado = repo.crear_reporte(usuario, argumentos_crear_reporte(cuerpo, evidencias))
    auditar_sin_fallar(
        auditor,
        RegistroAuditoria(
            accion="api.reporte_ingerido",
            actor_tipo="sistema",
            resultado="ok",
            actor_id=usuario.uid,
            detalle={"evidencias": len(evidencias)},
        ),
    )
    return creado


__all__ = [
    "EXTENSION_POR_MIME",
    "MIME_POR_EXTENSION",
    "ORIGEN_POR_VIA",
    "PATRON_NOMBRE",
    "TAMANO_MAXIMO_ORIGINAL",
    "VIGENCIA_RECIBO",
    "argumentos_crear_reporte",
    "detectar_mime",
    "ingerir_reporte",
    "recibir_original",
    "validar_metadatos_captura",
]
