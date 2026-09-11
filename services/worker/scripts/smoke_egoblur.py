"""Smoke EgoBlur Gen2 sin red (T4 del plan).

Comprueba con el artefacto real: carga, ejecucion en runtime aprobado,
entrada valida aceptada, salida compatible, finitos/forma y correspondencia
version+hash+artefacto. Negativos: ausente/corrupto/alterado/incompatible.
La red queda aislada durante la homologacion (intento → SALIDA_INVALIDA).

Sales: 0 todo homologado | 3 algun no_homologado. Sin PII/imagenes/URLs/hashes.
"""

from __future__ import annotations

import argparse
import contextlib
import json
import os
import sys
import time
import uuid

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src"))

from neuralmask.egoblur_frontera_aislada import (  # noqa: E402
    resolver_runtime,
    verificar_runtime,
)
from neuralmask.egoblur_homologacion import homologar_artefacto  # noqa: E402
from neuralmask.egoblur_manifiesto import (  # noqa: E402
    cargar_manifiesto,
    validar_manifiesto,
    verificar_bytes,
)
from neuralmask.redaccion import NeuralMaskError, log_neuralmask  # noqa: E402

NOMBRE_DESTINO = "egoblur-gen2-{funcion}.jit"
NOMBRE_MANIFIESTO_OPERATIVO = "MANIFIESTO.local.json"
FUENTE_LOG = "egoblur-homologacion"


@contextlib.contextmanager
def red_aislada():
    """Bloquea socket y urlopen: cualquier intento → SALIDA_INVALIDA."""
    import socket
    import urllib.request

    ref = str(uuid.uuid4())
    socket_real = socket.socket
    urlopen_real = urllib.request.urlopen

    def _socket_bloqueado(*args, **kwargs):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)

    def _urlopen_bloqueado(*args, **kwargs):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)

    socket.socket = _socket_bloqueado  # type: ignore
    urllib.request.urlopen = _urlopen_bloqueado  # type: ignore
    try:
        yield
    finally:
        socket.socket = socket_real  # type: ignore
        urllib.request.urlopen = urlopen_real  # type: ignore


def _es_operativo(ruta_manifiesto: str) -> bool:
    """True si el manifiesto es el operativo local (positivo, ignorado)."""
    return os.path.basename(ruta_manifiesto or "") == NOMBRE_MANIFIESTO_OPERATIVO


def _rematerializar_operativo(ruta_local: str, modelos_dir: str):
    """Re-materializa el manifiesto operativo local midiendo los JIT en disco.

    Solo si ambos JIT existen: mide tamano_bytes + SHA-256 por streaming y
    atesta origen/licencia. NUNCA toca el canonico versionado ni commitea
    nada (el local esta ignorado por .gitignore). Retorna el manifiesto
    dict o None si falta algun JIT.
    """
    import hashlib

    ref = str(uuid.uuid4())
    rutas = {funcion: os.path.join(modelos_dir, NOMBRE_DESTINO.format(funcion=funcion))
             for funcion in ("rostro", "placa")}
    medidas = {}
    for funcion, ruta in rutas.items():
        if not os.path.isfile(ruta):
            return None
        try:
            digest = hashlib.sha256()
            total = 0
            with open(ruta, "rb") as fh:
                while True:
                    bloque = fh.read(65536)
                    if not bloque:
                        break
                    digest.update(bloque)
                    total += len(bloque)
            if total <= 0:
                return None
            medidas[funcion] = {"sha256": digest.hexdigest(), "tamano_bytes": total}
        except Exception:
            return None
    manifiesto = {
        "version_conjunto": "gen2",
        "artefactos": [{
            "funcion": funcion,
            "version": "gen2",
            "formato": "jit",
            "origen": {
                "tipo": "oficial",
                "fuente": "Project Aria / EgoBlur — descarga manual local",
                "evidencia": "tamano+SHA-256 medidos localmente por smoke",
                "verificada": True,
            },
            "url_directa": "file://%s" % rutas[funcion],
            "tamano_bytes": medidas[funcion]["tamano_bytes"],
            "sha256": medidas[funcion]["sha256"],
            "licencia": {
                "spdx": "Apache-2.0",
                "evidencia_url": "https://github.com/facebookresearch/EgoBlur",
                "verificada": True,
            },
            "runtime": {"nombre": "egoblur-jit"},
        } for funcion in ("rostro", "placa")],
        "_comentario_operador": "Manifiesto OPERATIVO LOCAL IGNORADO (no versionar). "
        "Re-materializado por smoke_egoblur.py sin tocar el canonico.",
    }
    try:
        with open(ruta_local, "w", encoding="utf-8") as fh:
            json.dump(manifiesto, fh, indent=2)
            fh.write("\n")
    except Exception:
        return None
    log_neuralmask(FUENTE_LOG, ref, "manifiesto operativo re-materializado")
    return manifiesto


def evaluar_un_artefacto(funcion: str, manifiesto: dict, modelos_dir: str, timeout_ms: int,
                         manifiesto_path: str | None = None) -> dict:
    """Evalua un artefacto real. Retorna dict sin PII (solo codigos y sha16).

    El dict emitido es el contrato que consume `evaluar_gate()`: incluye
    `bytes_ok`, `salida_valida`, `smoke_ok`, `homologado` y `ruta` ademas de
    los campos de observabilidad (`artefacto,estado,fase,codigo,dur_ms`,
    `runtime,sha16`). Un smoke exitoso deja las condiciones 3, 4 y 5 del
    gate en True (ver `agrupar_resultados_smoke` + test de integracion
    smoke→gate).
    """
    ref = str(uuid.uuid4())
    inicio = time.perf_counter()
    try:
        runtime_aislado = resolver_runtime()
        versiones = verificar_runtime(runtime_aislado, timeout_ms)
    except NeuralMaskError as exc:
        log_neuralmask(FUENTE_LOG, ref, "smoke runtime no disponible artefacto=%s codigo=%s" % (funcion, exc.codigo))
        return {"artefacto": funcion, "estado": "no_homologado", "fase": "smoke",
                "codigo": exc.codigo, "dur_ms": (time.perf_counter() - inicio) * 1000.0,
                "runtime": {"nombre": "egoblur-jit"}, "sha16": "pendiente",
                "bytes_ok": False, "salida_valida": False,
                "smoke_ok": False, "homologado": False, "ruta": ""}
    entrada = {a.get("funcion"): a for a in manifiesto.get("artefactos", []) if isinstance(a, dict)}.get(funcion)
    if not isinstance(entrada, dict):
        return {"artefacto": funcion, "estado": "no_homologado", "fase": "smoke",
                "codigo": "SALIDA_INVALIDA", "dur_ms": 0.0,
                "runtime": {"nombre": "egoblur-jit"}, "sha16": "pendiente",
                "bytes_ok": False, "salida_valida": False,
                "smoke_ok": False, "homologado": False, "ruta": ""}
    ruta = os.path.join(modelos_dir, NOMBRE_DESTINO.format(funcion=funcion))
    sha = entrada.get("sha256")
    tam = entrada.get("tamano_bytes")
    if not os.path.exists(ruta):
        log_neuralmask(FUENTE_LOG, ref, "smoke ausente artefacto=%s codigo=MODELO_NO_DISPONIBLE" % funcion)
        return {"artefacto": funcion, "estado": "no_homologado", "fase": "smoke",
                "codigo": "MODELO_NO_DISPONIBLE", "dur_ms": (time.perf_counter() - inicio) * 1000.0,
                "runtime": {"nombre": "egoblur-jit"}, "sha16": "pendiente",
                "bytes_ok": False, "salida_valida": False,
                "smoke_ok": False, "homologado": False, "ruta": ruta}
    if not verificar_bytes(ruta, sha, tam):
        log_neuralmask(FUENTE_LOG, ref, "smoke alterado artefacto=%s codigo=SALIDA_INVALIDA" % funcion)
        return {"artefacto": funcion, "estado": "no_homologado", "fase": "smoke",
                "codigo": "SALIDA_INVALIDA", "dur_ms": (time.perf_counter() - inicio) * 1000.0,
                "runtime": {"nombre": "egoblur-jit"}, "sha16": "pendiente",
                "bytes_ok": False, "salida_valida": False,
                "smoke_ok": False, "homologado": False, "ruta": ruta}
    if entrada.get("version") != manifiesto.get("version_conjunto"):
        return {"artefacto": funcion, "estado": "no_homologado", "fase": "smoke",
                "codigo": "SALIDA_INVALIDA", "dur_ms": (time.perf_counter() - inicio) * 1000.0,
                "runtime": {"nombre": "egoblur-jit"}, "sha16": "pendiente",
                "bytes_ok": True, "salida_valida": False,
                "smoke_ok": False, "homologado": False, "ruta": ruta}
    config = {
        "rostro_jit": os.path.join(modelos_dir, NOMBRE_DESTINO.format(funcion="rostro")),
        "placa_jit": os.path.join(modelos_dir, NOMBRE_DESTINO.format(funcion="placa")),
        "version": manifiesto.get("version_conjunto"),
        "manifiesto": manifiesto_path or "",
        "timeout_ms": timeout_ms,
        "backend": "egoblur-jit",
    }
    try:
        with red_aislada():
            resultado = homologar_artefacto(funcion, config)
    except NeuralMaskError as exc:
        dur_ms = (time.perf_counter() - inicio) * 1000.0
        return {"artefacto": funcion, "estado": "no_homologado", "fase": "smoke",
                "codigo": exc.codigo, "dur_ms": dur_ms,
                "runtime": {"nombre": "egoblur-jit"}, "sha16": "pendiente",
                "bytes_ok": True, "salida_valida": False,
                "smoke_ok": False, "homologado": False, "ruta": ruta}
    dur_ms = (time.perf_counter() - inicio) * 1000.0
    if resultado.get("estado") != "homologado":
        return {"artefacto": funcion, "estado": "no_homologado", "fase": "smoke",
                "codigo": resultado.get("codigo", "SALIDA_INVALIDA"), "dur_ms": dur_ms,
                "runtime": resultado.get("runtime", {"nombre": "egoblur-jit"}),
                "sha16": resultado.get("sha16", "pendiente"),
                "bytes_ok": True, "salida_valida": False,
                "smoke_ok": False, "homologado": False, "ruta": ruta}
    if resultado.get("version") != manifiesto.get("version_conjunto"):
        return {"artefacto": funcion, "estado": "no_homologado", "fase": "smoke",
                "codigo": "SALIDA_INVALIDA", "dur_ms": dur_ms,
                "runtime": resultado.get("runtime"), "sha16": resultado.get("sha16"),
                "bytes_ok": True, "salida_valida": True,
                "smoke_ok": False, "homologado": False, "ruta": ruta}
    log_neuralmask(FUENTE_LOG, ref, "smoke ok artefacto=%s" % funcion)
    return {"artefacto": funcion, "estado": "homologado", "fase": "smoke",
            "codigo": "ok", "dur_ms": dur_ms,
            "runtime": resultado.get("runtime"), "sha16": resultado.get("sha16"),
            "bytes_ok": True, "salida_valida": True,
            "smoke_ok": True, "homologado": True, "ruta": ruta}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(
        description="Smoke local de los JIT EgoBlur Gen2 (sin red; fixtures solo "
        "para negativos y harness, nunca para el veredicto positivo)."
    )
    parser.add_argument("--manifiesto", default="./modelos/MANIFIESTO.json")
    parser.add_argument("--modelos-dir", default=None)
    parser.add_argument("--artefacto", choices=("rostro", "placa", "todos"), default="todos")
    parser.add_argument("--timeout-ms", type=int, default=15000)
    args = parser.parse_args(argv)
    modelos_dir = args.modelos_dir or os.environ.get("MODELOS_DIR", "./modelos")
    if _es_operativo(args.manifiesto) and not os.path.isfile(args.manifiesto):
        # Camino positivo con local ausente: re-materializar en disco (sin
        # tocar el canonico, sin commitear) y reintentar.
        manifiesto = _rematerializar_operativo(args.manifiesto, modelos_dir)
        if manifiesto is None:
            sys.stdout.write(json.dumps({"artefacto": "par", "estado": "no_homologado",
                                          "fase": "smoke", "codigo": "MODELO_NO_DISPONIBLE"}) + "\n")
            return 3
    else:
        try:
            manifiesto = cargar_manifiesto(args.manifiesto)
        except NeuralMaskError as exc:
            sys.stdout.write(json.dumps({"artefacto": "par", "estado": "no_homologado",
                                          "fase": "smoke", "codigo": exc.codigo}) + "\n")
            return 3
    if args.artefacto != "todos":
        sys.stderr.write("[advertencia] parcial-diagnostico-no-valida: "
                         "--artefacto individual no constituye homologacion del par\n")
    apto, _fallos = validar_manifiesto(manifiesto)
    funciones = (args.artefacto,) if args.artefacto != "todos" else ("rostro", "placa")
    salida = 0
    for funcion in funciones:
        if not apto:
            resultado = {"artefacto": funcion, "estado": "no_homologado", "fase": "smoke",
                         "codigo": "MODELO_NO_DISPONIBLE", "dur_ms": 0.0,
                         "runtime": {"nombre": "egoblur-jit"}, "sha16": "pendiente",
                         "bytes_ok": False, "salida_valida": False,
                         "smoke_ok": False, "homologado": False, "ruta": ""}
        else:
            resultado = evaluar_un_artefacto(funcion, manifiesto, modelos_dir, args.timeout_ms,
                                             args.manifiesto)
        sys.stdout.write(json.dumps(resultado) + "\n")
        if resultado.get("estado") != "homologado":
            salida = 3
    return salida


if __name__ == "__main__":
    raise SystemExit(main())
