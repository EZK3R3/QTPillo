"""Avisos salientes por la app real con dobles: scopes del catálogo, una fila de auditoría por llamada,
`Cache-Control: no-store` también en errores, tope del lote, límite de envíos manuales por validador y la negativa
`reporte_purgado` (409) que no transmite nada."""

from __future__ import annotations

import importlib.util
import sys
from dataclasses import dataclass, replace
from pathlib import Path
from uuid import UUID

import pytest
from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
from qtpillo_api.composicion import crear_app
from qtpillo_api.configuracion import Configuracion
from qtpillo_api.rutas.avisos import MAX_AVISOS_LOTE
from qtpillo_api.seguridad.jwt import JwksEstatico, VerificadorJwt
from qtpillo_contratos import ProblemaV1
from qtpillo_dominio.identidad import ClienteIntegracion

_spec = importlib.util.spec_from_file_location("_dobles_avisos_manual", Path(__file__).with_name("test_avisos_manual_api.py"))
assert _spec is not None and _spec.loader is not None
_m = importlib.util.module_from_spec(_spec)
sys.modules.setdefault("_dobles_avisos_manual", _m)
_spec.loader.exec_module(_m)
AVISO, AVISO2, AvisosManualFalso, PublicadorSecuencia, _aviso = _m.AVISO, _m.AVISO2, _m.AvisosManualFalso, _m.PublicadorSecuencia, _m._aviso

LISTADO = "/v1/integracion/avisos"
ENVIAR = f"/v1/integracion/avisos/{AVISO}/enviar"
REINTENTAR = f"/v1/integracion/avisos/{AVISO}/reintentar"
MASIVO = "/v1/integracion/avisos/enviar"
LEER, DECIDIR = "expedientes:leer", "expedientes:decidir"


def cabeceras() -> dict[str, str]:
    return {**da.bearer(d.API_KEY), "Qtpillo-Validador": f"Bearer {da.token()}"}


def componer(mundo, avisos, publicador, *scopes: str, **variables: str) -> TestClient:  # noqa: ANN001
    config = Configuracion.desde_entorno({**da.ENTORNO_PRUEBA, **variables})
    mundo.servicio.cliente = ClienteIntegracion(id=d.CLIENTE_ID, nombre="ssdd", scopes=frozenset(scopes))
    mundo.roles.roles[d.UID] = "validador"
    adaptadores = replace(mundo.adaptadores(), avisos=avisos, publicador=publicador)
    verificador = VerificadorJwt(emisor=config.jwt_issuer, algoritmos=config.jwt_algoritmos, jwks=JwksEstatico(da.JWKS))
    return TestClient(crear_app(config, adaptadores, verificador_jwt=verificador), raise_server_exceptions=False)


def problema(respuesta, estado: int, code: str) -> dict:  # noqa: ANN001
    assert respuesta.status_code == estado, respuesta.text
    assert respuesta.headers["content-type"] == "application/problem+json"
    assert respuesta.headers["cache-control"] == "no-store"
    cuerpo = respuesta.json()
    ProblemaV1.model_validate(cuerpo)
    assert cuerpo["code"] == code
    return cuerpo


def filas(mundo, accion: str):  # noqa: ANN001, ANN201
    return [r for r in mundo.servicio.auditorias if r.accion == accion]


def test_consultar_exige_expedientes_leer_y_enviar_expedientes_decidir(mundo) -> None:  # noqa: ANN001
    avisos, publicador = AvisosManualFalso(almacen={AVISO: _aviso()}), PublicadorSecuencia()
    with componer(mundo, avisos, publicador, "estadisticas:leer") as cliente:
        problema(cliente.get(LISTADO, headers=cabeceras()), 403, "scope_insuficiente")
    with componer(mundo, avisos, publicador, LEER) as cliente:
        assert cliente.get(LISTADO, headers=cabeceras()).status_code == 200
        problema(cliente.post(ENVIAR, headers=cabeceras()), 403, "scope_insuficiente")
        problema(cliente.post(REINTENTAR, headers=cabeceras()), 403, "scope_insuficiente")
        problema(cliente.post(MASIVO, json={"aviso_ids": [str(AVISO)], "confirmado": True}, headers=cabeceras()),
                 403, "scope_insuficiente")
    assert publicador.entregas == [] and avisos.intervenciones == []
    assert [f.resultado for f in filas(mundo, "integracion.avisos_listados")] == ["scope_insuficiente", "ok"]
    assert [f.resultado for f in filas(mundo, "integracion.aviso_enviado_manual")] == ["scope_insuficiente"]


def test_cada_llamada_deja_una_fila_con_cliente_validador_y_aviso(mundo) -> None:  # noqa: ANN001
    avisos, publicador = AvisosManualFalso(almacen={AVISO: _aviso()}), PublicadorSecuencia()
    with componer(mundo, avisos, publicador, LEER, DECIDIR) as cliente:
        assert cliente.get(LISTADO, headers=cabeceras()).status_code == 200
        assert cliente.get("/v1/integracion/avisos/conteos", headers=cabeceras()).status_code == 200
        assert cliente.get(f"/v1/integracion/avisos/{AVISO}/historial", headers=cabeceras()).status_code == 200
        assert cliente.post(ENVIAR, headers=cabeceras()).status_code == 200
        problema(cliente.post(ENVIAR, headers=cabeceras()), 422, "aviso_no_reenviable")
    esperadas = {
        "integracion.avisos_listados": ["ok"],
        "integracion.avisos_contados": ["ok"],
        "integracion.aviso_historial_consultado": ["ok"],
        "integracion.aviso_enviado_manual": ["ok", "aviso_no_reenviable"],
    }
    for accion, resultados in esperadas.items():
        assert [f.resultado for f in filas(mundo, accion)] == resultados, accion
    enviado = filas(mundo, "integracion.aviso_enviado_manual")[0]
    assert enviado.cliente_integracion_id == d.CLIENTE_ID and enviado.actor_id == d.UID
    assert enviado.detalle == {"aviso_id": str(AVISO), "entregado": True} and enviado.duracion_ms is not None
    assert d.API_KEY not in str([f.detalle for f in mundo.servicio.auditorias])


def test_toda_respuesta_lleva_no_store_tambien_los_errores(mundo) -> None:  # noqa: ANN001
    avisos, publicador = AvisosManualFalso(almacen={AVISO: _aviso()}), PublicadorSecuencia()
    with componer(mundo, avisos, publicador, LEER, DECIDIR) as cliente:
        respuestas = [
            cliente.get(LISTADO, headers=cabeceras()),
            cliente.get(LISTADO, params={"limite": 0}, headers=cabeceras()),
            cliente.get(LISTADO, headers=da.bearer(d.API_KEY)),
            cliente.get(LISTADO),
            cliente.post(f"/v1/integracion/avisos/{UUID(int=9)}/enviar", headers=cabeceras()),
            cliente.get("/v1/integracion/avisos/estadisticas", headers=cabeceras()),
        ]
    assert [r.status_code for r in respuestas] == [200, 422, 403, 401, 404, 422]
    assert all(r.headers["cache-control"] == "no-store" for r in respuestas)


def test_el_lote_admite_como_mucho_cincuenta_avisos(mundo) -> None:  # noqa: ANN001
    avisos, publicador = AvisosManualFalso(almacen={AVISO: _aviso()}), PublicadorSecuencia()
    ids = [str(UUID(int=i + 1)) for i in range(MAX_AVISOS_LOTE + 1)]
    with componer(mundo, avisos, publicador, LEER, DECIDIR) as cliente:
        cuerpo = problema(cliente.post(MASIVO, json={"aviso_ids": ids, "confirmado": True}, headers=cabeceras()),
                          422, "contrato_invalido")
    assert any(e["ruta"].startswith("$/aviso_ids") for e in cuerpo["errores"])
    assert publicador.entregas == [] and avisos.eventos == []
    assert MAX_AVISOS_LOTE == 50


def test_limite_de_envios_manuales_por_validador(mundo) -> None:  # noqa: ANN001
    avisos = AvisosManualFalso(almacen={AVISO: _aviso(), AVISO2: _aviso(AVISO2)})
    publicador = PublicadorSecuencia()
    with componer(mundo, avisos, publicador, LEER, DECIDIR, QTPILLO_API_AVISOS_MANUALES_POR_VENTANA="2") as cliente:
        demasiados = cliente.post(
            MASIVO, json={"aviso_ids": [str(AVISO), str(AVISO2), str(UUID(int=3))], "confirmado": True}, headers=cabeceras()
        )
        problema(demasiados, 429, "limite_llamadas")
        assert 1 <= int(demasiados.headers["retry-after"]) <= 600
        assert publicador.entregas == [] and avisos.eventos == [], "un lote que no cabe no envía nada"
        assert cliente.post(MASIVO, json={"aviso_ids": [str(AVISO), str(AVISO2)], "confirmado": True},
                            headers=cabeceras()).status_code == 200
        avisos.almacen[AVISO] = _aviso(resultado="no_enviado", intentos=3)
        problema(cliente.post(REINTENTAR, headers=cabeceras()), 429, "limite_llamadas")
    assert len(publicador.entregas) == 2


@dataclass
class AvisosConPurga(AvisosManualFalso):
    purgados: frozenset = frozenset({d.REPORTE_ID})

    def reporte_purgado(self, reporte_id):  # noqa: ANN001
        return reporte_id in self.purgados


def test_el_aviso_de_un_reporte_purgado_no_se_reenvia(mundo) -> None:  # noqa: ANN001
    avisos = AvisosConPurga(almacen={AVISO: _aviso(), AVISO2: _aviso(AVISO2, resultado="no_enviado", intentos=3)})
    publicador = PublicadorSecuencia()
    with componer(mundo, avisos, publicador, LEER, DECIDIR) as cliente:
        cuerpo = problema(cliente.post(ENVIAR, headers=cabeceras()), 409, "reporte_purgado")
        problema(cliente.post(f"/v1/integracion/avisos/{AVISO2}/reintentar", headers=cabeceras()), 409, "reporte_purgado")
        masivo = cliente.post(MASIVO, json={"aviso_ids": [str(AVISO)], "confirmado": True}, headers=cabeceras())
    assert cuerpo["detail"] and masivo.status_code == 200
    assert masivo.json()["resultados"][0]["motivo"] == "reporte_purgado"
    assert publicador.entregas == [] and avisos.intervenciones == []
    assert [f.resultado for f in filas(mundo, "integracion.aviso_enviado_manual")] == ["reporte_purgado"]


@pytest.mark.parametrize("ruta", [ENVIAR, REINTENTAR])
def test_sin_jwt_de_validador_no_envia_y_queda_auditado(mundo, ruta: str) -> None:  # noqa: ANN001
    avisos, publicador = AvisosManualFalso(almacen={AVISO: _aviso()}), PublicadorSecuencia()
    with componer(mundo, avisos, publicador, LEER, DECIDIR) as cliente:
        problema(cliente.post(ruta, headers=da.bearer(d.API_KEY)), 403, "no_autorizado")
    assert publicador.entregas == []
    assert [f.resultado for f in mundo.servicio.auditorias if f.cliente_integracion_id == d.CLIENTE_ID] == ["no_autorizado"]


def test_el_listado_muestra_null_y_no_el_texto_none_para_un_aviso_purgado(mundo) -> None:  # noqa: ANN001
    purgado = replace(_aviso(), hash_cuerpo=None, huella=None, firma_b64=None, resultado="no_enviado", intentos=3)
    avisos = AvisosManualFalso(almacen={AVISO: purgado})
    with componer(mundo, avisos, PublicadorSecuencia(), LEER) as cliente:
        respuesta = cliente.get(LISTADO, headers=cabeceras())
    assert respuesta.status_code == 200, respuesta.text
    item = respuesta.json()["items"][0]
    assert item["hash_cuerpo"] is None and item["huella"] is None
    assert '"None"' not in respuesta.text


def test_un_aviso_sin_hash_no_se_transmite(mundo) -> None:  # noqa: ANN001
    sin_hash = replace(_aviso(), hash_cuerpo=None, resultado="no_enviado", intentos=3)
    avisos, publicador = AvisosManualFalso(almacen={AVISO: sin_hash}), PublicadorSecuencia()
    with componer(mundo, avisos, publicador, LEER, DECIDIR) as cliente:
        respuesta = cliente.post(REINTENTAR, headers=cabeceras())
    assert respuesta.status_code == 200, respuesta.text
    assert respuesta.json()["ok"] is False and respuesta.json()["causa_visible"] == "firma_no_disponible"
    assert publicador.entregas == []
