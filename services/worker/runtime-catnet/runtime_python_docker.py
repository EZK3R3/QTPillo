#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Envoltorio Docker versionado que actúa como ``runtime_python`` de CAT-Net v2.

Se invoca como ``runtime_python_docker.py <script>`` y recibe, por stdin, el
mismo payload JSON que recibe el child aislado. Monta los pesos y el checkout
declarados en el payload en la misma ruta absoluta dentro de un contenedor
``linux/amd64`` sin red y en solo lectura, arranca con cwd = ``source_dir``
(para resolver ``experiments/CAT_full.yaml`` relativo al cwd) y reenvía el
contrato cerrado del child.

La imagen se toma de ``CATNET_DOCKER_IMAGE``: en desarrollo un tag local, en
producción un digest inmutable (``@sha256:…``). No hay default oculto: sin
imagen el productor falla cerrado con ``contenedor_no_disponible``. Los límites
``CATNET_DOCKER_CPUS`` (default ``4``) y ``CATNET_DOCKER_MEMORY`` (default
``8g``) son overridables por entorno.

Timeout: el padre envía ``CATNET_CHILD_TIMEOUT_MS`` por entorno en cada llamada
(con ``CATNET_TIMEOUT_MS`` como fallback para uso manual); el contenedor ejecuta
``timeout -s KILL <max(1, ms/1000 - 5)>``, de modo que muere antes que el plazo
del padre. Sin ninguno de los dos → ``fallo_interno``.

Contrato de salida (una sola línea JSON por stdout):

- salida del child: se reenvía su última línea JSON y se propaga su exit;
- timeout del contenedor (124 sin JSON): ``{"ok": false, "codigo": "timeout"}``;
- docker o imagen no disponibles (125/126/127 sin JSON): ``contenedor_no_disponible``;
- payload inválido o child sin JSON válido (exit 0): ``salida_invalida``;
- otro exit sin JSON: ``fallo_interno``.

Nunca imprime rutas del host ni hashes en su propia salida.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys

MARGEN_ARRANQUE_S = 5
TIMEOUT_INSPECCION_S = 15
TMPFS = "/tmp:rw,size=512m"
CPUS_DEFAULT = "4"
MEMORIA_DEFAULT = "8g"
PLATAFORMA = "linux/amd64"

FALLO_INTERNO = "fallo_interno"
CONTENEDOR_NO_DISPONIBLE = "contenedor_no_disponible"
SALIDA_INVALIDA = "salida_invalida"
TIMEOUT = "timeout"


def _fallo(codigo: str) -> int:
    sys.stdout.write(json.dumps({"ok": False, "codigo": codigo}, sort_keys=True) + "\n")
    sys.stdout.flush()
    return 1


def _dentro_de(ruta: str, directorio: str) -> bool:
    try:
        return os.path.commonpath([ruta, directorio]) == directorio
    except ValueError:
        return False


def _timeout_ms() -> int:
    """Timeout efectivo en ms desde el entorno. Ausente o inválido → ValueError."""
    for clave in ("CATNET_CHILD_TIMEOUT_MS", "CATNET_TIMEOUT_MS"):
        valor = (os.environ.get(clave) or "").strip()
        if valor:
            try:
                entero = int(float(valor))
            except (TypeError, ValueError) as exc:
                raise ValueError(clave) from exc
            if entero <= 0:
                raise ValueError(clave)
            return entero
    raise ValueError("timeout ausente")


def _imagen_disponible(docker: str, imagen: str) -> bool:
    try:
        proc = subprocess.run(
            [docker, "image", "inspect", imagen],
            capture_output=True, timeout=TIMEOUT_INSPECCION_S,
        )
    except Exception:  # noqa: BLE001 — docker ausente o daemon caído
        return False
    return proc.returncode == 0


def _ultima_linea_no_vacia(salida: bytes) -> bytes | None:
    for linea in reversed(salida.splitlines()):
        if linea.strip():
            return linea
    return None


def _construir_comando(
    *, docker: str, imagen: str, runtime_dir: str, script: str,
    pesos: str, source_dir: str, limite_s: int, cpus: str, memoria: str,
) -> list[str]:
    return [
        docker, "run", "--rm", "-i",
        "--platform", PLATAFORMA,
        "--network", "none",
        "--read-only",
        "--tmpfs", TMPFS,
        "--cpus", cpus,
        "--memory", memoria,
        "-e", "PYTHONDONTWRITEBYTECODE=1",
        "-e", "MPLCONFIGDIR=/tmp/matplotlib",
        "-v", "%s:%s:ro" % (pesos, pesos),
        "-v", "%s:%s:ro" % (source_dir, source_dir),
        "-v", "%s:%s:ro" % (runtime_dir, runtime_dir),
        "-w", source_dir,
        imagen,
        "timeout", "-s", "KILL", str(limite_s), "python", script,
    ]


def main(argv: list[str] | None = None) -> int:
    argumentos = sys.argv[1:] if argv is None else list(argv)
    runtime_dir = os.path.dirname(os.path.abspath(__file__))

    if len(argumentos) != 1:
        return _fallo(FALLO_INTERNO)
    script = os.path.abspath(argumentos[0])
    if not os.path.isfile(script) or not _dentro_de(script, runtime_dir):
        return _fallo(FALLO_INTERNO)

    bruto = sys.stdin.buffer.read()
    try:
        payload = json.loads(bruto.decode("utf-8"))
    except Exception:  # noqa: BLE001 — payload no JSON
        return _fallo(SALIDA_INVALIDA)
    if not isinstance(payload, dict):
        return _fallo(SALIDA_INVALIDA)
    pesos = payload.get("pesos")
    source_dir = payload.get("source_dir")
    if not isinstance(pesos, str) or not pesos.strip():
        return _fallo(SALIDA_INVALIDA)
    if not isinstance(source_dir, str) or not source_dir.strip():
        return _fallo(SALIDA_INVALIDA)

    imagen = (os.environ.get("CATNET_DOCKER_IMAGE") or "").strip()
    if not imagen:
        return _fallo(CONTENEDOR_NO_DISPONIBLE)
    try:
        timeout_ms = _timeout_ms()
    except ValueError:
        return _fallo(FALLO_INTERNO)
    limite_s = max(1, int(timeout_ms / 1000) - MARGEN_ARRANQUE_S)

    docker = shutil.which("docker")
    if docker is None or not _imagen_disponible(docker, imagen):
        return _fallo(CONTENEDOR_NO_DISPONIBLE)

    cpus = (os.environ.get("CATNET_DOCKER_CPUS") or "").strip() or CPUS_DEFAULT
    memoria = (os.environ.get("CATNET_DOCKER_MEMORY") or "").strip() or MEMORIA_DEFAULT
    comando = _construir_comando(
        docker=docker, imagen=imagen, runtime_dir=runtime_dir, script=script,
        pesos=pesos, source_dir=source_dir, limite_s=limite_s,
        cpus=cpus, memoria=memoria,
    )
    try:
        proc = subprocess.run(comando, input=bruto, capture_output=True)
    except Exception:  # noqa: BLE001 — docker no ejecutable
        return _fallo(CONTENEDOR_NO_DISPONIBLE)

    if proc.stderr:
        sys.stderr.buffer.write(proc.stderr)
        sys.stderr.flush()

    ultima = _ultima_linea_no_vacia(proc.stdout or b"")
    if ultima is not None:
        try:
            decodificada = ultima.decode("utf-8").strip()
            respuesta = json.loads(decodificada)
        except Exception:  # noqa: BLE001
            respuesta = None
        if isinstance(respuesta, dict):
            sys.stdout.write(decodificada + "\n")
            sys.stdout.flush()
            return proc.returncode

    if proc.returncode == 124:
        return _fallo(TIMEOUT)
    if proc.returncode in (125, 126, 127):
        return _fallo(CONTENEDOR_NO_DISPONIBLE)
    if proc.returncode == 0:
        return _fallo(SALIDA_INVALIDA)
    return _fallo(FALLO_INTERNO)


if __name__ == "__main__":
    raise SystemExit(main())
