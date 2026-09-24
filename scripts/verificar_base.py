"""Static checks for the shared foundation; no database or network required."""
from pathlib import Path
import re
import sys
import tomllib
import json

ROOT = Path(__file__).resolve().parents[1]
CA6_BASELINE = ROOT / "scripts/baselines/ca6_legacy_debt.json"

# Migration files whose batch number NN is lower than a batch already ordered before them
# (or that carry no NN at all). The list is frozen: every entry is already applied in the
# remote history, so its version cannot change. Any other file must keep NN non-decreasing
# in version order; otherwise `supabase db reset` would apply it before batches it depends
# on and the local schema would diverge from the remote one.
MIGRACIONES_FUERA_DE_ORDEN = frozenset({
    "20260909000099_neuralmask_contrato_persistencia.sql",
    "20260916000310_34_ca3_reconciliacion.sql",
    "20260916000320_35_ca4_datos_reconciliacion.sql",
    "20260916000330_36_ca4_perfil_reconciliacion.sql",
    "20260921135603_73_acl_simulador_y_cadena_evaluaciones.sql",
    "20260921144313_74_contrato_evaluaciones_corridas.sql",
    "20260924000100_82_neurocnt_consulta_allowlist.sql",
    "20260924000200_83_neurocnt_consulta_operacion.sql",
    "20260924000300_84_neurocnt_consulta_cierre.sql",
    "20260925000100_86_retirar_deepseek_ia_generada.sql",
})
NOMBRE_MIGRACION = re.compile(r"^(\d{14})_(?:(\d+)_)?[a-z0-9_]+\.sql$")


def verificar_orden_lotes(nombres: list[str]) -> list[str]:
    """Sorted by version, batch numbers never decrease outside the frozen list."""
    errores = []
    maximo = None
    ultima = max(nombres)[:14] if nombres else ""
    for nombre in sorted(nombres):
        coincidencia = NOMBRE_MIGRACION.match(nombre)
        if not coincidencia:
            errores.append(f"supabase/migrations/{nombre}: name is not <14-digit version>_<NN>_<topic>.sql")
            continue
        lote = coincidencia.group(2)
        exento = nombre in MIGRACIONES_FUERA_DE_ORDEN
        if lote is None:
            if not exento:
                errores.append(f"supabase/migrations/{nombre}: missing batch number NN")
            continue
        numero = int(lote)
        if maximo is not None and numero < maximo[0] and not exento:
            errores.append(
                f"supabase/migrations/{nombre}: batch {numero} is ordered after batch {maximo[0]} "
                f"({maximo[1]}); whichever of the two was created last needs a version greater than {ultima}"
            )
        if maximo is None or numero >= maximo[0]:
            maximo = (numero, nombre)
    presentes = set(nombres)
    for nombre in sorted(MIGRACIONES_FUERA_DE_ORDEN - presentes):
        errores.append(f"supabase/migrations/{nombre}: frozen out-of-order entry no longer exists")
    return errores


def main() -> int:
    errors = []
    for path in [ROOT / "pyproject.toml", ROOT / "supabase/config.toml", *ROOT.glob("packages/*/pyproject.toml"), *ROOT.glob("services/*/pyproject.toml")]:
        tomllib.loads(path.read_text(encoding="utf-8"))
    docs = [ROOT / "README.md", *ROOT.glob("docs/**/*.md"), *ROOT.glob("packages/*/README.md"), *ROOT.glob("services/*/README.md"), *ROOT.glob("infra/**/README.md")]
    for path in docs:
        content = path.read_text(encoding="utf-8")
        if "\ufffd" in content:
            errors.append(f"{path.relative_to(ROOT)}: invalid Unicode replacement character")
        for link in re.findall(r"\]\(([^)]+)\)", content):
            target = link.split("#")[0].strip("<>")
            if not target or re.match(r"[a-zA-Z]+:", target):
                continue
            if not (path.parent / target).exists():
                errors.append(f"{path.relative_to(ROOT)}: broken link {target}")
    migrations = sorted((ROOT / "supabase/migrations").glob("*.sql"))
    names = [p.name[:14] for p in migrations]
    duplicates = {}
    for timestamp in sorted({name for name in names if names.count(name) > 1}):
        duplicates[timestamp] = sorted(
            str(path.relative_to(ROOT)) for path in migrations if path.name.startswith(timestamp)
        )
    baseline = json.loads(CA6_BASELINE.read_text(encoding="utf-8"))
    expected_duplicates = baseline["duplicate_migration_timestamps"]
    if duplicates != expected_duplicates:
        errors.append("duplicate migration timestamp outside CA6 baseline")
    elif duplicates:
        print(
            "Legacy baseline (visible, not a pass): duplicate migration timestamps "
            + ", ".join(duplicates),
            file=sys.stderr,
        )
    errors.extend(verificar_orden_lotes([path.name for path in migrations]))
    if not migrations or not list((ROOT / "supabase/tests").glob("*.sql")):
        errors.append("missing migrations or pgTAP tests")
    for package in ("pixelguard", "clasificador"):
        for path in (ROOT / "packages" / package / "src").rglob("*.py"):
            if re.search(r"^(?:from|import)\s+(?:psycopg|sqlalchemy|supabase|qtpillo_api|qtpillo_worker)\b", path.read_text(encoding="utf-8"), re.M):
                errors.append(f"{path.relative_to(ROOT)}: pure package imports persistence/service")
    frontera = re.compile(r"^(?:from|import)\s+(?:fastapi|starlette|httpx|psycopg|jwt|cryptography|uvicorn|qtpillo_api|qtpillo_worker|qtpillo_simulador)\b", re.M)
    for carpeta in ("packages/dominio/src", "packages/contracts/generated/py"):
        for path in (ROOT / carpeta).rglob("*.py"):
            if frontera.search(path.read_text(encoding="utf-8")):
                errors.append(f"{path.relative_to(ROOT)}: domain/contracts import transport, SQL, crypto or a service")
    servicios = re.compile(r"^\s*(?:from|import)\s+(?:qtpillo_api|qtpillo_mcp|qtpillo_worker|qtpillo_simulador)\b", re.M)
    for path in (ROOT / "packages/adaptadores/src").rglob("*.py"):
        if servicios.search(path.read_text(encoding="utf-8")):
            errors.append(f"{path.relative_to(ROOT)}: shared adapters import a service")
    mcp_prohibidos = re.compile(r"^\s*(?:from|import)\s+(?:qtpillo_api|qtpillo_worker|qtpillo_simulador)\b", re.M)
    for path in (ROOT / "services/mcp/src").rglob("*.py"):
        contenido = path.read_text(encoding="utf-8")
        if mcp_prohibidos.search(contenido):
            errors.append(f"{path.relative_to(ROOT)}: MCP server imports another service")
        if "service_role" in contenido:
            errors.append(f"{path.relative_to(ROOT)}: MCP server mentions service_role")
    # The external simulator is a real external client (DA-43): HTTP, the official MCP client SDK and the contracts only.
    externo_prohibidos = re.compile(
        r"^\s*(?:from|import)\s+(?:qtpillo_api|qtpillo_mcp|qtpillo_dominio|qtpillo_adaptadores|qtpillo_worker|"
        r"qtpillo_simulador|psycopg|fastmcp)\b",
        re.M,
    )
    for path in (ROOT / "services/sim-externo/src").rglob("*.py"):
        contenido = path.read_text(encoding="utf-8")
        if externo_prohibidos.search(contenido):
            errors.append(f"{path.relative_to(ROOT)}: external simulator imports QTPillo internals, SQL or the server SDK")
        if "service_role" in contenido:
            errors.append(f"{path.relative_to(ROOT)}: external simulator mentions service_role")
    for error in errors:
        print(error, file=sys.stderr)
    if errors:
        return 1
    print(
        f"Base: {len(docs)} documents, {len(migrations)} migrations; TOML, links and package boundaries OK; "
        f"legacy Pillow baseline={baseline['worker_legacy_pillow_failures']} failures (outside CA6 gate); "
        "DB harness status=NOT RUN unless an environment provides it"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
