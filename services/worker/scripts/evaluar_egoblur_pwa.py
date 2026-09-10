"""Evaluacion PWA EgoBlur Gen2 con fotos reales fuera del repo (T5 del plan).

Metrica fijada: recall_conteo = sum(min(detectadas, anotadas))/sum(anotadas)
por clase; FN = sum(anotadas) - sum(min(...)). Conteo por imagen, sin
matching por IoU; denominador explicito. Cero metricas del proveedor.

Dataset: <dataset>/fotos/ + <dataset>/anotaciones.json
  anotaciones.json: {foto: {rostros_n, placas_n}} enteros >= 0, sin texto
  de placas. Fotos y anotaciones con placas jamas se commitean.

La aprobacion (D-A3) se registra editando informe.json.aprobacion fuera del
codigo: {umbrales_aprobados, aprobado_por, fecha ISO}. Ver --help.

--modo-sintetico: harness de formato sin pesos (sintetico=true, nunca
alimenta ACTIVO). El informe real lleva sintetico=false.
"""

from __future__ import annotations

import argparse
import datetime
import json
import math
import os
import subprocess
import sys
import time
import uuid

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src"))

from neuralmask.egoblur_homologacion import (  # noqa: E402
    UMBRALES_MINIMOS,
    UMBRALES_VERSION,
    cargar_artefacto,
    ejecutar_artefacto,
    leer_versiones_runtime,
    mapear_a_contrato,
    preparar_entrada,
    resolver_config,
)
from neuralmask.egoblur_manifiesto import cargar_manifiesto  # noqa: E402
from neuralmask.redaccion import NeuralMaskError, log_neuralmask  # noqa: E402

FUENTE_LOG = "egoblur-homologacion"
LIMITACION_METODO = "conteo por imagen, sin matching por IoU; denominador explicito"
EXT_FOTOS = (".jpg", ".jpeg", ".png", ".heic", ".heif", ".webp")
CLAVES_METRICA_PROVEEDOR = ("proveedor", "vendor", "precision_proveedor", "recall_proveedor", "metrica_proveedor")


def _es_entero_no_negativo(valor) -> bool:
    return isinstance(valor, int) and not isinstance(valor, bool) and valor >= 0


def cargar_anotaciones(ruta: str) -> dict:
    """Carga y valida anotaciones. Placa-texto o metricas ajenas → SALIDA_INVALIDA."""
    ref = str(uuid.uuid4())
    try:
        with open(ruta, "r", encoding="utf-8") as fh:
            datos = json.load(fh)
    except FileNotFoundError:
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, ref)
    except Exception:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if not isinstance(datos, dict) or not datos:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    for foto, entry in datos.items():
        if not isinstance(entry, dict):
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        for clave in entry:
            if clave in CLAVES_METRICA_PROVEEDOR:
                raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        if set(entry.keys()) != {"rostros_n", "placas_n"}:
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        for clave in ("rostros_n", "placas_n"):
            if not _es_entero_no_negativo(entry[clave]):
                raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    return datos


def _percentil(datos: list, p: float) -> float:
    ordenados = sorted(datos)
    if not ordenados:
        return 0.0
    k = max(0, min(len(ordenados) - 1, int(math.ceil(p / 100.0 * len(ordenados))) - 1))
    return float(ordenados[k])


def calcular_metricas(conteos: list) -> dict:
    """Metricas puras desde conteos por imagen.

    conteos: [{rostros_anot, placas_anot, rostros_det, placas_det,
               lat_rostro_ms, lat_placa_ms}].
    """
    ref = str(uuid.uuid4())
    if not conteos:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    rostros_anot = sum(c["rostros_anot"] for c in conteos)
    placas_anot = sum(c["placas_anot"] for c in conteos)
    rostros_min = sum(min(c["rostros_det"], c["rostros_anot"]) for c in conteos)
    placas_min = sum(min(c["placas_det"], c["placas_anot"]) for c in conteos)
    lat_r = [float(c["lat_rostro_ms"]) for c in conteos]
    lat_p = [float(c["lat_placa_ms"]) for c in conteos]
    lat_g = lat_r + lat_p
    denominador = {
        "fotos": len(conteos),
        "rostros_anotados": rostros_anot,
        "placas_anotadas": placas_anot,
    }
    if rostros_anot == 0 or placas_anot == 0:
        return {
            "denominador": denominador,
            "recall_rostros": (rostros_min / rostros_anot) if rostros_anot else None,
            "recall_placas": (placas_min / placas_anot) if placas_anot else None,
            "falsos_negativos": {
                "rostros": rostros_anot - rostros_min,
                "placas": placas_anot - placas_min,
            },
            "latencias": {
                "rostro": {"p50_ms": _percentil(lat_r, 50), "p95_ms": _percentil(lat_r, 95)},
                "placa": {"p50_ms": _percentil(lat_p, 50), "p95_ms": _percentil(lat_p, 95)},
                "global": {"p50_ms": _percentil(lat_g, 50), "p95_ms": _percentil(lat_g, 95)},
            },
            "apto_tecnico": False,
            "no_evaluable": True,
        }
    recall_r = rostros_min / rostros_anot
    recall_p = placas_min / placas_anot
    apto = recall_r >= UMBRALES_MINIMOS["rostro"] and recall_p >= UMBRALES_MINIMOS["placa"]
    return {
        "denominador": denominador,
        "recall_rostros": recall_r,
        "recall_placas": recall_p,
        "falsos_negativos": {
            "rostros": rostros_anot - rostros_min,
            "placas": placas_anot - placas_min,
        },
        "latencias": {
            "rostro": {"p50_ms": _percentil(lat_r, 50), "p95_ms": _percentil(lat_r, 95)},
            "placa": {"p50_ms": _percentil(lat_p, 50), "p95_ms": _percentil(lat_p, 95)},
            "global": {"p50_ms": _percentil(lat_g, 50), "p95_ms": _percentil(lat_g, 95)},
        },
        "apto_tecnico": apto,
        "no_evaluable": False,
    }


def _commit_actual() -> str:
    try:
        out = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True, timeout=10)
        sha = (out.stdout or "").strip()
        return sha if len(sha) == 40 else "desconocido"
    except Exception:
        return "desconocido"


def _sha_corto(sha) -> str:
    if isinstance(sha, str) and len(sha) == 64:
        return sha[:16] + "…"
    return "pendiente"


def construir_informe(conjunto: str, manifiesto: dict, runtime: dict, metricas: dict, sintetico: bool) -> dict:
    por_funcion = {a.get("funcion"): a for a in manifiesto.get("artefactos", []) if isinstance(a, dict)}
    return {
        "conjunto": conjunto,
        "modelo_version": manifiesto.get("version_conjunto"),
        "sha256": {
            "rostro": por_funcion.get("rostro", {}).get("sha256"),
            "placa": por_funcion.get("placa", {}).get("sha256"),
        },
        "runtime": runtime,
        "denominador": metricas["denominador"],
        "recall_rostros": metricas["recall_rostros"],
        "recall_placas": metricas["recall_placas"],
        "falsos_negativos": metricas["falsos_negativos"],
        "latencias": metricas["latencias"],
        "umbrales_version": UMBRALES_VERSION,
        "umbrales_minimos": dict(UMBRALES_MINIMOS),
        "apto_tecnico": metricas["apto_tecnico"],
        "aprobacion": {"umbrales_aprobados": False, "aprobado_por": "", "fecha": ""},
        "limitacion_metodo": LIMITACION_METODO,
        "commit": _commit_actual(),
        "fecha": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "sintetico": sintetico,
    }


def render_md(informe: dict) -> str:
    lineas = [
        "# Evaluacion EgoBlur Gen2 sobre fotos PWA",
        "",
        "Conjunto: `%s` | version: `%s` | fecha: `%s`" % (
            informe.get("conjunto"), informe.get("modelo_version"), informe.get("fecha")),
        "Commit: `%s` | umbrales: `%s` | apto_tecnico: `%s`" % (
            informe.get("commit"), informe.get("umbrales_version"), informe.get("apto_tecnico")),
        "",
        "Hashes (truncados; verificacion completa en `informe.json` local):",
        "",
        "- rostro: `%s`" % _sha_corto((informe.get("sha256") or {}).get("rostro")),
        "- placa: `%s`" % _sha_corto((informe.get("sha256") or {}).get("placa")),
        "",
        "Runtime: `%s`" % ((informe.get("runtime") or {}).get("nombre")),
        "Denominador: `%s`" % (json.dumps(informe.get("denominador"))),
        "Recall rostros: `%s` | recall placas: `%s`" % (
            informe.get("recall_rostros"), informe.get("recall_placas")),
        "Falsos negativos: `%s`" % (json.dumps(informe.get("falsos_negativos"))),
        "Latencias ms: `%s`" % (json.dumps(informe.get("latencias"))),
        "",
        "Metodo: %s." % LIMITACION_METODO,
        "Aprobacion operativa: se registra editando `informe.json.aprobacion` "
        "(umbrales_aprobados, aprobado_por, fecha ISO); sin ella el techo es APTO.",
        "Sintetico: `%s` (un informe sintetico nunca alimenta ACTIVO)." % (informe.get("sintetico")),
        "",
    ]
    return "\n".join(lineas)


def _evaluar_foto_real(ruta_foto: str, modulos: dict, timeout_ms: int) -> dict:
    ref = str(uuid.uuid4())
    with open(ruta_foto, "rb") as fh:
        datos = fh.read()
    conteo = {}
    for funcion in ("rostro", "placa"):
        inicio = time.perf_counter()
        tensor, _prep = preparar_entrada(datos, 0, 0, None)
        salida = ejecutar_artefacto(modulos[funcion], tensor, timeout_ms)
        if not isinstance(salida, list):
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        mapeadas = mapear_a_contrato(salida, funcion)
        dur_ms = (time.perf_counter() - inicio) * 1000.0
        conteo[funcion] = (len(mapeadas), dur_ms)
    return conteo


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(
        description="Evalua el par EgoBlur Gen2 sobre fotos PWA reales (dataset "
        "fuera de git, con autorizaciones; sin texto de placas en anotaciones, "
        "informes ni registros). La aprobacion se registra editando "
        "informe.json.aprobacion {umbrales_aprobados, aprobado_por, fecha ISO}."
    )
    parser.add_argument("--dataset", default=os.environ.get("NEURALMASK_EGOBLUR_EVAL_DIR", "./evaluacion/egoblur-pwa"))
    parser.add_argument("--manifiesto", default="./modelos/MANIFIESTO.json")
    parser.add_argument("--out", default="./evaluacion/egoblur-pwa/salida")
    parser.add_argument("--timeout-ms", type=int, default=15000)
    parser.add_argument("--modo-sintetico", action="store_true",
                        help="harness de formato sin pesos (sintetico=true, no apto para ACTIVO)")
    args = parser.parse_args(argv)
    ref = str(uuid.uuid4())
    try:
        manifiesto = cargar_manifiesto(args.manifiesto)
    except NeuralMaskError as exc:
        sys.stdout.write(json.dumps({"fase": "evaluacion", **exc.envelope()}) + "\n")
        return 1
    fotos_dir = os.path.join(args.dataset, "fotos")
    ruta_anot = os.path.join(args.dataset, "anotaciones.json")
    try:
        anotaciones = cargar_anotaciones(ruta_anot)
    except NeuralMaskError as exc:
        sys.stdout.write(json.dumps({"fase": "evaluacion", **exc.envelope()}) + "\n")
        return 1
    try:
        fotos = sorted([f for f in os.listdir(fotos_dir)
                        if f.lower().endswith(EXT_FOTOS) and os.path.isfile(os.path.join(fotos_dir, f))])
    except Exception:
        fotos = []
    fotos = [f for f in fotos if f in anotaciones]
    if not fotos:
        sys.stdout.write(json.dumps(
            {"fase": "evaluacion", **NeuralMaskError("SALIDA_INVALIDA", False, ref).envelope()}) + "\n")
        return 1
    try:
        runtime = {"nombre": "egoblur-jit"} if args.modo_sintetico else leer_versiones_runtime()
    except NeuralMaskError as exc:
        sys.stdout.write(json.dumps({"fase": "evaluacion", **exc.envelope()}) + "\n")
        return 1
    modulos = {}
    if not args.modo_sintetico:
        try:
            cfg = resolver_config()
            modulos = {
                "rostro": cargar_artefacto(cfg["rostro_jit"], ref),
                "placa": cargar_artefacto(cfg["placa_jit"], ref),
            }
        except NeuralMaskError as exc:
            sys.stdout.write(json.dumps({"fase": "evaluacion", **exc.envelope()}) + "\n")
            return 1
    conteos = []
    for foto in fotos:
        anot = anotaciones[foto]
        if args.modo_sintetico:
            inicio = time.perf_counter()
            det_r, det_p = 0, 0
            lat_r = max(0.1, (time.perf_counter() - inicio) * 1000.0)
            inicio = time.perf_counter()
            lat_p = max(0.1, (time.perf_counter() - inicio) * 1000.0)
        else:
            try:
                res = _evaluar_foto_real(os.path.join(fotos_dir, foto), modulos, args.timeout_ms)
            except NeuralMaskError as exc:
                sys.stdout.write(json.dumps({"fase": "evaluacion", **exc.envelope()}) + "\n")
                return 1
            det_r, lat_r = res["rostro"]
            det_p, lat_p = res["placa"]
        conteos.append({
            "rostros_anot": anot["rostros_n"], "placas_anot": anot["placas_n"],
            "rostros_det": det_r, "placas_det": det_p,
            "lat_rostro_ms": lat_r, "lat_placa_ms": lat_p,
        })
    try:
        metricas = calcular_metricas(conteos)
    except NeuralMaskError as exc:
        sys.stdout.write(json.dumps({"fase": "evaluacion", **exc.envelope()}) + "\n")
        return 1
    conjunto = os.path.basename(os.path.normpath(args.dataset)) or "egoblur-pwa"
    informe = construir_informe(conjunto, manifiesto, runtime, metricas, args.modo_sintetico)
    os.makedirs(args.out, exist_ok=True)
    with open(os.path.join(args.out, "informe.json"), "w", encoding="utf-8") as fh:
        json.dump(informe, fh, indent=2, ensure_ascii=False)
    with open(os.path.join(args.out, "deteccion-pwa-gen2.md"), "w", encoding="utf-8") as fh:
        fh.write(render_md(informe))
    log_neuralmask(FUENTE_LOG, ref, "evaluacion fin fotos=%d apto=%s" % (len(fotos), metricas["apto_tecnico"]))
    sys.stdout.write(json.dumps({"fase": "evaluacion", "estado": "ok",
                                 "fotos": len(fotos),
                                 "apto_tecnico": metricas["apto_tecnico"]}) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
