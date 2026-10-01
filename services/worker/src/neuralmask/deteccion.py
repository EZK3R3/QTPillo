"""NeuralMask: deteccion local de rostros y placas (CA deteccion-local).

Adaptador sobre la distribucion JIT oficial de EgoBlur Gen2 ejecutada en el
runtime aislado (Python 3.12 + egoblur oficial) via subprocess JSON-stdio.
El worker nunca importa torch/egoblur en proceso para esta capacidad.
Produce UNICAMENTE detecciones de rostros y placas como metadata
{clase, bbox, confianza, modelo_clave, modelo_version}.

Reglas del contrato (no rediseniar):
- Ejecucion local real en desarrollo y produccion; sin servicio externo.
- Validacion conservadora fail-closed: clases permitidas, bbox valida
  dentro de imagen, confianza utilizable, volumen acotado, clave y
  version esperadas. Dudosa bajo umbral -> SALIDA_INVALIDA (nunca lista
  vacia exitosa). Ruido bajo el piso -> se ignora.
- Fallos operativos (pesos ausentes, timeout, recursos) -> codigos
  reintentables; sin derivada parcial ni entrega del original.
- Observabilidad sin datos sensibles: solo codigo, etapa, referencia
  y duracion. Jamas PII, texto de placa, bbox, imagen ni URLs.

Env (config por despliegue; modelo/clases/umbrales van en codigo):
- NEURALMASK_EGOBLUR_ROSTRO_JIT / NEURALMASK_EGOBLUR_PLACA_JIT (contrato
  homologado; se aceptan NEURALMASK_EGOBLUR_FACE_PESOS y
  NEURALMASK_EGOBLUR_PLATE_PESOS como alias heredados).
- NEURALMASK_EGOBLUR_VERSION (debe coincidir con la version del codigo).
- NEURALMASK_EGOBLUR_MANIFIESTO (ruta del manifiesto homologado).
- NEURALMASK_EGOBLUR_TIMEOUT_MS (alias heredado NEURALMASK_TIMEOUT_MS).
- NEURALMASK_EGOBLUR_BACKEND y NEURALMASK_BACKEND: unico valor aceptado
  "egoblur-jit".
- NEURALMASK_MAX_DETECCIONES (default 64, techo duro 64).
- MODELOS_DIR (default ./modelos), ORT_NUM_THREADS (hilos CPU).

# fuera de alcance: sin OCR/VLM ni lectura de texto (exclusion deliberada).
"""

from __future__ import annotations

import concurrent.futures
import math
import os
import time
import uuid

from .imagen_segura import abrir_imagen, decodificar_rgb
from .redaccion import (
    MAX_REGIONES,
    NeuralMaskError,
    log_neuralmask,
)

MODELO_CLAVE = "redaccion-egoblur-gen2"
MODELO_VERSION = "gen2"
CLASES_PERMITIDAS = ("rostro", "placa")
BACKEND_UNICO = "egoblur-jit"

# Umbrales de sensibilidad por version (en codigo, no por env). El umbral de
# rostro es una DECISION DE OPERADOR sin evidencia de calibracion
# (HF-umbral-rostro-parciales): se reduce 40% respecto del default oficial del
# hijo (`UMBRAL_ROSTRO_DEFAULT=0.67416`, camera-rgb) para recuperar caras
# parciales / ocluidas que quedaban filtradas. NO es un valor calibrado con
# fotos. Aplica solo a imagenes nuevas; no se reprocesan reportes ya
# procesados. El plomeo `_inferencia_crudos()` -> `inferir_par(umbral_rostro=
# ...)` manda este valor al hijo, que filtra con el MISMO umbral que la banda
# fail-closed de `_aplicar_umbrales()` (evita el gotcha #6916); la banda
# (PISO_RUIDO <= score < 0.404496) queda inerte porque el hijo no emite por
# debajo de 0.404496. El umbral de placa no se toca (congelado).
UMBRALES_POR_VERSION = {"gen2": {"rostro": 0.404496, "placa": 0.50}}
PISO_RUIDO = 0.30
EXPANSION_BBOX = 0.0

# Reusa el limite vigente del contrato de redaccion (techo duro).
MAX_DETECCIONES = MAX_REGIONES
TIMEOUT_MS_DEFAULT = 15000
_EPS_BBOX = 1e-6


def _es_numero(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _bbox_valida(bbox) -> bool:
    """Bbox [x,y,w,h] normalizada 0..1 con w,h>0 y dentro de la imagen."""
    if (
        not isinstance(bbox, (list, tuple))
        or len(bbox) != 4
        or not all(_es_numero(v) and 0 <= v <= 1 for v in bbox)
    ):
        return False
    x, y, w, h = bbox
    if w <= 0 or h <= 0:
        return False
    return x + w <= 1 + _EPS_BBOX and y + h <= 1 + _EPS_BBOX


def _confianza_valida(confianza) -> bool:
    return (
        _es_numero(confianza)
        and math.isfinite(confianza)
        and 0 <= confianza <= 1
    )


def resolver_config() -> dict:
    """Lee la config por despliegue; backend distinto -> SALIDA_INVALIDA.

    Consume el contrato homologado de provision (claves
    NEURALMASK_EGOBLUR_*): rutas de pesos, version del conjunto,
    manifiesto y timeout tienen prioridad; las claves heredadas
    (FACE/PLATE, TIMEOUT sin prefijo) solo aplican cuando las
    homologadas no estan definidas. Una version distinta de la del
    codigo es mezcla de versiones -> SALIDA_INVALIDA.
    """
    ref = str(uuid.uuid4())
    backend = os.environ.get("NEURALMASK_BACKEND", BACKEND_UNICO)
    backend_homologado = os.environ.get("NEURALMASK_EGOBLUR_BACKEND", BACKEND_UNICO)
    if backend != BACKEND_UNICO or backend_homologado != BACKEND_UNICO:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    modelos_dir = os.environ.get("MODELOS_DIR", "./modelos")
    cara = os.environ.get(
        "NEURALMASK_EGOBLUR_ROSTRO_JIT",
        os.environ.get(
            "NEURALMASK_EGOBLUR_FACE_PESOS",
            os.path.join(modelos_dir, "egoblur-gen2-rostro.jit"),
        ),
    )
    placa = os.environ.get(
        "NEURALMASK_EGOBLUR_PLACA_JIT",
        os.environ.get(
            "NEURALMASK_EGOBLUR_PLATE_PESOS",
            os.path.join(modelos_dir, "egoblur-gen2-placa.jit"),
        ),
    )
    version = os.environ.get("NEURALMASK_EGOBLUR_VERSION", MODELO_VERSION)
    if version != MODELO_VERSION:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    manifiesto = os.environ.get(
        "NEURALMASK_EGOBLUR_MANIFIESTO",
        os.path.join(modelos_dir, "MANIFIESTO.json"),
    )
    timeout_crudo = os.environ.get("NEURALMASK_EGOBLUR_TIMEOUT_MS")
    if timeout_crudo is None or not str(timeout_crudo).strip():
        timeout_crudo = os.environ.get("NEURALMASK_TIMEOUT_MS", TIMEOUT_MS_DEFAULT)
    try:
        timeout_ms = int(timeout_crudo)
    except (TypeError, ValueError):
        timeout_ms = TIMEOUT_MS_DEFAULT
    if timeout_ms <= 0:
        timeout_ms = TIMEOUT_MS_DEFAULT
    try:
        tope = int(os.environ.get("NEURALMASK_MAX_DETECCIONES", MAX_DETECCIONES))
    except (TypeError, ValueError):
        tope = MAX_DETECCIONES
    tope = max(1, min(MAX_DETECCIONES, tope))
    return {
        "backend": backend_homologado,
        "cara_pesos": cara,
        "placa_pesos": placa,
        "timeout_ms": timeout_ms,
        "tope": tope,
        "version": version,
        "manifiesto": manifiesto,
    }


def validar_detecciones(
    detecciones, *, modelo_version: str = MODELO_VERSION, tope: int = MAX_DETECCIONES
) -> bool:
    """Valida forma cerrada: lista <= tope de detecciones del modelo.

    Cada item: {clase rostro|placa, bbox 0..1 dentro de imagen,
    confianza 0..1 utilizable, modelo_clave y modelo_version esperados}.
    Retorna False ante cualquier malformado (el llamante eleva
    SALIDA_INVALIDA no reintentable). Nunca lanza.
    """
    try:
        if not isinstance(detecciones, list) or len(detecciones) > tope:
            return False
        for det in detecciones:
            if not isinstance(det, dict):
                return False
            if det.get("clase") not in CLASES_PERMITIDAS:
                return False
            if not _bbox_valida(det.get("bbox")):
                return False
            if not _confianza_valida(det.get("confianza")):
                return False
            if det.get("modelo_clave") != MODELO_CLAVE:
                return False
            if det.get("modelo_version") != modelo_version:
                return False
        return True
    except Exception:
        return False


def _expandir_bbox(bbox, factor: float = EXPANSION_BBOX):
    """Dilata un bbox de rostro simetricamente y lo clampea a [0,1].

    factor 0.0 -> identidad exacta (EXPANSION_BBOX sin calibrar). Cada borde
    crece `w*f/2` / `h*f/2` y el ancho/alto se multiplican por `(1+f)`;
    el resultado mantiene `x+w <= 1+eps`, `y+h <= 1+eps`, `w,h > 0`. Factor
    fuera de [0,1] o no finito -> SALIDA_INVALIDA (fail-closed). Solo se
    aplica a rostros; las placas conservan su bbox intacta.
    """
    if not _es_numero(factor) or not (0.0 <= float(factor) <= 1.0):
        raise NeuralMaskError("SALIDA_INVALIDA", False, str(uuid.uuid4()))
    x, y, w, h = (float(v) for v in bbox)
    f = float(factor)
    nx = x - w * f / 2.0
    ny = y - h * f / 2.0
    nw = w * (1.0 + f)
    nh = h * (1.0 + f)
    nw = min(max(nw, _EPS_BBOX), 1.0)
    nh = min(max(nh, _EPS_BBOX), 1.0)
    nx = max(0.0, min(nx, 1.0 - nw))
    ny = max(0.0, min(ny, 1.0 - nh))
    return [nx, ny, nw, nh]


def _bbox_final(clase: str, bbox) -> list:
    """Bbox de salida: expansion solo-rostro; placas intactas (congeladas)."""
    if clase == "rostro":
        return _expandir_bbox(bbox, EXPANSION_BBOX)
    return [float(v) for v in bbox]


def _aplicar_umbrales(crudos, *, modelo_version: str, ref: str) -> list:
    """Mapea salidas crudas al contrato con politica dudosa fail-closed.

    - confianza < PISO_RUIDO: ruido, se ignora.
    - PISO_RUIDO <= confianza < umbral de la clase: SALIDA_INVALIDA
      (la incertidumbre nunca se convierte en lista vacia exitosa).
    - confianza >= umbral: deteccion valida estampada con clave/version.
    Crudo malformado (clase/bbox/confianza invalidos) -> SALIDA_INVALIDA.
    """
    umbrales = UMBRALES_POR_VERSION.get(modelo_version)
    if umbrales is None:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    finales: list = []
    for crudo in crudos or []:
        if not isinstance(crudo, dict):
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        clase = crudo.get("clase")
        bbox = crudo.get("bbox")
        confianza = crudo.get("confianza")
        if clase not in CLASES_PERMITIDAS or not _bbox_valida(bbox):
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        if not _confianza_valida(confianza):
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        umbral = umbrales[clase]
        if confianza < PISO_RUIDO:
            continue
        if confianza < umbral:
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        finales.append(
            {
                "clase": clase,
                "bbox": _bbox_final(clase, bbox),
                "confianza": float(confianza),
                "modelo_clave": MODELO_CLAVE,
                "modelo_version": modelo_version,
            }
        )
    return finales


def _intentar_pil():
    try:
        from PIL import Image  # type: ignore

        return Image
    except Exception:
        return None


def _dimensiones(imagen_bytes: bytes, ref: str):
    """Ancho/alto sin exponer contenido (PIL o fixture crudo)."""
    if not imagen_bytes:
        raise NeuralMaskError("ORIGINAL_NO_EXISTE", False, ref)
    image_mod = _intentar_pil()
    if image_mod is not None:
        import io

        try:
            # Solo JPEG/PNG/WebP dentro del techo de píxeles; lee la cabecera.
            with abrir_imagen(imagen_bytes) as img:
                return img.size
        except Exception:
            raise NeuralMaskError("HUELLA_INVALIDA", False, ref)
    from .redaccion import decodificar_fixture

    try:
        ancho, alto, _rgb = decodificar_fixture(imagen_bytes)
    except NeuralMaskError:
        raise
    except Exception:
        raise NeuralMaskError("HUELLA_INVALIDA", False, ref)
    return ancho, alto


def _inferencia_crudos(ancho: int, alto: int, rgb: bytes, config: dict, ref: str) -> list:
    """Ejecuta rostro+placa en el runtime aislado; retorna crudos sin estampar.

    Delega a `egoblur_frontera_aislada.inferir_par()` (subprocess con espera
    acotada, verificacion previa de ambos JIT y protocolo oficial BGR).
    El umbral de rostro vigente (`UMBRALES_POR_VERSION`, la MISMA constante
    que usa `_aplicar_umbrales()`) viaja como `umbral_rostro` para que el hijo
    filtre con el mismo umbral que la banda fail-closed del padre (coherencia
    T2, evita el gotcha #6916). El umbral de placa no se envia (congelado).
    Los errores de la frontera se propagan sin alterar su codigo
    (MODELO_NO_DISPONIBLE / TIMEOUT reintentables, SALIDA_INVALIDA no
    reintentable). La imagen viaja en `config["imagen_bytes"]` (la inyecta
    `detectar()`); ausente -> SALIDA_INVALIDA.
    """
    from .egoblur_frontera_aislada import inferir_par

    _ = (ancho, alto, rgb)
    imagen_bytes = config.get("imagen_bytes")
    if not imagen_bytes:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    try:
        timeout_ms = int(config.get("timeout_ms", TIMEOUT_MS_DEFAULT))
    except (TypeError, ValueError):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    umbral_rostro = UMBRALES_POR_VERSION.get(MODELO_VERSION, {}).get("rostro")
    contrato = inferir_par(
        bytes(imagen_bytes),
        rostro_jit=config.get("cara_pesos", ""),
        placa_jit=config.get("placa_pesos", ""),
        manifiesto=config.get("manifiesto", ""),
        timeout_ms=timeout_ms,
        version=config.get("version", MODELO_VERSION),
        umbral_rostro=umbral_rostro,
    )
    return _interpretar_salida(contrato, ref)


def _ejecutar_modelos(ancho: int, alto: int, rgb: bytes, config: dict, ref: str) -> list:
    """Inferencia con espera acotada a NEURALMASK_TIMEOUT_MS.

    La inferencia corre en un hilo dedicado y el llamante espera como
    maximo el timeout configurado: si se agota, se libera la espera y se
    eleva TIMEOUT reintentable sin aguardar al backend. El hilo en curso
    no puede interrumpirse a la fuerza y puede terminar en segundo plano;
    el acotamiento garantizado esta en la espera del llamante, que nunca
    queda bloqueado mas alla del timeout.
    Los errores del modelo se propagan sin alterar su codigo.
    """
    timeout_s = max(1, int(config.get("timeout_ms", TIMEOUT_MS_DEFAULT))) / 1000.0
    pool = concurrent.futures.ThreadPoolExecutor(max_workers=1)
    futuro = pool.submit(_inferencia_crudos, ancho, alto, bytes(rgb), config, ref)
    try:
        salida = futuro.result(timeout=timeout_s)
    except NeuralMaskError:
        pool.shutdown(wait=False)
        raise
    except concurrent.futures.TimeoutError:
        pool.shutdown(wait=False)
        log_neuralmask("deteccion", ref, "timeout espera_acotada")
        raise NeuralMaskError("TIMEOUT", True, ref)
    except MemoryError:
        pool.shutdown(wait=False)
        raise NeuralMaskError("RECURSOS_AGOTADOS", True, ref)
    except RuntimeError as exc:
        pool.shutdown(wait=False)
        if "out of memory" in str(exc).lower():
            raise NeuralMaskError("RECURSOS_AGOTADOS", True, ref)
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    except Exception:
        pool.shutdown(wait=False)
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    pool.shutdown(wait=False)
    return salida


def _interpretar_salida(detecciones, ref: str) -> list:
    """Valida el JSON ya oficial de la frontera y lo reduce a crudos.

    La frontera entrega contrato [{clase, bbox, confianza, modelo_clave,
    modelo_version}] con pares caja+score ya convertidos a 0..1. Cualquier
    otra forma (dict, bytes, tupla, None, texto) -> SALIDA_INVALIDA
    (respuesta malformada). Retorna [{clase, bbox, confianza}] para
    `_aplicar_umbrales()`.
    """
    if not isinstance(detecciones, list):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    crudos = []
    for item in detecciones:
        if not isinstance(item, dict):
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        for clave_texto in ("texto", "texto_placa", "ocr", "transcripcion"):
            if clave_texto in item:
                raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        # Nota: cualquier clave ajena al contrato (vinculos, texto) jamas se
        # propaga: solo clase/bbox/confianza viajan a los crudos. La frontera
        # aislada ya rechaza esas claves; aqui el texto se rechaza explicito
        # por acceptance T4 del CA.
        clase = item.get("clase")
        bbox = item.get("bbox")
        confianza = item.get("confianza")
        if clase not in CLASES_PERMITIDAS or not _bbox_valida(bbox):
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        if not _confianza_valida(confianza):
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        crudos.append({"clase": clase, "bbox": [float(v) for v in bbox],
                       "confianza": float(confianza)})
    return crudos


def informe_fallo(codigo: str, reintentable: bool, ref_ejecucion: str, dur_ms: float) -> dict:
    """Reporte de etapa seguro: sin PII, texto, bbox, imagen ni URLs."""
    return {
        "codigo": codigo,
        "reintentable": reintentable,
        "ref_ejecucion": ref_ejecucion,
        "etapa": "deteccion",
        "dur_ms": float(dur_ms),
    }


def _exigir_par_homologado(ruta_manifiesto: str, ref: str) -> None:
    """Gate de activacion: el par debe estar homologado antes de inferir.

    Delega en el contrato de provision (egoblur_manifiesto): manifiesto
    pendiente -> MODELO_NO_DISPONIBLE; mezcla de versiones o formato
    fuera de contrato -> SALIDA_INVALIDA; manifiesto ilegible ->
    el codigo fail-closed del propio contrato. Nunca lista vacia
    exitosa ante incertidumbre.
    """
    try:
        from .egoblur_manifiesto import cargar_manifiesto, validar_manifiesto
    except ImportError:
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    manifiesto = cargar_manifiesto(ruta_manifiesto)
    apto, fallos = validar_manifiesto(manifiesto)
    if apto:
        return
    codigo = "MODELO_NO_DISPONIBLE"
    for fallo in fallos or []:
        if isinstance(fallo, dict) and fallo.get("codigo") == "SALIDA_INVALIDA":
            codigo = "SALIDA_INVALIDA"
            break
    raise NeuralMaskError(codigo, False, ref)


def detectar(imagen_bytes: bytes, *, ref_ejecucion: str = "") -> list:
    """Detecta rostros y placas localmente (fail-closed).

    Decodifica para dimensiones, exige pesos presentes, ejecuta ambos
    modelos JIT en CPU con timeout, aplica umbrales versionados y
    retorna la lista validada (vacia valida si nada supera el umbral).
    Cualquier incertidumbre o fallo cierra sin lista vacia exitosa.
    """
    ref = ref_ejecucion or str(uuid.uuid4())
    inicio = time.perf_counter()
    config = resolver_config()
    ancho, alto = _dimensiones(imagen_bytes, ref)
    log_neuralmask("deteccion", ref, "inicio")
    for ruta in (config["cara_pesos"], config["placa_pesos"]):
        if not os.path.exists(ruta):
            dur = (time.perf_counter() - inicio) * 1000.0
            log_neuralmask("deteccion", ref, "pesos_ausentes dur_ms=%d" % int(dur))
            raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    _exigir_par_homologado(config["manifiesto"], ref)
    image_mod = _intentar_pil()
    if image_mod is not None:
        import io

        try:
            rgb = decodificar_rgb(imagen_bytes).tobytes()
        except Exception:
            raise NeuralMaskError("HUELLA_INVALIDA", False, ref)
    else:
        from .redaccion import decodificar_fixture

        _a, _h, rgb = decodificar_fixture(imagen_bytes)
    # La frontera aislada consume los bytes originales (la decodificacion a
    # RGB solo aporta dimensiones para el contrato local).
    config = dict(config, imagen_bytes=bytes(imagen_bytes))
    crudos = _ejecutar_modelos(ancho, alto, bytes(rgb), config, ref)
    dur_ms = (time.perf_counter() - inicio) * 1000.0
    # Segunda red: si aun asi se supero el timeout, no se entrega nada.
    if dur_ms > config["timeout_ms"]:
        log_neuralmask("deteccion", ref, "timeout dur_ms=%d" % int(dur_ms))
        raise NeuralMaskError("TIMEOUT", True, ref)
    if len(crudos) > config["tope"]:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    finales = _aplicar_umbrales(crudos, modelo_version=MODELO_VERSION, ref=ref)
    if not validar_detecciones(finales, modelo_version=MODELO_VERSION, tope=config["tope"]):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    log_neuralmask(
        "deteccion", ref, "ok n=%d dur_ms=%d" % (len(finales), int(dur_ms))
    )
    return finales


class DetectorRostrosPlacas:
    """Adaptador local EgoBlur Gen2 JIT (rostro+placa) con metodo detectar."""

    def __init__(self, config: dict | None = None):
        self._config = config

    def detectar(self, imagen_bytes: bytes, *, ref_ejecucion: str = "") -> list:
        if self._config is not None:
            anterior = dict(os.environ)
            try:
                if "tope" in self._config:
                    os.environ["NEURALMASK_MAX_DETECCIONES"] = str(
                        self._config["tope"]
                    )
                return detectar(imagen_bytes, ref_ejecucion=ref_ejecucion)
            finally:
                os.environ.clear()
                os.environ.update(anterior)
        return detectar(imagen_bytes, ref_ejecucion=ref_ejecucion)
