"""Carga, valida y construye los contratos publicados `neurocnt_*.v1`.

Los JSON Schema de `packages/contracts/schemas` son la única fuente de forma: este módulo no los copia ni
los edita, los resuelve con `referencing.Registry` (sin red) y expone validadores, errores seguros y los
constructores puros que dependen de reglas de dominio (trabajo, caso, cierre y error). No conoce la base de
datos, la red ni los proveedores concretos.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Mapping, Sequence
from functools import cache
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator
from jsonschema.exceptions import ValidationError as ErrorDeEsquema
from referencing import Registry

MAX_ERRORES = 5

#: Los diez contratos publicados; la clave es el sufijo de `neurocnt_<clave>.v1.json`.
CONTRATOS: tuple[str, ...] = (
    "trabajo",
    "solicitud_visual",
    "hechos_visuales",
    "caso_clasificacion",
    "solicitud_consulta_normativa",
    "resultado_consulta_normativa",
    "solicitud_evaluacion_normativa",
    "resultado_normativo",
    "completado",
    "error",
)

#: Logical name of the forward-only v2 evaluation request; the v1 contract stays published beside it.
CONTRATO_SOLICITUD_EVALUACION_V2 = "solicitud_evaluacion_normativa_v2"
#: Logical name of the v3 evaluation request (adds the optional `casos_referencia` section).
CONTRATO_SOLICITUD_EVALUACION_V3 = "solicitud_evaluacion_normativa_v3"
#: Logical name of the aggregated team patterns that `casos_parecidos()` returns (input of v3).
CONTRATO_CASOS_PARECIDOS = "casos_parecidos"
#: Logical name of the published switch of the reference cases (`configuraciones`).
CONTRATO_CASOS_REFERENCIA_CONFIGURACION = "casos_referencia_configuracion"

#: Video perception super-set contract (image facts vocabulary + clip duration + temporal facts).
#: A sibling of the ten image-path v1 contracts: it never rewrites nor replaces them.
CONTRATO_HECHOS_VIDEO = "hechos_video"

#: Published `schema_version` constants of the evaluation request, one per contract generation.
SCHEMA_VERSION_SOLICITUD_EVALUACION_V1 = "neurocnt_solicitud_evaluacion_normativa.v1"
SCHEMA_VERSION_SOLICITUD_EVALUACION_V2 = "neurocnt_solicitud_evaluacion_normativa.v2"
SCHEMA_VERSION_SOLICITUD_EVALUACION_V3 = "neurocnt_solicitud_evaluacion_normativa.v3"

#: Logical contract name -> published file name. Every v1 contract keeps its historical name; the
#: v2 evaluation request and the video super-set are sibling files, never rewrites of v1.
ARCHIVOS: dict[str, str] = {
    **{nombre: f"neurocnt_{nombre}.v1.json" for nombre in CONTRATOS},
    CONTRATO_SOLICITUD_EVALUACION_V2: "neurocnt_solicitud_evaluacion_normativa.v2.json",
    CONTRATO_SOLICITUD_EVALUACION_V3: "neurocnt_solicitud_evaluacion_normativa.v3.json",
    CONTRATO_CASOS_PARECIDOS: "casos_parecidos.v1.json",
    CONTRATO_CASOS_REFERENCIA_CONFIGURACION: "neurocnt_casos_referencia.v1.json",
    CONTRATO_HECHOS_VIDEO: "neurocnt_hechos_video.v1.json",
}

#: Vocabulario cerrado de capacidades (orden estable de la partición).
CLAVES_CAPACIDADES: tuple[str, ...] = (
    "hechos_visuales",
    "casco",
    "estacionamiento",
    "bloqueo_calzada",
    "restriccion_por_placa",
)

#: Motivos cerrados de omisión de una capacidad.
MOTIVOS: tuple[str, ...] = (
    "sin_derivadas_procesables",
    "hecho_ausente",
    "sin_vehiculo",
    "sin_digito_restriccion",
    "sin_contexto",
    "vehiculo_contradictorio",
)

#: Motivo de omisión de las capacidades visuales cuando la percepción contradice al vehículo del caso.
VEHICULO_CONTRADICTORIO = "vehiculo_contradictorio"
#: Capacidades que dependen de los hechos visuales del vehículo objetivo.
_CAPACIDADES_VISUALES: tuple[str, ...] = ("hechos_visuales", "casco", "estacionamiento", "bloqueo_calzada")

#: Versión de la tabla de prerrequisitos por capacidad (Q5).
VERSION_REGLAS = "capacidades.v1"

_ETAPAS_ERROR: frozenset[str] = frozenset(
    {"precondiciones", "extraccion_visual", "consulta_normativa", "evaluacion_normativa", "persistencia"}
)

_PATRON_CODIGO = re.compile(r"^[a-z][a-z0-9_]{0,119}$")
_LARGO_MENSAJE = 240

#: Mensajes cerrados por código: nunca incluyen valores del proveedor ni datos personales.
MENSAJES_SEGUROS: dict[str, str] = {
    "contrato_invalido": "El payload no cumple el contrato publicado de NeuroCNT.",
    "hechos_invalidos": "La extracción visual no es válida; no se produjeron hechos.",
    "consulta_invalida": "El resultado de consulta normativa no es válido; no se entregó al evaluador.",
    "evaluacion_invalida": "El resultado de evaluación normativa no es válido.",
    "capacidades_invalidas": "La partición de capacidades evaluables y omitidas no es válida.",
    "error_nucleo": "Fallo del núcleo de dominio de NeuroCNT.",
}


class ErrorNucleo(Exception):
    """Fallo del núcleo con `codigo` estable y `detalle` seguro (rutas y palabras clave, nunca valores)."""

    CODIGO = "error_nucleo"

    def __init__(self, detalle: Mapping[str, object] | None = None, *, codigo: str | None = None) -> None:
        self.codigo: str = codigo or self.CODIGO
        self.detalle: dict[str, object] = dict(detalle or {})
        super().__init__(self.codigo)

    def __repr__(self) -> str:
        return f"{type(self).__name__}(codigo={self.codigo!r}, detalle={self.detalle!r})"


class ContratoInvalido(ErrorNucleo):
    """El payload no cumple el contrato publicado correspondiente."""

    CODIGO = "contrato_invalido"


class HechosInvalidos(ErrorNucleo):
    """La respuesta visual no puede convertirse en hechos válidos."""

    CODIGO = "hechos_invalidos"


class ConsultaInvalida(ErrorNucleo):
    """El resultado de consulta normativa no es entregable al evaluador."""

    CODIGO = "consulta_invalida"


class EvaluacionInvalida(ErrorNucleo):
    """El resultado de evaluación normativa es inválido o incoherente."""

    CODIGO = "evaluacion_invalida"


class CapacidadesInvalidas(ErrorNucleo):
    """La partición de capacidades no es exhaustiva y disjunta."""

    CODIGO = "capacidades_invalidas"


def ruta_esquemas() -> Path:
    """Ruta absoluta de `packages/contracts/schemas`, sin importar el directorio de trabajo."""
    aqui = Path(__file__).resolve().parent
    candidato = aqui.parents[3] / "packages" / "contracts" / "schemas"
    if candidato.is_dir():
        return candidato
    actual = aqui
    for _ in range(10):
        prueba = actual / "packages" / "contracts" / "schemas"
        if prueba.is_dir():
            return prueba
        padre = actual.parent
        if padre == actual:
            break
        actual = padre
    return candidato


def _archivo(nombre: str) -> Path:
    archivo = ARCHIVOS.get(nombre)
    if archivo is None:
        raise ContratoInvalido(detalle={"contrato": nombre})
    return ruta_esquemas() / archivo


@cache
def cargar_esquema(nombre: str) -> dict[str, Any]:
    """Esquema JSON crudo del contrato `nombre`, tal como está publicado (nunca copiado)."""
    return json.loads(_archivo(nombre).read_text(encoding="utf-8"))


@cache
def _registro() -> tuple[dict[str, dict[str, Any]], Registry]:
    # Un contrato aún no publicado en disco queda fuera del registro: validar contra él falla
    # cerrado con `ContratoInvalido` y el resto de los contratos sigue disponible.
    esquemas = {nombre: cargar_esquema(nombre) for nombre in ARCHIVOS if _archivo(nombre).is_file()}
    registro = Registry().with_contents((esquema["$id"], esquema) for esquema in esquemas.values())
    return esquemas, registro


@cache
def validador(nombre: str) -> Draft202012Validator:
    """Validador Draft 2020-12 del contrato `nombre`; resuelve los `$ref` entre esquemas sin red."""
    esquemas, registro = _registro()
    if nombre not in esquemas:
        raise ContratoInvalido(detalle={"contrato": nombre})
    return Draft202012Validator(esquemas[nombre], registry=registro)


def _ruta_error(error: ErrorDeEsquema) -> str:
    return "$" + "".join(f"/{parte}" for parte in error.absolute_path)


def describir_errores(errores: Sequence[ErrorDeEsquema]) -> tuple[str, ...]:
    """Ruta y palabra clave incumplida de hasta `MAX_ERRORES` errores; nunca el valor rechazado."""
    partes = [f"{_ruta_error(error)}: no cumple '{error.validator}'" for error in errores[:MAX_ERRORES]]
    if len(errores) > MAX_ERRORES:
        partes.append(f"y {len(errores) - MAX_ERRORES} más")
    return tuple(partes)


def validar_contrato(nombre: str, payload: Mapping[str, Any]) -> Mapping[str, Any]:
    """Valida `payload` contra el contrato `nombre`; lanza `ContratoInvalido` con rutas y keywords."""
    errores = sorted(validador(nombre).iter_errors(payload), key=lambda error: (error.json_path, str(error.validator)))
    if errores:
        raise ContratoInvalido(detalle={"contrato": nombre, "errores": describir_errores(errores)})
    return payload


def validar_solicitud_evaluacion(payload: Mapping[str, Any]) -> Mapping[str, Any]:
    """Valida la solicitud de evaluación por su `schema_version` declarado (v1, v2 o v3).

    v1 y v2 siguen leyéndose para las evaluaciones históricas; v3 es la generación vigente. Una
    versión desconocida o ausente se rechaza con código de contrato, sin eco del valor.
    """
    version = payload.get("schema_version") if isinstance(payload, Mapping) else None
    if version == SCHEMA_VERSION_SOLICITUD_EVALUACION_V1:
        return validar_contrato("solicitud_evaluacion_normativa", payload)
    if version == SCHEMA_VERSION_SOLICITUD_EVALUACION_V2:
        return validar_contrato(CONTRATO_SOLICITUD_EVALUACION_V2, payload)
    if version == SCHEMA_VERSION_SOLICITUD_EVALUACION_V3:
        return validar_contrato(CONTRATO_SOLICITUD_EVALUACION_V3, payload)
    raise ContratoInvalido(detalle={"contrato": "solicitud_evaluacion_normativa", "campo": "schema_version"})


def _texto(valor: object) -> str:
    return valor if isinstance(valor, str) else str(valor)


def construir_trabajo(
    *,
    analisis_id: object,
    reporte_id: object,
    pipeline_version: str,
    idempotency_key: str,
) -> dict[str, Any]:
    """Identidad mínima del trabajo; no lo registra ni lo reclama."""
    payload: dict[str, Any] = {
        "schema_version": "neurocnt_trabajo.v1",
        "analisis_id": _texto(analisis_id),
        "reporte_id": _texto(reporte_id),
        "pipeline_version": pipeline_version,
        "idempotency_key": idempotency_key,
    }
    validar_contrato("trabajo", payload)
    return payload


def construir_completado(
    *,
    ejecucion_id: object,
    analisis_id: object,
    clasificaciones_ids: Iterable[object],
    capacidades_omitidas: Iterable[Mapping[str, Any]],
) -> dict[str, Any]:
    """Cierre lógico coherente: `completada` sin omisiones, `completada_con_omisiones` con al menos una."""
    ids = [_texto(x) for x in clasificaciones_ids]
    omitidas = [dict(item) for item in capacidades_omitidas]
    if len(ids) != len(set(ids)):
        raise ContratoInvalido(detalle={"campo": "clasificaciones_ids", "motivo": "duplicados"})
    claves = [str(item.get("capacidad")) for item in omitidas]
    if len(claves) != len(set(claves)):
        raise ContratoInvalido(detalle={"campo": "capacidades_omitidas", "motivo": "duplicados"})
    payload: dict[str, Any] = {
        "schema_version": "neurocnt_completado.v1",
        "ejecucion_id": _texto(ejecucion_id),
        "analisis_id": _texto(analisis_id),
        "estado": "completada_con_omisiones" if omitidas else "completada",
        "clasificaciones_ids": ids,
        "capacidades_omitidas": omitidas,
    }
    validar_contrato("completado", payload)
    return payload


def construir_error(
    *,
    ejecucion_id: object,
    etapa: str,
    codigo: str,
    mensaje_seguro: str,
    reintentable: bool = False,
) -> dict[str, Any]:
    """Error seguro: etapa del enum, código `snake_case`, mensaje cerrado y reintentabilidad explícita."""
    if etapa not in _ETAPAS_ERROR:
        raise ContratoInvalido(detalle={"campo": "etapa"})
    if not isinstance(codigo, str) or not _PATRON_CODIGO.fullmatch(codigo):
        raise ContratoInvalido(detalle={"campo": "codigo"})
    if not isinstance(mensaje_seguro, str) or not 1 <= len(mensaje_seguro) <= _LARGO_MENSAJE:
        raise ContratoInvalido(detalle={"campo": "mensaje_seguro"})
    payload: dict[str, Any] = {
        "schema_version": "neurocnt_error.v1",
        "ejecucion_id": _texto(ejecucion_id),
        "codigo": codigo,
        "reintentable": bool(reintentable),
        "etapa": etapa,
        "mensaje_seguro": mensaje_seguro,
    }
    validar_contrato("error", payload)
    return payload


def diagnostico_seguro(error: ErrorNucleo, *, ejecucion_id: object, etapa: str) -> dict[str, Any]:
    """Convierte un `ErrorNucleo` en `neurocnt_error.v1` con mensaje cerrado por código; nunca reintentable."""
    codigo = getattr(error, "codigo", ErrorNucleo.CODIGO)
    mensaje = MENSAJES_SEGUROS.get(codigo, MENSAJES_SEGUROS[ErrorNucleo.CODIGO])
    return construir_error(
        ejecucion_id=ejecucion_id,
        etapa=etapa,
        codigo=codigo,
        mensaje_seguro=mensaje,
        reintentable=False,
    )


def _capacidad_de(omision: object) -> str:
    if isinstance(omision, Mapping):
        return str(omision.get("capacidad"))
    return str(omision)


def validar_particion_capacidades(
    capacidades_evaluables: Iterable[object],
    capacidades_omitidas: Iterable[object],
) -> None:
    """Exige partición exhaustiva y disjunta del vocabulario cerrado; lanza `CapacidadesInvalidas`."""
    evaluables = [str(c) for c in capacidades_evaluables]
    omitidas = [_capacidad_de(c) for c in capacidades_omitidas]
    errores: list[str] = []
    if len(evaluables) != len(set(evaluables)):
        errores.append("capacidades_evaluables: repetidas")
    if len(omitidas) != len(set(omitidas)):
        errores.append("capacidades_omitidas: repetidas")
    if set(evaluables) & set(omitidas):
        errores.append("capacidad en ambas listas")
    conocidas = set(CLAVES_CAPACIDADES)
    if (set(evaluables) | set(omitidas)) - conocidas:
        errores.append("capacidad desconocida")
    if conocidas - set(evaluables) - set(omitidas):
        errores.append("capacidad ausente de ambas listas")
    if errores:
        raise CapacidadesInvalidas(detalle={"errores": tuple(errores)})


def _existe_hecho(hechos: Sequence[Mapping[str, Any]], clave: str) -> bool:
    return any(hecho.get("clave") == clave for hecho in hechos)


def tipo_visual_contradice(hechos: Sequence[Mapping[str, Any]], vehiculo: Mapping[str, Any] | None) -> bool:
    """`True` si un `vehiculo.tipo` determinado contradice claramente el tipo del vehículo del caso.

    Solo la distinción conservadora moto frente a no moto: un lado `otro`, un tipo ausente o un hecho
    indeterminado nunca cuentan como contradicción, y dos tipos distintos que no son moto tampoco.
    """
    tipo_caso = vehiculo.get("tipo") if isinstance(vehiculo, Mapping) else None
    if not isinstance(tipo_caso, str) or tipo_caso in ("", "otro"):
        return False
    caso_es_moto = tipo_caso == "motocicleta"
    for hecho in hechos:
        valor = hecho.get("valor")
        if (hecho.get("clave") == "vehiculo.tipo" and hecho.get("indeterminado") is False
                and isinstance(valor, str) and valor not in ("", "otro")
                and (valor == "motocicleta") != caso_es_moto):
            return True
    return False


def particionar_capacidades(
    *,
    hechos: Sequence[Mapping[str, Any]],
    contexto: Mapping[str, Any],
    vehiculo: Mapping[str, Any] | None,
    derivadas_procesables: bool,
) -> tuple[tuple[str, ...], tuple[dict[str, str], ...]]:
    """Aplica las reglas `capacidades.v1` (Q5): cada capacidad evaluable u omitida con motivo cerrado.

    Si la percepción ve una moto donde el caso tiene otro vehículo (o al revés), los hechos visuales no
    describen el vehículo objetivo: las capacidades visuales se omiten con `vehiculo_contradictorio`
    y no producen candidatas. El resto de las reglas no cambia.
    """
    evaluables: list[str] = []
    omitidas: list[dict[str, str]] = []
    contradictorio = tipo_visual_contradice(hechos, vehiculo)

    def omitir(capacidad: str, motivo: str) -> None:
        omitidas.append({"capacidad": capacidad, "motivo": motivo})

    for capacidad in CLAVES_CAPACIDADES:
        if contradictorio and capacidad in _CAPACIDADES_VISUALES:
            omitir(capacidad, VEHICULO_CONTRADICTORIO)
        elif capacidad == "hechos_visuales":
            if derivadas_procesables:
                evaluables.append(capacidad)
            else:
                omitir(capacidad, "sin_derivadas_procesables")
        elif capacidad == "casco":
            if _existe_hecho(hechos, "conductor.casco"):
                evaluables.append(capacidad)
            else:
                omitir(capacidad, "hecho_ausente")
        elif capacidad == "estacionamiento":
            if _existe_hecho(hechos, "vehiculo.posicion"):
                evaluables.append(capacidad)
            else:
                omitir(capacidad, "hecho_ausente")
        elif capacidad == "bloqueo_calzada":
            if _existe_hecho(hechos, "calzada.bloqueada"):
                evaluables.append(capacidad)
            else:
                omitir(capacidad, "hecho_ausente")
        elif vehiculo is None:
            omitir(capacidad, "sin_vehiculo")
        elif vehiculo.get("digito_restriccion") is None:
            omitir(capacidad, "sin_digito_restriccion")
        elif not contexto.get("disponible"):
            omitir(capacidad, "sin_contexto")
        else:
            evaluables.append(capacidad)

    return tuple(evaluables), tuple(omitidas)


def componer_caso(
    *,
    ejecucion_id: object,
    hechos: Sequence[Mapping[str, Any]],
    contexto: Mapping[str, Any],
    vehiculo: Mapping[str, Any] | None,
    derivadas_procesables: bool,
) -> dict[str, Any]:
    """Compone el caso canónico a partir de hechos ya identificados; no asigna `hecho_id` ni inventa datos."""
    evaluables, omitidas = particionar_capacidades(
        hechos=hechos,
        contexto=contexto,
        vehiculo=vehiculo,
        derivadas_procesables=derivadas_procesables,
    )
    validar_particion_capacidades(evaluables, omitidas)
    payload: dict[str, Any] = {
        "schema_version": "neurocnt_caso_clasificacion.v1",
        "ejecucion_id": _texto(ejecucion_id),
        "hechos": [dict(hecho) for hecho in hechos],
        "contexto": dict(contexto),
        "vehiculo": dict(vehiculo) if vehiculo is not None else None,
        "capacidades_evaluables": list(evaluables),
        "capacidades_omitidas": [dict(omision) for omision in omitidas],
    }
    validar_contrato("caso_clasificacion", payload)
    return payload


__all__ = [
    "ARCHIVOS",
    "CLAVES_CAPACIDADES",
    "CONTRATO_CASOS_PARECIDOS",
    "CONTRATO_CASOS_REFERENCIA_CONFIGURACION",
    "CONTRATO_HECHOS_VIDEO",
    "CONTRATO_SOLICITUD_EVALUACION_V2",
    "CONTRATO_SOLICITUD_EVALUACION_V3",
    "CONTRATOS",
    "MENSAJES_SEGUROS",
    "MOTIVOS",
    "SCHEMA_VERSION_SOLICITUD_EVALUACION_V1",
    "SCHEMA_VERSION_SOLICITUD_EVALUACION_V2",
    "SCHEMA_VERSION_SOLICITUD_EVALUACION_V3",
    "VEHICULO_CONTRADICTORIO",
    "VERSION_REGLAS",
    "CapacidadesInvalidas",
    "ConsultaInvalida",
    "ContratoInvalido",
    "ErrorNucleo",
    "EvaluacionInvalida",
    "HechosInvalidos",
    "cargar_esquema",
    "componer_caso",
    "construir_completado",
    "construir_error",
    "construir_trabajo",
    "describir_errores",
    "diagnostico_seguro",
    "particionar_capacidades",
    "tipo_visual_contradice",
    "ruta_esquemas",
    "validador",
    "validar_contrato",
    "validar_particion_capacidades",
    "validar_solicitud_evaluacion",
]
