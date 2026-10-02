"""Límites en memoria del proceso para las rutas costosas: el asistente (AS-R15, DD-04, DD-09), la voz (DA-74), la
subida de originales y la verificación pública.

`LimitadorVentana` suma el costo de las peticiones de cada identidad en una ventana deslizante y el de todo el proceso
por minuto; `LimitadorAsistente` cuenta 1 por mensaje, `LimitadorVoz` cobra los caracteres que de verdad se leen (el
texto ya normalizado, más un costo fijo por petición) y `LimitadorOriginales` y `LimitadorVerificacion` cuentan 1 por
petición, cada uno con su propio `code` de 429.

| límite | eje | defecto | al superarse |
|---|---|---|---|
| asistente | mensajes por identidad en una ventana deslizante | 20 en 10 min | 429 `limite_asistente` + `Retry-After` |
| asistente | mensajes de todo el proceso por minuto | 60 | 429 `limite_asistente` + `Retry-After` |
| asistente | transmisiones simultáneas | 6 | 503 `asistente_ocupado` + `Retry-After` |
| asistente | respuestas con IA por día (hora de Bogotá) | 1500 | la guía sin IA hasta la medianoche de Bogotá |
| voz | caracteres leídos por identidad en una ventana deslizante | 15 000 en 10 min | 429 `limite_voz` + `Retry-After` |
| voz | caracteres leídos por todo el proceso por minuto | 6 000 | 429 `limite_voz` + `Retry-After` |
| originales | subidas por `sub` del JWT (también anónimo) en una hora | 30 | 429 `limite_originales` + `Retry-After` |
| originales | subidas por dirección en una hora | 120 | 429 `limite_originales` + `Retry-After` |
| originales | subidas de todo el proceso por minuto | 300 | 429 `limite_originales` + `Retry-After` |
| clips de vídeo | subidas por `sub` del JWT (también anónimo) en una hora | 6 | 429 `limite_clips` + `Retry-After` |
| clips de vídeo | subidas por dirección en una hora | 20 | 429 `limite_clips` + `Retry-After` |
| clips de vídeo | subidas de todo el proceso por minuto | 20 | 429 `limite_clips` + `Retry-After` |
| verificación pública | consultas por dirección por minuto | 30 | 429 `limite_verificacion` + `Retry-After` |
| verificación pública | consultas de todo el proceso por minuto | 600 | 429 `limite_verificacion` + `Retry-After` |
| avisos salientes | envíos manuales por validador en una ventana deslizante | 200 en 10 min | 429 `limite_llamadas` + `Retry-After` |
| avisos salientes | envíos manuales de todo el proceso por minuto | 300 | 429 `limite_llamadas` + `Retry-After` |

La concurrencia de la voz no vive aquí: la acota `ColaVoz` (`qtpillo_api.voz.cola`), con su ejecutor propio, una
espera acotada y un máximo de peticiones en curso por identidad (503 `voz_ocupada`). Los rechazos de api key de
`/v1/integracion/*` tampoco: los frena `qtpillo_adaptadores.rechazos.RegistroRechazos` antes de tocar la base.

La identidad es `sub:<uuid>` para quien llega con un JWT verificado y no anónimo (en originales, también el anónimo:
la subida exige sesión), o `ip:<dirección>` para el resto. La dirección sale de `qtpillo_api.seguridad.red.ip_de`,
la misma regla que usa la auditoría: la última entrada de `X-Forwarded-For` (la que agrega Traefik, único proxy
delante de la API) o, sin cabecera, el par TCP; nunca la primera, que el cliente puede inventar. Una IPv6 cuenta por
su /64 (un hogar o un teléfono suelen tener un /64 entero y rotar dentro de él); una IPv4 mapeada en IPv6 cuenta como
la IPv4.

Cada cupo de transmisión del asistente es un arrendamiento que se libera al terminar (en el `finally` del stream) y
vence solo a los `arrendamiento_segundos` si una desconexión dejó el stream sin cerrar. El cupo diario protege el costo
y la clave del gateway, que comparte el worker: al agotarse, el asistente sigue respondiendo con la guía sin IA.

Poda: las identidades sin peticiones dentro de la ventana se olvidan en cada petición (como mucho una vez por minuto) y
en `podar()`, que `iniciar_poda` llama cada minuto en el proceso de la API; ninguna IP ni `sub` queda en memoria más de
la ventana y un minuto. El reloj es inyectable (monotónico) y un `Lock` protege el estado: las rutas síncronas corren en
el threadpool.
"""

from __future__ import annotations

import math
import threading
import time
from collections import deque
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import date, datetime
from itertools import count
from typing import Protocol

from qtpillo_dominio.asistente.instrucciones import BOGOTA

from qtpillo_api.rutas.errores import DETALLES_FIJOS, ProblemaHttp
from qtpillo_api.seguridad.red import PREFIJO_IPV6, ip_de, normalizar_ip

ARRENDAMIENTO_SEGUNDOS = 60.0
VENTANA_GLOBAL_SEGUNDOS = 60.0
PERIODO_PODA_SEGUNDOS = 60.0
MAX_IDENTIDADES = 10_000
COSTO_FIJO_VOZ = 20


@dataclass
class Cupo:
    """Arrendamiento de una transmisión; `liberar` es idempotente."""

    _limitador: LimitadorAsistente = field(repr=False)
    numero: int

    def liberar(self) -> None:
        self._limitador._liberar(self.numero)


class Marcas:
    """Costos con su instante dentro de una ventana deslizante, con la suma al día."""

    __slots__ = ("marcas", "suma")

    def __init__(self) -> None:
        self.marcas: deque[tuple[float, int]] = deque()
        self.suma = 0

    def __bool__(self) -> bool:
        return bool(self.marcas)

    def olvidar_hasta(self, limite: float) -> None:
        while self.marcas and self.marcas[0][0] <= limite:
            self.suma -= self.marcas.popleft()[1]

    def espera(self, costo: int, maximo: int, ventana: float, ahora: float) -> float | None:
        """Segundos hasta que `costo` quepa bajo `maximo`, o `None` si ya cabe. Un costo mayor que `maximo` nunca
        cabe: espera la ventana completa."""
        if self.suma + costo <= maximo:
            return None
        if costo > maximo:
            return ventana
        liberado = 0
        for instante, valor in self.marcas:
            liberado += valor
            if self.suma - liberado + costo <= maximo:
                return instante + ventana - ahora
        return ventana

    def anotar(self, ahora: float, costo: int) -> None:
        self.marcas.append((ahora, costo))
        self.suma += costo

    @property
    def ultima(self) -> float:
        return self.marcas[-1][0]


class LimitadorVentana:
    """Costo por identidad en una ventana deslizante y presupuesto de todo el proceso por minuto.

    Cada petición cuesta `costo` (1 si no se dice otra cosa). Un rechazo no consume cupo. Cada subclase fija
    `CODE_LIMITE`, el `code` de su 429; el `detail` sale de `DETALLES_FIJOS`.
    """

    CODE_LIMITE = "limite_asistente"

    def __init__(
        self,
        *,
        por_ventana: int,
        ventana_segundos: float,
        global_por_minuto: int,
        reloj: Callable[[], float] = time.monotonic,
    ) -> None:
        self._maximo = por_ventana
        self._ventana = ventana_segundos
        self._global = global_por_minuto
        self._reloj = reloj
        self._lock = threading.Lock()
        self._por_identidad: dict[str, Marcas] = {}
        self._recientes = Marcas()
        self._ultima_poda = reloj()

    def _limite(self, espera: float) -> ProblemaHttp:
        return ProblemaHttp(429, self.CODE_LIMITE, detail=DETALLES_FIJOS[self.CODE_LIMITE],
                            cabeceras={"Retry-After": str(max(1, math.ceil(espera)))})

    def admitir(self, identidad: str, costo: int = 1, *, registrar: bool = True) -> None:
        """Cuenta `costo` para `identidad` o lanza 429 con los segundos que faltan para que quepa. Con
        `registrar=False` solo comprueba que cabría, sin anotar nada."""
        with self._lock:
            ahora = self._reloj()
            if ahora - self._ultima_poda >= PERIODO_PODA_SEGUNDOS:
                self._podar(ahora)
            self._recientes.olvidar_hasta(ahora - VENTANA_GLOBAL_SEGUNDOS)
            marcas = self._por_identidad.get(identidad)
            if marcas is None:
                if registrar and len(self._por_identidad) >= MAX_IDENTIDADES:
                    self._podar(ahora)
                marcas = self._por_identidad.setdefault(identidad, Marcas()) if registrar else Marcas()
            marcas.olvidar_hasta(ahora - self._ventana)
            espera = marcas.espera(costo, self._maximo, self._ventana, ahora)
            if espera is None:
                espera = self._recientes.espera(costo, self._global, VENTANA_GLOBAL_SEGUNDOS, ahora)
            if espera is not None:
                raise self._limite(espera)
            if registrar:
                marcas.anotar(ahora, costo)
                self._recientes.anotar(ahora, costo)

    def _podar(self, ahora: float) -> None:
        for identidad in [i for i, marcas in self._por_identidad.items() if not marcas or marcas.ultima <= ahora - self._ventana]:
            del self._por_identidad[identidad]
        self._ultima_poda = ahora

    def podar(self) -> None:
        """Olvida las identidades sin peticiones dentro de la ventana."""
        with self._lock:
            self._podar(self._reloj())

    @property
    def identidades(self) -> int:
        with self._lock:
            return len(self._por_identidad)


class LimitadorAsistente(LimitadorVentana):
    """Límites del asistente: la ventana por identidad y el presupuesto global, más los cupos de transmisión con
    arrendamiento y el cupo diario de respuestas con IA."""

    CODE_LIMITE = "limite_asistente"

    def __init__(
        self,
        *,
        mensajes_por_ventana: int = 20,
        ventana_segundos: float = 600.0,
        concurrencia: int = 6,
        global_por_minuto: int = 60,
        diario: int = 1500,
        arrendamiento_segundos: float = ARRENDAMIENTO_SEGUNDOS,
        reloj: Callable[[], float] = time.monotonic,
        reloj_pared: Callable[[], float] = time.time,
    ) -> None:
        super().__init__(por_ventana=mensajes_por_ventana, ventana_segundos=ventana_segundos,
                         global_por_minuto=global_por_minuto, reloj=reloj)
        self._concurrencia = concurrencia
        self._diario = diario
        self._arrendamiento = arrendamiento_segundos
        self._reloj_pared = reloj_pared
        self._cupos: dict[int, float] = {}
        self._numeros = count(1)
        self._dia: date | None = None
        self._usados_hoy = 0

    def tomar_cupo(self) -> Cupo:
        """Arrendamiento de una transmisión o 503 `asistente_ocupado` si ya hay `concurrencia` vigentes."""
        with self._lock:
            ahora = self._reloj()
            for numero, vence in list(self._cupos.items()):
                if vence <= ahora:
                    del self._cupos[numero]
            if len(self._cupos) >= self._concurrencia:
                raise ProblemaHttp(503, "asistente_ocupado", detail=DETALLES_FIJOS["asistente_ocupado"],
                                   cabeceras={"Retry-After": "5"})
            numero = next(self._numeros)
            self._cupos[numero] = ahora + self._arrendamiento
            return Cupo(self, numero)

    def consumir_diario(self) -> bool:
        """Cuenta una respuesta con IA del día de Bogotá; `False` si el cupo diario ya se agotó (sin contarla)."""
        with self._lock:
            hoy = datetime.fromtimestamp(self._reloj_pared(), BOGOTA).date()
            if hoy != self._dia:
                self._dia, self._usados_hoy = hoy, 0
            if self._usados_hoy >= self._diario:
                return False
            self._usados_hoy += 1
            return True

    def _liberar(self, numero: int) -> None:
        with self._lock:
            self._cupos.pop(numero, None)

    @property
    def en_curso(self) -> int:
        with self._lock:
            ahora = self._reloj()
            return sum(1 for vence in self._cupos.values() if vence > ahora)


class LimitadorVoz(LimitadorVentana):
    """Límites de `POST /v1/voz/audio` por costo: caracteres leídos por identidad en la ventana y por todo el proceso
    por minuto.

    El costo de una petición es la longitud del texto ya normalizado (lo que de verdad se sintetiza: «15 %» se lee
    «quince por ciento») más `COSTO_FIJO_VOZ`, así que una petición corta tampoco sale gratis. Se lee a unos 15
    caracteres por segundo: los 15 000 por identidad en 10 minutos son unos 16 minutos de audio, holgados para leer
    páginas seguidas con la precarga de la web, y los 6 000 por minuto del proceso cortan un bucle que use la API como
    sintetizador gratuito antes de llenar la cola.
    """

    CODE_LIMITE = "limite_voz"

    def __init__(
        self,
        *,
        caracteres_por_ventana: int = 15_000,
        ventana_segundos: float = 600.0,
        caracteres_por_minuto: int = 6_000,
        reloj: Callable[[], float] = time.monotonic,
    ) -> None:
        super().__init__(por_ventana=caracteres_por_ventana, ventana_segundos=ventana_segundos,
                         global_por_minuto=caracteres_por_minuto, reloj=reloj)

    @staticmethod
    def costo(caracteres_leidos: int) -> int:
        """Costo de una lectura: sus caracteres normalizados más `COSTO_FIJO_VOZ`."""
        return caracteres_leidos + COSTO_FIJO_VOZ


class LimitadorOriginales(LimitadorVentana):
    """Subidas de originales por identidad en una ventana deslizante y por todo el proceso por minuto.

    La ruta usa dos instancias, una por `sub` del JWT y otra por dirección, y solo cuenta la subida si ambas la admiten
    (`admitir_todas`). La cuota de ingesta de `crear_reporte()` corre después y no protege Storage, y una sesión
    anónima se obtiene gratis: este límite es el que acota lo que se sube por persona y por dirección."""

    CODE_LIMITE = "limite_originales"


class LimitadorClips(LimitadorVentana):
    """Subidas de clips de vídeo por identidad en una ventana deslizante y por todo el proceso por minuto, como
    `LimitadorOriginales` pero con su propio cupo: un clip pesa hasta 32 MiB y ocupa Storage y ancho de banda veinte
    veces más que una foto. Dos instancias (por `sub` y por dirección) y `admitir_todas`."""

    CODE_LIMITE = "limite_clips"


class LimitadorVerificacion(LimitadorVentana):
    """Consultas de `GET /v1/verificar/{numero}` por dirección por minuto y de todo el proceso por minuto: cada consulta
    que no está en la caché abre una transacción y recorre la cadena del expediente."""

    CODE_LIMITE = "limite_verificacion"


class LimitadorAvisos(LimitadorVentana):
    """Envíos manuales de avisos salientes (enviar, reintentar, envío masivo) por validador en una ventana deslizante y
    de todo el proceso por minuto: cada aviso cuesta 1, así que un lote de 50 cuenta 50. Cada envío es una petición HTTP
    saliente al destino; el 429 lleva el `code` del catálogo cerrado de integración."""

    CODE_LIMITE = "limite_llamadas"


def admitir_todas(limites: Iterable[tuple[LimitadorVentana, str]]) -> None:
    """Comprueba cada `(limitador, identidad)` sin anotar y, si todas caben, cuenta la petición en todas; el primer
    429 sale sin haber consumido cupo de ninguna."""
    pares = list(limites)
    for limitador, identidad in pares:
        limitador.admitir(identidad, registrar=False)
    for limitador, identidad in pares:
        limitador.admitir(identidad)


class Podable(Protocol):
    def podar(self) -> None: ...


def iniciar_poda(objetos: Iterable[Podable], *, periodo: float = PERIODO_PODA_SEGUNDOS) -> threading.Event:
    """Hilo que llama `podar()` de cada objeto cada `periodo` segundos; el `Event` devuelto lo detiene."""
    detener = threading.Event()
    lista = list(objetos)

    def podar_siempre() -> None:
        while not detener.wait(periodo):
            for objeto in lista:
                try:
                    objeto.podar()
                except Exception:  # noqa: BLE001 — la poda nunca tumba el proceso
                    continue

    threading.Thread(target=podar_siempre, name="limites-poda", daemon=True).start()
    return detener


__all__ = [
    "ARRENDAMIENTO_SEGUNDOS",
    "COSTO_FIJO_VOZ",
    "PERIODO_PODA_SEGUNDOS",
    "PREFIJO_IPV6",
    "Cupo",
    "LimitadorAsistente",
    "LimitadorAvisos",
    "LimitadorClips",
    "LimitadorOriginales",
    "LimitadorVentana",
    "LimitadorVerificacion",
    "LimitadorVoz",
    "Marcas",
    "Podable",
    "admitir_todas",
    "iniciar_poda",
    "ip_de",
    "normalizar_ip",
]
