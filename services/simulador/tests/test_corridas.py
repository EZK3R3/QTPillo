"""`corridas` con conexión falsa: solo funciones `*_simulado`, orden de fases, latido, dry-run y reintento."""

from __future__ import annotations

import json
import re

import httpx
import pytest
from dobles_simulador import (
    ANALISIS_ID,
    EVIDENCIA_IDS,
    NUMERO_EXPEDIENTE,
    REPORTE_ID,
    ConexionFalsa,
    modelo_id_de,
    respuestas_corrida,
)

from qtpillo_simulador import corridas
from qtpillo_simulador.configuracion import Configuracion
from qtpillo_simulador.derivadas import SHA256_JPEG
from qtpillo_simulador.esquemas import validar
from qtpillo_simulador.persistencia import ORDEN_FASES

ENTORNO = {
    "SUPABASE_URL": "https://tbfavkyhghnxzjtbtedt.supabase.co",
    "SUPABASE_ANON_KEY": "anon",
    "SUPABASE_SERVICE_ROLE_KEY": "service-role-secreto",
    "QTPILLO_SIMULADOR_DB_URL": "postgresql://qtpillo_simulador:secreto@127.0.0.1:5432/postgres",
    "QTPILLO_SIMULADOR_ID": "sim_test",
}
FUNCION_BASE_DE_LA_COLA = re.compile(
    r"public\.(tomar_analisis|latir_analisis|completar_analisis|reintentar_analisis|marcar_analisis_incompleto|cancelar_analisis)\s*\(")
FUNCION_SIMULADA = re.compile(r"public\.(tomar_analisis|latir_analisis|completar_analisis|reintentar_analisis|marcar_analisis_incompleto)_simulado\s*\(")
MARCADORES_FASE = {
    "analisis_etapas": "insert into public.analisis_etapas",
    "contexto": "insert into public.contexto_reporte",
    "derivadas": "insert into public.evidencias",
    "senales": "insert into antifraude.senales_antifraude",
    "scores_evidencia": "insert into antifraude.scores_evidencia",
    "scores": "insert into antifraude.scores\n",
    "clasificacion": "insert into public.clasificaciones",
    "cierre": "update public.analisis set pipeline_version",
}


def _config(**extra) -> Configuracion:
    return Configuracion.desde_entorno({**ENTORNO, **extra})


def _ejecutar(base: ConexionFalsa, *, derivadas=False, dry_run=False, cliente=None, escenario="revisar", max_corridas=1):
    salidas: list[str] = []
    codigo = corridas.ejecutar(_config(), max_corridas=max_corridas, escenario=escenario, semilla=7, derivadas=derivadas,
                               dry_run=dry_run, base=base, cliente_http=cliente, salida=salidas.append)
    return codigo, [json.loads(s) for s in salidas]


def _orden_de_fases(base: ConexionFalsa) -> list[str]:
    fases = []
    for s in base.sentencias:
        for fase, marcador in MARCADORES_FASE.items():
            if marcador in s["sql"] and (not fases or fases[-1] != fase):
                fases.append(fase)
    return fases


def test_corrida_completa_solo_funciones_simuladas_y_orden_de_fases(perfil_seed_fila, catalogo_filas):
    base = ConexionFalsa(respuestas_corrida(perfil_seed_fila, catalogo_filas, n_evidencias=2))
    codigo, registros = _ejecutar(base)
    assert codigo == 0
    assert registros == [{"analisis_id": ANALISIS_ID, "reporte_id": REPORTE_ID, "numero_expediente": NUMERO_EXPEDIENTE,
                          "estado": "completado", "banda": "revisar"}]
    todo = base.todo_el_sql()
    assert not FUNCION_BASE_DE_LA_COLA.search(todo), "el simulador nunca llama a las funciones base de la cola"
    assert FUNCION_SIMULADA.search(todo)
    assert "registrar_acceso_evidencia" not in todo and "service-role-secreto" not in todo
    assert base.sentencias[0]["sql"].startswith("select * from public.tomar_analisis_simulado")
    assert base.sentencias[0]["params"] == ("sim_test",)

    fases = _orden_de_fases(base)
    esperadas = [f for f in ORDEN_FASES if f != "derivadas"]
    assert fases == esperadas
    assert todo.count("select public.completar_analisis_simulado") == 1
    assert base.sentencias.index(base.sql_de("completar_analisis_simulado")[0]) > \
        base.sentencias.index(base.sql_de(MARCADORES_FASE["cierre"])[0])

    # cada fase corre en su propia transacción y la abre un latido
    por_tx: dict[int, list[str]] = {}
    for s in base.sentencias:
        por_tx.setdefault(s["tx"], []).append(s["sql"])
    for fase, marcador in MARCADORES_FASE.items():
        if fase == "derivadas":
            continue
        transacciones = {s["tx"] for s in base.sentencias if marcador in s["sql"]}
        assert len(transacciones) == 1, f"la fase {fase} debe ir en una sola transacción"
        tx = transacciones.pop()
        assert por_tx[tx][0].startswith("select public.latir_analisis_simulado"), f"la fase {fase} empieza con un latido"
        otras = {f for f, m in MARCADORES_FASE.items() if f != fase and any(m in q for q in por_tx[tx])}
        assert not otras, f"la transacción de {fase} no mezcla otras fases: {otras}"

    # señales: una fila por (evidencia, señal); scores por evidencia; un score con score_card.v3 válido
    senales = base.sql_de(MARCADORES_FASE["senales"])
    assert len(senales) == 2 * 17
    assert {s["params"][1] for s in senales} == set(EVIDENCIA_IDS[:2])
    assert len(base.sql_de(MARCADORES_FASE["scores_evidencia"])) == 2
    score = base.sql_de(MARCADORES_FASE["scores"])[0]["params"]
    assert score[0] == ANALISIS_ID and score[1] == REPORTE_ID and score[2] == perfil_seed_fila["perfil_id"]
    assert score[11] is None, "probabilidad_fraude null sin calibración"
    validar(json.loads(score[15]), "score_card.v3")
    assert (score[5], score[6]) == (40.0, 70.0)

    # clasificación VLM simulada y clasificacion_vigente_id del reporte
    clasificacion = base.sql_de(MARCADORES_FASE["clasificacion"])[0]["params"]
    assert clasificacion[2] == "vlm" and clasificacion[3] == "C.02" and clasificacion[5] == 0.5
    validar(json.loads(clasificacion[8]), "vlm_salida.v1")
    assert clasificacion[12] == modelo_id_de("vlm-claude-haiku-4-5") and clasificacion[13] == "simulador-v1"
    assert base.sql_de("update public.reportes set clasificacion_vigente_id")[0]["params"] == (
        "30000000-0000-4000-8000-0000000000f1", REPORTE_ID)
    assert base.sql_de(MARCADORES_FASE["cierre"])[0]["params"] == ("simulador-v1", ANALISIS_ID)
    # etapas: 16 filas con modelo_id solo donde el perfil lo declara
    etapas = base.sql_de(MARCADORES_FASE["analisis_etapas"])
    assert len(etapas) == 16
    modelos_por_etapa = {p["params"][1]: p["params"][6] for p in etapas}
    assert modelos_por_etapa["integridad"] is None
    assert modelos_por_etapa["ia_generada"] == modelo_id_de("detector-ia-siglip-dinov2")
    assert base.cerrada is False, "la conexión inyectada la cierra quien la abrió"


def test_dry_run_no_persiste_ni_completa_y_hace_rollback(perfil_seed_fila, catalogo_filas):
    base = ConexionFalsa(respuestas_corrida(perfil_seed_fila, catalogo_filas))
    codigo, registros = _ejecutar(base, dry_run=True)
    assert codigo == 0
    assert registros == [{"analisis_id": ANALISIS_ID, "reporte_id": REPORTE_ID, "numero_expediente": NUMERO_EXPEDIENTE,
                          "estado": "dry-run", "banda": "revisar"}]
    todo = base.todo_el_sql()
    assert "tomar_analisis_simulado" in todo
    assert "insert into" not in todo and "completar_analisis_simulado" not in todo
    assert base.commits == 0 and base.rollbacks >= 1


def test_cola_vacia_termina_con_0_sin_escribir(perfil_seed_fila, catalogo_filas):
    base = ConexionFalsa({"tomar_analisis_simulado": []})
    codigo, registros = _ejecutar(base, max_corridas=3)
    assert codigo == 0 and registros == []
    assert len(base.sql_de("tomar_analisis_simulado")) == 1


def test_error_de_trigger_reintenta_con_mensaje_saneado(perfil_seed_fila, catalogo_filas):
    fallo = RuntimeError("score_bruto_incoherente: score_bruto 55 no es la suma 54.9 "
                         "(postgresql://qtpillo_simulador:secreto@127.0.0.1/postgres) correo@ejemplo.com")
    base = ConexionFalsa(respuestas_corrida(perfil_seed_fila, catalogo_filas, estado_final="pendiente"),
                         fallar_en={"insert into antifraude.scores\n": fallo})
    codigo, registros = _ejecutar(base)
    assert codigo == 0
    assert registros[0]["estado"] == "pendiente" and registros[0]["banda"] == "revisar"
    assert registros[0]["numero_expediente"] == NUMERO_EXPEDIENTE, "el numero existe desde la creacion, tambien al reintentar"
    reintentos = base.sql_de("reintentar_analisis_simulado")
    assert len(reintentos) == 1
    analisis_id, codigo_error, mensaje = reintentos[0]["params"]
    assert (analisis_id, codigo_error) == (ANALISIS_ID, "simulador_error")
    assert "score_bruto_incoherente" in mensaje
    assert "secreto" not in mensaje and "correo@ejemplo.com" not in mensaje and "postgresql://" not in mensaje
    assert not base.sql_de("completar_analisis_simulado")
    assert not base.sql_de("insert into public.clasificaciones"), "tras el fallo no se sigue escribiendo"
    assert not FUNCION_BASE_DE_LA_COLA.search(base.todo_el_sql())


def test_corrida_incompleta_usa_marcar_incompleto_simulado(perfil_seed_fila, catalogo_filas, monkeypatch):
    from qtpillo_pixelguard.contratos import ErrorCorrida, OutcomeCorrida

    monkeypatch.setattr(corridas, "componer", lambda *a, **k: OutcomeCorrida.incompleta(
        ErrorCorrida(codigo="corrida_incompleta", mensaje="señal bloqueante ia_generada_prob fallida")))
    base = ConexionFalsa(respuestas_corrida(perfil_seed_fila, catalogo_filas, estado_final="incompleto"))
    codigo, registros = _ejecutar(base)
    assert codigo == 0 and registros[0]["estado"] == "incompleto" and registros[0]["banda"] is None
    marcas = base.sql_de("marcar_analisis_incompleto_simulado")
    assert len(marcas) == 1 and marcas[0]["params"][1] == "simulador_incompleto"
    assert not base.sql_de("insert into") and not base.sql_de("completar_analisis_simulado")


def test_derivadas_service_role_solo_en_storage_y_rutas_por_id(perfil_seed_fila, catalogo_filas):
    peticiones: list[httpx.Request] = []

    def storage(request: httpx.Request) -> httpx.Response:
        peticiones.append(request)
        assert request.url.host == "tbfavkyhghnxzjtbtedt.supabase.co"
        assert request.headers["Authorization"] == "Bearer service-role-secreto"
        assert request.headers["x-upsert"] == "false" and request.headers["Content-Type"] == "image/jpeg"
        if request.url.path.endswith(f"{EVIDENCIA_IDS[1]}_miniatura.jpg"):
            return httpx.Response(409, json={"statusCode": "409", "error": "Duplicate", "message": "The resource already exists"})
        return httpx.Response(200, json={"Key": request.url.path})

    base = ConexionFalsa(respuestas_corrida(perfil_seed_fila, catalogo_filas, n_evidencias=2))
    with httpx.Client(transport=httpx.MockTransport(storage)) as cliente:
        codigo, registros = _ejecutar(base, derivadas=True, cliente=cliente)
    assert codigo == 0 and registros[0]["estado"] == "completado"
    rutas = sorted(p.url.path for p in peticiones)
    assert rutas == sorted(
        f"/storage/v1/object/evidencias-derivadas/{ev}/{ev}/{ev}_{tipo}.jpg"
        for ev in EVIDENCIA_IDS[:2] for tipo in ("redactada", "miniatura"))
    filas = base.sql_de("insert into public.evidencias")
    assert len(filas) == 4
    for fila in filas:
        params = fila["params"]
        assert params[0] == REPORTE_ID and params[1] in ("redactada", "miniatura")
        assert params[3].count("/") == 2 and all(seg.startswith("30000000-0000-4000-8000-0000000000e") for seg in params[3].split("/")[:2])
        assert params[8] == SHA256_JPEG and params[10] == modelo_id_de("redaccion-egoblur-gen2") and params[11] == "[]"
        assert "service-role-secreto" not in json.dumps(params)
    assert "service-role-secreto" not in base.todo_el_sql()
    assert _orden_de_fases(base) == list(ORDEN_FASES)
    # Storage se sube antes de la primera fase persistida
    primera_insercion = base.sentencias.index(base.sql_de("insert into")[0])
    assert all(s["sql"].startswith("select") for s in base.sentencias[:primera_insercion])


def test_storage_caido_reintenta_sin_persistir(perfil_seed_fila, catalogo_filas):
    def storage(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(503, json={"message": "unavailable"})

    base = ConexionFalsa(respuestas_corrida(perfil_seed_fila, catalogo_filas, estado_final="pendiente"))
    with httpx.Client(transport=httpx.MockTransport(storage)) as cliente:
        codigo, registros = _ejecutar(base, derivadas=True, cliente=cliente)
    assert codigo == 0 and registros[0]["estado"] == "pendiente"
    assert base.sql_de("reintentar_analisis_simulado")[0]["params"][1] == "simulador_error"
    assert not base.sql_de("insert into")


def test_reintento_de_la_misma_corrida_es_idempotente(perfil_seed_fila, catalogo_filas):
    base = ConexionFalsa(respuestas_corrida(perfil_seed_fila, catalogo_filas, intento=2))
    codigo, _ = _ejecutar(base)
    assert codigo == 0
    inserciones = base.sql_de("insert into")
    assert inserciones and all("on conflict" in s["sql"] or "insert into public.clasificaciones" in s["sql"] for s in inserciones)
    assert base.sql_de("select id from public.clasificaciones"), "la clasificación VLM reutiliza la fila existente si la hay"


@pytest.mark.parametrize("escenario", ["aceptar", "descartar"])
def test_banda_reportada_sigue_al_escenario(perfil_seed_fila, catalogo_filas, escenario):
    base = ConexionFalsa(respuestas_corrida(perfil_seed_fila, catalogo_filas))
    _, registros = _ejecutar(base, escenario=escenario)
    assert registros[0]["banda"] == escenario
