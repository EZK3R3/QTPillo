import os
from datetime import datetime, timezone

import pytest

from qtpillo_worker.adaptadores.fuentes.open_meteo import OpenMeteoClient
from qtpillo_worker.adaptadores.fuentes.overpass import OverpassClient
from qtpillo_worker.contexto import validar_contexto
from qtpillo_worker.orquestacion.contexto import CoordinadorContexto


@pytest.mark.integracion
def test_contexto_live_opt_in_no_expone_payload():
    if os.getenv("PIXELGUARD_CONTEXTO_SMOKE_LIVE") != "1":
        pytest.skip("smoke live de contexto geotemporal opt-in")
    objetivo = datetime(2026, 1, 15, 17, tzinfo=timezone.utc)
    contexto = CoordinadorContexto(
        open_meteo=OpenMeteoClient(), overpass=OverpassClient(),
        entorno="produccion", reloj=lambda: datetime.now(timezone.utc),
    ).preparar({
        "latitud": 6.2442, "longitud": -75.5812, "precision_gps_m": 10,
        "capturado_en": objetivo, "recibido_en": objetivo,
        "timezone": "America/Bogota", "calendario": [],
    })
    validar_contexto(contexto)
    assert contexto["mapillary"] is None
    assert all("latitud" not in str(f) and "longitud" not in str(f) for f in contexto["fuentes"])
