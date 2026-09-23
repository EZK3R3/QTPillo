"""Tests estáticos del smoke operativo ``smoke_catnet.py`` (CA cat-net-runtime, T4).

Sin Docker, sin pesos reales y sin red: artefactos sintéticos en ``tmp_path``.
El camino ``--live`` NO corre en la suite.
"""

from __future__ import annotations

import hashlib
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


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-q"]))
