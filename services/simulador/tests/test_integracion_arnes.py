"""Integración contra el arnés local (marcador `integracion`; la corre el orquestador).

Requiere:
- `QTPILLO_TEST_PG_URL`: superusuario del arnés (p. ej.
  `postgresql://postgres:postgres@127.0.0.1:5432/qtpillo_harness`) tras
  `PGPASSWORD=postgres bash infra/pg-harness/run.sh --keep`.
- `QTPILLO_SIMULADOR_DB_URL`: conexión como `qtpillo_simulador`. Si falta y el arnés es
  loopback, la prueba fija una contraseña temporal al rol (el lote 42 la deja null) y la
  anula al terminar.

Siembra un reporte con un original y su corrida pendiente, la reserva como administración
(`reservar_analisis_simulacion` con `set local role authenticated` + claims), ejecuta
`corridas` y comprueba: `analisis` completado y `simulado`, reporte `en_revision` con
`numero_expediente`, `verificar_cadena()` íntegra, `score_vigente_id` fijado, evaluación
registrada e idempotente, y que `qtpillo_simulador` no ejecuta `tomar_analisis`.
"""

from __future__ import annotations

import json
import os
import re
import secrets
import uuid
from urllib.parse import urlsplit, urlunsplit

import pytest

from qtpillo_simulador import corridas, evaluacion
from qtpillo_simulador.base import conectar
from qtpillo_simulador.configuracion import Configuracion

pytestmark = pytest.mark.integracion

SUPER_URL = os.environ.get("QTPILLO_TEST_PG_URL")
ADMIN = "31000000-0000-4000-8000-000000000003"
AUTOR = "31000000-0000-4000-8000-000000000001"
CATALOGOS_MINIMOS = (
    "public.avisos_legales", "public.infracciones", "public.infraccion_literales", "public.parametros_anuales",
    "public.valores_comparendo", "public.ciudades", "public.reglas_pico_placa", "public.dias_no_habiles",
    "public.modelos_ia", "public.claves_firma", "antifraude.senales_catalogo",
)


def _psycopg():
    psycopg = pytest.importorskip("psycopg")
    from psycopg.rows import dict_row

    return psycopg, dict_row


@pytest.fixture(scope="module")
def superusuario():
    if not SUPER_URL:
        pytest.skip("QTPILLO_TEST_PG_URL no definida: prueba de integración omitida")
    psycopg, dict_row = _psycopg()
    with psycopg.connect(SUPER_URL, autocommit=True, row_factory=dict_row) as conexion:
        yield conexion


@pytest.fixture(scope="module")
def url_simulador(superusuario):
    url = os.environ.get("QTPILLO_SIMULADOR_DB_URL")
    if url:
        yield url
        return
    partes = urlsplit(SUPER_URL)
    if partes.hostname not in ("localhost", "127.0.0.1", "::1"):
        pytest.skip("sin QTPILLO_SIMULADOR_DB_URL solo se provisiona una contraseña temporal en loopback")
    clave = secrets.token_urlsafe(24)
    from psycopg import sql as pg_sql  # ALTER ROLE es DDL: no admite parámetros vinculados

    with superusuario.cursor() as cur:
        cur.execute(pg_sql.SQL("alter role qtpillo_simulador with login password {}").format(pg_sql.Literal(clave)))
    puerto = f":{partes.port}" if partes.port else ""
    yield urlunsplit(("postgresql", f"qtpillo_simulador:{clave}@{partes.hostname}{puerto}", partes.path, "", ""))
    with superusuario.cursor() as cur:
        cur.execute("alter role qtpillo_simulador password null")


def _sembrar_reporte_reservado(superusuario) -> tuple[str, str, str]:
    reporte_id, evidencia_id = str(uuid.uuid4()), str(uuid.uuid4())
    with superusuario.cursor() as cur:
        # En el arnés (adapt.sed) ubicacion es text y st_setsrid/st_makepoint son stubs que
        # devuelven text; en Supabase real el resultado se lleva a geography.
        cur.execute("select to_regtype('extensions.geography') is not null as postgis")
        cast_geo = "::extensions.geography" if cur.fetchone()["postgis"] else ""
    with superusuario.cursor() as cur:
        cur.execute("""
            insert into auth.users (instance_id, id, aud, role, email, created_at, updated_at) values
              ('00000000-0000-0000-0000-000000000000', %s, 'authenticated', 'authenticated', 'autor@sim.test', now(), now()),
              ('00000000-0000-0000-0000-000000000000', %s, 'authenticated', 'authenticated', 'admin@sim.test', now(), now())
            on conflict (id) do nothing""", (AUTOR, ADMIN))
        cur.execute("update public.perfiles set rol = 'administrador' where id = %s", (ADMIN,))
        cur.execute(f"""
            insert into public.reportes (id, autor_id, ubicacion, aviso_legal_id, consentimiento_hash, origen_captura)
            select %s, %s,
                   extensions.st_setsrid(extensions.st_makepoint(-75.5812, 6.2442), 4326){cast_geo},
                   (select id from public.avisos_legales where vigente_hasta is null),
                   (select sha256 from public.avisos_legales where vigente_hasta is null), 'live'""",
            (reporte_id, AUTOR))
        cur.execute("""
            insert into public.evidencias (id, reporte_id, tipo, orden, bucket, ruta_storage, mime, tamano_bytes,
                                           ancho_px, alto_px, sha256_servidor, hash_cliente)
            values (%s, %s, 'original', 1, 'evidencias-originales', %s, 'image/jpeg', 812345, 2048, 1536,
                    repeat('a1b2c3d4', 8), repeat('a1b2c3d4', 8))""",
            (evidencia_id, reporte_id, f"{AUTOR}/{reporte_id}/{evidencia_id}.jpg"))
        cur.execute("insert into public.analisis (reporte_id, version) values (%s, 1) returning id", (reporte_id,))
        analisis_id = str(cur.fetchone()["id"])
    # reserva como la persona administradora, igual que lo hará el backoffice
    with superusuario.transaction():
        with superusuario.cursor() as cur:
            cur.execute("set local role authenticated")
            cur.execute("select set_config('request.jwt.claims', %s, true)",
                        (json.dumps({"sub": ADMIN, "role": "authenticated"}),))
            cur.execute("select public.reservar_analisis_simulacion(%s)", (analisis_id,))
            cur.execute("reset role")
    return analisis_id, reporte_id, evidencia_id


def test_corrida_simulada_deja_el_expediente_en_revision_con_cadena_integra(superusuario, url_simulador):
    analisis_id, reporte_id, _ = _sembrar_reporte_reservado(superusuario)
    config = Configuracion.desde_entorno({"QTPILLO_SIMULADOR_DB_URL": url_simulador, "QTPILLO_SIMULADOR_ID": "sim_arnes"})
    base = conectar(config)
    salidas: list[str] = []
    try:
        codigo = corridas.ejecutar(config, max_corridas=1, escenario="revisar", semilla=7, derivadas=False,
                                   dry_run=False, base=base, salida=salidas.append)
    finally:
        base.close()
    assert codigo == 0 and len(salidas) == 1
    registro = json.loads(salidas[0])
    assert registro["analisis_id"] == analisis_id and registro["estado"] == "completado" and registro["banda"] == "revisar"

    with superusuario.cursor() as cur:
        cur.execute("select estado::text as estado, origen_dato::text as origen, consumidor::text as consumidor, "
                    "worker_id, pipeline_version from public.analisis where id = %s", (analisis_id,))
        analisis = cur.fetchone()
        assert (analisis["estado"], analisis["origen"], analisis["consumidor"]) == ("completado", "simulado", "simulador")
        assert analisis["worker_id"] == "simulador:sim_arnes" and analisis["pipeline_version"] == "simulador-v1"
        cur.execute("select estado::text as estado, numero_expediente, score_vigente_id, clasificacion_vigente_id "
                    "from public.reportes where id = %s", (reporte_id,))
        reporte = cur.fetchone()
        assert reporte["estado"] == "en_revision"
        assert re.match(r"^QTP-[0-9]{4}-[0-9]{6}$", reporte["numero_expediente"] or "")
        assert reporte["score_vigente_id"] is not None and reporte["clasificacion_vigente_id"] is not None
        cur.execute("select integra, eventos from public.verificar_cadena(%s)", (reporte_id,))
        cadena = cur.fetchone()
        assert cadena["integra"] is True and cadena["eventos"] >= 6
        cur.execute("select count(*) as n from antifraude.senales_antifraude where analisis_id = %s", (analisis_id,))
        assert cur.fetchone()["n"] == 17
        cur.execute("select origen_dato::text as origen from public.contexto_reporte where reporte_id = %s", (reporte_id,))
        assert cur.fetchone()["origen"] == "simulado"
        cur.execute("select (score_card ->> 'version')::int as version, decision_umbral::text as banda "
                    "from antifraude.scores where analisis_id = %s", (analisis_id,))
        score = cur.fetchone()
        assert score == {"version": 3, "banda": "revisar"}


def test_rol_simulador_sin_execute_sobre_la_cola_del_worker_y_con_los_catalogos(superusuario, url_simulador):
    with superusuario.cursor() as cur:
        for firma in ("public.tomar_analisis(text)", "public.latir_analisis(uuid)", "public.completar_analisis(uuid)",
                      "public.reintentar_analisis(uuid,text,text,boolean)", "public.registrar_acceso_evidencia(uuid,text)"):
            cur.execute("select has_function_privilege('qtpillo_simulador', %s, 'EXECUTE') as puede", (firma,))
            assert cur.fetchone()["puede"] is False, f"qtpillo_simulador no debe ejecutar {firma}"
        cur.execute("select has_function_privilege('qtpillo_simulador', 'public.tomar_analisis_simulado(text)', 'EXECUTE') as puede")
        assert cur.fetchone()["puede"] is True
        for tabla in CATALOGOS_MINIMOS:
            cur.execute("select has_table_privilege('qtpillo_simulador', %s, 'SELECT') as puede", (tabla,))
            assert cur.fetchone()["puede"] is True, f"lista mínima de catálogos: falta SELECT sobre {tabla}"
        for tabla in ("public.decisiones", "public.sellos_tiempo", "public.clientes_integracion", "public.configuraciones"):
            cur.execute("select has_table_privilege('qtpillo_simulador', %s, 'SELECT') as puede", (tabla,))
            assert cur.fetchone()["puede"] is False, f"{tabla} queda fuera del simulador"
        cur.execute("select rolbypassrls from pg_roles where rolname = 'qtpillo_simulador'")
        assert cur.fetchone()["rolbypassrls"] is False


def test_evaluacion_simulada_se_registra_una_sola_vez(superusuario, url_simulador):
    with superusuario.cursor() as cur:
        cur.execute("select id::text as id from antifraude.perfiles_ejecucion where estado = 'vigente' limit 1")
        perfil_id = cur.fetchone()["id"]
    payload = evaluacion.generar(particion="test", fecha="2026-09-15T14:00:00Z", semilla=int(uuid.uuid4().int % 100000),
                                 perfil_ejecucion_id=perfil_id)
    config = Configuracion.desde_entorno({"QTPILLO_SIMULADOR_DB_URL": url_simulador})
    base = conectar(config)
    try:
        primero = evaluacion.registrar(base, payload)
        segundo = evaluacion.registrar(base, payload)
    finally:
        base.close()
    assert primero == segundo
    with superusuario.cursor() as cur:
        cur.execute("select origen_dato::text as origen, registrada_via from public.evaluaciones_corridas where id = %s", (primero,))
        assert cur.fetchone() == {"origen": "simulado", "registrada_via": "simulador"}
