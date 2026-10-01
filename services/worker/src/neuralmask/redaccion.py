"""NeuralMask: redactor de rostros y placas en pixeles (T3 del plan).

Reglas del contrato (no rediseniar):
- Todos los rostros detectados se ocultan, incluido el del conductor; solo el
  rostro, nunca la cabeza completa (el bbox facial viene del detector).
- La placa del objetivo se conserva solo si hay exactamente un vehiculo con
  es_objetivo=true Y la deteccion vincula el bbox a ese vehiculo_id; en
  cualquier otro caso se ocultan TODAS las placas (fail-closed, por evidencia
  independiente, sin relajar en multi-imagen).
- Transformacion aplicada en el buffer de pixeles + re-encode jpeg/webp cuando
  hay decodificador disponible (PIL); en fixtures se usa el formato crudo de
  este modulo (cabecera ancho/alto + RGB) para no depender de librerias.
- Idempotencia simple: el llamante consulta neuralmask_derivada_valida() antes
  de generar; si retorna id, reutiliza sin nueva fila/evento/objeto.
- Reconciliacion: no se declara exito hasta verificar objeto + fila (mismo
  bytes, misma relacion con el original).
- Errores seguros: {codigo, reintentable, ref_ejecucion}, sin PII.
- Higiene: nunca persistir codificaciones en texto de binarios, enlaces
  firmados, recortes de terceros, texto OCR de placas no-objetivo ni el campo
  de analisis interno del VLM.

Env:
- NEURALMASK_MODEL_CLAVE: clave en modelos_ia (default redaccion-egoblur-gen2).
- ORIGEN_DATO: simulado|real. Solo cambia la fuente de datos, nunca relaja la
  proteccion (paridad dev/prod, CA §8).
"""

from __future__ import annotations

import datetime
import hashlib
import logging
import os
import struct
import uuid

from .imagen_segura import decodificar_rgb

_log = logging.getLogger("neuralmask")

CODIGOS_ERROR = (
    "ORIGINAL_NO_EXISTE",
    "HUELLA_INVALIDA",
    "MODELO_NO_DISPONIBLE",
    "RECURSOS_AGOTADOS",
    "TIMEOUT",
    "STORAGE_RECHAZO",
    "SALIDA_INVALIDA",
    "OBJETIVO_AMBIGUO",
    "MOTIVO_NO_CODIFICADO",
)

CLAVE_MODELO_DEFAULT = "redaccion-egoblur-gen2"
MAX_REGIONES = 64
LADO_MINIATURA = 256
BLOQUE_PIXELADO = 8


class NeuralMaskError(Exception):
    """Fallo fail-closed con envelope seguro (sin PII)."""

    def __init__(self, codigo: str, reintentable: bool, ref_ejecucion: str):
        if codigo not in CODIGOS_ERROR:
            raise ValueError("codigo fuera del enum cerrado: %r" % (codigo,))
        super().__init__(codigo)
        self.codigo = codigo
        self.reintentable = reintentable
        self.ref_ejecucion = ref_ejecucion

    def envelope(self) -> dict:
        return {
            "codigo": self.codigo,
            "reintentable": self.reintentable,
            "ref_ejecucion": self.ref_ejecucion,
        }


def error_seguro(codigo: str, reintentable: bool, ref_ejecucion: str) -> dict:
    """Construye el envelope de error sin PII (nombres, placas, bboxes, URLs)."""
    return NeuralMaskError(codigo, reintentable, ref_ejecucion).envelope()


def log_neuralmask(fuente: str, ref_ejecucion: str, mensaje: str) -> str:
    """Emite la línea de log y la retorna (compat). Sin PII.

    El módulo la emite DE VERDAD vía ``logging``: construirla y descartarla era
    el bug de observabilidad de la lectura de placa (#7155 hallazgo 2). Mantiene
    firma, prefijo, timestamp UTC, fuente y referencia para los llamantes que
    todavía consumen la cadena retornada.
    """
    ts = datetime.datetime.now(datetime.timezone.utc).isoformat()
    linea = "[NeuralMask] %s fuente=%s ref=%s %s" % (ts, fuente, ref_ejecucion, mensaje)
    _log.info(linea)
    return linea


def clave_modelo() -> str:
    return os.environ.get("NEURALMASK_MODEL_CLAVE", CLAVE_MODELO_DEFAULT)


def origen_dato() -> str:
    valor = os.environ.get("ORIGEN_DATO", "simulado")
    return valor if valor in ("simulado", "real") else "simulado"


def _bbox_valida(bbox) -> bool:
    return (
        isinstance(bbox, (list, tuple))
        and len(bbox) == 4
        and all(isinstance(v, (int, float)) and 0 <= v <= 1 for v in bbox)
        and bbox[2] > 0
        and bbox[3] > 0
    )


def _centro_en_ubicacion(bbox, ubicacion) -> bool:
    """True si el centro de bbox cae dentro de ubicacion (ambas 0..1)."""
    try:
        cx = float(bbox[0]) + float(bbox[2]) / 2.0
        cy = float(bbox[1]) + float(bbox[3]) / 2.0
        ux, uy, uw, uh = (float(v) for v in ubicacion)
        return (ux <= cx <= ux + uw) and (uy <= cy <= uy + uh)
    except Exception:
        return False


def decidir_regiones(detecciones, vehiculos, ubicacion_objetivo=None) -> list:
    """Decide las regiones a ocultar. Pura (sin IO): testeable sin imagenes.

    detecciones: [{clase, bbox [x,y,w,h] 0..1, confianza, vehiculo_id?}].
    vehiculos: None, dict o lista de [{id, es_objetivo}].
    ubicacion_objetivo: None o bbox [x,y,w,h] 0..1 indicada por el usuario
      (CA ocr-placas-redaccion). Es la unica fuente normativa cuando es
      valida: la placa cuyo centro cae en ella se conserva legible y el
      resto se oculta, sin exigir vinculo placa-vehiculo. Si se provee
      explicita pero invalida, TODAS las placas se ocultan (fail-closed).
      Si es None (compat), se aplica la politica historica por vinculo
      vehiculo_id. Retorna [{tipo: rostro|placa, bbox}] (max 64).
    """
    detecciones = list(detecciones or [])
    if isinstance(vehiculos, dict):
        vehiculos = [vehiculos]
    vehiculos = list(vehiculos or [])
    objetivos = [v for v in vehiculos if isinstance(v, dict) and v.get("es_objetivo") is True]
    objetivo_unico = objetivos[0] if len(objetivos) == 1 else None
    # Vinculo fail-closed: el objetivo debe traer un id no nulo/no vacio y la
    # deteccion debe vincular EXACTAMENTE ese mismo id. Si ambos son None (o
    # vacios) NO hay vinculo valido: la placa se oculta (CA §2, plan T3).
    _oid = objetivo_unico.get("id") if objetivo_unico is not None else None
    _oid_valido = _oid is not None and (not isinstance(_oid, str) or _oid.strip() != "")
    vinculo_valido = (
        objetivo_unico is not None
        and _oid_valido
    )

    regiones: list = []
    ubicacion_explicita = ubicacion_objetivo is not None
    ubicacion_valida = _bbox_valida(ubicacion_objetivo) if ubicacion_explicita else False
    for det in detecciones:
        if not isinstance(det, dict):
            continue
        clase = det.get("clase")
        bbox = det.get("bbox")
        if clase == "rostro":
            # Toda deteccion rostro se oculta, incluido el conductor: el bbox
            # facial ya excluye la cabeza completa por contrato del detector.
            if _bbox_valida(bbox):
                regiones.append({"tipo": "rostro", "bbox": [float(v) for v in bbox]})
        elif clase == "placa":
            if not _bbox_valida(bbox):
                continue
            if ubicacion_explicita:
                # Politica por ubicacion-usuario (CA ocr-placas-redaccion):
                # valida -> se conserva solo la zona indicada (exclusion
                # exacta por coordenadas via centro); invalida -> todas
                # ocultas (fail-closed, sin vinculo detector).
                if ubicacion_valida and _centro_en_ubicacion(bbox, ubicacion_objetivo):
                    continue
                regiones.append({"tipo": "placa", "bbox": [float(v) for v in bbox]})
                continue
            vinculo = det.get("vehiculo_id")
            vinculo_no_vacio = vinculo is not None and (
                not isinstance(vinculo, str) or vinculo.strip() != ""
            )
            if vinculo_valido and vinculo_no_vacio and vinculo == _oid:
                # Placa del objetivo con relacion confiable: se conserva.
                continue
            regiones.append({"tipo": "placa", "bbox": [float(v) for v in bbox]})
        # Otras clases (vehiculo, persona, etc.) no generan regiones.
    if len(regiones) > MAX_REGIONES:
        raise NeuralMaskError("SALIDA_INVALIDA", False, str(uuid.uuid4()))
    return regiones


def validar_regiones(regiones) -> bool:
    """Valida forma cerrada: lista <=64 de {tipo rostro|placa, bbox 0..1}."""
    if not isinstance(regiones, list) or len(regiones) > MAX_REGIONES:
        return False
    for r in regiones:
        if not isinstance(r, dict) or set(r.keys()) != {"tipo", "bbox"}:
            return False
        if r.get("tipo") not in ("rostro", "placa"):
            return False
        if not _bbox_valida(r.get("bbox")):
            return False
    return True


def _bbox_a_pixeles(bbox, ancho: int, alto: int):
    x, y, w, h = bbox
    x0 = max(0, min(ancho - 1, int(x * ancho)))
    y0 = max(0, min(alto - 1, int(y * alto)))
    x1 = max(x0 + 1, min(ancho, int((x + w) * ancho)))
    y1 = max(y0 + 1, min(alto, int((y + h) * alto)))
    return x0, y0, x1, y1


def aplicar_redaccion_rgb(ancho: int, alto: int, rgb: bytes, regiones) -> bytes:
    """Pixelado por bloques sobre el buffer RGB (puro stdlib).

    Cada bbox se divide en bloques de BLOQUE_PIXELADO px y cada bloque se
    rellena con su color promedio: la transformacion queda en los pixeles.
    Fuera de las regiones los bytes quedan identicos.
    """
    if len(rgb) != ancho * alto * 3:
        raise NeuralMaskError("SALIDA_INVALIDA", False, str(uuid.uuid4()))
    buf = bytearray(rgb)
    for r in regiones or []:
        x0, y0, x1, y1 = _bbox_a_pixeles(r["bbox"], ancho, alto)
        bx = x0
        while bx < x1:
            by = y0
            while by < y1:
                ex = min(bx + BLOQUE_PIXELADO, x1)
                ey = min(by + BLOQUE_PIXELADO, y1)
                n = (ex - bx) * (ey - by)
                sr = sg = sb = 0
                for yy in range(by, ey):
                    base = (yy * ancho + bx) * 3
                    for xx in range(ex - bx):
                        o = base + xx * 3
                        sr += buf[o]
                        sg += buf[o + 1]
                        sb += buf[o + 2]
                mr, mg, mb = sr // n, sg // n, sb // n
                for yy in range(by, ey):
                    base = (yy * ancho + bx) * 3
                    for xx in range(ex - bx):
                        o = base + xx * 3
                        buf[o] = mr
                        buf[o + 1] = mg
                        buf[o + 2] = mb
                by = ey
            bx = ex
    return bytes(buf)


def codificar_fixture(ancho: int, alto: int, rgb: bytes) -> bytes:
    """Formato crudo de fixtures: >II + RGB (solo dev/test, nunca prod)."""
    return struct.pack(">II", ancho, alto) + bytes(rgb)


def decodificar_fixture(data: bytes):
    if len(data) < 8:
        raise NeuralMaskError("SALIDA_INVALIDA", False, str(uuid.uuid4()))
    ancho, alto = struct.unpack(">II", data[:8])
    rgb = data[8:]
    if ancho <= 0 or alto <= 0 or len(rgb) != ancho * alto * 3:
        raise NeuralMaskError("SALIDA_INVALIDA", False, str(uuid.uuid4()))
    return ancho, alto, rgb


def generar_miniatura_rgb(ancho: int, alto: int, rgb: bytes):
    """Miniatura por vecino mas cercano (lado mayor = LADO_MINIATURA)."""
    factor = min(1.0, LADO_MINIATURA / max(ancho, alto))
    nw = max(1, int(ancho * factor))
    nh = max(1, int(alto * factor))
    out = bytearray(nw * nh * 3)
    for y in range(nh):
        sy = min(alto - 1, int(y / factor)) if factor < 1 else y
        for x in range(nw):
            sx = min(ancho - 1, int(x / factor)) if factor < 1 else x
            src = (sy * ancho + sx) * 3
            dst = (y * nw + x) * 3
            out[dst] = rgb[src]
            out[dst + 1] = rgb[src + 1]
            out[dst + 2] = rgb[src + 2]
    return nw, nh, bytes(out)


def _sha_valido(sha) -> bool:
    return (
        isinstance(sha, str)
        and len(sha) == 64
        and all(c in "0123456789abcdef" for c in sha)
    )


def verificar_reconciliacion(fila: dict | None, objeto_existe) -> bool:
    """No declarar exito descoordinado: fila + objeto deben corresponderse.

    fila: {sha256, derivada_de, tamano_bytes, purgado_en} (claves del helper
      SQL neuralmask_derivada_valida + evidencias).
    objeto_existe: True/False (solo presencia) o dict con los metadatos del
      objeto Storage {tamano_bytes, sha256}: cuando es dict se compara
      tamano+sha byte-a-byte contra la fila (reconciliacion completa); cuando
      es bool solo se verifica presencia + forma de la fila (compat).
    Retorna False si falta la fila, falta el objeto, la fila esta purgada, el
    sha no tiene forma, falta derivada_de, el tamano es invalido o (con dict)
    tamano/sha no coinciden con el objeto.
    """
    if not fila:
        return False
    if isinstance(objeto_existe, dict):
        if not objeto_existe:
            return False
        _tam = objeto_existe.get("tamano_bytes")
        _sha = objeto_existe.get("sha256")
        if _tam != (fila.get("tamano_bytes") or 0):
            return False
        if not _sha or _sha != (fila.get("sha256") or ""):
            return False
    elif not objeto_existe:
        return False
    if fila.get("purgado_en") is not None:
        return False
    if not _sha_valido(fila.get("sha256") or ""):
        return False
    if not fila.get("derivada_de"):
        return False
    tamano = fila.get("tamano_bytes") or 0
    return 0 < tamano <= 2097152


def resolver_idempotencia(consultar_derivada, original_id, modelo_id):
    """Idempotencia simple (primera gana): pregunta por la derivada valida.

    consultar_derivada(original_id, modelo_id) -> id existente o None. Es el
    puerto hacia public.neuralmask_derivada_valida(): el worker real lo
    inyecta con su conexion Postgres (pooler, rol de servicio para lectura);
    en tests se inyecta un fake. Retorna el id a reutilizar o None (generar).
    """
    if consultar_derivada is None:
        raise NeuralMaskError("SALIDA_INVALIDA", False, str(uuid.uuid4()))
    return consultar_derivada(original_id, modelo_id)


def preparar_fila_derivada(
    original_id,
    modelo_id,
    bucket: str,
    ruta_storage: str,
    redactada_bytes: bytes,
    regiones,
    ancho_px: int,
    alto_px: int,
    sha256: str,
    detecciones=None,
) -> dict:
    """Arma la fila a escribir en evidencias (derivada trazable, sin IO).

    El worker real la inserta con UNIQUE (derivada_de, tipo, modelo_id): un
    reintento concurrente colisiona y reutiliza (idempotencia). Nunca incluye
    binarios codificados en texto, enlaces, recortes ni texto OCR no-objetivo.
    """
    if not _sha_valido(sha256):
        raise NeuralMaskError("SALIDA_INVALIDA", False, str(uuid.uuid4()))
    if not validar_regiones(regiones):
        raise NeuralMaskError("SALIDA_INVALIDA", False, str(uuid.uuid4()))
    if not original_id or not modelo_id or not bucket or not ruta_storage:
        raise NeuralMaskError("SALIDA_INVALIDA", False, str(uuid.uuid4()))
    return {
        "tipo": "redactada",
        "derivada_de": original_id,
        "modelo_id": modelo_id,
        "bucket": bucket,
        "ruta_storage": ruta_storage,
        "mime": "image/webp",
        "tamano_bytes": len(redactada_bytes or b""),
        "sha256_servidor": sha256,
        "regiones_redactadas": list(regiones or []),
        "detecciones": list(detecciones or []),
        "ancho_px": ancho_px,
        "alto_px": alto_px,
    }


def procesar_con_idempotencia(
    original_bytes: bytes,
    detecciones,
    vehiculos,
    consultar_derivada,
    verificar_objeto,
    original_id=None,
    modelo_id=None,
    ref_ejecucion: str = "",
    ubicacion_objetivo=None,
):
    """Orquesta reuse → redaccion → reconciliacion (sin exito descoordinado).

    - consultar_derivada(original_id, modelo_id): puerto a
      neuralmask_derivada_valida(); si retorna id → {"reutilizada": True, ...}
      sin generar ni escribir (no-op: sin nueva fila/evento/objeto).
    - Si no hay derivada valida: redacta en pixeles y pide el objeto a
      verificar_objeto() → dict {tamano_bytes, sha256} o bool; si
      verificar_reconciliacion(fila_candidata, objeto) es False → falla
      cerrado (NeuralMaskError) sin declarar exito.
    Retorna {"reutilizada", "derivada_id"?, "redactada", "miniatura",
    "regiones", "meta"}. La escritura de la fila/evento/objeto la hace el
    llamante con la fila de preparar_fila_derivada().
    """
    ref = ref_ejecucion or str(uuid.uuid4())
    existente = resolver_idempotencia(consultar_derivada, original_id, modelo_id)
    if existente is not None:
        return {"reutilizada": True, "derivada_id": existente, "ref_ejecucion": ref}
    redactada, miniatura, regiones, meta = redactar(
        original_bytes, detecciones, vehiculos, ref, ubicacion_objetivo
    )
    sha = hashlib.sha256(redactada).hexdigest()
    meta = dict(meta, sha256_servidor=sha)
    fila_candidata = {
        "sha256": sha,
        "derivada_de": original_id,
        "tamano_bytes": len(redactada),
        "purgado_en": None,
    }
    objeto = verificar_objeto() if callable(verificar_objeto) else verificar_objeto
    if not verificar_reconciliacion(fila_candidata, objeto):
        raise NeuralMaskError("STORAGE_RECHAZO", True, ref)
    return {
        "reutilizada": False,
        "redactada": redactada,
        "miniatura": miniatura,
        "regiones": regiones,
        "meta": meta,
        "ref_ejecucion": ref,
    }


def _intentar_pil():
    try:
        from PIL import Image  # type: ignore

        return Image
    except Exception:
        return None


def redactar(original_bytes: bytes, detecciones, vehiculos, ref_ejecucion: str = "",
              ubicacion_objetivo=None):
    """Redacta un original y retorna (redactada, miniatura, regiones, meta).

    Fail-closed: original vacio/ilegible -> NeuralMaskError sin fila valida.
    ubicacion_objetivo (CA ocr-placas-redaccion): bbox 0..1 indicada por el
      usuario; solo esa zona permanece legible, el resto se redacta. None
      conserva la politica historica por vinculo; invalida oculta todo.
    Con PIL disponible decodifica jpeg/webp reales y re-encodea; sin PIL usa
    el formato fixture (cabecera + RGB). La decision de regiones es identica
    en ambos caminos (paridad dev/prod: ORIGEN_DATO no la altera).
    """
    ref = ref_ejecucion or str(uuid.uuid4())
    if not original_bytes:
        raise NeuralMaskError("ORIGINAL_NO_EXISTE", False, ref)
    regiones = decidir_regiones(detecciones, vehiculos, ubicacion_objetivo)
    if not validar_regiones(regiones):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)

    image_mod = _intentar_pil()
    if image_mod is not None:
        import io

        try:
            # Solo JPEG/PNG/WebP dentro del techo de píxeles del worker.
            img = decodificar_rgb(original_bytes)
        except Exception:
            raise NeuralMaskError("HUELLA_INVALIDA", False, ref)
        ancho, alto = img.size
        rgb = img.tobytes()
        rgb_red = aplicar_redaccion_rgb(ancho, alto, rgb, regiones)
        red_img = image_mod.frombytes("RGB", (ancho, alto), rgb_red)
        buf = io.BytesIO()
        red_img.save(buf, format="JPEG", quality=92)
        redactada = buf.getvalue()
        nw, nh, mini_rgb = generar_miniatura_rgb(ancho, alto, rgb_red)
        mini_img = image_mod.frombytes("RGB", (nw, nh), mini_rgb)
        mbuf = io.BytesIO()
        mini_img.save(mbuf, format="WEBP", quality=85)
        miniatura = mbuf.getvalue()
        meta = {
            "ancho_px": ancho,
            "alto_px": alto,
            "modelo_clave": clave_modelo(),
            "origen_dato": origen_dato(),
            "ref_ejecucion": ref,
        }
        return redactada, miniatura, regiones, meta

    # Camino sin dependencias (fixtures/dev): formato crudo.
    ancho, alto, rgb = decodificar_fixture(original_bytes)
    rgb_red = aplicar_redaccion_rgb(ancho, alto, rgb, regiones)
    nw, nh, mini_rgb = generar_miniatura_rgb(ancho, alto, rgb_red)
    meta = {
        "ancho_px": ancho,
        "alto_px": alto,
        "modelo_clave": clave_modelo(),
        "origen_dato": origen_dato(),
        "ref_ejecucion": ref,
    }
    return codificar_fixture(ancho, alto, rgb_red), codificar_fixture(nw, nh, mini_rgb), regiones, meta
