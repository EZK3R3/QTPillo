"""Fixtures de `qtpillo_clasificador`: dobles frescos de los tres proveedores.

Añade esta carpeta a `sys.path` para que `import dobles_clasificador` funcione también con
`--import-mode=importlib` (el gate compartido ejecuta varias carpetas de tests a la vez).
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))

import dobles_clasificador as d  # noqa: E402


@pytest.fixture
def percepcion_falsa() -> d.PercepcionFalsa:
    return d.PercepcionFalsa()


@pytest.fixture
def consulta_falsa() -> d.ConsultaFalsa:
    return d.ConsultaFalsa()


@pytest.fixture
def evaluacion_falsa() -> d.EvaluacionFalsa:
    return d.EvaluacionFalsa()
