from types import SimpleNamespace

from qtpillo_pixelguard.score import calcular_evidencia
from qtpillo_pixelguard.senales.contexto import evaluar_contexto_geotemporal, productor_contexto_geotemporal_reporte

EV = "22222222-2222-4222-8222-222222222222"


def fuente(nombre, estado):
    return {"nombre": nombre, "estado": estado}


def test_tres_senales_siempre_no_evaluables():
    contexto = {"fuentes": [fuente("solar", "real"), fuente("calendario", "real"), fuente("open_meteo", "real"), fuente("osm_overpass", "real")]}
    mediciones = evaluar_contexto_geotemporal(contexto)
    assert [m["clave"] for m in mediciones] == ["hora_vs_sol", "clima_coherente", "osm_coherente"]
    assert all(m["estado"] == "omitida" and m["motivo_omision"] == "observacion_visual_ausente" for m in mediciones)
    assert all(m["valor"] is None and m["valor_bool"] is None for m in mediciones)


def test_fuente_caida_no_se_confunde_con_observacion():
    contexto = {"fuentes": [fuente("solar", "real"), fuente("open_meteo", "no_disponible"), fuente("osm_overpass", "no_aplicable")]}
    mediciones = evaluar_contexto_geotemporal(contexto)
    assert mediciones[0]["motivo_omision"] == "observacion_visual_ausente"
    assert mediciones[1]["motivo_omision"] == "fuente_externa_no_disponible"
    assert mediciones[2]["motivo_omision"] == "dato_ausente"


def test_productor_comparte_contexto_por_evidencia():
    salida = productor_contexto_geotemporal_reporte({"a": {"fuentes": []}, "b": {"fuentes": []}})
    assert len(salida["mediciones_por_evidencia"]) == 2
    assert all(len(valor) == 3 for valor in salida["mediciones_por_evidencia"].values())


def test_familia_canonica_por_senal():
    """La familia emitida coincide con el catálogo del perfil por señal."""
    contexto = {
        "fuentes": [
            fuente("solar", "real"),
            fuente("open_meteo", "real"),
            fuente("osm_overpass", "real"),
        ]
    }
    mediciones = evaluar_contexto_geotemporal(contexto)
    familias = {medicion["clave"]: medicion["familia"] for medicion in mediciones}
    assert familias == {
        "hora_vs_sol": "gps_hora",
        "clima_coherente": "contexto",
        "osm_coherente": "contexto",
    }


def _perfil_familias_canonicas():
    """Perfil mínimo que declara las familias canónicas del catálogo por señal."""
    return SimpleNamespace(
        umbrales={
            "hora_vs_sol": {"familia": "gps_hora"},
            "clima_coherente": {"familia": "contexto"},
            "osm_coherente": {"familia": "contexto"},
            "senal_control": {
                "familia": "calidad",
                "normalizacion": "identidad",
                "params": {},
                "umbral": None,
            },
        },
        peso_nominal=lambda _clave, _familia: 1.0,
        minimo_senales=0,
        familias_obligatorias=(),
        confianza_minima_veto=0.5,
        umbral_bajo=40.0,
        umbral_alto=70.0,
    )


def _senal_control_evaluada():
    return {
        "clave": "senal_control",
        "familia": "calidad",
        "estado": "evaluada",
        "motivo_omision": None,
        "valor": None,
        "valor_bool": None,
        "confianza": None,
        "explicacion": "senal de control evaluada",
        "detalle": {},
    }


def test_calcular_evidencia_acepta_familia_canonica_del_productor():
    """La salida del productor no rompe el contrato de familia del score."""
    mediciones = evaluar_contexto_geotemporal({"fuentes": [fuente("solar", "real")]})
    # El productor geotemporal siempre emite `omitida`; se agrega una señal de
    # control evaluada para que el score renormalice y devuelva resultado (el
    # piso exige al menos una señal con peso nominal > 0).
    resultado = calcular_evidencia(
        EV, mediciones + [_senal_control_evaluada()], _perfil_familias_canonicas()
    )
    por_clave = {senal["clave"]: senal for senal in resultado["senales"]}
    assert por_clave["hora_vs_sol"]["estado_evaluacion"] == "omitida"
    assert por_clave["hora_vs_sol"]["familia"] == "gps_hora"
    assert por_clave["clima_coherente"]["estado_evaluacion"] == "omitida"
    assert por_clave["osm_coherente"]["estado_evaluacion"] == "omitida"
