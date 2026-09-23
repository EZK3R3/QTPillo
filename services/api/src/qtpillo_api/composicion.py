"""Composición de la aplicación: `crear_app(config, adaptadores)` para pruebas y exportación, `crear_app_desde_entorno()` para uvicorn.

CORS solo para los orígenes configurados (`GET, POST, OPTIONS`; cabeceras `Authorization, Content-Type, Accept,
Qtpillo-Recibos, Qtpillo-Validador, Qtpillo-Validador-Ref`; expone `Retry-After`; sin credenciales; `max_age` 600). Por dentro de CORS va `LimiteCuerpo`
(`seguridad/cuerpo.py`), que responde 413 antes de leer un cuerpo que supere el tope de la ruta. Arranque local:
`python -m uv run --frozen uvicorn --app-dir services/api/src qtpillo_api.composicion:crear_app_desde_entorno --factory`.
"""

from __future__ import annotations

import logging

import httpx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from qtpillo_adaptadores.firma import FirmadorEd25519
from qtpillo_adaptadores.huella import HuellaSha256
from qtpillo_adaptadores.jwt import VerificadorJwt
from qtpillo_adaptadores.postgres import RepositorioPostgres
from qtpillo_adaptadores.reloj import RelojSistema
from qtpillo_adaptadores.sellos import TIMEOUT_SEGUNDOS, CalendarioOts

from qtpillo_api import __version__
from qtpillo_api.adaptadores.postgrest import RepositorioPostgrest
from qtpillo_api.adaptadores.recibos import RecibosHmac
from qtpillo_api.adaptadores.storage import AlmacenStorage, FirmadorUrlsStorage
from qtpillo_api.configuracion import Configuracion
from qtpillo_api.dependencias import Adaptadores
from qtpillo_api.documentacion import DESCRIPCION, esquema_openapi
from qtpillo_api.rutas import enrutador
from qtpillo_api.rutas.errores import registrar_manejadores
from qtpillo_api.seguridad.cuerpo import LimiteCuerpo

TITULO = "QTPillo API"
METODOS_CORS = ("GET", "POST", "OPTIONS")
CABECERAS_CORS = (
    "Authorization",
    "Content-Type",
    "Accept",
    "Qtpillo-Recibos",
    "Qtpillo-Validador",
    "Qtpillo-Validador-Ref",
)
CABECERAS_EXPUESTAS = ("Retry-After",)
MAX_AGE_CORS = 600
_log = logging.getLogger("qtpillo_api")


def crear_app(config: Configuracion, adaptadores: Adaptadores, *, verificador_jwt: VerificadorJwt | None = None) -> FastAPI:
    """Fábrica única de la aplicación; las pruebas pasan dobles y un `VerificadorJwt` con JWKS estático."""
    app = FastAPI(
        title=TITULO,
        version=__version__,
        description=DESCRIPCION,
        docs_url=None,
        redoc_url=None,
        openapi_url="/openapi.json",
    )
    app.state.config = config
    app.state.adaptadores = adaptadores
    app.state.verificador_jwt = verificador_jwt or VerificadorJwt.desde_configuracion(
        config.jwks_url, config.jwt_issuer, config.jwt_algoritmos
    )
    # `add_middleware` inserta por fuera del anterior: el tope va primero para que CORS quede por fuera y sus 413 lleven
    # las cabeceras que el navegador exige para leerlos.
    app.add_middleware(LimiteCuerpo)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(config.cors_origenes),
        allow_methods=list(METODOS_CORS),
        allow_headers=list(CABECERAS_CORS),
        allow_credentials=False,
        expose_headers=list(CABECERAS_EXPUESTAS),
        max_age=MAX_AGE_CORS,
    )
    registrar_manejadores(app)
    app.include_router(enrutador())
    app.openapi = lambda: esquema_openapi(app)  # type: ignore[method-assign]
    return app


def crear_adaptadores(config: Configuracion) -> Adaptadores:
    cliente = httpx.Client(timeout=httpx.Timeout(20.0, connect=5.0))
    firmador_eventos = None
    if config.firma_privada_path is not None:
        firmador_eventos = FirmadorEd25519.desde_pem(config.firma_privada_path)
        _log.info("clave de firma cargada huella=%s", firmador_eventos.huella)
    else:
        _log.warning("sin QTPILLO_FIRMA_PRIVADA_PATH: las decisiones quedaran con firma pendiente")
    calendario = None
    if config.ots_calendars:
        calendario = CalendarioOts(config.ots_calendars, httpx.Client(timeout=TIMEOUT_SEGUNDOS))
    return Adaptadores(
        repo_usuario=RepositorioPostgrest(config.supabase_url, config.supabase_anon_key, cliente),
        servicio=RepositorioPostgres(config.supabase_api_db_url),
        almacen=AlmacenStorage(config.supabase_url, config.supabase_anon_key, cliente),
        firmador_urls=FirmadorUrlsStorage(config.supabase_url, config.supabase_service_role_key, cliente),
        reloj=RelojSistema(),
        huella=HuellaSha256(),
        emisor=RecibosHmac(config.recibo_clave),
        verificador=RecibosHmac(config.recibo_clave),
        firmador_eventos=firmador_eventos,
        calendario=calendario,
    )


def crear_app_desde_entorno() -> FastAPI:
    """Factory para `uvicorn --factory`: configuración del entorno, adaptadores reales y JWKS del proyecto."""
    config = Configuracion.desde_entorno()
    logging.basicConfig(level=config.log_level, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    _log.info("configuracion cargada %r", config)
    return crear_app(config, crear_adaptadores(config))


def crear_app_para_documentacion() -> FastAPI:
    """Aplicación sin red ni secretos, solo para exportar `openapi/qtpillo-api.yaml`."""
    config = Configuracion.para_documentacion()
    verificador = VerificadorJwt(emisor=config.jwt_issuer, algoritmos=config.jwt_algoritmos, jwks=_SinJwks())
    return crear_app(config, Adaptadores.para_documentacion(), verificador_jwt=verificador)


class _SinJwks:
    def get_signing_key_from_jwt(self, token: str):  # noqa: ANN201 — nunca se invoca
        raise RuntimeError("JWKS no disponible: la aplicacion se construyo solo para documentacion")


__all__ = [
    "CABECERAS_CORS",
    "CABECERAS_EXPUESTAS",
    "METODOS_CORS",
    "TITULO",
    "crear_adaptadores",
    "crear_app",
    "crear_app_desde_entorno",
    "crear_app_para_documentacion",
]
