"""E1 — `POST /v1/reportes/{reporte_id}/originales`: 201/200/400/403/409/413/415/422/502 con recibo `recibo_original.v1`."""

from __future__ import annotations

from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
from qtpillo_contratos import ReciboOriginalV1
from qtpillo_dominio.casos_uso.ingesta import TAMANO_MAXIMO_ORIGINAL
from qtpillo_dominio.errores import ErrorDominio

RUTA = f"/v1/reportes/{d.REPORTE_ID}/originales"


def subir(cliente: TestClient, contenido: bytes = d.JPEG, mime: str = "image/jpeg", nombre: str | None = d.NOMBRE, cabeceras=None):  # noqa: ANN001
    datos = {"nombre": nombre} if nombre is not None else {}
    return cliente.post(RUTA, files={"archivo": ("foto.jpg", contenido, mime)}, data=datos, headers=cabeceras or da.bearer(da.token()))


def test_201_con_recibo_valido_y_constancia(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    respuesta = subir(cliente)
    assert respuesta.status_code == 201, respuesta.text
    recibo = ReciboOriginalV1.model_validate(respuesta.json())
    assert recibo.ruta_storage == d.RUTA and recibo.sha256_servidor == d.sha256_hex(d.JPEG)
    assert recibo.tamano_bytes == len(d.JPEG) and recibo.mime == "image/jpeg"
    assert recibo.recibo in mundo.recibos.emitidos
    assert mundo.almacen.llamadas[0][1] == d.RUTA and mundo.almacen.llamadas[0][0].uid == d.UID
    assert mundo.servicio.llamadas == ["registrar_constancia_original"]


def test_anonimo_tambien_puede_subir_su_original(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    respuesta = subir(cliente, cabeceras=da.bearer(da.token(d.OTRO_UID, anonimo=True)))
    assert respuesta.status_code == 201
    assert respuesta.json()["ruta_storage"].startswith(f"{d.OTRO_UID}/{d.REPORTE_ID}/")


def test_sin_nombre_la_api_genera_uno_con_la_extension_del_mime(cliente: TestClient) -> None:
    respuesta = subir(cliente, contenido=d.PNG, mime="image/png", nombre=None)
    assert respuesta.status_code == 201
    assert respuesta.json()["ruta_storage"].endswith(".png")


def test_200_cuando_el_mismo_contenido_ya_fue_subido_por_la_api(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.almacen.resultado = "existente"
    mundo.servicio.constancias[(d.UID, d.sha256_hex(d.RUTA.encode()))] = d.sha256_hex(d.JPEG)
    respuesta = subir(cliente)
    assert respuesta.status_code == 200, respuesta.text
    assert ReciboOriginalV1.model_validate(respuesta.json()).sha256_servidor == d.sha256_hex(d.JPEG)
    assert "api.recibo_reemitido" in mundo.servicio.acciones()


def test_409_cuando_existe_otro_contenido_o_no_hay_constancia(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.almacen.resultado = "existente"
    respuesta = subir(cliente)
    assert respuesta.status_code == 409 and respuesta.json()["code"] == "original_ya_subido"
    mundo.servicio.constancias[(d.UID, d.sha256_hex(d.RUTA.encode()))] = "ff" * 32
    respuesta = subir(cliente)
    assert respuesta.status_code == 409 and respuesta.json()["code"] == "original_ya_subido"


def test_413_por_tamano(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    respuesta = subir(cliente, contenido=b"\xff\xd8\xff" + b"\x00" * (TAMANO_MAXIMO_ORIGINAL - 2))
    assert respuesta.status_code == 413
    cuerpo = respuesta.json()
    assert cuerpo["code"] == "original_demasiado_grande" and "1572864" in cuerpo["detail"]
    assert mundo.almacen.llamadas == []


def test_415_por_mime_falso_o_incoherente(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    assert subir(cliente, contenido=b"no es una imagen" * 8).status_code == 415
    assert subir(cliente, contenido=d.PNG, mime="image/jpeg").status_code == 415
    assert subir(cliente, contenido=d.PNG, mime="image/png", nombre=d.NOMBRE).status_code == 415
    assert subir(cliente, contenido=d.JPEG, mime="text/plain").json()["code"] == "mime_no_permitido"
    assert mundo.almacen.llamadas == []


def test_400_por_nombre_fuera_de_patron_o_archivo_vacio(cliente: TestClient) -> None:
    respuesta = subir(cliente, nombre="../../otra/ruta.jpg")
    assert respuesta.status_code == 400
    assert respuesta.json()["code"] == "contrato_invalido" and respuesta.json()["errores"] == [{"ruta": "$/nombre", "mensaje": "no cumple el contrato"}]
    assert "otra/ruta" not in respuesta.text
    respuesta = subir(cliente, contenido=b"")
    assert respuesta.status_code == 400 and respuesta.json()["errores"][0]["ruta"] == "$/archivo"


def test_422_sin_la_parte_archivo(cliente: TestClient) -> None:
    respuesta = cliente.post(RUTA, data={"nombre": d.NOMBRE}, headers=da.bearer(da.token()))
    assert respuesta.status_code == 422 and respuesta.json()["code"] == "contrato_invalido"


def test_403_ruta_ajena_desde_storage(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.almacen.fallo = ErrorDominio("ruta_ajena", "prohibido")
    respuesta = subir(cliente)
    assert respuesta.status_code == 403 and respuesta.json()["code"] == "ruta_ajena"


def test_502_cuando_storage_o_la_constancia_fallan(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.almacen.fallo = RuntimeError("socket cerrado con-detalle-interno")
    respuesta = subir(cliente)
    assert respuesta.status_code == 502 and respuesta.json()["code"] == "storage_no_disponible"
    assert "detalle-interno" not in respuesta.text
    mundo.almacen.fallo = None
    mundo.servicio.fallo_constancia = RuntimeError("base caida")
    respuesta = subir(cliente)
    assert respuesta.status_code == 502 and respuesta.json()["code"] == "auditoria_no_disponible"


def test_401_sin_jwt(cliente: TestClient) -> None:
    respuesta = cliente.post(RUTA, files={"archivo": ("foto.jpg", d.JPEG, "image/jpeg")})
    assert respuesta.status_code == 401 and respuesta.json()["code"] == "token_invalido"
