"""E3 — `GET /v1/evidencias/{id}/url`: acceso registrado ANTES de firmar; 200/401/403/404/422/502; nunca la ruta del bucket."""

from __future__ import annotations

from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
from qtpillo_contratos import UrlEvidenciaV1
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.modelos import AccesoEvidencia

RUTA = f"/v1/evidencias/{d.EVIDENCIA_ID}/url"
RUTA_BUCKET = "33333333-3333-4333-8333-333333333333/33333333-3333-4333-8333-333333333333_redactada.jpg"


def test_200_derivada_registra_el_acceso_y_despues_firma(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.repo.acceso = AccesoEvidencia(bucket="evidencias-derivadas", ruta_storage=RUTA_BUCKET, ttl_segundos=300)
    respuesta = cliente.get(RUTA, headers=da.bearer(da.token()))
    assert respuesta.status_code == 200, respuesta.text
    url = UrlEvidenciaV1.model_validate(respuesta.json())
    assert url.original is False and url.ttl_segundos == 300 and url.url.startswith("https://")
    assert url.expira_en == "2026-09-15T12:05:00+00:00"
    assert mundo.repo.orden == ["acceso", "firma"]
    assert mundo.firmador_urls.llamadas == [("evidencias-derivadas", RUTA_BUCKET, 300)]
    assert mundo.repo.llamadas[0][3] is None
    assert RUTA_BUCKET not in respuesta.text.replace(mundo.firmador_urls.url, "")
    assert respuesta.headers["cache-control"] == "no-store"
    assert "api.url_evidencia_firmada" in mundo.servicio.acciones()


def test_200_original_con_motivo_del_administrador(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.repo.acceso = AccesoEvidencia(bucket="evidencias-originales", ruta_storage=d.RUTA, ttl_segundos=60)
    respuesta = cliente.get(RUTA, params={"motivo": "peritaje_judicial"}, headers=da.bearer(da.token()))
    assert respuesta.status_code == 200
    assert respuesta.json()["original"] is True and respuesta.json()["ttl_segundos"] == 60
    assert mundo.repo.llamadas[0][3] == "peritaje_judicial"


def test_403_acceso_denegado_no_firma(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.repo.acceso = ErrorDominio("acceso_denegado", "prohibido")
    respuesta = cliente.get(RUTA, headers=da.bearer(da.token()))
    assert respuesta.status_code == 403 and respuesta.json()["code"] == "acceso_denegado"
    assert mundo.firmador_urls.llamadas == []


def test_404_evidencia_no_encontrada(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.repo.acceso = ErrorDominio("evidencia_no_encontrada", "no_encontrado")
    respuesta = cliente.get(RUTA, headers=da.bearer(da.token()))
    assert respuesta.status_code == 404 and respuesta.json()["code"] == "evidencia_no_encontrada"
    assert mundo.firmador_urls.llamadas == []


def test_422_motivo_no_codificado_sin_tocar_la_base(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    respuesta = cliente.get(RUTA, params={"motivo": "curiosidad"}, headers=da.bearer(da.token()))
    assert respuesta.status_code == 422 and respuesta.json()["code"] == "motivo_invalido"
    assert mundo.repo.llamadas == []
    respuesta = cliente.get(RUTA, params={"motivo": "x" * 41}, headers=da.bearer(da.token()))
    assert respuesta.status_code == 422 and respuesta.json()["code"] == "contrato_invalido"


def test_422_id_no_uuid(cliente: TestClient) -> None:
    respuesta = cliente.get("/v1/evidencias/no-uuid/url", headers=da.bearer(da.token()))
    assert respuesta.status_code == 422 and respuesta.json()["code"] == "contrato_invalido"
    assert respuesta.json()["errores"][0]["ruta"] == "$/evidencia_id"


def test_502_cuando_storage_no_firma(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.repo.acceso = AccesoEvidencia(bucket="evidencias-derivadas", ruta_storage=RUTA_BUCKET, ttl_segundos=300)
    mundo.firmador_urls.fallo = RuntimeError("storage caido")
    respuesta = cliente.get(RUTA, headers=da.bearer(da.token()))
    assert respuesta.status_code == 502 and respuesta.json()["code"] == "storage_no_disponible"


def test_401_sin_jwt(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    assert cliente.get(RUTA).status_code == 401
    assert mundo.repo.llamadas == []
