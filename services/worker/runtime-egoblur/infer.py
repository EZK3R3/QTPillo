"""Entrypoint aislado de inferencia EgoBlur Gen2 (T2 del plan).

Corre EXCLUSIVAMENTE bajo el runtime aislado
(services/worker/runtime-egoblur, Python 3.12 + egoblur==2.0.1): usa las
clases oficiales del paquete (EgoblurDetector sobre model.inference con
do_postprocess=False, ScriptedInstances via convert_scripted_instances,
detector_postprocess y NMS de torchvision), espejando el CLI oficial
egoblur-gen2 (camera-rgb, resize 1200/1200).

Protocolo stdin/stdout (JSON, una linea):
  entrada:  {"imagen_b64": "<jpeg/png en base64>", "rostro_jit": "<ruta>",
             "placa_jit": "<ruta>",
             "umbral_rostro": <0..1 opcional>, "umbral_placa": <0..1 opcional>,
             "nms_iou": <0..1 opcional>}
  salida:   {"ok": true, "detecciones": [{"clase": "rostro|placa",
             "bbox_0_1": [x, y, w, h], "confianza": 0..1}],
             "runtime": {"python": ..., "torch": ..., "torchvision": ...,
                         "egoblur": ...}}
  error:    {"ok": false, "codigo": "MODELO_NO_DISPONIBLE|SALIDA_INVALIDA",
             "detalle": "<corto, sin PII>"} + exit 3.

Garantias: sin red (no importa socket/urllib), sin escritura sobre los JIT
(solo lectura via la clase oficial), sin reserializacion, sin cambio de
modo manual del modulo (el estado lo gobierna la ruta oficial), sin PII
en stdout/stderr (solo codigos y duraciones).
"""

from __future__ import annotations

import base64
import binascii
import json
import math
import os
import socket
import sys
import time
import urllib.request

# Umbrales oficiales por defecto (camera-rgb, constantes del paquete).
# Se acepta override por stdin solo dentro de [0, 1].
UMBRAL_ROSTRO_DEFAULT = 0.67416
UMBRAL_PLACA_DEFAULT = 0.74475
# NMS por defecto del CLI oficial de demostracion.
NMS_IOU_DEFAULT = 0.3
# Resize oficial Gen2 (short-edge/min y max).
RESIZE_MIN = 1200
RESIZE_MAX = 1200
CLASES = ("rostro", "placa")
# Techo de pixeles del worker: lado maximo 4096 px de la base, al cuadrado.
LIMITE_PIXELES = 4096 * 4096


class _RedBloqueada(RuntimeError):
    """Señala un intento de red dentro del intérprete aislado."""


def _instalar_bloqueo_red() -> None:
    """Bloquea red en el proceso hijo antes de importar EgoBlur/Torch."""
    def _socket_bloqueado(*args, **kwargs):
        raise _RedBloqueada("red deshabilitada")

    def _urlopen_bloqueado(*args, **kwargs):
        raise _RedBloqueada("red deshabilitada")

    socket.socket = _socket_bloqueado  # type: ignore
    socket.create_connection = _socket_bloqueado  # type: ignore
    urllib.request.urlopen = _urlopen_bloqueado  # type: ignore


def _adaptar_salida_oficial(cajas, scores, clase: str, ancho: int, alto: int) -> list:
    """Convierte cajas XYXY y scores separados de ``FrameDetections``.

    EgoBlur ``EgoblurDetector.run()`` expone únicamente las cajas. La API
    oficial conserva los scores aparte en ``FrameDetections`` después de
    ``inference`` + postprocesamiento/NMS; nunca se interpreta la quinta
    coordenada de una caja como confianza.
    """
    if len(cajas) != len(scores):
        raise RuntimeError("cajas y scores desalineados")
    detecciones = []
    for caja, puntaje in zip(cajas, scores):
        try:
            x0, y0, x1, y1 = (float(v) for v in list(caja))
            confianza = float(puntaje)
        except Exception:
            raise RuntimeError("salida oficial malformada")
        if not _es_finito_01(confianza) or not all(math.isfinite(v) for v in (x0, y0, x1, y1)):
            raise RuntimeError("salida oficial malformada")
        x0 = max(0.0, min(x0, float(ancho - 1)))
        y0 = max(0.0, min(y0, float(alto - 1)))
        x1 = max(0.0, min(x1, float(ancho)))
        y1 = max(0.0, min(y1, float(alto)))
        if x1 <= x0 or y1 <= y0:
            continue
        detecciones.append({
            "clase": clase,
            "bbox_0_1": [x0 / ancho, y0 / alto, (x1 - x0) / ancho, (y1 - y0) / alto],
            "confianza": confianza,
        })
    return detecciones


def _error(codigo: str, detalle: str) -> int:
    sys.stdout.write(json.dumps({"ok": False, "codigo": codigo, "detalle": detalle}) + "\n")
    return 3


def _es_finito_01(valor) -> bool:
    return isinstance(valor, (int, float)) and not isinstance(valor, bool) \
        and math.isfinite(float(valor)) and 0.0 <= float(valor) <= 1.0


def _leer_entrada() -> dict:
    try:
        crudo = sys.stdin.read()
        pedido = json.loads(crudo)
    except Exception:
        raise ValueError("entrada no-JSON")
    if not isinstance(pedido, dict):
        raise ValueError("entrada no-objeto")
    for clave in ("imagen_b64", "rostro_jit", "placa_jit"):
        if not isinstance(pedido.get(clave), str) or not pedido[clave]:
            raise ValueError("campo ausente: %s" % clave)
    for clave in ("umbral_rostro", "umbral_placa", "nms_iou"):
        if clave in pedido and pedido[clave] is not None and not _es_finito_01(pedido[clave]):
            raise ValueError("umbral fuera de rango: %s" % clave)
    return pedido


def _formato_admitido(crudos: bytes) -> bool:
    """JPEG, PNG o WebP por magic bytes: OpenCV no prueba ningun otro decodificador."""
    return (crudos[:3] == b"\xff\xd8\xff"
            or crudos[:8] == b"\x89PNG\r\n\x1a\n"
            or (crudos[:4] == b"RIFF" and crudos[8:12] == b"WEBP"))


def _decodificar_imagen(imagen_b64: str):
    """Decodifica a BGR uint8 HWC (orden oficial). Falla cerrado si no es imagen."""
    # Techo de pixeles de OpenCV antes de cargarlo: el lado maximo de 4096 px
    # del worker, al cuadrado. El padre ya lo envia; esto cubre la invocacion manual.
    os.environ.setdefault("CV_IO_MAX_IMAGE_PIXELS", str(LIMITE_PIXELES))
    import cv2  # type: ignore
    import numpy as np  # type: ignore

    try:
        crudos = base64.b64decode(imagen_b64, validate=True)
    except (binascii.Error, ValueError):
        raise ValueError("base64 invalido")
    if not crudos:
        raise ValueError("imagen vacia")
    if not _formato_admitido(crudos):
        raise ValueError("formato no admitido")
    arreglo = np.asarray(bytearray(crudos), dtype=np.uint8)
    bgr = cv2.imdecode(arreglo, cv2.IMREAD_COLOR)
    if bgr is None or bgr.ndim != 3 or bgr.shape[2] != 3:
        raise ValueError("bytes no decodificables como imagen")
    alto, ancho = int(bgr.shape[0]), int(bgr.shape[1])
    if alto <= 0 or ancho <= 0 or alto * ancho > LIMITE_PIXELES:
        raise ValueError("dimensiones invalidas")
    return bgr


def _a_tensor(bgr):
    """BGR uint8 HWC -> tensor CHW en CPU (orden oficial)."""
    import torch  # type: ignore

    return torch.from_numpy(bgr.transpose(2, 0, 1)).to(torch.device("cpu"))


def _detectar(bgr, ruta_modelo: str, clase: str, umbral: float, nms_iou: float) -> list:
    from gen2.script.constants import RESIZE_MAX_GEN2, RESIZE_MIN_GEN2  # type: ignore
    from gen2.script.detectron2.export.torchscript_patch import patch_instances  # type: ignore
    from gen2.script.predictor import PATCH_INSTANCES_FIELDS, ClassID, EgoblurDetector  # type: ignore

    if not os.path.isfile(ruta_modelo):
        raise FileNotFoundError(ruta_modelo)
    clase_id = ClassID.FACE if clase == "rostro" else ClassID.LICENSE_PLATE
    detector = EgoblurDetector(
        model_path=ruta_modelo,
        device="cpu",
        detection_class=clase_id,
        score_threshold=float(umbral),
        nms_iou_threshold=float(nms_iou),
        resize_aug={"min_size_test": RESIZE_MIN_GEN2, "max_size_test": RESIZE_MAX_GEN2},
    )
    tensor = _a_tensor(bgr)
    # Ejecutar las mismas capas oficiales que ``run`` pero conservar los
    # scores separados que ``run`` descarta al devolver solo XYXY.
    with patch_instances(fields=PATCH_INSTANCES_FIELDS):
        procesada, originales, entrada = detector.pre_process(tensor.unsqueeze(0))
        predicciones = detector.inference(procesada)
        frame = detector.get_detections(
            predicciones, timestamp_s=0.0, stream_id="", rotation_angle=0.0,
            model_input_hw_list=entrada, target_img_hw_list=originales,
        )
    if len(frame) != 1 or frame[0] is None:
        return []
    alto, ancho = int(bgr.shape[0]), int(bgr.shape[1])
    if clase == "rostro":
        cajas, scores = frame[0].face_bboxes, frame[0].face_scores
    else:
        cajas, scores = frame[0].lp_bboxes, frame[0].lp_scores
    return _adaptar_salida_oficial(cajas, scores, clase, ancho, alto)


def _versiones() -> dict:
    python = "%d.%d.%d" % (sys.version_info[0], sys.version_info[1], sys.version_info[2])
    try:
        import torch  # type: ignore
        torch_v = getattr(torch, "__version__", None)
    except Exception:
        torch_v = None
    try:
        from importlib import metadata as _metadata

        def _ver(nombre: str):
            try:
                return _metadata.version(nombre)
            except Exception:
                return None

        egoblur_v = _ver("egoblur")
        torchvision_v = _ver("torchvision")
    except Exception:
        egoblur_v, torchvision_v = None, None
    return {"python": python, "torch": torch_v,
            "torchvision": torchvision_v, "egoblur": egoblur_v}


def main() -> int:
    inicio = time.perf_counter()
    try:
        pedido = _leer_entrada()
    except ValueError as exc:
        return _error("SALIDA_INVALIDA", str(exc))
    if os.environ.get("NEURALMASK_EGOBLUR_TEST_RED") == "1":
        try:
            urllib.request.urlopen("https://example.invalid", timeout=1)
        except _RedBloqueada:
            return _error("SALIDA_INVALIDA", "red deshabilitada")
        return _error("SALIDA_INVALIDA", "bloqueo de red no instalado")
    for clave, funcion in (("rostro_jit", "rostro"), ("placa_jit", "placa")):
        _ = funcion
        if not os.path.isfile(pedido[clave]):
            return _error("MODELO_NO_DISPONIBLE", "jit ausente")
    try:
        bgr = _decodificar_imagen(pedido["imagen_b64"])
    except ValueError as exc:
        return _error("SALIDA_INVALIDA", str(exc))
    except Exception:
        return _error("MODELO_NO_DISPONIBLE", "decodificacion no disponible")
    umbral_rostro = pedido.get("umbral_rostro", UMBRAL_ROSTRO_DEFAULT)
    umbral_placa = pedido.get("umbral_placa", UMBRAL_PLACA_DEFAULT)
    nms_iou = pedido.get("nms_iou", NMS_IOU_DEFAULT)
    try:
        detecciones = []
        detecciones.extend(_detectar(bgr, pedido["rostro_jit"], "rostro",
                                     float(umbral_rostro), float(nms_iou)))
        detecciones.extend(_detectar(bgr, pedido["placa_jit"], "placa",
                                     float(umbral_placa), float(nms_iou)))
    except FileNotFoundError:
        return _error("MODELO_NO_DISPONIBLE", "jit ausente")
    except (RuntimeError, ValueError) as exc:
        return _error("SALIDA_INVALIDA", str(exc)[:80])
    except Exception:
        return _error("MODELO_NO_DISPONIBLE", "inferencia no disponible")
    dur_ms = (time.perf_counter() - inicio) * 1000.0
    sys.stdout.write(json.dumps({
        "ok": True,
        "detecciones": detecciones,
        "runtime": _versiones(),
        "dur_ms": dur_ms,
    }) + "\n")
    return 0


if __name__ == "__main__":
    _instalar_bloqueo_red()
    raise SystemExit(main())
