"""Provison EgoBlur Gen2 pre-activacion (via unica de obtencion).

Valida el manifiesto y provisiona el par completo rostro+placa a disco
local con verificacion de tamano + SHA-256, staging atomico e
idempotencia por hash. El runtime jamas descarga: esta es la unica via
de obtencion de pesos (ver --help). La instalacion valida es siempre el
par completo (--artefacto todos); --artefacto rostro|placa es solo
diagnostico y nunca constituye instalacion valida.

Uso:
  descargar_egoblur.py --check-only [--manifiesto ...]
  descargar_egoblur.py --provision [--artefacto todos|rostro|placa]
                        [--manifiesto ...] [--out-dir ...]

Sales: 0 ok | 2 manifiesto NO_APTO (--check-only o manifiesto no apto)
  | 1 error de provision (sin reemplazar ningun destino previo valido).
Sin secretos, sin reintentos, timeout 120s. Envolventes sin PII/URL/hash.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import urllib.parse
import urllib.request
import uuid

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src"))

from neuralmask.egoblur_manifiesto import (  # noqa: E402
    cargar_manifiesto,
    validar_manifiesto,
    verificar_bytes,
)
from neuralmask.redaccion import NeuralMaskError, log_neuralmask  # noqa: E402

TIMEOUT_SEG = 120
NOMBRE_DESTINO = "egoblur-gen2-{funcion}.jit"


def _manifiesto_default() -> str:
    return "./modelos/MANIFIESTO.json"


def _out_dir_default() -> str:
    return os.environ.get("MODELOS_DIR", "./modelos")


def _emitir(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


def _fallo_seguro(artefacto: str, codigo: str, reintentable: bool) -> dict:
    return {
        "fase": "provision",
        "artefacto": artefacto,
        "codigo": codigo,
        "reintentable": reintentable,
        "ref_ejecucion": str(uuid.uuid4()),
    }


def _obtener_bytes(url: str, timeout: int) -> bytes:
    """Obtiene los bytes de la fuente declarada (file local o descarga segura)."""
    if url.startswith("file://"):
        ruta = urllib.parse.urlparse(url).path
        with open(ruta, "rb") as fh:
            return fh.read()
    if url.startswith("https://"):  # exclusion-documentada: descarga pre-activacion desde URL directa del manifiesto.
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            return resp.read()
    raise NeuralMaskError("MODELO_NO_DISPONIBLE", False, str(uuid.uuid4()))


def _descargar_a_tmp(artefacto: dict, out_dir: str) -> dict:
    """Descarga un artefacto a <destino>.tmp y lo verifica (sin reemplazar).

    Retorna dict interno: {funcion, destino, tmp, reutilizado, ok,
    resultado}. Si el destino ya verifica → reutilizado True sin red.
    Si la descarga o verificacion falla → ok False con resultado
    no_provisionado seguro y sin .tmp remanente. Nunca toca el destino.
    """
    ref = str(uuid.uuid4())
    funcion = artefacto.get("funcion")
    destino = os.path.join(out_dir, NOMBRE_DESTINO.format(funcion=funcion))
    tmp = destino + ".tmp"
    sha = artefacto.get("sha256")
    tam = artefacto.get("tamano_bytes")
    url = artefacto.get("url_directa")
    if os.path.exists(destino) and verificar_bytes(destino, sha, tam):
        log_neuralmask("egoblur-provision", ref, "reutilizado artefacto=%s" % funcion)
        return {"funcion": funcion, "destino": destino, "tmp": None,
                "reutilizado": True, "ok": True, "resultado": None}
    try:
        datos = _obtener_bytes(url, TIMEOUT_SEG)
    except NeuralMaskError as exc:
        log_neuralmask("egoblur-provision", ref, "descarga rechazada artefacto=%s codigo=%s" % (funcion, exc.codigo))
        return {"funcion": funcion, "destino": destino, "tmp": None,
                "reutilizado": False, "ok": False,
                "resultado": {"artefacto": funcion, "estado": "no_provisionado",
                              **_fallo_seguro(funcion, exc.codigo, exc.reintentable)}}
    except Exception:
        log_neuralmask("egoblur-provision", ref, "descarga fallida artefacto=%s codigo=MODELO_NO_DISPONIBLE" % funcion)
        return {"funcion": funcion, "destino": destino, "tmp": None,
                "reutilizado": False, "ok": False,
                "resultado": {"artefacto": funcion, "estado": "no_provisionado",
                              **_fallo_seguro(funcion, "MODELO_NO_DISPONIBLE", False)}}
    try:
        with open(tmp, "wb") as fh:
            fh.write(datos)
    except Exception:
        try:
            os.remove(tmp)
        except Exception:
            pass
        return {"funcion": funcion, "destino": destino, "tmp": None,
                "reutilizado": False, "ok": False,
                "resultado": {"artefacto": funcion, "estado": "no_provisionado",
                              **_fallo_seguro(funcion, "MODELO_NO_DISPONIBLE", False)}}
    if not verificar_bytes(tmp, sha, tam):
        try:
            os.remove(tmp)
        except Exception:
            pass
        log_neuralmask("egoblur-provision", ref, "verificacion fallida artefacto=%s codigo=MODELO_NO_DISPONIBLE" % funcion)
        return {"funcion": funcion, "destino": destino, "tmp": None,
                "reutilizado": False, "ok": False,
                "resultado": {"artefacto": funcion, "estado": "no_provisionado",
                              **_fallo_seguro(funcion, "MODELO_NO_DISPONIBLE", False)}}
    return {"funcion": funcion, "destino": destino, "tmp": tmp,
            "reutilizado": False, "ok": True, "resultado": None}


def _provisionar_uno(artefacto: dict, out_dir: str) -> dict:
    """Via de diagnostico para un solo artefacto (no es instalacion valida).

    Descarga a .tmp, verifica y reemplaza solo ese destino. El llamante
    (main) marca el resultado con la advertencia de parcial-diagnostico.
    """
    ref = str(uuid.uuid4())
    pieza = _descargar_a_tmp(artefacto, out_dir)
    funcion = pieza["funcion"]
    if pieza["reutilizado"]:
        return {"artefacto": funcion, "estado": "provisionado", "reutilizado": True}
    if not pieza["ok"]:
        return dict(pieza["resultado"] or {})
    os.replace(pieza["tmp"], pieza["destino"])
    log_neuralmask("egoblur-provision", ref, "provisionado artefacto=%s" % funcion)
    return {"artefacto": funcion, "estado": "provisionado", "reutilizado": False}


ADVERTENCIA_PARCIAL = (
    "via-diagnostico-parcial-no-valida: la instalacion valida exige el par "
    "completo (--artefacto todos); este resultado no habilita el blur"
)


def _provisionar_par(artefactos_por_funcion: dict, out_dir: str) -> tuple:
    """Provision atomica del par completo rostro+placa.

    Descarga y verifica AMBOS a *.tmp; solo si los dos verifican publica
    ambos con respaldo+rollback: antes de reemplazar copia cada destino
    existente a *.bak, luego hace os.replace() de cada .tmp; si cualquier
    publicacion falla, restaura los destinos previos desde *.bak, elimina
    .tmp y .bak remanentes, no deja par mezclado y retorna codigo 1 con
    un resultado no_provisionado por artefacto. Si uno falla en descarga
    o verificacion, elimina los *.tmp, no toca ningun destino previo
    valido y retorna codigo 1 (el verificado-pero-abortado se declara
    no_provisionado con nota par-incompleto, sin presentarlo como
    instalacion). Retorna (resultados, codigo_salida).
    """
    ref = str(uuid.uuid4())
    piezas = {}
    for funcion in ("rostro", "placa"):
        piezas[funcion] = _descargar_a_tmp(
            artefactos_por_funcion.get(funcion, {}), out_dir)
    if not all(p["ok"] for p in piezas.values()):
        for pieza in piezas.values():
            if pieza.get("tmp"):
                try:
                    os.remove(pieza["tmp"])
                except Exception:
                    pass
        log_neuralmask("egoblur-provision", ref,
                       "par incompleto: no se reemplazo ningun destino codigo=MODELO_NO_DISPONIBLE")
        resultados = []
        for funcion in ("rostro", "placa"):
            pieza = piezas[funcion]
            if not pieza["ok"]:
                resultados.append(dict(pieza["resultado"] or {}))
            else:
                resultados.append({"artefacto": funcion, "estado": "no_provisionado",
                                   **_fallo_seguro(funcion, "MODELO_NO_DISPONIBLE", False),
                                   "nota": "par-incompleto-no-reemplazado"})
        return resultados, 1
    # Ambos verificados: publicar con respaldo para rollback ante fallo.
    respaldos: dict = {}
    try:
        for funcion in ("rostro", "placa"):
            pieza = piezas[funcion]
            if pieza["reutilizado"] or not pieza.get("tmp"):
                continue
            destino = pieza["destino"]
            respaldo = destino + ".bak"
            if os.path.exists(destino):
                with open(destino, "rb") as fh_origen:
                    contenido_previo = fh_origen.read()
                with open(respaldo, "wb") as fh_respaldo:
                    fh_respaldo.write(contenido_previo)
                respaldos[funcion] = respaldo
            else:
                respaldos[funcion] = None
    except Exception:
        for respaldo in respaldos.values():
            if respaldo:
                try:
                    os.remove(respaldo)
                except Exception:
                    pass
        for pieza in piezas.values():
            if pieza.get("tmp"):
                try:
                    os.remove(pieza["tmp"])
                except Exception:
                    pass
        log_neuralmask("egoblur-provision", ref,
                       "respaldo fallido: no se reemplazo ningun destino codigo=MODELO_NO_DISPONIBLE")
        return ([{"artefacto": funcion, "estado": "no_provisionado",
                  **_fallo_seguro(funcion, "MODELO_NO_DISPONIBLE", False),
                  "nota": "respaldo-fallido-no-reemplazado"}
                 for funcion in ("rostro", "placa")], 1)
    publicados: list = []
    try:
        resultados = []
        for funcion in ("rostro", "placa"):
            pieza = piezas[funcion]
            if pieza["reutilizado"]:
                resultados.append({"artefacto": funcion, "estado": "provisionado",
                                   "reutilizado": True})
            else:
                os.replace(pieza["tmp"], pieza["destino"])
                publicados.append(funcion)
                log_neuralmask("egoblur-provision", ref,
                               "provisionado artefacto=%s" % funcion)
                resultados.append({"artefacto": funcion, "estado": "provisionado",
                                   "reutilizado": False})
    except Exception:
        restaurados: list = []
        fallos_restauracion: list = []
        for funcion in publicados:
            respaldo = respaldos.get(funcion)
            destino = piezas[funcion]["destino"]
            try:
                if respaldo and os.path.exists(respaldo):
                    os.replace(respaldo, destino)
                    restaurados.append(funcion)
                else:
                    try:
                        os.remove(destino)
                    except Exception:
                        pass
                    restaurados.append(funcion)
            except Exception:
                fallos_restauracion.append(funcion)
        for funcion, respaldo in respaldos.items():
            if funcion in publicados:
                continue
            if respaldo:
                try:
                    os.remove(respaldo)
                except Exception:
                    pass
        for pieza in piezas.values():
            tmp = pieza.get("tmp")
            if tmp and os.path.exists(tmp):
                try:
                    os.remove(tmp)
                except Exception:
                    pass
        # Si alguna restauracion fallo, se conserva su *.bak como respaldo
        # manual (no se elimina): perder el backup seria peor que dejar
        # un temporal. Solo se eliminan los *.bak ya restaurados (que tras
        # os.replace exitoso ya no existen como ruta).
        if fallos_restauracion:
            log_neuralmask("egoblur-provision", ref,
                           "publicacion fallida: restauracion parcial codigo=MODELO_NO_DISPONIBLE")
        else:
            log_neuralmask("egoblur-provision", ref,
                           "publicacion fallida: par anterior restaurado codigo=MODELO_NO_DISPONIBLE")
        return ([{"artefacto": funcion, "estado": "no_provisionado",
                  **_fallo_seguro(funcion, "MODELO_NO_DISPONIBLE", False),
                  "nota": "publicacion-fallida-rollback"}
                 for funcion in ("rostro", "placa")], 1)
    for respaldo in respaldos.values():
        if respaldo:
            try:
                os.remove(respaldo)
            except Exception:
                pass
    return resultados, 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(
        description="Provisiona los JIT EgoBlur Gen2 pre-activacion. "
        "El runtime jamas descarga pesos ni usa red externa: la operacion normal "
        "solo lee artefactos locales ya homologados."
    )
    parser.add_argument("--manifiesto", default=_manifiesto_default())
    parser.add_argument("--out-dir", default=None)
    parser.add_argument("--check-only", action="store_true", help="solo valida el manifiesto (exit 2 si NO_APTO)")
    parser.add_argument("--provision", action="store_true", help="descarga y verifica los artefactos")
    parser.add_argument("--artefacto", choices=("rostro", "placa", "todos"), default="todos",
                        help="instalacion valida solo con 'todos' (par completo); "
                             "rostro|placa es diagnostico y no habilita el blur")
    args = parser.parse_args(argv)
    out_dir = args.out_dir or _out_dir_default()
    ref = str(uuid.uuid4())
    try:
        manifiesto = cargar_manifiesto(args.manifiesto)
    except NeuralMaskError as exc:
        _emitir({"estado": "no_apto", **exc.envelope(), "fase": "provision"})
        return 2
    apto, fallos = validar_manifiesto(manifiesto)
    if args.check_only and not args.provision:
        if not apto:
            _emitir({"estado": "no_apto", "fase": "provision", "fallos": fallos})
            return 2
        _emitir({"estado": "apto", "fase": "provision"})
        return 0
    if not args.provision:
        parser.print_help()
        return 2
    if not apto:
        _emitir({"estado": "no_apto", "fase": "provision", "fallos": fallos})
        return 2
    os.makedirs(out_dir, exist_ok=True)
    por_funcion = {a.get("funcion"): a for a in manifiesto.get("artefactos", []) if isinstance(a, dict)}
    if args.artefacto == "todos":
        resultados, codigo_salida = _provisionar_par(por_funcion, out_dir)
        for resultado in resultados:
            _emitir(resultado)
        log_neuralmask("egoblur-provision", ref, "provision fin codigo_salida=%d" % codigo_salida)
        return codigo_salida
    log_neuralmask("egoblur-provision", ref,
                   "aviso via diagnostica parcial codigo=MODELO_NO_DISPONIBLE")
    sys.stderr.write("aviso: %s\n" % ADVERTENCIA_PARCIAL)
    resultado = _provisionar_uno(por_funcion.get(args.artefacto, {}), out_dir)
    resultado = {**resultado, "advertencia": "parcial-diagnostico-no-valida"}
    _emitir(resultado)
    codigo_salida = 0 if resultado.get("estado") == "provisionado" else 1
    log_neuralmask("egoblur-provision", ref, "provision fin codigo_salida=%d" % codigo_salida)
    return codigo_salida


if __name__ == "__main__":
    raise SystemExit(main())
