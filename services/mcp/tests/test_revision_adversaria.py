"""E2, E3, E5, E7, E8, E9, E11 — revisión adversaria del servidor MCP sobre dobles (sin base ni red externa).

1. Secretos: el `validador_jwt`, la api key, el motivo, la placa y la URL de base no aparecen en ningún registro de log
   (nivel DEBUG, todos los loggers, con trazas formateadas) ni en ninguna fila de auditoría, incluidos los errores de
   validación de Pydantic, por memoria, HTTP y stdio real.
2. `scope_insuficiente` para las seis tools por stdio real (subproceso) y por HTTP, con la tool visible en `tools/list`.
3. CORS: un origen no listado (otro host, otro esquema, otro puerto, sufijo, `null`) no recibe ninguna cabecera
   `Access-Control-*` en preflight, en `/salud`, ni en `/mcp` con o sin api key.
4. `limite_llamadas` cuenta solo `tools/call`: `tools/list`, `resources/list` y `resources/read` no consumen la ráfaga.
5. Paridad con el espejo REST: para las seis tools y el mismo fallo del puerto, el código MCP es el `problema.v1.code`
   que devolvería `/v1/integracion/*`, y ambos son del catálogo cerrado.
"""

from __future__ import annotations

import json
import logging
import sys
from dataclasses import asdict
from pathlib import Path

import apoyo_mcp as a
import dobles_dominio as d
import pytest
from fastmcp import Client
from fastmcp.client.transports import PythonStdioTransport
from qtpillo_dominio.casos_uso.integracion import (
    CATALOGO,
    FiltrosListado,
    consultar_expediente,
    decidir_integracion,
    estadisticas,
    listar_reportes,
    verificar_integridad_integracion,
)
from qtpillo_dominio.errores import ErrorDominio

from qtpillo_mcp.composicion import crear_app_http, crear_servidor
from qtpillo_mcp.configuracion import ConfiguracionMcp
from qtpillo_mcp.herramientas import NOMBRES
from qtpillo_mcp.herramientas.comun import Adaptadores

AQUI = Path(__file__).resolve().parent
RAIZ = AQUI.parents[2]
MOTIVO = "MOTIVO-SONDA-7f3a: placa y señal visibles en la evidencia"
CARGA_JWT = a.JWT_VALIDO.split(".")[1]
SECRETOS = (
    a.JWT_VALIDO,
    CARGA_JWT,
    "firma-valida",
    a.JWT_INVALIDO,
    d.API_KEY,
    d.API_KEY.removeprefix("qtp_"),
    MOTIVO,
    "MOTIVO-SONDA",
    "ABC123",
    "secreto-db",
    "password=secreto",
)
AUTORIZADO = {**a.ACEPTA_MCP, "Authorization": f"Bearer {d.API_KEY}"}


def aprobar_args(**cambios) -> dict:
    return {"numero_expediente": a.NUMERO, "motivo": MOTIVO, "codigo_confirmado": "C.02", "validador_jwt": a.JWT_VALIDO, **cambios}


def rechazar_args(**cambios) -> dict:
    return {
        "numero_expediente": a.NUMERO, "motivo": MOTIVO, "categoria_motivo": "evidencia_insuficiente",
        "validador_jwt": a.JWT_VALIDO, **cambios,
    }


ARGUMENTOS = {
    "consultar_expediente": {"numero_expediente": a.NUMERO},
    "listar_reportes": {},
    "aprobar": aprobar_args(),
    "rechazar": rechazar_args(),
    "verificar_integridad": {"numero_expediente": a.NUMERO},
    "estadisticas": {},
}


def texto_de_registros(registros: list[logging.LogRecord]) -> str:
    """Mensaje, argumentos y traza formateada de cada registro: lo que cualquier handler podría escribir."""
    formato = logging.Formatter()
    partes = []
    for registro in registros:
        partes.append(registro.getMessage())
        if registro.exc_info:
            partes.append(formato.formatException(registro.exc_info))
        if registro.exc_text:
            partes.append(registro.exc_text)
        if registro.stack_info:
            partes.append(registro.stack_info)
    return "\n".join(partes)


def filtrados(texto: str) -> list[str]:
    return [secreto for secreto in SECRETOS if secreto in texto]


def auditoria_en_claro(servicio) -> str:
    return json.dumps([asdict(r) for r in servicio.auditorias], default=str, ensure_ascii=False)


def preparar_exitos(servicio) -> None:
    servicio.expediente_int = a.fila_expediente()
    servicio.filas_listado = [a.fila_listado(1)]
    servicio.datos_estadisticas = a.datos_estadisticas()
    servicio.reporte_por_numero = d.REPORTE_ID
    servicio.decision_mcp = a.decision_base()


# Llamadas que ejercitan cada desenlace con los secretos en los argumentos (validación Pydantic incluida).
LLAMADAS_CON_SECRETOS = [
    ("aprobar", aprobar_args(validador_ref="operador-7")),
    ("aprobar", aprobar_args(codigo_confirmado="C2")),
    ("aprobar", aprobar_args(motivo="corto", validador_jwt=a.JWT_VALIDO)),
    ("aprobar", aprobar_args(validador_jwt=a.JWT_VALIDO * 80)),
    ("aprobar", aprobar_args(validador_jwt=a.JWT_INVALIDO)),
    ("aprobar", aprobar_args(numero_expediente="QTP-' OR 1=1 --", validador_ref="x" * 81)),
    ("rechazar", rechazar_args(categoria_motivo=MOTIVO)),
    ("rechazar", rechazar_args(extra=d.API_KEY)),
    ("consultar_expediente", {"numero_expediente": a.NUMERO}),
    ("listar_reportes", {"ciudad": MOTIVO * 3, "cursor": a.JWT_VALIDO}),
    ("estadisticas", {"origen": MOTIVO}),
]


# ----------------------------------------------------------------------------- 1. secretos fuera de logs y auditoría


def test_secretos_fuera_de_logs_y_auditoria_en_memoria(crear, servicio, caplog) -> None:
    caplog.set_level(logging.DEBUG)
    preparar_exitos(servicio)
    servidor = crear(a.cliente_con(*a.TODOS_LOS_SCOPES, "datos_personales:leer"))
    resultados = [a.ejecutar(a.llamar(servidor, tool, args)) for tool, args in LLAMADAS_CON_SECRETOS]
    # la placa completa sí sale en la respuesta con datos_personales:leer; en ningún otro lugar
    assert resultados[8].structured_content["vehiculo"]["placa"] == "ABC123"
    textos_error = [a.texto(r) for r in resultados if r.is_error]
    assert set(textos_error) <= set(CATALOGO), textos_error
    assert len(servicio.auditorias) == len(LLAMADAS_CON_SECRETOS)
    assert filtrados(texto_de_registros(caplog.records)) == []
    assert filtrados(auditoria_en_claro(servicio)) == []


def test_error_de_validacion_pydantic_no_llega_al_cliente_ni_al_log(crear, servicio, caplog) -> None:
    caplog.set_level(logging.DEBUG)
    servidor = crear(a.cliente_con(*a.TODOS_LOS_SCOPES))
    resultado = a.ejecutar(a.llamar(servidor, "aprobar", aprobar_args(codigo_confirmado="C2")))
    assert (resultado.is_error, a.texto(resultado), resultado.structured_content) == (True, "contrato_invalido", None)
    validacion = [r for r in caplog.records if r.name == "fastmcp.server.server"]
    assert validacion, "FastMCP dejó de registrar el fallo de validación: revisar el filtro de logs"
    assert all(r.exc_info is None and r.exc_text is None for r in validacion)
    (registro,) = servicio.auditorias
    assert (registro.resultado, registro.actor_id) == ("contrato_invalido", None)
    assert filtrados(texto_de_registros(caplog.records) + auditoria_en_claro(servicio)) == []


def test_secretos_fuera_de_logs_y_auditoria_por_http(servicio, caplog) -> None:
    caplog.set_level(logging.DEBUG)
    preparar_exitos(servicio)
    app = a.app_http(servicio, cliente=a.cliente_con(*a.TODOS_LOS_SCOPES, "datos_personales:leer"))
    peticiones = [("POST", "/mcp", {"json": a.llamada_jsonrpc(t, args, i), "headers": AUTORIZADO}) for i, (t, args) in enumerate(LLAMADAS_CON_SECRETOS)]
    otra_clave = "qtp_" + "ab" * 32
    peticiones += [
        ("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {}), "headers": {**a.ACEPTA_MCP, "Authorization": f"Bearer {a.JWT_VALIDO}"}}),
        ("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {}), "headers": {**a.ACEPTA_MCP, "Authorization": f"Bearer {d.API_KEY}0"}}),
    ]
    respuestas = a.http(app, peticiones)
    servicio.cliente = None  # la misma clave con otra forma válida pero desconocida
    respuestas += a.http(app, [("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {}), "headers": {**a.ACEPTA_MCP, "Authorization": f"Bearer {otra_clave}"}})])
    assert [r.status_code for r in respuestas[-3:]] == [401, 401, 401]
    assert all(r.status_code == 200 for r in respuestas[:-3])
    placa = a.mensaje_sse(respuestas[8])["result"]["structuredContent"]["vehiculo"]["placa"]
    assert placa == "ABC123"
    for respuesta in respuestas[:8] + respuestas[9:-3]:
        assert filtrados(respuesta.text) == [], respuesta.text
    for respuesta in respuestas[-3:]:
        assert filtrados(respuesta.text + json.dumps(dict(respuesta.headers))) == []
    assert [r.accion for r in servicio.auditorias][-3:] == ["mcp.autenticacion"] * 3
    assert filtrados(texto_de_registros(caplog.records)) == []
    assert otra_clave not in texto_de_registros(caplog.records) + auditoria_en_claro(servicio)
    assert filtrados(auditoria_en_claro(servicio)) == []


# ----------------------------------------------------------------------------- stdio real (subproceso)


class ProcesoStdio:
    """Un `python servidor_stdio_dobles.py` con su archivo de auditoría y su stderr (logs DEBUG)."""

    def __init__(self, carpeta: Path, scopes: str) -> None:
        carpeta.mkdir()
        self.auditoria = carpeta / "auditoria.jsonl"
        self.stderr = carpeta / "stderr.log"
        self.entorno = {"QTPILLO_TEST_SCOPES": scopes, "QTPILLO_TEST_AUDITORIA": str(self.auditoria), "PYTHONIOENCODING": "utf-8"}

    async def correr(self, pasos):
        with self.stderr.open("w", encoding="utf-8") as destino:
            transporte = PythonStdioTransport(
                AQUI / "servidor_stdio_dobles.py", env=self.entorno, cwd=str(RAIZ), python_cmd=sys.executable, log_file=destino
            )
            async with Client(transporte) as cliente_mcp:
                return await pasos(cliente_mcp)

    def filas(self) -> list[dict]:
        if not self.auditoria.exists():
            return []
        return [json.loads(linea) for linea in self.auditoria.read_text(encoding="utf-8").splitlines()]

    def log(self) -> str:
        return self.stderr.read_text(encoding="utf-8")


async def _sin_scope(cliente_mcp):
    visibles = sorted(t.name for t in await cliente_mcp.list_tools())
    resultados = [await cliente_mcp.call_tool(t, ARGUMENTOS[t], raise_on_error=False) for t in NOMBRES]
    return visibles, resultados


async def _con_scopes(cliente_mcp):
    return [
        await cliente_mcp.call_tool(t, args, raise_on_error=False)
        for t, args in [
            ("aprobar", aprobar_args(codigo_confirmado="C2")),
            ("aprobar", aprobar_args(validador_jwt=a.JWT_INVALIDO)),
            ("consultar_expediente", {"numero_expediente": a.NUMERO}),
            ("estadisticas", {}),
        ]
    ]


def test_stdio_real_scopes_auditoria_y_secretos(tmp_path) -> None:
    """Dos procesos stdio en paralelo (importar FastMCP en un proceso nuevo tarda): sin scopes y con todos."""
    import asyncio

    sin, con = ProcesoStdio(tmp_path / "sin", ""), ProcesoStdio(tmp_path / "con", ",".join(sorted(a.TODOS_LOS_SCOPES)))

    async def ambos():
        return await asyncio.gather(sin.correr(_sin_scope), con.correr(_con_scopes))

    (visibles, denegadas), permitidas = a.ejecutar(ambos())

    # sin scopes: la tool sigue visible y cada llamada es scope_insuficiente con su fila
    assert visibles == sorted(NOMBRES)
    assert [(r.is_error, a.texto(r)) for r in denegadas] == [(True, "scope_insuficiente")] * 6
    assert [(f["accion"], f["resultado"], f["cliente_integracion_id"], f["detalle"]["transporte"]) for f in sin.filas()] == [
        (f"mcp.{t}", "scope_insuficiente", str(d.CLIENTE_ID), "stdio") for t in NOMBRES
    ]
    # con scopes: validación Pydantic, JWT rechazado y éxitos, una fila cada uno
    assert [a.texto(r) if r.is_error else "ok" for r in permitidas] == ["contrato_invalido", "validador_invalido", "ok", "ok"]
    assert [(f["accion"], f["resultado"], f["detalle"]["transporte"]) for f in con.filas()] == [
        ("mcp.aprobar", "contrato_invalido", "stdio"),
        ("mcp.aprobar", "validador_invalido", "stdio"),
        ("mcp.consultar_expediente", "ok", "stdio"),
        ("mcp.estadisticas", "ok", "stdio"),
    ]
    for proceso in (sin, con):
        assert "Processing request of type CallToolRequest" in proceso.log()  # el log DEBUG sí se capturó
        assert filtrados(proceso.log() + json.dumps(proceso.filas(), ensure_ascii=False)) == []


# ----------------------------------------------------------------------------- 2. scope por HTTP


@pytest.mark.parametrize("tool", NOMBRES)
def test_http_sin_scope_es_scope_insuficiente_en_las_seis(servicio, tool) -> None:
    (respuesta,) = a.http(
        a.app_http(servicio, cliente=a.cliente_con("otro:scope")),
        [("POST", "/mcp", {"json": a.llamada_jsonrpc(tool, ARGUMENTOS[tool]), "headers": AUTORIZADO})],
    )
    resultado = a.mensaje_sse(respuesta)["result"]
    assert (respuesta.status_code, resultado["isError"], resultado["content"][0]["text"]) == (200, True, "scope_insuficiente")
    assert "structuredContent" not in resultado or resultado["structuredContent"] is None
    (registro,) = servicio.auditorias
    assert (registro.accion, registro.resultado, registro.detalle["transporte"]) == (f"mcp.{tool}", "scope_insuficiente", "http")
    assert [c for c in servicio.llamadas if c not in {"auditar", "autenticar_cliente"}] == []


# ----------------------------------------------------------------------------- 3. CORS


ORIGENES_AJENOS = [
    "https://evil.example",
    "http://backoffice.qtpillo.test",
    "https://backoffice.qtpillo.test:8443",
    "https://backoffice.qtpillo.test.evil.example",
    "https://evil-backoffice.qtpillo.test",
    "null",
]
PREFLIGHT = {"Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type"}


def cabeceras_cors(respuesta) -> dict[str, str]:
    return {k: v for k, v in respuesta.headers.items() if k.lower().startswith("access-control-")}


@pytest.mark.parametrize("origen", ORIGENES_AJENOS)
def test_origen_no_listado_no_recibe_permiso_cors(servicio, origen) -> None:
    servicio.datos_estadisticas = a.datos_estadisticas()
    app = a.app_http(servicio, cliente=a.cliente_con("estadisticas:leer"))
    preflight_mcp, preflight_salud, salud, llamada = a.http(
        app,
        [
            ("OPTIONS", "/mcp", {"headers": {"Origin": origen, **PREFLIGHT}}),
            ("OPTIONS", "/salud", {"headers": {"Origin": origen, "Access-Control-Request-Method": "GET"}}),
            ("GET", "/salud", {"headers": {"Origin": origen}}),
            ("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {}), "headers": {**AUTORIZADO, "Origin": origen}}),
        ],
    )
    servicio.cliente = None
    (sin_clave,) = a.http(app, [("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {}), "headers": {**a.ACEPTA_MCP, "Origin": origen}})])
    for respuesta in (preflight_mcp, preflight_salud, salud, llamada, sin_clave):
        assert cabeceras_cors(respuesta) == {}, (respuesta.request.method, respuesta.request.url, cabeceras_cors(respuesta))
    assert (preflight_mcp.status_code, preflight_salud.status_code) == (400, 400)
    # Contra DNS rebinding, una llamada MCP con un Origin ajeno ni siquiera llega al transporte (403 del SDK).
    assert (salud.status_code, llamada.status_code, sin_clave.status_code) == (200, 403, 403)
    assert "estadisticas" not in servicio.llamadas
    assert "*" not in json.dumps([dict(r.headers) for r in (preflight_mcp, salud, llamada, sin_clave)])


def test_origen_listado_recibe_exactamente_su_origen_nunca_comodin(servicio) -> None:
    servicio.datos_estadisticas = a.datos_estadisticas()
    app = a.app_http(servicio, origenes=f"{a.ORIGEN_BACKOFFICE},https://consola.qtpillo.test", cliente=a.cliente_con("estadisticas:leer"))
    preflight, llamada = a.http(
        app,
        [
            ("OPTIONS", "/mcp", {"headers": {"Origin": "https://consola.qtpillo.test", **PREFLIGHT}}),
            ("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {}), "headers": {**AUTORIZADO, "Origin": a.ORIGEN_BACKOFFICE}}),
        ],
    )
    assert preflight.headers["access-control-allow-origin"] == "https://consola.qtpillo.test"
    assert llamada.headers["access-control-allow-origin"] == a.ORIGEN_BACKOFFICE
    assert "origin" in llamada.headers.get("vary", "").lower()
    assert "access-control-allow-credentials" not in cabeceras_cors(preflight) | cabeceras_cors(llamada)


# ----------------------------------------------------------------------------- 4. límite: solo tools/call


def config_rafaga(burst: int, transporte: str = "stdio", origenes: str = "") -> ConfiguracionMcp:
    return ConfiguracionMcp.desde_entorno(
        {**a.ENTORNO_MINIMO, "QTPILLO_MCP_TRANSPORTE": transporte, "QTPILLO_MCP_RPS": "0.1",
         "QTPILLO_MCP_BURST": str(burst), "QTPILLO_MCP_ORIGENES_PERMITIDOS": origenes}
    )


def test_limite_no_cuenta_listados_ni_recursos_en_una_sesion(adaptadores, servicio) -> None:
    servicio.datos_estadisticas = a.datos_estadisticas()
    servidor = crear_servidor(config_rafaga(1), adaptadores, cliente_fijo=a.cliente_con("estadisticas:leer"))

    async def sesion():
        async with Client(servidor) as cliente_mcp:
            for _ in range(5):
                await cliente_mcp.list_tools()
                await cliente_mcp.list_resources()
                await cliente_mcp.read_resource("qtpillo://integracion/guia")
            await cliente_mcp.ping()
            primera = await cliente_mcp.call_tool("estadisticas", {}, raise_on_error=False)
            await cliente_mcp.list_tools()
            segunda = await cliente_mcp.call_tool("estadisticas", {}, raise_on_error=False)
            return primera, segunda

    primera, segunda = a.ejecutar(sesion())
    assert (primera.is_error, segunda.is_error, a.texto(segunda)) == (False, True, "limite_llamadas")
    filas = [(r.accion, r.resultado) for r in servicio.auditorias]
    # La ráfaga solo la consumen las tools; leer la guía no la gasta, pero sí deja su propia fila (A-07).
    assert [f for f in filas if f[0] != "mcp.recurso"] == [
        ("mcp.estadisticas", "ok"),
        ("mcp.estadisticas", "limite_llamadas"),
    ]
    assert filas.count(("mcp.recurso", "ok")) == 5


def test_limite_no_cuenta_tools_list_por_http(servicio) -> None:
    servicio.datos_estadisticas = a.datos_estadisticas()
    servicio.cliente = a.cliente_con("estadisticas:leer")
    config = config_rafaga(1, "http", a.ORIGEN_BACKOFFICE)
    adaptadores = Adaptadores(servicio=servicio, verificador_jwt=a.VerificadorJwtFalso(), reloj=d.RelojFijo(), huella=d.HuellaFalsa())
    app = crear_app_http(crear_servidor(config, adaptadores), config, servicio)
    listar = {"jsonrpc": "2.0", "id": 9, "method": "tools/list", "params": {}}
    respuestas = a.http(
        app,
        [("POST", "/mcp", {"json": listar, "headers": AUTORIZADO})] * 6
        + [("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {}, n), "headers": AUTORIZADO}) for n in (1, 2)],
    )
    for respuesta in respuestas[:6]:
        assert len(a.mensaje_sse(respuesta)["result"]["tools"]) == 6
    primera, segunda = (a.mensaje_sse(r)["result"] for r in respuestas[6:])
    assert (primera["isError"], segunda["isError"], segunda["content"][0]["text"]) == (False, True, "limite_llamadas")
    assert [(r.accion, r.resultado) for r in servicio.auditorias] == [("mcp.estadisticas", "ok"), ("mcp.estadisticas", "limite_llamadas")]


# ----------------------------------------------------------------------------- 5. paridad con el espejo REST


def _importar_espejo_rest():
    ruta = str(RAIZ / "services/api/src")
    if ruta not in sys.path:
        sys.path.insert(0, ruta)
    from qtpillo_api.rutas.errores import desde_error_dominio as problema_rest
    from qtpillo_api.rutas.integracion import problema_integridad

    return problema_rest, problema_integridad


PUERTO_POR_TOOL = {
    "consultar_expediente": "expediente_int",
    "listar_reportes": "filas_listado",
    "aprobar": "decision_mcp",
    "rechazar": "decision_mcp",
    "verificar_integridad": "expediente",
    "estadisticas": "datos_estadisticas",
}
FALLOS = {
    "no_encontrado": ErrorDominio("expediente_no_encontrado", "no_encontrado"),
    "reporte_no_encontrado": ErrorDominio("reporte_no_encontrado", "no_encontrado"),
    "solicitud_invalida": ErrorDominio("decision_solicitud_invalida", "invalido"),
    "score_desactualizado": ErrorDominio("score_desactualizado", "conflicto"),
    "decision_duplicada": ErrorDominio("decision_duplicada", "conflicto"),
    "estado_invalido": ErrorDominio("decision_estado_invalido", "conflicto"),
    "autoevaluacion": ErrorDominio("decision_autoevaluacion", "prohibido"),
    "acceso_denegado": ErrorDominio("acceso_denegado", "prohibido"),
    "catalogo_con_otro_tipo": ErrorDominio("expediente_inexistente", "dependencia"),
    "excepcion": RuntimeError("password=secreto select * from reportes"),
}
# Fallos de dependencia: códigos del puerto fuera del catálogo que ambos lados traducen a `error_interno`.
FALLOS_DEPENDENCIA = {
    "base_caida": ErrorDominio("base_datos_no_disponible", "dependencia"),
    "respuesta_invalida": ErrorDominio("respuesta_invalida", "dependencia"),
}


def _codigo_rest(tool: str, servicio) -> str:
    """Lo que hace `RutaIntegracion.manejador` para la ruta espejo de `tool`, sobre los mismos puertos."""
    problema_rest, problema_integridad = _importar_espejo_rest()
    cliente = a.cliente_con(*a.TODOS_LOS_SCOPES)
    reloj = d.RelojFijo()
    try:
        if tool == "consultar_expediente":
            consultar_expediente(cliente, a.NUMERO, servicio=servicio, auditor=servicio, reloj=reloj)
        elif tool == "listar_reportes":
            listar_reportes(cliente, FiltrosListado(), 20, None, servicio=servicio, auditor=servicio, reloj=reloj)
        elif tool in {"aprobar", "rechazar"}:
            from qtpillo_contratos import DecisionSolicitudV1

            args = ARGUMENTOS[tool]
            cuerpo = {"accion": tool, "motivo": args["motivo"]}
            cuerpo |= {"codigo_confirmado": args["codigo_confirmado"]} if tool == "aprobar" else {"categoria_motivo": args["categoria_motivo"]}
            decidir_integracion(
                cliente, a.VerificadorJwtFalso().verificar(a.JWT_VALIDO), a.NUMERO, DecisionSolicitudV1.model_validate(cuerpo),
                None, servicio=servicio, firmador=d.FirmadorEventosFalso(), calendario=d.CalendarioFalso(), reloj=reloj,
                auditor=servicio, huella=d.HuellaFalsa(),
            )
        elif tool == "verificar_integridad":
            try:
                verificar_integridad_integracion(cliente, a.NUMERO, servicio=servicio, auditor=servicio)
            except ErrorDominio as exc:
                return problema_integridad(exc).code
        else:
            estadisticas(cliente, "real", servicio=servicio, auditor=servicio, reloj=reloj)
    except ErrorDominio as exc:
        return problema_rest(exc).code
    except Exception:  # noqa: BLE001 — la ruta responde 500 error_interno
        return "error_interno"
    return "ok"


def _codigo_mcp(crear, tool: str) -> str:
    resultado = a.ejecutar(a.llamar(crear(a.cliente_con(*a.TODOS_LOS_SCOPES)), tool, ARGUMENTOS[tool]))
    return a.texto(resultado) if resultado.is_error else "ok"


def _servicio_con_fallo(tool: str, fallo: BaseException | None) -> d.RepositorioServicioFalso:
    servicio = d.RepositorioServicioFalso()
    preparar_exitos(servicio)
    servicio.expediente = d.expediente_valido(a.NUMERO)
    if fallo is not None:
        setattr(servicio, PUERTO_POR_TOOL[tool], fallo)
    return servicio


@pytest.fixture
def crear_con(config, verificador_jwt):
    """Fábrica de servidor sobre un repositorio dado (la paridad usa uno nuevo por lado)."""

    def fabrica(servicio):
        adaptadores = Adaptadores(
            servicio=servicio, verificador_jwt=verificador_jwt, reloj=d.RelojFijo(), huella=d.HuellaFalsa(),
            firmador=d.FirmadorEventosFalso(), calendario=d.CalendarioFalso(),
        )
        return lambda cliente: crear_servidor(config, adaptadores, cliente_fijo=cliente)

    return fabrica


# Códigos que la ruta REST de integridad deja pasar sin traducir al catálogo.
FUERA_DEL_CATALOGO = ("reporte_no_encontrado", "solicitud_invalida", "score_desactualizado", "decision_duplicada", "acceso_denegado")
CASOS_PARIDAD = [
    (tool, fallo)
    for tool in NOMBRES
    for fallo in FALLOS
    if not (tool == "verificar_integridad" and fallo in FUERA_DEL_CATALOGO)
]


@pytest.mark.parametrize(("tool", "fallo"), CASOS_PARIDAD, ids=[f"{t}-{f}" for t, f in CASOS_PARIDAD])
def test_paridad_de_codigos_con_el_espejo_rest(crear_con, tool, fallo) -> None:
    codigo_mcp = _codigo_mcp(crear_con(_servicio_con_fallo(tool, FALLOS[fallo])), tool)
    codigo_rest = _codigo_rest(tool, _servicio_con_fallo(tool, FALLOS[fallo]))
    assert codigo_mcp in CATALOGO
    assert codigo_mcp == codigo_rest, f"{tool}/{fallo}: MCP {codigo_mcp} != REST {codigo_rest}"


@pytest.mark.parametrize("fallo", list(FALLOS_DEPENDENCIA), ids=list(FALLOS_DEPENDENCIA))
@pytest.mark.parametrize("tool", [t for t in NOMBRES if t != "verificar_integridad"])
def test_paridad_ante_fallos_de_dependencia(crear_con, tool, fallo) -> None:
    codigo_mcp = _codigo_mcp(crear_con(_servicio_con_fallo(tool, FALLOS_DEPENDENCIA[fallo])), tool)
    assert codigo_mcp == _codigo_rest(tool, _servicio_con_fallo(tool, FALLOS_DEPENDENCIA[fallo])) == "error_interno"


INTEGRIDAD_DIVERGENTE = {**{f: FALLOS[f] for f in FUERA_DEL_CATALOGO}, **FALLOS_DEPENDENCIA}


@pytest.mark.parametrize("fallo", list(INTEGRIDAD_DIVERGENTE), ids=list(INTEGRIDAD_DIVERGENTE))
def test_paridad_integridad_con_codigos_fuera_del_catalogo(crear_con, fallo) -> None:
    tool = "verificar_integridad"
    codigo_mcp = _codigo_mcp(crear_con(_servicio_con_fallo(tool, INTEGRIDAD_DIVERGENTE[fallo])), tool)
    assert codigo_mcp in CATALOGO
    assert _codigo_rest(tool, _servicio_con_fallo(tool, INTEGRIDAD_DIVERGENTE[fallo])) == codigo_mcp


def test_el_mcp_nunca_sale_del_catalogo_en_integridad(crear_con) -> None:
    esperados = {"reporte_no_encontrado": "expediente_inexistente", "solicitud_invalida": "contrato_invalido"}
    for fallo, error in INTEGRIDAD_DIVERGENTE.items():
        codigo = _codigo_mcp(crear_con(_servicio_con_fallo("verificar_integridad", error)), "verificar_integridad")
        assert codigo == esperados.get(fallo, "error_interno"), fallo


@pytest.mark.parametrize("tool", NOMBRES)
def test_paridad_en_exito_y_sin_scope(crear_con, tool) -> None:
    assert _codigo_mcp(crear_con(_servicio_con_fallo(tool, None)), tool) == _codigo_rest(tool, _servicio_con_fallo(tool, None))
    servicio = _servicio_con_fallo(tool, None)
    sin_scope = a.ejecutar(a.llamar(crear_con(servicio)(a.cliente_con("otro:scope")), tool, ARGUMENTOS[tool]))
    assert a.texto(sin_scope) == "scope_insuficiente"


# ----------------------------------------------------------------------------- líneas de log de la llamada


def test_la_linea_de_log_dice_quien_dejo_la_fila(crear, servicio, caplog) -> None:
    caplog.set_level(logging.INFO, logger="qtpillo_mcp.llamadas")
    servicio.datos_estadisticas = a.datos_estadisticas()
    a.ejecutar(a.llamar(crear(a.cliente_con("estadisticas:leer")), "estadisticas", {}))
    a.ejecutar(a.llamar(crear(a.cliente_con("otro:scope")), "estadisticas", {}))
    a.ejecutar(a.llamar(crear(a.cliente_con("estadisticas:leer")), "borrar_todo", {}))
    lineas = [r.getMessage() for r in caplog.records if r.name == "qtpillo_mcp.llamadas"]
    assert [linea.rsplit("auditada_por=", 1)[1] for linea in lineas] == ["dominio", "middleware", "middleware"]
    assert [(r.accion, r.resultado) for r in servicio.auditorias] == [
        ("mcp.estadisticas", "ok"),
        ("mcp.estadisticas", "scope_insuficiente"),
        ("mcp.desconocida", "contrato_invalido"),
    ]


def test_sse_starlette_no_registra_respuestas_en_debug(crear) -> None:
    logging.getLogger("sse_starlette").setLevel(logging.NOTSET)
    crear(a.cliente_con("estadisticas:leer"))
    assert logging.getLogger("sse_starlette").level == logging.INFO
    assert not logging.getLogger("sse_starlette.sse").isEnabledFor(logging.DEBUG)
