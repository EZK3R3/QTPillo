"""Fuente única y gate de paridad del contrato geotemporal CA6.

El JSON Schema es autoritativo.  La migración solo añade invariantes
relacionales que JSON Schema no puede expresar (ownership, target y
completitud derivada); nunca vuelve a implementar los tipos/rangos del payload.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parent
SCHEMA = ROOT / "schemas/contexto_reporte.v1.json"
FIXTURE = ROOT / "examples/contexto_reporte.v1.valido.json"
MIGRATION_59 = ROOT.parent.parent / "supabase/migrations/20260918000200_59_contexto_geotemporal_datos.sql"
PGTAP_40 = ROOT.parent.parent / "supabase/tests/40_contexto_geotemporal_datos.sql"


def schema_document() -> dict[str, Any]:
    return json.loads(SCHEMA.read_text(encoding="utf-8"))


def schema_json() -> str:
    """Representación estable usada dentro de SQL dollar-quoted."""
    return json.dumps(schema_document(), ensure_ascii=False, separators=(",", ":"))


def schema_digest() -> str:
    return hashlib.sha256(schema_json().encode("utf-8")).hexdigest()


def validar_fuentes_unicas(contexto: dict[str, Any]) -> None:
    fuentes = contexto.get("fuentes", [])
    nombres = [fuente.get("nombre") for fuente in fuentes]
    if len(nombres) != len(set(nombres)):
        raise ValueError("fuentes debe ser único por nombre")


def validar_schema() -> None:
    schema = schema_document()
    Draft202012Validator.check_schema(schema)
    fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))["value"]
    validator = Draft202012Validator(schema, format_checker=FormatChecker())
    errores = list(validator.iter_errors(fixture))
    if errores:
        raise ValueError(f"fixture CA6 inválido: {errores[0].message}")
    validar_fuentes_unicas(fixture)


def _migration_schema() -> str:
    content = MIGRATION_59.read_text(encoding="utf-8")
    match = re.search(r"select\s+\$context\$(.*?)\$context\$::json;", content, re.DOTALL)
    if match is None:
        raise AssertionError("migración 59 no contiene el literal de contexto_reporte.v1")
    return json.dumps(json.loads(match.group(1)), ensure_ascii=False, separators=(",", ":"))


def validar_migracion_y_pgtap() -> None:
    expected = schema_json()
    if _migration_schema() != expected:
        raise AssertionError("migración 59 deriva de contexto_reporte.v1.json")
    migration = MIGRATION_59.read_text(encoding="utf-8")
    required_fragments = (
        "extensions.json_matches_schema(public.contexto_reporte_v1_schema()",
        "contexto_fuentes_unicas",
        "contexto_completitud_derivada",
        "revoke insert, update on public.contexto_reporte from qtpillo_worker",
        "grant select on public.contexto_reporte to qtpillo_worker",
    )
    missing = [fragment for fragment in required_fragments if fragment not in migration]
    if missing:
        raise AssertionError(f"migración 59 carece de guardas contractuales: {missing}")
    pgtap = PGTAP_40.read_text(encoding="utf-8")
    if f"contexto_reporte.v1 sha256:{schema_digest()}" not in pgtap:
        raise AssertionError("pgTAP 40 no está fijado al schema actual")
    for fragment in (
        "set local role qtpillo_worker",
        "persistir_contexto_geotemporal_reporte(",
        "analisis_inexistente_o_cerrado",
        "contexto_reporte.v1 sha256:",
    ):
        if fragment not in pgtap:
            raise AssertionError(f"pgTAP 40 no ejecuta el escenario requerido: {fragment}")


def check() -> None:
    validar_schema()
    validar_migracion_y_pgtap()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    parser.parse_args()
    check()
    print(f"Contexto geotemporal: schema/SQL/pgTAP sin deriva ({schema_digest()[:12]})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
