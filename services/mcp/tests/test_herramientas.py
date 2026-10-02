"""E4–E6, E9, E10 — las seis tools del contrato 5↔6 con `fastmcp.Client` en memoria y dobles de los puertos."""

from __future__ import annotations

import json
import re

import apoyo_mcp as a
import dobles_dominio as d
import pytest
from qtpillo_contratos import ESQUEMAS
from qtpillo_contratos.base import validador
from qtpillo_dominio.errores import ErrorDominio

from qtpillo_mcp.herramientas.guia import URI_GUIA

CLAVES = {
    "consultar_expediente": "qtpillo_contratos.expediente_integracion_v1.ExpedienteIntegracionV1",
    "listar_reportes": "qtpillo_contratos.listado_reportes_v1.ListadoReportesV1",
    "aprobar": "qtpillo_contratos.decision_integracion_v1.DecisionIntegracionV1",
    "rechazar": "qtpillo_contratos.decision_integracion_v1.DecisionIntegracionV1",
    "verificar_integridad": "qtpillo_contratos.verificacion_expediente_v1.VerificacionExpedienteV1",
    "estadisticas": "qtpillo_contratos.estadisticas_integracion_v1.EstadisticasIntegracionV1",
}
# Contrato 5↔6: argumentos exactos y obligatorios de cada tool.
ARGUMENTOS = {
    "consultar_expediente": ({"numero_expediente"}, {"numero_expediente"}),
    "listar_reportes": ({"estado", "ciudad", "desde", "hasta", "codigo_infraccion", "limite", "cursor"}, set()),
    "aprobar": (
        {"numero_expediente", "motivo", "codigo_confirmado", "literal_confirmado", "validador_jwt", "validador_ref"},
        {"numero_expediente", "motivo", "codigo_confirmado", "validador_jwt"},
    ),
    "rechazar": (
        {"numero_expediente", "motivo", "categoria_motivo", "validador_jwt", "validador_ref"},
        {"numero_expediente", "motivo", "categoria_motivo", "validador_jwt"},
    ),
    "verificar_integridad": ({"numero_expediente"}, {"numero_expediente"}),
    "estadisticas": ({"origen"}, set()),
}
SCOPES = {
    "consultar_expediente": "expedientes:leer",
    "listar_reportes": "expedientes:leer",
    "aprobar": "expedientes:decidir",
    "rechazar": "expedientes:decidir",
    "verificar_integridad": "integridad:verificar",
    "estadisticas": "estadisticas:leer",
}
PLACA_COMPLETA = re.compile(r"\b[A-Z]{3}[0-9]{3}\b")
CORREO = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+")
MOTIVO = "Placa y señal visibles en la evidencia"


def valida_contrato(tool: str, datos: dict) -> None:
    errores = list(validador(CLAVES[tool]).iter_errors(datos))
    assert errores == [], [e.message for e in errores]


def aprobar_args(**cambios) -> dict:
    argumentos = {
        "numero_expediente": a.NUMERO,
        "motivo": MOTIVO,
        "codigo_confirmado": "C.02",
        "validador_jwt": a.JWT_VALIDO,
    }
    argumentos.update(cambios)
    return argumentos


def rechazar_args(**cambios) -> dict:
    argumentos = {
        "numero_expediente": a.NUMERO,
        "motivo": "La evidencia no muestra la infracción",
        "categoria_motivo": "evidencia_insuficiente",
        "validador_jwt": a.JWT_VALIDO,
    }
    argumentos.update(cambios)
    return argumentos


# ----------------------------------------------------------------------------- E4 list_tools


@pytest.fixture
def tools(servidor) -> dict:
    return {t.name: t for t in a.ejecutar(a.listar_tools(servidor))}


def test_e4_list_tools_devuelve_exactamente_las_seis(tools) -> None:
    assert set(tools) == set(CLAVES)


@pytest.mark.parametrize("nombre", sorted(CLAVES))
def test_e4_argumentos_exactos_del_contrato(tools, nombre) -> None:
    esquema = tools[nombre].inputSchema
    propiedades, obligatorios = ARGUMENTOS[nombre]
    assert set(esquema["properties"]) == propiedades
    assert set(esquema.get("required", [])) == obligatorios


@pytest.mark.parametrize("nombre", sorted(CLAVES))
def test_e4_output_schema_es_el_contrato_literal(tools, nombre) -> None:
    assert tools[nombre].outputSchema == ESQUEMAS[CLAVES[nombre]]


@pytest.mark.parametrize("nombre", sorted(CLAVES))
def test_e4_descripcion_para_agentes(tools, nombre) -> None:
    descripcion = tools[nombre].description
    assert SCOPES[nombre] in descripcion
    assert "Ejemplo" in descripcion and "Errores" in descripcion


def test_e4_decisiones_advierten_que_un_agente_no_decide(tools) -> None:
    for nombre in ("aprobar", "rechazar"):
        assert "Un agente no decide" in tools[nombre].description
        assert "validador_jwt" in tools[nombre].description
        anotaciones = tools[nombre].annotations
        assert (anotaciones.readOnlyHint, anotaciones.destructiveHint, anotaciones.idempotentHint) == (False, True, True)
    assert "Nunca devuelve datos personales sin scope" in tools["consultar_expediente"].description


def test_e4_lecturas_anotadas_como_solo_lectura(tools) -> None:
    for nombre in ("consultar_expediente", "listar_reportes", "verificar_integridad", "estadisticas"):
        assert tools[nombre].annotations.readOnlyHint is True


def test_e10_limites_de_entrada_en_el_esquema(tools) -> None:
    aprobar = tools["aprobar"].inputSchema["properties"]
    assert aprobar["numero_expediente"]["pattern"] == r"^QTP-[0-9]{4}-[0-9]{6}$"
    assert (aprobar["motivo"]["minLength"], aprobar["motivo"]["maxLength"]) == (10, 2000)
    assert aprobar["validador_jwt"]["maxLength"] == 4096
    listar = tools["listar_reportes"].inputSchema["properties"]
    assert (listar["limite"]["minimum"], listar["limite"]["maximum"], listar["limite"]["default"]) == (1, 100, 20)
    rechazar = tools["rechazar"].inputSchema["properties"]["categoria_motivo"]
    assert "evidencia_insuficiente" in json.dumps(rechazar)


def test_guia_de_integracion_sin_datos(servidor) -> None:
    contenido = a.ejecutar(a.leer_recurso(servidor, URI_GUIA))
    guia = contenido[0].text
    assert "validador_jwt" in guia and "scope_insuficiente" in guia and "expedientes:decidir" in guia


# ----------------------------------------------------------------------------- consultar_expediente


def test_consultar_expediente_minimiza_sin_scope_de_datos_personales(llamar, servicio) -> None:
    servicio.expediente_int = a.fila_expediente()
    resultado = llamar("consultar_expediente", {"numero_expediente": a.NUMERO})
    assert resultado.is_error is False
    datos = resultado.structured_content
    valida_contrato("consultar_expediente", datos)
    assert datos["vehiculo"]["placa"] == "ABC***"
    assert datos["ubicacion"] is None
    crudo = json.dumps(datos, ensure_ascii=False) + a.texto(resultado)
    assert not PLACA_COMPLETA.search(crudo) and not CORREO.search(crudo)
    assert "autor" not in crudo and "ruta_storage" not in crudo
    assert servicio.consultas == [("expediente_integracion", a.NUMERO)]


def test_consultar_expediente_con_datos_personales(crear, servicio) -> None:
    servidor = crear(a.cliente_con("expedientes:leer", "datos_personales:leer"))
    servicio.expediente_int = a.fila_expediente()
    resultado = a.ejecutar(a.llamar(servidor, "consultar_expediente", {"numero_expediente": a.NUMERO}))
    assert resultado.structured_content["vehiculo"]["placa"] == "ABC123"
    assert resultado.structured_content["ubicacion"] == {"lat": 6.2442, "lon": -75.5812}


def test_consultar_expediente_inexistente(llamar, servicio) -> None:
    servicio.expediente_int = None
    resultado = llamar("consultar_expediente", {"numero_expediente": a.NUMERO})
    assert (resultado.is_error, a.texto(resultado)) == (True, "expediente_inexistente")


@pytest.mark.parametrize("numero", ["QTP-26-1", "qtp-2026-000123", "QTP-2026-000123; drop table", "", "x" * 200])
def test_e10_numero_fuera_de_forma_es_contrato_invalido_sin_tocar_la_base(llamar, servicio, numero) -> None:
    resultado = llamar("consultar_expediente", {"numero_expediente": numero})
    assert (resultado.is_error, a.texto(resultado)) == (True, "contrato_invalido")
    assert "expediente_integracion" not in servicio.llamadas


# ----------------------------------------------------------------------------- E5 scopes


@pytest.mark.parametrize(
    ("tool", "argumentos"),
    [
        ("consultar_expediente", {"numero_expediente": a.NUMERO}),
        ("listar_reportes", {}),
        ("aprobar", aprobar_args()),
        ("rechazar", rechazar_args()),
        ("verificar_integridad", {"numero_expediente": a.NUMERO}),
        ("estadisticas", {}),
    ],
)
def test_e5_sin_scope_es_scope_insuficiente_sin_tocar_la_base(crear, servicio, verificador_jwt, tool, argumentos) -> None:
    servidor = crear(a.cliente_con("otro:scope"))
    resultado = a.ejecutar(a.llamar(servidor, tool, argumentos))
    assert (resultado.is_error, a.texto(resultado)) == (True, "scope_insuficiente")
    assert [llamada for llamada in servicio.llamadas if llamada != "auditar"] == []
    assert verificador_jwt.tokens == []


def test_sin_cliente_es_api_key_invalida(crear, servicio) -> None:
    servidor = crear(None)
    resultado = a.ejecutar(a.llamar(servidor, "estadisticas", {}))
    assert (resultado.is_error, a.texto(resultado)) == (True, "api_key_invalida")


# ----------------------------------------------------------------------------- listar_reportes


def test_listar_reportes_con_filtros_y_cursor(llamar, servicio) -> None:
    servicio.filas_listado = [a.fila_listado(n) for n in range(1, 4)]
    resultado = llamar(
        "listar_reportes",
        {"estado": ["en_revision", "aprobado"], "ciudad": "Medellín", "codigo_infraccion": "C.14", "limite": 2,
         "desde": "2026-09-01T00:00:00Z", "hasta": "2026-09-30T00:00:00-05:00"},
    )
    assert resultado.is_error is False, a.texto(resultado)
    datos = resultado.structured_content
    valida_contrato("listar_reportes", datos)
    assert [i["numero_expediente"] for i in datos["items"]] == ["QTP-2026-000001", "QTP-2026-000002"]
    assert datos["siguiente_cursor"] is not None
    _, filtros, limite, cursor = servicio.consultas[0]
    assert (filtros.estados, filtros.ciudad, filtros.codigo_infraccion, limite, cursor) == (
        ("en_revision", "aprobado"), "Medellín", "C.14", 3, None
    )
    assert "ABC123" not in json.dumps(datos) and "latitud" not in json.dumps(datos)


def test_listar_reportes_por_defecto(llamar, servicio) -> None:
    resultado = llamar("listar_reportes", {})
    assert resultado.structured_content == {"items": [], "limite": 20, "siguiente_cursor": None}


@pytest.mark.parametrize(
    "argumentos",
    [{"limite": 0}, {"limite": 101}, {"estado": ["inventado"]}, {"codigo_infraccion": "Z.99"}, {"cursor": "x" * 121},
     {"ciudad": "x" * 81}, {"desde": "no-es-fecha"}, {"cursor": "no-es-cursor"}, {"desde": "2026-09-01T00:00:00"}],
)
def test_e10_listar_fuera_de_forma(llamar, argumentos) -> None:
    resultado = llamar("listar_reportes", argumentos)
    assert (resultado.is_error, a.texto(resultado)) == (True, "contrato_invalido")


# ----------------------------------------------------------------------------- E6 aprobar / rechazar


def test_e6_aprobar_con_validador_humano(llamar, servicio, verificador_jwt, firmador) -> None:
    servicio.claves = {d.HUELLA_CLAVE: d.CLAVE_FIRMA_ID}
    servicio.reporte_por_numero = d.REPORTE_ID
    servicio.decision_mcp = a.decision_base()
    resultado = llamar("aprobar", aprobar_args(validador_ref="operador-7"))
    assert resultado.is_error is False, a.texto(resultado)
    datos = resultado.structured_content
    valida_contrato("aprobar", datos)
    assert (datos["accion"], datos["estado_reporte"], datos["repetida"]) == ("aprobar", "aprobado", False)
    _, usuario, reporte_id, solicitud, cliente_id = servicio.consultas[-1]
    assert (usuario.uid, reporte_id, cliente_id) == (d.UID, d.REPORTE_ID, d.CLIENTE_ID)
    assert solicitud == {"accion": "aprobar", "motivo": MOTIVO, "codigo_confirmado": "C.02"}
    assert verificador_jwt.tokens == [a.JWT_VALIDO]
    assert firmador.mensajes, "la decisión nueva se firma"
    assert a.JWT_VALIDO not in json.dumps(datos) and MOTIVO not in json.dumps(datos, ensure_ascii=False)


def test_e6_aprobar_repetido_es_idempotente(llamar, servicio, firmador) -> None:
    servicio.reporte_por_numero = d.REPORTE_ID
    servicio.decision_mcp = a.decision_base(repetida=True)
    resultado = llamar("aprobar", aprobar_args())
    assert resultado.structured_content["repetida"] is True
    assert firmador.mensajes == []


def test_e6_rechazar_con_categoria(llamar, servicio) -> None:
    servicio.reporte_por_numero = d.REPORTE_ID
    servicio.decision_mcp = a.decision_base(estado="rechazado")
    resultado = llamar("rechazar", rechazar_args())
    assert resultado.is_error is False, a.texto(resultado)
    assert resultado.structured_content["accion"] == "rechazar"
    solicitud = servicio.consultas[-1][3]
    assert solicitud["categoria_motivo"] == "evidencia_insuficiente"


@pytest.mark.parametrize("tool", ["aprobar", "rechazar"])
@pytest.mark.parametrize("jwt", [a.JWT_INVALIDO, "", "x" * 10, None])
def test_e6_sin_validador_humano_es_validador_invalido(llamar, servicio, tool, jwt) -> None:
    argumentos = aprobar_args() if tool == "aprobar" else rechazar_args()
    if jwt is None:
        argumentos.pop("validador_jwt")
    else:
        argumentos["validador_jwt"] = jwt
    resultado = llamar(tool, argumentos)
    assert (resultado.is_error, a.texto(resultado)) == (True, "validador_invalido")
    assert "registrar_decision_mcp" not in servicio.llamadas


def test_jwks_caido_no_es_validador_invalido(llamar, servicio, verificador_jwt, monkeypatch) -> None:
    def caido(_token):
        raise ErrorDominio("autenticacion_no_disponible", "dependencia")

    monkeypatch.setattr(verificador_jwt, "verificar", caido)
    resultado = llamar("aprobar", aprobar_args())
    assert (resultado.is_error, a.texto(resultado)) == (True, "error_interno")
    assert "registrar_decision_mcp" not in servicio.llamadas


@pytest.mark.parametrize(
    "cambios",
    [{"motivo": "corto"}, {"motivo": "x" * 2001}, {"codigo_confirmado": "C2"}, {"validador_jwt": "x" * 4097},
     {"validador_ref": "con espacios"}, {"validador_ref": "x" * 81}, {"literal_confirmado": "ab"}],
)
def test_e10_aprobar_fuera_de_forma(llamar, servicio, cambios) -> None:
    resultado = llamar("aprobar", aprobar_args(**cambios))
    assert (resultado.is_error, a.texto(resultado)) == (True, "contrato_invalido")
    assert "registrar_decision_mcp" not in servicio.llamadas


def test_e10_rechazar_con_categoria_fuera_del_enum(llamar) -> None:
    resultado = llamar("rechazar", rechazar_args(categoria_motivo="me_cae_mal"))
    assert (resultado.is_error, a.texto(resultado)) == (True, "contrato_invalido")


@pytest.mark.parametrize(
    ("fallo", "code"),
    [
        ("decision_no_autorizada", "validador_invalido"),
        ("decision_autoevaluacion", "decision_autoevaluacion"),
        ("score_desactualizado", "decision_estado_invalido"),
        ("decision_estado_invalido", "decision_estado_invalido"),
    ],
)
def test_e9_errores_de_la_base_salen_del_catalogo(llamar, servicio, fallo, code) -> None:
    from qtpillo_dominio.errores import ErrorDominio

    servicio.reporte_por_numero = d.REPORTE_ID
    servicio.decision_mcp = ErrorDominio(fallo, "conflicto")
    resultado = llamar("aprobar", aprobar_args())
    assert (resultado.is_error, a.texto(resultado)) == (True, code)


def test_e6_expediente_inexistente_al_decidir(llamar, servicio) -> None:
    servicio.reporte_por_numero = None
    resultado = llamar("rechazar", rechazar_args())
    assert a.texto(resultado) == "expediente_inexistente"


# ----------------------------------------------------------------------------- verificar_integridad / estadisticas


def test_verificar_integridad(llamar, servicio) -> None:
    servicio.expediente = d.expediente_valido(a.NUMERO)
    resultado = llamar("verificar_integridad", {"numero_expediente": a.NUMERO})
    assert resultado.is_error is False, a.texto(resultado)
    valida_contrato("verificar_integridad", resultado.structured_content)
    assert resultado.structured_content["cadena"]["integra"] is True


def test_verificar_integridad_inexistente_usa_el_codigo_del_catalogo(llamar, servicio) -> None:
    servicio.expediente = None
    resultado = llamar("verificar_integridad", {"numero_expediente": a.NUMERO})
    assert (resultado.is_error, a.texto(resultado)) == (True, "expediente_inexistente")


@pytest.mark.parametrize("origen", ["real", "simulado"])
def test_estadisticas(llamar, servicio, origen) -> None:
    servicio.datos_estadisticas = a.datos_estadisticas()
    resultado = llamar("estadisticas", {"origen": origen})
    assert resultado.is_error is False, a.texto(resultado)
    valida_contrato("estadisticas", resultado.structured_content)
    assert (resultado.structured_content["metricas"] is None) is (origen == "simulado")


def test_estadisticas_origen_por_defecto_real(llamar, servicio) -> None:
    servicio.datos_estadisticas = a.datos_estadisticas()
    assert llamar("estadisticas").structured_content["origen"] == "real"


def test_e10_estadisticas_origen_fuera_del_enum(llamar) -> None:
    assert a.texto(llamar("estadisticas", {"origen": "mixto"})) == "contrato_invalido"


# ----------------------------------------------------------------------------- E9 excepciones


@pytest.mark.parametrize(
    ("tool", "argumentos", "atributo"),
    [
        ("consultar_expediente", {"numero_expediente": a.NUMERO}, "expediente_int"),
        ("verificar_integridad", {"numero_expediente": a.NUMERO}, "expediente"),
        ("estadisticas", {}, "datos_estadisticas"),
    ],
)
def test_e9_excepcion_inesperada_es_error_interno_sin_traza(llamar, servicio, tool, argumentos, atributo) -> None:
    setattr(servicio, atributo, RuntimeError("password=secreto select * from reportes"))
    resultado = llamar(tool, argumentos)
    assert (resultado.is_error, a.texto(resultado)) == (True, "error_interno")


def test_herramienta_desconocida(llamar, servicio) -> None:
    """Una tool que no existe no ejecuta nada, pero deja su fila `mcp.desconocida` (A-07): con api key válida es
    actividad del cliente y el reconocimiento del servidor no puede quedar fuera del registro."""
    resultado = llamar("borrar_todo", {})
    assert resultado.is_error is True
    assert len(servicio.auditorias) == 1
    registro = servicio.auditorias[0]
    assert (registro.accion, registro.resultado, registro.actor_tipo) == ("mcp.desconocida", "contrato_invalido", "integracion")
    assert registro.cliente_integracion_id == d.CLIENTE_ID
    assert registro.detalle["herramienta"] == "borrar_todo"
