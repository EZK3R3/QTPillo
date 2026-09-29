"""OpenAPI 3.1 de la API: lo genera FastAPI y aquí se ajusta para que sea contrato (`packages/contracts/openapi`).

Ajustes deterministas: los errores (`status ≥ 400`) se publican como `application/problem+json` con el esquema
`ProblemaV1`, sea cual sea el tipo de la ruta (la del asistente responde `text/event-stream`); los esquemas de
validación por defecto de FastAPI (`HTTPValidationError`, `ValidationError`) se retiran porque ninguna respuesta los
usa; las respuestas 201/200 conservan los modelos generados de `qtpillo_contratos`. Un éxito `text/event-stream`
declara como esquema solo el `$ref` del evento de cada línea `data:` (`AsistenteEventoV1`), sin el `type: string`
que FastAPI agrega a las respuestas que no son JSON.
"""

from __future__ import annotations

import copy
from typing import Any

from fastapi import FastAPI
from fastapi.openapi.utils import get_openapi

VERSION_OPENAPI = "3.1.0"
SERVIDORES = [{"url": "http://localhost:8000", "description": "Desarrollo local: uvicorn en loopback (PUBLIC_API_URL de la web)."}]
MEDIA_JSON = "application/json"
MEDIA_PROBLEMA = "application/problem+json"
MEDIA_SSE = "text/event-stream"
ESQUEMAS_FASTAPI = ("HTTPValidationError", "ValidationError")
DESCRIPCION = (
    "API de custodia de QTPillo: recepcion de originales con recibo, ingesta write-first por crear_reporte(), URLs "
    "firmadas tras registrar el acceso, decisiones humanas firmadas (Ed25519) y selladas (OpenTimestamps), verificacion "
    "publica sin datos personales y espejo REST de integracion. Errores en application/problem+json (problema.v1)."
)


def _referenciado(esquema: dict[str, Any], nombre: str) -> bool:
    objetivo = f"#/components/schemas/{nombre}"

    def recorrer(nodo: object) -> bool:
        if isinstance(nodo, dict):
            return any(clave == "$ref" and valor == objetivo or recorrer(valor) for clave, valor in nodo.items())
        if isinstance(nodo, list):
            return any(recorrer(valor) for valor in nodo)
        return False

    componentes = esquema.get("components", {}).get("schemas", {})
    return recorrer(esquema.get("paths", {})) or any(recorrer(v) for k, v in componentes.items() if k != nombre)


def ajustar_openapi(esquema: dict[str, Any]) -> dict[str, Any]:
    esquema = copy.deepcopy(esquema)
    esquema["openapi"] = VERSION_OPENAPI
    for operaciones in esquema.get("paths", {}).values():
        for operacion in operaciones.values():
            if not isinstance(operacion, dict):
                continue
            for estado, respuesta in operacion.get("responses", {}).items():
                if not str(estado).isdigit():
                    continue
                contenido = respuesta.get("content", {})
                if int(estado) < 400:
                    evento = contenido.get(MEDIA_SSE, {}).get("schema")
                    if isinstance(evento, dict) and "$ref" in evento:
                        contenido[MEDIA_SSE]["schema"] = {"$ref": evento["$ref"]}
                    continue
                if MEDIA_JSON in contenido:
                    contenido[MEDIA_PROBLEMA] = contenido.pop(MEDIA_JSON)
                elif len(contenido) == 1 and MEDIA_PROBLEMA not in contenido:
                    respuesta["content"] = {MEDIA_PROBLEMA: next(iter(contenido.values()))}
    componentes = esquema.get("components", {}).get("schemas", {})
    for nombre in ESQUEMAS_FASTAPI:
        if nombre in componentes and not _referenciado(esquema, nombre):
            del componentes[nombre]
    return esquema


def esquema_openapi(app: FastAPI) -> dict[str, Any]:
    if app.openapi_schema is None:
        app.openapi_schema = ajustar_openapi(
            get_openapi(
                title=app.title,
                version=app.version,
                openapi_version=VERSION_OPENAPI,
                description=app.description,
                routes=app.routes,
                servers=SERVIDORES,
                separate_input_output_schemas=False,
            )
        )
    return app.openapi_schema


__all__ = ["DESCRIPCION", "MEDIA_PROBLEMA", "MEDIA_SSE", "VERSION_OPENAPI", "ajustar_openapi", "esquema_openapi"]
