"""Static checks for the shared foundation; no database or network required."""
from pathlib import Path
import re
import sys
import tomllib

ROOT = Path(__file__).resolve().parents[1]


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
    if len(set(names)) != len(names):
        errors.append("duplicate migration timestamp")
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
    for error in errors:
        print(error, file=sys.stderr)
    if errors:
        return 1
    print(f"Base: {len(docs)} documents, {len(migrations)} migrations; TOML, links and package boundaries OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
