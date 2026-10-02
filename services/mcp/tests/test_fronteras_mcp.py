"""E2, E12 — frontera de `qtpillo_mcp` leída por AST (sin importar los módulos).

- No importa otros servicios del monorepo (`qtpillo_api`, `qtpillo_worker`, `qtpillo_simulador`, `qtpillo_sim_externo`)
  ni los motores (`qtpillo_pixelguard`, `qtpillo_clasificador`): los casos de uso llegan de `qtpillo_dominio`.
- No construye el servidor con el SDK MCP crudo (`mcp.server.lowlevel`, `mcp.server.fastmcp`): solo FastMCP.
- `service_role` no existe en el proceso: ni como texto, ni como identificador, ni como variable de entorno.
- Las tools no tocan la base ni la red: sin `psycopg`, `httpx` ni SQL; la regla de negocio vive en el dominio.
- El entorno se lee solo en `configuracion.py`.
- Ninguna llamada de log recibe secretos ni argumentos de la tool (api key, JWT, motivo, URL de base, argumentos).
- Los módulos de tools anidadas no usan `from __future__ import annotations` (FastMCP lee las anotaciones al registrar).
"""

from __future__ import annotations

import ast
import re
import sys
from pathlib import Path

import pytest

SRC = Path(__file__).resolve().parents[1] / "src" / "qtpillo_mcp"

SERVICIOS_PROHIBIDOS = frozenset(
    {"qtpillo_api", "qtpillo_worker", "qtpillo_simulador", "qtpillo_sim_externo", "qtpillo_pixelguard", "qtpillo_clasificador"}
)
SDK_CRUDO = ("mcp.server.lowlevel", "mcp.server.fastmcp", "mcp.server.stdio", "mcp.server.streamable_http")
TERCEROS_PERMITIDOS = frozenset(
    {"fastmcp", "mcp", "pydantic", "starlette", "anyio", "httpx", "psycopg", "uvicorn",
     "qtpillo_contratos", "qtpillo_dominio", "qtpillo_adaptadores"}
)
# Las tools son fachada: solo MCP, validación, contratos, dominio y el propio paquete.
PERMITIDOS_EN_TOOLS = frozenset({"fastmcp", "mcp", "pydantic", "qtpillo_contratos", "qtpillo_dominio", "qtpillo_mcp"})
SQL = re.compile(r"\b(select\s.+\sfrom|insert\s+into|update\s.+\sset|delete\s+from|set_config|security\s+definer)\b", re.I)
NOMBRES_SECRETOS = frozenset(
    {"token", "api_key", "api_key_stdio", "validador_jwt", "jwt", "motivo", "cuerpo", "argumentos", "arguments",
     "supabase_api_db_url", "dsn", "solicitud", "registro"}
)
METODOS_LOG = frozenset({"debug", "info", "warning", "warn", "error", "exception", "critical", "log"})
MODULOS_CON_TOOLS_ANIDADAS = ("expedientes.py", "decisiones.py", "integridad.py", "estadisticas.py")


def archivos_fuente() -> list[Path]:
    archivos = sorted(SRC.rglob("*.py"))
    assert len(archivos) >= 15, f"fuentes incompletas en {SRC}: {archivos}"
    return archivos


def arbol(archivo: Path) -> ast.Module:
    return ast.parse(archivo.read_text(encoding="utf-8"), filename=str(archivo))


def modulos_importados(modulo: ast.Module) -> set[str]:
    """Nombre completo de cada `import x.y` / `from x.y import z` absoluto (los relativos se ignoran)."""
    nombres: set[str] = set()
    for nodo in ast.walk(modulo):
        if isinstance(nodo, ast.Import):
            nombres.update(alias.name for alias in nodo.names)
        elif isinstance(nodo, ast.ImportFrom) and nodo.level == 0 and nodo.module:
            nombres.add(nodo.module)
            nombres.update(f"{nodo.module}.{alias.name}" for alias in nodo.names)
    return nombres


def raices(modulo: ast.Module) -> set[str]:
    return {nombre.split(".")[0] for nombre in modulos_importados(modulo)}


def textos(modulo: ast.Module) -> list[str]:
    return [n.value for n in ast.walk(modulo) if isinstance(n, ast.Constant) and isinstance(n.value, str)]


def identificadores(modulo: ast.Module) -> set[str]:
    nombres: set[str] = set()
    for nodo in ast.walk(modulo):
        if isinstance(nodo, ast.Name):
            nombres.add(nodo.id)
        elif isinstance(nodo, ast.Attribute):
            nombres.add(nodo.attr)
        elif isinstance(nodo, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            nombres.add(nodo.name)
        elif isinstance(nodo, ast.arg):
            nombres.add(nodo.arg)
        elif isinstance(nodo, ast.alias):
            nombres.add(nodo.asname or nodo.name)
    return nombres


def nombres_en(nodo: ast.AST) -> set[str]:
    return {n.id for n in ast.walk(nodo) if isinstance(n, ast.Name)} | {
        n.attr for n in ast.walk(nodo) if isinstance(n, ast.Attribute)
    }


def llamadas_de_log(modulo: ast.Module) -> list[ast.Call]:
    """`_log.<nivel>(...)`, `logger.<nivel>(...)`, `logging.<nivel>(...)`."""
    salida: list[ast.Call] = []
    for nodo in ast.walk(modulo):
        if not (isinstance(nodo, ast.Call) and isinstance(nodo.func, ast.Attribute) and nodo.func.attr in METODOS_LOG):
            continue
        receptor = nodo.func.value
        nombre = receptor.id if isinstance(receptor, ast.Name) else getattr(receptor, "attr", "")
        if nombre in {"_log", "log", "logger", "logging", "registro_log"}:
            salida.append(nodo)
    return salida


def excepcion_en_claro(llamada: ast.Call) -> bool:
    """La excepción entera (`exc`, `str(exc)`, `f"{exc}"`) como argumento: su texto puede traer valores de entrada."""
    for valor in [*llamada.args, *(k.value for k in llamada.keywords)]:
        for nodo in ast.walk(valor):
            if isinstance(nodo, ast.Name) and nodo.id == "exc":
                break
        else:
            continue
        if isinstance(valor, ast.Name) or (isinstance(valor, ast.Call) and getattr(valor.func, "id", "") in {"str", "repr"}):
            return True
        if isinstance(valor, ast.JoinedStr) and any(
            isinstance(v, ast.FormattedValue) and isinstance(v.value, ast.Name) for v in valor.values
        ):
            return True
    return False


IDS = {"ids": lambda p: str(p.relative_to(SRC))}


# ----------------------------------------------------------------------------- el escáner detecta lo que dice


def test_el_escaner_detecta_imports_prohibidos_en_cualquier_forma() -> None:
    fuente = (
        "import qtpillo_api.rutas as r\nfrom qtpillo_worker.persistencia import x\nimport mcp.server.lowlevel\n"
        "from mcp.server import fastmcp\nfrom .comun import y\n"
    )
    modulo = ast.parse(fuente)
    assert raices(modulo) & SERVICIOS_PROHIBIDOS == {"qtpillo_api", "qtpillo_worker"}
    assert {m for m in modulos_importados(modulo) if m.startswith(SDK_CRUDO)} == {"mcp.server.lowlevel", "mcp.server.fastmcp"}


def test_el_escaner_detecta_secretos_en_llamadas_de_log() -> None:
    modulo = ast.parse(
        "_log.info('x %s', token)\n_log.error('y', extra={'k': self.api_key})\n_log.info('z %s', cliente.id)\n"
        "_log.error('e %s', exc)\n_log.error('t %s', type(exc).__name__)\n_log.warning('c %s', exc.code)\n"
    )
    llamadas = llamadas_de_log(modulo)
    marcadas = [sorted(nombres_en(ast.Tuple(elts=[*c.args, *(k.value for k in c.keywords)])) & NOMBRES_SECRETOS) for c in llamadas]
    assert marcadas == [["token"], ["api_key"], [], [], [], []]
    assert [excepcion_en_claro(c) for c in llamadas] == [False, False, False, True, False, False]


def test_el_escaner_detecta_sql_embebido() -> None:
    assert SQL.search("select id from public.reportes where numero = %s")
    assert SQL.search("SELECT set_config('request.jwt.claims', %s, true)")
    assert not SQL.search("Selecciona el expediente y devuelve su estado")


# ----------------------------------------------------------------------------- imports


@pytest.mark.parametrize("archivo", archivos_fuente(), **IDS)
def test_no_importa_otros_servicios_ni_motores(archivo: Path) -> None:
    prohibidos = raices(arbol(archivo)) & SERVICIOS_PROHIBIDOS
    assert not prohibidos, f"{archivo.relative_to(SRC)} importa {sorted(prohibidos)}"


@pytest.mark.parametrize("archivo", archivos_fuente(), **IDS)
def test_no_usa_el_sdk_mcp_crudo_para_el_servidor(archivo: Path) -> None:
    crudos = sorted(m for m in modulos_importados(arbol(archivo)) if m.startswith(SDK_CRUDO))
    assert not crudos, f"{archivo.relative_to(SRC)} importa {crudos}"


@pytest.mark.parametrize("archivo", archivos_fuente(), **IDS)
def test_dependencias_de_terceros_acotadas(archivo: Path) -> None:
    terceros = {r for r in raices(arbol(archivo)) if r not in sys.stdlib_module_names and r != "qtpillo_mcp"}
    assert terceros <= TERCEROS_PERMITIDOS, f"{archivo.relative_to(SRC)} importa {sorted(terceros - TERCEROS_PERMITIDOS)}"


@pytest.mark.parametrize("archivo", sorted((SRC / "herramientas").glob("*.py")), **IDS)
def test_las_tools_son_fachada_sin_base_ni_red(archivo: Path) -> None:
    modulo = arbol(archivo)
    terceros = {r for r in raices(modulo) if r not in sys.stdlib_module_names}
    assert terceros <= PERMITIDOS_EN_TOOLS, f"{archivo.relative_to(SRC)} importa {sorted(terceros - PERMITIDOS_EN_TOOLS)}"
    sql = [t for t in textos(modulo) if SQL.search(t)]
    assert not sql, f"{archivo.relative_to(SRC)} lleva SQL: {sql}"


@pytest.mark.parametrize("archivo", archivos_fuente(), **IDS)
def test_sin_sql_embebido(archivo: Path) -> None:
    sql = [t for t in textos(arbol(archivo)) if SQL.search(t)]
    assert not sql, f"{archivo.relative_to(SRC)} lleva SQL: {sql}"


# ----------------------------------------------------------------------------- service_role y entorno


@pytest.mark.parametrize("archivo", archivos_fuente(), **IDS)
def test_service_role_no_existe_en_el_proceso(archivo: Path) -> None:
    fuente = archivo.read_text(encoding="utf-8")
    modulo = ast.parse(fuente)
    assert not re.search(r"service[_ ]?role", fuente, re.I), f"{archivo.relative_to(SRC)} menciona service_role"
    assert not any(re.search(r"service[_ ]?role|SERVICE_KEY|secret_key", t, re.I) for t in textos(modulo))
    assert not {n for n in identificadores(modulo) if re.search(r"service_?role", n, re.I)}


@pytest.mark.parametrize("archivo", archivos_fuente(), **IDS)
def test_el_entorno_solo_se_lee_en_configuracion(archivo: Path) -> None:
    if archivo.name == "configuracion.py":
        return
    modulo = arbol(archivo)
    lecturas = [
        ast.unparse(n)
        for n in ast.walk(modulo)
        if isinstance(n, ast.Attribute) and n.attr in {"environ", "getenv", "environb"}
    ]
    assert not lecturas, f"{archivo.relative_to(SRC)} lee el entorno: {lecturas}"


# ----------------------------------------------------------------------------- logs


@pytest.mark.parametrize("archivo", archivos_fuente(), **IDS)
def test_ningun_log_recibe_secretos_ni_argumentos(archivo: Path) -> None:
    for llamada in llamadas_de_log(arbol(archivo)):
        valores = ast.Tuple(elts=[*llamada.args, *(k.value for k in llamada.keywords)])
        sospechosos = nombres_en(valores) & NOMBRES_SECRETOS
        if excepcion_en_claro(llamada):
            sospechosos.add("exc")
        assert not sospechosos, f"{archivo.relative_to(SRC)}:{llamada.lineno} registra {sorted(sospechosos)}"
        assert not any(k.arg == "exc_info" for k in llamada.keywords), f"{archivo.relative_to(SRC)}:{llamada.lineno} con traza"
        assert not (isinstance(llamada.func, ast.Attribute) and llamada.func.attr == "exception"), (
            f"{archivo.relative_to(SRC)}:{llamada.lineno} usa exception() (la traza lleva los argumentos)"
        )


def test_la_configuracion_se_registra_por_su_repr_sin_secretos() -> None:
    """`composicion` registra `%r` de la configuración: el `repr` es el propio, no el del dataclass."""
    modulo = arbol(SRC / "configuracion.py")
    clase = next(n for n in ast.walk(modulo) if isinstance(n, ast.ClassDef) and n.name == "ConfiguracionMcp")
    metodos = {n.name for n in clase.body if isinstance(n, ast.FunctionDef)}
    assert "__repr__" in metodos
    decorador = next(d for d in clase.decorator_list if isinstance(d, ast.Call))
    assert any(k.arg == "repr" and getattr(k.value, "value", True) is False for k in decorador.keywords)


# ----------------------------------------------------------------------------- CORS y anotaciones


def test_cors_sin_comodin_ni_credenciales() -> None:
    modulo = arbol(SRC / "composicion.py")
    assert "*" not in textos(modulo)
    cors = [
        n for n in ast.walk(modulo)
        if isinstance(n, ast.Call) and any(isinstance(a, ast.Name) and a.id == "CorsListaCerrada" for a in n.args)
    ]
    # Un solo CORS cerrado, en la raíz (`capas_raiz`): cubre el MCP de los dos canales, OAuth y `/salud`.
    assert len(cors) == 1
    for capa in cors:
        claves = {k.arg: k.value for k in capa.keywords}
        assert isinstance(claves["allow_credentials"], ast.Constant) and claves["allow_credentials"].value is False
        assert "allow_origin_regex" not in claves
        assert ast.unparse(claves["allow_origins"]) == "list(config.origenes_permitidos)"


@pytest.mark.parametrize("nombre", MODULOS_CON_TOOLS_ANIDADAS)
def test_modulos_de_tools_sin_future_annotations(nombre: str) -> None:
    modulo = arbol(SRC / "herramientas" / nombre)
    futuros = {
        alias.name
        for n in modulo.body
        if isinstance(n, ast.ImportFrom) and n.module == "__future__"
        for alias in n.names
    }
    assert "annotations" not in futuros
