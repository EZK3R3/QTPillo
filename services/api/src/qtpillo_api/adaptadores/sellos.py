"""Reexporta `qtpillo_adaptadores.sellos` (DA-48) para los imports existentes; el código nuevo importa del paquete compartido."""

from qtpillo_adaptadores.sellos import *  # noqa: F403
from qtpillo_adaptadores.sellos import __all__  # noqa: F401
