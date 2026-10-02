"""Protección de la API ante carga y abuso, por la app real compuesta con dobles:

- una subida o una auditoría lentas no bloquean el event loop (`/v1/salud` responde mientras tanto);
- los rechazos de api key no amplifican: 429 `limite_llamadas` antes de la base y filas agregadas;
- la dirección del cliente es la misma para los límites y para la auditoría (última entrada de `X-Forwarded-For`);
- cuota de originales por sesión y por dirección, límite y caché de la verificación pública;
- cabeceras de seguridad en toda respuesta;
- JWKS caído es 503 `autenticacion_no_disponible`, no 401;
- los rechazos nuevos de `crear_reporte()` (evidencia no subida, rangos con SQLSTATE 22023) llegan como `problema.v1`.
"""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

import jwt
import pytest
from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
import dobles_voz as dv
from qtpillo_adaptadores.rechazos import RegistroRechazos
from qtpillo_contratos import ProblemaV1
from qtpillo_dominio.identidad import ClienteIntegracion
from qtpillo_dominio.modelos import RegistroAuditoria
from qtpillo_api.composicion import crear_app
from qtpillo_api.configuracion import Configuracion
from qtpillo_api.seguridad.cabeceras import CABECERAS_SEGURIDAD
from qtpillo_api.seguridad.jwt import VerificadorJwt
from qtpillo_api.seguridad.rechazos import VolcadoRechazos

NUMERO = "QTP-2026-000123"
INTEGRIDAD = f"/v1/integracion/expedientes/{NUMERO}/integridad"
DECISIONES_INTEGRACION = f"/v1/integracion/expedientes/{NUMERO}/decisiones"
LISTADO = "/v1/integracion/reportes"
ORIGINALES = f"/v1/reportes/{d.REPORTE_ID}/originales"
VERIFICAR = f"/v1/verificar/{NUMERO}"


def problema(respuesta, estado: int, code: str) -> dict:  # noqa: ANN001
    assert respuesta.status_code == estado, respuesta.text
    assert respuesta.headers["content-type"] == "application/problem+json"
    cuerpo = respuesta.json()
    ProblemaV1.model_validate(cuerpo)
    assert cuerpo["code"] == code
    return cuerpo


def componer(config: Configuracion, mundo, verificador_jwt, **extra: Any) -> TestClient:  # noqa: ANN001
    app = crear_app(config, mundo.adaptadores(), verificador_jwt=verificador_jwt,
                    conocimiento_asistente=da.CONOCIMIENTO_MINIMO, **extra)
    return TestClient(app, raise_server_exceptions=False)


def config_con(**variables: str) -> Configuracion:
    return Configuracion.desde_entorno({**da.ENTORNO_PRUEBA, **variables})


def subir(cliente: TestClient, uid=d.UID, cabeceras: dict[str, str] | None = None):  # noqa: ANN001, ANN201
    return cliente.post(
        ORIGINALES,
        files={"archivo": ("foto.jpg", d.JPEG, "image/jpeg")},
        data={"nombre": d.NOMBRE},
        headers={**da.bearer(da.token(uid)), **(cabeceras or {})},
    )


@dataclass
class Reloj:
    t: float = 1000.0

    def __call__(self) -> float:
        return self.t


# ----------------------------------------------------------------------------- event loop


@dataclass
class AlmacenLento(d.AlmacenFalso):
    """Storage que tarda: si la ruta lo llamara dentro del event loop, todo el proceso esperaría con él."""

    demora: float = 1.5
    empezo: threading.Event = field(default_factory=threading.Event)
    termino: float | None = None

    def subir(self, usuario, ruta, contenido, mime):  # noqa: ANN001, ANN201
        self.empezo.set()
        time.sleep(self.demora)
        self.termino = time.perf_counter()
        return super().subir(usuario, ruta, contenido, mime)


@dataclass
class ServicioAuditoriaLenta(d.RepositorioServicioFalso):
    """Base que tarda al escribir la fila de una entrada inválida."""

    demora: float = 1.5
    empezo: threading.Event = field(default_factory=threading.Event)
    termino: float | None = None

    def auditar(self, registro: RegistroAuditoria) -> None:
        if registro.resultado == "contrato_invalido":
            self.empezo.set()
            time.sleep(self.demora)
            self.termino = time.perf_counter()
        super().auditar(registro)


def salud_durante(cliente: TestClient, lenta, peticion) -> tuple[float, Any]:  # noqa: ANN001
    """Pide `/v1/salud` mientras la operación lenta está en curso y devuelve cuánto antes de que termine respondió.

    No depende de la velocidad de la máquina: si la operación lenta ocupara el event loop, salud no podría responder
    hasta que ella terminara (margen ≤ 0); libre el loop, responde con casi toda la demora de margen."""
    resultado: list[Any] = []
    hilo = threading.Thread(target=lambda: resultado.append(peticion()))
    hilo.start()
    assert lenta.empezo.wait(10), "la operación lenta no empezó"
    salud = cliente.get("/v1/salud")
    respondio = time.perf_counter()
    hilo.join(30)
    assert salud.status_code == 200 and lenta.termino is not None
    return lenta.termino - respondio, resultado[0]


def test_una_subida_lenta_no_bloquea_el_event_loop(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    mundo.almacen = AlmacenLento()
    with componer(config, mundo, verificador_jwt) as cliente:
        margen, subida = salud_durante(cliente, mundo.almacen, lambda: subir(cliente))
    assert subida.status_code == 201, subida.text
    assert margen > 0, "/v1/salud esperó a que terminara la subida: el event loop estaba ocupado"


def test_la_auditoria_de_una_entrada_invalida_no_bloquea_el_event_loop(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    mundo.servicio = ServicioAuditoriaLenta(
        cliente=ClienteIntegracion(id=d.CLIENTE_ID, nombre="innti", scopes=frozenset({"expedientes:leer"}))
    )
    with componer(config, mundo, verificador_jwt) as cliente:
        margen, listado = salud_durante(
            cliente, mundo.servicio, lambda: cliente.get(LISTADO, params={"limite": 0}, headers=da.bearer(d.API_KEY))
        )
    problema(listado, 422, "contrato_invalido")
    assert margen > 0, "/v1/salud esperó a que terminara la auditoría: el event loop estaba ocupado"


# ----------------------------------------------------------------------------- rechazos de api key


def filas_rechazo(mundo) -> list[RegistroAuditoria]:  # noqa: ANN001
    return [r for r in mundo.servicio.auditorias if r.actor_tipo == "integracion" and r.cliente_integracion_id is None]


def test_cien_peticiones_sin_authorization_no_crean_cien_filas(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    with componer(config, mundo, verificador_jwt) as cliente:
        respuestas = [cliente.get(INTEGRIDAD) for _ in range(100)]
        app = cliente.app
        assert len(filas_rechazo(mundo)) == 1, "solo el primer rechazo de la ventana deja fila al momento"
        assert [r.status_code for r in respuestas] == [401] * 20 + [429] * 80
        bloqueada = problema(respuestas[-1], 429, "limite_llamadas")
        assert bloqueada["instance"] == INTEGRIDAD
        assert 1 <= int(respuestas[-1].headers["retry-after"]) <= 60
        assert respuestas[-1].headers["cache-control"] == "no-store"
        assert "autenticar_cliente" not in mundo.servicio.llamadas
        VolcadoRechazos(app.state.rechazos, mundo.servicio).volcar(todo=True)
    filas = filas_rechazo(mundo)
    assert [(f.resultado, dict(f.detalle)) for f in filas] == [
        ("api_key_invalida", {}),
        ("api_key_invalida", {"rechazos_agregados": 19}),
        ("limite_llamadas", {"rechazos_agregados": 80}),
    ]
    assert sum(f.detalle.get("rechazos_agregados", 1) for f in filas) == 100, "ningún rechazo se pierde"
    assert all(f.accion == "integracion.integridad_consultada" for f in filas)


def test_una_clave_desconocida_deja_de_llegar_a_la_base_al_agotar_la_ventana(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    mundo.servicio.cliente = None
    with componer(config, mundo, verificador_jwt) as cliente:
        estados = [cliente.get(INTEGRIDAD, headers=da.bearer(d.API_KEY)).status_code for _ in range(30)]
    assert estados == [401] * 20 + [429] * 10
    assert mundo.servicio.llamadas.count("autenticar_cliente") == 20


def test_los_rechazos_contados_viajan_en_la_siguiente_fila_de_su_clave(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    reloj = Reloj()
    with componer(config, mundo, verificador_jwt) as cliente:
        cliente.app.state.rechazos = RegistroRechazos(reloj=reloj)
        for _ in range(3):
            problema(cliente.get(INTEGRIDAD), 401, "api_key_invalida")
        reloj.t += 61
        problema(cliente.get(INTEGRIDAD), 401, "api_key_invalida")
    filas = filas_rechazo(mundo)
    assert [(f.resultado, dict(f.detalle)) for f in filas] == [
        ("api_key_invalida", {}),
        ("api_key_invalida", {"rechazos_agregados": 2}),
    ]


def test_un_json_roto_sin_api_key_tambien_cuenta_como_rechazo(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    with componer(config, mundo, verificador_jwt) as cliente:
        respuestas = [
            cliente.post(DECISIONES_INTEGRACION, content=b"{no es json", headers={"Content-Type": "application/json"})
            for _ in range(25)
        ]
        assert [f.resultado for f in filas_rechazo(mundo)] == ["contrato_invalido"]
    assert [r.status_code for r in respuestas] == [422] * 20 + [429] * 5
    problema(respuestas[-1], 429, "limite_llamadas")
    # Al apagar, el lifespan vuelca lo contado: 19 entradas rotas más y 5 intentos bloqueados.
    assert [(f.resultado, dict(f.detalle)) for f in filas_rechazo(mundo)[1:]] == [
        ("contrato_invalido", {"rechazos_agregados": 19}),
        ("limite_llamadas", {"rechazos_agregados": 5}),
    ]


def test_un_cliente_autenticado_sigue_dejando_una_fila_por_invocacion(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    mundo.servicio.cliente = ClienteIntegracion(id=d.CLIENTE_ID, nombre="innti", scopes=frozenset({"expedientes:leer"}))
    with componer(config, mundo, verificador_jwt) as cliente:
        for _ in range(25):
            problema(cliente.get(LISTADO, params={"limite": 0}, headers=da.bearer(d.API_KEY)), 422, "contrato_invalido")
    assert len([r for r in mundo.servicio.auditorias if r.cliente_integracion_id == d.CLIENTE_ID]) == 25


# ----------------------------------------------------------------------------- dirección del cliente


@dataclass
class ServicioConIp(d.RepositorioServicioFalso):
    """Como `RepositorioPostgres`, ofrece `auditar_con_contexto`: registra la IP con la que se escribiría la fila."""

    ips: list[str | None] = field(default_factory=list)

    def auditar_con_contexto(self, registro: RegistroAuditoria, *, ip: str | None = None, user_agent: str | None = None) -> None:
        self.ips.append(ip)
        self.auditar(registro)


def test_la_auditoria_y_los_limites_usan_la_ultima_entrada_de_x_forwarded_for(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    mundo.servicio = ServicioConIp()
    with componer(config, mundo, verificador_jwt) as cliente:
        problema(cliente.get(INTEGRIDAD, headers={"X-Forwarded-For": "203.0.113.9, 198.51.100.7"}), 401, "api_key_invalida")
        assert mundo.servicio.ips == ["198.51.100.7"]
        for _ in range(19):
            cliente.get(INTEGRIDAD, headers={"X-Forwarded-For": "203.0.113.9, 198.51.100.7"})
        # La primera entrada la escribe el cliente: cambiarla no esquiva el límite; la última (la de Traefik) sí cuenta.
        problema(cliente.get(INTEGRIDAD, headers={"X-Forwarded-For": "192.0.2.55, 198.51.100.7"}), 429, "limite_llamadas")
        problema(cliente.get(INTEGRIDAD, headers={"X-Forwarded-For": "198.51.100.7, 192.0.2.55"}), 401, "api_key_invalida")
        assert mundo.servicio.ips == ["198.51.100.7", "192.0.2.55"]


def test_sin_x_forwarded_for_la_auditoria_no_guarda_lo_que_no_es_una_ip(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    mundo.servicio = ServicioConIp()
    with componer(config, mundo, verificador_jwt) as cliente:
        problema(cliente.get(INTEGRIDAD), 401, "api_key_invalida")
        assert mundo.servicio.ips == [None], "el par de TestClient ('testclient') no cabe en una columna inet"


# ----------------------------------------------------------------------------- cuota de originales


def test_originales_por_sesion_429_sin_tocar_storage(mundo, verificador_jwt) -> None:  # noqa: ANN001
    config = config_con(QTPILLO_API_ORIGINALES_POR_HORA="2")
    with componer(config, mundo, verificador_jwt) as cliente:
        assert [subir(cliente).status_code for _ in range(2)] == [201, 201]
        tercera = subir(cliente)
    cuerpo = problema(tercera, 429, "limite_originales")
    assert cuerpo["detail"] and 3000 <= int(tercera.headers["retry-after"]) <= 3600
    assert len(mundo.almacen.llamadas) == 2


def test_originales_por_direccion_aunque_cambie_la_sesion_anonima(mundo, verificador_jwt) -> None:  # noqa: ANN001
    config = config_con(QTPILLO_API_ORIGINALES_POR_HORA_IP="3")
    xff = {"X-Forwarded-For": "198.51.100.20"}
    with componer(config, mundo, verificador_jwt) as cliente:
        for uid in (d.UID, d.OTRO_UID, UUID("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")):
            assert subir(cliente, uid, xff).status_code in {200, 201}
        problema(subir(cliente, d.OTRO_UID, xff), 429, "limite_originales")
        assert subir(cliente, d.OTRO_UID, {"X-Forwarded-For": "198.51.100.21"}).status_code in {200, 201}


# ----------------------------------------------------------------------------- verificación pública


def test_verificacion_con_cache_y_limite_por_direccion(mundo, verificador_jwt) -> None:  # noqa: ANN001
    config = config_con(QTPILLO_API_VERIFICACION_POR_MINUTO="3")
    mundo.servicio.expediente = d.expediente_valido(NUMERO)
    with componer(config, mundo, verificador_jwt) as cliente:
        respuestas = [cliente.get(VERIFICAR) for _ in range(3)]
        assert [r.status_code for r in respuestas] == [200, 200, 200]
        assert respuestas[0].json() == respuestas[2].json()
        assert all(r.headers["cache-control"] == "no-store" for r in respuestas)
        assert mundo.servicio.llamadas.count("verificar_expediente") == 1, "las repetidas salen de la caché"
        cuarta = cliente.get(VERIFICAR)
        otra_ip = cliente.get(VERIFICAR, headers={"X-Forwarded-For": "198.51.100.30"})
    problema(cuarta, 429, "limite_verificacion")
    assert 1 <= int(cuarta.headers["retry-after"]) <= 60
    assert otra_ip.status_code == 200


def test_la_verificacion_no_guarda_errores_en_la_cache(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.expediente = None
    problema(cliente.get(VERIFICAR), 404, "expediente_no_encontrado")
    problema(cliente.get(VERIFICAR), 404, "expediente_no_encontrado")
    assert mundo.servicio.llamadas.count("verificar_expediente") == 2


def test_la_cache_de_verificacion_se_apaga_con_cero(mundo, verificador_jwt) -> None:  # noqa: ANN001
    mundo.servicio.expediente = d.expediente_valido(NUMERO)
    with componer(config_con(QTPILLO_API_VERIFICACION_CACHE_SEGUNDOS="0"), mundo, verificador_jwt) as cliente:
        assert [cliente.get(VERIFICAR).status_code for _ in range(2)] == [200, 200]
    assert mundo.servicio.llamadas.count("verificar_expediente") == 2


# ----------------------------------------------------------------------------- cabeceras de seguridad


def con_cabeceras_de_seguridad(respuesta) -> bool:  # noqa: ANN001
    return all(respuesta.headers.get(nombre) == valor for nombre, valor in CABECERAS_SEGURIDAD.items())


def test_cabeceras_de_seguridad_en_toda_respuesta(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    with componer(config, mundo, verificador_jwt, motor_voz=dv.motor_listo()) as cliente:
        salud = cliente.get("/v1/salud")
        no_existe = cliente.get("/v1/no-existe")
        preflight = cliente.options(
            "/v1/reportes",
            headers={"Origin": da.ORIGEN_PERMITIDO, "Access-Control-Request-Method": "POST",
                     "Access-Control-Request-Headers": "authorization,content-type"},
        )
        cors = cliente.get("/v1/salud", headers={"Origin": da.ORIGEN_PERMITIDO})
        grande = cliente.post(ORIGINALES, content=b"x", headers={**da.bearer(da.token()), "Content-Length": str(10**8)})
        sse = cliente.post(
            "/v1/asistente/respuestas",
            json={"mensajes": [{"rol": "usuario", "texto": "Como reporto?"}],
                  "contexto": {"superficie": "portal", "ruta": "/", "herramientas": []}},
        )
        voz = cliente.post("/v1/voz/audio", json={"version": 1, "texto": "Hola.", "velocidad": 1})
        sin_token = cliente.post("/v1/reportes", json={})
    for respuesta in (salud, no_existe, preflight, cors, grande, sse, voz, sin_token):
        assert con_cabeceras_de_seguridad(respuesta), (respuesta.request.url, dict(respuesta.headers))
    assert preflight.status_code == 200 and preflight.headers["access-control-allow-origin"] == da.ORIGEN_PERMITIDO
    assert cors.headers["access-control-allow-origin"] == da.ORIGEN_PERMITIDO
    assert grande.status_code == 413
    assert sse.status_code == 200 and sse.headers["content-type"].startswith("text/event-stream")
    assert sse.text.startswith("data: ")
    assert voz.status_code == 200 and voz.headers["content-type"] == "audio/wav" and voz.content[:4] == b"RIFF"
    assert sin_token.status_code == 401


# ----------------------------------------------------------------------------- JWKS caído


class JwksCaido:
    def get_signing_key_from_jwt(self, token: str):  # noqa: ANN201
        raise jwt.PyJWKClientConnectionError('Fail to fetch data from the url, err: "timed out"')


class JwksRecursivo:
    def get_signing_key_from_jwt(self, token: str):  # noqa: ANN201
        raise RecursionError("maximum recursion depth exceeded")


def test_jwks_caido_es_503_con_retry_after_y_no_401(config, mundo) -> None:  # noqa: ANN001
    verificador = VerificadorJwt(emisor=config.jwt_issuer, algoritmos=config.jwt_algoritmos, jwks=JwksCaido())
    with componer(config, mundo, verificador) as cliente:
        subida = subir(cliente)
        url = cliente.get(f"/v1/evidencias/{d.EVIDENCIA_ID}/url", headers=da.bearer(da.token()))
    for respuesta in (subida, url):
        cuerpo = problema(respuesta, 503, "autenticacion_no_disponible")
        assert respuesta.headers["retry-after"] == "30" and "www-authenticate" not in respuesta.headers
        assert "fetch" not in str(cuerpo) and "timed out" not in str(cuerpo)
    assert mundo.almacen.llamadas == []


def test_jwks_caido_en_el_validador_de_integracion_es_error_interno_del_catalogo(config, mundo) -> None:  # noqa: ANN001
    verificador = VerificadorJwt(emisor=config.jwt_issuer, algoritmos=config.jwt_algoritmos, jwks=JwksCaido())
    mundo.servicio.cliente = ClienteIntegracion(id=d.CLIENTE_ID, nombre="innti", scopes=frozenset({"expedientes:decidir"}))
    with componer(config, mundo, verificador) as cliente:
        respuesta = cliente.post(
            DECISIONES_INTEGRACION,
            json={"accion": "aprobar", "motivo": "Evidencia clara y suficiente", "codigo_confirmado": "C.02"},
            headers={**da.bearer(d.API_KEY), "Qtpillo-Validador": f"Bearer {da.token()}"},
        )
    problema(respuesta, 502, "error_interno")


def test_un_token_que_agota_la_recursion_es_401(config, mundo) -> None:  # noqa: ANN001
    verificador = VerificadorJwt(emisor=config.jwt_issuer, algoritmos=config.jwt_algoritmos, jwks=JwksRecursivo())
    with componer(config, mundo, verificador) as cliente:
        problema(subir(cliente), 401, "token_invalido")


@pytest.mark.parametrize("segmento", ["cabecera", "cuerpo"])
def test_un_token_con_json_muy_anidado_es_401(cliente: TestClient, segmento: str) -> None:
    import base64

    anidado = base64.urlsafe_b64encode(b"[" * 1500).rstrip(b"=").decode()
    cabecera = base64.urlsafe_b64encode(b'{"alg":"ES256","kid":"clave-prueba-1"}').rstrip(b"=").decode()
    token = f"{anidado}.e30.c2ln" if segmento == "cabecera" else f"{cabecera}.{anidado}.c2ln"
    problema(cliente.post(ORIGINALES, files={"archivo": ("f.jpg", d.JPEG, "image/jpeg")}, headers=da.bearer(token)),
             401, "token_invalido")


# ----------------------------------------------------------------------------- errores nuevos de crear_reporte()


@pytest.mark.parametrize(
    ("cuerpo_base", "estado", "code"),
    [
        ({"code": "P0001", "message": "evidencia_no_subida: la evidencia 1 no existe en storage"}, 409, "evidencia_no_subida"),
        ({"code": "22023", "message": "latitud fuera de rango"}, 422, "contrato_invalido"),
        ({"code": "22023", "message": "precision_fuera_de_rango: 0 no es una precision valida"}, 422, "contrato_invalido"),
        ({"code": "22023", "message": "capturado_en en el futuro"}, 422, "contrato_invalido"),
    ],
)
def test_crear_reporte_traduce_los_rechazos_nuevos_de_la_base(config, mundo, verificador_jwt, cuerpo_base, estado, code) -> None:  # noqa: ANN001
    from qtpillo_api.adaptadores.postgrest import RepositorioPostgrest

    cliente_http, _ = da.cliente_http(lambda peticion: da.respuesta_json(400, cuerpo_base))
    mundo.repo = RepositorioPostgrest(da.SUPABASE_URL, da.ANON_KEY, cliente_http)
    recibo = mundo.recibos.emitir(d.datos_recibo())
    with componer(config, mundo, verificador_jwt) as cliente:
        respuesta = cliente.post("/v1/reportes", json=d.cuerpo_ingesta(), headers={**da.bearer(da.token()), "Qtpillo-Recibos": recibo})
    problema(respuesta, estado, code)
    assert "storage" not in respuesta.text and "rango" not in respuesta.text and "futuro" not in respuesta.text


# ----------------------------------------------------------------------------- configuración


def test_limites_de_proteccion_y_de_la_base_desde_el_entorno() -> None:
    from qtpillo_adaptadores.postgres import LimitesConexion
    from qtpillo_api.configuracion import ErrorConfiguracion, LimitesProteccion

    defecto = config_con()
    assert defecto.proteccion == LimitesProteccion() and defecto.postgres == LimitesConexion()
    ajustada = config_con(QTPILLO_API_RECHAZOS_POR_VENTANA="5", QTPILLO_DB_POOL_MAXIMO="3")
    assert ajustada.proteccion.rechazos_por_ventana == 5 and ajustada.postgres.maximo == 3
    assert "clave" not in repr(ajustada)
    for variable in ("QTPILLO_API_ORIGINALES_POR_HORA", "QTPILLO_API_VERIFICACION_CACHE_SEGUNDOS", "QTPILLO_DB_POOL_MAXIMO"):
        with pytest.raises(ErrorConfiguracion, match=variable):
            config_con(**{variable: "-1"})


# ----------------------------------------------------------------------------- clips de vídeo

RUTA_CLIP = f"/v1/reportes/{d.REPORTE_ID}/clip"


def subir_clip(cliente: TestClient, uid=d.UID, cabeceras: dict[str, str] | None = None):  # noqa: ANN001, ANN201
    return cliente.post(
        RUTA_CLIP,
        files={"archivo": ("clip.mp4", d.MP4, "video/mp4")},
        data={"duracion_s": "5", "nombre": d.NOMBRE_CLIP},
        headers={**da.bearer(da.token(uid)), **(cabeceras or {})},
    )


def test_una_subida_lenta_de_clip_no_bloquea_el_event_loop(config, mundo, verificador_jwt) -> None:  # noqa: ANN001
    mundo.almacen = AlmacenLento()
    with componer(config, mundo, verificador_jwt) as cliente:
        margen, subida = salud_durante(cliente, mundo.almacen, lambda: subir_clip(cliente))
    assert subida.status_code == 201, subida.text
    assert margen > 0, "/v1/salud esperó a que terminara el clip: el event loop estaba ocupado"


def test_clips_con_cupo_propio_por_sesion_y_por_direccion(mundo, verificador_jwt) -> None:  # noqa: ANN001
    config = config_con(QTPILLO_API_CLIPS_POR_HORA="1", QTPILLO_API_CLIPS_POR_HORA_IP="2")
    xff = {"X-Forwarded-For": "198.51.100.40"}
    with componer(config, mundo, verificador_jwt) as cliente:
        assert subir_clip(cliente, cabeceras=xff).status_code == 201
        cuerpo = problema(subir_clip(cliente, cabeceras=xff), 429, "limite_clips")
        assert cuerpo["detail"]
        assert subir_clip(cliente, d.OTRO_UID, xff).status_code == 201
        problema(subir_clip(cliente, UUID("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"), xff), 429, "limite_clips")
        assert subir(cliente, cabeceras=xff).status_code == 201, "las fotos no comparten cupo con los clips"
    assert len([ll for ll in mundo.almacen.llamadas if ll[3].startswith("video/")]) == 2
