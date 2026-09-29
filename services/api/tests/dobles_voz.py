"""Dobles de la voz: configuración de Piper, `preparar` y sesión ONNX falsos (sin modelo, sin espeak, sin red).

`SesionFalsa` devuelve una senoide de `muestras_por_id × length_scale` muestras por frase con la forma de Piper
(`[1, 1, 1, T]`) y registra cada entrada; con `bloqueo` se queda esperando para probar la cola. `preparar_falso` parte
el texto por puntos y da tres ids por palabra; el texto de cada frase es el recibido (sin normalizar), así que los
caracteres «normalizados» son los del texto. Un texto de solo signos no produce frases. La configuración imita la de
`es_ES-carlfm-x_low` (16 000 Hz, espeak `es`).
"""

from __future__ import annotations

import threading
from dataclasses import dataclass, field
from typing import Any

import numpy as np

SAMPLE_RATE = 16000
NOMBRE_VOZ = "es_ES-carlfm-x_low"


@dataclass(frozen=True)
class ConfigVozFalsa:
    sample_rate: int = SAMPLE_RATE
    noise_scale: float = 0.667
    length_scale: float = 1.0
    noise_w: float = 0.8
    mapa: dict[str, list[int]] = field(default_factory=dict)
    voz_espeak: str = "es"
    nombre: str = NOMBRE_VOZ


@dataclass(frozen=True)
class FraseFalsa:
    texto: str
    fonemas: str
    ids: tuple[int, ...]


def preparar_falso(texto: str, config: Any) -> list[FraseFalsa]:  # noqa: ARG001 — misma firma que `piper.preparar`
    frases = []
    for trozo in texto.split("."):
        palabras = [p for p in trozo.split() if any(c.isalnum() for c in p)]
        if palabras:
            frases.append(FraseFalsa(trozo.strip(), "fonemas", (1, 2, 3) * len(palabras)))
    return frases


class SesionFalsa:
    def __init__(self, *, muestras_por_id: int = 200, amplitud: float = 0.5, bloqueo: threading.Event | None = None,
                 fallar: bool = False) -> None:
        self.muestras_por_id = muestras_por_id
        self.amplitud = amplitud
        self.bloqueo = bloqueo
        self.fallar = fallar
        self.entradas: list[dict[str, np.ndarray]] = []
        self.hilos: list[str] = []
        self.en_curso = threading.Event()

    def run(self, nombres: Any, entradas: dict[str, np.ndarray]) -> list[np.ndarray]:
        self.entradas.append(entradas)
        self.hilos.append(threading.current_thread().name)
        self.en_curso.set()
        if self.bloqueo is not None:
            self.bloqueo.wait(10)
        if self.fallar:
            raise RuntimeError("fallo de inferencia")
        n = max(1, round(entradas["input"].shape[1] * self.muestras_por_id * float(entradas["scales"][1])))
        audio = self.amplitud * np.sin(np.linspace(0, 40 * np.pi, n, dtype=np.float32))
        return [audio.reshape(1, 1, 1, n)]


def motor_listo(sesion: SesionFalsa | None = None, **extra: Any):  # noqa: ANN201
    from qtpillo_api.voz.motor import MotorVoz

    return MotorVoz.con_sesion(sesion or SesionFalsa(), ConfigVozFalsa(), preparar_falso, nombre=NOMBRE_VOZ, **extra)


__all__ = ["NOMBRE_VOZ", "SAMPLE_RATE", "ConfigVozFalsa", "FraseFalsa", "SesionFalsa", "motor_listo", "preparar_falso"]
