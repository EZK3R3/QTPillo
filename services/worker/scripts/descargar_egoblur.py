"""Provison EgoBlur Gen2 pre-activacion (T2 del plan).

Valida el manifiesto y provisiona los JIT a disco local con verificacion
de tamano + SHA-256 e idempotencia por hash. El runtime jamas descarga:
esta es la unica via de obtencion de pesos (ver --help).

Uso:
  descargar_egoblur.py --check-only [--manifiesto ...]
  descargar_egoblur.py --provision [--artefacto rostro|placa|todos]
                       [--manifiesto ...] [--out-dir ...]

Sales: 0 ok | 2 manifiesto NO_APTO (--check-only) | 1 error de provision.
Sin secretos, sin reintentos, timeout 120s. Envolventes sin PII/URL/hash.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import urllib.parse
import urllib.request
import uuid

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src"))

from neuralmask.egoblur_manifiesto import (  # noqa: E402
    cargar_manifiesto,
    validar_manifiesto,
    verificar_bytes,
)
from neuralmask.redaccion import NeuralMaskError, log_neuralmask  # noqa: E402

TIMEOUT_SEG = 120
NOMBRE_DESTINO = "egoblur-gen2-{funcion}.jit"


def _manifiesto_default() -> str:
    return "./modelos/MANIFIESTO.json"


def _out_dir_default() -> str:
    return os.environ.get("MODELOS_DIR", "./modelos")


def _emitir(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


def _fallo_seguro(artefacto: str, codigo: str, reintentable: bool) -> dict:
    return {
        "fase": "provision",
        "artefacto": artefacto,
        "codigo": codigo,
        "reintentable": reintentable,
        "ref_ejecucion": str(uuid.uuid4()),
    }


def _obtener_bytes(url: str, timeout: int) -> bytes:
    """Obtiene los bytes de la fuente declarada (file local o descarga segura)."""
    if url.startswith("file://"):
        ruta = urllib.parse.urlparse(url).path
        with open(ruta, "rb") as fh:
            return fh.read()
    if url.startswith("https://"):  # exclusion-documentada: descarga pre-activacion desde URL directa del manifiesto.
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            return resp.read()
    raise NeuralMaskError("MODELO_NO_DISPONIBLE", False, str(uuid.uuid4()))


def _provisionar_uno(artefacto: dict, out_dir: str) -> dict:
    ref = str(uuid.uuid4())
    funcion = artefacto.get("funcion")
    destino = os.path.join(out_dir, NOMBRE_DESTINO.format(funcion=funcion))
    tmp = destino + ".tmp"
    sha = artefacto.get("sha256")
    tam = artefacto.get("tamano_bytes")
    url = artefacto.get("url_directa")
    if os.path.exists(destino) and verificar_bytes(destino, sha, tam):
        log_neuralmask("egoblur-provision", ref, "reutilizado artefacto=%s" % funcion)
        return {"artefacto": funcion, "estado": "provisionado", "reutilizado": True}
    try:
        datos = _obtener_bytes(url, TIMEOUT_SEG)
    except NeuralMaskError as exc:
        log_neuralmask("egoblur-provision", ref, "descarga rechazada artefacto=%s codigo=%s" % (funcion, exc.codigo))
        return {"artefacto": funcion, "estado": "no_provisionado", **_fallo_seguro(funcion, exc.codigo, exc.reintentable)}
    except Exception:
        log_neuralmask("egoblur-provision", ref, "descarga fallida artefacto=%s codigo=MODELO_NO_DISPONIBLE" % funcion)
        return {"artefacto": funcion, "estado": "no_provisionado", **_fallo_seguro(funcion, "MODELO_NO_DISPONIBLE", False)}
    try:
        with open(tmp, "wb") as fh:
            fh.write(datos)
    except Exception:
        try:
            os.remove(tmp)
        except Exception:
            pass
        return {"artefacto": funcion, "estado": "no_provisionado", **_fallo_seguro(funcion, "MODELO_NO_DISPONIBLE", False)}
    if not verificar_bytes(tmp, sha, tam):
        try:
            os.remove(tmp)
        except Exception:
            pass
        log_neuralmask("egoblur-provision", ref, "verificacion fallida artefacto=%s codigo=MODELO_NO_DISPONIBLE" % funcion)
        return {"artefacto": funcion, "estado": "no_provisionado", **_fallo_seguro(funcion, "MODELO_NO_DISPONIBLE", False)}
    os.replace(tmp, destino)
    log_neuralmask("egoblur-provision", ref, "provisionado artefacto=%s" % funcion)
    return {"artefacto": funcion, "estado": "provisionado", "reutilizado": False}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(
        description="Provisiona los JIT EgoBlur Gen2 pre-activacion. "
        "El runtime jamas descarga pesos ni usa red externa: la operacion normal "
        "solo lee artefactos locales ya homologados."
    )
    parser.add_argument("--manifiesto", default=_manifiesto_default())
    parser.add_argument("--out-dir", default=None)
    parser.add_argument("--check-only", action="store_true", help="solo valida el manifiesto (exit 2 si NO_APTO)")
    parser.add_argument("--provision", action="store_true", help="descarga y verifica los artefactos")
    parser.add_argument("--artefacto", choices=("rostro", "placa", "todos"), default="todos")
    args = parser.parse_args(argv)
    out_dir = args.out_dir or _out_dir_default()
    ref = str(uuid.uuid4())
    try:
        manifiesto = cargar_manifiesto(args.manifiesto)
    except NeuralMaskError as exc:
        _emitir({"estado": "no_apto", **exc.envelope(), "fase": "provision"})
        return 2
    apto, fallos = validar_manifiesto(manifiesto)
    if args.check_only and not args.provision:
        if not apto:
            _emitir({"estado": "no_apto", "fase": "provision", "fallos": fallos})
            return 2
        _emitir({"estado": "apto", "fase": "provision"})
        return 0
    if not args.provision:
        parser.print_help()
        return 2
    if not apto:
        _emitir({"estado": "no_apto", "fase": "provision", "fallos": fallos})
        return 2
    os.makedirs(out_dir, exist_ok=True)
    funciones = (args.artefacto,) if args.artefacto != "todos" else ("rostro", "placa")
    por_funcion = {a.get("funcion"): a for a in manifiesto.get("artefactos", []) if isinstance(a, dict)}
    codigo_salida = 0
    for funcion in funciones:
        resultado = _provisionar_uno(por_funcion.get(funcion, {}), out_dir)
        _emitir(resultado)
        if resultado.get("estado") != "provisionado":
            codigo_salida = 1
    log_neuralmask("egoblur-provision", ref, "provision fin codigo_salida=%d" % codigo_salida)
    return codigo_salida


if __name__ == "__main__":
    raise SystemExit(main())
