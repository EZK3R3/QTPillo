"""DA-96 — `GET /v1/reportes/{reporte_id}/ficha-integrada`: 401, 403 ciudadano/anónimo, 404, 422, 200 sin placa y
consultada, `no-store`, `problem+json`, auditoría sin placa y lectura por PostgREST con el JWT del usuario."""

from __future__ import annotations

import dataclasses
import json
from collections.abc import Callable
from uuid import UUID

import dobles_api as da
import dobles_dominio as d
import httpx
import pytest
from fastapi.testclient import TestClient

from qtpillo_adaptadores.registros_simulados import RegistrosSimulados
from qtpillo_api.adaptadores.postgrest import RepositorioPostgrest
from qtpillo_api.composicion import crear_app
from qtpillo_contratos import FichaIntegradaV1

RUTA = f"/v1/reportes/{d.REPORTE_ID}/ficha-integrada"
PLACA = "QTP123"
VEHICULO = {
    "placa": PLACA, "placa_legible": True, "tipo_vehiculo": "carro", "color": None, "marca": None, "runt_snapshot": None,
    "color_obs": "gris", "color_obs_conf": 0.9, "marca_obs": "Renault", "marca_obs_conf": 0.8,
    "clase_obs": "camioneta", "clase_obs_conf": 0.7,
}


class BaseFalsa:
    """PostgREST simulado: responde por tabla y registra cada petición con su `Authorization`."""

    def __init__(self, *, rol: str | None = "validador", reporte: bool = True, vehiculo: dict | None = None) -> None:
        self.rol = rol
        self.reporte = reporte
        self.vehiculo = vehiculo
        self.peticiones: list[httpx.Request] = []
        self.caida = False

    def __call__(self, peticion: httpx.Request) -> httpx.Response:
        self.peticiones.append(peticion)
        if self.caida:
            return da.respuesta_json(503, {"message": "no disponible"})
        tabla = peticion.url.path.rsplit("/", 1)[-1]
        if tabla == "perfiles":
            return da.respuesta_json(200, [] if self.rol is None else [{"rol": self.rol}])
        if tabla == "reportes":
            return da.respuesta_json(200, [{"id": str(d.REPORTE_ID), "ciudad_id": "05001", "tipo_vehiculo_declarado": "carro"}] if self.reporte else [])
        if tabla == "vehiculos_reporte":
            return da.respuesta_json(200, [] if self.vehiculo is None else [self.vehiculo])
        if tabla == "ciudades":
            return da.respuesta_json(200, [{"nombre": "Medellín"}])
        return da.respuesta_json(404, {"message": "tabla desconocida"})

    def tablas(self) -> list[str]:
        return [p.url.path.rsplit("/", 1)[-1] for p in self.peticiones]


@pytest.fixture
def armar(config, mundo, verificador_jwt) -> Callable[[BaseFalsa], TestClient]:  # noqa: ANN001
    clientes: list[TestClient] = []

    def construir(base: BaseFalsa) -> TestClient:
        lector = RepositorioPostgrest(da.SUPABASE_URL, da.ANON_KEY, httpx.Client(transport=httpx.MockTransport(base)))
        adaptadores = dataclasses.replace(mundo.adaptadores(), lector_ficha=lector, registros=RegistrosSimulados())
        cliente = TestClient(crear_app(config, adaptadores, verificador_jwt=verificador_jwt), raise_server_exceptions=False)
        clientes.append(cliente)
        return cliente

    yield construir
    for cliente in clientes:
        cliente.close()


def problema(respuesta: httpx.Response, status: int, code: str) -> dict:
    assert respuesta.status_code == status, respuesta.text
    assert respuesta.headers["content-type"].startswith("application/problem+json")
    cuerpo = respuesta.json()
    assert cuerpo["code"] == code and cuerpo["status"] == status
    return cuerpo


def filas_ficha(mundo) -> list:  # noqa: ANN001
    return [fila for fila in mundo.servicio.auditorias if fila.accion == "consultar_ficha_integrada"]


def test_sin_credencial_es_401(armar) -> None:  # noqa: ANN001
    base = BaseFalsa()
    problema(armar(base).get(RUTA), 401, "token_invalido")
    assert base.peticiones == []


def test_ciudadano_recibe_403_no_store_y_queda_auditado_sin_leer_el_reporte(armar, mundo) -> None:  # noqa: ANN001
    base = BaseFalsa(rol="ciudadano", vehiculo=VEHICULO)
    respuesta = armar(base).get(RUTA, headers=da.bearer(da.token()))
    problema(respuesta, 403, "no_autorizado")
    assert respuesta.headers["cache-control"] == "no-store"
    assert base.tablas() == ["perfiles"], "un ciudadano nunca llega a leer el vehículo de su reporte"
    [fila] = filas_ficha(mundo)
    assert (fila.resultado, fila.actor_id, fila.objeto_id, fila.reporte_id) == ("no_autorizado", d.UID, d.REPORTE_ID, None)


def test_sesion_anonima_recibe_403_sin_consultar_la_base(armar) -> None:  # noqa: ANN001
    base = BaseFalsa(rol="validador")
    problema(armar(base).get(RUTA, headers=da.bearer(da.token(anonimo=True))), 403, "no_autorizado")
    assert base.peticiones == []


def test_reporte_inexistente_es_404(armar, mundo) -> None:  # noqa: ANN001
    respuesta = armar(BaseFalsa(rol="administrador", reporte=False)).get(RUTA, headers=da.bearer(da.token()))
    problema(respuesta, 404, "reporte_no_encontrado")
    assert respuesta.headers["cache-control"] == "no-store"
    assert filas_ficha(mundo)[0].resultado == "reporte_no_encontrado"


def test_reporte_id_que_no_es_uuid_es_422(armar) -> None:  # noqa: ANN001
    problema(armar(BaseFalsa()).get("/v1/reportes/no-uuid/ficha-integrada", headers=da.bearer(da.token())), 422, "contrato_invalido")


def test_base_caida_es_502_y_no_un_403(armar) -> None:  # noqa: ANN001
    base = BaseFalsa()
    base.caida = True
    problema(armar(base).get(RUTA, headers=da.bearer(da.token())), 502, "base_datos_no_disponible")


def test_sin_vehiculo_objetivo_responde_sin_placa(armar, mundo) -> None:  # noqa: ANN001
    respuesta = armar(BaseFalsa(vehiculo=None)).get(RUTA, headers=da.bearer(da.token()))
    assert respuesta.status_code == 200 and respuesta.headers["cache-control"] == "no-store"
    cuerpo = FichaIntegradaV1.model_validate(respuesta.json())
    assert cuerpo.estado == "sin_placa" and cuerpo.placa is None and cuerpo.fuentes == []
    assert filas_ficha(mundo)[0].detalle["estado"] == "sin_placa"


def test_ficha_consultada_cumple_el_contrato_y_la_auditoria_no_lleva_la_placa(armar, mundo) -> None:  # noqa: ANN001
    base = BaseFalsa(vehiculo=VEHICULO)
    token = da.token()
    respuesta = armar(base).get(RUTA, headers=da.bearer(token))
    assert respuesta.status_code == 200, respuesta.text
    assert respuesta.headers["cache-control"] == "no-store"
    ficha = FichaIntegradaV1.model_validate(respuesta.json())
    assert ficha.estado == "consultada" and ficha.placa.root == PLACA and ficha.simulado is True
    assert ficha.reporte_id.root == str(d.REPORTE_ID)
    assert {f.modo for f in ficha.fuentes} == {"simulado"} and len(ficha.fuentes) == 4
    caracteristicas = ficha.vehiculo.caracteristicas
    assert caracteristicas.marca.root == "RENAULT" and caracteristicas.color.root == "GRIS ESTRELLA"
    assert ficha.vehiculo.registro.organismo_transito.root == "Secretaría de Movilidad de Medellín"
    assert base.tablas() == ["perfiles", "reportes", "vehiculos_reporte", "ciudades"]
    assert all(p.headers["authorization"] == f"Bearer {token}" for p in base.peticiones), "la base lee con el JWT del usuario"
    vehiculos = base.peticiones[2].url.params
    assert vehiculos["es_objetivo"] == "is.true" and vehiculos["reporte_id"] == f"eq.{d.REPORTE_ID}"
    [fila] = filas_ficha(mundo)
    assert (fila.resultado, fila.reporte_id, fila.objeto_tipo, fila.objeto_id) == ("ok", d.REPORTE_ID, "reporte", d.REPORTE_ID)
    detalle = json.dumps(fila.detalle, ensure_ascii=False)
    assert PLACA not in detalle and ficha.propietario.nombre.root not in detalle
    assert set(fila.detalle) == {"proveedor", "estado", "fuentes"} and fila.detalle["proveedor"] == "simulado"


def test_placa_ilegible_no_consulta_el_proveedor(armar) -> None:  # noqa: ANN001
    vehiculo = dict(VEHICULO, placa_legible=False)
    cuerpo = armar(BaseFalsa(vehiculo=vehiculo)).get(RUTA, headers=da.bearer(da.token())).json()
    assert cuerpo["estado"] == "sin_placa" and cuerpo["placa"] is None


def test_la_ruta_no_admite_una_placa_del_cliente(armar) -> None:  # noqa: ANN001
    base = BaseFalsa(vehiculo=VEHICULO)
    cuerpo = armar(base).get(RUTA, params={"placa": "ZZZ999"}, headers=da.bearer(da.token())).json()
    assert cuerpo["placa"] == PLACA


def test_proveedor_desconocido_aborta_la_configuracion() -> None:
    from qtpillo_api.configuracion import Configuracion, ErrorConfiguracion

    assert Configuracion.desde_entorno(da.ENTORNO_PRUEBA).registros_proveedor == "simulado"
    with pytest.raises(ErrorConfiguracion, match="QTPILLO_REGISTROS_PROVEEDOR"):
        Configuracion.desde_entorno({**da.ENTORNO_PRUEBA, "QTPILLO_REGISTROS_PROVEEDOR": "runt"})
    with pytest.raises(ErrorConfiguracion, match="QTPILLO_REGISTROS_SEMILLA"):
        Configuracion.desde_entorno({**da.ENTORNO_PRUEBA, "QTPILLO_REGISTROS_SEMILLA": "abc"})
    assert Configuracion.desde_entorno({**da.ENTORNO_PRUEBA, "QTPILLO_REGISTROS_SEMILLA": "42"}).registros_semilla == 42


def test_identificador_del_reporte_en_la_respuesta_es_el_del_camino(armar) -> None:  # noqa: ANN001
    cuerpo = armar(BaseFalsa(vehiculo=VEHICULO)).get(RUTA, headers=da.bearer(da.token())).json()
    assert UUID(cuerpo["reporte_id"]) == d.REPORTE_ID
