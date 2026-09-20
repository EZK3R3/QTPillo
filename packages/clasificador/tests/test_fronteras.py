"""T7 — frontera del núcleo: sin SQL, red, credenciales, proveedores concretos ni servicios del monorepo."""

from __future__ import annotations

import ast
import sys
from pathlib import Path

import pytest

SRC = Path(__file__).resolve().parents[1] / "src" / "qtpillo_clasificador"

PROHIBIDOS = frozenset(
    {
        # transporte y red
        "fastapi",
        "starlette",
        "httpx",
        "requests",
        "aiohttp",
        "uvicorn",
        "urllib",
        "http",
        "socket",
        "ssl",
        # persistencia
        "psycopg",
        "psycopg2",
        "asyncpg",
        "sqlalchemy",
        "supabase",
        "sqlite3",
        # criptografía y secretos
        "jwt",
        "cryptography",
        "nacl",
        "hmac",
        "secrets",
        "base64",
        # otros paquetes y servicios del monorepo
        "qtpillo_worker",
        "qtpillo_api",
        "qtpillo_simulador",
        "qtpillo_pixelguard",
        "qtpillo_dominio",
        "qtpillo_contratos",
        "services",
    }
)
#: `urllib.parse` solo parsea cadenas; no abre conexiones.
PERMITIDOS_ESPECIFICOS = frozenset({"urllib.parse"})
#: Terceros admitidos: la única dependencia y su motor de referencias.
PERMITIDOS_TERCEROS = frozenset({"jsonschema", "referencing"})


def modulos_importados(fuente: str) -> set[str]:
    """Nombre completo de cada `import x.y` / `from x.y import z` (los relativos se ignoran)."""
    modulos: set[str] = set()
    for nodo in ast.walk(ast.parse(fuente)):
        if isinstance(nodo, ast.Import):
            modulos.update(alias.name for alias in nodo.names)
        elif isinstance(nodo, ast.ImportFrom) and nodo.level == 0 and nodo.module:
            modulos.add(nodo.module)
    return modulos


def prohibidos(modulos: set[str]) -> set[str]:
    return {modulo for modulo in modulos if modulo.split(".")[0] in PROHIBIDOS and modulo not in PERMITIDOS_ESPECIFICOS}


def archivos_fuente() -> list[Path]:
    archivos = sorted(SRC.rglob("*.py"))
    assert archivos, f"sin fuentes en {SRC}"
    return archivos


def test_el_escaner_detecta_imports_prohibidos() -> None:
    fuente = (
        "import hashlib\n"
        "from psycopg.rows import dict_row\n"
        "import fastapi.responses as r\n"
        "from urllib.request import urlopen\n"
        "import qtpillo_worker\n"
        "from .contratos import X\n"
    )
    detectados = prohibidos(modulos_importados(fuente))
    raices = {modulo.split(".")[0] for modulo in detectados}
    assert {"psycopg", "fastapi", "urllib", "qtpillo_worker"} <= raices
    assert "hashlib" not in raices


@pytest.mark.parametrize("archivo", archivos_fuente(), ids=lambda p: str(p.relative_to(SRC)))
def test_ningun_modulo_importa_transporte_sql_red_ni_servicios(archivo: Path) -> None:
    detectados = prohibidos(modulos_importados(archivo.read_text(encoding="utf-8")))
    assert not detectados, f"{archivo.relative_to(SRC)} importa {sorted(detectados)}"


@pytest.mark.parametrize("archivo", archivos_fuente(), ids=lambda p: str(p.relative_to(SRC)))
def test_los_unicos_terceros_son_jsonschema_y_referencing(archivo: Path) -> None:
    raices = {modulo.split(".")[0] for modulo in modulos_importados(archivo.read_text(encoding="utf-8"))}
    terceros = {raiz for raiz in raices if raiz not in sys.stdlib_module_names and raiz != "qtpillo_clasificador"}
    assert terceros <= PERMITIDOS_TERCEROS, f"{archivo.relative_to(SRC)} importa {sorted(terceros - PERMITIDOS_TERCEROS)}"


@pytest.mark.parametrize("archivo", archivos_fuente(), ids=lambda p: str(p.relative_to(SRC)))
def test_hashlib_solo_se_usa_para_huellas(archivo: Path) -> None:
    fuente = archivo.read_text(encoding="utf-8")
    if "hashlib" in {modulo.split(".")[0] for modulo in modulos_importados(fuente)}:
        assert "sha256" in fuente, f"{archivo.relative_to(SRC)} importa hashlib fuera de una huella"


def test_el_paquete_publica_la_frontera_del_nucleo() -> None:
    import qtpillo_clasificador as clasificador

    esperados = {
        "ErrorNucleo",
        "ContratoInvalido",
        "HechosInvalidos",
        "ConsultaInvalida",
        "EvaluacionInvalida",
        "CapacidadesInvalidas",
        "validar_contrato",
        "construir_trabajo",
        "construir_completado",
        "construir_error",
        "diagnostico_seguro",
        "componer_caso",
        "particionar_capacidades",
        "componer_solicitud_visual",
        "extraer_hechos",
        "componer_solicitud_consulta",
        "validar_resultado_consulta",
        "consultar_normativa",
        "componer_solicitud_evaluacion",
        "evaluar_normativo",
        "depurar_candidatas",
        "ProveedorPercepcion",
        "ProveedorConsultaNormativa",
        "ProveedorEvaluacion",
    }
    assert esperados <= set(clasificador.__all__)
    for nombre in esperados:
        assert callable(getattr(clasificador, nombre))
