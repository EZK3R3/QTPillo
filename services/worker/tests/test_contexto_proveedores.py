import json
from datetime import datetime, timezone
from pathlib import Path

import httpx

from qtpillo_worker.adaptadores.fuentes.geotemporal import respuesta_http_segura
from qtpillo_worker.adaptadores.fuentes.open_meteo import OpenMeteoClient
from qtpillo_worker.adaptadores.fuentes.overpass import OverpassClient, normalizar_overpass


ROOT = Path(__file__).parent / "fixtures/contexto"


def test_open_meteo_mocktransport_y_lista_blanca():
    payload = (ROOT / "open_meteo_valido.json").read_bytes()
    llamadas = []
    def handler(request):
        llamadas.append(request)
        return httpx.Response(200, content=payload)
    cliente = OpenMeteoClient(transport=httpx.MockTransport(handler), now=lambda: datetime(2026, 9, 17, 17, 0, tzinfo=timezone.utc))
    clima, fuente = cliente.consultar(6.25, -75.56, datetime(2026, 9, 17, 17, tzinfo=timezone.utc))
    assert clima["weather_code"] == 2 and fuente["estado"] == "real"
    assert set(clima) == {"weather_code", "cloud_cover", "precipitation", "rain", "snowfall"}
    cliente.consultar(6.25, -75.56, datetime(2026, 9, 17, 17, tzinfo=timezone.utc))
    assert len(llamadas) == 1


def test_overpass_normaliza_sin_ids():
    valor = normalizar_overpass(json.loads((ROOT / "overpass_valido.json").read_text()), 6.25, -75.56)
    assert valor["direccion_aproximada"] == "Carrera 43A"
    assert "id" not in valor and "latitud" not in valor


def test_open_meteo_reintenta_503_una_vez_y_conserva_latencias():
    payload = (ROOT / "open_meteo_valido.json").read_bytes()
    respuestas = [httpx.Response(503), httpx.Response(200, content=payload)]
    llamadas = []
    esperas = []

    def handler(request):
        llamadas.append(request)
        return respuestas.pop(0)

    cliente = OpenMeteoClient(
        transport=httpx.MockTransport(handler),
        sleep=esperas.append,
        now=lambda: datetime(2026, 9, 17, 17, tzinfo=timezone.utc),
    )
    # Disable only the inter-request rate-limit wait; retry backoff remains
    # observable as the required 250 ms sleep.
    cliente.limitador._intervalo = 0
    clima, fuente = cliente.consultar(
        6.25, -75.56, datetime(2026, 9, 17, 17, tzinfo=timezone.utc)
    )

    assert clima["weather_code"] == 2
    assert fuente["intentos"] == 2
    assert len(fuente["latencias_ms"]) == 2
    assert esperas == [0.25]
    assert len(llamadas) == 2


def test_proveedores_no_reintentan_422_vacio_ni_body_sobre_limite():
    instante = datetime(2026, 9, 17, 17, tzinfo=timezone.utc)
    llamadas = []

    def invalid(request):
        llamadas.append(request)
        return httpx.Response(422)

    cliente = OpenMeteoClient(transport=httpx.MockTransport(invalid), sleep=lambda _seconds: None)
    valor, fuente = cliente.consultar(6.25, -75.56, instante)
    assert valor is None and fuente["causa"] == "http_invalido"
    assert fuente["intentos"] == 1 and len(llamadas) == 1

    def vacio(_request):
        return httpx.Response(200, content=b"{}")

    cliente = OpenMeteoClient(transport=httpx.MockTransport(vacio))
    valor, fuente = cliente.consultar(6.25, -75.56, instante)
    assert valor is None and fuente["causa"] == "respuesta_vacia"

    response = httpx.Response(200, content=b"sentinel=" + b"x" * 1_048_576)
    try:
        respuesta_http_segura(response, 1_048_576)
    except ValueError as exc:
        assert str(exc) == "respuesta_excede_limite"
        assert "sentinel" not in str(exc)
    else:
        raise AssertionError("un body sobre 1 MiB debe abortar durante el streaming")


def test_timeout_agotado_tiene_dos_intentos_y_no_expone_body():
    llamadas = []
    instante = datetime(2026, 9, 17, 17, tzinfo=timezone.utc)

    def timeout(request):
        llamadas.append(request)
        raise httpx.ReadTimeout("secret-body-sentinel")

    cliente = OpenMeteoClient(
        transport=httpx.MockTransport(timeout),
        sleep=lambda _seconds: None,
    )
    valor, fuente = cliente.consultar(6.25, -75.56, instante)
    assert valor is None and fuente["causa"] == "timeout"
    assert fuente["intentos"] == 2 and len(llamadas) == 2
    assert "secret-body-sentinel" not in repr(fuente)
