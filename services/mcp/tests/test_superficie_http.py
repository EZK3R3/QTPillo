"""Superficie HTTP del canal legado: cabeceras de seguridad, `/salud` sin huella, Host permitido y cuerpo acotado."""

from __future__ import annotations

import apoyo_mcp as a
import dobles_dominio as d

AUTORIZADO = {**a.ACEPTA_MCP, "Authorization": f"Bearer {d.API_KEY}"}


def test_salud_lleva_cabeceras_de_seguridad_y_no_publica_versiones(servicio) -> None:
    (respuesta,) = a.http(a.app_http(servicio), [("GET", "/salud", {})])
    assert respuesta.json() == {"estado": "ok"}
    assert respuesta.headers["strict-transport-security"] == "max-age=63072000; includeSubDomains"
    assert respuesta.headers["x-content-type-options"] == "nosniff"
    assert respuesta.headers["referrer-policy"] == "no-referrer"
    assert respuesta.headers["x-frame-options"] == "DENY"
    assert "server" not in respuesta.headers


def test_cuerpo_mayor_que_el_tope_es_413_sin_llegar_a_la_tool(servicio) -> None:
    servicio.datos_estadisticas = a.datos_estadisticas()
    app = a.app_http(servicio, cliente=a.cliente_con("estadisticas:leer"))
    relleno = "x" * (70 * 1024)
    cuerpo = a.llamada_jsonrpc("estadisticas", {"origen": "real", "relleno": relleno})

    async def trozos():
        texto = str(cuerpo).encode()
        for i in range(0, len(texto), 4096):
            yield texto[i:i + 4096]

    declarado, troceado = a.http(app, [
        ("POST", "/mcp", {"json": cuerpo, "headers": AUTORIZADO}),
        ("POST", "/mcp", {"content": trozos(), "headers": AUTORIZADO}),
    ])
    assert (declarado.status_code, troceado.status_code) == (413, 413)
    assert "estadisticas" not in servicio.llamadas
    assert declarado.headers["x-content-type-options"] == "nosniff"


def test_host_no_permitido_es_421_y_loopback_pasa(servicio) -> None:
    servicio.datos_estadisticas = a.datos_estadisticas()
    app = a.app_http(servicio, cliente=a.cliente_con("estadisticas:leer"))
    ajeno, local = a.http(app, [
        ("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {"origen": "simulado"}),
                          "headers": {**AUTORIZADO, "Host": "rebinding.example"}}),
        ("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {"origen": "simulado"}), "headers": AUTORIZADO}),
    ])
    assert ajeno.status_code == 421
    assert local.status_code == 200
    assert servicio.llamadas.count("estadisticas") == 1


# ----------------------------------------------------------------------------- rechazos de credenciales


def _app_con_rechazos(servicio, **entorno):
    from qtpillo_mcp.composicion import crear_app_http, crear_servidor
    from qtpillo_mcp.configuracion import ConfiguracionMcp
    from qtpillo_mcp.herramientas.comun import Adaptadores

    config = ConfiguracionMcp.desde_entorno({**a.ENTORNO_MINIMO, "QTPILLO_MCP_TRANSPORTE": "http", **entorno})
    adaptadores = Adaptadores(servicio=servicio, verificador_jwt=a.VerificadorJwtFalso(), reloj=d.RelojFijo(),
                              huella=d.HuellaFalsa())
    return crear_app_http(crear_servidor(config, adaptadores), config, servicio)


SIN_CLAVE = ("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {}), "headers": a.ACEPTA_MCP})
CLAVE_DESCONOCIDA = ("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {}), "headers": AUTORIZADO})


def test_rechazos_repetidos_dejan_una_fila_y_el_resto_agregado(servicio) -> None:
    app = _app_con_rechazos(servicio)
    respuestas = a.http(app, [SIN_CLAVE] * 4)
    assert [r.status_code for r in respuestas] == [401] * 4
    filas = [(r.accion, r.resultado, dict(r.detalle)) for r in servicio.auditorias]
    # La primera se audita al momento; las otras tres llegan en una sola fila al volcar (apagado del lifespan).
    assert filas == [
        ("mcp.autenticacion", "api_key_invalida", {"transporte": "http"}),
        ("mcp.autenticacion", "api_key_invalida", {"rechazos_agregados": 3}),
    ]


def test_direccion_que_insiste_recibe_429_sin_tocar_la_base(servicio) -> None:
    servicio.cliente = None  # clave con forma válida que la base no reconoce
    app = _app_con_rechazos(servicio, QTPILLO_MCP_RECHAZOS_POR_VENTANA="2")
    primera, segunda, frenada = a.http(app, [CLAVE_DESCONOCIDA] * 3)
    assert (primera.status_code, segunda.status_code, frenada.status_code) == (401, 401, 429)
    assert frenada.json() == {"error": "rate_limited", "code": "limite_llamadas"}
    assert 1 <= int(frenada.headers["retry-after"]) <= 60
    assert frenada.headers["x-content-type-options"] == "nosniff"
    assert servicio.llamadas.count("autenticar_cliente") == 2, "el intento frenado no llega a la base"
    volcadas = [r for r in servicio.auditorias if r.resultado == "limite_llamadas"]
    assert [dict(r.detalle) for r in volcadas] == [{"rechazos_agregados": 1}]


def test_lifespan_abre_y_cierra_el_pool(servicio) -> None:
    eventos = []

    class ConPool(type(servicio)):
        def abrir(self):
            eventos.append("abrir")

        def cerrar(self, timeout: float = 5.0):
            eventos.append("cerrar")

    con_pool = ConPool()
    a.http(_app_con_rechazos(con_pool), [("GET", "/salud", {})])
    assert eventos == ["abrir", "cerrar"]


def test_get_con_clave_desconocida_tambien_se_frena(servicio) -> None:
    servicio.cliente = None
    app = _app_con_rechazos(servicio, QTPILLO_MCP_RECHAZOS_POR_VENTANA="3")
    sonda = ("GET", "/mcp", {"headers": {"Accept": "text/event-stream", "Authorization": f"Bearer {d.API_KEY}"}})
    respuestas = a.http(app, [sonda] * 10)
    assert [r.status_code for r in respuestas[:3]] == [401] * 3
    assert {r.status_code for r in respuestas[3:]} == {429}
    assert servicio.llamadas.count("autenticar_cliente") == 3, "pasado el umbral, GET tampoco llega a la base"
