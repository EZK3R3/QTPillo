"""Evalúa la voz de extremo a extremo: G2P propio frente a espeak-ng, con el modelo Piper real y Whisper.

Herramienta de desarrollo, NO del producto: espeak-ng y phonemizer son GPL-3 y nunca son dependencia de
`services/api`. Exige el mismo entorno aparte que `voz_referencia.py` más `onnxruntime`, `numpy`, `soundfile` y
`faster-whisper`, y el modelo y su configuración fuera del repositorio (ningún peso entra en Git):

    <carpeta>/.venv/Scripts/python services/api/herramientas/evaluar_voz.py \\
        --modelo <ruta>/es_ES-carlfm-x_low.onnx --config <ruta>/es_ES-carlfm-x_low.onnx.json [--frases 30] \\
        [--whisper small]

Mide, e imprime:

1. Coincidencia por palabra de `fonemizar` con el corpus dorado de la voz del modelo (`voz_corpus_es.json` o
   `voz_corpus_es419.json`, con y sin acento secundario), como la prueba.
2. Para `--frases` frases del producto (sin cifras, de 6 a 25 palabras): cada frase se normaliza y se divide igual;
   solo cambia el G2P (espeak con la voz del modelo, `espeak.voice` del `.onnx.json`, o el propio). Se sintetiza con
   el modelo (escalas del `.onnx.json`, un hilo), se transcribe con Whisper (`language='es'`, `beam_size=5`) y se
   calcula el WER contra el texto normalizado, sin tildes ni puntuación. También el RTF (tiempo de síntesis /
   duración del audio) del G2P propio.
3. Las diez diferencias más frecuentes entre las palabras fonémicas de espeak y las propias (corpus y frases).
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import tempfile
import time
import unicodedata
from collections import Counter
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(RAIZ / "services/api/src"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from qtpillo_api.voz.fonetica import fonemizar  # noqa: E402
from qtpillo_api.voz.normalizacion import normalizar  # noqa: E402
from qtpillo_api.voz.piper import ConfigVoz, cargar_config, dividir_frases, ids_fonemas  # noqa: E402

CORPUS = {
    "es-419": RAIZ / "services/api/tests/datos/voz_corpus_es419.json",
    "es": RAIZ / "services/api/tests/datos/voz_corpus_es.json",
}
SECUNDARIO = "ˌ"


def coincidencia(pares: list[tuple[str, str]]) -> tuple[float, float, Counter[tuple[str, str]]]:
    """(exacta, sin secundario, diferencias) por palabra fonémica; frases de distinta longitud cuentan como fallo."""
    total = exactas = sin_secundario = 0
    diferencias: Counter[tuple[str, str]] = Counter()
    for referencia, propia in pares:
        r, p = referencia.split(), propia.split()
        total += len(r)
        if len(r) != len(p):
            diferencias[(referencia, propia)] += 1
            continue
        for a, b in zip(r, p, strict=True):
            exactas += a == b
            if a.replace(SECUNDARIO, "") == b.replace(SECUNDARIO, ""):
                sin_secundario += 1
            if a != b:
                diferencias[(a, b)] += 1
    return exactas / max(1, total), sin_secundario / max(1, total), diferencias


def frases_producto(cantidad: int) -> list[str]:
    from voz_referencia import oraciones, textos_web

    vistas: set[str] = set()
    elegidas: list[str] = []
    for archivo, texto in textos_web():
        if "/contenido/" not in archivo and not archivo.endswith(".contenido.ts"):
            continue
        for oracion in oraciones(texto):
            palabras = oracion.split()
            if re.search(r"\d", oracion) or not 6 <= len(palabras) <= 25 or oracion in vistas:
                continue
            vistas.add(oracion)
            elegidas.append(oracion)
    paso = max(1, len(elegidas) // cantidad)
    return elegidas[::paso][:cantidad]


def palabras_wer(texto: str) -> list[str]:
    texto = unicodedata.normalize("NFD", normalizar(texto))
    texto = "".join(c for c in texto if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-zñ ]", " ", texto).split()


def wer(referencia: str, hipotesis: str) -> float:
    r, h = palabras_wer(referencia), palabras_wer(hipotesis)
    fila = list(range(len(h) + 1))
    for i in range(1, len(r) + 1):
        previa, fila = fila, [i] + [0] * len(h)
        for j in range(1, len(h) + 1):
            fila[j] = min(previa[j] + 1, fila[j - 1] + 1, previa[j - 1] + (r[i - 1] != h[j - 1]))
    return fila[-1] / max(1, len(r))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--modelo", type=Path, required=True)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--frases", type=int, default=30)
    parser.add_argument("--whisper", default="small")
    parser.add_argument("--audio", type=Path, help="carpeta para los wav (por defecto, una temporal fuera del repo)")
    args = parser.parse_args(argv)
    sys.stdout.reconfigure(encoding="utf-8")

    import espeakng_loader
    import numpy as np
    import onnxruntime as ort
    import soundfile as sf
    from faster_whisper import WhisperModel
    from phonemizer.backend.espeak.wrapper import EspeakWrapper

    EspeakWrapper.set_library(espeakng_loader.get_library_path())
    EspeakWrapper.set_data_path(espeakng_loader.get_data_path())
    from phonemizer.backend import EspeakBackend

    config: ConfigVoz = cargar_config(args.config)
    voz = config.voz_espeak
    espeak = EspeakBackend(voz, preserve_punctuation=True, with_stress=True)

    corpus = json.loads(CORPUS[voz].read_text(encoding="utf-8"))
    pares_corpus = [(x["fonemas_espeak"], fonemizar(x["texto"], voz))
                    for x in corpus["oraciones"] + corpus["palabras"]]
    exacta, sin_sec, diferencias = coincidencia(pares_corpus)
    print(f"corpus ({len(corpus['oraciones'])} oraciones, {len(corpus['palabras'])} palabras): "
          f"coincidencia por palabra {exacta:.4f}; sin secundario {sin_sec:.4f}")

    opciones = ort.SessionOptions()
    opciones.intra_op_num_threads = 1
    sesion = ort.InferenceSession(str(args.modelo), opciones, providers=["CPUExecutionProvider"])
    asr = WhisperModel(args.whisper, device="cpu", compute_type="int8")
    escalas = np.array([config.noise_scale, config.length_scale, config.noise_w], dtype=np.float32)
    silencio = np.zeros(int(config.sample_rate * 0.2), dtype=np.float32)

    def sintetizar(fonemas_por_frase: list[str]) -> tuple[np.ndarray, float]:
        partes, segundos = [], 0.0
        for fonemas in fonemas_por_frase:
            ids = np.array([ids_fonemas(fonemas, config)], dtype=np.int64)
            inicio = time.perf_counter()
            audio = sesion.run(None, {"input": ids, "input_lengths": np.array([ids.shape[1]], dtype=np.int64),
                                      "scales": escalas})[0].squeeze()
            segundos += time.perf_counter() - inicio
            partes += [audio.astype(np.float32), silencio]
        return np.concatenate(partes), segundos

    def transcribir(audio: np.ndarray, ruta: Path) -> str:
        sf.write(ruta, audio, config.sample_rate)
        segmentos, _ = asr.transcribe(str(ruta), language="es", beam_size=5)
        return " ".join(s.text for s in segmentos).strip()

    carpeta = args.audio or Path(tempfile.mkdtemp(prefix="qtpillo_voz_"))
    carpeta.mkdir(parents=True, exist_ok=True)
    frases = frases_producto(args.frases)
    total_wer = {"espeak": 0.0, "propio": 0.0}
    sintesis = duracion = g2p = 0.0
    pares_frases: list[tuple[str, str]] = []
    for i, frase in enumerate(frases):
        inicio = time.perf_counter()
        trozos = dividir_frases(normalizar(frase))
        propios = [fonemizar(t, voz) for t in trozos]
        g2p += time.perf_counter() - inicio
        de_espeak = espeak.phonemize(trozos, strip=True, njobs=1)
        pares_frases += list(zip(de_espeak, propios, strict=True))
        for nombre, fonemas in (("espeak", de_espeak), ("propio", propios)):
            audio, segundos = sintetizar(fonemas)
            texto = transcribir(audio, carpeta / f"{i:02d}_{nombre}.wav")
            error = wer(frase, texto)
            total_wer[nombre] += error
            if nombre == "propio":
                sintesis += segundos
                duracion += len(audio) / config.sample_rate
            print(f"[{i:02d}] {nombre:6s} WER={error:.2f}  asr: {texto}")
        print(f"      ref: {frase}")

    exacta_f, sin_sec_f, diferencias_f = coincidencia(pares_frases)
    print(f"\nfrases: {len(frases)}; coincidencia por palabra {exacta_f:.4f}; sin secundario {sin_sec_f:.4f}")
    print(f"WER medio con espeak {total_wer['espeak'] / len(frases):.4f}; "
          f"con el G2P propio {total_wer['propio'] / len(frases):.4f}")
    print(f"RTF del G2P propio (síntesis / audio, un hilo) {sintesis / max(duracion, 1e-9):.4f}; "
          f"normalizar + fonemizar {1000 * g2p / len(frases):.2f} ms por frase; audio en {carpeta}")
    print("diferencias más frecuentes (espeak → propio):")
    for (a, b), veces in (diferencias + diferencias_f).most_common(10):
        print(f"  {veces:3d}  {a}  →  {b}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
