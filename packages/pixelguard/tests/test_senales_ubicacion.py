"""gps_en_ciudad y exif_gps_desvio: evaluación pura sobre hechos ya calculados."""

import json
from pathlib import Path

import jsonschema
import pytest
from qtpillo_pixelguard.senales import (
    evaluar_exif_gps_desvio,
    evaluar_gps_en_ciudad,
    productor_ubicacion_reporte,
)
from qtpillo_pixelguard.senales.ubicacion import distancia_gran_circulo_m

EV1 = "11111111-1111-4111-8111-111111111111"
EV2 = "22222222-2222-4222-8222-222222222222"
MEDELLIN = (6.2442, -75.5812)
ESQUEMA_DETALLE = json.loads(
    (Path(__file__).resolve().parents[2] / "contracts" / "schemas" / "senal_detalle.v1.json")
    .read_text(encoding="utf-8")
)


def _meta(**extra):
    return {"gps_lat": MEDELLIN[0], "gps_lon": MEDELLIN[1], **extra}


class TestGpsEnCiudad:
    def test_ciudad_asignada_es_verdadero(self):
        med = evaluar_gps_en_ciudad(_meta(ciudad_asignada=True))
        assert (med["estado"], med["valor_bool"], med["familia"]) == ("evaluada", True, "gps_hora")
        assert med["motivo_omision"] is None and med["confianza"] == 1.0

    def test_fuera_de_toda_ciudad_es_falso(self):
        med = evaluar_gps_en_ciudad(_meta(ciudad_asignada=False))
        assert (med["estado"], med["valor_bool"]) == ("evaluada", False)

    @pytest.mark.parametrize("meta", [
        {"ciudad_asignada": True},                     # sin GPS del reporte
        _meta(),                                       # hecho de ciudad no calculado
        _meta(ciudad_asignada="05001"),                # forma inesperada: no se adivina
        None,
    ])
    def test_sin_hechos_se_omite_sin_fabricar_falso(self, meta):
        med = evaluar_gps_en_ciudad(meta)
        assert (med["estado"], med["motivo_omision"]) == ("omitida", "dato_ausente")
        assert med["valor_bool"] is None and med["valor"] is None


class TestExifGpsDesvio:
    def test_distancia_conocida(self):
        # 0,001° de latitud ≈ 111,2 m sobre el meridiano.
        exif = {"gps_lat": MEDELLIN[0] + 0.001, "gps_lon": MEDELLIN[1]}
        med = evaluar_exif_gps_desvio(_meta(exif_saneado=exif))
        assert med["estado"] == "evaluada"
        assert med["valor"] == pytest.approx(111.2, abs=0.5)
        assert med["detalle"]["distancia_m"] == med["valor"]

    def test_mismo_punto_es_cero(self):
        exif = {"gps_lat": MEDELLIN[0], "gps_lon": MEDELLIN[1]}
        assert evaluar_exif_gps_desvio(_meta(exif_saneado=exif))["valor"] == 0.0

    @pytest.mark.parametrize("meta", [
        _meta(),                                          # sin EXIF
        _meta(exif_saneado={"make": "Google"}),           # EXIF sin GPS
        _meta(exif_saneado={"gps_lat": 6.2}),             # GPS incompleto
        {"exif_saneado": {"gps_lat": 6.2, "gps_lon": -75.5}},  # sin GPS del navegador
        _meta(exif_saneado={"gps_lat": 95.0, "gps_lon": -75.5}),  # fuera de rango
    ])
    def test_sin_par_de_puntos_se_omite(self, meta):
        med = evaluar_exif_gps_desvio(meta)
        assert (med["estado"], med["motivo_omision"]) == ("omitida", "dato_ausente")
        assert med["valor"] is None

    def test_haversine_simetrica(self):
        a, b = (6.2442, -75.5812), (4.7110, -74.0721)   # Medellín ↔ Bogotá ≈ 240 km
        assert distancia_gran_circulo_m(a, b) == pytest.approx(distancia_gran_circulo_m(b, a))
        assert 230_000 < distancia_gran_circulo_m(a, b) < 250_000


def test_productor_replica_por_evidencia_y_cumple_contratos():
    exif = {"gps_lat": MEDELLIN[0], "gps_lon": MEDELLIN[1] + 0.002}
    salida = productor_ubicacion_reporte({
        EV1: {"metadatos": _meta(ciudad_asignada=True, exif_saneado=exif), "origen_dato": "real"},
        EV2: {"metadatos": _meta(ciudad_asignada=True), "origen_dato": "real"},
    })
    por_ev = salida["mediciones_por_evidencia"]
    assert [m["clave"] for m in por_ev[EV1]] == ["gps_en_ciudad", "exif_gps_desvio"]
    assert por_ev[EV1][0]["valor_bool"] is True and por_ev[EV2][0]["valor_bool"] is True
    assert por_ev[EV1][1]["estado"] == "evaluada" and por_ev[EV2][1]["estado"] == "omitida"
    assert salida["metricas"]["senales_ubicacion_evaluadas"] == 3
    for mediciones in por_ev.values():
        for med in mediciones:
            jsonschema.validate(med["detalle"], ESQUEMA_DETALLE)
            # Espejo de senales_antifraude_coherente: evaluada ⇔ trae su valor.
            if med["estado"] == "evaluada":
                assert (med["valor"] is None) != (med["valor_bool"] is None)
            else:
                assert med["valor"] is None and med["valor_bool"] is None
                assert med["motivo_omision"]
