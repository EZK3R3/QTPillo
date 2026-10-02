"""Suites de la operación durable NeuroCNT: configuración, repositorio, fases y hook.

Sin red, sin base y sin credenciales: configuración fail-closed, repositorio
Postgres con cursor/conexión falsos, repositorio en memoria, operación con
dobles de los tres proveedores y hook de la corrida PixelGuard.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

import pytest

from qtpillo_worker.adaptadores.persistencia.neurocnt import (
    PosesionPerdida,
    RepositorioNeuroCNTMemoria,
    RepositorioNeuroCNTPostgres,
)
from qtpillo_worker.config import (
    ConfiguracionInvalida,
    ConfiguracionNeuroCNT,
    cargar_configuracion_neurocnt,
)
from qtpillo_worker.errores import ErrorClasificado
from qtpillo_worker.orquestacion.analisis import procesar_corrida
from qtpillo_worker.orquestacion.neurocnt import (
    CLAVE_IDEMPOTENCIA,
    MENSAJES_OPERACION,
    ResultadoOperacion,
    construir_dependencias_neurocnt,
    ejecutar_subtrabajo_neurocnt,
    procesar_ejecucion_neurocnt,
)

from neurocnt_operacion_dobles import (  # noqa: E402
    ANALISIS,
    REPORTE,
    EVIDENCIA,
    FUENTE,
    MODELO_VLM,
    MODELO_EVALUADOR,
    FRAGMENTO,
    FUENTE_DOMINIO,
    FUENTE_URL,
    CLAVE_VLM,
    CLAVE_EVALUADOR,
    PROMPT_VLM,
    PROMPT_EVALUADOR,
    _VLM,
    _Evaluador,
    _Consulta,
    _hechos_vlm,
    _catalogo_visual,
    _entorno,
    _correr,
    _evaluador_candidata,
    _evaluador_con_candidata,
)

# ---------------------------------------------------------------------------
# 1. Configuración fail-closed
# ---------------------------------------------------------------------------
def test_configuracion_defaults_fail_closed() -> None:
    config = cargar_configuracion_neurocnt({})
    assert config == ConfiguracionNeuroCNT(
        habilitado_consulta=False, incluir_simuladas=False, max_intentos=3)


@pytest.mark.parametrize("valor", ["0", "11", "-1", "texto", ""])
def test_configuracion_max_intentos_fuera_de_rango(valor: str) -> None:
    with pytest.raises(ConfiguracionInvalida):
        cargar_configuracion_neurocnt({"NEUROCNT_MAX_INTENTOS": valor})


@pytest.mark.parametrize("valor", ["1", "10"])
def test_configuracion_max_intentos_limites(valor: str) -> None:
    assert cargar_configuracion_neurocnt({"NEUROCNT_MAX_INTENTOS": valor}).max_intentos == int(valor)


def test_configuracion_simuladas_solo_en_desarrollo() -> None:
    with pytest.raises(ConfiguracionInvalida):
        cargar_configuracion_neurocnt({"NEUROCNT_INCLUIR_SIMULADAS": "1"})
    with pytest.raises(ConfiguracionInvalida):
        cargar_configuracion_neurocnt(
            {"NEUROCNT_INCLUIR_SIMULADAS": "1", "QTPILLO_ENTORNO": "produccion"})
    aceptada = cargar_configuracion_neurocnt(
        {"NEUROCNT_INCLUIR_SIMULADAS": "1", "QTPILLO_ENTORNO": "desarrollo"})
    assert aceptada.incluir_simuladas is True


def test_configuracion_booleano_invalido_rechaza() -> None:
    with pytest.raises(ConfiguracionInvalida):
        cargar_configuracion_neurocnt({"NEUROCNT_CONSULTA_HABILITADA": "quizas"})


def test_configuracion_repr_sin_secretos() -> None:
    config = cargar_configuracion_neurocnt(
        {"NEUROCNT_CONSULTA_HABILITADA": "1", "NEUROCNT_MAX_INTENTOS": "5"})
    texto = repr(config)
    assert "habilitado_consulta=True" in texto
    assert "max_intentos=5" in texto
    assert "key" not in texto.lower() and "token" not in texto.lower()


# ---------------------------------------------------------------------------
# 2. Repositorio Postgres con cursor y conexión falsos
# ---------------------------------------------------------------------------
def _capturar(tipo: type, funcion: Any) -> BaseException:
    """Captura una excepción sin `pytest.raises`.

    `ErrorClasificado` es un dataclass congelado: la maquinaria de
    `pytest.raises` (contextmanager) intenta asignarle `__traceback__` cuando
    re-lanza la misma instancia y un dataclass congelado lo prohíbe. La captura
    directa evita ese camino sin tocar el envelope compartido.
    """
    try:
        funcion()
    except tipo as exc:  # noqa: BLE001
        return exc
    raise AssertionError(f"no se lanzó {tipo.__name__}")



class _CursorFalso:
    def __init__(self, filas: list[Any] | None = None, error: BaseException | None = None) -> None:
        self.sentencias: list[tuple[str, tuple[Any, ...]]] = []
        self._filas = list(filas or [])
        self._error = error

    def execute(self, sql: str, params: tuple[Any, ...]) -> None:
        if self._error is not None:
            raise self._error
        self.sentencias.append((sql, params))

    def fetchone(self) -> Any:
        return self._filas.pop(0) if self._filas else None

    def fetchall(self) -> list[Any]:
        filas, self._filas = self._filas, []
        return filas

    def close(self) -> None:
        pass


class _ConexionFalsa:
    def __init__(self, filas: list[Any] | None = None, error: BaseException | None = None) -> None:
        self.cursor_falso = _CursorFalso(filas, error)
        self.commits = 0
        self.rollbacks = 0

    def cursor(self) -> _CursorFalso:
        return self.cursor_falso

    def commit(self) -> None:
        self.commits += 1

    def rollback(self) -> None:
        self.rollbacks += 1

    def close(self) -> None:
        pass


def _repo(filas: list[Any] | None = None, *, error: BaseException | None = None,
          token: str | None = None, entorno: str | None = None) -> tuple[RepositorioNeuroCNTPostgres, list[_ConexionFalsa]]:
    conexiones: list[_ConexionFalsa] = []

    def connect(_url: str) -> _ConexionFalsa:
        conexion = _ConexionFalsa(filas, error)
        conexiones.append(conexion)
        return conexion

    repo = RepositorioNeuroCNTPostgres(
        "postgres://test", token=token, entorno=entorno, connect=connect)
    return repo, conexiones


def _sqls(conexion: _ConexionFalsa) -> list[str]:
    return [sql for sql, _ in conexion.cursor_falso.sentencias]


def test_registrar_usa_rpc_y_pipeline_fijado() -> None:
    repo, conexiones = _repo(filas=[("uuid-ejecucion",)])
    ejecucion_id = repo.registrar(
        analisis_id=ANALISIS, reporte_id=REPORTE, idempotency_key="clave",
        version=1, max_intentos=3)
    assert ejecucion_id == "uuid-ejecucion"
    sql, params = conexiones[0].cursor_falso.sentencias[0]
    assert "registrar_neurocnt" in sql
    assert "pipeline_version" in sql and "public.analisis" in sql
    assert params == (ANALISIS, REPORTE, ANALISIS, "clave", 1, 3)
    assert conexiones[0].commits == 1


def test_token_y_entorno_en_cada_transaccion() -> None:
    repo, conexiones = _repo(filas=[None], token="token-constructor", entorno="desarrollo")
    repo.abrir_extraccion(
        extraccion_id=str(uuid4()), ejecucion_id=str(uuid4()), token="token-llamada",
        modelo_id=MODELO_VLM, prompt_version=PROMPT_VLM,
        schema_version="neurocnt_hechos_visuales.v1", entrada_canonica={"a": 1})
    sqls = _sqls(conexiones[0])
    token = next(params for sql, params in conexiones[0].cursor_falso.sentencias
                 if "neurocnt_token" in sql)
    assert token == ("token-llamada",)
    assert any("qtpillo.entorno" in sql for sql in sqls)
    assert conexiones[0].commits == 1 and conexiones[0].rollbacks == 0


def test_fase_que_falla_hace_rollback_sin_commit() -> None:
    repo, conexiones = _repo(error=RuntimeError("boom"))
    _capturar(ErrorClasificado, lambda: repo.latir(str(uuid4()), str(uuid4())))
    assert conexiones[0].commits == 0
    assert conexiones[0].rollbacks == 1


def test_posesion_invalida_se_detecta_sin_traducir() -> None:
    error = RuntimeError("boom")
    error.diag = SimpleNamespace(message_primary="neurocnt_posesion_invalida")
    repo, _ = _repo(error=error)
    with pytest.raises(PosesionPerdida):
        repo.finalizar(str(uuid4()), str(uuid4()), "completada")


def test_guardia_de_contrato_no_es_reintentable() -> None:
    error = RuntimeError("boom")
    error.diag = SimpleNamespace(message_primary="neurocnt_evidencia_no_procesable")
    repo, _ = _repo(error=error)
    capturado = _capturar(ErrorClasificado, lambda: repo.cerrar_extraccion(
        extraccion_id=str(uuid4()), token=str(uuid4()), estado="valida"))
    assert capturado.codigo == "neurocnt_evidencia_no_procesable"
    assert capturado.reintentable is False


def test_cerrar_extraccion_persiste_hijos_y_salida() -> None:
    repo, conexiones = _repo(filas=[("uuid-hecho",)])
    repo.cerrar_extraccion(
        extraccion_id=str(uuid4()), token=str(uuid4()), estado="valida",
        respuesta_canonica={"schema_version": "neurocnt_hechos_visuales.v1", "hechos": []},
        evidencias=[(EVIDENCIA, 1)],
        hechos=[{
            "clave": "conductor.casco", "catalogo_version": 1, "valor": "ausente",
            "indeterminado": False, "confianza": 0.9,
            "soportes": [{"evidencia_id": EVIDENCIA, "bbox": [0.1, 0.1, 0.2, 0.2],
                          "descripcion": "region"}],
        }],
    )
    sqls = _sqls(conexiones[0])
    assert any("extraccion_evidencias" in sql for sql in sqls)
    assert any("hechos_visuales" in sql for sql in sqls)
    assert any("hechos_evidencias" in sql for sql in sqls)
    assert any("respuesta_canonica" in sql for sql in sqls)
    insert_hecho = next(params for sql, params in conexiones[0].cursor_falso.sentencias
                        if "insert into public.hechos_visuales" in sql)
    assert insert_hecho[4] == "ausente"      # valor_texto
    assert insert_hecho[5] is None           # valor_numero
    assert insert_hecho[6] is None           # valor_booleano


def test_cerrar_evaluacion_persiste_candidatas_y_devuelve_ids() -> None:
    repo, conexiones = _repo(filas=[("uuid-candidata",)])
    ids = repo.cerrar_evaluacion(
        evaluacion_id=str(uuid4()), token=str(uuid4()), estado="con_candidatas",
        respuesta_canonica={"schema_version": "neurocnt_resultado_normativo.v1",
                            "estado": "con_candidatas", "candidatas": [], "omisiones": []},
        analisis_id=ANALISIS, reporte_id=REPORTE, ejecucion_id=str(uuid4()),
        hechos_ids=[str(uuid4())], consultas_ids=[str(uuid4())],
        candidatas=[{
            "codigo": "C.24", "literal": "e", "confianza": 0.8,
            "explicacion": "fundamento", "hechos_ids": [str(uuid4())],
            "soportes_normativos": [{"consulta_id": str(uuid4()), "resultado_orden": 1}],
        }],
    )
    assert ids == ["uuid-candidata"]
    sqls = _sqls(conexiones[0])
    assert any("insert into public.clasificaciones" in sql for sql in sqls)
    assert any("clasificacion_hechos" in sql for sql in sqls)
    assert any("clasificacion_soportes_normativos" in sql for sql in sqls)
    assert any("evaluacion_hechos" in sql and "evaluacion_consultas" not in sql for sql in sqls)
    assert any("evaluacion_consultas" in sql for sql in sqls)


def test_vehiculo_objetivo_no_proyecta_placa() -> None:
    repo, _ = _repo(filas=[{
        "id": str(uuid4()), "tipo": "moto", "placa_confianza": Decimal("0.9000"),
        "digito_restriccion": 1,
    }])
    vehiculo = repo.vehiculo_objetivo(REPORTE)
    assert vehiculo == {
        "vehiculo_id": vehiculo["vehiculo_id"], "tipo": "moto",
        "placa_confianza": 0.9, "digito_restriccion": 1,
    }
    assert "placa" not in vehiculo


def test_vehiculo_objetivo_calcula_el_digito_en_sql_segun_la_regla() -> None:
    """La placa no se proyecta: el dígito sale de la base con la posición de la regla."""
    repo, conexiones = _repo(filas=[{
        "id": str(uuid4()), "tipo": "carro", "placa_confianza": None,
        "digito_restriccion": 3,
    }])
    repo.vehiculo_objetivo(REPORTE)
    sql, params = conexiones[0].cursor_falso.sentencias[0]
    proyeccion = sql.split("from public.vehiculos_reporte")[0]
    assert "digito_restriccion" in proyeccion
    assert "v.placa," not in proyeccion and "placa as" not in proyeccion
    assert "reglas_pico_placa" in sql and "posicion_digito" in sql
    assert "'primero'" in sql and "'ultimo'" in sql
    assert params == (REPORTE,)


def test_vehiculo_sin_placa_no_tiene_digito() -> None:
    repo, _ = _repo(filas=[{
        "id": str(uuid4()), "tipo": "carro", "placa_confianza": None,
        "digito_restriccion": None,
    }])
    vehiculo = repo.vehiculo_objetivo(REPORTE)
    assert vehiculo is not None
    assert vehiculo["digito_restriccion"] is None
    assert vehiculo["placa_confianza"] is None


def test_tomar_de_usa_la_rpc_por_ejecucion() -> None:
    ejecucion = str(uuid4())
    repo, conexiones = _repo(filas=[{"id": ejecucion, "analisis_id": ANALISIS}])
    fila = repo.tomar_de("worker-a", ejecucion)
    assert fila == {"id": ejecucion, "analisis_id": ANALISIS}
    sql, params = conexiones[0].cursor_falso.sentencias[0]
    assert "public.tomar_neurocnt_de(" in sql
    assert "tomar_neurocnt(" not in sql
    assert params == ("worker-a", ejecucion)


def test_hechos_de_ejecucion_proyecta_seis_campos() -> None:
    repo, _ = _repo(filas=[{
        "hecho_id": str(uuid4()), "clave": "conductor.casco", "catalogo_version": 1,
        "valor": "ausente", "indeterminado": False, "confianza": 0.9,
    }])
    hechos = repo.hechos_de_ejecucion(str(uuid4()))
    assert set(hechos[0]) == {
        "hecho_id", "clave", "catalogo_version", "valor", "indeterminado", "confianza"}


def test_catalogo_habilitado_incluye_codigo_sin_literal_y_pares() -> None:
    repo, conexiones = _repo(filas=[{"codigo": "C.24", "literal": None}])
    filas = repo.catalogo_habilitado()
    assert filas == [{"codigo": "C.24", "literal": None}]
    sql = _sqls(conexiones[0])[0]
    assert "infracciones" in sql and "infraccion_literales" in sql
    assert "vigente" in sql and "verificado" in sql and "aplica" in sql


def test_catalogo_habilitado_exige_aplicabilidad_en_codigo_y_literal() -> None:
    # Una fila vigente+verificada pero no aplicable queda fuera de la lectura; el filtro
    # vive en el SQL de la unión y se exige tanto en el código como en cada literal.
    repo, conexiones = _repo(filas=[])
    assert repo.catalogo_habilitado() == []
    sql = _sqls(conexiones[0])[0]
    assert "i.vigente and i.verificado and i.aplica" in sql
    assert "l.vigente and l.verificado and l.aplica and i.vigente and i.verificado and i.aplica" in sql
    assert sql.count("i.aplica") == 2


def test_contexto_canonico_disponible_y_ausente() -> None:
    capturado = datetime(2026, 9, 23, 15, 0, tzinfo=timezone.utc)
    repo, _ = _repo(filas=[{"ciudad_id": "11001", "capturado_en": capturado}])
    contexto = repo.contexto_canonico(REPORTE)
    assert contexto["disponible"] is True
    assert contexto["ciudad_id"] == "11001"
    assert contexto["fecha_hora_local"].startswith("2026-09-23T10:00:00")
    assert contexto["fecha_hora_local"].endswith("-05:00")
    repo, _ = _repo(filas=[{"ciudad_id": None, "capturado_en": capturado}])
    assert repo.contexto_canonico(REPORTE) == {
        "disponible": False, "ciudad_id": None, "fecha_hora_local": None}


# ---------------------------------------------------------------------------
# 3. Repositorio en memoria: cola, lease y cierre
# ---------------------------------------------------------------------------
def _repo_memoria(**kwargs: Any) -> RepositorioNeuroCNTMemoria:
    return RepositorioNeuroCNTMemoria(**kwargs)


def test_memoria_registro_idempotente_y_conflicto() -> None:
    repo = _repo_memoria()
    clave = CLAVE_IDEMPOTENCIA.format(analisis_id=ANALISIS, version=1)
    primero = repo.registrar(analisis_id=ANALISIS, reporte_id=REPORTE, idempotency_key=clave)
    segundo = repo.registrar(analisis_id=ANALISIS, reporte_id=REPORTE, idempotency_key=clave)
    assert primero == segundo
    # max_intentos es presupuesto, no identidad: se conserva el del primer registro.
    tercero = repo.registrar(
        analisis_id=ANALISIS, reporte_id=REPORTE, idempotency_key=clave, max_intentos=5)
    assert tercero == primero
    assert repo.ejecuciones[primero]["max_intentos"] == 3
    capturado = _capturar(ErrorClasificado, lambda: repo.registrar(
        analisis_id=ANALISIS, reporte_id=str(uuid4()), idempotency_key=clave))
    assert capturado.codigo == "neurocnt_idempotencia_conflicto"


def test_memoria_tomar_de_solo_entrega_la_pedida() -> None:
    ahora = {"valor": datetime.now(timezone.utc)}
    repo = _repo_memoria(lease_s=600, ahora=lambda: ahora["valor"])
    otra = repo.registrar(analisis_id=str(uuid4()), reporte_id=str(uuid4()),
                          idempotency_key="otra")
    ahora["valor"] = ahora["valor"] + timedelta(seconds=1)
    propia = repo.registrar(analisis_id=ANALISIS, reporte_id=REPORTE, idempotency_key="propia")
    trabajo = repo.tomar_de("worker-a", propia)
    assert trabajo is not None and trabajo["id"] == propia and trabajo["intento"] == 1
    assert repo.ejecuciones[otra]["estado"] == "pendiente"
    # Tomada con lease vivo: otro worker no la recibe.
    assert repo.tomar_de("worker-b", propia) is None
    assert repo.tomar_de("worker-b", str(uuid4())) is None
    # Lease vencido: se recupera con token nuevo e intento + 1.
    ahora["valor"] = ahora["valor"] + timedelta(minutes=20)
    recuperada = repo.tomar_de("worker-b", propia)
    assert recuperada is not None and recuperada["intento"] == 2
    assert recuperada["token"] != trabajo["token"]
    capturado = _capturar(ErrorClasificado, lambda: repo.tomar_de("", propia))
    assert capturado.codigo == "neurocnt_worker_invalido"


def test_memoria_tomar_de_agotado_cierra_definitivo() -> None:
    ahora = {"valor": datetime.now(timezone.utc)}
    repo = _repo_memoria(lease_s=600, ahora=lambda: ahora["valor"])
    ejecucion = repo.registrar(analisis_id=ANALISIS, reporte_id=REPORTE,
                               idempotency_key="k", max_intentos=1)
    assert repo.tomar_de("worker-a", ejecucion) is not None
    ahora["valor"] = ahora["valor"] + timedelta(minutes=20)
    assert repo.tomar_de("worker-b", ejecucion) is None
    assert repo.ejecucion(ejecucion)["estado"] == "fallida_definitiva"
    assert repo.ejecucion(ejecucion)["error_codigo"] == "intentos_agotados"


def test_memoria_lease_vencido_recupera_y_cierra_llamadas() -> None:
    ahora = {"valor": datetime.now(timezone.utc)}
    repo = _repo_memoria(lease_s=600, ahora=lambda: ahora["valor"])
    ejecucion_id = repo.registrar(
        analisis_id=ANALISIS, reporte_id=REPORTE, idempotency_key="k", max_intentos=3)
    trabajo = repo.tomar("worker-a")
    assert trabajo is not None and trabajo["intento"] == 1
    assert repo.tomar("worker-b") is None
    repo.consultas["consulta-abierta"] = {
        "id": "consulta-abierta", "ejecucion_id": ejecucion_id, "fuente_id": FUENTE,
        "paso_clave": "principal", "estado": "en_proceso", "error_codigo": None,
        "resultados": [], "creado_en": ahora["valor"], "finalizado_en": None,
    }
    ahora["valor"] = ahora["valor"] + timedelta(minutes=20)
    segundo = repo.tomar("worker-b")
    assert segundo is not None and segundo["intento"] == 2
    assert repo.consultas["consulta-abierta"]["estado"] == "fallida"
    assert repo.consultas["consulta-abierta"]["error_codigo"] == "lease_expirado"


def test_memoria_finalizar_valida_estado_y_omisiones() -> None:
    repo = _repo_memoria()
    repo.registrar(analisis_id=ANALISIS, reporte_id=REPORTE, idempotency_key="k")
    trabajo = repo.tomar("worker")
    ejecucion_id, token = trabajo["id"], trabajo["token"]
    capturado = _capturar(ErrorClasificado, lambda: repo.finalizar(
        ejecucion_id, token, "completada",
        omisiones=[{"capacidad": "casco", "motivo": "hecho_ausente"}]))
    assert capturado.codigo == "neurocnt_omisiones_estado"
    capturado = _capturar(ErrorClasificado, lambda: repo.finalizar(
        ejecucion_id, token, "completada_con_omisiones", omisiones=[]))
    assert capturado.codigo == "neurocnt_omisiones_estado"
    capturado = _capturar(ErrorClasificado, lambda: repo.finalizar(
        ejecucion_id, token, "completada"))
    assert capturado.codigo == "neurocnt_sin_evaluacion"
    repo.finalizar(ejecucion_id, token, "completada_con_omisiones",
                   omisiones=[{"capacidad": "casco", "motivo": "hecho_ausente"}])
    assert repo.ejecuciones[ejecucion_id]["estado"] == "completada_con_omisiones"
    assert repo.ejecuciones[ejecucion_id]["token"] is None


def test_memoria_intentos_agotados_cierran_definitivo() -> None:
    repo = _repo_memoria()
    repo.registrar(analisis_id=ANALISIS, reporte_id=REPORTE, idempotency_key="k", max_intentos=1)
    trabajo = repo.tomar("worker")
    repo.finalizar(trabajo["id"], trabajo["token"], "fallida_reintentable", "proveedor_caido")
    assert repo.ejecuciones[trabajo["id"]]["estado"] == "fallida_definitiva"
    assert repo.ejecuciones[trabajo["id"]]["error_codigo"] == "proveedor_caido"


# ---------------------------------------------------------------------------
# 4. Operación durable con dobles
# ---------------------------------------------------------------------------

def test_operacion_cola_vacia() -> None:
    repo = RepositorioNeuroCNTMemoria()
    deps = construir_dependencias_neurocnt(
        repositorio=repo, vlm=_VLM(salida=_hechos_vlm(EVIDENCIA)), evaluador=_Evaluador(),
        consulta_proveedor=lambda _token: None, worker_id="w", intervalo_latido_s=0)
    resultado = procesar_ejecucion_neurocnt(
        deps, config=ConfiguracionNeuroCNT(), observador=lambda _e: None)
    assert resultado.accion == "cola_vacia"
    assert resultado.ejecucion_id is None


def test_operacion_tres_fases_completas() -> None:
    entorno = _entorno(evaluador=_Evaluador(funcion=_evaluador_con_candidata))
    resultado = _correr(entorno)
    assert resultado.accion == "completada"
    assert resultado.omisiones == ()
    assert entorno["vlm"].llamadas == 1
    assert entorno["consulta"].llamadas == 1
    assert entorno["repo"].ejecuciones[resultado.ejecucion_id]["estado"] == "completada"
    assert entorno["repo"].clasificaciones


def test_operacion_vacio_valido_sin_fragmentos_omite_soporte() -> None:
    entorno = _entorno(consulta_estado="sin_resultados")
    resultado = _correr(entorno)
    assert resultado.accion == "completada_con_omisiones"
    omitidas = {omision["capacidad"]: omision["motivo"] for omision in resultado.omisiones}
    assert omitidas["restriccion_por_placa"] == "sin_soporte_normativo"
    evaluacion = next(iter(entorno["repo"].evaluaciones.values()))
    assert evaluacion["estado"] == "datos_insuficientes"
    assert evaluacion["respuesta_canonica"]["candidatas"] == []


def test_operacion_omisiones_por_frontera() -> None:
    entorno = _entorno(habilitado_consulta=False, vlm=_VLM(salida=None, habilitado=False),
                       evaluador=_Evaluador(habilitado=False))
    resultado = _correr(entorno)
    assert resultado.accion == "completada_con_omisiones"
    omitidas = {omision["capacidad"]: omision["motivo"] for omision in resultado.omisiones}
    assert set(omitidas) == {
        "hechos_visuales", "casco", "estacionamiento", "bloqueo_calzada",
        "restriccion_por_placa"}
    assert set(omitidas.values()) == {"frontera_deshabilitada"}
    assert entorno["vlm"].llamadas == 0
    assert entorno["consulta"].llamadas == 0
    assert entorno["evaluador"].llamadas == 0


def test_operacion_sin_fuentes_y_sin_catalogo() -> None:
    sin_fuentes = _correr(_entorno(fuentes=False))
    omitidas = {o["capacidad"]: o["motivo"] for o in sin_fuentes.omisiones}
    assert omitidas["casco"] == "sin_fuentes_habilitadas"
    assert sin_fuentes.accion == "completada_con_omisiones"
    sin_catalogo = _correr(_entorno(catalogo=False))
    omitidas = {o["capacidad"]: o["motivo"] for o in sin_catalogo.omisiones}
    assert omitidas["casco"] == "sin_catalogo_habilitado"
    assert sin_catalogo.accion == "completada_con_omisiones"


def test_operacion_extraccion_invalida_es_fallo_definitivo() -> None:
    from qtpillo_clasificador import HechosInvalidos

    entorno = _entorno(vlm=_VLM(error=HechosInvalidos(detalle={"errores": ("x",)})))
    resultado = _correr(entorno)
    assert resultado.accion == "fallida_definitiva"
    assert resultado.codigo == "neurocnt_worker_extraccion_invalida"
    extraccion = next(iter(entorno["repo"].extracciones.values()))
    assert extraccion["estado"] == "invalida"
    assert extraccion["respuesta_canonica"] == {
        "schema_version": "neurocnt_hechos_visuales.v1", "hechos": []}
    assert entorno["consulta"].llamadas == 0
    assert entorno["evaluador"].llamadas == 0


def test_operacion_fallo_transitorio_de_consulta() -> None:
    from qtpillo_worker.adaptadores.fuentes.consulta_normativa import ErrorConsultaNormativa

    entorno = _entorno(consulta_error=ErrorConsultaNormativa("conectividad", "red", True))
    resultado = _correr(entorno)
    assert resultado.accion == "fallida_reintentable"
    assert resultado.codigo == "conectividad"
    assert entorno["repo"].ejecuciones[resultado.ejecucion_id]["estado"] == "fallida_reintentable"


def test_operacion_reanudacion_reutiliza_fases_sin_repetir() -> None:
    from qtpillo_worker.adaptadores.fuentes.consulta_normativa import ErrorConsultaNormativa

    entorno = _entorno(consulta_error=ErrorConsultaNormativa("conectividad", "red", True))
    primera = _correr(entorno)
    assert primera.accion == "fallida_reintentable"
    # El reintento usa el mismo repositorio: la extracción válida se reutiliza.
    entorno["consulta"]._error = None  # type: ignore[attr-defined]
    entorno["evaluador"] = _Evaluador(funcion=_evaluador_con_candidata)
    entorno["deps"] = construir_dependencias_neurocnt(
        repositorio=entorno["repo"], vlm=entorno["vlm"], evaluador=entorno["evaluador"],
        consulta_proveedor=lambda _token: entorno["consulta"],
        worker_id="worker-prueba", intervalo_latido_s=0,
    )
    segunda = _correr(entorno)
    assert segunda.accion == "completada"
    assert entorno["vlm"].llamadas == 1
    assert entorno["consulta"].llamadas == 2
    assert entorno["evaluador"].llamadas == 1
    extracciones = [fila for fila in entorno["repo"].extracciones.values()]
    assert len(extracciones) == 1
    assert extracciones[0]["paso_clave"] == "principal"


def test_operacion_posesion_perdida_no_finaliza() -> None:
    entorno = _entorno()
    base = entorno["repo"]

    class _SinPosesion:
        def __getattr__(self, nombre: str) -> Any:
            return getattr(base, nombre)

        def cerrar_extraccion(self, **_kwargs: Any) -> None:
            raise PosesionPerdida()

    entorno["deps"]["repositorio"] = _SinPosesion()
    resultado = _correr(entorno)
    assert resultado.accion == "posesion_perdida"
    assert resultado.codigo == "neurocnt_posesion_invalida"
    ejecucion = next(iter(base.ejecuciones.values()))
    assert ejecucion["estado"] == "en_proceso"
    assert ejecucion["token"] is not None


def test_operacion_eventos_sin_contenido_sensible() -> None:
    entorno = _entorno(consulta_estado="sin_resultados")
    _correr(entorno)
    serializado = repr(entorno["eventos"])
    assert FRAGMENTO not in serializado
    assert "placa" not in serializado.lower()
    assert "respuesta_canonica" not in serializado
    assert "prompt" not in serializado.lower()
    for evento in entorno["eventos"]:
        assert "codigo" not in evento or isinstance(evento["codigo"], str)


def test_operacion_identidad_de_modelo_invalida() -> None:
    entorno = _entorno()
    entorno["repo"].modelos[CLAVE_VLM]["activo"] = False
    resultado = _correr(entorno)
    assert resultado.accion == "fallida_definitiva"
    assert resultado.codigo == "neurocnt_worker_vlm_identidad_invalida"
    assert entorno["vlm"].llamadas == 0


class _VLMQueRegistra(_VLM):
    def __init__(self, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self.solicitudes: list[dict[str, Any]] = []

    def observar(self, solicitud: dict[str, Any]) -> dict[str, Any]:
        self.solicitudes.append(dict(solicitud))
        return super().observar(solicitud)


@pytest.mark.parametrize("version", ["neurocnt-percepcion.v2", "neurocnt-percepcion.v3"])
def test_operacion_percibe_con_la_version_que_declara_la_identidad(version: str) -> None:
    """La base decide el prompt: con la identidad v2 (lote 77) se sigue percibiendo con v2."""
    vlm = _VLMQueRegistra(salida=_hechos_vlm(EVIDENCIA))
    entorno = _entorno(vlm=vlm, evaluador=_Evaluador(funcion=_evaluador_con_candidata))
    entorno["repo"].modelos[CLAVE_VLM]["prompt_version"] = version
    resultado = _correr(entorno)
    assert resultado.accion == "completada"
    assert vlm.solicitudes[0]["prompt_version"] == version


def test_operacion_identidad_visual_con_prompt_desconocido() -> None:
    entorno = _entorno()
    entorno["repo"].modelos[CLAVE_VLM]["prompt_version"] = "neurocnt-percepcion.v9"
    resultado = _correr(entorno)
    assert resultado.codigo == "neurocnt_worker_vlm_identidad_invalida"
    assert entorno["vlm"].llamadas == 0


def test_operacion_extraccion_invalida_emite_motivos_del_nucleo() -> None:
    from qtpillo_clasificador import HechosInvalidos

    motivos = ("hechos.clave[vehiculo.tipo].cardinalidad_unica_repetida",
               "hechos.clave[vehiculo.posicion].cardinalidad_unica_repetida")
    entorno = _entorno(vlm=_VLM(error=HechosInvalidos(detalle={"errores": motivos})))
    resultado = _correr(entorno)
    assert resultado.codigo == "neurocnt_worker_extraccion_invalida"
    evento = next(e for e in entorno["eventos"] if e.get("etapa") == "visual")
    assert evento["motivos"] == list(motivos)


def test_operacion_salida_invalida_del_vlm_emite_sus_motivos() -> None:
    from qtpillo_worker.adaptadores.inferencia.neurocnt_vlm import ErrorNeuroCNTVLM

    error = ErrorNeuroCNTVLM("neurocnt_vlm_salida_invalida", "validacion", False,
                             ("esquema $/hechos/0/soportes/0/descripcion: no cumple 'maxLength'",))
    entorno = _entorno(vlm=_VLM(error=error))
    resultado = _correr(entorno)
    assert resultado.accion == "fallida_definitiva"
    assert resultado.codigo == "neurocnt_vlm_salida_invalida"
    evento = next(e for e in entorno["eventos"] if e.get("etapa") == "visual")
    assert evento["motivos"] == list(error.motivos)
    assert next(iter(entorno["repo"].extracciones.values()))["estado"] == "fallida"


class _CierreConSalidaRechazado:
    """Repositorio cuyo cierre con salida falla como en la base y cuyo cierre `fallida` funciona.

    Es la secuencia de producción del 2026-09-28/29: la extracción válida no se pudo confirmar
    (`hechos_evidencias` rechazó la fila), la transacción se deshizo y la llamada seguía en_proceso.
    """

    def __init__(self, base: RepositorioNeuroCNTMemoria, error: BaseException, metodo: str) -> None:
        self._base = base
        self._error = error
        self._metodo = metodo

    def __getattr__(self, nombre: str) -> Any:
        return getattr(self._base, nombre)

    def cerrar_extraccion(self, **kwargs: Any) -> None:
        if self._metodo == "cerrar_extraccion" and kwargs.get("estado") == "valida":
            raise self._error
        return self._base.cerrar_extraccion(**kwargs)

    def cerrar_evaluacion(self, **kwargs: Any) -> list[str]:
        if self._metodo == "cerrar_evaluacion" and kwargs.get("estado") != "fallida":
            raise self._error
        return self._base.cerrar_evaluacion(**kwargs)


def _violacion_unica_traducida() -> ErrorClasificado:
    """El error tal como lo entrega el repositorio Postgres ante la `UniqueViolation` real de psycopg."""
    from psycopg.errors import UniqueViolation

    crudo = UniqueViolation('duplicate key value violates unique constraint "hechos_evidencias_pkey"')
    repo, _ = _repo(filas=[("uuid-hecho",)], error=None)
    repo._connect = lambda _url: _ConexionFalsa(error=crudo)  # type: ignore[attr-defined]
    return _capturar(ErrorClasificado, lambda: repo.cerrar_extraccion(  # type: ignore[return-value]
        extraccion_id=str(uuid4()), token=str(uuid4()), estado="valida",
        respuesta_canonica={"schema_version": "neurocnt_hechos_visuales.v1", "hechos": []}))


class _ConexionCommitFalla(_ConexionFalsa):
    """Las sentencias pasan; el COMMIT dispara la guarda diferida, como en PostgreSQL."""

    def __init__(self, error: BaseException) -> None:
        super().__init__(filas=[("uuid-hecho",)])
        self._error_commit = error

    def commit(self) -> None:
        raise self._error_commit


def _cerrar_con_commit_fallido(error: BaseException) -> tuple[Any, _ConexionCommitFalla]:
    conexion = _ConexionCommitFalla(error)
    repo = RepositorioNeuroCNTPostgres("postgres://test", connect=lambda _url: conexion)
    capturado = _capturar(ErrorClasificado, lambda: repo.cerrar_extraccion(
        extraccion_id=str(uuid4()), token=str(uuid4()), estado="valida",
        respuesta_canonica={"schema_version": "neurocnt_hechos_visuales.v1", "hechos": []},
        evidencias=[(EVIDENCIA, 1)]))
    return capturado, conexion


def test_guarda_diferida_en_el_commit_es_rechazo_determinista_con_su_codigo() -> None:
    """`neurocnt_validar_cierre` es un constraint trigger diferido: falla en el COMMIT con P0001."""
    from psycopg.errors import RaiseException

    error, conexion = _cerrar_con_commit_fallido(RaiseException("neurocnt_snapshot_soportes"))
    assert error.codigo == "neurocnt_snapshot_soportes"
    assert error.reintentable is False
    assert conexion.rollbacks == 1


def test_restriccion_diferida_en_el_commit_es_persistencia_rechazada() -> None:
    from psycopg.errors import UniqueViolation

    error, _ = _cerrar_con_commit_fallido(UniqueViolation("duplicate key value"))
    assert error.codigo == "neurocnt_worker_persistencia_rechazada"
    assert error.reintentable is False


def test_violacion_de_integridad_al_cerrar_es_rechazo_determinista() -> None:
    error = _violacion_unica_traducida()
    assert error.codigo == "neurocnt_worker_persistencia_rechazada"
    assert error.reintentable is False
    assert "hechos_evidencias" not in repr(error)


def test_violacion_de_integridad_fuera_de_un_cierre_sigue_la_politica_comun() -> None:
    crudo = RuntimeError("duplicate key")
    crudo.sqlstate = "23505"  # type: ignore[attr-defined]
    repo, _ = _repo(error=crudo)
    error = _capturar(ErrorClasificado, lambda: repo.latir(str(uuid4()), str(uuid4())))
    assert error.codigo == "postgres_io"


def test_operacion_cierre_valido_rechazado_no_deja_la_ejecucion_en_proceso() -> None:
    entorno = _entorno()
    base = entorno["repo"]
    entorno["deps"]["repositorio"] = _CierreConSalidaRechazado(
        base, _violacion_unica_traducida(), "cerrar_extraccion")
    resultado = _correr(entorno)
    assert resultado.accion == "fallida_definitiva"
    assert resultado.codigo == "neurocnt_worker_persistencia_rechazada"
    ejecucion = base.ejecuciones[resultado.ejecucion_id]
    assert ejecucion["estado"] == "fallida_definitiva"
    assert ejecucion["error_codigo"] == "neurocnt_worker_persistencia_rechazada"
    assert next(iter(base.extracciones.values()))["estado"] == "fallida"
    assert entorno["consulta"].llamadas == 0 and entorno["evaluador"].llamadas == 0
    evento = next(e for e in entorno["eventos"] if e.get("etapa") == "visual")
    assert evento["cierre"] == "persistencia"


def test_operacion_cierre_valido_con_fallo_transitorio_se_retoma_sin_esperar_el_lease() -> None:
    entorno = _entorno(evaluador=_Evaluador(funcion=_evaluador_con_candidata))
    base = entorno["repo"]
    entorno["deps"]["repositorio"] = _CierreConSalidaRechazado(
        base, ErrorClasificado("postgres_io", "persistencia", True), "cerrar_extraccion")
    primera = _correr(entorno)
    assert primera.accion == "fallida_reintentable"
    assert base.ejecuciones[primera.ejecucion_id]["estado"] == "fallida_reintentable"
    entorno["deps"]["repositorio"] = base
    segunda = _correr(entorno)
    assert segunda.accion == "completada"
    assert segunda.ejecucion_id == primera.ejecucion_id
    assert [x["estado"] for x in base.extracciones.values()] == ["fallida", "valida"]


class _RepoConFallos:
    """Repositorio en memoria que falla en los cierres indicados por (método, estado)."""

    def __init__(self, base: RepositorioNeuroCNTMemoria, fallos: dict[tuple[str, str], BaseException],
                 *, finalizar: BaseException | None = None) -> None:
        self._base = base
        self._fallos = fallos
        self._finalizar = finalizar

    def __getattr__(self, nombre: str) -> Any:
        return getattr(self._base, nombre)

    def cerrar_extraccion(self, **kwargs: Any) -> None:
        error = self._fallos.get(("cerrar_extraccion", kwargs.get("estado")))
        if error is not None:
            raise error
        return self._base.cerrar_extraccion(**kwargs)

    def finalizar(self, *args: Any, **kwargs: Any) -> None:
        if self._finalizar is not None:
            raise self._finalizar
        return self._base.finalizar(*args, **kwargs)


def test_operacion_doble_fallo_de_cierre_informa_sin_finalizar_y_no_un_estado_terminal() -> None:
    """Falla el cierre `valida` y también el respaldo `fallida`: la ejecución sigue en_proceso."""
    entorno = _entorno()
    base = entorno["repo"]
    caida = ErrorClasificado("postgres_io", "persistencia", True)
    entorno["deps"]["repositorio"] = _RepoConFallos(
        base, {("cerrar_extraccion", "valida"): caida, ("cerrar_extraccion", "fallida"): caida})
    resultado = _correr(entorno)
    assert resultado.accion == "sin_finalizar"
    assert resultado.codigo == "neurocnt_worker_sin_finalizar"
    assert base.ejecuciones[resultado.ejecucion_id]["estado"] == "en_proceso"
    assert next(iter(base.extracciones.values()))["estado"] == "en_proceso"
    cierre = [e for e in entorno["eventos"] if e.get("etapa") == "cierre"][-1]
    assert cierre["estado"] == "sin_finalizar"
    assert cierre["codigo"] == "neurocnt_llamadas_pendientes"
    assert cierre["causa"] == "postgres_io"
    assert cierre["ejecucion_id"] == resultado.ejecucion_id


def test_hook_sin_finalizar_reintenta_el_analisis() -> None:
    acciones: list[tuple[str, str]] = []
    deps = _deps_corrida(
        lambda _t, _p: _resultado("sin_finalizar", "neurocnt_worker_sin_finalizar"), acciones)
    decision = procesar_corrida(deps)
    assert decision.accion == "reintentar_analisis"
    assert acciones == [("reintentar", "neurocnt_worker_sin_finalizar")]


def test_operacion_cierre_invalida_rechazado_usa_el_respaldo_fallida() -> None:
    from qtpillo_clasificador import HechosInvalidos

    entorno = _entorno(vlm=_VLM(error=HechosInvalidos(detalle={"errores": ("x",)})))
    base = entorno["repo"]
    entorno["deps"]["repositorio"] = _RepoConFallos(base, {
        ("cerrar_extraccion", "invalida"): ErrorClasificado("neurocnt_snapshot_hecho", "persistencia", False)})
    resultado = _correr(entorno)
    assert resultado.accion == "fallida_definitiva"
    assert resultado.codigo == "neurocnt_worker_extraccion_invalida"
    assert next(iter(base.extracciones.values()))["estado"] == "fallida"
    assert base.ejecuciones[resultado.ejecucion_id]["estado"] == "fallida_definitiva"


def test_operacion_cierre_fallida_rechazado_informa_sin_finalizar() -> None:
    from qtpillo_worker.adaptadores.inferencia.neurocnt_vlm import ErrorNeuroCNTVLM

    entorno = _entorno(vlm=_VLM(error=ErrorNeuroCNTVLM("neurocnt_vlm_salida_invalida", "validacion")))
    base = entorno["repo"]
    entorno["deps"]["repositorio"] = _RepoConFallos(base, {
        ("cerrar_extraccion", "fallida"): ErrorClasificado("postgres_io", "persistencia", True)})
    resultado = _correr(entorno)
    assert resultado.accion == "sin_finalizar"
    assert base.ejecuciones[resultado.ejecucion_id]["estado"] == "en_proceso"


def test_operacion_finalizar_completada_fallido_no_se_informa_como_terminal() -> None:
    entorno = _entorno(evaluador=_Evaluador(funcion=_evaluador_con_candidata))
    base = entorno["repo"]
    entorno["deps"]["repositorio"] = _RepoConFallos(
        base, {}, finalizar=ErrorClasificado("postgres_io", "persistencia", True))
    resultado = _correr(entorno)
    assert resultado.accion == "sin_finalizar"
    assert base.ejecuciones[resultado.ejecucion_id]["estado"] == "en_proceso"


def test_operacion_cierre_de_evaluacion_rechazado_no_deja_la_ejecucion_en_proceso() -> None:
    entorno = _entorno(evaluador=_Evaluador(funcion=_evaluador_con_candidata))
    base = entorno["repo"]
    entorno["deps"]["repositorio"] = _CierreConSalidaRechazado(
        base, ErrorClasificado("neurocnt_worker_persistencia_rechazada", "persistencia", False),
        "cerrar_evaluacion")
    resultado = _correr(entorno)
    assert resultado.accion == "fallida_definitiva"
    assert base.ejecuciones[resultado.ejecucion_id]["estado"] == "fallida_definitiva"
    assert [e["estado"] for e in base.evaluaciones.values()] == ["fallida"]
    assert base.clasificaciones == []


# ---------------------------------------------------------------------------
# 5. Hook de la corrida PixelGuard
# ---------------------------------------------------------------------------
def _deps_corrida(hook: Any, acciones: list[tuple[str, str]]) -> dict[str, Any]:
    perfil = SimpleNamespace(
        productores_por_etapa={}, umbrales={}, pipeline_etapas=(), perfil_id="perfil")
    trabajo = {
        "analisis_id": ANALISIS, "reporte_id": REPORTE,
        "perfil_ejecucion_id": "perfil", "evidencia_ids": [],
    }
    deps: dict[str, Any] = {
        "tomar_analisis": lambda: trabajo,
        "perfil_por_id": lambda _pid: perfil,
        "registrar_acceso": lambda *_args: None,
        "descargar_origen": lambda _ids: [],
        "inspeccionar_integridad": lambda *_args, **_kwargs: [],
        "metadatos_por_evidencia": lambda _ids: [],
        "buscar_vecinos": lambda _ids: [],
        "llamar_pixelguard": lambda *_args, **_kwargs: {"artefactos": []},
        "validar": lambda *_args, **_kwargs: None,
        "persistir": lambda *_args, **_kwargs: None,
        "completar": lambda _aid: acciones.append(("completar", "ok")),
        "reintentar": lambda _aid, codigo, _mensaje: acciones.append(("reintentar", codigo)),
        "marcar_incompleto": lambda _aid, codigo, _mensaje: acciones.append(("incompleto", codigo)),
    }
    if hook is not None:
        deps["ejecutar_neurocnt"] = hook
    return deps


def _resultado(accion: str, codigo: str) -> ResultadoOperacion:
    return ResultadoOperacion(
        accion, codigo, MENSAJES_OPERACION.get(codigo, "subtrabajo NeuroCNT no completado"),
        "20000000-0000-4000-8000-000000000009", 1, (), ())


@pytest.mark.parametrize("accion", ["completada", "completada_con_omisiones"])
def test_hook_completado_continua(accion: str) -> None:
    acciones: list[tuple[str, str]] = []
    deps = _deps_corrida(lambda _t, _p: _resultado(accion, accion), acciones)
    decision = procesar_corrida(deps)
    assert decision.accion == "completar"
    assert acciones == [("completar", "ok")]


@pytest.mark.parametrize("accion", ["fallida_reintentable", "posesion_perdida"])
def test_hook_transitorio_reintenta(accion: str) -> None:
    acciones: list[tuple[str, str]] = []
    deps = _deps_corrida(
        lambda _t, _p: _resultado(accion, "neurocnt_worker_fase_fallida"), acciones)
    decision = procesar_corrida(deps)
    assert decision.accion == "reintentar_analisis"
    assert acciones == [("reintentar", "neurocnt_worker_fase_fallida")]
    assert decision.backoff_s > 0


@pytest.mark.parametrize("codigo", [
    "neurocnt_worker_candidatas_rechazadas", "neurocnt_worker_extraccion_invalida"])
def test_hook_definitivo_no_bloquea_el_antifraude(codigo: str) -> None:
    """Un fallo definitivo de NeuroCNT queda en su ejecución; el antifraude cierra."""
    acciones: list[tuple[str, str]] = []
    deps = _deps_corrida(lambda _t, _p: _resultado("fallida_definitiva", codigo), acciones)
    decision = procesar_corrida(deps)
    assert decision.accion == "completar"
    assert acciones == [("completar", "ok")]


def test_hook_registro_fallido_definitivo_marca_incompleto() -> None:
    """Sin ejecución registrada no hay estado propio donde conservar el fallo."""
    acciones: list[tuple[str, str]] = []
    deps = _deps_corrida(lambda _t, _p: ResultadoOperacion(
        "fallida_definitiva", "neurocnt_idempotencia_conflicto",
        MENSAJES_OPERACION["neurocnt_worker_registro_fallido"]), acciones)
    decision = procesar_corrida(deps)
    assert decision.accion == "marcar_analisis_incompleto"
    assert acciones == [("incompleto", "neurocnt_idempotencia_conflicto")]


@pytest.mark.parametrize("accion", ["no_tomada", "ejecucion_ajena", "cola_vacia"])
def test_hook_sin_subtrabajo_propio_cerrado_reintenta(accion: str) -> None:
    acciones: list[tuple[str, str]] = []
    deps = _deps_corrida(lambda _t, _p: _resultado(accion, "neurocnt_ejecucion_no_tomada"),
                         acciones)
    decision = procesar_corrida(deps)
    assert decision.accion == "reintentar_analisis"
    assert acciones == [("reintentar", "neurocnt_ejecucion_no_tomada")]


# ---------------------------------------------------------------------------
# 6. Hook productivo: registra y toma solo la ejecución de su análisis
# ---------------------------------------------------------------------------
def _subtrabajo(entorno: dict[str, Any], analisis_id: str = ANALISIS,
                reporte_id: str = REPORTE, worker_id: str = "worker-corrida") -> ResultadoOperacion:
    return ejecutar_subtrabajo_neurocnt(
        {"analisis_id": analisis_id, "reporte_id": reporte_id},
        repositorio=entorno["repo"], vlm=entorno["vlm"], evaluador=entorno["evaluador"],
        consulta_proveedor=lambda _token: entorno["consulta"], worker_id=worker_id,
        config=entorno["config"], intervalo_latido_s=0, observador=entorno["eventos"].append,
    )


def _encolar_ajena_mas_antigua(repo: RepositorioNeuroCNTMemoria) -> str:
    """Otra ejecución (análisis B) registrada ANTES que la de la corrida."""
    ajena = repo.registrar(analisis_id=str(uuid4()), reporte_id=str(uuid4()),
                           idempotency_key="neurocnt:analisis-b:v1")
    propia = repo.registrar(
        analisis_id=ANALISIS, reporte_id=REPORTE,
        idempotency_key=CLAVE_IDEMPOTENCIA.format(analisis_id=ANALISIS, version=1))
    repo.ejecuciones[ajena]["creado_en"] = (
        repo.ejecuciones[propia]["creado_en"] - timedelta(minutes=5))
    return ajena


def test_hook_con_dos_trabajos_procesa_solo_el_de_su_analisis() -> None:
    """Con la toma global, la corrida de A recibía el trabajo más antiguo (B)."""
    entorno = _entorno(evaluador=_Evaluador(funcion=_evaluador_con_candidata))
    ajena = _encolar_ajena_mas_antigua(entorno["repo"])
    resultado = _subtrabajo(entorno)
    propia = entorno["repo"]._por_clave[CLAVE_IDEMPOTENCIA.format(analisis_id=ANALISIS, version=1)]
    assert resultado.ejecucion_id == propia
    assert resultado.accion == "completada"
    assert entorno["repo"].ejecuciones[propia]["analisis_id"] == ANALISIS
    assert entorno["repo"].ejecuciones[ajena]["estado"] == "pendiente"
    assert entorno["repo"].ejecuciones[ajena]["intento"] == 0


def test_corrida_de_a_no_recibe_el_desenlace_de_b() -> None:
    """procesar_corrida con el hook real: B más antigua queda intacta y A completa."""
    entorno = _entorno(evaluador=_Evaluador(funcion=_evaluador_con_candidata))
    ajena = _encolar_ajena_mas_antigua(entorno["repo"])
    acciones: list[tuple[str, str]] = []
    deps = _deps_corrida(lambda trabajo, _p: _subtrabajo(entorno), acciones)
    decision = procesar_corrida(deps)
    assert decision.accion == "completar"
    assert acciones == [("completar", "ok")]
    assert entorno["repo"].ejecuciones[ajena]["estado"] == "pendiente"


def test_hook_ejecucion_poseida_por_otro_worker_reintenta_sin_tomar_otra() -> None:
    entorno = _entorno()
    ajena = _encolar_ajena_mas_antigua(entorno["repo"])
    propia = entorno["repo"]._por_clave[CLAVE_IDEMPOTENCIA.format(analisis_id=ANALISIS, version=1)]
    assert entorno["repo"].tomar_de("otro-worker", propia) is not None
    resultado = _subtrabajo(entorno)
    assert resultado.accion == "no_tomada"
    assert resultado.codigo == "neurocnt_ejecucion_no_tomada"
    assert resultado.ejecucion_id == propia
    assert entorno["repo"].ejecuciones[ajena]["estado"] == "pendiente"
    assert entorno["vlm"].llamadas == 0


def test_hook_ejecucion_ya_cerrada_devuelve_su_estado() -> None:
    """Reintento del análisis tras cerrar NeuroCNT: se reutiliza el cierre propio."""
    entorno = _entorno(evaluador=_Evaluador(funcion=_evaluador_con_candidata))
    primera = _subtrabajo(entorno)
    assert primera.accion == "completada"
    segunda = _subtrabajo(entorno)
    assert segunda.accion == "completada"
    assert segunda.ejecucion_id == primera.ejecucion_id
    assert entorno["vlm"].llamadas == 1


def test_hook_ejecucion_fallida_definitiva_devuelve_su_codigo() -> None:
    from qtpillo_clasificador import HechosInvalidos

    entorno = _entorno(vlm=_VLM(error=HechosInvalidos(detalle={"errores": ("x",)})))
    primera = _subtrabajo(entorno)
    assert primera.accion == "fallida_definitiva"
    segunda = _subtrabajo(entorno)
    assert segunda.accion == "fallida_definitiva"
    assert segunda.codigo == "neurocnt_worker_extraccion_invalida"
    assert segunda.ejecucion_id == primera.ejecucion_id


def test_hook_rechaza_una_fila_de_otro_analisis() -> None:
    """Si la toma devolviera otra ejecución, ninguna fase corre ni cierra nada."""
    entorno = _entorno()
    base = entorno["repo"]
    ajena = _encolar_ajena_mas_antigua(base)

    class _TomaEquivocada:
        def __getattr__(self, nombre: str) -> Any:
            return getattr(base, nombre)

        def tomar_de(self, worker_id: str, _ejecucion_id: str) -> dict[str, Any] | None:
            return base.tomar_de(worker_id, ajena)

    entorno["repo"] = _TomaEquivocada()
    resultado = _subtrabajo(entorno)
    assert resultado.accion == "ejecucion_ajena"
    assert entorno["vlm"].llamadas == 0
    assert base.ejecuciones[ajena]["estado"] == "en_proceso"
    assert base.ejecuciones[ajena]["finalizado_en"] is None


def test_hook_registro_fallido_devuelve_codigo_seguro() -> None:
    entorno = _entorno()

    class _RegistroRoto:
        def __getattr__(self, nombre: str) -> Any:
            return getattr(entorno["repo"], nombre)

        def registrar(self, **_kwargs: Any) -> str:
            raise RuntimeError("detalle interno postgres://usuario:clave@host/db")

    entorno["repo"] = _RegistroRoto()
    resultado = _subtrabajo(entorno)
    assert resultado.accion == "fallida_definitiva"
    assert resultado.codigo == "neurocnt_worker_registro_fallido"
    assert resultado.ejecucion_id is None
    assert "postgres://" not in repr(resultado)


def test_sin_hook_el_comportamiento_no_cambia() -> None:
    acciones: list[tuple[str, str]] = []
    deps = _deps_corrida(None, acciones)
    decision = procesar_corrida(deps)
    assert decision.accion == "completar"
    assert acciones == [("completar", "ok")]


def test_hook_que_no_devuelve_resultado_continua() -> None:
    acciones: list[tuple[str, str]] = []
    deps = _deps_corrida(lambda _t, _p: None, acciones)
    assert procesar_corrida(deps).accion == "completar"
