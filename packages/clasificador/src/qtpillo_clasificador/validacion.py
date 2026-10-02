"""Validación semántica de hechos, soportes, capacidades, candidatas y estados de evaluación.

Todo lo que el esquema no puede expresar se comprueba aquí: pertenencia al catálogo entregado, cardinalidad
declarada, evidencias y regiones, insumos por capacidad, candidatas fundamentadas y coherencia de estados.
Los diagnósticos llevan ruta y palabra clave, nunca el valor rechazado ni texto del proveedor.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from qtpillo_clasificador.contratos import (
    CLAVES_CAPACIDADES,
    ContratoInvalido,
    EvaluacionInvalida,
    validar_contrato,
)

#: Motivos internos de rechazo de una candidata (códigos estables, sin valores).
PAR_FUERA_CATALOGO = "par_fuera_del_catalogo_habilitado"
HECHO_NO_ENTREGADO = "hecho_no_entregado"
SIN_HECHO_DETERMINADO = "sin_hecho_determinado"
SOPORTE_NO_ENTREGADO = "soporte_no_entregado"
#: La candidata cita el relato del ciudadano como fundamento: nunca es hecho ni soporte.
CITA_RELATO_NO_PERMITIDA = "cita_al_relato_como_fundamento"
#: La candidata funda su explicación en los casos de referencia del equipo: son antecedentes, no soporte.
CITA_CASOS_NO_PERMITIDA = "cita_a_casos_de_referencia_como_fundamento"

#: Nombre del apartado del relato; su sola mención en el texto de una candidata delata el uso indebido.
_APARTADO_RELATO = "relato_ciudadano"
#: Nombre del apartado de antecedentes del equipo (solicitud v3).
_APARTADO_CASOS = "casos_referencia"
#: Formas con las que una explicación nombra el apartado (guiones bajos leídos como espacios).
_FORMAS_CASOS = ("casos referencia", "casos de referencia")


def _cita_el_relato(candidata: Mapping[str, Any]) -> bool:
    """`True` si el texto de la candidata nombra el apartado del relato como fundamento.

    El contrato de salida no admite referencias estructurales al relato; la única forma de citarlo es
    nombrarlo en la explicación o en una incertidumbre. Se compara solo el token del apartado, sin
    conservar ni devolver el texto.
    """
    textos = [candidata.get("explicacion"), *(candidata.get("incertidumbres") or [])]
    return any(isinstance(texto, str) and _APARTADO_RELATO in texto.lower() for texto in textos)

def _cita_los_casos(candidata: Mapping[str, Any]) -> bool:
    """`True` si la explicación de la candidata nombra los casos de referencia como fundamento.

    La explicación dice qué conducta coincide con qué fuente citada: nombrar ahí el apartado de
    antecedentes es usarlo como soporte. Una constancia en `incertidumbres` (por ejemplo, la de una
    instrucción descartada) no es fundamento y se admite.
    """
    explicacion = candidata.get("explicacion")
    if not isinstance(explicacion, str):
        return False
    normalizada = " ".join(explicacion.lower().replace("_", " ").split())
    return any(forma in normalizada for forma in _FORMAS_CASOS)


_CLAVE_POR_CAPACIDAD: dict[str, str] = {
    "casco": "conductor.casco",
    "estacionamiento": "vehiculo.posicion",
    "bloqueo_calzada": "calzada.bloqueada",
}


@dataclass(frozen=True)
class RechazoCandidata:
    """Candidata descartada: su código y los motivos cerrados de rechazo, sin valores ni explicación."""

    codigo: str
    motivos: tuple[str, ...]


@dataclass(frozen=True)
class ResultadoDepurado:
    """Resultado normativo tras depurar candidatas inválidas, junto con sus rechazos seguros."""

    resultado: Mapping[str, Any]
    rechazos: tuple[RechazoCandidata, ...]


def _tipo_coincide(tipo: str, valor: object) -> bool:
    if tipo == "texto":
        return isinstance(valor, str)
    if tipo == "booleano":
        return isinstance(valor, bool)
    if tipo == "numero":
        return isinstance(valor, (int, float)) and not isinstance(valor, bool)
    return True


def errores_catalogo(hechos: Sequence[Mapping[str, Any]], *, catalogo: Sequence[Mapping[str, Any]]) -> list[str]:
    """Clave, versión, tipo, valores permitidos y coherencia valor↔indeterminado contra el catálogo entregado."""
    indice = {entrada["clave"]: entrada for entrada in catalogo}
    errores: list[str] = []
    for posicion, hecho in enumerate(hechos):
        clave = hecho.get("clave")
        entrada = indice.get(clave)
        if entrada is None:
            errores.append(f"hechos[{posicion}].clave_fuera_del_catalogo")
            continue
        if hecho.get("catalogo_version") != entrada["version"]:
            errores.append(f"hechos[{posicion}].catalogo_version_divergente")
        valor = hecho.get("valor")
        if hecho.get("indeterminado") is True:
            if valor is not None:
                errores.append(f"hechos[{posicion}].indeterminado_con_valor")
            continue
        if valor is None:
            errores.append(f"hechos[{posicion}].determinado_sin_valor")
            continue
        if not _tipo_coincide(entrada["tipo_valor"], valor):
            errores.append(f"hechos[{posicion}].tipo_fuera_del_catalogo")
            continue
        permitidos = entrada.get("valores_permitidos")
        if permitidos is not None and valor not in permitidos:
            errores.append(f"hechos[{posicion}].valor_fuera_del_catalogo")
    return errores


def errores_cardinalidad(hechos: Sequence[Mapping[str, Any]], *, catalogo: Sequence[Mapping[str, Any]]) -> list[str]:
    """Una clave `unico` no puede repetirse en la extracción, aunque cambien valor o soportes (CR-5)."""
    indice = {entrada["clave"]: entrada for entrada in catalogo}
    conteo: dict[str, int] = {}
    for hecho in hechos:
        clave = hecho.get("clave")
        if isinstance(clave, str):
            conteo[clave] = conteo.get(clave, 0) + 1
    errores: list[str] = []
    for clave, total in conteo.items():
        entrada = indice.get(clave)
        if entrada is not None and entrada.get("cardinalidad") == "unico" and total > 1:
            errores.append(f"hechos.clave[{clave}].cardinalidad_unica_repetida")
    return errores


def _ids_evidencias(evidencias: Iterable[object]) -> set[str]:
    ids: set[str] = set()
    for evidencia in evidencias:
        if isinstance(evidencia, Mapping):
            ids.add(str(evidencia.get("evidencia_id")))
        else:
            ids.add(str(evidencia))
    return ids


def errores_soportes(hechos: Sequence[Mapping[str, Any]], *, evidencias: Iterable[object]) -> list[str]:
    """Cada soporte cita una evidencia entregada; la caja tiene área positiva y no excede los bordes."""
    entregadas = _ids_evidencias(evidencias)
    errores: list[str] = []
    for posicion, hecho in enumerate(hechos):
        for indice_soporte, soporte in enumerate(hecho.get("soportes") or []):
            ruta = f"hechos[{posicion}].soportes[{indice_soporte}]"
            if str(soporte.get("evidencia_id")) not in entregadas:
                errores.append(f"{ruta}.evidencia_ajena")
            caja = soporte.get("bbox") or []
            if len(caja) == 4:
                x, y, ancho, alto = caja
                if ancho <= 0 or alto <= 0:
                    errores.append(f"{ruta}.bbox_sin_area")
                elif x + ancho > 1 or y + alto > 1:
                    errores.append(f"{ruta}.bbox_fuera_de_bordes")
    return errores


def errores_soporte_por_evidencia(hechos: Sequence[Mapping[str, Any]]) -> list[str]:
    """Un hecho visual lleva a lo sumo un soporte por evidencia (CR-5).

    El soporte es la región de una imagen que respalda el hecho: si el hecho abarca varias zonas de
    la misma imagen, el proveedor entrega una sola caja que las contiene. Dos soportes del mismo
    hecho sobre la misma evidencia no tienen representación canónica (`hechos_evidencias` se
    identifica por hecho y evidencia), así que la extracción se rechaza aquí, antes de persistir.
    """
    errores: list[str] = []
    for posicion, hecho in enumerate(hechos):
        vistas: set[str] = set()
        for indice_soporte, soporte in enumerate(hecho.get("soportes") or []):
            evidencia = str(soporte.get("evidencia_id")).lower()
            if evidencia in vistas:
                errores.append(f"hechos[{posicion}].soportes[{indice_soporte}].evidencia_repetida")
            vistas.add(evidencia)
    return errores


def insumos_por_capacidad(
    caso: Mapping[str, Any],
    hechos_entregados: Sequence[Mapping[str, Any]],
    consultas_entregadas: Sequence[Mapping[str, Any]],
) -> dict[str, bool]:
    """Suficiencia de insumos por capacidad evaluable (Decisión 7): hecho determinado y fragmento cuando aplica."""
    fragmento_disponible = any(consulta.get("resultados") for consulta in consultas_entregadas)
    contexto = caso.get("contexto") or {}
    vehiculo = caso.get("vehiculo")
    insumos: dict[str, bool] = {}
    for capacidad in CLAVES_CAPACIDADES:
        if capacidad == "hechos_visuales":
            insumos[capacidad] = any(not hecho.get("indeterminado") for hecho in hechos_entregados)
        elif capacidad in _CLAVE_POR_CAPACIDAD:
            clave = _CLAVE_POR_CAPACIDAD[capacidad]
            determinado = any(hecho.get("clave") == clave and not hecho.get("indeterminado") for hecho in hechos_entregados)
            insumos[capacidad] = bool(fragmento_disponible and determinado)
        else:  # restriccion_por_placa
            con_digito = vehiculo is not None and vehiculo.get("digito_restriccion") is not None
            insumos[capacidad] = bool(fragmento_disponible and con_digito and contexto.get("disponible"))
    return insumos


def _capacidad_de(omision: object) -> str:
    if isinstance(omision, Mapping):
        return str(omision.get("capacidad"))
    return str(omision)


def resueltas_todas(
    caso: Mapping[str, Any],
    *,
    hechos_entregados: Sequence[Mapping[str, Any]],
    consultas_entregadas: Sequence[Mapping[str, Any]],
    omisiones: Sequence[object] = (),
) -> bool:
    """`caso.capacidades_evaluables ≠ ∅` y toda capacidad evaluable tiene insumo y no fue omitida (Decisión 7)."""
    evaluables = list(caso.get("capacidades_evaluables") or [])
    if not evaluables:
        return False
    insumos = insumos_por_capacidad(caso, hechos_entregados, consultas_entregadas)
    omitidas = {_capacidad_de(omision) for omision in omisiones}
    return all(insumos.get(capacidad, False) and capacidad not in omitidas for capacidad in evaluables)


def insuficiencia_relevante(
    caso: Mapping[str, Any],
    *,
    hechos_entregados: Sequence[Mapping[str, Any]],
    consultas_entregadas: Sequence[Mapping[str, Any]],
    omisiones: Sequence[object] = (),
) -> bool:
    """Sin capacidades evaluables, o alguna evaluable sin insumo o omitida por el resultado (Decisión 7)."""
    evaluables = list(caso.get("capacidades_evaluables") or [])
    if not evaluables:
        return True
    insumos = insumos_por_capacidad(caso, hechos_entregados, consultas_entregadas)
    omitidas = {_capacidad_de(omision) for omision in omisiones}
    return any((not insumos.get(capacidad, False)) or (capacidad in omitidas) for capacidad in evaluables)


def errores_coherencia_estado(
    resultado: Mapping[str, Any],
    *,
    caso: Mapping[str, Any],
    hechos_entregados: Sequence[Mapping[str, Any]],
    consultas_entregadas: Sequence[Mapping[str, Any]],
) -> list[str]:
    """Coherencia completa del estado declarado con insumos, omisiones y candidatas (CR-4)."""
    estado = resultado.get("estado")
    candidatas = list(resultado.get("candidatas") or [])
    omisiones = list(resultado.get("omisiones") or [])
    resueltas = resueltas_todas(
        caso, hechos_entregados=hechos_entregados, consultas_entregadas=consultas_entregadas, omisiones=omisiones
    )
    insuficiente = insuficiencia_relevante(
        caso, hechos_entregados=hechos_entregados, consultas_entregadas=consultas_entregadas, omisiones=omisiones
    )
    errores: list[str] = []
    if estado == "con_candidatas":
        if not candidatas:
            errores.append("con_candidatas_sin_candidatas")
    elif estado == "sin_coincidencias":
        if candidatas:
            errores.append("sin_coincidencias_con_candidatas")
        if not resueltas:
            errores.append("sin_coincidencias_con_insumos_insuficientes")
    elif estado == "datos_insuficientes":
        if candidatas:
            errores.append("datos_insuficientes_con_candidatas")
        if not insuficiente:
            errores.append("datos_insuficientes_sin_insuficiencia_relevante")
    elif estado == "fallida":
        if candidatas:
            errores.append("fallida_con_candidatas")
    return errores


def errores_candidatas(
    candidata: Mapping[str, Any],
    *,
    caso: Mapping[str, Any],
    consultas_entregadas: Sequence[Mapping[str, Any]],
    catalogo_habilitado: Sequence[Mapping[str, Any]],
) -> list[str]:
    """Catálogo habilitado, hechos y soportes entregados y soporte mínimo (≥1 hecho determinado) (CR-4, Q1, Q3)."""
    habilitados = {(entrada["codigo"], entrada.get("literal")) for entrada in catalogo_habilitado}
    indice_hechos = {hecho["hecho_id"]: hecho for hecho in caso.get("hechos") or []}
    soportes_entregados = {
        (consulta["consulta_id"], resultado["orden"])
        for consulta in consultas_entregadas
        for resultado in consulta.get("resultados") or []
    }
    motivos: list[str] = []
    if (candidata.get("codigo"), candidata.get("literal")) not in habilitados:
        motivos.append(PAR_FUERA_CATALOGO)
    ids_citados = list(candidata.get("hechos_ids") or [])
    if any(hecho_id not in indice_hechos for hecho_id in ids_citados):
        motivos.append(HECHO_NO_ENTREGADO)
    elif not any(not indice_hechos[hecho_id].get("indeterminado") for hecho_id in ids_citados):
        motivos.append(SIN_HECHO_DETERMINADO)
    for soporte in candidata.get("soportes_normativos") or []:
        if (soporte.get("consulta_id"), soporte.get("resultado_orden")) not in soportes_entregados:
            motivos.append(SOPORTE_NO_ENTREGADO)
            break
    return motivos


def depurar_candidatas(solicitud: Mapping[str, Any], resultado: Mapping[str, Any]) -> ResultadoDepurado:
    """Rechaza candidatas sin fundamento, conserva las válidas y verifica la coherencia final del estado."""
    try:
        validar_contrato("resultado_normativo", resultado)
    except ContratoInvalido as exc:
        raise EvaluacionInvalida(detalle={"esquema": tuple(exc.detalle.get("errores", ()))}) from exc

    caso = solicitud["caso"]
    consultas_entregadas = solicitud.get("consultas") or []
    catalogo_habilitado = solicitud.get("catalogo_habilitado") or []
    con_relato = isinstance(solicitud.get("relato_ciudadano"), Mapping)
    con_casos = solicitud.get(_APARTADO_CASOS) is not None

    supervivientes: list[Mapping[str, Any]] = []
    rechazos: list[RechazoCandidata] = []
    for candidata in resultado.get("candidatas") or []:
        motivos = errores_candidatas(
            candidata,
            caso=caso,
            consultas_entregadas=consultas_entregadas,
            catalogo_habilitado=catalogo_habilitado,
        )
        if con_relato and _cita_el_relato(candidata):
            motivos.append(CITA_RELATO_NO_PERMITIDA)
        if con_casos and _cita_los_casos(candidata):
            motivos.append(CITA_CASOS_NO_PERMITIDA)
        if motivos:
            rechazos.append(RechazoCandidata(codigo=str(candidata.get("codigo")), motivos=tuple(motivos)))
        else:
            supervivientes.append(candidata)

    final = dict(resultado)
    final["candidatas"] = supervivientes
    if resultado.get("estado") == "con_candidatas" and not supervivientes:
        final["estado"] = "fallida"

    errores = errores_coherencia_estado(
        final,
        caso=caso,
        hechos_entregados=caso.get("hechos") or [],
        consultas_entregadas=consultas_entregadas,
    )
    if errores:
        raise EvaluacionInvalida(detalle={"errores": tuple(errores)})
    return ResultadoDepurado(resultado=final, rechazos=tuple(rechazos))


__all__ = [
    "CITA_CASOS_NO_PERMITIDA",
    "CITA_RELATO_NO_PERMITIDA",
    "HECHO_NO_ENTREGADO",
    "PAR_FUERA_CATALOGO",
    "SIN_HECHO_DETERMINADO",
    "SOPORTE_NO_ENTREGADO",
    "RechazoCandidata",
    "ResultadoDepurado",
    "depurar_candidatas",
    "errores_candidatas",
    "errores_cardinalidad",
    "errores_catalogo",
    "errores_coherencia_estado",
    "errores_soporte_por_evidencia",
    "errores_soportes",
    "insuficiencia_relevante",
    "insumos_por_capacidad",
    "resueltas_todas",
]
