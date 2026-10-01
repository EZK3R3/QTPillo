"""Rechazos de autenticación sin amplificación: límite por dirección antes de tocar la base y auditoría agregada.

Una petición sin credencial, con una mal formada o con una que la base no reconoce se rechaza con 401 y deja rastro
en `auditoria_log` (append-only). Sin freno, cada rechazo abre una conexión y escribe una fila: cualquiera puede llenar
la tabla y ocupar el pool sin credenciales. `RegistroRechazos` vive en la memoria del proceso y decide dos cosas, sin
red ni base:

1. **Bloqueo por dirección** (`bloqueo(ip)`): una dirección con `maximo_por_ventana` rechazos dentro de su ventana
   (`ventana_segundos`, que empieza con el primero) recibe la espera hasta que termine; el transporte responde 429
   con `Retry-After` antes de autenticar, sin abrir conexión ni auditar. Los intentos bloqueados se cuentan con el
   código `codigo_bloqueo` y se vuelcan después, agregados.
2. **Auditoría agregada** (`registrar(ip, codigo, accion=…)`): el primer rechazo de cada clave `(ip, codigo)` en su
   ventana se audita (`Rechazo.auditar`); los siguientes solo se cuentan y su número viaja como
   `detalle.rechazos_agregados` en la siguiente fila auditada de esa clave (`Rechazo.agregados`). Además, como mucho
   `auditadas_por_minuto` filas de rechazo por minuto en todo el proceso: con el presupuesto agotado, también la
   primera se cuenta en lugar de auditarse. La cuenta nunca se pierde: lo que no llega a una fila nueva de su clave
   (la dirección deja de insistir, la clave sale del LRU o el proceso se apaga) lo entrega `drenar()` como
   `RechazosPendientes`, que el transporte audita en una sola fila por clave. Esas filas consumen el mismo presupuesto;
   con él agotado, la cuenta se suma al acumulado sin dirección (una fila por `(codigo, accion)`).

Memoria acotada: como mucho `max_claves` claves `(ip, codigo)` y otras tantas direcciones, en LRU. Una clave expulsada
con cuenta pendiente se suma a un acumulado por `(codigo, accion)` sin dirección, que también entrega `drenar()`. El
reloj es inyectable (monotónico) y un `Lock` protege el estado: se llama desde los hilos del threadpool.

La dirección llega ya normalizada por el transporte (la misma con la que limita el resto de rutas). Este módulo no
registra nada en el log ni conoce HTTP: el transporte elige el `code` del 429 y escribe las filas.
"""

from __future__ import annotations

import math
import threading
import time
from collections import OrderedDict, deque
from collections.abc import Callable
from dataclasses import dataclass

MAXIMO_POR_VENTANA = 20
VENTANA_SEGUNDOS = 60.0
AUDITADAS_POR_MINUTO = 600
MAX_CLAVES = 10_000
CODIGO_BLOQUEO = "limite_llamadas"
VENTANA_GLOBAL_SEGUNDOS = 60.0


@dataclass(frozen=True)
class Rechazo:
    """Decisión sobre un rechazo: `auditar` si toca escribir una fila ahora y, en esa fila, `agregados` (los rechazos
    de la misma clave contados desde la última fila auditada; 0 si no hubo)."""

    auditar: bool
    agregados: int = 0


@dataclass(frozen=True)
class RechazosPendientes:
    """Rechazos contados que ninguna fila nueva recogió. `ip` es None en el acumulado de claves expulsadas del LRU;
    `accion` es la del último rechazo de la clave (o "" si el transporte no la dio)."""

    ip: str | None
    codigo: str
    accion: str
    cantidad: int


@dataclass
class _Clave:
    inicio: float
    pendientes: int
    accion: str


@dataclass
class _Direccion:
    inicio: float
    rechazos: int


class RegistroRechazos:
    """Bloqueo por dirección y auditoría agregada de rechazos de autenticación, en memoria y acotado."""

    def __init__(
        self,
        *,
        maximo_por_ventana: int = MAXIMO_POR_VENTANA,
        ventana_segundos: float = VENTANA_SEGUNDOS,
        auditadas_por_minuto: int = AUDITADAS_POR_MINUTO,
        max_claves: int = MAX_CLAVES,
        codigo_bloqueo: str = CODIGO_BLOQUEO,
        reloj: Callable[[], float] = time.monotonic,
    ) -> None:
        if maximo_por_ventana < 1 or ventana_segundos <= 0 or auditadas_por_minuto < 1 or max_claves < 1:
            raise ValueError("limites de rechazos fuera de rango")
        self._maximo = maximo_por_ventana
        self._ventana = float(ventana_segundos)
        self._presupuesto = auditadas_por_minuto
        self._max_claves = max_claves
        self._codigo_bloqueo = codigo_bloqueo
        self._reloj = reloj
        self._lock = threading.Lock()
        self._claves: OrderedDict[tuple[str, str], _Clave] = OrderedDict()
        self._direcciones: OrderedDict[str, _Direccion] = OrderedDict()
        self._expulsados: dict[tuple[str, str], int] = {}
        self._auditadas: deque[float] = deque()

    # ------------------------------------------------------------------ bloqueo

    def bloqueo(self, ip: str, *, accion: str = "") -> int | None:
        """Segundos (≥ 1) que `ip` debe esperar si ya agotó sus rechazos en la ventana, o None si puede intentar.

        Un intento bloqueado se cuenta en la clave `(ip, codigo_bloqueo)` y nunca se audita al momento."""
        with self._lock:
            ahora = self._reloj()
            direccion = self._direcciones.get(ip)
            if direccion is None or ahora - direccion.inicio >= self._ventana or direccion.rechazos < self._maximo:
                return None
            self._direcciones.move_to_end(ip)
            self._contar(ip, self._codigo_bloqueo, accion, ahora)
            return max(1, math.ceil(direccion.inicio + self._ventana - ahora))

    # ------------------------------------------------------------------ registro

    def registrar(self, ip: str, codigo: str, *, accion: str = "") -> Rechazo:
        """Cuenta un rechazo de `ip` con `codigo` (suma al bloqueo de la dirección) y decide si se audita ahora."""
        with self._lock:
            ahora = self._reloj()
            self._sumar_a_direccion(ip, ahora)
            clave = (ip, codigo)
            estado = self._claves.get(clave)
            if estado is not None and ahora - estado.inicio < self._ventana:
                estado.pendientes += 1
                estado.accion = accion
                self._claves.move_to_end(clave)
                return Rechazo(auditar=False)
            if not self._hay_presupuesto(ahora):
                self._contar(ip, codigo, accion, ahora)
                return Rechazo(auditar=False)
            agregados = estado.pendientes if estado is not None else 0
            self._auditadas.append(ahora)
            self._guardar(clave, _Clave(inicio=ahora, pendientes=0, accion=accion))
            return Rechazo(auditar=True, agregados=agregados)

    # ------------------------------------------------------------------ volcado

    def drenar(self, *, todo: bool = False) -> list[RechazosPendientes]:
        """Entrega y olvida las cuentas que ya no recogerá una fila nueva: las de claves cuya ventana terminó (todas con
        `todo=True`, p. ej. al apagar) y el acumulado de claves expulsadas. También olvida direcciones vencidas.

        Cada fila con dirección consume el mismo presupuesto por minuto que las auditadas al momento; agotado, la cuenta
        de la clave pasa al acumulado sin dirección. Así el proceso escribe como mucho `auditadas_por_minuto` filas de
        rechazo con dirección por minuto, más una fila agregada por cada `(codigo, accion)` distinto."""
        with self._lock:
            ahora = self._reloj()
            salida: list[RechazosPendientes] = []
            for clave, estado in list(self._claves.items()):
                if todo or ahora - estado.inicio >= self._ventana:
                    del self._claves[clave]
                    if not estado.pendientes:
                        continue
                    if self._hay_presupuesto(ahora):
                        self._auditadas.append(ahora)
                        salida.append(RechazosPendientes(clave[0], clave[1], estado.accion, estado.pendientes))
                    else:
                        acumulado = (clave[1], estado.accion)
                        self._expulsados[acumulado] = self._expulsados.get(acumulado, 0) + estado.pendientes
            for (codigo, accion), cantidad in sorted(self._expulsados.items()):
                salida.append(RechazosPendientes(None, codigo, accion, cantidad))
            self._expulsados.clear()
            for ip in [ip for ip, d in self._direcciones.items() if todo or ahora - d.inicio >= self._ventana]:
                del self._direcciones[ip]
            return salida

    def podar(self) -> None:
        """Olvida las direcciones con la ventana vencida; las cuentas pendientes esperan a `drenar()`."""
        with self._lock:
            ahora = self._reloj()
            for ip in [ip for ip, d in self._direcciones.items() if ahora - d.inicio >= self._ventana]:
                del self._direcciones[ip]

    @property
    def claves(self) -> int:
        with self._lock:
            return len(self._claves)

    @property
    def direcciones(self) -> int:
        with self._lock:
            return len(self._direcciones)

    # ------------------------------------------------------------------ internos (con el lock tomado)

    def _sumar_a_direccion(self, ip: str, ahora: float) -> None:
        direccion = self._direcciones.get(ip)
        if direccion is None or ahora - direccion.inicio >= self._ventana:
            self._direcciones[ip] = _Direccion(inicio=ahora, rechazos=1)
        else:
            direccion.rechazos += 1
        self._direcciones.move_to_end(ip)
        while len(self._direcciones) > self._max_claves:
            self._direcciones.popitem(last=False)

    def _hay_presupuesto(self, ahora: float) -> bool:
        limite = ahora - VENTANA_GLOBAL_SEGUNDOS
        while self._auditadas and self._auditadas[0] <= limite:
            self._auditadas.popleft()
        return len(self._auditadas) < self._presupuesto

    def _contar(self, ip: str, codigo: str, accion: str, ahora: float) -> None:
        """Suma un rechazo no auditado a su clave; si la clave no existe, la crea sin abrir ventana de auditoría (su
        primer rechazo auditable la abrirá y recogerá esta cuenta)."""
        clave = (ip, codigo)
        estado = self._claves.get(clave)
        if estado is None:
            self._guardar(clave, _Clave(inicio=-math.inf, pendientes=1, accion=accion))
            return
        estado.pendientes += 1
        estado.accion = accion
        self._claves.move_to_end(clave)

    def _guardar(self, clave: tuple[str, str], estado: _Clave) -> None:
        self._claves[clave] = estado
        self._claves.move_to_end(clave)
        while len(self._claves) > self._max_claves:
            (_, codigo), expulsada = self._claves.popitem(last=False)
            if expulsada.pendientes:
                acumulado = (codigo, expulsada.accion)
                self._expulsados[acumulado] = self._expulsados.get(acumulado, 0) + expulsada.pendientes


__all__ = [
    "AUDITADAS_POR_MINUTO",
    "CODIGO_BLOQUEO",
    "MAXIMO_POR_VENTANA",
    "MAX_CLAVES",
    "VENTANA_SEGUNDOS",
    "Rechazo",
    "RechazosPendientes",
    "RegistroRechazos",
]
