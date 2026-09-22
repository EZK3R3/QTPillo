"""E7 — frontera del dominio: `qtpillo_dominio` no importa transporte, SQL ni criptografía (solo pydantic y qtpillo_contratos)."""

from __future__ import annotations

import ast
import sys
from pathlib import Path

import pytest

SRC = Path(__file__).resolve().parents[1] / "src" / "qtpillo_dominio"

PROHIBIDOS = frozenset(
    {
        # transporte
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
        # criptografía y codificación con fines criptográficos
        "jwt",
        "cryptography",
        "nacl",
        "hashlib",
        "hmac",
        "base64",
        "secrets",
        # otros servicios del monorepo
        "qtpillo_api",
        "qtpillo_worker",
        "qtpillo_simulador",
        "qtpillo_pixelguard",
        "qtpillo_clasificador",
    }
)
PERMITIDOS_TERCEROS = frozenset({"pydantic", "qtpillo_contratos"})


def raices_importadas(fuente: str) -> set[str]:
    """Primer segmento de cada `import x.y` / `from x.y import z` (los relativos se ignoran)."""
    raices: set[str] = set()
    for nodo in ast.walk(ast.parse(fuente)):
        if isinstance(nodo, ast.Import):
            raices.update(alias.name.split(".")[0] for alias in nodo.names)
        elif isinstance(nodo, ast.ImportFrom) and nodo.level == 0 and nodo.module:
            raices.add(nodo.module.split(".")[0])
    return raices


def archivos_fuente() -> list[Path]:
    archivos = sorted(SRC.rglob("*.py"))
    assert archivos, f"sin fuentes en {SRC}"
    return archivos


def test_el_escaner_detecta_imports_prohibidos_en_cualquier_forma() -> None:
    fuente = "import hashlib\nfrom psycopg.rows import dict_row\nimport fastapi.responses as r\nfrom .modelos import X\n"
    assert raices_importadas(fuente) & PROHIBIDOS == {"hashlib", "psycopg", "fastapi"}


@pytest.mark.parametrize("archivo", archivos_fuente(), ids=lambda p: str(p.relative_to(SRC)))
def test_ningun_modulo_del_dominio_importa_transporte_sql_ni_criptografia(archivo: Path) -> None:
    prohibidos = raices_importadas(archivo.read_text(encoding="utf-8")) & PROHIBIDOS
    assert not prohibidos, f"{archivo.relative_to(SRC)} importa {sorted(prohibidos)}"


@pytest.mark.parametrize("archivo", archivos_fuente(), ids=lambda p: str(p.relative_to(SRC)))
def test_las_unicas_dependencias_de_terceros_son_pydantic_y_qtpillo_contratos(archivo: Path) -> None:
    raices = raices_importadas(archivo.read_text(encoding="utf-8"))
    terceros = {r for r in raices if r not in sys.stdlib_module_names and r != "qtpillo_dominio"}
    assert terceros <= PERMITIDOS_TERCEROS, f"{archivo.relative_to(SRC)} importa {sorted(terceros - PERMITIDOS_TERCEROS)}"


def test_el_paquete_publica_los_casos_de_uso_del_anexo() -> None:
    import qtpillo_dominio as dominio

    esperados = {
        "recibir_original",
        "ingerir_reporte",
        "url_evidencia",
        "registrar_decision",
        "verificar_expediente",
        "autenticar_cliente",
        "verificar_integridad_integracion",
        "consultar_expediente",
        "listar_reportes",
        "estadisticas",
        "decidir_integracion",
        "ErrorDominio",
        "Usuario",
        "ClienteIntegracion",
    }
    assert esperados <= set(dominio.__all__)
    for nombre in esperados:
        assert callable(getattr(dominio, nombre))
