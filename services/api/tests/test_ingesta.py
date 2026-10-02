"""E2 — `POST /v1/reportes`: recibos en `Qtpillo-Recibos`, 201 `reporte_creado.v1`, 409, 422 sin valores, 429 con `Retry-After`."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
from qtpillo_contratos import ReporteCreadoV1
from qtpillo_dominio.errores import ErrorDominio

RUTA = "/v1/reportes"


def preparar(mundo, *, reporte_creado: ReporteCreadoV1 | Exception | None = None) -> str:  # noqa: ANN001
    mundo.repo.reporte_creado = reporte_creado or ReporteCreadoV1(reporte_id=str(d.REPORTE_ID), estado="recibido", recibido_en="2026-09-15T12:00:01+00:00")
    return mundo.recibos.emitir(d.datos_recibo())


def enviar(cliente: TestClient, cuerpo: dict, recibos: str | None, cabeceras: dict | None = None):  # noqa: ANN001
    headers = dict(cabeceras or da.bearer(da.token()))
    if recibos is not None:
        headers["Qtpillo-Recibos"] = recibos
    return cliente.post(RUTA, json=cuerpo, headers=headers)


def test_201_con_recibo_valido_llama_crear_reporte_con_los_p_(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    recibo = preparar(mundo)
    respuesta = enviar(cliente, d.cuerpo_ingesta(), recibo)
    assert respuesta.status_code == 201, respuesta.text
    assert ReporteCreadoV1.model_validate(respuesta.json()).reporte_id == str(d.REPORTE_ID)
    _, usuario, argumentos = mundo.repo.llamadas[0]
    assert usuario.uid == d.UID
    assert argumentos["p_reporte_id"] == str(d.REPORTE_ID)
    assert argumentos["p_evidencias"][0]["sha256_servidor"] == d.sha256_hex(d.JPEG)
    assert argumentos["p_origen_captura"] == "live" and "p_tap" not in argumentos
    assert "api.reporte_ingerido" in mundo.servicio.acciones()


def test_201_fotos_excluidas_del_entrenamiento_llegan_a_crear_reporte(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    recibo = preparar(mundo)
    respuesta = enviar(cliente, d.cuerpo_ingesta() | {"excluir_fotos_entrenamiento": True}, recibo)
    assert respuesta.status_code == 201, respuesta.text
    assert mundo.repo.llamadas[0][2]["p_excluir_fotos_entrenamiento"] is True


def test_201_sin_eleccion_de_entrenamiento_no_envia_el_parametro(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    recibo = preparar(mundo)
    respuesta = enviar(cliente, d.cuerpo_ingesta() | {"excluir_fotos_entrenamiento": False}, recibo)
    assert respuesta.status_code == 201, respuesta.text
    assert "p_excluir_fotos_entrenamiento" not in mundo.repo.llamadas[0][2]


def test_422_eleccion_de_entrenamiento_que_no_es_booleana_sin_tocar_la_base(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    recibo = preparar(mundo)
    respuesta = enviar(cliente, d.cuerpo_ingesta() | {"excluir_fotos_entrenamiento": "valor-rechazado-77"}, recibo)
    assert respuesta.status_code == 422 and respuesta.json()["code"] == "contrato_invalido"
    assert "valor-rechazado-77" not in respuesta.text and mundo.repo.llamadas == []


@pytest.mark.parametrize("valor", ["true", 1, None, 0, "false"])
def test_422_eleccion_de_entrenamiento_estricta_sin_coercion(cliente: TestClient, mundo, valor) -> None:  # noqa: ANN001
    recibo = preparar(mundo)
    respuesta = enviar(cliente, d.cuerpo_ingesta() | {"excluir_fotos_entrenamiento": valor}, recibo)
    assert respuesta.status_code == 422 and respuesta.json()["code"] == "contrato_invalido", respuesta.text
    assert mundo.repo.llamadas == []


def test_422_contrato_invalido_con_errores_sin_valores(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    recibo = preparar(mundo)
    cuerpo = d.cuerpo_ingesta() | {"ubicacion": {"lat": 999, "lon": -75.56}, "descripcion": "TEXTO-QUE-NO-DEBE-VOLVER"}
    respuesta = enviar(cliente, cuerpo, recibo)
    assert respuesta.status_code == 422, respuesta.text
    problema = respuesta.json()
    assert problema["code"] == "contrato_invalido"
    assert respuesta.headers["content-type"].startswith("application/problem+json")
    assert any(e["ruta"] == "$/ubicacion/lat" and e["mensaje"] == "no cumple 'maximum'" for e in problema["errores"])
    assert "999" not in respuesta.text and "TEXTO-QUE-NO-DEBE-VOLVER" not in respuesta.text
    assert mundo.repo.llamadas == []


def test_422_json_mal_formado(cliente: TestClient) -> None:
    respuesta = cliente.post(RUTA, content=b"{no json", headers=da.bearer(da.token()) | {"Content-Type": "application/json"})
    assert respuesta.status_code == 422 and respuesta.json()["code"] == "contrato_invalido"


def test_422_recibo_ausente_alterado_ajeno_o_vencido_sin_tocar_la_base(cliente: TestClient, mundo, reloj=None) -> None:  # noqa: ANN001
    recibo = preparar(mundo)
    casos = {
        None: "cantidad",
        "v1.alterado.xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx": None,  # el doble no aporta motivo; el adaptador real sí
        f"{recibo},{recibo}": "cantidad",
        mundo.recibos.emitir(d.datos_recibo(uid=d.OTRO_UID)): "ajeno",
        mundo.recibos.emitir(d.datos_recibo(expira_en=d.AHORA)): "vencido",
        mundo.recibos.emitir(d.datos_recibo(tamano=1)): "contenido",
    }
    for valor, motivo in casos.items():
        respuesta = enviar(cliente, d.cuerpo_ingesta(), valor)
        assert respuesta.status_code == 422, (valor, respuesta.text)
        assert respuesta.json()["code"] == "recibo_original_invalido"
        if motivo is not None:
            assert respuesta.json()["detail"] == f"motivo: {motivo}"
    assert mundo.repo.llamadas == []


def test_409_reporte_ya_recibido(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    recibo = preparar(mundo, reporte_creado=ErrorDominio("reporte_ya_recibido", "conflicto"))
    respuesta = enviar(cliente, d.cuerpo_ingesta(), recibo)
    assert respuesta.status_code == 409 and respuesta.json()["code"] == "reporte_ya_recibido"


def test_429_limite_ingesta_con_retry_after_y_sin_pii(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    recibo = preparar(mundo, reporte_creado=ErrorDominio("limite_ingesta", "limite", {"eje": "autor", "ventana_minutos": 60, "maximo": 5}))
    respuesta = enviar(cliente, d.cuerpo_ingesta(), recibo)
    assert respuesta.status_code == 429, respuesta.text
    assert respuesta.headers["Retry-After"] == "3600"
    problema = respuesta.json()
    assert problema["code"] == "limite_ingesta" and problema["status"] == 429
    assert str(d.UID) not in respuesta.text and "autor" not in problema.get("detail", "")


def test_429_sin_ventana_no_lleva_retry_after(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    recibo = preparar(mundo, reporte_creado=ErrorDominio("limite_ingesta", "limite"))
    respuesta = enviar(cliente, d.cuerpo_ingesta(), recibo)
    assert respuesta.status_code == 429 and "retry-after" not in respuesta.headers


def test_422_claves_de_crear_reporte_en_lista_blanca(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    recibo = preparar(mundo, reporte_creado=ErrorDominio("ruta_storage_invalida", "invalido"))
    respuesta = enviar(cliente, d.cuerpo_ingesta(), recibo)
    assert respuesta.status_code == 422 and respuesta.json()["code"] == "ruta_storage_invalida"


def test_502_base_no_disponible(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    recibo = preparar(mundo, reporte_creado=ErrorDominio("base_datos_no_disponible", "dependencia"))
    respuesta = enviar(cliente, d.cuerpo_ingesta(), recibo)
    assert respuesta.status_code == 502 and "detail" not in respuesta.json()


def test_401_sin_jwt(cliente: TestClient) -> None:
    respuesta = cliente.post(RUTA, json=d.cuerpo_ingesta())
    assert respuesta.status_code == 401


def test_201_devuelve_el_numero_de_expediente_que_asigna_la_base(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    creado = ReporteCreadoV1(
        reporte_id=str(d.REPORTE_ID), estado="recibido", recibido_en="2026-09-15T12:00:01+00:00", numero_expediente="QTP-2026-000042"
    )
    recibo = preparar(mundo, reporte_creado=creado)
    respuesta = enviar(cliente, d.cuerpo_ingesta(), recibo)
    assert respuesta.status_code == 201, respuesta.text
    assert respuesta.json()["numero_expediente"] == "QTP-2026-000042"
    assert ReporteCreadoV1.model_validate(respuesta.json()).numero_expediente == "QTP-2026-000042"


def test_201_sin_numero_no_publica_un_null_fuera_de_contrato(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    recibo = preparar(mundo)
    respuesta = enviar(cliente, d.cuerpo_ingesta(), recibo)
    assert respuesta.status_code == 201, respuesta.text
    assert "numero_expediente" not in respuesta.json()


def test_201_metadatos_de_galeria_coherentes_llegan_a_crear_reporte(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    recibo = preparar(mundo)
    metadatos = d.metadatos_captura("galeria")
    respuesta = enviar(cliente, d.cuerpo_ingesta() | {"origen_captura": "galeria", "metadatos_captura": metadatos}, recibo)
    assert respuesta.status_code == 201, respuesta.text
    argumentos = mundo.repo.llamadas[0][2]
    assert argumentos["p_origen_captura"] == "galeria" and argumentos["p_metadatos_captura"] == metadatos


def test_422_metadatos_incoherentes_con_el_origen_sin_tocar_la_base(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    recibo = preparar(mundo)
    cuerpo = d.cuerpo_ingesta() | {"origen_captura": "live", "metadatos_captura": d.metadatos_captura("galeria")}
    respuesta = enviar(cliente, cuerpo, recibo)
    assert respuesta.status_code == 422, respuesta.text
    assert respuesta.headers["content-type"].startswith("application/problem+json")
    problema = respuesta.json()
    assert problema["code"] == "metadatos_incoherentes"
    assert problema["errores"] == [{"ruta": "$/metadatos_captura/via", "mensaje": "no cumple el contrato"}]
    assert "galeria" not in problema.get("errores", [{}])[0]["mensaje"]
    assert mundo.repo.llamadas == []


def test_422_metadatos_incoherentes_de_la_base(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    recibo = preparar(mundo, reporte_creado=ErrorDominio("metadatos_incoherentes", "invalido"))
    respuesta = enviar(cliente, d.cuerpo_ingesta() | {"metadatos_captura": d.metadatos_captura("camara")}, recibo)
    assert respuesta.status_code == 422 and respuesta.json()["code"] == "metadatos_incoherentes"


def test_422_metadatos_fuera_de_esquema_es_contrato_invalido(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    recibo = preparar(mundo)
    metadatos = d.metadatos_captura("camara") | {"archivo": {"mime_origen": "image/png", "exif_presente": False, "convertido": True}}
    respuesta = enviar(cliente, d.cuerpo_ingesta() | {"metadatos_captura": metadatos}, recibo)
    assert respuesta.status_code == 422, respuesta.text
    assert respuesta.json()["code"] == "contrato_invalido"
    assert mundo.repo.llamadas == []
