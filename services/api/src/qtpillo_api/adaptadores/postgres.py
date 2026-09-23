"""Reexporta `qtpillo_adaptadores.postgres` (DA-49) para los imports existentes; el código nuevo importa del paquete compartido."""

from qtpillo_adaptadores.postgres import *  # noqa: F403
from qtpillo_adaptadores.postgres import __all__  # noqa: F401
