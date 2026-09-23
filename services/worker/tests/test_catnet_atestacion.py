"""Tests de la atestación local ``atestar_catnet.py`` (CA cat-net-runtime, T3).

Sin Docker, sin red y sin pesos reales: artefactos sintéticos en ``tmp_path``
(pesos, copia del shim, checkout con los 5 archivos, tarball tarfile con los
sufijos esperados) y ``--freeze-json`` inyectado.
"""

from __future__ import annotations

import hashlib
import io
import json
import subprocess
import sys
import tarfile
from pathlib import Path

import pytest

RUNTIME_DIR = Path(__file__).resolve().parents[1] / "runtime-catnet"
SHIM_PATH = RUNTIME_DIR / "catnet_shim.py"
ATESTAR_PATH = Path(__file__).resolve().parents[1] / "scripts" / "atestar_catnet.py"
PROVISION_PATH = Path(__file__).resolve().parents[1] / "scripts" / "provisionar_catnet.py"

REVISION = "331b8059c3f55efec1d9075de79dd153413f2061"
SUFIJOS_CHECKOUT = (
    "Splicing/data/dataset_arbitrary.py",
    "experiments/CAT_full.yaml",
    "lib/config/__init__.py",
    "lib/models/__init__.py",
    "lib/utils/utils.py",
)
FREEZE_OK = {"python": "3.6.15", "torch": "1.1.0", "torchvision": "0.3.0", "cuda": False}


def _checkout(tmp_path: Path) -> Path:
    source = tmp_path / "CAT-Net"
    for sufijo in SUFIJOS_CHECKOUT:
        ruta = source / sufijo
        ruta.parent.mkdir(parents=True, exist_ok=True)
        ruta.write_text("# %s\n" % sufijo, encoding="utf-8")
    return source


def _tarball(tmp_path: Path, *, inseguro: bool = False, enlace: bool = False) -> Path:
    ruta = tmp_path / "CAT-Net.tar.gz"
    with tarfile.open(ruta, "w:gz") as archivo:
        prefijo = "CAT-Net-%s" % REVISION
        for sufijo in SUFIJOS_CHECKOUT:
            contenido = b"# codigo\n"
            info = tarfile.TarInfo("%s/%s" % (prefijo, sufijo))
            info.size = len(contenido)
            archivo.addfile(info, io.BytesIO(contenido))
        if inseguro:
            info = tarfile.TarInfo("../evil.py")
            info.size = 4
            archivo.addfile(info, io.BytesIO(b"evil"))
        if enlace:
            symlink = tarfile.TarInfo("lib/link.py")
            symlink.type = tarfile.SYMTYPE
            symlink.linkname = "../../afuera.py"
            archivo.addfile(symlink)
    return ruta


def _pesos(tmp_path: Path) -> Path:
    pesos = tmp_path / "CAT_full_v2.pth.tar"
    pesos.write_bytes(b"pesos-sinteticos-de-atestacion")
    return pesos


def _shim(tmp_path: Path) -> Path:
    shim = tmp_path / "catnet_shim.py"
    shim.write_bytes(SHIM_PATH.read_bytes())
    return shim


_RUNTIME_FALSO = """#!{python}
import json
import os
import pathlib
import sys

timeout_ms = (os.environ.get("CATNET_CHILD_TIMEOUT_MS") or "").strip()
if not timeout_ms:
    sys.stdout.write(json.dumps({{"ok": False, "codigo": "fallo_interno"}}, sort_keys=True) + "\\n")
    sys.exit(1)
payload = None
try:
    payload = json.loads(sys.stdin.buffer.read().decode("utf-8"))
except Exception:
    payload = None
if not isinstance(payload, dict):
    payload = {{}}
pesos = payload.get("pesos")
source_dir = payload.get("source_dir")
if (not isinstance(pesos, str) or not pesos.strip()
        or not isinstance(source_dir, str) or not source_dir.strip()):
    sys.stdout.write(json.dumps({{"ok": False, "codigo": "salida_invalida"}}, sort_keys=True) + "\\n")
    sys.exit(1)
base = pathlib.Path(__file__).resolve().parent
(base / "payload_recibido.json").write_text(json.dumps(payload), encoding="utf-8")
(base / "env_recibido.json").write_text(json.dumps(timeout_ms), encoding="utf-8")
sys.stdout.write(json.dumps({{"ok": True, "runtime_freeze": __FREEZE__}}, sort_keys=True) + "\\n")
sys.exit(0)
"""


def _runtime_falso(tmp_path: Path) -> Path:
    """Runtime de mentira que espeja al envoltorio: exige ``pesos``, ``source_dir``
    y ``CATNET_CHILD_TIMEOUT_MS`` (sin él devuelve ``fallo_interno``)."""
    rt = tmp_path / "rt"
    rt.mkdir(parents=True, exist_ok=True)
    (rt / "check.py").write_text("# check.py dummy\n", encoding="utf-8")
    ruta = rt / "runtime_falso"
    contenido = _RUNTIME_FALSO.format(python=sys.executable)
    ruta.write_text(contenido.replace("__FREEZE__", repr(FREEZE_OK)), encoding="utf-8")
    ruta.chmod(0o755)
    return ruta


def _ejecutar_atestar(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(ATESTAR_PATH), *args], capture_output=True, text=True,
    )


def _ejecutar_check_only(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(PROVISION_PATH), "--check-only", *args],
        capture_output=True, text=True,
    )


def _base(tmp_path: Path, source: Path, pesos: Path, shim: Path) -> list[str]:
    return [
        "--pesos", str(pesos), "--source-dir", str(source), "--shim", str(shim),
        "--manifiesto", str(tmp_path / "CATNET_MANIFIESTO.local.json"),
        "--runtime-dir", str(tmp_path / "rt"),
        "--runtime-python", str(tmp_path / "rt" / "python"),
        "--tarball-codigo", str(_tarball(tmp_path)),
        "--freeze-json", json.dumps(FREEZE_OK),
        "--aprobador", "responsable",
    ]


class TestAtestacion:
    def test_happy_mide_artefactos_y_habilita_check_only(self, tmp_path):
        source = _checkout(tmp_path)
        pesos = _pesos(tmp_path)
        shim = _shim(tmp_path)
        tarball = _tarball(tmp_path)
        manifiesto = tmp_path / "CATNET_MANIFIESTO.local.json"
        args = [
            "--pesos", str(pesos), "--source-dir", str(source), "--shim", str(shim),
            "--manifiesto", str(manifiesto), "--runtime-dir", str(tmp_path / "rt"),
            "--runtime-python", str(tmp_path / "rt" / "python"),
            "--tarball-codigo", str(tarball), "--freeze-json", json.dumps(FREEZE_OK),
            "--aprobador", "responsable",
        ]
        proc = _ejecutar_atestar(*args)
        assert proc.returncode == 0, proc.stderr
        assert "CAT-Net listo" in proc.stdout

        datos = json.loads(manifiesto.read_text(encoding="utf-8"))
        assert datos["estado"] == "APTO"
        assert datos["revision_codigo"] == REVISION
        assert datos["pesos_clave"] == "CAT_full_v2"
        assert datos["pesos_sha256"] == hashlib.sha256(pesos.read_bytes()).hexdigest()
        assert datos["pesos_tamano_bytes"] == len(pesos.read_bytes())
        assert datos["shim_sha256"] == hashlib.sha256(shim.read_bytes()).hexdigest()
        assert datos["codigo_sha256"] == hashlib.sha256(tarball.read_bytes()).hexdigest()
        assert datos["runtime_freeze"] == FREEZE_OK
        assert datos["aprobador"] == "responsable"

        from qtpillo_worker.adaptadores.inferencia.catnet import ManifiestoCATNet

        cargado = ManifiestoCATNet.cargar(str(manifiesto))
        assert cargado.pesos_sha256 == datos["pesos_sha256"]
        assert cargado.shim_sha256 == datos["shim_sha256"]
        assert cargado.runtime_freeze == FREEZE_OK

        marcador = json.loads((source / ".catnet_source.json").read_text(encoding="utf-8"))
        assert marcador["revision_codigo"] == REVISION
        assert marcador["codigo_sha256"] == datos["codigo_sha256"]

        check = _ejecutar_check_only(
            "--manifiesto", str(manifiesto), "--source-dir", str(source),
            "--pesos", str(pesos), "--shim", str(shim),
        )
        assert check.returncode == 0, check.stdout + check.stderr

    def test_freeze_sin_freeze_json_envia_payload_al_runtime(self, tmp_path):
        source = _checkout(tmp_path)
        pesos = _pesos(tmp_path)
        shim = _shim(tmp_path)
        manifiesto = tmp_path / "CATNET_MANIFIESTO.local.json"
        runtime_falso = _runtime_falso(tmp_path)
        args = [
            "--pesos", str(pesos), "--source-dir", str(source), "--shim", str(shim),
            "--manifiesto", str(manifiesto), "--runtime-dir", str(tmp_path / "rt"),
            "--runtime-python", str(runtime_falso),
            "--tarball-codigo", str(_tarball(tmp_path)),
            "--aprobador", "responsable",
        ]
        proc = _ejecutar_atestar(*args)
        assert proc.returncode == 0, proc.stderr

        datos = json.loads(manifiesto.read_text(encoding="utf-8"))
        assert datos["runtime_freeze"] == FREEZE_OK

        recibido = json.loads(
            (tmp_path / "rt" / "payload_recibido.json").read_text(encoding="utf-8"))
        assert recibido["pesos"] == str(pesos)
        assert recibido["source_dir"] == str(source)

    def test_freeze_sin_freeze_json_provee_timeout_al_envoltorio(self, tmp_path):
        source = _checkout(tmp_path)
        pesos = _pesos(tmp_path)
        shim = _shim(tmp_path)
        manifiesto = tmp_path / "CATNET_MANIFIESTO.local.json"
        runtime_falso = _runtime_falso(tmp_path)
        args = [
            "--pesos", str(pesos), "--source-dir", str(source), "--shim", str(shim),
            "--manifiesto", str(manifiesto), "--runtime-dir", str(tmp_path / "rt"),
            "--runtime-python", str(runtime_falso),
            "--tarball-codigo", str(_tarball(tmp_path)),
            "--aprobador", "responsable",
        ]
        proc = _ejecutar_atestar(*args)
        assert proc.returncode == 0, proc.stderr

        env_recibido = json.loads(
            (tmp_path / "rt" / "env_recibido.json").read_text(encoding="utf-8"))
        # (TIMEOUT_CHECK_S=120 - MARGEN_ENVOLTORIO_S=10) * 1000
        assert env_recibido == "110000"

    def test_checkout_incompleto_rechaza_sin_manifiesto(self, tmp_path):
        source = _checkout(tmp_path)
        (source / "lib" / "utils" / "utils.py").unlink()
        pesos = _pesos(tmp_path)
        shim = _shim(tmp_path)
        manifiesto = tmp_path / "CATNET_MANIFIESTO.local.json"
        proc = _ejecutar_atestar(*_base(tmp_path, source, pesos, shim))
        assert proc.returncode == 2
        assert not manifiesto.exists()

    def test_freeze_discordante_rechaza_sin_manifiesto(self, tmp_path):
        source = _checkout(tmp_path)
        pesos = _pesos(tmp_path)
        shim = _shim(tmp_path)
        manifiesto = tmp_path / "CATNET_MANIFIESTO.local.json"
        args = _base(tmp_path, source, pesos, shim)
        args[args.index("--freeze-json") + 1] = json.dumps({
            "python": "3.11.9", "torch": "2.8.0", "torchvision": "0.23.0", "cuda": False,
        })
        proc = _ejecutar_atestar(*args)
        assert proc.returncode == 2
        assert not manifiesto.exists()

    def test_reejecucion_sin_forzar_rechaza_y_con_forzar_respalda(self, tmp_path):
        source = _checkout(tmp_path)
        pesos = _pesos(tmp_path)
        shim = _shim(tmp_path)
        manifiesto = tmp_path / "CATNET_MANIFIESTO.local.json"
        args = _base(tmp_path, source, pesos, shim)
        assert _ejecutar_atestar(*args).returncode == 0
        primero = manifiesto.read_bytes()

        sin_forzar = _ejecutar_atestar(*args)
        assert sin_forzar.returncode == 2
        assert manifiesto.read_bytes() == primero

        con_forzar = _ejecutar_atestar(*args, "--forzar")
        assert con_forzar.returncode == 0, con_forzar.stderr
        respaldo = Path(str(manifiesto) + ".bak")
        assert respaldo.read_bytes() == primero

    def test_tarball_con_ruta_insegura_rechazado(self, tmp_path):
        source = _checkout(tmp_path)
        pesos = _pesos(tmp_path)
        shim = _shim(tmp_path)
        manifiesto = tmp_path / "CATNET_MANIFIESTO.local.json"
        args = _base(tmp_path, source, pesos, shim)
        args[args.index("--tarball-codigo") + 1] = str(_tarball(tmp_path, inseguro=True))
        proc = _ejecutar_atestar(*args)
        assert proc.returncode == 2
        assert not manifiesto.exists()

    def test_tarball_con_enlace_rechazado(self, tmp_path):
        source = _checkout(tmp_path)
        pesos = _pesos(tmp_path)
        shim = _shim(tmp_path)
        manifiesto = tmp_path / "CATNET_MANIFIESTO.local.json"
        args = _base(tmp_path, source, pesos, shim)
        args[args.index("--tarball-codigo") + 1] = str(_tarball(tmp_path, enlace=True))
        proc = _ejecutar_atestar(*args)
        assert proc.returncode == 2
        assert not manifiesto.exists()

    def test_tarball_sin_sufijos_esperados_rechazado(self, tmp_path):
        source = _checkout(tmp_path)
        pesos = _pesos(tmp_path)
        shim = _shim(tmp_path)
        vacio = tmp_path / "vacio.tar.gz"
        with tarfile.open(vacio, "w:gz") as archivo:
            info = tarfile.TarInfo("README.md")
            info.size = 1
            archivo.addfile(info, io.BytesIO(b"x"))
        args = _base(tmp_path, source, pesos, shim)
        args[args.index("--tarball-codigo") + 1] = str(vacio)
        assert _ejecutar_atestar(*args).returncode == 2

    def test_aprobador_es_requerido(self, tmp_path):
        source = _checkout(tmp_path)
        pesos = _pesos(tmp_path)
        shim = _shim(tmp_path)
        args = _base(tmp_path, source, pesos, shim)
        indice = args.index("--aprobador")
        del args[indice:indice + 2]
        proc = _ejecutar_atestar(*args)
        assert proc.returncode == 2


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-q"]))
