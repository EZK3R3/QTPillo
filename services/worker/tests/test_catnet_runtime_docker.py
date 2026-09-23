"""Tests del envoltorio Docker ``runtime_python_docker.py`` (CA cat-net-runtime, T1).

Sin Docker real: un ``docker`` falso en ``tmp_path`` (primero en ``PATH``)
registra argv/stdin y simula imagen presente/ausente y exits 0/1/124/125. El
payload se envía por stdin tal cual lo haría la frontera padre.
"""

from __future__ import annotations

import base64
import io
import json
import os
import stat
import subprocess
import sys
from pathlib import Path

RUNTIME_DIR = Path(__file__).resolve().parents[1] / "runtime-catnet"
WRAPPER = RUNTIME_DIR / "runtime_python_docker.py"
INFER = RUNTIME_DIR / "infer.py"

FAKE_DOCKER = """#!{python}
import base64
import json
import os
import sys

argumentos = sys.argv[1:]
bruto = sys.stdin.buffer.read()
destino = os.environ.get("FAKE_DOCKER_CAPTURA", "")
if destino:
    with open(destino + ".jsonl", "a", encoding="utf-8") as fh:
        fh.write(json.dumps({{
            "argv": argumentos,
            "stdin_b64": base64.b64encode(bruto).decode("ascii"),
        }}) + "\\n")
if argumentos and argumentos[0] == "image":
    raise SystemExit(int(os.environ.get("FAKE_DOCKER_INSPECT_EXIT", "0")))
salida = os.environ.get("FAKE_DOCKER_RUN_STDOUT", "")
if salida:
    sys.stdout.write(salida)
raise SystemExit(int(os.environ.get("FAKE_DOCKER_RUN_EXIT", "0")))
"""


def _docker_falso(tmp_path: Path) -> Path:
    fake_dir = tmp_path / "bin"
    fake_dir.mkdir()
    docker = fake_dir / "docker"
    docker.write_text(FAKE_DOCKER.format(python=sys.executable), encoding="utf-8")
    docker.chmod(docker.stat().st_mode | stat.S_IEXEC | stat.S_IXGRP | stat.S_IXOTH)
    return fake_dir


def _entorno(fake_dir: Path, **extra: object) -> dict[str, str]:
    entorno = {
        "PATH": str(fake_dir),
        "FAKE_DOCKER_CAPTURA": str(fake_dir / "captura"),
        "CATNET_DOCKER_IMAGE": "qtpillo-catnet-py36-full:latest",
        "CATNET_CHILD_TIMEOUT_MS": "450000",
    }
    entorno.update({clave: str(valor) for clave, valor in extra.items() if valor is not None})
    return entorno


def _payload(pesos: str = "/m/pesos.pth.tar", source_dir: str = "/m/CAT-Net") -> bytes:
    return json.dumps({
        "imagen_b64": "", "pesos": pesos, "source_dir": source_dir,
        "num_threads": 4, "corte_localizacion": 0.5, "mapa_max_lado_px": 1024,
    }).encode("utf-8")


def _payload_con_jpeg(tmp_path: Path, ancho: int = 300, alto: int = 200) -> bytes:
    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (ancho, alto)).save(buffer, format="JPEG")
    return json.dumps({
        "imagen_b64": base64.b64encode(buffer.getvalue()).decode("ascii"),
        "pesos": "/m/pesos.pth.tar", "source_dir": "/m/CAT-Net",
        "num_threads": 4, "corte_localizacion": 0.5, "mapa_max_lado_px": 1024,
    }).encode("utf-8")


def _ejecutar(entorno: dict[str, str], payload: bytes, script: Path = INFER):
    return subprocess.run(
        [sys.executable, str(WRAPPER), str(script)],
        input=payload, capture_output=True, env=entorno, timeout=60,
    )


def _codigo(proc: subprocess.CompletedProcess) -> str:
    return json.loads(proc.stdout.decode("utf-8").strip().splitlines()[-1])["codigo"]


def _detalle(proc: subprocess.CompletedProcess) -> dict:
    return json.loads(proc.stdout.decode("utf-8").strip().splitlines()[-1])["detalle"]


def _invocacion_run(fake_dir: Path) -> dict:
    registros = [
        json.loads(linea)
        for linea in (fake_dir / "captura.jsonl").read_text(encoding="utf-8").splitlines()
        if linea.strip()
    ]
    return next(registro for registro in registros if registro["argv"][:1] == ["run"])


class TestEnvoltorioDocker:
    def test_happy_path_reenvia_salida_y_flags(self, tmp_path):
        fake_dir = _docker_falso(tmp_path)
        linea = '{"ok": true, "indicador": 0.5}'
        entorno = _entorno(fake_dir, FAKE_DOCKER_RUN_STDOUT=linea + "\n")
        payload = _payload()
        proc = _ejecutar(entorno, payload)
        assert proc.returncode == 0, proc.stderr
        assert proc.stdout.decode("utf-8") == linea + "\n"

        registro = _invocacion_run(fake_dir)
        argv = registro["argv"]
        for flag in ("--rm", "-i", "--platform", "linux/amd64", "--network", "none",
                     "--read-only", "--tmpfs", "/tmp:rw,size=512m",
                     "-e", "PYTHONDONTWRITEBYTECODE=1", "-e", "MPLCONFIGDIR=/tmp/matplotlib"):
            assert flag in argv
        assert ["--cpus", "4"] == argv[argv.index("--cpus"):argv.index("--cpus") + 2]
        assert ["--memory", "8g"] == argv[argv.index("--memory"):argv.index("--memory") + 2]
        for montaje in ("/m/pesos.pth.tar:/m/pesos.pth.tar:ro",
                        "/m/CAT-Net:/m/CAT-Net:ro",
                        "%s:%s:ro" % (RUNTIME_DIR, RUNTIME_DIR)):
            assert montaje in argv
        assert argv[argv.index("-w") + 1] == "/m/CAT-Net"
        assert argv[argv.index("-w") + 2] == "qtpillo-catnet-py36-full:latest"
        cola = argv[argv.index("timeout"):]
        assert cola[:4] == ["timeout", "-s", "KILL", "445"]
        assert cola[4:] == ["python", str(INFER)]
        # El payload llega byte-idéntico al contenedor.
        assert base64.b64decode(registro["stdin_b64"]) == payload

    def test_docker_ausente_contenedor_no_disponible(self, tmp_path):
        vacio = tmp_path / "vacio"
        vacio.mkdir()
        proc = _ejecutar({"PATH": str(vacio), "CATNET_DOCKER_IMAGE": "img",
                          "CATNET_CHILD_TIMEOUT_MS": "450000"}, _payload())
        assert proc.returncode != 0
        assert _codigo(proc) == "contenedor_no_disponible"

    def test_imagen_ausente_en_entorno(self, tmp_path):
        fake_dir = _docker_falso(tmp_path)
        entorno = _entorno(fake_dir)
        entorno.pop("CATNET_DOCKER_IMAGE")
        proc = _ejecutar(entorno, _payload())
        assert _codigo(proc) == "contenedor_no_disponible"

    def test_inspect_falla_contenedor_no_disponible(self, tmp_path):
        fake_dir = _docker_falso(tmp_path)
        proc = _ejecutar(_entorno(fake_dir, FAKE_DOCKER_INSPECT_EXIT=1), _payload())
        assert _codigo(proc) == "contenedor_no_disponible"

    def test_exit_124_es_timeout(self, tmp_path):
        fake_dir = _docker_falso(tmp_path)
        proc = _ejecutar(_entorno(fake_dir, FAKE_DOCKER_RUN_EXIT=124), _payload())
        assert proc.returncode != 0
        assert _codigo(proc) == "timeout"

    def test_exit_124_es_timeout_con_detalle(self, tmp_path):
        fake_dir = _docker_falso(tmp_path)
        proc = _ejecutar(
            _entorno(fake_dir, FAKE_DOCKER_RUN_EXIT=124), _payload_con_jpeg(tmp_path))
        assert proc.returncode != 0
        assert _codigo(proc) == "timeout"
        assert _detalle(proc) == {
            "ancho_px": 300, "alto_px": 200,
            "memoria_disponible": "8g", "timeout_ms": 450000,
        }

    def test_timeout_memoria_por_entorno(self, tmp_path):
        fake_dir = _docker_falso(tmp_path)
        proc = _ejecutar(
            _entorno(fake_dir, FAKE_DOCKER_RUN_EXIT=124, CATNET_DOCKER_MEMORY="4g"),
            _payload_con_jpeg(tmp_path),
        )
        assert _codigo(proc) == "timeout"
        assert _detalle(proc)["memoria_disponible"] == "4g"

    def test_exit_137_es_memoria_insuficiente(self, tmp_path):
        fake_dir = _docker_falso(tmp_path)
        proc = _ejecutar(
            _entorno(fake_dir, FAKE_DOCKER_RUN_EXIT=137), _payload_con_jpeg(tmp_path))
        assert proc.returncode != 0
        assert _codigo(proc) == "memoria_insuficiente"
        assert _detalle(proc) == {
            "ancho_px": 300, "alto_px": 200,
            "memoria_disponible": "8g", "timeout_ms": 450000,
        }

    def test_timeout_payload_sin_jpeg_detalle_nulo(self, tmp_path):
        fake_dir = _docker_falso(tmp_path)
        proc = _ejecutar(_entorno(fake_dir, FAKE_DOCKER_RUN_EXIT=124), _payload())
        assert _codigo(proc) == "timeout"
        assert _detalle(proc)["ancho_px"] is None
        assert _detalle(proc)["alto_px"] is None

    @staticmethod
    def _no_disponible_por_exit(tmp_path, exit_code):
        fake_dir = _docker_falso(tmp_path)
        return _ejecutar(_entorno(fake_dir, FAKE_DOCKER_RUN_EXIT=exit_code), _payload())

    def test_exit_125_es_contenedor_no_disponible(self, tmp_path):
        assert _codigo(self._no_disponible_por_exit(tmp_path, 125)) == "contenedor_no_disponible"

    def test_exit_1_sin_json_es_fallo_interno(self, tmp_path):
        fake_dir = _docker_falso(tmp_path)
        proc = _ejecutar(_entorno(fake_dir, FAKE_DOCKER_RUN_EXIT=1), _payload())
        assert _codigo(proc) == "fallo_interno"

    def test_exit_0_sin_json_es_salida_invalida(self, tmp_path):
        fake_dir = _docker_falso(tmp_path)
        proc = _ejecutar(_entorno(fake_dir, FAKE_DOCKER_RUN_EXIT=0), _payload())
        assert _codigo(proc) == "salida_invalida"

    def test_payload_no_json_es_salida_invalida(self, tmp_path):
        fake_dir = _docker_falso(tmp_path)
        proc = _ejecutar(_entorno(fake_dir), b"{no-json")
        assert _codigo(proc) == "salida_invalida"

    def test_payload_sin_claves_es_salida_invalida(self, tmp_path):
        fake_dir = _docker_falso(tmp_path)
        proc = _ejecutar(_entorno(fake_dir), json.dumps({"pesos": "/p"}).encode("utf-8"))
        assert _codigo(proc) == "salida_invalida"

    def test_timeout_ausente_es_fallo_interno(self, tmp_path):
        fake_dir = _docker_falso(tmp_path)
        entorno = _entorno(fake_dir)
        entorno.pop("CATNET_CHILD_TIMEOUT_MS")
        proc = _ejecutar(entorno, _payload())
        assert _codigo(proc) == "fallo_interno"

    def test_fallback_catnet_timeout_ms(self, tmp_path):
        fake_dir = _docker_falso(tmp_path)
        entorno = _entorno(fake_dir)
        entorno.pop("CATNET_CHILD_TIMEOUT_MS")
        entorno["CATNET_TIMEOUT_MS"] = "6000"
        entorno["FAKE_DOCKER_RUN_STDOUT"] = '{"ok": true}\n'
        proc = _ejecutar(entorno, _payload())
        assert proc.returncode == 0, proc.stderr
        cola = _invocacion_run(fake_dir)["argv"]
        assert cola[cola.index("timeout") + 3] == "1"

    def test_script_fuera_de_runtime_dir_es_fallo_interno(self, tmp_path):
        fake_dir = _docker_falso(tmp_path)
        ajeno = tmp_path / "ajeno.py"
        ajeno.write_text("# ajeno\n", encoding="utf-8")
        proc = _ejecutar(_entorno(fake_dir), _payload(), script=ajeno)
        assert _codigo(proc) == "fallo_interno"

    def test_env_override_de_limites(self, tmp_path):
        fake_dir = _docker_falso(tmp_path)
        proc = _ejecutar(
            _entorno(fake_dir, CATNET_DOCKER_CPUS="2", CATNET_DOCKER_MEMORY="4g",
                     FAKE_DOCKER_RUN_STDOUT='{"ok": true}\n'),
            _payload(),
        )
        assert proc.returncode == 0, proc.stderr
        argv = _invocacion_run(fake_dir)["argv"]
        assert argv[argv.index("--cpus") + 1] == "2"
        assert argv[argv.index("--memory") + 1] == "4g"


if __name__ == "__main__":
    raise SystemExit(subprocess.call([sys.executable, "-m", "pytest", __file__, "-q"]))
