"""Integración real de la operación NeuroCNT (opt-in).

Requiere una base de prueba desechable en `QTPILLO_TEST_PG_URL` con las
migraciones aplicadas. Cubre dos frentes contra PostgreSQL real:

1. Dos ejecutores y muerte de proceso: A reclama el trabajo, confirma la
   extracción visual y muere con SIGKILL mientras la consulta está registrada y
   abierta; el test vence el lease de forma controlada y B recupera, reutiliza
   las fases confirmadas y completa.
2. Cierre de consulta con fragmentos: `cerrar_consulta` contra la base real
   devuelve la huella que calcula PostgreSQL (`consulta_resultados.hash_fragmento`
   es columna generada) y rechaza una huella local inconsistente sin persistir
   el fragmento. Es la prueba real que faltaba cuando el INSERT enviaba la
   columna generada (Engram #6457, invalidación #6458).

Sin la URL, la suite se omite por completo.

Las filas NeuroCNT son append-only por diseño (los triggers prohíben DELETE), de
modo que la limpieza usa `session_replication_role = replica` sobre la base de
prueba y es best-effort: nunca se ejecuta contra una base compartida.
"""

from __future__ import annotations

import hashlib
import json
import multiprocessing
import os
import signal
from datetime import datetime, timezone
from types import SimpleNamespace
from typing import Any

import pytest

pytestmark = pytest.mark.integracion

ANALISIS = "91000000-0000-4000-8000-000000000030"
REPORTE = "91000000-0000-4000-8000-000000000010"
EVIDENCIA = "91000000-0000-4000-8000-000000000021"
EVIDENCIA_ORIGINAL = "91000000-0000-4000-8000-000000000020"
AUTOR = "91000000-0000-4000-8000-00000000000a"
ADMIN = "91000000-0000-4000-8000-00000000000b"
FUENTE = "91000000-0000-4000-8000-000000000050"
FUENTE_DOMINIO = "normativa91.example.test"
FUENTE_URL = f"https://{FUENTE_DOMINIO}/ley"
CLAVE_EJECUCION = "t91-ejecucion"
FRAGMENTO = "El articulo C.24 exige el uso del casco protector."
PROMPT_VLM = "neurocnt-percepcion.v2"
PROMPT_EVALUADOR = "neurocnt-evaluacion.v1"


def _database_url() -> str:
    url = os.environ.get("QTPILLO_TEST_PG_URL")
    if not url:
        pytest.skip("QTPILLO_TEST_PG_URL requerido para la ejecución de dos ejecutores")
    return url


def _conectar(url: str) -> Any:
    import psycopg

    return psycopg.connect(url)


def _ahora_utc() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _hechos_vlm(evidencia_id: str) -> dict[str, Any]:
    soporte = {"evidencia_id": evidencia_id, "bbox": [0.1, 0.1, 0.2, 0.2],
               "descripcion": "region observada"}
    return {
        "schema_version": "neurocnt_hechos_visuales.v1",
        "hechos": [
            {"clave": "conductor.casco", "catalogo_version": 1, "valor": "ausente",
             "indeterminado": False, "confianza": 0.9, "soportes": [dict(soporte)]},
            {"clave": "vehiculo.tipo", "catalogo_version": 1, "valor": "motocicleta",
             "indeterminado": False, "confianza": 0.8, "soportes": [dict(soporte)]},
            {"clave": "vehiculo.posicion", "catalogo_version": 1, "valor": "calzada",
             "indeterminado": False, "confianza": 0.8, "soportes": [dict(soporte)]},
            {"clave": "calzada.bloqueada", "catalogo_version": 1, "valor": False,
             "indeterminado": False, "confianza": 0.7, "soportes": [dict(soporte)]},
        ],
    }


class _VLMFalso:
    def __init__(self) -> None:
        self.configuracion = SimpleNamespace(habilitado=True)
        self.llamadas = 0

    def observar(self, solicitud: dict[str, Any]) -> dict[str, Any]:
        self.llamadas += 1
        return _hechos_vlm(str(solicitud["evidencias"][0]["evidencia_id"]))


class _ConsultaQueMuere:
    """Registra la consulta (red fuera) y mata el proceso a mitad de fase."""

    def __init__(self, database_url: str, token: str) -> None:
        from qtpillo_worker.adaptadores.fuentes.consulta_normativa_repositorio import (
            RepositorioConsultasPostgres,
        )

        self._repositorio = RepositorioConsultasPostgres(
            database_url, token=token, entorno="desarrollo")

    def consultar(self, solicitud: dict[str, Any]) -> dict[str, Any]:
        self._repositorio.abrir_consulta(
            ejecucion_id=str(solicitud["ejecucion_id"]),
            fuente_id=str(solicitud["fuente_id"]),
            entrada_canonica=dict(solicitud),
            terminos_busqueda="casco",
            url_solicitada=FUENTE_URL,
            proveedor_version="consulta-normativa-web.v1+prueba",
        )
        os.kill(os.getpid(), signal.SIGKILL)
        raise AssertionError("inalcanzable")


class _ConsultaBuena:
    """Abre, fragmenta y cierra la consulta contra la base de prueba."""

    def __init__(self, database_url: str, token: str) -> None:
        from qtpillo_worker.adaptadores.fuentes.consulta_normativa_repositorio import (
            FragmentoConsulta,
            RepositorioConsultasPostgres,
        )

        self._fragmento = FragmentoConsulta
        self._repositorio = RepositorioConsultasPostgres(
            database_url, token=token, entorno="desarrollo")

    def consultar(self, solicitud: dict[str, Any]) -> dict[str, Any]:
        consulta_id = self._repositorio.abrir_consulta(
            ejecucion_id=str(solicitud["ejecucion_id"]),
            fuente_id=str(solicitud["fuente_id"]),
            entrada_canonica=dict(solicitud),
            terminos_busqueda="casco",
            url_solicitada=FUENTE_URL,
            proveedor_version="consulta-normativa-web.v1+prueba",
        )
        recuperado = _ahora_utc()
        fragmento = self._fragmento(
            orden=1, url_final=f"{FUENTE_URL}/casco", titulo="Norma de prueba",
            referencia_detectada="Ley 769/2002", fragmento_snapshot=FRAGMENTO,
            hash_fragmento=hashlib.sha256(FRAGMENTO.encode("utf-8")).hexdigest(),
            recuperado_en=recuperado, puntaje_recuperacion=0.9,
        )
        self._repositorio.cerrar_consulta(
            consulta_id, estado="completada", error_codigo=None, fragmentos=(fragmento,))
        return {
            "schema_version": "neurocnt_resultado_consulta_normativa.v1",
            "consultas": [{
                "consulta_id": consulta_id, "fuente_id": str(solicitud["fuente_id"]),
                "estado": "completada",
                "resultados": [{
                    "orden": fragmento.orden, "url_final": fragmento.url_final,
                    "titulo": fragmento.titulo,
                    "referencia_detectada": fragmento.referencia_detectada,
                    "fragmento_snapshot": fragmento.fragmento_snapshot,
                    "hash_fragmento": fragmento.hash_fragmento,
                    "recuperado_en": fragmento.recuperado_en,
                    "puntaje_recuperacion": fragmento.puntaje_recuperacion,
                }],
            }],
        }


class _EvaluadorFalso:
    def __init__(self) -> None:
        self.configuracion = SimpleNamespace(habilitado=True)
        self.llamadas = 0

    def evaluar(self, solicitud: dict[str, Any]) -> dict[str, Any]:
        self.llamadas += 1
        hechos = list((solicitud.get("caso") or {}).get("hechos") or [])
        consultas = list(solicitud.get("consultas") or [])
        determinados = [hecho for hecho in hechos if not hecho.get("indeterminado")]
        soportes = [
            {"consulta_id": consulta["consulta_id"], "resultado_orden": resultado["orden"]}
            for consulta in consultas for resultado in (consulta.get("resultados") or [])
        ]
        assert determinados and soportes, "la entrega debe llegar completa"
        return {
            "schema_version": "neurocnt_resultado_normativo.v1",
            "estado": "con_candidatas",
            "candidatas": [{
                "codigo": "C.24", "literal": "e", "confianza": 0.8,
                "hechos_ids": [determinados[0]["hecho_id"]],
                "soportes_normativos": [soportes[0]],
                "explicacion": "La conducta observada coincide con la fuente citada.",
                "incertidumbres": [],
            }],
            "omisiones": [],
        }


def _dependencias(database_url: str, vlm: Any, evaluador: Any) -> dict[str, Any]:
    from qtpillo_worker.adaptadores.persistencia.neurocnt import RepositorioNeuroCNTPostgres
    from qtpillo_worker.orquestacion.neurocnt import construir_dependencias_neurocnt

    repositorio = RepositorioNeuroCNTPostgres(database_url, entorno="desarrollo")
    return construir_dependencias_neurocnt(
        repositorio=repositorio, vlm=vlm, evaluador=evaluador,
        consulta_proveedor=lambda token: _ConsultaBuena(database_url, token),
        worker_id="t91-b", intervalo_latido_s=0,
    )


def _proceso_a(database_url: str) -> None:  # pragma: no cover - proceso hijo
    """Reclama, confirma la extracción y muere a mitad de la consulta."""
    from qtpillo_worker.adaptadores.persistencia.neurocnt import RepositorioNeuroCNTPostgres
    from qtpillo_worker.config import ConfiguracionNeuroCNT
    from qtpillo_worker.orquestacion.neurocnt import (
        construir_dependencias_neurocnt,
        procesar_ejecucion_neurocnt,
    )

    repositorio = RepositorioNeuroCNTPostgres(database_url, entorno="desarrollo")
    deps = construir_dependencias_neurocnt(
        repositorio=repositorio, vlm=_VLMFalso(), evaluador=_EvaluadorFalso(),
        consulta_proveedor=lambda token: _ConsultaQueMuere(database_url, token),
        worker_id="t91-a", intervalo_latido_s=0,
    )
    procesar_ejecucion_neurocnt(
        deps,
        config=ConfiguracionNeuroCNT(
            habilitado_consulta=True, incluir_simuladas=True, max_intentos=3),
    )


def _preparar_fixture(url: str) -> None:
    with _conectar(url) as conexion, conexion.cursor() as cur:
        cur.execute("select id from public.modelos_ia where clave = 'neurocnt-vlm-innti-dev'")
        if cur.fetchone() is None:
            pytest.skip("la identidad neurocnt-vlm-innti-dev no está sembrada en la base de prueba")
        cur.execute(
            "select id from public.modelos_ia where clave = 'neurocnt-evaluador-innti-dev'")
        fila = cur.fetchone()
        if fila is None:
            pytest.skip("la identidad neurocnt-evaluador-innti-dev no está sembrada")
        cur.execute(
            "select id from public.modelos_ia where clave = 'redaccion-egoblur-gen2'")
        fila = cur.fetchone()
        if fila is None:
            pytest.skip("la identidad de redacción no está sembrada en la base de prueba")
        modelo_redaccion = str(fila[0])
        cur.execute(
            "insert into auth.users(instance_id,id,aud,role,email,created_at,updated_at) "
            "values('00000000-0000-0000-0000-000000000000',%s,'authenticated',"
            "'authenticated','autor@t91.test',now(),now()) on conflict (id) do nothing",
            (AUTOR,))
        cur.execute(
            "insert into auth.users(instance_id,id,aud,role,email,created_at,updated_at) "
            "values('00000000-0000-0000-0000-000000000000',%s,'authenticated',"
            "'authenticated','admin@t91.test',now(),now()) on conflict (id) do nothing",
            (ADMIN,))
        cur.execute("update public.perfiles set rol='administrador' where id=%s", (ADMIN,))
        cur.execute(
            "insert into public.reportes(id,autor_id,ubicacion,aviso_legal_id,consentimiento_hash) "
            "select %s,%s,extensions.st_setsrid(extensions.st_makepoint(-75.58,6.24),4326)"
            "::extensions.geography,id,sha256 from public.avisos_legales "
            "where vigente_hasta is null limit 1",
            (REPORTE, AUTOR))
        cur.execute(
            "insert into public.evidencias(id,reporte_id,tipo,orden,bucket,ruta_storage,mime,"
            "tamano_bytes,sha256_servidor,derivada_de,modelo_id,ancho_px,alto_px,"
            "integridad_verificada_en) values(%s,%s,'original',1,'evidencias-originales',%s,"
            "'image/jpeg',500,%s,null,null,100,100,now())",
            (EVIDENCIA_ORIGINAL, REPORTE, f"{AUTOR}/{REPORTE}/{EVIDENCIA_ORIGINAL}.jpg",
             "1" * 64))
        cur.execute(
            "insert into public.evidencias(id,reporte_id,tipo,orden,bucket,ruta_storage,mime,"
            "tamano_bytes,sha256_servidor,derivada_de,modelo_id,regiones_redactadas,ancho_px,"
            "alto_px,integridad_verificada_en) values(%s,%s,'redactada',1,"
            "'evidencias-derivadas',%s,'image/jpeg',500,%s,%s,%s,'[]'::jsonb,100,100,now())",
            (EVIDENCIA, REPORTE, f"{AUTOR}/{REPORTE}/{EVIDENCIA}_redactada.jpg", "2" * 64,
             EVIDENCIA_ORIGINAL, modelo_redaccion))
        cur.execute("insert into public.analisis(id,reporte_id) values(%s,%s)",
                    (ANALISIS, REPORTE))
        cur.execute(
            "update public.analisis a set estado='en_proceso', pipeline_version=("
            "select c.valor->>'version' from antifraude.perfiles_ejecucion p "
            "join public.configuraciones c on c.id=p.configuracion_pipeline_id "
            "where p.id=a.perfil_ejecucion_id) where a.id=%s", (ANALISIS,))
        cur.execute(
            "insert into public.fuentes_normativas(id,tipo,titulo,dominio,url_base,"
            "referencia_oficial,activa,verificada,simulada) "
            "values(%s,'ley','Fuente simulada de prueba 91',%s,%s,'Solo prueba',"
            "true,true,true)",
            (FUENTE, FUENTE_DOMINIO, FUENTE_URL))
        # Habilitación del corpus por la vía humana auditada (nunca UPDATE directo).
        # Idempotente: si C.24/e ya está habilitado (base de prueba reutilizada),
        # la publicación no se repite porque no habría cambio efectivo.
        cur.execute(
            "select i.verificado and l.verificado from public.infracciones i "
            "join public.infraccion_literales l on l.codigo_infraccion = i.codigo "
            "and l.literal = 'e' where i.codigo = 'C.24'")
        fila = cur.fetchone()
        if fila is not None and not fila[0]:
            cur.execute(
                "select set_config('request.jwt.claims', %s, true)",
                (json.dumps({"sub": ADMIN, "role": "authenticated"}),))
            cur.execute("""
            select public.publicar_corpus_cnt(jsonb_build_array(
              jsonb_build_object('op','actualizar','objeto','infraccion','codigo','C.24',
                'esperado',(select jsonb_build_object('descripcion',descripcion,
                  'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado)
                  from public.infracciones where codigo='C.24'),
                'nuevo',(select jsonb_build_object('descripcion',descripcion,
                  'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',true)
                  from public.infracciones where codigo='C.24')),
              jsonb_build_object('op','actualizar','objeto','literal','codigo_infraccion','C.24',
                'literal','e',
                'esperado',(select jsonb_build_object('descripcion',descripcion,
                  'fuente_normativa',fuente_normativa,'vigente',vigente,'verificado',verificado)
                  from public.infraccion_literales where codigo_infraccion='C.24' and literal='e'),
                'nuevo',(select jsonb_build_object('descripcion',descripcion,
                  'fuente_normativa',fuente_normativa,'vigente',true,'verificado',true)
                  from public.infraccion_literales where codigo_infraccion='C.24' and literal='e'))
            ))
            """)
            cur.execute("select set_config('request.jwt.claims', '', true)")
        cur.execute(
            "select public.registrar_neurocnt(%s::uuid,%s::uuid,(select pipeline_version from "
            "public.analisis where id=%s::uuid),%s::text,1::smallint,3::smallint)",
            (ANALISIS, REPORTE, ANALISIS, CLAVE_EJECUCION))


def _reclamar_ejecucion(url: str, worker_id: str) -> tuple[str, str]:
    """Reclama el trabajo del fixture y devuelve `(ejecucion_id, token)`."""
    with _conectar(url) as conexion, conexion.cursor() as cur:
        cur.execute(
            "select id from public.neurocnt_ejecuciones where idempotency_key=%s",
            (CLAVE_EJECUCION,))
        esperado = str(cur.fetchone()[0])
        cur.execute(
            "select id::text, token::text from public.tomar_neurocnt(%s)", (worker_id,))
        fila = cur.fetchone()
    assert fila is not None, "el fixture debe dejar una ejecución pendiente"
    ejecucion_id, token = str(fila[0]), str(fila[1])
    assert ejecucion_id == esperado, "la base de prueba tiene ejecuciones ajenas sin limpiar"
    return ejecucion_id, token


def _entrada_consulta(ejecucion_id: str, fuente_id: str) -> dict[str, Any]:
    """Solicitud mínima válida para el CHECK `neurocnt_consulta_entrada_esquema`."""
    return {
        "schema_version": "neurocnt_solicitud_consulta_normativa.v1",
        "ejecucion_id": ejecucion_id,
        "fuente_id": fuente_id,
        "hechos": [],
        "jurisdiccion": None,
        "fecha": None,
        "codigos_habilitados": ["C.24"],
    }


def _limpiar(url: str) -> None:
    """Best-effort sobre la base de prueba; los triggers protegen la historia."""
    try:
        with _conectar(url) as conexion, conexion.cursor() as cur:
            cur.execute("set session_replication_role = replica")
            cur.execute(
                "delete from public.clasificaciones where reporte_id=%s", (REPORTE,))
            cur.execute(
                "delete from public.evaluaciones_normativas where ejecucion_id in "
                "(select id from public.neurocnt_ejecuciones where reporte_id=%s)", (REPORTE,))
            cur.execute(
                "delete from public.consultas_normativas where ejecucion_id in "
                "(select id from public.neurocnt_ejecuciones where reporte_id=%s)", (REPORTE,))
            cur.execute(
                "delete from public.extracciones_visuales where ejecucion_id in "
                "(select id from public.neurocnt_ejecuciones where reporte_id=%s)", (REPORTE,))
            cur.execute(
                "delete from public.neurocnt_ejecuciones where reporte_id=%s", (REPORTE,))
            cur.execute(
                "delete from public.custodia_eventos where reporte_id=%s", (REPORTE,))
            cur.execute("delete from public.analisis where reporte_id=%s", (REPORTE,))
            cur.execute("delete from public.evidencias where reporte_id=%s", (REPORTE,))
            cur.execute("delete from public.reportes where id=%s", (REPORTE,))
            cur.execute("delete from public.fuentes_normativas where id=%s", (FUENTE,))
            # Restitución del seed del corpus tocado por la habilitación de prueba.
            cur.execute(
                "update public.infracciones set verificado=false, verificado_por=null, "
                "verificado_en=null, verificacion_huella=null where codigo='C.24'")
            cur.execute(
                "update public.infraccion_literales set verificado=false, vigente=true, "
                "verificado_por=null, verificado_en=null, verificacion_huella=null "
                "where codigo_infraccion='C.24' and literal='e'")
            cur.execute("delete from public.perfiles where id in (%s,%s)", (AUTOR, ADMIN))
            cur.execute("delete from auth.users where id in (%s,%s)", (AUTOR, ADMIN))
            cur.execute("set session_replication_role = default")
    except Exception:  # noqa: BLE001 - base de prueba desechable
        pass


def test_dos_ejecutores_con_muerte_de_proceso() -> None:
    from qtpillo_worker.config import ConfiguracionNeuroCNT
    from qtpillo_worker.orquestacion.neurocnt import procesar_ejecucion_neurocnt

    url = _database_url()
    _limpiar(url)
    _preparar_fixture(url)
    try:
        with _conectar(url) as conexion, conexion.cursor() as cur:
            cur.execute(
                "select id from public.neurocnt_ejecuciones where idempotency_key=%s",
                (CLAVE_EJECUCION,))
            ejecucion_id = str(cur.fetchone()[0])

        proceso = multiprocessing.Process(target=_proceso_a, args=(url,))
        proceso.start()
        proceso.join(timeout=120)
        assert proceso.exitcode == -signal.SIGKILL, "A debe morir por SIGKILL"

        with _conectar(url) as conexion, conexion.cursor() as cur:
            cur.execute(
                "select count(*) from public.consultas_normativas where ejecucion_id=%s "
                "and estado='en_proceso'", (ejecucion_id,))
            assert cur.fetchone()[0] == 1, "la consulta de A quedó registrada y abierta"
            cur.execute(
                "select count(*) from public.extracciones_visuales where ejecucion_id=%s "
                "and estado='valida'", (ejecucion_id,))
            assert cur.fetchone()[0] == 1, "la extracción de A quedó confirmada"
            # Vencimiento controlado del lease, como la prueba pgTAP 62.
            cur.execute(
                "update public.neurocnt_ejecuciones set latido_en=clock_timestamp()"
                "-interval '20 minutes' where id=%s", (ejecucion_id,))

        vlm = _VLMFalso()
        evaluador = _EvaluadorFalso()
        deps = _dependencias(url, vlm, evaluador)
        resultado = procesar_ejecucion_neurocnt(
            deps,
            config=ConfiguracionNeuroCNT(
                habilitado_consulta=True, incluir_simuladas=True, max_intentos=3),
        )
        assert resultado.accion == "completada_con_omisiones", (
            f"resultado inesperado: {resultado!r}")
        assert resultado.intentos == 2
        assert vlm.llamadas == 0, "la extracción válida se reutiliza sin repetir"
        assert evaluador.llamadas == 1

        with _conectar(url) as conexion, conexion.cursor() as cur:
            cur.execute(
                "select estado::text, error_codigo from public.consultas_normativas "
                "where ejecucion_id=%s order by creado_en, id", (ejecucion_id,))
            filas = cur.fetchall()
            assert [fila[0] for fila in filas] == ["fallida", "completada"]
            assert filas[0][1] == "lease_expirado"
            cur.execute(
                "select count(*) from public.extracciones_visuales where ejecucion_id=%s",
                (ejecucion_id,))
            assert cur.fetchone()[0] == 1, "ninguna fase confirmada se reescribe"
            cur.execute(
                "select count(*) from (select paso_clave, intento, count(*) c from "
                "public.consultas_normativas where ejecucion_id=%s group by 1,2) d "
                "where d.c > 1", (ejecucion_id,))
            assert cur.fetchone()[0] == 0, "una fila por (ejecucion, paso, intento)"
            cur.execute(
                "select estado::text, resultado_canonico->'clasificaciones_ids', "
                "capacidades_omitidas from public.neurocnt_ejecuciones where id=%s",
                (ejecucion_id,))
            estado, ids, omitidas = cur.fetchone()
            assert estado == "completada_con_omisiones"
            assert omitidas == [
                {"capacidad": "restriccion_por_placa", "motivo": "sin_vehiculo"}], (
                "el fixture no tiene fila de vehículo: omisión de proceso legítima")
            assert ids and len(ids) == 1
            cur.execute(
                "select count(*) from public.clasificaciones where id=%s::uuid and "
                "fuente='neurocnt' and metodo='llm_fundamentado'", (ids[0],))
            assert cur.fetchone()[0] == 1
    finally:
        _limpiar(url)


def test_cierre_consulta_con_fragmentos_usa_la_huella_de_la_base() -> None:
    """Cerrar con fragmentos contra la base real: la huella la calcula PostgreSQL.

    El INSERT no envía `hash_fragmento` (columna generada); el adaptador relee el
    valor de la base y lo contrasta con el local. Si el INSERT volviera a enviar
    la columna, PostgreSQL abortaría con `GeneratedAlways` y este test fallaría
    (Engram #6457, invalidación #6458).
    """
    from qtpillo_worker.adaptadores.fuentes.consulta_normativa_repositorio import (
        FragmentoConsulta,
        RepositorioConsultasPostgres,
    )

    url = _database_url()
    _limpiar(url)
    _preparar_fixture(url)
    try:
        ejecucion_id, token = _reclamar_ejecucion(url, "t91-consulta")
        repositorio = RepositorioConsultasPostgres(url, token=token, entorno="desarrollo")
        consulta_id = repositorio.abrir_consulta(
            ejecucion_id=ejecucion_id,
            fuente_id=FUENTE,
            entrada_canonica=_entrada_consulta(ejecucion_id, FUENTE),
            terminos_busqueda="casco",
            url_solicitada=FUENTE_URL,
            proveedor_version="consulta-normativa-web.v1+prueba",
        )
        huella_esperada = hashlib.sha256(FRAGMENTO.encode("utf-8")).hexdigest()
        fragmento = FragmentoConsulta(
            orden=1, url_final=f"{FUENTE_URL}/casco", titulo="Norma de prueba",
            referencia_detectada="Ley 769/2002", fragmento_snapshot=FRAGMENTO,
            hash_fragmento=huella_esperada, recuperado_en=_ahora_utc(),
            puntaje_recuperacion=0.9,
        )
        devueltas = repositorio.cerrar_consulta(
            consulta_id, estado="completada", error_codigo=None, fragmentos=(fragmento,))
        assert devueltas == (huella_esperada,), (
            "la huella devuelta debe ser la calculada por la base")
        with _conectar(url) as conexion, conexion.cursor() as cur:
            cur.execute(
                "select estado::text, error_codigo from public.consultas_normativas "
                "where id=%s::uuid", (consulta_id,))
            assert cur.fetchone() == ("completada", None)
            cur.execute(
                "select hash_fragmento from public.consulta_resultados "
                "where consulta_id=%s::uuid order by orden", (consulta_id,))
            assert cur.fetchone()[0] == huella_esperada, (
                "la columna generada debe contener el sha256 del fragmento")
    finally:
        _limpiar(url)


def test_cierre_consulta_con_huella_inconsistente_se_rechaza() -> None:
    """Una huella local distinta de la de la base aborta el cierre completo."""
    from qtpillo_worker.adaptadores.fuentes.consulta_normativa_repositorio import (
        FragmentoConsulta,
        HuellaInconsistente,
        RepositorioConsultasPostgres,
    )

    url = _database_url()
    _limpiar(url)
    _preparar_fixture(url)
    try:
        ejecucion_id, token = _reclamar_ejecucion(url, "t91-consulta-b")
        repositorio = RepositorioConsultasPostgres(url, token=token, entorno="desarrollo")
        consulta_id = repositorio.abrir_consulta(
            ejecucion_id=ejecucion_id,
            fuente_id=FUENTE,
            entrada_canonica=_entrada_consulta(ejecucion_id, FUENTE),
            terminos_busqueda="casco",
            url_solicitada=FUENTE_URL,
            proveedor_version="consulta-normativa-web.v1+prueba",
        )
        fragmento = FragmentoConsulta(
            orden=1, url_final=f"{FUENTE_URL}/casco", titulo="Norma de prueba",
            referencia_detectada="Ley 769/2002", fragmento_snapshot=FRAGMENTO,
            hash_fragmento="0" * 64, recuperado_en=_ahora_utc(),
            puntaje_recuperacion=0.9,
        )
        with pytest.raises(HuellaInconsistente):
            repositorio.cerrar_consulta(
                consulta_id, estado="completada", error_codigo=None, fragmentos=(fragmento,))
        with _conectar(url) as conexion, conexion.cursor() as cur:
            cur.execute(
                "select estado::text, error_codigo from public.consultas_normativas "
                "where id=%s::uuid", (consulta_id,))
            assert cur.fetchone() == ("fallida", "huella_inconsistente")
            cur.execute(
                "select count(*) from public.consulta_resultados "
                "where consulta_id=%s::uuid", (consulta_id,))
            assert cur.fetchone()[0] == 0, "el cierre inconsistente se revierte completo"
    finally:
        _limpiar(url)


def test_sin_base_de_prueba_se_omite(monkeypatch: pytest.MonkeyPatch) -> None:
    """Sin URL la suite entera se omite con un skip explícito, sin fallo ni red."""
    monkeypatch.delenv("QTPILLO_TEST_PG_URL", raising=False)
    with pytest.raises(pytest.skip.Exception):
        _database_url()
