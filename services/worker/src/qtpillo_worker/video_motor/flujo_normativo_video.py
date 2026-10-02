"""Flujo normativo de video: hechos temporales persistidos → candidatas sustentadas (T4).

Tras persistir hechos válidos, el motor consulta el catálogo habilitado (solo `verificado AND
aplica` de los 10 códigos) y las fuentes vigentes, compone un snapshot textual y lo entrega a un
**segundo LLM evaluador** (misma frontera que imagen, prompt de video, temperatura 0). El evaluador
propone candidatas que citan `hecho_id` del mismo reporte y fragmentos entregados; el motor valida
las referencias, deduplica por episodio y **abstiene por candidata** (una candidata sin soporte se
omite con motivo, las independientes con soporte se conservan).

Reglas (D5/D6/D7/D8):

- El VLM no propone: el motor sí, pero solo desde el catálogo habilitado y con soporte normativo.
- Nunca se presenta una propuesta como sanción: la explicación con lenguaje sancionatorio omite la
  candidata (`explicacion_sancionatoria`).
- D.09 sin audio: un hecho `emergencia.*` indeterminado no sustenta candidata (`emergencia_sin_audio`).
- Salida inválida del evaluador → `no_concluido` observable, cero propuestas parciales.
- Catálogo o fuentes no disponibles → abstención total `datos_insuficientes`, cero propuestas.
- Un fallo normativo NO revierte los hechos ni marca el clip fallido (tristate de hechos intacto).
- Sin PII: el snapshot solo lleva hechos observacionales, ids, tiempos y fragmentos del catálogo.
"""

from __future__ import annotations

import hashlib
import logging
import re
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any
from uuid import NAMESPACE_URL, uuid4, uuid5

from qtpillo_clasificador.contratos import ContratoInvalido, validar_contrato

from .persistencia_rpc import CODIGOS_VIDEO

_log = logging.getLogger("video_motor")

PROMPT_VERSION_EVALUACION_VIDEO = "neurocnt-evaluacion-video.v1"
SCHEMA_SOLICITUD_EVALUACION_VIDEO = "neurocnt_evaluacion_video.v1"
SCHEMA_SALIDA_EVALUACION_VIDEO = "neurocnt_resultado_normativo.v1"
CATALOGO_VERSION_VIDEO = 1
CONFIANZA_VERSION_VIDEO = "confianza-informativa.v1"

_UUID_RE = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
#: Lenguaje sancionatorio que NUNCA debe presentarse como propuesta (D8).
_PATRONES_SANCION = re.compile(
    r"\b(?:multa|comparendo|sanci[oó]n|sancionar|culpab(?:le|ilidad)|infracci[oó]n\s+confirmada)\b",
    re.IGNORECASE,
)

PROMPT_EVALUACION_VIDEO = """Evalúa únicamente la entrada preparada que recibís: hechos temporales
de video con su `hecho_id`, tiempos y fotogramas; contexto; vehículo (si aparece); fragmentos de
consultas cerradas y catálogo habilitado completo.
Usa exclusivamente los códigos y literales del catálogo habilitado entregado; nunca propongas un
código o literal fuera de esa lista. Cada candidata cita al menos un `hecho_id` entregado y al menos
un fragmento entregado por su `consulta_id` y `resultado_orden` exactos. No inventes hechos,
fragmentos, fuentes ni datos: lo que no está entregado no se cita.
Describí la conducta observable y su relación con la fuente citada; NO dictamines sanción, multa,
comparendo, culpabilidad ni infracción confirmada: sos un proponente para revisión humana, no una
autoridad. La explicación tiene 1 o 2 frases, sin razonamiento interno, sin placa completa ni datos
personales. Declarás el estado (con_candidatas, sin_coincidencias, datos_insuficientes o fallida)
coherente con los insumos; una insuficiencia real se declara, nunca se finge. Si un hecho citado es
indeterminado o ambiguo, no lo uses como sustento. La confianza es informativa entre 0 y 1, no una
certeza jurídica. Responde únicamente un JSON que cumpla exactamente neurocnt_resultado_normativo.v1."""


@dataclass(frozen=True)
class ResultadoNormativoVideo:
    """Resultado observable del flujo normativo de video (sin PII)."""

    reporte_id: str
    estado: str  # con_candidatas | sin_coincidencias | datos_insuficientes | no_concluido
    propuestas: tuple[dict[str, Any], ...] = ()
    insertadas: int = 0
    omitidas: tuple[dict[str, Any], ...] = ()
    codigo: str | None = None
    etapa: str | None = None

    def a_dict(self) -> dict[str, Any]:
        return {
            "reporte_id": self.reporte_id,
            "estado": self.estado,
            "propuestas": len(self.propuestas),
            "insertadas": self.insertadas,
            "omitidas": len(self.omitidas),
            "codigo": self.codigo,
            "etapa": self.etapa,
        }


def _es_entero(valor: object) -> bool:
    return isinstance(valor, int) and not isinstance(valor, bool)


def _auditar(repositorio: Any, accion: str, reporte_id: str, detalle: Mapping[str, Any]) -> None:
    auditar = getattr(repositorio, "auditar", None)
    if not callable(auditar):
        return
    try:
        auditar(accion, reporte_id, dict(detalle))
    except Exception:  # noqa: BLE001 - la auditoría no enmascara el resultado
        pass


def _tiempo_de(hecho: Mapping[str, Any]) -> dict[str, Any] | None:
    instante = hecho.get("instante_ms")
    if _es_entero(instante):
        return {"instante_ms": int(instante)}
    inicio, fin = hecho.get("inicio_ms"), hecho.get("fin_ms")
    if _es_entero(inicio) and _es_entero(fin):
        return {"intervalo": {"inicio_ms": int(inicio), "fin_ms": int(fin)}}
    return None


def _hecho_evaluador(hecho: Mapping[str, Any]) -> dict[str, Any] | None:
    tiempo = _tiempo_de(hecho)
    if tiempo is None:
        return None
    return {
        "hecho_id": str(hecho.get("id")),
        "clave": hecho.get("clave"),
        "valor": hecho.get("valor"),
        "indeterminado": bool(hecho.get("indeterminado")),
        "confianza": float(hecho.get("confianza") or 0),
        "tiempo": tiempo,
        "fotogramas": hecho.get("fotogramas") or [],
        "descripcion": hecho.get("descripcion"),
    }


def validar_solicitud_evaluacion_video(solicitud: Mapping[str, Any]) -> Mapping[str, Any]:
    """Valida la forma del snapshot de evaluación de video; lanza `ContratoInvalido` si no cumple."""
    if not isinstance(solicitud, Mapping):
        raise ContratoInvalido(detalle={"contrato": SCHEMA_SOLICITUD_EVALUACION_VIDEO})
    errores: list[str] = []
    if solicitud.get("schema_version") != SCHEMA_SOLICITUD_EVALUACION_VIDEO:
        errores.append("schema_version")
    if solicitud.get("schema_salida") != SCHEMA_SALIDA_EVALUACION_VIDEO:
        errores.append("schema_salida")
    if solicitud.get("prompt_version") != PROMPT_VERSION_EVALUACION_VIDEO:
        errores.append("prompt_version")
    for campo in ("evaluacion_id", "modelo_id"):
        if not _UUID_RE.match(str(solicitud.get(campo))):
            errores.append(campo)
    hechos = solicitud.get("hechos")
    if not isinstance(hechos, list) or not hechos:
        errores.append("hechos")
    else:
        for posicion, hecho in enumerate(hechos):
            if not isinstance(hecho, Mapping) or not _UUID_RE.match(str(hecho.get("hecho_id"))):
                errores.append(f"hechos[{posicion}].hecho_id")
            if hecho.get("clave") not in _CLAVES_VIDEO:
                errores.append(f"hechos[{posicion}].clave")
    consultas = solicitud.get("consultas")
    if not isinstance(consultas, list) or not consultas:
        errores.append("consultas")
    catalogo = solicitud.get("catalogo_habilitado")
    if not isinstance(catalogo, list) or not catalogo:
        errores.append("catalogo_habilitado")
    if errores:
        raise ContratoInvalido(detalle={"contrato": SCHEMA_SOLICITUD_EVALUACION_VIDEO, "errores": tuple(errores)})
    return solicitud


_CLAVES_VIDEO = frozenset({
    "conductor.casco", "vehiculo.tipo", "vehiculo.posicion", "calzada.bloqueada",
    "personas.cantidad", "adelantamiento.trayectoria", "sentido.contrario_indicio",
    "detencion.pasajeros_lugar", "peaton.cruce_relacion", "senal.detencion_secuencia",
    "ceda_paso.conducta", "espacio.prohibido_trayectoria", "adelantamiento.lugar_restringido",
    "senal_agente.respuesta", "emergencia.respuesta",
})


def catalogo_y_consultas(repositorio: Any, reporte_id: str, hechos: Sequence[Mapping[str, Any]]) -> tuple[list[dict], list[dict]]:
    """Proveedor normativo productivo: catálogo habilitado + consultas cerradas desde las fuentes.

    Sin catálogo o sin fuentes vigentes devuelve listas vacías → el flujo abstiene en total.
    """
    catalogo = repositorio.catalogo_habilitado()
    fuentes = repositorio.fuentes_habilitadas()
    if not catalogo or not fuentes:
        return [], []
    catalogo_habilitado = [{"codigo": c["codigo"], "literal": c.get("literal")} for c in catalogo]
    fuente = fuentes[0]
    consultas: list[dict] = []
    for c in catalogo:
        descripcion = c.get("descripcion") or ""
        if not descripcion:
            continue
        consulta_id = str(uuid5(NAMESPACE_URL, f"video:{reporte_id}:{c['codigo']}:{c.get('literal')}"))
        consultas.append({
            "consulta_id": consulta_id,
            "fuente_id": str(fuente["id"]),
            "estado": "completada",
            "resultados": [{
                "orden": 1,
                "url_final": str(fuente["url_base"]),
                "titulo": fuente.get("titulo"),
                "referencia_detectada": c["codigo"],
                "fragmento_snapshot": descripcion[:12000],
                "hash_fragmento": hashlib.sha256(descripcion.encode("utf-8")).hexdigest(),
                "recuperado_en": datetime.now(timezone.utc).isoformat(),
                "puntaje_recuperacion": None,
            }],
        })
    return catalogo_habilitado, consultas


def _episodio_key(codigo: str, hechos: Sequence[Mapping[str, Any]]) -> str:
    """Episodio = código + intervalo redondeado a 500 ms + hash de los hechos citados."""
    inicios: list[int] = []
    fines: list[int] = []
    ids: list[str] = []
    for hecho in hechos:
        ids.append(str(hecho.get("id")))
        tiempo = _tiempo_de(hecho) or {}
        if "instante_ms" in tiempo:
            inicios.append(int(tiempo["instante_ms"]))
            fines.append(int(tiempo["instante_ms"]))
        else:
            intervalo = tiempo.get("intervalo", {})
            inicios.append(int(intervalo.get("inicio_ms", 0)))
            fines.append(int(intervalo.get("fin_ms", 0)))
    inicio = (min(inicios) // 500) * 500 if inicios else 0
    fin = (max(fines) // 500) * 500 if fines else 0
    huella = hashlib.sha256("|".join(sorted(ids)).encode("utf-8")).hexdigest()[:16]
    return f"{codigo}|{inicio}|{fin}|{huella}"


def _consultas_entregadas(consultas: Sequence[Mapping[str, Any]]) -> tuple[set[str], set[tuple[str, int]]]:
    ids: set[str] = set()
    fragmentos: set[tuple[str, int]] = set()
    for consulta in consultas:
        if not isinstance(consulta, Mapping):
            continue
        consulta_id = str(consulta.get("consulta_id"))
        ids.add(consulta_id)
        for resultado in consulta.get("resultados") or []:
            if isinstance(resultado, Mapping) and _es_entero(resultado.get("orden")):
                fragmentos.add((consulta_id, int(resultado["orden"])))
    return ids, fragmentos


def _depurar_candidatas(
    salida: Mapping[str, Any],
    hechos_por_id: Mapping[str, Mapping[str, Any]],
    codigos_habilitados: set[str],
    consultas: Sequence[Mapping[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Separa candidatas sustentadas de omitidas; nunca normaliza una candidata inválida."""
    consulta_ids, fragmentos = _consultas_entregadas(consultas)
    validas: list[dict[str, Any]] = []
    omitidas: list[dict[str, Any]] = []
    for candidata in salida.get("candidatas") or []:
        if not isinstance(candidata, Mapping):
            omitidas.append({"motivo": "candidata_invalida"})
            continue
        codigo = candidata.get("codigo")
        hechos_ids = [str(h) for h in (candidata.get("hechos_ids") or [])]
        if codigo not in codigos_habilitados:
            omitidas.append({"motivo": "codigo_no_habilitado", "codigo": codigo})
            continue
        if not hechos_ids or any(h not in hechos_por_id for h in hechos_ids):
            omitidas.append({"motivo": "hecho_ajeno_o_inexistente", "codigo": codigo})
            continue
        if any(
            str(h.get("clave", "")).startswith("emergencia.") and bool(h.get("indeterminado"))
            for h in (hechos_por_id[h] for h in hechos_ids)
        ):
            omitidas.append({"motivo": "emergencia_sin_audio", "codigo": codigo})
            continue
        soportes = candidata.get("soportes_normativos") or []
        if not soportes or any(
            str(s.get("consulta_id")) not in consulta_ids
            or (str(s.get("consulta_id")), int(s.get("resultado_orden") or 0)) not in fragmentos
            for s in soportes if isinstance(s, Mapping)
        ):
            omitidas.append({"motivo": "soporte_no_entregado", "codigo": codigo})
            continue
        explicacion = candidata.get("explicacion")
        if isinstance(explicacion, str) and _PATRONES_SANCION.search(explicacion):
            omitidas.append({"motivo": "explicacion_sancionatoria", "codigo": codigo})
            continue
        validas.append(dict(candidata))
    return validas, omitidas


def ejecutar_normativo_video(
    reporte_id: str,
    hechos_persistidos: Sequence[Mapping[str, Any]],
    *,
    repositorio: Any,
    evaluador: Any,
    proveedor_normativo: Callable[[Any, str, Sequence[Mapping[str, Any]]], tuple[list[dict], list[dict]]] = catalogo_y_consultas,
    observador: Callable[[Mapping[str, Any]], None] | None = None,
) -> ResultadoNormativoVideo:
    """Ejecuta el flujo normativo de video y persiste las candidatas sustentadas."""
    inicio = time.monotonic()

    def _emitir(resultado: ResultadoNormativoVideo) -> ResultadoNormativoVideo:
        _log.info(
            "[VideoMotor] reporte=%s etapa=normativo estado=%s propuestas=%d omitidas=%d dur_ms=%d",
            reporte_id, resultado.estado, len(resultado.propuestas), len(resultado.omitidas),
            int((time.monotonic() - inicio) * 1000),
        )
        if observador is not None:
            try:
                observador(resultado.a_dict())
            except Exception:  # noqa: BLE001
                pass
        return resultado

    hechos_por_id: dict[str, Mapping[str, Any]] = {
        str(h["id"]): h for h in hechos_persistidos if isinstance(h, Mapping) and h.get("id")
    }
    determinados = [h for h in hechos_por_id.values() if not h.get("indeterminado")]
    if not determinados:
        _auditar(repositorio, "video.normativo_abstencion", reporte_id, {"motivo": "sin_hechos_determinados"})
        return _emitir(ResultadoNormativoVideo(reporte_id, "datos_insuficientes", codigo="sin_hechos_determinados", etapa="hechos"))

    catalogo_habilitado, consultas = proveedor_normativo(repositorio, reporte_id, tuple(hechos_por_id.values()))
    if not catalogo_habilitado or not consultas:
        _auditar(repositorio, "video.normativo_abstencion", reporte_id, {"motivo": "sin_catalogo_habilitado"})
        return _emitir(ResultadoNormativoVideo(reporte_id, "datos_insuficientes", codigo="sin_catalogo_habilitado", etapa="consulta"))

    hechos_snapshot = [h for h in (_hecho_evaluador(x) for x in hechos_por_id.values()) if h is not None]
    configuracion = getattr(evaluador, "configuracion", None)
    modelo_id = getattr(configuracion, "modelo_id", None)
    solicitud: dict[str, Any] = {
        "schema_version": SCHEMA_SOLICITUD_EVALUACION_VIDEO,
        "evaluacion_id": str(uuid4()),
        "modelo_id": str(modelo_id),
        "prompt_version": PROMPT_VERSION_EVALUACION_VIDEO,
        "schema_salida": SCHEMA_SALIDA_EVALUACION_VIDEO,
        "catalogo_version": CATALOGO_VERSION_VIDEO,
        "confianza_version": CONFIANZA_VERSION_VIDEO,
        "hechos": hechos_snapshot,
        "contexto": {"disponible": False, "ciudad_id": None, "fecha_hora_local": None},
        "vehiculo": None,
        "consultas": list(consultas),
        "catalogo_habilitado": list(catalogo_habilitado),
    }
    try:
        validar_solicitud_evaluacion_video(solicitud)
    except ContratoInvalido:
        _auditar(repositorio, "video.normativo_fallo", reporte_id, {"codigo": "solicitud_invalida", "etapa": "preflight"})
        return _emitir(ResultadoNormativoVideo(reporte_id, "no_concluido", codigo="solicitud_invalida", etapa="preflight"))

    try:
        salida = evaluador.evaluar(solicitud)
        validar_contrato("resultado_normativo", salida)
    except Exception as exc:  # noqa: BLE001 - un fallo normativo no revierte los hechos
        codigo = getattr(exc, "codigo", None) or "evaluacion_invalida"
        etapa = getattr(exc, "etapa", None) or "evaluacion"
        _auditar(repositorio, "video.normativo_fallo", reporte_id, {"codigo": codigo, "etapa": etapa})
        return _emitir(ResultadoNormativoVideo(reporte_id, "no_concluido", codigo=codigo, etapa=etapa))

    codigos_habilitados = {str(c["codigo"]) for c in catalogo_habilitado}
    validas, omitidas = _depurar_candidatas(salida, hechos_por_id, codigos_habilitados, consultas)
    for omision in omitidas:
        _auditar(repositorio, "video.propuesta_omitida", reporte_id, omision)

    evento = getattr(evaluador, "ultimo_evento", None)
    traza_id = evento.get("traza_id") if isinstance(evento, Mapping) else None
    analisis = {
        "traza_id": traza_id,
        "backend": None,
        "modelo_id": str(modelo_id),
        "prompt_version": PROMPT_VERSION_EVALUACION_VIDEO,
    }
    propuestas: list[dict[str, Any]] = []
    for candidata in validas:
        hechos_citados = [hechos_por_id[str(h)] for h in candidata.get("hechos_ids") or []]
        propuestas.append({
            "codigo": candidata.get("codigo"),
            "literal": candidata.get("literal"),
            "confianza": float(candidata.get("confianza") or 0),
            "hechos_ids": [str(h) for h in candidata.get("hechos_ids") or []],
            "consulta_ids": [str(s.get("consulta_id")) for s in candidata.get("soportes_normativos") or []],
            "explicacion": candidata.get("explicacion"),
            "incertidumbres": list(candidata.get("incertidumbres") or []),
            "episodio_key": _episodio_key(str(candidata.get("codigo")), hechos_citados),
        })

    insertadas = 0
    if propuestas:
        insertadas = int(repositorio.guardar_propuestas(reporte_id, propuestas, analisis=analisis))
    estado = "con_candidatas" if validas else str(salida.get("estado") or "sin_coincidencias")
    if estado not in ("con_candidatas", "sin_coincidencias", "datos_insuficientes"):
        estado = "sin_coincidencias"
    return _emitir(ResultadoNormativoVideo(
        reporte_id, estado, propuestas=tuple(propuestas), insertadas=insertadas, omitidas=tuple(omitidas),
    ))


__all__ = [
    "CATALOGO_VERSION_VIDEO",
    "CONFIANZA_VERSION_VIDEO",
    "PROMPT_EVALUACION_VIDEO",
    "PROMPT_VERSION_EVALUACION_VIDEO",
    "SCHEMA_SOLICITUD_EVALUACION_VIDEO",
    "ResultadoNormativoVideo",
    "catalogo_y_consultas",
    "ejecutar_normativo_video",
    "validar_solicitud_evaluacion_video",
]
