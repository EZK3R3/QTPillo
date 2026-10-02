"""Puertos (`typing.Protocol`) que la API y el MCP implementan con sus adaptadores; el dominio solo los invoca.

Convenciones para los adaptadores:
- Cuando la base responde con un error conocido (prefijo `^([a-z_]{3,60}):`, SQLSTATE de la lista de la ruta), el
  adaptador lanza `ErrorDominio(code, tipo)`; el dominio lo propaga o decide sobre él. Otras excepciones se dejan pasar
  y el dominio las envuelve solo donde el anexo lo fija (Storage, constancia, firma y sello).
- `RepositorioUsuario` actúa con el JWT de `Usuario` reenviado (RLS decide); `RepositorioServicio` es la conexión
  `qtpillo_api`; `FirmadorUrls` es el único punto que usa `service_role` y solo en `/storage/v1/object/sign`.
- La criptografía (HMAC del recibo, sha256, Ed25519) vive fuera: `EmisorRecibos`, `VerificadorRecibos`, `Huella`,
  `FirmadorEventos`.
- `LectorFicha` (JWT del usuario) y `ProveedorRegistros` (RUNT y SIMIT; hoy `RegistrosSimulados`) alimentan la ficha
  integrada del vehículo objetivo (DA-96); conectar un proveedor real es otro adaptador del mismo puerto.
- `MotorConversacional` es el modelo de lenguaje del asistente: recibe una `PeticionMotor` neutra (sin formato de
  proveedor) y devuelve fragmentos en orden. Sus fallos son `ErrorDominio(code, "dependencia")` con `code` en
  `CODES_MOTOR`, sin cuerpo de respuesta, URL ni secreto.
"""

from __future__ import annotations

from collections.abc import Iterator, Mapping
from dataclasses import dataclass, field
from datetime import datetime
from typing import Literal, Protocol
from uuid import UUID

from qtpillo_dominio.identidad import ClienteIntegracion, Usuario
from qtpillo_dominio.modelos import (
    AccesoEvidencia,
    AccesoFotograma,
    AccesoOAuth,
    AccesoVideoTemporal,
    ClienteOAuth,
    ConfirmacionDecision,
    ConfirmacionPendiente,
    ContextoRegistros,
    Cursor,
    DatosRecibo,
    DecisionBase,
    DecisionIntegracionBase,
    ExpedienteFicha,
    FichaRegistros,
    FiltrosListado,
    RegistroAuditoria,
    ReporteCreadoV1,
    ResultadoCalendario,
    RotacionOAuth,
    SolicitudVideoTemporal,
    TransaccionOAuth,
)

ResultadoSubida = Literal["creado", "existente"]


class RepositorioUsuario(Protocol):
    """PostgREST con el JWT del usuario: `rpc/crear_reporte` y `rpc/registrar_acceso_evidencia`."""

    def crear_reporte(self, usuario: Usuario, argumentos: Mapping[str, object]) -> ReporteCreadoV1:
        """Argumentos `p_*` de `crear_reporte`; devuelve la fila con `numero_expediente` (lo asigna la base al crear).

        Errores conocidos → `reporte_ya_recibido`, `limite_ingesta` (detalle), `metadatos_incoherentes`,
        `evidencias_invalidas`, `ruta_storage_invalida`, `consentimiento_invalido`, `aviso_legal_no_vigente`; el CHECK de `metadatos_captura` (23514) → `contrato_invalido`.
        """
        ...

    def registrar_acceso_evidencia(self, usuario: Usuario, evidencia_id: UUID, motivo: str | None) -> AccesoEvidencia:
        """Emite `evidencia_accedida`; errores → `evidencia_no_encontrada`, `acceso_denegado`, `motivo_invalido`."""
        ...

    def crear_reporte_clip(self, usuario: Usuario, argumentos: Mapping[str, object]) -> tuple[ReporteCreadoV1, bool]:
        """Argumentos `p_*` de `crear_reporte_clip`; devuelve `(fila, creado)`.

        `creado=False` cuando la base reconoció el material ya registrado como el mismo envío
        (idempotencia por sha256) y reemitió la fila existente. Errores conocidos → los mismos de
        `crear_reporte` más `clip_original_invalido` y `reporte_ya_recibido`.
        """
        ...

    # ------------------------------------------------------------ secuencia y video temporal (CA-backoffice-visor-secuencia)

    def leer_secuencia_clip(self, usuario: Usuario, reporte_id: UUID) -> Mapping[str, object]:
        """Lee `reportes_clips.estado/duracion_s` y los `clips_fotogramas` del reporte (RLS validador).

        Devuelve `{estado_clip, duracion_s, fotogramas: [{id, tipo, indice, ancho_px, alto_px}]}`;
        nunca la ruta del original. `estado_clip='no_encontrado'` cuando el reporte no tiene clip.
        """
        ...

    def registrar_acceso_fotograma_clip(self, usuario: Usuario, fotograma_id: UUID) -> AccesoFotograma:
        """`rpc/registrar_acceso_fotograma_clip`; errores → `acceso_denegado`, `evidencia_no_encontrada`."""
        ...

    def solicitar_video_temporal(self, usuario: Usuario, reporte_id: UUID) -> SolicitudVideoTemporal:
        """`rpc/solicitar_video_temporal`; errores → `acceso_denegado`, `sin_fotogramas`, `video_no_disponible`."""
        ...

    def url_video_temporal(self, usuario: Usuario, solicitud_id: UUID) -> AccesoVideoTemporal:
        """`rpc/url_video_temporal`; errores → `video_vencido`, `video_en_proceso`, `video_no_disponible`."""
        ...

    def estado_video_temporal(
        self, usuario: Usuario, reporte_id: UUID, solicitud_id: UUID | None = None
    ) -> tuple[str, str, datetime | None]:
        """Estado de la solicitud activa (o de `solicitud_id` si se indica): `(id, estado, expira_en)`."""
        ...


class RepositorioServicio(Protocol):
    """Conexión `qtpillo_api` (psycopg). Solo `registrar_decision` lleva los claims del JWT en su transacción."""

    def registrar_decision(self, usuario: Usuario, reporte_id: UUID, solicitud: Mapping[str, object]) -> DecisionBase:
        """`set_config('request.jwt.claims', …, true)` + `registrar_decision_api(reporte_id, solicitud::jsonb)`."""
        ...

    def verificar_expediente(self, numero: str) -> Mapping[str, object] | None:
        """`select public.verificar_expediente(numero)`; `None` cuando la función devuelve null."""
        ...

    def autenticar_cliente(self, api_key: str) -> ClienteIntegracion | None:
        """`select * from public.autenticar_cliente_integracion(api_key)`; `None` sin filas."""
        ...

    def clave_firma_vigente(self, huella: str) -> UUID | None:
        """Id de `claves_firma` vigente para la huella de la clave pública; `None` si no está registrada."""
        ...

    def firmar_evento(self, evento_id: int, clave_firma_id: UUID, firma: bytes) -> None:
        """`select public.firmar_evento(evento_id, clave_firma_id, firma)`; ya firmado → `custodia_inmutable`."""
        ...

    def evento_firmado(self, evento_id: int) -> bool:
        """`True` si `custodia_eventos.firma` ya tiene valor."""
        ...

    def solicitar_sello(self, reporte_id: UUID, hash_sellado: str, prueba: bytes | None, detalle: Mapping[str, object]) -> UUID:
        """`select public.solicitar_sello_expediente(reporte_id, hash_sellado, prueba, detalle::jsonb)`."""
        ...

    def constancia_original(self, uid: UUID, ruta_sha256: str) -> str | None:
        """sha256 registrado en la última constancia `api.original_recibido` del uid para esa ruta; `None` si no hay."""
        ...

    def registrar_constancia_original(self, uid: UUID, *, sha256: str, ruta_sha256: str, tamano: int, mime: str) -> None:
        """Inserta la constancia `api.original_recibido` en `auditoria_log` (actor `sistema`, `actor_id = uid`)."""
        ...

    def constancia_clip(self, uid: UUID, ruta_sha256: str) -> str | None:
        """sha256 registrado en la última constancia `api.clip_recibido` del uid para esa ruta; `None` si no hay."""
        ...

    def registrar_constancia_clip(
        self, uid: UUID, *, sha256: str, ruta_sha256: str, tamano: int, mime: str, duracion_s: float
    ) -> None:
        """Inserta la constancia `api.clip_recibido` del clip en `auditoria_log` (actor `sistema`, `actor_id = uid`)."""
        ...

    def auditar(self, registro: RegistroAuditoria) -> None:
        """Inserta en `auditoria_log` (transacción sin claims)."""
        ...

    # ------------------------------------------------------------ integración (tools MCP y espejo REST)

    def expediente_integracion(self, numero: str) -> Mapping[str, object] | None:
        """Fila completa del expediente como la ve `qtpillo_api` (políticas `_select_api`) más `verificar_cadena`.

        Claves: `numero_expediente`, `estado`, `ciudad`, `recibido_en`, `capturado_en`, `latitud`, `longitud`,
        `analisis`, `clasificacion`, `score`, `vehiculo` (placa completa), `decision`, `evidencias`, `cadena`.
        Puede traer más columnas: la minimización y la lista blanca las aplica el dominio. `None` si no existe.
        """
        ...

    def listar_reportes(self, filtros: FiltrosListado, limite: int, cursor: Cursor | None) -> list[Mapping[str, object]]:
        """Hasta `limite` reportes con `numero_expediente`, `recibido_en desc, id desc`, estrictamente tras `cursor`.

        Claves por fila: `id`, `numero_expediente`, `estado`, `ciudad`, `recibido_en`, `codigo_infraccion`, `score`,
        `decision_umbral`. El dominio pide `limite + 1` para saber si hay otra página.
        """
        ...

    def estadisticas(self, origen: str) -> Mapping[str, object]:
        """`{cobertura, metricas, conteos}` desde las 7 vistas de §14.8; con `origen = 'simulado'`, `metricas` null."""
        ...

    def reporte_id_por_numero(self, numero: str) -> UUID | None:
        """Id del reporte con ese `numero_expediente`; `None` si no existe."""
        ...

    def registrar_decision_mcp(
        self, usuario: Usuario, reporte_id: UUID, solicitud: Mapping[str, object], cliente_id: UUID
    ) -> DecisionIntegracionBase:
        """`set_config('request.jwt.claims', …, true)` + `registrar_decision_mcp(reporte_id, solicitud, cliente_id)`.

        Misma transacción; `via = 'mcp'` y `validador_id = auth.uid()` los pone la base. Errores con la lista de
        `registrar_decision` (`decision_no_autorizada`, `decision_autoevaluacion`, `decision_estado_invalido`, …).
        """
        ...

    def registrar_decision_mcp_confirmada(
        self,
        usuario: Usuario,
        reporte_id: UUID,
        solicitud: Mapping[str, object],
        cliente_id: UUID,
        numero: str,
        cuerpo_hash: str,
    ) -> DecisionIntegracionBase:
        """`registrar_decision_mcp_confirmada` (lote 126): la decisión del canal OpenCode y la confirmación del intento
        exacto en UNA transacción. La confirmación queda `aplicada` con su `decision_id` solo si la decisión se
        registra; una `aplicada` solo cubre la repetición idempotente de esa decisión. Errores de
        `registrar_decision_mcp` más `confirmacion_requerida` (pendiente, vencida, inexistente o aplicada a otra
        decisión) y `confirmacion_rechazada` (cancelada).
        """
        ...

    # ------------------------------------------------------------ OAuth del canal OpenCode (lote 95)

    def oauth_registrar_cliente(self, client_id: str, nombre: str | None, redirect_uris: tuple[str, ...]) -> bool:
        """`mcp_oauth_registrar_cliente`: `True` si registró un cliente nuevo, `False` si ya existía."""
        ...

    def oauth_cliente(self, client_id: str) -> ClienteOAuth | None:
        """`mcp_oauth_cliente`: redirects exactas del cliente registrado; `None` si no existe."""
        ...

    def oauth_crear_transaccion(
        self, transaccion_hash: str, client_id: str, redirect_uri: str, challenge: str, state: str, expira_en: datetime
    ) -> bool:
        """`mcp_oauth_crear_transaccion`: crea la transacción de autorización pendiente (solo hashes)."""
        ...

    def oauth_transaccion(self, transaccion_hash: str) -> TransaccionOAuth | None:
        """`mcp_oauth_transaccion`: estado de la transacción; `None` si el opaco no existe."""
        ...

    def oauth_aprobar_transaccion(
        self, transaccion_hash: str, codigo_hash: str, uid: UUID, expira_en: datetime
    ) -> bool:
        """`mcp_oauth_aprobar_transaccion`: consume la transacción una vez y fija uid + código; `False` si no aplica."""
        ...

    def oauth_cancelar_transaccion(self, transaccion_hash: str) -> bool:
        """`mcp_oauth_cancelar_transaccion`: cancela una transacción pendiente; idempotente."""
        ...

    def oauth_canjear_codigo(
        self,
        codigo_hash: str,
        client_id: str,
        redirect_uri: str,
        code_verifier: str,
        access_hash: str,
        access_expira: datetime,
        refresh_hash: str,
        grant_expira: datetime,
    ) -> tuple[UUID, UUID] | None:
        """`mcp_oauth_canjear_codigo`: canje de un solo uso con PKCE S256; `(uid, grant_id)` o `None`."""
        ...

    def oauth_resolver_access(self, access_hash: str) -> AccesoOAuth | None:
        """`mcp_oauth_resolver_access`: identidad OAuth de un access vigente; `None` si no resuelve."""
        ...

    def oauth_rotar_refresh(
        self, refresh_hash: str, client_id: str, nuevo_refresh_hash: str, access_hash: str, access_expira: datetime
    ) -> RotacionOAuth | None:
        """`mcp_oauth_rotar_refresh`: rota el refresh del grant de ese `client_id` sin extender el grant; `None` si no
        aplica. Un refresh ya rotado revoca el grant completo (detección de reutilización)."""
        ...

    def oauth_revocar_grant(self, token_hash: str) -> bool:
        """`mcp_oauth_revocar_grant`: revoca grant y tokens a partir del hash de un refresh o de un access; idempotente."""
        ...

    def confirmacion_solicitar(
        self, uid: UUID, cliente_id: UUID, numero: str, accion: str, cuerpo_hash: str, expira_en: datetime
    ) -> ConfirmacionDecision:
        """`mcp_confirmacion_solicitar`: crea (o reutiliza) la confirmación pendiente sin escribir decisión."""
        ...

    def confirmacion_resolver(
        self, uid: UUID, cliente_id: UUID, numero: str, accion: str, cuerpo_hash: str
    ) -> str:
        """`mcp_confirmacion_resolver` (no consume): `confirmada` (vigente), `aplicada`, `cancelada`, `pendiente`
        (incluye vencida) o `ninguna`."""
        ...

    def confirmacion_confirmar(self, confirmacion_id: UUID, uid: UUID, expira_en: datetime) -> bool:
        """`mcp_confirmacion_confirmar`: confirma solo la pendiente del mismo uid; `False` si no aplica."""
        ...

    def confirmacion_cancelar(self, confirmacion_id: UUID, uid: UUID) -> bool:
        """`mcp_confirmacion_cancelar`: cancela solo la pendiente del mismo uid; `False` si no aplica."""
        ...

    def confirmacion_pendientes(self, uid: UUID) -> list[ConfirmacionPendiente]:
        """`mcp_confirmacion_pendientes`: pendientes no vencidas del uid, sin motivo ni datos personales."""
        ...


class Auditor(Protocol):
    """Subconjunto de `RepositorioServicio` que los casos de uso necesitan para dejar rastro."""

    def auditar(self, registro: RegistroAuditoria) -> None: ...


# ---------------------------------------------------------------------------------------------- ficha integrada (DA-96)


class LectorFicha(Protocol):
    """PostgREST con el JWT del usuario para la ficha integrada: la RLS decide qué filas ve."""

    def rol_perfil(self, usuario: Usuario) -> str | None:
        """Rol de `perfiles` del propio usuario; `None` sin fila o con un rol desconocido. Un fallo de la base es
        `ErrorDominio('base_datos_no_disponible', 'dependencia')`, nunca `None`."""
        ...

    def expediente_ficha(self, usuario: Usuario, reporte_id: UUID) -> ExpedienteFicha | None:
        """Ciudad, tipo declarado y vehículo objetivo del reporte; `None` si el reporte no existe o la RLS no lo deja
        ver. Sin fila objetivo, `vehiculo` es `None`."""
        ...


class ProveedorRegistros(Protocol):
    """Sistemas de registro que alimentan la ficha: RUNT (vehículos, personas, licencias) y SIMIT.

    `nombre` identifica al proveedor en la auditoría (`simulado`, o el del adaptador real) y `simulado` dice si los
    datos son inventados. `consultar` devuelve una sección por fuente; una fuente que no respondió va como
    `no_disponible` sin datos. Si el proveedor entero falla, puede lanzar cualquier excepción: el caso de uso marca
    las cuatro fuentes `no_disponible`. La placa sale del expediente, nunca del cliente.
    """

    nombre: str
    simulado: bool

    def consultar(self, placa: str, contexto: ContextoRegistros) -> FichaRegistros: ...


class AlmacenOriginales(Protocol):
    """`POST /storage/v1/object/evidencias-originales/<ruta>` con el JWT del usuario y `x-upsert: false`."""

    def subir(self, usuario: Usuario, ruta: str, contenido: bytes, mime: str) -> ResultadoSubida:
        """`creado` si Storage aceptó el objeto; `existente` ante conflicto; 403 → `ErrorDominio('ruta_ajena')`."""
        ...


class FirmadorUrls(Protocol):
    """`POST /storage/v1/object/sign/<bucket>/<ruta>` con `service_role`; única excepción a la regla del JWT."""

    def firmar(self, bucket: str, ruta: str, ttl_segundos: int) -> str: ...


class FirmadorEventos(Protocol):
    """Clave Ed25519 privada cargada desde `QTPILLO_FIRMA_PRIVADA_PATH`; `huella` = sha256 hex de la clave pública."""

    huella: str

    def firmar(self, mensaje: bytes) -> bytes: ...


class CalendarioSellos(Protocol):
    """Calendario OpenTimestamps por HTTP mínimo (`OTS_CALENDARS`); se invoca fuera de cualquier transacción."""

    def enviar(self, hash_hex: str) -> ResultadoCalendario: ...


class Reloj(Protocol):
    """Hora actual con zona; en pruebas, fija."""

    def ahora(self) -> datetime: ...


class Huella(Protocol):
    """sha256 hex de un contenido (`hashlib` en el adaptador)."""

    def sha256_hex(self, contenido: bytes) -> str: ...


class EmisorRecibos(Protocol):
    """Recibo HMAC-SHA256 `v1.<b64url(json)>.<b64url(mac)>` con `QTPILLO_API_RECIBO_CLAVE` (§5)."""

    def emitir(self, datos: DatosRecibo) -> str: ...


class VerificadorRecibos(Protocol):
    """Verifica MAC y estructura; devuelve los datos o lanza `ErrorDominio('recibo_original_invalido', 'invalido')`."""

    def verificar(self, recibo: str, ahora: datetime) -> DatosRecibo: ...


# ---------------------------------------------------------------------------------------------- asistente

RolMotor = Literal["sistema", "usuario", "asistente", "herramienta"]
CODES_MOTOR = ("motor_no_disponible", "motor_interrumpido", "motor_rechazo")
"""`motor_no_disponible`: no hubo respuesta utilizable (red, tiempo, 5xx, 429 tras el reintento); `motor_interrumpido`:
la transmisión se cortó después de empezar; `motor_rechazo`: el proveedor rechazó la petición (4xx sin reintento)."""


@dataclass(frozen=True)
class LlamadaMotor:
    """Llamada a herramienta: la que pide el modelo (argumentos JSON tal como llegaron) o la del historial ya validada."""

    id: str
    nombre: str
    argumentos_json: str


@dataclass(frozen=True)
class MensajeMotor:
    """Mensaje neutro para el motor. `herramienta` lleva `llamada_id`, `nombre` y el resultado JSON en `texto`."""

    rol: RolMotor
    texto: str = ""
    llamadas: tuple[LlamadaMotor, ...] = ()
    llamada_id: str | None = None
    nombre: str | None = None


@dataclass(frozen=True)
class HerramientaMotor:
    """Herramienta ofrecida al modelo: nombre, descripción y JSON Schema de sus parámetros."""

    nombre: str
    descripcion: str
    parametros: Mapping[str, object] = field(default_factory=dict)


@dataclass(frozen=True)
class PeticionMotor:
    """Mensajes en orden (los de sistema primero) y herramientas ofrecidas; sin herramientas, el modelo responde texto."""

    mensajes: tuple[MensajeMotor, ...]
    herramientas: tuple[HerramientaMotor, ...] = ()


@dataclass(frozen=True)
class TextoMotor:
    """Fragmento de texto de la respuesta, en el orden en que llega."""

    texto: str


@dataclass(frozen=True)
class FinMotor:
    """Cierre de una transmisión completa; tokens y modelo solo si el proveedor los informó."""

    modelo: str | None = None
    motivo: str | None = None
    tokens_entrada: int | None = None
    tokens_salida: int | None = None


FragmentoMotor = TextoMotor | LlamadaMotor | FinMotor


class MotorConversacional(Protocol):
    """Modelo de lenguaje del asistente en streaming.

    Contrato: produce `TextoMotor` a medida que llegan, luego cada `LlamadaMotor` completa y por último un `FinMotor`.
    Antes del primer fragmento puede reintentar; después nunca. Cualquier fallo es `ErrorDominio` con `tipo`
    `dependencia` y `code` en `CODES_MOTOR`.
    """

    def transmitir(self, peticion: PeticionMotor) -> Iterator[FragmentoMotor]: ...


__all__ = [
    "CODES_MOTOR",
    "AlmacenOriginales",
    "Auditor",
    "CalendarioSellos",
    "EmisorRecibos",
    "FinMotor",
    "FirmadorEventos",
    "FirmadorUrls",
    "FragmentoMotor",
    "HerramientaMotor",
    "Huella",
    "LectorFicha",
    "LlamadaMotor",
    "MensajeMotor",
    "MotorConversacional",
    "PeticionMotor",
    "ProveedorRegistros",
    "Reloj",
    "RepositorioServicio",
    "RepositorioUsuario",
    "ResultadoSubida",
    "RolMotor",
    "TextoMotor",
    "VerificadorRecibos",
]
