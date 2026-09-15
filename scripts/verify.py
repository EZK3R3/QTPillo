"""One explicit gate for the implemented foundation, not application scaffolding."""
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
CHECKS = (
    ["scripts/verificar_base.py"],
    ["packages/contracts/check_contracts.py", "--check"],
    ["-m", "pytest", "packages/contracts/test_contracts.py", "packages/contracts/test_neurocnt_contracts.py",
     "packages/contracts/test_backoffice_contracts.py", "packages/contracts/test_pg_jsonschema_contracts.py", "-q"],
    ["-m", "unittest", "discover", "-s", "infra/pg-harness", "-p", "test_*.py"],
)

for check in CHECKS:
    result = subprocess.run([sys.executable, *check], cwd=ROOT)
    if result.returncode:
        sys.exit(result.returncode)
print("Foundation checks passed. Run the database gate and the web gates (pnpm --filter web lint|check|test|build) separately.")
