"""M-04: los logs del worker no llevan las URLs de Open-Meteo/Overpass con coordenadas exactas.

`httpx` registra en INFO cada pedido con su URL completa; el contexto geotemporal la arma con la
latitud y la longitud del reporte. El arranque deja `httpx` y `httpcore` en WARNING aunque el
proceso corra en INFO o DEBUG. Sin red: `httpx.MockTransport`.
"""

from __future__ import annotations

import logging

import httpx
import pytest

import qtpillo_worker.__main__ as entrypoint

URL_CON_COORDENADAS = (
    "https://archive-api.open-meteo.com/v1/archive?latitude=6.2442031&longitude=-75.5812119"
    "&start_date=2026-09-29&end_date=2026-09-29&hourly=weather_code"
)


@pytest.fixture
def niveles_restaurados():
    nombres = ("", *entrypoint.REGISTROS_HTTP_SILENCIADOS)
    previos = {nombre: logging.getLogger(nombre).level for nombre in nombres}
    yield
    for nombre, nivel in previos.items():
        logging.getLogger(nombre).setLevel(nivel)


@pytest.mark.parametrize("nivel", ["DEBUG", "INFO"])
def test_clientes_http_quedan_en_warning(nivel: str, niveles_restaurados) -> None:
    entrypoint.configurar_registros(nivel)
    for nombre in ("httpx", "httpcore"):
        assert logging.getLogger(nombre).level == logging.WARNING


def test_un_pedido_con_coordenadas_no_deja_la_url_en_el_log(caplog, niveles_restaurados) -> None:
    entrypoint.configurar_registros("DEBUG")
    # caplog baja el nivel raíz a DEBUG; los clientes HTTP siguen en el WARNING del arranque.
    caplog.set_level(logging.DEBUG)
    with httpx.Client(transport=httpx.MockTransport(lambda _r: httpx.Response(200, json={}))) as cliente:
        cliente.get(URL_CON_COORDENADAS)
    texto = "\n".join(registro.getMessage() for registro in caplog.records)
    assert "6.2442031" not in texto and "-75.5812119" not in texto
    assert not [r for r in caplog.records if r.name.startswith(("httpx", "httpcore"))]


def test_sin_el_silencio_httpx_si_registraria_la_url(caplog, niveles_restaurados) -> None:
    # Control: demuestra que el riesgo es real (httpx registra la URL en INFO).
    logging.getLogger("httpx").setLevel(logging.INFO)
    caplog.set_level(logging.INFO, logger="httpx")
    with httpx.Client(transport=httpx.MockTransport(lambda _r: httpx.Response(200, json={}))) as cliente:
        cliente.get(URL_CON_COORDENADAS)
    assert any("6.2442031" in registro.getMessage() for registro in caplog.records)
