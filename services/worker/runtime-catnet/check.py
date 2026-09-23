#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Verifica el runtime aislado aprobado de CAT-Net v2 (Python 3.6 / torch 1.1).

Imprime una unica linea JSON y sale 0 si el runtime es exactamente el aprobado.
Es el gate operativo del aprovisionamiento: su campo ``runtime_freeze`` es el
que debe copiarse tal cual en ``modelos/CATNET_MANIFIESTO.local.json``. El padre
(Python >=3.13) jamas confia en estas versiones para autorizar: exige, antes de
inferir, que el ``runtime_freeze`` atestado sea exactamente el aprobado.
Cualquier discrepancia -> ok=false, codigo dependencia_incompatible.

Uso: se ejecuta por el envoltorio Docker versionado (dentro del contenedor),
p. ej. ``runtime_python_docker.py <runtime_dir>/check.py`` con el payload JSON
por stdin. No requiere Python 3.6 en el host.
"""
from __future__ import print_function

import json
import sys

PYTHON_ESPERADO = "3.6."
TORCH_ESPERADO = "1.1.0"
TORCHVISION_ESPERADO = "0.3.0"
DEPENDENCIAS_FREEZE = ("numpy", "PIL", "scipy")  # nombres de modulo importables (Pillow -> PIL)


def _salir(payload):
    sys.stdout.write(json.dumps(payload, sort_keys=True) + "\n")
    sys.stdout.flush()
    sys.exit(0 if payload.get("ok") else 1)


def main():
    version_python = "%d.%d.%d" % (sys.version_info[0], sys.version_info[1],
                                   sys.version_info[2])
    if not version_python.startswith(PYTHON_ESPERADO):
        _salir({"ok": False, "codigo": "dependencia_incompatible"})
    try:
        import torch
        import torchvision
    except Exception:
        _salir({"ok": False, "codigo": "dependencia_incompatible"})
    if str(torch.__version__) != TORCH_ESPERADO:
        _salir({"ok": False, "codigo": "dependencia_incompatible"})
    if str(torchvision.__version__) != TORCHVISION_ESPERADO:
        _salir({"ok": False, "codigo": "dependencia_incompatible"})
    if getattr(torch, "cuda", None) is not None and torch.cuda.is_available():
        _salir({"ok": False, "codigo": "dependencia_incompatible"})
    faltantes = []
    for nombre in DEPENDENCIAS_FREEZE:
        try:
            __import__(nombre)
        except Exception:
            faltantes.append(nombre)
    if faltantes:
        _salir({"ok": False, "codigo": "dependencia_incompatible",
                "faltantes": faltantes})
    _salir({
        "ok": True,
        "python": version_python,
        "torch": str(torch.__version__),
        "torchvision": str(torchvision.__version__),
        "cuda": False,
        # Copiar tal cual en `runtime_freeze` del manifiesto local: el padre
        # exige exactamente estos valores antes de inferir.
        "runtime_freeze": {
            "python": version_python,
            "torch": str(torch.__version__),
            "torchvision": str(torchvision.__version__),
            "cuda": False,
        },
    })


if __name__ == "__main__":
    main()
