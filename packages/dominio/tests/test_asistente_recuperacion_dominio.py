"""Conocimiento del asistente: carga validada, audiencias, mapa por superficie y recuperación léxica determinista."""

from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from qtpillo_dominio.asistente.conocimiento import (
    Conocimiento,
    ConocimientoInvalido,
    cargar_conocimiento,
    raiz,
    terminos,
)

RAIZ = Path(__file__).resolve().parents[3]
FIXTURE = Path(__file__).parent / "fixtures" / "conocimiento_minimo.json"
ESQUEMA = RAIZ / "packages/contracts/schemas/asistente_conocimiento.v1.json"


@pytest.fixture(scope="module")
def conocimiento() -> Conocimiento:
    return cargar_conocimiento(FIXTURE)


def datos() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def test_el_fixture_cumple_el_contrato_publicado() -> None:
    Draft202012Validator(json.loads(ESQUEMA.read_text(encoding="utf-8"))).validate(datos())


def test_normalizacion_sin_tildes_ni_palabras_vacias_y_raiz_ligera() -> None:
    assert terminos("¿Cómo REPORTO la infracción del Casco?") == ["report", "infraccion", "casc"]
    assert raiz("reportes") == raiz("reportar") == raiz("reporte") == "report"
    assert raiz("pico") == "pico" and terminos("C.24 y B.03") == ["c.24", "b.03"]


@pytest.mark.parametrize(
    "pregunta,esperada",
    [
        ("¿Cómo reporto una infracción con foto?", "guia.pasos"),
        ("¿En qué estado está mi reporte? ¿Ya lo aprobaron?", "guia.estados"),
        ("Una moto sin casco, ¿qué infracción es?", "infracciones.casco"),
        ("Hubo un accidente con un herido", "seguridad.emergencia"),
        ("¿Tengo pico y placa hoy?", "infracciones.pico-y-placa"),
        ("Quiero verificar el expediente QTP-2026-000123", "verificacion.expediente"),
        ("¿Qué hacen con mis datos personales?", "privacidad.datos"),
    ],
)
def test_la_ficha_mas_afin_es_la_esperada(conocimiento: Conocimiento, pregunta: str, esperada: str) -> None:
    assert conocimiento.buscar(pregunta, "publico", limite=1)[0].ficha.id == esperada


def test_misma_consulta_mismo_orden_y_puntajes(conocimiento: Conocimiento) -> None:
    primera = [(c.ficha.id, c.puntaje) for c in conocimiento.buscar("reporte estado placa", "personal", limite=10)]
    segunda = [(c.ficha.id, c.puntaje) for c in cargar_conocimiento(FIXTURE).buscar("reporte estado placa", "personal", limite=10)]
    assert primera == segunda and len(primera) >= 3
    assert [p for _, p in primera] == sorted((p for _, p in primera), reverse=True)


def test_el_publico_nunca_recupera_fichas_del_personal(conocimiento: Conocimiento) -> None:
    for consulta in ("score banda umbral validación", "bandas del score", "backoffice métricas"):
        assert all(c.ficha.audiencia == "publico" for c in conocimiento.buscar(consulta, "publico", limite=10))
    assert conocimiento.buscar("bandas del score", "personal", limite=1)[0].ficha.id == "personal.bandas"
    assert {f.audiencia for f in conocimiento.fichas_para("publico")} == {"publico"}
    assert len(conocimiento.fichas_para("personal")) == len(conocimiento.fichas)


def test_consulta_sin_afinidad_no_devuelve_nada(conocimiento: Conocimiento) -> None:
    assert conocimiento.buscar("¿Quién ganó el mundial de fútbol?", "publico") == []
    assert conocimiento.buscar("", "publico") == []


def test_rutas_por_audiencia_y_superficie(conocimiento: Conocimiento) -> None:
    publico_portal = {r.ruta for r in conocimiento.rutas_para("publico", "portal")}
    assert "/reportar" in publico_portal and not any(r.startswith("/backoffice") for r in publico_portal)
    assert {r.ruta for r in conocimiento.rutas_para("personal", "portal")} == publico_portal
    personal_todo = {r.ruta for r in conocimiento.rutas_para("personal", "todo")}
    assert {"/backoffice", "/backoffice/metricas", "/reportar"} <= personal_todo
    assert {r.ruta for r in conocimiento.rutas_para("personal", "backoffice")} == personal_todo


def test_ruta_actual_por_prefijo_mas_largo_sin_identificadores(conocimiento: Conocimiento) -> None:
    assert conocimiento.ruta_actual("/mis-reportes/5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b", "publico", "portal").ruta == "/mis-reportes"
    assert conocimiento.ruta_actual("/verificar/QTP-2026-000123", "publico", "portal").ruta == "/verificar"
    assert conocimiento.ruta_actual("/", "publico", "portal").ruta == "/"
    assert conocimiento.ruta_actual("/backoffice/metricas", "publico", "todo") is None
    assert conocimiento.ruta_actual("/backoffice/metricas", "personal", "todo").etiqueta == "Métricas"
    assert conocimiento.ruta_actual("/desconocida", "publico", "portal") is None


@pytest.mark.parametrize(
    "mutar,regla",
    [
        (lambda d: d["fichas"][0].update(enlaces=["/no-existe"]), "enlaces sin ruta"),
        (lambda d: d["fichas"].append(copy.deepcopy(d["fichas"][0])), "ids de ficha repetidos"),
        (lambda d: d["rutas"].append(copy.deepcopy(d["rutas"][0])), "rutas repetidas"),
        (lambda d: d["fichas"][0].update(contenido="x" * 1601), "asistente_conocimiento.v1"),
        (lambda d: d["fichas"][0].update(audiencia="todos"), "asistente_conocimiento.v1"),
        (lambda d: d["rutas"][0].update(ruta="https://example.test"), "asistente_conocimiento.v1"),
        (lambda d: d.update(extra=1), "asistente_conocimiento.v1"),
    ],
)
def test_un_archivo_invalido_falla_al_cargar_sin_repetir_el_contenido(mutar, regla: str) -> None:  # noqa: ANN001
    documento = datos()
    mutar(documento)
    with pytest.raises(ConocimientoInvalido) as exc:
        Conocimiento.desde_datos(documento)
    assert regla in str(exc.value)
    assert "xxxx" not in str(exc.value) and "example.test" not in str(exc.value)
