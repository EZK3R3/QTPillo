"""E4 — `registrar_decision` (§6.1): la decisión es la única llamada que falla hacia el cliente; firma y sello nunca la deshacen."""

from __future__ import annotations

import dobles_dominio as d
import pytest
from qtpillo_contratos import DecisionRegistradaV1, DecisionSolicitudV1
from qtpillo_dominio.casos_uso.decisiones import CLAVES_DETALLE_SELLO, registrar_decision
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.modelos import ResultadoCalendario

APROBAR = {"accion": "aprobar", "motivo": "Evidencia clara y suficiente", "codigo_confirmado": "C.02", "literal_confirmado": None}
DEVOLVER = {"accion": "devolver", "motivo": "Faltan datos del lugar", "categoria_motivo": "datos_incompletos"}
MENSAJE_FIRMADO = d.HASH_EVENTO.encode("ascii")


@pytest.fixture
def firmador() -> d.FirmadorEventosFalso:
    return d.FirmadorEventosFalso()


@pytest.fixture
def calendario() -> d.CalendarioFalso:
    return d.CalendarioFalso()


@pytest.fixture
def decidir(usuario, servicio, firmador, calendario, reloj):
    servicio.decision = d.decision_base()
    servicio.claves[d.HUELLA_CLAVE] = d.CLAVE_FIRMA_ID

    def _decidir(solicitud: dict = APROBAR, *, con_firmador: bool = True, con_calendario: bool = True):
        return registrar_decision(
            usuario,
            d.REPORTE_ID,
            DecisionSolicitudV1.model_validate(solicitud),
            servicio=servicio,
            firmador=firmador if con_firmador else None,
            calendario=calendario if con_calendario else None,
            reloj=reloj,
        )

    return _decidir


def sin_auditoria(llamadas: list[str]) -> list[str]:
    return [x for x in llamadas if x != "auditar"]


def test_error_de_la_base_se_propaga_sin_firma_ni_sello(decidir, servicio, firmador, calendario) -> None:
    servicio.decision = ErrorDominio("decision_estado_invalido", "conflicto")

    with pytest.raises(ErrorDominio) as excinfo:
        decidir()

    assert (excinfo.value.code, excinfo.value.tipo) == ("decision_estado_invalido", "conflicto")
    assert servicio.llamadas == ["registrar_decision"]
    assert firmador.mensajes == []
    assert calendario.llamadas == []


def test_decision_firmada_y_sello_solicitado(decidir, servicio, firmador, calendario, usuario) -> None:
    resultado = decidir()

    assert isinstance(resultado, DecisionRegistradaV1)
    assert resultado.decision_id == str(d.DECISION_ID)
    assert resultado.reporte_id == str(d.REPORTE_ID)
    assert resultado.accion == "aprobar"
    assert resultado.estado_reporte == "aprobado"
    assert resultado.creado_en == "2026-09-15T12:00:00+00:00"
    assert resultado.custodia.model_dump() == {"evento_id": 41, "secuencia": 7, "hash": d.HASH_EVENTO}
    assert resultado.firma.model_dump(mode="json") == {
        "estado": "firmada",
        "motivo": None,
        "clave_firma_id": str(d.CLAVE_FIRMA_ID),
        "huella": d.HUELLA_CLAVE,
    }
    assert resultado.sello.model_dump(mode="json") == {
        "estado": "pendiente",
        "sello_id": str(d.SELLO_ID),
        "proveedor": "opentimestamps",
        "enviado_a_calendario": True,
    }
    assert firmador.mensajes == [MENSAJE_FIRMADO]
    assert servicio.firmas == [(41, d.CLAVE_FIRMA_ID, b"\x01" * 64)]
    assert calendario.llamadas == [d.HASH_EVENTO]
    assert servicio.sellos == [
        (d.REPORTE_ID, d.HASH_EVENTO, b"\x00ots", {"calendario": "https://a.calendar", "http_status": 200})
    ]
    assert sin_auditoria(servicio.llamadas) == ["registrar_decision", "clave_firma_vigente", "firmar_evento", "solicitar_sello"]
    assert servicio.acciones() == ["api.decision_firmada", "api.sello_solicitado"]
    assert all(r.actor_id == d.UID and r.actor_tipo == "sistema" for r in servicio.auditorias)
    assert servicio.auditorias[0].duracion_ms == 0
    assert servicio.decisiones[0][0] is usuario


def test_la_solicitud_llega_a_la_base_sin_nulos_y_con_valores_planos(decidir, servicio) -> None:
    decidir()
    assert servicio.decisiones[0][1:] == (
        d.REPORTE_ID,
        {"accion": "aprobar", "motivo": "Evidencia clara y suficiente", "codigo_confirmado": "C.02"},
    )


def test_devolver_refleja_el_estado_que_devuelve_la_base(decidir, servicio) -> None:
    servicio.decision = d.decision_base("devuelto")
    resultado = decidir(DEVOLVER)
    assert (resultado.accion, resultado.estado_reporte) == ("devolver", "devuelto")


def test_sin_firmador_la_firma_queda_pendiente_por_clave_no_configurada(decidir, servicio) -> None:
    resultado = decidir(con_firmador=False)

    assert resultado.firma.model_dump(mode="json") == {
        "estado": "pendiente",
        "motivo": "clave_no_configurada",
        "clave_firma_id": None,
        "huella": None,
    }
    assert "clave_firma_vigente" not in servicio.llamadas
    assert servicio.acciones()[0] == "api.firma_pendiente"
    assert servicio.auditorias[0].detalle == {"evento_id": 41, "secuencia": 7, "motivo": "clave_no_configurada"}
    assert (servicio.auditorias[0].reporte_id, servicio.auditorias[0].objeto_tipo, servicio.auditorias[0].objeto_id) == (
        d.REPORTE_ID, "decision", d.DECISION_ID
    )
    assert servicio.auditorias[0].resultado == "pendiente"


def test_huella_sin_fila_vigente_queda_pendiente_por_clave_no_registrada(decidir, servicio, firmador) -> None:
    servicio.claves.clear()
    resultado = decidir()

    assert resultado.firma.model_dump(mode="json") == {
        "estado": "pendiente",
        "motivo": "clave_no_registrada",
        "clave_firma_id": None,
        "huella": d.HUELLA_CLAVE,
    }
    assert firmador.mensajes == []
    assert servicio.firmas == []


def test_custodia_inmutable_con_evento_ya_firmado_cuenta_como_firmada(decidir, servicio) -> None:
    servicio.fallo_firmar = ErrorDominio("custodia_inmutable", "conflicto")
    servicio.firmado_previamente = True
    resultado = decidir()
    assert resultado.firma.estado == "firmada"
    assert "evento_firmado" in servicio.llamadas
    assert servicio.acciones()[0] == "api.decision_firmada"


def test_custodia_inmutable_sin_firma_previa_es_error_firma(decidir, servicio) -> None:
    servicio.fallo_firmar = ErrorDominio("custodia_inmutable", "conflicto")
    servicio.firmado_previamente = False
    resultado = decidir()
    assert (resultado.firma.estado, resultado.firma.motivo) == ("pendiente", "error_firma")


@pytest.mark.parametrize("punto", ["firmar_evento", "firmador", "clave_firma_vigente"])
def test_cualquier_otra_excepcion_al_firmar_es_error_firma_y_conserva_la_decision(
    decidir, servicio, firmador, punto: str
) -> None:
    if punto == "firmar_evento":
        servicio.fallo_firmar = RuntimeError("conexion")
    elif punto == "firmador":
        firmador.fallo = RuntimeError("clave ilegible")
    else:
        servicio.fallo_clave = RuntimeError("conexion")

    resultado = decidir()

    assert (resultado.firma.estado, resultado.firma.motivo) == ("pendiente", "error_firma")
    assert resultado.decision_id == str(d.DECISION_ID)
    assert resultado.sello.estado == "pendiente"
    detalle = servicio.auditorias[0].detalle
    assert detalle["motivo"] == "error_firma" and (detalle["evento_id"], detalle["secuencia"]) == (41, 7)


def test_otro_error_dominio_al_firmar_el_evento_es_error_firma(decidir, servicio) -> None:
    servicio.fallo_firmar = ErrorDominio("base_datos_no_disponible", "dependencia")
    resultado = decidir()
    assert (resultado.firma.estado, resultado.firma.motivo) == ("pendiente", "error_firma")
    assert resultado.firma.clave_firma_id is not None
    assert "evento_firmado" not in servicio.llamadas


def test_estado_fuera_del_contrato_devuelto_por_la_base_es_respuesta_invalida(decidir, servicio) -> None:
    servicio.decision = d.decision_base("inventado")
    with pytest.raises(ErrorDominio) as excinfo:
        decidir()
    assert (excinfo.value.code, excinfo.value.tipo) == ("respuesta_invalida", "dependencia")


def test_sin_calendario_el_sello_no_se_solicita(decidir, servicio) -> None:
    resultado = decidir(con_calendario=False)
    assert resultado.sello.model_dump(mode="json") == {
        "estado": "no_solicitado",
        "sello_id": None,
        "proveedor": None,
        "enviado_a_calendario": False,
    }
    assert servicio.sellos == []
    assert servicio.acciones() == ["api.decision_firmada"]


def test_calendario_caido_solicita_el_sello_sin_prueba(decidir, servicio, calendario) -> None:
    calendario.resultado = ResultadoCalendario(prueba=None, detalle={"calendario": "https://a.calendar", "http_status": 503})
    resultado = decidir()
    assert resultado.sello.model_dump(mode="json") == {
        "estado": "pendiente",
        "sello_id": str(d.SELLO_ID),
        "proveedor": "opentimestamps",
        "enviado_a_calendario": False,
    }
    assert servicio.sellos[0][2] is None
    assert servicio.sellos[0][3] == {"calendario": "https://a.calendar", "http_status": 503}
    assert servicio.auditorias[-1].detalle == {
        "enviado_a_calendario": False, "evento_id": 41, "decision_id": str(d.DECISION_ID)
    }


def test_excepcion_del_calendario_solicita_el_sello_con_error(decidir, servicio, calendario) -> None:
    calendario.resultado = RuntimeError("timeout")
    resultado = decidir()
    assert (resultado.sello.estado, resultado.sello.enviado_a_calendario) == ("pendiente", False)
    assert servicio.sellos[0][2] is None
    assert servicio.sellos[0][3] == {"error": "calendario_no_disponible"}


def test_fallo_al_solicitar_el_sello_deja_no_solicitado_y_conserva_decision_y_firma(decidir, servicio) -> None:
    servicio.fallo_sello = ErrorDominio("sello_hash_ajeno", "invalido")
    resultado = decidir()
    assert resultado.sello.model_dump(mode="json") == {
        "estado": "no_solicitado",
        "sello_id": None,
        "proveedor": None,
        "enviado_a_calendario": True,
    }
    assert resultado.firma.estado == "firmada"
    assert resultado.decision_id == str(d.DECISION_ID)
    assert servicio.acciones() == ["api.decision_firmada"]


def test_el_detalle_del_calendario_se_filtra_a_las_claves_permitidas(decidir, servicio, calendario) -> None:
    calendario.resultado = ResultadoCalendario(
        prueba=b"x",
        detalle={"calendario": "https://a.calendar", "http_status": 200, "cuerpo": "secreto", "token": "abc"},
    )
    decidir()
    assert servicio.sellos[0][3] == {"calendario": "https://a.calendar", "http_status": 200}
    assert CLAVES_DETALLE_SELLO == frozenset({"calendario", "http_status", "error"})


def test_fallo_de_auditoria_no_altera_el_resultado(decidir, servicio) -> None:
    servicio.fallo_auditar = RuntimeError("auditoria caida")
    resultado = decidir()
    assert (resultado.firma.estado, resultado.sello.estado) == ("firmada", "pendiente")


def test_el_resultado_valida_contra_el_contrato_publicado(decidir) -> None:
    resultado = decidir()
    DecisionRegistradaV1.model_validate(resultado.model_dump(mode="json"))


def test_las_filas_de_firma_y_sello_llevan_reporte_objeto_y_nunca_la_firma(decidir, servicio) -> None:
    decidir()

    firma, sello = servicio.auditorias
    assert (firma.accion, firma.reporte_id, firma.objeto_tipo, firma.objeto_id) == (
        "api.decision_firmada", d.REPORTE_ID, "decision", d.DECISION_ID
    )
    assert firma.detalle == {"evento_id": 41, "secuencia": 7, "clave_firma_id": str(d.CLAVE_FIRMA_ID)}
    assert (sello.accion, sello.reporte_id, sello.objeto_tipo, sello.objeto_id) == (
        "api.sello_solicitado", d.REPORTE_ID, "sello", d.SELLO_ID
    )
    assert sello.detalle == {"enviado_a_calendario": True, "evento_id": 41, "decision_id": str(d.DECISION_ID)}
    texto = repr([firma.detalle, sello.detalle])
    assert "\x01" not in texto and (b"" * 64).hex() not in texto and d.HASH_EVENTO not in texto
    assert str(d.UID) not in texto
