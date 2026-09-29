"""Contratos de métricas: los del lote de métricas y medición (metricas_operacion.v1, estadisticas_publicas.v1,
eventos_uso.v1 y metricas_uso.v1) y las dos salidas del lote de evaluación e impacto (metricas_evaluacion_continua.v1 y
metricas_impacto.v1). Cerrados, sin datos personales, compatibles con pg_jsonschema (draft-7), con las listas cerradas
de medición compartidas entre la entrada y la salida, una instantánea pública que nunca publica una cifra menor que 5
ni una suprimida con valor, un lote de uso en el que cada evento lleva exactamente los campos de su tipo, y salidas de
evaluación e impacto con los enums del modelo, textos solo de catálogo y ejemplos coherentes que sirven de fixture."""
import copy
import json
import re
import sys
from datetime import date, timedelta
from pathlib import Path

import pytest
from jsonschema import Draft7Validator, Draft202012Validator, FormatChecker

import metricas_contracts
from check_contracts import SCHEMAS, expand, incompatibilidades_pg_jsonschema

RAIZ = Path(__file__).parent
EXAMPLES = RAIZ / "examples"
EVALUACION_IMPACTO = ("metricas_evaluacion_continua.v1", "metricas_impacto.v1")
NOMBRES = ("metricas_operacion.v1", "estadisticas_publicas.v1", "eventos_uso.v1", "metricas_uso.v1", *EVALUACION_IMPACTO)
ESTADOS_REPORTE = ["recibido", "en_analisis", "error_analisis", "descartado", "en_revision", "aprobado", "rechazado",
                   "devuelto", "duplicado", "purgado"]
# Tokens de nombres de propiedad que ningún contrato del lote admite (datos personales o de rastreo).
PROHIBIDOS = {"placa", "correo", "email", "ip", "nombre", "documento", "telefono", "autor", "usuario", "lat", "lon",
              "latitud", "longitud", "ubicacion", "coordenadas", "fingerprint", "huella", "agent", "uuid", "id"}
# Además, la instantánea pública no lleva nada del motor, de la geografía ni del instante.
PROHIBIDOS_PUBLICOS = PROHIBIDOS | {"score", "banda", "bandas", "umbral", "umbrales", "motivo", "motivos", "ciudad",
                                    "ciudades", "departamento", "geo", "hora", "horario", "expediente", "reporte"}
# Identificadores permitidos: código DANE de catálogo y el aleatorio por carga de la app.
PERMITIDOS = {"ciudad_id", "visita_id"}
# Conteos sobre placas y autores en las salidas de evaluación e impacto: nombran una cantidad, nunca un valor
# (test_conteos_de_placas_y_autores_son_enteros exige que sean enteros o un bloque de conteos).
CONTEOS_PERMITIDOS = {"placa", "con_placa", "pares_autor_placa_repetidos"}


def cargar(nombre):
    return json.loads((SCHEMAS / f"{nombre}.json").read_text(encoding="utf-8"))


def ejemplo(nombre, tipo="valido"):
    return json.loads((EXAMPLES / f"{nombre}.{tipo}.json").read_text(encoding="utf-8"))["value"]


def validadores(nombre):
    """2020-12 con formatos (Python, TS) y draft-7 sobre el esquema expandido (lo que aplica pg_jsonschema, DA-37)."""
    return [Draft202012Validator(cargar(nombre), format_checker=FormatChecker()),
            Draft7Validator(metricas_contracts.esquema(nombre))]


def propiedades(nodo):
    """Nombres de propiedad declarados en cualquier nivel del esquema."""
    if isinstance(nodo, dict):
        propias = list(nodo["properties"]) if isinstance(nodo.get("properties"), dict) else []
        return propias + [p for valor in nodo.values() for p in propiedades(valor)]
    if isinstance(nodo, list):
        return [p for valor in nodo for p in propiedades(valor)]
    return []


def cerrados(nodo, ruta="#"):
    if isinstance(nodo, dict):
        if nodo.get("type") == "object":
            assert nodo.get("additionalProperties") is False, ruta
            assert set(nodo.get("required", [])) == set(nodo.get("properties", {})), f"{ruta}: todo campo es obligatorio"
        for clave, valor in nodo.items():
            cerrados(valor, f"{ruta}/{clave}")
    elif isinstance(nodo, list):
        for i, valor in enumerate(nodo):
            cerrados(valor, f"{ruta}/{i}")


# --- forma general -------------------------------------------------------------------------------

@pytest.mark.parametrize("nombre", NOMBRES)
def test_esquema_valido_cerrado_versionado_y_compatible_con_pg_jsonschema(nombre):
    documento = cargar(nombre)
    Draft202012Validator.check_schema(documento)
    assert documento["title"] == nombre and documento["$id"].endswith(f"/{nombre}.json")
    assert documento["properties"]["version"] == {"type": "integer", "const": 1}
    assert "version" in documento["required"]
    assert incompatibilidades_pg_jsonschema(expand(documento, documento)) == []
    cerrados(documento)


def test_eventos_uso_sin_ref_es_su_propio_literal():
    documento = cargar("eventos_uso.v1")
    assert expand(documento, documento) == documento


@pytest.mark.parametrize("nombre", NOMBRES)
def test_sin_datos_personales_en_nombres_de_propiedad(nombre):
    prohibidos = PROHIBIDOS_PUBLICOS if nombre == "estadisticas_publicas.v1" else PROHIBIDOS
    permitidos = PERMITIDOS | (CONTEOS_PERMITIDOS if nombre in EVALUACION_IMPACTO else set())
    hallados = {p for p in propiedades(cargar(nombre)) if p not in permitidos and set(p.split("_")) & prohibidos}
    assert not hallados, hallados


@pytest.mark.parametrize("nombre", NOMBRES)
def test_ejemplos_en_ambas_semanticas(nombre):
    for validador in validadores(nombre):
        validador.validate(ejemplo(nombre))
        assert len(list(validador.iter_errors(ejemplo(nombre, "invalido")))) >= 2


# --- listas cerradas compartidas -----------------------------------------------------------------

def ramas_eventos():
    return {rama["properties"]["tipo"]["const"]: rama for rama in cargar("eventos_uso.v1")["properties"]["eventos"]["items"]["oneOf"]}


def test_cada_tipo_de_evento_lleva_exactamente_sus_campos():
    extra = {"vista": set(), "captura": {"paso"}, "error": {"codigo"}, "vital": {"metrica", "valor"},
             "accesibilidad": {"preferencia"}, "verificacion": {"resultado"}}
    ramas = ramas_eventos()
    assert set(ramas) == set(extra)
    for tipo, rama in ramas.items():
        assert set(rama["properties"]) == {"tipo", "ruta", "ms_desde_carga"} | extra[tipo], tipo
        assert rama["properties"]["ruta"] == ramas["vista"]["properties"]["ruta"], tipo
        assert rama["properties"]["ms_desde_carga"] == ramas["vista"]["properties"]["ms_desde_carga"], tipo


def test_listas_cerradas_iguales_en_la_entrada_y_en_la_salida_de_uso():
    ramas, uso = ramas_eventos(), cargar("metricas_uso.v1")
    definiciones = uso["$defs"]
    assert definiciones["ruta"] == ramas["vista"]["properties"]["ruta"]
    assert definiciones["paso"] == ramas["captura"]["properties"]["paso"]
    assert definiciones["metrica"] == ramas["vital"]["properties"]["metrica"]
    assert definiciones["preferencia"] == ramas["accesibilidad"]["properties"]["preferencia"]
    assert definiciones["resultado"] == ramas["verificacion"]["properties"]["resultado"]
    assert uso["properties"]["errores"]["items"]["properties"]["codigo"] == ramas["error"]["properties"]["codigo"]
    assert uso["properties"]["vitales"]["items"]["properties"]["p75"]["maximum"] == ramas["vital"]["properties"]["valor"]["maximum"]
    contexto = cargar("eventos_uso.v1")["properties"]["contexto"]["properties"]
    visitas = uso["properties"]["visitas"]["properties"]
    for eje, reparto in (("plataforma", "por_plataforma"), ("modo", "por_modo"), ("pantalla", "por_pantalla")):
        assert visitas[reparto]["required"] == contexto[eje]["enum"], eje
    assert uso["properties"]["vistas"]["maxItems"] == len(definiciones["ruta"]["enum"])
    assert uso["properties"]["embudo_captura"]["maxItems"] == len(definiciones["paso"]["enum"])
    assert uso["properties"]["accesibilidad"]["maxItems"] == len(definiciones["preferencia"]["enum"])
    assert uso["properties"]["verificacion"]["maxItems"] == len(definiciones["resultado"]["enum"])
    assert uso["properties"]["vitales"]["maxItems"] == len(definiciones["metrica"]["enum"]) * len(definiciones["ruta"]["enum"])


def test_rutas_de_la_lista_cerrada():
    rutas = ramas_eventos()["vista"]["properties"]["ruta"]["enum"]
    assert len(rutas) == len(set(rutas)) == 21 and rutas[-1] == "otra"
    assert all(r == "otra" or re.fullmatch(r"/([a-z-]+(/(:id|:expediente|[a-z-]+))*)?", r) for r in rutas)


def test_operacion_usa_los_enums_del_modelo():
    operacion = cargar("metricas_operacion.v1")
    assert operacion["$defs"]["por_estado"]["required"] == ESTADOS_REPORTE
    for contrato in ("verificacion_expediente.v1", "estadisticas_integracion.v1"):
        estado = cargar(contrato)["properties"]["estado"] if contrato == "verificacion_expediente.v1" else \
            cargar(contrato)["properties"]["conteos"]["properties"]["por_estado"]["items"]["properties"]["estado"]
        assert estado["enum"] == ESTADOS_REPORTE
    fila = operacion["properties"]["plataformas"]["items"]["properties"]
    assert fila["plataforma"]["enum"] == [*cargar("eventos_uso.v1")["properties"]["contexto"]["properties"]["plataforma"]["enum"], "desconocida"]
    assert fila["via"]["enum"] == ["live", "galeria", "desconocido"]
    bandas = operacion["properties"]["bandas_decision"]
    assert bandas["maxItems"] == len(bandas["items"]["properties"]["banda"]["enum"]) * len(bandas["items"]["properties"]["accion"]["enum"])
    assert operacion["properties"]["plataformas"]["maxItems"] == len(fila["plataforma"]["enum"]) * len(fila["via"]["enum"])
    assert operacion["properties"]["mapa_horario"]["maxItems"] == 7 * 24


# --- eventos_uso.v1 --------------------------------------------------------------------------------

def evento(tipo):
    return next(e for e in ejemplo("eventos_uso.v1")["eventos"] if e["tipo"] == tipo)


@pytest.mark.parametrize("tipo", ["vista", "captura", "error", "vital", "accesibilidad", "verificacion"])
@pytest.mark.parametrize("indice", [0, 1], ids=["2020-12", "draft-7"])
def test_lote_de_un_solo_evento_de_cada_tipo(tipo, indice):
    lote = {**ejemplo("eventos_uso.v1"), "eventos": [evento(tipo)]}
    validadores("eventos_uso.v1")[indice].validate(lote)


@pytest.mark.parametrize("indice", [0, 1], ids=["2020-12", "draft-7"])
def test_lote_de_cincuenta_eventos(indice):
    lote = {**ejemplo("eventos_uso.v1"), "eventos": [evento("vista")] * 50}
    validadores("eventos_uso.v1")[indice].validate(lote)


def mutar_evento(tipo_base, **cambios):
    def mutar(lote):
        e = copy.deepcopy(evento(tipo_base))
        for clave, valor in cambios.items():
            if valor is None:
                e.pop(clave)
            else:
                e[clave] = valor
        lote["eventos"] = [e]
    return mutar


@pytest.mark.parametrize("mutar", [
    lambda d: d.update(eventos=[]),
    lambda d: d.update(eventos=[evento("vista")] * 51),
    lambda d: d.update(version=2),
    lambda d: d.update(ip="181.51.0.10"),
    lambda d: d.update(reporte_id="5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b"),
    lambda d: d.update(numero_expediente="QTP-2026-000123"),
    lambda d: d.update(recibido_en="2026-09-27T14:07:00Z"),
    lambda d: d.update(visita_id="3F2B8C1E-5D4A-4B7E-9C2F-1A6D8E0B4C93"),
    lambda d: d.update(visita_id="3f2b8c1e-5d4a-1b7e-9c2f-1a6d8e0b4c93"),
    lambda d: d.update(cliente_version="otra-app/1.0.0"),
    lambda d: d.update(cliente_version="qtpillo-pwa/" + "1" * 29),
    lambda d: d.pop("contexto"),
    lambda d: d["contexto"].update(plataforma="windows"),
    lambda d: d["contexto"].update(superficie="backoffice"),
    lambda d: d["contexto"].update(user_agent="Mozilla/5.0"),
    mutar_evento("vista", valor=12),
    mutar_evento("vista", paso="abrir"),
    mutar_evento("vista", ruta="/mis-reportes/5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b"),
    mutar_evento("vista", ruta="/backoffice"),
    mutar_evento("vista", ruta="/reportar?origen=portada"),
    mutar_evento("vista", ms_desde_carga=-1),
    mutar_evento("vista", ms_desde_carga=86400001),
    mutar_evento("vista", ms_desde_carga=12.5),
    mutar_evento("vista", tipo="clic"),
    mutar_evento("vista", reporte_id="5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b"),
    mutar_evento("vista", lat=6.2442),
    mutar_evento("captura", paso=None),
    mutar_evento("captura", paso="galeria_abierta"),
    mutar_evento("error", codigo=None),
    mutar_evento("error", codigo="cap-fallo"),
    mutar_evento("error", codigo="CAP"),
    mutar_evento("error", codigo="CAP-AB-CD-EF-GH"),
    mutar_evento("error", codigo="No se pudo tomar la foto"),
    mutar_evento("vital", valor=None),
    mutar_evento("vital", metrica=None),
    mutar_evento("vital", metrica="FID"),
    mutar_evento("vital", valor=-1),
    mutar_evento("vital", valor=600001),
    mutar_evento("vital", paso="abrir"),
    mutar_evento("accesibilidad", preferencia=None),
    mutar_evento("accesibilidad", preferencia="modo_oscuro"),
    mutar_evento("verificacion", resultado=None),
    mutar_evento("verificacion", resultado="aprobado"),
    mutar_evento("verificacion", numero_expediente="QTP-2026-000123"),
])
@pytest.mark.parametrize("indice", [0, 1], ids=["2020-12", "draft-7"])
def test_eventos_uso_rechaza_cada_violacion(mutar, indice):
    lote = copy.deepcopy(ejemplo("eventos_uso.v1"))
    mutar(lote)
    assert not validadores("eventos_uso.v1")[indice].is_valid(lote)


# --- estadisticas_publicas.v1 ------------------------------------------------------------------------

def publicas():
    return copy.deepcopy(ejemplo("estadisticas_publicas.v1"))


@pytest.mark.parametrize("mutar", [
    lambda d: d["totales"].update(rechazados={"n": 4, "suprimido": False}),
    lambda d: d["totales"].update(rechazados={"n": 0, "suprimido": False}),
    lambda d: d["totales"].update(rechazados={"n": 12, "suprimido": True}),
    lambda d: d["totales"].update(rechazados={"n": None, "suprimido": False}),
    lambda d: d["totales"].update(rechazados={"n": 12}),
    lambda d: d["totales"].update(rechazados={"n": 12, "suprimido": False, "menor_que_k": False}),
    lambda d: d["totales"].update(rechazados=25),
    lambda d: d["totales"].pop("no_verificables"),
    lambda d: d["ultimos_30_dias"].update(devueltos={"n": 5, "suprimido": False}),
    lambda d: d["integridad"].update(integros={"n": 3, "suprimido": False}),
    lambda d: d.update(k=4),
    lambda d: d.update(k=101),
    lambda d: d.update(version=2),
    lambda d: d.update(mediana_horas_decision_90d=-1),
    lambda d: d.pop("mediana_horas_decision_90d"),
    lambda d: d.update(score_promedio=71.4),
    lambda d: d.update(bandas={"aceptar": 40}),
    lambda d: d.update(umbral_alto=70),
    lambda d: d.update(motivos_rechazo=[]),
    lambda d: d.update(por_ciudad=[]),
    lambda d: d.update(por_hora=[]),
    lambda d: d.update(simulados={"n": 12, "suprimido": False}),
    lambda d: d["por_codigo"].append({"codigo": "C.02", "n": 40, "suprimido": False}),
    lambda d: d["por_codigo"].__setitem__(0, {"codigo": "D.02", "n": 40, "suprimido": False}),
    lambda d: d["por_codigo"].__setitem__(0, {"codigo": "C.02", "n": 4, "suprimido": False}),
    lambda d: d["por_codigo"].__setitem__(0, {"codigo": "C.02", "n": 40, "suprimido": True}),
    lambda d: d["por_codigo"].__setitem__(0, {"codigo": "C.02", "n": 40, "suprimido": False, "ciudad": "05001"}),
    lambda d: d.update(por_mes=d["por_mes"] * 3),
    lambda d: d["por_mes"][2].update(mes="2026-13"),
    lambda d: d["por_mes"][2].update(mes="2026-9"),
    lambda d: d["por_mes"][2].update(suprimido=False),
    lambda d: d["por_mes"][2].update(aprobados={"n": 2, "suprimido": False}),
])
@pytest.mark.parametrize("indice", [0, 1], ids=["2020-12", "draft-7"])
def test_estadisticas_publicas_rechaza_cada_violacion(mutar, indice):
    datos = publicas()
    mutar(datos)
    assert not validadores("estadisticas_publicas.v1")[indice].is_valid(datos)


@pytest.mark.parametrize("mutar", [
    lambda d: d["totales"].update(rechazados={"n": 5, "suprimido": False}),
    lambda d: d["totales"].update(rechazados={"n": None, "suprimido": True}),
    lambda d: d.update(por_codigo=[], por_mes=[], mediana_horas_decision_90d=None, k=100),
    lambda d: [d[p].update({c: {"n": None, "suprimido": True} for c in d[p]}) for p in ("totales", "ultimos_30_dias", "integridad")],
])
@pytest.mark.parametrize("indice", [0, 1], ids=["2020-12", "draft-7"])
def test_estadisticas_publicas_acepta_supresion_y_vacios(mutar, indice):
    datos = publicas()
    mutar(datos)
    validadores("estadisticas_publicas.v1")[indice].validate(datos)


# --- metricas_operacion.v1 y metricas_uso.v1 --------------------------------------------------------

def dia(i):
    return (date(2025, 9, 27) + timedelta(days=i)).isoformat()


@pytest.mark.parametrize("mutar", [
    lambda d: d.update(origen="mixto"),
    lambda d: d.update(ciudad_id="5001"),
    lambda d: d.update(ciudad_id="Medellin"),
    lambda d: d.update(desde="2026-9-21"),
    lambda d: d.update(generado_en=""),
    lambda d: d.update(reporte_ids=[]),
    lambda d: d.update(placas=[]),
    lambda d: d.update(volumen=[]),
    lambda d: d.update(volumen=[{**d["volumen"][0], "dia": dia(i)} for i in range(367)]),
    lambda d: d["volumen"][0]["por_estado"].pop("purgado"),
    lambda d: d["volumen"][0]["por_estado"].update(archivado=0),
    lambda d: d["volumen"][0].update(total=-1),
    lambda d: d["embudo"].pop("devueltos"),
    lambda d: d["tiempos"]["captura_recepcion"].update(p50_s=-0.5),
    lambda d: d["tiempos"]["recepcion_decision"].update(n=None),
    lambda d: d["cola"].update(consumidor="api"),
    lambda d: d["cola"].update(mas_antigua_s=-1),
    lambda d: d["bandas_decision"].append({"banda": "alta", "accion": "aprobar", "n": 1}),
    lambda d: d["bandas_decision"].append({"banda": "revisar", "accion": "aprobado", "n": 1}),
    lambda d: d.update(bandas_decision=d["bandas_decision"] * 3),
    lambda d: d["concordancia"].pop("sin_propuesta"),
    lambda d: d["mapa_horario"].append({"dia_semana": 8, "hora": 1, "n": 1}),
    lambda d: d["mapa_horario"].append({"dia_semana": 1, "hora": 24, "n": 1}),
    lambda d: d["mapa_horario"].append({"dia_semana": 0, "hora": 1, "n": 1}),
    lambda d: d.update(mapa_horario=[{"dia_semana": 1 + i % 7, "hora": i % 24, "n": 1} for i in range(169)]),
    lambda d: d["plataformas"].append({"plataforma": "windows", "via": "live", "n": 1}),
    lambda d: d["plataformas"].append({"plataforma": "android", "via": "camara", "n": 1}),
    lambda d: d["integridad"].update(pct_integros=100),
    lambda d: d["custodia"]["sellos"].update(en_cola=1),
    lambda d: d["sin_origen"].update(reportes=-1),
])
@pytest.mark.parametrize("indice", [0, 1], ids=["2020-12", "draft-7"])
def test_metricas_operacion_rechaza_cada_violacion(mutar, indice):
    datos = copy.deepcopy(ejemplo("metricas_operacion.v1"))
    mutar(datos)
    assert not validadores("metricas_operacion.v1")[indice].is_valid(datos)


@pytest.mark.parametrize("indice", [0, 1], ids=["2020-12", "draft-7"])
def test_metricas_operacion_acepta_sin_filtro_ni_mediciones(indice):
    datos = copy.deepcopy(ejemplo("metricas_operacion.v1"))
    vacio = {"p50_s": None, "p95_s": None, "n": 0}
    datos.update(ciudad_id=None, origen="simulado", bandas_decision=[], mapa_horario=[], plataformas=[],
                 tiempos={"captura_recepcion": vacio, "recepcion_analisis": vacio, "recepcion_decision": vacio},
                 volumen=[{**datos["volumen"][0], "dia": dia(i)} for i in range(366)])
    datos["cola"].update(consumidor="simulador", pendientes=0, en_proceso=0, mas_antigua_s=None)
    validadores("metricas_operacion.v1")[indice].validate(datos)


@pytest.mark.parametrize("mutar", [
    lambda d: d.update(visitantes_unicos=40),
    lambda d: d.update(visita_ids=[]),
    lambda d: d.update(hasta="27/09/2026"),
    lambda d: d["visitas"].update(por_dia=[]),
    lambda d: d["visitas"].update(por_dia=[{"dia": dia(i), "visitas": 1} for i in range(367)]),
    lambda d: d["visitas"]["por_plataforma"].update(windows=1),
    lambda d: d["visitas"]["por_plataforma"].pop("otra"),
    lambda d: d["visitas"]["por_modo"].update(pwa=1),
    lambda d: d["visitas"]["por_pantalla"].pop("tableta"),
    lambda d: d["vistas"].append({"ruta": "/mis-reportes/5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b", "n": 1}),
    lambda d: d["vistas"].append({"ruta": "/backoffice", "n": 1}),
    lambda d: d["embudo_captura"].append({"paso": "galeria_abierta", "visitas": 1}),
    lambda d: d["vitales"].append({"metrica": "FID", "ruta": "/", "p75": 12, "n": 3}),
    lambda d: d["vitales"].append({"metrica": "LCP", "ruta": "/", "p75": 12, "n": 0}),
    lambda d: d["vitales"].append({"metrica": "LCP", "ruta": "/", "p75": None, "n": 3}),
    lambda d: d["vitales"].append({"metrica": "LCP", "ruta": "/", "p75": 600001, "n": 3}),
    lambda d: d["errores"].append({"codigo": "no se pudo enviar", "n": 1}),
    lambda d: d.update(errores=[{"codigo": "CAP-FALLO", "n": 1}] * 101),
    lambda d: d["accesibilidad"].append({"preferencia": "modo_oscuro", "visitas": 1}),
    lambda d: d["verificacion"].append({"resultado": "aprobado", "n": 1}),
])
@pytest.mark.parametrize("indice", [0, 1], ids=["2020-12", "draft-7"])
def test_metricas_uso_rechaza_cada_violacion(mutar, indice):
    datos = copy.deepcopy(ejemplo("metricas_uso.v1"))
    mutar(datos)
    assert not validadores("metricas_uso.v1")[indice].is_valid(datos)


@pytest.mark.parametrize("indice", [0, 1], ids=["2020-12", "draft-7"])
def test_metricas_uso_acepta_rango_sin_visitas(indice):
    datos = copy.deepcopy(ejemplo("metricas_uso.v1"))
    datos.update(vistas=[], embudo_captura=[], vitales=[], errores=[], accesibilidad=[], verificacion=[])
    datos["visitas"].update(total=0, por_dia=[{"dia": dia(i), "visitas": 0} for i in range(366)],
                            por_plataforma={"android": 0, "ios": 0, "escritorio": 0, "otra": 0},
                            por_modo={"app": 0, "navegador": 0}, por_pantalla={"movil": 0, "tableta": 0, "escritorio": 0})
    validadores("metricas_uso.v1")[indice].validate(datos)


# --- metricas_evaluacion_continua.v1 y metricas_impacto.v1 -------------------------------------------

MIGRACIONES = RAIZ.parents[1] / "supabase/migrations"
UUID = "5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b"


def enum_sql(nombre):
    """Valores del enum public.<nombre>: su lista del lote 02 más los añadidos con alter type ... add value."""
    base = (MIGRACIONES / "20260908000200_02_enums.sql").read_text(encoding="utf-8")
    lista = re.search(rf"\('{nombre}',\s*array\[(.*?)\]\)", base, re.DOTALL).group(1)
    valores = re.findall(r"'([a-z_0-9]+)'", lista)
    for migracion in sorted(MIGRACIONES.glob("*.sql")):
        valores += [v for v in re.findall(rf"alter type public\.{nombre} add value if not exists '([a-z_0-9]+)'",
                                          migracion.read_text(encoding="utf-8")) if v not in valores]
    return valores


def motivos_omision_sql():
    """Motivos del CHECK analisis_etapas_motivo_dominio (lote 08)."""
    sql = (MIGRACIONES / "20260908000800_08_analisis.sql").read_text(encoding="utf-8")
    bloque = re.search(r"analisis_etapas_motivo_dominio check \((.*?)\)\),", sql, re.DOTALL).group(1)
    return re.findall(r"'([a-z_]+)'", bloque)


def nodo(nombre, ruta):
    """Subesquema expandido por ruta de propiedades; '[]' entra en items."""
    actual = metricas_contracts.esquema(nombre)
    for parte in ruta.split("/"):
        actual = actual["items"] if parte == "[]" else actual["properties"][parte]
    return actual


def valores_enum(esquema):
    """Enum de un subesquema, también cuando admite null (anyOf con null)."""
    if "enum" in esquema:
        return esquema["enum"]
    return next(rama["enum"] for rama in esquema["anyOf"] if "enum" in rama)


def cadenas(esquema, ruta="#"):
    """(ruta, subesquema) de todo subesquema de tipo string."""
    if isinstance(esquema, dict):
        propias = [(ruta, esquema)] if esquema.get("type") == "string" else []
        return propias + [r for clave, valor in esquema.items() for r in cadenas(valor, f"{ruta}/{clave}")]
    if isinstance(esquema, list):
        return [r for i, valor in enumerate(esquema) for r in cadenas(valor, f"{ruta}/{i}")]
    return []


def enteros(esquema):
    """True si el subesquema es un conteo entero o un objeto cuyas hojas son números o null."""
    if esquema.get("type") == "integer":
        return True
    if esquema.get("type") == "object":
        return all(enteros(sub) for sub in esquema["properties"].values())
    if "anyOf" in esquema:
        return all(rama.get("type") in {"number", "integer", "null"} for rama in esquema["anyOf"])
    return esquema.get("type") in {"number", "integer"}


def test_evaluacion_e_impacto_usan_los_enums_del_modelo():
    motivo = enum_sql("categoria_motivo")
    fuentes = [f for f in enum_sql("fuente_clasificacion") if f != "humano"]
    bandas = enum_sql("decision_umbral")
    vehiculos = enum_sql("tipo_vehiculo")
    for nombre in EVALUACION_IMPACTO:
        assert nodo(nombre, "origen")["enum"] == enum_sql("origen_dato")
    assert fuentes == ["vlm", "motor_reglas", "neurocnt"]
    assert valores_enum(nodo("metricas_evaluacion_continua.v1", "triage/[]/motivo")) == motivo
    assert nodo("metricas_evaluacion_continua.v1", "triage/[]/banda")["enum"] == bandas
    assert valores_enum(nodo("metricas_evaluacion_continua.v1", "clasificacion/pares/[]/fuente")) == fuentes
    assert nodo("metricas_evaluacion_continua.v1", "guardrails/[]/fuente")["enum"] == fuentes
    assert nodo("metricas_evaluacion_continua.v1", "etapas/[]/etapa")["enum"] == enum_sql("etapa_analisis")
    assert nodo("metricas_evaluacion_continua.v1", "etapas/[]/omisiones/[]/motivo")["enum"] == motivos_omision_sql()
    assert nodo("metricas_evaluacion_continua.v1", "senales/[]/familia")["enum"] == enum_sql("familia_senal")
    assert nodo("metricas_evaluacion_continua.v1", "senales/[]/politica")["enum"] == enum_sql("politica_senal")
    assert nodo("metricas_impacto.v1", "flujo/[]/banda")["enum"] == bandas
    assert nodo("metricas_impacto.v1", "flujo/[]/resultado") == nodo("metricas_evaluacion_continua.v1", "triage/[]/resultado")
    assert nodo("metricas_impacto.v1", "vehiculos/[]/declarado")["enum"] == [*vehiculos, "no_declarado"]
    assert nodo("metricas_impacto.v1", "vehiculos/[]/detectado")["enum"] == [*vehiculos, "no_detectado"]
    assert nodo("metricas_impacto.v1", "decisiones/[]/accion")["enum"] == enum_sql("accion_decision")
    assert valores_enum(nodo("metricas_impacto.v1", "decisiones/[]/categoria_motivo")) == motivo
    assert nodo("metricas_impacto.v1", "decisiones/[]/via")["enum"] == enum_sql("via_decision")


def test_evaluacion_e_impacto_acotan_cada_lista_por_sus_combinaciones():
    continua = "metricas_evaluacion_continua.v1"
    resultados = nodo(continua, "triage/[]/resultado")["enum"]
    motivos = len(enum_sql("categoria_motivo"))
    # rechazado y devuelto llevan uno de los motivos; los demás resultados, null.
    por_score = len(enum_sql("decision_umbral")) * (2 * motivos + len(resultados) - 2)
    assert nodo(continua, "triage")["maxItems"] == 101 * por_score == 6060
    assert nodo(continua, "guardrails")["maxItems"] == len(nodo(continua, "guardrails/[]/fuente")["enum"])
    assert nodo(continua, "costo/componentes")["maxItems"] == len(nodo(continua, "costo/componentes/[]/componente")["enum"])
    assert nodo(continua, "etapas")["maxItems"] == len(enum_sql("etapa_analisis"))
    assert nodo(continua, "etapas/[]/omisiones")["maxItems"] == len(motivos_omision_sql())
    impacto = "metricas_impacto.v1"
    assert nodo(impacto, "flujo")["maxItems"] == len(enum_sql("decision_umbral")) * len(resultados)
    assert nodo(impacto, "vehiculos")["maxItems"] == (len(enum_sql("tipo_vehiculo")) + 1) ** 2
    assert nodo(impacto, "decisiones")["maxItems"] == \
        len(enum_sql("accion_decision")) * (motivos + 1) * len(enum_sql("via_decision"))
    for ruta, tramos in (("ciudadania/tramos", ["1", "2-3", "4-9", "10+"]), ("placas/reincidencia", ["1", "2", "3+"])):
        assert nodo(impacto, ruta)["minItems"] == nodo(impacto, ruta)["maxItems"] == len(tramos)
        assert nodo(impacto, f"{ruta}/[]/tramo")["enum"] == tramos


@pytest.mark.parametrize("nombre", EVALUACION_IMPACTO)
def test_textos_solo_de_catalogo(nombre):
    """Ningún string libre: cada cadena es un enum, un patrón o una fecha (sin textos, placas ni identificadores)."""
    libres = [ruta for ruta, esquema in cadenas(metricas_contracts.esquema(nombre))
              if not {"enum", "const", "pattern", "format"} & set(esquema)]
    assert not libres, libres


@pytest.mark.parametrize("nombre", EVALUACION_IMPACTO)
def test_conteos_de_placas_y_autores_son_enteros(nombre):
    def buscar(esquema):
        if isinstance(esquema, dict):
            for clave, sub in (esquema.get("properties") or {}).items():
                if clave in CONTEOS_PERMITIDOS:
                    yield clave, sub
            for valor in esquema.values():
                yield from buscar(valor)
        elif isinstance(esquema, list):
            for valor in esquema:
                yield from buscar(valor)

    hallados = list(buscar(metricas_contracts.esquema(nombre)))
    assert hallados
    assert all(enteros(sub) for _, sub in hallados), [clave for clave, sub in hallados if not enteros(sub)]


@pytest.mark.parametrize("nombre", EVALUACION_IMPACTO)
def test_ejemplos_validos_sin_identificadores_ni_placas(nombre):
    texto = json.dumps(ejemplo(nombre), ensure_ascii=False)
    assert not re.search(r"[0-9a-f]{8}-[0-9a-f]{4}-", texto)
    assert not re.search(r"\b[A-Z]{3}[0-9]{2}[0-9A-Z]\b", texto)


def test_ejemplos_validos_coherentes_entre_si():
    """Invariantes que la base garantiza y los fixtures de la web suponen; los dos ejemplos describen el mismo caso."""
    c, i = ejemplo("metricas_evaluacion_continua.v1"), ejemplo("metricas_impacto.v1")
    reportes = c["universo"]["reportes"]
    assert sum(f["n"] for f in c["triage"]) == reportes == sum(u["reportes"] for u in c["umbrales"])
    aprobados = sum(f["n"] for f in c["triage"] if f["resultado"] == "aprobado")
    assert sum(p["n"] for p in c["clasificacion"]["pares"]) == c["clasificacion"]["aprobaciones"] == aprobados
    for etapa in c["etapas"]:
        assert etapa["ok"] + etapa["omitidas"] + etapa["fallidas"] <= etapa["corridas"]
        assert sum(o["n"] for o in etapa["omisiones"]) == etapa["omitidas"]
        assert (etapa["p50_ms"] is None) == (etapa["ok"] == 0)
    for senal in c["senales"]:
        assert senal["evaluadas"] + senal["omitidas"] + senal["fallidas"] <= senal["mediciones"]
    placa = c["placa"]
    assert placa["obtenidas"] + placa["sin_resultado"] + placa["en_curso"] == placa["intentadas"] <= placa["vehiculos_objetivo"]
    assert placa["legibles"] <= placa["con_placa"] and placa["con_confianza"] <= placa["con_placa"]

    assert i["universo"] == {"reportes": reportes, "decididos": c["universo"]["con_decision"],
                             "sin_origen": c["universo"]["sin_origen"]}
    flujo = {}
    for f in c["triage"]:
        flujo[(f["banda"], f["resultado"])] = flujo.get((f["banda"], f["resultado"]), 0) + f["n"]
    assert {(f["banda"], f["resultado"]): f["n"] for f in i["flujo"]} == flujo
    infracciones = i["infracciones"]
    assert sum(r["propuestos"] for r in infracciones["codigos"]) + infracciones["sin_propuesta"] == reportes
    assert sum(r["confirmados"] for r in infracciones["codigos"]) == aprobados
    assert sum(v["n"] for v in i["vehiculos"]) == reportes
    ciudadania = i["ciudadania"]
    assert [t["tramo"] for t in ciudadania["tramos"]] == ["1", "2-3", "4-9", "10+"]
    assert ciudadania["nuevos"] + ciudadania["recurrentes"] == ciudadania["autores"] == \
        ciudadania["anonimas"] + ciudadania["registradas"] == sum(t["autores"] for t in ciudadania["tramos"])
    assert sum(t["reportes"] for t in ciudadania["tramos"]) == reportes == sum(a["reportes"] for a in ciudadania["avisos"])
    assert sum(t["aprobados"] for t in ciudadania["tramos"]) == aprobados
    placas = i["placas"]
    assert [r["tramo"] for r in placas["reincidencia"]] == ["1", "2", "3+"]
    assert sum(r["placas"] for r in placas["reincidencia"]) == placas["distintas"] <= placas["con_placa"]
    assert placas["con_placa"] == placa["con_placa"] and placas["vehiculos_objetivo"] == placa["vehiculos_objetivo"]
    assert sum(d["n"] for d in i["decisiones"] if d["accion"] == "aprobar") == aprobados


def fila_triage(**cambios):
    return lambda d: d["triage"].append({"score": 50, "banda": "revisar", "resultado": "en_espera", "motivo": None,
                                         "n": 1, **cambios})


def fila_par(**cambios):
    return lambda d: d["clasificacion"]["pares"].append({"propuesto": "C.02", "fuente": "vlm", "confirmado": "C.02",
                                                         "en_candidatas": True, "n": 1, **cambios})


def fila_etapa(**cambios):
    return lambda d: d["etapas"].append({"etapa": "splicing", "orden": 7, "corridas": 1, "ok": 1, "omitidas": 0,
                                         "fallidas": 0, "p50_ms": 10, "p95_ms": 12, "omisiones": [], **cambios})


def fila_senal(**cambios):
    grupo = {"reportes": 0, "puntaje_p50": None}
    return lambda d: d["senales"].append({"familia": "splicing", "clave": "splicing_prob", "politica": "bloqueante",
                                          "mediciones": 1, "evaluadas": 1, "omitidas": 0, "fallidas": 0, "vetos": 0,
                                          "puntaje_p50": 50, "aprobados": grupo, "rechazados_fraude": grupo, **cambios})


@pytest.mark.parametrize("mutar", [
    lambda d: d.update(version=2),
    lambda d: d.update(origen="mixto"),
    lambda d: d.update(ciudad_id="Medellin"),
    lambda d: d.update(desde="2026-9-01"),
    lambda d: d.update(generado_en=""),
    lambda d: d.update(reporte_ids=[UUID]),
    lambda d: d.update(k=5),
    lambda d: d["universo"].pop("sin_origen"),
    lambda d: d["universo"].update(reportes=-1),
    fila_triage(score=101),
    fila_triage(score=-1),
    fila_triage(score=12.5),
    fila_triage(banda="alta"),
    fila_triage(banda="sin_score"),
    fila_triage(resultado="descartado"),
    fila_triage(resultado="aprobado", motivo="fraude_sospechado"),
    fila_triage(resultado="en_espera", motivo="otro"),
    fila_triage(resultado="rechazado", motivo=None),
    fila_triage(resultado="devuelto", motivo=None),
    fila_triage(resultado="rechazado", motivo="spam"),
    fila_triage(n=0),
    fila_triage(reporte_id=UUID),
    lambda d: d.update(triage=[d["triage"][0]] * 6061),
    lambda d: d["umbrales"][0].update(perfil_clave=UUID),
    lambda d: d["umbrales"][0].update(perfil_clave="perfil-vigente"),
    lambda d: d["umbrales"][0].update(umbral_bajo=101),
    lambda d: d["umbrales"][0].update(umbral_alto=-1),
    lambda d: d["umbrales"][0].update(reportes=0),
    lambda d: d["umbrales"][0].update(ultimo_calculo=""),
    lambda d: d.update(umbrales=d["umbrales"] * 51),
    lambda d: d["clasificacion"].pop("aprobaciones"),
    fila_par(propuesto="D2"),
    fila_par(propuesto="D.2"),
    fila_par(fuente="humano"),
    fila_par(fuente=None),
    fila_par(confirmado=None),
    fila_par(en_candidatas="si"),
    fila_par(n=0),
    fila_par(placa="ABC123"),
    lambda d: d["guardrails"][0].update(fuente="humano"),
    lambda d: d["guardrails"][0].update(inyeccion_sospechosa=-1),
    lambda d: d["guardrails"][0].pop("esquema_valido"),
    lambda d: d.update(guardrails=d["guardrails"] + [d["guardrails"][0]]),
    lambda d: d["costo"]["componentes"][0].update(componente="ocr"),
    lambda d: d["costo"]["componentes"][0].update(costo_usd=-0.01),
    lambda d: d["costo"]["componentes"][0].update(tokens_entrada=1.5),
    lambda d: d["costo"].update(componentes=d["costo"]["componentes"] + [d["costo"]["componentes"][0]]),
    fila_etapa(etapa="ocr"),
    fila_etapa(etapa="total"),
    fila_etapa(orden=0),
    fila_etapa(orden=33),
    fila_etapa(p50_ms=-1),
    fila_etapa(p95_ms="lento"),
    fila_etapa(omisiones=[{"motivo": "timeout", "n": 1}]),
    fila_etapa(omisiones=[{"motivo": "no_aplica", "n": 0}]),
    fila_etapa(omisiones=[{"motivo": "no_aplica", "n": 1}] * 8),
    lambda d: d.update(etapas=d["etapas"] * 3),
    lambda d: d["total"].pop("p95_ms"),
    lambda d: d["total"].update(corridas=None),
    fila_senal(familia="otra"),
    fila_senal(clave="Moire"),
    fila_senal(clave=UUID),
    fila_senal(politica="vetadora"),
    fila_senal(puntaje_p50=101),
    fila_senal(aprobados={"reportes": 1, "puntaje_p50": 50, "autores": 1}),
    fila_senal(rechazados_fraude={"reportes": -1, "puntaje_p50": None}),
    lambda d: d.update(senales=[d["senales"][0]] * 65),
    lambda d: d["placa"].pop("con_confianza"),
    lambda d: d["placa"].update(confianza_p50=1.5),
    lambda d: d["placa"].update(valores=["ABC123"]),
    lambda d: d["placa"].update(con_placa="ABC123"),
])
@pytest.mark.parametrize("indice", [0, 1], ids=["2020-12", "draft-7"])
def test_evaluacion_continua_rechaza_cada_violacion(mutar, indice):
    datos = copy.deepcopy(ejemplo("metricas_evaluacion_continua.v1"))
    mutar(datos)
    assert not validadores("metricas_evaluacion_continua.v1")[indice].is_valid(datos)


@pytest.mark.parametrize("mutar", [
    fila_triage(), fila_par(), fila_etapa(), fila_senal(),
    lambda d: d.update(ciudad_id=None, origen="simulado"),
    fila_triage(resultado="devuelto", motivo="datos_incompletos"),
    fila_triage(score=100, banda="aceptar", resultado="en_proceso"),
    fila_triage(score=0, banda="descartar", resultado="descartado_ia"),
    fila_par(propuesto=None, fuente="vlm"),
    fila_par(en_candidatas=False, confirmado="B.03"),
    fila_etapa(ok=0, omitidas=1, p50_ms=None, p95_ms=None, omisiones=[{"motivo": "recurso_no_accesible", "n": 1}]),
    lambda d: d["costo"]["componentes"][0].update(con_costo=0, costo_usd=None),
    lambda d: d.update(triage=[d["triage"][0]] * 6060, umbrales=d["umbrales"] * 50, senales=[d["senales"][0]] * 64),
])
@pytest.mark.parametrize("indice", [0, 1], ids=["2020-12", "draft-7"])
def test_evaluacion_continua_acepta_variantes(mutar, indice):
    datos = copy.deepcopy(ejemplo("metricas_evaluacion_continua.v1"))
    mutar(datos)
    validadores("metricas_evaluacion_continua.v1")[indice].validate(datos)


@pytest.mark.parametrize("indice", [0, 1], ids=["2020-12", "draft-7"])
def test_evaluacion_continua_acepta_periodo_sin_datos(indice):
    datos = copy.deepcopy(ejemplo("metricas_evaluacion_continua.v1"))
    datos.update(universo={"reportes": 0, "con_decision": 0, "sin_origen": 0}, triage=[], umbrales=[],
                 clasificacion={"aprobaciones": 0, "pares": []}, guardrails=[], costo={"corridas": 0, "componentes": []},
                 etapas=[], total={"corridas": 0, "p50_ms": None, "p95_ms": None}, senales=[],
                 placa={c: 0 for c in datos["placa"]} | {"confianza_p50": None})
    validadores("metricas_evaluacion_continua.v1")[indice].validate(datos)


def fila_decision(**cambios):
    return lambda d: d["decisiones"].append({"accion": "aprobar", "categoria_motivo": None, "via": "api", "n": 1,
                                             **cambios})


@pytest.mark.parametrize("mutar", [
    lambda d: d.update(version=2),
    lambda d: d.update(origen="mixto"),
    lambda d: d.update(hasta="29/09/2026"),
    lambda d: d.update(k=5),
    lambda d: d.update(autores_ids=[UUID]),
    lambda d: d["universo"].pop("decididos"),
    lambda d: d["flujo"].append({"banda": "sin_score", "resultado": "en_espera", "n": 1}),
    lambda d: d["flujo"].append({"banda": "revisar", "resultado": "aprobada", "n": 1}),
    lambda d: d["flujo"].append({"banda": "revisar", "resultado": "aprobado", "n": 0}),
    lambda d: d.update(flujo=d["flujo"] * 3),
    lambda d: d["infracciones"].pop("sin_propuesta"),
    lambda d: d["infracciones"]["codigos"][0].update(codigo="D2"),
    lambda d: d["infracciones"]["codigos"][0].update(propuestos=-1),
    lambda d: d["infracciones"]["codigos"][0].update(placa="ABC123"),
    lambda d: d["infracciones"].update(codigos=[d["infracciones"]["codigos"][0]] * 65),
    lambda d: d["vehiculos"].append({"declarado": "no_detectado", "detectado": "carro", "n": 1}),
    lambda d: d["vehiculos"].append({"declarado": "carro", "detectado": "no_declarado", "n": 1}),
    lambda d: d["vehiculos"].append({"declarado": "patineta", "detectado": "carro", "n": 1}),
    lambda d: d.update(vehiculos=[d["vehiculos"][0]] * 65),
    lambda d: d["ciudadania"].pop("anonimas"),
    lambda d: d["ciudadania"].update(autores={"n": 12, "suprimido": False}),
    lambda d: d["ciudadania"]["tramos"][0].update(autores={"n": None, "suprimido": True}),
    lambda d: d["ciudadania"]["tramos"][0].update(suprimido=True),
    lambda d: d["ciudadania"]["tramos"][3].update(tramo="11+"),
    lambda d: d["ciudadania"]["tramos"].pop(),
    lambda d: d["ciudadania"]["tramos"].append(d["ciudadania"]["tramos"][0]),
    lambda d: d["ciudadania"]["avisos"].append({"version": "v3", "reportes": 1}),
    lambda d: d["ciudadania"]["avisos"].append({"version": "2026-09-v3", "reportes": 0}),
    lambda d: d["ciudadania"]["avisos"].append({"version": "2026-09-v3", "reportes": 1, "aviso_legal_id": UUID}),
    lambda d: d["ciudadania"].update(avisos=[d["ciudadania"]["avisos"][0]] * 21),
    lambda d: d["placas"]["reincidencia"].pop(),
    lambda d: d["placas"]["reincidencia"][2].update(tramo="4+"),
    lambda d: d["placas"]["reincidencia"][0].update(placas=["ABC123"]),
    lambda d: d["placas"].update(pares_autor_placa_repetidos={"n": 1, "suprimido": False}),
    lambda d: d["placas"].update(repetidas=["ABC123"]),
    fila_decision(accion="aprobado"),
    fila_decision(via="web"),
    fila_decision(accion="rechazar"),
    fila_decision(accion="devolver"),
    fila_decision(accion="rechazar", categoria_motivo="spam"),
    fila_decision(n=0),
    fila_decision(validador_id=UUID),
    lambda d: d.update(decisiones=[d["decisiones"][0]] * 97),
])
@pytest.mark.parametrize("indice", [0, 1], ids=["2020-12", "draft-7"])
def test_impacto_rechaza_cada_violacion(mutar, indice):
    datos = copy.deepcopy(ejemplo("metricas_impacto.v1"))
    mutar(datos)
    assert not validadores("metricas_impacto.v1")[indice].is_valid(datos)


@pytest.mark.parametrize("mutar", [
    fila_decision(),
    lambda d: d.update(ciudad_id=None, origen="simulado"),
    fila_decision(accion="rechazar", categoria_motivo="datos_incompletos", via="mcp"),
    fila_decision(accion="marcar_duplicado", categoria_motivo="duplicado"),
    lambda d: d["vehiculos"].append({"declarado": "no_declarado", "detectado": "no_detectado", "n": 1}),
    lambda d: d.update(flujo=d["flujo"][:1] * 24, vehiculos=d["vehiculos"][:1] * 64, decisiones=d["decisiones"][:1] * 96),
])
@pytest.mark.parametrize("indice", [0, 1], ids=["2020-12", "draft-7"])
def test_impacto_acepta_variantes(mutar, indice):
    datos = copy.deepcopy(ejemplo("metricas_impacto.v1"))
    mutar(datos)
    validadores("metricas_impacto.v1")[indice].validate(datos)


@pytest.mark.parametrize("indice", [0, 1], ids=["2020-12", "draft-7"])
def test_impacto_acepta_periodo_sin_datos(indice):
    datos = copy.deepcopy(ejemplo("metricas_impacto.v1"))
    tramos = [{"tramo": t, "autores": 0, "reportes": 0, "aprobados": 0, "rechazados": 0} for t in ("1", "2-3", "4-9", "10+")]
    datos.update(universo={"reportes": 0, "decididos": 0, "sin_origen": 3}, flujo=[], vehiculos=[], decisiones=[],
                 infracciones={"sin_propuesta": 0, "codigos": []},
                 ciudadania={"autores": 0, "nuevos": 0, "recurrentes": 0, "anonimas": 0, "registradas": 0,
                             "tramos": tramos, "con_relato": 0, "con_tipo_declarado": 0, "avisos": []},
                 placas={"vehiculos_objetivo": 0, "con_placa": 0, "distintas": 0,
                         "reincidencia": [{"tramo": t, "placas": 0} for t in ("1", "2", "3+")],
                         "pares_autor_placa_repetidos": 0})
    validadores("metricas_impacto.v1")[indice].validate(datos)


# --- literales SQL y compuerta de deriva ------------------------------------------------------------

def test_literales_sql_son_el_esquema_expandido():
    for nombre in NOMBRES:
        literal = metricas_contracts.literal(nombre)
        assert literal.startswith("'") and literal.endswith("'::json")
        assert json.loads(literal[1:-len("'::json")].replace("''", "'")) == metricas_contracts.esquema(nombre)
    assert metricas_contracts.expresion_check().startswith(
        "constraint estadisticas_publicas_instantaneas_datos_esquema check (extensions.json_matches_schema('")
    assert metricas_contracts.expresion_check().endswith("'::json, datos::json))")
    assert metricas_contracts.expresion_lote().endswith("'::json, p_lote::json)")
    assert metricas_contracts.MAPPING[3] == "estadisticas_publicas.v1"


@pytest.fixture
def lote_simulado(tmp_path, monkeypatch):
    migraciones, pruebas = tmp_path / "migrations", tmp_path / "tests"
    migraciones.mkdir()
    pruebas.mkdir()
    monkeypatch.setattr(metricas_contracts, "MIGRATIONS", migraciones)
    monkeypatch.setattr(metricas_contracts, "TESTS", pruebas)
    return migraciones / "20261001000500_99_metricas_y_medicion.sql", pruebas / "76_metricas_y_medicion.sql"


def test_compuerta_pendiente_sin_migracion(lote_simulado):
    assert "pendiente" in metricas_contracts.check()
    assert not metricas_contracts.presente()


def test_compuerta_acepta_copias_exactas(lote_simulado):
    migracion, prueba = lote_simulado
    migracion.write_text("\n".join([
        "create table public.estadisticas_publicas_instantaneas (id uuid primary key default gen_random_uuid(),",
        "  datos jsonb not null);", *metricas_contracts.lineas_check(),
        f"  if not {metricas_contracts.expresion_lote()} then", "    raise exception 'eventos_uso_contrato';",
        "  end if;"]), encoding="utf-8")
    assert metricas_contracts.presente()
    assert "pendiente" in metricas_contracts.check()
    prueba.write_text(f"select is(x, {metricas_contracts.asercion_pgtap()}, 'exacto');", encoding="utf-8")
    assert "exactas" in metricas_contracts.check()


def test_compuerta_acepta_check_inline_en_create_table(lote_simulado):
    migracion, _ = lote_simulado
    migracion.write_text(
        "create table public.estadisticas_publicas_instantaneas (\n  datos jsonb not null "
        f"{metricas_contracts.expresion_check()}\n);\n{metricas_contracts.expresion_lote()}\n", encoding="utf-8")
    metricas_contracts.check()


@pytest.mark.parametrize("corromper", [
    lambda sql: sql.replace('"maxItems":6', '"maxItems":7', 1),
    lambda sql: sql.replace('"minimum":5', '"minimum":1', 1),
    lambda sql: sql.replace('"maxItems":50', '"maxItems":500', 1),
    lambda sql: sql.replace("datos::json", "datos::jsonb", 1),
    lambda sql: sql.replace("p_lote::json", "p_lote_crudo::json", 1),
])
def test_compuerta_detecta_literal_distinto(lote_simulado, corromper):
    migracion, _ = lote_simulado
    sql = "\n".join([*metricas_contracts.lineas_check(), metricas_contracts.expresion_lote()])
    migracion.write_text(corromper(sql), encoding="utf-8")
    with pytest.raises(AssertionError):
        metricas_contracts.check()


def test_compuerta_exige_la_comparacion_en_la_prueba(lote_simulado):
    migracion, prueba = lote_simulado
    migracion.write_text("\n".join([*metricas_contracts.lineas_check(), metricas_contracts.expresion_lote()]),
                         encoding="utf-8")
    prueba.write_text("select plan(1); select pass('sin comparar el CHECK');", encoding="utf-8")
    with pytest.raises(AssertionError):
        metricas_contracts.check()


# --- tipos generados ----------------------------------------------------------------------------

def test_modelos_pydantic_aplican_el_contrato_sin_repetir_el_dato():
    sys.path.insert(0, str(RAIZ / "generated/py"))
    from pydantic import ValidationError
    from qtpillo_contratos import (EstadisticasPublicasV1, EventosUsoV1, MetricasEvaluacionContinuaV1,
                                   MetricasImpactoV1, MetricasOperacionV1, MetricasUsoV1)

    modelos = {"eventos_uso.v1": EventosUsoV1, "estadisticas_publicas.v1": EstadisticasPublicasV1,
               "metricas_operacion.v1": MetricasOperacionV1, "metricas_uso.v1": MetricasUsoV1,
               "metricas_evaluacion_continua.v1": MetricasEvaluacionContinuaV1,
               "metricas_impacto.v1": MetricasImpactoV1}
    for nombre, modelo in modelos.items():
        instancia = modelo.model_validate(ejemplo(nombre))
        modelo.model_validate_json(instancia.model_dump_json(exclude_unset=True))
        with pytest.raises(ValidationError):
            modelo.model_validate(ejemplo(nombre, "invalido"))
    with pytest.raises(ValidationError) as exc:
        EventosUsoV1.model_validate({**ejemplo("eventos_uso.v1"), "ip": "181.51.0.10"})
    assert "181.51.0.10" not in str(exc.value)
    impacto = ejemplo("metricas_impacto.v1")
    impacto["decisiones"][0]["autor_id"] = "5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b"
    with pytest.raises(ValidationError) as exc:
        MetricasImpactoV1.model_validate(impacto)
    assert "5e8d1c2b" not in str(exc.value)
    lote = EventosUsoV1.model_validate(ejemplo("eventos_uso.v1"))
    assert [e.tipo for e in lote.eventos][:3] == ["vista", "accesibilidad", "vital"]


def test_tipos_publicados_en_ts_y_python():
    ts = (RAIZ / "scripts/generar_ts.mjs").read_text(encoding="utf-8")
    py = (RAIZ / "scripts/generar_py.py").read_text(encoding="utf-8")
    for nombre in NOMBRES:
        assert f'"{nombre}",' in ts and f"'{nombre}'" in py, nombre
        assert (RAIZ / "generated/ts" / f"{nombre}.ts").is_file(), nombre
    eventos = (RAIZ / "generated/ts/eventos_uso.v1.ts").read_text(encoding="utf-8")
    assert "export type EventoUso =" in eventos and "export interface ContextoVisita" in eventos
    publicas_ts = (RAIZ / "generated/ts/estadisticas_publicas.v1.ts").read_text(encoding="utf-8")
    assert "export type Cifra =" in publicas_ts and "suprimido: true;" in publicas_ts
