"""Datos y dobles propios de `services/mcp/tests` (los de los puertos del dominio vienen de `dobles_dominio`).

Se carga por ruta desde `conftest.py` y queda registrado como `apoyo_mcp` en `sys.modules`.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

import dobles_dominio as d
from fastmcp import Client, FastMCP
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import ClienteIntegracion, Usuario
from qtpillo_dominio.modelos import DecisionIntegracionBase, EventoCustodia

NUMERO = "QTP-2026-000123"
JWT_VALIDO = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ2YWxpZGFkb3IifQ.firma-valida"
JWT_INVALIDO = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJvdHJvIn0.firma-mala"
TODOS_LOS_SCOPES = frozenset(
    {"expedientes:leer", "expedientes:decidir", "integridad:verificar", "estadisticas:leer"}
)
ENTORNO_MINIMO = {
    "SUPABASE_URL": "http://127.0.0.1:54321",
    "SUPABASE_API_DB_URL": "postgresql://qtpillo_api:secreto-db@127.0.0.1:54322/postgres",
    "QTPILLO_MCP_TRANSPORTE": "stdio",
    "QTPILLO_MCP_API_KEY": d.API_KEY,
}


@dataclass
class VerificadorJwtFalso:
    """Acepta solo `JWT_VALIDO` (→ validador `d.UID`); cualquier otro → `token_invalido`, como `VerificadorJwt`."""

    tokens: list[str] = field(default_factory=list)

    def verificar(self, token: str) -> Usuario:
        self.tokens.append(token)
        if token != JWT_VALIDO:
            raise ErrorDominio("token_invalido", "no_autenticado", {"motivo": "firma_o_claims"})
        return Usuario(uid=d.UID, anonimo=False, jwt=token, claims={"sub": str(d.UID), "role": "authenticated"})


def cliente_con(*scopes: str, cliente_id=d.CLIENTE_ID) -> ClienteIntegracion:
    return ClienteIntegracion(id=cliente_id, nombre="innti-demo", scopes=frozenset(scopes))


def decision_base(repetida: bool = False, estado: str = "aprobado") -> DecisionIntegracionBase:
    return DecisionIntegracionBase(
        decision_id=d.DECISION_ID,
        creado_en=d.AHORA,
        estado_reporte=estado,
        evento=EventoCustodia(id=41, secuencia=7, hash=d.HASH_EVENTO),
        repetida=repetida,
    )


def fila_expediente(**cambios: Any) -> dict:
    """Fila completa como la devuelve el adaptador: trae datos personales que NO deben salir sin scope."""
    fila = {
        "reporte_id": str(d.REPORTE_ID),
        "numero_expediente": NUMERO,
        "estado": "en_revision",
        "ciudad": "Medellín",
        "recibido_en": "2026-09-15T10:00:31.123456+00:00",
        "capturado_en": "2026-09-15T04:59:59-05:00",
        "latitud": 6.2442,
        "longitud": -75.5812,
        "autor_id": str(d.UID),
        "correo_autor": "ciudadano@example.com",
        "analisis": {"version": 1, "estado": "completado", "origen_dato": "real"},
        "clasificacion": {"fuente": "vlm", "codigo": "C.02", "literal": None, "confianza": 0.91},
        "score": {
            "score": 72.5,
            "decision_umbral": "revisar",
            "umbral_bajo": 40,
            "umbral_alto": 80,
            "revision_sugerida": False,
            "calculado_en": "2026-09-15T10:02:10+00:00",
        },
        "vehiculo": {"tipo": "carro", "placa": "ABC123", "placa_legible": True},
        "decision": None,
        "evidencias": [
            {"id": str(d.EVIDENCIA_ID), "tipo": "original", "orden": 1, "sha256": "aa" * 32, "purgada": False, "ruta_storage": d.RUTA}
        ],
        "cadena": {"integra": True, "eventos": 9, "hash_cabeza": d.HASH_EVENTO},
    }
    fila.update(cambios)
    return fila


def fila_listado(n: int) -> dict:
    return {
        "id": f"00000000-0000-4000-8000-{n:012d}",
        "numero_expediente": f"QTP-2026-{n:06d}",
        "estado": "en_revision",
        "ciudad": "Medellín",
        "recibido_en": datetime(2026, 9, 15, 10, 0, n % 60, tzinfo=UTC),
        "codigo_infraccion": "C.14",
        "score": 55.0,
        "decision_umbral": "revisar",
        "placa": "ABC123",
        "latitud": 6.2,
    }


def datos_estadisticas() -> dict:
    return {
        "cobertura": {"corridas_totales": 10, "corridas_reales": 8, "corridas_simuladas": 2, "pct_real": 80.0, "contextos_simulados": 1},
        "metricas": {
            "fraude": [{"categoria": "recaptura", "vp": 3, "fp": 1, "fn": 0, "vn": 4, "precision": 0.75, "recall": 1.0, "f1": 0.8571}],
            "clasificacion": [{"codigo_esperado": "C.02", "muestras": 4, "aciertos": 3, "accuracy": 0.75}],
            "ocr": {"muestras": 4, "aciertos": 4, "exactitud": 1.0},
            "latencias": [
                {"etapa": "clasificacion_vlm", "ejecuciones": 8, "p50_ms": 1200.0, "p95_ms": 2400.0, "total_p50_ms": 5200.0, "total_p95_ms": 9100.0}
            ],
            "integridad": {"reportes": 10, "integros": 10, "pct_integros": 100.0},
            "guardrails": {"muestras": 2, "detectadas": 2, "tasa_deteccion": 1.0, "clasificaciones_desviadas": 0, "tasa_desviacion": 0.0, "texto_en_imagen": 1},
        },
        "conteos": {"por_estado": [{"estado": "aprobado", "total": 3}], "por_codigo": [{"codigo": "C.02", "total": 3}]},
    }


def ejecutar(corrutina):
    return asyncio.run(corrutina)


async def llamar(servidor: FastMCP, herramienta: str, argumentos: dict | None) -> Any:
    async with Client(servidor) as cliente_mcp:
        return await cliente_mcp.call_tool(herramienta, argumentos or {}, raise_on_error=False)


def texto(resultado) -> str:
    return "".join(getattr(bloque, "text", "") for bloque in resultado.content)




async def listar_tools(servidor: FastMCP) -> list:
    async with Client(servidor) as cliente_mcp:
        return await cliente_mcp.list_tools()


async def leer_recurso(servidor: FastMCP, uri: str) -> list:
    async with Client(servidor) as cliente_mcp:
        return await cliente_mcp.read_resource(uri)


ORIGEN_BACKOFFICE = "https://backoffice.qtpillo.test"
ACEPTA_MCP = {"Accept": "application/json, text/event-stream", "Content-Type": "application/json"}


def app_http(servicio, *, origenes: str = ORIGEN_BACKOFFICE, cliente: ClienteIntegracion | None = None):
    """Aplicación HTTP real (`crear_app_http`) sobre dobles; `servicio.cliente` es el que autentica la api key."""
    from qtpillo_mcp.composicion import crear_app_http, crear_servidor
    from qtpillo_mcp.configuracion import ConfiguracionMcp
    from qtpillo_mcp.herramientas.comun import Adaptadores

    config = ConfiguracionMcp.desde_entorno(
        {**ENTORNO_MINIMO, "QTPILLO_MCP_TRANSPORTE": "http", "QTPILLO_MCP_ORIGENES_PERMITIDOS": origenes}
    )
    servicio.cliente = cliente
    adaptadores = Adaptadores(servicio=servicio, verificador_jwt=VerificadorJwtFalso(), reloj=d.RelojFijo(), huella=d.HuellaFalsa())
    return crear_app_http(crear_servidor(config, adaptadores), config, servicio)


def http(app, peticiones: list[tuple[str, str, dict]], *, raise_app_exceptions: bool = True) -> list:
    """Ejecuta `(metodo, ruta, kwargs)` en orden contra la app ASGI con su lifespan; sin red.

    `raise_app_exceptions=False` deja que la app devuelva su propia respuesta 500 cuando el backend de auth propaga
    una excepción (como haría uvicorn), en vez de re-lanzarla en el cliente de prueba.
    """
    import httpx

    async def correr() -> list:
        async with app.router.lifespan_context(app):
            transporte = httpx.ASGITransport(app=app, raise_app_exceptions=raise_app_exceptions)
            async with httpx.AsyncClient(transport=transporte, base_url="http://127.0.0.1:8100") as cliente_http:
                return [await cliente_http.request(metodo, ruta, **kwargs) for metodo, ruta, kwargs in peticiones]

    return ejecutar(correr())


def llamada_jsonrpc(herramienta: str, argumentos: dict, identificador: int = 1) -> dict:
    return {"jsonrpc": "2.0", "id": identificador, "method": "tools/call", "params": {"name": herramienta, "arguments": argumentos}}


def mensaje_sse(respuesta) -> dict:
    """Primer `data:` del flujo SSE de una respuesta de `tools/call`."""
    import json

    for linea in respuesta.text.splitlines():
        if linea.startswith("data: "):
            return json.loads(linea[len("data: "):])
    raise AssertionError(respuesta.text)
