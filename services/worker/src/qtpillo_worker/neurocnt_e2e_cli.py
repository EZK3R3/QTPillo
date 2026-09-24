"""Arnés E2E aislado y reproducible del recorrido NeuroCNT en local.

Sin `NEUROCNT_E2E=1` sale 3 y no carga configuración. Con opt-in corre los cuatro
escenarios exigibles (feliz, vacío válido, muerte+reanudación, fuente caída) contra
Supabase local real (Postgres + Storage) con las dos llamadas de IA y la fuente
normativa simuladas congeladas, verifica las fases persistidas y la
reconstruibilidad de cada candidata leyendo la base, y publica un informe JSON con
identificadores, conteos y huellas. Nunca abre red externa ni imprime fragmentos,
placa ni credenciales.

Guardas (exit 2): `QTPILLO_ENTORNO=desarrollo` (fail-closed de simuladas), destinos
loopback y base sin filas del fixture. Exits: 0 conforme, 2 desvío o guarda, 3 sin
opt-in.
"""

from __future__ import annotations

import json
import multiprocessing
import os
import signal
import sys
from dataclasses import dataclass
from typing import Any, Callable, Mapping
from urllib.parse import urlsplit

from qtpillo_worker.adaptadores.fuentes.consulta_normativa_repositorio import (
    RepositorioConsultasPostgres,
)
from qtpillo_worker.adaptadores.persistencia.neurocnt import RepositorioNeuroCNTPostgres
from qtpillo_worker.adaptadores.postgres import PostgresWorker
from qtpillo_worker.adaptadores.storage import SupabaseStorage
from qtpillo_worker.config import ConfiguracionNeuroCNT
from qtpillo_worker.neurocnt_e2e_dobles import (
    EvaluadorCongelado,
    FuenteCaida,
    FuenteCongelada,
    FuenteQueMuere,
    VLMCongelado,
)
from qtpillo_worker.neurocnt_e2e_fixture import (
    ESCENARIOS,
    HUELLA_DERIVADA,
    DatosE2E,
    ErrorE2E,
    datos_para,
    habilitar_rol_worker,
    preparar,
    verificar_base_limpia,
)
from qtpillo_worker.orquestacion.neurocnt import (
    construir_dependencias_neurocnt,
    procesar_ejecucion_neurocnt,
)

WORKER_ID = "neurocnt-e2e"
ENTORNO = "desarrollo"
HOSTS_LOOPBACK = frozenset({"127.0.0.1", "localhost", "::1"})
TIMEOUT_PROCESO_S = 120

#: La fuente caída va al final: deja una ejecución reintentable que `tomar_neurocnt`
#: volvería a tomar. El informe se lista en el orden del CA.
ORDEN_EJECUCION = ("feliz", "vacio", "muerte", "fuente_caida")
ORDEN_INFORME = ("feliz", "vacio", "fuente_caida", "muerte")

#: Desenlace exigible por escenario, leído de la base.
ESPERADOS: dict[str, dict[str, Any]] = {
    "feliz": {"estado": "completada", "error_codigo": None, "candidatas": 1,
              "consultas_abiertas": 0},
    "vacio": {"estado": "completada", "candidatas": 0, "evaluacion": "sin_coincidencias",
              "consultas_abiertas": 0},
    "fuente_caida": {"estado": "fallida_reintentable", "error_codigo": "conectividad",
                     "consultas_abiertas": 0},
    "muerte": {"estado": "completada", "intentos": 2, "candidatas": 1,
               "consultas_abiertas": 0},
}


@dataclass(frozen=True, slots=True)
class EntornoE2E:
    """Destinos locales del recorrido, sin secretos serializables."""

    database_url: str
    supabase_url: str
    service_role_key: str


def _imprimir(documento: Mapping[str, Any]) -> None:
    print(json.dumps(dict(documento), separators=(",", ":"), ensure_ascii=False))


def _configuracion() -> ConfiguracionNeuroCNT:
    return ConfiguracionNeuroCNT(
        habilitado_consulta=True, incluir_simuladas=True, max_intentos=3
    )


# --- guardas y composición --------------------------------------------------


def _es_loopback(url: str) -> bool:
    try:
        host = urlsplit(url).hostname
    except ValueError:
        return False
    return bool(host) and host.lower() in HOSTS_LOOPBACK


def _cargar_entorno(env: Mapping[str, str] | None = None) -> EntornoE2E:
    env = os.environ if env is None else env
    if env.get("QTPILLO_ENTORNO", "").strip().lower() != ENTORNO:
        raise ErrorE2E("neurocnt_e2e_entorno_invalido")
    database_url = env.get("QTPILLO_DATABASE_URL", "").strip()
    supabase_url = env.get("SUPABASE_URL", "").strip()
    service_key = env.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not database_url or not supabase_url or not service_key:
        raise ErrorE2E("neurocnt_e2e_configuracion_invalida")
    if not _es_loopback(database_url) or not _es_loopback(supabase_url):
        raise ErrorE2E("neurocnt_e2e_destino_no_local")
    return EntornoE2E(database_url, supabase_url, service_key)


def _conectar_admin(database_url: str) -> Any:
    import psycopg

    return psycopg.connect(database_url)


def _fabricante_conexiones(database_url: str) -> Callable[[str], Any]:
    """Fábrica que aplica `SET ROLE qtpillo_worker` por conexión, antes de cualquier sentencia."""

    def conectar(_url: str) -> Any:
        import psycopg

        conexion = psycopg.connect(database_url)
        with conexion.cursor() as cur:
            cur.execute("set role qtpillo_worker")
        conexion.commit()
        return conexion

    return conectar


def _dependencias(
    entorno: EntornoE2E,
    fabrica: Callable[[str], Any],
    consulta_clase: Any,
    estado_evaluador: str,
) -> tuple[dict[str, Any], VLMCongelado, EvaluadorCongelado]:
    """Composición del ciclo con infraestructura real y proveedores congelados."""
    repositorio = RepositorioNeuroCNTPostgres(
        entorno.database_url, entorno=ENTORNO, connect=fabrica
    )
    postgres = PostgresWorker(entorno.database_url, connect=fabrica)
    storage = SupabaseStorage(entorno.supabase_url, entorno.service_role_key)

    def resolver_derivada(evidencia_id: str) -> bytes:
        acceso = postgres.registrar_acceso(evidencia_id, "neurocnt")
        if not acceso:
            raise RuntimeError("acceso de derivada no autorizado")
        return storage.descargar_origen(acceso["bucket"], acceso["ruta_storage"])

    vlm = VLMCongelado(resolver_derivada, HUELLA_DERIVADA)
    evaluador = EvaluadorCongelado(estado_evaluador)

    def consulta_proveedor(token: str) -> Any:
        return consulta_clase(
            RepositorioConsultasPostgres(
                entorno.database_url, token=token, entorno=ENTORNO, connect=fabrica
            )
        )

    deps = construir_dependencias_neurocnt(
        repositorio=repositorio, vlm=vlm, evaluador=evaluador,
        consulta_proveedor=consulta_proveedor, worker_id=WORKER_ID,
        intervalo_latido_s=0,
    )
    return deps, vlm, evaluador


def _procesar(
    repositorio: Any, vlm: Any, evaluador: Any, consulta_proveedor: Any,
    config: ConfiguracionNeuroCNT | None = None,
) -> Any:
    """Un ciclo del recorrido con dependencias inyectadas (real o memoria)."""
    deps = construir_dependencias_neurocnt(
        repositorio=repositorio, vlm=vlm, evaluador=evaluador,
        consulta_proveedor=consulta_proveedor, worker_id=WORKER_ID,
        intervalo_latido_s=0,
    )
    return procesar_ejecucion_neurocnt(deps, config=config or _configuracion())


# --- lectura de la base -----------------------------------------------------


def _ejecucion_id_por_clave(conexion: Any, clave: str) -> str:
    with conexion.cursor() as cur:
        cur.execute(
            "select id from public.neurocnt_ejecuciones where idempotency_key=%s", (clave,)
        )
        fila = cur.fetchone()
    if fila is None:
        raise ErrorE2E("neurocnt_e2e_escenario_desviado")
    return str(fila[0])


def _observar(conexion: Any, datos: DatosE2E) -> dict[str, Any]:
    """Estado persistido del escenario, leído de la base (nunca del retorno del ciclo)."""
    ejecucion_id = _ejecucion_id_por_clave(conexion, datos.clave_ejecucion)
    with conexion.cursor() as cur:
        cur.execute(
            "select estado::text, error_codigo, intento, capacidades_omitidas, "
            "resultado_canonico from public.neurocnt_ejecuciones where id=%s",
            (ejecucion_id,),
        )
        estado, error_codigo, intento, omitidas, resultado = cur.fetchone()
        cur.execute(
            "select estado::text, error_codigo from public.consultas_normativas "
            "where ejecucion_id=%s order by creado_en, id",
            (ejecucion_id,),
        )
        consultas = [{"estado": fila[0], "error_codigo": fila[1]} for fila in cur.fetchall()]
        cur.execute(
            "select count(*) from public.extracciones_visuales where ejecucion_id=%s",
            (ejecucion_id,),
        )
        extracciones = cur.fetchone()[0]
        cur.execute(
            "select count(*) from public.hechos_visuales hv "
            "join public.extracciones_visuales x on x.id = hv.extraccion_id "
            "where x.ejecucion_id=%s",
            (ejecucion_id,),
        )
        hechos = cur.fetchone()[0]
        cur.execute(
            "select count(*) from public.evaluaciones_normativas where ejecucion_id=%s",
            (ejecucion_id,),
        )
        evaluaciones = cur.fetchone()[0]
        cur.execute(
            "select estado::text from public.evaluaciones_normativas "
            "where ejecucion_id=%s order by creado_en desc, id desc limit 1",
            (ejecucion_id,),
        )
        fila_evaluacion = cur.fetchone()
    ids = [str(item) for item in ((resultado or {}).get("clasificaciones_ids") or [])]
    return {
        "ejecucion_id": ejecucion_id,
        "estado": str(estado),
        "error_codigo": None if error_codigo is None else str(error_codigo),
        "intentos": int(intento),
        "candidatas": len(ids),
        "candidatas_ids": ids,
        "consultas": consultas,
        "consultas_abiertas": sum(1 for c in consultas if c["estado"] == "en_proceso"),
        "extracciones": int(extracciones),
        "hechos": int(hechos),
        "evaluaciones": int(evaluaciones),
        "evaluacion": None if fila_evaluacion is None else str(fila_evaluacion[0]),
        "omitidas": [dict(omision) for omision in (omitidas or [])],
    }


def _fila_informe(escenario: str, observado: Mapping[str, Any], extra_ok: bool) -> dict[str, Any]:
    esperado = ESPERADOS[escenario]
    ok = all(observado.get(clave) == valor for clave, valor in esperado.items()) and extra_ok
    return {"escenario": escenario, "esperado": esperado, "obtenido": dict(observado), "ok": ok}


# --- escenarios -------------------------------------------------------------


def _escenario_simple(
    entorno: EntornoE2E, fabrica: Callable[[str], Any], escenario: str,
    datos: DatosE2E, conexion_admin: Any,
) -> tuple[dict[str, Any], bool]:
    estado_evaluador = "sin_coincidencias" if escenario == "vacio" else "con_candidatas"
    consulta_clase = FuenteCaida if escenario == "fuente_caida" else FuenteCongelada
    deps, vlm, evaluador = _dependencias(entorno, fabrica, consulta_clase, estado_evaluador)
    resultado = procesar_ejecucion_neurocnt(deps, config=_configuracion())
    observado = _observar(conexion_admin, datos)
    if escenario == "feliz":
        extra_ok = resultado.accion == "completada" and vlm.llamadas == 1 and evaluador.llamadas == 1
    elif escenario == "vacio":
        extra_ok = resultado.accion == "completada" and evaluador.llamadas == 1
    else:
        extra_ok = (resultado.accion == "fallida_reintentable" and vlm.llamadas == 1
                    and evaluador.llamadas == 0)
    return observado, extra_ok


def _ciclo_que_muere(  # pragma: no cover - proceso hijo
    database_url: str, supabase_url: str, service_role_key: str,
) -> None:
    """Target module-level del proceso que muere con SIGKILL a mitad de la consulta."""
    entorno = EntornoE2E(database_url, supabase_url, service_role_key)
    fabrica = _fabricante_conexiones(database_url)
    deps, _vlm, _evaluador = _dependencias(entorno, fabrica, FuenteQueMuere, "con_candidatas")
    procesar_ejecucion_neurocnt(deps, config=_configuracion())


def _exigir_muerte_parcial(conexion_admin: Any, ejecucion_id: str) -> None:
    with conexion_admin.cursor() as cur:
        cur.execute(
            "select count(*) from public.consultas_normativas "
            "where ejecucion_id=%s and estado='en_proceso'",
            (ejecucion_id,),
        )
        abiertas = cur.fetchone()[0]
        cur.execute(
            "select count(*) from public.extracciones_visuales "
            "where ejecucion_id=%s and estado='valida'",
            (ejecucion_id,),
        )
        validas = cur.fetchone()[0]
    if abiertas != 1 or validas != 1:
        raise ErrorE2E("neurocnt_e2e_escenario_desviado")


def _vencer_lease(conexion_admin: Any, ejecucion_id: str) -> None:
    with conexion_admin.cursor() as cur:
        cur.execute(
            "update public.neurocnt_ejecuciones set latido_en=clock_timestamp()"
            "-interval '20 minutes' where id=%s",
            (ejecucion_id,),
        )
    conexion_admin.commit()


def _escenario_muerte(
    entorno: EntornoE2E, fabrica: Callable[[str], Any], datos: DatosE2E,
    conexion_admin: Any,
) -> tuple[dict[str, Any], bool]:
    contexto = multiprocessing.get_context("spawn")
    proceso = contexto.Process(
        target=_ciclo_que_muere,
        args=(entorno.database_url, entorno.supabase_url, entorno.service_role_key),
    )
    proceso.start()
    proceso.join(timeout=TIMEOUT_PROCESO_S)
    if proceso.is_alive():
        proceso.terminate()
        proceso.join(timeout=10)
        raise ErrorE2E("neurocnt_e2e_escenario_desviado")
    if proceso.exitcode != -signal.SIGKILL:
        raise ErrorE2E("neurocnt_e2e_escenario_desviado")

    ejecucion_id = _ejecucion_id_por_clave(conexion_admin, datos.clave_ejecucion)
    _exigir_muerte_parcial(conexion_admin, ejecucion_id)
    _vencer_lease(conexion_admin, ejecucion_id)

    deps, vlm, _evaluador = _dependencias(entorno, fabrica, FuenteCongelada, "con_candidatas")
    resultado = procesar_ejecucion_neurocnt(deps, config=_configuracion())
    observado = _observar(conexion_admin, datos)
    extra_ok = (
        resultado.accion == "completada"
        and observado["intentos"] == 2
        and vlm.llamadas == 0
        and observado["extracciones"] == 1
        and observado["evaluaciones"] == 1
        and observado["candidatas"] == 1
        and [c["estado"] for c in observado["consultas"]] == ["fallida", "completada"]
        and observado["consultas"][0]["error_codigo"] == "lease_expirado"
        and observado["consultas_abiertas"] == 0
    )
    return observado, extra_ok


# --- reconstruibilidad ------------------------------------------------------


def _instante(valor: Any) -> str:
    return valor.isoformat() if hasattr(valor, "isoformat") else str(valor)


def verificar_reconstruibilidad(conexion_admin: Any, clasificacion_id: str) -> dict[str, Any]:
    """Recorre la candidata leyendo la base: ejecución → evaluación → hechos/soportes
    → fragmentos/fuente/fecha/hash → explicación, incertidumbres y omisiones.

    Devuelve identificadores, conteos y huellas; nunca el texto de los fragmentos ni
    valores de placa. Lanza `ErrorE2E` si algún eslabón falta.
    """
    with conexion_admin.cursor() as cur:
        cur.execute(
            "select id, codigo_infraccion, literal, confianza, razonamiento, esquema_valido, "
            "modelo_id, prompt_version, neurocnt_ejecucion_id, evaluacion_normativa_id, metodo "
            "from public.clasificaciones where id=%s",
            (clasificacion_id,),
        )
        fila = cur.fetchone()
        if fila is None:
            raise ErrorE2E("neurocnt_e2e_reconstruccion_incompleta")
        (clas_id, codigo, literal, confianza, razonamiento, esquema_valido, modelo_id,
         prompt_version, ejecucion_id, evaluacion_id, metodo) = fila

        cur.execute(
            "select modelo_id, prompt_version, schema_version, estado::text, respuesta_canonica "
            "from public.evaluaciones_normativas where id=%s",
            (evaluacion_id,),
        )
        evaluacion = cur.fetchone()
        if evaluacion is None:
            raise ErrorE2E("neurocnt_e2e_reconstruccion_incompleta")
        ev_modelo, ev_prompt, ev_schema, ev_estado, ev_respuesta = evaluacion
        if str(ev_modelo) != str(modelo_id) or str(ev_prompt) != str(prompt_version):
            raise ErrorE2E("neurocnt_e2e_reconstruccion_incompleta")

        cur.execute(
            "select estado::text from public.neurocnt_ejecuciones where id=%s",
            (ejecucion_id,),
        )
        ejecucion = cur.fetchone()
        if ejecucion is None:
            raise ErrorE2E("neurocnt_e2e_reconstruccion_incompleta")

        cur.execute(
            "select ch.hecho_id, hv.clave, hv.catalogo_version, hv.indeterminado, hv.confianza "
            "from public.clasificacion_hechos ch join public.hechos_visuales hv "
            "on hv.id = ch.hecho_id where ch.clasificacion_id=%s order by ch.hecho_id",
            (clasificacion_id,),
        )
        hechos = [
            {"hecho_id": str(h[0]), "clave": h[1], "catalogo_version": int(h[2]),
             "indeterminado": bool(h[3]), "confianza": float(h[4])}
            for h in cur.fetchall()
        ]
        if not hechos or not any(not hecho["indeterminado"] for hecho in hechos):
            raise ErrorE2E("neurocnt_e2e_reconstruccion_incompleta")

        cur.execute(
            "select he.hecho_id, he.evidencia_id, he.bbox_x, he.bbox_y, he.bbox_ancho, "
            "he.bbox_alto from public.hechos_evidencias he "
            "where he.hecho_id = any(%s::uuid[]) order by he.hecho_id, he.evidencia_id",
            ([hecho["hecho_id"] for hecho in hechos],),
        )
        soportes = [
            {"hecho_id": str(s[0]), "evidencia_id": str(s[1]),
             "bbox": [float(s[2]), float(s[3]), float(s[4]), float(s[5])]}
            for s in cur.fetchall()
        ]
        if not soportes:
            raise ErrorE2E("neurocnt_e2e_reconstruccion_incompleta")

        cur.execute(
            "select csn.consulta_id, csn.resultado_orden, cr.url_final, "
            "cr.referencia_detectada, cr.recuperado_en, cr.hash_fragmento "
            "from public.clasificacion_soportes_normativos csn "
            "join public.consulta_resultados cr on cr.consulta_id = csn.consulta_id "
            "and cr.orden = csn.resultado_orden where csn.clasificacion_id=%s "
            "order by csn.consulta_id, csn.resultado_orden",
            (clasificacion_id,),
        )
        fragmentos = [
            {"consulta_id": str(f[0]), "orden": int(f[1]), "url_final": str(f[2]),
             "referencia_detectada": f[3], "recuperado_en": _instante(f[4]),
             "hash_fragmento": str(f[5])}
            for f in cur.fetchall()
        ]
        if not fragmentos:
            raise ErrorE2E("neurocnt_e2e_reconstruccion_incompleta")

        cur.execute(
            "select f.dominio, f.url_base, f.referencia_oficial from public.consultas_normativas q "
            "join public.fuentes_normativas f on f.id = q.fuente_id where q.id=%s",
            (fragmentos[0]["consulta_id"],),
        )
        fuente = cur.fetchone()
        if fuente is None:
            raise ErrorE2E("neurocnt_e2e_reconstruccion_incompleta")

    respuesta = ev_respuesta or {}
    candidata = next(
        (c for c in (respuesta.get("candidatas") or [])
         if c.get("codigo") == codigo and c.get("literal") == literal),
        None,
    )
    if candidata is None:
        raise ErrorE2E("neurocnt_e2e_reconstruccion_incompleta")
    return {
        "clasificacion_id": str(clas_id),
        "ejecucion_id": str(ejecucion_id),
        "evaluacion_id": str(evaluacion_id),
        "modelo_id": str(modelo_id),
        "prompt_version": str(prompt_version),
        "schema_version": str(ev_schema),
        "estado_ejecucion": str(ejecucion[0]),
        "estado_evaluacion": str(ev_estado),
        "codigo": str(codigo),
        "literal": None if literal is None else str(literal),
        "confianza": float(confianza),
        "esquema_valido": bool(esquema_valido),
        "metodo": None if metodo is None else str(metodo),
        "hechos": hechos,
        "soportes": soportes,
        "fragmentos": fragmentos,
        "fuente": {"dominio": fuente[0], "url_base": fuente[1],
                   "referencia_oficial": fuente[2]},
        "explicacion_presente": bool(str(razonamiento).strip()),
        "incertidumbres": len(candidata.get("incertidumbres") or []),
        "omisiones": len(respuesta.get("omisiones") or []),
        "completa": True,
    }


# --- orquestación del arnés -------------------------------------------------


def _correr(env: Mapping[str, str] | None = None, *,
            conectar: Callable[[str], Any] | None = None) -> dict[str, Any]:
    entorno = _cargar_entorno(env)
    conectar = conectar or _conectar_admin
    conexion_admin = conectar(entorno.database_url)
    try:
        storage = SupabaseStorage(entorno.supabase_url, entorno.service_role_key)
        fabrica = _fabricante_conexiones(entorno.database_url)
        habilitar_rol_worker(conexion_admin)
        for escenario in ESCENARIOS:
            verificar_base_limpia(conexion_admin, datos_para(escenario))
        por_escenario: dict[str, dict[str, Any]] = {}
        candidatas: dict[str, list[str]] = {}
        for escenario in ORDEN_EJECUCION:
            datos = datos_para(escenario)
            preparar(conexion_admin, storage, datos)
            if escenario == "muerte":
                observado, extra_ok = _escenario_muerte(
                    entorno, fabrica, datos, conexion_admin)
            else:
                observado, extra_ok = _escenario_simple(
                    entorno, fabrica, escenario, datos, conexion_admin)
            por_escenario[escenario] = _fila_informe(escenario, observado, extra_ok)
            candidatas[escenario] = list(observado.get("candidatas_ids") or [])
        reconstruccion: list[dict[str, Any]] = []
        for escenario in ORDEN_INFORME:
            for clasificacion_id in candidatas.get(escenario, []):
                reconstruccion.append(
                    verificar_reconstruibilidad(conexion_admin, clasificacion_id))
        escenarios = [por_escenario[escenario] for escenario in ORDEN_INFORME]
        resumen = {
            "escenarios": len(escenarios),
            "conformes": sum(1 for e in escenarios if e["ok"]),
            "candidatas": len(reconstruccion),
            "local": True,
        }
        return {
            "ok": all(e["ok"] for e in escenarios)
            and all(r["completa"] for r in reconstruccion),
            "escenarios": escenarios,
            "reconstruccion": reconstruccion,
            "resumen": resumen,
        }
    finally:
        conexion_admin.close()


def main(argv: list[str] | None = None) -> int:
    del argv
    if os.environ.get("NEUROCNT_E2E", "0").strip() != "1":
        _imprimir({"ok": False, "resultado": "no_habilitada",
                   "codigo": "neurocnt_e2e_no_habilitada"})
        return 3
    try:
        informe = _correr()
    except ErrorE2E as exc:
        _imprimir({"ok": False, "resultado": "guarda", "codigo": exc.codigo})
        return 2
    except Exception:  # noqa: BLE001
        _imprimir({"ok": False, "resultado": "defecto_integracion",
                   "codigo": "neurocnt_e2e_integracion_invalida"})
        return 2
    _imprimir(informe)
    return 0 if informe["ok"] else 2


if __name__ == "__main__":
    sys.exit(main())
