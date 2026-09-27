"""One explicit gate for the implemented foundation, the API contract and the Python suites; not application scaffolding."""
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
PYTEST_SUITES = ["packages/dominio/tests", "packages/adaptadores/tests", "packages/clasificador/tests", "services/api/tests", "services/mcp/tests", "services/sim-externo/tests", "services/simulador/tests", "infra/supabase-remoto/tests"]
CHECKS = (
    ["scripts/verificar_base.py"],
    ["packages/contracts/check_contracts.py", "--check"],
    ["packages/contracts/contexto_geotemporal_contracts.py", "--check"],
    ["packages/contracts/scripts/generar_py.py", "--check"],
    ["packages/contracts/scripts/exportar_openapi.py", "--check"],
    ["packages/contracts/scripts/exportar_openapi.py", "--integracion", "--check"],
    ["-m", "pytest", "packages/contracts/test_contracts.py", "packages/contracts/test_neurocnt_contracts.py",
      "packages/contracts/test_backoffice_contracts.py", "packages/contracts/test_recaptura_contracts.py",
      "packages/contracts/test_ia_generada_contracts.py", "packages/contracts/test_splicing_contracts.py",
      "packages/contracts/test_pg_jsonschema_contracts.py", "packages/contracts/test_dataset_contracts.py",
      "packages/contracts/test_api_contracts.py", "packages/contracts/test_modelos_py.py",
      "packages/contracts/test_escenarios_integracion.py",
      "packages/contracts/test_contexto_geotemporal_contracts.py", "-q"],
    ["-m", "pytest", "--import-mode=prepend", "-m", "not integracion",
     "packages/pixelguard/tests/test_contexto_geotemporal.py",
     "services/worker/tests/test_contexto_solar.py",
      "services/worker/tests/test_contexto_proveedores.py",
      "services/worker/tests/test_contexto_orquestacion.py",
      "services/worker/tests/test_contexto_geotemporal_e2e.py",
      "services/worker/tests/test_contexto_geotemporal_live.py",
      "services/worker/tests/test_persistencia_sql.py",
      "services/worker/tests/test_frontera_pixelguard.py",
      "services/worker/tests/test_runtime.py", "-q"],
    ["-m", "pytest", "--import-mode=prepend",
     "packages/pixelguard/tests/test_recaptura_shadow.py",
     "services/worker/tests/test_recaptura_detector.py",
     "services/worker/tests/test_benchmark_recaptura.py",
     "services/worker/tests/test_carga_corpus.py",
     "services/worker/tests/test_carga_dataset.py",
     "services/worker/tests/test_dataset_incorporacion.py",
     "services/worker/tests/test_retiro_version.py",
      "-q"],
    ["-m", "pytest", "--import-mode=prepend", "-m", "not integracion",
     "services/worker/tests/test_ia_generada.py",
      "services/worker/tests/test_ia_generada_shadow_e2e.py",
      "services/worker/tests/test_benchmark_ia_generada.py",
      "services/worker/tests/test_neurocnt_vlm.py",
      "services/worker/tests/test_neurocnt_vlm_smoke.py",
      "services/worker/tests/test_consulta_normativa.py",
      "services/worker/tests/test_consulta_normativa_smoke.py",
      "services/worker/tests/test_neurocnt_evaluador.py",
      "services/worker/tests/test_neurocnt_evaluador_smoke.py",
      "services/worker/tests/test_neurocnt_operacion.py",
      "services/worker/tests/test_neurocnt_corrida_cli.py",
      "services/worker/tests/test_neurocnt_ejecucion_e2e.py",
      "services/worker/tests/test_neurocnt_e2e_cli.py",
       "-q"],
    ["-m", "pytest", "--import-mode=prepend", "-m", "not integracion",
     "packages/pixelguard/tests/test_splicing_shadow.py",
     "services/worker/tests/test_catnet_runtime_aislado.py",
     "services/worker/tests/test_catnet_runtime_docker.py",
     "services/worker/tests/test_catnet_productor.py",
     "services/worker/tests/test_catnet_atestacion.py",
     "services/worker/tests/test_catnet_smoke.py",
      "services/worker/tests/test_splicing_fixtures.py",
      "services/worker/tests/test_benchmark_splicing.py",
      "services/worker/tests/test_benchmark_splicing_ejecucion.py",
      "services/worker/tests/test_splicing_shadow_e2e.py",
       "-q"],
    ["-m", "pytest", "--import-mode=importlib", "-m", "not integracion", "-p", "no:cacheprovider",
     *[suite for suite in PYTEST_SUITES if (ROOT / suite).is_dir()], "-q"],
    ["-m", "pytest", "--import-mode=prepend", "-m", "not integracion", "-p", "no:cacheprovider",
     "packages/pixelguard/tests/test_outcome_incompleto_etapas.py",
     "services/worker/tests/test_composicion_corrida.py",
     "services/worker/tests/test_score_card_ia_generada.py",
     "services/worker/tests/test_contratos_perfil.py",
     "services/worker/tests/test_contratos_cli.py",
     "services/worker/tests/test_diagnostico_cierres.py",
     "services/worker/tests/test_pipeline_e2e_cli.py",
     "services/worker/tests/test_preflight_worker.py",
     "services/worker/tests/test_instalar_egoblur.py",
     "scripts/test_perfil_snapshot_remoto.py",
     "scripts/test_pgtap_remoto.py",
     "scripts/test_entorno.py",
     "-q"],
    ["-m", "unittest", "discover", "-s", "infra/pg-harness", "-p", "test_*.py"],
)

for check in CHECKS:
    result = subprocess.run([sys.executable, *check], cwd=ROOT)
    if result.returncode:
        sys.exit(result.returncode)
print("Foundation and CA7 shadow gates passed. Run the database gate (pnpm db:harness:test) and the web gates "
      "(pnpm --filter web lint|check|test|build|e2e:produccion) separately; the API integration test needs "
      "QTPILLO_API_TEST_INTEGRACION=1; packages/contracts/test_generar_py.py (about two minutes) runs with "
      "pytest packages/contracts.")
