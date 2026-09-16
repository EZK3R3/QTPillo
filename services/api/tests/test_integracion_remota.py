"""Integración remota contra la API en local y `qtpillo-development` (§10): se salta sin `QTPILLO_API_TEST_INTEGRACION=1`.

Variables: `QTPILLO_API_URL` (defecto `http://127.0.0.1:8000`), `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
`QTPILLO_E2E_VALIDADOR_EMAIL` / `QTPILLO_E2E_VALIDADOR_PASSWORD` (de `.env.web-e2e.local`, nunca impresas),
`QTPILLO_API_TEST_EXPEDIENTE` (número de un expediente simulado), `QTPILLO_API_TEST_EVIDENCIA_DERIVADA`,
`QTPILLO_API_TEST_EVIDENCIA_ORIGINAL` y `QTPILLO_API_TEST_REPORTE_DECISION` (reporte `en_revision` simulado).
Cada prueba se salta si falta lo que necesita. Cuota de inicios de sesión: una sesión por corrida.
"""

from __future__ import annotations

import os

import httpx
import pytest

pytestmark = pytest.mark.integracion

ACTIVA = os.environ.get("QTPILLO_API_TEST_INTEGRACION") == "1"
API = os.environ.get("QTPILLO_API_URL", "http://127.0.0.1:8000").rstrip("/")


def requerir(*variables: str) -> dict[str, str]:
    if not ACTIVA:
        pytest.skip("QTPILLO_API_TEST_INTEGRACION=1 activa la integracion remota")
    valores = {v: os.environ.get(v, "") for v in variables}
    faltan = [v for v, valor in valores.items() if not valor]
    if faltan:
        pytest.skip(f"faltan variables: {', '.join(faltan)}")
    return valores


@pytest.fixture(scope="module")
def sesion_validador() -> str:
    env = requerir("SUPABASE_URL", "SUPABASE_ANON_KEY", "QTPILLO_E2E_VALIDADOR_EMAIL", "QTPILLO_E2E_VALIDADOR_PASSWORD")
    respuesta = httpx.post(
        f"{env['SUPABASE_URL'].rstrip('/')}/auth/v1/token",
        params={"grant_type": "password"},
        json={"email": env["QTPILLO_E2E_VALIDADOR_EMAIL"], "password": env["QTPILLO_E2E_VALIDADOR_PASSWORD"]},
        headers={"apikey": env["SUPABASE_ANON_KEY"]},
        timeout=20,
    )
    assert respuesta.status_code == 200, f"inicio de sesion del validador rechazado (HTTP {respuesta.status_code})"
    return respuesta.json()["access_token"]


def test_salud() -> None:
    requerir()
    respuesta = httpx.get(f"{API}/v1/salud", timeout=10)
    assert respuesta.status_code == 200 and respuesta.json()["estado"] == "ok"


def test_verificar_expediente_simulado_sin_pii() -> None:
    env = requerir("QTPILLO_API_TEST_EXPEDIENTE")
    respuesta = httpx.get(f"{API}/v1/verificar/{env['QTPILLO_API_TEST_EXPEDIENTE']}", timeout=20)
    assert respuesta.status_code == 200, respuesta.text
    cuerpo = respuesta.json()
    assert cuerpo["numero_expediente"] == env["QTPILLO_API_TEST_EXPEDIENTE"] and cuerpo["cadena"]["integra"] is True
    assert not {"placa", "autor_id", "ubicacion", "payload"} & set(cuerpo)


def test_url_de_derivada_con_el_validador(sesion_validador: str) -> None:
    env = requerir("QTPILLO_API_TEST_EVIDENCIA_DERIVADA")
    respuesta = httpx.get(f"{API}/v1/evidencias/{env['QTPILLO_API_TEST_EVIDENCIA_DERIVADA']}/url", headers={"Authorization": f"Bearer {sesion_validador}"}, timeout=20)
    assert respuesta.status_code == 200, respuesta.text
    assert respuesta.json()["original"] is False and respuesta.json()["ttl_segundos"] == 300


def test_el_validador_no_abre_originales(sesion_validador: str) -> None:
    env = requerir("QTPILLO_API_TEST_EVIDENCIA_ORIGINAL")
    respuesta = httpx.get(f"{API}/v1/evidencias/{env['QTPILLO_API_TEST_EVIDENCIA_ORIGINAL']}/url", headers={"Authorization": f"Bearer {sesion_validador}"}, timeout=20)
    assert respuesta.status_code == 403 and respuesta.json()["code"] == "acceso_denegado"


def test_decision_devolver_firmada(sesion_validador: str) -> None:
    env = requerir("QTPILLO_API_TEST_REPORTE_DECISION")
    respuesta = httpx.post(
        f"{API}/v1/reportes/{env['QTPILLO_API_TEST_REPORTE_DECISION']}/decisiones",
        json={"accion": "devolver", "motivo": "Prueba de integracion: se devuelve para completar datos.", "categoria_motivo": "datos_incompletos"},
        headers={"Authorization": f"Bearer {sesion_validador}"},
        timeout=30,
    )
    assert respuesta.status_code == 201, respuesta.text
    cuerpo = respuesta.json()
    assert cuerpo["estado_reporte"] == "devuelto" and cuerpo["firma"]["estado"] == "firmada"
    assert cuerpo["sello"]["estado"] in {"pendiente", "no_solicitado"}
