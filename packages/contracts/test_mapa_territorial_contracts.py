"""Contratos del mapa territorial: territorios_geojson.v1, mapa_territorial.v1 y detalle_territorial.v1.

Cerrados, sin datos de reportes individuales, compatibles con pg_jsonschema (draft-7), con la cifra {n, suprimido} que
nunca publica una suprimida con valor, orígenes múltiples sin repetir con por_origen de tres claves, el detalle
suprimido como rama propia sin particiones, y la coherencia que el JSON Schema no expresa (orden, jerarquía,
partición raíz con solo supresión primaria, supresión complementaria en orden fijo hasta 2k, supresión heredada de
los ancestros, derivadas y cruce entre respuestas) en mapa_territorial_contracts."""
import copy
import json
import random
import sys
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

import mapa_territorial_contracts as mt
from check_contracts import expand, incompatibilidades_pg_jsonschema

RAIZ = Path(__file__).parent
GEOJSON, MAPA, DETALLE = mt.NOMBRES
ESTADOS_REPORTE = ["recibido", "en_analisis", "error_analisis", "descartado", "en_revision", "aprobado", "rechazado",
                   "devuelto", "duplicado", "purgado"]
# Tokens de nombres de propiedad que ningún contrato del mapa admite: identidad, ubicación o contenido de un reporte.
PROHIBIDOS = {"placa", "placas", "correo", "email", "ip", "documento", "telefono", "autor", "usuario", "validador",
              "lat", "lon", "latitud", "longitud", "ubicacion", "ubicaciones", "coordenadas", "fingerprint", "huella",
              "uuid", "expediente", "motivo", "descripcion", "score", "banda", "umbral", "evidencia", "evidencias"}
SUP = {"n": None, "suprimido": True}


def cargar(nombre):
    return mt.cargar(nombre)


def valido(nombre):
    return copy.deepcopy(mt.ejemplo(nombre))


def cifra(n, suprimido=False):
    return {"n": n, "suprimido": suprimido}


def fila(d, i):
    return d["territorios"][i]


def propiedades(nodo):
    if isinstance(nodo, dict):
        propias = list(nodo["properties"]) if isinstance(nodo.get("properties"), dict) else []
        return propias + [p for valor in nodo.values() for p in propiedades(valor)]
    if isinstance(nodo, list):
        return [p for valor in nodo for p in propiedades(valor)]
    return []


def cerrados(nodo, ruta="#"):
    """Todo objeto declara additionalProperties false y exige todas sus propiedades; la raíz del detalle se cierra en
    sus dos ramas oneOf."""
    if isinstance(nodo, dict):
        if nodo.get("type") == "object" and "oneOf" not in nodo:
            assert nodo.get("additionalProperties") is False, ruta
            assert set(nodo.get("required", [])) == set(nodo.get("properties", {})), f"{ruta}: todo campo es obligatorio"
        for clave, valor in nodo.items():
            cerrados(valor, f"{ruta}/{clave}")
    elif isinstance(nodo, list):
        for i, valor in enumerate(nodo):
            cerrados(valor, f"{ruta}/{i}")


def rechazan_ambas(nombre, dato):
    return all(not v.is_valid(dato) for v in mt.validadores(nombre))


def aceptan_ambas(nombre, dato):
    for validador in mt.validadores(nombre):
        validador.validate(dato)


def fila_territorio(tid, n, n_anterior, **derivadas):
    """Fila del agregado con derivadas null salvo las indicadas; n o n_anterior None = suprimida."""
    base = {"id": tid, "n": n, "suprimido": n is None, "n_anterior": n_anterior, "suprimido_anterior": n_anterior is None,
            "densidad_km2": None if n is None else round(n / 10, 4), "variacion": None, "tasa_aprobacion": None,
            "tasa_descarte": None, "codigo_principal": None, "participacion_principal": None}
    return {**base, **derivadas}


def mapa_nivel_1():
    """Nivel 1 sin padre con un municipio suprimido (partición raíz): los demás se publican y se ocultan los totales que
    lo incluyen (reportes_dentro, que es el alcance, reportes_filtrados y el reparto por origen)."""
    d = valido(MAPA)
    d["meta"].update(nivel=1, padre_id=None, alcance_id=None, reportes_dentro=SUP, reportes_alcance=SUP,
                     reportes_filtrados=SUP, reportes_alcance_anterior=cifra(131), reportes_filtrados_anterior=cifra(137),
                     territorios_total=3, territorios_con_reportes=2, territorios_suprimidos=1)
    d["meta"]["por_origen"].update(real=SUP, sin_origen=SUP)
    d["territorios"] = [fila_territorio("M05001", 120, 100, variacion=0.2), fila_territorio("M05079", None, 6),
                        fila_territorio("M05088", 20, 25, variacion=-0.2)]
    return d


def familia():
    """Tres agregados con los mismos periodo, filtros y orígenes que el ejemplo válido: nivel 1, nivel 2 sin padre y el
    ejemplo (nivel 3 bajo M05001-C14), con las mismas cifras donde se solapan."""
    ejemplo_n3 = valido(MAPA)
    n1 = valido(MAPA)
    n1["meta"].update(nivel=1, padre_id=None, alcance_id=None, reportes_alcance=cifra(140),
                      reportes_alcance_anterior=cifra(125), territorios_total=2, territorios_con_reportes=2,
                      territorios_suprimidos=0)
    n1["meta"]["por_origen"].update(real=cifra(130), sin_origen=cifra(10))
    n1["territorios"] = [fila_territorio("M05001", 120, 100, variacion=0.2), fila_territorio("M05079", 20, 25,
                                                                                             variacion=-0.2)]
    n2 = valido(MAPA)
    n2["meta"].update(nivel=2, padre_id=None, alcance_id="M05001", reportes_alcance=cifra(120),
                      reportes_alcance_anterior=cifra(100), territorios_total=3, territorios_con_reportes=3,
                      territorios_suprimidos=0)
    n2["meta"]["por_origen"].update(real=cifra(110), sin_origen=cifra(10))
    n2["territorios"] = [fila_territorio("M05001-C13", 40, 35), fila_territorio("M05001-C14", 30, 18),
                         fila_territorio("M05001-C15", 50, 47)]
    for f in n2["territorios"]:
        f["variacion"] = round((f["n"] - f["n_anterior"]) / f["n_anterior"], 4)
    return [n1, n2, ejemplo_n3]


# --- forma general -------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("nombre", mt.NOMBRES)
def test_esquema_valido_cerrado_versionado_y_compatible_con_pg_jsonschema(nombre):
    documento = cargar(nombre)
    Draft202012Validator.check_schema(documento)
    assert documento["$schema"] == "https://json-schema.org/draft/2020-12/schema"
    assert documento["title"] == nombre and documento["$id"] == f"https://qtpillo.quipux.com/schemas/{nombre}.json"
    raices = [documento["$defs"][r["$ref"].split("/")[-1]] for r in documento["oneOf"]] if "oneOf" in documento \
        else [documento]
    for raiz in raices:
        assert raiz["properties"]["version"] == {"type": "integer", "const": 1}
        assert "version" in raiz["required"]
    assert incompatibilidades_pg_jsonschema(expand(documento, documento)) == []
    cerrados(documento)


@pytest.mark.parametrize("nombre", mt.NOMBRES)
def test_sin_datos_de_reportes_en_nombres_de_propiedad(nombre):
    hallados = {p for p in propiedades(cargar(nombre)) if set(p.split("_")) & PROHIBIDOS}
    assert not hallados, hallados


@pytest.mark.parametrize("nombre", [MAPA, DETALLE])
def test_descripciones_con_la_regla_de_supresion_vigente(nombre):
    texto = json.dumps(cargar(nombre), ensure_ascii=False)
    assert "menor valor" not in texto and "empatadas" not in texto
    assert "2k" in texto and "orden fijo" in texto and "nunca por valor" in texto and "DA-73" in texto


def test_definiciones_compartidas_iguales_en_los_tres_contratos():
    g, m, d = (cargar(n)["$defs"] for n in mt.NOMBRES)
    patron = g["territorio_id"]["pattern"]
    assert m["territorio_id"]["pattern"] == d["territorio_id"]["pattern"] == patron
    assert {k: v for k, v in m["territorio_id"].items() if k != "description"} == \
        {k: v for k, v in d["territorio_id"].items() if k != "description"}
    for clave in ("cifra", "origen", "origenes", "fecha", "cifra_origen"):
        assert m[clave] == d[clave], clave
    for clave in ("type", "additionalProperties", "required", "properties"):
        assert m["por_origen"][clave] == d["por_origen"][clave], clave
    assert m["filtros"]["properties"] == d["meta"]["properties"]["filtros"]["properties"]
    assert m["k_minimo"]["minimum"] == d["meta"]["properties"]["k_minimo"]["minimum"] == 1
    assert m["k_minimo"]["maximum"] == d["meta"]["properties"]["k_minimo"]["maximum"] == \
        cargar("mapa_calor.v1")["properties"]["k_minimo"]["maximum"]
    assert m["ciudad_id"] == g["ciudad_id"]
    # El territorio del detalle y las propiedades de la geometría aplican las mismas reglas por nivel.
    territorio, props = d["territorio"], g["propiedades"]
    assert territorio["properties"]["tipo"]["enum"] == g["tipo_territorio"]["enum"]
    assert territorio["properties"]["nombre"] == props["properties"]["nombre"]
    assert territorio["properties"]["area_km2"] == {k: v for k, v in props["properties"]["area_km2"].items()
                                                    if k != "description"}
    reglas = copy.deepcopy(props["allOf"])
    reglas[2]["then"]["properties"].pop("tiene_hijos")
    assert territorio["allOf"] == reglas


def test_listas_cerradas_del_modelo_y_orden_fijo_del_modulo():
    m, d = cargar(MAPA)["$defs"], cargar(DETALLE)["$defs"]
    vehiculos = cargar("ingesta_reporte.v1")["properties"]["tipo_vehiculo"]["enum"]
    assert m["filtros"]["properties"]["estados"]["anyOf"][0]["items"]["enum"] == ESTADOS_REPORTE
    assert d["clave_estado"]["enum"] == ESTADOS_REPORTE[:-1] == list(mt.ESTADOS)
    assert m["filtros"]["properties"]["tipos_vehiculo"]["anyOf"][0]["items"]["enum"] == vehiculos
    assert d["clave_vehiculo"]["enum"] == [*vehiculos, "no_declarado"] == list(mt.VEHICULOS)
    assert d["clave_codigo"]["enum"] == list(mt.CODIGOS)
    assert m["fila_territorio"]["properties"]["codigo_principal"]["anyOf"][0]["enum"] == list(mt.CODIGOS[:5])
    publicas = cargar("estadisticas_publicas.v1")["$defs"]["fila_codigo"]["oneOf"][0]["properties"]["codigo"]["enum"]
    assert publicas == list(mt.CODIGOS[:6])
    assert m["origen"]["enum"] == list(mt.ORIGENES)
    publicado = d["detalle_publicado"]["properties"]
    for clave, filas in (("por_codigo", 7), ("por_estado", 9), ("por_tipo_vehiculo", 8), ("por_dia_franja", 28),
                         ("ciudad_por_codigo", 7)):
        assert publicado[clave]["minItems"] == publicado[clave]["maxItems"] == filas, clave
    assert len(mt.DIAS_FRANJAS) == 28 and publicado["serie_semanal"]["maxItems"] == 54
    # Los límites de los filtros son los de mapa_territorial_parametros (codigo_invalido, estado_invalido y
    # tipo_vehiculo_invalido con más elementos).
    filtros = m["filtros"]["properties"]
    assert [filtros[c]["anyOf"][0]["maxItems"] for c in ("codigos", "estados", "tipos_vehiculo")] == [200, 10, 7]


def test_detalle_suprimido_no_lleva_cifras_ni_particiones():
    suprimido = cargar(DETALLE)["$defs"]["detalle_suprimido"]
    assert set(suprimido["properties"]) == {"version", "territorio", "suprimido", "meta"}
    assert suprimido["properties"]["suprimido"]["const"] is True
    assert cargar(DETALLE)["required"] == suprimido["required"]


# --- espejo de public.supresion_k -----------------------------------------------------------------------------------

@pytest.mark.parametrize("valores,publicados,total_publicable", [
    ([3, 7, 0], [None, None, 0], True),
    ([3, 9, 7], [None, None, 7], True),
    ([3, 0, 0], [None, None, None], False),
    ([1, 1], [None, None], False),
    ([0, 0], [0, 0], True),
    ([7, 8], [7, 8], True),
    ([], [], True),
    ([20, 1, 1], [None, None, None], True),
    ([4, 4, 0], [None, None, None], False),
    ([1, 5], [None, None], False),
    ([4, 6, 7], [None, None, 7], True),
    ([0, 4, 6, 7], [0, None, None, 7], True),
    ([6, 6, 4], [None, 6, None], True),
    ([20, 3, 7, 0], [None, None, 7, 0], True),
    ([9, 5, 4, 0], [None, 5, None, 0], True),
    ([5, 2, 0, 0, 0, 0, 0, 0], [None] * 8, False),
])
def test_espejo_de_supresion_k_con_los_casos_de_pgtap_y_de_los_ejemplos(valores, publicados, total_publicable):
    assert mt.supresion_k(valores, 5) == (publicados, total_publicable)


@pytest.mark.parametrize("valores,k", [(None, 5), ([4, None], 5), ([4, -1], 5), ([4, 6], 0)])
def test_espejo_de_supresion_k_rechaza_argumentos_invalidos(valores, k):
    with pytest.raises(ValueError):
        mt.supresion_k(valores, k)


def test_particion_acepta_toda_salida_de_supresion_k_y_la_protege():
    azar = random.Random(105)
    for _ in range(3000):
        k = azar.choice([5, 10])
        valores = [azar.choice([0, 0, 1, 2, 3, 4, 5, 6, 7, 9, 12, 20]) for _ in range(azar.randint(1, 7))]
        publicados, _ = mt.supresion_k(valores, k)
        celdas = mt.cifras(publicados)
        total = sum(valores)
        for conocido in (cifra(total), None):
            hallazgos = []
            mt._particion("p", celdas, conocido, k, hallazgos)
            assert hallazgos == [], (valores, publicados, hallazgos)
        ocultas = [v for v, p in zip(valores, publicados) if p is None]
        if ocultas and len(ocultas) < len(valores):
            assert sum(ocultas) >= 2 * k and len(ocultas) >= 2
            assert any(not 0 < v < k for v in ocultas), "alguna no primaria"
            # Orden fijo: una celda positiva publicada nunca va antes que una complementaria.
            complementarias = [i for i, (v, p) in enumerate(zip(valores, publicados)) if p is None and v >= k]
            publicadas_positivas = [i for i, p in enumerate(publicados) if p]
            assert not complementarias or not publicadas_positivas or max(complementarias) < min(publicadas_positivas)
        assert all(p is None or p == 0 or p >= k for p in publicados)


# --- ejemplos ------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("nombre", mt.NOMBRES)
def test_ejemplos_en_ambas_semanticas(nombre):
    for validador in mt.validadores(nombre):
        validador.validate(mt.ejemplo(nombre))
        assert len(list(validador.iter_errors(mt.ejemplo(nombre, "invalido")))) >= 2


def test_ejemplo_valido_del_mapa_muestra_origenes_multiples_y_la_supresion_en_orden_fijo():
    dato = mt.ejemplo(MAPA)
    meta = dato["meta"]
    assert meta["origenes"] == ["real", "sin_origen"] and meta["por_origen"]["simulado"] is None
    assert [f["n"] for f in dato["territorios"]] == mt.supresion_k([20, 3, 7, 0], 5)[0]
    assert [f["n_anterior"] for f in dato["territorios"]] == mt.supresion_k([9, 5, 4, 0], 5)[0]


@pytest.mark.parametrize("nombre", mt.NOMBRES)
def test_ejemplo_valido_coherente(nombre):
    assert mt.validar(nombre, mt.ejemplo(nombre)) == []


def test_ejemplos_validos_cruzan():
    assert mt.cruzar(mt.ejemplo(GEOJSON), mt.ejemplo(MAPA), [mt.ejemplo(DETALLE)]) == []
    assert mt.cruzar_todo([mt.ejemplo(n) for n in reversed(mt.NOMBRES)]) == []


# --- rechazos del esquema (2020-12 y draft-7) -------------------------------------------------------------------------

@pytest.mark.parametrize("mutar", [
    lambda d: d["meta"].update(reportes_fuera=cifra(3, True)),
    lambda d: d["meta"].update(reportes_fuera=cifra(None, False)),
    lambda d: d["meta"].update(reportes_fuera=cifra(-1)),
    lambda d: d["meta"].update(reportes_fuera={"n": 3}),
    lambda d: d["meta"].update(reportes_fuera={"n": 6, "suprimido": False, "menor_que_k": False}),
    lambda d: d["meta"].update(origenes=[]),
    lambda d: d["meta"].update(origenes=["real", "real"]),
    lambda d: d["meta"].update(origenes=["mixto"]),
    lambda d: d["meta"].update(origenes=["real", "simulado", "sin_origen", "real"]),
    lambda d: d["meta"].update(origenes=None),
    lambda d: d["meta"].update(origen="real"),
    lambda d: d["meta"]["por_origen"].pop("simulado"),
    lambda d: d["meta"]["por_origen"].update(mixto=None),
    lambda d: d["meta"]["por_origen"].update(real=25),
    lambda d: d["meta"]["por_origen"].update(real=cifra(4, True)),
    lambda d: d["meta"].update(k_minimo=0),
    lambda d: d["meta"].update(k_minimo=101),
    lambda d: d["meta"].update(nivel=0),
    lambda d: d["meta"].update(nivel=4),
    lambda d: d["meta"].update(padre_id="M5001"),
    lambda d: d["meta"].update(alcance_id="05001"),
    lambda d: d["meta"].update(ciudad_id="5001"),
    lambda d: d["meta"].update(desde="2026-8-29"),
    lambda d: d["meta"].update(hasta="27/09/2026"),
    lambda d: d["meta"]["filtros"].update(estados=["aprobado", "aprobado"]),
    lambda d: d["meta"]["filtros"].update(estados=["archivado"]),
    lambda d: d["meta"]["filtros"].update(codigos=["D02"]),
    lambda d: d["meta"]["filtros"].update(codigos=[f"C.{i:02d}" for i in range(100)] * 3),
    lambda d: d["meta"]["filtros"].update(tipos_vehiculo=["no_declarado"]),
    lambda d: d["meta"]["filtros"].pop("codigos"),
    lambda d: d["meta"].update(placas=[]),
    lambda d: d["meta"].update(territorios_total=401),
    lambda d: d.update(version=2),
    lambda d: d.update(reporte_ids=[]),
    lambda d: fila(d, 0).update(id="M05001-C14-b1401"),
    lambda d: fila(d, 0).update(id="M05001-14-B1401"),
    lambda d: fila(d, 0).update(latitud=6.2),
    lambda d: fila(d, 2).update(n=-1),
    lambda d: fila(d, 2).update(n=7.5),
    lambda d: fila(d, 2).update(n=None),
    lambda d: fila(d, 1).update(n=3),
    lambda d: fila(d, 1).update(densidad_km2=9.8),
    lambda d: fila(d, 1).update(tasa_descarte=0.5),
    lambda d: fila(d, 1).update(tasa_aprobacion=0.5),
    lambda d: fila(d, 1).update(codigo_principal="C.02"),
    lambda d: fila(d, 1).update(participacion_principal=0.5),
    lambda d: fila(d, 3).update(suprimido_anterior=True),
    lambda d: fila(d, 2).update(codigo_principal="D.02"),
    lambda d: fila(d, 2).update(codigo_principal=None),
    lambda d: fila(d, 2).update(tasa_aprobacion=1.5),
    lambda d: fila(d, 0).update(tasa_aprobacion=1),
    lambda d: fila(d, 3).update(variacion=-2),
    lambda d: fila(d, 2).pop("participacion_principal"),
    lambda d: d.update(territorios=[fila(d, 3)] * 401),
])
def test_mapa_rechaza_cada_violacion(mutar):
    dato = valido(MAPA)
    mutar(dato)
    assert rechazan_ambas(MAPA, dato)


def feature(d, i=0):
    return d["features"][i]


@pytest.mark.parametrize("mutar", [
    lambda d: d.update(type="Feature"),
    lambda d: d.update(version=2),
    lambda d: d["meta"].update(fuentes=[]),
    lambda d: d["meta"].update(licencia_conjunto="CC BY-NC 4.0"),
    lambda d: d["meta"]["fuentes"][0].update(url="http://geoportal.dane.gov.co/"),
    lambda d: d["meta"]["fuentes"][0].update(atribucion="DANE"),
    lambda d: d["meta"]["fuentes"][0].update(consultado_en="28/09/2026"),
    lambda d: d["meta"]["fuentes"][0].update(huella_sha256="0" * 64),
    lambda d: d["meta"].update(nivel=4),
    lambda d: feature(d).update(id="m05001-c14-b1401"),
    lambda d: feature(d).update(bbox=[-75.575, 6.205, -75.57, 6.21]),
    lambda d: feature(d)["geometry"].update(type="Polygon"),
    lambda d: feature(d)["geometry"].update(coordinates=[[[[-75.575, 6.205], [-75.57, 6.205], [-75.575, 6.205]]]]),
    lambda d: feature(d)["geometry"].update(coordinates=[[[[-75.575, 6.205, 1480]] * 5]]),
    lambda d: feature(d)["geometry"].update(coordinates=[[[[-275.575, 6.205]] * 5]]),
    lambda d: feature(d)["geometry"].update(coordinates=[]),
    lambda d: feature(d)["properties"].update(tipo="comuna"),
    lambda d: feature(d)["properties"].update(tipo="municipio"),
    lambda d: feature(d)["properties"].update(tiene_hijos=True),
    lambda d: feature(d)["properties"].update(padre_id=None),
    lambda d: feature(d)["properties"].update(padre_id="M05001"),
    lambda d: feature(d)["properties"].update(id="M05001-C14"),
    lambda d: feature(d)["properties"].update(area_km2=0),
    lambda d: feature(d)["properties"].update(nombre=""),
    lambda d: feature(d)["properties"].update(cp=[-75.57]),
    lambda d: feature(d)["properties"].update(reportes=12),
    lambda d: feature(d)["properties"].update(nivel=1, tipo="municipio", padre_id=None, id="M05001-C14"),
    lambda d: d.update(features=[feature(d)] * 401),
])
def test_geojson_rechaza_cada_violacion(mutar):
    dato = valido(GEOJSON)
    mutar(dato)
    assert rechazan_ambas(GEOJSON, dato)


def suprimido(d):
    return {"version": 1, "territorio": d["territorio"], "suprimido": True, "meta": d["meta"]}


@pytest.mark.parametrize("mutar", [
    lambda d: d.update(suprimido=True),
    lambda d: d.pop("n"),
    lambda d: d.update(n=None),
    lambda d: d.update(n=3.5),
    lambda d: d.update(ubicaciones=[]),
    lambda d: d.update(version=2),
    lambda d: d.pop("meta"),
    lambda d: d["meta"].update(origenes=[]),
    lambda d: d["meta"].update(origenes=["real", "real"]),
    lambda d: d["meta"].update(origenes=["real", "mixto"]),
    lambda d: d["meta"].update(k_minimo=0),
    lambda d: d["por_origen"].pop("sin_origen"),
    lambda d: d["por_estado"].__setitem__(8, {"clave": "purgado", "n": 0, "suprimido": False}),
    lambda d: d["por_estado"].append({"clave": "purgado", "n": 0, "suprimido": False}),
    lambda d: d["por_estado"].pop(),
    lambda d: d["por_estado"].__setitem__(5, {"clave": "aprobado", "n": 12, "suprimido": True}),
    lambda d: d["por_estado"].__setitem__(5, {"clave": "aprobado", "n": None, "suprimido": False}),
    lambda d: d["por_codigo"].__setitem__(0, {"clave": "D.02", "n": 10, "suprimido": False}),
    lambda d: d["por_codigo"].__setitem__(0, {"clave": "C.02", "n": 10, "suprimido": False, "placa": "ABC123"}),
    lambda d: d["por_tipo_vehiculo"].pop(),
    lambda d: d["por_dia_franja"].__setitem__(0, {"dia": 8, "franja": 0, "n": 0, "suprimido": False}),
    lambda d: d["por_dia_franja"].__setitem__(0, {"dia": 1, "franja": 4, "n": 0, "suprimido": False}),
    lambda d: d["por_dia_franja"].pop(),
    lambda d: d.update(serie_semanal=[]),
    lambda d: d.update(serie_semanal=d["serie_semanal"] * 11),
    lambda d: d["serie_semanal"][0].update(semana="2026-W35"),
    lambda d: d.update(ciudad_n=cifra(3, True)),
    lambda d: d.update(mediana_horas_decision=-1),
    lambda d: d["territorio"].update(tipo="comuna"),
    lambda d: d["territorio"].update(nivel=2),
    lambda d: d["territorio"].update(id="M05001-C14-B"),
    lambda d: d["territorio"].update(poblacion=12000),
])
def test_detalle_rechaza_cada_violacion(mutar):
    dato = valido(DETALLE)
    mutar(dato)
    assert rechazan_ambas(DETALLE, dato)


@pytest.mark.parametrize("mutar", [
    lambda d: d.update(n=20),
    lambda d: d.update(por_origen=valido(DETALLE)["por_origen"]),
    lambda d: d.update(suprimido=False),
    lambda d: d.pop("meta"),
    lambda d: d["meta"].pop("filtros"),
])
def test_detalle_suprimido_rechaza_cifras_y_exige_meta(mutar):
    dato = suprimido(valido(DETALLE))
    aceptan_ambas(DETALLE, dato)
    mutar(dato)
    assert rechazan_ambas(DETALLE, dato)


# --- variantes aceptadas -------------------------------------------------------------------------------------------

def solo_simulados(d):
    d["meta"].update(origenes=["simulado"])
    d["meta"]["por_origen"] = {"real": None, "simulado": d["meta"]["reportes_alcance"], "sin_origen": None}


def todo_suprimido(d):
    for clave in ("reportes_filtrados", "reportes_dentro", "reportes_fuera", "reportes_alcance",
                  "reportes_filtrados_anterior", "reportes_alcance_anterior"):
        d["meta"][clave] = SUP
    d["meta"]["por_origen"].update(real=SUP, sin_origen=SUP)


@pytest.mark.parametrize("mutar", [
    solo_simulados,
    lambda d: d["meta"].update(origenes=["real", "simulado", "sin_origen"]),
    todo_suprimido,
    lambda d: d.update(territorios=[]),
    lambda d: d.update(mapa_nivel_1()),
    lambda d: d["meta"].update(filtros={"estados": ["aprobado", "rechazado"], "codigos": ["C.02", "sin_clasificar"],
                                        "tipos_vehiculo": ["moto"]}),
    lambda d: d["meta"].update(filtros={"estados": [], "codigos": [], "tipos_vehiculo": []}),
    lambda d: d["meta"]["filtros"].update(codigos=[f"{letra}.{i:02d}" for letra in "ABCD" for i in range(50)]),
    lambda d: fila(d, 3).update(variacion=12.5, tasa_aprobacion=0.4286),
    lambda d: fila(d, 2).update(tasa_aprobacion=0.8, codigo_principal="C.14"),
    lambda d: fila(d, 3).update(n=None, suprimido=True, densidad_km2=None),
])
def test_mapa_acepta_variantes(mutar):
    dato = valido(MAPA)
    mutar(dato)
    aceptan_ambas(MAPA, dato)


@pytest.mark.parametrize("mutar", [
    lambda d: d.update(features=[]),
    lambda d: d.update(meta={**d["meta"], "nivel": 1, "padre_id": None}, features=[{
        "type": "Feature", "id": "M05079", "geometry": feature(d)["geometry"],
        "properties": {"id": "M05079", "nombre": "Municipio de ejemplo", "tipo": "municipio", "nivel": 1,
                       "padre_id": None, "area_km2": 0.306, "cp": [-75.5725, 6.2075], "tiene_hijos": False}}]),
    lambda d: feature(d)["geometry"].update(coordinates=feature(d)["geometry"]["coordinates"] * 2),
    lambda d: feature(d)["properties"].update(tipo="area_especial"),
])
def test_geojson_acepta_variantes(mutar):
    dato = valido(GEOJSON)
    mutar(dato)
    aceptan_ambas(GEOJSON, dato)


@pytest.mark.parametrize("mutar", [
    lambda d: d.update(mediana_horas_decision=None, ciudad_n=SUP),
    lambda d: d.update(serie_semanal=[{"semana": "2026-09-21", "n": 7, "suprimido": False}] * 54),
    lambda d: d["meta"].update(filtros={"estados": ["purgado"], "codigos": None, "tipos_vehiculo": None}),
])
def test_detalle_acepta_variantes(mutar):
    dato = valido(DETALLE)
    mutar(dato)
    aceptan_ambas(DETALLE, dato)


# --- coherencia que el esquema no expresa ---------------------------------------------------------------------------

def coherencia_detecta(nombre, dato, fragmento):
    assert mt.errores_esquema(nombre, dato) == [], "la mutación debe cumplir el esquema"
    hallazgos = mt.coherencia(nombre, dato)
    assert any(fragmento in h for h in hallazgos), hallazgos


def coherencia_acepta(nombre, dato):
    assert mt.validar(nombre, dato) == []


def invertir_filas(d):
    d["territorios"].reverse()


def complementaria_ausente(d):
    fila(d, 0).update(n=20, suprimido=False, densidad_km2=65.3595)
    d["meta"].update(territorios_suprimidos=1, territorios_con_reportes=2)


def suprimidas_bajo_2k(d):
    d["meta"]["reportes_alcance"] = cifra(16)
    d["meta"]["por_origen"].update(real=cifra(11))


def variacion_mal_calculada(d):
    fila(d, 2).update(n_anterior=5, suprimido_anterior=False, variacion=0.3)


def filas_superan_alcance(d):
    d["meta"]["reportes_alcance"] = cifra(6)
    d["meta"]["por_origen"].update(real=cifra(6), sin_origen=cifra(0))


def alcance_suprimido_con_filas_publicadas(d):
    d["meta"]["reportes_alcance"] = SUP
    d["meta"]["por_origen"].update(real=SUP, sin_origen=SUP)


@pytest.mark.parametrize("mutar,fragmento", [
    (lambda d: d["meta"].update(origenes=["sin_origen", "real"]), "fuera del orden"),
    (lambda d: d["meta"]["por_origen"].update(simulado=cifra(0)), "null exactamente cuando el origen"),
    (lambda d: d["meta"]["por_origen"].update(sin_origen=None), "null exactamente cuando el origen"),
    (lambda d: d["meta"].update(reportes_alcance=SUP), "total suprimido con alguna celda publicada"),
    (alcance_suprimido_con_filas_publicadas, "publicado bajo el alcance suprimido"),
    (lambda d: d["meta"]["por_origen"].update(real=cifra(24)), "no suman el total"),
    (lambda d: d["meta"]["por_origen"].update(real=SUP), "falta la complementaria"),
    (lambda d: d["meta"].update(reportes_dentro=cifra(3)), "entre 1 y k - 1"),
    (lambda d: d["meta"].update(reportes_filtrados=cifra(150)), "no es dentro + fuera"),
    (lambda d: d["meta"].update(reportes_fuera=SUP), "publicado exactamente cuando"),
    (lambda d: d["meta"].update(alcance_id="M05001"), "alcance_id"),
    (lambda d: d["meta"].update(anterior_desde="2026-07-29"), "periodo anterior"),
    (lambda d: d["meta"].update(desde="2025-08-29", anterior_desde="2024-08-27", anterior_hasta="2025-08-28"), "366"),
    (invertir_filas, "fuera de orden"),
    (lambda d: fila(d, 3).update(id="M05001-C15-B1501"), "descendientes de padre_id"),
    (lambda d: d["meta"].update(territorios_total=5), "territorios_total"),
    (lambda d: d["meta"].update(territorios_con_reportes=2), "territorios_con_reportes"),
    (lambda d: d["meta"].update(territorios_suprimidos=1), "territorios_suprimidos"),
    (complementaria_ausente, "falta la complementaria"),
    (suprimidas_bajo_2k, "menos de 2k"),
    (lambda d: fila(d, 2).update(densidad_km2=None), "densidad_km2: null exactamente"),
    (lambda d: fila(d, 3).update(densidad_km2=0.5), "con n 0"),
    (lambda d: fila(d, 3).update(variacion=0.1), "variacion: requiere"),
    (variacion_mal_calculada, "(n - n_anterior) / n_anterior"),
    (lambda d: fila(d, 3).update(tasa_descarte=0), "tasa_descarte: requiere"),
    (lambda d: fila(d, 3).update(tasa_aprobacion=0.5), "tasa_aprobacion: requiere"),
    (lambda d: fila(d, 3).update(codigo_principal="C.02"), "codigo_principal: requiere"),
    (lambda d: fila(d, 3).update(codigo_principal="C.02", participacion_principal=0.5), "participacion_principal"),
    (lambda d: fila(d, 2).update(participacion_principal=None), "falta con codigo_principal"),
    (lambda d: d["meta"].update(padre_id="M05001-C14-B1401", alcance_id="M05001-C14-B1401"), "nivel menor"),
    (filas_superan_alcance, "superan"),
])
def test_coherencia_del_mapa(mutar, fragmento):
    dato = valido(MAPA)
    mutar(dato)
    coherencia_detecta(MAPA, dato, fragmento)


def test_derivadas_con_n_cero_admiten_variacion():
    hallazgos = []
    mt._derivadas("f", fila_territorio("M05001-C14", 0, 9, densidad_km2=0, variacion=-1), hallazgos)
    assert hallazgos == []


def test_ceros_suprimidos_por_la_complementaria_o_un_ancestro():
    dato = valido(MAPA)
    dato["meta"].update(reportes_alcance=SUP, reportes_alcance_anterior=SUP, territorios_con_reportes=0,
                        territorios_suprimidos=4)
    dato["meta"]["por_origen"].update(real=SUP, sin_origen=SUP)
    dato["territorios"] = [fila_territorio(f["id"], None, None) for f in dato["territorios"]]
    coherencia_acepta(MAPA, dato)


# --- partición raíz y alcance municipal -----------------------------------------------------------------------------

def test_nivel_1_con_un_municipio_suprimido_solo_oculta_los_totales():
    coherencia_acepta(MAPA, mapa_nivel_1())


def dentro_publicado_con_municipio_suprimido(d):
    d["meta"].update(reportes_dentro=cifra(145), reportes_alcance=cifra(145), reportes_filtrados=cifra(151))
    d["meta"]["por_origen"].update(real=cifra(140), sin_origen=cifra(5))


def dentro_suprimido_sin_municipios_suprimidos(d):
    fila(d, 1).update(n=5, suprimido=False, densidad_km2=0.5)
    d["meta"].update(territorios_con_reportes=3, territorios_suprimidos=0)


@pytest.mark.parametrize("mutar,fragmento", [
    (dentro_publicado_con_municipio_suprimido, "exactamente cuando lo están todos los municipios"),
    (dentro_suprimido_sin_municipios_suprimidos, "exactamente cuando lo están todos los municipios"),
    (lambda d: d["meta"].update(reportes_alcance_anterior=cifra(130)), "no suman el total"),
    (lambda d: d["meta"].update(reportes_alcance_anterior=SUP), "reportes_dentro anterior suprimido"),
    (lambda d: d["meta"].update(reportes_alcance=cifra(140)), "sin alcance_id es reportes_dentro"),
    (lambda d: fila(d, 0).update(n=4, densidad_km2=0.4, variacion=-0.96), "entre 1 y k - 1"),
])
def test_coherencia_de_la_particion_raiz(mutar, fragmento):
    dato = mapa_nivel_1()
    mutar(dato)
    coherencia_detecta(MAPA, dato, fragmento)


def test_alcance_municipal_suprimido_con_reportes_dentro_publicado():
    dato = familia()[1]
    coherencia_acepta(MAPA, dato)
    dato["meta"].update(reportes_alcance=SUP)
    dato["meta"]["por_origen"].update(real=SUP, sin_origen=SUP)
    dato["territorios"] = [fila_territorio(f["id"], None, f["n_anterior"]) for f in dato["territorios"]]
    dato["meta"].update(territorios_con_reportes=0, territorios_suprimidos=3)
    coherencia_detecta(MAPA, dato, "municipio suprimido con reportes_dentro publicado")


# --- detalle ---------------------------------------------------------------------------------------------------------

def celda(d, particion, i, n, supr=False):
    d[particion][i] = {**d[particion][i], "n": n, "suprimido": supr}


def solo_real_distinto(d):
    d["meta"]["origenes"] = ["real"]
    d["por_origen"] = {"real": cifra(15), "simulado": None, "sin_origen": None}


def ciudad_suprimida(d):
    d["ciudad_n"] = SUP


def codigos_suprimidos_bajo_2k(d):
    celda(d, "por_codigo", 0, None, True)
    celda(d, "por_codigo", 1, None, True)


@pytest.mark.parametrize("mutar,fragmento", [
    (lambda d: d["por_codigo"].insert(0, d["por_codigo"].pop(1)), "orden fijo"),
    (lambda d: d["por_estado"].reverse(), "orden fijo"),
    (lambda d: d["ciudad_por_codigo"].reverse(), "orden fijo"),
    (lambda d: d["serie_semanal"].pop(), "semana ISO"),
    (lambda d: d["por_dia_franja"].insert(0, d["por_dia_franja"].pop(1)), "7 × 4"),
    (lambda d: celda(d, "por_estado", 0, 3), "entre 1 y k - 1"),
    (lambda d: celda(d, "por_codigo", 1, None, True), "falta la complementaria"),
    (codigos_suprimidos_bajo_2k, "menos de 2k"),
    (lambda d: celda(d, "por_estado", 5, 6), "no suman el total"),
    (lambda d: celda(d, "ciudad_por_codigo", 0, 59), "no suman el total"),
    (lambda d: celda(d, "ciudad_por_codigo", 0, 61), "superan el total"),
    (lambda d: celda(d, "serie_semanal", 0, 25), "superan el total"),
    (ciudad_suprimida, "total suprimido con alguna celda publicada"),
    (lambda d: d["territorio"].update(padre_id="M05001-C13"), "prefijo"),
    (lambda d: d["por_origen"].update(real=cifra(6)), "no suman el total"),
    (lambda d: d["meta"].update(origenes=["real"]), "null exactamente cuando el origen"),
    (solo_real_distinto, "un solo origen"),
    (lambda d: d["meta"].update(hasta="2026-08-28"), "366"),
    (lambda d: d.update(n=3), "entre 1 y k - 1"),
])
def test_coherencia_del_detalle(mutar, fragmento):
    dato = valido(DETALLE)
    mutar(dato)
    coherencia_detecta(DETALLE, dato, fragmento)


def ciudad_y_reparto_suprimidos(d):
    d["ciudad_n"] = SUP
    d["ciudad_por_codigo"] = [{**f, "n": None, "suprimido": True} for f in d["ciudad_por_codigo"]]


def particion_suprimida_con_ceros(d):
    d["por_codigo"] = [{**f, "n": None, "suprimido": True} for f in d["por_codigo"]]


@pytest.mark.parametrize("mutar", [ciudad_y_reparto_suprimidos, particion_suprimida_con_ceros])
def test_detalle_acepta_supresion_entera(mutar):
    dato = valido(DETALLE)
    mutar(dato)
    coherencia_acepta(DETALLE, dato)


def test_coherencia_del_detalle_suprimido_solo_revisa_territorio_y_meta():
    dato = suprimido(valido(DETALLE))
    assert mt.validar(DETALLE, dato) == []
    dato["meta"]["origenes"] = ["sin_origen", "real"]
    coherencia_detecta(DETALLE, dato, "fuera del orden")


# --- geometrías -----------------------------------------------------------------------------------------------------

def anillo_abierto(d):
    feature(d)["geometry"]["coordinates"][0][0][-1] = [-75.575, 6.2051]


@pytest.mark.parametrize("mutar,fragmento", [
    (lambda d: d["features"].reverse(), "fuera de orden"),
    (lambda d: feature(d, 3).update(id="M05001-C14-BINST5"), "id distinto de properties.id"),
    (lambda d: d["meta"].update(nivel=2, padre_id=None), "nivel distinto del pedido"),
    (lambda d: feature(d)["properties"].update(padre_id="M05001-C13"), "prefijo"),
    (anillo_abierto, "sin cerrar"),
    (lambda d: feature(d)["properties"].update(cp=[-75.57, 95]), "fuera de rango"),
    (lambda d: d["meta"]["fuentes"].append(d["meta"]["fuentes"][0]), "repetido"),
    (lambda d: d["meta"].update(licencia_conjunto="CC BY 4.0"), "compartir igual"),
    (lambda d: d["meta"].update(padre_id="M05001-C13"), "descendientes de padre_id"),
])
def test_coherencia_de_las_geometrias(mutar, fragmento):
    dato = valido(GEOJSON)
    mutar(dato)
    coherencia_detecta(GEOJSON, dato, fragmento)


# --- cruce entre respuestas -----------------------------------------------------------------------------------------

def descarte_suprimido_en_el_detalle(g, m, d):
    d["por_estado"][3] = {"clave": "descartado", "n": None, "suprimido": True}


@pytest.mark.parametrize("mutar,fragmento", [
    (lambda g, m, d: m["territorios"].pop(), "mismos ids"),
    (lambda g, m, d: fila(m, 2).update(densidad_km2=20.0), "densidad_km2"),
    (lambda g, m, d: d.update(n=21), "n distinta"),
    (lambda g, m, d: d["meta"].update(origenes=["real"]), "meta/origenes"),
    (lambda g, m, d: d["meta"].update(k_minimo=10), "meta/k_minimo"),
    (lambda g, m, d: d.update(ciudad_n=cifra(141)), "ciudad_n"),
    (lambda g, m, d: d["territorio"].update(nombre="Otro barrio"), "atributos"),
    (lambda g, m, d: d["territorio"].update(id="M05001-C14-B1402", nombre="Barrio de ejemplo 2"), "suprimido distinto"),
    (lambda g, m, d: d["territorio"].update(id="M05001-C14-B1409"), "fuera del agregado"),
    (lambda g, m, d: g["meta"].update(nivel=2), "meta/nivel"),
    (lambda g, m, d: fila(m, 2).update(tasa_aprobacion=0.55), "tasa_aprobacion no corresponde"),
    (lambda g, m, d: fila(m, 2).update(codigo_principal="C.14"), "codigo_principal no corresponde"),
    (lambda g, m, d: fila(m, 2).update(participacion_principal=0.4), "participacion_principal no corresponde"),
    (descarte_suprimido_en_el_detalle, "tasa_descarte no corresponde"),
])
def test_cruce_entre_respuestas(mutar, fragmento):
    g, m, d = valido(GEOJSON), valido(MAPA), valido(DETALLE)
    mutar(g, m, d)
    assert any(fragmento in h for h in mt.cruzar(g, m, [d])), mt.cruzar(g, m, [d])


def test_cruce_con_detalle_suprimido_de_una_fila_suprimida():
    d = suprimido(valido(DETALLE))
    d["territorio"].update(id="M05001-C14-B1402", nombre="Barrio de ejemplo 2")
    assert mt.cruzar(valido(GEOJSON), valido(MAPA), [d]) == []


def test_familia_de_agregados_coherente_y_cruzada():
    mapas = familia()
    for dato in mapas:
        coherencia_acepta(MAPA, dato)
    assert mt.cruzar_niveles(mapas) == []
    assert mt.cruzar_todo([*reversed(mapas), valido(GEOJSON), valido(DETALLE)]) == []


def comuna_distinta(mapas):
    fila(mapas[1], 1).update(n=31, densidad_km2=3.1)


def comuna_suprimida_con_barrios_publicados(mapas):
    fila(mapas[1], 1).update(n=None, suprimido=True, densidad_km2=None, variacion=None)
    mapas[2]["meta"]["reportes_alcance"] = SUP


def municipio_suprimido_con_barrio_publicado(mapas):
    fila(mapas[0], 0).update(n=None, suprimido=True, densidad_km2=None, variacion=None)
    mapas[1]["meta"]["reportes_alcance"] = SUP


def barrio_publicado_solo(mapas):
    nivel_3 = copy.deepcopy(mapas[2])
    nivel_3["meta"].update(padre_id="M05001", alcance_id="M05001", reportes_alcance=cifra(120),
                           reportes_alcance_anterior=cifra(100))
    fila(nivel_3, 0).update(n=20, suprimido=False)
    mapas[2] = nivel_3


@pytest.mark.parametrize("mutar,fragmento", [
    (comuna_distinta, "cifra distinta entre respuestas"),
    (comuna_suprimida_con_barrios_publicados, "publicado bajo el ancestro suprimido M05001-C14"),
    (municipio_suprimido_con_barrio_publicado, "publicado bajo el ancestro suprimido M05001"),
    (barrio_publicado_solo, "falta la complementaria"),
    (lambda mapas: mapas[0]["meta"].update(reportes_fuera=cifra(7), reportes_filtrados=cifra(147)), "reportes_fuera"),
    (lambda mapas: mapas[1]["meta"].update(k_minimo=6), "no son comparables"),
])
def test_cruce_entre_niveles(mutar, fragmento):
    mapas = familia()
    mutar(mapas)
    hallazgos = mt.cruzar_niveles(mapas)
    assert any(fragmento in h for h in hallazgos), hallazgos


def test_cruzar_todo_exige_un_agregado_y_detalles_de_sus_territorios():
    assert mt.cruzar_todo([valido(GEOJSON)]) == ["--cruzar necesita al menos una respuesta de mapa_territorial.v1"]
    otro = valido(DETALLE)
    otro["territorio"].update(id="M05001-C15-B1501", padre_id="M05001-C15")
    assert any("fuera de todo agregado" in h for h in mt.cruzar_todo([valido(MAPA), otro]))
    with pytest.raises(ValueError):
        mt.contrato_de({"version": 1})


# --- literal, compuerta y línea de órdenes ---------------------------------------------------------------------------

@pytest.mark.parametrize("nombre", mt.NOMBRES)
def test_literal_sql_es_el_esquema_expandido(nombre):
    literal = mt.literal(nombre)
    assert literal.startswith("'") and literal.endswith("'::json")
    assert json.loads(literal[1:-len("'::json")].replace("''", "'")) == mt.esquema(nombre)


def test_compuerta_y_check_contracts():
    assert "cruce" in mt.check()
    fuente = (RAIZ / "check_contracts.py").read_text(encoding="utf-8")
    assert "import mapa_territorial_contracts" in fuente and "mapa_territorial_contracts.check()" in fuente


def test_errores_de_esquema_sin_el_valor_rechazado():
    dato = valido(MAPA)
    fila(dato, 0)["placa"] = "ABC123"
    errores = mt.errores_esquema(MAPA, dato)
    assert errores and all("ABC123" not in e for e in errores)


def ejecutar(monkeypatch, *argumentos):
    monkeypatch.setattr(sys, "argv", ["mapa_territorial_contracts.py", *argumentos])
    return mt.main()


def test_linea_de_ordenes(tmp_path, monkeypatch, capsys):
    ejemplos = RAIZ / "examples"
    rutas = [str(ejemplos / f"{n}.valido.json") for n in mt.NOMBRES]
    assert ejecutar(monkeypatch, "--validar", MAPA, rutas[1]) == 0
    assert ejecutar(monkeypatch, "--validar", MAPA, str(ejemplos / f"{MAPA}.invalido.json")) == 1
    crudo = tmp_path / "mapa.json"
    crudo.write_text(json.dumps(mt.ejemplo(MAPA)), encoding="utf-8")
    assert ejecutar(monkeypatch, "--validar", MAPA, str(crudo)) == 0
    assert ejecutar(monkeypatch, "--cruzar", *rutas) == 0
    assert ejecutar(monkeypatch, "--cruzar", rutas[2], rutas[1], rutas[0]) == 0
    niveles = []
    for i, dato in enumerate(familia()):
        ruta = tmp_path / f"nivel{i}.json"
        ruta.write_text(json.dumps(dato), encoding="utf-8")
        niveles.append(str(ruta))
    assert ejecutar(monkeypatch, "--cruzar", *niveles, *rutas) == 0
    distinto = valido(DETALLE)
    distinto["n"] = 21
    otro = tmp_path / "detalle.json"
    otro.write_text(json.dumps(distinto), encoding="utf-8")
    assert ejecutar(monkeypatch, "--cruzar", rutas[0], rutas[1], str(otro)) == 1
    capsys.readouterr()
    assert ejecutar(monkeypatch, "--literal", GEOJSON) == 0
    assert capsys.readouterr().out.strip() == mt.literal(GEOJSON)
    with pytest.raises(SystemExit):
        ejecutar(monkeypatch, "--validar", "mapa_calor.v1", rutas[1])
    ajeno = tmp_path / "ajeno.json"
    ajeno.write_text(json.dumps({"version": 1}), encoding="utf-8")
    with pytest.raises(SystemExit):
        ejecutar(monkeypatch, "--cruzar", str(ajeno))


# --- tipos generados ------------------------------------------------------------------------------------------------

def test_modelos_pydantic_aplican_el_contrato_sin_repetir_el_dato():
    sys.path.insert(0, str(RAIZ / "generated/py"))
    from pydantic import RootModel, ValidationError
    from qtpillo_contratos import ESQUEMAS, ContratoValidado, DetalleTerritorialV1, MapaTerritorialV1, \
        TerritoriosGeojsonV1

    modelos = {GEOJSON: TerritoriosGeojsonV1, MAPA: MapaTerritorialV1, DETALLE: DetalleTerritorialV1}
    for nombre, modelo in modelos.items():
        instancia = modelo.model_validate(mt.ejemplo(nombre))
        modelo.model_validate_json(instancia.model_dump_json(exclude_unset=True))
        with pytest.raises(ValidationError):
            modelo.model_validate(mt.ejemplo(nombre, "invalido"))
        assert ESQUEMAS[f"{modelo.__module__}.{modelo.__qualname__}"] == cargar(nombre)
    for modelo in (TerritoriosGeojsonV1, MapaTerritorialV1):
        assert issubclass(modelo, ContratoValidado)
    # La raíz oneOf del detalle se genera como RootModel de sus dos ramas: Pydantic las distingue por suprimido y la
    # validación canónica completa (formatos, reglas por nivel) la da mapa_territorial_contracts.validar().
    assert issubclass(DetalleTerritorialV1, RootModel)
    assert DetalleTerritorialV1.model_validate(suprimido(valido(DETALLE))).root.suprimido is True
    with pytest.raises(ValidationError):
        DetalleTerritorialV1.model_validate({**suprimido(valido(DETALLE)), "n": 20})
    with pytest.raises(ValidationError) as exc:
        MapaTerritorialV1.model_validate({**mt.ejemplo(MAPA), "placa": "ABC123"})
    assert "ABC123" not in str(exc.value)
    with pytest.raises(ValidationError):
        MapaTerritorialV1.model_validate({**mt.ejemplo(MAPA), "meta": {**mt.ejemplo(MAPA)["meta"], "origenes": []}})


def test_tipos_publicados_en_ts_y_python():
    ts = (RAIZ / "scripts/generar_ts.mjs").read_text(encoding="utf-8")
    py = (RAIZ / "scripts/generar_py.py").read_text(encoding="utf-8")
    for nombre in mt.NOMBRES:
        assert f'"{nombre}",' in ts and f"'{nombre}'" in py, nombre
        assert (RAIZ / "generated/ts" / f"{nombre}.ts").is_file(), nombre
    detalle = (RAIZ / "generated/ts/detalle_territorial.v1.ts").read_text(encoding="utf-8")
    assert "export type DetalleTerritorialV1 = DetallePublicado | DetalleSuprimido;" in detalle
    assert "suprimido: true;" in detalle and "export type Cifra =" in detalle
    mapa = (RAIZ / "generated/ts/mapa_territorial.v1.ts").read_text(encoding="utf-8")
    assert "export interface MapaTerritorialV1" in mapa and "export interface PorOrigen" in mapa
    assert 'export type Origen = "real" | "simulado" | "sin_origen";' in mapa
    geojson = (RAIZ / "generated/ts/territorios_geojson.v1.ts").read_text(encoding="utf-8")
    assert "export interface TerritoriosGeojsonV1" in geojson and "coordinates: Posicion[][][];" in geojson
    # Los tipos generados llevan la descripción vigente del esquema (se regeneran al cambiarla).
    assert "orden fijo" in mapa and "orden fijo" in detalle


# --- resumen_territorial.v1 ------------------------------------------------------------------------------------------

RESUMEN = mt.RESUMEN


def test_resumen_esquema_cerrado_sin_datos_de_reportes_y_con_las_definiciones_del_agregado():
    documento = cargar(RESUMEN)
    Draft202012Validator.check_schema(documento)
    assert documento["title"] == RESUMEN and documento["properties"]["version"] == {"type": "integer", "const": 1}
    assert incompatibilidades_pg_jsonschema(expand(documento, documento)) == []
    cerrados(documento)
    assert not {p for p in propiedades(documento) if set(p.split("_")) & PROHIBIDOS}
    m, r = cargar(MAPA)["$defs"], documento["$defs"]
    for clave in ("ciudad_id", "territorio_id", "fecha", "origen", "origenes", "filtros"):
        assert r[clave] == m[clave], clave
    assert "k_minimo" not in documento["properties"]["meta"]["properties"]
    assert r["fila_estado"]["properties"]["estado"]["enum"] == list(mt.ESTADOS)
    assert r["fila_vehiculo"]["properties"]["tipo"]["enum"] == list(mt.VEHICULOS)
    assert documento["properties"]["por_dia_hora"]["minItems"] == len(mt.DIAS_HORAS) == 168


def test_resumen_ejemplos_coherentes_y_cruzan_con_el_agregado():
    aceptan_ambas(RESUMEN, valido(RESUMEN))
    assert rechazan_ambas(RESUMEN, mt.ejemplo(RESUMEN, "invalido"))
    assert mt.coherencia(RESUMEN, valido(RESUMEN)) == []
    assert mt.contrato_de(valido(RESUMEN)) == RESUMEN
    assert mt.cruzar_todo([valido(MAPA), valido(RESUMEN)]) == []


def _primera_celda_con(d, n):
    return next(f for f in d["por_dia_hora"] if f["n"] == n)


@pytest.mark.parametrize("mutar, fragmento", [
    (lambda d: d["por_codigo"].reverse(), "fuera del orden"),
    (lambda d: d["por_codigo"].append(dict(d["por_codigo"][0])), "repetidos"),
    (lambda d: d["por_codigo"].append({"codigo": "C.29", "n": 0, "n_anterior": 0}), "sin reportes"),
    (lambda d: d["por_codigo"][0].update(n_anterior=7), "no suma n y n_anterior"),
    (lambda d: d["por_estado"].reverse(), "por_estado: estados fuera"),
    (lambda d: d["por_tipo_vehiculo"][0].update(n=13), "por_tipo_vehiculo: no suma n"),
    (lambda d: d["por_dia_hora"].reverse(), "7 × 24"),
    (lambda d: _primera_celda_con(d, 0).update(n=1), "por_dia_hora: no suma n"),
    (lambda d: d["decision"].update(decididos=10), "no caben"),
    (lambda d: d["decision"].update(aprobados=13, decididos=25), "más aprobados"),
    (lambda d: d["decision"].update(mediana_horas=None), "exactamente cuando hay decididos"),
    (lambda d: d["decision"].update(mediana_horas=40.0), "la mediana supera el p90"),
    (lambda d: d["meta"].update(anterior_desde="2026-07-29"), "periodo anterior"),
    (lambda d: d["meta"].update(origenes=["sin_origen", "real"]), "orden real, simulado"),
])
def test_coherencia_del_resumen(mutar, fragmento):
    d = valido(RESUMEN)
    mutar(d)
    hallazgos = mt.coherencia(RESUMEN, d)
    assert any(fragmento in h for h in hallazgos), hallazgos


@pytest.mark.parametrize("mutar, fragmento", [
    (lambda m, r: r.update(n=31), "n distinta"),
    (lambda m, r: r.update(n_anterior=17), "n_anterior distinta"),
    (lambda m, r: r["meta"].update(nivel=2, padre_id=None, alcance_id="M05001"), "ningún agregado"),
])
def test_cruce_del_resumen_con_el_agregado(mutar, fragmento):
    m, r = valido(MAPA), valido(RESUMEN)
    mutar(m, r)
    hallazgos = mt.cruzar_todo([m, r])
    assert any(fragmento in h for h in hallazgos), hallazgos


def test_cruce_del_resumen_omite_cifras_suprimidas_del_agregado():
    m, r = valido(MAPA), valido(RESUMEN)
    m["meta"]["reportes_alcance"] = SUP
    r["n"] = 99
    assert mt.cruzar_resumen(m, r) == []
