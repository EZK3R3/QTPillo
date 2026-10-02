"""Mundo sin red para el simulador externo: servidor MCP real en memoria, espejo REST con `httpx.MockTransport` y GoTrue.

- **MCP**: la aplicación HTTP real de `qtpillo_mcp` (`crear_servidor` + `crear_app_http`) servida por
  `httpx.ASGITransport` sobre `BaseFalsa`, un doble con estado de `RepositorioServicio` (clientes, expedientes,
  decisiones idempotentes, auditoría). El JWT del validador lo verifica `VerificadorFalso`.
- **REST**: `manejador_rest` reproduce el contrato de `/v1/integracion/*` (rutas, cabeceras, `problema.v1`, estados HTTP
  por tipo de error y una fila de auditoría por invocación) delegando en los mismos casos de uso de `qtpillo_dominio`.
- **GoTrue**: password grant que devuelve `JWT_VALIDADOR` para la persona validadora de prueba.

`Enrutador` despacha cada petición por host, así el simulador usa URL reales y no sabe que no hay red.
"""

from __future__ import annotations

import copy
import dataclasses
import hashlib
import json
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
from qtpillo_dominio.casos_uso.integracion import (
    ACCION_DECISION,
    ACCION_ESTADISTICAS,
    ACCION_EXPEDIENTE,
    ACCION_INTEGRIDAD,
    ACCION_LISTADO,
    al_catalogo,
    autenticar_cliente,
    consultar_expediente,
    decidir_integracion,
    estadisticas,
    listar_reportes,
    verificar_integridad_integracion,
)
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import ClienteIntegracion, Usuario
from qtpillo_dominio.modelos import (
    DecisionIntegracionBase,
    DecisionSolicitudV1,
    EventoCustodia,
    FiltrosListado,
    RegistroAuditoria,
)

HOST_MCP = "mcp.sim.test"
HOST_API = "api.sim.test"
REF = "abcdefghijklmnopqrst"
HOST_SUPABASE = f"{REF}.supabase.co"
CLAVE = "qtp_" + "1a" * 32
CLAVE_RESTRINGIDA = "qtp_" + "2b" * 32
JWT_VALIDADOR = "jwt-de-prueba-del-validador-humano"
CORREO = "validador@qtpillo.test"
CONTRASENA = "contrasena-de-prueba"
ANON = "anon-de-prueba"
VALIDADOR_UID = UUID("11111111-1111-4111-8111-111111111111")
CLIENTE_ID = UUID("88888888-8888-4888-8888-888888888888")
CLIENTE_RESTRINGIDO_ID = UUID("99999999-9999-4999-8999-999999999999")
DESIGNADO = "QTP-2026-000101"
TODOS_LOS_SCOPES = frozenset({"expedientes:leer", "expedientes:decidir", "integridad:verificar", "estadisticas:leer"})
AHORA = datetime(2026, 9, 22, 12, 0, tzinfo=UTC)

ENTORNO = {
    "QTPILLO_SIM_EXTERNO_API_KEY": CLAVE,
    "QTPILLO_SIM_EXTERNO_API_KEY_RESTRINGIDA": CLAVE_RESTRINGIDA,
    "QTPILLO_SIM_EXTERNO_EXPEDIENTE": DESIGNADO,
    "QTPILLO_MCP_URL": f"https://{HOST_MCP}",
    "QTPILLO_API_URL": f"https://{HOST_API}",
    "SUPABASE_URL": f"https://{HOST_SUPABASE}",
    "SUPABASE_ANON_KEY": ANON,
    "QTPILLO_VALIDADOR_EMAIL": CORREO,
    "QTPILLO_VALIDADOR_PASSWORD": CONTRASENA,
    "QTPILLO_SUPABASE_REFS_PERMITIDOS": REF,
}


class RelojFijo:
    def ahora(self) -> datetime:
        return AHORA


class Huella:
    def sha256_hex(self, contenido: bytes) -> str:
        return hashlib.sha256(contenido).hexdigest()


class VerificadorFalso:
    """Acepta solo `JWT_VALIDADOR` (→ `VALIDADOR_UID`), como `VerificadorJwt` con el JWKS del proyecto."""

    def __init__(self) -> None:
        self.tokens: list[str] = []

    def verificar(self, token: str) -> Usuario:
        self.tokens.append(token)
        if token != JWT_VALIDADOR:
            raise ErrorDominio("token_invalido", "no_autenticado")
        return Usuario(uid=VALIDADOR_UID, anonimo=False, jwt=token, claims={"sub": str(VALIDADOR_UID)})


def _fila(n: int, estado: str, codigo: str, ciudad: str) -> dict[str, Any]:
    numero = f"QTP-2026-{n:06d}"
    return {
        "reporte_id": f"00000000-0000-4000-8000-{n:012d}",
        "numero_expediente": numero,
        "estado": estado,
        "ciudad": ciudad,
        "recibido_en": (AHORA - timedelta(hours=n)).isoformat(),
        "capturado_en": (AHORA - timedelta(hours=n, minutes=3)).isoformat(),
        "latitud": 6.2442,
        "longitud": -75.5812,
        "autor_id": "33333333-3333-4333-8333-333333333333",
        "correo_autor": "ciudadano@example.com",
        "analisis": {"version": 1, "estado": "completado", "origen_dato": "real"},
        "clasificacion": {"fuente": "vlm", "codigo": codigo, "literal": None, "confianza": 0.9},
        "score": {"score": 72.5, "decision_umbral": "revisar", "umbral_bajo": 40, "umbral_alto": 80,
                  "revision_sugerida": False, "calculado_en": (AHORA - timedelta(hours=n - 1)).isoformat()},
        "vehiculo": {"tipo": "carro", "placa": "ABC123", "placa_legible": True},
        "decision": None,
        "evidencias": [{"id": f"44444444-4444-4444-8444-{n:012d}", "tipo": "original", "orden": 1, "sha256": "aa" * 32,
                        "purgada": False, "ruta_storage": "privado/ruta.jpg"}],
        "cadena": {"integra": True, "eventos": 9, "hash_cabeza": "ab" * 32},
    }


def _verificacion(numero: str, secuencia: int) -> dict[str, Any]:
    return {
        "numero_expediente": numero,
        "estado": "en_revision",
        "ciudad": "Medellín",
        "recibido_en": "2026-09-22T10:00Z",
        "decision_final_en": None,
        "codigo_infraccion": "C.02",
        "articulo_cnt": "Art. 131 lit. C.02",
        "evidencias": [{"id": "44444444-4444-4444-8444-000000000101", "tipo": "original", "orden": 1, "sha256": "aa" * 32,
                        "tamano_bytes": 1024, "hash_cliente_coincide": True, "purgada": False}],
        "cadena": {"integra": True, "eventos": secuencia, "hash_genesis": "00" * 32, "hash_cabeza": "ab" * 32,
                   "primer_evento_en": "2026-09-22T10:00Z", "ultimo_evento_en": "2026-09-22T11:00Z",
                   "eventos_detalle": [{"secuencia": 1, "accion": "reporte_creado", "actor_tipo": "ciudadano",
                                        "ocurrido_en": "2026-09-22T10:00Z", "hash": "11" * 32}]},
        "sellos": [],
        "firma": {"clave_firma_id": "55555555-5555-4555-8555-555555555555", "huella": "cd" * 32, "eventos_firmados": 1},
        "verificado_en": "2026-09-22T12:00:00+00:00",
    }


ESTADISTICAS = {
    "cobertura": {"corridas_totales": 10, "corridas_reales": 8, "corridas_simuladas": 2, "pct_real": 80.0, "contextos_simulados": 1},
    "metricas": {
        "fraude": [{"categoria": "recaptura", "vp": 3, "fp": 1, "fn": 0, "vn": 4, "precision": 0.75, "recall": 1.0, "f1": 0.8571}],
        "clasificacion": [{"codigo_esperado": "C.02", "muestras": 4, "aciertos": 3, "accuracy": 0.75}],
        "ocr": {"muestras": 4, "aciertos": 4, "exactitud": 1.0},
        "latencias": [{"etapa": "clasificacion_vlm", "ejecuciones": 8, "p50_ms": 1200.0, "p95_ms": 2400.0,
                       "total_p50_ms": 5200.0, "total_p95_ms": 9100.0}],
        "integridad": {"reportes": 10, "integros": 10, "pct_integros": 100.0},
        "guardrails": {"muestras": 2, "detectadas": 2, "tasa_deteccion": 1.0, "clasificaciones_desviadas": 0,
                       "tasa_desviacion": 0.0, "texto_en_imagen": 1},
    },
    "conteos": {"por_estado": [{"estado": "en_revision", "total": 2}], "por_codigo": [{"codigo": "C.02", "total": 2}]},
}


@dataclass
class BaseFalsa:
    """Doble con estado de `RepositorioServicio` (conexión `qtpillo_api`): lo mínimo que usan las seis tools."""

    expedientes: dict[str, dict[str, Any]] = field(
        default_factory=lambda: {
            f["numero_expediente"]: f
            for f in (_fila(101, "en_revision", "C.02", "Medellín"), _fila(102, "en_revision", "C.14", "Medellín"),
                      _fila(103, "aprobado", "C.02", "Bogotá"))
        }
    )
    decisiones: dict[tuple, DecisionIntegracionBase] = field(default_factory=dict)
    auditorias: list[RegistroAuditoria] = field(default_factory=list)
    secuencia: int = 9

    def autenticar_cliente(self, api_key: str) -> ClienteIntegracion | None:
        if api_key == CLAVE:
            return ClienteIntegracion(id=CLIENTE_ID, nombre="ssdd-simulado", scopes=TODOS_LOS_SCOPES)
        if api_key == CLAVE_RESTRINGIDA:
            return ClienteIntegracion(id=CLIENTE_RESTRINGIDO_ID, nombre="dei-sin-estadisticas",
                                      scopes=TODOS_LOS_SCOPES - {"estadisticas:leer"})
        return None

    def expediente_integracion(self, numero: str) -> dict | None:
        fila = self.expedientes.get(numero)
        return copy.deepcopy(fila) if fila else None

    def listar_reportes(self, filtros: FiltrosListado, limite: int, cursor) -> list[dict]:
        filas = [f for f in self.expedientes.values()
                 if (not filtros.estados or f["estado"] in filtros.estados)
                 and (filtros.ciudad is None or f["ciudad"] == filtros.ciudad)]
        filas.sort(key=lambda f: f["recibido_en"], reverse=True)
        return [{"id": f["reporte_id"], "numero_expediente": f["numero_expediente"], "estado": f["estado"],
                 "ciudad": f["ciudad"], "recibido_en": datetime.fromisoformat(f["recibido_en"]),
                 "codigo_infraccion": f["clasificacion"]["codigo"], "score": f["score"]["score"],
                 "decision_umbral": f["score"]["decision_umbral"]} for f in filas][:limite]

    def estadisticas(self, origen: str) -> dict:
        return copy.deepcopy(ESTADISTICAS)

    def reporte_id_por_numero(self, numero: str) -> UUID | None:
        fila = self.expedientes.get(numero)
        return UUID(fila["reporte_id"]) if fila else None

    def registrar_decision_mcp(self, usuario: Usuario, reporte_id: UUID, solicitud: dict, cliente_id: UUID):
        fila = next(f for f in self.expedientes.values() if f["reporte_id"] == str(reporte_id))
        clave = (usuario.uid, reporte_id, json.dumps(solicitud, sort_keys=True), cliente_id)
        if clave in self.decisiones:
            previa = self.decisiones[clave]
            return DecisionIntegracionBase(previa.decision_id, previa.creado_en, previa.estado_reporte, previa.evento, repetida=True)
        if fila["estado"] != "en_revision":
            raise ErrorDominio("decision_duplicada", "conflicto")
        self.secuencia += 1
        fila["estado"] = "aprobado" if solicitud["accion"] == "aprobar" else "rechazado"
        base = DecisionIntegracionBase(
            decision_id=UUID(int=len(self.decisiones) + 1),
            creado_en=AHORA,
            estado_reporte=fila["estado"],
            evento=EventoCustodia(id=100 + self.secuencia, secuencia=self.secuencia, hash=f"{self.secuencia:02d}" * 32),
            repetida=False,
        )
        self.decisiones[clave] = base
        return base

    def verificar_expediente(self, numero: str) -> dict | None:
        return _verificacion(numero, self.secuencia) if numero in self.expedientes else None

    def auditar(self, registro: RegistroAuditoria) -> None:
        self.auditorias.append(registro)

    def acciones(self) -> list[tuple[str, str]]:
        return [(r.accion, r.resultado) for r in self.auditorias]


# ----------------------------------------------------------------------------- REST (espejo /v1/integracion/*)


class AuditorCatalogo:
    """Audita con el resultado ya traducido al catálogo, como el espejo REST (y el MCP) en `verificar_integridad`."""

    def __init__(self, base: BaseFalsa) -> None:
        self.base = base

    def auditar(self, registro: RegistroAuditoria) -> None:
        resultado = registro.resultado
        if resultado != "ok":
            resultado = al_catalogo(ErrorDominio(resultado, "no_encontrado")).code
        self.base.auditar(dataclasses.replace(registro, resultado=resultado))


ESTADO_HTTP = {"no_autenticado": 401, "prohibido": 403, "no_encontrado": 404, "conflicto": 409, "invalido": 422,
               "limite": 429, "dependencia": 502}


def _problema(error: ErrorDominio) -> httpx.Response:
    estado = ESTADO_HTTP.get(error.tipo, 500)
    cuerpo = {"type": f"https://qtpillo.quipux.com/problemas/{error.code}", "title": error.code, "status": estado,
              "code": error.code}
    return httpx.Response(estado, json=cuerpo, headers={"Cache-Control": "no-store"})


def manejador_rest(base: BaseFalsa, verificador: VerificadorFalso):
    reloj, huella = RelojFijo(), Huella()

    def manejar(peticion: httpx.Request) -> httpx.Response:
        ruta = peticion.url.path.removeprefix("/v1/integracion")
        partes = [p for p in ruta.split("/") if p]
        if partes[:1] == ["reportes"]:
            accion = ACCION_LISTADO
        elif partes[:1] == ["estadisticas"]:
            accion = ACCION_ESTADISTICAS
        elif len(partes) == 3 and partes[2] == "decisiones":
            accion = ACCION_DECISION
        elif len(partes) == 3 and partes[2] == "integridad":
            accion = ACCION_INTEGRIDAD
        else:
            accion = ACCION_EXPEDIENTE
        clave = peticion.headers.get("authorization", "").removeprefix("Bearer ")
        try:
            cliente = autenticar_cliente(clave, servicio=base)
        except ErrorDominio as exc:
            base.auditar(RegistroAuditoria(accion=accion, actor_tipo="integracion", resultado=exc.code))
            return _problema(exc)
        try:
            if accion == ACCION_LISTADO:
                q = peticion.url.params
                filtros = FiltrosListado(estados=tuple(q.get_list("estado")) or None, ciudad=q.get("ciudad"))
                limite = int(q.get("limite", "20"))
                modelo = listar_reportes(cliente, filtros, limite, q.get("cursor"), servicio=base, auditor=base, reloj=reloj)
                return httpx.Response(200, json=modelo.model_dump(mode="json"))
            if accion == ACCION_ESTADISTICAS:
                modelo = estadisticas(cliente, peticion.url.params.get("origen", "real"), servicio=base, auditor=base, reloj=reloj)
                return httpx.Response(200, json=modelo.model_dump(mode="json"))
            numero = partes[1]
            if accion == ACCION_INTEGRIDAD:
                try:
                    modelo = verificar_integridad_integracion(cliente, numero, servicio=base, auditor=AuditorCatalogo(base))
                except ErrorDominio as exc:
                    raise al_catalogo(exc) from exc
                return httpx.Response(200, json=modelo.model_dump(mode="json"))
            if accion == ACCION_DECISION:
                cabecera = peticion.headers.get("qtpillo-validador", "")
                usuario = None
                if cabecera.startswith("Bearer "):
                    try:
                        usuario = verificador.verificar(cabecera.removeprefix("Bearer "))
                    except ErrorDominio:
                        usuario = None
                solicitud = DecisionSolicitudV1.model_validate(json.loads(peticion.content))
                modelo = decidir_integracion(
                    cliente, usuario, numero, solicitud, peticion.headers.get("qtpillo-validador-ref"),
                    servicio=base, firmador=None, calendario=None, reloj=reloj, auditor=base, huella=huella,
                )
                return httpx.Response(200 if modelo.repetida else 201, json=modelo.model_dump(mode="json"))
            modelo = consultar_expediente(cliente, numero, servicio=base, auditor=base, reloj=reloj)
            return httpx.Response(200, json=modelo.model_dump(mode="json"))
        except ErrorDominio as exc:
            return _problema(exc)

    return manejar


def manejador_gotrue(peticion: httpx.Request) -> httpx.Response:
    cuerpo = json.loads(peticion.content or b"{}")
    if (
        peticion.url.path == "/auth/v1/token"
        and peticion.url.params.get("grant_type") == "password"
        and peticion.headers.get("apikey") == ANON
        and cuerpo == {"email": CORREO, "password": CONTRASENA}
    ):
        return httpx.Response(200, json={"access_token": JWT_VALIDADOR, "token_type": "bearer", "expires_in": 3600})
    return httpx.Response(400, json={"error": "invalid_grant", "error_description": "Invalid login credentials"})


# ----------------------------------------------------------------------------- MCP real en memoria


def app_mcp(base: BaseFalsa, verificador: VerificadorFalso, *, rafaga: int = 25):
    """Aplicación HTTP real del servidor MCP sobre `base`; ráfaga `rafaga` y reposición mínima (0,1 llamadas/s)."""
    from qtpillo_mcp.composicion import crear_app_http, crear_servidor
    from qtpillo_mcp.configuracion import ConfiguracionMcp
    from qtpillo_mcp.herramientas.comun import Adaptadores

    config = ConfiguracionMcp.desde_entorno({
        "SUPABASE_URL": "http://127.0.0.1:54321",
        "SUPABASE_API_DB_URL": "postgresql://qtpillo_api:x@127.0.0.1:54322/postgres",
        "QTPILLO_MCP_TRANSPORTE": "http",
        "QTPILLO_MCP_RPS": "0.1",
        "QTPILLO_MCP_BURST": str(rafaga),
        # El MCP solo atiende los Host declarados (protección contra DNS rebinding).
        "QTPILLO_MCP_HOSTS_PERMITIDOS": HOST_MCP,
    })
    adaptadores = Adaptadores(servicio=base, verificador_jwt=verificador, reloj=RelojFijo(), huella=Huella())
    return crear_app_http(crear_servidor(config, adaptadores), config, base)


class Enrutador(httpx.AsyncBaseTransport):
    """Despacha por host: MCP → ASGI real, API → `MockTransport` REST, Supabase → `MockTransport` GoTrue."""

    def __init__(self, rutas: dict[str, httpx.AsyncBaseTransport]) -> None:
        self.rutas = rutas
        self.peticiones: list[httpx.Request] = []

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        self.peticiones.append(request)
        transporte = self.rutas.get(request.url.host)
        if transporte is None:
            raise httpx.ConnectError(f"host no disponible: {request.url.host}", request=request)
        return await transporte.handle_async_request(request)


@dataclass
class Mundo:
    base: BaseFalsa
    verificador: VerificadorFalso
    app: Any
    enrutador: Enrutador

    def contexto(self):
        """Lifespan de la app MCP (su gestor de sesiones) alrededor de la ejecución."""
        return self.app.router.lifespan_context(self.app)


def crear_mundo(*, rafaga: int = 25) -> Mundo:
    base, verificador = BaseFalsa(), VerificadorFalso()
    app = app_mcp(base, verificador, rafaga=rafaga)
    enrutador = Enrutador({
        HOST_MCP: httpx.ASGITransport(app=app),
        HOST_API: httpx.MockTransport(manejador_rest(base, verificador)),
        HOST_SUPABASE: httpx.MockTransport(manejador_gotrue),
    })
    return Mundo(base, verificador, app, enrutador)
