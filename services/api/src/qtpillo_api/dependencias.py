"""Dependencias de FastAPI: los adaptadores inyectados en la app, la identidad del llamante y el servicio con contexto.

`Adaptadores` agrupa las implementaciones de los puertos del dominio; `crear_app` las deja en `app.state` y las rutas
las reciben por `Depends`. La identidad la deciden `VerificadorJwt` (JWT) o `autenticar_cliente` (api key); el rol de
negocio lo decide la base con el JWT reenviado o con los claims. Para el asistente, `CacheRoles` guarda cinco minutos el
rol de `perfiles` por `sub` y `exp`; sin consultor de roles, o ante cualquier fallo, la audiencia es la pública.
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Annotated, Protocol

from fastapi import Depends, Header, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from qtpillo_dominio.casos_uso.integracion import ACCION_INTEGRIDAD, autenticar_cliente
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import ClienteIntegracion, Usuario
from qtpillo_dominio.modelos import RegistroAuditoria
from qtpillo_dominio.puertos import (
    AlmacenOriginales,
    CalendarioSellos,
    EmisorRecibos,
    FirmadorEventos,
    FirmadorUrls,
    Huella,
    LectorFicha,
    MotorConversacional,
    ProveedorRegistros,
    Reloj,
    RepositorioServicio,
    RepositorioUsuario,
    VerificadorRecibos,
)
from qtpillo_adaptadores.avisos_postgres import RepositorioAvisosPostgres
from qtpillo_adaptadores.jwt import VerificadorJwt, extraer_bearer, token_invalido
from qtpillo_adaptadores.webhook_destino import FirmadorAvisoEd25519, PublicadorEnrutado

from qtpillo_api.adaptadores.auditoria import ServicioConContexto, contexto_de_peticion
from qtpillo_api.seguridad.api_key import api_key_invalida, extraer_api_key
from qtpillo_api.seguridad.rechazos import comprobar_bloqueo, rechazar


class ConsultorRoles(Protocol):
    """Rol de negocio del propio usuario leído de la base con su JWT (`RepositorioPostgrest.rol_de`)."""

    def rol_de(self, usuario: Usuario) -> str | None: ...


@dataclass(frozen=True)
class Adaptadores:
    """Implementaciones de los puertos de `qtpillo_dominio.puertos` con las que se compone la aplicación."""

    repo_usuario: RepositorioUsuario
    servicio: RepositorioServicio
    almacen: AlmacenOriginales
    firmador_urls: FirmadorUrls
    reloj: Reloj
    huella: Huella
    emisor: EmisorRecibos
    verificador: VerificadorRecibos
    firmador_eventos: FirmadorEventos | None = None
    calendario: CalendarioSellos | None = None
    motor_asistente: MotorConversacional | None = None
    roles: ConsultorRoles | None = None
    # Webhook saliente (CA-webhook-saliente-ssdd): repositorio de avisos, publicador y firma detached.
    avisos: RepositorioAvisosPostgres | None = None
    publicador: PublicadorEnrutado | None = None
    firmador_aviso: FirmadorAvisoEd25519 | None = None
    # Ficha integrada (DA-96): rol y vehículo objetivo con el JWT; RUNT y SIMIT por el proveedor configurado.
    lector_ficha: LectorFicha | None = None
    registros: ProveedorRegistros | None = None

    @classmethod
    def para_documentacion(cls) -> Adaptadores:
        """Puertos que fallan al primer uso: solo sirven para construir la app y exportar su OpenAPI."""
        marcador = _NoDisponible()
        return cls(
            repo_usuario=marcador,  # type: ignore[arg-type]
            servicio=marcador,  # type: ignore[arg-type]
            almacen=marcador,  # type: ignore[arg-type]
            firmador_urls=marcador,  # type: ignore[arg-type]
            reloj=marcador,  # type: ignore[arg-type]
            huella=marcador,  # type: ignore[arg-type]
            emisor=marcador,  # type: ignore[arg-type]
            verificador=marcador,  # type: ignore[arg-type]
        )


class CacheRoles:
    """Rol por `(sub, exp)` durante `ttl_segundos`; solo se guardan roles leídos, nunca los fallos.

    Las entradas vencidas se olvidan en cada consulta (como mucho una vez por minuto) y en `podar()`, que el proceso de
    la API llama cada minuto: ningún `sub` queda en memoria más de `ttl_segundos` y un minuto.
    """

    PERIODO_PODA_SEGUNDOS = 60.0

    def __init__(
        self,
        consultor: ConsultorRoles | None,
        *,
        ttl_segundos: float = 300.0,
        maximo: int = 5000,
        reloj: Callable[[], float] = time.monotonic,
    ) -> None:
        self._consultor = consultor
        self._ttl = ttl_segundos
        self._maximo = maximo
        self._reloj = reloj
        self._lock = threading.Lock()
        self._roles: dict[tuple[str, object], tuple[str, float]] = {}
        self._ultima_poda = reloj()

    def _podar(self, ahora: float) -> None:
        self._roles = {clave: valor for clave, valor in self._roles.items() if valor[1] > ahora}
        self._ultima_poda = ahora

    def podar(self) -> None:
        with self._lock:
            self._podar(self._reloj())

    def __len__(self) -> int:
        with self._lock:
            return len(self._roles)

    def rol(self, usuario: Usuario) -> str | None:
        if self._consultor is None:
            return None
        clave = (str(usuario.uid), usuario.claims.get("exp"))
        ahora = self._reloj()
        with self._lock:
            if ahora - self._ultima_poda >= self.PERIODO_PODA_SEGUNDOS:
                self._podar(ahora)
            guardado = self._roles.get(clave)
            if guardado is not None and guardado[1] > ahora:
                return guardado[0]
        try:
            rol = self._consultor.rol_de(usuario)
        except Exception:  # noqa: BLE001 — sin rol la audiencia es la pública, nunca un error
            return None
        if rol is None:
            return None
        with self._lock:
            if len(self._roles) >= self._maximo:
                self._podar(ahora)
            if len(self._roles) < self._maximo:
                self._roles[clave] = (rol, ahora + self._ttl)
        return rol


class _NoDisponible:
    def __getattr__(self, nombre: str) -> object:
        raise RuntimeError("adaptador no disponible: la aplicacion se construyo solo para documentacion")


CABECERA_VALIDADOR = "Qtpillo-Validador"

esquema_jwt = HTTPBearer(
    scheme_name="bearer_jwt",
    bearerFormat="JWT",
    description="access_token de Supabase Auth del proyecto (ES256, aud authenticated); se reenvia a la base.",
    auto_error=False,
)
esquema_api_key = HTTPBearer(
    scheme_name="api_key",
    description="Api key de cliente de integracion con la forma qtp_<64 hex>; se compara solo en la base.",
    auto_error=False,
)


def adaptadores_de(request: Request) -> Adaptadores:
    return request.app.state.adaptadores


def verificador_jwt_de(request: Request) -> VerificadorJwt:
    return request.app.state.verificador_jwt


def servicio_de(request: Request, adaptadores: Annotated[Adaptadores, Depends(adaptadores_de)]) -> ServicioConContexto:
    """`RepositorioServicio` que completa la auditoría con `rol='api'`, ip y user agent de esta petición."""
    ip, user_agent = contexto_de_peticion(request)
    return ServicioConContexto(adaptadores.servicio, ip=ip, user_agent=user_agent)


def usuario_actual(
    credenciales: Annotated[HTTPAuthorizationCredentials | None, Depends(esquema_jwt)],
    verificador: Annotated[VerificadorJwt, Depends(verificador_jwt_de)],
) -> Usuario:
    """Usuario del JWT; `extraer_bearer` aplica esquema, 4096 bytes y tres segmentos antes de resolver la clave en el JWKS."""
    if credenciales is None:
        raise token_invalido("ausente")
    return verificador.verificar(extraer_bearer(f"{credenciales.scheme} {credenciales.credentials}"))


def cliente_actual(
    request: Request,
    credenciales: Annotated[HTTPAuthorizationCredentials | None, Depends(esquema_api_key)],
    servicio: Annotated[ServicioConContexto, Depends(servicio_de)],
) -> ClienteIntegracion:
    """Cliente de integración autenticado; una clave rechazada también deja rastro (`api_key_invalida`).

    Antes de mirar la credencial, una dirección que agotó sus rechazos recibe 429 `limite_llamadas` sin tocar la base;
    cada rechazo se cuenta y solo se audita cuando `RegistroRechazos` lo decide (`seguridad/rechazos.py`). La acción
    auditada la fija la ruta (`rutas/integracion.py` la deja en `request.state.accion_integracion`); el cliente queda en
    `request.state.cliente_integracion` para auditar las entradas que FastAPI rechace después.
    """
    accion = getattr(request.state, "accion_integracion", ACCION_INTEGRIDAD)
    comprobar_bloqueo(request, accion)
    try:
        if credenciales is None:
            raise api_key_invalida()
        api_key = extraer_api_key(f"{credenciales.scheme} {credenciales.credentials}")
        cliente = autenticar_cliente(api_key, servicio=servicio)
    except ErrorDominio as exc:
        if exc.code == "api_key_invalida":
            rechazar(request, servicio, RegistroAuditoria(accion=accion, actor_tipo="integracion", resultado=exc.code))
        else:
            servicio.auditar(RegistroAuditoria(accion=accion, actor_tipo="integracion", resultado=exc.code))
        raise
    request.state.cliente_integracion = cliente
    return cliente


def validador_opcional(
    verificador: Annotated[VerificadorJwt, Depends(verificador_jwt_de)],
    cabecera: Annotated[
        str | None,
        Header(
            alias=CABECERA_VALIDADOR,
            description=(
                "Bearer <access_token de Supabase Auth> del validador humano de QTPillo que decide (DA-51); se verifica "
                "con el JWKS del proyecto y nunca se persiste ni se registra."
            ),
        ),
    ] = None,
) -> Usuario | None:
    """Validador humano de `Qtpillo-Validador`; ausente o inválido → `None` y el dominio responde `validador_invalido`.

    Si el JWKS no responde, el JWT no es inválido: `error_interno` (502), el código de dependencia del catálogo
    cerrado de integración, en lugar de culpar al validador."""
    if not cabecera:
        return None
    try:
        return verificador.verificar(extraer_bearer(cabecera))
    except ErrorDominio as exc:
        if exc.tipo == "dependencia":
            raise ErrorDominio("error_interno", "dependencia") from exc
        return None
    except Exception:  # noqa: BLE001 — cualquier fallo del JWT es la misma respuesta del catálogo, auditada por el dominio
        return None


UsuarioActual = Annotated[Usuario, Depends(usuario_actual)]
ClienteActual = Annotated[ClienteIntegracion, Depends(cliente_actual)]
ValidadorOpcional = Annotated[Usuario | None, Depends(validador_opcional)]
AdaptadoresApp = Annotated[Adaptadores, Depends(adaptadores_de)]
ServicioPeticion = Annotated[ServicioConContexto, Depends(servicio_de)]

__all__ = [
    "CABECERA_VALIDADOR",
    "Adaptadores",
    "CacheRoles",
    "ConsultorRoles",
    "AdaptadoresApp",
    "ClienteActual",
    "ServicioPeticion",
    "UsuarioActual",
    "ValidadorOpcional",
    "adaptadores_de",
    "cliente_actual",
    "esquema_api_key",
    "esquema_jwt",
    "servicio_de",
    "usuario_actual",
    "validador_opcional",
    "verificador_jwt_de",
]
