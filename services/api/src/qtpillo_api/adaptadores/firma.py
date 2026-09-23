"""Reexporta `qtpillo_adaptadores.firma` (DA-49) para los imports existentes; el código nuevo importa del paquete compartido."""

from qtpillo_adaptadores.firma import *  # noqa: F403
from qtpillo_adaptadores.firma import __all__  # noqa: F401
