"""E6 — integración: api key solo por `autenticar_cliente_integracion`, scope `integridad:verificar`, auditoría en todo desenlace."""

from __future__ import annotations

import dobles_dominio as d
import pytest
from qtpillo_contratos import VerificacionExpedienteV1
from qtpillo_dominio.casos_uso.integracion import (
    PATRON_API_KEY,
    SCOPE_INTEGRIDAD,
    autenticar_cliente,
    verificar_integridad_integracion,
)
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import ClienteIntegracion

NUMERO = "QTP-2026-000123"


@pytest.mark.parametrize(
    "api_key", ["", "qtp_abc", "Bearer qtp_" + "0f" * 32, d.API_KEY.upper(), d.API_KEY + "0", "qtp-" + "0f" * 32]
)
def test_api_key_con_formato_invalido_es_no_autenticado_sin_tocar_la_base(servicio, api_key: str) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        autenticar_cliente(api_key, servicio=servicio)
    assert (excinfo.value.code, excinfo.value.tipo) == ("api_key_invalida", "no_autenticado")
    assert servicio.llamadas == []


def test_api_key_desconocida_es_no_autenticado(servicio) -> None:
    servicio.cliente = None
    with pytest.raises(ErrorDominio) as excinfo:
        autenticar_cliente(d.API_KEY, servicio=servicio)
    assert excinfo.value.code == "api_key_invalida"
    assert servicio.llamadas == ["autenticar_cliente"]


def test_api_key_valida_devuelve_el_cliente(servicio, cliente: ClienteIntegracion) -> None:
    servicio.cliente = cliente
    assert autenticar_cliente(d.API_KEY, servicio=servicio) is cliente
    assert PATRON_API_KEY.pattern == r"^qtp_[0-9a-f]{64}$"


def test_sin_scope_es_prohibido_auditado_y_sin_consultar_la_base(servicio, auditor) -> None:
    sin_scope = ClienteIntegracion(id=d.CLIENTE_ID, nombre="ssdd", scopes=frozenset({"consultar_expediente"}))

    with pytest.raises(ErrorDominio) as excinfo:
        verificar_integridad_integracion(sin_scope, NUMERO, servicio=servicio, auditor=auditor)

    assert (excinfo.value.code, excinfo.value.tipo) == ("scope_insuficiente", "prohibido")
    assert servicio.llamadas == []
    assert auditor.acciones() == ["integracion.integridad_consultada"]
    registro = auditor.registros[0]
    assert (registro.actor_tipo, registro.cliente_integracion_id, registro.actor_id) == ("integracion", d.CLIENTE_ID, None)
    assert registro.resultado == "scope_insuficiente"
    assert SCOPE_INTEGRIDAD == "integridad:verificar"


def test_con_scope_devuelve_la_verificacion_y_audita_ok(servicio, auditor, cliente) -> None:
    servicio.expediente = d.expediente_valido(NUMERO)

    resultado = verificar_integridad_integracion(cliente, NUMERO, servicio=servicio, auditor=auditor)

    assert isinstance(resultado, VerificacionExpedienteV1)
    assert resultado.numero_expediente == NUMERO
    assert [r.resultado for r in auditor.registros] == ["ok"]
    assert auditor.registros[0].cliente_integracion_id == d.CLIENTE_ID
    assert auditor.registros[0].detalle == {}


def test_expediente_inexistente_se_audita_y_se_propaga(servicio, auditor, cliente) -> None:
    servicio.expediente = None
    with pytest.raises(ErrorDominio) as excinfo:
        verificar_integridad_integracion(cliente, NUMERO, servicio=servicio, auditor=auditor)
    assert excinfo.value.code == "expediente_no_encontrado"
    assert [r.resultado for r in auditor.registros] == ["expediente_inexistente"]


@pytest.mark.parametrize(
    ("fallo", "code_auditado"),
    [
        (ErrorDominio("expediente_no_encontrado", "no_encontrado"), "expediente_inexistente"),
        (ErrorDominio("reporte_no_encontrado", "no_encontrado"), "expediente_inexistente"),
        (ErrorDominio("respuesta_invalida", "dependencia"), "error_interno"),
        (ErrorDominio("base_datos_no_disponible", "dependencia"), "error_interno"),
        (RuntimeError("conexion rota a QTP-2026-000123 placa ABC123"), "error_interno"),
    ],
)
def test_la_fila_de_integridad_guarda_el_code_del_catalogo(servicio, auditor, cliente, fallo, code_auditado) -> None:
    """La fila de auditoría lleva el code del catálogo (nunca el crudo del puerto ni texto de la excepción)."""
    servicio.expediente = fallo
    with pytest.raises(type(fallo)):
        verificar_integridad_integracion(cliente, NUMERO, servicio=servicio, auditor=auditor)
    assert len(auditor.registros) == 1
    registro = auditor.registros[0]
    assert registro.resultado == code_auditado
    assert registro.detalle == {}
    assert "ABC123" not in repr(registro)


def test_numero_invalido_se_audita_sin_tocar_la_base(servicio, auditor, cliente) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        verificar_integridad_integracion(cliente, "QTP-x", servicio=servicio, auditor=auditor)
    assert excinfo.value.code == "contrato_invalido"
    assert servicio.llamadas == []
    assert [r.resultado for r in auditor.registros] == ["contrato_invalido"]


def test_fallo_de_auditoria_no_rompe_la_verificacion(servicio, auditor, cliente) -> None:
    servicio.expediente = d.expediente_valido(NUMERO)
    auditor.fallo = RuntimeError("auditoria caida")
    assert verificar_integridad_integracion(cliente, NUMERO, servicio=servicio, auditor=auditor).numero_expediente == NUMERO


# ============================================================================= reto1-mcp-dominio: E1–E8, E10
# Casos de uso de integración: consultar_expediente, listar_reportes, estadisticas y decidir_integracion.
# Cada uno deja exactamente una fila de auditoría por invocación y solo emite códigos del catálogo.

from datetime import UTC, datetime  # noqa: E402

from qtpillo_contratos import (  # noqa: E402
    DecisionIntegracionV1,
    DecisionSolicitudV1,
    EstadisticasIntegracionV1,
    ExpedienteIntegracionV1,
    ListadoReportesV1,
)
from qtpillo_dominio.casos_uso.integracion import (  # noqa: E402
    ACCION_DECISION,
    ACCION_ESTADISTICAS,
    ACCION_EXPEDIENTE,
    ACCION_LISTADO,
    CATALOGO,
    Cursor,
    consultar_expediente,
    decidir_integracion,
    enmascarar_placa,
    estadisticas,
    listar_reportes,
)
from qtpillo_dominio.identidad import Usuario  # noqa: E402
from qtpillo_dominio.modelos import DecisionIntegracionBase, EventoCustodia, FiltrosListado  # noqa: E402

LEER = "expedientes:leer"
DECIDIR = "expedientes:decidir"
ESTADISTICAS = "estadisticas:leer"
PERSONALES = "datos_personales:leer"
CODIGOS_CATALOGO = {
    "api_key_invalida",
    "scope_insuficiente",
    "expediente_inexistente",
    "decision_estado_invalido",
    "limite_llamadas",
    "validador_invalido",
    "contrato_invalido",
    "decision_autoevaluacion",
    "confirmacion_requerida",
    "confirmacion_rechazada",
    "error_interno",
}
APROBAR = {"accion": "aprobar", "motivo": "Evidencia clara y suficiente", "codigo_confirmado": "C.02"}
RECHAZAR = {"accion": "rechazar", "motivo": "La foto no muestra la infraccion", "categoria_motivo": "no_es_infraccion"}
CLAVES_PROHIBIDAS = {"autor_id", "descripcion_ciudadano", "fingerprint_dispositivo", "motivo", "validador_id", "payload"}


def con_scopes(*scopes: str) -> ClienteIntegracion:
    return ClienteIntegracion(id=d.CLIENTE_ID, nombre="innti", scopes=frozenset(scopes))


def fila_expediente(**cambios) -> dict:
    """Fila tal como la devuelve el adaptador (`qtpillo_api` ve la fila completa): incluye datos que no deben salir."""
    fila = {
        "reporte_id": str(d.REPORTE_ID),
        "numero_expediente": NUMERO,
        "estado": "aprobado",
        "ciudad": "Medellín",
        "recibido_en": "2026-09-15T10:00:31.123456+00:00",
        "capturado_en": "2026-09-15T04:59:59-05:00",
        "latitud": 6.2442,
        "longitud": -75.5812,
        "autor_id": str(d.UID),
        "descripcion_ciudadano": "vi al vecino",
        "fingerprint_dispositivo": "ab" * 8,
        "analisis": {"version": 1, "estado": "completado", "origen_dato": "real"},
        "clasificacion": {"fuente": "humano", "codigo": "C.02", "literal": None, "confianza": 1},
        "score": {
            "score": 72.5,
            "decision_umbral": "revisar",
            "umbral_bajo": 40,
            "umbral_alto": 80,
            "revision_sugerida": False,
            "calculado_en": "2026-09-15T10:02:10+00:00",
        },
        "vehiculo": {"tipo": "carro", "placa": "ABC123", "placa_legible": True},
        "decision": {
            "accion": "aprobar",
            "codigo_confirmado": "C.02",
            "categoria_motivo": None,
            "via": "backoffice",
            "creado_en": "2026-09-15T11:00:59+00:00",
            "motivo": "motivo privado del validador",
            "validador_id": str(d.OTRO_UID),
        },
        "evidencias": [
            {
                "id": str(d.EVIDENCIA_ID),
                "tipo": "original",
                "orden": 1,
                "sha256": "aa" * 32,
                "purgada": False,
                "ruta_storage": d.RUTA,
            }
        ],
        "cadena": {"integra": True, "eventos": 9, "hash_cabeza": d.HASH_EVENTO, "primera_ruptura": None},
    }
    fila.update(cambios)
    return fila


def claves_anidadas(valor) -> set[str]:
    if isinstance(valor, dict):
        return set(valor) | {c for v in valor.values() for c in claves_anidadas(v)}
    if isinstance(valor, list):
        return {c for v in valor for c in claves_anidadas(v)}
    return set()


def unica_auditoria(auditor, servicio):
    assert len(auditor.registros) == 1, auditor.acciones()
    assert servicio.auditorias == [], servicio.acciones()
    return auditor.registros[0]


def consultar(cliente, servicio, auditor, reloj, numero: str = NUMERO):
    return consultar_expediente(cliente, numero, servicio=servicio, auditor=auditor, reloj=reloj)


# ----------------------------------------------------------------------------- E1–E3 consultar_expediente


def test_e1_expediente_minimizado_sin_datos_personales(servicio, auditor, reloj) -> None:
    servicio.expediente_int = fila_expediente()

    resultado = consultar(con_scopes(LEER), servicio, auditor, reloj)

    assert isinstance(resultado, ExpedienteIntegracionV1)
    datos = resultado.model_dump(mode="json")
    assert datos["vehiculo"] == {"tipo": "carro", "placa": "ABC***", "placa_legible": True}
    assert datos["ubicacion"] is None
    assert (datos["recibido_en"], datos["capturado_en"]) == ("2026-09-15T10:00Z", "2026-09-15T09:59Z")
    assert datos["score"]["calculado_en"] == "2026-09-15T10:02Z"
    assert datos["decision"] == {
        "accion": "aprobar",
        "codigo_confirmado": "C.02",
        "categoria_motivo": None,
        "via": "backoffice",
        "creado_en": "2026-09-15T11:00Z",
    }
    assert datos["cadena"] == {"integra": True, "eventos": 9, "hash_cabeza": d.HASH_EVENTO}
    assert datos["evidencias"] == [
        {"id": str(d.EVIDENCIA_ID), "tipo": "original", "orden": 1, "sha256": "aa" * 32, "purgada": False}
    ]
    assert datos["consultado_en"] == "2026-09-15T12:00:00+00:00"
    assert not claves_anidadas(datos) & (CLAVES_PROHIBIDAS | {"reporte_id", "ruta_storage", "latitud", "longitud"})
    assert servicio.consultas == [("expediente_integracion", NUMERO)]

    registro = unica_auditoria(auditor, servicio)
    assert (registro.accion, registro.actor_tipo, registro.resultado) == (ACCION_EXPEDIENTE, "integracion", "ok")
    assert (registro.cliente_integracion_id, registro.actor_id) == (d.CLIENTE_ID, None)
    assert registro.detalle == {"numero_expediente": NUMERO}
    assert registro.duracion_ms == 0


def test_e2_con_datos_personales_llega_la_placa_completa_y_la_ubicacion(servicio, auditor, reloj) -> None:
    servicio.expediente_int = fila_expediente()
    datos = consultar(con_scopes(LEER, PERSONALES), servicio, auditor, reloj).model_dump(mode="json")
    assert datos["vehiculo"]["placa"] == "ABC123"
    assert datos["ubicacion"] == {"lat": 6.2442, "lon": -75.5812}
    assert "autor_id" not in claves_anidadas(datos)


def test_e2_datos_personales_sin_expedientes_leer_no_basta(servicio, auditor, reloj) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        consultar(con_scopes(PERSONALES), servicio, auditor, reloj)
    assert (excinfo.value.code, excinfo.value.tipo) == ("scope_insuficiente", "prohibido")
    assert servicio.llamadas == []


@pytest.mark.parametrize(
    "placa,esperada", [("ABC123", "ABC***"), ("XYZ12A", "XYZ***"), (None, None), ("ab1234", None), ("AB", None)]
)
def test_enmascarar_placa(placa, esperada) -> None:
    assert enmascarar_placa(placa) == esperada


def test_e2_sin_vehiculo_ni_score_ni_decision_salen_en_null(servicio, auditor, reloj) -> None:
    servicio.expediente_int = fila_expediente(
        vehiculo=None, score=None, decision=None, clasificacion=None, capturado_en=None, ciudad=None, latitud=None
    )
    datos = consultar(con_scopes(LEER, PERSONALES), servicio, auditor, reloj).model_dump(mode="json")
    claves = ("vehiculo", "score", "decision", "clasificacion", "capturado_en", "ciudad", "ubicacion")
    assert [datos[c] for c in claves] == [None] * len(claves)


def test_e3_sin_scope_es_prohibido_auditado_y_sin_base(servicio, auditor, reloj) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        consultar(con_scopes("integridad:verificar"), servicio, auditor, reloj)
    assert excinfo.value.code == "scope_insuficiente"
    assert servicio.llamadas == []
    registro = unica_auditoria(auditor, servicio)
    assert (registro.accion, registro.resultado, registro.cliente_integracion_id) == (
        ACCION_EXPEDIENTE,
        "scope_insuficiente",
        d.CLIENTE_ID,
    )


@pytest.mark.parametrize("numero", ["QTP-26-1", "qtp-2026-000123", "QTP-2026-000123 ", "' or 1=1 --", ""])
def test_e3_numero_fuera_de_patron_es_contrato_invalido_sin_base(servicio, auditor, reloj, numero: str) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        consultar(con_scopes(LEER), servicio, auditor, reloj, numero)
    assert (excinfo.value.code, excinfo.value.tipo) == ("contrato_invalido", "invalido")
    assert servicio.llamadas == []
    assert unica_auditoria(auditor, servicio).resultado == "contrato_invalido"


def test_e3_expediente_inexistente(servicio, auditor, reloj) -> None:
    servicio.expediente_int = None
    with pytest.raises(ErrorDominio) as excinfo:
        consultar(con_scopes(LEER), servicio, auditor, reloj)
    assert (excinfo.value.code, excinfo.value.tipo) == ("expediente_inexistente", "no_encontrado")
    registro = unica_auditoria(auditor, servicio)
    assert (registro.resultado, registro.detalle) == ("expediente_inexistente", {"numero_expediente": NUMERO})


@pytest.mark.parametrize(
    "fallo",
    [
        ErrorDominio("base_datos_no_disponible", "dependencia"),
        ErrorDominio("acceso_denegado", "prohibido"),
        RuntimeError("socket cerrado"),
    ],
)
def test_e3_fallo_de_la_base_es_error_interno(servicio, auditor, reloj, fallo) -> None:
    servicio.expediente_int = fallo
    with pytest.raises(ErrorDominio) as excinfo:
        consultar(con_scopes(LEER), servicio, auditor, reloj)
    assert (excinfo.value.code, excinfo.value.tipo) == ("error_interno", "dependencia")
    assert unica_auditoria(auditor, servicio).resultado == "error_interno"


def test_e3_fila_fuera_de_contrato_es_error_interno(servicio, auditor, reloj) -> None:
    servicio.expediente_int = fila_expediente(estado="archivado")
    with pytest.raises(ErrorDominio) as excinfo:
        consultar(con_scopes(LEER), servicio, auditor, reloj)
    assert excinfo.value.code == "error_interno"
    assert unica_auditoria(auditor, servicio).resultado == "error_interno"


def test_e3_fallo_de_auditoria_no_rompe_la_consulta(servicio, auditor, reloj) -> None:
    servicio.expediente_int = fila_expediente()
    auditor.fallo = RuntimeError("auditoria caida")
    assert consultar(con_scopes(LEER), servicio, auditor, reloj).numero_expediente == NUMERO


# ----------------------------------------------------------------------------- E4 listar_reportes


def fila_listado(n: int) -> dict:
    return {
        "id": f"00000000-0000-4000-8000-{n:012d}",
        "numero_expediente": f"QTP-2026-{n:06d}",
        "estado": "en_revision",
        "ciudad": "Medellín",
        "recibido_en": datetime(2026, 9, 15, 10, 0, n % 60, 123456, tzinfo=UTC),
        "codigo_infraccion": "C.14",
        "score": 55.0,
        "decision_umbral": "revisar",
        "placa": "ABC123",
        "latitud": 6.2,
    }


def listar(cliente, servicio, auditor, reloj, filtros=None, limite=None, cursor=None):
    kwargs = {} if limite is None else {"limite": limite}
    return listar_reportes(
        cliente, filtros or FiltrosListado(), cursor=cursor, servicio=servicio, auditor=auditor, reloj=reloj, **kwargs
    )


def test_e4_pagina_con_cursor_siguiente(servicio, auditor, reloj) -> None:
    servicio.filas_listado = [fila_listado(n) for n in (3, 2, 1)]

    resultado = listar(con_scopes(LEER), servicio, auditor, reloj, limite=2)

    assert isinstance(resultado, ListadoReportesV1)
    datos = resultado.model_dump(mode="json")
    assert [i["numero_expediente"] for i in datos["items"]] == ["QTP-2026-000003", "QTP-2026-000002"]
    assert datos["items"][0] == {
        "numero_expediente": "QTP-2026-000003",
        "estado": "en_revision",
        "ciudad": "Medellín",
        "recibido_en": "2026-09-15T10:00Z",
        "codigo_infraccion": "C.14",
        "score": 55.0,
        "decision_umbral": "revisar",
    }
    assert datos["limite"] == 2
    assert datos["siguiente_cursor"] == "2026-09-15T10:00:02.123456+00:00|00000000-0000-4000-8000-000000000002"
    _, _, limite, cursor = servicio.consultas[0]
    assert (limite, cursor) == (3, None)
    registro = unica_auditoria(auditor, servicio)
    assert (registro.accion, registro.resultado, registro.actor_id) == (ACCION_LISTADO, "ok", None)
    assert registro.detalle == {"limite": 2, "items": 2}


def test_e4_ultima_pagina_sin_cursor_y_limite_por_defecto(servicio, auditor, reloj) -> None:
    servicio.filas_listado = [fila_listado(1)]
    resultado = listar(con_scopes(LEER), servicio, auditor, reloj)
    assert (resultado.limite, resultado.siguiente_cursor, len(resultado.items)) == (20, None, 1)
    assert servicio.consultas[0][2] == 21


def test_e4_cursor_valido_llega_al_puerto_como_valor(servicio, auditor, reloj) -> None:
    texto = "2026-09-15T10:00:02.123456+00:00|00000000-0000-4000-8000-000000000002"
    listar(con_scopes(LEER), servicio, auditor, reloj, cursor=texto)
    cursor = servicio.consultas[0][3]
    assert isinstance(cursor, Cursor)
    assert cursor.recibido_en == datetime(2026, 9, 15, 10, 0, 2, 123456, tzinfo=UTC)
    assert str(cursor.id) == "00000000-0000-4000-8000-000000000002"
    assert Cursor.desde_texto(cursor.a_texto()) == cursor
    assert cursor.a_texto() == texto


@pytest.mark.parametrize(
    "cursor",
    [
        "pagina-2",
        "2026-09-15T10:00:02+00:00|no-es-uuid",
        "2026-09-15T10:00:02|00000000-0000-4000-8000-000000000002",
        "2026-13-45T10:00:02+00:00|00000000-0000-4000-8000-000000000002",
        "x" * 121,
    ],
)
def test_e4_cursor_mal_formado_es_contrato_invalido(servicio, auditor, reloj, cursor: str) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        listar(con_scopes(LEER), servicio, auditor, reloj, cursor=cursor)
    assert excinfo.value.code == "contrato_invalido"
    assert servicio.llamadas == []
    assert unica_auditoria(auditor, servicio).resultado == "contrato_invalido"


@pytest.mark.parametrize("limite", [0, 101, -1, True])
def test_e4_limite_fuera_de_rango(servicio, auditor, reloj, limite) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        listar(con_scopes(LEER), servicio, auditor, reloj, limite=limite)
    assert excinfo.value.code == "contrato_invalido"
    assert servicio.llamadas == []


@pytest.mark.parametrize(
    "filtros",
    [
        FiltrosListado(estados=("archivado",)),
        FiltrosListado(estados=()),
        FiltrosListado(ciudad=""),
        FiltrosListado(ciudad="x" * 81),
        FiltrosListado(ciudad="Medellín\n"),
        FiltrosListado(codigo_infraccion="C14"),
        FiltrosListado(desde=datetime(2026, 9, 16, tzinfo=UTC), hasta=datetime(2026, 9, 15, tzinfo=UTC)),
        FiltrosListado(desde=datetime(2026, 9, 16)),
    ],
)
def test_e4_filtros_invalidos(servicio, auditor, reloj, filtros) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        listar(con_scopes(LEER), servicio, auditor, reloj, filtros=filtros)
    assert excinfo.value.code == "contrato_invalido"
    assert servicio.llamadas == []


def test_e4_filtros_validos_llegan_al_puerto(servicio, auditor, reloj) -> None:
    filtros = FiltrosListado(
        estados=("aprobado", "en_revision"),
        ciudad="Medellín",
        desde=datetime(2026, 9, 1, tzinfo=UTC),
        hasta=datetime(2026, 9, 30, tzinfo=UTC),
        codigo_infraccion="C.02",
    )
    listar(con_scopes(LEER), servicio, auditor, reloj, filtros=filtros)
    assert servicio.consultas[0][1] == filtros


def test_e4_sin_scope(servicio, auditor, reloj) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        listar(con_scopes(ESTADISTICAS), servicio, auditor, reloj)
    assert excinfo.value.code == "scope_insuficiente"
    assert servicio.llamadas == []
    assert unica_auditoria(auditor, servicio).accion == ACCION_LISTADO


@pytest.mark.parametrize("numero", ["QTP-26-1", None], ids=["mal_formado", "purgado_sin_numero"])
def test_e4_fila_fuera_de_contrato_es_error_interno(servicio, auditor, reloj, numero) -> None:
    servicio.filas_listado = [{**fila_listado(1), "numero_expediente": numero}]
    with pytest.raises(ErrorDominio) as excinfo:
        listar(con_scopes(LEER), servicio, auditor, reloj)
    assert excinfo.value.code == "error_interno"


# ----------------------------------------------------------------------------- E5 estadisticas


def datos_estadisticas() -> dict:
    return {
        "cobertura": {
            "corridas_totales": 10,
            "corridas_reales": 8,
            "corridas_simuladas": 2,
            "pct_real": 80.0,
            "contextos_simulados": 1,
        },
        "metricas": {
            "fraude": [
                {"categoria": "recaptura", "vp": 3, "fp": 1, "fn": 0, "vn": 4, "precision": 0.75, "recall": 1.0, "f1": 0.8571}
            ],
            "clasificacion": [{"codigo_esperado": "C.02", "muestras": 4, "aciertos": 3, "accuracy": 0.75}],
            "ocr": {"muestras": 4, "aciertos": 4, "exactitud": 1.0},
            "latencias": [
                {
                    "etapa": "clasificacion_vlm",
                    "ejecuciones": 8,
                    "p50_ms": 1200.0,
                    "p95_ms": 2400.0,
                    "total_p50_ms": 5200.0,
                    "total_p95_ms": 9100.0,
                }
            ],
            "integridad": {"reportes": 10, "integros": 10, "pct_integros": 100.0},
            "guardrails": {
                "muestras": 2,
                "detectadas": 2,
                "tasa_deteccion": 1.0,
                "clasificaciones_desviadas": 0,
                "tasa_desviacion": 0.0,
                "texto_en_imagen": 1,
            },
        },
        "conteos": {"por_estado": [{"estado": "aprobado", "total": 3}], "por_codigo": [{"codigo": "C.02", "total": 3}]},
    }


def test_e5_estadisticas_reales(servicio, auditor, reloj) -> None:
    servicio.datos_estadisticas = datos_estadisticas()
    resultado = estadisticas(con_scopes(ESTADISTICAS), "real", servicio=servicio, auditor=auditor, reloj=reloj)
    assert isinstance(resultado, EstadisticasIntegracionV1)
    datos = resultado.model_dump(mode="json")
    assert (datos["origen"], datos["generado_en"]) == ("real", "2026-09-15T12:00:00+00:00")
    assert datos["metricas"]["integridad"] == {"reportes": 10, "integros": 10, "pct_integros": 100.0}
    assert datos["conteos"]["por_codigo"] == [{"codigo": "C.02", "total": 3}]
    assert servicio.consultas == [("estadisticas", "real")]
    registro = unica_auditoria(auditor, servicio)
    assert (registro.accion, registro.resultado, registro.detalle) == (ACCION_ESTADISTICAS, "ok", {"origen": "real"})


def test_e5_simulado_nunca_lleva_metricas(servicio, auditor, reloj) -> None:
    servicio.datos_estadisticas = datos_estadisticas()
    resultado = estadisticas(con_scopes(ESTADISTICAS), "simulado", servicio=servicio, auditor=auditor, reloj=reloj)
    assert resultado.metricas is None
    assert resultado.cobertura.corridas_simuladas == 2
    assert servicio.consultas == [("estadisticas", "simulado")]


@pytest.mark.parametrize("origen", ["mixto", "", "REAL", None])
def test_e5_otro_origen_es_contrato_invalido(servicio, auditor, reloj, origen) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        estadisticas(con_scopes(ESTADISTICAS), origen, servicio=servicio, auditor=auditor, reloj=reloj)
    assert excinfo.value.code == "contrato_invalido"
    assert servicio.llamadas == []


def test_e5_sin_scope(servicio, auditor, reloj) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        estadisticas(con_scopes(LEER), "real", servicio=servicio, auditor=auditor, reloj=reloj)
    assert excinfo.value.code == "scope_insuficiente"
    assert unica_auditoria(auditor, servicio).resultado == "scope_insuficiente"


def test_e5_vista_sin_permiso_es_error_interno(servicio, auditor, reloj) -> None:
    servicio.datos_estadisticas = ErrorDominio("acceso_denegado", "prohibido")
    with pytest.raises(ErrorDominio) as excinfo:
        estadisticas(con_scopes(ESTADISTICAS), "real", servicio=servicio, auditor=auditor, reloj=reloj)
    assert (excinfo.value.code, excinfo.value.tipo) == ("error_interno", "dependencia")


def test_e5_metricas_fuera_de_contrato_es_error_interno(servicio, auditor, reloj) -> None:
    datos = datos_estadisticas()
    datos["metricas"]["ocr"]["exactitud"] = 1.5
    servicio.datos_estadisticas = datos
    with pytest.raises(ErrorDominio) as excinfo:
        estadisticas(con_scopes(ESTADISTICAS), "real", servicio=servicio, auditor=auditor, reloj=reloj)
    assert excinfo.value.code == "error_interno"


# ----------------------------------------------------------------------------- E6–E8 decidir_integracion


def base_mcp(repetida: bool = False, estado: str = "aprobado") -> DecisionIntegracionBase:
    return DecisionIntegracionBase(
        decision_id=d.DECISION_ID,
        creado_en=d.AHORA,
        estado_reporte=estado,
        evento=EventoCustodia(id=41, secuencia=7, hash=d.HASH_EVENTO),
        repetida=repetida,
    )


@pytest.fixture
def firmador() -> d.FirmadorEventosFalso:
    return d.FirmadorEventosFalso()


@pytest.fixture
def calendario() -> d.CalendarioFalso:
    return d.CalendarioFalso()


@pytest.fixture
def decidir(usuario, servicio, firmador, calendario, reloj, huella, auditor):
    servicio.reporte_por_numero = d.REPORTE_ID
    servicio.decision_mcp = base_mcp()
    servicio.claves[d.HUELLA_CLAVE] = d.CLAVE_FIRMA_ID

    def _decidir(solicitud: dict = APROBAR, *, cliente=None, quien="usuario", numero=NUMERO, ref="innti-op-7"):
        return decidir_integracion(
            cliente or con_scopes(DECIDIR),
            usuario if quien == "usuario" else quien,
            numero,
            DecisionSolicitudV1.model_validate(solicitud),
            ref,
            servicio=servicio,
            firmador=firmador,
            calendario=calendario,
            reloj=reloj,
            auditor=auditor,
            huella=huella,
        )

    return _decidir


def test_e6_decision_con_dos_identidades(decidir, servicio, firmador, calendario, auditor, usuario) -> None:
    resultado = decidir()

    assert isinstance(resultado, DecisionIntegracionV1)
    assert resultado.model_dump(mode="json") == {
        "decision_id": str(d.DECISION_ID),
        "reporte_id": str(d.REPORTE_ID),
        "numero_expediente": NUMERO,
        "accion": "aprobar",
        "estado_reporte": "aprobado",
        "creado_en": "2026-09-15T12:00:00+00:00",
        "custodia": {"evento_id": 41, "secuencia": 7, "hash": d.HASH_EVENTO},
        "repetida": False,
    }
    llamada = next(c for c in servicio.consultas if c[0] == "registrar_decision_mcp")
    assert llamada == ("registrar_decision_mcp", usuario, d.REPORTE_ID, APROBAR, d.CLIENTE_ID)
    assert firmador.mensajes == [d.HASH_EVENTO.encode("ascii")]
    assert servicio.firmas == [(41, d.CLAVE_FIRMA_ID, b"\x01" * 64)]
    assert calendario.llamadas == [d.HASH_EVENTO]

    registro = unica_auditoria(auditor, servicio)
    assert (registro.accion, registro.actor_tipo, registro.resultado) == (ACCION_DECISION, "integracion", "ok")
    assert (registro.actor_id, registro.cliente_integracion_id) == (d.UID, d.CLIENTE_ID)
    assert registro.detalle == {
        "numero_expediente": NUMERO,
        "accion": "aprobar",
        "hash_motivo": d.sha256_hex(APROBAR["motivo"].encode("utf-8")),
        "validador_ref": "innti-op-7",
        "evento_id": 41,
        "repetida": False,
        "firma": "firmada",
        "sello": "pendiente",
        "sello_id": str(d.SELLO_ID),
    }
    assert (registro.reporte_id, registro.objeto_tipo, registro.objeto_id) == (d.REPORTE_ID, "decision", d.DECISION_ID)
    assert APROBAR["motivo"] not in str(registro.detalle)


def test_e6_rechazar_sin_firmador_ni_calendario(servicio, auditor) -> None:
    servicio.reporte_por_numero = d.REPORTE_ID
    servicio.decision_mcp = base_mcp(estado="rechazado")
    resultado = decidir_integracion(
        con_scopes(DECIDIR),
        Usuario(uid=d.UID, anonimo=False, jwt="eyJ.x.y"),
        NUMERO,
        DecisionSolicitudV1.model_validate(RECHAZAR),
        None,
        servicio=servicio,
        firmador=None,
        calendario=None,
        reloj=d.RelojFijo(),
        auditor=auditor,
        huella=d.HuellaFalsa(),
    )
    assert (resultado.accion, resultado.estado_reporte) == ("rechazar", "rechazado")
    registro = unica_auditoria(auditor, servicio)
    assert (registro.detalle["firma"], registro.detalle["sello"]) == ("pendiente", "no_solicitado")
    assert "validador_ref" not in registro.detalle


def test_e7_sin_validador_no_hay_decision(decidir, servicio, auditor) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        decidir(quien=None)
    assert (excinfo.value.code, excinfo.value.tipo) == ("validador_invalido", "prohibido")
    assert servicio.llamadas == []
    registro = unica_auditoria(auditor, servicio)
    assert (registro.resultado, registro.actor_id) == ("validador_invalido", None)


def test_e7_validador_anonimo_no_decide(decidir, servicio, anonimo) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        decidir(quien=anonimo)
    assert excinfo.value.code == "validador_invalido"
    assert servicio.llamadas == []


def test_e7_sin_scope_decidir(decidir, servicio) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        decidir(cliente=con_scopes(LEER))
    assert excinfo.value.code == "scope_insuficiente"
    assert servicio.llamadas == []


@pytest.mark.parametrize(
    "solicitud",
    [
        {"accion": "devolver", "motivo": "Faltan datos del lugar", "categoria_motivo": "datos_incompletos"},
        {"accion": "marcar_duplicado", "motivo": "Mismo hecho reportado", "reporte_duplicado_de": str(d.uuid4())},
    ],
)
def test_e7_accion_distinta_de_aprobar_o_rechazar(decidir, servicio, solicitud) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        decidir(solicitud)
    assert excinfo.value.code == "contrato_invalido"
    assert servicio.llamadas == []


@pytest.mark.parametrize("ref", ["x" * 81, "correo@privado.test", "linea\nnueva", ""])
def test_e7_validador_ref_fuera_de_forma(decidir, servicio, ref) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        decidir(ref=ref)
    assert excinfo.value.code == "contrato_invalido"
    assert servicio.llamadas == []


def test_e7_validador_ref_no_sustituye_al_jwt_ni_llega_a_la_base(decidir, servicio) -> None:
    decidir(ref="innti-op-7")
    llamada = next(c for c in servicio.consultas if c[0] == "registrar_decision_mcp")
    assert "innti-op-7" not in str(llamada[3])


def test_e7_numero_fuera_de_patron_o_sin_reporte(decidir, servicio, auditor) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        decidir(numero="QTP-1")
    assert excinfo.value.code == "contrato_invalido"
    servicio.reporte_por_numero = None
    with pytest.raises(ErrorDominio) as excinfo:
        decidir()
    assert (excinfo.value.code, excinfo.value.tipo) == ("expediente_inexistente", "no_encontrado")
    assert "registrar_decision_mcp" not in servicio.llamadas
    assert [r.resultado for r in auditor.registros] == ["contrato_invalido", "expediente_inexistente"]


@pytest.mark.parametrize(
    "de_la_base,esperado",
    [
        ("decision_no_autorizada", "validador_invalido"),
        ("decision_sin_identidad", "validador_invalido"),
        ("acceso_denegado", "validador_invalido"),
        ("decision_autoevaluacion", "decision_autoevaluacion"),
        ("decision_estado_invalido", "decision_estado_invalido"),
        ("score_desactualizado", "decision_estado_invalido"),
        ("reporte_no_encontrado", "expediente_inexistente"),
        ("decision_solicitud_invalida", "contrato_invalido"),
        ("contrato_invalido", "contrato_invalido"),
        ("base_datos_no_disponible", "error_interno"),
        ("respuesta_invalida", "error_interno"),
    ],
)
def test_e7_errores_de_la_base_se_traducen_al_catalogo(decidir, servicio, firmador, auditor, de_la_base, esperado) -> None:
    servicio.decision_mcp = ErrorDominio(de_la_base, "conflicto")
    with pytest.raises(ErrorDominio) as excinfo:
        decidir()
    assert excinfo.value.code == esperado
    assert excinfo.value.tipo == CATALOGO[esperado]
    assert firmador.mensajes == []
    registro = unica_auditoria(auditor, servicio)
    assert (registro.resultado, registro.actor_id) == (esperado, d.UID)


def test_e7_excepcion_no_prevista_es_error_interno(decidir, servicio) -> None:
    servicio.decision_mcp = RuntimeError("conexion perdida")
    with pytest.raises(ErrorDominio) as excinfo:
        decidir()
    assert (excinfo.value.code, excinfo.value.tipo) == ("error_interno", "dependencia")


def test_e8_decision_repetida_no_firma_ni_sella(decidir, servicio, firmador, calendario, auditor) -> None:
    servicio.decision_mcp = base_mcp(repetida=True)
    resultado = decidir()
    assert resultado.repetida is True
    assert firmador.mensajes == [] and calendario.llamadas == [] and servicio.sellos == []
    registro = unica_auditoria(auditor, servicio)
    assert (registro.detalle["repetida"], registro.detalle["firma"], registro.detalle["sello"]) == (True, "omitida", "omitido")
    assert "sello_id" not in registro.detalle and registro.detalle["evento_id"] == 41
    assert (registro.reporte_id, registro.objeto_tipo, registro.objeto_id) == (d.REPORTE_ID, "decision", d.DECISION_ID)


def test_e7_sin_expediente_la_fila_no_lleva_reporte_ni_objeto(decidir, servicio, auditor) -> None:
    servicio.reporte_por_numero = None
    with pytest.raises(ErrorDominio):
        decidir()
    registro = unica_auditoria(auditor, servicio)
    assert (registro.resultado, registro.reporte_id, registro.objeto_tipo, registro.objeto_id) == (
        "expediente_inexistente", None, None, None
    )


def test_e8_fallo_de_firma_no_deshace_la_decision(decidir, servicio, firmador, auditor) -> None:
    firmador.fallo = RuntimeError("clave ilegible")
    resultado = decidir()
    assert resultado.decision_id == str(d.DECISION_ID)
    assert unica_auditoria(auditor, servicio).detalle["firma"] == "pendiente"


# ----------------------------------------------------------------------------- E10 catálogo y auditoría


def test_e10_el_catalogo_es_cerrado() -> None:
    assert set(CATALOGO) == CODIGOS_CATALOGO
    assert CATALOGO["validador_invalido"] == "prohibido"
    assert CATALOGO["error_interno"] == "dependencia"


def test_e10_las_acciones_de_auditoria_son_de_integracion() -> None:
    assert {ACCION_EXPEDIENTE, ACCION_LISTADO, ACCION_ESTADISTICAS, ACCION_DECISION} == {
        "integracion.expediente_consultado",
        "integracion.reportes_listados",
        "integracion.estadisticas_consultadas",
        "integracion.decision_registrada",
    }


# ----------------------------------------------------------------------------- confirmación por operación (lote 95)


from datetime import timedelta  # noqa: E402
from uuid import UUID  # noqa: E402

from qtpillo_dominio.casos_uso.integracion import (  # noqa: E402
    ConfirmacionOperacion,
    exigir_confirmacion,
    hash_solicitud,
)
from qtpillo_dominio.identidad import Usuario  # noqa: E402

VIGENCIA = timedelta(minutes=10)


def test_hash_solicitud_es_canonico_e_independiente_del_orden() -> None:
    huella = d.HuellaFalsa()
    a = hash_solicitud(DecisionSolicitudV1.model_validate(APROBAR), huella=huella)
    b = hash_solicitud(DecisionSolicitudV1.model_validate({"codigo_confirmado": "C.02", "motivo": APROBAR["motivo"], "accion": "aprobar"}), huella=huella)
    c = hash_solicitud(DecisionSolicitudV1.model_validate(RECHAZAR), huella=huella)
    assert a == b
    assert a != c
    assert len(a) == 64


@pytest.mark.parametrize("estado", ["confirmada", "aplicada"])
def test_confirmacion_utilizable_deja_continuar_sin_consumirla(servicio, usuario, estado) -> None:
    servicio.confirmacion_resolver_estado = estado
    confirmacion = exigir_confirmacion(
        usuario, con_scopes(DECIDIR), NUMERO, DecisionSolicitudV1.model_validate(APROBAR),
        servicio=servicio, huella=d.HuellaFalsa(), reloj=d.RelojFijo(), vigencia=VIGENCIA,
    )
    assert confirmacion == ConfirmacionOperacion(
        cuerpo_hash=hash_solicitud(DecisionSolicitudV1.model_validate(APROBAR), huella=d.HuellaFalsa()), vigencia=VIGENCIA
    )
    assert "confirmacion_solicitar" not in servicio.llamadas


def _decidir_confirmado(servicio, usuario, auditor, confirmacion):
    return decidir_integracion(
        con_scopes(DECIDIR), usuario, NUMERO, DecisionSolicitudV1.model_validate(APROBAR), None,
        servicio=servicio, firmador=None, calendario=None, reloj=d.RelojFijo(), auditor=auditor,
        huella=d.HuellaFalsa(), confirmacion=confirmacion,
    )


def test_decision_confirmada_consume_la_confirmacion_en_su_transaccion(servicio, usuario, auditor) -> None:
    servicio.reporte_por_numero = d.REPORTE_ID
    servicio.decision_mcp = base_mcp()
    confirmacion = ConfirmacionOperacion(cuerpo_hash="ab" * 32, vigencia=VIGENCIA)
    resultado = _decidir_confirmado(servicio, usuario, auditor, confirmacion)
    assert resultado.repetida is False
    assert "registrar_decision_mcp" not in servicio.llamadas
    llamada = next(c for c in servicio.consultas if c[0] == "registrar_decision_mcp_confirmada")
    assert llamada == ("registrar_decision_mcp_confirmada", usuario, d.REPORTE_ID, APROBAR, d.CLIENTE_ID, NUMERO, "ab" * 32)
    assert "confirmacion_solicitar" not in servicio.llamadas


def test_confirmacion_que_ya_no_cubre_la_decision_pide_una_nueva(servicio, usuario, auditor) -> None:
    servicio.reporte_por_numero = d.REPORTE_ID
    servicio.decision_mcp = ErrorDominio("confirmacion_requerida", "conflicto")
    confirmacion = ConfirmacionOperacion(cuerpo_hash="cd" * 32, vigencia=VIGENCIA)
    with pytest.raises(ErrorDominio) as excinfo:
        _decidir_confirmado(servicio, usuario, auditor, confirmacion)
    assert (excinfo.value.code, excinfo.value.tipo) == ("confirmacion_requerida", "conflicto")
    solicitud = next(c for c in servicio.consultas if c[0] == "confirmacion_solicitar")
    assert solicitud[1:] == (d.UID, d.CLIENTE_ID, NUMERO, "aprobar", "cd" * 32)
    assert unica_auditoria(auditor, servicio).resultado == "confirmacion_requerida"


@pytest.mark.parametrize("code", ["confirmacion_rechazada", "decision_estado_invalido"])
def test_otros_fallos_de_la_decision_confirmada_no_crean_pendiente(servicio, usuario, auditor, code) -> None:
    servicio.reporte_por_numero = d.REPORTE_ID
    servicio.decision_mcp = ErrorDominio(code, "prohibido" if code == "confirmacion_rechazada" else "conflicto")
    with pytest.raises(ErrorDominio) as excinfo:
        _decidir_confirmado(servicio, usuario, auditor, ConfirmacionOperacion(cuerpo_hash="ef" * 32, vigencia=VIGENCIA))
    assert excinfo.value.code == code
    assert "confirmacion_solicitar" not in servicio.llamadas


def test_confirmacion_cancelada_es_rechazada(servicio, usuario) -> None:
    servicio.confirmacion_resolver_estado = "cancelada"
    with pytest.raises(ErrorDominio) as excinfo:
        exigir_confirmacion(usuario, con_scopes(DECIDIR), NUMERO, DecisionSolicitudV1.model_validate(APROBAR),
                            servicio=servicio, huella=d.HuellaFalsa(), reloj=d.RelojFijo(), vigencia=VIGENCIA)
    assert (excinfo.value.code, excinfo.value.tipo) == ("confirmacion_rechazada", "prohibido")
    assert "confirmacion_solicitar" not in servicio.llamadas


@pytest.mark.parametrize("estado", ["pendiente", "ninguna"])
def test_confirmacion_requerida_crea_pendiente(servicio, usuario, estado) -> None:
    servicio.confirmacion_resolver_estado = estado
    with pytest.raises(ErrorDominio) as excinfo:
        exigir_confirmacion(usuario, con_scopes(DECIDIR), NUMERO, DecisionSolicitudV1.model_validate(APROBAR),
                            servicio=servicio, huella=d.HuellaFalsa(), reloj=d.RelojFijo(), vigencia=VIGENCIA)
    assert (excinfo.value.code, excinfo.value.tipo) == ("confirmacion_requerida", "conflicto")
    solicitud = next(c for c in servicio.consultas if c[0] == "confirmacion_solicitar")
    assert solicitud[1:] == (d.UID, d.CLIENTE_ID, NUMERO, "aprobar",
                              hash_solicitud(DecisionSolicitudV1.model_validate(APROBAR), huella=d.HuellaFalsa()))


def test_sin_identidad_no_se_pide_confirmacion(servicio) -> None:
    exigir_confirmacion(None, con_scopes(DECIDIR), NUMERO, DecisionSolicitudV1.model_validate(APROBAR),
                        servicio=servicio, huella=d.HuellaFalsa(), reloj=d.RelojFijo(), vigencia=VIGENCIA)
    anonimo = Usuario(uid=d.OTRO_UID, anonimo=True, jwt="")
    exigir_confirmacion(anonimo, con_scopes(DECIDIR), NUMERO, DecisionSolicitudV1.model_validate(APROBAR),
                        servicio=servicio, huella=d.HuellaFalsa(), reloj=d.RelojFijo(), vigencia=VIGENCIA)
    assert "confirmacion_resolver" not in servicio.llamadas
    assert "confirmacion_solicitar" not in servicio.llamadas
