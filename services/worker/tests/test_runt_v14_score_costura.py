"""Costura productiva del perfil v14 con la etapa RUNT simulada (corrección urgente).

Producción quedó sin completar corridas desde el lote 117: el perfil
`perfil-2026-09-v14` declara `runt-mock-v1` sin señales de score
(`senales_esperadas=[]`; la ficha va a `vehiculos_reporte`), pero el productor
que la fábrica de producción resuelve para esa declaración emitía la medición
`runt_ficha`, y el score la rechazaba (`runt_ficha: sin umbral declarado en el
perfil`) en cada intento hasta dejar la corrida `fallido`.

Se reproduce con lo que corre en producción, no con dobles limpios:

- el perfil v14 tal como lo devuelve `antifraude.perfil_por_id` (snapshot
  capturado del arnés con todas las migraciones, rama `runt-mock-v1` de
  `antifraude.proyeccion_modelos_perfil` del lote 117);
- la fábrica de productores de la raíz de composición con la configuración RUNT
  por defecto del entorno de producción (`cargar_configuracion_runt({})` → mock);
- los contextos que arma el worker (insumos `metadatos` y `resultados_previos`,
  sin placa) y `componer_corrida`, la API que invoca `ejecutar_pixelguard`.

La prueba de base (`integracion`) recorre `procesar_corrida` con
`construir_dependencias_corrida` contra un PostgreSQL con las migraciones
(`QTPILLO_TEST_PG_URL`, p. ej. el arnés local) hasta `analisis = completado`.
"""

from __future__ import annotations

import hashlib
import io
import json
import os
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
from PIL import Image

from qtpillo_pixelguard.perfil import cargar_perfil
from qtpillo_pixelguard.pipeline import componer_corrida
from qtpillo_worker.adaptadores.inferencia import runt_mock
from qtpillo_worker.composicion import construir_productores_configurados
from qtpillo_worker.config import cargar_configuracion_runt

RUTA_SNAPSHOT_V14 = Path(__file__).resolve().parent / "fixtures" / "perfil_v14_produccion.json"
EVIDENCIA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"


def _perfil_v14():
    datos = json.loads(RUTA_SNAPSHOT_V14.read_text(encoding="utf-8"))
    assert datos["_meta"]["clave"] == "perfil-2026-09-v14"
    return cargar_perfil(datos["perfil"])


def _mediciones_validas(perfil, evidencia_id: str) -> list[dict]:
    """Una medición evaluada por cada señal con umbral del perfil (valores buenos)."""
    declaraciones = [d for grupo in perfil.productores_por_etapa.values() for d in grupo]
    mediciones = []
    for clave, configuracion in perfil.umbrales.items():
        declaracion = next((d for d in declaraciones if clave in d.senales_esperadas), None)
        normalizacion = configuracion.get("normalizacion")
        params = configuracion.get("params", {}) or {}
        if normalizacion == "escalon":
            # Lejos del veto de duplicado exacto; afirmativo para los demás booleanos.
            valor, valor_bool = None, clave != "sha256_dup"
        elif normalizacion == "identidad":
            valor, valor_bool = 0.0, None
        else:
            valor, valor_bool = float(params.get("v_bueno", 0.0)), None
        mediciones.append({
            "clave": clave, "familia": configuracion.get("familia"), "estado": "evaluada",
            "motivo_omision": None, "valor": valor, "valor_bool": valor_bool,
            "confianza": 1.0,
            "modelo_id": declaracion.modelo_id if declaracion else perfil.perfil_id,
            "explicacion": "fixture determinista de la costura RUNT v14", "detalle": {},
        })
    return mediciones


def _productores_produccion(perfil):
    """La fábrica de la raíz de composición con la configuración RUNT de producción."""
    config_runt = cargar_configuracion_runt({})
    assert config_runt.modo == "mock"
    return construir_productores_configurados(
        perfil, registro={},
        configuracion_worker=SimpleNamespace(dinov2_modelo_dir=None),
        config_runt=config_runt,
    )


def _contextos_worker(placa: str | None = None) -> dict[str, dict]:
    """Contexto que entrega el worker a un productor con insumos metadatos/resultados_previos."""
    contexto = {
        "metadatos": {"mime": "image/jpeg", "ancho_px": 64, "alto_px": 48},
        "resultados_previos": {},
        "origen_dato": "real",
        "evidencia_id": EVIDENCIA,
    }
    if placa is not None:
        contexto["placa"] = placa
    return {EVIDENCIA: contexto}


def test_v14_declara_runt_sin_senales_de_score():
    perfil = _perfil_v14()
    (declaracion,) = perfil.productores_por_etapa["runt"]
    assert declaracion.productor_id == "runt_mock"
    assert declaracion.modelo_clave == "runt-mock-v1"
    assert tuple(declaracion.senales_esperadas) == ()
    assert runt_mock.SENAL_RUNT_FICHA not in perfil.umbrales


def test_v14_productor_runt_de_produccion_resuelto_es_el_mock():
    productores = _productores_produccion(_perfil_v14())
    (ejecutor,) = productores["runt"]
    assert ejecutor.callable is runt_mock.productor_runt_mock


@pytest.mark.parametrize("placa", [None, "AAA123"])
def test_v14_productor_runt_no_emite_senales_fuera_del_perfil(placa):
    """Toda medición del productor RUNT debe tener umbral en el perfil v14 (hoy: ninguna)."""
    perfil = _perfil_v14()
    (ejecutor,) = _productores_produccion(perfil)["runt"]
    salida = ejecutor.callable(_contextos_worker(placa))
    emitidas = [m["clave"] for meds in salida["mediciones_por_evidencia"].values() for m in meds]
    assert emitidas == []
    assert set(salida["mediciones_por_evidencia"]) == {EVIDENCIA}


def test_v14_componer_corrida_con_runt_mock_no_falla_por_runt_ficha():
    """La composición de PixelGuard con el productor RUNT de producción llega a score."""
    perfil = _perfil_v14()
    productores = {"runt": _productores_produccion(perfil)["runt"]}
    resultado = componer_corrida(
        perfil,
        mediciones_por_evidencia={EVIDENCIA: _mediciones_validas(perfil, EVIDENCIA)},
        productores=productores,
        contextos_por_evidencia=_contextos_worker(),
        origen_dato="real",
    )
    assert isinstance(resultado, dict), resultado
    assert resultado["score"] is not None
    (evidencia,) = resultado["evidencias"]
    assert runt_mock.SENAL_RUNT_FICHA not in {s["clave"] for s in evidencia["senales"]}
    (etapa_runt,) = [e for e in resultado["etapas"] if e["etapa"] == "runt"]
    assert etapa_runt["estado"] == "ok"


def test_productor_runt_desactivado_tampoco_emite_senales():
    salida = runt_mock.productor_runt_desactivado(_contextos_worker())
    assert salida["mediciones_por_evidencia"] == {EVIDENCIA: []}
    assert salida["metricas"]["estado_detector"] == "desactivada"


# ---------------------------------------------------------------------------
# Recorrido completo contra PostgreSQL (opt-in: QTPILLO_TEST_PG_URL)
# ---------------------------------------------------------------------------


def _jpeg() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (96, 64), (90, 120, 150)).save(buffer, format="JPEG")
    return buffer.getvalue()


class _StorageMemoria:
    def __init__(self, originales: dict[str, bytes]):
        self.originales = originales
        self.derivadas: dict[str, bytes] = {}

    def descargar_origen(self, _bucket: str, ruta: str) -> bytes:
        if ruta in self.derivadas:
            return self.derivadas[ruta]
        for evidencia_id, contenido in self.originales.items():
            if evidencia_id in ruta:
                return contenido
        raise RuntimeError("ruta desconocida")

    def subir_derivada(self, _bucket: str, ruta: str, contenido: bytes, _mime: str) -> None:
        self.derivadas[ruta] = contenido

    def borrar_derivada(self, _bucket: str, ruta: str) -> None:
        self.derivadas.pop(ruta, None)


@pytest.mark.integracion
def test_v14_corrida_completa_con_runt_mock_hasta_postgres():
    database_url = os.environ.get("QTPILLO_TEST_PG_URL")
    if not database_url:
        pytest.skip("QTPILLO_TEST_PG_URL requerido para el recorrido contra PostgreSQL")
    import psycopg

    from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio
    from qtpillo_worker.adaptadores.postgres import PostgresWorker
    from qtpillo_worker.composicion import construir_dependencias_corrida
    from qtpillo_worker.orquestacion.analisis import procesar_corrida
    from qtpillo_worker.adaptadores.fuentes.fixtures_contexto import cargar_fixtures_desarrollo
    from qtpillo_worker.orquestacion.contexto import CoordinadorContexto
    from qtpillo_worker.pipeline_e2e_dobles import (
        DobleEmbeddings,
        doble_catnet,
        doble_ia_generada,
        doble_redaccion,
        productor_embeddings,
    )

    def conectar(_url: str):
        conexion = psycopg.connect(database_url)
        with conexion.cursor() as cur:
            cur.execute("set role qtpillo_worker")
        conexion.commit()
        return conexion

    evidencia_id, reporte_id = str(uuid4()), str(uuid4())
    original = _jpeg()
    sha = hashlib.sha256(original).hexdigest()
    with psycopg.connect(database_url) as owner, owner.cursor() as cur:
        cur.execute("select to_regtype('extensions.vector') is not null")
        if not cur.fetchone()[0]:
            # El arnés sin Docker no trae pgvector: el embedding CA5 no persiste y la corrida
            # no llega al score. Para usarlo: `create domain extensions.vector as text` y
            # retirar el índice btree que el arnés deja sobre `evidencia_embeddings.embedding`.
            pytest.skip("la base no tiene extensions.vector (pgvector)")
        cur.execute("grant qtpillo_worker to postgres")
        cur.execute("select id::text from antifraude.perfiles_ejecucion where estado='vigente'")
        (perfil_id,) = cur.fetchone()
        cur.execute("select clave from antifraude.perfiles_ejecucion where id=%s", (perfil_id,))
        assert cur.fetchone()[0] == "perfil-2026-09-v14"
        cur.execute("select id::text, sha256 from public.avisos_legales where vigente_hasta is null limit 1")
        aviso_id, aviso_sha = cur.fetchone()
        cur.execute("select id::text from auth.users order by id limit 1")
        (autor_id,) = cur.fetchone()
        cur.execute("select codigo_dane from public.ciudades where activa order by codigo_dane limit 1")
        (ciudad_id,) = cur.fetchone()
        cur.execute(
            """
            insert into public.reportes
              (id, autor_id, ubicacion, ciudad_id, capturado_en,
               aviso_legal_id, consentimiento_hash, origen_captura, cliente_version)
            values (%s, %s, extensions.st_setsrid(extensions.st_makepoint(-75.58, 6.24), 4326),
                    %s, now() - interval '1 hour', %s, %s, 'galeria', 'hf-runt-v14')
            """,
            (reporte_id, autor_id, ciudad_id, aviso_id, aviso_sha),
        )
        cur.execute(
            """
            insert into public.evidencias
              (id, reporte_id, tipo, orden, bucket, ruta_storage, mime,
               tamano_bytes, ancho_px, alto_px, sha256_servidor, hash_cliente)
            values (%s, %s, 'original', 1, 'evidencias-originales', %s, 'image/jpeg',
                    %s, 96, 64, %s, %s)
            """,
            (evidencia_id, reporte_id, f"{autor_id}/{reporte_id}/{evidencia_id}.jpg",
             len(original), sha, sha),
        )
        cur.execute(
            "insert into public.analisis (reporte_id, version, perfil_ejecucion_id) values (%s, 1, %s) returning id",
            (reporte_id, perfil_id),
        )
        analisis_id = str(cur.fetchone()[0])
        owner.commit()

    postgres = PostgresWorker(database_url, connect=conectar)
    repositorio = PostgresRepositorio(
        database_url, connect=conectar,
        fijar_embedding_ca5=postgres.fijar_embedding_ca5,
        persistir_contexto_geotemporal_reporte=postgres.persistir_contexto_geotemporal_reporte,
    )
    config = SimpleNamespace(
        worker_id="hf-runt-v14", max_run_seconds=540, entorno="desarrollo",
        cierre_detalle="detallado", dinov2_modelo_dir=None, heartbeat_interval_s=30,
        catnet_runtime_dir="", catnet_runtime_python="", catnet_source_dir="",
        catnet_pesos="", catnet_manifiesto="", catnet_timeout_ms=450000, catnet_num_threads=4,
    )
    deps = construir_dependencias_corrida(
        config=config, postgres=postgres, repositorio=repositorio,
        storage=_StorageMemoria({evidencia_id: original}),
        coordinador_contexto=CoordinadorContexto(
            open_meteo=None, overpass=None, entorno="desarrollo",
            fixtures=cargar_fixtures_desarrollo(),
        ),
        # IA congelada igual que `pipeline_e2e_cli`; RUNT queda con la implementación real.
        dinov2=DobleEmbeddings(),
        registro_inferencia={
            "dinov2_embeddings": productor_embeddings,
            "ia_generada_remota_shadow": doble_ia_generada,
            "innti-dev": doble_ia_generada,
            "catnet_splicing_shadow": doble_catnet,
            "splicing-catnet": doble_catnet,
        },
        coordinar_redaccion_fn=doble_redaccion,
        incluir_neurocnt=False,
        config_runt=cargar_configuracion_runt({}),
    )

    def tomar():
        for _ in range(20):
            trabajo = postgres.tomar_analisis(config.worker_id)
            if trabajo is None or str(trabajo.get("reporte_id")) == reporte_id:
                return trabajo
        return None

    deps["tomar_analisis"] = tomar
    decision = procesar_corrida(deps)

    with psycopg.connect(database_url) as owner, owner.cursor() as cur:
        cur.execute("select estado::text, error_ultimo from public.analisis where id=%s", (analisis_id,))
        estado, error_ultimo = cur.fetchone()
        cur.execute(
            "select estado::text, motivo_omision from public.analisis_etapas "
            "where analisis_id=%s and etapa='runt'", (analisis_id,),
        )
        etapa_runt = cur.fetchone()
        cur.execute(
            "select count(*) from antifraude.senales_antifraude where analisis_id=%s and clave='runt_ficha'",
            (analisis_id,),
        )
        (senales_runt,) = cur.fetchone()
    assert error_ultimo is None or "runt_ficha" not in error_ultimo, error_ultimo
    assert decision.accion == "completar", (decision, error_ultimo)
    assert estado == "completado"
    # Sin placa legible la etapa queda omitida por dato ausente; nunca es una señal de score.
    assert etapa_runt == ("omitida", "dato_ausente")
    assert senales_runt == 0
