"""Escenarios de integración: carga desde el contrato, resolución reproducible por semilla y ejecución paso a paso.

Fuente única: `packages/contracts/examples/escenarios/*.json` (`escenario_integracion.v1`); la consola del backoffice
ejecuta los mismos archivos con la misma semántica (`escenarios.logica.ts`):

1. **Variables** (`${…}` en los argumentos), con `random.Random(semilla)` del escenario:
   - `expediente_inexistente` = `QTP-0000-NNNNNN` (primer número de la semilla; el año 0000 no existe).
   - `expediente` = el designado (`QTPILLO_SIM_EXTERNO_EXPEDIENTE`); sin él, uno elegido con la semilla entre los que
     devuelve `listar_reportes(limite=100)` ordenados por número (solo pasos de lectura).
   - `codigo_expediente` = `clasificacion.codigo` de la última consulta correcta de `${expediente}`.
2. **Credencial** del paso: `cliente` (la api key), `restringida` (la de un cliente sin `estadisticas:leer`) o
   `invalida` (`qtp_` + sha256 de la semilla: forma correcta, clave inexistente).
3. **Validador** (`aprobar`/`rechazar`): `sesion` = JWT por password grant; `ausente` = sin JWT.
4. **Escritura**: un paso con `escribe = true` solo corre con expediente designado; si no, queda `omitido`.
5. **Repetición**: `repetir` llamadas idénticas en paralelo. Con `espera.codigo` el paso pasa si al menos una trae ese
   código y el resto termina bien; con `espera.resultado`, todas deben cumplirlo.
6. **Evaluación**: `codigo` exacto, o `resultado` que valida contra su contrato de `qtpillo_contratos` y cuyos `campos`
   (rutas con puntos) son iguales; `http_estado` solo en REST.

Cada paso produce un `ResultadoPaso` con `estado` `ok`, `fallo` u `omitido` (o `planificado` en `--dry-run`); nunca
contiene la api key, el JWT, el motivo en claro ni datos personales.
"""

from __future__ import annotations

import hashlib
import json
import random
import re
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol, get_args

from qtpillo_contratos import (
    DecisionIntegracionV1,
    EscenarioIntegracionV1,
    EstadisticasIntegracionV1,
    ExpedienteIntegracionV1,
    ListadoReportesV1,
    VerificacionExpedienteV1,
)

from qtpillo_sim_externo import Respuesta
from qtpillo_sim_externo.cliente_rest import peticion

DIRECTORIO = Path(__file__).resolve().parents[4] / "packages" / "contracts" / "examples" / "escenarios"
VARIABLE = re.compile(r"^\$\{([a-z_]+)\}$")
CONTRATOS = {
    "expediente_integracion.v1": ExpedienteIntegracionV1,
    "listado_reportes.v1": ListadoReportesV1,
    "decision_integracion.v1": DecisionIntegracionV1,
    "verificacion_expediente.v1": VerificacionExpedienteV1,
    "estadisticas_integracion.v1": EstadisticasIntegracionV1,
}
DECISIONES = frozenset({"aprobar", "rechazar"})
LIMITE_DESCUBRIMIENTO = 100
ORDEN: tuple[str, ...] = get_args(EscenarioIntegracionV1.model_fields["nombre"].annotation)


class ErrorEscenario(ValueError):
    """Escenario inexistente o que no cumple `escenario_integracion.v1`."""


class Invocador(Protocol):
    async def llamar(
        self, api_key: str, tool: str, argumentos: Mapping[str, Any], *, validador_jwt: str | None = None, repetir: int = 1
    ) -> list[Respuesta]: ...


class FuenteToken(Protocol):
    async def token(self) -> str: ...


# ----------------------------------------------------------------------------- carga


def cargar(directorio: Path = DIRECTORIO) -> dict[str, dict[str, Any]]:
    """Todos los escenarios, por nombre y en el orden del contrato, validados contra `escenario_integracion.v1`.

    El orden es el del enum `nombre` del esquema y termina en `rate_limit`: la ráfaga agota el cupo del cliente en el
    servidor MCP, así que ningún escenario corre detrás de ella en `todos`.
    """
    escenarios: dict[str, dict[str, Any]] = {}
    for ruta in sorted(directorio.glob("*.json")):
        documento = json.loads(ruta.read_text(encoding="utf-8"))
        try:
            EscenarioIntegracionV1.model_validate(documento)
        except ValueError as exc:
            raise ErrorEscenario(f"{ruta.name}: no cumple escenario_integracion.v1") from exc
        if documento["nombre"] != ruta.stem:
            raise ErrorEscenario(f"{ruta.name}: nombre distinto del archivo")
        escenarios[documento["nombre"]] = documento
    if not escenarios:
        raise ErrorEscenario(f"sin escenarios en {directorio}")
    return {nombre: escenarios[nombre] for nombre in ORDEN if nombre in escenarios}


# ----------------------------------------------------------------------------- contexto reproducible


def clave_invalida(semilla: int) -> str:
    """Clave con la forma `qtp_<64 hex>` que ningún cliente tiene; la misma para la misma semilla."""
    return "qtp_" + hashlib.sha256(f"qtpillo-sim-externo:{semilla}".encode()).hexdigest()


@dataclass
class Contexto:
    """Variables de una ejecución de escenario; `random.Random(semilla)` fija los números y la elección."""

    semilla: int
    expediente_designado: str | None = None
    variables: dict[str, str] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.rng = random.Random(self.semilla)
        self.variables["expediente_inexistente"] = f"QTP-0000-{self.rng.randrange(1_000_000):06d}"
        if self.expediente_designado:
            self.variables["expediente"] = self.expediente_designado

    def elegir_expediente(self, numeros: Sequence[str]) -> str | None:
        if not numeros:
            return None
        elegido = self.rng.choice(sorted(numeros))
        self.variables["expediente"] = elegido
        return elegido

    def resolver(self, argumentos: Mapping[str, Any]) -> tuple[dict[str, Any], str | None]:
        """Argumentos con las variables sustituidas y la primera variable sin valor (o `None`)."""
        resueltos: dict[str, Any] = {}
        faltante: str | None = None
        for clave, valor in argumentos.items():
            coincidencia = VARIABLE.fullmatch(valor) if isinstance(valor, str) else None
            if coincidencia is None:
                resueltos[clave] = valor
            elif coincidencia.group(1) in self.variables:
                resueltos[clave] = self.variables[coincidencia.group(1)]
            else:
                resueltos[clave] = f"<{coincidencia.group(1)}>"
                faltante = faltante or coincidencia.group(1)
        return resueltos, faltante


def necesita_expediente(escenario: Mapping[str, Any]) -> bool:
    return any("${expediente}" in json.dumps(paso["argumentos"]) for paso in escenario["pasos"])


# ----------------------------------------------------------------------------- resultados


@dataclass
class ResultadoPaso:
    escenario: str
    paso: str
    transporte: str
    peticion_resumen: dict[str, Any]
    estado: str
    codigo: str | None
    esperado: str
    duracion_ms: int
    auditoria_esperada: dict[str, Any]
    http_estado: int | None = None
    custodia_esperada: str | None = None
    motivo: str | None = None
    repeticiones: dict[str, int] | None = None
    respuesta_resumen: dict[str, Any] | None = None

    def como_json(self) -> dict[str, Any]:
        datos = {
            "escenario": self.escenario,
            "paso": self.paso,
            "transporte": self.transporte,
            "peticion_resumen": self.peticion_resumen,
            "estado": self.estado,
            "codigo": self.codigo,
            "esperado": self.esperado,
            "duracion_ms": self.duracion_ms,
            "auditoria_esperada": self.auditoria_esperada,
        }
        for clave in ("http_estado", "custodia_esperada", "motivo", "repeticiones", "respuesta_resumen"):
            if (valor := getattr(self, clave)) is not None:
                datos[clave] = valor
        return datos


def resumen_peticion(tool: str, transporte: str, argumentos: Mapping[str, Any], paso: Mapping[str, Any]) -> dict[str, Any]:
    """Qué se pidió, sin secretos: el motivo solo como longitud, el JWT solo como «sesion»/«ausente»."""
    resumen: dict[str, Any] = {"tool": tool, "argumentos": sorted(argumentos)}
    for clave in ("numero_expediente", "estado", "ciudad", "limite", "origen", "codigo_confirmado", "categoria_motivo"):
        if clave in argumentos:
            resumen[clave] = argumentos[clave]
    if "motivo" in argumentos:
        resumen["motivo_longitud"] = len(str(argumentos["motivo"]))
    if transporte == "rest":
        metodo, ruta, _, _ = peticion(tool, argumentos)
        resumen["http"] = f"{metodo} {ruta}"
    else:
        resumen["metodo"] = "tools/call"
    resumen["credencial"] = paso.get("credencial", "cliente")
    if tool in DECISIONES:
        resumen["validador"] = paso.get("validador", "ausente")
    if paso.get("repetir", 1) > 1:
        resumen["repetir"] = paso["repetir"]
    return resumen


def resumen_respuesta(datos: Mapping[str, Any] | None) -> dict[str, Any] | None:
    """Lo que el sistema externo anota de la respuesta: identificadores y estados, nunca placa ni ubicación."""
    if not datos:
        return None
    resumen: dict[str, Any] = {}
    for clave in ("numero_expediente", "estado", "estado_reporte", "accion", "repetida", "origen", "limite"):
        if clave in datos:
            resumen[clave] = datos[clave]
    if isinstance(datos.get("cadena"), Mapping):
        resumen["cadena_integra"] = datos["cadena"].get("integra")
        resumen["cadena_eventos"] = datos["cadena"].get("eventos")
    if isinstance(datos.get("custodia"), Mapping):
        resumen["custodia"] = {k: datos["custodia"].get(k) for k in ("evento_id", "secuencia", "hash")}
    if isinstance(datos.get("items"), list):
        resumen["items"] = len(datos["items"])
    if isinstance(datos.get("clasificacion"), Mapping):
        resumen["codigo_infraccion"] = datos["clasificacion"].get("codigo")
    return resumen


def _valor(datos: Mapping[str, Any], ruta: str) -> tuple[bool, Any]:
    actual: Any = datos
    for parte in ruta.split("."):
        if not isinstance(actual, Mapping) or parte not in actual:
            return False, None
        actual = actual[parte]
    return True, actual


def evaluar_resultado(espera: Mapping[str, Any], respuesta: Respuesta, transporte: str) -> str | None:
    """Motivo del incumplimiento de `espera.resultado` (o `None` si cumple)."""
    if respuesta.codigo is not None:
        return f"codigo {respuesta.codigo}"
    resultado = espera["resultado"]
    try:
        CONTRATOS[resultado["contrato"]].model_validate(respuesta.datos or {})
    except ValueError:
        return f"la respuesta no cumple {resultado['contrato']}"
    for ruta, esperado in (resultado.get("campos") or {}).items():
        existe, obtenido = _valor(respuesta.datos or {}, ruta)
        if not existe or obtenido != esperado:
            return f"{ruta}={json.dumps(obtenido) if existe else 'ausente'}, se esperaba {json.dumps(esperado)}"
    return None


def evaluar(espera: Mapping[str, Any], respuestas: Sequence[Respuesta], transporte: str) -> tuple[bool, str | None]:
    """`(cumple, motivo)` del paso sobre todas sus respuestas."""
    http = espera.get("http_estado")
    if "codigo" in espera:
        buscado = espera["codigo"]
        coinciden = [r for r in respuestas if r.codigo == buscado]
        otras = [r.codigo for r in respuestas if r.codigo not in (None, buscado)]
        if not coinciden:
            obtenidos = sorted({r.codigo or "ok" for r in respuestas})
            return False, f"se esperaba {buscado}, llegó {', '.join(obtenidos)}"
        if otras:
            return False, f"códigos inesperados: {', '.join(sorted(set(otras)))}"
        if len(respuestas) == 1 and transporte == "rest" and http is not None and coinciden[0].http_estado != http:
            return False, f"HTTP {coinciden[0].http_estado}, se esperaba {http}"
        return True, None
    for respuesta in respuestas:
        if (motivo := evaluar_resultado(espera, respuesta, transporte)) is not None:
            return False, motivo
        if transporte == "rest" and http is not None and respuesta.http_estado != http:
            return False, f"HTTP {respuesta.http_estado}, se esperaba {http}"
    return True, None


# ----------------------------------------------------------------------------- ejecución


@dataclass
class Credenciales:
    """Claves de la corrida; solo en memoria. `repr` no las muestra."""

    api_key: str | None = field(default=None, repr=False)
    api_key_restringida: str | None = field(default=None, repr=False)


@dataclass
class Ejecutor:
    invocadores: Mapping[str, Invocador]
    credenciales: Credenciales
    sesion: FuenteToken | None = None
    expediente_designado: str | None = None

    async def descubrir(self, transporte: str, contexto: Contexto) -> str | None:
        """Elige `${expediente}` con la semilla entre los que lista el propio cliente (solo lectura)."""
        if not self.credenciales.api_key:
            return None
        (respuesta,) = await self.invocadores[transporte].llamar(
            self.credenciales.api_key, "listar_reportes", {"limite": LIMITE_DESCUBRIMIENTO}
        )
        items = (respuesta.datos or {}).get("items") if respuesta.codigo is None else None
        numeros = [item["numero_expediente"] for item in items or [] if isinstance(item, Mapping)]
        return contexto.elegir_expediente(numeros)

    async def ejecutar(
        self, escenario: Mapping[str, Any], transporte: str, semilla: int | None = None, *, dry_run: bool = False
    ) -> list[ResultadoPaso]:
        semilla = escenario["semilla_defecto"] if semilla is None else semilla
        contexto = Contexto(semilla, self.expediente_designado)
        if not dry_run and "expediente" not in contexto.variables and necesita_expediente(escenario):
            await self.descubrir(transporte, contexto)
        resultados = []
        for paso in escenario["pasos"]:
            if transporte in paso["espera"]:
                resultados.append(await self._paso(escenario["nombre"], paso, transporte, contexto, semilla, dry_run))
        return resultados

    async def _paso(
        self, nombre: str, paso: Mapping[str, Any], transporte: str, contexto: Contexto, semilla: int, dry_run: bool
    ) -> ResultadoPaso:
        espera = paso["espera"][transporte]
        tool, repetir = paso["tool"], paso.get("repetir", 1)
        argumentos, sin_valor = contexto.resolver(paso["argumentos"])
        base = {
            "escenario": nombre,
            "paso": paso["id"],
            "transporte": transporte,
            "peticion_resumen": resumen_peticion(tool, transporte, argumentos, paso),
            "esperado": espera.get("codigo") or espera["resultado"]["contrato"],
            "auditoria_esperada": {"accion": espera["auditoria_accion"], "resultado": espera.get("codigo", "ok"),
                                   "filas": repetir},
            "custodia_esperada": espera.get("custodia_evento"),
        }
        if dry_run:
            return ResultadoPaso(**base, estado="planificado", codigo=None, duracion_ms=0)

        def omitido(motivo: str) -> ResultadoPaso:
            return ResultadoPaso(**base, estado="omitido", codigo=None, duracion_ms=0, motivo=motivo)

        if sin_valor is not None:
            return omitido(f"variable_sin_resolver:{sin_valor}")
        if paso["escribe"] and not self.expediente_designado:
            return omitido("escritura_sin_expediente_designado")
        credencial = paso.get("credencial", "cliente")
        if credencial == "invalida":
            api_key: str | None = clave_invalida(semilla)
        elif credencial == "restringida":
            api_key = self.credenciales.api_key_restringida
        else:
            api_key = self.credenciales.api_key
        if not api_key:
            return omitido("sin_clave_restringida" if credencial == "restringida" else "sin_api_key")
        validador_jwt = None
        if tool in DECISIONES and paso.get("validador") == "sesion":
            if self.sesion is None:
                return omitido("sin_sesion_validador")
            try:
                validador_jwt = await self.sesion.token()
            except Exception:  # noqa: BLE001 — GoTrue rechazó la sesión: fallo del paso, sin detalle
                return ResultadoPaso(**base, estado="fallo", codigo="sesion_validador_rechazada", duracion_ms=0,
                                     motivo="no se obtuvo el JWT del validador")
        inicio = time.perf_counter()
        respuestas = await self.invocadores[transporte].llamar(
            api_key, tool, argumentos, validador_jwt=validador_jwt, repetir=repetir
        )
        duracion = max(0, round((time.perf_counter() - inicio) * 1000))
        cumple, motivo = evaluar(espera, respuestas, transporte)
        principal = next((r for r in respuestas if r.codigo == espera.get("codigo")), respuestas[0])
        if (
            tool == "consultar_expediente"
            and principal.codigo is None
            and argumentos.get("numero_expediente") == contexto.variables.get("expediente")
        ):
            codigo = ((principal.datos or {}).get("clasificacion") or {}).get("codigo")
            if isinstance(codigo, str):
                contexto.variables["codigo_expediente"] = codigo
        repeticiones = None
        if repetir > 1:
            repeticiones = {"total": len(respuestas), "ok": sum(r.codigo is None for r in respuestas)}
            for respuesta in respuestas:
                if respuesta.codigo is not None:
                    repeticiones[respuesta.codigo] = repeticiones.get(respuesta.codigo, 0) + 1
        return ResultadoPaso(
            **base,
            estado="ok" if cumple else "fallo",
            codigo=principal.codigo,
            duracion_ms=duracion,
            http_estado=principal.http_estado,
            motivo=motivo,
            repeticiones=repeticiones,
            respuesta_resumen=resumen_respuesta(principal.datos),
        )


__all__ = [
    "CONTRATOS",
    "DIRECTORIO",
    "ORDEN",
    "Contexto",
    "Credenciales",
    "Ejecutor",
    "ErrorEscenario",
    "ResultadoPaso",
    "cargar",
    "clave_invalida",
    "evaluar",
    "necesita_expediente",
    "resumen_peticion",
    "resumen_respuesta",
]
