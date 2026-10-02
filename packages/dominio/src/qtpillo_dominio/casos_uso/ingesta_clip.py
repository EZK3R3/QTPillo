"""Ingesta del clip original y sus fotogramas (CA-ingesta-clip-video): recibo y write-first.

`recibir_clip_original`: la API hashea y sube el clip al bucket WORM `evidencias-clips-originales`
con el JWT del usuario, deja constancia (`api.clip_recibido`) y firma un recibo de 7 días.
`ingerir_reporte_clip`: exige un recibo de clip y uno por foto (todos del mismo uid, ruta, tamaño
y MIME), y delega en `crear_reporte_clip()`, que crea el reporte, las 1-3 fotos y el clip en una
sola transacción y es idempotente POR MATERIAL (compara sha256; nunca da por bueno un 409).

Frontera explícita: los fotogramas aquí NO están anonimizados ni listos para revisión humana; la
anonimización, el corte/remux y el hash definitivo pertenecen al procesamiento posterior.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from uuid import UUID, uuid4

from pydantic import ValidationError

from qtpillo_dominio.casos_uso.comun import auditar_sin_fallar
from qtpillo_dominio.casos_uso.ingesta import VIGENCIA_RECIBO, validar_metadatos_captura
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario
from qtpillo_dominio.modelos import (
    DatosRecibo,
    IngestaClipV1,
    ReciboClipOriginalV1,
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

BUCKET_CLIPS_ORIGINALES = "evidencias-clips-originales"
TAMANO_MAXIMO_CLIP = 33_554_432
DURACION_MINIMA_S = 1
DURACION_MAXIMA_S = 23
EXTENSION_POR_MIME_CLIP: dict[str, str] = {"video/mp4": "mp4", "video/webm": "webm"}
MIME_POR_EXTENSION_CLIP: dict[str, str] = {extension: mime for mime, extension in EXTENSION_POR_MIME_CLIP.items()}
_UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
PATRON_NOMBRE_CLIP = re.compile(rf"^{_UUID}\.(mp4|webm)$")
_MARCAS_MP4 = (b"isom", b"iso2", b"mp41", b"mp42", b"avc1", b"dash")
_MAGIC_EBML = b"\x1a\x45\xdf\xa3"


def detectar_mime_clip(contenido: bytes) -> str | None:
    """MIME por bytes mágicos: MP4 `....ftyp(isom|iso2|mp41|mp42|avc1|dash)` y WebM `EBML 1A45DFA3` (o `RIFF….WEBM`)."""
    if len(contenido) >= 12 and contenido[4:8] == b"ftyp" and contenido[8:12] in _MARCAS_MP4:
        return "video/mp4"
    if contenido.startswith(_MAGIC_EBML):
        return "video/webm"
    if len(contenido) >= 12 and contenido[:4] == b"RIFF" and contenido[8:12] == b"WEBM":
        return "video/webm"
    return None


def _duracion_valida(duracion_s: float | None) -> float:
    if isinstance(duracion_s, bool) or duracion_s is None:
        raise ErrorDominio("clip_duracion_invalida", "invalido", {"campo": "duracion_s"})
    duracion = float(duracion_s)
    if not (DURACION_MINIMA_S <= duracion <= DURACION_MAXIMA_S):
        raise ErrorDominio("clip_duracion_invalida", "invalido", {"campo": "duracion_s"})
    return duracion


def recibir_clip_original(
    usuario: Usuario,
    reporte_id: UUID,
    contenido: bytes,
    mime_declarado: str,
    nombre: str | None,
    duracion_s: float | None,
    *,
    almacen: AlmacenOriginales,
    servicio: RepositorioServicio,
    huella: Huella,
    emisor: EmisorRecibos,
    reloj: Reloj,
) -> tuple[ReciboClipOriginalV1, bool]:
    """Sube el clip con el JWT del usuario y devuelve `(recibo, creado)`; `creado=False` reemite por el mismo contenido."""
    tamano = len(contenido)
    if tamano == 0:
        raise ErrorDominio("contrato_invalido", "invalido", {"campo": "archivo"})
    if tamano > TAMANO_MAXIMO_CLIP:
        raise ErrorDominio("clip_demasiado_grande", "invalido", {"maximo": TAMANO_MAXIMO_CLIP})

    mime = detectar_mime_clip(contenido)
    declarado = mime_declarado.split(";", 1)[0].strip().lower()
    if mime is None or declarado != mime:
        raise ErrorDominio("mime_no_permitido", "invalido")
    if nombre is None:
        nombre = f"{uuid4()}.{EXTENSION_POR_MIME_CLIP[mime]}"
    elif not PATRON_NOMBRE_CLIP.fullmatch(nombre):
        raise ErrorDominio("contrato_invalido", "invalido", {"campo": "nombre"})
    if MIME_POR_EXTENSION_CLIP[nombre.rsplit(".", 1)[1]] != mime:
        raise ErrorDominio("mime_no_permitido", "invalido")

    duracion = _duracion_valida(duracion_s)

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
            servicio.registrar_constancia_clip(
                usuario.uid, sha256=sha256, ruta_sha256=ruta_sha256, tamano=tamano, mime=mime, duracion_s=duracion
            )
        except ErrorDominio:
            raise
        except Exception as exc:
            raise ErrorDominio("auditoria_no_disponible", "dependencia") from exc
        creado = True
    elif resultado == "existente":
        try:
            previo = servicio.constancia_clip(usuario.uid, ruta_sha256)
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
                accion="api.recibo_clip_reemitido",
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
        recibo = ReciboClipOriginalV1(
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


def argumentos_crear_reporte_clip(
    cuerpo: IngestaClipV1, evidencias: Sequence[dict[str, object]], clip: dict[str, object]
) -> dict[str, object]:
    """Mapeo 1:1 de `ingesta_clip.v1` a los argumentos `p_*` de `crear_reporte_clip`; los opcionales solo si vienen.

    `p_excluir_fotos_entrenamiento` viaja solo cuando el ciudadano excluyó sus fotos y fotogramas (`true`), como en
    `crear_reporte`: ausente y `false` equivalen al `default false` de la base (DA-93).
    """
    argumentos: dict[str, object] = {
        "p_reporte_id": cuerpo.reporte_id,
        "p_ubicacion": {"lat": cuerpo.ubicacion.lat, "lon": cuerpo.ubicacion.lon},
        "p_aviso_legal_id": cuerpo.aviso_legal_id,
        "p_consentimiento_hash": cuerpo.consentimiento_hash,
        "p_origen_captura": cuerpo.origen_captura,
        "p_evidencias": list(evidencias),
        "p_clip": clip,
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


def _recibo_clip_invalido(motivo: str) -> ErrorDominio:
    return ErrorDominio("recibo_clip_invalido", "invalido", {"motivo": motivo})


def _verificar_recibos_foto(
    usuario: Usuario, cuerpo: IngestaClipV1, recibos: Sequence[str], prefijo: str, ahora, verificador: VerificadorRecibos
) -> list[dict[str, object]]:
    """Verifica un recibo por foto (uid, ruta, tamaño y MIME) y los devuelve con su sha256 resuelto."""
    from qtpillo_dominio.casos_uso.ingesta import _recibo_invalido

    if len(recibos) != len(cuerpo.evidencias):
        raise _recibo_invalido("cantidad")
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
    return evidencias


def ingerir_reporte_clip(
    usuario: Usuario,
    cuerpo: IngestaClipV1,
    recibo_clip: str,
    recibos: Sequence[str],
    *,
    repo: RepositorioUsuario,
    verificador: VerificadorRecibos,
    reloj: Reloj,
    auditor: Auditor,
) -> tuple[ReporteCreadoV1, bool]:
    """Verifica el recibo del clip y uno por foto y llama `crear_reporte_clip()` con el JWT.

    Devuelve `(reporte, creado)`; `creado=False` cuando la base reconoció el mismo material y
    reemitió la fila existente (idempotencia verificada por sha256, no por un 409 ambiguo).
    """
    validar_metadatos_captura(cuerpo)
    ahora = reloj.ahora()
    prefijo = f"{usuario.uid}/{cuerpo.reporte_id}/"

    try:
        datos_clip = verificador.verificar(recibo_clip, ahora)
    except Exception as exc:
        raise _recibo_clip_invalido("formato") from exc
    if datos_clip.expira_en <= ahora:
        raise _recibo_clip_invalido("vencido")
    if datos_clip.uid != usuario.uid:
        raise _recibo_clip_invalido("ajeno")
    if datos_clip.ruta != cuerpo.clip.ruta_storage or not datos_clip.ruta.startswith(prefijo):
        raise _recibo_clip_invalido("ruta")
    if datos_clip.tamano != cuerpo.clip.tamano_bytes or datos_clip.mime != cuerpo.clip.mime:
        raise _recibo_clip_invalido("contenido")

    evidencias = _verificar_recibos_foto(usuario, cuerpo, recibos, prefijo, ahora, verificador)
    clip = cuerpo.clip.model_dump(mode="json") | {"sha256_servidor": datos_clip.sha256}

    reporte, creado = repo.crear_reporte_clip(usuario, argumentos_crear_reporte_clip(cuerpo, evidencias, clip))
    auditar_sin_fallar(
        auditor,
        RegistroAuditoria(
            accion="api.reporte_clip_ingerido",
            actor_tipo="sistema",
            resultado="ok",
            actor_id=usuario.uid,
            detalle={"evidencias": len(evidencias)},
        ),
    )
    return reporte, creado


__all__ = [
    "BUCKET_CLIPS_ORIGINALES",
    "DURACION_MAXIMA_S",
    "DURACION_MINIMA_S",
    "EXTENSION_POR_MIME_CLIP",
    "MIME_POR_EXTENSION_CLIP",
    "PATRON_NOMBRE_CLIP",
    "TAMANO_MAXIMO_CLIP",
    "argumentos_crear_reporte_clip",
    "detectar_mime_clip",
    "ingerir_reporte_clip",
    "recibir_clip_original",
]
