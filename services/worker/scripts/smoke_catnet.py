#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Smoke operativo de CAT-Net v2 (CA9).

Emite una línea JSON por chequeo (``{"chequeo", "estado", "codigo"}``) y sale
0 si todo es apto, 3 si algún chequeo falla y 2 ante un error de configuración.
Sin PII, hashes completos ni rutas sensibles.

Chequeos estáticos (siempre): ``provisionar_catnet.check_only``, carga del
manifiesto local + ``runtime_freeze`` aprobado, envoltorio ejecutable y
disponibilidad de Docker (informativa sin ``--live``).

Con ``--live`` (opt-in): ``check.py`` por el envoltorio (Python 3.6.x / torch
1.1.0 / torchvision 0.3.0), inferencia real sobre dos JPEG sintéticos
deterministas (256×256 sin división y 1152×1152 por pedazos), reproducibilidad
exacta con ``--repetir`` y negativos (imagen Docker inexistente, JPEG corrupto y
manifiesto ausente). Nunca usa el corpus gobernado ni escribe manifiestos.
"""

from __future__ import annotations

import argparse
import contextlib
import io
import json
import math
import os
import shutil
import subprocess
import sys
from pathlib import Path

AQUI = Path(__file__).resolve()
ROOT = AQUI.parents[3]
RUNTIME_DIR = ROOT / "services" / "worker" / "runtime-catnet"

sys.path.insert(0, str(AQUI.parents[1] / "src"))
sys.path.insert(0, str(AQUI.parent))

import provisionar_catnet  # noqa: E402

from qtpillo_worker.adaptadores.inferencia.catnet import (  # noqa: E402
    CATNetError,
    FronteraCATNet,
    ManifiestoCATNet,
    configuracion_validada,
    validar_runtime_freeze,
)

SALIDA_APTA = 0
SALIDA_FALLO = 3
SALIDA_CONFIG = 2

TIMEOUT_RUNTIME_S = 300
MARGEN_ENVOLTORIO_S = 10
LADO_FIXTURE = 256
# Fixture por pedazos: 1152 = 1024 + 128 → 2×2 pedazos con bordes parciales de
# 128 px; supera UMBRAL_DIVISION_PX (1024) y ejerce el camino nuevo.
LADO_FIXTURE_PEDAZOS = 1152


def _linea(chequeo: str, estado: str, codigo: str) -> dict:
    return {"chequeo": chequeo, "estado": estado, "codigo": codigo}


def _jpeg_sintetico(lado: int = LADO_FIXTURE) -> bytes:
    """JPEG determinista `lado`×`lado` (semilla fija por construcción)."""
    from PIL import Image

    imagen = Image.new("RGB", (lado, lado))
    pixeles = imagen.load()
    for y in range(lado):
        for x in range(lado):
            pixeles[x, y] = (
                (x * 7 + y * 3) % 256,
                (x * 5 + y * 11) % 256,
                (x * 13 + y * 2) % 256,
            )
    buffer = io.BytesIO()
    imagen.save(buffer, format="JPEG", quality=90)
    return buffer.getvalue()


def _chequeos_estaticos(args: argparse.Namespace) -> tuple[list[dict], int]:
    lineas: list[dict] = []
    fallos = 0

    codigo: int | None
    with contextlib.redirect_stdout(io.StringIO()):
        try:
            codigo = provisionar_catnet.check_only(
                source_dir=Path(args.source_dir), pesos=Path(args.pesos),
                shim=Path(args.shim), manifiesto=Path(args.manifiesto),
            )
        except provisionar_catnet.ProvisionIncompleta:
            codigo = None
    if codigo == 0:
        lineas.append(_linea("provision", "apto", "ok"))
    else:
        lineas.append(_linea("provision", "no_apto", "provision_incompleta"))
        fallos += 1

    causa = "revision_no_autorizada"
    try:
        manifiesto = ManifiestoCATNet.cargar(args.manifiesto)
        causa = validar_runtime_freeze(manifiesto.runtime_freeze)
    except CATNetError:
        causa = "revision_no_autorizada"
    if causa:
        lineas.append(_linea("manifiesto", "no_apto", causa))
        fallos += 1
    else:
        lineas.append(_linea("manifiesto", "apto", "ok"))

    if os.path.isfile(args.runtime_python) and os.access(args.runtime_python, os.X_OK):
        lineas.append(_linea("envoltorio", "apto", "ok"))
    else:
        lineas.append(_linea("envoltorio", "no_apto", "envoltorio_no_ejecutable"))
        fallos += 1

    if shutil.which("docker"):
        lineas.append(_linea("docker", "apto", "ok"))
    else:
        lineas.append(_linea("docker", "omitido", "docker_ausente"))
    return lineas, fallos


def _config_frontera(args: argparse.Namespace, *, manifiesto: str | None = None):
    return configuracion_validada(
        runtime_dir=args.runtime_dir, runtime_python=args.runtime_python,
        source_dir=args.source_dir, pesos=args.pesos,
        manifiesto=manifiesto or args.manifiesto,
        max_run_seconds=os.environ.get("WORKER_MAX_RUN_SECONDS", "540"),
    )


def _verificar_runtime(args: argparse.Namespace) -> dict:
    check = Path(args.runtime_dir) / "check.py"
    if not check.is_file():
        return _linea("runtime", "no_apto", "dependencia_incompatible")
    pedido = json.dumps({
        "imagen_b64": "", "pesos": args.pesos, "source_dir": args.source_dir,
    }).encode("utf-8")
    entorno = dict(os.environ)
    entorno["CATNET_CHILD_TIMEOUT_MS"] = str(
        (TIMEOUT_RUNTIME_S - MARGEN_ENVOLTORIO_S) * 1000)
    try:
        proc = subprocess.run(
            [args.runtime_python, str(check)], input=pedido,
            capture_output=True, timeout=TIMEOUT_RUNTIME_S, env=entorno,
        )
    except Exception:  # noqa: BLE001
        return _linea("runtime", "no_apto", "contenedor_no_disponible")
    crudas = [linea for linea in (proc.stdout or b"").decode("utf-8", "replace").splitlines()
              if linea.strip()]
    if not crudas:
        return _linea("runtime", "no_apto", "contenedor_no_disponible")
    try:
        respuesta = json.loads(crudas[-1])
    except Exception:  # noqa: BLE001
        return _linea("runtime", "no_apto", "salida_invalida")
    if not isinstance(respuesta, dict) or respuesta.get("ok") is not True:
        codigo = respuesta.get("codigo") if isinstance(respuesta, dict) else None
        return _linea("runtime", "no_apto", codigo or "dependencia_incompatible")
    if (not str(respuesta.get("python", "")).startswith("3.6.")
            or str(respuesta.get("torch")) != "1.1.0"
            or str(respuesta.get("torchvision")) != "0.3.0"):
        return _linea("runtime", "no_apto", "dependencia_incompatible")
    return _linea("runtime", "apto", "ok")


def _inferencia_live(args: argparse.Namespace) -> tuple[list[dict], int]:
    try:
        fixtures = (
            ("inferencia", _jpeg_sintetico()),
            ("inferencia_pedazos", _jpeg_sintetico(LADO_FIXTURE_PEDAZOS)),
        )
    except Exception:  # noqa: BLE001 — Pillow ausente o fixture fallida
        return [_linea("inferencia", "no_apto", "dependencia_incompatible")], 1
    frontera = FronteraCATNet(configuracion=_config_frontera(args))
    lineas: list[dict] = []
    for chequeo, jpeg in fixtures:
        salidas = []
        try:
            for _ in range(args.repetir):
                salidas.append(frontera.inferir(jpeg, mime="image/jpeg"))
        except CATNetError as exc:
            return lineas + [_linea(chequeo, "no_apto", exc.codigo)], 1
        primera = salidas[0]
        if not math.isfinite(primera["indicador"]) or not 0.0 <= primera["indicador"] <= 1.0:
            return lineas + [_linea(chequeo, "no_apto", "salida_invalida")], 1
        if (not primera["mapa_png"].startswith(b"\x89PNG\r\n\x1a\n")
                or primera["ancho_px"] <= 0 or primera["alto_px"] <= 0):
            return lineas + [_linea(chequeo, "no_apto", "salida_invalida")], 1
        for salida in salidas[1:]:
            if (salida["indicador"] != primera["indicador"]
                    or salida["area_sospechosa_pct"] != primera["area_sospechosa_pct"]
                    or salida["mapa_png"] != primera["mapa_png"]):
                return lineas + [
                    _linea(chequeo, "no_apto", "salida_invalida"),
                    _linea("reproducibilidad", "no_apto", "salida_invalida"),
                ], 1
        lineas.append(_linea(chequeo, "apto", "ok"))
    if args.repetir > 1:
        lineas.append(_linea("reproducibilidad", "apto", "ok"))
    return lineas, 0


def _negativos_live(args: argparse.Namespace) -> tuple[list[dict], int]:
    lineas: list[dict] = []
    fallos = 0

    anterior = os.environ.get("CATNET_DOCKER_IMAGE")
    os.environ["CATNET_DOCKER_IMAGE"] = "%s-inexistente" % (args.docker_image or "catnet")
    try:
        try:
            FronteraCATNet(configuracion=_config_frontera(args)).inferir(
                _jpeg_sintetico(), mime="image/jpeg")
            lineas.append(_linea("negativo_imagen", "no_apto", "salida_invalida"))
            fallos += 1
        except CATNetError as exc:
            if exc.codigo == "contenedor_no_disponible":
                lineas.append(_linea("negativo_imagen", "apto", "contenedor_no_disponible"))
            else:
                lineas.append(_linea("negativo_imagen", "no_apto", exc.codigo))
                fallos += 1
    finally:
        if anterior is None:
            os.environ.pop("CATNET_DOCKER_IMAGE", None)
        else:
            os.environ["CATNET_DOCKER_IMAGE"] = anterior

    try:
        FronteraCATNet(configuracion=_config_frontera(args)).inferir(
            b"\xff\xd8\xff\xe0corrupto", mime="image/jpeg")
        lineas.append(_linea("negativo_jpeg", "no_apto", "salida_invalida"))
        fallos += 1
    except CATNetError as exc:
        if exc.codigo in ("fallo_productor", "salida_invalida"):
            lineas.append(_linea("negativo_jpeg", "apto", exc.codigo))
        else:
            lineas.append(_linea("negativo_jpeg", "no_apto", exc.codigo))
            fallos += 1

    ausente = str(Path(args.manifiesto).with_suffix(".ausente.json"))
    try:
        FronteraCATNet(configuracion=_config_frontera(args, manifiesto=ausente)).inferir(
            _jpeg_sintetico(), mime="image/jpeg")
        lineas.append(_linea("negativo_manifiesto", "no_apto", "salida_invalida"))
        fallos += 1
    except CATNetError as exc:
        if exc.codigo == "revision_no_autorizada":
            lineas.append(_linea("negativo_manifiesto", "apto", "revision_no_autorizada"))
        else:
            lineas.append(_linea("negativo_manifiesto", "no_apto", exc.codigo))
            fallos += 1
    return lineas, fallos


def _chequeos_live(args: argparse.Namespace) -> tuple[list[dict], int]:
    if not shutil.which("docker"):
        return [_linea("runtime", "no_apto", "contenedor_no_disponible")], 1
    lineas = [_verificar_runtime(args)]
    fallos = 0 if lineas[0]["estado"] == "apto" else 1
    inferencia, fallos_inferencia = _inferencia_live(args)
    negativos, fallos_negativos = _negativos_live(args)
    lineas += inferencia + negativos
    return lineas, fallos + fallos_inferencia + fallos_negativos


def _parsear(argv=None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--manifiesto", default=str(ROOT / "modelos" / "CATNET_MANIFIESTO.local.json"))
    parser.add_argument("--pesos", default=str(ROOT / "modelos" / "CAT_full_v2.pth.tar"))
    parser.add_argument("--source-dir", default=str(ROOT / "modelos" / "CAT-Net"))
    parser.add_argument("--shim", default=str(RUNTIME_DIR / "catnet_shim.py"))
    parser.add_argument("--runtime-dir", default=str(RUNTIME_DIR))
    parser.add_argument(
        "--runtime-python", default=str(RUNTIME_DIR / "runtime_python_docker.py"))
    parser.add_argument("--docker-image", default=os.environ.get("CATNET_DOCKER_IMAGE", ""))
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--repetir", type=int, default=1)
    return parser.parse_args(argv)


def main(argv=None) -> int:
    args = _parsear(argv)
    if args.repetir < 1:
        print("--repetir debe ser >= 1", file=sys.stderr)
        return SALIDA_CONFIG
    if args.docker_image:
        os.environ["CATNET_DOCKER_IMAGE"] = args.docker_image
    lineas, fallos = _chequeos_estaticos(args)
    if args.live:
        live, fallos_live = _chequeos_live(args)
        lineas += live
        fallos += fallos_live
    for linea in lineas:
        sys.stdout.write(json.dumps(linea, sort_keys=True) + "\n")
    sys.stdout.flush()
    return SALIDA_FALLO if fallos else SALIDA_APTA


if __name__ == "__main__":
    raise SystemExit(main())
