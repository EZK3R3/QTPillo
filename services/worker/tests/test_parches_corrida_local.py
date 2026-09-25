"""Regresiones de la corrida real contra Supabase local.

Cada prueba reproduce un defecto que dejaba la corrida del worker real en
`incompleto` o `fallido` aunque el motor produjera un resultado correcto:

- `analisis.pipeline_version` nunca fijado (NeuroCNT lo exige);
- guardas P0001 de la base tratadas como I/O transitorio y sin código en el log;
- piso de señales cerrado con el código genérico en vez de `senales_insuficientes`;
- `gps_en_ciudad` y `exif_gps_desvio` sin adaptador (productor `motor-reglas-pico-placa`);
- contexto geotemporal inválido cuando falta una ubicación válida.
"""

from __future__ import annotations

import logging
import uuid
from datetime import UTC
from types import SimpleNamespace

import pytest
from qtpillo_pixelguard.contratos import (
    ErrorCorrida,
    OutcomeCorrida,
    ProductorDeclaracion,
)
from qtpillo_worker.adaptadores.inferencia.productores import (
    construir_productores_por_etapa,
)
from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio
from qtpillo_worker.adaptadores.postgres import PostgresWorker
from qtpillo_worker.errores import (
    CODIGO_GUARDA_POR_DEFECTO,
    ErrorClasificado,
    codigo_guarda,
    decidir_accion,
    mensaje_diag,
    traducir_error_sql,
)
from qtpillo_worker.orquestacion.analisis import (
    decidir_tratamiento,
    procesar_corrida,
)
from test_frontera_pixelguard import perfil, trabajo_base

EV1 = "11111111-1111-4111-8111-111111111111"
EV2 = "33333333-3333-4333-8333-333333333333"
MODELO = "22222222-2222-4222-8222-222222222222"
ANALISIS = "44444444-4444-4444-8444-444444444444"


# --------------------------------------------------------------------------- fakes
class _Diag:
    def __init__(self, message_primary: str) -> None:
        self.message_primary = message_primary


class _ErrorSql(RuntimeError):
    """Imita psycopg: SQLSTATE y diagnóstico, sin texto fuera de `diag`."""

    def __init__(self, message_primary: str, sqlstate: str = "P0001") -> None:
        super().__init__(message_primary)
        self.sqlstate = sqlstate
        self.diag = _Diag(message_primary)


# --------------------------------------------------- P6: pipeline_version fijado
class _CursorCola:
    def __init__(self, registro, fallar_update=False):
        self.registro = registro
        self.fallar_update = fallar_update
        self._filas: list = []
        self.description = [("id",)]

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def execute(self, sql, params=()):
        self.registro.append((" ".join(sql.split()), params))
        if "tomar_analisis" in sql:
            self._filas = [{"analisis_id": ANALISIS, "reporte_id": EV2,
                            "perfil_ejecucion_id": MODELO, "intento": 1, "version": 1}]
        elif "update public.analisis" in sql:
            if self.fallar_update:
                raise _ErrorSql("permission denied for table analisis", "42501")
            self._filas = []
        else:
            self._filas = [{"id": uuid.UUID(EV1)}]

    def fetchone(self):
        return self._filas[0] if self._filas else None

    def fetchall(self):
        return list(self._filas)


class _ConexionCola:
    def __init__(self, cursor):
        self._cursor = cursor

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def cursor(self):
        return self._cursor

    def commit(self):
        pass


def test_tomar_analisis_fija_pipeline_version_desde_el_perfil():
    registro: list = []
    worker = PostgresWorker("postgres://test",
                            connect=lambda _u: _ConexionCola(_CursorCola(registro)))
    trabajo = worker.tomar_analisis("w-1")
    assert trabajo["evidencia_ids"] == [EV1]
    updates = [(sql, p) for sql, p in registro if sql.startswith("update public.analisis")]
    assert len(updates) == 1
    sql, params = updates[0]
    assert "pipeline_version = ( select pp.pipeline->>'version'" in sql
    assert "antifraude.perfil_por_id(a.perfil_ejecucion_id)" in sql
    assert "a.pipeline_version is null" in sql
    assert params == (ANALISIS,)


def test_fallo_al_fijar_pipeline_version_no_pierde_la_corrida(caplog):
    registro: list = []
    worker = PostgresWorker("postgres://test", connect=lambda _u: _ConexionCola(
        _CursorCola(registro, fallar_update=True)))
    with caplog.at_level(logging.WARNING, logger="qtpillo_worker.adaptadores.postgres"):
        trabajo = worker.tomar_analisis("w-1")
    assert trabajo["analisis_id"] == ANALISIS
    assert trabajo["evidencia_ids"] == [EV1]
    assert "pipeline_version_no_fijada" in caplog.text


# ------------------------------------------- P7: guardas P0001 y observabilidad
class TestGuardasP0001:
    @pytest.mark.parametrize("mensaje, codigo", [
        ("senal_valor_ausente: c2pa_valida es booleana y exige valor_bool", "senal_valor_ausente"),
        ("senal_no_evaluada_con_valor: x esta omitida y no puede traer valor",
         "senal_no_evaluada_con_valor"),
        ("neurocnt_pipeline_no_fijado", "neurocnt_pipeline_no_fijado"),
        ("score_bruto_incoherente: suma 71.2 distinta de 70.9", "score_bruto_incoherente"),
    ])
    def test_guarda_es_deterministica_y_conserva_su_codigo(self, mensaje, codigo):
        clasificado = traducir_error_sql(_ErrorSql(mensaje))
        assert clasificado.codigo == codigo
        assert clasificado.reintentable is False
        assert decidir_accion(clasificado) == "marcar_analisis_incompleto"

    @pytest.mark.parametrize("codigo", [
        "contexto_calculado_fuera_de_presupuesto",
        "neurocnt_analisis_subtrabajo_pendiente",
        "neurocnt_llamadas_pendientes",
        "neurocnt_posesion_invalida",
    ])
    def test_guardas_de_estado_temporal_siguen_reintentando(self, codigo):
        clasificado = traducir_error_sql(_ErrorSql(f"{codigo}: detalle"))
        assert clasificado.codigo == codigo
        assert clasificado.reintentable is True
        assert decidir_accion(clasificado) == "reintentar_analisis"

    def test_guarda_fuera_de_convencion_usa_codigo_seguro(self):
        clasificado = traducir_error_sql(_ErrorSql("Algo Raro con ABC123 y 1234567"))
        assert clasificado.codigo == CODIGO_GUARDA_POR_DEFECTO
        assert clasificado.reintentable is False

    def test_contencion_sigue_siendo_transitoria(self):
        clasificado = traducir_error_sql(_ErrorSql("could not serialize access", "40001"))
        assert clasificado.codigo == "postgres_io"
        assert clasificado.reintentable is True

    def test_codigos_deterministicos_catalogados_conservan_precedencia(self):
        clasificado = traducir_error_sql(_ErrorSql("embedding_inmutable: ya fijado"))
        assert clasificado.codigo == "embedding_inmutable"
        assert clasificado.reintentable is False

    def test_codigo_guarda_no_devuelve_texto_libre(self):
        assert codigo_guarda(_ErrorSql("senales_insuficientes")) == "senales_insuficientes"
        assert codigo_guarda(_ErrorSql("placa ABC123 rechazada")) == CODIGO_GUARDA_POR_DEFECTO
        assert codigo_guarda(RuntimeError("")) == CODIGO_GUARDA_POR_DEFECTO

    def test_mensaje_diag_saneado(self):
        texto = mensaje_diag(_ErrorSql("senal_x:\n placa ABC123 correo a@b.co 1234567"))
        assert "\n" not in texto
        assert "ABC123" not in texto and "a@b.co" not in texto and "1234567" not in texto
        assert mensaje_diag(RuntimeError("sin diag")) == "-"


class _CursorFase:
    def execute(self, sql, params=()):
        pass

    def close(self):
        pass


class _ConexionFase:
    def cursor(self):
        return _CursorFase()

    def commit(self):
        pass

    def rollback(self):
        pass

    def close(self):
        pass


def test_persistencia_fase_fallida_registra_codigo_de_guarda_saneado(caplog):
    repo = PostgresRepositorio("postgres://test", connect=lambda _u: _ConexionFase())
    exc = _ErrorSql("senal_valor_ausente: c2pa_valida es booleana y exige valor_bool")
    with (
        caplog.at_level(logging.WARNING, logger="qtpillo_worker.adaptadores.persistencia.postgres"),
        pytest.raises(ErrorClasificado) as capturado,
        repo._fase("senales"),
    ):
        raise exc
    assert capturado.value.codigo == "senal_valor_ausente"
    assert capturado.value.reintentable is False
    linea = next(r.getMessage() for r in caplog.records
                 if "persistencia_fase_fallida" in r.getMessage())
    assert "sqlstate=P0001" in linea
    assert "mensaje=senal_valor_ausente: c2pa_valida" in linea


def _deps_legado(llamar_pixelguard, persistir, cierre):
    return {
        "tomar_analisis": lambda: trabajo_base(),
        "perfil_por_id": lambda _id: perfil(),
        "registrar_acceso": lambda *_a: None,
        "descargar_origen": lambda _ids: [],
        "buscar_vecinos": lambda _ids: [],
        "llamar_pixelguard": llamar_pixelguard,
        "validar": lambda *_a, **_k: None,
        "persistir": persistir,
        "completar": lambda _id: cierre.append(("completar",)),
        "reintentar": lambda aid, cod, msg: cierre.append(("reintentar", cod)),
        "marcar_incompleto": lambda aid, cod, msg: cierre.append(("incompleto", cod)),
    }


def test_guarda_en_persistencia_cierra_incompleto_sin_reintentos_inutiles():
    from test_frontera_pixelguard import resultado_valido

    cierre: list = []

    def persistir(*_a, **_k):
        raise traducir_error_sql(_ErrorSql("senal_valor_ausente: c2pa_valida exige valor_bool"))

    p = perfil()
    decision = procesar_corrida(_deps_legado(lambda *_a: resultado_valido(p), persistir, cierre))
    assert decision.accion == "marcar_analisis_incompleto"
    assert cierre == [("incompleto", "senal_valor_ausente")]
    assert decidir_tratamiento(
        traducir_error_sql(_ErrorSql("senal_valor_ausente: x"))) == "marcar_analisis_incompleto"


def test_corrida_incompleta_deja_rastro_en_el_log(caplog):
    cierre: list = []
    outcome = OutcomeCorrida(estado="incompleta", error=ErrorCorrida(
        codigo="senal_bloqueante_no_calculable", mensaje="hash_coincide no calculable"))
    with caplog.at_level(logging.WARNING, logger="qtpillo_worker.orquestacion.analisis"):
        decision = procesar_corrida(_deps_legado(
            lambda *_a: outcome, lambda *_a, **_k: None, cierre))
    assert decision.accion == "marcar_analisis_incompleto"
    assert cierre == [("incompleto", "senal_bloqueante_no_calculable")]
    assert "corrida_incompleta" in caplog.text
    assert "codigo=senal_bloqueante_no_calculable" in caplog.text


def test_piso_de_senales_cierra_incompleto_con_su_codigo():
    from qtpillo_pixelguard.contratos import SenalesInsuficientes

    cierre: list = []

    def motor(*_a):
        raise SenalesInsuficientes("senales_insuficientes: 5 evaluadas, mínimo 6")

    decision = procesar_corrida(_deps_legado(motor, lambda *_a, **_k: None, cierre))
    assert decision.accion == "marcar_analisis_incompleto"
    assert cierre == [("incompleto", "senales_insuficientes")]


def test_error_sin_codigo_conserva_el_codigo_generico():
    cierre: list = []

    def motor(*_a):
        raise RuntimeError("fallo inesperado")

    decision = procesar_corrida(_deps_legado(motor, lambda *_a, **_k: None, cierre))
    assert decision.accion == "reintentar_analisis"
    assert cierre == [("reintentar", "error_ejecucion")]


# ------------------------------------ T18c: gps_en_ciudad / exif_gps_desvio cableados
def test_productor_motor_reglas_resuelve_senales_de_ubicacion():
    perfil_ubicacion = SimpleNamespace(
        productores_por_etapa={"motor_reglas": [ProductorDeclaracion(
            productor_id="motor-reglas-pico-placa", modelo_id=MODELO,
            modelo_clave="motor-reglas-pico-placa",
            senales_esperadas=("gps_en_ciudad", "exif_gps_desvio"),
        )]},
        recaptura=None, ia_generada=None, splicing=None,
    )
    fabricados = construir_productores_por_etapa(perfil_ubicacion, {})
    salida = fabricados["motor_reglas"][0].callable({EV1: {
        "metadatos": {"gps_lat": 6.2442, "gps_lon": -75.5812, "ciudad_asignada": True},
        "origen_dato": "real"}})
    claves = {m["clave"]: m["estado"] for m in salida["mediciones_por_evidencia"][EV1]}
    assert claves == {"gps_en_ciudad": "evaluada", "exif_gps_desvio": "omitida"}


class _CursorMetadatos:
    description = (("mime",),)

    def __init__(self, registro, fila):
        self.registro, self.fila = registro, fila

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def execute(self, sql, params=()):
        self.registro.append(" ".join(sql.split()))

    def fetchone(self):
        return self.fila


@pytest.mark.parametrize("asignada", [True, False])
def test_metadatos_llevan_el_hecho_de_ciudad_asignada(asignada):
    registro: list = []
    fila = {"mime": "image/jpeg", "origen_captura": "live", "latitud": 6.2442,
            "longitud": -75.5812, "ciudad_asignada": asignada}
    worker = PostgresWorker("postgres://test", connect=lambda _u: _ConexionCola(
        _CursorMetadatos(registro, fila)))
    metadatos = worker.metadatos_por_evidencia([EV1])[0]
    assert "(r.ciudad_id is not null) as ciudad_asignada" in registro[0]
    # False sobrevive al filtro de nulos: «fuera de toda ciudad» es un hecho.
    assert metadatos["ciudad_asignada"] is asignada


# --------------------- T18c: contexto sin precisión GPS (calendario independiente)
@pytest.mark.parametrize("datos_gps", [
    {"latitud": 6.25, "longitud": -75.56, "precision_gps_m": None},   # PWA sin accuracy
    {"latitud": 6.25, "longitud": -75.56, "precision_gps_m": 500},    # precisión fuera de rango
    {"latitud": None, "longitud": None, "precision_gps_m": None},     # sin GPS
])
def test_contexto_sin_ubicacion_valida_conserva_el_calendario(datos_gps):
    from datetime import datetime

    from qtpillo_worker.orquestacion.contexto import CoordinadorContexto

    objetivo = datetime(2026, 9, 17, 17, tzinfo=UTC)
    llamadas: list = []

    class _SinRed:
        def consultar(self, *_a):
            llamadas.append("red")
            raise AssertionError("sin ubicación válida no se consulta red")

    contexto = CoordinadorContexto(
        open_meteo=_SinRed(), overpass=_SinRed(), reloj=lambda: objetivo,
    ).preparar({**datos_gps, "capturado_en": objetivo, "recibido_en": objetivo,
                "timezone": "America/Bogota"})
    fuentes = {f["nombre"]: f for f in contexto["fuentes"]}
    # El calendario depende del instante y la ciudad, no del punto GPS.
    assert fuentes["calendario"]["estado"] == "real"
    assert contexto["hora_local"] is not None and contexto["es_dia_habil"] is not None
    assert fuentes["solar"]["estado"] == "no_aplicable"
    assert fuentes["solar"]["causa"] == "precondicion_ubicacion"
    assert contexto["elevacion_solar_deg"] is None
    assert llamadas == []
