"""Pruebas unitarias de las guardas de captura del snapshot, sin tocar ninguna base.

Verifican las garantías de la captura: el remoto es estrictamente read-only (nunca
recibe un `GRANT` y la consulta corre en una transacción de solo lectura), exige TLS,
la contraseña viaja solo en el entorno de psql (nunca como argumento, visible en
`ps`), la URL se resuelve por origen sin fallback ambiguo y el perfil es un
argumento (por defecto el vigente del destino). Usan un `psql` falso que registra
argumentos, entorno de conexión y el SQL ejecutado.
"""

from __future__ import annotations

import json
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
    """psql falso: argumentos en FAKE_PSQL_LOG, entorno PG* en FAKE_PSQL_ENV (JSON por línea), SQL en FAKE_PSQL_SQL."""
    bindir = tmp_path / "bin"
    bindir.mkdir(parents=True, exist_ok=True)
    fake = bindir / "psql"
    fake.write_text(
        "#!/bin/sh\n"
        "printf '%s\\n' \"$*\" >> \"${FAKE_PSQL_LOG:?}\"\n"
        "printf '{\"PGHOST\":\"%s\",\"PGPORT\":\"%s\",\"PGUSER\":\"%s\",\"PGPASSWORD\":\"%s\","
        "\"PGDATABASE\":\"%s\",\"PGSSLMODE\":\"%s\"}\\n' "
        "\"${PGHOST-}\" \"${PGPORT-}\" \"${PGUSER-}\" \"${PGPASSWORD-}\" \"${PGDATABASE-}\" "
        "\"${PGSSLMODE-}\" >> \"${FAKE_PSQL_ENV:?}\"\n"
        "anterior=''\n"
        "for argument in \"$@\"; do\n"
        "  if [ \"$anterior\" = '-f' ]; then\n"
        "    cat \"$argument\" >> \"${FAKE_PSQL_SQL:?}\"\n"
        "    printf '%s\\n' '{\"_meta\":{\"origen\":\"stub\"},\"perfil\":{},\"catalogo\":[]}'\n"
        "    exit 0\n"
        "  fi\n"
        "  anterior=\"$argument\"\n"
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


class _Corrida:
    def __init__(self, result: subprocess.CompletedProcess[str], tmp_path: Path) -> None:
        self.result = result
        self.returncode = result.returncode
        self.stderr = result.stderr
        self.stdout = result.stdout
        self._tmp = tmp_path

    def _leer(self, nombre: str) -> str:
        path = self._tmp / nombre
        return path.read_text(encoding="utf-8") if path.exists() else ""

    @property
    def args(self) -> str:
        return self._leer("psql.log")

    @property
    def entornos(self) -> list[dict[str, str]]:
        return [json.loads(linea) for linea in self._leer("psql.env").splitlines() if linea]

    @property
    def sql(self) -> str:
        return self._leer("psql.sql")


def _run(tmp_path: Path, *args: str) -> _Corrida:
    bindir = _fake_psql(tmp_path)
    env = os.environ.copy()
    for variable in ("PGHOST", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE", "PGSSLMODE"):
        env.pop(variable, None)
    env["PATH"] = f"{bindir}{os.pathsep}{env['PATH']}"
    env["FAKE_PSQL_LOG"] = str(tmp_path / "psql.log")
    env["FAKE_PSQL_ENV"] = str(tmp_path / "psql.env")
    env["FAKE_PSQL_SQL"] = str(tmp_path / "psql.sql")
    result = subprocess.run(
        [_bash(), str(SCRIPT), *args],
        cwd=ROOT,
        env=env,
        text=True,
        capture_output=True,
        check=False,
    )
    return _Corrida(result, tmp_path)


def _remoto(tmp_path: Path, url: str = _URL_REMOTA, *extra: str) -> _Corrida:
    env_file = _env_file(tmp_path, SUPABASE_DB_URL=url)
    return _run(
        tmp_path, "--env", str(env_file), "--salida", str(tmp_path / "perfil.json"),
        "--origen", "remoto", *extra,
    )


def test_origen_remoto_es_read_only_sin_grant(tmp_path: Path) -> None:
    corrida = _remoto(tmp_path)
    assert corrida.returncode == 0, corrida.stderr
    assert "grant" not in corrida.args.lower()
    assert "grant" not in corrida.sql.lower()
    assert "-f" in corrida.args
    assert (tmp_path / "perfil.json").is_file()


def test_consulta_corre_en_transaccion_de_solo_lectura(tmp_path: Path) -> None:
    corrida = _remoto(tmp_path)
    assert corrida.returncode == 0, corrida.stderr
    sql = corrida.sql.lower()
    sesion = sql.index("set session characteristics as transaction read only")
    transaccion = sql.index("begin transaction read only")
    consulta = sql.index("select jsonb_pretty")
    assert sesion < transaccion < consulta
    for escritura in ("insert ", "update ", "delete ", "truncate ", "create ", "alter ", "drop "):
        assert escritura not in sql


def test_contrasena_solo_en_el_entorno_nunca_en_argumentos(tmp_path: Path) -> None:
    corrida = _remoto(tmp_path)
    assert corrida.returncode == 0, corrida.stderr
    assert _MARCA not in corrida.args
    assert "postgresql://" not in corrida.args
    assert "-X" in corrida.args.split() and "-w" in corrida.args.split()
    [entorno] = corrida.entornos
    assert entorno["PGPASSWORD"] == _MARCA
    assert entorno["PGHOST"] == "db.remoto.example.com"
    assert entorno["PGPORT"] == "5432"
    assert entorno["PGUSER"] == "postgres"
    assert entorno["PGDATABASE"] == "postgres"


def test_contrasena_con_caracteres_codificados_se_decodifica(tmp_path: Path) -> None:
    url = "postgresql://postgres.ref:con%40arroba%2Fbarra@aws-0.pooler.supabase.com:6543/postgres"
    corrida = _remoto(tmp_path, url)
    assert corrida.returncode == 0, corrida.stderr
    [entorno] = corrida.entornos
    assert entorno["PGPASSWORD"] == "con@arroba/barra"
    assert entorno["PGUSER"] == "postgres.ref"
    assert entorno["PGPORT"] == "6543"


def test_remoto_sin_sslmode_exige_require(tmp_path: Path) -> None:
    corrida = _remoto(tmp_path)
    assert corrida.returncode == 0, corrida.stderr
    assert [e["PGSSLMODE"] for e in corrida.entornos] == ["require"]


def test_remoto_respeta_verify_full(tmp_path: Path) -> None:
    corrida = _remoto(tmp_path, _URL_REMOTA + "?sslmode=verify-full")
    assert corrida.returncode == 0, corrida.stderr
    assert [e["PGSSLMODE"] for e in corrida.entornos] == ["verify-full"]


def test_remoto_rechaza_tls_opcional_sin_tocar_la_base(tmp_path: Path) -> None:
    for modo in ("disable", "allow", "prefer"):
        caso = tmp_path / modo
        caso.mkdir()
        corrida = _remoto(caso, f"{_URL_REMOTA}?sslmode={modo}")
        assert corrida.returncode == 2, (modo, corrida.stderr)
        assert "TLS" in corrida.stderr
        assert corrida.args == ""
        assert _MARCA not in corrida.stdout + corrida.stderr


def test_perfil_por_defecto_es_el_vigente_del_destino(tmp_path: Path) -> None:
    corrida = _remoto(tmp_path)
    assert corrida.returncode == 0, corrida.stderr
    assert "clave=" in corrida.args
    assert "clave=perfil-" not in corrida.args
    assert "estado = 'vigente'" in corrida.sql
    assert "perfil-2026-09-v10" not in corrida.sql


def test_perfil_explicito_se_pasa_como_variable(tmp_path: Path) -> None:
    corrida = _remoto(tmp_path, _URL_REMOTA, "--perfil", "perfil-2026-09-v11")
    assert corrida.returncode == 0, corrida.stderr
    assert "clave=perfil-2026-09-v11" in corrida.args


def test_perfil_con_formato_invalido_rechaza(tmp_path: Path) -> None:
    corrida = _remoto(tmp_path, _URL_REMOTA, "--perfil", "x'; drop table y; --")
    assert corrida.returncode == 2
    assert "perfil-AAAA-MM-vN" in corrida.stderr
    assert corrida.args == ""


def test_origen_local_loopback_permite_bootstrap_de_rol(tmp_path: Path) -> None:
    env_file = _env_file(tmp_path, SUPABASE_LOCAL_DB_URL=_URL_LOCAL)
    salida = tmp_path / "perfil.json"
    corrida = _run(
        tmp_path, "--env", str(env_file), "--salida", str(salida),
        "--origen", "local",
    )
    assert corrida.returncode == 0, corrida.stderr
    assert "grant qtpillo_worker" in corrida.args.lower()
    assert _MARCA not in corrida.args
    # Supabase local no ofrece TLS: sin sslmode en la URL, psql usa su valor por defecto.
    assert {e["PGSSLMODE"] for e in corrida.entornos} == {""}
    assert salida.is_file()


def test_origen_local_no_loopback_rechaza_sin_tocar_la_base(tmp_path: Path) -> None:
    env_file = _env_file(tmp_path, SUPABASE_LOCAL_DB_URL=_URL_REMOTA)
    corrida = _run(
        tmp_path, "--env", str(env_file), "--salida", str(tmp_path / "p.json"),
        "--origen", "local",
    )
    assert corrida.returncode == 2
    assert "loopback" in corrida.stderr
    assert corrida.args == ""


def test_origen_local_sin_su_variable_rechaza(tmp_path: Path) -> None:
    env_file = _env_file(tmp_path, SUPABASE_DB_URL=_URL_REMOTA)
    corrida = _run(
        tmp_path, "--env", str(env_file), "--salida", str(tmp_path / "p.json"),
        "--origen", "local",
    )
    assert corrida.returncode == 2
    assert "SUPABASE_LOCAL_DB_URL" in corrida.stderr


def test_origen_remoto_sin_su_variable_rechaza(tmp_path: Path) -> None:
    env_file = _env_file(tmp_path, SUPABASE_LOCAL_DB_URL=_URL_LOCAL)
    corrida = _run(
        tmp_path, "--env", str(env_file), "--salida", str(tmp_path / "p.json"),
        "--origen", "remoto",
    )
    assert corrida.returncode == 2
    assert "SUPABASE_DB_URL" in corrida.stderr


def test_no_imprime_credenciales(tmp_path: Path) -> None:
    corrida = _remoto(tmp_path)
    assert corrida.returncode == 0, corrida.stderr
    assert _MARCA not in corrida.stdout + corrida.stderr


def test_argumento_sin_valor_rechaza(tmp_path: Path) -> None:
    corrida = _run(tmp_path, "--perfil")
    assert corrida.returncode == 2
    assert "falta el valor" in corrida.stderr
