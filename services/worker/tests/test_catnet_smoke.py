"""Tests estáticos del smoke operativo ``smoke_catnet.py`` (CA cat-net-runtime, T4).

Sin Docker, sin pesos reales y sin red: artefactos sintéticos en ``tmp_path``.
El camino ``--live`` NO corre en la suite.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import io
import json
import os
import stat
import subprocess
import sys
from pathlib import Path

import pytest

RUNTIME_DIR = Path(__file__).resolve().parents[1] / "runtime-catnet"
SHIM_PATH = RUNTIME_DIR / "catnet_shim.py"
SMOKE_PATH = Path(__file__).resolve().parents[1] / "scripts" / "smoke_catnet.py"

REVISION = "331b8059c3f55efec1d9075de79dd153413f2061"
FREEZE_OK = {"python": "3.6.15", "torch": "1.1.0", "torchvision": "0.3.0", "cuda": False}

_FAKE_RUNTIME = """#!{python}
import json
import os
import pathlib
import sys

timeout_ms = (os.environ.get("CATNET_CHILD_TIMEOUT_MS") or "").strip()
if not timeout_ms:
    sys.stdout.write(json.dumps({{"ok": False, "codigo": "fallo_interno"}}, sort_keys=True) + "\\n")
    sys.exit(1)
sys.stdin.buffer.read()
base = pathlib.Path(__file__).resolve().parent
(base / "env_recibido.json").write_text(json.dumps(timeout_ms), encoding="utf-8")
sys.stdout.write(json.dumps({{
    "ok": True, "python": "3.6.15", "torch": "1.1.0", "torchvision": "0.3.0",
}}, sort_keys=True) + "\\n")
sys.exit(0)
"""


def _cargar_modulo(nombre: str, ruta: Path):
    espec = importlib.util.spec_from_file_location(nombre, ruta)
    modulo = importlib.util.module_from_spec(espec)
    espec.loader.exec_module(modulo)
    return modulo


def _artefactos(tmp_path: Path, *, freeze: dict | None = None) -> dict[str, Path]:
    pesos = tmp_path / "CAT_full_v2.pth.tar"
    pesos.write_bytes(b"pesos-sinteticos")
    shim = tmp_path / "catnet_shim.py"
    shim.write_bytes(SHIM_PATH.read_bytes())
    codigo_sha = hashlib.sha256(b"codigo-sintetico").hexdigest()
    source = tmp_path / "CAT-Net"
    source.mkdir()
    (source / ".catnet_source.json").write_text(
        json.dumps({"revision_codigo": REVISION, "codigo_sha256": codigo_sha}),
        encoding="utf-8",
    )
    manifiesto = tmp_path / "CATNET_MANIFIESTO.local.json"
    manifiesto.write_text(json.dumps({
        "estado": "APTO",
        "revision_codigo": REVISION,
        "pesos_clave": "CAT_full_v2",
        "fuente_codigo_url": "https://example.invalid/codigo.tar.gz",
        "codigo_sha256": codigo_sha,
        "pesos_url": "https://example.invalid/pesos",
        "pesos_sha256": hashlib.sha256(pesos.read_bytes()).hexdigest(),
        "pesos_tamano_bytes": len(pesos.read_bytes()),
        "shim_sha256": hashlib.sha256(shim.read_bytes()).hexdigest(),
        "licencia_codigo": "Apache-2.0",
        "licencia_pesos": "CC-BY-4.0",
        "evidencia_licencia": "acta",
        "aprobador": "responsable",
        "aprobado_en": "2026-09-22",
        "runtime_freeze": freeze or FREEZE_OK,
    }), encoding="utf-8")
    envoltorio = tmp_path / "runtime_python_docker.py"
    envoltorio.write_text("#!/usr/bin/env python3\n", encoding="utf-8")
    envoltorio.chmod(envoltorio.stat().st_mode | stat.S_IEXEC | stat.S_IXGRP | stat.S_IXOTH)
    return {"pesos": pesos, "shim": shim, "source": source, "manifiesto": manifiesto,
            "envoltorio": envoltorio}


def _ejecutar(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(SMOKE_PATH), *args], capture_output=True, text=True,
    )


def _args(tmp_path: Path, artefactos: dict[str, Path]) -> list[str]:
    return [
        "--manifiesto", str(artefactos["manifiesto"]), "--pesos", str(artefactos["pesos"]),
        "--source-dir", str(artefactos["source"]), "--shim", str(artefactos["shim"]),
        "--runtime-dir", str(tmp_path / "rt"),
        "--runtime-python", str(artefactos["envoltorio"]),
    ]


def _lineas(proc: subprocess.CompletedProcess) -> list[dict]:
    return [json.loads(linea) for linea in proc.stdout.splitlines() if linea.strip()]


class TestSmokeEstatico:
    def test_sin_manifiesto_exit_3_provision_incompleta(self, tmp_path):
        artefactos = _artefactos(tmp_path)
        args = _args(tmp_path, artefactos)
        args[1] = str(tmp_path / "no-existe.json")
        proc = _ejecutar(*args)
        assert proc.returncode == 3
        codigos = {linea["codigo"] for linea in _lineas(proc)}
        assert "provision_incompleta" in codigos

    def test_sintetico_apto_exit_0(self, tmp_path):
        artefactos = _artefactos(tmp_path)
        proc = _ejecutar(*_args(tmp_path, artefactos))
        assert proc.returncode == 0, proc.stdout + proc.stderr
        estados = {linea["chequeo"]: linea["estado"] for linea in _lineas(proc)}
        assert estados["provision"] == "apto"
        assert estados["manifiesto"] == "apto"
        assert estados["envoltorio"] == "apto"

    def test_freeze_discordante_exit_3(self, tmp_path):
        artefactos = _artefactos(tmp_path, freeze={
            "python": "3.11.9", "torch": "2.8.0", "torchvision": "0.23.0", "cuda": False,
        })
        proc = _ejecutar(*_args(tmp_path, artefactos))
        assert proc.returncode == 3
        manifiesto = next(linea for linea in _lineas(proc) if linea["chequeo"] == "manifiesto")
        assert manifiesto["codigo"] == "dependencia_incompatible"

    def test_envoltorio_no_ejecutable_exit_3(self, tmp_path):
        artefactos = _artefactos(tmp_path)
        artefactos["envoltorio"].chmod(0o644)
        proc = _ejecutar(*_args(tmp_path, artefactos))
        assert proc.returncode == 3
        envoltorio = next(linea for linea in _lineas(proc) if linea["chequeo"] == "envoltorio")
        assert envoltorio["codigo"] == "envoltorio_no_ejecutable"

    def test_repetir_invalido_exit_2(self, tmp_path):
        artefactos = _artefactos(tmp_path)
        proc = _ejecutar(*_args(tmp_path, artefactos), "--repetir", "0")
        assert proc.returncode == 2

    def test_jpeg_sintetico_pedazos_es_determinista_y_del_lado_pedido(self):
        from PIL import Image

        modulo = _cargar_modulo("smoke_catnet_fixture_pedazos", SMOKE_PATH)
        assert modulo.LADO_FIXTURE_PEDAZOS > 1024
        primero = modulo._jpeg_sintetico(modulo.LADO_FIXTURE_PEDAZOS)
        segundo = modulo._jpeg_sintetico(modulo.LADO_FIXTURE_PEDAZOS)
        assert primero.startswith(b"\xff\xd8\xff")
        assert primero == segundo
        with Image.open(io.BytesIO(primero)) as imagen:
            assert imagen.size == (1152, 1152)


class TestSmokeRuntimeTimeout:
    def test_verificar_runtime_provee_timeout_al_envoltorio(self, tmp_path):
        modulo = _cargar_modulo("smoke_catnet_bajo_test", SMOKE_PATH)
        rt = tmp_path / "rt"
        rt.mkdir()
        (rt / "check.py").write_text("# check.py dummy\n", encoding="utf-8")
        runtime_falso = rt / "runtime_falso"
        runtime_falso.write_text(
            _FAKE_RUNTIME.format(python=sys.executable), encoding="utf-8")
        runtime_falso.chmod(0o755)
        args = argparse.Namespace(
            runtime_dir=str(rt), runtime_python=str(runtime_falso),
            pesos=str(tmp_path / "CAT_full_v2.pth.tar"),
            source_dir=str(tmp_path / "CAT-Net"),
        )
        resultado = modulo._verificar_runtime(args)
        assert resultado == {"chequeo": "runtime", "estado": "apto", "codigo": "ok"}
        esperado = str((modulo.TIMEOUT_RUNTIME_S - modulo.MARGEN_ENVOLTORIO_S) * 1000)
        assert esperado == "290000"
        recibido = json.loads((rt / "env_recibido.json").read_text(encoding="utf-8"))
        assert recibido == esperado


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-q"]))
