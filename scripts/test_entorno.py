"""Pruebas de scripts/entorno.sh: cargador único de la configuración local.

Cubren: resolución del directorio, perfiles, derivados del worker, prioridad del proceso, formato
de los archivos (CRLF, comillas, `export`, comentarios), que nunca se ejecuta el contenido, que
`--comprobar` jamás imprime valores, que el perfil auth toma del despliegue solo el ref y el token y que
el worker toma de la configuración de Cloudflare solo R2 y la sal, nunca el token de cuenta.
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "entorno.sh"
_MARCA = "marker-not-a-secret-7f3a"


def _bash() -> str:
    """Git Bash en Windows (CreateProcess busca System32 antes que PATH y hallaría el bash de WSL)."""
    if os.name != "nt":
        return "bash"
    sin_system32 = os.pathsep.join(
        p for p in os.environ.get("PATH", "").split(os.pathsep) if "system32" not in p.lower()
    )
    candidatos = [shutil.which("bash", path=sin_system32)]
    git = shutil.which("git")
    if git:
        candidatos.append(str(Path(git).resolve().parents[1] / "bin" / "bash.exe"))
    candidatos.append(r"C:\Program Files\Git\bin\bash.exe")
    for candidato in candidatos:
        if candidato and Path(candidato).exists():
            return candidato
    return "bash"


def _escribir(directorio: Path, nombre: str, contenido: str, crlf: bool = False) -> None:
    datos = contenido.replace("\n", "\r\n") if crlf else contenido
    (directorio / nombre).write_bytes(datos.encode("utf-8"))


def _entorno_limpio(env_dir: Path, **extra: str) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items()
           if not k.startswith(("SUPABASE_", "QTPILLO_", "E2E_", "NEUROCNT_", "WORKER_", "DINOV2_",
                                "INNTI_", "OPENCODE_", "OTS_", "MODELOS_", "NEURALMASK_", "CATNET_",
                                "EGOBLUR_", "SMTP_", "CLOUDFLARE_", "R2_", "NO_DEFINIDA"))}
    env["QTPILLO_ENV_DIR"] = str(env_dir)
    env["HOME"] = str(env_dir / "home")
    env.update(extra)
    return env


def _cargar(env_dir: Path, perfil: str, **extra: str) -> tuple[int, dict[str, str], str]:
    """Carga el perfil con `source` y devuelve el entorno resultante (solo para aserciones)."""
    guion = f'source "{SCRIPT.as_posix()}" {perfil}; rc=$?; echo "__RC__=$rc"; env'
    resultado = subprocess.run([_bash(), "-c", guion], cwd=ROOT, env=_entorno_limpio(env_dir, **extra),
                               text=True, capture_output=True, check=False)
    variables: dict[str, str] = {}
    rc = -1
    for linea in resultado.stdout.splitlines():
        if linea.startswith("__RC__="):
            rc = int(linea.split("=", 1)[1])
        elif "=" in linea:
            clave, valor = linea.split("=", 1)
            variables[clave] = valor
    return rc, variables, resultado.stderr


def _comprobar(env_dir: Path, perfil: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run([_bash(), str(SCRIPT), "--comprobar", perfil], cwd=ROOT,
                          env=_entorno_limpio(env_dir), text=True, capture_output=True, check=False)


def _runtime(env_dir: Path, crlf: bool = False) -> None:
    _escribir(env_dir, ".env.supabase-runtime.local",
              "# comentario\n"
              "SUPABASE_URL=https://abc.supabase.co\n"
              f"export SUPABASE_SERVICE_ROLE_KEY=\"{_MARCA}-servicio\"\n"
              f"SUPABASE_DB_URL='postgresql://qtpillo_worker.abc:{_MARCA}@db.example.com:5432/postgres'\n"
              f"SUPABASE_ANON_KEY={_MARCA}-anon\n"
              "SUPABASE_PROJECT_REF=abc\n",
              crlf=crlf)


def test_worker_deriva_conexion_y_valores_por_defecto(tmp_path: Path) -> None:
    _runtime(tmp_path)
    _escribir(tmp_path, ".env.remota.local", f"INNTI_DEV_API_KEY={_MARCA}-innti\nOPENCODE_GO_API_KEY=\n")
    rc, env, stderr = _cargar(tmp_path, "worker")
    assert rc == 0, stderr
    assert env["QTPILLO_DATABASE_URL"] == env["SUPABASE_DB_URL"]
    assert env["SUPABASE_SERVICE_ROLE_KEY"] == f"{_MARCA}-servicio"
    assert env["INNTI_DEV_API_KEY"] == f"{_MARCA}-innti"
    assert "OPENCODE_GO_API_KEY" not in env  # vacía: no se exporta
    assert env["QTPILLO_WORKER_ID"].startswith("worker-local-")
    assert env["QTPILLO_ENTORNO"] == "desarrollo"
    assert env["DINOV2_MODELO_DIR"].endswith("/.qtpillo/modelos/dinov2-base")
    assert env["EGOBLUR_RUNTIME_DIR"].endswith("services/worker/runtime-egoblur")


def test_archivo_del_worker_y_el_proceso_tienen_prioridad(tmp_path: Path) -> None:
    _runtime(tmp_path)
    _escribir(tmp_path, ".env.worker.local", "QTPILLO_WORKER_ID=worker-propio\nQTPILLO_ENTORNO=produccion\n")
    rc, env, _ = _cargar(tmp_path, "worker", SUPABASE_URL="https://proceso.supabase.co",
                         QTPILLO_DATABASE_URL="postgresql://explicita")
    assert rc == 0
    assert env["SUPABASE_URL"] == "https://proceso.supabase.co"
    assert env["QTPILLO_DATABASE_URL"] == "postgresql://explicita"
    assert env["QTPILLO_WORKER_ID"] == "worker-propio"
    assert env["QTPILLO_ENTORNO"] == "produccion"


def test_formato_crlf_comillas_y_export(tmp_path: Path) -> None:
    _runtime(tmp_path, crlf=True)
    rc, env, stderr = _cargar(tmp_path, "worker")
    assert rc == 0, stderr
    assert env["SUPABASE_URL"] == "https://abc.supabase.co"
    assert "\r" not in env["SUPABASE_DB_URL"]
    assert env["SUPABASE_DB_URL"].startswith("postgresql://qtpillo_worker.abc:")


def test_nunca_ejecuta_el_contenido(tmp_path: Path) -> None:
    testigo = tmp_path / "ejecutado"
    _runtime(tmp_path)
    _escribir(tmp_path, ".env.worker.local",
              f"QTPILLO_WORKER_ID=$(touch '{testigo.as_posix()}')\n`touch '{testigo.as_posix()}'`=x\n")
    rc, env, _ = _cargar(tmp_path, "worker")
    assert rc == 0
    assert not testigo.exists()
    assert env["QTPILLO_WORKER_ID"].startswith("$(touch")


def test_sustituye_llaves_sin_ejecutar(tmp_path: Path) -> None:
    testigo = tmp_path / "ejecutado"
    _runtime(tmp_path)
    _escribir(tmp_path, ".env.worker.local",
              "MODELOS_DIR=/opt/modelos\n"
              "NEURALMASK_EGOBLUR_ROSTRO_JIT=${MODELOS_DIR}/rostro.jit\n"
              "NEURALMASK_EGOBLUR_PLACA_JIT='${MODELOS_DIR}/placa.jit'\n"
              "CATNET_PESOS=${NO_DEFINIDA}/cat.pth\n"
              f"CATNET_MANIFIESTO=${{MODELOS_DIR}}$(touch '{testigo.as_posix()}')\n")
    rc, env, stderr = _cargar(tmp_path, "worker")
    assert rc == 0, stderr
    assert env["NEURALMASK_EGOBLUR_ROSTRO_JIT"] == "/opt/modelos/rostro.jit"
    assert env["NEURALMASK_EGOBLUR_PLACA_JIT"] == "${MODELOS_DIR}/placa.jit"  # comillas simples: literal
    assert env["CATNET_PESOS"] == "${NO_DEFINIDA}/cat.pth"  # sin definir: literal
    assert env["CATNET_MANIFIESTO"].startswith("/opt/modelos$(touch")
    assert not testigo.exists()
    rc, env, _ = _cargar(tmp_path, "worker", MODELOS_DIR="/proceso")
    assert rc == 0
    assert env["NEURALMASK_EGOBLUR_ROSTRO_JIT"] == "/proceso/rostro.jit"


def test_comprobar_no_imprime_valores_y_senala_lo_que_falta(tmp_path: Path) -> None:
    _runtime(tmp_path)
    resultado = _comprobar(tmp_path, "api")
    salida = resultado.stdout + resultado.stderr
    assert _MARCA not in salida
    assert resultado.returncode == 1
    assert "falta" in salida and "QTPILLO_API_RECIBO_CLAVE" in salida
    assert "SUPABASE_API_DB_URL" in salida


def test_perfil_completo_y_derivado_de_refs(tmp_path: Path) -> None:
    _runtime(tmp_path)
    _escribir(tmp_path, ".env.supabase-runtime.local",
              (tmp_path / ".env.supabase-runtime.local").read_text(encoding="utf-8")
              + f"SUPABASE_API_DB_URL=postgresql://qtpillo_api.abc:{_MARCA}@db.example.com:5432/postgres\n")
    _escribir(tmp_path, ".env.api.local", f"QTPILLO_API_RECIBO_CLAVE={_MARCA}-recibo\n")
    rc, env, stderr = _cargar(tmp_path, "api")
    assert rc == 0, stderr
    assert env["QTPILLO_SUPABASE_REFS_PERMITIDOS"] == "abc"
    resultado = _comprobar(tmp_path, "api")
    assert resultado.returncode == 0
    assert _MARCA not in resultado.stdout + resultado.stderr


def test_worktree_usa_la_configuracion_del_arbol_principal(tmp_path: Path) -> None:
    principal, arbol = tmp_path / "principal", tmp_path / "arbol"
    (principal / "scripts").mkdir(parents=True)
    (principal / "scripts" / "entorno.sh").write_bytes(SCRIPT.read_bytes())
    git = ["git", "-c", "user.name=prueba", "-c", "user.email=prueba@example.com",
           "-c", "core.autocrlf=false"]
    for orden in (["init", "-q"], ["add", "scripts/entorno.sh"], ["commit", "-qm", "base"],
                  ["worktree", "add", "-q", str(arbol)]):
        subprocess.run([*git, *orden], cwd=principal, check=True, capture_output=True)
    _runtime(principal)
    env = _entorno_limpio(tmp_path)
    del env["QTPILLO_ENV_DIR"]
    # Git Bash imprime rutas POSIX (/tmp/…): se comprueba desde bash que el directorio resuelto
    # es el del árbol principal y que contiene la configuración.
    guion = (f'dir="$(bash "{(arbol / "scripts" / "entorno.sh").as_posix()}" --dir)" '
             '&& test -f "$dir/.env.supabase-runtime.local" && basename "$dir"')
    resultado = subprocess.run([_bash(), "-c", guion], cwd=arbol, env=env, text=True,
                               capture_output=True, check=False)
    assert resultado.returncode == 0, resultado.stderr
    assert resultado.stdout.strip() == "principal"


def test_perfil_desconocido_y_directorio(tmp_path: Path) -> None:
    rc, _, stderr = _cargar(tmp_path, "inexistente")
    assert rc == 2 and "perfil desconocido" in stderr
    resultado = subprocess.run([_bash(), str(SCRIPT), "--dir"], cwd=ROOT, env=_entorno_limpio(tmp_path),
                               text=True, capture_output=True, check=False)
    assert resultado.returncode == 0
    assert Path(resultado.stdout.strip()).resolve() == tmp_path.resolve()


def test_api_toma_de_remota_solo_la_clave_del_asistente(tmp_path: Path) -> None:
    _runtime(tmp_path)
    _escribir(tmp_path, ".env.supabase-runtime.local",
              (tmp_path / ".env.supabase-runtime.local").read_text(encoding="utf-8")
              + f"SUPABASE_API_DB_URL=postgresql://qtpillo_api.abc:{_MARCA}@db.example.com:5432/postgres\n")
    _escribir(tmp_path, ".env.api.local", f"QTPILLO_API_RECIBO_CLAVE={_MARCA}-recibo\nQTPILLO_ASISTENTE_HABILITADO=1\n")
    _escribir(tmp_path, ".env.remota.local",
              f"INNTI_DEV_API_KEY={_MARCA}-innti\nOPENCODE_GO_API_KEY={_MARCA}-opencode\n"
              f"NEURALMASK_PLATE_RECOGNIZER_TOKEN={_MARCA}-placas\n", crlf=True)
    rc, env, stderr = _cargar(tmp_path, "api")
    assert rc == 0, stderr
    assert env["INNTI_DEV_API_KEY"] == f"{_MARCA}-innti" and env["QTPILLO_ASISTENTE_HABILITADO"] == "1"
    assert "OPENCODE_GO_API_KEY" not in env and "NEURALMASK_PLATE_RECOGNIZER_TOKEN" not in env
    _, worker, _ = _cargar(tmp_path, "worker")
    assert worker["OPENCODE_GO_API_KEY"] == f"{_MARCA}-opencode"
    resultado = _comprobar(tmp_path, "api")
    salida = resultado.stdout + resultado.stderr
    assert resultado.returncode == 0 and _MARCA not in salida
    assert ".env.remota.local (solo INNTI_DEV_API_KEY)" in salida and "INNTI_DEV_API_KEY" in salida


def _despliegue_y_smtp(env_dir: Path, *, con_clave: bool = True) -> None:
    _escribir(env_dir, ".env.supabase-deploy.local",
              "SUPABASE_PROJECT_REF=tbfavkyhghnxzjtbtedt\n"
              f"SUPABASE_ACCESS_TOKEN={_MARCA}-token\n"
              f"SUPABASE_DB_PASSWORD={_MARCA}-db\n"
              f"SUPABASE_POOL=postgresql://postgres.tbfavkyhghnxzjtbtedt:{_MARCA}@pooler.example.com:5432/postgres\n")
    _escribir(env_dir, ".env.smtp.local",
              "SMTP_HOST=smtp.resend.com\nSMTP_PORT=465\nSMTP_USER=resend\n"
              + (f"SMTP_PASS={_MARCA}-smtp\n" if con_clave else "")
              + "SMTP_REMITENTE=no-reply@qtpillo.com\nSMTP_NOMBRE=QTPillo\n", crlf=True)


def test_auth_carga_smtp_y_del_despliegue_solo_ref_y_token(tmp_path: Path) -> None:
    _despliegue_y_smtp(tmp_path)
    rc, env, stderr = _cargar(tmp_path, "auth")
    assert rc == 0, stderr
    assert env["SMTP_PASS"] == f"{_MARCA}-smtp" and env["SMTP_PORT"] == "465" and env["SMTP_NOMBRE"] == "QTPillo"
    assert env["SUPABASE_ACCESS_TOKEN"] == f"{_MARCA}-token" and env["SUPABASE_PROJECT_REF"] == "tbfavkyhghnxzjtbtedt"
    assert "SUPABASE_DB_PASSWORD" not in env and "SUPABASE_POOL" not in env
    # La guarda de ref de configurar_auth.py no se debilita: el perfil no deduce la lista de refs permitidos.
    assert "QTPILLO_SUPABASE_REFS_PERMITIDOS" not in env
    resultado = _comprobar(tmp_path, "auth")
    salida = resultado.stdout + resultado.stderr
    assert resultado.returncode == 0 and _MARCA not in salida
    assert ".env.smtp.local" in salida
    assert ".env.supabase-deploy.local (solo SUPABASE_PROJECT_REF,SUPABASE_ACCESS_TOKEN)" in salida


def test_auth_incompleto_nombra_lo_que_falta_sin_valores(tmp_path: Path) -> None:
    _despliegue_y_smtp(tmp_path, con_clave=False)
    rc, _, stderr = _cargar(tmp_path, "auth")
    assert rc == 1 and "SMTP_PASS" in stderr and _MARCA not in stderr
    resultado = _comprobar(tmp_path, "auth")
    salida = resultado.stdout + resultado.stderr
    assert resultado.returncode == 1 and _MARCA not in salida
    assert re.search(r"falta\s+SMTP_PASS", salida)
    (tmp_path / ".env.smtp.local").unlink()
    assert ".env.smtp.local (no existe)" in _comprobar(tmp_path, "auth").stdout


def test_api_sin_archivo_remoto_sigue_completa(tmp_path: Path) -> None:
    _runtime(tmp_path)
    _escribir(tmp_path, ".env.supabase-runtime.local",
              (tmp_path / ".env.supabase-runtime.local").read_text(encoding="utf-8")
              + f"SUPABASE_API_DB_URL=postgresql://qtpillo_api.abc:{_MARCA}@db.example.com:5432/postgres\n")
    _escribir(tmp_path, ".env.api.local", f"QTPILLO_API_RECIBO_CLAVE={_MARCA}-recibo\n")
    rc, env, stderr = _cargar(tmp_path, "api")
    assert rc == 0, stderr
    assert "INNTI_DEV_API_KEY" not in env
    assert "(no existe; solo INNTI_DEV_API_KEY)" in _comprobar(tmp_path, "api").stdout



def _cloudflare(env_dir: Path, *, con_token: bool = True) -> None:
    _escribir(env_dir, ".env.cloudflare.local",
              (f"CLOUDFLARE_API_TOKEN={_MARCA}-cuenta\n" if con_token else "")
              + "CLOUDFLARE_ACCOUNT_ID=d5f83dc75ccae7b62e94b7f9311641fe\n"
              "R2_BUCKET=qtpillo-dataset\nR2_LOCATION_HINT=enam\n"
              f"R2_ACCESS_KEY_ID={_MARCA}-id\nR2_SECRET_ACCESS_KEY={_MARCA}-objetos\n"
              f"QTPILLO_DATASET_SAL={_MARCA}-sal-de-al-menos-treinta-y-dos-bytes\n", crlf=True)


def test_cloudflare_carga_token_de_cuenta_bucket_y_token_de_objetos(tmp_path: Path) -> None:
    _cloudflare(tmp_path)
    rc, env, stderr = _cargar(tmp_path, "cloudflare")
    assert rc == 0, stderr
    assert env["CLOUDFLARE_API_TOKEN"] == f"{_MARCA}-cuenta" and env["R2_BUCKET"] == "qtpillo-dataset"
    assert env["R2_SECRET_ACCESS_KEY"] == f"{_MARCA}-objetos" and env["R2_LOCATION_HINT"] == "enam"
    assert "SUPABASE_SERVICE_ROLE_KEY" not in env and "SUPABASE_ACCESS_TOKEN" not in env
    resultado = _comprobar(tmp_path, "cloudflare")
    salida = resultado.stdout + resultado.stderr
    assert resultado.returncode == 0 and _MARCA not in salida and ".env.cloudflare.local" in salida


def test_cloudflare_incompleto_nombra_lo_que_falta_sin_valores(tmp_path: Path) -> None:
    _cloudflare(tmp_path, con_token=False)
    rc, _, stderr = _cargar(tmp_path, "cloudflare")
    assert rc == 1 and "CLOUDFLARE_API_TOKEN" in stderr and _MARCA not in stderr
    resultado = _comprobar(tmp_path, "cloudflare")
    assert resultado.returncode == 1 and re.search(r"falta\s+CLOUDFLARE_API_TOKEN", resultado.stdout)
    assert _MARCA not in resultado.stdout + resultado.stderr


def test_worker_toma_de_cloudflare_solo_r2_y_la_sal(tmp_path: Path) -> None:
    _runtime(tmp_path)
    _cloudflare(tmp_path)
    _escribir(tmp_path, ".env.worker.local", "QTPILLO_EXPORTACION_HABILITADA=1\n")
    rc, env, stderr = _cargar(tmp_path, "worker")
    assert rc == 0, stderr
    assert env["R2_ACCESS_KEY_ID"] == f"{_MARCA}-id" and env["R2_BUCKET"] == "qtpillo-dataset"
    assert env["CLOUDFLARE_ACCOUNT_ID"] == "d5f83dc75ccae7b62e94b7f9311641fe"
    assert env["QTPILLO_DATASET_SAL"].startswith(_MARCA) and env["QTPILLO_EXPORTACION_HABILITADA"] == "1"
    assert "CLOUDFLARE_API_TOKEN" not in env and "R2_LOCATION_HINT" not in env
    resultado = _comprobar(tmp_path, "worker")
    salida = resultado.stdout + resultado.stderr
    assert resultado.returncode == 0 and _MARCA not in salida
    assert (".env.cloudflare.local (solo CLOUDFLARE_ACCOUNT_ID,R2_BUCKET,R2_ACCESS_KEY_ID,R2_SECRET_ACCESS_KEY,"
            "QTPILLO_DATASET_SAL)") in salida
    assert re.search(r"ok\s+R2_SECRET_ACCESS_KEY", salida)


def test_worker_sin_cloudflare_sigue_completo(tmp_path: Path) -> None:
    _runtime(tmp_path)
    rc, env, stderr = _cargar(tmp_path, "worker")
    assert rc == 0, stderr
    assert "R2_BUCKET" not in env and "QTPILLO_DATASET_SAL" not in env
