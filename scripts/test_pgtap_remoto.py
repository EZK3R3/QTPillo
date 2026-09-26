"""Pruebas unitarias del gate remoto sin conectar a Supabase."""

from __future__ import annotations

import os
import shutil
import stat
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "pgtap_remoto.sh"
MAIN_REF = "tbfavkyhghnxzjtbtedt"
PREVIEW_REF = "aaaaaaaaaaaaaaaaaaaa"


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


def _env_dir(tmp_path: Path, *, ref: str = MAIN_REF, refs: str = MAIN_REF, url: str | None = None) -> Path:
    env_dir = tmp_path / "QTPillo-env"
    env_dir.mkdir(parents=True)
    if url is None:
        url = f"postgresql://postgres:{'marker-not-a-secret'}@db.{ref}.supabase.co/postgres?sslmode=require"
    (env_dir / ".env.supabase-deploy.local").write_text(
        f"SUPABASE_POOL={url}\nSUPABASE_PROJECT_REF={ref}\n"
        f"QTPILLO_SUPABASE_REFS_PERMITIDOS={refs}\n",
        encoding="utf-8",
    )
    return env_dir


def _fake_psql(tmp_path: Path) -> Path:
    bindir = tmp_path / "bin"
    bindir.mkdir(parents=True)
    fake = bindir / "psql"
    fake.write_text(
        "#!/bin/sh\n"
        "if [ -n \"${FAKE_PSQL_CAPTURE:-}\" ]; then\n"
        "  { printf 'PGSSLMODE=%s\\n' \"${PGSSLMODE:-}\"; "
        "printf 'PGSSLROOTCERT=%s\\n' \"${PGSSLROOTCERT:-}\"; } > \"$FAKE_PSQL_CAPTURE\"\n"
        "fi\n"
        "sql=''\n"
        "previous=''\n"
        "for argument in \"$@\"; do\n"
        "  if [ \"$previous\" = '-f' ]; then sql=\"$argument\"; fi\n"
        "  previous=\"$argument\"\n"
        "done\n"
        "if [ -n \"$sql\" ]; then\n"
        "  if [ -n \"${FAKE_PSQL_SQL_CAPTURE:-}\" ]; then cp \"$sql\" \"$FAKE_PSQL_SQL_CAPTURE\"; fi\n"
        "  printf '1..1\\nok 1\\n'\n"
        "  exit 0\n"
        "fi\n"
        "cat >/dev/null\n"
        "printf '%s\\n' \"${FAKE_PSQL_ROW:-}\"\n",
        encoding="utf-8",
    )
    fake.chmod(fake.stat().st_mode | stat.S_IXUSR)
    return bindir


def _run(
    tmp_path: Path,
    *args: str,
    row: str = "ok|fail|17.6|ok|ok|ok|ok|ok",
    env_dir: Path | None = None,
) -> subprocess.CompletedProcess[str]:
    if env_dir is None:
        env_dir = _env_dir(tmp_path)
    bindir = _fake_psql(tmp_path)
    env = os.environ.copy()
    env.update(
        {
            "PATH": f"{bindir}{os.pathsep}{env['PATH']}",
            "QTPILLO_ENV_DIR": str(env_dir),
            "FAKE_PSQL_ROW": row,
        }
    )
    return subprocess.run(
        [_bash(), str(SCRIPT), *args],
        cwd=ROOT,
        env=env,
        text=True,
        capture_output=True,
        check=False,
    )


def test_pooler_and_pg_stat_ssl_are_separate_from_client_tls(tmp_path: Path) -> None:
    result = _run(
        tmp_path,
        "--preflight",
        "--gate",
        "database",
        # backend_tls=fail simulates pg_stat_ssl=false behind a pooler.
        row="ok|fail|17.6|ok|missing|ok|ok|fail",
    )
    assert result.returncode == 0, result.stderr
    assert "tls_transport=ok" in result.stdout
    assert "ssl_enforcement=ok" in result.stdout
    assert "backend_tls=fail" in result.stdout
    assert "readiness_ca5=fail" in result.stdout


def test_verify_full_preserves_sslrootcert_without_exposing_it(tmp_path: Path) -> None:
    rootcert = "/private/test-ca.crt"
    env_dir = _env_dir(
        tmp_path,
        url=(
            f"postgresql://postgres:marker-not-a-secret@db.{MAIN_REF}.supabase.co/postgres"
            f"?sslmode=verify-full&sslrootcert=%2Fprivate%2Ftest-ca.crt"
        ),
    )
    capture = tmp_path / "psql-env"
    os.environ["FAKE_PSQL_CAPTURE"] = str(capture)
    try:
        result = _run(tmp_path, "--preflight", "--gate", "database", env_dir=env_dir)
    finally:
        os.environ.pop("FAKE_PSQL_CAPTURE", None)
    assert result.returncode == 0, result.stderr
    assert "tls_identity=verified" in result.stdout
    assert "marker-not-a-secret" not in result.stdout + result.stderr
    assert rootcert not in result.stdout + result.stderr
    assert "PGSSLMODE=verify-full" in capture.read_text(encoding="utf-8")
    assert f"PGSSLROOTCERT={rootcert}" in capture.read_text(encoding="utf-8")


def test_allowlist_accepts_preview_ref_but_not_arbitrary_ref(tmp_path: Path) -> None:
    env_dir = _env_dir(
        tmp_path,
        ref=PREVIEW_REF,
        refs=f"{MAIN_REF},{PREVIEW_REF}",
        url=f"postgresql://postgres.{PREVIEW_REF}:marker@db.{PREVIEW_REF}.supabase.co/postgres?sslmode=require",
    )
    accepted = _run(tmp_path, "--comprobar", env_dir=env_dir)
    assert accepted.returncode == 0, accepted.stderr

    arbitrary = _env_dir(
        tmp_path / "arbitrary",
        ref="bbbbbbbbbbbbbbbbbbbb",
        refs=f"{MAIN_REF},{PREVIEW_REF}",
        url="postgresql://postgres.bbbbbbbbbbbbbbbbbbbb:marker@db.bbbbbbbbbbbbbbbbbbbb.supabase.co/postgres?sslmode=require",
    )
    rejected = _run(tmp_path / "arbitrary-run", "--comprobar", env_dir=arbitrary)
    assert rejected.returncode == 2
    assert "marker" not in rejected.stdout + rejected.stderr


def test_pgtap_gate_does_not_require_local_snapshot(tmp_path: Path) -> None:
    result = _run(
        tmp_path,
        "--preflight",
        "--gate",
        "pgtap",
        row="ok|fail|17.6|ok|ok|ok|ok|fail",
    )
    assert result.returncode == 0, result.stderr
    assert "pgtap=ok" in result.stdout
    assert "snapshot_dinov2=not_required" in result.stdout
    assert "smoke_dinov2=not_required" in result.stdout


def test_activation_gate_requires_readiness_snapshot_and_smoke(tmp_path: Path) -> None:
    result = _run(
        tmp_path,
        "--preflight",
        "--gate",
        "activation",
        row="ok|ok|17.6|ok|ok|ok|ok|ok",
    )
    assert result.returncode == 1
    assert "snapshot_dinov2=missing" in result.stdout
    assert "smoke_dinov2=not_run" in result.stdout


def test_isolated_transactional_mode_is_explicit_and_not_production(tmp_path: Path) -> None:
    result = _run(tmp_path, "--pgtap-mode", "isolated-transactional", "--comprobar")
    assert result.returncode == 2
    assert "QTPILLO_PGTAP_ALLOW_INSTALL=1" in result.stderr


def test_pgtap_mode_controls_extension_installation(tmp_path: Path) -> None:
    test_sql = tmp_path / "test.sql"
    test_sql.write_text("begin;\nselect 1;\nrollback;\n", encoding="utf-8")
    capture = tmp_path / "prepared.sql"
    os.environ["FAKE_PSQL_SQL_CAPTURE"] = str(capture)
    try:
        strict = _run(tmp_path, str(test_sql), row="ok|fail|17.6|ok|ok|ok|ok|fail")
    finally:
        os.environ.pop("FAKE_PSQL_SQL_CAPTURE", None)
    assert strict.returncode == 0, strict.stderr
    assert "create extension" not in capture.read_text(encoding="utf-8")

    os.environ["FAKE_PSQL_SQL_CAPTURE"] = str(capture)
    os.environ["QTPILLO_PGTAP_ALLOW_INSTALL"] = "1"
    os.environ["QTPILLO_ENTORNO"] = "preview"
    try:
        isolated = _run(
            tmp_path / "isolated",
            "--pgtap-mode",
            "isolated-transactional",
            str(test_sql),
            row="ok|fail|17.6|ok|missing|ok|ok|fail",
        )
    finally:
        os.environ.pop("FAKE_PSQL_SQL_CAPTURE", None)
        os.environ.pop("QTPILLO_PGTAP_ALLOW_INSTALL", None)
        os.environ.pop("QTPILLO_ENTORNO", None)
    assert isolated.returncode == 0, isolated.stderr
    assert "create extension if not exists pgtap" in capture.read_text(encoding="utf-8")
