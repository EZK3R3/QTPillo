"""Fixtures de `services/api`: aplicación compuesta con dobles (sin red ni base) y cliente de pruebas.

Añade a `sys.path` `services/api/src` (el servicio no es un paquete instalable) y `packages/dominio/tests`
(`dobles_dominio`, como hace el conftest del dominio); `dobles_api` y `dobles_voz` se cargan por ruta y se registran en
`sys.modules` para no poner esta carpeta (que contiene un `conftest.py`) en `sys.path`. Funciona con
`--import-mode=importlib`.
"""

from __future__ import annotations

import importlib.util
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pytest

RAIZ = Path(__file__).resolve().parents[3]
for ruta in (RAIZ / "services/api/src", RAIZ / "packages/dominio/tests"):
    if str(ruta) not in sys.path:
        sys.path.insert(0, str(ruta))

for _nombre in ("dobles_api", "dobles_voz"):
    if _nombre not in sys.modules:
        _spec = importlib.util.spec_from_file_location(_nombre, Path(__file__).resolve().parent / f"{_nombre}.py")
        assert _spec is not None and _spec.loader is not None
        _modulo = importlib.util.module_from_spec(_spec)
        sys.modules[_nombre] = _modulo
        _spec.loader.exec_module(_modulo)

import dobles_api as da  # noqa: E402
import dobles_dominio as d  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from qtpillo_api.composicion import crear_app  # noqa: E402
from qtpillo_api.configuracion import Configuracion  # noqa: E402
from qtpillo_api.dependencias import Adaptadores  # noqa: E402
from qtpillo_api.seguridad.jwt import JwksEstatico, VerificadorJwt  # noqa: E402


def pytest_configure(config: pytest.Config) -> None:
    config.addinivalue_line("markers", "integracion: requiere QTPILLO_API_TEST_INTEGRACION=1 y credenciales del proyecto")


@dataclass
class Mundo:
    """Los dobles con los que se compuso la app; las pruebas los configuran antes de cada petición."""

    reloj: d.RelojFijo
    huella: d.HuellaFalsa
    recibos: d.RecibosFalsos
    almacen: d.AlmacenFalso
    servicio: d.RepositorioServicioFalso
    repo: d.RepositorioUsuarioFalso
    firmador_urls: d.FirmadorUrlsFalso
    firmador_eventos: d.FirmadorEventosFalso | None
    calendario: d.CalendarioFalso | None
    motor_asistente: Any = None
    roles: da.RolesFalsos = field(default_factory=da.RolesFalsos)

    def adaptadores(self) -> Adaptadores:
        return Adaptadores(
            repo_usuario=self.repo,
            servicio=self.servicio,
            almacen=self.almacen,
            firmador_urls=self.firmador_urls,
            reloj=self.reloj,
            huella=self.huella,
            emisor=self.recibos,
            verificador=self.recibos,
            firmador_eventos=self.firmador_eventos,
            calendario=self.calendario,
            motor_asistente=self.motor_asistente,
            roles=self.roles,
        )


@pytest.fixture
def config() -> Configuracion:
    return Configuracion.desde_entorno(da.ENTORNO_PRUEBA)


@pytest.fixture
def verificador_jwt(config: Configuracion) -> VerificadorJwt:
    return VerificadorJwt(emisor=config.jwt_issuer, algoritmos=config.jwt_algoritmos, jwks=JwksEstatico(da.JWKS))


@pytest.fixture
def mundo() -> Mundo:
    orden: list[str] = []
    repo = d.RepositorioUsuarioFalso(orden=orden)
    firmador_urls = d.FirmadorUrlsFalso(orden=orden)
    return Mundo(
        reloj=d.RelojFijo(),
        huella=d.HuellaFalsa(),
        recibos=d.RecibosFalsos(),
        almacen=d.AlmacenFalso(),
        servicio=d.RepositorioServicioFalso(),
        repo=repo,
        firmador_urls=firmador_urls,
        firmador_eventos=d.FirmadorEventosFalso(),
        calendario=d.CalendarioFalso(),
    )


@pytest.fixture
def app(config: Configuracion, mundo: Mundo, verificador_jwt: VerificadorJwt):
    return crear_app(config, mundo.adaptadores(), verificador_jwt=verificador_jwt, conocimiento_asistente=da.CONOCIMIENTO_MINIMO)


@pytest.fixture
def cliente(app) -> TestClient:  # noqa: ANN001
    with TestClient(app, raise_server_exceptions=False) as cliente:
        yield cliente


@pytest.fixture
def cliente_sin_firma(config: Configuracion, mundo: Mundo, verificador_jwt: VerificadorJwt) -> TestClient:
    """App sin clave de firma ni calendario: `firma.estado = pendiente`, `sello.estado = no_solicitado`."""
    mundo.firmador_eventos = None
    mundo.calendario = None
    app = crear_app(config, mundo.adaptadores(), verificador_jwt=verificador_jwt)
    with TestClient(app, raise_server_exceptions=False) as cliente:
        yield cliente


@pytest.fixture
def jwks_contador() -> da.JwksContador:
    return da.JwksContador()


@pytest.fixture
def cliente_contando_jwks(config: Configuracion, mundo: Mundo, jwks_contador: da.JwksContador) -> TestClient:
    """App cuyo JWKS cuenta las resoluciones: prueba qué peticiones se rechazan antes de tocar la clave pública."""
    verificador = VerificadorJwt(emisor=config.jwt_issuer, algoritmos=config.jwt_algoritmos, jwks=jwks_contador)
    app = crear_app(config, mundo.adaptadores(), verificador_jwt=verificador)
    with TestClient(app, raise_server_exceptions=False) as cliente:
        yield cliente


@pytest.fixture
def jwt_valido() -> dict[str, str]:
    return da.bearer(da.token())
