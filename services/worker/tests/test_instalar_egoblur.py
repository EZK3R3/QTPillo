"""Instalador del par EgoBlur Gen2 (scripts/instalar_egoblur.py) con archivos sintéticos.

Cubre: instalación desde el zip oficial y desde el JIT suelto (también en su subcarpeta), escritura
atómica sin restos `.parcial`, idempotencia, rechazo sin escritura de un archivo con otra huella u
otro tamaño, archivo ausente con la indicación de descarga, espacio insuficiente y que el
`.env.worker.local` solo reciba las rutas que faltan.
"""
from __future__ import annotations

import hashlib
import importlib.util
import zipfile
from collections import namedtuple
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "instalar_egoblur.py"
ROSTRO = b"rostro-sintetico-" * 64
PLACA = b"placa-sintetica--" * 64


@pytest.fixture()
def modulo(monkeypatch):
    spec = importlib.util.spec_from_file_location("instalar_egoblur_bajo_test", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    par = {nombre: dict(datos) for nombre, datos in mod.PAR_HOMOLOGADO.items()}
    for nombre, contenido in (("rostro", ROSTRO), ("placa", PLACA)):
        par[nombre]["tamano_bytes"] = len(contenido)
        par[nombre]["sha256"] = hashlib.sha256(contenido).hexdigest()
    monkeypatch.setattr(mod, "PAR_HOMOLOGADO", par)
    monkeypatch.setattr(mod, "MARGEN_ESPACIO", 0)
    return mod


def _descargas(tmp_path: Path) -> Path:
    descargas = tmp_path / "Descargas"
    descargas.mkdir()
    with zipfile.ZipFile(descargas / "ego_blur_face_gen2.zip", "w") as z:
        z.writestr("ego_blur_face_gen2.jit", ROSTRO)
    (descargas / "ego_blur_lp_gen2").mkdir()
    (descargas / "ego_blur_lp_gen2" / "ego_blur_lp_gen2.jit").write_bytes(PLACA)
    return descargas


def _correr(modulo, tmp_path: Path, desde: Path, env_archivo: Path | None = None) -> int:
    argv = ["--desde", str(desde)]
    if env_archivo is not None:
        argv += ["--env-archivo", str(env_archivo)]
    return modulo.main(argv, env={"MODELOS_DIR": str(tmp_path / "modelos")})


def test_instala_desde_zip_y_suelto_y_completa_env(modulo, tmp_path, capsys):
    env_archivo = tmp_path / ".env.worker.local"
    env_archivo.write_text("QTPILLO_WORKER_ID=worker-prueba\nMODELOS_DIR=\n", encoding="utf-8")
    assert _correr(modulo, tmp_path, _descargas(tmp_path), env_archivo) == 0
    modelos = tmp_path / "modelos"
    assert (modelos / "egoblur-gen2-rostro.jit").read_bytes() == ROSTRO
    assert (modelos / "egoblur-gen2-placa.jit").read_bytes() == PLACA
    assert not list(modelos.glob("*.parcial"))
    salida = capsys.readouterr().out
    assert '"origen": "zip"' in salida and '"origen": "jit"' in salida
    texto = env_archivo.read_text(encoding="utf-8")
    for clave in ("MODELOS_DIR", "NEURALMASK_EGOBLUR_ROSTRO_JIT", "NEURALMASK_EGOBLUR_PLACA_JIT",
                  "NEURALMASK_EGOBLUR_MANIFIESTO", "NEURALMASK_EGOBLUR_TIMEOUT_MS"):
        assert f"\n{clave}=" in texto
    assert texto.startswith("QTPILLO_WORKER_ID=worker-prueba\n")


def test_idempotente_y_sin_claves_duplicadas(modulo, tmp_path, capsys):
    env_archivo = tmp_path / ".env.worker.local"
    descargas = _descargas(tmp_path)
    assert _correr(modulo, tmp_path, descargas, env_archivo) == 0
    primero = env_archivo.read_text(encoding="utf-8")
    capsys.readouterr()
    assert _correr(modulo, tmp_path, descargas, env_archivo) == 0
    assert capsys.readouterr().out.count('"estado": "ya_instalado"') == 2
    assert env_archivo.read_text(encoding="utf-8") == primero


def test_no_reemplaza_valores_existentes(modulo, tmp_path):
    env_archivo = tmp_path / ".env.worker.local"
    env_archivo.write_text("NEURALMASK_EGOBLUR_TIMEOUT_MS=90000\n", encoding="utf-8")
    assert _correr(modulo, tmp_path, _descargas(tmp_path), env_archivo) == 0
    texto = env_archivo.read_text(encoding="utf-8")
    assert texto.count("NEURALMASK_EGOBLUR_TIMEOUT_MS=") == 1
    assert "NEURALMASK_EGOBLUR_TIMEOUT_MS=90000" in texto


@pytest.mark.parametrize("contenido", [b"x" * len(PLACA), b"otro-tamano"], ids=["huella", "tamano"])
def test_archivo_distinto_no_se_instala(modulo, tmp_path, capsys, contenido):
    descargas = _descargas(tmp_path)
    (descargas / "ego_blur_lp_gen2" / "ego_blur_lp_gen2.jit").write_bytes(contenido)
    assert _correr(modulo, tmp_path, descargas) == 3
    modelos = tmp_path / "modelos"
    assert not (modelos / "egoblur-gen2-placa.jit").exists()
    assert not list(modelos.glob("*.parcial"))
    assert "no coincide con el par homologado" in capsys.readouterr().err


def test_archivo_ausente_indica_la_descarga(modulo, tmp_path, capsys):
    vacia = tmp_path / "vacia"
    vacia.mkdir()
    assert _correr(modulo, tmp_path, vacia) == 2
    assert "projectaria.com/tools/egoblur" in capsys.readouterr().err


def test_espacio_insuficiente_no_escribe(modulo, tmp_path, monkeypatch, capsys):
    Uso = namedtuple("Uso", "total used free")
    monkeypatch.setattr(modulo.shutil, "disk_usage", lambda _ruta: Uso(10, 10, 0))
    assert _correr(modulo, tmp_path, _descargas(tmp_path)) == 1
    assert not list((tmp_path / "modelos").glob("*.jit"))
    assert "espacio insuficiente" in capsys.readouterr().err
