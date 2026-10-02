"""Dobles de los puertos de `qtpillo_dominio` y datos fijos para pruebas sin red ni base.

Importable desde los tests en cualquier `--import-mode` porque `conftest.py` añade esta carpeta a `sys.path`.

Cada doble registra sus llamadas en orden y permite inyectar un fallo; ninguno abre sockets,
lee archivos ni usa criptografía real salvo el sha256 de `HuellaFalsa` (solo en pruebas).
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from qtpillo_contratos import ReporteCreadoV1
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import ClienteIntegracion, Usuario
from qtpillo_dominio.modelos import (
    AccesoEvidencia,
    AccesoFotograma,
    AccesoVideoTemporal,
    DatosRecibo,
    DecisionBase,
    EventoCustodia,
    RegistroAuditoria,
    ResultadoCalendario,
    SolicitudVideoTemporal,
)

AHORA = datetime(2026, 9, 15, 12, 0, 0, tzinfo=UTC)
UID = UUID("11111111-1111-4111-8111-111111111111")
OTRO_UID = UUID("99999999-9999-4999-8999-999999999999")
REPORTE_ID = UUID("22222222-2222-4222-8222-222222222222")
EVIDENCIA_ID = UUID("33333333-3333-4333-8333-333333333333")
NOMBRE = "44444444-4444-4444-8444-444444444444.jpg"
RUTA = f"{UID}/{REPORTE_ID}/{NOMBRE}"
HASH_EVENTO = "ab" * 32
HUELLA_CLAVE = "cd" * 32
CLAVE_FIRMA_ID = UUID("55555555-5555-4555-8555-555555555555")
SELLO_ID = UUID("66666666-6666-4666-8666-666666666666")
DECISION_ID = UUID("77777777-7777-4777-8777-777777777777")
CLIENTE_ID = UUID("88888888-8888-4888-8888-888888888888")
API_KEY = "qtp_" + "0f" * 32

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 120
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 120
WEBP = b"RIFF" + b"\x10\x00\x00\x00" + b"WEBP" + b"VP8 " + b"\x00" * 120
HEIC = b"\x00\x00\x00\x18ftypheic" + b"\x00" * 120
MP4 = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 120
WEBM = b"\x1a\x45\xdf\xa3" + b"\x00" * 120
NOMBRE_CLIP = "77777777-7777-4777-8777-777777777777.mp4"
RUTA_CLIP = f"{UID}/{REPORTE_ID}/{NOMBRE_CLIP}"


def sha256_hex(datos: bytes) -> str:
    return hashlib.sha256(datos).hexdigest()


# ----------------------------------------------------------------------------- dobles


@dataclass
class RelojFijo:
    instante: datetime = AHORA

    def ahora(self) -> datetime:
        return self.instante


class HuellaFalsa:
    """sha256 real: el dominio no lo calcula, pero las pruebas comparan contra él."""

    def sha256_hex(self, contenido: bytes) -> str:
        return sha256_hex(contenido)


@dataclass
class RecibosFalsos:
    """Emisor y verificador que comparten un registro en memoria; el token cumple el patrón del contrato."""

    emitidos: dict[str, DatosRecibo] = field(default_factory=dict)
    verificar_vencimiento: bool = False

    def emitir(self, datos: DatosRecibo) -> str:
        cuerpo = f"{len(self.emitidos):020d}"
        token = f"v1.{cuerpo}.{'F' * 43}"
        self.emitidos[token] = datos
        return token

    def verificar(self, recibo: str, ahora: datetime) -> DatosRecibo:
        datos = self.emitidos.get(recibo)
        if datos is None:
            raise ErrorDominio("recibo_original_invalido", "invalido")
        if self.verificar_vencimiento and datos.expira_en <= ahora:
            raise ErrorDominio("recibo_original_invalido", "invalido")
        return datos


@dataclass
class AlmacenFalso:
    resultado: str = "creado"
    fallo: Exception | None = None
    llamadas: list[tuple[Usuario, str, bytes, str]] = field(default_factory=list)

    def subir(self, usuario: Usuario, ruta: str, contenido: bytes, mime: str) -> str:
        self.llamadas.append((usuario, ruta, contenido, mime))
        if self.fallo is not None:
            raise self.fallo
        return self.resultado


@dataclass
class AuditorFalso:
    registros: list[RegistroAuditoria] = field(default_factory=list)
    fallo: Exception | None = None

    def auditar(self, registro: RegistroAuditoria) -> None:
        self.registros.append(registro)
        if self.fallo is not None:
            raise self.fallo

    def acciones(self) -> list[str]:
        return [r.accion for r in self.registros]


@dataclass
class RepositorioUsuarioFalso:
    reporte_creado: ReporteCreadoV1 | Exception | None = None
    reporte_clip: tuple[ReporteCreadoV1, bool] | Exception | None = None
    acceso: AccesoEvidencia | Exception | None = None
    secuencia: dict | Exception | None = None
    acceso_fotograma: AccesoFotograma | Exception | None = None
    solicitud_video: SolicitudVideoTemporal | Exception | None = None
    acceso_video: AccesoVideoTemporal | Exception | None = None
    estado_video: tuple | Exception | None = None
    llamadas: list[tuple] = field(default_factory=list)
    orden: list[str] = field(default_factory=list)

    def crear_reporte(self, usuario: Usuario, argumentos: dict) -> ReporteCreadoV1:
        self.llamadas.append(("crear_reporte", usuario, argumentos))
        if isinstance(self.reporte_creado, Exception):
            raise self.reporte_creado
        assert self.reporte_creado is not None
        return self.reporte_creado

    def crear_reporte_clip(self, usuario: Usuario, argumentos: dict) -> tuple[ReporteCreadoV1, bool]:
        self.llamadas.append(("crear_reporte_clip", usuario, argumentos))
        if isinstance(self.reporte_clip, Exception):
            raise self.reporte_clip
        assert self.reporte_clip is not None
        return self.reporte_clip

    def registrar_acceso_evidencia(self, usuario: Usuario, evidencia_id: UUID, motivo: str | None) -> AccesoEvidencia:
        self.llamadas.append(("registrar_acceso_evidencia", usuario, evidencia_id, motivo))
        self.orden.append("acceso")
        if isinstance(self.acceso, Exception):
            raise self.acceso
        assert self.acceso is not None
        return self.acceso

    # ------------------------------------------------ secuencia y video temporal (CA-backoffice-visor-secuencia)

    def leer_secuencia_clip(self, usuario: Usuario, reporte_id: UUID) -> dict:
        self.llamadas.append(("leer_secuencia_clip", usuario, reporte_id))
        if isinstance(self.secuencia, Exception):
            raise self.secuencia
        if self.secuencia is None:
            return {"estado_clip": "no_encontrado", "duracion_s": 0.0, "fotogramas": []}
        return self.secuencia

    def registrar_acceso_fotograma_clip(self, usuario: Usuario, fotograma_id: UUID) -> AccesoFotograma:
        self.llamadas.append(("registrar_acceso_fotograma_clip", usuario, fotograma_id))
        self.orden.append("acceso")
        if isinstance(self.acceso_fotograma, Exception):
            raise self.acceso_fotograma
        assert self.acceso_fotograma is not None
        return self.acceso_fotograma

    def solicitar_video_temporal(self, usuario: Usuario, reporte_id: UUID) -> SolicitudVideoTemporal:
        self.llamadas.append(("solicitar_video_temporal", usuario, reporte_id))
        if isinstance(self.solicitud_video, Exception):
            raise self.solicitud_video
        assert self.solicitud_video is not None
        return self.solicitud_video

    def url_video_temporal(self, usuario: Usuario, solicitud_id: UUID) -> AccesoVideoTemporal:
        self.llamadas.append(("url_video_temporal", usuario, solicitud_id))
        if isinstance(self.acceso_video, Exception):
            raise self.acceso_video
        assert self.acceso_video is not None
        return self.acceso_video

    def estado_video_temporal(self, usuario: Usuario, reporte_id: UUID, solicitud_id: UUID | None = None) -> tuple:
        self.llamadas.append(("estado_video_temporal", usuario, reporte_id, solicitud_id))
        if isinstance(self.estado_video, Exception):
            raise self.estado_video
        assert self.estado_video is not None
        return self.estado_video


@dataclass
class FirmadorUrlsFalso:
    url: str = "https://proyecto.supabase.co/storage/v1/object/sign/evidencias-derivadas/x?token=abc"
    fallo: Exception | None = None
    llamadas: list[tuple[str, str, int]] = field(default_factory=list)
    orden: list[str] = field(default_factory=list)

    def firmar(self, bucket: str, ruta: str, ttl_segundos: int) -> str:
        self.llamadas.append((bucket, ruta, ttl_segundos))
        self.orden.append("firma")
        if self.fallo is not None:
            raise self.fallo
        return self.url


@dataclass
class FirmadorEventosFalso:
    huella: str = HUELLA_CLAVE
    firma: bytes = b"\x01" * 64
    fallo: Exception | None = None
    mensajes: list[bytes] = field(default_factory=list)

    def firmar(self, mensaje: bytes) -> bytes:
        self.mensajes.append(mensaje)
        if self.fallo is not None:
            raise self.fallo
        return self.firma


@dataclass
class CalendarioFalso:
    resultado: ResultadoCalendario | Exception = field(
        default_factory=lambda: ResultadoCalendario(
            prueba=b"\x00ots", detalle={"calendario": "https://a.calendar", "http_status": 200}
        )
    )
    llamadas: list[str] = field(default_factory=list)

    def enviar(self, hash_hex: str) -> ResultadoCalendario:
        self.llamadas.append(hash_hex)
        if isinstance(self.resultado, Exception):
            raise self.resultado
        return self.resultado


@dataclass
class RepositorioServicioFalso:
    """Conexión `qtpillo_api` simulada. Los `fallo_*` se lanzan tal cual; `None` = éxito."""

    constancias: dict[tuple[UUID, str], str] = field(default_factory=dict)
    constancias_clip: dict[tuple[UUID, str], str] = field(default_factory=dict)
    fallo_constancia: Exception | None = None
    fallo_consulta_constancia: Exception | None = None
    fallo_constancia_clip: Exception | None = None
    fallo_consulta_constancia_clip: Exception | None = None
    decision: DecisionBase | Exception | None = None
    expediente: dict | Exception | None = None
    cliente: ClienteIntegracion | None = None
    claves: dict[str, UUID] = field(default_factory=dict)
    fallo_clave: Exception | None = None
    fallo_firmar: Exception | None = None
    firmado_previamente: bool = False
    fallo_sello: Exception | None = None
    sello_id: UUID = SELLO_ID
    fallo_auditar: Exception | None = None
    llamadas: list[str] = field(default_factory=list)
    auditorias: list[RegistroAuditoria] = field(default_factory=list)
    firmas: list[tuple[int, UUID, bytes]] = field(default_factory=list)
    sellos: list[tuple[UUID, str, bytes | None, dict]] = field(default_factory=list)
    decisiones: list[tuple[Usuario, UUID, dict]] = field(default_factory=list)
    # integración (reto1-mcp-dominio)
    expediente_int: dict | Exception | None = None
    filas_listado: list[dict] | Exception = field(default_factory=list)
    datos_estadisticas: dict | Exception | None = None
    reporte_por_numero: UUID | Exception | None = None
    decision_mcp: object | Exception | None = None
    consultas: list[tuple] = field(default_factory=list)
    # OAuth / confirmaciones (lote 95)
    oauth_cliente_dato: object | Exception | None = None
    oauth_transaccion_dato: object | Exception | None = None
    oauth_canje: tuple | Exception | None = None
    oauth_acceso: object | Exception | None = None
    oauth_rotacion: object | Exception | None = None
    oauth_revocar: bool = True
    confirmacion_resolver_estado: str = "ninguna"
    confirmacion_id: UUID = UUID("99999999-9999-4999-8999-999999999999")
    confirmacion_confirmar_ok: bool = True
    confirmacion_cancelar_ok: bool = True
    confirmacion_pendientes_lista: list = field(default_factory=list)

    def registrar_decision(self, usuario: Usuario, reporte_id: UUID, solicitud: dict) -> DecisionBase:
        self.llamadas.append("registrar_decision")
        self.decisiones.append((usuario, reporte_id, solicitud))
        if isinstance(self.decision, Exception):
            raise self.decision
        assert self.decision is not None
        return self.decision

    def _resultado(self, valor):
        if isinstance(valor, Exception):
            raise valor
        return valor

    def expediente_integracion(self, numero: str) -> dict | None:
        self.llamadas.append("expediente_integracion")
        self.consultas.append(("expediente_integracion", numero))
        return self._resultado(self.expediente_int)

    def listar_reportes(self, filtros, limite: int, cursor) -> list[dict]:
        self.llamadas.append("listar_reportes")
        self.consultas.append(("listar_reportes", filtros, limite, cursor))
        return self._resultado(self.filas_listado)

    def estadisticas(self, origen: str) -> dict:
        self.llamadas.append("estadisticas")
        self.consultas.append(("estadisticas", origen))
        return self._resultado(self.datos_estadisticas)

    def reporte_id_por_numero(self, numero: str) -> UUID | None:
        self.llamadas.append("reporte_id_por_numero")
        self.consultas.append(("reporte_id_por_numero", numero))
        return self._resultado(self.reporte_por_numero)

    def registrar_decision_mcp(self, usuario: Usuario, reporte_id: UUID, solicitud: dict, cliente_id: UUID):
        self.llamadas.append("registrar_decision_mcp")
        self.consultas.append(("registrar_decision_mcp", usuario, reporte_id, solicitud, cliente_id))
        return self._resultado(self.decision_mcp)

    def registrar_decision_mcp_confirmada(self, usuario: Usuario, reporte_id: UUID, solicitud: dict, cliente_id: UUID,
                                          numero: str, cuerpo_hash: str):
        self.llamadas.append("registrar_decision_mcp_confirmada")
        self.consultas.append(
            ("registrar_decision_mcp_confirmada", usuario, reporte_id, solicitud, cliente_id, numero, cuerpo_hash)
        )
        return self._resultado(self.decision_mcp)

    # ------------------------------------------------------------ OAuth / confirmaciones

    def oauth_registrar_cliente(self, client_id: str, nombre: str | None, redirect_uris: tuple[str, ...]) -> bool:
        self.llamadas.append("oauth_registrar_cliente")
        return True

    def oauth_cliente(self, client_id: str):
        self.llamadas.append("oauth_cliente")
        return self._resultado(self.oauth_cliente_dato)

    def oauth_crear_transaccion(self, transaccion_hash, client_id, redirect_uri, challenge, state, expira_en) -> bool:
        self.llamadas.append("oauth_crear_transaccion")
        return True

    def oauth_transaccion(self, transaccion_hash: str):
        self.llamadas.append("oauth_transaccion")
        return self._resultado(self.oauth_transaccion_dato)

    def oauth_aprobar_transaccion(self, transaccion_hash, codigo_hash, uid, expira_en) -> bool:
        self.llamadas.append("oauth_aprobar_transaccion")
        return True

    def oauth_cancelar_transaccion(self, transaccion_hash: str) -> bool:
        self.llamadas.append("oauth_cancelar_transaccion")
        return True

    def oauth_canjear_codigo(self, *args):
        self.llamadas.append("oauth_canjear_codigo")
        return self._resultado(self.oauth_canje)

    def oauth_resolver_access(self, access_hash: str):
        self.llamadas.append("oauth_resolver_access")
        return self._resultado(self.oauth_acceso)

    def oauth_rotar_refresh(self, *args):
        self.llamadas.append("oauth_rotar_refresh")
        return self._resultado(self.oauth_rotacion)

    def oauth_revocar_grant(self, token_hash: str) -> bool:
        self.llamadas.append("oauth_revocar_grant")
        return self.oauth_revocar

    def confirmacion_solicitar(self, uid, cliente_id, numero, accion, cuerpo_hash, expira_en):
        from qtpillo_dominio.modelos import ConfirmacionDecision

        self.llamadas.append("confirmacion_solicitar")
        self.consultas.append(("confirmacion_solicitar", uid, cliente_id, numero, accion, cuerpo_hash))
        return ConfirmacionDecision(id=self.confirmacion_id, estado="pendiente")

    def confirmacion_resolver(self, uid, cliente_id, numero, accion, cuerpo_hash) -> str:
        self.llamadas.append("confirmacion_resolver")
        self.consultas.append(("confirmacion_resolver", uid, cliente_id, numero, accion, cuerpo_hash))
        return self.confirmacion_resolver_estado

    def confirmacion_confirmar(self, confirmacion_id, uid, expira_en) -> bool:
        self.llamadas.append("confirmacion_confirmar")
        return self.confirmacion_confirmar_ok

    def confirmacion_cancelar(self, confirmacion_id, uid) -> bool:
        self.llamadas.append("confirmacion_cancelar")
        return self.confirmacion_cancelar_ok

    def confirmacion_pendientes(self, uid):
        self.llamadas.append("confirmacion_pendientes")
        return list(self.confirmacion_pendientes_lista)

    def verificar_expediente(self, numero: str) -> dict | None:
        self.llamadas.append("verificar_expediente")
        if isinstance(self.expediente, Exception):
            raise self.expediente
        return self.expediente

    def autenticar_cliente(self, api_key: str) -> ClienteIntegracion | None:
        self.llamadas.append("autenticar_cliente")
        return self.cliente

    def clave_firma_vigente(self, huella: str) -> UUID | None:
        self.llamadas.append("clave_firma_vigente")
        if self.fallo_clave is not None:
            raise self.fallo_clave
        return self.claves.get(huella)

    def firmar_evento(self, evento_id: int, clave_firma_id: UUID, firma: bytes) -> None:
        self.llamadas.append("firmar_evento")
        self.firmas.append((evento_id, clave_firma_id, firma))
        if self.fallo_firmar is not None:
            raise self.fallo_firmar

    def evento_firmado(self, evento_id: int) -> bool:
        self.llamadas.append("evento_firmado")
        return self.firmado_previamente

    def solicitar_sello(self, reporte_id: UUID, hash_sellado: str, prueba: bytes | None, detalle: dict) -> UUID:
        self.llamadas.append("solicitar_sello")
        self.sellos.append((reporte_id, hash_sellado, prueba, dict(detalle)))
        if self.fallo_sello is not None:
            raise self.fallo_sello
        return self.sello_id

    def constancia_original(self, uid: UUID, ruta_sha256: str) -> str | None:
        self.llamadas.append("constancia_original")
        if self.fallo_consulta_constancia is not None:
            raise self.fallo_consulta_constancia
        return self.constancias.get((uid, ruta_sha256))

    def registrar_constancia_original(self, uid: UUID, *, sha256: str, ruta_sha256: str, tamano: int, mime: str) -> None:
        self.llamadas.append("registrar_constancia_original")
        if self.fallo_constancia is not None:
            raise self.fallo_constancia
        self.constancias[(uid, ruta_sha256)] = sha256

    def constancia_clip(self, uid: UUID, ruta_sha256: str) -> str | None:
        self.llamadas.append("constancia_clip")
        if self.fallo_consulta_constancia_clip is not None:
            raise self.fallo_consulta_constancia_clip
        return self.constancias_clip.get((uid, ruta_sha256))

    def registrar_constancia_clip(
        self, uid: UUID, *, sha256: str, ruta_sha256: str, tamano: int, mime: str, duracion_s: float
    ) -> None:
        self.llamadas.append("registrar_constancia_clip")
        if self.fallo_constancia_clip is not None:
            raise self.fallo_constancia_clip
        self.constancias_clip[(uid, ruta_sha256)] = sha256

    def auditar(self, registro: RegistroAuditoria) -> None:
        self.llamadas.append("auditar")
        self.auditorias.append(registro)
        if self.fallo_auditar is not None:
            raise self.fallo_auditar

    def acciones(self) -> list[str]:
        return [r.accion for r in self.auditorias]


# ----------------------------------------------------------------------------- datos


def expediente_valido(numero: str = "QTP-2026-000123") -> dict:
    """Salida de `verificar_expediente()` conforme a `verificacion_expediente.v1`."""
    return {
        "numero_expediente": numero,
        "estado": "aprobado",
        "ciudad": "Medellin",
        "recibido_en": "2026-09-15T10:00Z",
        "decision_final_en": "2026-09-15",
        "codigo_infraccion": "C.02",
        "articulo_cnt": "Art. 131 lit. C.02",
        "evidencias": [
            {
                "id": str(EVIDENCIA_ID),
                "tipo": "original",
                "orden": 1,
                "sha256": "aa" * 32,
                "tamano_bytes": 1024,
                "hash_cliente_coincide": True,
                "purgada": False,
            }
        ],
        "cadena": {
            "integra": True,
            "eventos": 2,
            "hash_genesis": "00" * 32,
            "hash_cabeza": HASH_EVENTO,
            "primer_evento_en": "2026-09-15T10:00Z",
            "ultimo_evento_en": "2026-09-15T11:00Z",
            "eventos_detalle": [
                {
                    "secuencia": 1,
                    "accion": "reporte_creado",
                    "actor_tipo": "ciudadano",
                    "ocurrido_en": "2026-09-15T10:00Z",
                    "hash": "11" * 32,
                },
                {
                    "secuencia": 2,
                    "accion": "decision_registrada",
                    "actor_tipo": "validador",
                    "ocurrido_en": "2026-09-15T11:00Z",
                    "hash": HASH_EVENTO,
                },
            ],
        },
        "sellos": [{"proveedor": "opentimestamps", "estado": "pendiente", "hash_sellado": HASH_EVENTO, "confirmado_en": None}],
        "firma": {"clave_firma_id": str(CLAVE_FIRMA_ID), "huella": HUELLA_CLAVE, "eventos_firmados": 1},
        "verificado_en": "2026-09-15T12:00:00+00:00",
    }


def cuerpo_ingesta(*evidencias: dict) -> dict:
    """Payload `ingesta_reporte.v1` con las evidencias dadas (o una por defecto sobre RUTA)."""
    if not evidencias:
        evidencias = (evidencia_ingesta(),)
    return {
        "reporte_id": str(REPORTE_ID),
        "ubicacion": {"lat": 6.25, "lon": -75.56},
        "precision_gps_m": 5.5,
        "aviso_legal_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        "consentimiento_hash": "ee" * 32,
        "origen_captura": "live",
        "evidencias": list(evidencias),
    }


def metadatos_captura(via: str = "camara") -> dict:
    """`metadatos_captura.v1` mínimo y coherente: `camara` con ajustes de la pista, `galeria` con archivo de origen."""
    metadatos: dict = {
        "version": 1,
        "via": via,
        "dispositivo": {"plataforma": "Android", "movil": True},
        "exif_escrito": {"make": "Google", "gps": True},
        "campos": {"capturado_en": "camara" if via == "camara" else "exif_archivo", "ubicacion": "gps_dispositivo"},
        "campos_completados": [],
    }
    if via == "camara":
        metadatos["camara"] = {"ancho_px": 1920, "alto_px": 1440, "facing_mode": "environment"}
    else:
        metadatos["archivo"] = {"mime_origen": "image/jpeg", "exif_presente": True, "convertido": False}
    return metadatos


def evidencia_ingesta(ruta: str = RUTA, tamano: int = len(JPEG), mime: str = "image/jpeg", orden: int = 1) -> dict:
    return {
        "ruta_storage": ruta,
        "mime": mime,
        "tamano_bytes": tamano,
        "ancho_px": 640,
        "alto_px": 480,
        "hash_cliente": sha256_hex(JPEG),
        "orden": orden,
    }


def clip_ingesta(
    ruta: str = RUTA_CLIP,
    tamano: int | None = None,
    mime: str = "video/mp4",
    duracion_s: float = 5.0,
    contenido: bytes = MP4,
) -> dict:
    """Objeto `clip` de `ingesta_clip.v1` coherente con los bytes dados."""
    return {
        "ruta_storage": ruta,
        "mime": mime,
        "tamano_bytes": len(contenido) if tamano is None else tamano,
        "duracion_s": duracion_s,
        "hash_cliente": sha256_hex(contenido),
    }


def cuerpo_ingesta_clip(*evidencias: dict, clip: dict | None = None, **overrides: object) -> dict:
    """Payload `ingesta_clip.v1`: clip + 1-3 fotos, heredando los campos de `ingesta_reporte.v1`."""
    if not evidencias:
        evidencias = (evidencia_ingesta(),)
    cuerpo = cuerpo_ingesta(*evidencias)
    cuerpo["clip"] = clip if clip is not None else clip_ingesta()
    cuerpo.update(overrides)
    return cuerpo


def datos_recibo_clip(
    *,
    uid: UUID = UID,
    ruta: str = RUTA_CLIP,
    contenido: bytes = MP4,
    mime: str = "video/mp4",
    tamano: int | None = None,
    expira_en: datetime | None = None,
) -> DatosRecibo:
    return datos_recibo(uid=uid, ruta=ruta, contenido=contenido, mime=mime, tamano=tamano, expira_en=expira_en)


def datos_recibo(
    *,
    uid: UUID = UID,
    ruta: str = RUTA,
    contenido: bytes = JPEG,
    mime: str = "image/jpeg",
    tamano: int | None = None,
    expira_en: datetime | None = None,
) -> DatosRecibo:
    return DatosRecibo(
        uid=uid,
        ruta=ruta,
        sha256=sha256_hex(contenido),
        tamano=len(contenido) if tamano is None else tamano,
        mime=mime,
        expira_en=AHORA + timedelta(days=7) if expira_en is None else expira_en,
    )


def decision_base(estado: str = "aprobado") -> DecisionBase:
    return DecisionBase(
        decision_id=DECISION_ID,
        creado_en=AHORA,
        estado_reporte=estado,
        evento=EventoCustodia(id=41, secuencia=7, hash=HASH_EVENTO),
    )


__all__ = [
    "AHORA",
    "API_KEY",
    "CLAVE_FIRMA_ID",
    "CLIENTE_ID",
    "DECISION_ID",
    "EVIDENCIA_ID",
    "HASH_EVENTO",
    "HEIC",
    "HUELLA_CLAVE",
    "JPEG",
    "MP4",
    "NOMBRE",
    "NOMBRE_CLIP",
    "OTRO_UID",
    "PNG",
    "REPORTE_ID",
    "RUTA",
    "RUTA_CLIP",
    "SELLO_ID",
    "UID",
    "WEBM",
    "WEBP",
    "clip_ingesta",
    "cuerpo_ingesta_clip",
    "datos_recibo_clip",
    "uuid4",
]
