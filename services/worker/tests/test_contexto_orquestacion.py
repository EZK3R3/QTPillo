from datetime import datetime, timezone

from qtpillo_worker.contexto import construir_contexto_geotemporal_reporte
from qtpillo_worker.orquestacion.contexto import CoordinadorContexto


class Proveedor:
    def __init__(self, valor): self.valor = valor; self.llamadas = 0
    def consultar(self, *_args):
        self.llamadas += 1
        from qtpillo_worker.adaptadores.fuentes.geotemporal import procedencia
        return self.valor, procedencia("x", "test", "real", "ok", intentos=1)


def test_contexto_se_consulta_una_vez_y_queda_cerrado():
    objetivo = datetime(2026, 9, 17, 17, tzinfo=timezone.utc)
    clima = {"weather_code": 2, "cloud_cover": 20, "precipitation": 0, "rain": 0, "snowfall": 0}
    osm = {"direccion_aproximada": "Carrera 43A", "barrio": None, "comuna": None, "osm_tags": {"name": "Carrera 43A", "highway": "tertiary"}}
    om, op = Proveedor(clima), Proveedor(osm)
    contexto = CoordinadorContexto(open_meteo=om, overpass=op, reloj=lambda: objetivo).preparar({"latitud": 6.25, "longitud": -75.56, "precision_gps_m": 10, "capturado_en": objetivo, "recibido_en": objetivo, "timezone": "America/Bogota"})
    assert len(contexto["fuentes"]) == 4 and contexto["fuentes_disponibles"] == 4
    assert om.llamadas == op.llamadas == 1
    assert contexto["mapillary"] is None


def test_contexto_invalido_no_fabrica_temporal():
    assert construir_contexto_geotemporal_reporte({"capturado_en": "no"}, fuentes=[])["instante_objetivo"] is None
