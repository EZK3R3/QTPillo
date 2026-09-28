"""Arnés E2E local del pipeline completo (T5).

Sin `PIPELINE_E2E=1` sale 3 y no carga configuración. Con opt-in corre la MISMA
composición que producción (raíz extraída de `composicion.py`) contra Postgres,
cola, RPC de perfil, Storage y persistencia locales, con la IA congelada por
semilla del registro y vectores deterministas. Verifica por tramo leyendo la
base, publica un informe JSON determinista y nunca abre red externa ni imprime
PII, placas, credenciales ni rutas absolutas.

Guardas (exit 2): `QTPILLO_ENTORNO=desarrollo`, destinos loopback, perfil vigente
esperado e imagen presente. Exits: 0 conforme, 2 desvío/guarda, 3 sin opt-in.
"""

from __future__ import annotations

import json
import os
import sys
from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Callable, Mapping
from urllib.parse import urlsplit

from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio
from qtpillo_worker.adaptadores.postgres import PostgresWorker
from qtpillo_worker.adaptadores.storage import SupabaseStorage
from qtpillo_worker.adaptadores.fuentes.fixtures_contexto import cargar_fixtures_desarrollo
from qtpillo_worker.composicion import construir_dependencias_corrida
from qtpillo_worker.contratos_perfil import (
    cargar_snapshot_perfil,
    verificar_capacidad,
    verificar_coherencia,
    verificar_desvio_snapshot,
    verificar_formato_identificadores,
)
from qtpillo_worker.orquestacion.analisis import procesar_corrida
from qtpillo_worker.orquestacion.contexto import CoordinadorContexto
from qtpillo_worker.pipeline_e2e_dobles import (
    DobleEmbeddings,
    doble_catnet,
    doble_ia_generada,
    doble_redaccion,
    productor_embeddings,
)
from qtpillo_worker.pipeline_e2e_fixture import (
    ErrorE2E,
    IMAGEN_DEFAULT,
    PERFIL_VIGENTE,
    datos_para,
    habilitar_rol_worker,
    limpiar,
    preparar,
)

WORKER_ID = "pipeline-e2e"
ENTORNO = "desarrollo"
HOSTS_LOOPBACK = frozenset({"127.0.0.1", "localhost", "::1"})

#: Estados esperados por etapa del perfil v10 (autorados en la primera corrida).
#: Un desvío es una regresión: `pipeline_e2e_etapa_inesperada`.
EXPECTATIVAS: dict[str, str] = {
    "integridad": "omitida",
    "exif_gps": "omitida",
    "contexto": "ok",
    "duplicados": "ok",
    "recaptura": "ok",
    "ia_generada": "ok",
    "splicing": "ok",
    "redaccion": "ok",
    "deteccion": "fallido",
    "ocr_placa": "ok",
    "runt": "omitida",
    "motor_reglas": "fallido",
    "clasificacion_vlm": "ok",
    "embeddings": "ok",
    "miniatura": "omitida",
    "score": "omitida",
}


@dataclass(frozen=True, slots=True)
class EntornoE2E:
    """Destinos locales del recorrido, sin secretos serializables."""

    database_url: str
    supabase_url: str
    service_role_key: str
    imagen: Path


def _imprimir(documento: Mapping[str, Any]) -> None:
    print(json.dumps(dict(documento), separators=(",", ":"), ensure_ascii=False, sort_keys=True))


def _es_loopback(url: str) -> bool:
    try:
        host = urlsplit(url).hostname
    except ValueError:
        return False
    return bool(host) and host.lower() in HOSTS_LOOPBACK


def _cargar_entorno(env: Mapping[str, str] | None = None) -> EntornoE2E:
    env = os.environ if env is None else env
    if env.get("QTPILLO_ENTORNO", "").strip().lower() != ENTORNO:
        raise ErrorE2E("pipeline_e2e_entorno_invalido")
    database_url = env.get("QTPILLO_DATABASE_URL", "").strip()
    supabase_url = env.get("SUPABASE_URL", "").strip()
    service_key = env.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not database_url or not supabase_url or not service_key:
        raise ErrorE2E("pipeline_e2e_configuracion_invalida")
    if not _es_loopback(database_url) or not _es_loopback(supabase_url):
        raise ErrorE2E("pipeline_e2e_destino_no_local")
    ruta_imagen = env.get("QTPILLO_E2E_IMAGEN", "").strip()
    imagen = Path(ruta_imagen) if ruta_imagen else IMAGEN_DEFAULT
    if not imagen.is_file():
        raise ErrorE2E("pipeline_e2e_imagen_ausente")
    return EntornoE2E(database_url, supabase_url, service_key, imagen)


def _conectar_owner(database_url: str) -> Any:
    import psycopg

    return psycopg.connect(database_url)


def _fabricante_conexiones(database_url: str) -> Callable[[str], Any]:
    """Fábrica que aplica `SET ROLE qtpillo_worker` por conexión."""

    def conectar(_url: str) -> Any:
        import psycopg

        conexion = psycopg.connect(database_url)
        with conexion.cursor() as cur:
            cur.execute("set role qtpillo_worker")
        conexion.commit()
        return conexion

    return conectar


def _leer_perfil_id(conexion: Any) -> str:
    with conexion.cursor() as cur:
        cur.execute(
            "select id::text from antifraude.perfiles_ejecucion "
            "where clave=%s and estado='vigente' limit 1",
            (PERFIL_VIGENTE,),
        )
        fila = cur.fetchone()
    if fila is None:
        raise ErrorE2E("pipeline_e2e_perfil_vigente_ausente")
    return str(fila[0])


def _modelo_embeddings(perfil: Any) -> str:
    declaraciones = getattr(perfil, "productores_por_etapa", {}).get("embeddings", ())
    declaracion = next(
        (d for d in declaraciones if d.productor_id == "dinov2_embeddings"), None,
    )
    if declaracion is None or not declaracion.modelo_id:
        raise ErrorE2E("pipeline_e2e_perfil_sin_embeddings")
    return str(declaracion.modelo_id)


def _tomar_analisis_propio(postgres: PostgresWorker, worker_id: str, reporte_id: str) -> dict[str, Any]:
    """Toma de la cola real el análisis del reporte sintético del arnés.

    La base local puede traer corridas del seed; el arnés consume la cola con la
    RPC real y descarta las ajenas hasta llegar a la suya.
    """
    for _ in range(20):
        trabajo = postgres.tomar_analisis(worker_id)
        if trabajo is None:
            raise ErrorE2E("pipeline_e2e_cola_vacia")
        if str(trabajo.get("reporte_id")) == reporte_id:
            return trabajo
    raise ErrorE2E("pipeline_e2e_cola_ocupada")


def _observar(conexion: Any, datos: Any, analisis_id: str, evidencia_id: str) -> dict[str, Any]:
    with conexion.cursor() as cur:
        cur.execute("select estado::text, error_codigo, error_ultimo from public.analisis where id=%s", (analisis_id,))
        estado = cur.fetchone()
        cur.execute(
            "select etapa, estado::text, motivo_omision, error, metricas "
            "from public.analisis_etapas where analisis_id=%s order by orden",
            (analisis_id,),
        )
        etapas = [
            {"etapa": str(f[0]), "estado": str(f[1]), "motivo_omision": f[2],
             "error": f[3], "metricas": dict(f[4] or {})}
            for f in cur.fetchall()
        ]
        cur.execute(
            "select estado_evaluacion, valor, detalle->>'evidencia_similar_id' "
            "from antifraude.senales_antifraude "
            "where analisis_id=%s and clave='embedding_near_dup' "
            "order by evidencia_id limit 1",
            (analisis_id,),
        )
        near = cur.fetchone()
        cur.execute(
            "select score, decision_umbral, (score_card ? 'evidencias') "
            "from antifraude.scores where analisis_id=%s limit 1",
            (analisis_id,),
        )
        score = cur.fetchone()
        cur.execute(
            "select count(*) from public.evidencias "
            "where reporte_id=(select reporte_id from public.analisis where id=%s) "
            "and tipo in ('redactada','miniatura')",
            (analisis_id,),
        )
        derivadas = cur.fetchone()[0]
        cur.execute("select integra from public.verificar_cadena("
                    "(select reporte_id from public.analisis where id=%s))", (analisis_id,))
        cadena = cur.fetchone()
        cur.execute(
            "select count(*) from antifraude.senales_antifraude "
            "where analisis_id=%s and estado_evaluacion='evaluada' "
            "group by evidencia_id",
            (analisis_id,),
        )
        senales_por_evidencia = sorted(int(f[0]) for f in cur.fetchall())
    return {
        "estado_analisis": None if estado is None else str(estado[0]),
        "error_codigo": None if estado is None else estado[1],
        "error_ultimo": None if estado is None else estado[2],
        "etapas": etapas,
        "near_dup": {
            "estado_evaluacion": None if near is None else str(near[0]),
            "valor": None if near is None else (None if near[1] is None else float(near[1])),
            "candidato_id": None if near is None else near[2],
        },
        "score": None if score is None else {
            "valor": float(score[0]), "decision": str(score[1]), "score_card": bool(score[2]),
        },
        "derivadas": int(derivadas),
        "cadena_integra": None if cadena is None else bool(cadena[0]),
        "senales_por_evidencia": senales_por_evidencia,
        "senales_evaluadas_min": senales_por_evidencia[0] if senales_por_evidencia else 0,
        "evidencia_id": evidencia_id,
    }


def _comparar_etapas(etapas: list[dict[str, Any]]) -> list[dict[str, Any]]:
    obtenidas = {str(e["etapa"]): str(e["estado"]) for e in etapas}
    desvios: list[dict[str, Any]] = []
    for etapa, esperado in EXPECTATIVAS.items():
        obtenido = obtenidas.get(etapa)
        if obtenido != esperado:
            desvios.append({"etapa": etapa, "esperado": esperado, "obtenido": obtenido})
    return desvios


def _hallazgos_estructurales(observado: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        {"etapa": e["etapa"], "motivo": e.get("error"),
         "metricas": {k: v for k, v in (e.get("metricas") or {}).items()
                      if k in ("categoria_fallo", "productor_fallido", "senales_fallidas_n")}}
        for e in observado["etapas"]
        if e["estado"] == "fallido"
    ]


def _recorrido_conforme(
    observado: dict[str, Any],
    desvio: dict[str, Any],
    minimo_senales: int | None,
    desvios_etapas: list[dict[str, Any]],
) -> bool:
    """Condición de éxito del recorrido completo.

    Exige análisis `completado`, near-dup evaluada con valor, score con
    `score_card`, cadena verificada, derivadas registradas, etapas sin desvío,
    reglas locales iguales al snapshot congelado y piso de señales alcanzado.
    """
    return (
        observado["estado_analisis"] == "completado"
        and observado["near_dup"]["estado_evaluacion"] == "evaluada"
        and observado["near_dup"]["valor"] is not None
        and observado["score"] is not None
        and observado["score"]["score_card"]
        and observado["cadena_integra"] is True
        and observado["derivadas"] >= 2
        and not desvios_etapas
        and bool(desvio.get("iguales"))
        and minimo_senales is not None
        and int(observado["senales_evaluadas_min"]) >= int(minimo_senales)
    )


def _correr(env: Mapping[str, str] | None = None, *,
            conectar: Callable[[str], Any] | None = None) -> dict[str, Any]:
    entorno = _cargar_entorno(env)
    conectar = conectar or _conectar_owner
    owner = conectar(entorno.database_url)
    datos = datos_para()
    evidencia_id = analisis_id = None
    try:
        storage = SupabaseStorage(entorno.supabase_url, entorno.service_role_key)
        fabrica = _fabricante_conexiones(entorno.database_url)
        habilitar_rol_worker(owner)
        worker = PostgresWorker(entorno.database_url, connect=fabrica)
        perfil_id = _leer_perfil_id(owner)
        perfil = worker.perfil_por_id(perfil_id)
        if perfil is None:
            raise ErrorE2E("pipeline_e2e_perfil_vigente_ausente")
        modelo_id = _modelo_embeddings(perfil)

        # Verificación barata (T3): hallazgos informativos del perfil vigente.
        snapshot = cargar_snapshot_perfil()
        capacidad = verificar_capacidad(perfil)
        coherencia = verificar_coherencia(perfil, snapshot["catalogo"])
        formato = verificar_formato_identificadores()

        datos, _bytes, _ancho, _alto, evidencia_id, analisis_id = preparar(
            owner, storage, datos, imagen=entorno.imagen,
            modelo_id=modelo_id, perfil_id=perfil_id, worker_id=WORKER_ID,
        )

        config = SimpleNamespace(
            worker_id=WORKER_ID, max_run_seconds=540, entorno=ENTORNO,
            cierre_detalle="detallado", dinov2_modelo_dir=None,
            catnet_runtime_dir="", catnet_runtime_python="", catnet_source_dir="",
            catnet_pesos="", catnet_manifiesto="", catnet_timeout_ms=450000,
            catnet_num_threads=4,
        )
        postgres = PostgresWorker(entorno.database_url, connect=fabrica)
        repositorio = PostgresRepositorio(
            entorno.database_url, connect=fabrica,
            fijar_embedding_ca5=postgres.fijar_embedding_ca5,
            persistir_contexto_geotemporal_reporte=postgres.persistir_contexto_geotemporal_reporte,
        )
        coordinador = CoordinadorContexto(
            open_meteo=None, overpass=None, entorno=ENTORNO,
            fixtures=cargar_fixtures_desarrollo(),
        )
        registro = {
            "dinov2_embeddings": productor_embeddings,
            "ia_generada_remota_shadow": doble_ia_generada,
            "innti-dev": doble_ia_generada,
            "catnet_splicing_shadow": doble_catnet,
            "splicing-catnet": doble_catnet,
        }
        deps = construir_dependencias_corrida(
            config=config, postgres=postgres, repositorio=repositorio,
            storage=storage, coordinador_contexto=coordinador,
            dinov2=DobleEmbeddings(), registro_inferencia=registro,
            proveedores_ia=None, coordinar_redaccion_fn=doble_redaccion,
            incluir_neurocnt=False,
            # E2E-CLI: sin `config_vlm` ni `proveedores_ia` el VLM queda omitido
            # (cero llamadas); el arnés dobla la redacción y no abre red.
        )
        deps["tomar_analisis"] = lambda: _tomar_analisis_propio(
            postgres, WORKER_ID, datos.reporte_id,
        )
        decision = procesar_corrida(deps)
        observado = _observar(owner, datos, analisis_id, evidencia_id)
        desvios = _comparar_etapas(observado["etapas"])
        hallazgos = _hallazgos_estructurales(observado)

        # Comparación de reglas locales contra el snapshot congelado (T5.3): un
        # desvío señala que el arnés corrió con reglas distintas a producción y
        # es condición de éxito, igual que alcanzar el piso de señales.
        desvio = verificar_desvio_snapshot(perfil, snapshot)
        minimo_senales = int(perfil.minimo_senales)
        recorrido_conforme = _recorrido_conforme(
            observado, desvio, minimo_senales, desvios,
        )
        informe = {
            "ok": recorrido_conforme,
            "resultado": "conforme" if recorrido_conforme else "desvio",
            "decision": {"accion": decision.accion, "codigo": decision.codigo},
            "analisis_id": analisis_id,
            "reporte_id": datos.reporte_id,
            "evidencia_id": evidencia_id,
            "observado": observado,
            "etapas_esperadas": EXPECTATIVAS,
            "desvios": desvios,
            "hallazgos": hallazgos,
            "minimo_senales": minimo_senales,
            "desvio_snapshot": desvio,
            "verificacion_barata": {
                "sin_capacidad": [h["productor_id"] for h in capacidad["sin_capacidad"]],
                "coherencia": len(coherencia["hallazgos"]),
                "formato_ok": bool(formato["ok"]),
            },
            "local": True,
        }
        return informe
    finally:
        try:
            limpiar(owner, SupabaseStorage(entorno.supabase_url, entorno.service_role_key),
                    datos, evidencia_id, analisis_id)
        finally:
            owner.close()


def main(argv: list[str] | None = None) -> int:
    del argv
    if os.environ.get("PIPELINE_E2E", "0").strip() != "1":
        _imprimir({"ok": False, "resultado": "no_habilitada",
                   "codigo": "pipeline_e2e_no_habilitada"})
        return 3
    try:
        informe = _correr()
    except ErrorE2E as exc:
        _imprimir({"ok": False, "resultado": "guarda", "codigo": exc.codigo})
        return 2
    except Exception:  # noqa: BLE001
        _imprimir({"ok": False, "resultado": "defecto_integracion",
                   "codigo": "pipeline_e2e_integracion_invalida"})
        return 2
    _imprimir(informe)
    return 0 if informe["ok"] else 2


if __name__ == "__main__":
    sys.exit(main())
