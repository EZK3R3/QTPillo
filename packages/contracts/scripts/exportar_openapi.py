"""Exporta el OpenAPI 3.1 de `services/api` a `packages/contracts/openapi/qtpillo-api.yaml`; --check nunca escribe.

La aplicación se construye sin entorno ni red (`crear_app_para_documentacion`), se ajusta en
`qtpillo_api.documentacion` (errores como `application/problem+json` con `ProblemaV1`) y se serializa de forma
determinista (`sort_keys`). `--check` regenera en memoria y falla si difiere del archivo commiteado.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import yaml

RAIZ = Path(__file__).resolve().parents[3]
SALIDA = RAIZ / "packages/contracts/openapi/qtpillo-api.yaml"
CABECERA = (
    "# GENERADO por packages/contracts/scripts/exportar_openapi.py desde services/api (FastAPI).\n"
    "# Editar las rutas o los JSON Schema de packages/contracts/schemas, no este archivo.\n"
)


def esquema() -> dict:
    sys.path.insert(0, str(RAIZ / "services/api/src"))
    from qtpillo_api.composicion import crear_app_para_documentacion

    return crear_app_para_documentacion().openapi()


def serializar(espec: dict) -> str:
    cuerpo = yaml.safe_dump(espec, sort_keys=True, allow_unicode=True, default_flow_style=False, width=110)
    return CABECERA + cuerpo


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    modo = parser.add_mutually_exclusive_group(required=True)
    modo.add_argument("--write", action="store_true")
    modo.add_argument("--check", action="store_true")
    parser.add_argument("--salida", type=Path, default=SALIDA)
    args = parser.parse_args()

    texto = serializar(esquema())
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
