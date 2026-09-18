from qtpillo_pixelguard.senales.contexto import evaluar_contexto_geotemporal, productor_contexto_geotemporal_reporte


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
