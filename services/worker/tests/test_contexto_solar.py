from datetime import datetime, timezone

from qtpillo_worker.adaptadores.fuentes.solar import calcular_posicion_solar, evaluar_calendario, hora_local


def test_solar_es_reproducible_y_acotado():
    valor = calcular_posicion_solar(6.25, -75.56, datetime(2026, 9, 17, 17, tzinfo=timezone.utc))
    assert -90 <= valor["elevacion_solar_deg"] <= 90
    assert 0 <= valor["azimut_solar_deg"] < 360
    assert valor["posicion_sol"] in {"dia", "crepusculo", "noche"}


def test_calendario_fuera_de_cobertura_no_infiere():
    instante = datetime(2025, 1, 1, tzinfo=timezone.utc)
    assert evaluar_calendario(instante, "America/Bogota", set()) == (None, None)
    assert hora_local(instante, "America/Bogota") == "19:00:00"
