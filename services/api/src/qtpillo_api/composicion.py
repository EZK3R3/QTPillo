"""Composición de la aplicación: `crear_app(config, adaptadores)` para pruebas y exportación, `crear_app_desde_entorno()` para uvicorn.

Por fuera de todo va `CabecerasSeguridad` (`seguridad/cabeceras.py`): HSTS, `nosniff`, `Referrer-Policy`,
`X-Frame-Options` y CSP en toda respuesta, también en las de CORS y del tope. CORS solo para los orígenes configurados (`GET, POST, OPTIONS`; cabeceras `Authorization, Content-Type, Accept,
Qtpillo-Recibos, Qtpillo-Validador, Qtpillo-Validador-Ref`; expone `Retry-After`; sin credenciales; `max_age` 600). Por dentro de CORS va `LimiteCuerpo`
(`seguridad/cuerpo.py`), que responde 413 antes de leer un cuerpo que supere el tope de la ruta. Arranque local:
`python -m uv run --frozen uvicorn --app-dir services/api/src qtpillo_api.composicion:crear_app_desde_entorno --factory`.

El asistente usa `MotorInnti` solo con `QTPILLO_ASISTENTE_HABILITADO=1` e `INNTI_DEV_API_KEY` (cliente HTTP propio, sin
redirecciones); sin ellos responde la guía sin IA. `crear_app_desde_entorno` carga el conocimiento curado al arrancar,
para que un archivo inválido falle antes de atender.

La voz (`MotorVoz`, DA-74) se crea en `crear_app` sin cargar nada; `crear_app_desde_entorno` carga el modelo en un hilo
aparte, así que la API atiende de inmediato y `GET /v1/voz` dice `disponible: false` hasta que termina. Sin modelo en
disco, o si la carga falla, la API sigue arrancando: la voz es un complemento. `ColaVoz` le da a la voz un ejecutor
propio y una cola acotada, fuera del threadpool que atiende las demás rutas; `ciclo_de_vida` (el `lifespan` de la app)
lo abre al arrancar y lo cierra al apagar.

La base: `RepositorioPostgres.con_pool` con `config.postgres` (`QTPILLO_DB_*`); el `lifespan` abre el pool sin esperar
(`GET /v1/salud` no depende de la base y la API arranca aunque no responda) y al apagar vuelca las cuentas pendientes de
rechazos (`VolcadoRechazos`) y cierra el pool. En `app.state` quedan además los límites de originales y de la
verificación, la caché de la verificación y `RegistroRechazos` (`config.proteccion`); el hilo de poda los recorre cada
minuto y, al hacerlo, vuelca los rechazos pendientes.
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from qtpillo_adaptadores.avisos_postgres import RepositorioAvisosPostgres
from qtpillo_adaptadores.firma import FirmadorEd25519
from qtpillo_adaptadores.innti import ConfiguracionInnti, MotorInnti
from qtpillo_adaptadores.huella import HuellaSha256
from qtpillo_adaptadores.jwt import VerificadorJwt
from qtpillo_adaptadores.postgres import RepositorioPostgres
from qtpillo_adaptadores.rechazos import RegistroRechazos
from qtpillo_adaptadores.registros_simulados import crear_proveedor_registros
from qtpillo_adaptadores.reloj import RelojSistema
from qtpillo_adaptadores.sellos import TIMEOUT_SEGUNDOS, CalendarioOts
from qtpillo_adaptadores.webhook_destino import FirmadorAvisoEd25519, PublicadorEnrutado, PublicadorHttp, PublicadorMock
from qtpillo_dominio.asistente import Conocimiento, cargar_conocimiento

from qtpillo_api import __version__
from qtpillo_api.adaptadores.postgrest import RepositorioPostgrest
from qtpillo_api.adaptadores.recibos import RecibosHmac
from qtpillo_api.adaptadores.storage import AlmacenStorage, FirmadorUrlsStorage
from qtpillo_api.configuracion import Configuracion
from qtpillo_api.dependencias import Adaptadores, CacheRoles
from qtpillo_api.documentacion import DESCRIPCION, esquema_openapi
from qtpillo_api.rutas import enrutador
from qtpillo_api.rutas.errores import registrar_manejadores
from qtpillo_api.seguridad.cabeceras import CabecerasSeguridad
from qtpillo_api.seguridad.cache import CacheCorta
from qtpillo_api.seguridad.cuerpo import LimiteCuerpo
from qtpillo_api.seguridad.limites import (
    LimitadorAsistente,
    LimitadorAvisos,
    LimitadorClips,
    LimitadorOriginales,
    LimitadorVerificacion,
    LimitadorVoz,
    iniciar_poda,
)
from qtpillo_api.seguridad.rechazos import VolcadoRechazos
from qtpillo_api.voz.cola import ColaVoz
from qtpillo_api.voz.motor import MotorVoz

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
HORA_SEGUNDOS = 3600.0
MINUTO_SEGUNDOS = 60.0
MAX_CACHE_VERIFICACION = 1000
_log = logging.getLogger("qtpillo_api")


@asynccontextmanager
async def ciclo_de_vida(app: FastAPI) -> AsyncIterator[None]:
    """Arranque y apagado del proceso: abre el ejecutor de la voz y el pool de la base (sin esperar conexiones) y, al
    apagar, cierra el ejecutor (lo que espera se descarta y lo que corre termina), vuelca los rechazos pendientes y
    cierra el pool."""
    cola: ColaVoz = app.state.cola_voz
    servicio = app.state.adaptadores.servicio
    cola.abrir()
    abrir = getattr(servicio, "abrir", None)
    if callable(abrir):
        abrir()
    try:
        yield
    finally:
        cola.cerrar()
        try:
            VolcadoRechazos(app.state.rechazos, servicio).volcar(todo=True)
        finally:
            cerrar = getattr(servicio, "cerrar", None)
            if callable(cerrar):
                cerrar()


def crear_app(
    config: Configuracion,
    adaptadores: Adaptadores,
    *,
    verificador_jwt: VerificadorJwt | None = None,
    conocimiento_asistente: Conocimiento | None = None,
    limitador_asistente: LimitadorAsistente | None = None,
    motor_voz: MotorVoz | None = None,
    limitador_voz: LimitadorVoz | None = None,
    cola_voz: ColaVoz | None = None,
) -> FastAPI:
    """Fábrica única de la aplicación; las pruebas pasan dobles, un `VerificadorJwt` con JWKS estático y un conocimiento
    de prueba. Sin conocimiento, el asistente carga el del paquete en la primera petición. Sin `motor_voz`, la voz se crea
    desde la configuración sin cargar el modelo (lo carga `crear_app_desde_entorno`)."""
    app = FastAPI(
        title=TITULO,
        version=__version__,
        description=DESCRIPCION,
        docs_url=None,
        redoc_url=None,
        openapi_url="/openapi.json",
        lifespan=ciclo_de_vida,
    )
    app.state.config = config
    app.state.adaptadores = adaptadores
    app.state.verificador_jwt = verificador_jwt or VerificadorJwt.desde_configuracion(
        config.jwks_url, config.jwt_issuer, config.jwt_algoritmos
    )
    limites = config.asistente_limites
    app.state.limitador_asistente = limitador_asistente or LimitadorAsistente(
        mensajes_por_ventana=limites.mensajes_por_ventana,
        ventana_segundos=limites.ventana_minutos * 60,
        concurrencia=limites.concurrencia,
        global_por_minuto=limites.global_por_minuto,
        diario=limites.diario,
    )
    app.state.roles_asistente = CacheRoles(adaptadores.roles)
    voz = config.voz
    app.state.motor_voz = motor_voz or MotorVoz.desde_configuracion(voz)
    app.state.cola_voz = cola_voz or ColaVoz.desde_configuracion(voz)
    app.state.limitador_voz = limitador_voz or LimitadorVoz(
        caracteres_por_ventana=voz.caracteres_por_ventana,
        ventana_segundos=voz.ventana_segundos,
        caracteres_por_minuto=voz.caracteres_por_minuto,
    )
    app.state.conocimiento_asistente = conocimiento_asistente
    proteccion = config.proteccion
    app.state.limitador_originales = LimitadorOriginales(
        por_ventana=proteccion.originales_por_hora,
        ventana_segundos=HORA_SEGUNDOS,
        global_por_minuto=proteccion.originales_global_por_minuto,
    )
    app.state.limitador_originales_ip = LimitadorOriginales(
        por_ventana=proteccion.originales_por_hora_ip,
        ventana_segundos=HORA_SEGUNDOS,
        global_por_minuto=proteccion.originales_global_por_minuto,
    )
    app.state.limitador_clips = LimitadorClips(
        por_ventana=proteccion.clips_por_hora,
        ventana_segundos=HORA_SEGUNDOS,
        global_por_minuto=proteccion.clips_global_por_minuto,
    )
    app.state.limitador_clips_ip = LimitadorClips(
        por_ventana=proteccion.clips_por_hora_ip,
        ventana_segundos=HORA_SEGUNDOS,
        global_por_minuto=proteccion.clips_global_por_minuto,
    )
    app.state.limitador_verificacion = LimitadorVerificacion(
        por_ventana=proteccion.verificacion_por_minuto,
        ventana_segundos=MINUTO_SEGUNDOS,
        global_por_minuto=proteccion.verificacion_global_por_minuto,
    )
    app.state.limitador_avisos = LimitadorAvisos(
        por_ventana=proteccion.avisos_manuales_por_ventana,
        ventana_segundos=proteccion.avisos_manuales_ventana_segundos,
        global_por_minuto=proteccion.avisos_manuales_global_por_minuto,
    )
    app.state.cache_verificacion = CacheCorta(
        ttl_segundos=proteccion.verificacion_cache_segundos, maximo=MAX_CACHE_VERIFICACION
    )
    app.state.rechazos = RegistroRechazos(
        maximo_por_ventana=proteccion.rechazos_por_ventana,
        ventana_segundos=proteccion.rechazos_ventana_segundos,
        auditadas_por_minuto=proteccion.rechazos_auditados_por_minuto,
    )
    # `add_middleware` inserta por fuera del anterior: el tope va primero para que CORS quede por fuera y sus 413 lleven
    # las cabeceras que el navegador exige para leerlos; las cabeceras de seguridad, por fuera de todo.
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
    app.add_middleware(CabecerasSeguridad)
    registrar_manejadores(app)
    app.include_router(enrutador())
    app.openapi = lambda: esquema_openapi(app)  # type: ignore[method-assign]
    return app


def crear_adaptadores(config: Configuracion) -> Adaptadores:
    cliente = httpx.Client(timeout=httpx.Timeout(20.0, connect=5.0))
    firmador_eventos = None
    firmador_aviso = None
    if config.firma_privada_path is not None:
        firmador_eventos = FirmadorEd25519.desde_pem(config.firma_privada_path)
        firmador_aviso = FirmadorAvisoEd25519(firmador_eventos, "custodia")
        _log.info("clave de firma cargada huella=%s", firmador_eventos.huella)
    else:
        _log.warning("sin QTPILLO_FIRMA_PRIVADA_PATH: las decisiones quedaran con firma pendiente")
    calendario = None
    if config.ots_calendars:
        calendario = CalendarioOts(config.ots_calendars, httpx.Client(timeout=TIMEOUT_SEGUNDOS))
    motor = None
    if config.asistente_configurado:
        motor = MotorInnti(
            ConfiguracionInnti(
                api_key=config.innti_api_key,
                base_url=config.asistente_base_url,
                modelo=config.asistente_modelo,
                razonamiento=config.asistente_razonamiento,
                permitir_loopback=config.asistente_permite_loopback,
            ),
            cliente=httpx.Client(follow_redirects=False),
        )
        _log.info("asistente con motor Innti modelo=%s", config.asistente_modelo)
    else:
        _log.info("asistente en modo guia: sin QTPILLO_ASISTENTE_HABILITADO=1 e INNTI_DEV_API_KEY")
    postgrest = RepositorioPostgrest(config.supabase_url, config.supabase_anon_key, cliente)
    servicio = RepositorioPostgres.con_pool(config.supabase_api_db_url, config.postgres)
    return Adaptadores(
        repo_usuario=postgrest,
        servicio=servicio,
        almacen=AlmacenStorage(config.supabase_url, config.supabase_anon_key, cliente),
        firmador_urls=FirmadorUrlsStorage(config.supabase_url, config.supabase_service_role_key, cliente),
        reloj=RelojSistema(),
        huella=HuellaSha256(),
        emisor=RecibosHmac(config.recibo_clave),
        verificador=RecibosHmac(config.recibo_clave),
        firmador_eventos=firmador_eventos,
        calendario=calendario,
        motor_asistente=motor,
        roles=postgrest,
        avisos=RepositorioAvisosPostgres(config.supabase_api_db_url, conexiones=servicio.conexion),
        publicador=PublicadorEnrutado(
            real=PublicadorHttp(cliente=httpx.Client(timeout=5.0)),
            mock=PublicadorMock(),
        ),
        firmador_aviso=firmador_aviso,
        lector_ficha=postgrest,
        registros=crear_proveedor_registros(config.registros_proveedor, config.registros_semilla),
    )


def crear_app_desde_entorno() -> FastAPI:
    """Factory para `uvicorn --factory`: configuración del entorno, adaptadores reales y JWKS del proyecto."""
    config = Configuracion.desde_entorno()
    logging.basicConfig(level=config.log_level, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    _log.info("configuracion cargada %r", config)
    conocimiento = cargar_conocimiento()
    _log.info("conocimiento del asistente version=%s fichas=%d rutas=%d", conocimiento.version, len(conocimiento.fichas), len(conocimiento.rutas))
    app = crear_app(config, crear_adaptadores(config), conocimiento_asistente=conocimiento)
    estado = app.state
    app.state.poda_asistente = iniciar_poda(
        (
            estado.limitador_asistente,
            estado.roles_asistente,
            estado.limitador_voz,
            estado.limitador_originales,
            estado.limitador_originales_ip,
            estado.limitador_clips,
            estado.limitador_clips_ip,
            estado.limitador_verificacion,
            estado.limitador_avisos,
            estado.cache_verificacion,
            VolcadoRechazos(estado.rechazos, estado.adaptadores.servicio),
        )
    )
    app.state.carga_voz = app.state.motor_voz.cargar_en_segundo_plano()
    return app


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
    "ciclo_de_vida",
    "crear_adaptadores",
    "crear_app",
    "crear_app_desde_entorno",
    "crear_app_para_documentacion",
]
