"""Solicitud v3 del evaluador: casos de referencia del equipo como dato no confiable (RE-01).

Sin red ni base. La costura productiva parte de la salida real de `casos_parecidos()`
(`casos_parecidos.v1`, tal como la entrega la base y como la publica el ejemplo del contrato) y
comprueba el apartado exacto que viaja en la solicitud, su contrato y la depuración de candidatas.
"""

from __future__ import annotations

import copy
import json
import re
from pathlib import Path

import pytest

import dobles_clasificador as d
from qtpillo_clasificador import (
    CASOS_SIN_PATRONES,
    CASOS_SUPRIMIDOS,
    CITA_CASOS_NO_PERMITIDA,
    ESTATUS_CASOS,
    PROCEDENCIA_CASOS,
    SCHEMA_VERSION_SOLICITUD_EVALUACION_V2,
    SCHEMA_VERSION_SOLICITUD_EVALUACION_V3,
    ContratoInvalido,
    componer_casos_referencia,
    componer_solicitud_evaluacion,
    depurar_candidatas,
    validar_configuracion_casos_referencia,
    validar_contrato,
    validar_solicitud_evaluacion,
)

EJEMPLOS = Path(__file__).resolve().parents[3] / "packages" / "contracts" / "examples"
HECHO_CASCO = d.hecho_canonico("conductor.casco", "ausente")
CATALOGO = [{"codigo": "C24", "literal": None}]
_UUID = re.compile(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")


def ejemplo(nombre: str) -> dict:
    return json.loads((EJEMPLOS / nombre).read_text(encoding="utf-8"))["value"]


def casos_parecidos(**cambios) -> dict:
    """Salida no suprimida de `casos_parecidos()` (la del ejemplo publicado), con cambios."""
    payload = copy.deepcopy(ejemplo("casos_parecidos.v1.valido.json"))
    payload.update(cambios)
    return payload


def suprimida(motivo: str = "casos_insuficientes") -> dict:
    return {
        "version": 1, "origen": "real", "k": 5, "suprimido": True, "motivo_supresion": motivo,
        "nivel": None, "firma": None, "casos": None, "resultados": [], "otros": 0,
        "generado_en": "2026-10-01T14:05:00Z",
    }


def solicitud(*, casos=None, schema_version=SCHEMA_VERSION_SOLICITUD_EVALUACION_V3, relato=None) -> dict:
    return componer_solicitud_evaluacion(
        evaluacion_id=d.U, modelo_id=d.OTRO, prompt_version="neurocnt-evaluacion.v3",
        catalogo_version=1, confianza_version="confianza-informativa.v1",
        caso=d.caso([HECHO_CASCO], capacidades_evaluables=["casco"]),
        consultas=[d.consulta()], catalogo_habilitado=CATALOGO,
        relato=relato, aviso_declara_finalidad=relato is not None,
        schema_version=schema_version, casos_referencia=casos,
    )


# ---------------------------------------------------------------------------
# Composición del apartado desde casos_parecidos.v1
# ---------------------------------------------------------------------------


def test_varios_patrones_producen_el_apartado_exacto() -> None:
    compuesto = componer_casos_referencia(casos_parecidos(), max_patrones=3)
    origen = casos_parecidos()
    assert compuesto.motivo is None and compuesto.patrones == 2 and compuesto.descartados == 0
    assert compuesto.apartado == {
        "procedencia": PROCEDENCIA_CASOS, "estatus": ESTATUS_CASOS,
        "nivel": origen["nivel"], "k": origen["k"], "casos": origen["casos"],
        "firma": origen["firma"], "resultados": origen["resultados"], "otros": origen["otros"],
    }
    # Sin ids, fechas, origen ni texto libre: solo la firma agregada y los conteos.
    serializado = json.dumps(compuesto.apartado)
    assert not _UUID.search(serializado)
    assert "generado_en" not in compuesto.apartado and "origen" not in compuesto.apartado


def test_un_patron() -> None:
    uno = casos_parecidos(casos=17, otros=0, resultados=[casos_parecidos()["resultados"][0]])
    compuesto = componer_casos_referencia(uno, max_patrones=3)
    assert compuesto.patrones == 1
    assert compuesto.apartado["resultados"] == [uno["resultados"][0]]


def test_cero_patrones_no_hay_apartado() -> None:
    # Todos los grupos por debajo de k: la base los suma en `otros` y no publica resultados.
    sin = casos_parecidos(resultados=[], otros=23)
    compuesto = componer_casos_referencia(sin, max_patrones=3)
    assert compuesto.apartado is None and compuesto.motivo == CASOS_SIN_PATRONES


@pytest.mark.parametrize("motivo", ["sin_propuesta", "casos_insuficientes"])
def test_suprimida_no_hay_apartado(motivo: str) -> None:
    compuesto = componer_casos_referencia(suprimida(motivo), max_patrones=3)
    assert compuesto.apartado is None and compuesto.motivo == CASOS_SUPRIMIDOS


def test_recorte_a_max_casos_conserva_la_suma() -> None:
    compuesto = componer_casos_referencia(casos_parecidos(), max_patrones=1)
    apartado = compuesto.apartado
    assert len(apartado["resultados"]) == 1
    assert apartado["casos"] == sum(r["n"] for r in apartado["resultados"]) + apartado["otros"]


def test_envoltura_del_ejemplo_y_jsonb_de_la_base_son_equivalentes() -> None:
    envuelto = {"value": casos_parecidos()}
    assert componer_casos_referencia(envuelto, max_patrones=3) == componer_casos_referencia(
        casos_parecidos(), max_patrones=3)


@pytest.mark.parametrize("cambio", [
    {"reporte_id": d.U},
    {"firma": {**ejemplo("casos_parecidos.v1.valido.json")["firma"], "placa": "ABC123"}},
    {"resultados": [{"accion": "aprobar", "codigo": "C.24", "literal": "e", "categoria_motivo": None, "n": 3}]},
    {"casos": "veintitres"},
])
def test_forma_invalida_se_rechaza(cambio: dict) -> None:
    with pytest.raises(ContratoInvalido):
        componer_casos_referencia(casos_parecidos(**cambio), max_patrones=3)


@pytest.mark.parametrize("maximo", [-1, True, "3", None])
def test_max_casos_invalido_se_rechaza(maximo) -> None:
    with pytest.raises(ContratoInvalido):
        componer_casos_referencia(casos_parecidos(), max_patrones=maximo)


@pytest.mark.parametrize("nivel,firma", [
    (2, {"codigo": "C.24", "literal": "e", "fuente": None, "tipo_vehiculo": "moto", "hechos": []}),
    (3, {"codigo": "C.24", "literal": None, "fuente": None, "tipo_vehiculo": None, "hechos": []}),
])
def test_niveles_dos_y_tres(nivel: int, firma: dict) -> None:
    compuesto = componer_casos_referencia(casos_parecidos(nivel=nivel, firma=firma), max_patrones=3)
    assert compuesto.apartado["nivel"] == nivel and compuesto.apartado["firma"] == firma


# ---------------------------------------------------------------------------
# Solicitud v3
# ---------------------------------------------------------------------------


def test_v3_con_casos_valida_y_los_entrega_como_apartado_hermano() -> None:
    apartado = componer_casos_referencia(casos_parecidos(), max_patrones=3).apartado
    manifiesto = solicitud(casos=apartado)
    assert manifiesto["schema_version"] == SCHEMA_VERSION_SOLICITUD_EVALUACION_V3
    assert manifiesto["casos_referencia"] == apartado
    assert "casos_referencia" not in manifiesto["caso"]
    validar_solicitud_evaluacion(manifiesto)


def test_v3_sin_casos_sale_sin_apartado() -> None:
    manifiesto = solicitud()
    assert manifiesto["schema_version"] == SCHEMA_VERSION_SOLICITUD_EVALUACION_V3
    assert "casos_referencia" not in manifiesto
    validar_solicitud_evaluacion(manifiesto)


def test_v3_con_relato_y_casos() -> None:
    apartado = componer_casos_referencia(casos_parecidos(), max_patrones=3).apartado
    manifiesto = solicitud(casos=apartado, relato={"texto": "Pasó sin casco.", "aviso_version": "2026-09-v3"})
    assert manifiesto["relato_ciudadano"]["texto"] == "Pasó sin casco."
    assert manifiesto["casos_referencia"]["procedencia"] == PROCEDENCIA_CASOS
    validar_solicitud_evaluacion(manifiesto)


def test_casos_solo_caben_en_la_v3() -> None:
    apartado = componer_casos_referencia(casos_parecidos(), max_patrones=3).apartado
    with pytest.raises(ContratoInvalido):
        solicitud(casos=apartado, schema_version=SCHEMA_VERSION_SOLICITUD_EVALUACION_V2)


def test_version_desconocida_se_rechaza() -> None:
    with pytest.raises(ContratoInvalido):
        solicitud(schema_version="neurocnt_solicitud_evaluacion_normativa.v9")


def test_por_defecto_sigue_siendo_v2() -> None:
    manifiesto = componer_solicitud_evaluacion(
        evaluacion_id=d.U, modelo_id=d.OTRO, prompt_version="neurocnt-evaluacion.v2",
        catalogo_version=1, confianza_version="confianza-informativa.v1",
        caso=d.caso([HECHO_CASCO], capacidades_evaluables=["casco"]),
        consultas=[d.consulta()], catalogo_habilitado=CATALOGO,
    )
    assert manifiesto["schema_version"] == SCHEMA_VERSION_SOLICITUD_EVALUACION_V2


# ---------------------------------------------------------------------------
# Interruptor publicado
# ---------------------------------------------------------------------------


def test_configuracion_valida_del_ejemplo() -> None:
    configuracion = validar_configuracion_casos_referencia(ejemplo("neurocnt_casos_referencia.v1.valido.json"))
    assert (configuracion.habilitado, configuracion.max_casos) == (True, 3)


@pytest.mark.parametrize("valor", [
    ejemplo("neurocnt_casos_referencia.v1.invalido.json"),
    {"schema_version": "neurocnt_casos_referencia.v1", "habilitado": True},
    {"schema_version": "neurocnt_casos_referencia.v1", "habilitado": True, "max_casos": 11},
    {"schema_version": "neurocnt_casos_referencia.v2", "habilitado": False, "max_casos": 3},
    None, "habilitado",
])
def test_configuracion_invalida(valor) -> None:
    with pytest.raises(ContratoInvalido):
        validar_configuracion_casos_referencia(valor)


# ---------------------------------------------------------------------------
# Depuración: los casos nunca fundamentan
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("explicacion", [
    "Los casos_referencia del equipo confirman C24.",
    "Según los casos de referencia, el equipo aprobó C24.",
    "Los CASOS DE  REFERENCIA respaldan la propuesta.",
])
def test_candidata_que_funda_en_los_casos_se_rechaza(explicacion: str) -> None:
    manifiesto = solicitud(casos=componer_casos_referencia(casos_parecidos(), max_patrones=3).apartado)
    valida = d.candidato()
    infractora = d.candidato(explicacion=explicacion)
    depurado = depurar_candidatas(manifiesto, d.resultado_normativo(candidatas=[valida, infractora]))
    assert [c["explicacion"] for c in depurado.resultado["candidatas"]] == [valida["explicacion"]]
    assert [r.motivos for r in depurado.rechazos] == [(CITA_CASOS_NO_PERMITIDA,)]
    validar_contrato("resultado_normativo", depurado.resultado)


def test_constancia_en_incertidumbres_no_es_fundamento() -> None:
    manifiesto = solicitud(casos=componer_casos_referencia(casos_parecidos(), max_patrones=3).apartado)
    candidata = d.candidato(incertidumbres=["casos_referencia con antecedente descartado"])
    depurado = depurar_candidatas(manifiesto, d.resultado_normativo(candidatas=[candidata]))
    assert len(depurado.resultado["candidatas"]) == 1


def test_sin_casos_no_se_aplica_la_regla() -> None:
    manifiesto = solicitud()
    candidata = d.candidato(explicacion="Los casos_referencia confirman C24.")
    depurado = depurar_candidatas(manifiesto, d.resultado_normativo(candidatas=[candidata]))
    assert len(depurado.resultado["candidatas"]) == 1


def test_candidatas_solo_del_catalogo_aunque_los_casos_citen_otro_codigo() -> None:
    otros = casos_parecidos(resultados=[
        {"accion": "aprobar", "codigo": "C.14", "literal": None, "categoria_motivo": None, "n": 18},
    ], otros=5)
    manifiesto = solicitud(casos=componer_casos_referencia(otros, max_patrones=3).apartado)
    fuera = d.candidato(codigo="C.14")
    depurado = depurar_candidatas(manifiesto, d.resultado_normativo(candidatas=[d.candidato(), fuera]))
    assert [c["codigo"] for c in depurado.resultado["candidatas"]] == ["C24"]
