"""T3 — rutas de secuencia y video temporal (CA-backoffice-visor-secuencia).

Verifican: secuencia ordenada sin original y `Cache-Control: no-store`; POST crea/reutiliza;
estado; url solo listo y vigente; vencido 410; en proceso 202 con Retry-After; denegado 403.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.modelos import AccesoFotograma, AccesoVideoTemporal, SolicitudVideoTemporal

REPORTE = str(d.REPORTE_ID)
SOLICITUD = "44444444-4444-4444-8444-444444444444"
RUTA_SECUENCIA = f"/v1/reportes/{REPORTE}/secuencia"
RUTA_VIDEO = f"/v1/reportes/{REPORTE}/video-temporal"
RUTA_ESTADO = f"{RUTA_VIDEO}/estado"
RUTA_URL = f"{RUTA_VIDEO}/url"


def _secuencia(clave: int = 5, recibida: int = 2) -> dict:
    fotos = [
        {"id": str(uuid4()), "tipo": "clave", "indice": i, "ancho_px": 640, "alto_px": 480} for i in range(clave)
    ] + [
        {"id": str(uuid4()), "tipo": "recibida", "indice": j, "ancho_px": 640, "alto_px": 480} for j in range(recibida)
    ]
    return {"estado_clip": "procesado", "duracion_s": 10.0, "fotogramas": fotos}


def test_secuencia_200_sin_original(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.repo.secuencia = _secuencia()
    mundo.repo.acceso_fotograma = AccesoFotograma(
        bucket="evidencias-derivadas", ruta_storage=f"{uuid4()}/x.jpg", ttl_segundos=300
    )
    respuesta = cliente.get(RUTA_SECUENCIA, headers=da.bearer(da.token()))
    assert respuesta.status_code == 200, respuesta.text
    cuerpo = respuesta.json()
    assert cuerpo["estado_clip"] == "procesado"
    assert len(cuerpo["fotogramas"]) == 7
    assert [f["t_ms"] for f in cuerpo["fotogramas"] if f["tipo"] == "clave"] == [1000, 3000, 5000, 7000, 9000]
    assert all(f["t_ms"] is None for f in cuerpo["fotogramas"] if f["tipo"] == "recibida")
    assert respuesta.headers["cache-control"] == "no-store"
    assert mundo.firmador_urls.llamadas and all(llamada[0] == "evidencias-derivadas" for llamada in mundo.firmador_urls.llamadas)


def test_secuencia_sin_fotogramas_200(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.repo.secuencia = {"estado_clip": "recibido", "duracion_s": 5.0, "fotogramas": []}
    respuesta = cliente.get(RUTA_SECUENCIA, headers=da.bearer(da.token()))
    assert respuesta.status_code == 200
    assert respuesta.json()["mensaje"] == "sin_fotogramas"
    assert respuesta.json()["fotogramas"] == []


def test_post_video_202_crea(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.repo.solicitud_video = SolicitudVideoTemporal(
        solicitud_id=UUID(SOLICITUD), estado="pendiente", expira_en=None, reutilizada=False
    )
    respuesta = cliente.post(RUTA_VIDEO, headers=da.bearer(da.token()))
    assert respuesta.status_code == 202, respuesta.text
    assert respuesta.json() == {"solicitud_id": SOLICITUD, "estado": "pendiente"}
    assert respuesta.headers["cache-control"] == "no-store"


def test_post_video_403_denegado(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.repo.solicitud_video = ErrorDominio("no_autorizado", "prohibido")
    respuesta = cliente.post(RUTA_VIDEO, headers=da.bearer(da.token()))
    assert respuesta.status_code == 403 and respuesta.json()["code"] == "no_autorizado"


def test_estado_200(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    expira = datetime(2026, 9, 15, 12, 30, tzinfo=UTC)
    mundo.repo.estado_video = (SOLICITUD, "listo", expira)
    respuesta = cliente.get(RUTA_ESTADO, headers=da.bearer(da.token()))
    assert respuesta.status_code == 200
    assert respuesta.json()["estado"] == "listo" and respuesta.json()["expira_en"] is not None


def test_url_200_listo_vigente(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    expira = datetime.now(UTC) + timedelta(minutes=10)
    mundo.repo.acceso_video = AccesoVideoTemporal(
        bucket="evidencias-videos-temporales", ruta_storage=f"{uuid4()}/v.mp4", ttl_segundos=280, expira_en=expira
    )
    respuesta = cliente.get(RUTA_URL, params={"solicitud_id": SOLICITUD}, headers=da.bearer(da.token()))
    assert respuesta.status_code == 200, respuesta.text
    assert respuesta.json()["ttl_segundos"] == 280 and respuesta.json()["url"].startswith("https://")
    assert respuesta.headers["cache-control"] == "no-store"


def test_url_410_vencido(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.repo.acceso_video = ErrorDominio("video_vencido", "no_encontrado")
    respuesta = cliente.get(RUTA_URL, params={"solicitud_id": SOLICITUD}, headers=da.bearer(da.token()))
    assert respuesta.status_code == 410 and respuesta.json()["code"] == "video_vencido"


def test_url_202_en_proceso_con_retry_after(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.repo.acceso_video = ErrorDominio("video_en_proceso", "conflicto")
    respuesta = cliente.get(RUTA_URL, params={"solicitud_id": SOLICITUD}, headers=da.bearer(da.token()))
    assert respuesta.status_code == 202 and respuesta.json()["estado"] == "en_proceso"
    assert respuesta.headers["retry-after"] == "3"
    assert respuesta.headers["cache-control"] == "no-store"


def test_401_sin_jwt(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    assert cliente.get(RUTA_SECUENCIA).status_code == 401
    assert cliente.post(RUTA_VIDEO).status_code == 401
    assert mundo.repo.llamadas == []
