"""One explicit gate for the implemented foundation, the API contract and the Python suites; not application scaffolding.

Grupos (`--grupo`, por defecto `todo`): `base` son contratos, base de datos estática y las suites de Python sin el
worker, PixelGuard incluido; `worker` es la suite completa de services/worker, que carga torch y tarda del orden de
diez minutos, y la CI la corre en un job propio; `todo` corre los dos.
"""
import argparse
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
PYTEST_SUITES = ["packages/dominio/tests", "packages/adaptadores/tests", "packages/clasificador/tests", "services/api/tests", "services/mcp/tests", "services/sim-externo/tests", "services/simulador/tests", "infra/supabase-remoto/tests", "infra/cloudflare-r2/tests", "evaluacion/asistente"]
WORKER = (
    ["-m", "pytest", "--import-mode=prepend", "-m", "not integracion", "-p", "no:cacheprovider",
     "services/worker/tests", "-q"],
)
BASE = (
    ["scripts/verificar_base.py"],
    ["packages/contracts/check_contracts.py", "--check"],
    ["packages/contracts/contexto_geotemporal_contracts.py", "--check"],
    ["packages/contracts/retroalimentacion_contracts.py", "--check"],
    ["packages/contracts/neurocnt_v3_contracts.py", "--check"],
    ["packages/contracts/literales_expediente_contracts.py", "--check"],
    ["packages/contracts/scripts/generar_py.py", "--check"],
    ["packages/contracts/scripts/exportar_openapi.py", "--check"],
    ["packages/contracts/scripts/exportar_openapi.py", "--integracion", "--check"],
    ["-m", "pytest", "packages/contracts/test_contracts.py", "packages/contracts/test_neurocnt_contracts.py",
      "packages/contracts/test_neurocnt_relato_contracts.py",
      "packages/contracts/test_backoffice_contracts.py", "packages/contracts/test_recaptura_contracts.py",
      "packages/contracts/test_ia_generada_contracts.py", "packages/contracts/test_splicing_contracts.py",
      "packages/contracts/test_pg_jsonschema_contracts.py", "packages/contracts/test_dataset_contracts.py",
      "packages/contracts/test_api_contracts.py", "packages/contracts/test_modelos_py.py",
      "packages/contracts/test_escenarios_integracion.py",
      "packages/contracts/test_contexto_geotemporal_contracts.py",
      "packages/contracts/test_mapa_territorial_contracts.py",
      "packages/contracts/test_retroalimentacion_contracts.py",
      "packages/contracts/test_neurocnt_v3_contracts.py",
      "packages/contracts/test_retroalimentacion_esquemas.py",
      "packages/contracts/test_casos_parecidos_esquema.py",
      "packages/contracts/test_neurocnt_v3_esquemas.py",
      "packages/contracts/test_entrenamiento_esquemas.py",
      "packages/contracts/test_literales_expediente_esquemas.py",
      "packages/contracts/test_ficha_integrada_esquema.py", "-q"],
    ["-m", "pytest", "--import-mode=prepend", "-m", "not integracion", "-p", "no:cacheprovider",
     "packages/pixelguard/tests", "-q"],
    ["-m", "pytest", "--import-mode=importlib", "-m", "not integracion", "-p", "no:cacheprovider",
     *[suite for suite in PYTEST_SUITES if (ROOT / suite).is_dir()], "-q"],
    ["-m", "pytest", "--import-mode=prepend", "-m", "not integracion", "-p", "no:cacheprovider",
     "scripts/test_perfil_snapshot_remoto.py",
     "scripts/test_pgtap_remoto.py",
     "scripts/test_entorno.py",
     "-q"],
    ["-m", "unittest", "discover", "-s", "infra/pg-harness", "-p", "test_*.py"],
)

GRUPOS = {"base": BASE, "worker": WORKER, "todo": BASE + WORKER}
parser = argparse.ArgumentParser(description="Gate de verificación del monorepo.")
parser.add_argument("--grupo", choices=sorted(GRUPOS), default="todo")
grupo = parser.parse_args().grupo

for check in GRUPOS[grupo]:
    result = subprocess.run([sys.executable, *check], cwd=ROOT)
    if result.returncode:
        sys.exit(result.returncode)
if grupo == "worker":
    print("Worker suite passed.")
    sys.exit(0)
print("Foundation and CA7 shadow gates passed. Run the database gate (pnpm db:harness:test) and the web gates "
      "(pnpm --filter web lint|check|test|build|e2e:produccion) separately; the API integration test needs "
      "QTPILLO_API_TEST_INTEGRACION=1; packages/contracts/test_generar_py.py (about two minutes) runs with "
      "pytest packages/contracts.")
