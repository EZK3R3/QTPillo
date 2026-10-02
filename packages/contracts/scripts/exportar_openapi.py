"""Exporta el OpenAPI 3.1 de `services/api` a `packages/contracts/openapi/`; --check nunca escribe.

La aplicación se construye sin entorno ni red (`crear_app_para_documentacion`), se ajusta en
`qtpillo_api.documentacion` (errores como `application/problem+json` con `ProblemaV1`) y se serializa de forma
determinista (`sort_keys`). `--check` regenera en memoria y falla si difiere del archivo commiteado.

Sin `--integracion` produce `qtpillo-api.yaml` (todas las rutas). Con `--integracion` produce
`qtpillo-integracion.yaml`: solo `/v1/integracion/*` y `/v1/salud`, con los componentes y esquemas de seguridad que
esas rutas referencian (cierre transitivo). Es el contrato que reciben SSDD/Dei y el que sirve Prism como mock.
"""

from __future__ import annotations

import argparse
import copy
import json
import sys
from pathlib import Path

import yaml

RAIZ = Path(__file__).resolve().parents[3]
SALIDA = RAIZ / "packages/contracts/openapi/qtpillo-api.yaml"
CABECERA = (
    "# GENERADO por packages/contracts/scripts/exportar_openapi.py desde services/api (FastAPI).\n"
    "# Editar las rutas o los JSON Schema de packages/contracts/schemas, no este archivo.\n"
)
SALIDA_INTEGRACION = RAIZ / "packages/contracts/openapi/qtpillo-integracion.yaml"
CABECERA_INTEGRACION = (
    "# GENERADO por packages/contracts/scripts/exportar_openapi.py --integracion desde services/api (FastAPI).\n"
    "# Subconjunto de qtpillo-api.yaml: /v1/integracion/* y /v1/salud. No editar a mano.\n"
)
EJEMPLOS = RAIZ / "packages/contracts/examples"
# Respuesta de éxito → ejemplo `.valido` que Prism devuelve en modo estático (mock para SSDD/Dei).
EJEMPLO_POR_MODELO = {
    "ExpedienteIntegracionV1": "expediente_integracion.v1",
    "ListadoReportesV1": "listado_reportes.v1",
    "DecisionIntegracionV1": "decision_integracion.v1",
    "EstadisticasIntegracionV1": "estadisticas_integracion.v1",
    "VerificacionExpedienteV1": "verificacion_expediente.v1",
}
PREFIJO_INTEGRACION = "/v1/integracion/"
RUTAS_SIEMPRE = ("/v1/salud",)
TITULO_INTEGRACION = "QTPillo API de integracion"
DESCRIPCION_INTEGRACION = (
    "Espejo REST de las herramientas MCP de QTPillo para SSDD, Dei e Innti: consultar y listar expedientes, verificar "
    "su integridad, estadisticas del piloto y decisiones de un validador humano. Autenticacion con api key "
    "(Authorization: Bearer qtp_<64 hex>) y scopes por operacion; decidir exige ademas Qtpillo-Validador: Bearer <jwt>. "
    "Nunca devuelve datos personales sin el scope datos_personales:leer. Errores application/problem+json (problema.v1) "
    "con el code del catalogo; todas las respuestas llevan Cache-Control: no-store y las cabeceras de seguridad de la "
    "API (Strict-Transport-Security, X-Content-Type-Options, Referrer-Policy, X-Frame-Options, Content-Security-Policy). "
    "Una direccion que acumula credenciales rechazadas recibe 429 limite_llamadas con Retry-After antes de autenticar."
)


def esquema() -> dict:
    sys.path.insert(0, str(RAIZ / "services/api/src"))
    from qtpillo_api.composicion import crear_app_para_documentacion

    return crear_app_para_documentacion().openapi()


def _referencias(nodo: object) -> set[str]:
    if isinstance(nodo, dict):
        propias = {nodo["$ref"].rsplit("/", 1)[-1]} if isinstance(nodo.get("$ref"), str) else set()
        return propias.union(*(_referencias(v) for v in nodo.values()))
    if isinstance(nodo, list):
        return set().union(*(_referencias(v) for v in nodo))
    return set()


def _seguridad(nodo: object) -> set[str]:
    nombres: set[str] = set()
    if isinstance(nodo, dict):
        for operacion in nodo.values():
            if isinstance(operacion, dict):
                for requisito in operacion.get("security", []) or []:
                    nombres.update(requisito)
    return nombres


def filtrar_integracion(espec: dict) -> dict:
    """Subconjunto de integración: rutas, esquemas alcanzables desde ellas y esquemas de seguridad usados."""
    filtrado = copy.deepcopy(espec)
    rutas = {
        ruta: operaciones
        for ruta, operaciones in filtrado.get("paths", {}).items()
        if ruta.startswith(PREFIJO_INTEGRACION) or ruta in RUTAS_SIEMPRE
    }
    filtrado["paths"] = rutas
    filtrado["info"] = {**filtrado.get("info", {}), "title": TITULO_INTEGRACION, "description": DESCRIPCION_INTEGRACION}
    componentes = filtrado.get("components", {})
    esquemas = componentes.get("schemas", {})
    alcanzables: set[str] = set()
    pendientes = _referencias(rutas)
    while pendientes:
        nombre = pendientes.pop()
        if nombre in alcanzables or nombre not in esquemas:
            continue
        alcanzables.add(nombre)
        pendientes |= _referencias(esquemas[nombre])
    componentes["schemas"] = {k: v for k, v in esquemas.items() if k in alcanzables}
    usados = set().union(*(_seguridad(ops) for ops in rutas.values())) if rutas else set()
    componentes["securitySchemes"] = {
        k: v for k, v in componentes.get("securitySchemes", {}).items() if k in usados
    }
    _anadir_ejemplos(rutas)
    return filtrado


def _anadir_ejemplos(rutas: dict) -> None:
    """Pone en cada 2xx el ejemplo `examples/<esquema>.valido.json` de su modelo (el mismo que valida `check_contracts`)."""
    for operaciones in rutas.values():
        for operacion in operaciones.values():
            if not isinstance(operacion, dict):
                continue
            for estado, respuesta in operacion.get("responses", {}).items():
                if not str(estado).startswith("2"):
                    continue
                contenido = respuesta.get("content", {}).get("application/json")
                referencia = (contenido or {}).get("schema", {}).get("$ref", "")
                nombre = EJEMPLO_POR_MODELO.get(referencia.rsplit("/", 1)[-1])
                if nombre is None:
                    continue
                ejemplo = json.loads((EJEMPLOS / f"{nombre}.valido.json").read_text(encoding="utf-8"))["value"]
                if str(estado) == "200" and nombre == "decision_integracion.v1" and "201" in operacion["responses"]:
                    ejemplo = {**ejemplo, "repetida": True}
                contenido["example"] = ejemplo


def serializar(espec: dict, *, cabecera: str = CABECERA) -> str:
    cuerpo = yaml.safe_dump(espec, sort_keys=True, allow_unicode=True, default_flow_style=False, width=110)
    return cabecera + cuerpo


def serializar_integracion(espec: dict) -> str:
    return serializar(filtrar_integracion(espec), cabecera=CABECERA_INTEGRACION)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    modo = parser.add_mutually_exclusive_group(required=True)
    modo.add_argument("--write", action="store_true")
    modo.add_argument("--check", action="store_true")
    parser.add_argument("--integracion", action="store_true", help="solo /v1/integracion/* y /v1/salud")
    parser.add_argument("--salida", type=Path, default=None)
    args = parser.parse_args()
    if args.salida is None:
        args.salida = SALIDA_INTEGRACION if args.integracion else SALIDA

    texto = serializar_integracion(esquema()) if args.integracion else serializar(esquema())
    if args.write:
        args.salida.parent.mkdir(parents=True, exist_ok=True)
        args.salida.write_text(texto, encoding="utf-8", newline="\n")
    actual = args.salida.read_text(encoding="utf-8") if args.salida.is_file() else None
    if actual != texto:
        print(f"Deriva OpenAPI: {args.salida.relative_to(RAIZ)} no coincide con services/api", file=sys.stderr)
        return 1
    rutas = len(yaml.safe_load(texto).get("paths", {}))
    print(f"OpenAPI: {rutas} rutas sin deriva en {args.salida.relative_to(RAIZ)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
