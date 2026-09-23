#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""catnet_shim.py — adaptador versionado entre el child aislado CA9 y el
upstream fijado `mjkwon2021/CAT-Net@331b8059c3f55efec1d9075de79dd153413f2061`.

CONTRATO: `catnet_shim.v1`.

Este archivo es código **propio y versionado** del repositorio. No se descarga:
vive junto a `infer.py` en `runtime-catnet/` y su SHA-256 se atesta en
`modelos/CATNET_MANIFIESTO.local.json` (campo `shim_sha256`); el sentinela
versionado `modelos/CATNET_MANIFIESTO.json` lo conserva en `null` como
fail-closed. El provisionador y la frontera padre verifican ese hash antes de
autorizar la ejecución; si no coincide, CAT-Net queda desactivado.

API (contrato cerrado):

- ``cargar_modelo(pesos_ruta, device, source_dir=None) -> handle``
    Carga **una vez por proceso** el modelo `CAT_full_v2` desde el checkout
    exacto (`source_dir` en `sys.path`) y los pesos verificados. Devuelve un
    handle opaco; nunca expone rutas ni pesos por stdout.
- ``mapa_manipulacion(handle, ruta_jpeg, device) -> numpy.ndarray``
    Devuelve el mapa de probabilidad de manipulación por píxel con la semántica
    exacta del upstream: ``softmax(pred, dim=0)[1]``, en gris `(H, W)` y
    `float64`. Solo acepta JPEG; la copia es byte-for-byte (nunca reencoda).
    Si el lado mayor del JPEG supera ``UMBRAL_DIVISION_PX`` (1024), la medición
    se hace por **pedazos deterministas** de ``LADO_PEDAZO_PX`` (1024) px: se
    recorta el tensor upstream `(RGB + DCTvol)` — nunca la imagen —, se corre el
    mismo forward por pedazo y se pega un único mapa con pegado simple, sin
    solape, en orden fila-mayor (y exterior, x interior). El mapa conserva la
    resolución del upstream (`ESCALA_MAPA` = 1/4 de la entrada). Con lado mayor
    ≤ 1024 el camino es el de siempre, sin división.
- ``postprocesar_logits(logits)``
    Núcleo puro y testeable de esa semántica.

Fail-closed: cualquier ausencia de torch/upstream, forma de logits inesperada o
mapa no finito lanza ``ShimIncompatible`` con ``codigo =
"dependencia_incompatible"``; jamás se fabrica un mapa ni un valor neutral.
"""
from __future__ import print_function

import os
import sys

CONTRATO = "catnet_shim.v1"
REVISION_UPSTREAM = "331b8059c3f55efec1d9075de79dd153413f2061"
CONFIGURACION = "CAT_full_v2"
RUTA_CONFIG_UPSTREAM = "experiments/CAT_full.yaml"
BLOQUES_ENTRADA = ("RGB", "DCTvol", "qtable")
CANAL_MANIPULACION = 1
OPCIONES_TEST = ("TEST.FLIP_TEST", "False", "TEST.NUM_SAMPLES", "0")

# División determinista por pedazos: fija y re-atestada (no configurable por
# entorno). Por encima del umbral, el mapa se construye con pedazos de 1024 px
# sin solape, en orden fila-mayor y con pegado simple; se recorta el tensor
# upstream, jamás se reencoda la imagen.
LADO_PEDAZO_PX = 1024
UMBRAL_DIVISION_PX = 1024
# El upstream devuelve el mapa a 1/4 de la entrada: `network_CAT.forward` baja
# la resolución con conv1/conv2 (stride 2) y el flujo DCT reestructura por H//8.
ESCALA_MAPA = 4


class ShimIncompatible(RuntimeError):
    """El shim no puede ejecutar el upstream con la configuración aprobada."""

    codigo = "dependencia_incompatible"


def _asegurar_source_dir(source_dir):
    if not source_dir:
        raise ShimIncompatible("source_dir_ausente")
    ruta = os.path.abspath(source_dir)
    if not os.path.isdir(ruta):
        raise ShimIncompatible("source_dir_inexistente")
    if ruta not in sys.path:
        sys.path.insert(0, ruta)
    return ruta


def postprocesar_logits(logits):
    """``softmax(logits, dim=0)[1]`` con la forma exacta del upstream.

    Acepta logits `(2, H, W)` (o `(1, 2, H, W)`) y devuelve `(H, W)` float64.
    """
    import numpy as np

    arreglo = np.asarray(logits, dtype=np.float64)
    if arreglo.ndim == 4 and arreglo.shape[0] == 1:
        arreglo = arreglo[0]
    if arreglo.ndim != 3 or arreglo.shape[0] != 2:
        raise ShimIncompatible("forma_de_logits_invalida")
    if not np.isfinite(arreglo).all():
        raise ShimIncompatible("mapa_no_finito")
    maximo = arreglo.max(axis=0, keepdims=True)
    exponenciales = np.exp(arreglo - maximo)
    softmax = exponenciales / exponenciales.sum(axis=0, keepdims=True)
    mapa = softmax[CANAL_MANIPULACION]
    if not np.isfinite(mapa).all():
        raise ShimIncompatible("mapa_no_finito")
    return mapa


def cargar_modelo(pesos_ruta, device, source_dir=None, _cargar=None):
    """Carga el modelo aprobado una vez por proceso. Fail-closed."""
    if _cargar is not None:  # costura de test: no altera la ruta de producción
        return _cargar(pesos_ruta, device, source_dir)
    if not pesos_ruta or not os.path.isfile(pesos_ruta):
        raise ShimIncompatible("pesos_ausentes")
    _asegurar_source_dir(source_dir)
    try:
        import argparse

        import torch
        from lib import models as catalogo
        from lib.config import config, update_config
    except Exception:  # noqa: BLE001 — torch/upstream ausente: no se ejecuta
        raise ShimIncompatible("upstream_o_torch_no_disponible")
    try:
        opciones = argparse.Namespace(
            cfg=RUTA_CONFIG_UPSTREAM,
            opts=["TEST.MODEL_FILE", pesos_ruta] + list(OPCIONES_TEST),
        )
        update_config(config, opciones)
        submodulo = getattr(catalogo, str(config.MODEL.NAME))
        red = submodulo.get_seg_model(config)
        checkpoint = torch.load(pesos_ruta, map_location="cpu")
        # Red directa: el upstream envuelve en FullModel(model, criterion) y
        # descarta la loss; el criterion no altera los logits, así que se usa
        # `red` sin ese plumbing y se obtiene el mismo `pred`.
        red.load_state_dict(checkpoint["state_dict"])
        red.eval()
        red.to(device)
    except Exception:  # noqa: BLE001
        raise ShimIncompatible("carga_de_modelo_fallida")
    return {
        "modelo": red,
        "device": device,
        "config": config,
        "contrato": CONTRATO,
        "revision_upstream": REVISION_UPSTREAM,
        "configuracion": CONFIGURACION,
    }


def mapa_manipulacion(handle, ruta_jpeg, device, _inferir=None):
    """Ejecuta el modelo sobre un JPEG y devuelve el mapa `(H, W)` prob. canal 1.

    Con lado mayor > ``UMBRAL_DIVISION_PX`` mide por pedazos deterministas de
    ``LADO_PEDAZO_PX``; con lado mayor ≤ 1024 conserva el camino sin división.
    """
    if not isinstance(handle, dict) or "modelo" not in handle:
        raise ShimIncompatible("handle_invalido")
    if not ruta_jpeg or not os.path.isfile(ruta_jpeg):
        raise ShimIncompatible("original_ausente")
    if _inferir is not None:  # costura de test
        return postprocesar_logits(_inferir(handle, ruta_jpeg, device))
    if _lado_mayor(ruta_jpeg) > UMBRAL_DIVISION_PX:
        return _mapa_por_pedazos(handle, ruta_jpeg, device)
    return postprocesar_logits(_inferir_upstream(handle, ruta_jpeg, device))


def _tensor_upstream(handle, ruta_jpeg):
    """Tensor `(RGB + DCTvol, H, W)` y qtable del JPEG, copiado byte-for-byte."""
    import tempfile

    try:
        import torch  # noqa: F401 — torch ausente debe fallar cerrado, igual que hoy
        from Splicing.data.dataset_arbitrary import arbitrary
    except Exception:  # noqa: BLE001
        raise ShimIncompatible("upstream_o_torch_no_disponible")
    temporal = tempfile.mkdtemp(prefix="catnet-input-")
    entrada = os.path.join(temporal, "input")
    os.makedirs(entrada)
    destino = os.path.join(entrada, "evidencia.jpg")
    try:
        with open(ruta_jpeg, "rb") as origen, open(destino, "wb") as copia:
            copia.write(origen.read())  # copia byte-for-byte, jamás reencoda
        dataset = arbitrary(
            crop_size=None, grid_crop=True, blocks=BLOQUES_ENTRADA,
            DCT_channels=1, tamp_list=os.path.join(entrada, "*"),
            read_from_jpeg=True,
        )
        if len(dataset.tamp_list) != 1:
            raise ShimIncompatible("entrada_no_unica")
        tensor, _, qtable = dataset.get_tamp(0)
        return tensor, qtable
    except ShimIncompatible:
        raise
    except Exception:  # noqa: BLE001
        raise ShimIncompatible("inferencia_fallida")
    finally:
        import shutil

        shutil.rmtree(temporal, ignore_errors=True)


def _forward_upstream(handle, tensor, qtable, device):
    """Un forward exacto `(x, qtable)` sobre el tensor recibido. Devuelve logits."""
    try:
        import torch
    except Exception:  # noqa: BLE001
        raise ShimIncompatible("upstream_o_torch_no_disponible")
    modelo = handle["modelo"]
    try:
        modelo.eval()
        with torch.no_grad():
            # Red directa: el label no participa; forward exacto (x, qtable).
            pred = modelo(
                tensor.unsqueeze(0).to(device),
                qtable.unsqueeze(0).to(device),
            )
        return torch.squeeze(pred, 0).cpu().numpy()
    except ShimIncompatible:
        raise
    except Exception:  # noqa: BLE001
        raise ShimIncompatible("inferencia_fallida")


def _inferir_upstream(handle, ruta_jpeg, device):
    """Adapta el `tools/infer.py` del upstream a un único JPEG ya copiado."""
    tensor, qtable = _tensor_upstream(handle, ruta_jpeg)
    return _forward_upstream(handle, tensor, qtable, device)


def _lado_mayor(ruta_jpeg):
    """Lado mayor del JPEG según su encabezado; 0 si no se puede leer.

    Un 0 nunca divide: la imagen ilegible falla después en el camino sin
    división, con el mismo error seguro que hoy.
    """
    try:
        from PIL import Image

        with Image.open(ruta_jpeg) as imagen:
            ancho, alto = imagen.size
        return max(int(ancho), int(alto))
    except Exception:  # noqa: BLE001
        return 0


def _grilla_pedazos(alto, ancho):
    """Pedazos `(y0, y1, x0, x1)`: fila-mayor, sin solape, cobertura exacta."""
    return [
        (y0, min(y0 + LADO_PEDAZO_PX, alto), x0, min(x0 + LADO_PEDAZO_PX, ancho))
        for y0 in range(0, alto, LADO_PEDAZO_PX)
        for x0 in range(0, ancho, LADO_PEDAZO_PX)
    ]


def _mapa_por_pedazos(handle, ruta_jpeg, device):
    """Mapa completo por pedazos deterministas sobre el tensor upstream.

    El recorte es del tensor (nunca de la imagen): RGB es un recorte de píxeles
    y `DCTvol` se calcula por posición desde los coeficientes indexados por
    bloque, así que el recorte alineado a 8 px es equivalente exacto. El pegado
    es simple y sin solape; el mapa conserva la resolución del upstream (1/4).
    """
    import numpy as np

    tensor, qtable = _tensor_upstream(handle, ruta_jpeg)
    alto, ancho = int(tensor.shape[1]), int(tensor.shape[2])
    mapa = np.zeros((alto // ESCALA_MAPA, ancho // ESCALA_MAPA), dtype=np.float64)
    for y0, y1, x0, x1 in _grilla_pedazos(alto, ancho):
        logits = _forward_upstream(handle, tensor[:, y0:y1, x0:x1], qtable, device)
        if logits.shape != (
            2, (y1 - y0) // ESCALA_MAPA, (x1 - x0) // ESCALA_MAPA,
        ):
            raise ShimIncompatible("forma_de_logits_invalida")
        mapa[
            y0 // ESCALA_MAPA:y1 // ESCALA_MAPA,
            x0 // ESCALA_MAPA:x1 // ESCALA_MAPA,
        ] = postprocesar_logits(logits)
    return mapa


__all__ = [
    "BLOQUES_ENTRADA",
    "CANAL_MANIPULACION",
    "CONFIGURACION",
    "CONTRATO",
    "ESCALA_MAPA",
    "LADO_PEDAZO_PX",
    "REVISION_UPSTREAM",
    "ShimIncompatible",
    "UMBRAL_DIVISION_PX",
    "cargar_modelo",
    "mapa_manipulacion",
    "postprocesar_logits",
]
