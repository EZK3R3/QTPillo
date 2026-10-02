"""Vía manual de avisos con reclamo: el orden es reclamo → intento → registro; sin reclamo no se envía (409
`aviso_ocupado`, y en el masivo `motivo: aviso_ocupado`); los errores de la base del lote 132 salen del catálogo.

Dos costuras: el doble del repositorio que anota el orden de las llamadas y el `RepositorioAvisosPostgres` real sobre
la conexión psycopg falsa (el SQL que llega a la base y en qué orden). El reclamo es siempre en modo manual: también
un `no_enviado` se reclama antes de reintentarlo."""

from __future__ import annotations

import importlib.util
import json
import sys
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any
from uuid import UUID

from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
from qtpillo_adaptadores.avisos_postgres import (
    SQL_CONFIG,
    SQL_INTERVENCION,
    SQL_POR_ID,
    SQL_RECLAMAR,
    SQL_REPORTE_PURGADO,
    RepositorioAvisosPostgres,
)
from qtpillo_api.composicion import crear_app
from qtpillo_api.configuracion import Configuracion
from qtpillo_api.seguridad.jwt import JwksEstatico, VerificadorJwt
from qtpillo_contratos import ProblemaV1
from qtpillo_dominio.identidad import ClienteIntegracion

_spec = importlib.util.spec_from_file_location("_dobles_avisos_manual", Path(__file__).with_name("test_avisos_manual_api.py"))
assert _spec is not None and _spec.loader is not None
_m = sys.modules.get("_dobles_avisos_manual") or importlib.util.module_from_spec(_spec)
if "_dobles_avisos_manual" not in sys.modules:
    sys.modules["_dobles_avisos_manual"] = _m
    _spec.loader.exec_module(_m)
AVISO, AVISO2, AvisosManualFalso, _aviso = _m.AVISO, _m.AVISO2, _m.AvisosManualFalso, _m._aviso

ENVIAR = f"/v1/integracion/avisos/{AVISO}/enviar"
RECLAMO = "99999999-9999-4999-8999-999999999999"
MASIVO = "/v1/integracion/avisos/enviar"


def cabeceras() -> dict[str, str]:
    return {**da.bearer(d.API_KEY), "Qtpillo-Validador": f"Bearer {da.token()}"}


def componer(mundo, avisos, publicador) -> TestClient:  # noqa: ANN001
    config = Configuracion.desde_entorno(da.ENTORNO_PRUEBA)
    mundo.servicio.cliente = ClienteIntegracion(
        id=d.CLIENTE_ID, nombre="ssdd", scopes=frozenset({"expedientes:leer", "expedientes:decidir"})
    )
    mundo.roles.roles[d.UID] = "validador"
    adaptadores = replace(mundo.adaptadores(), avisos=avisos, publicador=publicador)
    verificador = VerificadorJwt(emisor=config.jwt_issuer, algoritmos=config.jwt_algoritmos, jwks=JwksEstatico(da.JWKS))
    return TestClient(crear_app(config, adaptadores, verificador_jwt=verificador), raise_server_exceptions=False)


def problema(respuesta, estado: int, code: str) -> dict:  # noqa: ANN001
    assert respuesta.status_code == estado, respuesta.text
    assert respuesta.headers["cache-control"] == "no-store"
    cuerpo = respuesta.json()
    ProblemaV1.model_validate(cuerpo)
    assert cuerpo["code"] == code
    return cuerpo


# ----------------------------------------------------------------------------- doble con orden


@dataclass
class AvisosConReclamo(AvisosManualFalso):
    orden: list[str] = field(default_factory=list)
    libres: set[UUID] = field(default_factory=lambda: {AVISO, AVISO2})

    def reclamar(self, aviso_id, *, manual=False):  # noqa: ANN001
        self.orden.append(f"reclamar:{aviso_id}" + (":manual" if manual else ""))
        return aviso_id in self.libres

    def liberar(self, aviso_id):  # noqa: ANN001
        self.orden.append(f"liberar:{aviso_id}")
        return True

    def registrar_intervencion_manual(self, aviso_id, *args, **kwargs):  # noqa: ANN001, ANN002, ANN003
        self.orden.append(f"intervencion:{aviso_id}")
        return super().registrar_intervencion_manual(aviso_id, *args)


@dataclass
class PublicadorConOrden:
    orden: list[str]
    entregas: list[Any] = field(default_factory=list)

    def publicar(self, destino, url, cuerpo, **kwargs):  # noqa: ANN001, ANN003, ANN201
        self.orden.append(f"publicar:{kwargs['aviso_id']}")
        self.entregas.append(kwargs["aviso_id"])
        return (True, 200, None)


def test_el_envio_individual_reclama_entrega_y_registra_en_ese_orden(mundo) -> None:  # noqa: ANN001
    avisos = AvisosConReclamo(almacen={AVISO: _aviso()})
    publicador = PublicadorConOrden(avisos.orden)
    with componer(mundo, avisos, publicador) as cliente:
        assert cliente.post(ENVIAR, headers=cabeceras()).status_code == 200
    assert avisos.orden == [f"reclamar:{AVISO}:manual", f"publicar:{AVISO}", f"intervencion:{AVISO}"]


def test_sin_reclamo_no_se_envia_y_es_409_aviso_ocupado(mundo) -> None:  # noqa: ANN001
    avisos = AvisosConReclamo(almacen={AVISO: _aviso()}, libres=set())
    publicador = PublicadorConOrden(avisos.orden)
    with componer(mundo, avisos, publicador) as cliente:
        cuerpo = problema(cliente.post(ENVIAR, headers=cabeceras()), 409, "aviso_ocupado")
    assert cuerpo["detail"]
    assert avisos.orden == [f"reclamar:{AVISO}:manual"] and publicador.entregas == [] and avisos.intervenciones == []
    fila = [r for r in mundo.servicio.auditorias if r.accion == "integracion.aviso_enviado_manual"]
    assert [f.resultado for f in fila] == ["aviso_ocupado"]


def test_en_el_masivo_el_aviso_ocupado_sale_con_su_motivo_y_los_demas_se_envian(mundo) -> None:  # noqa: ANN001
    avisos = AvisosConReclamo(almacen={AVISO: _aviso(), AVISO2: _aviso(AVISO2)}, libres={AVISO2})
    publicador = PublicadorConOrden(avisos.orden)
    with componer(mundo, avisos, publicador) as cliente:
        respuesta = cliente.post(MASIVO, json={"aviso_ids": [str(AVISO), str(AVISO2)], "confirmado": True},
                                 headers=cabeceras())
    assert respuesta.status_code == 200, respuesta.text
    por_aviso = {r["aviso_id"]: r for r in respuesta.json()["resultados"]}
    assert por_aviso[str(AVISO)]["ok"] is False and por_aviso[str(AVISO)]["motivo"] == "aviso_ocupado"
    assert por_aviso[str(AVISO2)]["ok"] is True
    assert avisos.orden == [f"reclamar:{AVISO}:manual", f"reclamar:{AVISO2}:manual", f"publicar:{AVISO2}", f"intervencion:{AVISO2}"]
    assert [e["fase"] for e in avisos.eventos] == ["iniciado", "completado"] and avisos.eventos[1]["exitos"] == 1


def test_un_no_enviado_tambien_se_reclama_en_modo_manual_antes_de_reintentar(mundo) -> None:  # noqa: ANN001
    avisos = AvisosConReclamo(almacen={AVISO: _aviso(resultado="no_enviado", intentos=3)})
    publicador = PublicadorConOrden(avisos.orden)
    with componer(mundo, avisos, publicador) as cliente:
        assert cliente.post(f"/v1/integracion/avisos/{AVISO}/reintentar", headers=cabeceras()).status_code == 200
    assert avisos.orden == [f"reclamar:{AVISO}:manual", f"publicar:{AVISO}", f"intervencion:{AVISO}"]


def test_un_no_enviado_con_reclamo_ajeno_no_se_reintenta(mundo) -> None:  # noqa: ANN001
    avisos = AvisosConReclamo(almacen={AVISO: _aviso(resultado="no_enviado", intentos=3)}, libres=set())
    publicador = PublicadorConOrden(avisos.orden)
    with componer(mundo, avisos, publicador) as cliente:
        problema(cliente.post(f"/v1/integracion/avisos/{AVISO}/reintentar", headers=cabeceras()), 409, "aviso_ocupado")
    assert avisos.orden == [f"reclamar:{AVISO}:manual"] and publicador.entregas == []


# ----------------------------------------------------------------------------- repositorio real, conexión falsa


def fila_aviso(aviso_id: UUID = AVISO, **cambios: object) -> dict[str, object]:
    base = _aviso(aviso_id)
    fila: dict[str, object] = {
        "aviso_id": str(base.aviso_id), "reporte_id": str(base.reporte_id), "evento_id": base.evento_id,
        "numero_expediente": base.numero_expediente, "estado_notificado": base.estado_notificado,
        "accion": base.accion, "cuerpo": dict(base.cuerpo), "hash_cuerpo": base.hash_cuerpo,
        "firma_b64": base.firma_b64, "kid": base.kid, "huella": base.huella, "destino": base.destino, "url": None,
        "resultado": "pendiente", "intentos": 0, "proximo_intento_en": None, "ultimo_error": None,
        "actualizado_en": "2026-10-01T12:00:00+00:00",
    }
    fila.update(cambios)
    return fila


def repositorio_falso(*, reclamo: bool = True, fallo_intervencion: Exception | None = None):  # noqa: ANN201
    def responder(sql: str, params: Any) -> Any:
        if sql == SQL_POR_ID:
            return (fila_aviso(),)
        if sql == SQL_REPORTE_PURGADO:
            return (False,)
        if sql == SQL_RECLAMAR:
            return (fila_aviso(reclamo_id=RECLAMO) if reclamo else None,)
        if sql == SQL_CONFIG:
            return ({"version": 1, "destino": "mock", "timeout_ms": 5000},)
        if sql == SQL_INTERVENCION:
            if fallo_intervencion is not None:
                raise fallo_intervencion
            return (fila_aviso(resultado="enviado"),)
        return None

    conectar, conexiones = da.fabrica_conexiones(responder)
    return RepositorioAvisosPostgres("postgresql://qtpillo_api:x@127.0.0.1:54322/postgres", conectar=conectar), conexiones


def parametros(conexiones) -> list[tuple[str, Any]]:  # noqa: ANN001
    return [par for conexion in conexiones for transaccion in conexion.transacciones for par in transaccion]


def sentencias(conexiones) -> list[str]:  # noqa: ANN001
    return [sql for conexion in conexiones for transaccion in conexion.transacciones for sql, _ in transaccion]


def test_con_el_repositorio_real_el_sql_reclama_antes_de_registrar(mundo) -> None:  # noqa: ANN001
    repo, conexiones = repositorio_falso()
    publicador = PublicadorConOrden([])
    with componer(mundo, repo, publicador) as cliente:
        respuesta = cliente.post(ENVIAR, headers=cabeceras())
    assert respuesta.status_code == 200, respuesta.text
    ejecutadas = [(s, p) for s, p in parametros(conexiones) if s in {SQL_RECLAMAR, SQL_INTERVENCION}]
    assert [s for s, _ in ejecutadas] == [SQL_RECLAMAR, SQL_INTERVENCION]
    assert ejecutadas[0][1][-1] is True, "el reclamo es en modo manual"
    assert str(ejecutadas[1][1][-1]) == RECLAMO, "la intervención lleva el reclamo guardado"
    assert publicador.entregas == [str(AVISO)]


def test_con_el_repositorio_real_sin_reclamo_no_hay_intervencion(mundo) -> None:  # noqa: ANN001
    repo, conexiones = repositorio_falso(reclamo=False)
    publicador = PublicadorConOrden([])
    with componer(mundo, repo, publicador) as cliente:
        problema(cliente.post(ENVIAR, headers=cabeceras()), 409, "aviso_ocupado")
    assert SQL_INTERVENCION not in sentencias(conexiones) and publicador.entregas == []


def test_los_errores_de_la_base_salen_del_catalogo(mundo) -> None:  # noqa: ANN001
    casos = {
        "aviso_purgado: el reporte del aviso x se purgo; no se reenvia": (409, "reporte_purgado"),
        "aviso_sin_reclamo: el aviso x no tiene un reclamo vigente": (409, "aviso_ocupado"),
        "aviso_transicion_invalida: x esta enviado": (422, "aviso_no_reenviable"),
        "aviso_inexistente: x": (404, "aviso_no_encontrado"),
    }
    for mensaje, (estado, code) in casos.items():
        repo, _ = repositorio_falso(fallo_intervencion=da.error_pg("P0001", mensaje))
        with componer(mundo, repo, PublicadorConOrden([])) as cliente:
            respuesta = cliente.post(ENVIAR, headers=cabeceras())
        cuerpo = problema(respuesta, estado, code)
        assert "purgo" not in json.dumps(cuerpo) and "reclamo vigente" not in json.dumps(cuerpo)


# ----------------------------------------------------------------------------- cupo de entregas lleno


@dataclass
class PublicadorOcupado:
    """El cupo de entregas del proceso está lleno: nada sale (`destino_ocupado`)."""

    orden: list[str]
    entregas: list[Any] = field(default_factory=list)

    def publicar(self, destino, url, cuerpo, **kwargs):  # noqa: ANN001, ANN003, ANN201
        self.orden.append(f"publicar:{kwargs['aviso_id']}")
        return (False, None, "destino_ocupado")


def test_cupo_lleno_en_el_envio_manual_es_503_sin_intervencion(mundo) -> None:  # noqa: ANN001
    avisos = AvisosConReclamo(almacen={AVISO: _aviso()})
    publicador = PublicadorOcupado(avisos.orden)
    with componer(mundo, avisos, publicador) as cliente:
        respuesta = cliente.post(ENVIAR, headers=cabeceras())
    cuerpo = problema(respuesta, 503, "destino_ocupado")
    assert respuesta.headers["retry-after"] == "10" and cuerpo["detail"]
    assert avisos.orden == [f"reclamar:{AVISO}:manual", f"publicar:{AVISO}", f"liberar:{AVISO}"]
    assert avisos.intervenciones == []
    assert avisos.almacen[AVISO].resultado == "pendiente"


def test_cupo_lleno_en_el_masivo_marca_el_aviso_sin_intervencion(mundo) -> None:  # noqa: ANN001
    avisos = AvisosConReclamo(almacen={AVISO: _aviso()})
    publicador = PublicadorOcupado(avisos.orden)
    with componer(mundo, avisos, publicador) as cliente:
        respuesta = cliente.post(MASIVO, json={"aviso_ids": [str(AVISO)], "confirmado": True}, headers=cabeceras())
    assert respuesta.status_code == 200, respuesta.text
    assert respuesta.json()["resultados"][0]["motivo"] == "destino_ocupado"
    assert avisos.orden == [f"reclamar:{AVISO}:manual", f"publicar:{AVISO}", f"liberar:{AVISO}"]
    assert avisos.intervenciones == [] and avisos.eventos[-1]["exitos"] == 0


def test_cupo_lleno_en_el_envio_en_linea_no_registra_intento(config, mundo) -> None:  # noqa: ANN001
    _spec_hook = importlib.util.spec_from_file_location("_dobles_avisos_hook", Path(__file__).with_name("test_avisos_api.py"))
    assert _spec_hook is not None and _spec_hook.loader is not None
    hook = sys.modules.get("_dobles_avisos_hook") or importlib.util.module_from_spec(_spec_hook)
    if "_dobles_avisos_hook" not in sys.modules:
        sys.modules["_dobles_avisos_hook"] = hook
        _spec_hook.loader.exec_module(hook)
    orden: list[str] = []

    class AvisosEnLinea(hook.AvisosFalso):
        def reclamar(self, aviso_id, *, manual=False):  # noqa: ANN001
            orden.append("reclamar")
            return True

        def liberar(self, aviso_id):  # noqa: ANN001
            orden.append("liberar")
            return True

    avisos = AvisosEnLinea()
    publicador = PublicadorOcupado(orden)
    app = hook._app(config, mundo, avisos=avisos, publicador=publicador, firmador=hook.FirmadorAvisoFalso())
    mundo.servicio.decision = d.decision_base("aprobado")
    mundo.servicio.claves[d.HUELLA_CLAVE] = d.CLAVE_FIRMA_ID
    mundo.servicio.expediente_int = hook._expediente()
    with TestClient(app, raise_server_exceptions=False) as cliente:
        respuesta = cliente.post(hook.RUTA_DECISION, json=hook.SOLICITUD, headers=da.bearer(da.token()))
    assert respuesta.status_code == 201, respuesta.text
    assert len(avisos.creados) == 1
    assert [paso.split(":")[0] for paso in orden] == ["reclamar", "publicar", "liberar"], "el reclamo se suelta"
    assert avisos.intentos == [] and avisos.resultados == [], "sin intento consumido: queda pendiente para el worker"
