"""Verificacion del runtime aislado EgoBlur Gen2 (T1 del plan).

Corre SOLO bajo el interprete aislado (Python 3.12). Comprueba las 4
versiones oficiales exactas y las imprime como JSON en stdout.

La comparacion sigue la semantica `==` de PEP 440: la etiqueta local de
la compilacion (`2.9.1+cpu` de la rueda de Windows) no cambia la version
publica; se informa tal cual y se compara sin ella.

Sales: 0 + {"ok": true, "python": ..., "egoblur": ..., "torch": ...,
"torchvision": ...} | 3 + {"ok": false, ...} fail-closed en stdout
(salida parseable por la frontera worker). Sin red, sin PII.
"""

from __future__ import annotations

import json
import sys

VERSIONES_ESPERADAS = {
    "egoblur": "2.0.1",
    "torch": "2.9.1",
    "torchvision": "0.24.1",
}


def version_publica(valor):
    """Version publica PEP 440: descarta la etiqueta local (`+cpu`, `+cu128`)."""
    return valor.split("+", 1)[0] if isinstance(valor, str) else valor


def _versiones() -> dict:
    python = "%d.%d.%d" % (sys.version_info[0], sys.version_info[1], sys.version_info[2])
    try:
        import torch  # type: ignore
    except Exception:
        torch = None
    try:
        from importlib import metadata as _metadata

        def _ver(nombre: str):
            try:
                return _metadata.version(nombre)
            except Exception:
                return None

        egoblur = _ver("egoblur")
        torchvision = _ver("torchvision")
    except Exception:
        egoblur, torchvision = None, None
    return {
        "python": python,
        "egoblur": egoblur,
        "torch": getattr(torch, "__version__", None) if torch is not None else None,
        "torchvision": torchvision,
    }


def main() -> int:
    actual = _versiones()
    errores = []
    if not actual["python"].startswith("3.12."):
        errores.append("python")
    for clave, esperado in VERSIONES_ESPERADAS.items():
        if version_publica(actual.get(clave)) != esperado:
            errores.append(clave)
    if errores:
        sys.stdout.write(json.dumps({"ok": False, "codigo": "MODELO_NO_DISPONIBLE",
                                     "versiones": actual, "discrepancias": sorted(errores)}) + "\n")
        return 3
    sys.stdout.write(json.dumps({"ok": True, "codigo": "ok", **actual}) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
