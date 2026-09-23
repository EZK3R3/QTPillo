#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Atesta localmente el código, los pesos y el runtime de CAT-Net v2 (CA9).

Mide los artefactos reales, compone ``modelos/CATNET_MANIFIESTO.local.json``
(ignorado por Git) y el marcador ``.catnet_source.json`` del checkout, y
re-ejecuta el ``--check-only`` del provisionador. Nunca versiona nada, nunca
descarga pesos y nunca toca el sentinela ``modelos/CATNET_MANIFIESTO.json``.

TOFU: ``codigo_sha256`` se mide del tarball local (``--tarball-codigo``) o del
archive del commit autorizado (los archives de GitHub se regeneran; se conserva
el tarball del corpus para re-provisionar). Los pesos se miden por streaming.
El ``runtime_freeze`` se toma de ``--freeze-json`` o de ``check.py`` ejecutado
por el ``runtime_python``.

Exit 0 apto | 2 cualquier error. Nunca imprime URL completa ni hash completo.
"""

from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
from pathlib import Path, PurePosixPath

AQUI = Path(__file__).resolve()
ROOT = AQUI.parents[3]
WORKER_SRC = AQUI.parents[1] / "src"
RUNTIME_DIR = ROOT / "services" / "worker" / "runtime-catnet"

sys.path.insert(0, str(WORKER_SRC))
sys.path.insert(0, str(AQUI.parent))

import provisionar_catnet  # noqa: E402

from qtpillo_worker.adaptadores.inferencia.catnet import (  # noqa: E402
    REVISION_CODIGO,
    validar_runtime_freeze,
)

REVISION = REVISION_CODIGO
FUENTE_CODIGO_URL = "https://github.com/mjkwon2021/CAT-Net/archive/%s.tar.gz" % REVISION
PESOS_URL = (
    "https://drive.google.com/uc?export=download&id=1tyOKVdx6UMys2OcNpUj9r6scxNIpcoLE"
)
EVIDENCIA_LICENCIA = (
    "licencias atestadas en el CA: Apache-2.0 (codigo, mjkwon2021/CAT-Net) "
    "y CC-BY-4.0 (pesos, CAT_full_v2)"
)
SUFIJOS_CHECKOUT = (
    "Splicing/data/dataset_arbitrary.py",
    "experiments/CAT_full.yaml",
    "lib/config/__init__.py",
    "lib/models/__init__.py",
    "lib/utils/utils.py",
)
TIMEOUT_DESCARGA_S = 120
TIMEOUT_CHECK_S = 120
MARGEN_ENVOLTORIO_S = 10


class AtestacionIncompleta(RuntimeError):
    pass


def _sha256_stream(ruta: Path) -> str:
    digest = hashlib.sha256()
    with open(ruta, "rb") as fh:
        for bloque in iter(lambda: fh.read(65536), b""):
            digest.update(bloque)
    return digest.hexdigest()


def _hash_abreviado(ruta: Path) -> str:
    return _sha256_stream(ruta)[:16] + "…"


def _medir_pesos(pesos: Path) -> tuple[str, int]:
    if not pesos.is_file():
        raise AtestacionIncompleta("pesos ausentes")
    tamano = pesos.stat().st_size
    if tamano <= 0:
        raise AtestacionIncompleta("pesos vacios")
    return _sha256_stream(pesos), tamano


def _medir_shim(shim: Path) -> str:
    if not shim.is_file():
        raise AtestacionIncompleta("shim ausente")
    return _sha256_stream(shim)


def _validar_checkout(source_dir: Path) -> None:
    if not source_dir.is_dir():
        raise AtestacionIncompleta("checkout ausente")
    faltantes = [sufijo for sufijo in SUFIJOS_CHECKOUT if not (source_dir / sufijo).is_file()]
    if faltantes:
        raise AtestacionIncompleta("checkout incompleto")


def _validar_y_hashear_tarball(ruta: Path) -> str:
    if not ruta.is_file():
        raise AtestacionIncompleta("tarball de codigo ausente")
    try:
        with tarfile.open(ruta) as archivo:
            miembros = archivo.getmembers()
    except Exception as exc:  # noqa: BLE001
        raise AtestacionIncompleta("tarball de codigo ilegible") from exc
    if not miembros:
        raise AtestacionIncompleta("tarball de codigo vacio")
    nombres: list[str] = []
    for miembro in miembros:
        if miembro.issym() or miembro.islnk():
            raise AtestacionIncompleta("tarball con enlaces")
        if not (miembro.isfile() or miembro.isdir()):
            raise AtestacionIncompleta("tarball con miembros no soportados")
        nombre = miembro.name
        if not nombre or os.path.isabs(nombre) or nombre.startswith(("/", "\\")):
            raise AtestacionIncompleta("tarball con rutas absolutas")
        if ".." in PurePosixPath(nombre).parts:
            raise AtestacionIncompleta("tarball con rutas inseguras")
        nombres.append(nombre)
    if any(not any(nombre.endswith(sufijo) for nombre in nombres) for sufijo in SUFIJOS_CHECKOUT):
        raise AtestacionIncompleta("checkout del tarball incompleto")
    return _sha256_stream(ruta)


def _descargar(url: str, destino: Path) -> None:
    try:
        with urllib.request.urlopen(url, timeout=TIMEOUT_DESCARGA_S) as respuesta, \
                open(destino, "wb") as fh:
            shutil.copyfileobj(respuesta, fh)
    except Exception as exc:  # noqa: BLE001
        raise AtestacionIncompleta("descarga de codigo fallida") from exc


def _freeze_desde_check(args: argparse.Namespace) -> dict:
    runtime_python = Path(args.runtime_python)
    if not runtime_python.is_file() or not os.access(runtime_python, os.X_OK):
        raise AtestacionIncompleta("runtime_python no ejecutable")
    check = Path(args.runtime_dir) / "check.py"
    if not check.is_file():
        raise AtestacionIncompleta("check.py ausente")
    pedido = json.dumps({
        "pesos": args.pesos, "source_dir": args.source_dir,
    }).encode("utf-8")
    entorno = dict(os.environ)
    entorno["CATNET_CHILD_TIMEOUT_MS"] = str((TIMEOUT_CHECK_S - MARGEN_ENVOLTORIO_S) * 1000)
    try:
        proc = subprocess.run(
            [str(runtime_python), str(check)],
            input=pedido, capture_output=True, timeout=TIMEOUT_CHECK_S, env=entorno,
        )
    except Exception as exc:  # noqa: BLE001
        raise AtestacionIncompleta("check.py no ejecutable") from exc
    lineas = [linea for linea in (proc.stdout or b"").decode("utf-8", "replace").splitlines()
              if linea.strip()]
    if not lineas:
        raise AtestacionIncompleta("check.py sin salida")
    try:
        respuesta = json.loads(lineas[-1])
    except Exception as exc:  # noqa: BLE001
        raise AtestacionIncompleta("check.py salida ilegible") from exc
    if not isinstance(respuesta, dict) or respuesta.get("ok") is not True:
        raise AtestacionIncompleta("runtime no aprobado")
    freeze = respuesta.get("runtime_freeze")
    if not isinstance(freeze, dict):
        raise AtestacionIncompleta("runtime_freeze ausente en check.py")
    return freeze


def _resolver_freeze(args: argparse.Namespace) -> dict:
    if args.freeze_json:
        try:
            freeze = json.loads(args.freeze_json)
        except Exception as exc:  # noqa: BLE001
            raise AtestacionIncompleta("freeze-json ilegible") from exc
    else:
        freeze = _freeze_desde_check(args)
    if not isinstance(freeze, dict) or not freeze:
        raise AtestacionIncompleta("runtime_freeze ausente")
    causa = validar_runtime_freeze(freeze)
    if causa:
        raise AtestacionIncompleta("runtime_freeze discordante: %s" % causa)
    return {
        "python": str(freeze.get("python", "")),
        "torch": str(freeze.get("torch", "")),
        "torchvision": str(freeze.get("torchvision", "")),
        "cuda": bool(freeze.get("cuda", False)),
    }


def _respaldar(manifiesto: Path) -> None:
    shutil.copy2(str(manifiesto), str(manifiesto) + ".bak")


def _escribir_atomico(ruta: Path, datos: dict) -> None:
    ruta.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporal = tempfile.mkstemp(prefix=ruta.name + ".", dir=str(ruta.parent))
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as fh:
            json.dump(datos, fh, indent=2, sort_keys=True)
            fh.write("\n")
        os.replace(temporal, str(ruta))
    except BaseException:
        if os.path.isfile(temporal):
            os.unlink(temporal)
        raise


def _componer(*, args, codigo_sha: str, pesos_sha: str, pesos_tamano: int,
              shim_sha: str, freeze: dict) -> dict:
    return {
        "estado": "APTO",
        "revision_codigo": REVISION,
        "pesos_clave": "CAT_full_v2",
        "fuente_codigo_url": args.fuente_codigo_url,
        "codigo_sha256": codigo_sha,
        "pesos_url": args.pesos_url,
        "pesos_sha256": pesos_sha,
        "pesos_tamano_bytes": pesos_tamano,
        "shim_sha256": shim_sha,
        "licencia_codigo": args.licencia_codigo,
        "licencia_pesos": args.licencia_pesos,
        "evidencia_licencia": args.evidencia_licencia,
        "aprobador": args.aprobador,
        "aprobado_en": datetime.datetime.now(datetime.timezone.utc).date().isoformat(),
        "runtime_freeze": freeze,
        "_comentario_operador": "Atestacion OPERATIVA LOCAL IGNORADA (no versionar). "
        "Generada por atestar_catnet.py midiendo los artefactos; el sentinela "
        "versionado permanece NO_APTO.",
    }


def _atestar(args: argparse.Namespace) -> None:
    manifiesto = Path(args.manifiesto)
    if manifiesto.exists():
        if not args.forzar:
            raise AtestacionIncompleta("manifiesto local ya existe (use --forzar)")
        _respaldar(manifiesto)
    source_dir = Path(args.source_dir)
    pesos = Path(args.pesos)
    shim = Path(args.shim)
    _validar_checkout(source_dir)
    if args.tarball_codigo:
        codigo_sha = _validar_y_hashear_tarball(Path(args.tarball_codigo))
    else:
        with tempfile.TemporaryDirectory(prefix="catnet-atestacion-") as temporal:
            tarball = Path(temporal) / "catnet.tar.gz"
            _descargar(args.fuente_codigo_url, tarball)
            codigo_sha = _validar_y_hashear_tarball(tarball)
    pesos_sha, pesos_tamano = _medir_pesos(pesos)
    shim_sha = _medir_shim(shim)
    freeze = _resolver_freeze(args)
    datos = _componer(
        args=args, codigo_sha=codigo_sha, pesos_sha=pesos_sha,
        pesos_tamano=pesos_tamano, shim_sha=shim_sha, freeze=freeze,
    )
    _escribir_atomico(manifiesto, datos)
    provisionar_catnet._escribir_marcador(source_dir, datos)
    codigo = provisionar_catnet.check_only(
        source_dir=source_dir, pesos=pesos, shim=shim, manifiesto=manifiesto,
    )
    if codigo != 0:
        raise AtestacionIncompleta("check-only no apto")


def _parsear(argv=None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pesos", default=str(ROOT / "modelos" / "CAT_full_v2.pth.tar"))
    parser.add_argument("--source-dir", default=str(ROOT / "modelos" / "CAT-Net"))
    parser.add_argument("--shim", default=str(RUNTIME_DIR / "catnet_shim.py"))
    parser.add_argument(
        "--manifiesto", default=str(ROOT / "modelos" / "CATNET_MANIFIESTO.local.json"))
    parser.add_argument("--runtime-dir", default=str(RUNTIME_DIR))
    parser.add_argument(
        "--runtime-python", default=str(RUNTIME_DIR / "runtime_python_docker.py"))
    parser.add_argument("--tarball-codigo", default=None)
    parser.add_argument("--fuente-codigo-url", default=FUENTE_CODIGO_URL)
    parser.add_argument("--pesos-url", default=PESOS_URL)
    parser.add_argument("--licencia-codigo", default="Apache-2.0")
    parser.add_argument("--licencia-pesos", default="CC-BY-4.0")
    parser.add_argument("--evidencia-licencia", default=EVIDENCIA_LICENCIA)
    parser.add_argument("--aprobador", required=True)
    parser.add_argument("--freeze-json", default=None)
    parser.add_argument("--forzar", action="store_true")
    return parser.parse_args(argv)


def main(argv=None) -> int:
    args = _parsear(argv)
    try:
        _atestar(args)
    except AtestacionIncompleta as exc:
        print("atestacion incompleta: %s" % exc, file=sys.stderr)
        return 2
    except Exception:  # noqa: BLE001 — nunca se filtran URLs/hashes completos
        print("atestacion fallida", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
