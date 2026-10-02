"""DA-96 — `RegistrosSimulados`: determinismo, coherencia con la placa, el tipo y lo observado, validez contra
`ficha_integrada.v1` en una muestra de placas sintéticas, distribuciones modestas y entidades siempre ficticias."""

from __future__ import annotations

import json
import random
import re
import string
from collections import Counter
from datetime import date
from pathlib import Path
from uuid import UUID

import pytest
from jsonschema import Draft202012Validator, FormatChecker

from qtpillo_adaptadores.registros_simulados import (
    DESCRIPCIONES_INFRACCION,
    RegistrosSimulados,
    crear_proveedor_registros,
    digito_verificacion_nit,
)
from qtpillo_dominio.casos_uso.ficha_integrada import armar_ficha
from qtpillo_dominio.modelos import ContextoRegistros

RAIZ = Path(__file__).resolve().parents[3]
ESQUEMA = json.loads((RAIZ / "packages/contracts/schemas/ficha_integrada.v1.json").read_text(encoding="utf-8"))
VALIDADOR = Draft202012Validator(ESQUEMA, format_checker=FormatChecker())
MIGRACION = RAIZ / "supabase/migrations/20260908002000_20_datos_infracciones.sql"
HOY = date(2026, 10, 2)
REPORTE = UUID("6b1f3c2e-8a4d-4f7b-9c1e-2d5a7b9e0f13")
MUESTRA = 200
#: Entidades reales que la ficha simulada nunca debe nombrar (bancos, aseguradoras, financieras).
LISTA_NEGRA = (
    "bancolombia", "davivienda", "bbva", "banco de bogot", "banco de occidente", "banco popular", "scotiabank",
    "colpatria", "itaú", "sura", "seguros bolívar", "seguros bolivar", "allianz", "mapfre", "previsora",
    "seguros del estado", "mundial de seguros", "liberty", "equidad", "solidaria", "finandina", "sufi",
)


def contexto(**cambios: object) -> ContextoRegistros:
    base: dict[str, object] = {"fecha_referencia": HOY, "ciudad_codigo": "05001", "ciudad_nombre": "Medellín"}
    base.update(cambios)
    return ContextoRegistros(**base)  # type: ignore[arg-type]


def placas(cantidad: int, semilla: int = 7) -> list[str]:
    rng = random.Random(semilla)
    salida = []
    for i in range(cantidad):
        letras = "".join(rng.choice(string.ascii_uppercase) for _ in range(3))
        final = rng.choice(string.ascii_uppercase) if i % 3 == 0 else str(rng.randint(0, 9))
        salida.append(f"{letras}{rng.randint(0, 99):02d}{final}")
    return salida


def crudo(placa: str, ctx: ContextoRegistros, proveedor: RegistrosSimulados) -> dict:
    """Secciones tal como las entrega el proveedor, sin componer ni validar (para medir distribuciones rápido)."""
    respuesta = proveedor.consultar(placa, ctx)
    return {"vehiculo": respuesta.vehiculo.datos, "propietario": respuesta.propietario.datos, "simit": respuesta.simit.datos}


def documento(placa: str, ctx: ContextoRegistros, proveedor: RegistrosSimulados | None = None) -> dict:
    ficha = armar_ficha(
        REPORTE, consultado_en="2026-10-02T19:30:00+00:00", simulado=True, placa=placa,
        registros=(proveedor or RegistrosSimulados()).consultar(placa, ctx),
    )
    return ficha.model_dump(mode="json")


@pytest.fixture(scope="module")
def muestra() -> list[tuple[str, dict]]:
    rng = random.Random(11)
    tipos = (None, "carro", "carro", "carro", "taxi", "bus", "camion", "moto", "otro")
    return [(placa, documento(placa, contexto(tipo_vehiculo=rng.choice(tipos)))) for placa in placas(MUESTRA)]


def test_misma_placa_y_semilla_dan_la_misma_ficha_y_otra_semilla_otra() -> None:
    ctx = contexto(tipo_vehiculo="carro")
    assert documento("QTP123", ctx) == documento("QTP123", ctx)
    assert documento("QTP123", ctx, RegistrosSimulados(1)) != documento("QTP123", ctx, RegistrosSimulados(2))


def test_cada_seccion_tiene_su_propio_generador() -> None:
    proveedor = RegistrosSimulados()
    a = proveedor.consultar("QTP123", contexto())
    b = proveedor.consultar("QTP124", contexto())
    assert a.vehiculo.datos != b.vehiculo.datos and a.simit.datos is not None


def test_toda_la_muestra_cumple_el_esquema_y_declara_simulado(muestra: list[tuple[str, dict]]) -> None:
    for placa, doc in muestra:
        errores = [f"{list(e.absolute_path)}: {e.validator}" for e in VALIDADOR.iter_errors(doc)]
        assert not errores, (placa, errores)
        assert doc["simulado"] is True and {f["modo"] for f in doc["fuentes"]} == {"simulado"}
        assert {f["estado"] for f in doc["fuentes"]} <= {"ok", "sin_resultado"}


def test_placa_de_moto_da_motocicleta_y_c24_solo_en_motos(muestra: list[tuple[str, dict]]) -> None:
    for placa, doc in muestra:
        clase = doc["vehiculo"]["caracteristicas"]["clase"]
        es_moto = placa[-1].isalpha()
        assert (clase == "motocicleta") == es_moto, placa
        codigos = {c["codigo"] for c in doc["simit"]["comparendos"]}
        if not es_moto:
            assert "C.24" not in codigos, placa
        assert codigos <= set(DESCRIPCIONES_INFRACCION)


@pytest.mark.parametrize(
    "tipo,clases,servicio",
    [
        ("taxi", {"automovil"}, "publico"),
        ("bus", {"bus", "buseta"}, "publico"),
        ("camion", {"camion"}, None),
        ("carro", {"automovil", "camioneta", "campero"}, "particular"),
    ],
)
def test_clase_y_servicio_coherentes_con_el_tipo(tipo: str, clases: set[str], servicio: str | None) -> None:
    for placa in [p for p in placas(40, semilla=3) if p[-1].isdigit()]:
        caracteristicas = documento(placa, contexto(tipo_vehiculo=tipo))["vehiculo"]["caracteristicas"]
        assert caracteristicas["clase"] in clases, (tipo, placa)
        if servicio:
            assert caracteristicas["servicio"] == servicio
        if tipo == "taxi":
            assert caracteristicas["color"] == "AMARILLO"


def test_marca_y_color_registrales_mandan_y_luego_lo_observado_confiable() -> None:
    registral = documento("QTP123", contexto(tipo_vehiculo="carro", marca_registral="Toyota", color_registral="Rojo"))
    assert registral["vehiculo"]["caracteristicas"]["marca"] == "TOYOTA"
    assert registral["vehiculo"]["caracteristicas"]["color"] == "ROJO"
    observado = documento(
        "QTP123",
        contexto(tipo_vehiculo="carro", marca_observada="Mazda", marca_observada_confianza=0.8,
                 color_observado="gris", color_observado_confianza=0.9),
    )
    assert observado["vehiculo"]["caracteristicas"]["marca"] == "MAZDA"
    assert observado["vehiculo"]["caracteristicas"]["color"] == "GRIS ESTRELLA"
    dudoso = documento(
        "QTP123", contexto(tipo_vehiculo="carro", marca_observada="Ferrari", marca_observada_confianza=0.3)
    )
    assert dudoso["vehiculo"]["caracteristicas"]["marca"] != "FERRARI"


def test_ficha_registral_persistida_se_respeta() -> None:
    doc = documento(
        "QTP123",
        contexto(runt_snapshot={"clase": "CAMIONETA", "servicio": "PARTICULAR", "soat_vigente": True,
                                "soat_vence": "2027-01-15T00:00:00Z", "rtm_vigente": True, "rtm_vence": "2027-02-01T00:00:00Z"}),
    )
    vehiculo = doc["vehiculo"]
    assert vehiculo["caracteristicas"]["clase"] == "camioneta"
    assert (vehiculo["soat"]["estado"], vehiculo["soat"]["vigente_hasta"]) == ("vigente", "2027-01-15")
    assert (vehiculo["rtm"]["estado"], vehiculo["rtm"]["vigente_hasta"]) == ("vigente", "2027-02-01")


def test_fechas_y_vigencias_coherentes(muestra: list[tuple[str, dict]]) -> None:
    for placa, doc in muestra:
        vehiculo = doc["vehiculo"]
        modelo = vehiculo["caracteristicas"]["modelo"]
        matricula = date.fromisoformat(vehiculo["registro"]["fecha_matricula"])
        assert 2008 <= modelo <= 2026 and modelo - 1 <= matricula.year <= modelo + 1 and matricula <= HOY, placa
        assert vehiculo["identificacion"]["vin"][9] != "0"
        assert date.fromisoformat(doc["propietario"]["propietario_desde"]) >= matricula
        soat = vehiculo["soat"]
        if soat["estado"] == "vigente":
            assert date.fromisoformat(soat["vigente_desde"]) <= HOY <= date.fromisoformat(soat["vigente_hasta"])
        if soat["estado"] == "vencido":
            assert 10 <= (HOY - date.fromisoformat(soat["vigente_hasta"])).days <= 90
        rtm = vehiculo["rtm"]
        if rtm["estado"] == "no_exigible":
            assert date.fromisoformat(rtm["primera_exigible"]) > HOY
        if rtm["estado"] == "vigente":
            assert date.fromisoformat(rtm["vigente_hasta"]) >= HOY
        licencia = doc["licencia"]
        if licencia and licencia["estado"] == "vigente":
            assert all(date.fromisoformat(c["vigente_hasta"]) > HOY for c in licencia["categorias"])
        if licencia and licencia["estado"] == "vencida":
            assert all(date.fromisoformat(c["vigente_hasta"]) < HOY for c in licencia["categorias"])
        simit = doc["simit"]
        pendientes = sum(c["valor"] for c in simit["comparendos"] if c["estado"] in ("pendiente", "acuerdo_pago", "cobro_coactivo"))
        assert simit["total_pendiente"] == pendientes and simit["paz_y_salvo"] == (pendientes == 0)
        assert simit["acuerdos_pago"] == sum(1 for c in simit["comparendos"] if c["estado"] == "acuerdo_pago")
        for comparendo in simit["comparendos"]:
            assert re.fullmatch(r"05001[0-9]{15}", comparendo["numero"])
            assert (HOY - date.fromisoformat(comparendo["fecha"])).days <= 730


def test_propietario_y_licencia_coherentes(muestra: list[tuple[str, dict]]) -> None:
    for placa, doc in muestra:
        propietario, licencia = doc["propietario"], doc["licencia"]
        fuentes = {f["sistema"]: f["estado"] for f in doc["fuentes"]}
        assert re.fullmatch(r"\+57 [0-9]{3} 555 [0-9]{4}", propietario["telefono"])
        assert propietario["correo"] is None or propietario["correo"].endswith(".example")
        if propietario["tipo_persona"] == "juridica":
            numero, dv = propietario["documento"]["numero"].split("-")
            assert propietario["documento"]["tipo"] == "NIT" and digito_verificacion_nit(numero) == int(dv)
            assert licencia is None and fuentes["runt_licencias"] == "sin_resultado"
        else:
            assert licencia["numero"] == propietario["documento"]["numero"] and fuentes["runt_licencias"] == "ok"
            categorias = {c["categoria"] for c in licencia["categorias"]}
            clase = doc["vehiculo"]["caracteristicas"]["clase"]
            if clase == "motocicleta":
                assert "A2" in categorias
            elif doc["vehiculo"]["caracteristicas"]["servicio"] == "publico" and clase == "automovil":
                assert "C1" in categorias


def test_distribuciones_modestas() -> None:
    proveedor = RegistrosSimulados()
    docs = [crudo(placa, contexto(tipo_vehiculo="carro"), proveedor) for placa in placas(600, semilla=5) if placa[-1].isdigit()]
    total = len(docs)
    naturales = sum(1 for doc in docs if doc["propietario"]["tipo_persona"] == "natural") / total
    soat = Counter(doc["vehiculo"]["soat"]["estado"] for doc in docs)
    comparendos = Counter(len(doc["simit"]["comparendos"]) for doc in docs)
    prendas = sum(1 for doc in docs if any(l["tipo"] == "prenda" for l in doc["vehiculo"]["registro"]["limitaciones"])) / total
    blindados = sum(1 for doc in docs if doc["vehiculo"]["registro"]["blindado"]) / total
    assert 0.80 <= naturales <= 0.95
    assert soat["vigente"] / total >= 0.85 and soat["sin_registro"] / total <= 0.06
    assert 0.60 <= comparendos[0] / total <= 0.80 and comparendos[2] / total <= 0.15
    assert 0.08 <= prendas <= 0.22 and blindados <= 0.03


def test_nunca_nombra_entidades_reales(muestra: list[tuple[str, dict]]) -> None:
    for _, doc in muestra:
        vehiculo = doc["vehiculo"]
        textos = [vehiculo["soat"]["aseguradora"] or "", vehiculo["rtm"]["cda"] or ""]
        textos += [l["entidad"] for l in vehiculo["registro"]["limitaciones"]]
        if doc["propietario"]["tipo_persona"] == "juridica":
            textos.append(doc["propietario"]["nombre"])
        for texto in textos:
            assert not any(real in texto.lower() for real in LISTA_NEGRA), texto
            assert "demostración" in texto or texto == ""


def test_descripciones_copiadas_del_catalogo_vigente() -> None:
    sql = MIGRACION.read_text(encoding="utf-8")
    for codigo, descripcion in DESCRIPCIONES_INFRACCION.items():
        assert f"('{codigo}', '{descripcion}'" in sql, codigo


def test_placa_fuera_de_patron_y_configuracion_desconocida() -> None:
    with pytest.raises(ValueError):
        RegistrosSimulados().consultar("AB-123", contexto())
    with pytest.raises(ValueError):
        crear_proveedor_registros("runt_real")
    with pytest.raises(ValueError):
        RegistrosSimulados(-1)
    assert crear_proveedor_registros("simulado", 9).simulado is True
