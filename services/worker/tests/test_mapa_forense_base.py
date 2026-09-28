"""El mapa forense que publica CAT-Net cabe en lo que la base admite.

El productor sube el mapa al bucket `evidencias-derivadas` y lo registra en `public.evidencias`
como `mapa_forense`. Storage rechaza un MIME fuera de `allowed_mime_types` y la base rechaza la
fila si `evidencias_mime`, `evidencias_ruta_formato` o `evidencias_regiones_esquema` no la
admiten; en cualquier caso la señal `splicing_prob` termina fallida. Estas pruebas atan lo que
publica el productor y lo que registra `PostgresRepositorio.registrar_derivada` a la última
definición de cada regla en `supabase/migrations/`, sin Postgres ni Storage.
"""
from __future__ import annotations

import json
import re
from pathlib import Path
from types import SimpleNamespace

import jsonschema

from qtpillo_worker.adaptadores.inferencia.catnet import (
    MAPA_MAX_LADO_PX,
    MAX_MAPA_BYTES,
    REVISION_CODIGO,
    CATNetProductor,
)
from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio, _construir_score_card

RAIZ = Path(__file__).resolve().parents[3]
MIGRACIONES = sorted((RAIZ / "supabase" / "migrations").glob("*.sql"))
EVIDENCIA = "22222222-2222-4222-8222-222222222222"
JPEG = b"\xff\xd8\xff\xe0" + b"jpeg"
PNG = b"\x89PNG\r\n\x1a\n" + b"mapa"


def _ultima(patron: str) -> re.Match:
    """Última coincidencia en el orden de aplicación de las migraciones."""
    ultima = None
    for ruta in MIGRACIONES:
        for coincidencia in re.finditer(patron, ruta.read_text(encoding="utf-8"), re.I | re.S):
            ultima = coincidencia
    assert ultima is not None, patron
    return ultima


def _bucket_derivadas() -> tuple[list[str], int | None]:
    """MIME admitidos y límite de tamaño vigentes del bucket de derivadas."""
    mimes: list[str] | None = None
    limite: int | None = None
    alta = re.compile(r"\('evidencias-derivadas',\s*'evidencias-derivadas',\s*\w+,\s*(\d+),\s*array\[([^\]]*)\]")
    cambio = re.compile(
        r"update\s+storage\.buckets\s+set\s+allowed_mime_types\s*=\s*array\[([^\]]*)\]\s*"
        r"where\s+id\s*=\s*'evidencias-derivadas'", re.I)
    for ruta in MIGRACIONES:
        texto = ruta.read_text(encoding="utf-8")
        for m in alta.finditer(texto):
            limite, mimes = int(m.group(1)), re.findall(r"'([^']+)'", m.group(2))
        for m in cambio.finditer(texto):
            mimes = re.findall(r"'([^']+)'", m.group(1))
    assert mimes is not None
    return mimes, limite


def _publicacion() -> dict:
    """Lo que el productor entrega a `escribir_derivada` para una evidencia JPEG."""
    llamadas: list[dict] = []

    def escribir(evidencia_id, tipo, contenido, **kwargs):
        llamadas.append({"evidencia_id": evidencia_id, "tipo": tipo, "contenido": contenido, **kwargs})
        ruta = f"{evidencia_id}/{evidencia_id}/{evidencia_id}_{tipo}.{kwargs['sufijo']}"
        return {"evidencia_id": evidencia_id, "tipo": tipo, "ruta_storage": ruta}

    frontera = SimpleNamespace(
        configuracion=SimpleNamespace(timeout_ms_corrida=450000),
        reloj=lambda: 0.0,
        inferir=lambda imagen, *, mime, timeout_ms=None: {
            "indicador": 0.5, "area_sospechosa_pct": 1.0, "mapa_png": PNG,
            "ancho_px": 320, "alto_px": 240, "duracion_ms": 1.0,
            "revision_codigo": REVISION_CODIGO, "revision_pesos_sha256": "a" * 64,
        },
    )
    productor = CATNetProductor(
        frontera=frontera, modelo_id="11111111-1111-4111-8111-111111111111",
        escribir_derivada=escribir,
        confirmar_registro=lambda artefacto: {**artefacto, "id": "55555555-5555-4555-8555-555555555555"},
        borrar_derivada=lambda ruta: None,
    )
    salida = productor({EVIDENCIA: {"original": JPEG, "origen_dato": "real"}})
    assert salida["mediciones_por_evidencia"][EVIDENCIA][0]["estado"] == "shadow"
    assert len(llamadas) == 1
    return llamadas[0]


def test_el_bucket_de_derivadas_admite_el_mime_del_mapa():
    publicado = _publicacion()
    mimes, limite = _bucket_derivadas()
    assert publicado["tipo"] == "mapa_forense"
    assert publicado["mime"] in mimes
    assert limite is not None and MAX_MAPA_BYTES <= limite


def test_evidencias_mime_admite_el_mapa_en_su_formato():
    publicado = _publicacion()
    definicion = _ultima(r"constraint\s+evidencias_mime\s+check\s*\((.*?)(?:;|\n\s*constraint\s)")
    normal = " ".join(definicion.group(1).split())
    assert f"tipo = 'mapa_forense' and mime = '{publicado['mime']}'" in normal


def test_la_ruta_del_mapa_cumple_evidencias_ruta_formato():
    publicado = _publicacion()
    regex = _ultima(r"constraint\s+evidencias_ruta_formato\s+check\s*\(\s*ruta_storage\s*~\s*'([^']+)'").group(1)
    evidencia = publicado["evidencia_id"]
    ruta = f"{evidencia}/{evidencia}/{evidencia}_{publicado['tipo']}.{publicado['sufijo']}"
    assert re.match(regex, ruta), ruta


def test_las_dimensiones_publicadas_respetan_el_lado_maximo():
    publicado = _publicacion()
    assert max(publicado["ancho_px"], publicado["alto_px"]) <= MAPA_MAX_LADO_PX


class _Cursor:
    def __init__(self) -> None:
        self.sentencias: list[tuple[str, tuple]] = []

    def execute(self, sql, params=None):
        self.sentencias.append((sql, params))

    def fetchone(self):
        return ("66666666-6666-4666-8666-666666666666",)

    def close(self):
        pass


class _Conexion:
    def __init__(self) -> None:
        self.cursor_falso = _Cursor()

    def cursor(self):
        return self.cursor_falso

    def commit(self):
        pass

    def rollback(self):
        pass

    def close(self):
        pass


def _parametro(sql: str, params: tuple, columna: str) -> object:
    """Parámetro que un `insert ... select` enlaza a `columna` (los literales del SELECT no cuentan)."""
    columnas = [c.strip() for c in re.search(r"\((reporte_id.*?)\)", sql, re.S).group(1).split(",")]
    expresiones = [e.strip() for e in re.search(r"select\s+(.*?)\s+from\s", sql, re.S | re.I).group(1).split(",")]
    assert len(columnas) == len(expresiones), (columnas, expresiones)
    indice = 0
    for nombre, expresion in zip(columnas, expresiones):
        if "%s" in expresion:
            if nombre == columna:
                return params[indice]
            indice += 1
    raise AssertionError(f"{columna} no se enlaza como parámetro")


def _artefacto(tipo: str, regiones) -> dict:
    return {
        "evidencia_id": EVIDENCIA, "tipo": tipo,
        "ruta_storage": f"{EVIDENCIA}/{EVIDENCIA}/{EVIDENCIA}_{tipo}.png", "sha256": "a" * 64,
        "mime": "image/png", "tamano_bytes": len(PNG), "ancho_px": 320, "alto_px": 240,
        "modelo_id": "11111111-1111-4111-8111-111111111111", "regiones_redactadas": regiones,
    }


def _regiones_registradas(tipo: str, regiones) -> object:
    """Valor que `registrar_derivada` (registro del productor) envía a `regiones_redactadas`."""
    conexion = _Conexion()
    repositorio = PostgresRepositorio("postgres://prueba", connect=lambda _url: conexion)
    fila = repositorio.registrar_derivada(_artefacto(tipo, regiones))
    assert fila["id"] == "66666666-6666-4666-8666-666666666666"
    sql, params = conexion.cursor_falso.sentencias[0]
    return _parametro(sql, params, "regiones_redactadas")


def _regiones_de_la_fase_derivadas(tipo: str, regiones) -> object:
    """Valor que `escribir_derivadas` (fase `derivadas` de la corrida) envía a `regiones_redactadas`."""
    conexion = _Conexion()
    repositorio = PostgresRepositorio("postgres://prueba", connect=lambda _url: conexion)
    repositorio.escribir_derivadas("77777777-7777-4777-8777-777777777777", [_artefacto(tipo, regiones)])
    sql, params = conexion.cursor_falso.sentencias[0]
    return _parametro(sql, params, "regiones_redactadas")


def test_evidencias_regiones_esquema_solo_admite_null_o_un_array():
    definicion = _ultima(r"constraint\s+evidencias_regiones_esquema\s+check\s*\((.*?)\)\s*\);")
    normal = " ".join(definicion.group(1).split())
    assert normal.startswith("regiones_redactadas is null or")
    assert '"type":"array"' in normal


def test_el_mapa_forense_se_registra_sin_regiones():
    assert _regiones_registradas("mapa_forense", None) is None


def test_la_fase_derivadas_escribe_el_mapa_sin_regiones():
    # El CHECK se evalúa antes del árbitro de `on conflict`: aunque el productor ya haya
    # registrado el mapa, un '{}' aquí haría fallar la corrida entera.
    assert _regiones_de_la_fase_derivadas("mapa_forense", None) is None


def test_la_redactada_conserva_sus_regiones():
    regiones = [{"tipo": "placa", "bbox": [0.1, 0.2, 0.3, 0.1]}]
    assert json.loads(_regiones_registradas("redactada", regiones)) == regiones
    assert json.loads(_regiones_de_la_fase_derivadas("redactada", regiones)) == regiones


class _CursorConFila(_Cursor):
    def __init__(self, fila) -> None:
        super().__init__()
        self.fila = fila

    def fetchone(self):
        return self.fila


def _consultar_mapa(fila):
    """Resultado, SQL normalizado y parámetros de `consultar_mapa_forense`."""
    conexion = _Conexion()
    conexion.cursor_falso = _CursorConFila(fila)
    repositorio = PostgresRepositorio("postgres://prueba", connect=lambda _url: conexion)
    resultado = repositorio.consultar_mapa_forense(EVIDENCIA, "11111111-1111-4111-8111-111111111111")
    sql, params = conexion.cursor_falso.sentencias[0]
    return resultado, " ".join(sql.split()), params


def test_la_consulta_del_mapa_busca_el_mapa_vivo_del_original_y_modelo():
    mapa = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    resultado, sql, params = _consultar_mapa((mapa, "a" * 64))
    assert resultado == {"id": mapa, "sha256": "a" * 64}
    for condicion in ("tipo = 'mapa_forense'", "derivada_de = %s", "modelo_id = %s", "purgado_en is null"):
        assert condicion in sql, condicion
    assert params == (EVIDENCIA, "11111111-1111-4111-8111-111111111111")


def test_sin_mapa_registrado_la_consulta_devuelve_none():
    resultado, _sql, _params = _consultar_mapa(None)
    assert resultado is None


def test_la_consulta_usa_la_unicidad_del_mapa_por_original_y_modelo():
    # `evidencias_mapa_forense_uq (derivada_de, modelo_id) where tipo = 'mapa_forense'`: la
    # consulta por esa pareja devuelve a lo sumo un mapa, el que referencia la cadena.
    indice = _ultima(r"create unique index if not exists evidencias_mapa_forense_uq\s+on public\.evidencias \(([^)]*)\) where tipo = 'mapa_forense'")
    assert [c.strip() for c in indice.group(1).split(",")] == ["derivada_de", "modelo_id"]


def _esquema_vigente(restriccion: str) -> dict:
    """JSON Schema literal del último CHECK `<restriccion>` de las migraciones."""
    literal = _ultima(restriccion + r" check \(extensions\.json_matches_schema\('(.*?)'::json").group(1)
    return json.loads(literal.replace("''", "'"))


def _senal_shadow() -> dict:
    """La señal `splicing_prob` shadow tal como la emite PixelGuard con la medición del productor."""
    frontera = SimpleNamespace(
        configuracion=SimpleNamespace(timeout_ms_corrida=450000),
        reloj=lambda: 0.0,
        inferir=lambda imagen, *, mime, timeout_ms=None: {
            "indicador": 0.52, "area_sospechosa_pct": 1.14, "mapa_png": PNG,
            "ancho_px": 320, "alto_px": 240, "duracion_ms": 13518.42,
            "revision_codigo": REVISION_CODIGO, "revision_pesos_sha256": "a" * 64,
        },
    )
    productor = CATNetProductor(
        frontera=frontera, modelo_id="11111111-1111-4111-8111-111111111111",
        escribir_derivada=lambda e, t, c, **k: {"evidencia_id": e, "tipo": t, "ruta_storage": f"{e}/{e}/{e}_{t}.png"},
        confirmar_registro=lambda artefacto: {**artefacto, "id": "55555555-5555-4555-8555-555555555555"},
        borrar_derivada=lambda ruta: None,
    )
    medicion = productor({EVIDENCIA: {"original": JPEG, "origen_dato": "real"}})["mediciones_por_evidencia"][EVIDENCIA][0]
    return {
        "clave": medicion["clave"], "familia": medicion["familia"], "estado_evaluacion": "shadow",
        "motivo_omision": None, "valor": medicion["valor"], "valor_bool": None, "puntaje": None,
        "confianza": None, "peso_nominal": 0.0, "peso": 0.0, "contribucion": 0.0, "penalizacion": 0.0,
        "umbral_aplicado": None, "modelo_id": medicion["modelo_id"], "explicacion": medicion["explicacion"],
        "evidencia_salida_id": medicion["evidencia_salida_id"], "detalle": medicion["detalle"],
    }


def test_el_detalle_shadow_cumple_senales_detalle_esquema():
    jsonschema.validate(_senal_shadow()["detalle"], _esquema_vigente("senales_detalle_esquema"))


def test_la_score_card_con_splicing_shadow_cumple_scores_card_esquema():
    senal = _senal_shadow()
    resultado = {
        "score": 80.0, "score_bruto": 80.0, "decision_umbral": "revisar",
        "perfil_id": "33333333-3333-4333-8333-333333333333", "probabilidad_plagio": None,
        "probabilidad_fraude": None, "revision_sugerida": False, "evidencia_determinante_id": EVIDENCIA,
        "agregacion": {"metodo": "minimo_con_consenso", "promedio": 80.0, "divergencia": 0.0,
                       "revision_sugerida": False, "evidencia_determinante_id": EVIDENCIA},
        "senales_catalogo": 17,
        "evidencias": [{
            "evidencia_id": EVIDENCIA, "score": 80.0, "score_bruto": 80.0, "decision_umbral": "revisar",
            "probabilidad_plagio": None, "senales_evaluadas": 0, "confianza_media": None,
            "senales": [senal], "vetos_aplicados": [], "senales_omitidas": [],
        }],
    }
    perfil = SimpleNamespace(clave="perfil-2026-09-v11", umbral_bajo=40, umbral_alto=70, calibrado=False, umbrales={})
    score_card = _construir_score_card(resultado, perfil)
    tarjeta = score_card["evidencias"][0]["senales"][0]
    assert tarjeta["valor"] == senal["valor"]
    assert tarjeta["evidencia_salida_id"] == senal["evidencia_salida_id"]
    jsonschema.validate(score_card, _esquema_vigente("scores_card_esquema"))
