"""Fixtures del simulador: sin red ni base.

Añade a `sys.path` `services/simulador/src`, `packages/pixelguard/src`, `packages/contracts` y
`packages/pixelguard/tests` (perfil de prueba de PixelGuard). Los dobles y datos viven en
`dobles_simulador.py`, que se carga por ruta y se registra en `sys.modules` para no poner esta
carpeta (que contiene un `conftest.py`) en `sys.path`; así `from dobles_simulador import …`
funciona también con `--import-mode=importlib` cuando el gate compartido colecciona varias
carpetas de tests a la vez.

- `perfil_seed_fila`: la fila que devolvería `perfil_por_id()` para el perfil sembrado
  (`perfil-2026-09-v1`), reconstruida desde las migraciones 22, 23 y 24.
- `catalogo_seed`: `antifraude.senales_catalogo` sembrado (lote 22).
- `perfil_pixelguard_fila`: el perfil de prueba de `packages/pixelguard/tests`.
- `conexion_falsa`: la clase `ConexionFalsa`, doble de `base.Conexion`.
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path
from typing import Any, Callable

import pytest

RAIZ = Path(__file__).resolve().parents[3]
for ruta in (RAIZ / "services" / "simulador" / "src", RAIZ / "packages" / "pixelguard" / "src",
             RAIZ / "packages" / "contracts", RAIZ / "packages" / "pixelguard" / "tests"):
    if str(ruta) not in sys.path:
        sys.path.insert(0, str(ruta))

if "dobles_simulador" not in sys.modules:
    _spec = importlib.util.spec_from_file_location("dobles_simulador",
                                                   Path(__file__).resolve().parent / "dobles_simulador.py")
    assert _spec is not None and _spec.loader is not None
    _modulo = importlib.util.module_from_spec(_spec)
    sys.modules["dobles_simulador"] = _modulo
    _spec.loader.exec_module(_modulo)

import dobles_simulador as ds  # noqa: E402


@pytest.fixture(scope="session")
def catalogo_filas() -> list[dict[str, Any]]:
    return ds.catalogo_filas_seed()


@pytest.fixture(scope="session")
def catalogo_seed(catalogo_filas):
    from qtpillo_simulador.perfil import catalogo_desde_filas

    return catalogo_desde_filas(catalogo_filas)


@pytest.fixture(scope="session")
def perfil_seed_fila() -> dict[str, Any]:
    return ds.perfil_seed_fila()


@pytest.fixture(scope="session")
def perfil_sim(perfil_seed_fila, catalogo_seed):
    from qtpillo_simulador.perfil import preparar_perfil

    return preparar_perfil(perfil_seed_fila, catalogo_seed)


@pytest.fixture(scope="session")
def perfil_pixelguard_fila() -> dict[str, Any]:
    """Perfil de prueba de packages/pixelguard/tests (etapas integridad, contexto, duplicados, score)."""
    from test_frontera_contractual import perfil_valido  # noqa: E402 - módulo de pruebas de PixelGuard

    fila = perfil_valido(minimo_senales=6)
    fila["clave"] = "perfil-2026-09-v9"
    # El perfil de PixelGuard solo declara modelos para sus 4 etapas; las señales que el
    # catálogo marca con requiere_modelo (ia_generada, recaptura, splicing) necesitan uno
    # para medirse: se declaran con el mismo id sintético que usa la fixture.
    fila["modelos"] += [{"etapa": etapa, "modelo_id": fila["perfil_id"], "clave": f"prueba-{etapa}"}
                        for etapa in ("ia_generada", "recaptura", "splicing")]
    return fila


@pytest.fixture
def conexion_falsa() -> Callable[..., ds.ConexionFalsa]:
    return ds.ConexionFalsa
