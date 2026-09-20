"""Evaluación normativa: compone la solicitud con todos los fragmentos entregados y depura candidatas.

Entrega **todos** los hechos y **todos** los fragmentos de cada consulta cerrada, ordenados por `orden`, con
el catálogo habilitado completo recibido; nunca recorta subconjuntos. La respuesta del proveedor se valida y
se depura: una candidata sin fundamento se rechaza y su diagnóstico se conserva.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from qtpillo_clasificador.contratos import EvaluacionInvalida, validar_contrato
from qtpillo_clasificador.puertos import ProveedorEvaluacion
from qtpillo_clasificador.validacion import ResultadoDepurado, depurar_candidatas


def componer_solicitud_evaluacion(
    *,
    evaluacion_id: object,
    modelo_id: object,
    prompt_version: str,
    catalogo_version: int,
    confianza_version: str,
    caso: Mapping[str, Any],
    consultas: Iterable[Mapping[str, Any]],
    catalogo_habilitado: Iterable[Mapping[str, Any]],
) -> dict[str, Any]:
    """Snapshot completo de la evaluación: versiones de esta etapa, caso, todos los fragmentos y catálogo."""
    consultas_ordenadas: list[dict[str, Any]] = []
    for consulta in consultas:
        copia = dict(consulta)
        copia["resultados"] = sorted(consulta.get("resultados") or [], key=lambda fragmento: fragmento["orden"])
        consultas_ordenadas.append(copia)
    payload: dict[str, Any] = {
        "schema_version": "neurocnt_solicitud_evaluacion_normativa.v1",
        "evaluacion_id": evaluacion_id if isinstance(evaluacion_id, str) else str(evaluacion_id),
        "modelo_id": modelo_id if isinstance(modelo_id, str) else str(modelo_id),
        "prompt_version": prompt_version,
        "schema_salida": "neurocnt_resultado_normativo.v1",
        "catalogo_version": catalogo_version,
        "confianza_version": confianza_version,
        "caso": dict(caso),
        "consultas": consultas_ordenadas,
        "catalogo_habilitado": [dict(entrada) for entrada in catalogo_habilitado],
    }
    validar_contrato("solicitud_evaluacion_normativa", payload)
    return payload


def evaluar_normativo(
    solicitud: Mapping[str, Any],
    *,
    proveedor: ProveedorEvaluacion,
) -> ResultadoDepurado:
    """Invoca al proveedor y depura su respuesta: rechaza candidatas inválidas y verifica el estado final."""
    crudo = proveedor.evaluar(solicitud)
    if not isinstance(crudo, Mapping):
        raise EvaluacionInvalida(detalle={"errores": ("respuesta_no_mapeable",)})
    return depurar_candidatas(solicitud, dict(crudo))


__all__ = ["componer_solicitud_evaluacion", "evaluar_normativo"]
