#!/usr/bin/env python3
"""Evaluacion del detector local sobre fotografias reales PWA (stdlib).

Recorre --dataset/fotos/ (telefonos PWA: baja luz, reflejos, movimiento,
multitudes, placas colombianas, oclusiones; fuera de git), ejecuta el
detector local real con los pesos T3, y contrasta contra
--dataset/anotaciones.json ({foto: {rostros_n, placas_n}}; conteos
minimos, sin texto de placa) para calcular cobertura (proxy de recall),
falsos negativos y latencia p50/p95.

Emite en --out: informe.json (+ informe.md espejo). Nunca atribuye
metricas publicadas del proveedor ni incluye PII/texto de placas.

Reglas honestas:
- Dataset vacio o sin anotaciones -> exit != 0, sin informe inventado, con
  mensaje `sin evidencia de calibración` (rama sin evidencia: no se fijan
  valores ni se relaja la proteccion en silencio; solo informe.md minimo).
- Pesos ausentes o fallo operativo -> exit != 0 (los fixtures
  simulados no prueban cumplimiento; solo el main real usa detectar).
- Criterio de aptitud inicial: recall rostros >= 0.85 y placas >= 0.80;
  si no se alcanza, el informe declara NO APTO.

Las funciones puras (calcular_metricas, construir_informe) son
testeables con fixtures sinteticos; el cumplimiento exige fotos reales.
"""

from __future__ import annotations

import argparse
import datetime
import json
import os
import statistics
import subprocess
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src"))

EXT_FOTOS = (".jpg", ".jpeg", ".png", ".webp")
APTITUD_MINIMA = {"rostro": 0.85, "placa": 0.80}
CLAVES_INFORME = (
    "conjunto",
    "recall_rostros",
    "recall_placas",
    "falsos_negativos",
    "latencia_p50_ms",
    "latencia_p95_ms",
    "denominador",
    "modelo_version",
    "commit",
    "fecha",
)


def _commit_actual() -> str:
    try:
        out = subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        return out.stdout.strip() or "desconocido"
    except Exception:
        return "desconocido"


def cargar_anotaciones(ruta: str) -> dict:
    """{foto: {rostros_n, placas_n}}; conteos enteros >= 0, sin texto."""
    with open(ruta, "r", encoding="utf-8") as f:
        datos = json.load(f)
    if not isinstance(datos, dict) or not datos:
        raise ValueError("anotaciones vacias o malformadas")
    for foto, conteo in datos.items():
        if not isinstance(conteo, dict):
            raise ValueError("anotacion malformada: %r" % (foto,))
        for clave in ("rostros_n", "placas_n"):
            valor = conteo.get(clave)
            if not isinstance(valor, int) or isinstance(valor, bool) or valor < 0:
                raise ValueError("conteo invalido %s en %r" % (clave, foto))
    return datos


def listar_fotos(dir_fotos: str) -> list:
    if not os.path.isdir(dir_fotos):
        return []
    return sorted(
        f for f in os.listdir(dir_fotos) if f.lower().endswith(EXT_FOTOS)
    )


def calcular_metricas(anotaciones: dict, resultados: list) -> dict:
    """Metricas puras sobre conteos (testeable con sinteticos).

    anotaciones: {foto: {rostros_n, placas_n}}.
    resultados: [{foto, rostros_n, placas_n, latencia_ms}].
    recall ~= cobertura por conteo: sum(min(det,esp))/sum(esp) por clase;
    FN = sum(max(0, esp-det)); latencias p50/p95 sobre el conjunto.
    """
    esp_r = sum(v["rostros_n"] for v in anotaciones.values())
    esp_p = sum(v["placas_n"] for v in anotaciones.values())
    det_r = sum(r["rostros_n"] for r in resultados)
    det_p = sum(r["placas_n"] for r in resultados)
    por_foto_r = sum(
        min(
            next((r["rostros_n"] for r in resultados if r["foto"] == f), 0),
            v["rostros_n"],
        )
        for f, v in anotaciones.items()
    )
    por_foto_p = sum(
        min(
            next((r["placas_n"] for r in resultados if r["foto"] == f), 0),
            v["placas_n"],
        )
        for f, v in anotaciones.items()
    )
    recall_r = por_foto_r / esp_r if esp_r else 1.0
    recall_p = por_foto_p / esp_p if esp_p else 1.0
    lats = sorted(r["latencia_ms"] for r in resultados)
    p50 = statistics.median(lats) if lats else 0.0
    p95 = lats[max(0, min(len(lats) - 1, int(len(lats) * 0.95)))] if lats else 0.0
    return {
        "recall_rostros": round(recall_r, 4),
        "recall_placas": round(recall_p, 4),
        "falsos_negativos": {
            "rostros": max(0, esp_r - por_foto_r),
            "placas": max(0, esp_p - por_foto_p),
        },
        "latencia_p50_ms": round(float(p50), 1),
        "latencia_p95_ms": round(float(p95), 1),
        "denominador": {
            "fotos": len(anotaciones),
            "rostros_esperados": esp_r,
            "placas_esperadas": esp_p,
        },
        "detectados": {"rostros": det_r, "placas": det_p},
    }


def construir_informe(conjunto: str, metricas: dict, modelo_version: str) -> dict:
    """Arma informe.json (sin PII, sin cifras del proveedor)."""
    apto = (
        metricas["recall_rostros"] >= APTITUD_MINIMA["rostro"]
        and metricas["recall_placas"] >= APTITUD_MINIMA["placa"]
    )
    informe = {
        "conjunto": conjunto,
        "recall_rostros": metricas["recall_rostros"],
        "recall_placas": metricas["recall_placas"],
        "falsos_negativos": metricas["falsos_negativos"],
        "latencia_p50_ms": metricas["latencia_p50_ms"],
        "latencia_p95_ms": metricas["latencia_p95_ms"],
        "denominador": metricas["denominador"],
        "modelo_version": modelo_version,
        "commit": _commit_actual(),
        "fecha": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "metodo": "cobertura-por-conteo sin cajas ground-truth (proxy de recall)",
        "criterio_aptitud": {
            "recall_rostros_min": APTITUD_MINIMA["rostro"],
            "recall_placas_min": APTITUD_MINIMA["placa"],
        },
        "apto": apto,
    }
    if not apto:
        informe["recomendacion"] = (
            "NO APTO: recalibrar umbrales o sustituir modelo en un CA posterior"
        )
    for clave in CLAVES_INFORME:
        if clave not in informe:
            raise ValueError("informe sin clave exigida: %s" % clave)
    return informe


def informe_a_markdown(informe: dict) -> str:
    """Espejo MD del informe (sin PII ni cifras del proveedor)."""
    d = informe["denominador"]
    fn = informe["falsos_negativos"]
    lineas = [
        "# Evaluacion deteccion PWA (EgoBlur Gen2)",
        "",
        "- Conjunto: %s" % informe["conjunto"],
        "- Fecha: %s | Commit: %s | Modelo: %s"
        % (informe["fecha"], informe["commit"], informe["modelo_version"]),
        "- Denominador: %d fotos, %d rostros esperados, %d placas esperadas"
        % (d["fotos"], d["rostros_esperados"], d["placas_esperadas"]),
        "- Recall rostros: %.4f | Recall placas: %.4f"
        % (informe["recall_rostros"], informe["recall_placas"]),
        "- Falsos negativos: rostros=%d placas=%d" % (fn["rostros"], fn["placas"]),
        "- Latencia: p50=%.1f ms p95=%.1f ms"
        % (informe["latencia_p50_ms"], informe["latencia_p95_ms"]),
        "- Metodo: %s" % informe["metodo"],
        "- Aptitud: %s" % ("APTO" if informe["apto"] else "NO APTO"),
    ]
    if "recomendacion" in informe:
        lineas.append("- Recomendacion: %s" % informe["recomendacion"])
    return "\n".join(lineas) + "\n"


def procesar_dataset(dataset_dir: str, detectar_fn=None) -> tuple:
    """Ejecuta el detector real sobre el dataset; retorna (metricas, modelo)."""
    from neuralmask.deteccion import MODELO_VERSION
    from neuralmask.deteccion import detectar as detectar_real

    detectar_fn = detectar_fn or detectar_real
    anotaciones = cargar_anotaciones(os.path.join(dataset_dir, "anotaciones.json"))
    fotos = listar_fotos(os.path.join(dataset_dir, "fotos"))
    if not fotos:
        raise RuntimeError("dataset sin fotos: sin metricas inventadas")
    faltantes = [f for f in fotos if f not in anotaciones]
    if faltantes:
        raise RuntimeError("fotos sin anotacion minima")
    import time

    resultados = []
    for foto in fotos:
        with open(os.path.join(dataset_dir, "fotos", foto), "rb") as f:
            data = f.read()
        inicio = time.perf_counter()
        detecciones = detectar_fn(data, ref_ejecucion="eval-%s" % foto)
        lat_ms = (time.perf_counter() - inicio) * 1000.0
        resultados.append(
            {
                "foto": foto,
                "rostros_n": sum(1 for d in detecciones if d["clase"] == "rostro"),
                "placas_n": sum(1 for d in detecciones if d["clase"] == "placa"),
                "latencia_ms": lat_ms,
            }
        )
    conjunto = os.path.basename(os.path.normpath(dataset_dir))
    return construir_informe(conjunto, calcular_metricas(anotaciones, resultados), MODELO_VERSION)


def _sin_evidencia_de_calibracion(exc: BaseException) -> bool:
    """True solo si no se puede evaluar por FALTA de evidencia.

    Dataset sin fotos, anotaciones ausentes/vacias o detector local no
    disponible (NeuralMaskError MODELO_NO_DISPONIBLE/TIMEOUT). Datos
    malformados (fotos sin anotacion, conteos invalidos) NO son falta de
    evidencia: son error de evaluacion.
    """
    try:
        from neuralmask.redaccion import NeuralMaskError
    except Exception:
        NeuralMaskError = ()  # type: ignore
    if NeuralMaskError and isinstance(exc, NeuralMaskError):
        return exc.codigo in ("MODELO_NO_DISPONIBLE", "TIMEOUT")
    if isinstance(exc, FileNotFoundError):
        return True
    if isinstance(exc, RuntimeError):
        return str(exc).startswith("dataset sin fotos")
    if isinstance(exc, ValueError):
        return str(exc).startswith("anotaciones vacias")
    return False


def _causa_sin_evidencia(exc: BaseException) -> str:
    """Causa corta, sin PII, para el mensaje y el informe.md minimo."""
    if isinstance(exc, FileNotFoundError):
        return "anotaciones ausentes"
    return str(exc)[:120] or type(exc).__name__


def _escribir_informe_sin_evidencia(destino: str, causa: str) -> None:
    """informe.md minimo (sin informe.json inventado) cuando no hay evidencia."""
    try:
        os.makedirs(destino, exist_ok=True)
        with open(os.path.join(destino, "informe.md"), "w", encoding="utf-8") as f:
            f.write(
                "# Evaluacion deteccion PWA (EgoBlur Gen2)\n\n"
                "- Veredicto: sin evidencia de calibración\n"
                "- Causa: %s\n"
                "- Reglas: sin fotos/anotaciones o sin detector local no se fijan "
                "valores ni se relaja la proteccion en silencio.\n" % causa
            )
    except OSError:
        pass


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(
        description="Evalua el detector local sobre fotos reales PWA."
    )
    parser.add_argument("--dataset", default="evaluacion/deteccion-pwa")
    parser.add_argument("--out", default=None)
    args = parser.parse_args(argv)
    try:
        informe = procesar_dataset(args.dataset)
    except Exception as exc:
        if _sin_evidencia_de_calibracion(exc):
            causa = _causa_sin_evidencia(exc)
            print("evaluacion imposible: sin evidencia de calibración (%s)" % causa)
            if args.out:
                _escribir_informe_sin_evidencia(args.out, causa)
            return 1
        if isinstance(exc, (OSError, ValueError, RuntimeError)):
            print("evaluacion imposible: %s" % type(exc).__name__)
            return 1
        print("evaluacion imposible: error operativo")
        return 2
    destino = args.out or os.path.join(args.dataset, "informe")
    try:
        os.makedirs(destino, exist_ok=True)
        with open(os.path.join(destino, "informe.json"), "w", encoding="utf-8") as f:
            json.dump(informe, f, indent=2)
        with open(os.path.join(destino, "informe.md"), "w", encoding="utf-8") as f:
            f.write(informe_a_markdown(informe))
    except OSError:
        print("evaluacion imposible: salida no escribible")
        return 1
    print(
        "informe: recall_rostros=%.4f recall_placas=%.4f apto=%s"
        % (informe["recall_rostros"], informe["recall_placas"], informe["apto"])
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
