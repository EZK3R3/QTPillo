"""Reexporta `qtpillo_adaptadores.huella` (DA-49) para los imports existentes; el código nuevo importa del paquete compartido."""

from qtpillo_adaptadores.huella import *  # noqa: F403
from qtpillo_adaptadores.huella import __all__  # noqa: F401
