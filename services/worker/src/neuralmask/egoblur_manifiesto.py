"""NeuralMask EgoBlur: manifiesto de provision fail-closed (T1 del plan).

Valida la identidad verificable de los dos artefactos JIT (rostro + placa)
antes de provisionar. Pendiente = NO_APTO. Sin red, sin PII en logs.

Convenciones: snake_case, docstrings ES fail-closed, stdlib primero,
solo NeuralMaskError/CODIGOS_ERROR de redaccion.py.
"""

from __future__ import annotations

import datetime
import hashlib
import json
import os
import re
import uuid

from neuralmask.redaccion import NeuralMaskError, error_seguro, log_neuralmask

SPDX_ACEPTADOS = ("Apache-2.0",)
RUNTIME_ACEPTADO = "egoblur-jit"
FUNCIONES_ESPERADAS = ("rostro", "placa")
FORMATOS_ACEPTADOS = ("jit",)
TIPOS_ORIGEN = ("oficial", "excepcional")

_SHA64_RE = re.compile(r"^[0-9a-f]{64}$")

FUENTE_LOG = "egoblur-provision"


def _falla(artefacto: str, campo: str, codigo: str) -> dict:
    return {"artefacto": artefacto, "campo": campo, "codigo": codigo}


def _no_vacio(valor) -> bool:
    return isinstance(valor, str) and valor.strip() != ""


def _fecha_iso_valida(valor) -> bool:
    if not isinstance(valor, str) or not valor.strip():
        return False
    try:
        datetime.datetime.fromisoformat(valor)
    except Exception:
        return False
    return True


def cargar_manifiesto(ruta: str) -> dict:
    """Carga el manifiesto JSON desde disco. Falla fail-closed si ilegible."""
    ref = str(uuid.uuid4())
    try:
        with open(ruta, "r", encoding="utf-8") as fh:
            datos = json.load(fh)
    except FileNotFoundError:
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    except Exception:
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", False, ref)
    if not isinstance(datos, dict):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    return datos


def _validar_artefacto(art: dict, version_conjunto: str) -> list:
    fallos: list = []
    funcion = art.get("funcion") if isinstance(art, dict) else None
    nombre = funcion if funcion in FUNCIONES_ESPERADAS else "desconocido"

    if not isinstance(art, dict):
        return [_falla(nombre, "artefacto", "SALIDA_INVALIDA")]
    # version: mezcla de versiones rechaza el par (sin uso parcial).
    if art.get("version") != version_conjunto:
        fallos.append(_falla(nombre, "version", "SALIDA_INVALIDA"))
    if art.get("formato") not in FORMATOS_ACEPTADOS:
        fallos.append(_falla(nombre, "formato", "SALIDA_INVALIDA"))

    # origen: atestacion del operador (D-A1).
    origen = art.get("origen")
    if not isinstance(origen, dict):
        fallos.append(_falla(nombre, "origen", "MODELO_NO_DISPONIBLE"))
        origen = {}
    tipo = origen.get("tipo")
    if tipo not in TIPOS_ORIGEN:
        fallos.append(_falla(nombre, "origen.tipo", "MODELO_NO_DISPONIBLE"))
    if not _no_vacio(origen.get("fuente")):
        fallos.append(_falla(nombre, "origen.fuente", "MODELO_NO_DISPONIBLE"))
    if not _no_vacio(origen.get("evidencia")):
        fallos.append(_falla(nombre, "origen.evidencia", "MODELO_NO_DISPONIBLE"))
    if origen.get("verificada") is not True:
        fallos.append(_falla(nombre, "origen.verificada", "MODELO_NO_DISPONIBLE"))
    if tipo == "excepcional":
        ap = art.get("aprobacion_excepcional")
        if not isinstance(ap, dict):
            fallos.append(_falla(nombre, "aprobacion_excepcional", "MODELO_NO_DISPONIBLE"))
        elif not (
            ap.get("aprobada") is True
            and _no_vacio(ap.get("aprobada_por"))
            and _fecha_iso_valida(ap.get("fecha"))
            and _no_vacio(ap.get("evidencia"))
        ):
            fallos.append(_falla(nombre, "aprobacion_excepcional", "MODELO_NO_DISPONIBLE"))

    # url directa: prefijo seguro exigido (D-A1). exclusion-documentada: validacion de prefijo de URL directa del manifiesto.
    url = art.get("url_directa")
    if not (isinstance(url, str) and (url.startswith("https://") or url.startswith("file://"))):  # exclusion-documentada: validacion de prefijo de URL directa del manifiesto.
        fallos.append(_falla(nombre, "url_directa", "MODELO_NO_DISPONIBLE"))

    sha = art.get("sha256")
    if not (isinstance(sha, str) and _SHA64_RE.match(sha)):
        fallos.append(_falla(nombre, "sha256", "MODELO_NO_DISPONIBLE"))
    tam = art.get("tamano_bytes")
    if not (isinstance(tam, int) and not isinstance(tam, bool) and tam > 0):
        fallos.append(_falla(nombre, "tamano_bytes", "MODELO_NO_DISPONIBLE"))

    lic = art.get("licencia")
    if not isinstance(lic, dict):
        fallos.append(_falla(nombre, "licencia", "MODELO_NO_DISPONIBLE"))
    else:
        if lic.get("spdx") not in SPDX_ACEPTADOS:
            fallos.append(_falla(nombre, "licencia.spdx", "MODELO_NO_DISPONIBLE"))
        if lic.get("verificada") is not True:
            fallos.append(_falla(nombre, "licencia.verificada", "MODELO_NO_DISPONIBLE"))
        if not _no_vacio(lic.get("evidencia_url")):
            fallos.append(_falla(nombre, "licencia.evidencia_url", "MODELO_NO_DISPONIBLE"))

    runtime = art.get("runtime")
    if not (isinstance(runtime, dict) and runtime.get("nombre") == RUNTIME_ACEPTADO):
        fallos.append(_falla(nombre, "runtime.nombre", "SALIDA_INVALIDA"))
    return fallos


def validar_manifiesto(manifiesto: dict) -> tuple:
    """Valida el manifiesto. Retorna (apto, fallos[{artefacto,campo,codigo}]).

    Fail-closed: cualquier pendiente o mezcla produce apto=False.
    Solo registra artefacto+campo+codigo (jamas URL, hash ni PII).
    """
    ref = str(uuid.uuid4())
    fallos: list = []
    if not isinstance(manifiesto, dict):
        log_neuralmask(FUENTE_LOG, ref, "manifiesto invalido campo=artefacto codigo=SALIDA_INVALIDA")
        return False, [_falla("par", "artefactos", "SALIDA_INVALIDA")]
    version_conjunto = manifiesto.get("version_conjunto")
    if not _no_vacio(version_conjunto):
        return False, [_falla("par", "version_conjunto", "SALIDA_INVALIDA")]
    arts = manifiesto.get("artefactos")
    if not isinstance(arts, list) or len(arts) != 2:
        log_neuralmask(FUENTE_LOG, ref, "manifiesto incompleto campo=artefactos codigo=SALIDA_INVALIDA")
        return False, [_falla("par", "artefactos", "SALIDA_INVALIDA")]
    funciones = sorted([a.get("funcion") for a in arts if isinstance(a, dict)])
    if funciones != ["placa", "rostro"]:
        return False, [_falla("par", "artefactos", "SALIDA_INVALIDA")]
    for art in arts:
        for f in _validar_artefacto(art, version_conjunto):
            fallos.append(f)
            log_neuralmask(
                FUENTE_LOG, ref,
                "falla artefacto=%s campo=%s codigo=%s" % (f["artefacto"], f["campo"], f["codigo"]),
            )
    apto = len(fallos) == 0
    if apto:
        log_neuralmask(FUENTE_LOG, ref, "manifiesto apto codigo=ok")
    return apto, fallos


def verificar_bytes(ruta: str, sha_esperado: str, tamano_esperado: int) -> bool:
    """Verifica tamano + SHA-256 por streaming (sin cargar todo en RAM).

    Retorna False ante cualquier discrepancia o error de lectura.
    """
    try:
        if not (isinstance(sha_esperado, str) and _SHA64_RE.match(sha_esperado)):
            return False
        if not (isinstance(tamano_esperado, int) and not isinstance(tamano_esperado, bool) and tamano_esperado > 0):
            return False
        digest = hashlib.sha256()
        total = 0
        with open(ruta, "rb") as fh:
            while True:
                bloque = fh.read(65536)
                if not bloque:
                    break
                digest.update(bloque)
                total += len(bloque)
        if total != tamano_esperado:
            return False
        return digest.hexdigest() == sha_esperado
    except Exception:
        return False


def envelope_desde_fallos(fallos: list, ref_ejecucion: str = "") -> dict:
    """Envelope seguro desde fallos de validacion (sin PII)."""
    ref = ref_ejecucion or str(uuid.uuid4())
    codigo = "MODELO_NO_DISPONIBLE"
    for f in fallos or []:
        if isinstance(f, dict) and f.get("codigo") == "SALIDA_INVALIDA":
            codigo = "SALIDA_INVALIDA"
            break
    return error_seguro(codigo, False, ref)
