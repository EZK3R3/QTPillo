"""Motor de la voz de QTPillo (DA-74): Piper `es_ES-carlfm-x_low` (VITS en ONNX) sobre ONNX Runtime en CPU.

Ciclo de vida:

- `MotorVoz.desde_configuracion(config.voz)` crea el motor sin cargar nada. `cargar_en_segundo_plano()` (lo llama
  `crear_app_desde_entorno`) abre la sesión y lee `<modelo>.json` en un hilo, para que la API atienda desde el primer
  segundo. `disponible` es falso mientras carga, con la voz deshabilitada, sin modelo en disco o si la carga falla; cada
  desenlace deja una sola línea de log con el nombre de la voz, nunca la ruta.
- `preparar(texto, velocidad)` → `Lectura`: valida lo recibido y llama a `qtpillo_api.voz.piper.preparar`
  (normalización, fonemas e ids por frase). Lo preparado tiene un tope duro, porque la normalización puede multiplicar
  el texto («%» se lee «por ciento»): como mucho `max_normalizados` caracteres y `max_frases` frases, o
  `TextoNoAdmitido` (`lectura_demasiado_larga`) antes de inferir nada. Lo que se sintetiza es todo lo preparado: el
  motor nunca recorta, así que una lectura o se oye completa o es un 422. Si la preparación falla con cualquier
  excepción, es `TextoNoAdmitido` (`sin_texto_pronunciable`) y el log solo registra el tipo, nunca el mensaje.
- `generar(lectura)` → `Sintesis`: una inferencia por frase con `scales = [noise_scale, length_scale / velocidad,
  noise_w]` → frases unidas con 120 ms de silencio → pico escalado a 0,95 de la escala completa → 100 ms de silencio
  delante y 250 ms detrás (añadidos después del escalado, así que no lo alteran) → WAV PCM16 mono al `sample_rate` del
  modelo. `duracion_audio_ms` es la del WAV completo, márgenes incluidos.

El motor no acota la concurrencia ni espera turnos: lo hace `ColaVoz` (`qtpillo_api.voz.cola`), que corre `preparar` y
`generar` en su propio ejecutor. La sesión usa `intra_op_num_threads = hilos` e `inter_op_num_threads = 1`.

Privacidad: el texto solo vive en la pila de la llamada. No hay caché de audio ni de frases, ninguna excepción ni log
lleva el texto y la carga de `qtpillo_api.voz.piper` es perezosa: si el paquete de la voz falla al importarse, la API
arranca igual con la voz no disponible.
"""

from __future__ import annotations

import io
import logging
import re
import threading
import time
import wave
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any, Literal, Protocol

import numpy as np

if TYPE_CHECKING:
    from qtpillo_api.configuracion import ConfiguracionVoz
    from qtpillo_api.voz.piper import ConfigVoz, FrasePreparada

_log = logging.getLogger("qtpillo_api.voz")

IDIOMA_POR_DEFECTO = "es"
VELOCIDADES: tuple[float, ...] = (0.75, 1.0, 1.25)
SILENCIO_ENTRE_FRASES_SEGUNDOS = 0.12
"""Pausa entre dos frases de una misma respuesta, como el punto de una oración."""
SILENCIO_INICIAL_SEGUNDOS = 0.10
"""Silencio al comienzo de cada WAV: una salida Bluetooth, o la de un Android que despierta el audio, se come los
primeros milisegundos; sin este margen se pierde la primera sílaba («Tu reporte» se oye «…porte»)."""
SILENCIO_FINAL_SEGUNDOS = 0.25
"""Silencio al final de cada WAV: la web encadena una respuesta tras otra sin pausa (al terminar una empieza la
siguiente), así que esta cola es la pausa entre frases que da un ritmo natural (Piper deja 0,2 s entre oraciones)."""
PICO_MAXIMO = 0.95
# Un audio casi mudo no se amplifica más de 0,95 / 0,01 = 95 veces: el ruido de fondo no se vuelve un grito.
PICO_MINIMO = 0.01
ESCALA_PCM16 = 32767
TEXTO_CALENTAMIENTO = "Listo."
MOTIVO_LECTURA_LARGA = "lectura_demasiado_larga"
"""Mensaje estable del 422 cuando lo preparado supera el tope (caracteres normalizados o frases); nunca el valor."""
_PREFIJO_IDIOMA = re.compile(r"^([a-z]{2,3})_([A-Z]{2})-")

EstadoVoz = Literal["deshabilitada", "sin_cargar", "cargando", "lista", "sin_modelo", "error"]


class ErrorVoz(Exception):
    """Error de la voz con un `code` estable; nunca lleva el texto recibido."""

    code = "voz_no_disponible"

    def __init__(self, motivo: str | None = None) -> None:
        super().__init__(motivo or self.code)
        self.motivo = motivo or self.code


class VozNoDisponible(ErrorVoz):
    code = "voz_no_disponible"


class VozOcupada(ErrorVoz):
    code = "voz_ocupada"


class TextoNoAdmitido(ErrorVoz):
    """El texto o la velocidad no se pueden leer: `ruta` es el campo de `voz_solicitud.v1` y `motivo` la regla."""

    code = "contrato_invalido"

    def __init__(self, ruta: str, motivo: str) -> None:
        super().__init__(motivo)
        self.ruta = ruta


class SesionVoz(Protocol):
    """Lo que el motor usa de `onnxruntime.InferenceSession`."""

    def run(self, output_names: Sequence[str] | None, input_feed: dict[str, Any]) -> Sequence[Any]: ...


Preparar = Callable[[str, "ConfigVoz"], "list[FrasePreparada]"]
CargarConfig = Callable[[Path], "ConfigVoz"]
CrearSesion = Callable[[Path, int], SesionVoz]


@dataclass(frozen=True)
class Lectura:
    """Texto ya preparado y dentro del tope: frases con sus ids y cuántos caracteres se leerán de verdad."""

    frases: tuple[Any, ...]
    velocidad: float
    caracteres: int
    normalizados: int


@dataclass(frozen=True)
class Sintesis:
    """WAV listo para responder y métricas sin texto para el log."""

    wav: bytes
    caracteres: int
    normalizados: int
    frases: int
    duracion_audio_ms: int
    sintesis_ms: int


def idioma_de(nombre: str) -> str:
    """Etiqueta BCP 47 del nombre de una voz de Piper (`es_ES-carlfm-x_low` → `es-ES`); sin prefijo, `es`."""
    coincidencia = _PREFIJO_IDIOMA.match(nombre)
    return f"{coincidencia.group(1)}-{coincidencia.group(2)}" if coincidencia else IDIOMA_POR_DEFECTO


def crear_sesion_onnx(modelo: Path, hilos: int) -> SesionVoz:
    """Sesión de ONNX Runtime solo en CPU, secuencial, con `hilos` hilos por operador y registro de errores únicamente."""
    import onnxruntime as ort

    opciones = ort.SessionOptions()
    opciones.intra_op_num_threads = hilos
    opciones.inter_op_num_threads = 1
    opciones.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    opciones.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    opciones.log_severity_level = 3
    return ort.InferenceSession(str(modelo), sess_options=opciones, providers=["CPUExecutionProvider"])


def a_pcm16(audio: np.ndarray) -> np.ndarray:
    """Float del modelo → PCM16: sin NaN ni infinitos, pico escalado a `PICO_MAXIMO` y recorte defensivo."""
    limpio = np.nan_to_num(np.asarray(audio, dtype=np.float32).reshape(-1), nan=0.0, posinf=0.0, neginf=0.0)
    pico = float(np.max(np.abs(limpio))) if limpio.size else 0.0
    escala = PICO_MAXIMO / max(pico, PICO_MINIMO)
    muestras = np.rint(limpio * (escala * ESCALA_PCM16))
    return np.clip(muestras, -ESCALA_PCM16, ESCALA_PCM16).astype("<i2")


def con_margenes(muestras: np.ndarray, sample_rate: int) -> np.ndarray:
    """PCM16 con `SILENCIO_INICIAL_SEGUNDOS` de ceros delante y `SILENCIO_FINAL_SEGUNDOS` detrás; va después de
    `a_pcm16`, así que los márgenes no cambian el escalado del pico."""
    inicio = np.zeros(round(sample_rate * SILENCIO_INICIAL_SEGUNDOS), dtype="<i2")
    final = np.zeros(round(sample_rate * SILENCIO_FINAL_SEGUNDOS), dtype="<i2")
    return np.concatenate([inicio, np.asarray(muestras, dtype="<i2"), final])


def wav_pcm16(muestras: np.ndarray, sample_rate: int) -> bytes:
    """WAV RIFF PCM de 16 bits, mono, al `sample_rate` dado (módulo `wave` de la biblioteca estándar)."""
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as salida:
        salida.setnchannels(1)
        salida.setsampwidth(2)
        salida.setframerate(sample_rate)
        salida.writeframes(np.ascontiguousarray(muestras, dtype="<i2").tobytes())
    return buffer.getvalue()


class MotorVoz:
    """Síntesis de voz en el proceso de la API; seguro entre hilos y sin estado por petición."""

    def __init__(
        self,
        *,
        modelo: Path | None,
        habilitada: bool = True,
        nombre: str | None = None,
        hilos: int = 2,
        max_caracteres: int = 300,
        max_normalizados: int = 600,
        max_frases: int = 6,
        crear_sesion: CrearSesion = crear_sesion_onnx,
        cargar_config: CargarConfig | None = None,
        preparar: Preparar | None = None,
        reloj: Callable[[], float] = time.perf_counter,
    ) -> None:
        self._modelo = modelo
        self._nombre = nombre or (modelo.stem if modelo is not None else "voz")
        self._hilos = hilos
        self._max_caracteres = max_caracteres
        self._max_normalizados = max_normalizados
        self._max_frases = max_frases
        self._crear_sesion = crear_sesion
        self._cargar_config = cargar_config
        self._preparar = preparar
        self._reloj = reloj
        self._lock = threading.Lock()
        self._estado: EstadoVoz = "sin_cargar" if habilitada else "deshabilitada"
        self._sesion: SesionVoz | None = None
        self._config: ConfigVoz | None = None

    @classmethod
    def desde_configuracion(cls, config: ConfiguracionVoz, **extra: Any) -> MotorVoz:
        return cls(
            modelo=config.modelo,
            habilitada=config.habilitada,
            nombre=config.nombre,
            hilos=config.hilos,
            max_caracteres=config.max_caracteres,
            max_normalizados=config.max_normalizados,
            max_frases=config.max_frases,
            **extra,
        )

    @classmethod
    def con_sesion(cls, sesion: SesionVoz, config: ConfigVoz, preparar: Preparar, **extra: Any) -> MotorVoz:
        """Motor ya listo con una sesión y una configuración dadas (pruebas y herramientas)."""
        motor = cls(modelo=None, preparar=preparar, **extra)
        motor._sesion, motor._config, motor._estado = sesion, config, "lista"
        return motor

    # ------------------------------------------------------------------ estado

    @property
    def estado(self) -> EstadoVoz:
        return self._estado

    @property
    def disponible(self) -> bool:
        return self._estado == "lista"

    @property
    def nombre(self) -> str:
        return self._nombre

    @property
    def idioma(self) -> str:
        return idioma_de(self._nombre)

    @property
    def max_caracteres(self) -> int:
        return self._max_caracteres

    @property
    def velocidades(self) -> tuple[float, ...]:
        return VELOCIDADES

    # ------------------------------------------------------------------ carga

    def cargar(self) -> bool:
        """Carga el modelo una sola vez; devuelve `disponible`. Nunca lanza: el fallo queda en el estado y en el log."""
        with self._lock:
            if self._estado != "sin_cargar":
                if self._estado == "deshabilitada":
                    _log.info("voz deshabilitada: QTPILLO_VOZ_HABILITADA=0")
                return self._estado == "lista"
            self._estado = "cargando"
        inicio = self._reloj()
        modelo = self._modelo
        if modelo is None or not modelo.is_file() or not modelo.with_name(f"{modelo.name}.json").is_file():
            self._estado = "sin_modelo"
            _log.warning("voz no disponible causa=sin_modelo voz=%s: descargar con services/api/herramientas/descargar_voz.py",
                         self._nombre)
            return False
        try:
            if self._preparar is None or self._cargar_config is None:
                from qtpillo_api.voz import piper

                self._preparar = self._preparar or piper.preparar
                self._cargar_config = self._cargar_config or piper.cargar_config
            config = self._cargar_config(modelo.with_name(f"{modelo.name}.json"))
            sesion = self._crear_sesion(modelo, self._hilos)
            self._sesion, self._config = sesion, config
            self._generar(self._preparar(TEXTO_CALENTAMIENTO, config), 1.0)
        except Exception as exc:  # noqa: BLE001 — la voz es un complemento: su fallo nunca tumba la API
            self._sesion, self._config, self._estado = None, None, "error"
            _log.error("voz no disponible causa=error_carga voz=%s tipo=%s", self._nombre, type(exc).__name__)
            return False
        self._estado = "lista"
        _log.info("voz lista voz=%s sample_rate=%d hilos=%d carga_ms=%d", self._nombre, config.sample_rate, self._hilos,
                  round((self._reloj() - inicio) * 1000))
        return True

    def cargar_en_segundo_plano(self) -> threading.Thread:
        """Hilo demonio que ejecuta `cargar()`; la API atiende mientras tanto con `disponible = False`."""
        hilo = threading.Thread(target=self.cargar, name="voz-carga", daemon=True)
        hilo.start()
        return hilo

    # ------------------------------------------------------------------ síntesis

    def preparar(self, texto: str, velocidad: float) -> Lectura:
        """Valida el texto y la velocidad y prepara las frases dentro del tope; lanza `VozNoDisponible` o
        `TextoNoAdmitido` (con la ruta del campo y un motivo estable, nunca el valor)."""
        config, preparar = self._config, self._preparar
        if not self.disponible or config is None or preparar is None:
            raise VozNoDisponible()
        if float(velocidad) not in VELOCIDADES:
            raise TextoNoAdmitido("$/velocidad", "no cumple 'enum'")
        if not texto.strip():
            raise TextoNoAdmitido("$/texto", "no cumple 'pattern'")
        if len(texto) > self._max_caracteres:
            raise TextoNoAdmitido("$/texto", "no cumple 'maxLength'")
        try:
            frases = tuple(frase for frase in preparar(texto, config) if frase.ids)
        except Exception as exc:  # noqa: BLE001 — un texto que la preparación no sabe leer es un 422, nunca un 500
            # Solo el tipo: el mensaje de la excepción puede llevar el texto recibido.
            _log.warning("voz preparar_fallido tipo=%s", type(exc).__name__)
            raise TextoNoAdmitido("$/texto", "sin_texto_pronunciable") from None
        if not frases:
            raise TextoNoAdmitido("$/texto", "sin_texto_pronunciable")
        # Lo preparado se lee completo o no se lee: el tope es un 422, nunca un recorte.
        normalizados = sum(len(frase.texto) for frase in frases)
        if normalizados > self._max_normalizados or len(frases) > self._max_frases:
            raise TextoNoAdmitido("$/texto", MOTIVO_LECTURA_LARGA)
        return Lectura(frases=frases, velocidad=float(velocidad), caracteres=len(texto), normalizados=normalizados)

    def generar(self, lectura: Lectura) -> Sintesis:
        """WAV de una `Lectura` ya preparada (inferencia, pico, márgenes); lanza `VozNoDisponible`."""
        config = self._config
        if not self.disponible or config is None or self._sesion is None:
            raise VozNoDisponible()
        inicio = self._reloj()
        muestras = con_margenes(a_pcm16(self._generar(lectura.frases, lectura.velocidad)), config.sample_rate)
        datos = wav_pcm16(muestras, config.sample_rate)
        return Sintesis(
            wav=datos,
            caracteres=lectura.caracteres,
            normalizados=lectura.normalizados,
            frases=len(lectura.frases),
            duracion_audio_ms=round(muestras.size * 1000 / config.sample_rate),
            sintesis_ms=round((self._reloj() - inicio) * 1000),
        )

    def sintetizar(self, texto: str, velocidad: float) -> Sintesis:
        """`preparar` + `generar` en el hilo que llama (pruebas y herramientas; la API pasa por `ColaVoz`)."""
        return self.generar(self.preparar(texto, velocidad))

    def _generar(self, frases: Sequence[FrasePreparada], velocidad: float) -> np.ndarray:
        """Audio float de las frases unidas por `SILENCIO_ENTRE_FRASES_SEGUNDOS` de silencio."""
        sesion, config = self._sesion, self._config
        assert sesion is not None and config is not None
        escalas = np.asarray([config.noise_scale, config.length_scale / velocidad, config.noise_w], dtype=np.float32)
        silencio = np.zeros(round(config.sample_rate * SILENCIO_ENTRE_FRASES_SEGUNDOS), dtype=np.float32)
        trozos: list[np.ndarray] = []
        for frase in frases:
            if not frase.ids:
                continue
            entradas = {
                "input": np.asarray([frase.ids], dtype=np.int64),
                "input_lengths": np.asarray([len(frase.ids)], dtype=np.int64),
                "scales": escalas,
            }
            salida = np.asarray(sesion.run(None, entradas)[0], dtype=np.float32).reshape(-1)
            if trozos:
                trozos.append(silencio)
            trozos.append(salida)
        return np.concatenate(trozos) if trozos else np.zeros(0, dtype=np.float32)


__all__ = [
    "IDIOMA_POR_DEFECTO",
    "MOTIVO_LECTURA_LARGA",
    "PICO_MAXIMO",
    "SILENCIO_ENTRE_FRASES_SEGUNDOS",
    "SILENCIO_FINAL_SEGUNDOS",
    "SILENCIO_INICIAL_SEGUNDOS",
    "VELOCIDADES",
    "ErrorVoz",
    "Lectura",
    "MotorVoz",
    "SesionVoz",
    "Sintesis",
    "TextoNoAdmitido",
    "VozNoDisponible",
    "VozOcupada",
    "a_pcm16",
    "con_margenes",
    "crear_sesion_onnx",
    "idioma_de",
    "wav_pcm16",
]
