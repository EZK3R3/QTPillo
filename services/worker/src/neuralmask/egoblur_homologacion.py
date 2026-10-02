"""NeuralMask EgoBlur: homologacion runtime JIT + contrato (T3 del plan).

Carga los JIT en CPU via torch, prepara la entrada de forma determinista
(D-A2), mapea al contrato de detecciones y valida la salida. Sin ONNX,
sin descarga en runtime, sin PII en logs.

Convenciones: snake_case, docstrings ES fail-closed, stdlib primero,
PIL opcional _intentar_*, solo NeuralMaskError/CODIGOS_ERROR.
"""

from __future__ import annotations

import math
import os
import struct
import time
import uuid

from neuralmask.imagen_segura import decodificar_rgb
from neuralmask.redaccion import NeuralMaskError, log_neuralmask

UMBRALES_MINIMOS = {"rostro": 0.85, "placa": 0.80}
UMBRALES_VERSION = "v1-provisional"
SPDX_ACEPTADOS = ("Apache-2.0",)
MODELO_CLAVE = "redaccion-egoblur-gen2"
MODELO_VERSION = "gen2"
MAX_DETECCIONES = 64
BACKEND_ESPERADO = "egoblur-jit"
RUNTIME_NOMBRE = "egoblur-jit"

FUENTE_LOG = "egoblur-homologacion"

CLASES_VALIDAS = ("rostro", "placa")


def _intentar_pil():
    try:
        from PIL import Image  # type: ignore

        return Image
    except Exception:
        return None


def _intentar_torch():
    try:
        import torch  # type: ignore

        return torch
    except Exception:
        return None


def resolver_config() -> dict:
    """Lee la configuracion desde entorno. Backend distinto → SALIDA_INVALIDA.

    Exige EGOBLUR_RUNTIME_DIR (sin default oculto); ausente →
    MODELO_NO_DISPONIBLE reintentable. EGOBLUR_RUNTIME_PYTHON deriva a
    <runtime-dir>/.venv/bin/python. NEURALMASK_EGOBLUR_TIMEOUT_MS acepta el
    alias heredado NEURALMASK_TIMEOUT_MS como alternativa.
    """
    ref = str(uuid.uuid4())
    backend = os.environ.get("NEURALMASK_EGOBLUR_BACKEND", BACKEND_ESPERADO)
    if backend != BACKEND_ESPERADO:
        log_neuralmask(FUENTE_LOG, ref, "backend rechazado codigo=SALIDA_INVALIDA")
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    timeout_crudo = os.environ.get("NEURALMASK_EGOBLUR_TIMEOUT_MS")
    if timeout_crudo is None or not str(timeout_crudo).strip():
        timeout_crudo = os.environ.get("NEURALMASK_TIMEOUT_MS", "15000")
    try:
        timeout_ms = int(timeout_crudo)
    except Exception:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    runtime_dir = os.environ.get("EGOBLUR_RUNTIME_DIR", "")
    if not runtime_dir:
        log_neuralmask(FUENTE_LOG, ref, "runtime ausente codigo=MODELO_NO_DISPONIBLE")
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    runtime_python = os.environ.get(
        "EGOBLUR_RUNTIME_PYTHON",
        os.path.join(runtime_dir, ".venv", "bin", "python"),
    )
    return {
        "rostro_jit": os.environ.get("NEURALMASK_EGOBLUR_ROSTRO_JIT", "./modelos/egoblur-gen2-rostro.jit"),
        "placa_jit": os.environ.get("NEURALMASK_EGOBLUR_PLACA_JIT", "./modelos/egoblur-gen2-placa.jit"),
        "version": os.environ.get("NEURALMASK_EGOBLUR_VERSION", "gen2"),
        "manifiesto": os.environ.get("NEURALMASK_EGOBLUR_MANIFIESTO", "./modelos/MANIFIESTO.json"),
        "timeout_ms": timeout_ms,
        "backend": backend,
        "runtime_dir": runtime_dir,
        "runtime_python": runtime_python,
    }


def leer_versiones_runtime() -> dict:
    """Estampa las versiones del runtime AISLADO y exige las oficiales exactas.

    Interroga a EGOBLUR_RUNTIME_DIR via check.py (nunca importa torch en el
    worker para esta capacidad). Runtime ausente o versiones distintas de
    3.12.x/2.0.1/2.9.1/0.24.1 → MODELO_NO_DISPONIBLE reintentable.
    """
    from neuralmask.egoblur_frontera_aislada import resolver_runtime, verificar_runtime

    ref = str(uuid.uuid4())
    try:
        runtime = resolver_runtime()
    except NeuralMaskError:
        raise
    except Exception:
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    try:
        timeout_crudo = os.environ.get("NEURALMASK_EGOBLUR_TIMEOUT_MS")
        if timeout_crudo is None or not str(timeout_crudo).strip():
            timeout_crudo = os.environ.get("NEURALMASK_TIMEOUT_MS", "15000")
        timeout_ms = int(timeout_crudo)
    except Exception:
        timeout_ms = 15000
    versiones = verificar_runtime(runtime, timeout_ms)
    return {
        "nombre": RUNTIME_NOMBRE,
        "torch": versiones.get("torch"),
        "egoblur": versiones.get("egoblur"),
        "python": versiones.get("python"),
        "torchvision": versiones.get("torchvision"),
    }


def cargar_artefacto(ruta: str, ref_ejecucion: str = ""):
    """Carga un JIT en CPU y lo deja en eval. Fail-closed por tipo de fallo."""
    ref = ref_ejecucion or str(uuid.uuid4())
    if not isinstance(ruta, str) or not ruta:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if ruta.endswith(".onnx"):
        log_neuralmask(FUENTE_LOG, ref, "formato fuera de alcance codigo=SALIDA_INVALIDA detalle=onnx-fuera-de-alcance")
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if not os.path.exists(ruta):
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    torch = _intentar_torch()
    if torch is None:
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", False, ref)
    try:
        modulo = torch.jit.load(ruta, map_location="cpu")
        modulo.eval()
    except Exception:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    return modulo


def _tamano_objetivo(modelo) -> tuple:
    """Resuelve el tamano de entrada desde el modelo (D-A2).

    expected_input_size > input_size > nativo (resize=none).
    Tamano fijo declarado sin valores → SALIDA_INVALIDA.
    """
    if isinstance(modelo, dict):
        esperado = modelo.get("expected_input_size")
        if esperado is None:
            esperado = modelo.get("input_size")
        if esperado is not None:
            try:
                w, h = int(esperado[0]), int(esperado[1])
            except Exception:
                raise NeuralMaskError("SALIDA_INVALIDA", False, str(uuid.uuid4()))
            if w <= 0 or h <= 0:
                raise NeuralMaskError("SALIDA_INVALIDA", False, str(uuid.uuid4()))
            return (w, h, True)
        if modelo.get("tamano_fijo") is True:
            raise NeuralMaskError("SALIDA_INVALIDA", False, str(uuid.uuid4()))
        for clave in ("expected_input", "tamano_entrada", "input_shape"):
            candidato = modelo.get(clave)
            if candidato is not None:
                try:
                    w, h = int(candidato[0]), int(candidato[1])
                except Exception:
                    raise NeuralMaskError("SALIDA_INVALIDA", False, str(uuid.uuid4()))
                if w <= 0 or h <= 0:
                    raise NeuralMaskError("SALIDA_INVALIDA", False, str(uuid.uuid4()))
                return (w, h, True)
    for attr in ("expected_input_size", "input_size"):
        if not isinstance(modelo, dict) and hasattr(modelo, attr):
            try:
                candidato = getattr(modelo, attr)
                w, h = int(candidato[0]), int(candidato[1])
            except Exception:
                continue
            if w > 0 and h > 0:
                return (w, h, True)
    return (0, 0, False)


def preparar_entrada(imagen_bytes: bytes, ancho: int, alto: int, modelo=None, *,
                     permitir_fixture: bool = False) -> tuple:
    """Prepara la entrada RGB float32 CHW en [0,1] (D-A2).

    Modo real (defecto): decodifica con PIL (decoder real). Sin PIL →
    MODELO_NO_DISPONIBLE fail-closed; bytes no decodificables →
    SALIDA_INVALIDA. Jamas degrada automaticamente al fixture crudo.

    Modo fixture (solo harness interno): `permitir_fixture=True` habilita
    de forma declarada el fixture crudo `>II+RGB`, con independencia de
    PIL (ni siquiera se consulta). Solo lo usa la homologacion
    sintetica/harness via `homologar_artefacto()`; no se expone a
    usuario/env (sin flag CLI ni env).

    Retorna (tensor, preparacion). Tensor es dict {forma, dtype, rgb}
    (o tensor real bajo clave 'torch' si torch esta disponible).
    """
    ref = str(uuid.uuid4())
    if not imagen_bytes:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if permitir_fixture is True:
        try:
            if len(imagen_bytes) < 8:
                raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
            ancho_f, alto_f = struct.unpack(">II", imagen_bytes[:8])
            rgb = imagen_bytes[8:]
            if ancho_f <= 0 or alto_f <= 0 or len(rgb) != ancho_f * alto_f * 3:
                raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
            ancho, alto = ancho_f, alto_f
            decodificacion = "fixture-crudo"
        except NeuralMaskError:
            raise
        except Exception:
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        image_mod = None
    else:
        image_mod = _intentar_pil()
        if image_mod is None:
            raise NeuralMaskError("MODELO_NO_DISPONIBLE", False, ref)
        import io

        try:
            # Solo JPEG/PNG/WebP dentro del techo de píxeles.
            img = decodificar_rgb(imagen_bytes)
            ancho_real, alto_real = img.size
            rgb = img.tobytes()
            decodificacion = "pil"
        except Exception:
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        ancho, alto = ancho_real, alto_real
    objetivo = _tamano_objetivo(modelo)
    if objetivo[2]:
        w_obj, h_obj = objetivo[0], objetivo[1]
        resize = "%dx%d" % (w_obj, h_obj)
        tamano_entrada = [w_obj, h_obj]
    else:
        resize = "none"
        tamano_entrada = [ancho, alto]
    tensor = {"forma": [1, 3, tamano_entrada[1], tamano_entrada[0]], "dtype": "float32", "rgb": rgb}
    torch = _intentar_torch()
    if torch is not None and image_mod is not None:
        try:
            import io as _io

            img2 = image_mod.open(_io.BytesIO(imagen_bytes)).convert("RGB")
            if resize != "none":
                img2 = img2.resize((tamano_entrada[0], tamano_entrada[1]))
            pix = list(img2.tobytes())
            vals = [v / 255.0 for v in pix]
            t = torch.tensor(vals, dtype=torch.float32)
            t = t.view(tamano_entrada[1], tamano_entrada[0], 3).permute(2, 0, 1).unsqueeze(0)
            tensor["torch"] = t
        except Exception:
            pass
    preparacion = {
        "decodificacion": decodificacion,
        "color": "RGB",
        "dtype": "float32",
        "rango": [0, 1],
        "resize": resize,
        "tamano_entrada": tamano_entrada,
    }
    return tensor, preparacion


def ejecutar_artefacto(modulo, tensor, timeout_ms: int = 15000):
    """Ejecuta el artefacto con tope de tiempo. Expira → TIMEOUT reintentable."""
    ref = str(uuid.uuid4())
    try:
        timeout_ms = int(timeout_ms)
    except Exception:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    inicio = time.perf_counter()
    try:
        entrada = tensor.get("torch", tensor) if isinstance(tensor, dict) else tensor
        if hasattr(modulo, "forward"):
            salida = modulo.forward(entrada)
        else:
            salida = modulo(entrada)
    except NeuralMaskError:
        raise
    except Exception:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    dur_ms = (time.perf_counter() - inicio) * 1000.0
    if dur_ms > timeout_ms:
        raise NeuralMaskError("TIMEOUT", True, ref)
    return salida


def _es_finito_01(valor) -> bool:
    return isinstance(valor, float) and math.isfinite(valor) and 0.0 <= valor <= 1.0


def _bbox_valida_egoblur(bbox) -> bool:
    if not isinstance(bbox, (list, tuple)) or len(bbox) != 4:
        return False
    for v in bbox:
        if not isinstance(v, (int, float)) or isinstance(v, bool):
            return False
        if not math.isfinite(float(v)):
            return False
    x, y, w, h = [float(v) for v in bbox]
    return 0.0 <= x <= 1.0 and 0.0 <= y <= 1.0 and w > 0 and h > 0 and x + w <= 1.0 + 1e-9 and y + h <= 1.0 + 1e-9


def mapear_a_contrato(salida_cruda, funcion: str) -> list:
    """Mapea la salida cruda al contrato. Rechaza ajenos, NaN/Inf y vehiculo_id.

    Fail-closed: solo se acepta salida de tipo `list`; cualquier otro tipo
    (tensor, tupla, dict, bytes, None) eleva SALIDA_INVALIDA sin convertirlo
    a lista vacia.
    """
    ref = str(uuid.uuid4())
    if funcion not in CLASES_VALIDAS:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if not isinstance(salida_cruda, list):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    mapeadas: list = []
    for item in salida_cruda:
        if not isinstance(item, dict):
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        if "vehiculo_id" in item:
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        for clave_texto in ("texto", "texto_placa", "ocr", "transcripcion"):
            if clave_texto in item:
                raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        clase = item.get("clase", funcion)
        if clase != funcion:
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        bbox = item.get("bbox")
        confianza = item.get("confianza")
        if not _bbox_valida_egoblur(bbox):
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        if not _es_finito_01(confianza):
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        mapeadas.append({
            "clase": funcion,
            "bbox": [float(v) for v in bbox],
            "confianza": float(confianza),
            "modelo_clave": MODELO_CLAVE,
            "modelo_version": MODELO_VERSION,
        })
    if len(mapeadas) > MAX_DETECCIONES:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    return mapeadas


def validar_salida(detecciones, funcion: str) -> bool:
    """Valida forma cerrada del contrato para la funcion indicada."""
    if funcion not in CLASES_VALIDAS:
        return False
    if not isinstance(detecciones, list) or len(detecciones) > MAX_DETECCIONES:
        return False
    for det in detecciones:
        if not isinstance(det, dict):
            return False
        if "vehiculo_id" in det:
            return False
        for clave_texto in ("texto", "texto_placa", "ocr", "transcripcion"):
            if clave_texto in det:
                return False
        if det.get("clase") != funcion:
            return False
        if not _bbox_valida_egoblur(det.get("bbox")):
            return False
        if not _es_finito_01(det.get("confianza", None) if isinstance(det.get("confianza"), float) else (float(det["confianza"]) if isinstance(det.get("confianza"), int) and not isinstance(det.get("confianza"), bool) else None)):
            if not (isinstance(det.get("confianza"), int) and not isinstance(det.get("confianza"), bool) and 0 <= det["confianza"] <= 1):
                return False
        if det.get("modelo_clave") != MODELO_CLAVE:
            return False
        if det.get("modelo_version") != MODELO_VERSION:
            return False
    return True


def _sha16_de_archivo(ruta: str) -> str:
    import hashlib as _hl

    try:
        digest = _hl.sha256()
        with open(ruta, "rb") as fh:
            while True:
                bloque = fh.read(65536)
                if not bloque:
                    break
                digest.update(bloque)
        return digest.hexdigest()[:16] + "…"
    except Exception:
        return "pendiente"


def _sonda_bmp_no_sensible(ancho: int = 320, alto: int = 240) -> bytes:
    """Sonda de imagen determinista no-sensible (gradiente BMP, stdlib puro).

    Ejerce la ruta oficial real (decodificacion BGR -> resize -> inference)
    sin fotos reales ni PII: el patron es fijo y no contiene informacion
    personal. Solo la usa el camino aislado de `homologar_artefacto()`.
    """
    import struct as _struct

    fila = bytearray()
    for y in range(alto):
        for x in range(ancho):
            fila.append((x * 3 + y * 5) % 256)
            fila.append((x * 7 + y * 11) % 256)
            fila.append((x * 13 + y * 17) % 256)
        while len(fila) % 4:
            fila.append(0)
    # BMP 24-bit bottom-up: las filas se almacenan de abajo hacia arriba.
    cuerpo = bytes(fila)
    paso = len(cuerpo) // alto
    invertido = b"".join(cuerpo[i * paso:(i + 1) * paso] for i in range(alto - 1, -1, -1))
    tam = 54 + len(invertido)
    cabecera = _struct.pack("<2sIHHI", b"BM", tam, 0, 0, 54)
    info = _struct.pack("<IIIHHIIIIII", 40, ancho, alto, 1, 24, 0,
                        len(invertido), 2835, 2835, 0, 0)
    return cabecera + info + invertido


def homologar_artefacto(funcion: str, config: dict | None = None) -> dict:
    """Homologa un artefacto JIT via la frontera aislada (ruta oficial real).

    Camino real (defecto): exige el runtime aislado con versiones exactas,
    verifica identidad de ambos JIT contra el manifiesto operativo y ejecuta
    la sonda no-sensible por el protocolo oficial (BGR uint8, inference,
    ScriptedInstances, post oficial + NMS). Sin runtime en entorno ni en
    config → no_homologado/MODELO_NO_DISPONIBLE sin importar torch en el
    worker.

    Camino harness (solo tests internos): `config["harness_sintetico"] is
    True` conserva el recorrido sintético con fixture crudo para fijar el
    contrato fail-closed sin pesos. Nunca se expone a env/CLI/smoke.

    Retorna {funcion, estado, runtime, preparacion, version, sha16, dur_ms}.
    Jamas usa red: solo lee los JIT locales ya provisionados.
    """
    ref = str(uuid.uuid4())
    inicio = time.perf_counter()
    if funcion not in CLASES_VALIDAS:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    try:
        cfg = dict(config) if isinstance(config, dict) else resolver_config()
    except NeuralMaskError as exc:
        dur_ms = (time.perf_counter() - inicio) * 1000.0
        return {"funcion": funcion, "estado": "no_homologado", "codigo": exc.codigo,
                "runtime": {"nombre": RUNTIME_NOMBRE}, "preparacion": {},
                "version": MODELO_VERSION, "sha16": "pendiente",
                "dur_ms": dur_ms}
    if cfg.get("backend", BACKEND_ESPERADO) != BACKEND_ESPERADO:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if cfg.get("harness_sintetico") is True:
        return _homologar_harness(funcion, cfg, ref, inicio)
    return _homologar_aislado(funcion, cfg, ref, inicio)


def _homologar_aislado(funcion: str, cfg: dict, ref: str, inicio: float) -> dict:
    """Veredicto real via frontera aislada con sonda no-sensible."""
    rostro_jit = cfg.get("rostro_jit") or ""
    placa_jit = cfg.get("placa_jit") or ""
    ruta = rostro_jit if funcion == "rostro" else placa_jit
    version = cfg.get("version", MODELO_VERSION)
    manifiesto = cfg.get("manifiesto") or ""
    try:
        timeout_ms = int(cfg.get("timeout_ms", 15000))
    except Exception:
        dur_ms = (time.perf_counter() - inicio) * 1000.0
        return {"funcion": funcion, "estado": "no_homologado", "codigo": "SALIDA_INVALIDA",
                "runtime": {"nombre": RUNTIME_NOMBRE}, "preparacion": {},
                "version": version, "sha16": _sha16_de_archivo(ruta),
                "dur_ms": dur_ms}

    def _fallo(codigo: str, runtime: dict, preparacion: dict) -> dict:
        return {"funcion": funcion, "estado": "no_homologado", "codigo": codigo,
                "runtime": runtime, "preparacion": preparacion,
                "version": version, "sha16": _sha16_de_archivo(ruta),
                "dur_ms": (time.perf_counter() - inicio) * 1000.0}

    try:
        runtime = leer_versiones_runtime()
    except NeuralMaskError as exc:
        return _fallo(exc.codigo, {"nombre": RUNTIME_NOMBRE}, {})
    from neuralmask.egoblur_frontera_aislada import inferir_par

    preparacion = {"decodificacion": "bmp-sonda-no-sensible", "color": "BGR",
                   "dtype": "uint8",
                   "resize": "oficial-ResizeShortestEdge-1200",
                   "via": "frontera-aislada"}
    try:
        sonda = _sonda_bmp_no_sensible()
        detecciones = inferir_par(sonda, rostro_jit=rostro_jit, placa_jit=placa_jit,
                                  manifiesto=manifiesto, timeout_ms=timeout_ms,
                                  version=version)
        propias = [d for d in detecciones if d.get("clase") == funcion]
        ok = validar_salida(propias, funcion)
    except NeuralMaskError as exc:
        return _fallo(exc.codigo, runtime, preparacion)
    dur_ms = (time.perf_counter() - inicio) * 1000.0
    if not ok:
        return {"funcion": funcion, "estado": "no_homologado", "codigo": "SALIDA_INVALIDA",
                "runtime": runtime, "preparacion": preparacion,
                "version": version, "sha16": _sha16_de_archivo(ruta),
                "dur_ms": dur_ms}
    log_neuralmask(FUENTE_LOG, ref, "homologado artefacto=%s via=frontera-aislada" % funcion)
    return {"funcion": funcion, "estado": "homologado", "codigo": "ok",
            "runtime": runtime, "preparacion": preparacion,
            "version": version, "sha16": _sha16_de_archivo(ruta),
            "dur_ms": dur_ms}


def _homologar_harness(funcion: str, cfg: dict, ref: str, inicio: float) -> dict:
    """Recorrido sintetico interno (harness): fixture crudo + JIT fake.

    Solo lo usan los tests de contrato via `harness_sintetico=True`
    (opt-in declarado). Preserva las funciones de compat interna
    (cargar_artefacto / preparar_entrada / ejecutar_artefacto).
    """
    ruta = cfg.get("rostro_jit") if funcion == "rostro" else cfg.get("placa_jit")
    version = cfg.get("version", MODELO_VERSION)
    timeout_ms = int(cfg.get("timeout_ms", 15000))
    try:
        runtime = leer_versiones_runtime()
    except NeuralMaskError as exc:
        dur_ms = (time.perf_counter() - inicio) * 1000.0
        return {"funcion": funcion, "estado": "no_homologado", "codigo": exc.codigo,
                "runtime": {"nombre": RUNTIME_NOMBRE}, "preparacion": {},
                "version": version, "sha16": _sha16_de_archivo(ruta or ""),
                "dur_ms": dur_ms}
    try:
        modulo = cargar_artefacto(ruta or "", ref)
    except NeuralMaskError as exc:
        dur_ms = (time.perf_counter() - inicio) * 1000.0
        return {"funcion": funcion, "estado": "no_homologado", "codigo": exc.codigo,
                "runtime": runtime, "preparacion": {},
                "version": version, "sha16": _sha16_de_archivo(ruta or ""),
                "dur_ms": dur_ms}
    import struct as _struct

    ancho, alto = 64, 48
    buf = bytearray(ancho * alto * 3)
    for y in range(alto):
        for x in range(ancho):
            o = (y * ancho + x) * 3
            buf[o] = (x * 3 + y * 5) % 256
            buf[o + 1] = (x * 7 + y * 11) % 256
            buf[o + 2] = (x * 13 + y * 17) % 256
    fixture = _struct.pack(">II", ancho, alto) + bytes(buf)
    try:
        tensor, preparacion = preparar_entrada(fixture, ancho, alto, None, permitir_fixture=True)
    except NeuralMaskError as exc:
        dur_ms = (time.perf_counter() - inicio) * 1000.0
        return {"funcion": funcion, "estado": "no_homologado", "codigo": exc.codigo,
                "runtime": runtime, "preparacion": {},
                "version": version, "sha16": _sha16_de_archivo(ruta or ""),
                "dur_ms": dur_ms}
    try:
        salida = ejecutar_artefacto(modulo, tensor, timeout_ms)
        if not isinstance(salida, list):
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        mapeadas = mapear_a_contrato(salida, funcion)
        ok = validar_salida(mapeadas, funcion)
    except NeuralMaskError as exc:
        dur_ms = (time.perf_counter() - inicio) * 1000.0
        return {"funcion": funcion, "estado": "no_homologado", "codigo": exc.codigo,
                "runtime": runtime, "preparacion": preparacion,
                "version": version, "sha16": _sha16_de_archivo(ruta or ""),
                "dur_ms": dur_ms}
    dur_ms = (time.perf_counter() - inicio) * 1000.0
    if not ok:
        return {"funcion": funcion, "estado": "no_homologado", "codigo": "SALIDA_INVALIDA",
                "runtime": runtime, "preparacion": preparacion,
                "version": version, "sha16": _sha16_de_archivo(ruta or ""),
                "dur_ms": dur_ms}
    log_neuralmask(FUENTE_LOG, ref, "homologado artefacto=%s" % funcion)
    return {"funcion": funcion, "estado": "homologado", "codigo": "ok",
            "runtime": runtime, "preparacion": preparacion,
            "version": version, "sha16": _sha16_de_archivo(ruta or ""),
            "dur_ms": dur_ms}


def _smoke_por_funcion(resultados_smoke: dict) -> dict:
    """Normaliza resultados_smoke a {rostro: {...}, placa: {...}}."""
    salida = {"rostro": {}, "placa": {}}
    if not isinstance(resultados_smoke, dict):
        return salida
    if "resultados" in resultados_smoke and isinstance(resultados_smoke["resultados"], dict):
        fuente = resultados_smoke["resultados"]
    else:
        fuente = resultados_smoke
    for funcion in ("rostro", "placa"):
        entry = fuente.get(funcion)
        salida[funcion] = dict(entry) if isinstance(entry, dict) else {}
    if isinstance(resultados_smoke.get("bytes_ok"), dict):
        for funcion in ("rostro", "placa"):
            if funcion in resultados_smoke["bytes_ok"]:
                salida[funcion]["bytes_ok"] = resultados_smoke["bytes_ok"][funcion]
    return salida


def agrupar_resultados_smoke(resultados: list) -> dict:
    """Adapta la salida del smoke al contrato que consume `evaluar_gate()`.

    El script `smoke_egoblur.py` emite un dict por artefacto (uno por linea
    JSON en stdout) con clave `artefacto`; el gate consume un dict indexado
    por funcion `{rostro: {...}, placa: {...}}` con `bytes_ok`,
    `salida_valida`, `smoke_ok`, `homologado`, `estado`, `runtime` y `ruta`.
    Entradas no-dict o de funcion ajena se ignoran (fail-closed: el gate las
    ve como condicion falsa, jamas como aptas).
    """
    agrupados: dict = {}
    if isinstance(resultados, dict):
        return _smoke_por_funcion(resultados)
    for entry in resultados or []:
        if not isinstance(entry, dict):
            continue
        funcion = entry.get("artefacto", entry.get("funcion"))
        if funcion in ("rostro", "placa") and funcion not in agrupados:
            agrupados[funcion] = dict(entry)
    return _smoke_por_funcion({"resultados": agrupados})


def _manifiesto_completo(manifiesto: dict) -> bool:
    if not isinstance(manifiesto, dict):
        return False
    arts = manifiesto.get("artefactos")
    if not isinstance(arts, list) or len(arts) != 2:
        return False
    vistos = set()
    for art in arts:
        if not isinstance(art, dict):
            return False
        funcion = art.get("funcion")
        if funcion not in ("rostro", "placa") or funcion in vistos:
            return False
        vistos.add(funcion)
        for campo in ("url_directa", "sha256", "tamano_bytes", "version"):
            if art.get(campo) is None:
                return False
        lic = art.get("licencia")
        if not isinstance(lic, dict) or lic.get("spdx") is None:
            return False
        runtime = art.get("runtime")
        if not isinstance(runtime, dict) or runtime.get("nombre") is None:
            return False
    return vistos == {"rostro", "placa"}


def _latencia_valida(nodo) -> bool:
    if not isinstance(nodo, dict):
        return False
    for clave in ("p50_ms", "p95_ms"):
        valor = nodo.get(clave)
        if isinstance(valor, bool):
            return False
        try:
            numero = float(valor)
        except Exception:
            return False
        if not math.isfinite(numero) or numero <= 0:
            return False
    return True


def _latencia_reportada(informe_eval: dict) -> bool:
    if not isinstance(informe_eval, dict):
        return False
    latencias = informe_eval.get("latencias")
    if not isinstance(latencias, dict):
        return False
    for clave in ("rostro", "placa", "global"):
        if not _latencia_valida(latencias.get(clave)):
            return False
    denominador = informe_eval.get("denominador")
    if not isinstance(denominador, dict):
        return False
    fotos = denominador.get("fotos", 0)
    try:
        if int(fotos) <= 0:
            return False
    except Exception:
        return False
    return True


def _aprobacion_valida(informe_eval: dict) -> bool:
    if not isinstance(informe_eval, dict):
        return False
    aprobacion = informe_eval.get("aprobacion")
    if not isinstance(aprobacion, dict):
        return False
    if aprobacion.get("umbrales_aprobados") is not True:
        return False
    if not (isinstance(aprobacion.get("aprobado_por"), str) and aprobacion["aprobado_por"].strip()):
        return False
    try:
        import datetime as _dt

        _dt.datetime.fromisoformat(aprobacion.get("fecha"))
    except Exception:
        return False
    return True


def _par_valido(par) -> bool:
    if not isinstance(par, dict):
        return False
    if not isinstance(par.get("version"), str) or not par["version"]:
        return False
    for clave in ("hashes", "rutas"):
        nodo = par.get(clave)
        if not isinstance(nodo, dict):
            return False
        if not isinstance(nodo.get("rostro"), str) or not isinstance(nodo.get("placa"), str):
            return False
    return True


def evaluar_gate(manifiesto: dict, resultados_smoke: dict, informe_eval: dict,
                 par_anterior: dict | None = None, solicitud_activacion: bool = False) -> dict:
    """Gate en dos niveles: tecnico (APTO) + operativo (ACTIVO). Puro, sin IO.

    condiciones (7 tecnicas, en orden): (1) manifiesto apto, (2) completo,
    (3) bytes OK ambos, (4) ambos homologados egoblur-jit + salida valida,
    (5) smoke ambos, (6) apto_tecnico + latencia_reportada + informe real
    (`sintetico is False` estricto: True, ausente, null u otro tipo
    impiden APTO/ACTIVO), (7) misma version.
    La aprobacion (D-A3) y la solicitud solo deciden ACTIVO vs APTO y jamas
    degradan un informe apto a NO_HOMOLOGADO.
    """
    from neuralmask.egoblur_manifiesto import validar_manifiesto as _validar_manifiesto

    try:
        manifiesto_apto = bool(_validar_manifiesto(manifiesto)[0])
    except Exception:
        manifiesto_apto = False
    completo = _manifiesto_completo(manifiesto)
    por_funcion = _smoke_por_funcion(resultados_smoke)
    bytes_ok = all(entry.get("bytes_ok") is True for entry in por_funcion.values())

    def _homologado(entry: dict) -> bool:
        estado_ok = entry.get("homologado") is True or entry.get("estado") == "homologado"
        runtime = entry.get("runtime", {})
        runtime_ok = (runtime.get("nombre") if isinstance(runtime, dict) else runtime) == RUNTIME_NOMBRE
        salida_ok = entry.get("salida_valida", True) is True and entry.get("salida_valida", True) is not False
        if "salida_valida" in entry and entry["salida_valida"] is not True:
            salida_ok = False
        return bool(estado_ok and runtime_ok and salida_ok)

    homologados = all(_homologado(por_funcion[f]) for f in ("rostro", "placa"))
    smoke_ok = all(
        (por_funcion[f].get("smoke_ok", por_funcion[f].get("estado") == "homologado" or por_funcion[f].get("homologado") is True) is True)
        for f in ("rostro", "placa")
    )
    apto_tecnico = isinstance(informe_eval, dict) and informe_eval.get("apto_tecnico") is True
    latencia_ok = _latencia_reportada(informe_eval if isinstance(informe_eval, dict) else {})
    sintetico_ok = isinstance(informe_eval, dict) and informe_eval.get("sintetico") is False
    cond6 = bool(apto_tecnico and latencia_ok and sintetico_ok)
    misma_version = False
    if isinstance(manifiesto, dict):
        arts = manifiesto.get("artefactos", [])
        if isinstance(arts, list) and len(arts) == 2:
            versiones = {a.get("version") for a in arts if isinstance(a, dict)}
            misma_version = len(versiones) == 1 and manifiesto.get("version_conjunto") in versiones

    condiciones = [manifiesto_apto, completo, bytes_ok, homologados, smoke_ok, cond6, misma_version]
    aprobacion_ok = _aprobacion_valida(informe_eval if isinstance(informe_eval, dict) else {})
    anterior = par_anterior if _par_valido(par_anterior) else None

    if all(condiciones) and aprobacion_ok and solicitud_activacion is True:
        hashes = {}
        for funcion in ("rostro", "placa"):
            for art in (manifiesto.get("artefactos") or []):
                if isinstance(art, dict) and art.get("funcion") == funcion:
                    hashes[funcion] = art.get("sha256")
        rutas = {}
        for funcion in ("rostro", "placa"):
            rutas[funcion] = por_funcion[funcion].get("ruta") or (
                "./modelos/egoblur-gen2-%s.jit" % funcion)
        return {
            "estado": "ACTIVO",
            "condiciones": condiciones,
            "aprobacion_valida": True,
            "latencia_reportada": latencia_ok,
            "activo": True,
            "par_activo": {"version": manifiesto.get("version_conjunto"),
                           "hashes": hashes, "rutas": rutas},
            "detalle": "gate ACTIVO 7/7 con aprobacion y solicitud",
            "umbrales_version": UMBRALES_VERSION,
        }
    if all(condiciones):
        return {
            "estado": "APTO",
            "condiciones": condiciones,
            "aprobacion_valida": aprobacion_ok,
            "latencia_reportada": latencia_ok,
            "activo": False,
            "par_activo": anterior,
            "detalle": "gate APTO 7/7 sin activacion operativa",
            "umbrales_version": UMBRALES_VERSION,
        }
    return {
        "estado": "NO_HOMOLOGADO",
        "condiciones": condiciones,
        "aprobacion_valida": aprobacion_ok,
        "latencia_reportada": latencia_ok,
        "activo": False,
        "par_activo": anterior,
        "detalle": "gate NO_HOMOLOGADO con %d/7 condiciones" % sum(1 for c in condiciones if c),
        "umbrales_version": UMBRALES_VERSION,
    }
