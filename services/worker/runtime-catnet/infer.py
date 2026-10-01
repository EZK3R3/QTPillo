#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Child aislado de CAT-Net v2 (Python 3.6 / torch 1.1.0 / torchvision 0.3.0).

Recibe una unica linea JSON por stdin, escribe una copia efimera byte-for-byte
del JPEG, ejecuta el modelo CPU-only con la configuracion `CAT_full_v2` y
devuelve el contrato cerrado por stdout. Bloquea sockets y deshabilita CUDA
antes de cualquier carga. Nunca recibe pesos por red ni escribe rutas locales en
la salida.

`ancho_px`/`alto_px` reportan las dimensiones del **mapa PNG emitido** (el
upstream devuelve el mapa a 1/4 de la entrada y el PNG nunca supera
`mapa_max_lado_px`), no las de la imagen de entrada.

El modelo concreto del upstream fijado se aísla en `catnet_shim.py`, un modulo
propio versionado junto a este child. Su contrato (`catnet_shim.v1`) y su
SHA-256 se atestan en `modelos/CATNET_MANIFIESTO.local.json` (`shim_sha256`);
la frontera padre y el provisionador rechazan cualquier hash discordante.
"""
from __future__ import print_function

import base64
import io
import json
import math
import os
import socket
import sys
import tempfile
import time

MAX_LADO_PX = 1024
CORTE_LOCALIZACION = 0.5
CONTRATO_SHIM = "catnet_shim.v1"
# Techo de pixeles del worker (lado maximo 4096 de la base, al cuadrado) y firma
# JPEG: el child solo decodifica JPEG dentro de ese techo, con Pillow 8.4.
LIMITE_PIXELES = 4096 * 4096
FIRMA_JPEG = b"\xff\xd8\xff"


def _salir(payload):
    sys.stdout.write(json.dumps(payload, sort_keys=True) + "\n")
    sys.stdout.flush()
    sys.exit(0 if payload.get("ok") else 1)


def _fallo(codigo):
    _salir({"ok": False, "codigo": codigo})


def _bloquear_red():
    class _SocketBloqueado(object):
        def __init__(self, *args, **kwargs):
            raise RuntimeError("red_bloqueada")

    socket.socket = _SocketBloqueado
    try:
        socket.create_connection = lambda *a, **k: (_ for _ in ()).throw(
            RuntimeError("red_bloqueada"))
    except Exception:
        pass


def _limitar_threads(num_threads):
    limite = max(1, min(8, int(num_threads or 4)))
    os.environ["OMP_NUM_THREADS"] = str(limite)
    os.environ["MKL_NUM_THREADS"] = str(limite)
    return limite


def _cargar_modulo():
    """Carga el shim versionado junto a este child (nunca desde `source_dir`)."""
    try:
        import catnet_shim  # type: ignore
    except Exception:
        return None
    if getattr(catnet_shim, "CONTRATO", None) != CONTRATO_SHIM:
        return None
    if not hasattr(catnet_shim, "cargar_modelo") or not hasattr(catnet_shim, "mapa_manipulacion"):
        return None
    return catnet_shim


def _limitar_decodificacion(image_mod):
    """Techo de pixeles y bomba de descompresion como error en este proceso."""
    import warnings

    image_mod.MAX_IMAGE_PIXELS = LIMITE_PIXELES
    warnings.simplefilter("error", image_mod.DecompressionBombWarning)


def _abrir_jpeg(image_mod, ruta):
    """Abre solo con el decodificador JPEG; ningun otro plugin lee los bytes."""
    try:
        return image_mod.open(ruta, formats=["JPEG"])
    except TypeError:
        # Pillow sin `formats`: la firma JPEG ya se verifico antes de escribir.
        imagen = image_mod.open(ruta)
        if imagen.format != "JPEG":
            imagen.close()
            raise ValueError("formato_no_soportado_catnet")
        return imagen


def _leer_pedido():
    linea = sys.stdin.readline()
    try:
        pedido = json.loads(linea)
    except Exception:
        _fallo("salida_invalida")
    if not isinstance(pedido, dict):
        _fallo("salida_invalida")
    return pedido


def main():
    inicio = time.time()
    pedido = _leer_pedido()
    imagen_b64 = pedido.get("imagen_b64")
    pesos = pedido.get("pesos")
    source_dir = pedido.get("source_dir")
    num_threads = pedido.get("num_threads", 4)
    corte = float(pedido.get("corte_localizacion", CORTE_LOCALIZACION))
    max_lado = int(pedido.get("mapa_max_lado_px", MAX_LADO_PX))
    if not isinstance(imagen_b64, str) or not isinstance(pesos, str) or not os.path.isfile(pesos):
        _fallo("dependencia_incompatible")

    _bloquear_red()
    _limitar_threads(num_threads)
    try:
        import numpy as np
        import torch
        from PIL import Image
    except Exception:
        _fallo("dependencia_incompatible")
    try:
        torch.set_num_threads(max(1, min(8, int(num_threads or 4))))
    except Exception:
        pass
    device = torch.device("cpu")
    if getattr(torch, "cuda", None) is not None:
        torch.cuda.is_available = lambda: False

    shim = _cargar_modulo()
    if shim is None:
        _fallo("dependencia_incompatible")
    try:
        modelo = shim.cargar_modelo(pesos, device, source_dir)
    except Exception:
        _fallo("dependencia_incompatible")

    try:
        crudo = base64.b64decode(imagen_b64, validate=True)
    except Exception:
        _fallo("salida_invalida")
    if not crudo.startswith(FIRMA_JPEG):
        _fallo("formato_no_soportado_catnet")
    _limitar_decodificacion(Image)

    temporal = None
    try:
        # Copia efimera byte-for-byte: no se reencoda (eso fabricaria la huella).
        # Va al directorio temporal que el padre crea, pasa por TMPDIR y borra al
        # terminar, aunque este proceso muera por timeout.
        with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as fh:
            fh.write(crudo)
            temporal = fh.name
        with _abrir_jpeg(Image, temporal) as imagen:
            if imagen.size[0] * imagen.size[1] > LIMITE_PIXELES:
                _fallo("formato_no_soportado_catnet")
            imagen.verify()
        # El shim recibe la copia efimera JPEG byte-for-byte: la huella DCT se
        # mide sobre el original y jamás se reencoda.
        mapa = shim.mapa_manipulacion(modelo, temporal, device)
        mapa = np.asarray(mapa, dtype=np.float64)
        if mapa.ndim != 2 or mapa.size == 0 or not np.isfinite(mapa).all():
            _fallo("salida_invalida")
        planos = mapa.reshape(-1)
        indicador = float(np.percentile(planos, 99))
        if not math.isfinite(indicador) or not 0.0 <= indicador <= 1.0:
            _fallo("salida_invalida")
        area = float((planos >= corte).sum()) * 100.0 / float(planos.size)
        png, ancho_mapa, alto_mapa = _codificar_png(mapa, max_lado)
    except Exception as exc:  # noqa: BLE001
        if (type(exc).__name__ == "ShimIncompatible"
                and getattr(exc, "codigo", "") == "dependencia_incompatible"):
            _fallo("dependencia_incompatible")
        _fallo("fallo_interno")
    finally:
        if temporal and os.path.isfile(temporal):
            try:
                os.remove(temporal)
            except Exception:
                pass

    duracion_ms = (time.time() - inicio) * 1000.0
    _salir({
        "ok": True,
        "revision_codigo": "331b8059c3f55efec1d9075de79dd153413f2061",
        "revision_pesos_sha256": _sha256(pesos),
        "indicador": round(indicador, 6),
        "area_sospechosa_pct": round(area, 6),
        "mapa_png_b64": base64.b64encode(png).decode("ascii"),
        "ancho_px": int(ancho_mapa),
        "alto_px": int(alto_mapa),
        "duracion_ms": round(duracion_ms, 2),
    })


def _sha256(ruta):
    import hashlib
    digest = hashlib.sha256()
    with open(ruta, "rb") as fh:
        while True:
            bloque = fh.read(65536)
            if not bloque:
                break
            digest.update(bloque)
    return digest.hexdigest()


def _codificar_png(mapa, max_lado):
    """PNG lossless del mapa y dimensiones finales emitidas `(ancho, alto)`."""
    import numpy as np
    from PIL import Image
    gris = np.clip(mapa * 255.0, 0, 255).astype(np.uint8)
    imagen = Image.fromarray(gris)
    ancho, alto = imagen.size
    if max(ancho, alto) > max_lado:
        escala = float(max_lado) / float(max(ancho, alto))
        imagen = imagen.resize((max(1, int(ancho * escala)), max(1, int(alto * escala))))
    buffer = io.BytesIO()
    imagen.save(buffer, format="PNG", optimize=False)
    return buffer.getvalue(), int(imagen.size[0]), int(imagen.size[1])


if __name__ == "__main__":
    main()
