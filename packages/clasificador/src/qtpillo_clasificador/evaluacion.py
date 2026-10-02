"""Evaluación normativa: compone la solicitud con todos los fragmentos entregados y depura candidatas.

Entrega **todos** los hechos y **todos** los fragmentos de cada consulta cerrada, ordenados por `orden`, con
el catálogo habilitado completo recibido; nunca recorta subconjuntos. La respuesta del proveedor se valida y
se depura: una candidata sin fundamento se rechaza y su diagnóstico se conserva.

La solicitud v3 admite además el apartado `casos_referencia`: los antecedentes agregados del equipo que
devuelve `casos_parecidos()` (`casos_parecidos.v1`), entregados como dato no confiable con su procedencia
y nunca como hecho, soporte ni instrucción.
"""

from __future__ import annotations

import copy
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from qtpillo_clasificador.contratos import (
    CONTRATO_CASOS_PARECIDOS,
    CONTRATO_CASOS_REFERENCIA_CONFIGURACION,
    SCHEMA_VERSION_SOLICITUD_EVALUACION_V1,
    SCHEMA_VERSION_SOLICITUD_EVALUACION_V2,
    SCHEMA_VERSION_SOLICITUD_EVALUACION_V3,
    ContratoInvalido,
    EvaluacionInvalida,
    validar_contrato,
    validar_solicitud_evaluacion,
)
from qtpillo_clasificador.instrucciones import valor_con_instruccion
from qtpillo_clasificador.puertos import ProveedorEvaluacion
from qtpillo_clasificador.validacion import ResultadoDepurado, depurar_candidatas

#: Literales fijos del apartado del relato: son datos del contrato, nunca parametrizables.
PROCEDENCIA_RELATO = "ciudadano_reportante"
ESTATUS_RELATO = "alegacion_no_verificada"

#: Literales fijos del apartado de casos de referencia: dicen de dónde viene y qué no es.
PROCEDENCIA_CASOS = "equipo_validacion"
ESTATUS_CASOS = "referencia_no_evidencia"

#: Desenlaces de la composición de casos sin apartado (vocabulario cerrado, sin valores).
CASOS_SUPRIMIDOS = "casos_referencia_suprimidos"
CASOS_SIN_PATRONES = "casos_referencia_sin_patrones"
CASOS_CON_INSTRUCCION = "casos_referencia_con_instruccion"

_SCHEMAS_SOLICITUD = (
    SCHEMA_VERSION_SOLICITUD_EVALUACION_V1,
    SCHEMA_VERSION_SOLICITUD_EVALUACION_V2,
    SCHEMA_VERSION_SOLICITUD_EVALUACION_V3,
)


@dataclass(frozen=True)
class CasosReferencia:
    """Apartado listo para la solicitud v3 (o `None`) con su desenlace y conteos auditables."""

    apartado: dict[str, Any] | None
    motivo: str | None
    patrones: int
    descartados: int


@dataclass(frozen=True)
class ConfiguracionCasosReferencia:
    """Interruptor publicado (`neurocnt_casos_referencia.v1`): si se entregan y cuántos resultados."""

    habilitado: bool
    max_casos: int


def validar_configuracion_casos_referencia(valor: object) -> ConfiguracionCasosReferencia:
    """Valida el valor publicado del interruptor contra su contrato; lanza `ContratoInvalido`."""
    if isinstance(valor, Mapping) and set(valor) == {"value"} and isinstance(valor["value"], Mapping):
        valor = valor["value"]
    if not isinstance(valor, Mapping):
        raise ContratoInvalido(detalle={"contrato": CONTRATO_CASOS_REFERENCIA_CONFIGURACION, "campo": "$"})
    validar_contrato(CONTRATO_CASOS_REFERENCIA_CONFIGURACION, valor)
    return ConfiguracionCasosReferencia(habilitado=bool(valor["habilitado"]), max_casos=int(valor["max_casos"]))


def _payload_casos(crudos: object) -> Mapping[str, Any]:
    """Salida de `casos_parecidos()` como la entrega la base (`jsonb`) o en su envoltura de ejemplo."""
    if isinstance(crudos, Mapping) and set(crudos) == {"value"} and isinstance(crudos["value"], Mapping):
        return crudos["value"]
    if not isinstance(crudos, Mapping):
        raise ContratoInvalido(detalle={"contrato": CONTRATO_CASOS_PARECIDOS, "campo": "$"})
    return crudos


def componer_casos_referencia(crudos: object, *, max_patrones: int) -> CasosReferencia:
    """Antecedentes del equipo para el evaluador v3, validados y recortados; nunca evidencia.

    Valida `casos_parecidos.v1` (sin ids, placas, fechas, textos ni coordenadas por contrato). Una
    respuesta suprimida (sin propuesta o sin k casos) no produce apartado. Cada resultado que trajera
    una instrucción embebida se descarta y se cuenta; los descartados y los que exceden `max_patrones`
    se suman a `otros`, de modo que `casos` sigue siendo la suma de resultados y otros. Sin resultados
    publicables no hay apartado. Lanza `ContratoInvalido` si la forma no cumple el contrato.
    """
    if isinstance(max_patrones, bool) or not isinstance(max_patrones, int) or max_patrones < 0:
        raise ContratoInvalido(detalle={"contrato": "neurocnt_casos_referencia", "campo": "max_casos"})
    payload = dict(_payload_casos(crudos))
    validar_contrato(CONTRATO_CASOS_PARECIDOS, payload)
    if payload["suprimido"]:
        return CasosReferencia(None, CASOS_SUPRIMIDOS, 0, 0)
    if valor_con_instruccion(payload.get("firma")):
        return CasosReferencia(None, CASOS_CON_INSTRUCCION, 0, len(payload["resultados"]))
    seguros: list[dict[str, Any]] = []
    descartados = 0
    otros = int(payload["otros"])
    for resultado in payload["resultados"]:
        if valor_con_instruccion(resultado):
            descartados += 1
            otros += int(resultado["n"])
            continue
        seguros.append(dict(resultado))
    publicados = seguros[:max_patrones]
    otros += sum(int(resultado["n"]) for resultado in seguros[max_patrones:])
    if not publicados:
        motivo = CASOS_CON_INSTRUCCION if descartados else CASOS_SIN_PATRONES
        return CasosReferencia(None, motivo, 0, descartados)
    apartado = {
        "procedencia": PROCEDENCIA_CASOS,
        "estatus": ESTATUS_CASOS,
        "nivel": payload["nivel"],
        "k": payload["k"],
        "casos": payload["casos"],
        "firma": copy.deepcopy(payload["firma"]),
        "resultados": publicados,
        "otros": otros,
    }
    return CasosReferencia(apartado, None, len(publicados), descartados)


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
    schema_version: str = SCHEMA_VERSION_SOLICITUD_EVALUACION_V2,
    casos_referencia: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Snapshot completo de la evaluación: versiones de esta etapa, caso, todos los fragmentos y catálogo.

    Un relato presente solo entra al apartado `relato_ciudadano` si la versión de aviso registrada del
    reporte declara la finalidad y su texto no es blanco; si no, la solicitud sale sin apartado,
    funcionalmente equivalente a la v1 histórica. Nunca resumir, recortar ni usar el texto para construir
    consultas, hechos o referencias.

    `schema_version` lo decide quien conoce la versión del prompt (la identidad del modelo); los casos
    de referencia (`componer_casos_referencia`) solo caben en la v3 y viajan como apartado hermano,
    nunca dentro del caso. Sin casos, la v3 sale sin el apartado.
    """
    if schema_version not in _SCHEMAS_SOLICITUD:
        raise ContratoInvalido(detalle={"contrato": "solicitud_evaluacion_normativa", "campo": "schema_version"})
    if casos_referencia is not None and schema_version != SCHEMA_VERSION_SOLICITUD_EVALUACION_V3:
        raise ContratoInvalido(detalle={"contrato": "solicitud_evaluacion_normativa", "campo": "casos_referencia"})
    consultas_ordenadas: list[dict[str, Any]] = []
    for consulta in consultas:
        copia = dict(consulta)
        copia["resultados"] = sorted(consulta.get("resultados") or [], key=lambda fragmento: fragmento["orden"])
        consultas_ordenadas.append(copia)
    payload: dict[str, Any] = {
        "schema_version": schema_version,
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
        if schema_version == SCHEMA_VERSION_SOLICITUD_EVALUACION_V1:
            raise ContratoInvalido(detalle={"contrato": "solicitud_evaluacion_normativa", "campo": "relato_ciudadano"})
        payload["relato_ciudadano"] = apartado
    if casos_referencia is not None:
        payload["casos_referencia"] = dict(casos_referencia)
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


__all__ = [
    "CASOS_CON_INSTRUCCION",
    "CASOS_SIN_PATRONES",
    "CASOS_SUPRIMIDOS",
    "ESTATUS_CASOS",
    "ESTATUS_RELATO",
    "PROCEDENCIA_CASOS",
    "PROCEDENCIA_RELATO",
    "CasosReferencia",
    "ConfiguracionCasosReferencia",
    "componer_casos_referencia",
    "componer_solicitud_evaluacion",
    "evaluar_normativo",
    "validar_configuracion_casos_referencia",
]
