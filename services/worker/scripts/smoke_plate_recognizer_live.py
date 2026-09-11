"""Smoke live Plate Recognizer Cloud (opt-in, fuera de CI).

Uso manual con secreto + imagen controlada:
  NEURALMASK_SMOKE_LIVE=1 \
  NEURALMASK_PLATE_RECOGNIZER_URL=https://... \
  NEURALMASK_PLATE_RECOGNIZER_TOKEN=... \
  python services/worker/scripts/smoke_plate_recognizer_live.py --imagen ./crop.jpg

Sales: 0 homologado | 3 omitido/no_homologado (nunca 2 por imagen ausente).
Sin placa/token/URL/bytes en salida (solo texto_len). Fuera de CI/tests.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import uuid

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src"))

from neuralmask.redaccion import NeuralMaskError, log_neuralmask  # noqa: E402

FUENTE_LOG = "plate-recognizer-smoke"


def _omitido(motivo: str) -> dict:
    ref = str(uuid.uuid4())
    log_neuralmask(FUENTE_LOG, ref, "smoke omitido motivo=%s" % motivo)
    return {
        "estado": "omitido",
        "fase": "smoke",
        "codigo": "SMOKE_NO_HABILITADO",
        "etapa": "transporte_cloud",
        "ref": ref,
        "timeout": 10000,
        "intento": 0,
        "http": None,
    }


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(
        description="Smoke live Plate Recognizer Cloud (opt-in manual, fuera de CI)."
    )
    parser.add_argument("--imagen", required=False, default=None)
    parser.add_argument("--timeout-ms", type=int, default=10000)
    parser.add_argument("--umbral", type=float, default=0.80)
    parser.add_argument("--bbox", required=False, default=None)
    args = parser.parse_args(argv)

    timeout_ms = int(args.timeout_ms or 10000)
    umbral = float(args.umbral or 0.80)

    # Gate post-parse: cerrado/ausente/ilegible -> omitido exit 3 sin red.
    if os.environ.get("NEURALMASK_SMOKE_LIVE") != "1":
        sys.stdout.write(json.dumps(_omitido("gate_cerrado")) + "\n")
        return 3
    url = os.environ.get("NEURALMASK_PLATE_RECOGNIZER_URL", "") or ""
    token = os.environ.get("NEURALMASK_PLATE_RECOGNIZER_TOKEN", "") or ""
    if not url.strip() or not token.strip():
        sys.stdout.write(json.dumps(_omitido("sin_secreto")) + "\n")
        return 3
    if not args.imagen:
        sys.stdout.write(json.dumps(_omitido("sin_imagen")) + "\n")
        return 3
    if not os.path.exists(args.imagen):
        sys.stdout.write(json.dumps(_omitido("imagen_ilegible")) + "\n")
        return 3

    ref = str(uuid.uuid4())
    inicio = time.perf_counter()
    try:
        from neuralmask.handoff import LADO_MAX_RECORTE, RecorteEfimero
        from neuralmask.ocr_placas import (
            codificar_crop_jpeg,
            interpretar_respuesta_cloud,
            transport_cloud_default,
        )

        try:
            from PIL import Image  # type: ignore
        except Exception:
            sys.stdout.write(json.dumps(_omitido("sin_pil")) + "\n")
            return 3
        try:
            with Image.open(args.imagen) as img:
                img = img.convert("RGB")
                ancho, alto = img.size
                rgb = img.tobytes()
        except Exception:
            sys.stdout.write(json.dumps(_omitido("imagen_ilegible")) + "\n")
            return 3
        if max(ancho, alto) > LADO_MAX_RECORTE or len(rgb) != ancho * alto * 3:
            sys.stdout.write(json.dumps(_omitido("imagen_ilegible")) + "\n")
            return 3
        # RGB en boundary, JPEG solo post-lectura efimera.
        with RecorteEfimero(rgb, ancho, alto, ref) as ruta:
            with open(ruta, "rb") as f:
                raw = f.read()
            jpeg = codificar_crop_jpeg(raw, ancho, alto)
            payload = transport_cloud_default(jpeg, timeout_ms)
            lectura = interpretar_respuesta_cloud(payload, umbral, ref)
    except NeuralMaskError as exc:
        dur_ms = (time.perf_counter() - inicio) * 1000.0
        http_status = getattr(exc, "http_status", None)
        etapa = getattr(exc, "etapa", None) or "transporte_cloud"
        sys.stdout.write(json.dumps({
            "estado": "no_homologado",
            "fase": "smoke",
            "codigo": exc.codigo,
            "etapa": etapa,
            "ref": ref,
            "timeout": timeout_ms,
            "intento": 0,
            "http": http_status,
            "dur_ms": dur_ms,
        }) + "\n")
        return 3
    except Exception:
        dur_ms = (time.perf_counter() - inicio) * 1000.0
        sys.stdout.write(json.dumps({
            "estado": "no_homologado",
            "fase": "smoke",
            "codigo": "SALIDA_INVALIDA",
            "etapa": "transporte_cloud",
            "ref": ref,
            "timeout": timeout_ms,
            "intento": 0,
            "http": None,
            "dur_ms": dur_ms,
        }) + "\n")
        return 3

    dur_ms = (time.perf_counter() - inicio) * 1000.0
    texto = str(lectura.get("texto", ""))
    sys.stdout.write(json.dumps({
        "estado": "homologado",
        "fase": "smoke",
        "codigo": "ok",
        "etapa": "transporte_cloud",
        "ref": ref,
        "timeout": timeout_ms,
        "intento": 0,
        "http": 200,
        "confianza": lectura.get("confianza_informada"),
        "texto_len": len(texto),
        "dur_ms": dur_ms,
    }) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
