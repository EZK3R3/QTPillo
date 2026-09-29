"""Evaluación normativa: compone la solicitud con todos los fragmentos entregados y depura candidatas.

Entrega **todos** los hechos y **todos** los fragmentos de cada consulta cerrada, ordenados por `orden`, con
el catálogo habilitado completo recibido; nunca recorta subconjuntos. La respuesta del proveedor se valida y
se depura: una candidata sin fundamento se rechaza y su diagnóstico se conserva.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from qtpillo_clasificador.contratos import (
    SCHEMA_VERSION_SOLICITUD_EVALUACION_V2,
    EvaluacionInvalida,
    validar_solicitud_evaluacion,
)
from qtpillo_clasificador.puertos import ProveedorEvaluacion
from qtpillo_clasificador.validacion import ResultadoDepurado, depurar_candidatas

#: Literales fijos del apartado del relato: son datos del contrato, nunca parametrizables.
PROCEDENCIA_RELATO = "ciudadano_reportante"
ESTATUS_RELATO = "alegacion_no_verificada"


def _relato_ciudadano(
    relato: Mapping[str, Any] | None,
    *,
    aviso_declara_finalidad: bool,
) -> dict[str, Any] | None:
    """Apartado del relato si la puerta está abierta; `None` en cualquier otro caso.

    La puerta exige relato presente, la finalidad declarada por la versión de aviso registrada del
    reporte y texto no blanco. Nunca resume ni recorta: el texto se entrega completo o no se entrega.
    """
    if relato is None or not aviso_declara_finalidad:
        return None
    texto = relato.get("texto")
    if not isinstance(texto, str) or not texto.strip():
        return None
    aviso_version = relato.get("aviso_version")
    if not isinstance(aviso_version, str) or not aviso_version.strip():
        return None
    return {
        "texto": texto,
        "procedencia": PROCEDENCIA_RELATO,
        "estatus": ESTATUS_RELATO,
        "aviso_version": aviso_version,
    }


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
    relato: Mapping[str, Any] | None = None,
    aviso_declara_finalidad: bool = False,
) -> dict[str, Any]:
    """Snapshot completo de la evaluación: versiones de esta etapa, caso, todos los fragmentos y catálogo.

    Un relato presente solo entra al apartado `relato_ciudadano` si la versión de aviso registrada del
    reporte declara la finalidad y su texto no es blanco; si no, la solicitud sale como v2 sin apartado,
    funcionalmente equivalente a la v1 histórica. Nunca resumir, recortar ni usar el texto para construir
    consultas, hechos o referencias.
    """
    consultas_ordenadas: list[dict[str, Any]] = []
    for consulta in consultas:
        copia = dict(consulta)
        copia["resultados"] = sorted(consulta.get("resultados") or [], key=lambda fragmento: fragmento["orden"])
        consultas_ordenadas.append(copia)
    payload: dict[str, Any] = {
        "schema_version": SCHEMA_VERSION_SOLICITUD_EVALUACION_V2,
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
    apartado = _relato_ciudadano(relato, aviso_declara_finalidad=aviso_declara_finalidad)
    if apartado is not None:
        payload["relato_ciudadano"] = apartado
    validar_solicitud_evaluacion(payload)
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


__all__ = ["ESTATUS_RELATO", "PROCEDENCIA_RELATO", "componer_solicitud_evaluacion", "evaluar_normativo"]
