"""T3 — caso canónico y partición exhaustiva y disjunta de las cinco capacidades (CR-3, Q5)."""

from __future__ import annotations

import pytest

import dobles_clasificador as d
from qtpillo_clasificador import (
    CLAVES_CAPACIDADES,
    CapacidadesInvalidas,
    VERSION_REGLAS,
    componer_caso,
    particionar_capacidades,
    validar_contrato,
    validar_particion_capacidades,
)

HECHO_CASCO = d.hecho_canonico("conductor.casco", "ausente")
HECHO_POSICION = d.hecho_canonico("vehiculo.posicion", "calzada", hecho_id=d.OTRO)


def _motivos(omitidas: tuple[dict[str, str], ...]) -> dict[str, str]:
    return {omision["capacidad"]: omision["motivo"] for omision in omitidas}


def test_version_de_reglas_publicada() -> None:
    assert VERSION_REGLAS == "capacidades.v1"


def test_particion_cubre_las_cinco_sin_repetir() -> None:
    evaluables, omitidas = particionar_capacidades(
        hechos=[HECHO_CASCO, HECHO_POSICION],
        contexto=d.CONTEXTO_INDISPONIBLE,
        vehiculo=d.VEHICULO_SIN_DIGITO,
        derivadas_procesables=True,
    )
    claves_omitidas = [omision["capacidad"] for omision in omitidas]
    assert set(evaluables) | set(claves_omitidas) == set(CLAVES_CAPACIDADES)
    assert not set(evaluables) & set(claves_omitidas)
    assert len(evaluables) + len(omitidas) == len(CLAVES_CAPACIDADES)
    assert list(evaluables) == [c for c in CLAVES_CAPACIDADES if c in set(evaluables)]


def test_escenario_de_particion_con_datos_parciales() -> None:
    evaluables, omitidas = particionar_capacidades(
        hechos=[HECHO_CASCO, HECHO_POSICION],
        contexto=d.CONTEXTO_INDISPONIBLE,
        vehiculo=d.VEHICULO_SIN_DIGITO,
        derivadas_procesables=True,
    )
    assert set(evaluables) == {"hechos_visuales", "casco", "estacionamiento"}
    assert _motivos(omitidas) == {
        "bloqueo_calzada": "hecho_ausente",
        "restriccion_por_placa": "sin_digito_restriccion",
    }


def test_hecho_indeterminado_cuenta_como_existente() -> None:
    indeterminado = d.hecho_canonico("conductor.casco", None, indeterminado=True)
    evaluables, _ = particionar_capacidades(
        hechos=[indeterminado], contexto=d.CONTEXTO_INDISPONIBLE, vehiculo=None, derivadas_procesables=True
    )
    assert "casco" in evaluables


def test_sin_derivadas_procesables_motiva_hechos_visuales() -> None:
    _, omitidas = particionar_capacidades(
        hechos=[], contexto=d.CONTEXTO_INDISPONIBLE, vehiculo=None, derivadas_procesables=False
    )
    assert _motivos(omitidas)["hechos_visuales"] == "sin_derivadas_procesables"


def test_precedencia_de_motivos_de_restriccion_por_placa() -> None:
    _, sin_vehiculo = particionar_capacidades(
        hechos=[], contexto=d.CONTEXTO_DISPONIBLE, vehiculo=None, derivadas_procesables=False
    )
    assert _motivos(sin_vehiculo)["restriccion_por_placa"] == "sin_vehiculo"

    _, sin_digito = particionar_capacidades(
        hechos=[], contexto=d.CONTEXTO_DISPONIBLE, vehiculo=d.VEHICULO_SIN_DIGITO, derivadas_procesables=False
    )
    assert _motivos(sin_digito)["restriccion_por_placa"] == "sin_digito_restriccion"

    _, sin_contexto = particionar_capacidades(
        hechos=[], contexto=d.CONTEXTO_INDISPONIBLE, vehiculo=d.VEHICULO_CON_DIGITO, derivadas_procesables=False
    )
    assert _motivos(sin_contexto)["restriccion_por_placa"] == "sin_contexto"

    evaluables, omitidas = particionar_capacidades(
        hechos=[], contexto=d.CONTEXTO_DISPONIBLE, vehiculo=d.VEHICULO_CON_DIGITO, derivadas_procesables=False
    )
    assert "restriccion_por_placa" in evaluables
    assert "restriccion_por_placa" not in _motivos(omitidas)


@pytest.mark.parametrize(
    ("evaluables", "omitidas"),
    [
        (["casco", "casco"], []),
        (["casco"], [{"capacidad": "casco", "motivo": "hecho_ausente"}]),
        (["casco"], []),
        ([], [{"capacidad": "inexistente", "motivo": "x"}]),
    ],
)
def test_particion_rota_lanza_capacidades_invalidas(evaluables: list[str], omitidas: list[dict[str, str]]) -> None:
    with pytest.raises(CapacidadesInvalidas):
        validar_particion_capacidades(evaluables, omitidas)


def test_componer_caso_valida_contra_el_schema_y_es_determinista() -> None:
    argumentos = dict(
        ejecucion_id=d.U,
        hechos=[HECHO_CASCO, HECHO_POSICION],
        contexto=d.CONTEXTO_INDISPONIBLE,
        vehiculo=d.VEHICULO_SIN_DIGITO,
        derivadas_procesables=True,
    )
    caso = componer_caso(**argumentos)
    validar_contrato("caso_clasificacion", caso)
    assert caso["capacidades_evaluables"] == ["hechos_visuales", "casco", "estacionamiento"]
    assert componer_caso(**argumentos) == caso


# ---------------------------------------------------------------------------
# Percepción que contradice el vehículo del caso (moto frente a no moto)
# ---------------------------------------------------------------------------
MOTO_VISTA = d.hecho_canonico("vehiculo.tipo", "motocicleta", hecho_id="44444444-4444-4444-8444-444444444444")


def test_moto_vista_sobre_un_carro_omite_las_capacidades_visuales() -> None:
    """El caso dice automóvil (`vehiculos_reporte`) y la percepción vio una moto: los hechos visuales
    describen otro vehículo, así que no alimentan candidatas de casco, estacionamiento ni bloqueo."""
    evaluables, omitidas = particionar_capacidades(
        hechos=[HECHO_CASCO, HECHO_POSICION, MOTO_VISTA],
        contexto=d.CONTEXTO_DISPONIBLE,
        vehiculo=d.VEHICULO_CON_DIGITO,
        derivadas_procesables=True,
    )
    assert evaluables == ("restriccion_por_placa",)
    assert _motivos(omitidas) == {
        capacidad: "vehiculo_contradictorio"
        for capacidad in ("hechos_visuales", "casco", "estacionamiento", "bloqueo_calzada")
    }
    caso = componer_caso(ejecucion_id=d.EJECUCION, hechos=[HECHO_CASCO, HECHO_POSICION, MOTO_VISTA],
                         contexto=d.CONTEXTO_DISPONIBLE, vehiculo=d.VEHICULO_CON_DIGITO,
                         derivadas_procesables=True)
    assert caso["capacidades_evaluables"] == ["restriccion_por_placa"]


def test_carro_visto_sobre_una_moto_tambien_contradice() -> None:
    carro = d.hecho_canonico("vehiculo.tipo", "automovil", hecho_id="44444444-4444-4444-8444-444444444444")
    moto = dict(d.VEHICULO_CON_DIGITO, tipo="motocicleta")
    _, omitidas = particionar_capacidades(
        hechos=[HECHO_CASCO, carro], contexto=d.CONTEXTO_DISPONIBLE, vehiculo=moto,
        derivadas_procesables=True)
    assert _motivos(omitidas)["casco"] == "vehiculo_contradictorio"


@pytest.mark.parametrize(("valor", "indeterminado", "tipo_caso"), [
    ("motocicleta", False, "motocicleta"),   # coinciden
    ("camion", False, "automovil"),          # dos tipos que no son moto: no es contradicción clara
    ("otro", False, "automovil"),            # un lado `otro` nunca contradice
    ("motocicleta", False, "otro"),
    (None, True, "automovil"),               # indeterminado
])
def test_sin_contradiccion_clara_la_particion_no_cambia(valor: object, indeterminado: bool, tipo_caso: str) -> None:
    visto = d.hecho_canonico("vehiculo.tipo", valor, indeterminado=indeterminado,
                             hecho_id="44444444-4444-4444-8444-444444444444")
    vehiculo = dict(d.VEHICULO_CON_DIGITO, tipo=tipo_caso)
    evaluables, omitidas = particionar_capacidades(
        hechos=[HECHO_CASCO, HECHO_POSICION, visto], contexto=d.CONTEXTO_DISPONIBLE, vehiculo=vehiculo,
        derivadas_procesables=True)
    assert "vehiculo_contradictorio" not in _motivos(omitidas).values()
    assert {"hechos_visuales", "casco", "estacionamiento"} <= set(evaluables)


def test_sin_vehiculo_en_el_caso_no_hay_contradiccion() -> None:
    _, omitidas = particionar_capacidades(
        hechos=[HECHO_CASCO, MOTO_VISTA], contexto=d.CONTEXTO_DISPONIBLE, vehiculo=None,
        derivadas_procesables=True)
    assert "vehiculo_contradictorio" not in _motivos(omitidas).values()
