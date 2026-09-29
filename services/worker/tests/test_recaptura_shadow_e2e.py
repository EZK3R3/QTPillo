"""E2E dirigido del productor shadow y su frontera PostgreSQL."""

from __future__ import annotations

import hashlib
import io
import json
import os
import copy
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest
from PIL import Image, ImageDraw

from qtpillo_worker.adaptadores.fuentes.integridad import inspeccionar_evidencias
from qtpillo_worker.adaptadores.inferencia.recaptura import RecapturaDetectorCPU
from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio
from qtpillo_worker.adaptadores.postgres import PostgresWorker
from qtpillo_worker.composicion import componer_dependencias, construir_productores_configurados
from qtpillo_worker.orquestacion.analisis import procesar_corrida, validar_resultado
from qtpillo_worker.pixelguard import ejecutar_pixelguard


OBJETIVO_E2E = datetime(2025, 6, 16, 17, 0, tzinfo=timezone.utc)


def test_shadow_produce_una_y_tres_evidencias_sin_artefactos():
    detector = RecapturaDetectorCPU(
        torch_module=None,
        image_module=None,
        timeout_ms_por_evidencia=500,
        timeout_ms_corrida=1500,
    )
    una = detector.producir({"e1": {"original": b"no-es-una-imagen", "origen_dato": "simulado"}})
    tres = detector.producir({
        f"e{i}": {"original": b"no-es-una-imagen", "origen_dato": "simulado"}
        for i in range(1, 4)
    })
    assert set(una["mediciones_por_evidencia"]) == {"e1"}
    assert set(tres["mediciones_por_evidencia"]) == {"e1", "e2", "e3"}
    assert not una["embeddings"] and not tres["artefactos"]
    for mediciones in tres["mediciones_por_evidencia"].values():
        assert mediciones[0]["estado"] == "shadow"
        assert mediciones[0]["motivo_omision"] is None
        assert mediciones[0]["detalle"]["causa"] == "original_ilegible"


def _png(*, plano: bool = False) -> bytes:
    image = Image.new("RGB", (128, 128), (128, 128, 128))
    if plano:
        buffer = io.BytesIO()
        image.save(buffer, format="PNG")
        return buffer.getvalue()
    draw = ImageDraw.Draw(image)
    for x in range(0, 128, 8):
        draw.line((x, 0, x, 128), fill=(245, 245, 245), width=1)
    for y in range(0, 128, 8):
        draw.line((0, y, 128, y), fill=(245, 245, 245), width=1)
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def _registro_productores_independientes(perfil):
    """Doubles deterministas solo para productores ajenos a CA7."""
    registro = {}

    def para_declaracion(declaracion):
        emitidas: set[str] = set()

        def producir(contextos):
            mediciones = {}
            for evidencia_id in contextos:
                # El perfil publica el mismo productor DINOv2 en duplicados
                # (señal) y embeddings (checkpoint). El fixture comparte la
                # implementación y materializa la señal una sola vez.
                if evidencia_id in emitidas:
                    mediciones[evidencia_id] = []
                    continue
                emitidas.add(evidencia_id)
                salida = []
                for clave in declaracion.senales_esperadas:
                    configuracion = perfil.umbrales[clave]
                    normalizacion = configuracion.get("normalizacion")
                    params = configuracion.get("params", {}) or {}
                    if normalizacion == "escalon":
                        valor, valor_bool = None, clave != "sha256_dup"
                    elif normalizacion == "identidad":
                        valor, valor_bool = 0.0, None
                    else:
                        valor, valor_bool = float(params.get("v_bueno", 0.0)), None
                    salida.append({
                        "clave": clave,
                        "familia": configuracion.get("familia"),
                        "estado": "evaluada",
                        "motivo_omision": None,
                        "valor": valor,
                        "valor_bool": valor_bool,
                        "confianza": 1.0,
                        "modelo_id": declaracion.modelo_id,
                        "explicacion": "fixture determinista independiente de CA7",
                        "detalle": {},
                    })
                mediciones[evidencia_id] = salida
            return {"mediciones_por_evidencia": mediciones, "metricas": {}}
        return producir

    for declaraciones in perfil.productores_por_etapa.values():
        for declaracion in declaraciones:
            if declaracion.modelo_clave == "recaptura-qtpillo-fft-v1":
                continue
            producir = para_declaracion(declaracion)
            registro.setdefault(declaracion.productor_id, producir)
            if declaracion.modelo_clave:
                registro.setdefault(declaracion.modelo_clave, producir)
            registro.setdefault(declaracion.modelo_id, producir)
    return registro


def _contexto(instante_objetivo: datetime, zona_horaria: str) -> dict:
    calculado = datetime.now(timezone.utc)
    ahora = calculado.isoformat()
    fuentes = [
        {
            "nombre": nombre, "proveedor": "fixture-local",
            "estado": "simulada" if nombre == "solar" else "no_disponible",
            "causa": "ok" if nombre == "solar" else "fuera_cobertura",
            "instante_objetivo": ahora, "consultado_en": ahora,
            "dato_fuente_en": ahora, "desfase_s": 0, "intentos": 1,
            "latencias_ms": [0.1], "cache_usada": False, "cache_edad_s": None,
        }
        for nombre in ("solar", "calendario", "open_meteo", "osm_overpass")
    ]
    return {
        "version": "contexto_reporte.v1", "direccion_aproximada": None,
        "barrio": None, "comuna": None, "es_dia_habil": None,
        "es_festivo": None, "hora_local": None, "posicion_sol": "dia",
        "elevacion_solar_deg": 30, "azimut_solar_deg": 180, "clima": None,
        "osm_tags": None, "mapillary": None, "fuentes": fuentes,
        "origen_dato": "simulado", "calculado_en": ahora,
        "pipeline_version": "contexto-geotemporal.v1",
        "instante_objetivo": instante_objetivo.isoformat(),
        "timezone": zona_horaria, "fuentes_disponibles": 1, "fuentes_reales": 0,
    }


def _mediciones_base(perfil, evidencia_id: str, modelo_id: str) -> list[dict]:
    declaraciones = [
        declaracion
        for grupo in perfil.productores_por_etapa.values()
        for declaracion in grupo
    ]
    mediciones = []
    for clave, configuracion in perfil.umbrales.items():
        if clave == "moire_fft":
            continue
        declaracion = next(
            (item for item in declaraciones if clave in item.senales_esperadas), None
        )
        if configuracion["normalizacion"] == "escalon":
            # Keep the deterministic fixture away from the blocking duplicate
            # veto while retaining affirmative values for ordinary booleans.
            valor, valor_bool = None, clave != "sha256_dup"
        elif configuracion["normalizacion"] == "identidad":
            valor, valor_bool = 0.0, None
        else:
            valor, valor_bool = float(configuracion["params"]["v_bueno"]), None
        mediciones.append({
            "clave": clave, "familia": configuracion["familia"], "estado": "evaluada",
            "motivo_omision": None, "valor": valor, "valor_bool": valor_bool,
            "confianza": 1.0, "modelo_id": declaracion.modelo_id if declaracion else modelo_id,
            "explicacion": "fixture E2E determinista", "detalle": {},
        })
    return mediciones


def _conexion_worker_local(database_url: str):
    """Conecta como postgres con un JWT local de validador para las RPC protegidas."""
    import psycopg

    conexion = psycopg.connect(database_url)
    with conexion.cursor() as cur:
        cur.execute(
            "select set_config('request.jwt.claims', %s, false)",
            (json.dumps({"sub": "22222222-2222-4222-8222-222222222222", "role": "authenticated"}),),
        )
        cur.execute("grant qtpillo_worker to postgres")
        cur.execute("set role qtpillo_worker")
    conexion.commit()
    return conexion


@pytest.mark.integracion
@pytest.mark.parametrize(
    "cantidad,plano,payload_prohibido",
    [(1, False, False), (3, False, False), (1, True, False), (1, False, True)],
)
def test_recaptura_productiva_hasta_postgres_y_cierre(cantidad, plano, payload_prohibido):
    """Acredita procesar_corrida: bytes → detector → score → PostgreSQL → cierre."""
    database_url = os.environ.get("QTPILLO_TEST_PG_URL")
    if not database_url:
        pytest.skip("QTPILLO_TEST_PG_URL requerido para el E2E PostgreSQL explícito")

    import psycopg

    ids = [str(uuid4()) for _ in range(cantidad)]
    reporte_id = str(uuid4())
    prefijo = "00000000-0000-0000-0000-000000000001"
    originales = [_png(plano=plano) for _ in ids]
    sha = hashlib.sha256(originales[0]).hexdigest()
    originales_por_id = dict(zip(ids, originales))
    analisis_id = None
    try:
        with psycopg.connect(database_url) as conexion:
            with conexion.cursor() as cur:
                cur.execute("select id::text, sha256 from public.avisos_legales where vigente_hasta is null limit 1")
                aviso_id, aviso_sha256 = cur.fetchone()
                cur.execute(
                    "select id::text from auth.users where id = '22222222-2222-4222-8222-222222222222'"
                )
                autor_id = cur.fetchone()[0]
                cur.execute("select id::text from antifraude.perfiles_ejecucion where clave = 'perfil-2026-09-v7'")
                perfil_id = cur.fetchone()[0]
                cur.execute(
                    "select codigo_dane, timezone from public.ciudades where activa order by codigo_dane limit 1"
                )
                ciudad_id, zona_horaria = cur.fetchone()
                cur.execute(
                    """
                    insert into public.reportes
                      (id, autor_id, ubicacion, ciudad_id, capturado_en,
                       aviso_legal_id, consentimiento_hash, origen_captura, cliente_version)
                    values (%s, %s, extensions.st_setsrid(extensions.st_makepoint(-75.58, 6.24), 4326)::extensions.geography,
                            %s, %s, %s, %s, 'galeria', 'ca7-e2e')
                    """,
                    (reporte_id, autor_id, ciudad_id, OBJETIVO_E2E, aviso_id, aviso_sha256),
                )
                for orden, evidencia_id in enumerate(ids, start=1):
                    cur.execute(
                        """
                        insert into public.evidencias
                          (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
                           tamano_bytes, ancho_px, alto_px, sha256_servidor, hash_cliente)
                        values (%s, %s, 'original', %s, 'evidencias-originales', %s,
                                'image/png', %s, 128, 128, %s, %s)
                        """,
                        (evidencia_id, reporte_id, orden,
                         f"{prefijo}/{reporte_id}/{evidencia_id}.png",
                         len(originales[orden - 1]), sha, sha),
                    )
                cur.execute(
                    "insert into public.analisis (reporte_id, version, perfil_ejecucion_id) values (%s, 1, %s) returning id",
                    (reporte_id, perfil_id),
                )
                analisis_id = str(cur.fetchone()[0])
                cur.execute(
                    "update public.analisis set estado='en_proceso', worker_id='ca7-e2e', tomado_en=now() where id=%s",
                    (analisis_id,),
                )

        worker = PostgresWorker(database_url, connect=_conexion_worker_local)
        perfil = worker.perfil_por_id(perfil_id)
        assert perfil is not None
        declaracion = perfil.productores_por_etapa["recaptura"][0]
        repositorio_cls = PostgresRepositorio
        if payload_prohibido:
            class RepositorioPayloadProhibido(PostgresRepositorio):
                def escribir_senales_y_scores_evidencia(self, analisis_id, evidencias):
                    adulteradas = copy.deepcopy(evidencias)
                    adulteradas[0]["senales"][0]["detalle"]["modelo_id"] = declaracion.modelo_id
                    return super().escribir_senales_y_scores_evidencia(analisis_id, adulteradas)
            repositorio_cls = RepositorioPayloadProhibido
        repositorio = repositorio_cls(database_url, connect=_conexion_worker_local)
        contexto = _contexto(OBJETIVO_E2E, zona_horaria)
        almacen = SimpleNamespace(
            registrar_acceso=worker.registrar_acceso,
            descargar_origen=lambda evidencia_id: originales_por_id[evidencia_id],
        )
        registro = _registro_productores_independientes(perfil)
        deps = componer_dependencias(
            tomar_analisis=lambda: {
                "analisis_id": analisis_id, "reporte_id": reporte_id,
                "perfil_ejecucion_id": perfil_id, "intento": 1, "evidencia_ids": ids,
            },
            perfil_por_id=lambda _perfil_id: perfil,
            almacen=almacen,
            repositorio=repositorio,
            llamar_pixelguard=ejecutar_pixelguard,
            completar=worker.completar_analisis,
            reintentar=worker.reintentar_analisis,
            marcar_incompleto=worker.marcar_analisis_incompleto,
            inspeccionar=inspeccionar_evidencias,
            metadatos_por_evidencia=worker.metadatos_por_evidencia,
            origenes_por_evidencia=worker.origenes_por_evidencia,
            buscar_vecinos=lambda _ids: [],
            validar=validar_resultado,
            construir_productores=lambda perfil_recibido: construir_productores_configurados(
                perfil_recibido, registro=registro,
                configuracion_worker=SimpleNamespace(dinov2_modelo_dir=None),
            ),
            configuracion_worker=SimpleNamespace(dinov2_modelo_dir=None),
            obtener_contexto_geotemporal_reporte=lambda _aid: None,
            coordinar_contexto=lambda _datos: contexto,
            persistir_contexto_geotemporal_reporte=worker.persistir_contexto_geotemporal_reporte,
        )
        decision = procesar_corrida(deps)
        if payload_prohibido:
            assert decision.accion != "completar", decision
        else:
            assert decision.accion == "completar", decision

        with psycopg.connect(database_url) as conexion:
            with conexion.cursor() as cur:
                cur.execute("select estado from public.analisis where id=%s", (analisis_id,))
                estado_analisis = cur.fetchone()[0]
                if payload_prohibido:
                    assert estado_analisis != "completado"
                    cur.execute("select count(*) from antifraude.senales_antifraude where analisis_id=%s", (analisis_id,))
                    assert cur.fetchone()[0] == 0
                    cur.execute("select count(*) from antifraude.scores where analisis_id=%s", (analisis_id,))
                    assert cur.fetchone()[0] == 0
                    return
                assert estado_analisis == "completado"
                cur.execute(
                    """
                    select count(*), count(*) filter (where estado_evaluacion='shadow'),
                           bool_and(modelo_id = %s), bool_and(not (detalle ? 'modelo_id')),
                           bool_and(not (detalle ? 'modelo_clave')),
                           bool_and(not (detalle ? 'estado_evaluacion'))
                      from antifraude.senales_antifraude where analisis_id=%s and clave='moire_fft'
                    """,
                    (declaracion.modelo_id, analisis_id),
                )
                señales = cur.fetchone()
                assert señales[:2] == (cantidad, cantidad)
                assert señales[2:] == (True, True, True, True)
                if plano:
                    cur.execute(
                        "select valor, confianza, detalle->>'causa' from antifraude.senales_antifraude where analisis_id=%s and clave='moire_fft'",
                        (analisis_id,),
                    )
                    assert cur.fetchall() == [(None, None, "contenido_sin_variacion")]
                cur.execute(
                    "select count(*), count(*) filter (where score_card ? 'evidencias') from antifraude.scores where analisis_id=%s",
                    (analisis_id,),
                )
                assert cur.fetchone() == (1, 1)
    finally:
        if analisis_id is not None:
            with psycopg.connect(database_url) as conexion:
                with conexion.cursor() as cur:
                    cur.execute("update public.reportes set score_vigente_id=null where id=%s", (reporte_id,))
                    cur.execute("delete from antifraude.scores where analisis_id=%s", (analisis_id,))
                    cur.execute("delete from antifraude.scores_evidencia where analisis_id=%s", (analisis_id,))
                    cur.execute("delete from antifraude.senales_antifraude where analisis_id=%s", (analisis_id,))
                    cur.execute("delete from public.analisis_etapas where analisis_id=%s", (analisis_id,))
                    cur.execute("delete from public.contexto_reporte where reporte_id=%s", (reporte_id,))
                    cur.execute("delete from public.analisis where id=%s", (analisis_id,))
                    cur.execute("update public.evidencias set purgado_en=now() where reporte_id=%s", (reporte_id,))
