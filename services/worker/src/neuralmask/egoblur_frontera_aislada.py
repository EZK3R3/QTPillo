"""NeuralMask EgoBlur: frontera worker -> runtime aislado (T2 del plan).

El worker (Python >=3.13) NUNCA importa torch/egoblur en proceso para esta
capacidad: delega a `runtime-egoblur/infer.py` via subprocess con JSON por
stdin/stdout, con espera acotada y sin red. Antes de cada llamada verifica
el runtime (versiones oficiales exactas via `check.py`), la existencia de
ambos JIT y su identidad (tamano + SHA-256 por streaming contra el
manifiesto operativo). Los JIT son solo-lectura: esta frontera no escribe
ni reserializa pesos; la carga TorchScript vive unicamente en `infer.py`.

Convenciones: snake_case, docstrings ES fail-closed, stdlib primero, solo
NeuralMaskError/CODIGOS_ERROR/log_neuralmask de redaccion.py.
"""

from __future__ import annotations

import base64
import json
import math
import os
import subprocess
import time
import uuid

from neuralmask.entorno_subproceso import entorno_minimo
from neuralmask.redaccion import NeuralMaskError, log_neuralmask

FUENTE_LOG = "egoblur-frontera"

PYTHON_ESPERADO = (3, 12)
VERSIONES_ESPERADAS = {
    "egoblur": "2.0.1",
    "torch": "2.9.1",
    "torchvision": "0.24.1",
}
MODELO_CLAVE = "redaccion-egoblur-gen2"
MODELO_VERSION = "gen2"
CLASES_VALIDAS = ("rostro", "placa")
MAX_DETECCIONES = 64


def entorno_runtime_egoblur() -> dict:
    """Entorno explícito del runtime aislado: sin credenciales del worker.

    El hijo decodifica el original del ciudadano; recibe solo lo necesario para
    arrancar el intérprete, las variables ``EGOBLUR_*`` sin nombre de secreto y el
    techo de píxeles de OpenCV (``CV_IO_MAX_IMAGE_PIXELS``).
    """
    return entorno_minimo(prefijos=("EGOBLUR_",))


def _umbral_valido(valor) -> bool:
    """Umbral opcional 0..1 finito (bool excluido). None no es umbral."""
    return (
        isinstance(valor, (int, float))
        and not isinstance(valor, bool)
        and math.isfinite(float(valor))
        and 0.0 <= float(valor) <= 1.0
    )


def version_publica(valor):
    """Version publica PEP 440: descarta la etiqueta local (`+cpu`, `+cu128`).

    Es la semantica de `==` en PEP 440 (la rueda de torch para Windows se
    publica como `2.9.1+cpu`); la version informada se conserva tal cual.
    """
    return valor.split("+", 1)[0] if isinstance(valor, str) else valor


def interprete_por_defecto(runtime_dir: str, nombre_so: str = os.name) -> str:
    """Interprete del venv del runtime segun la plataforma (Scripts\\python.exe en Windows)."""
    if nombre_so == "nt":
        return os.path.join(runtime_dir, ".venv", "Scripts", "python.exe")
    return os.path.join(runtime_dir, ".venv", "bin", "python")


def resolver_runtime() -> dict:
    """Resuelve el runtime aislado desde entorno. Sin default oculto.

    EGOBLUR_RUNTIME_DIR es obligatoria; ausente -> MODELO_NO_DISPONIBLE
    reintentable. EGOBLUR_RUNTIME_PYTHON deriva a <dir>/.venv/bin/python
    (<dir>/.venv/Scripts/python.exe en Windows); un venv fuera de <dir> se
    declara con EGOBLUR_RUNTIME_PYTHON.
    """
    ref = str(uuid.uuid4())
    runtime_dir = os.environ.get("EGOBLUR_RUNTIME_DIR", "")
    if not runtime_dir:
        log_neuralmask(FUENTE_LOG, ref, "runtime ausente codigo=MODELO_NO_DISPONIBLE")
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    python_bin = os.environ.get("EGOBLUR_RUNTIME_PYTHON") or interprete_por_defecto(runtime_dir)
    infer_py = os.path.join(runtime_dir, "infer.py")
    check_py = os.path.join(runtime_dir, "check.py")
    for ruta in (infer_py, check_py):
        if not os.path.isfile(ruta):
            log_neuralmask(FUENTE_LOG, ref, "entrypoint ausente codigo=MODELO_NO_DISPONIBLE")
            raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    if not (os.path.isfile(python_bin) and os.access(python_bin, os.X_OK)):
        log_neuralmask(FUENTE_LOG, ref, "interprete ausente codigo=MODELO_NO_DISPONIBLE")
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    return {"dir": runtime_dir, "python_bin": python_bin,
            "infer_py": infer_py, "check_py": check_py}


def verificar_runtime(runtime: dict, timeout_ms: int = 15000) -> dict:
    """Exige las versiones oficiales exactas via check.py. Falla cerrado.

    Discrepancia, binario caido o salida ajena -> MODELO_NO_DISPONIBLE
    reintentable (recurso incompatible, no mezcla de datos). Espera acotada
    al mismo timeout de la capacidad para no bloquear al worker.
    """
    ref = str(uuid.uuid4())
    try:
        espera_s = max(1, int(timeout_ms)) / 1000.0
    except Exception:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    try:
        proc = subprocess.run(
            [runtime["python_bin"], runtime["check_py"]],
            capture_output=True, text=True, timeout=espera_s,
            env=entorno_runtime_egoblur(),
        )
    except subprocess.TimeoutExpired:
        log_neuralmask(FUENTE_LOG, ref, "check timeout codigo=TIMEOUT")
        raise NeuralMaskError("TIMEOUT", True, ref)
    except Exception:
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    try:
        informe = json.loads((proc.stdout or "").strip().splitlines()[-1])
    except Exception:
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    if not isinstance(informe, dict) or informe.get("ok") is not True:
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    versiones = {k: informe.get(k) for k in ("python", "egoblur", "torch", "torchvision")}
    if not str(versiones.get("python") or "").startswith("3.12."):
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    for clave, esperado in VERSIONES_ESPERADAS.items():
        if version_publica(versiones.get(clave)) != esperado:
            log_neuralmask(FUENTE_LOG, ref, "runtime incompatible codigo=MODELO_NO_DISPONIBLE")
            raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    return versiones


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


def verificar_artefactos(rostro_jit: str, placa_jit: str, manifiesto_path: str) -> dict:
    """Verifica existencia + identidad de ambos JIT contra el manifiesto.

    Ausencia o manifiesto ilegible -> MODELO_NO_DISPONIBLE reintentable;
    bytes que no verifican o mezcla de versiones -> SALIDA_INVALIDA
    no-reintentable. Retorna {"version": <conjunto>}.
    """
    from neuralmask.egoblur_manifiesto import (
        cargar_manifiesto,
        verificar_bytes,
    )

    ref = str(uuid.uuid4())
    for ruta in (rostro_jit, placa_jit):
        if not isinstance(ruta, str) or not ruta or not os.path.isfile(ruta):
            raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    try:
        manifiesto = cargar_manifiesto(manifiesto_path)
    except NeuralMaskError:
        raise
    except Exception:
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    if not isinstance(manifiesto, dict):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    version_conjunto = manifiesto.get("version_conjunto")
    entradas = {a.get("funcion"): a for a in manifiesto.get("artefactos", [])
                if isinstance(a, dict)}
    rutas = {"rostro": rostro_jit, "placa": placa_jit}
    for funcion in ("rostro", "placa"):
        entrada = entradas.get(funcion)
        if not isinstance(entrada, dict):
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        if entrada.get("version") != version_conjunto:
            log_neuralmask(FUENTE_LOG, ref, "mezcla de versiones codigo=SALIDA_INVALIDA")
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        if not verificar_bytes(rutas[funcion], entrada.get("sha256"),
                               entrada.get("tamano_bytes")):
            log_neuralmask(FUENTE_LOG, ref, "bytes no verifican sha16=%s" % _sha16_de_archivo(rutas[funcion]))
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    return {"version": version_conjunto}


def _validar_deteccion_aislada(item, version: str) -> dict:
    """Valida un item del runtime aislado y lo estampa al contrato.

    Rechaza clases ajenas, texto/OCR, vinculos a vehiculo, bbox fuera de
    rango, confianza no finita y claves desconocidas con PII.
    """
    ref = str(uuid.uuid4())
    if not isinstance(item, dict):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    for clave_texto in ("texto", "texto_placa", "ocr", "transcripcion"):
        if clave_texto in item:
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if "vehiculo_id" in item:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    clase = item.get("clase")
    if clase not in CLASES_VALIDAS:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    bbox = item.get("bbox_0_1", item.get("bbox"))
    confianza = item.get("confianza")
    if not isinstance(bbox, (list, tuple)) or len(bbox) != 4:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    try:
        x, y, w, h = (float(v) for v in bbox)
    except Exception:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    import math as _math

    for v in (x, y, w, h):
        if not _math.isfinite(v):
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if not (0.0 <= x <= 1.0 and 0.0 <= y <= 1.0) or w <= 0 or h <= 0:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if x + w > 1.0 + 1e-9 or y + h > 1.0 + 1e-9:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    try:
        conf = float(confianza)
    except Exception:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if isinstance(confianza, bool) or not _math.isfinite(conf) or not 0.0 <= conf <= 1.0:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    return {"clase": clase, "bbox": [x, y, w, h], "confianza": conf,
            "modelo_clave": MODELO_CLAVE, "modelo_version": version}


def inferir_par(imagen_bytes: bytes, *, rostro_jit: str, placa_jit: str,
                manifiesto: str, timeout_ms: int = 15000,
                version: str = MODELO_VERSION,
                umbral_rostro: float | None = None) -> list:
    """Infiere rostro+placa en el runtime aislado. Retorna contrato validado.

    `umbral_rostro` opcional plomea la sensibilidad de rostro hasta el runtime
    aislado como `pedido["umbral_rostro"]` (CA-neuralmask-recall-caras-parciales);
    None no lo envia y el hijo usa su default oficial (0.67416). Fuera de [0,1]
    o no finito -> SALIDA_INVALIDA no reintentable, antes de tocar el runtime
    (la incertidumbre jamas se convierte en lista vacia exitosa). El umbral de
    placa NO se toca (placas congeladas).

    Falla cerrado: recurso/runtime ausente o caida -> MODELO_NO_DISPONIBLE;
    espera agotada -> TIMEOUT; salida ajena o identidad invalida ->
    SALIDA_INVALIDA. La incertidumbre jamas se convierte en lista vacia
    exitosa: solo un ciclo oficial completo con salida parseable puede
    retornar [] (cero detecciones legitimas).
    """
    ref = str(uuid.uuid4())
    inicio = time.perf_counter()
    if not imagen_bytes:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    try:
        timeout_ms = int(timeout_ms)
    except Exception:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if umbral_rostro is not None and not _umbral_valido(umbral_rostro):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    runtime = resolver_runtime()
    versiones = verificar_runtime(runtime, timeout_ms)
    info = verificar_artefactos(rostro_jit, placa_jit, manifiesto)
    version_efectiva = info.get("version") or version
    if version_efectiva != MODELO_VERSION:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    pedido = {"imagen_b64": base64.b64encode(bytes(imagen_bytes)).decode("ascii"),
              "rostro_jit": rostro_jit, "placa_jit": placa_jit}
    if umbral_rostro is not None:
        pedido["umbral_rostro"] = float(umbral_rostro)
    try:
        proc = subprocess.run(
            [runtime["python_bin"], runtime["infer_py"]],
            input=json.dumps(pedido), capture_output=True, text=True,
            timeout=max(1, timeout_ms) / 1000.0,
            env=entorno_runtime_egoblur(),
        )
    except subprocess.TimeoutExpired:
        log_neuralmask(FUENTE_LOG, ref, "timeout espera_acotada codigo=TIMEOUT")
        raise NeuralMaskError("TIMEOUT", True, ref)
    except Exception:
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    if proc.returncode != 0:
        # El hijo devuelve un envelope cerrado incluso para una política
        # explícita (por ejemplo, un intento de red). Conservamos ese código
        # antes de clasificar una caída sin salida como recurso ausente.
        try:
            error_hijo = json.loads((proc.stdout or "").strip().splitlines()[-1])
        except Exception:
            error_hijo = None
        codigo_hijo = error_hijo.get("codigo") if isinstance(error_hijo, dict) else None
        if codigo_hijo in {"SALIDA_INVALIDA", "TIMEOUT", "MODELO_NO_DISPONIBLE"}:
            raise NeuralMaskError(codigo_hijo, codigo_hijo != "SALIDA_INVALIDA", ref)
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    try:
        lineas = (proc.stdout or "").strip().splitlines()
        respuesta = json.loads(lineas[-1])
    except Exception:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if not isinstance(respuesta, dict) or respuesta.get("ok") is not True:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    crudas = respuesta.get("detecciones")
    if not isinstance(crudas, list) or len(crudas) > MAX_DETECCIONES:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    mapeadas = [_validar_deteccion_aislada(item, version_efectiva) for item in crudas]
    dur_ms = (time.perf_counter() - inicio) * 1000.0
    log_neuralmask(FUENTE_LOG, ref, "ok n=%d dur_ms=%d torch=%s" % (
        len(mapeadas), int(dur_ms), versiones.get("torch")))
    return mapeadas
