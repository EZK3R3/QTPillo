"""Contratos del mapa territorial del backoffice: territorios_geojson.v1, mapa_territorial.v1, detalle_territorial.v1
y resumen_territorial.v1.

Son las salidas de public.territorios_geojson(), public.mapa_territorial_reportes(),
public.detalle_territorial_reportes() y public.resumen_territorial_reportes() (validador y administrador). No respaldan ningún CHECK: la web las valida con
validador-esquema antes de pintarlas y la verificación de solo lectura del remoto las valida con este módulo. JSON
Schema no expresa todo lo que esas funciones garantizan, así que coherencia() comprueba el resto:

- orden y unicidad: features y filas por id en orden de punto de código (el de collate "C"), orígenes en el orden
  real, simulado, sin_origen, categorías de cada partición en su orden fijo, días × franjas y semanas ISO completas;
- jerarquía: nivel del id, prefijo del padre (id = padre_id || '-' || sufijo) y alcance del agregado;
- k-anonimato: toda cifra publicada es 0 o al menos k (las funciones aplican k = 1, cifras exactas, DA-97; las
  reglas valen para cualquier k). La partición raíz (municipios y fuera del área mapeada) solo
  lleva supresión primaria y su total (reportes_dentro) se publica exactamente cuando lo están todos los municipios.
  Toda otra partición sigue public.supresion_k (complementaria en orden fijo, DA-66 y DA-73): con alguna celda
  suprimida y otra publicada, las suprimidas son al menos dos y, si el total se conoce, suman al menos 2k; con el total suprimido (un ancestro, reportes_alcance o
  ciudad_n) todas salen suprimidas; sin suprimidas, las celdas suman su total. por_origen tiene null exactamente en
  los orígenes no seleccionados;
- derivadas: densidad con n publicada; variación con n y n_anterior publicadas y n_anterior mayor que 0; aprobación,
  descarte, código principal y participación solo con n publicada y mayor que 0;
- resumen: códigos sin repetir y ordenados por n, n_anterior y código; estados, vehículos y las 168 celdas de día ×
  hora en su orden; cada partición suma n (y los códigos, además, n_anterior); aprobados y rechazados caben en los
  decididos y la mediana y el p90 existen solo con decididos, con mediana ≤ p90.

cruzar() compara una respuesta de geometrías, una del agregado y detalles de sus territorios (mismos ids, densidad =
n / área, el detalle coincide con su fila, sus derivadas salen de sus particiones y ciudad_n es reportes_dentro).
cruzar_niveles() compara varias respuestas del agregado con los mismos periodo, filtros y orígenes: una misma cifra
por territorio en todas, ningún territorio publicado bajo un ancestro suprimido y cada grupo de hermanos con la
supresión que exige la cifra de su padre. cruzar_resumen() compara un resumen con el agregado del mismo alcance:
n y n_anterior son reportes_alcance y reportes_alcance_anterior cuando están publicados. supresion_k() es el
espejo en Python de public.supresion_k, para pruebas y ejemplos. check() aplica el lint de pg_jsonschema, los ejemplos en semánticas 2020-12 y draft-7 y la coherencia y el
cruce de los ejemplos válidos; check_contracts.py --check lo ejecuta.

    python packages/contracts/mapa_territorial_contracts.py --check
    python packages/contracts/mapa_territorial_contracts.py --validar mapa_territorial.v1 respuesta.json
    python packages/contracts/mapa_territorial_contracts.py --cruzar geojson.json mapa_n2.json mapa_n3.json detalle.json
    python packages/contracts/mapa_territorial_contracts.py --cruzar mapa_n2.json resumen_n2.json
    python packages/contracts/mapa_territorial_contracts.py --literal detalle_territorial.v1
"""
import argparse
import json
import sys
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

from jsonschema import Draft7Validator, Draft202012Validator, FormatChecker

from check_contracts import SCHEMAS, expand, incompatibilidades_pg_jsonschema, sql_literal

EXAMPLES = Path(__file__).parent / "examples"
NOMBRES = ("territorios_geojson.v1", "mapa_territorial.v1", "detalle_territorial.v1")
RESUMEN = "resumen_territorial.v1"
CONTRATOS = (*NOMBRES, RESUMEN)
ORIGENES = ("real", "simulado", "sin_origen")
CODIGOS = ("C.02", "C.03", "C.14", "C.24", "B.03", "otros", "sin_clasificar")
ESTADOS = ("recibido", "en_analisis", "error_analisis", "descartado", "en_revision", "aprobado", "rechazado", "devuelto",
           "duplicado")
VEHICULOS = ("carro", "moto", "taxi", "bus", "camion", "bicicleta", "otro", "no_declarado")
DIAS_FRANJAS = tuple((dia, franja) for dia in range(1, 8) for franja in range(4))
DIAS_HORAS = tuple((dia, hora) for dia in range(1, 8) for hora in range(24))
MAX_DIAS = 366
LICENCIA_COMPARTIR_IGUAL = "CC BY-SA 4.0"
# Media unidad del cuarto decimal más holgura de coma flotante: las derivadas salen redondeadas a 4 decimales.
TOLERANCIA = 0.00005 + 1e-9
SUPRIMIDA = {"n": None, "suprimido": True}


def cargar(nombre):
    return json.loads((SCHEMAS / f"{nombre}.json").read_text(encoding="utf-8"))


def esquema(nombre):
    """Esquema expandido (sin $ref): el que aplicaría pg_jsonschema y el que imprime --literal."""
    documento = cargar(nombre)
    return expand(documento, documento)


def literal(nombre):
    return sql_literal(esquema(nombre))


def ejemplo(nombre, tipo="valido"):
    return json.loads((EXAMPLES / f"{nombre}.{tipo}.json").read_text(encoding="utf-8"))["value"]


def validadores(nombre):
    """2020-12 con formatos (Python, web) y draft-7 sobre el esquema expandido (DA-37)."""
    return [Draft202012Validator(cargar(nombre), format_checker=FormatChecker()), Draft7Validator(esquema(nombre))]


def errores_esquema(nombre, dato):
    """Ruta y palabra clave de cada error, nunca el valor rechazado."""
    validador = Draft202012Validator(cargar(nombre), format_checker=FormatChecker())
    errores = sorted(validador.iter_errors(dato), key=lambda e: [str(p) for p in e.absolute_path])
    return [f"$/{'/'.join(str(p) for p in e.absolute_path)}: no cumple '{e.validator}'" for e in errores]


def supresion_k(valores, k):
    """Espejo de public.supresion_k: (publicados, total_publicable) de una partición no raíz.

    Primaria: 0 < v < k se suprime. Si hubo alguna, complementaria en el orden recibido, que es un orden fijo (hermanos
    por id, categorías en el orden del contrato, orígenes real, simulado, sin_origen), nunca por valor (DA-66): la
    primera celda positiva que siga publicada, una a una, hasta que las suprimidas sumen al menos 2k e incluyan alguna
    no primaria; si no se alcanza, se suprimen todas, también los ceros.
    """
    if valores is None or k is None or k < 1 or any(v is None or v < 0 for v in valores):
        raise ValueError("supresion_argumentos_invalidos")
    publicados = list(valores)
    suprimida = 0
    primaria = complementaria = False
    for i, v in enumerate(valores):
        if 0 < v < k:
            publicados[i] = None
            primaria = True
            suprimida += v
    cumple = not primaria
    if primaria:
        while True:
            cumple = suprimida >= 2 * k and complementaria
            if cumple:
                break
            siguiente = next((i for i, v in enumerate(valores) if publicados[i] is not None and v > 0), None)
            if siguiente is None:
                break
            publicados[siguiente] = None
            suprimida += valores[siguiente]
            complementaria = True
        if not cumple:
            publicados = [None] * len(valores)
    total = sum(valores)
    return publicados, (total == 0 or total >= k) and cumple


def cifras(publicados):
    """Celdas {n, suprimido} de una lista de publicados (None = suprimida)."""
    return [{"n": v, "suprimido": v is None} for v in publicados]


def nivel_de(territorio_id):
    return 1 + ("-C" in territorio_id) + ("-B" in territorio_id)


def padre_de(territorio_id):
    return territorio_id.rsplit("-", 1)[0] if nivel_de(territorio_id) > 1 else None


def publicada(cifra):
    """n de una cifra publicada; None si está suprimida o no existe."""
    return cifra["n"] if cifra is not None and not cifra["suprimido"] else None


def _fecha(texto):
    return date.fromisoformat(texto)


def _lunes(dia):
    return dia - timedelta(days=dia.isoweekday() - 1)


# --- reglas comunes --------------------------------------------------------------------------------------------------

def _periodo(meta, hallazgos, con_anterior=False):
    desde, hasta = _fecha(meta["desde"]), _fecha(meta["hasta"])
    if hasta < desde or (hasta - desde).days > MAX_DIAS:
        hallazgos.append("meta: hasta debe estar entre desde y desde + 366 días")
    if con_anterior:
        dias = (hasta - desde).days + 1
        if _fecha(meta["anterior_hasta"]) != desde - timedelta(days=1) or \
                _fecha(meta["anterior_desde"]) != desde - timedelta(days=dias):
            hallazgos.append("meta: el periodo anterior no es el inmediatamente anterior de igual número de días")
    return desde, hasta


def _origenes(meta, hallazgos):
    origenes = meta["origenes"]
    if list(origenes) != [o for o in ORIGENES if o in origenes]:
        hallazgos.append("meta/origenes: fuera del orden real, simulado, sin_origen")
    return set(origenes)


def _k(ruta, n, k, hallazgos):
    if n is not None and 0 < n < k:
        hallazgos.append(f"{ruta}: cifra publicada entre 1 y k - 1")


def _particion(ruta, celdas, total, k, hallazgos):
    """Partición no raíz (public.supresion_k). celdas: cifras {n, suprimido} en su orden fijo; total: la cifra del todo
    ({n, suprimido}) o None si la respuesta no la trae."""
    for i, celda in enumerate(celdas):
        _k(f"{ruta}/{i}", publicada(celda), k, hallazgos)
    suprimidas = sum(1 for c in celdas if c["suprimido"])
    publicadas = [c["n"] for c in celdas if not c["suprimido"]]
    if total is not None and total["suprimido"]:
        if publicadas:
            hallazgos.append(f"{ruta}: total suprimido con alguna celda publicada")
        return
    if suprimidas == 1 and publicadas:
        hallazgos.append(f"{ruta}: una sola celda suprimida con otras publicadas (falta la complementaria)")
    if total is None:
        return
    if sum(publicadas) > total["n"]:
        hallazgos.append(f"{ruta}: las celdas publicadas superan el total")
    elif suprimidas == 0 and sum(publicadas) != total["n"]:
        hallazgos.append(f"{ruta}: las celdas publicadas no suman el total")
    elif suprimidas and publicadas and total["n"] - sum(publicadas) < 2 * k:
        hallazgos.append(f"{ruta}: las suprimidas suman menos de 2k con celdas publicadas")


def _raiz(ruta, celdas, total, k, hallazgos):
    """Partición raíz (municipios de la ciudad): solo supresión primaria; total (reportes_dentro) publicado exactamente
    cuando lo están todos los municipios, y entonces es su suma."""
    for i, celda in enumerate(celdas):
        _k(f"{ruta}/{i}", publicada(celda), k, hallazgos)
    alguna = any(c["suprimido"] for c in celdas)
    if total["suprimido"] != alguna:
        hallazgos.append(f"{ruta}: el total se publica exactamente cuando lo están todos los municipios")
    elif not alguna and sum(c["n"] for c in celdas) != total["n"]:
        hallazgos.append(f"{ruta}: los municipios no suman el total")


def _por_origen(ruta, por_origen, seleccionados, total, k, hallazgos):
    """total: la cifra del nodo que reparten los orígenes seleccionados."""
    for origen in ORIGENES:
        if (por_origen[origen] is None) == (origen in seleccionados):
            hallazgos.append(f"{ruta}/{origen}: null exactamente cuando el origen no está seleccionado")
    celdas = [por_origen[o] for o in ORIGENES if o in seleccionados and por_origen[o] is not None]
    if len(seleccionados) == 1 and celdas and celdas[0] != total:
        hallazgos.append(f"{ruta}: con un solo origen su cifra es el total del nodo")
    _particion(ruta, celdas, total, k, hallazgos)


def _jerarquia(ruta, territorio_id, nivel, padre_id, hallazgos):
    if nivel_de(territorio_id) != nivel:
        hallazgos.append(f"{ruta}: el id no corresponde al nivel")
    if padre_id != padre_de(territorio_id):
        hallazgos.append(f"{ruta}: padre_id no es el prefijo del id")


def _ordenados(ruta, ids, hallazgos):
    if any(a >= b for a, b in zip(ids, ids[1:])):
        hallazgos.append(f"{ruta}: ids fuera de orden o repetidos")


def _dentro_de(ruta, ids, padre_id, nivel, hallazgos):
    if padre_id is not None:
        if nivel_de(padre_id) >= nivel:
            hallazgos.append(f"{ruta}: el padre debe ser de un nivel menor que el pedido")
        if any(not i.startswith(padre_id + "-") for i in ids):
            hallazgos.append(f"{ruta}: territorio fuera de los descendientes de padre_id")


# --- territorios_geojson.v1 ------------------------------------------------------------------------------------------

def _posicion(ruta, posicion, hallazgos):
    lon, lat = posicion
    if not (-180 <= lon <= 180 and -90 <= lat <= 90):
        hallazgos.append(f"{ruta}: [longitud, latitud] fuera de rango")


def coherencia_geojson(dato):
    hallazgos = []
    meta = dato["meta"]
    features = dato["features"]
    ids = [f["id"] for f in features]
    _ordenados("features", ids, hallazgos)
    _dentro_de("features", ids, meta["padre_id"], meta["nivel"], hallazgos)
    for i, feature in enumerate(features):
        propiedades = feature["properties"]
        ruta = f"features/{i}"
        if feature["id"] != propiedades["id"]:
            hallazgos.append(f"{ruta}: id distinto de properties.id")
        if propiedades["nivel"] != meta["nivel"]:
            hallazgos.append(f"{ruta}: nivel distinto del pedido")
        _jerarquia(ruta, propiedades["id"], propiedades["nivel"], propiedades["padre_id"], hallazgos)
        _posicion(f"{ruta}/properties/cp", propiedades["cp"], hallazgos)
        for p, poligono in enumerate(feature["geometry"]["coordinates"]):
            for a, anillo in enumerate(poligono):
                if anillo[0] != anillo[-1]:
                    hallazgos.append(f"{ruta}/geometry/coordinates/{p}/{a}: anillo sin cerrar")
                for posicion in anillo:
                    _posicion(f"{ruta}/geometry/coordinates/{p}/{a}", posicion, hallazgos)
    codigos = [f["codigo"] for f in meta["fuentes"]]
    if len(codigos) != len(set(codigos)):
        hallazgos.append("meta/fuentes: código repetido")
    esperada = LICENCIA_COMPARTIR_IGUAL if any(f["licencia"] == LICENCIA_COMPARTIR_IGUAL for f in meta["fuentes"]) \
        else "CC BY 4.0"
    if meta["licencia_conjunto"] != esperada:
        hallazgos.append("meta/licencia_conjunto: no es la de la fuente más restrictiva (compartir igual)")
    return hallazgos


# --- mapa_territorial.v1 ---------------------------------------------------------------------------------------------

def _meta_mapa(meta, k, hallazgos):
    esperado = meta["padre_id"] if meta["padre_id"] is not None else \
        (None if meta["nivel"] == 1 else f"M{meta['ciudad_id']}")
    if meta["alcance_id"] != esperado:
        hallazgos.append("meta/alcance_id: debe ser padre_id, M<ciudad> sin padre en los niveles 2 y 3, o null en el 1")
    for clave in ("reportes_filtrados", "reportes_dentro", "reportes_fuera", "reportes_alcance",
                  "reportes_filtrados_anterior", "reportes_alcance_anterior"):
        _k(f"meta/{clave}", publicada(meta[clave]), k, hallazgos)
    dentro, fuera, filtrados = (publicada(meta[c]) for c in ("reportes_dentro", "reportes_fuera", "reportes_filtrados"))
    if (filtrados is not None) != (dentro is not None and fuera is not None):
        hallazgos.append("meta/reportes_filtrados: publicado exactamente cuando dentro y fuera lo están")
    elif filtrados is not None and filtrados != dentro + fuera:
        hallazgos.append("meta/reportes_filtrados: no es dentro + fuera")
    if meta["alcance_id"] is None and meta["reportes_alcance"] != meta["reportes_dentro"]:
        hallazgos.append("meta/reportes_alcance: sin alcance_id es reportes_dentro")
    # reportes_dentro (y su anterior, parte de reportes_filtrados_anterior) solo se publica con todos los municipios
    # publicados: si el alcance es un municipio, también lo está.
    if meta["alcance_id"] is not None and nivel_de(meta["alcance_id"]) == 1:
        if dentro is not None and meta["reportes_alcance"]["suprimido"]:
            hallazgos.append("meta/reportes_alcance: municipio suprimido con reportes_dentro publicado")
        if publicada(meta["reportes_filtrados_anterior"]) is not None and \
                meta["reportes_alcance_anterior"]["suprimido"]:
            hallazgos.append("meta/reportes_alcance_anterior: municipio suprimido con reportes_filtrados_anterior "
                             "publicado")
    if meta["alcance_id"] is None and publicada(meta["reportes_filtrados_anterior"]) is not None and \
            meta["reportes_alcance_anterior"]["suprimido"]:
        hallazgos.append("meta/reportes_filtrados_anterior: publicado con reportes_dentro anterior suprimido")


def _derivadas(ruta, fila, hallazgos):
    n, anterior = publicada(fila), (None if fila["suprimido_anterior"] else fila["n_anterior"])
    if (fila["densidad_km2"] is None) != (n is None):
        hallazgos.append(f"{ruta}/densidad_km2: null exactamente cuando n está suprimida")
    elif n == 0 and fila["densidad_km2"] != 0:
        hallazgos.append(f"{ruta}/densidad_km2: con n 0 la densidad es 0")
    if n is not None and anterior:
        esperada = round((n - anterior) / anterior, 4)
        if fila["variacion"] is None or abs(fila["variacion"] - esperada) > TOLERANCIA:
            hallazgos.append(f"{ruta}/variacion: no es (n - n_anterior) / n_anterior con 4 decimales")
    elif fila["variacion"] is not None:
        hallazgos.append(f"{ruta}/variacion: requiere n y n_anterior publicadas y n_anterior > 0")
    if not n:
        for clave in ("tasa_aprobacion", "tasa_descarte", "codigo_principal"):
            if fila[clave] is not None:
                hallazgos.append(f"{ruta}/{clave}: requiere n publicada mayor que 0")
    if fila["participacion_principal"] is not None and (not n or fila["codigo_principal"] is None):
        hallazgos.append(f"{ruta}/participacion_principal: requiere codigo_principal y n publicada mayor que 0")
    if n and fila["codigo_principal"] is not None and fila["participacion_principal"] is None:
        hallazgos.append(f"{ruta}/participacion_principal: falta con codigo_principal y n publicada")


def coherencia_mapa(dato):
    hallazgos = []
    meta = dato["meta"]
    k = meta["k_minimo"]
    filas = dato["territorios"]
    _periodo(meta, hallazgos, con_anterior=True)
    seleccionados = _origenes(meta, hallazgos)
    _meta_mapa(meta, k, hallazgos)
    _por_origen("meta/por_origen", meta["por_origen"], seleccionados, meta["reportes_alcance"], k, hallazgos)

    ids = [f["id"] for f in filas]
    _ordenados("territorios", ids, hallazgos)
    _dentro_de("territorios", ids, meta["padre_id"], meta["nivel"], hallazgos)
    if any(nivel_de(i) != meta["nivel"] for i in ids):
        hallazgos.append("territorios: id de otro nivel")
    if meta["territorios_total"] != len(filas):
        hallazgos.append("meta/territorios_total: no es el número de filas")
    if meta["territorios_con_reportes"] != sum(1 for f in filas if not f["suprimido"] and f["n"] > 0):
        hallazgos.append("meta/territorios_con_reportes: no cuenta las filas publicadas mayores que 0")
    if meta["territorios_suprimidos"] != sum(1 for f in filas if f["suprimido"]):
        hallazgos.append("meta/territorios_suprimidos: no cuenta las filas suprimidas")

    grupos = defaultdict(list)
    for fila in filas:
        grupos[padre_de(fila["id"])].append(fila)
    for sufijo, clave_alcance in (("", "reportes_alcance"), ("_anterior", "reportes_alcance_anterior")):
        alcance = meta[clave_alcance]
        if meta["alcance_id"] is not None and alcance["suprimido"] and \
                any(not f["suprimido" + sufijo] for f in filas):
            hallazgos.append(f"territorios{sufijo}: territorio publicado bajo el alcance suprimido")
        for padre, grupo in grupos.items():
            celdas = [{"n": f["n" + sufijo], "suprimido": f["suprimido" + sufijo]} for f in grupo]
            if padre is None:
                _raiz(f"territorios{sufijo} (municipios)", celdas, alcance, k, hallazgos)
            else:
                total = alcance if padre == meta["alcance_id"] else None
                _particion(f"territorios{sufijo} (hijos de {padre})", celdas, total, k, hallazgos)
        suma = sum(f["n" + sufijo] for f in filas if not f["suprimido" + sufijo])
        if publicada(alcance) is not None and suma > alcance["n"]:
            hallazgos.append(f"territorios{sufijo}: las filas publicadas superan {clave_alcance}")

    for i, fila in enumerate(filas):
        _derivadas(f"territorios/{i}", fila, hallazgos)
    return hallazgos


# --- detalle_territorial.v1 ------------------------------------------------------------------------------------------

def _claves(ruta, filas, esperadas, hallazgos):
    if [f["clave"] for f in filas] != list(esperadas):
        hallazgos.append(f"{ruta}: claves fuera del orden fijo")


def coherencia_detalle(dato):
    hallazgos = []
    meta = dato["meta"]
    k = meta["k_minimo"]
    territorio = dato["territorio"]
    _jerarquia("territorio", territorio["id"], territorio["nivel"], territorio["padre_id"], hallazgos)
    desde, hasta = _periodo(meta, hallazgos)
    seleccionados = _origenes(meta, hallazgos)
    if dato["suprimido"]:
        return hallazgos
    n = dato["n"]
    total = {"n": n, "suprimido": False}
    _k("n", n, k, hallazgos)
    _por_origen("por_origen", dato["por_origen"], seleccionados, total, k, hallazgos)
    _claves("por_codigo", dato["por_codigo"], CODIGOS, hallazgos)
    _claves("por_estado", dato["por_estado"], ESTADOS, hallazgos)
    _claves("por_tipo_vehiculo", dato["por_tipo_vehiculo"], VEHICULOS, hallazgos)
    _claves("ciudad_por_codigo", dato["ciudad_por_codigo"], CODIGOS, hallazgos)
    if [(f["dia"], f["franja"]) for f in dato["por_dia_franja"]] != list(DIAS_FRANJAS):
        hallazgos.append("por_dia_franja: no son los 7 × 4 en orden de día y franja")
    semanas, lunes = [], _lunes(desde)
    while lunes <= hasta:
        semanas.append(lunes.isoformat())
        lunes += timedelta(days=7)
    if [f["semana"] for f in dato["serie_semanal"]] != semanas:
        hallazgos.append("serie_semanal: no es un lunes por cada semana ISO que toca el periodo, en orden")
    for clave in ("por_codigo", "por_estado", "por_tipo_vehiculo", "por_dia_franja", "serie_semanal"):
        _particion(clave, dato[clave], total, k, hallazgos)
    _k("ciudad_n", publicada(dato["ciudad_n"]), k, hallazgos)
    _particion("ciudad_por_codigo", dato["ciudad_por_codigo"], dato["ciudad_n"], k, hallazgos)
    return hallazgos


# --- resumen_territorial.v1 ------------------------------------------------------------------------------------------

def coherencia_resumen(dato):
    hallazgos = []
    meta = dato["meta"]
    _periodo(meta, hallazgos, con_anterior=True)
    _origenes(meta, hallazgos)
    n, n_anterior = dato["n"], dato["n_anterior"]
    codigos = dato["por_codigo"]
    claves = [f["codigo"] for f in codigos]
    if len(set(claves)) != len(claves):
        hallazgos.append("por_codigo: códigos repetidos")
    if claves != [f["codigo"] for f in sorted(codigos, key=lambda f: (-f["n"], -f["n_anterior"], f["codigo"]))]:
        hallazgos.append("por_codigo: fuera del orden n, n_anterior y código")
    if any(f["n"] == 0 and f["n_anterior"] == 0 for f in codigos):
        hallazgos.append("por_codigo: un código sin reportes en ninguno de los dos periodos")
    if sum(f["n"] for f in codigos) != n or sum(f["n_anterior"] for f in codigos) != n_anterior:
        hallazgos.append("por_codigo: no suma n y n_anterior")
    if [f["estado"] for f in dato["por_estado"]] != list(ESTADOS):
        hallazgos.append("por_estado: estados fuera del orden fijo")
    if [f["tipo"] for f in dato["por_tipo_vehiculo"]] != list(VEHICULOS):
        hallazgos.append("por_tipo_vehiculo: tipos fuera del orden fijo")
    if [(f["dia"], f["hora"]) for f in dato["por_dia_hora"]] != list(DIAS_HORAS):
        hallazgos.append("por_dia_hora: no son los 7 × 24 en orden de día y hora")
    for clave in ("por_estado", "por_tipo_vehiculo", "por_dia_hora"):
        if sum(f["n"] for f in dato[clave]) != n:
            hallazgos.append(f"{clave}: no suma n")
    decision = dato["decision"]
    if decision["aprobados"] + decision["rechazados"] > decision["decididos"] or decision["decididos"] > n:
        hallazgos.append("decision: aprobados y rechazados no caben en los decididos, o los decididos superan n")
    estados = {f["estado"]: f["n"] for f in dato["por_estado"]}
    if decision["aprobados"] > estados["aprobado"] or decision["rechazados"] > estados["rechazado"]:
        hallazgos.append("decision: más aprobados o rechazados que en por_estado")
    mediana, p90 = decision["mediana_horas"], decision["p90_horas"]
    if (mediana is None) != (decision["decididos"] == 0) or (p90 is None) != (decision["decididos"] == 0):
        hallazgos.append("decision: mediana y p90 existen exactamente cuando hay decididos")
    elif mediana is not None and mediana > p90:
        hallazgos.append("decision: la mediana supera el p90")
    return hallazgos


COHERENCIA = {
    "territorios_geojson.v1": coherencia_geojson,
    "mapa_territorial.v1": coherencia_mapa,
    "detalle_territorial.v1": coherencia_detalle,
    RESUMEN: coherencia_resumen,
}


def coherencia(nombre, dato):
    """Reglas que el JSON Schema no expresa; supone un dato que ya cumple el esquema."""
    return COHERENCIA[nombre](dato)


def validar(nombre, dato):
    """Errores de esquema y, si no los hay, de coherencia. Lista vacía = respuesta conforme."""
    return errores_esquema(nombre, dato) or coherencia(nombre, dato)


def contrato_de(dato):
    """Contrato de una respuesta cruda por su forma: FeatureCollection, detalle (territorio), agregado (territorios) o
    resumen (por_dia_hora)."""
    if isinstance(dato, dict):
        if dato.get("type") == "FeatureCollection":
            return NOMBRES[0]
        if "por_dia_hora" in dato:
            return RESUMEN
        if "territorio" in dato:
            return NOMBRES[2]
        if "territorios" in dato:
            return NOMBRES[1]
    raise ValueError("respuesta que no es de territorios_geojson, mapa_territorial, detalle_territorial ni "
                     "resumen_territorial")


# --- entre respuestas ------------------------------------------------------------------------------------------------

def _derivadas_del_detalle(tid, fila, detalle, hallazgos):
    """Las derivadas de la fila salen de las particiones por estado y por código de su detalle publicado."""
    n = detalle["n"]
    estados = {f["clave"]: publicada(f) for f in detalle["por_estado"]}
    esperadas = {"tasa_aprobacion": None, "tasa_descarte": None, "codigo_principal": None,
                 "participacion_principal": None}
    if n:
        aprobados, rechazados = estados["aprobado"], estados["rechazado"]
        if aprobados is not None and rechazados is not None and aprobados + rechazados >= detalle["meta"]["k_minimo"]:
            esperadas["tasa_aprobacion"] = round(aprobados / (aprobados + rechazados), 4)
        if estados["descartado"] is not None:
            esperadas["tasa_descarte"] = round(estados["descartado"] / n, 4)
        candidatos = [(publicada(f), -i, f["clave"]) for i, f in enumerate(detalle["por_codigo"][:5])
                      if publicada(f)]
        if candidatos:
            valor, _, clave = max(candidatos)
            esperadas["codigo_principal"] = clave
            esperadas["participacion_principal"] = round(valor / n, 4)
    for clave, esperada in esperadas.items():
        real = fila[clave]
        if isinstance(esperada, float):
            distinta = real is None or abs(real - esperada) > TOLERANCIA
        else:
            distinta = real != esperada
        if distinta:
            hallazgos.append(f"{tid}: {clave} no corresponde a las particiones de su detalle")


def cruzar(geojson, mapa, detalles=()):
    """Geometrías (o None), agregado y detalles de sus territorios, con los mismos argumentos."""
    hallazgos = []
    meta_m = mapa["meta"]
    filas = {f["id"]: f for f in mapa["territorios"]}
    propiedades = {}
    if geojson is not None:
        meta_g = geojson["meta"]
        for clave in ("ciudad_id", "nivel", "padre_id"):
            if meta_g[clave] != meta_m[clave]:
                hallazgos.append(f"meta/{clave}: distinto entre geometrías y agregado")
        propiedades = {f["id"]: f["properties"] for f in geojson["features"]}
        if list(propiedades) != list(filas):
            hallazgos.append("territorios: no son los mismos ids, en el mismo orden, que las geometrías")
    for territorio_id, fila in filas.items():
        if territorio_id in propiedades and fila["densidad_km2"] is not None and fila["n"] is not None:
            esperada = round(fila["n"] / propiedades[territorio_id]["area_km2"], 4)
            if abs(fila["densidad_km2"] - esperada) > TOLERANCIA:
                hallazgos.append(f"{territorio_id}: densidad_km2 no es n / area_km2 con 4 decimales")
    for detalle in detalles:
        territorio = detalle["territorio"]
        tid = territorio["id"]
        if tid not in filas:
            hallazgos.append(f"{tid}: detalle de un territorio fuera del agregado")
            continue
        if tid in propiedades and territorio != {c: propiedades[tid][c] for c in territorio}:
            hallazgos.append(f"{tid}: atributos del detalle distintos de las geometrías")
        for clave in ("desde", "hasta", "origenes", "k_minimo", "filtros"):
            if detalle["meta"][clave] != meta_m[clave]:
                hallazgos.append(f"{tid}: meta/{clave} distinto del agregado")
        if detalle["suprimido"] != filas[tid]["suprimido"]:
            hallazgos.append(f"{tid}: suprimido distinto del agregado")
            continue
        if detalle["suprimido"]:
            continue
        if detalle["n"] != filas[tid]["n"]:
            hallazgos.append(f"{tid}: n distinta del agregado")
        if detalle["ciudad_n"] != meta_m["reportes_dentro"]:
            hallazgos.append(f"{tid}: ciudad_n no es reportes_dentro del agregado")
        _derivadas_del_detalle(tid, filas[tid], detalle, hallazgos)
    return hallazgos


def cruzar_niveles(mapas):
    """Varias respuestas del agregado con la misma ciudad, periodo, orígenes, k y filtros, de niveles o alcances
    distintos: una misma cifra por territorio en todas, ningún territorio publicado bajo un ancestro suprimido y cada
    grupo de hermanos (completo en cualquier respuesta que lo trae) con la supresión que exige la cifra de su padre."""
    hallazgos = []
    if not mapas:
        return hallazgos
    base = mapas[0]["meta"]
    for i, mapa in enumerate(mapas[1:], 1):
        for clave in ("ciudad_id", "desde", "hasta", "origenes", "k_minimo", "filtros"):
            if mapa["meta"][clave] != base[clave]:
                hallazgos.append(f"agregado {i}: meta/{clave} distinto; las respuestas no son comparables")
    if hallazgos:
        return hallazgos
    for clave in ("reportes_filtrados", "reportes_dentro", "reportes_fuera", "reportes_filtrados_anterior"):
        if any(m["meta"][clave] != base[clave] for m in mapas):
            hallazgos.append(f"meta/{clave}: distinto entre respuestas")
    k = base["k_minimo"]
    for sufijo, clave_alcance in (("", "reportes_alcance"), ("_anterior", "reportes_alcance_anterior")):
        conocidas, grupos = {}, defaultdict(set)

        def anotar(territorio_id, cifra):
            if conocidas.setdefault(territorio_id, cifra) != cifra:
                hallazgos.append(f"{territorio_id}{sufijo}: cifra distinta entre respuestas")

        for mapa in mapas:
            if mapa["meta"]["alcance_id"] is not None:
                anotar(mapa["meta"]["alcance_id"], mapa["meta"][clave_alcance])
            for fila in mapa["territorios"]:
                anotar(fila["id"], {"n": fila["n" + sufijo], "suprimido": fila["suprimido" + sufijo]})
                grupos[padre_de(fila["id"])].add(fila["id"])
        for territorio_id, cifra in conocidas.items():
            ancestro = padre_de(territorio_id)
            while not cifra["suprimido"] and ancestro is not None:
                if ancestro in conocidas and conocidas[ancestro]["suprimido"]:
                    hallazgos.append(f"{territorio_id}{sufijo}: publicado bajo el ancestro suprimido {ancestro}")
                    break
                ancestro = padre_de(ancestro)
        for padre, ids in grupos.items():
            if padre is not None and padre in conocidas:
                _particion(f"hijos de {padre}{sufijo}", [conocidas[i] for i in sorted(ids)], conocidas[padre], k,
                           hallazgos)
    return hallazgos


CORTE_RESUMEN = ("ciudad_id", "nivel", "padre_id", "alcance_id", "desde", "hasta", "anterior_desde", "anterior_hasta",
                 "origenes", "filtros")


def cruzar_resumen(mapa, resumen):
    """Resumen y agregado del mismo alcance y corte: n y n_anterior son las cifras publicadas del alcance."""
    hallazgos = []
    for clave in CORTE_RESUMEN:
        if resumen["meta"][clave] != mapa["meta"][clave]:
            hallazgos.append(f"resumen: meta/{clave} distinto del agregado")
    if hallazgos:
        return hallazgos
    for clave, cifra in (("n", mapa["meta"]["reportes_alcance"]), ("n_anterior", mapa["meta"]["reportes_alcance_anterior"])):
        if not cifra["suprimido"] and resumen[clave] != cifra["n"]:
            hallazgos.append(f"resumen: {clave} distinta de la cifra del alcance en el agregado")
    return hallazgos


def cruzar_todo(datos):
    """Cualquier combinación de respuestas crudas con los mismos periodo, filtros y orígenes: cada agregado con las
    geometrías de su mismo nivel y alcance y con los detalles de sus territorios, y los agregados entre sí."""
    por_contrato = defaultdict(list)
    for dato in datos:
        por_contrato[contrato_de(dato)].append(dato)
    geojsons, mapas, detalles = (por_contrato[n] for n in NOMBRES)
    if not mapas:
        return ["--cruzar necesita al menos una respuesta de mapa_territorial.v1"]
    resumenes = por_contrato[RESUMEN]
    hallazgos = []
    usados = set()
    for mapa in mapas:
        clave = tuple(mapa["meta"][c] for c in ("ciudad_id", "nivel", "padre_id"))
        geojson = next((g for g in geojsons if tuple(g["meta"][c] for c in ("ciudad_id", "nivel", "padre_id")) == clave),
                       None)
        ids = {f["id"] for f in mapa["territorios"]}
        propios = [d for d in detalles if d["territorio"]["id"] in ids]
        usados.update(id(d) for d in propios)
        hallazgos += cruzar(geojson, mapa, propios)
    hallazgos += [f"{d['territorio']['id']}: detalle de un territorio fuera de todo agregado"
                  for d in detalles if id(d) not in usados]
    for resumen in resumenes:
        clave = tuple(resumen["meta"][c] for c in CORTE_RESUMEN)
        mapa = next((m for m in mapas if tuple(m["meta"][c] for c in CORTE_RESUMEN) == clave), None)
        hallazgos += cruzar_resumen(mapa, resumen) if mapa else ["resumen: ningún agregado con su mismo alcance y corte"]
    return hallazgos + cruzar_niveles(mapas)


# --- compuerta -------------------------------------------------------------------------------------------------------

def check():
    """Lint pg_jsonschema, ejemplos en ambas semánticas, coherencia de los válidos y su cruce."""
    for nombre in CONTRATOS:
        expandido = esquema(nombre)
        hallazgos = incompatibilidades_pg_jsonschema(expandido)
        assert not hallazgos, f"{nombre}: pg_jsonschema no aplica estas palabras clave (DA-37): {hallazgos}"
        for validador in validadores(nombre):
            validador.validate(ejemplo(nombre))
            assert not validador.is_valid(ejemplo(nombre, "invalido")), f"{nombre}: el ejemplo inválido pasa"
        incoherencias = coherencia(nombre, ejemplo(nombre))
        assert not incoherencias, f"{nombre}: ejemplo válido incoherente: {incoherencias}"
    cruce = cruzar_todo([ejemplo(n) for n in CONTRATOS])
    assert not cruce, f"ejemplos válidos del mapa territorial sin cruce: {cruce}"
    return f"{', '.join(CONTRATOS)}: lint, ejemplos, coherencia y cruce"


def _leer(ruta):
    """Respuesta cruda de la función o ejemplo con envoltorio {value}."""
    dato = json.loads(Path(ruta).read_text(encoding="utf-8-sig"))
    return dato["value"] if isinstance(dato, dict) and set(dato) >= {"$schema", "value"} else dato


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    modo = parser.add_mutually_exclusive_group(required=True)
    modo.add_argument("--check", action="store_true")
    modo.add_argument("--literal", choices=CONTRATOS, help="literal SQL del esquema expandido")
    modo.add_argument("--validar", nargs=2, metavar=("CONTRATO", "ARCHIVO"))
    modo.add_argument("--cruzar", nargs="+", metavar="ARCHIVO",
                      help="respuestas crudas (geometrías, agregados, detalles y resúmenes, en cualquier orden) con "
                           "los mismos "
                           "periodo, filtros y orígenes")
    args = parser.parse_args()
    if args.literal:
        print(literal(args.literal))
        return 0
    if args.check:
        print(f"OK: {check()}")
        return 0
    if args.validar:
        nombre, ruta = args.validar
        if nombre not in CONTRATOS:
            parser.error(f"contrato desconocido: {nombre}")
        hallazgos = validar(nombre, _leer(ruta))
    else:
        datos = [_leer(r) for r in args.cruzar]
        try:
            contratos = [contrato_de(d) for d in datos]
        except ValueError as error:
            parser.error(str(error))
        hallazgos = [f"{ruta}: {h}" for ruta, nombre, dato in zip(args.cruzar, contratos, datos)
                     for h in validar(nombre, dato)] or cruzar_todo(datos)
    for hallazgo in hallazgos:
        print(hallazgo, file=sys.stderr)
    print("OK" if not hallazgos else f"{len(hallazgos)} hallazgos")
    return 1 if hallazgos else 0


if __name__ == "__main__":
    raise SystemExit(main())
