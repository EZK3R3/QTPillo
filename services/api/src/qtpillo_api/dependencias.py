"""Dependencias de FastAPI: los adaptadores inyectados en la app, la identidad del llamante y el servicio con contexto.

`Adaptadores` agrupa las implementaciones de los puertos del dominio; `crear_app` las deja en `app.state` y las rutas
las reciben por `Depends`. La identidad la deciden `VerificadorJwt` (JWT) o `autenticar_cliente` (api key); el rol de
negocio lo decide la base con el JWT reenviado o con los claims.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated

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
    Reloj,
    RepositorioServicio,
    RepositorioUsuario,
    VerificadorRecibos,
)
from qtpillo_adaptadores.jwt import VerificadorJwt, extraer_bearer, token_invalido

from qtpillo_api.adaptadores.auditoria import ServicioConContexto, contexto_de_peticion
from qtpillo_api.seguridad.api_key import api_key_invalida, extraer_api_key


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

    La acción auditada la fija la ruta (`rutas/integracion.py` la deja en `request.state.accion_integracion`); el
    cliente queda en `request.state.cliente_integracion` para auditar las entradas que FastAPI rechace después.
    """
    accion = getattr(request.state, "accion_integracion", ACCION_INTEGRIDAD)
    try:
        if credenciales is None:
            raise api_key_invalida()
        api_key = extraer_api_key(f"{credenciales.scheme} {credenciales.credentials}")
        cliente = autenticar_cliente(api_key, servicio=servicio)
    except ErrorDominio as exc:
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
                "Bearer <access_token de Supabase Auth> del validador humano de QTPillo que decide (DA-50); se verifica "
                "con el JWKS del proyecto y nunca se persiste ni se registra."
            ),
        ),
    ] = None,
) -> Usuario | None:
    """Validador humano de `Qtpillo-Validador`; ausente o inválido → `None` y el dominio responde `validador_invalido`."""
    if not cabecera:
        return None
    try:
        return verificador.verificar(extraer_bearer(cabecera))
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
