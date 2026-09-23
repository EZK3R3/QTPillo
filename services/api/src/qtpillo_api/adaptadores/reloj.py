"""Reexporta `qtpillo_adaptadores.reloj` (DA-49) para los imports existentes; el código nuevo importa del paquete compartido."""

from qtpillo_adaptadores.reloj import *  # noqa: F403
from qtpillo_adaptadores.reloj import __all__  # noqa: F401
