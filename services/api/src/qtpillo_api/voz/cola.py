"""Cola de la voz de QTPillo (DA-74): admisión acotada y un ejecutor propio para `preparar` y la inferencia.

`POST /v1/voz/audio` es una ruta `async`: mientras espera turno no ocupa hilos del threadpool por defecto de anyio (40,
compartidos con salud, ingesta, verificación e integración), así que una avalancha de lecturas no demora
`GET /v1/salud` ni el `HEALTHCHECK` de la imagen. `ColaVoz`:

- `tomar(identidad)` reserva un lugar sin esperar: como mucho `concurrencia + en_espera` lecturas en el proceso (en curso
  o esperando) y `en_curso_por_identidad` por identidad. Sin lugar, `VozOcupada` al instante (503 `voz_ocupada` +
  `Retry-After`), con la causa `cola_llena` o `identidad_ocupada`.
- `ejecutar(trabajo, desconectado=...)` corre el trabajo en `ThreadPoolExecutor(max_workers=concurrencia)`, nunca en el
  threadpool de anyio. Un temporizador mide la espera: si el trabajo no empieza en `espera_segundos`, se cancela sin
  correr y responde `VozOcupada` (`espera_vencida`) en ese instante, no cuando termina el que va delante. Uno cuyo
  cliente se desconectó mientras esperaba también se cancela sin correr (`ClienteDesconectado`): la voz no sintetiza
  para nadie. Mientras espera, un vigilante pregunta cada `sondeo_segundos` si el cliente sigue ahí.
- `abrir()` y `cerrar()` siguen el ciclo de vida de la aplicación (`lifespan` en `composicion.py`): al apagar, lo que
  espera se descarta y lo que corre termina; un `ejecutar` con la cola cerrada es `VozNoDisponible`.

Con los defectos (`concurrencia` 1, `en_espera` 4, 2 por identidad) la voz ocupa como mucho un hilo de síntesis con
los `QTPILLO_VOZ_HILOS` de ONNX Runtime y hay a lo sumo cinco lecturas en el proceso.
"""

from __future__ import annotations

import asyncio
import threading
import time
from collections.abc import Awaitable, Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Generic, TypeVar

from qtpillo_api.voz.motor import VozNoDisponible, VozOcupada

if TYPE_CHECKING:
    from qtpillo_api.configuracion import ConfiguracionVoz

T = TypeVar("T")
SONDEO_SEGUNDOS = 0.25
PREFIJO_HILOS = "qtpillo-voz"


class ClienteDesconectado(Exception):
    """El cliente se fue antes de que empezara la síntesis: no se sintetiza."""


@dataclass
class Turno:
    """Lugar reservado en la cola; `liberar` es idempotente."""

    _cola: ColaVoz = field(repr=False)
    identidad: str = field(repr=False)
    _liberado: bool = field(default=False, repr=False)

    def liberar(self) -> None:
        if not self._liberado:
            self._liberado = True
            self._cola._liberar(self.identidad)


@dataclass(frozen=True)
class Ejecucion(Generic[T]):
    valor: T
    espera_ms: int


class ColaVoz:
    def __init__(
        self,
        *,
        concurrencia: int = 1,
        en_espera: int = 4,
        en_curso_por_identidad: int = 2,
        espera_segundos: float = 8.0,
        sondeo_segundos: float = SONDEO_SEGUNDOS,
        reloj: Callable[[], float] = time.monotonic,
    ) -> None:
        self._concurrencia = concurrencia
        self._capacidad = concurrencia + en_espera
        self._por_identidad_max = en_curso_por_identidad
        self._espera = espera_segundos
        self._sondeo = sondeo_segundos
        self._reloj = reloj
        self._lock = threading.Lock()
        self._total = 0
        self._por_identidad: dict[str, int] = {}
        self._ejecutor: ThreadPoolExecutor | None = None
        self.abrir()

    @classmethod
    def desde_configuracion(cls, config: ConfiguracionVoz) -> ColaVoz:
        return cls(
            concurrencia=config.concurrencia,
            en_espera=config.en_espera,
            en_curso_por_identidad=config.en_curso_por_identidad,
            espera_segundos=float(config.espera_segundos),
        )

    # ------------------------------------------------------------------ ciclo de vida

    def abrir(self) -> None:
        """Crea el ejecutor si no hay uno abierto (arranque de la aplicación)."""
        with self._lock:
            if self._ejecutor is None:
                self._ejecutor = ThreadPoolExecutor(max_workers=self._concurrencia, thread_name_prefix=PREFIJO_HILOS)

    def cerrar(self) -> None:
        """Descarta lo que espera y deja terminar lo que corre (apagado de la aplicación); idempotente."""
        with self._lock:
            ejecutor, self._ejecutor = self._ejecutor, None
        if ejecutor is not None:
            ejecutor.shutdown(wait=False, cancel_futures=True)

    @property
    def abierta(self) -> bool:
        return self._ejecutor is not None

    # ------------------------------------------------------------------ admisión

    @property
    def en_curso(self) -> int:
        """Lecturas en el proceso, corriendo o esperando."""
        with self._lock:
            return self._total

    def tomar(self, identidad: str) -> Turno:
        """Reserva un lugar para `identidad` o lanza `VozOcupada` sin esperar."""
        with self._lock:
            if self._total >= self._capacidad:
                raise VozOcupada("cola_llena")
            if self._por_identidad.get(identidad, 0) >= self._por_identidad_max:
                raise VozOcupada("identidad_ocupada")
            self._total += 1
            self._por_identidad[identidad] = self._por_identidad.get(identidad, 0) + 1
        return Turno(self, identidad)

    def _liberar(self, identidad: str) -> None:
        with self._lock:
            self._total -= 1
            restantes = self._por_identidad.get(identidad, 1) - 1
            if restantes > 0:
                self._por_identidad[identidad] = restantes
            else:
                self._por_identidad.pop(identidad, None)

    # ------------------------------------------------------------------ ejecución

    async def ejecutar(
        self, trabajo: Callable[[], T], *, desconectado: Callable[[], Awaitable[bool]] | None = None
    ) -> Ejecucion[T]:
        """Corre `trabajo` en el ejecutor propio. Si no empieza en `espera_segundos`, lo cancela y lanza `VozOcupada`
        en ese instante; si el cliente se va mientras espera, lo cancela y lanza `ClienteDesconectado`."""
        ejecutor = self._ejecutor
        if ejecutor is None:
            raise VozNoDisponible("cola_cerrada")
        bucle = asyncio.get_running_loop()
        encolado = self._reloj()
        cancelado = threading.Event()
        empezo = asyncio.Event()
        comienzo: list[float] = []

        def avisar_comienzo() -> None:
            try:
                bucle.call_soon_threadsafe(empezo.set)
            except RuntimeError:  # el bucle ya cerró: nadie espera este aviso
                pass

        def correr() -> T:
            if cancelado.is_set():
                raise ClienteDesconectado()
            ahora = self._reloj()
            if ahora - encolado > self._espera:
                raise VozOcupada("espera_vencida")
            comienzo.append(ahora)
            avisar_comienzo()
            return trabajo()

        try:
            concurrente = ejecutor.submit(correr)
        except RuntimeError:  # cerrada entre la comprobación y el envío
            raise VozNoDisponible("cola_cerrada") from None
        futuro = asyncio.wrap_future(concurrente)
        aviso = asyncio.ensure_future(empezo.wait())
        vigilante = None
        if desconectado is not None:
            vigilante = asyncio.create_task(self._vigilar(desconectado, cancelado, concurrente.cancel))
        try:
            restante = max(0.0, self._espera - (self._reloj() - encolado))
            await asyncio.wait({aviso, futuro}, timeout=restante, return_when=asyncio.FIRST_COMPLETED)
            if not aviso.done() and not futuro.done() and concurrente.cancel():
                raise VozOcupada("espera_vencida")
            valor = await futuro
        except asyncio.CancelledError:
            tarea = asyncio.current_task()
            if cancelado.is_set() and (tarea is None or tarea.cancelling() == 0):
                raise ClienteDesconectado() from None
            cancelado.set()
            concurrente.cancel()
            raise
        finally:
            aviso.cancel()
            if vigilante is not None:
                vigilante.cancel()
        inicio = comienzo[0] if comienzo else encolado
        return Ejecucion(valor, round((inicio - encolado) * 1000))

    async def _vigilar(
        self, desconectado: Callable[[], Awaitable[bool]], cancelado: threading.Event, cancelar: Callable[[], bool]
    ) -> None:
        while not cancelado.is_set():
            if await desconectado():
                cancelado.set()
                cancelar()
                return
            await asyncio.sleep(self._sondeo)


__all__ = ["PREFIJO_HILOS", "SONDEO_SEGUNDOS", "ClienteDesconectado", "ColaVoz", "Ejecucion", "Turno"]
