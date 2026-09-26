"""Pruebas unitarias de las guardas de captura del snapshot, sin tocar ninguna base.

Verifican las dos garantías de la captura: que el remoto sea estrictamente
read-only (nunca recibe un `GRANT`) y que la URL se resuelva por origen sin
fallback ambiguo. Usan un `psql` falso que solo registra las invocaciones.
"""

from __future__ import annotations

import os
import shutil
import stat
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "perfil_snapshot_remoto.sh"

_MARCA = "marker-not-a-secret"
_URL_REMOTA = f"postgresql://postgres:{_MARCA}@db.remoto.example.com:5432/postgres"
_URL_LOCAL = f"postgresql://postgres:{_MARCA}@127.0.0.1:54322/postgres"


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


def _fake_psql(tmp_path: Path) -> Path:
    bindir = tmp_path / "bin"
    bindir.mkdir(parents=True, exist_ok=True)
    fake = bindir / "psql"
    fake.write_text(
        "#!/bin/sh\n"
        "printf '%s\\n' \"$*\" >> \"${FAKE_PSQL_LOG:?}\"\n"
        "for argument in \"$@\"; do\n"
        "  if [ \"$argument\" = '-f' ]; then\n"
        "    printf '%s\\n' '{\"_meta\":{\"origen\":\"stub\"},\"perfil\":{},\"catalogo\":[]}'\n"
        "    exit 0\n"
        "  fi\n"
        "done\n"
        "exit 0\n",
        encoding="utf-8",
    )
    fake.chmod(fake.stat().st_mode | stat.S_IXUSR)
    return bindir


def _env_file(tmp_path: Path, **variables: str) -> Path:
    path = tmp_path / "snapshot.env"
    path.write_text(
        "".join(f"{clave}={valor}\n" for clave, valor in variables.items()),
        encoding="utf-8",
    )
    return path


def _run(
    tmp_path: Path, *args: str,
) -> tuple[subprocess.CompletedProcess[str], Path]:
    bindir = _fake_psql(tmp_path)
    log = tmp_path / "psql.log"
    env = os.environ.copy()
    env["PATH"] = f"{bindir}{os.pathsep}{env['PATH']}"
    env["FAKE_PSQL_LOG"] = str(log)
    result = subprocess.run(
        [_bash(), str(SCRIPT), *args],
        cwd=ROOT,
        env=env,
        text=True,
        capture_output=True,
        check=False,
    )
    return result, log


def _log(log: Path) -> str:
    return log.read_text(encoding="utf-8") if log.exists() else ""


def test_origen_remoto_es_read_only_sin_grant(tmp_path: Path) -> None:
    env_file = _env_file(tmp_path, SUPABASE_DB_URL=_URL_REMOTA)
    salida = tmp_path / "perfil.json"
    result, log = _run(
        tmp_path, "--env", str(env_file), "--salida", str(salida),
        "--origen", "remoto",
    )
    assert result.returncode == 0, result.stderr
    assert "grant" not in _log(log).lower()
    assert "-f" in _log(log)
    assert salida.is_file()


def test_origen_local_loopback_permite_bootstrap_de_rol(tmp_path: Path) -> None:
    env_file = _env_file(tmp_path, SUPABASE_LOCAL_DB_URL=_URL_LOCAL)
    salida = tmp_path / "perfil.json"
    result, log = _run(
        tmp_path, "--env", str(env_file), "--salida", str(salida),
        "--origen", "local",
    )
    assert result.returncode == 0, result.stderr
    assert "grant qtpillo_worker" in _log(log).lower()
    assert salida.is_file()


def test_origen_local_no_loopback_rechaza_sin_tocar_la_base(tmp_path: Path) -> None:
    env_file = _env_file(tmp_path, SUPABASE_LOCAL_DB_URL=_URL_REMOTA)
    result, log = _run(
        tmp_path, "--env", str(env_file), "--salida", str(tmp_path / "p.json"),
        "--origen", "local",
    )
    assert result.returncode == 2
    assert "loopback" in result.stderr
    assert _log(log) == ""


def test_origen_local_sin_su_variable_rechaza(tmp_path: Path) -> None:
    env_file = _env_file(tmp_path, SUPABASE_DB_URL=_URL_REMOTA)
    result, _log_path = _run(
        tmp_path, "--env", str(env_file), "--salida", str(tmp_path / "p.json"),
        "--origen", "local",
    )
    assert result.returncode == 2
    assert "SUPABASE_LOCAL_DB_URL" in result.stderr


def test_origen_remoto_sin_su_variable_rechaza(tmp_path: Path) -> None:
    env_file = _env_file(tmp_path, SUPABASE_LOCAL_DB_URL=_URL_LOCAL)
    result, _log_path = _run(
        tmp_path, "--env", str(env_file), "--salida", str(tmp_path / "p.json"),
        "--origen", "remoto",
    )
    assert result.returncode == 2
    assert "SUPABASE_DB_URL" in result.stderr


def test_no_imprime_credenciales(tmp_path: Path) -> None:
    env_file = _env_file(tmp_path, SUPABASE_DB_URL=_URL_REMOTA)
    result, _log_path = _run(
        tmp_path, "--env", str(env_file), "--salida", str(tmp_path / "p.json"),
        "--origen", "remoto",
    )
    assert result.returncode == 0, result.stderr
    assert _MARCA not in result.stdout + result.stderr
