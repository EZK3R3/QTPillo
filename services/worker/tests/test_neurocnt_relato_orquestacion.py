"""T4 — puerta por aviso en la orquestación: relato solo al evaluador, persistido como v2.

Sin red y sin base: repositorio en memoria (costura productiva con la forma del reporte real). El
reporte se siembra con descripción y versión de aviso, igual que la fila de `reportes` que la
orquestación lee en producción. Además, un guardia de fuente comprueba que ningún otro consumidor
del worker recibe la descripción.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from neurocnt_operacion_dobles import (  # noqa: E402
    _Evaluador,
    _correr,
    _entorno,
    _evaluador_con_candidata,
)

AVISO_NUEVO = "2026-09-v3"
AVISO_VIEJO = "2026-09-v2"
RELATO = "El carro pasó sin casco frente al colegio."
RAIZ_WORKER = Path(__file__).resolve().parents[1] / "src" / "qtpillo_worker"
PERMITIDOS = {
    "orquestacion/neurocnt.py",
    "adaptadores/persistencia/neurocnt.py",
    "adaptadores/inferencia/neurocnt_evaluador.py",
    # Arneses de smoke del propio evaluador: no son consumidores del análisis, sino su comprobación.
    "neurocnt_evaluador_smoke_cli.py",
    # El exportador del dataset solo nombra el campo en su lista de claves prohibidas (nunca lo lee).
    "exportacion_entrenamiento.py",
}


def _entorno_con_relato(texto: str | None, aviso: str | None):
    entorno = _entorno(evaluador=_Evaluador(funcion=_evaluador_con_candidata))
    entorno["repo"].sembrar_relato(texto, aviso)
    return entorno


def _entrada_canonica(entorno) -> dict:
    evaluacion = next(iter(entorno["repo"].evaluaciones.values()))
    return evaluacion["entrada_canonica"]


def test_aviso_nuevo_adjunta_el_apartado_y_lo_persiste_v2() -> None:
    entorno = _entorno_con_relato(RELATO, AVISO_NUEVO)
    resultado = _correr(entorno)
    assert resultado.accion == "completada"
    entrada = _entrada_canonica(entorno)
    assert entrada["schema_version"] == "neurocnt_solicitud_evaluacion_normativa.v2"
    assert entrada["relato_ciudadano"] == {
        "texto": RELATO, "procedencia": "ciudadano_reportante",
        "estatus": "alegacion_no_verificada", "aviso_version": AVISO_NUEVO}
    assert any(evento.get("etapa") == "evaluacion" and evento.get("relato") is True for evento in entorno["eventos"])


@pytest.mark.parametrize("texto,aviso", [(RELATO, AVISO_VIEJO), (None, AVISO_NUEVO), ("   ", AVISO_NUEVO), (RELATO, None)])
def test_puerta_cerrada_evalua_sin_apartado(texto: str | None, aviso: str | None) -> None:
    entorno = _entorno_con_relato(texto, aviso)
    resultado = _correr(entorno)
    assert resultado.accion == "completada"
    entrada = _entrada_canonica(entorno)
    assert "relato_ciudadano" not in entrada
    assert any(evento.get("etapa") == "evaluacion" and evento.get("relato") is False for evento in entorno["eventos"])


def test_ningun_otro_consumidor_del_worker_recibe_la_descripcion() -> None:
    """La descripción y el apartado solo viven en la puerta, la persistencia y el evaluador."""
    import re

    patron = re.compile(r"descripcion_ciudadano|relato_ciudadano")
    infractores: list[str] = []
    for archivo in sorted(RAIZ_WORKER.rglob("*.py")):
        relativo = archivo.relative_to(RAIZ_WORKER).as_posix()
        if relativo in PERMITIDOS:
            continue
        if patron.search(archivo.read_text(encoding="utf-8")):
            infractores.append(relativo)
    assert infractores == []
