"""Fixtures de `qtpillo_dominio`: instancias frescas de los dobles de `dobles_dominio.py` por prueba.

Añade esta carpeta a `sys.path` para que `import dobles_dominio` funcione también con
`--import-mode=importlib` (el gate compartido ejecuta varias carpetas de tests a la vez).
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))

import dobles_dominio as d  # noqa: E402
from qtpillo_contratos import ReporteCreadoV1  # noqa: E402
from qtpillo_dominio.identidad import ClienteIntegracion, Usuario  # noqa: E402


@pytest.fixture
def usuario() -> Usuario:
    return Usuario(uid=d.UID, anonimo=False, jwt="eyJ.secreto.firma", claims={"sub": str(d.UID), "role": "authenticated"})


@pytest.fixture
def anonimo() -> Usuario:
    return Usuario(uid=d.OTRO_UID, anonimo=True, jwt="eyJ.anon.firma", claims={"sub": str(d.OTRO_UID), "is_anonymous": True})


@pytest.fixture
def reloj() -> d.RelojFijo:
    return d.RelojFijo()


@pytest.fixture
def huella() -> d.HuellaFalsa:
    return d.HuellaFalsa()


@pytest.fixture
def recibos() -> d.RecibosFalsos:
    return d.RecibosFalsos()


@pytest.fixture
def almacen() -> d.AlmacenFalso:
    return d.AlmacenFalso()


@pytest.fixture
def servicio() -> d.RepositorioServicioFalso:
    return d.RepositorioServicioFalso()


@pytest.fixture
def repo() -> d.RepositorioUsuarioFalso:
    return d.RepositorioUsuarioFalso()


@pytest.fixture
def auditor() -> d.AuditorFalso:
    return d.AuditorFalso()


@pytest.fixture
def cliente() -> ClienteIntegracion:
    return ClienteIntegracion(id=d.CLIENTE_ID, nombre="innti", scopes=frozenset({"integridad:verificar"}))


@pytest.fixture
def reporte_creado() -> ReporteCreadoV1:
    return ReporteCreadoV1(reporte_id=str(d.REPORTE_ID), estado="recibido", recibido_en="2026-09-15T12:00:01+00:00")
