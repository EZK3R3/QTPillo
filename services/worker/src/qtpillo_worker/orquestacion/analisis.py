"""Toma de cola, perfil fijado, validación pre-persistencia, latido y cierre."""

from __future__ import annotations

import json
import os
import hashlib
import logging
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

from ..adaptadores.storage import validar_artefacto
from .redaccion import (
    coordinar_redaccion,
    motivo_desde_envelope,
)
from .comparador_vehiculo import (
    ATRIBUTOS,
    FUENTE_FICHA_MOCK,
    UMBRAL_CONF_OBSERVADO,
    atributos_discrepantes,
    comparar_atributos,
)
from ..adaptadores.inferencia.runt_mock import (
    CASO_DEFAULT,
    MODELO_RUNT_MOCK,
    PRODUCTOR_RUNT_MOCK,
    SENAL_RUNT_FICHA,
    RuntMockError,
    generar_respuesta_cruda,
    normalizar_ficha,
    normalizar_placa_simulada,
    seleccionar_caso_runt,
)
from ..adaptadores.fuentes.integridad import (
    AccesoTransitorio,
    OriginalInvalido,
    inspeccionar_evidencias,
)
from qtpillo_pixelguard.senales import (
    evaluar_integridad,
    evaluar_captura,
    evaluar_exif,
    evaluar_c2pa,
    mediciones_compatibles_con_perfil,
    origen_de_mediciones,
    fusionar_mediciones,
    metricas_estados_familias,
)
from qtpillo_pixelguard.contratos import OutcomeCorrida
from qtpillo_pixelguard.contratos import ResultadoInvalido
from qtpillo_pixelguard.pipeline import (
    construir_registro_etapa,
    reconciliar_etapas_ejecutadas_fuera_de_registro,
    senal_recaptura_de,
)
from qtpillo_pixelguard.recaptura_freno import (
    foto_confirmada,
    tope_revision,
)
from qtpillo_pixelguard.embeddings import (
    EmbeddingError,
    ejecutar_fase_embeddings,
    validar_embeddings,
)

from qtpillo_pixelguard.contratos import SENALES_BLOQUEO_FIJO
from ..errores import (
    CorridaAbortada,
    EmbeddingStageError,
    clasificar_error,
    decidir_accion,
    describir_error,
    posesion_perdida,
    sanear_log,
    sanear_texto,
)
from ..contexto import perfil_requiere_contexto_geotemporal_reporte

log = logging.getLogger(__name__)

# Gate fijo: las cuatro señales deben estar presentes y evaluadas como True
# antes de continuar con productores y score. No delegable a política ni veto.
CODIGO_REINTENTABLE = "error_ejecucion"
CODIGO_BLOQUEANTE = "senal_bloqueante_no_calculable"
CODIGO_RESULTADO_INVALIDO = "resultado_invalido"
CODIGO_PISO = "senales_insuficientes"
CODIGO_CONTEXTO_GEOTEMPORAL_NO_CONFIGURADO = "contexto_geotemporal_reporte_puertos_incompletos"

BACKOFF_BASE_S = 60
MAX_INTENTOS = 3


def _envolver_error_embedding(
    error: Exception,
    *,
    fase: str,
    codigo_por_defecto: str,
) -> EmbeddingError | EmbeddingStageError:
    """Conserva el contrato de error y nunca transporta el mensaje crudo."""
    if isinstance(error, EmbeddingError) and error.fase == fase:
        return clasificar_error(error, fase=fase, codigo_por_defecto=codigo_por_defecto)
    return clasificar_error(error, fase=fase, codigo_por_defecto=codigo_por_defecto)


def _registrar_fallo_embedding(
    deps: dict[str, Callable[..., Any]],
    trabajo: dict[str, Any],
    error: Exception,
    accion: str,
) -> None:
    """Registra fase/código/acción sin IDs de evidencia, rutas ni mensajes crudos."""
    registrar = deps.get("registrar_fallo")
    if registrar is None:
        return
    codigo = getattr(error, "codigo", CODIGO_REINTENTABLE)
    mensaje = _sanear(getattr(error, "mensaje", str(codigo)))
    fase = getattr(error, "fase", "generacion")
    try:
        registrar(
            trabajo["analisis_id"], trabajo.get("reporte_id"), None,
            codigo, mensaje, etapa=fase, componente="EmbeddingsCA5", accion=accion,
        )
    except TypeError:
        try:
            registrar(trabajo["analisis_id"], trabajo.get("reporte_id"), codigo, mensaje)
        except TypeError:
            registrar(None, codigo, mensaje)


class ResultadoRechazado(Exception):
    """Validación pre-persistencia fallida: nada se persiste como válido."""

    def __init__(self, codigo: str, mensaje: str, analisis_id: Optional[str] = None,
                 reporte_id: Optional[str] = None):
        super().__init__(f"{codigo}: {mensaje}")
        self.codigo = codigo
        self.mensaje = mensaje
        self.analisis_id = analisis_id
        self.reporte_id = reporte_id


def _fila_embedding(fila: Any) -> dict[str, Any] | None:
    if not isinstance(fila, dict):
        return None
    embedding = fila.get("embedding")
    if isinstance(embedding, str):
        try:
            embedding = json.loads(embedding)
        except json.JSONDecodeError:
            try:
                embedding = [float(x) for x in embedding.strip("[]").split(",") if x.strip()]
            except ValueError:
                embedding = None
    return {**fila, "embedding": embedding} if embedding is not None else None


def _id_como_str(valor: Any) -> str | None:
    """Normaliza identificadores de psycopg (``uuid.UUID``) al contrato ``str``.

    Un id ausente se preserva como ``None``: el evaluador de duplicados lo
    rechaza fail-closed en lugar de recibir un ``"None"`` que parecería válido.
    """
    return None if valor is None else str(valor)


def _preparar_embeddings_ca5(
    deps: dict[str, Callable[..., Any]], trabajo: dict[str, Any], perfil: Any,
    originales: list[bytes], metadatos: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    """Completa el checkpoint CA5 antes de permitir cualquier búsqueda."""
    declaraciones = getattr(perfil, "productores_por_etapa", {}).get("embeddings", ())
    declaracion = next((d for d in declaraciones if d.productor_id == "dinov2_embeddings"), None)
    if declaracion is None:
        declaracion = next(iter(declaraciones), None)
    if declaracion is None or not declaracion.modelo_id:
        raise ResultadoRechazado(CODIGO_BLOQUEANTE, "perfil sin productor DINOv2 de embeddings",
                                 trabajo["analisis_id"], trabajo.get("reporte_id"))
    modelo_id = declaracion.modelo_id
    revision = declaracion.revision_modelo
    if not revision:
        from qtpillo_worker.adaptadores.inferencia.dinov2 import REVISION_DINOV2
        revision = REVISION_DINOV2
    ids = list(trabajo.get("evidencia_ids", []) or [])
    getter = deps.get("obtener_embedding_ca5")
    setter = deps.get("fijar_embedding_ca5")
    presentes: dict[str, dict[str, Any]] = {}
    if getter is not None:
        for eid in ids:
            try:
                crudo = getter(eid, modelo_id, trabajo["perfil_ejecucion_id"], revision)
            except Exception as exc:  # noqa: BLE001
                raise _envolver_error_embedding(
                    exc, fase="persistencia", codigo_por_defecto="embedding_lectura_fallida"
                ) from exc
            fila = _fila_embedding(crudo)
            if fila is not None:
                fila.update({"evidencia_id": eid, "modelo_id": modelo_id,
                             "revision_modelo": revision})
                presentes[eid] = fila
    faltantes = [eid for eid in ids if eid not in presentes]
    if faltantes:
        generar = deps.get("generar_embeddings_ca5")
        if generar is None:
            raise ResultadoRechazado(CODIGO_BLOQUEANTE, "productor DINOv2 no disponible",
                                     trabajo["analisis_id"], trabajo.get("reporte_id"))
        contextos = {
            eid: {"original": originales[ids.index(eid)], "metadatos": metadatos[ids.index(eid)]
                  if ids.index(eid) < len(metadatos) else None,
                  "modelo_id": modelo_id, "revision_modelo": revision}
            for eid in faltantes
        }
        config = getattr(perfil, "embeddings", None) or {}
        entorno = getattr(deps.get("configuracion_worker"), "entorno", "produccion")
        timeout = int((config.get("generacion_timeout_ms") or {}).get(entorno, 10000))
        producido = ejecutar_fase_embeddings(
            contextos,
            generar,
            modelo_id=modelo_id,
            revision_modelo=revision,
            timeout_ms=timeout,
        )
        items = producido["embeddings"]
        nuevos = validar_embeddings(items, faltantes, modelo_id=modelo_id, revision_modelo=revision)
        for item in nuevos:
            if setter is None:
                raise ResultadoRechazado(CODIGO_BLOQUEANTE, "checkpoint CA5 no disponible",
                                         trabajo["analisis_id"], trabajo.get("reporte_id"))
            try:
                setter(item["evidencia_id"], modelo_id, trabajo["perfil_ejecucion_id"], revision,
                       item["embedding"])
            except Exception as exc:  # noqa: BLE001
                raise _envolver_error_embedding(
                    exc, fase="persistencia", codigo_por_defecto="embedding_fijacion_fallida"
                ) from exc
            presentes[item["evidencia_id"]] = item
    completos = validar_embeddings(
        [presentes[eid] for eid in ids], ids,
        modelo_id=modelo_id, revision_modelo=revision,
    )
    contextos_ca5 = {
        eid: {"estado": "ok", "modelo_id": modelo_id, "revision_modelo": revision,
              "candidatos": []}
        for eid in ids
    }
    buscar = deps.get("buscar_near_duplicates_ca5")
    if buscar is None:
        raise ResultadoRechazado(CODIGO_BLOQUEANTE, "búsqueda CA5 no disponible",
                                 trabajo["analisis_id"], trabajo.get("reporte_id"))
    config = getattr(perfil, "embeddings", None) or {}
    entorno = getattr(deps.get("configuracion_worker"), "entorno", "produccion")
    timeout = int((config.get("busqueda_timeout_ms") or {}).get(entorno, 1000))
    for eid in ids:
        try:
            filas = buscar(eid, modelo_id, trabajo["perfil_ejecucion_id"], revision, 5, timeout)
        except TypeError:
            try:
                filas = buscar(eid, modelo_id, trabajo["perfil_ejecucion_id"], revision, 5)
            except Exception as exc:  # noqa: BLE001
                raise _envolver_error_embedding(
                    exc, fase="busqueda", codigo_por_defecto="embedding_busqueda_fallida"
                ) from exc
        except Exception as exc:  # noqa: BLE001
            raise _envolver_error_embedding(
                exc, fase="busqueda", codigo_por_defecto="embedding_busqueda_fallida"
            ) from exc
        if not isinstance(filas, list):
            raise EmbeddingStageError(
                "embedding_busqueda_salida_invalida",
                "busqueda",
                reintentable=False,
                mensaje="búsqueda CA5 devolvió una forma inválida",
            )
        contextos_ca5[eid]["candidatos"] = [
            {"evidencia_similar_id": _id_como_str(
                 row.get("evidencia_similar_id", row.get("evidencia_id"))),
             "reporte_similar_id": _id_como_str(
                 row.get("reporte_similar_id", row.get("reporte_id"))),
             "similitud": row.get("similitud"), "creado_en": row.get("creado_en"),
             "modelo_id": modelo_id,
             "revision_modelo": revision}
            for row in filas if isinstance(row, dict)
        ]
    return completos, contextos_ca5


def backoff_para_intento(intento: int) -> int:
    """Backoff de base: 60·2^intento s (120 tras el 1º, 240 tras el 2º).

    `intento` es el que devuelve `tomar_analisis`, que ya cuenta el intento en
    curso desde 1; es el mismo cálculo que hace `reintentar_analisis` en la base.
    """
    if intento < 0:
        raise ValueError("intento >= 0")
    return BACKOFF_BASE_S * (2 ** intento)


def decidir_tratamiento(error: Exception) -> str:
    """PixelGuard informa; el worker decide.

    Retorna 'marcar_analisis_incompleto' si una bloqueante no pudo calcularse
    (piso incumplido), 'reintentar_analisis' en cualquier otro crash/error.
    Nunca convierte un fallo en válido.
    """
    if getattr(error, "codigo", None) in {
        CODIGO_BLOQUEANTE, CODIGO_PISO, CODIGO_CONTEXTO_GEOTEMPORAL_NO_CONFIGURADO,
    }:
        return "marcar_analisis_incompleto"
    return decidir_accion(error)


def origen_dato_corrida(fuentes: list[str]) -> str:
    """`real` solo si todas las fuentes respondieron de verdad; si no, `simulado`."""
    if fuentes and all(f == "real" for f in fuentes):
        return "real"
    return "simulado"


def _banda(score: float, bajo: float, alto: float) -> str:
    if score < bajo:
        return "descartar"
    if score < alto:
        return "revisar"
    return "aceptar"


def _ruta_esquemas() -> str:
    aqui = os.path.dirname(os.path.abspath(__file__))
    actual = aqui
    for _ in range(10):
        prueba = os.path.join(actual, "packages", "contracts", "schemas")
        if os.path.isdir(prueba):
            return prueba
        padre = os.path.dirname(actual)
        if padre == actual:
            break
        actual = padre
    return os.path.normpath(
        os.path.join(aqui, "..", "..", "..", "..", "..", "packages", "contracts", "schemas")
    )


def _validar_esquema_completo(
    resultado: dict[str, Any],
    analisis_id: Optional[str] = None,
    reporte_id: Optional[str] = None,
) -> None:
    """Valida el objeto completo contra `resultado_antifraude.v1.json`.

    Resuelve el $ref local a `senal_detalle.v1.json` sin red. Rechaza campos
    extra (`additionalProperties=false`) y cualquier artefacto inválido.
    """
    import jsonschema

    def _rechazo(mensaje: str) -> ResultadoRechazado:
        return ResultadoRechazado(
            CODIGO_RESULTADO_INVALIDO, mensaje, analisis_id, reporte_id
        )

    base = _ruta_esquemas()
    try:
        with open(
            os.path.join(base, "resultado_antifraude.v1.json"), encoding="utf-8"
        ) as fh:
            esquema = json.load(fh)
    except FileNotFoundError as exc:
        raise _rechazo(f"esquema no encontrado: {exc}") from exc
    try:
        with open(
            os.path.join(base, "senal_detalle.v1.json"), encoding="utf-8"
        ) as fh:
            detalle = json.load(fh)
        ref = esquema["$defs"]["senal"]["properties"]["detalle"]
        if ref.get("$ref") == "senal_detalle.v1.json":
            esquema["$defs"]["senal"]["properties"]["detalle"] = detalle
    except (KeyError, FileNotFoundError):
        pass
    try:
        jsonschema.validate(resultado, esquema)
    except Exception as exc:
        raise _rechazo(f"esquema resultado_antifraude.v1: {exc}") from exc
    for arte in resultado.get("artefactos", []) or []:
        try:
            validar_artefacto(arte)
        except Exception as exc:
            raise _rechazo(f"artefacto inválido: {exc}") from exc


def validar_resultado(
    resultado: dict[str, Any],
    perfil: Any,
    analisis_id: Optional[str] = None,
    reporte_id: Optional[str] = None,
) -> None:
    """Validación estricta pre-persistencia. Lanza ResultadoRechazado si no valida.

    Verifica: versión, método, bandas del perfil, Σ contribuciones (±0.05),
    Σ pesos (=1 ±0.001), vetos, piso y agregación. No mezcla contratos distintos.
    """

    def _rechazo(codigo: str, mensaje: str) -> ResultadoRechazado:
        return ResultadoRechazado(codigo, mensaje, analisis_id, reporte_id)

    # Barrera canónica primera: esquema cerrado + artefactos, antes de
    # cualquier invariante aritmética y antes de toda escritura.
    _validar_esquema_completo(
        resultado, analisis_id=analisis_id, reporte_id=reporte_id
    )

    if resultado.get("version") != 1:
        raise _rechazo(CODIGO_RESULTADO_INVALIDO, f"version {resultado.get('version')!r} != 1")
    agregacion = resultado.get("agregacion", {}) or {}
    if agregacion.get("metodo") != "minimo_con_consenso":
        raise _rechazo(
            CODIGO_RESULTADO_INVALIDO,
            f"metodo {agregacion.get('metodo')!r} != minimo_con_consenso",
        )
    if resultado.get("perfil_id") != getattr(perfil, "perfil_id", None):
        raise _rechazo(
            CODIGO_RESULTADO_INVALIDO, "perfil_id no es el de la fila (perfil fijado manda)"
        )

    bajo = float(perfil.umbral_bajo)
    alto = float(perfil.umbral_alto)
    evidencias = resultado.get("evidencias", []) or []
    if not 1 <= len(evidencias) <= 3:
        raise _rechazo(CODIGO_RESULTADO_INVALIDO, "evidencias: 1..3")

    origen_dato = str(resultado.get("origen_dato", "simulado"))
    confirmadas: list[bool] = []
    for ev in evidencias:
        senales = ev.get("senales", []) or []
        evaluadas = [s for s in senales if s.get("estado_evaluacion") == "evaluada"]
        # Misma conjunción que `recaptura_freno.foto_confirmada` (paridad con
        # PixelGuard): el freno capa el score de la evidencia confirmada a
        # `umbral_alto - 1`, así que el check de score lo tolera.
        confirmada = foto_confirmada(senal_recaptura_de(ev), origen_dato)
        confirmadas.append(confirmada)
        if len(evaluadas) < int(perfil.minimo_senales):
            raise _rechazo(CODIGO_PISO, "senales_insuficientes en validación")
        fams = {s.get("familia") for s in evaluadas}
        for obligatoria in perfil.familias_obligatorias:
            if obligatoria not in fams:
                raise _rechazo(CODIGO_PISO, f"familia obligatoria {obligatoria} ausente")
        suma_contrib = round(sum(float(s.get("contribucion", 0)) for s in evaluadas), 2)
        if abs(float(ev.get("score_bruto", -1)) - suma_contrib) > 0.05:
            raise _rechazo(
                CODIGO_RESULTADO_INVALIDO,
                f"score_bruto {ev.get('score_bruto')} != Σ contribuciones {suma_contrib}",
            )
        suma_pesos = sum(float(s.get("peso", 0)) for s in evaluadas)
        if abs(suma_pesos - 1.0) > 0.001:
            raise _rechazo(
                CODIGO_RESULTADO_INVALIDO, f"pesos_no_renormalizados: suman {suma_pesos}"
            )
        vetos = ev.get("vetos_aplicados", []) or []
        tope = min((v["tope_score"] for v in vetos), default=None)
        esperado = min(float(ev["score_bruto"]), tope) if tope is not None else float(ev["score_bruto"])
        if confirmada:
            esperado = min(esperado, float(tope_revision(perfil)))
        if abs(float(ev.get("score", -1)) - esperado) > 0.001:
            raise _rechazo(
                CODIGO_RESULTADO_INVALIDO,
                f"score {ev.get('score')} != min(bruto, topes, freno) {esperado}",
            )
        if float(ev["score"]) > float(ev["score_bruto"]) + 0.001:
            raise _rechazo(CODIGO_RESULTADO_INVALIDO, "score mayor que bruto")
        if ev.get("decision_umbral") != _banda(float(ev["score"]), bajo, alto):
            raise _rechazo(CODIGO_RESULTADO_INVALIDO, "decision_umbral incoherente")
        n_decl = int(ev.get("senales_evaluadas", -1))
        if n_decl != len(evaluadas):
            raise _rechazo(CODIGO_RESULTADO_INVALIDO, "senales_evaluadas incoherente")

    scores = [float(e["score"]) for e in evidencias]
    brutos = [float(e["score_bruto"]) for e in evidencias]
    if abs(float(resultado.get("score", -1)) - min(scores)) > 0.001:
        raise _rechazo(CODIGO_RESULTADO_INVALIDO, "score_agregacion_incoherente")
    if abs(float(resultado.get("score_bruto", -1)) - min(brutos)) > 0.001:
        raise _rechazo(CODIGO_RESULTADO_INVALIDO, "score_bruto_agregacion_incoherente")
    promedio = sum(scores) / len(scores)
    divergencia = promedio - min(scores)
    revision = bool(
        len(scores) > 1 and divergencia > float(perfil.divergencia_max_puntos)
    ) or any(confirmadas)
    if bool(resultado.get("revision_sugerida")) != revision:
        raise _rechazo(CODIGO_RESULTADO_INVALIDO, "revision_sugerida_incoherente")
    determinante = resultado.get("evidencia_determinante_id")
    det = next((e for e in evidencias if e["evidencia_id"] == determinante), None)
    if det is None or abs(float(det["score"]) - min(scores)) > 0.001:
        raise _rechazo(CODIGO_RESULTADO_INVALIDO, "evidencia_determinante_incoherente")
    if resultado.get("decision_umbral") != _banda(float(resultado["score"]), bajo, alto):
        raise _rechazo(CODIGO_RESULTADO_INVALIDO, "decision_umbral del reporte incoherente")
    plagios = [e.get("probabilidad_plagio") for e in evidencias]
    validos = [p for p in plagios if p is not None]
    esperado_plagio = max(validos) if validos else None
    if resultado.get("probabilidad_plagio") != esperado_plagio and not (
        resultado.get("probabilidad_plagio") is None and esperado_plagio is None
    ):
        if not (
            isinstance(resultado.get("probabilidad_plagio"), (int, float))
            and isinstance(esperado_plagio, (int, float))
            and abs(float(resultado["probabilidad_plagio"]) - float(esperado_plagio)) <= 0.0001
        ):
            raise _rechazo(CODIGO_RESULTADO_INVALIDO, "plagio_agregacion_incoherente")
    if resultado.get("probabilidad_fraude") is not None and not bool(
        getattr(perfil, "calibrado", False)
    ):
        raise _rechazo(CODIGO_RESULTADO_INVALIDO, "probabilidad_sin_calibracion")


@dataclass
class DecisionCierre:
    # completar | reintentar_analisis | marcar_analisis_incompleto | abandonar
    # (posesión perdida o liberada al apagar: el worker no cierra la corrida)
    accion: str
    codigo: str
    mensaje: str
    backoff_s: int = 0


def _persistir_etapas_cierre(
    deps: dict[str, Callable[..., Any]], analisis_id: Any,
    etapas: Optional[list[dict[str, Any]]],
) -> None:
    """Persiste el recorrido parcial de un cierre sin enmascarar el cierre.

    Fail-safe por contrato: si el puerto falta o falla, se registra y se
    continúa con el cierre. Cada `error` se sanea antes de cruzar la frontera
    de persistencia; el detalle (`detallado`/`minimo`) viaja en `deps`.
    """
    if not etapas:
        return
    puerto = deps.get("persistir_etapas_cierre")
    if not callable(puerto):
        return
    saneadas: list[dict[str, Any]] = []
    for etapa in etapas:
        if not isinstance(etapa, dict):
            continue
        fila = dict(etapa)
        if fila.get("error"):
            fila["error"] = _sanear(str(fila["error"]))
        saneadas.append(fila)
    if not saneadas:
        return
    try:
        puerto(analisis_id, saneadas, detalle=deps.get("detalle_cierre", "detallado"))
    except Exception as exc:  # noqa: BLE001 — el cierre nunca depende de esto
        log.warning(
            "persistir_etapas_cierre_fallida analisis=%s clase=%s",
            analisis_id, type(exc).__name__,
        )


def _declarar_origen_corrida(
    deps: dict[str, Callable[..., Any]], analisis_id: Any, origen_corrida: str,
) -> None:
    """Declara el origen efectivo apenas se conoce; fail-safe por contrato.

    Solo se invoca con `real`: una corrida simulada no escribe (el DEFAULT ya la deja
    simulada) y nunca se anticipa `real`. Si el puerto falta o falla, se registra y la
    corrida continúa: la dirección de error aceptable es sub-reportar (quedar simulada),
    jamás inflar ni abortar una corrida real por un fallo de marcado. Una corrida real
    que falla después conserva el origen ya declarado.
    """
    if origen_corrida != "real":
        return
    declarar = deps.get("declarar_origen")
    if not callable(declarar):
        return
    try:
        declarar(analisis_id, "real")
    except Exception as exc:  # noqa: BLE001 — el marcado nunca tumba la corrida
        log.warning(
            "declarar_origen_fallido analisis=%s %s",
            analisis_id, describir_error(exc),
        )


def _resolver_placa_objetivo(
    deps: dict[str, Callable[..., Any]], trabajo: dict[str, Any],
    evidencias_ids: list[str],
) -> dict[str, Any]:
    """Mapa ``evidencia_id -> bbox`` del objetivo; ``{}`` si no hay puerto o falla.

    El arnés puede inyectar el mapa directo en ``deps`` (compat); en producción
    el puerto ``objetivo_redaccion`` lo resuelve desde la base. Fail-closed: una
    lectura fallida, sin puerto o con forma inesperada no conserva ninguna placa
    (``decidir_regiones`` oculta todas) y nunca registra bytes ni la bbox.
    """
    if "placa_objetivo_por_evidencia" in deps:
        inyectado = deps.get("placa_objetivo_por_evidencia")
        return inyectado if isinstance(inyectado, dict) else {}
    puerto = deps.get("objetivo_redaccion")
    if not callable(puerto):
        return {}
    try:
        resultado = puerto(trabajo.get("reporte_id"), list(evidencias_ids))
    except Exception as exc:  # noqa: BLE001 — un fallo de lectura jamás conserva placas
        log.warning(
            "objetivo_redaccion_fallido analisis=%s clase=%s",
            trabajo.get("analisis_id"), type(exc).__name__,
        )
        return {}
    if not isinstance(resultado, dict):
        return {}
    mapa = resultado.get("placa_objetivo_por_evidencia")
    return mapa if isinstance(mapa, dict) else {}


def _resolver_ocr_por_evidencia(
    deps: dict[str, Callable[..., Any]],
    trabajo: dict[str, Any],
    evidencias_ids: list[str],
    placa_objetivo_por_evidencia: dict[str, Any],
) -> dict[str, Any]:
    """Mapa ``evidencia_id -> consumidor OCR``; ``{}`` si la lectura está apagada.

    El puerto ``ocr_por_evidencia`` puede ser un callable que arma el mapa a
    partir de la ubicación objetivo ya resuelta (composición de producción) o
    un dict inyectado por el arnés. Sin puerto no hay consumidores: cero
    llamadas al proveedor.
    """
    puerto = deps.get("ocr_por_evidencia")
    if callable(puerto):
        try:
            resultado = puerto(
                trabajo.get("reporte_id"), list(evidencias_ids),
                placa_objetivo_por_evidencia,
            )
        except Exception as exc:  # noqa: BLE001 — sin OCR la corrida sigue
            log.warning(
                "ocr_por_evidencia_fallido analisis=%s clase=%s",
                trabajo.get("analisis_id"), type(exc).__name__,
            )
            return {}
    elif isinstance(puerto, dict):
        resultado = puerto
    else:
        return {}
    return resultado if isinstance(resultado, dict) else {}


def _resolver_vlm_por_evidencia(
    deps: dict[str, Callable[..., Any]],
    trabajo: dict[str, Any],
    evidencias_ids: list[str],
    perfil: Any,
) -> dict[str, Any]:
    """Mapa ``evidencia_id -> consumidor VLM``; ``{}`` sin declaración/proveedor.

    El servicio se resuelve desde la declaración del perfil
    (``vlm-innti-dev``/``vlm-innti-dsp``), de modo que alternar de modelo es
    cambiar el perfil, no el código. Sin declaración, sin credencial o con un
    destino no aprobado no hay consumidor: cero llamadas.
    """
    inyectado = deps.get("vlm_por_evidencia")
    if isinstance(inyectado, dict):
        return inyectado
    productores = getattr(perfil, "productores_por_etapa", {}) or {}
    declaracion = None
    for etapa in ("clasificacion_vlm", "deteccion"):
        for prod in productores.get(etapa, ()) or ():
            if str(getattr(prod, "modelo_clave", "") or "").startswith("vlm-innti"):
                declaracion = prod
                break
        if declaracion is not None:
            break
    if declaracion is None:
        return {}
    proveedores = deps.get("proveedores_ia")
    if isinstance(proveedores, dict):
        api_key = str(proveedores.get("api_key") or "")
        transporte_http = proveedores.get("transporte")
    elif proveedores is not None:
        api_key = str(getattr(proveedores, "api_key", "") or "")
        transporte_http = getattr(proveedores, "transporte", None)
    else:
        return {}
    vlm_config = deps.get("vlm_config")
    base_url = getattr(vlm_config, "base_url", "") if vlm_config is not None else ""
    if not api_key or not base_url:
        return {}
    try:
        from ..adaptadores.inferencia.vlm_innti import (
            construir_transporte_vlm,
            politica_transporte,
            resolver_servicio,
        )

        # Plazo e intentos: los de la fila `modelos_ia` declarada por el perfil.
        # Sin el puerto o sin una política válida no hay consumidor (cero llamadas).
        leer_parametros = deps.get("parametros_modelo")
        if not callable(leer_parametros):
            raise LookupError("vlm_politica_sin_puerto")
        politica = politica_transporte(leer_parametros(getattr(declaracion, "modelo_id", None)))
        servicio = resolver_servicio(getattr(declaracion, "modelo_clave", None))
        transporte = construir_transporte_vlm(
            servicio, api_key=api_key, base_url=base_url,
            transporte_http=transporte_http,
            timeout_ms=politica.timeout_ms, max_intentos=politica.max_intentos,
        )
    except Exception as exc:  # noqa: BLE001 — sin transporte no hay VLM, la corrida sigue
        log.warning(
            "vlm_por_evidencia_fallido analisis=%s clase=%s codigo=%s",
            trabajo.get("analisis_id"), type(exc).__name__,
            str(exc) if str(exc).startswith("vlm_") else "",
        )
        return {}
    consumidor = {
        "transport": transporte,
        "timeout_ms": politica.timeout_ms,
        "servicio": servicio,
        "modelo_clave": getattr(declaracion, "modelo_clave", None),
        "modelo_id": getattr(declaracion, "modelo_id", None),
        "productor_id": getattr(declaracion, "productor_id", None),
    }
    return {str(eid): dict(consumidor) for eid in evidencias_ids}


def _servicio_vlm(redaccion: dict[str, Any]) -> str | None:
    entrega = redaccion.get("vlm_detecciones") or redaccion.get("vlm_clasificacion")
    if isinstance(entrega, dict) and isinstance(entrega.get("modelo"), str):
        return entrega["modelo"]
    return None


def _inyectar_calidad_vlm(
    mediciones: dict[str, list[dict[str, Any]]] | None,
    redacciones_por_id: dict[str, dict[str, Any]],
    perfil: Any,
    *,
    origen_dato: str = "real",
) -> dict[str, list[dict[str, Any]]] | None:
    """Anexa ``calidad_imagen`` (evaluada) por evidencia con detección VLM válida.

    La señal entra como medición de entrada pre-pipeline (misma fusión canónica
    y score): peso 0, fuera de compuertas, solo puede mejorar `minimo_senales`.
    No muta el dict de entrada: devuelve una copia por evidencia.
    """
    if not isinstance(mediciones, dict):
        return mediciones
    productores = getattr(perfil, "productores_por_etapa", {}) or {}
    declaracion = next(
        (
            prod for prod in productores.get("deteccion", ()) or ()
            if str(getattr(prod, "modelo_clave", "") or "").startswith("vlm-innti")
        ),
        None,
    )
    if declaracion is None:
        return mediciones
    modelo_id = getattr(declaracion, "modelo_id", None)
    modelo_clave = getattr(declaracion, "modelo_clave", None)
    salida = {eid: list(meds or []) for eid, meds in mediciones.items()}
    for eid, redaccion in (redacciones_por_id or {}).items():
        if eid not in salida or not isinstance(redaccion, dict):
            continue
        entrega = redaccion.get("vlm_detecciones")
        if not isinstance(entrega, dict) or entrega.get("estado") != "entregada":
            continue
        detecciones = entrega.get("detecciones") or []
        confianzas = [
            float(d.get("confianza"))
            for d in detecciones
            if isinstance(d, dict) and isinstance(d.get("confianza"), (int, float))
            and not isinstance(d.get("confianza"), bool)
        ]
        valor = max(confianzas) if confianzas else 0.0
        servicio = entrega.get("modelo") or _servicio_vlm(redaccion) or ""
        salida[eid] = salida[eid] + [{
            "clave": "calidad_imagen",
            "familia": "calidad",
            "estado": "evaluada",
            "motivo_omision": None,
            "valor": valor,
            "valor_bool": None,
            "confianza": valor,
            "modelo_clave": modelo_clave,
            "modelo_id": modelo_id,
            "explicacion": "deteccion VLM innti sobre redactada",
            "detalle": {
                "estado_detector": "evaluada",
                "productor_id": getattr(declaracion, "productor_id", None),
                "modelo": servicio,
                "servicio": servicio,
                "prompt_version": "deteccion.v1",
                "pipeline": "v10",
                "origen_dato": origen_dato if origen_dato in ("real", "simulado") else "real",
                "confianza": valor,
                "duracion_ms": 0.0,
            },
        }]
    return salida


def _registrar_intento_placa(
    deps: dict[str, Callable[..., Any]],
    trabajo: dict[str, Any],
    analisis_id: Any,
    evidencia_id: str,
    estado: str,
    placa_objetivo_por_evidencia: dict[str, Any],
    motivo: str | None = None,
) -> None:
    """Registra el resultado del intento cuando no hay lectura utilizable.

    Consume el retorno del puerto: un descarte o una fila ausente deja
    constancia saneada (``intento_placa_no_persistido``) y nunca un ``en_curso``
    huérfano. Nunca interrumpe la corrida: si el puerto falta o falla se registra
    sin exponer placa, bbox ni mensaje crudo. Solo escribe sobre una fila sin placa.
    """
    puerto = deps.get("registrar_intento_placa")
    if not callable(puerto):
        log.warning(
            "intento_placa_no_persistido analisis=%s evidencia=%s estado=%s motivo=%s causa=sin_puerto",
            analisis_id, evidencia_id, estado, motivo or "desconocido",
        )
        return
    try:
        resultado = puerto(
            trabajo.get("reporte_id"),
            evidencia_id,
            estado,
            placa_objetivo_por_evidencia.get(evidencia_id),
        )
    except Exception as exc:  # noqa: BLE001 — un fallo de persistencia no tumba la corrida
        log.warning(
            "intento_placa_no_persistido analisis=%s evidencia=%s estado=%s motivo=%s causa=persistencia_fallida clase=%s",
            analisis_id, evidencia_id, estado, motivo or "desconocido",
            type(exc).__name__,
        )
        return
    if not isinstance(resultado, dict) or not resultado:
        log.warning(
            "intento_placa_no_persistido analisis=%s evidencia=%s estado=%s motivo=%s causa=sin_confirmacion",
            analisis_id, evidencia_id, estado, motivo or "desconocido",
        )
        return
    if resultado.get("estado") in {"descartada", "sin_fila", "no_registrada"}:
        log.warning(
            "intento_placa_no_persistido analisis=%s evidencia=%s estado=%s motivo=%s causa=%s",
            analisis_id, evidencia_id, estado, motivo or "desconocido",
            resultado.get("motivo") or resultado.get("estado"),
        )


def _persistir_lectura_placa(
    deps: dict[str, Callable[..., Any]],
    trabajo: dict[str, Any],
    analisis_id: Any,
    evidencia_id: str,
    redaccion: dict[str, Any],
    placa_objetivo_por_evidencia: dict[str, Any],
) -> None:
    """Persiste la lectura OCR entregada; nunca interrumpe la corrida.

    Con el resultado del intento (`intento_placa` + `motivo_placa`) se registra
    «obtenida», «sin resultado» con su motivo o «aún no intentada» en la fila
    objetivo; una lectura utilizable siempre queda como «obtenida». El descarte
    del registrador, una escritura sin filas y un fallo del puerto quedan con
    constancia saneada (sin placa ni datos sensibles). Un fallo del puerto de
    persistencia se registra y la corrida continúa: la redacción, la publicación,
    la clasificación y el cierre no dependen de esto.
    """
    intento = redaccion.get("intento_placa") if isinstance(redaccion, dict) else None
    motivo = redaccion.get("motivo_placa") if isinstance(redaccion, dict) else None
    if intento in {"sin_resultado", "no_intentada"}:
        _registrar_intento_placa(
            deps, trabajo, analisis_id, evidencia_id, intento,
            placa_objetivo_por_evidencia, motivo=motivo,
        )
        return
    entrega = redaccion.get("ocr_entrega") if isinstance(redaccion, dict) else None
    if not isinstance(entrega, dict) or not entrega:
        # Ni entrega ni intento declarado: no hubo intento observable. Nunca se
        # deja la fila en `en_curso` por un retorno vacío.
        log.warning(
            "ocr_entrega_ausente analisis=%s evidencia=%s motivo=entrega_ausente",
            analisis_id, evidencia_id,
        )
        _registrar_intento_placa(
            deps, trabajo, analisis_id, evidencia_id, "sin_resultado",
            placa_objetivo_por_evidencia, motivo="entrega_ausente",
        )
        return
    if entrega.get("estado") != "entregada":
        # El intento terminó sin lectura utilizable: se deja constancia
        # `sin_resultado` con su motivo para que el expediente diga «No se pudo
        # leer la placa» en lugar de quedar en `en_curso`. Un fallo aquí no tumba
        # la corrida. Nunca se registra la placa, la bbox ni el mensaje crudo.
        envelope = entrega.get("envelope")
        codigo = envelope.get("codigo") if isinstance(envelope, dict) else None
        motivo = motivo or motivo_desde_envelope(entrega) or "proveedor_fallo_definitivo"
        log.warning(
            "ocr_lectura_no_utilizable analisis=%s evidencia=%s estado=%s codigo=%s etapa=%s motivo=%s",
            analisis_id, evidencia_id, entrega.get("estado"), codigo,
            entrega.get("etapa"), motivo,
        )
        _registrar_intento_placa(
            deps, trabajo, analisis_id, evidencia_id, "sin_resultado",
            placa_objetivo_por_evidencia, motivo=motivo,
        )
        return
    puerto = deps.get("registrar_lectura_placa")
    if not callable(puerto):
        # Lectura entregada pero sin puerto de persistencia: la fila no puede
        # quedar en `en_curso`; se registra el intento sin resultado.
        log.warning(
            "lectura_placa_sin_puerto analisis=%s evidencia=%s motivo=sin_puerto",
            analisis_id, evidencia_id,
        )
        _registrar_intento_placa(
            deps, trabajo, analisis_id, evidencia_id, "sin_resultado",
            placa_objetivo_por_evidencia, motivo="sin_puerto",
        )
        return
    try:
        resultado = puerto(
            trabajo.get("reporte_id"),
            evidencia_id,
            placa_objetivo_por_evidencia.get(evidencia_id),
            entrega.get("texto"),
            entrega.get("confianza_informada"),
        )
    except Exception as exc:  # noqa: BLE001 — un fallo de persistencia no tumba la corrida
        log.warning(
            "lectura_placa_no_persistida analisis=%s clase=%s",
            analisis_id, type(exc).__name__,
        )
        _registrar_intento_placa(
            deps, trabajo, analisis_id, evidencia_id, "sin_resultado",
            placa_objetivo_por_evidencia, motivo="persistencia_fallida",
        )
        return
    # El upsert descarta en Python (formato, confianza, bbox, modelo sin alta), no
    # confirma filas o devuelve una forma inesperada: ningún desenlace distinto de
    # «registrada»/«actualizada» puede quedar en `en_curso` ni pisar una placa
    # obtenida. Fail-closed: una confirmación ausente no se declara éxito.
    estado_registro = resultado.get("estado") if isinstance(resultado, dict) else None
    if estado_registro not in {"registrada", "actualizada"}:
        motivo_registro = (
            (resultado.get("motivo") if isinstance(resultado, dict) else None)
            or estado_registro or "sin_confirmacion"
        )
        log.warning(
            "ocr_descarte motivo=%s analisis=%s evidencia=%s estado=%s",
            motivo_registro, analisis_id, evidencia_id, estado_registro,
        )
        _registrar_intento_placa(
            deps, trabajo, analisis_id, evidencia_id, "sin_resultado",
            placa_objetivo_por_evidencia, motivo=motivo_registro,
        )
        return
    log.info(
        "lectura_placa_registrada estado=%s analisis=%s evidencia=%s",
        estado_registro, analisis_id, evidencia_id,
    )


#: Etapas cuyo estado se corrige worker-side tras el puente post-boundary.
_ETAPAS_VLM_WORKER = ("ocr_placa", "clasificacion_vlm", "deteccion")

#: Señales que una etapa VLM intentada-fallida no pudo producir.
_SENALES_FALLIDAS_VLM = {"deteccion": ["calidad_imagen"], "clasificacion_vlm": [], "ocr_placa": []}


def _decl_worker(perfil: Any, etapa: str) -> Any:
    """Declaración de productor dueña de la etapa corregida (o ``None``)."""
    productores = getattr(perfil, "productores_por_etapa", {}) or {}
    for prod in productores.get(etapa, ()) or ():
        clave = str(getattr(prod, "modelo_clave", "") or "")
        if etapa == "ocr_placa":
            if clave == "ocr-plate-recognizer":
                return prod
        elif clave.startswith("vlm-innti"):
            return prod
    return None


def _categoria_fallo_vlm(entrega: Any) -> str:
    """Categoría cerrada de un fallo VLM (``CATEGORIAS_FALLO``)."""
    envelope = entrega.get("envelope") if isinstance(entrega, dict) else None
    codigo = envelope.get("codigo") if isinstance(envelope, dict) else None
    if codigo == "TIMEOUT":
        return "timeout"
    if codigo == "SALIDA_INVALIDA":
        return "salida_invalida"
    return "fallo_productor"


def _persistir_vlm(
    deps: dict[str, Callable[..., Any]],
    trabajo: dict[str, Any],
    analisis_id: Any,
    redacciones_por_id: dict[str, dict[str, Any]],
    perfil: Any,
) -> dict[str, dict[str, str]]:
    """Persiste clasificación y detecciones VLM entregadas; nunca interrumpe.

    Devuelve ``{evidencia_id: {"clasificacion": estado, "detecciones": estado}}``
    con estados ``ok``/``descartada``/``fallida``/``sin_puerto``/``sin_intento``
    para que la corrección de etapas solo declare `ok` lo realmente persistido.
    Un descarte conserva su ``motivo`` en ``<arm>_motivo`` para que la etapa lo
    exponga en sus métricas en vez de silenciarlo.
    """
    decl_clasificacion = _decl_worker(perfil, "clasificacion_vlm")
    decl_deteccion = _decl_worker(perfil, "deteccion")
    resultado: dict[str, dict[str, str]] = {}
    for eid, redaccion in (redacciones_por_id or {}).items():
        if not isinstance(redaccion, dict):
            continue
        estados = {"clasificacion": "sin_intento", "detecciones": "sin_intento"}
        entrega_cl = redaccion.get("vlm_clasificacion")
        if isinstance(entrega_cl, dict) and entrega_cl.get("estado") == "entregada":
            puerto = deps.get("registrar_clasificacion_vlm")
            if not callable(puerto):
                estados["clasificacion"] = "sin_puerto"
            else:
                # El motivo de fin del proveedor alimenta el guardrail
                # `salida_truncada`; solo viaja cuando el transporte lo informó.
                extra = (
                    {"finish_reason": entrega_cl["finish_reason"]}
                    if isinstance(entrega_cl.get("finish_reason"), str) else {}
                )
                try:
                    salida = puerto(
                        trabajo.get("reporte_id"), analisis_id, eid,
                        entrega_cl.get("propuesta"),
                        getattr(decl_clasificacion, "modelo_id", None),
                        **extra,
                    )
                    if isinstance(salida, dict) and salida.get("estado") in (
                        "registrada", "actualizada",
                    ):
                        estados["clasificacion"] = "ok"
                    else:
                        estados["clasificacion"] = "descartada"
                        motivo = salida.get("motivo") if isinstance(salida, dict) else None
                        if isinstance(motivo, str) and motivo:
                            estados["clasificacion_motivo"] = motivo
                except Exception as exc:  # noqa: BLE001 — aislado por evidencia
                    log.warning(
                        "clasificacion_vlm_no_persistida analisis=%s evidencia=%s clase=%s",
                        analisis_id, eid, type(exc).__name__,
                    )
                    estados["clasificacion"] = "fallida"
        elif isinstance(entrega_cl, dict):
            estados["clasificacion"] = "fallida"
        entrega_det = redaccion.get("vlm_detecciones")
        if isinstance(entrega_det, dict) and entrega_det.get("estado") == "entregada":
            puerto = deps.get("registrar_detecciones_vlm")
            if not callable(puerto):
                estados["detecciones"] = "sin_puerto"
            else:
                try:
                    salida = puerto(
                        trabajo.get("reporte_id"), eid,
                        entrega_det.get("detecciones"),
                        getattr(decl_deteccion, "modelo_clave", None),
                    )
                    if isinstance(salida, dict) and salida.get("estado") == "registradas":
                        estados["detecciones"] = "ok"
                    else:
                        estados["detecciones"] = "descartada"
                        motivo = salida.get("motivo") if isinstance(salida, dict) else None
                        if isinstance(motivo, str) and motivo:
                            estados["detecciones_motivo"] = motivo
                except Exception as exc:  # noqa: BLE001 — aislado por evidencia
                    log.warning(
                        "detecciones_vlm_no_persistidas analisis=%s evidencia=%s clase=%s",
                        analisis_id, eid, type(exc).__name__,
                    )
                    estados["detecciones"] = "fallida"
        elif isinstance(entrega_det, dict):
            estados["detecciones"] = "fallida"
        resultado[eid] = estados
    return resultado


def _ahora_iso_utc() -> str:
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _runt_declarado(perfil: Any) -> bool:
    """``True`` si el perfil declara el productor RUNT simulado.

    Sin declaración, la etapa conserva el stub omitido del pipeline (así el arnés
    E2E de v10 sigue viendo ``runt: omitida``): el puente no se activa.
    """
    productores = getattr(perfil, "productores_por_etapa", {}) or {}
    for prod in productores.get("runt", ()) or ():
        claves = {
            str(getattr(prod, "productor_id", "") or ""),
            str(getattr(prod, "modelo_clave", "") or ""),
        }
        if claves & {PRODUCTOR_RUNT_MOCK, MODELO_RUNT_MOCK}:
            return True
    return False


def _runt_modo(deps: dict[str, Callable[..., Any]]) -> str:
    config = deps.get("config_runt")
    return str(getattr(config, "modo", "mock") or "mock")


def _placa_legible_runt(redacciones_por_id: dict[str, dict[str, Any]]) -> str | None:
    """Placa objetivo legible de la corrida, o ``None`` (fail-closed)."""
    for redaccion in (redacciones_por_id or {}).values():
        if not isinstance(redaccion, dict):
            continue
        entrega = redaccion.get("ocr_entrega")
        if isinstance(entrega, dict) and entrega.get("estado") == "entregada":
            placa = normalizar_placa_simulada(entrega.get("texto"))
            if placa is not None:
                return placa
    return None


def _persistir_ficha_runt(
    deps: dict[str, Callable[..., Any]], reporte_id: Any, ficha: dict[str, Any],
) -> str:
    """Persiste la ficha minimizada (UPDATE-only); nunca interrumpe la corrida.

    Devuelve el estado del puerto (``actualizada``/``sin_fila``) o un código
    saneado (``sin_puerto``/``fallida``/``descartada``) para las métricas de la
    etapa. No registra la ficha, la placa ni ningún valor.
    """
    puerto = deps.get("registrar_ficha_runt")
    if not callable(puerto):
        return "sin_puerto"
    try:
        salida = puerto(
            reporte_id, ficha.get("color"), ficha.get("marca"),
            ficha.get("runt_snapshot"), ficha.get("runt_fuente"),
        )
    except Exception as exc:  # noqa: BLE001 — un fallo de persistencia no tumba la corrida
        log.warning("ficha_runt_no_persistida clase=%s", type(exc).__name__)
        return "fallida"
    if isinstance(salida, dict) and salida.get("estado") in {"actualizada", "sin_fila"}:
        return str(salida.get("estado"))
    return "descartada"


def coordinar_runt(
    deps: dict[str, Callable[..., Any]],
    reporte_id: Any,
    placa: str | None,
    placa_legible: bool,
    semilla: int,
    caso: str = CASO_DEFAULT,
    *,
    orden: int = 11,
) -> dict[str, Any]:
    """Orquesta la etapa ``runt`` con el proveedor simulado.

    Sin placa legible NO consulta: emite ``omitida`` (`dato_ausente`) sin llamar
    al generador. Con placa: genera el crudo efímero, lo normaliza (lista blanca
    + L07) y persiste la ficha minimizada; la etapa queda ``ok`` (con o sin
    resultado) o ``fallido`` si el proveedor simulado cae. El caso de discrepancia
    no bifurca: la comparación visual pertenece a CA2. ``estado_registral`` vive
    solo en las métricas/retorno, nunca en la columna.
    """
    inicio = _ahora_iso_utc()
    metricas_base: dict[str, Any] = {
        "fuente": "mock",
        "simulado": True,
        "via_ejecucion": "orquestacion_worker",
    }
    if not placa_legible or not placa:
        return construir_registro_etapa(
            "runt", orden, "omitida",
            iniciado_en=inicio, finalizado_en=_ahora_iso_utc(),
            motivo_omision="dato_ausente",
            metricas={**metricas_base, "resultado": "sin_placa_legible"},
            senales_omitidas=[], senales_fallidas=[], trazabilidad=[],
        )
    try:
        cruda = generar_respuesta_cruda(placa, semilla, caso)
    except RuntMockError as exc:
        return construir_registro_etapa(
            "runt", orden, "fallido",
            iniciado_en=inicio, finalizado_en=_ahora_iso_utc(),
            error=exc.causa,
            metricas={**metricas_base, "caso": caso, "resultado": exc.causa},
            senales_omitidas=[],
            senales_fallidas=[SENAL_RUNT_FICHA],
            trazabilidad=[{
                "productor_id": PRODUCTOR_RUNT_MOCK,
                "modelo_id": None,
                "categoria_fallo": "fallo_productor",
                "duracion_ms": 0.0,
                "intento": 1,
            }],
        )
    ficha = normalizar_ficha(cruda, caso=caso)
    sin_resultado = bool(cruda.get("sin_resultado"))
    persistencia = _persistir_ficha_runt(deps, reporte_id, ficha)
    resultado = "placa_sin_resultado" if sin_resultado else caso
    metricas = {
        **metricas_base,
        "caso": caso,
        "resultado": resultado,
        "persistencia": persistencia,
    }
    complemento = ficha.get("_etapa") if isinstance(ficha.get("_etapa"), dict) else {}
    antiguedad = complemento.get("antiguedad_dias")
    if isinstance(antiguedad, int) and not isinstance(antiguedad, bool):
        metricas["antiguedad_dias"] = antiguedad
    estado_registral = complemento.get("estado_registral")
    if isinstance(estado_registral, dict):
        codigo = estado_registral.get("estado")
        if isinstance(codigo, str) and codigo:
            # Solo el código escalar: la subestructura no entra en `metricas`.
            metricas["estado_registral"] = codigo[:200]
    return construir_registro_etapa(
        "runt", orden, "ok",
        iniciado_en=inicio, finalizado_en=_ahora_iso_utc(),
        metricas=metricas, senales_omitidas=[], senales_fallidas=[],
        trazabilidad=[{
            "productor_id": PRODUCTOR_RUNT_MOCK,
            "modelo_id": None,
            "categoria_fallo": None,
            "duracion_ms": 0.0,
            "intento": 1,
        }],
    )


def _aplicar_runt(
    etapas: list[dict[str, Any]] | None,
    deps: dict[str, Callable[..., Any]],
    trabajo: dict[str, Any],
    redacciones_por_id: dict[str, dict[str, Any]],
    perfil: Any,
    caso: str | None = None,
) -> list[dict[str, Any]]:
    """Reemplaza la etapa ``runt`` por la del puente simulado.

    Solo se invoca con el productor RUNT declarado y en modo ``mock``; añade la
    etapa si el perfil no la listara. Reemplazo, nunca duplicado (una etapa por
    etapa: ``analisis_etapas_uq``).

    Sin ``caso`` explícito (``None``) el caso sale del sorteo reproducible por
    placa+semilla (``pool_auto``); un ``caso`` explícito —incluido
    ``'coincidencia'``— se respeta literal. Las métricas declaran ``pool_auto`` y
    ``caso_auto`` con valores cerrados, sin acarrear la placa.
    """
    lista = list(etapas or [])
    orden = 11
    for item in lista:
        if isinstance(item, dict) and item.get("etapa") == "runt":
            try:
                orden = int(item.get("orden", 11))
            except (TypeError, ValueError):
                orden = 11
            break
    else:
        for idx, etapa in enumerate(getattr(perfil, "pipeline_etapas", None) or (), start=1):
            if etapa == "runt":
                orden = idx
                break
    config = deps.get("config_runt")
    try:
        semilla = int(getattr(config, "semilla_default", 0))
    except (TypeError, ValueError):
        semilla = 0
    placa = _placa_legible_runt(redacciones_por_id)
    # Sin caso explícito el sorteo solo puede correr con placa legible; sin placa
    # la etapa igual queda omitida, así que el caso resuelto es irrelevante.
    caso_auto = caso is None and placa is not None
    if caso is None:
        caso_resuelto = seleccionar_caso_runt(placa, semilla) if placa is not None else CASO_DEFAULT
    else:
        caso_resuelto = caso
    registro = coordinar_runt(
        deps, trabajo.get("reporte_id"), placa, placa is not None, semilla,
        caso_resuelto, orden=orden,
    )
    if isinstance(registro.get("metricas"), dict):
        registro["metricas"]["pool_auto"] = True
        registro["metricas"]["caso_auto"] = caso_auto
    for indice, item in enumerate(lista):
        if isinstance(item, dict) and item.get("etapa") == "runt":
            lista[indice] = registro
            return lista
    lista.append(registro)
    return lista


def _comparador_declarado(perfil: Any) -> bool:
    """``True`` si el perfil declara el VLM innti que alimenta la observación.

    La etapa ``comparador_vehiculo`` no tiene productor de modelo propio (es
    worker-side): su activación acompaña a la capacidad VLM, exactamente igual
    que ``_resolver_vlm_por_evidencia``. Sin el proveedor innti no hay
    observación que comparar, así que la etapa no se añade y los perfiles sin
    VLM (históricos) no cambian.
    """
    productores = getattr(perfil, "productores_por_etapa", {}) or {}
    for etapa in ("clasificacion_vlm", "deteccion"):
        for prod in productores.get(etapa, ()) or ():
            if str(getattr(prod, "modelo_clave", "") or "").startswith("vlm-innti"):
                return True
    return False


def _leer_ficha_objetivo(
    deps: dict[str, Callable[..., Any]], trabajo: dict[str, Any],
) -> dict[str, Any] | None:
    """Ficha registral del vehículo objetivo vía el puerto de lectura, o ``None``.

    Sin puerto, con un fallo de persistencia o con una forma inesperada la
    corrida sigue sin ficha (el comparador queda ``indeterminado``, nunca
    inventa valores). Nunca registra los valores leídos.
    """
    puerto = deps.get("leer_objetivo_vehiculo")
    if not callable(puerto):
        return None
    try:
        ficha = puerto(trabajo.get("reporte_id"))
    except Exception as exc:  # noqa: BLE001 — un fallo de lectura no tumba la corrida
        log.warning("ficha_objetivo_no_leida clase=%s", type(exc).__name__)
        return None
    return ficha if isinstance(ficha, dict) else None


def _ficha_con_datos(ficha: dict[str, Any] | None) -> bool:
    """``True`` si la ficha trae al menos un atributo registral no vacío."""
    if not isinstance(ficha, dict):
        return False
    return any(
        isinstance(ficha.get(clave), str) and ficha.get(clave)
        for clave in ATRIBUTOS
    )


def _observado_vlm(redacciones_por_id: dict[str, dict[str, Any]]) -> dict[str, Any] | None:
    """Atributos observados por el VLM del vehículo objetivo, o ``None``.

    Prefiere la evidencia que produjo la lectura OCR objetivo; si no, la primera
    con una entrega de atributos. Solo lee la entrega ``entregada``: un fallo de
    observación deja el atributo ``indeterminado`` aguas abajo, sin tumbar nada.
    """
    candidato: dict[str, Any] | None = None
    for redaccion in (redacciones_por_id or {}).values():
        if not isinstance(redaccion, dict):
            continue
        entrega = redaccion.get("vlm_atributos")
        if not (isinstance(entrega, dict) and entrega.get("estado") == "entregada"):
            continue
        atributos = entrega.get("atributos")
        if not isinstance(atributos, dict):
            continue
        ocr = redaccion.get("ocr_entrega")
        if isinstance(ocr, dict) and ocr.get("estado") == "entregada":
            return atributos
        if candidato is None:
            candidato = atributos
    return candidato


def _persistir_comparador(
    deps: dict[str, Callable[..., Any]],
    reporte_id: Any,
    observado: dict[str, Any] | None,
    comparacion: dict[str, Any],
) -> str:
    """Persiste observación+comparación (UPDATE-only); nunca interrumpe la corrida.

    Devuelve el estado del puerto (``actualizada``/``sin_fila``) o un código
    saneado (``sin_puerto``/``fallida``/``descartada``) para las métricas de la
    etapa. Nunca registra los valores ni la comparación.
    """
    puerto = deps.get("registrar_comparador_vehiculo")
    if not callable(puerto):
        return "sin_puerto"
    obs = observado if isinstance(observado, dict) else {}
    try:
        salida = puerto(
            reporte_id,
            obs.get("color"), obs.get("marca"), obs.get("clase"),
            obs.get("color_conf"), obs.get("marca_conf"), obs.get("clase_conf"),
            comparacion,
        )
    except Exception as exc:  # noqa: BLE001 — un fallo de persistencia no tumba la corrida
        log.warning("comparador_vehiculo_no_persistido clase=%s", type(exc).__name__)
        return "fallida"
    if isinstance(salida, dict) and salida.get("estado") in {"actualizada", "sin_fila"}:
        return str(salida.get("estado"))
    return "descartada"


def coordinar_comparador(
    deps: dict[str, Callable[..., Any]],
    trabajo: dict[str, Any],
    redacciones_por_id: dict[str, dict[str, Any]],
    *,
    orden: int = 12,
) -> dict[str, Any]:
    """Orquesta la etapa ``comparador_vehiculo`` (orden 12, tras ``runt``).

    Sin ficha ni observación emite ``omitida`` (`dato_ausente`) SIN llamadas a
    VLM/persistencia. Con al menos un lado, compara de forma determinística
    (coincide/discrepa/indeterminado por atributo) y persiste la observación y la
    comparación en la fila objetivo (UPDATE-only). Un fallo de un atributo no
    tumba la etapa: ese atributo queda ``indeterminado``. La etapa queda ``ok``
    cuando corre; la persistencia viaja en las métricas.
    """
    inicio = _ahora_iso_utc()
    metricas_base: dict[str, Any] = {
        "fuente": FUENTE_FICHA_MOCK,
        "simulado": True,
        "via_ejecucion": "orquestacion_worker",
    }
    ficha = _leer_ficha_objetivo(deps, trabajo)
    observado = _observado_vlm(redacciones_por_id)
    if not _ficha_con_datos(ficha) and observado is None:
        return construir_registro_etapa(
            "comparador_vehiculo", orden, "omitida",
            iniciado_en=inicio, finalizado_en=_ahora_iso_utc(),
            motivo_omision="dato_ausente",
            metricas={**metricas_base, "resultado": "sin_ficha_ni_observacion"},
            senales_omitidas=[], senales_fallidas=[], trazabilidad=[],
        )
    comparacion = comparar_atributos(
        observado or {}, ficha or {}, umbral_conf=UMBRAL_CONF_OBSERVADO,
    )
    persistencia = _persistir_comparador(
        deps, trabajo.get("reporte_id"), observado, comparacion,
    )
    # `metricas` exige escalares (resultado_antifraude.v1): el desglose por
    # atributo viaja como string determinístico, no como dict/lista.
    resultado = ",".join(
        f"{atributo}={comparacion[atributo].get('resultado')}"
        for atributo in ATRIBUTOS
        if isinstance(comparacion.get(atributo), dict)
    )
    metricas = {
        **metricas_base,
        "fuente_ficha": FUENTE_FICHA_MOCK,
        "resultado": resultado[:200],
        "discrepancias": ",".join(atributos_discrepantes(comparacion))[:200],
        "persistencia": persistencia,
    }
    return construir_registro_etapa(
        "comparador_vehiculo", orden, "ok",
        iniciado_en=inicio, finalizado_en=_ahora_iso_utc(),
        metricas=metricas, senales_omitidas=[], senales_fallidas=[], trazabilidad=[],
    )


def _aplicar_comparador(
    etapas: list[dict[str, Any]] | None,
    deps: dict[str, Callable[..., Any]],
    trabajo: dict[str, Any],
    redacciones_por_id: dict[str, dict[str, Any]],
    perfil: Any = None,
) -> list[dict[str, Any]]:
    """Reemplaza (o añade) la etapa ``comparador_vehiculo`` tras ``runt``.

    La etapa es worker-side: el pipeline no la declara, así que se añade con
    ``orden`` 12 (o el que ya traiga un registro previo). Reemplazo, nunca
    duplicado (``analisis_etapas_uq``).
    """
    lista = list(etapas or [])
    orden = 12
    for item in lista:
        if isinstance(item, dict) and item.get("etapa") == "comparador_vehiculo":
            try:
                orden = int(item.get("orden", 12))
            except (TypeError, ValueError):
                orden = 12
            break
    else:
        for idx, etapa in enumerate(getattr(perfil, "pipeline_etapas", None) or (), start=1):
            if etapa == "comparador_vehiculo":
                orden = idx
                break
    registro = coordinar_comparador(
        deps, trabajo, redacciones_por_id, orden=orden,
    )
    for indice, item in enumerate(lista):
        if isinstance(item, dict) and item.get("etapa") == "comparador_vehiculo":
            lista[indice] = registro
            return lista
    lista.append(registro)
    return lista


def _reemitir_etapa_worker(
    etapa: str,
    registro: dict[str, Any],
    redacciones_por_id: dict[str, dict[str, Any]],
    perfil: Any,
    persistencias_ok: dict[str, dict[str, str]],
) -> dict[str, Any] | None:
    """Re-emite una etapa omitida como `ok`/`fallido` según la evidencia real.

    Un intento ``obtenida`` que no se persistió (descarte o puerto ausente) es
    una corrección a ``fallido``, no una omisión: la etapa nunca debe quedar
    silenciada como ``omitida/desactivada_por_configuracion``.
    """
    declaracion = _decl_worker(perfil, etapa)
    if declaracion is None:
        return None
    obtenida = False
    intentada_fallida = False
    entrega_fallida: Any = None
    motivo_persistencia: str | None = None
    for eid, redaccion in (redacciones_por_id or {}).items():
        if not isinstance(redaccion, dict):
            continue
        motivo: Any = None
        if etapa == "ocr_placa":
            intento = redaccion.get("intento_placa")
            persistido = True  # la lectura se persiste en el loop de redacción
            entrega = redaccion.get("ocr_entrega")
        elif etapa == "clasificacion_vlm":
            intento = redaccion.get("intento_clasificacion")
            persistencia = persistencias_ok.get(eid) or {}
            persistido = persistencia.get("clasificacion") == "ok"
            motivo = persistencia.get("clasificacion_motivo")
            entrega = redaccion.get("vlm_clasificacion")
        else:
            intento = redaccion.get("intento_deteccion")
            persistencia = persistencias_ok.get(eid) or {}
            persistido = persistencia.get("detecciones") == "ok"
            motivo = persistencia.get("detecciones_motivo")
            entrega = redaccion.get("vlm_detecciones")
        if intento == "obtenida" and persistido:
            obtenida = True
        elif etapa != "ocr_placa" and (
            intento == "sin_resultado" or (intento == "obtenida" and not persistido)
        ):
            intentada_fallida = True
            entrega_fallida = entrega_fallida if entrega_fallida is not None else entrega
            if isinstance(motivo, str) and motivo and not motivo_persistencia:
                motivo_persistencia = motivo
    metricas = dict(registro.get("metricas") or {})
    metricas["via_ejecucion"] = "orquestacion_worker"
    if obtenida:
        return construir_registro_etapa(
            etapa, int(registro.get("orden", 1)), "ok",
            iniciado_en=registro.get("iniciado_en"),
            finalizado_en=registro.get("finalizado_en"),
            motivo_omision=None, error=None, metricas=metricas,
            senales_omitidas=[], senales_fallidas=[],
            trazabilidad=registro.get("trazabilidad"),
        )
    if intentada_fallida:
        categoria = _categoria_fallo_vlm(entrega_fallida)
        if motivo_persistencia:
            metricas["motivo_persistencia"] = motivo_persistencia
        trazabilidad = [{
            "productor_id": str(getattr(declaracion, "productor_id", "") or etapa),
            "modelo_id": getattr(declaracion, "modelo_id", None),
            "categoria_fallo": categoria,
            "duracion_ms": 0.0,
            "intento": 1,
        }]
        return construir_registro_etapa(
            etapa, int(registro.get("orden", 1)), "fallido",
            iniciado_en=registro.get("iniciado_en"),
            finalizado_en=registro.get("finalizado_en"),
            error=categoria, metricas=metricas,
            senales_omitidas=[], senales_fallidas=list(_SENALES_FALLIDAS_VLM.get(etapa, [])),
            trazabilidad=trazabilidad,
        )
    return None


def _corregir_etapas_worker(
    etapas: list[dict[str, Any]] | None,
    redacciones_por_id: dict[str, dict[str, Any]],
    perfil: Any,
    persistencias_ok: dict[str, dict[str, str]],
) -> list[dict[str, Any]]:
    """Corrige SOLO `ocr_placa`/`clasificacion_vlm`/`deteccion` omitidas por config.

    No toca otras etapas ni compuertas: re-emite por el constructor canónico con
    la `trazabilidad` preservada y `metricas.via_ejecucion="orquestacion_worker"`.
    """
    salida: list[dict[str, Any]] = []
    for registro in etapas or []:
        if not isinstance(registro, dict):
            salida.append(registro)
            continue
        etapa = str(registro.get("etapa"))
        if (
            etapa not in _ETAPAS_VLM_WORKER
            or registro.get("estado") != "omitida"
            or registro.get("motivo_omision") != "desactivada_por_configuracion"
        ):
            salida.append(registro)
            continue
        corregida = _reemitir_etapa_worker(
            etapa, registro, redacciones_por_id, perfil, persistencias_ok,
        )
        salida.append(corregida if corregida is not None else registro)
    return salida


def procesar_corrida(deps: dict[str, Callable[..., Any]]) -> DecisionCierre:
    """Orquesta una corrida con dependencias inyectadas (puertos, sin SQL directo).

    deps: tomar_analisis, perfil_por_id, registrar_acceso, descargar_origen,
    buscar_vecinos, llamar_pixelguard, validar (default validar_resultado),
    persistir, completar, reintentar, marcar_incompleto, latir.
    """
    tomar = deps["tomar_analisis"]
    trabajo = tomar()
    if trabajo is None:
        return DecisionCierre("vacía", "cola_vacia", "cola sin trabajos disponibles")
    analisis_id = trabajo["analisis_id"]
    intento = int(trabajo.get("intento", 0))
    try:
        perfil = deps["perfil_por_id"](trabajo["perfil_ejecucion_id"])
        requiere_contexto_geotemporal = perfil_requiere_contexto_geotemporal_reporte(perfil)
        if requiere_contexto_geotemporal:
            faltantes = [
                nombre
                for nombre in (
                    "obtener_contexto_geotemporal_reporte",
                    "coordinar_contexto",
                    "persistir_contexto_geotemporal_reporte",
                )
                if not callable(deps.get(nombre))
            ]
            if faltantes:
                raise ResultadoRechazado(
                    CODIGO_CONTEXTO_GEOTEMPORAL_NO_CONFIGURADO,
                    "puertos de contexto geotemporal no configurados: " + ", ".join(faltantes),
                    analisis_id,
                    trabajo.get("reporte_id"),
                )
        for evidencia_id in trabajo.get("evidencia_ids", []) or []:
            deps["registrar_acceso"](evidencia_id, "analisis")
        originales = deps["descargar_origen"](trabajo.get("evidencia_ids", []) or [])
        mediciones = None
        metadatos: list[dict[str, Any]] = []
        metricas_deterministicas: dict[str, Any] = {}
        resumenes_deterministicos: list[dict[str, Any]] = []
        origen_corrida = "simulado"
        if "inspeccionar_integridad" in deps:
            metadatos = deps.get("metadatos_por_evidencia", lambda _ids: [])(
                trabajo.get("evidencia_ids", []) or []
            )
            origenes = deps.get("origenes_por_evidencia")
            origenes = (origenes(trabajo.get("evidencia_ids", []) or [])
                         if origenes is not None else None)
            inspeccionar = deps["inspeccionar_integridad"]
            if origenes is None:
                hechos = inspeccionar(originales, metadatos)
            else:
                hechos = inspeccionar(originales, metadatos, origenes_dato=origenes)
            for hecho in hechos:
                if hecho.estado in {"ausente", "ilegible", "incompatible"}:
                    raise OriginalInvalido("original no válido para la corrida")
                if hecho.estado == "transitorio":
                    raise AccesoTransitorio("original no disponible temporalmente")
            mediciones = {}
            mediciones_para_estados: dict[str, list[dict[str, Any]]] = {}
            evidencias_ids = trabajo.get("evidencia_ids", []) or []
            for idx, (eid, hecho) in enumerate(zip(evidencias_ids, hechos)):
                # Estas son señales determinísticas, no de productores configurables.
                # Se evalúan antes del pipeline y el gate fijo bloquea si fallan.
                evaluadas_integridad = evaluar_integridad(hecho)
                mediciones[eid] = list(evaluadas_integridad)

                # Obtener metadatos de esta evidencia
                metadatos_eid = metadatos[idx] if idx < len(metadatos or []) else None
                bytes_original = originales[idx] if idx < len(originales) else None

                # Captura siempre materializa hash_coincide; el perfil vigente
                # debe aportar la configuración explícita, sin defaults ocultos.
                metadatos_eid = metadatos_eid if isinstance(metadatos_eid, dict) else {}
                config_captura = getattr(perfil, "captura", None)
                if config_captura is None:
                    raise ResultadoRechazado(
                        CODIGO_BLOQUEANTE,
                        "perfil sin pipeline.captura para gate fijo",
                        analisis_id,
                        trabajo.get("reporte_id"),
                    )
                hash_recibido = (
                    hashlib.sha256(bytes_original).hexdigest()
                    if isinstance(bytes_original, bytes) else None
                )
                hechos_captura = {
                    "origen_captura": metadatos_eid.get("origen_captura"),
                    "cliente_version": metadatos_eid.get("cliente_version"),
                    "hash_cliente": metadatos_eid.get("hash_cliente"),
                    "hash_servidor": metadatos_eid.get("hash_servidor"),
                    "hash_recibido": hash_recibido,
                    "gps_lat": metadatos_eid.get("gps_lat"),
                    "gps_lon": metadatos_eid.get("gps_lon"),
                    "hora_recepcion_servicio": metadatos_eid.get("hora_recepcion_servicio"),
                    "capturado_en": metadatos_eid.get("capturado_en"),
                    "precision_gps_m": metadatos_eid.get("precision_gps_m"),
                }
                meds_captura = evaluar_captura(hechos_captura, config_captura)
                mediciones[eid].extend(meds_captura)

                resumen_evidencia: dict[str, Any] = {
                    "evidencia_id": eid,
                    "integridad_verificada": True,
                }

                # Evaluar EXIF si hay adaptador disponible
                if "extraer_exif_saneado" in deps and bytes_original:
                    hechos_exif = deps["extraer_exif_saneado"](
                        bytes_original, origen_dato=hecho.origen_dato
                    )
                    mediciones[eid].extend(evaluar_exif(hechos_exif))
                    if hechos_exif.estado_fuente != "fallida":
                        resumen_evidencia["exif_saneado"] = {
                            clave: valor
                            for clave, valor in hechos_exif.model_dump().items()
                            if clave not in {"estado_fuente", "motivo_fallo"}
                            and valor is not None
                        }
                        # En la primera corrida la columna aún está vacía: el EXIF
                        # recién saneado alimenta el insumo `metadatos` de la etapa
                        # que mide exif_gps_desvio.
                        if metadatos_eid.get("exif_saneado") is None:
                            metadatos_eid["exif_saneado"] = resumen_evidencia["exif_saneado"]
                            if idx < len(metadatos or []):
                                metadatos[idx] = metadatos_eid

                # Evaluar C2PA si hay adaptador disponible
                if "verificar_c2pa" in deps and bytes_original:
                    hechos_c2pa = deps["verificar_c2pa"](
                        bytes_original, origen_dato=hecho.origen_dato
                    )
                    mediciones[eid].extend(evaluar_c2pa(hechos_c2pa))
                    if hechos_c2pa.estado_verificacion != "fallida":
                        resumen_evidencia["c2pa"] = {
                            clave: valor
                            for clave, valor in hechos_c2pa.model_dump().items()
                            if clave != "estado_verificacion" and valor is not None
                        }

                # Gate fijo exacto, independiente de política, veto y pesos.
                gate_fijo = {
                    med["clave"]: med
                    for med in mediciones[eid]
                    if med["clave"] in SENALES_BLOQUEO_FIJO
                }
                if set(gate_fijo) != SENALES_BLOQUEO_FIJO:
                    faltantes = SENALES_BLOQUEO_FIJO - set(gate_fijo)
                    raise ResultadoRechazado(
                        CODIGO_BLOQUEANTE,
                        f"señales bloqueantes no calculables: {', '.join(sorted(faltantes))}",
                        analisis_id,
                        trabajo.get("reporte_id"),
                    )
                for clave, med in gate_fijo.items():
                    if med.get("estado") != "evaluada" or med.get("valor_bool") is not True:
                        raise ResultadoRechazado(
                            CODIGO_BLOQUEANTE,
                            f"señal bloqueante {clave} no evaluada como True",
                            analisis_id,
                            trabajo.get("reporte_id"),
                        )

                mediciones_para_estados[eid] = list(mediciones[eid])
                resumenes_deterministicos.append(resumen_evidencia)
                # Compatibilizar con perfil para el pipeline
                mediciones[eid] = mediciones_compatibles_con_perfil(mediciones[eid], perfil)

            metricas_deterministicas = metricas_estados_familias(
                mediciones_para_estados
            )
            horas = [
                med.get("valor_bool") is True
                for meds in mediciones_para_estados.values()
                for med in meds
                if med.get("clave") == "hora_recepcion_servicio_confiable"
            ]
            if horas:
                metricas_deterministicas["hora_recepcion_servicio_confiable"] = all(horas)
            origen_corrida = origen_dato_corrida([hecho.origen_dato for hecho in hechos])
            # Declaración temprana: el origen se registra apenas se conoce, antes de
            # cualquier rama que pueda fallar o retornar. Un fallo posterior conserva
            # el origen ya declarado; un fallo aquí no tumba la corrida (sub-reporta).
            _declarar_origen_corrida(deps, analisis_id, origen_corrida)
        # NeuralMask/EgoBlur precede PixelGuard. Cada evidencia tiene su propio
        # estado: un fallo no interrumpe la preparación de las restantes, pero
        # tampoco permite cerrar la corrida con un score parcial.
        evidencias_ids = trabajo.get("evidencia_ids", []) or []
        redacciones = []
        redacciones_por_id = {}
        fallos_redaccion = []
        modelos_por_etapa = getattr(perfil, "modelos_por_etapa", {}) or {}
        modelo_redaccion = modelos_por_etapa.get("redaccion") or trabajo.get("modelo_id")
        originales_por_id = dict(zip(evidencias_ids, originales))
        # Ubicación objetivo de la redacción, fail-closed: sin puerto, sin fila
        # o con bbox inválida no se pasa la clave y `decidir_regiones` oculta
        # todas las placas (incluida la del objetivo). El arnés puede inyectar el
        # mapa directo para no tocar la base.
        placa_objetivo_por_evidencia = _resolver_placa_objetivo(
            deps, trabajo, evidencias_ids
        )
        # Lectura OCR fail-closed: solo con la composición habilitada se arma el
        # consumidor por evidencia (una sola vez, sobre la derivada protegida).
        # Sin puerto, apagado o sin ubicación objetivo utilizable no hay clave y
        # `coordinar_redaccion` recibe `ocr_consumidor=None` (cero llamadas).
        ocr_por_evidencia = _resolver_ocr_por_evidencia(
            deps, trabajo, evidencias_ids, placa_objetivo_por_evidencia
        )
        # VLM fail-closed: la misma derivada redactada alimenta clasificación y
        # detección en el puente post-boundary. Sin declaración innti, sin
        # credencial o con destino no aprobado no hay consumidor (cero llamadas).
        vlm_por_evidencia = _resolver_vlm_por_evidencia(
            deps, trabajo, evidencias_ids, perfil
        )
        # The port is opt-in for legacy unit harnesses; production composition
        # and the contractual E2E test inject it explicitly.
        if "coordinar_redaccion" in deps:
            coord = deps["coordinar_redaccion"]
            for evidencia_id in evidencias_ids:
                try:
                    if evidencia_id in ocr_por_evidencia:
                        # El intento de completar la lectura arranca sin acción del
                        # validador; se deja constancia «en curso» por si la corrida
                        # se interrumpe antes de tener resultado (CA §3.1). La línea
                        # de diagnóstico marca que el proveedor fue llamado.
                        log.info(
                            "proveedor_llamado analisis=%s evidencia=%s",
                            analisis_id, evidencia_id,
                        )
                        _registrar_intento_placa(
                            deps, trabajo, analisis_id, evidencia_id, "en_curso",
                            placa_objetivo_por_evidencia,
                        )
                    redaccion = coord(
                        evidencia_id, originales_por_id[evidencia_id],
                        modelo_id=modelo_redaccion,
                        detecciones=deps.get("detecciones_por_evidencia", {}).get(evidencia_id)
                        if isinstance(deps.get("detecciones_por_evidencia"), dict) else None,
                        vehiculos=deps.get("vehiculos_por_evidencia", {}).get(evidencia_id)
                        if isinstance(deps.get("vehiculos_por_evidencia"), dict) else None,
                        placa_objetivo_bbox=placa_objetivo_por_evidencia.get(evidencia_id),
                        detector=deps.get("detector"),
                        consultar_derivada=deps.get("consultar_derivada"),
                        escribir_derivada=deps.get("escribir_derivada"),
                        confirmar_registro=deps.get("confirmar_registro"),
                        ocr_consumidor=ocr_por_evidencia.get(evidencia_id),
                        vlm_consumidor=vlm_por_evidencia.get(evidencia_id),
                        # Reintento de lectura sobre la derivada ya publicada
                        # (devolución): solo la composición lo inyecta; sin la
                        # clave el reuso queda como antes (arneses legacy).
                        descargar_derivada=deps.get("descargar_derivada"),
                        ref_ejecucion=f"{analisis_id}:{evidencia_id}",
                        marcar_derivada_verificada=deps.get("marcar_derivada_verificada"),
                    )
                    redacciones.append(redaccion)
                    redacciones_por_id[evidencia_id] = redaccion
                    _persistir_lectura_placa(
                        deps, trabajo, analisis_id, evidencia_id, redaccion,
                        placa_objetivo_por_evidencia,
                    )
                except CorridaAbortada:
                    # Plazo agotado o posesión perdida: no es un fallo de la evidencia.
                    raise
                except Exception as exc:  # noqa: BLE001
                    fallos_redaccion.append((evidencia_id, exc))

        # El contexto geotemporal es una precondición común a la corrida, no a cada evidencia.
        # Debe quedar adquirido, validado y confirmado antes de cualquier rama
        # que pueda ejecutar PixelGuard, incluida la persistencia parcial.
        contexto_reporte: dict[str, Any] | None = None
        if requiere_contexto_geotemporal:
            obtener_contexto = deps["obtener_contexto_geotemporal_reporte"]
            datos_contexto = obtener_contexto(analisis_id)
            contexto_reporte = deps["coordinar_contexto"](datos_contexto)
            if not isinstance(contexto_reporte, dict):
                raise ResultadoRechazado(
                    CODIGO_RESULTADO_INVALIDO,
                    "contexto_geotemporal_reporte_forma_invalida",
                    analisis_id,
                    trabajo.get("reporte_id"),
                )
            try:
                from ..contexto import validar_contexto
                validar_contexto(contexto_reporte)
            except Exception as exc:  # noqa: BLE001 - safe public code below
                raise ResultadoRechazado(
                    CODIGO_RESULTADO_INVALIDO,
                    "contexto_geotemporal_reporte_contrato_invalido",
                    analisis_id,
                    trabajo.get("reporte_id"),
                ) from exc
            confirmacion = deps["persistir_contexto_geotemporal_reporte"](
                analisis_id, contexto_reporte
            )
            if not isinstance(confirmacion, dict) or (
                confirmacion.get("estado")
                not in {"insertado", "actualizado", "conservado"}
                or confirmacion.get("reporte_id") is None
            ):
                raise ResultadoRechazado(
                    CODIGO_RESULTADO_INVALIDO,
                    "contexto_geotemporal_reporte_confirmacion_invalida",
                    analisis_id,
                    trabajo.get("reporte_id"),
                )
            _latir(deps, analisis_id)

        if fallos_redaccion:
            # Un puerto abortado dentro de la redacción llega envuelto como fallo
            # de NeuralMask: el aborto de la corrida manda sobre ese fallo.
            abortada = _abortada(deps)
            if abortada is not None:
                raise abortada
            tratamientos = []
            for evidencia_id, exc in fallos_redaccion:
                accion_evidencia = decidir_tratamiento(exc)
                codigo_evidencia = getattr(exc, "codigo", CODIGO_REINTENTABLE)
                log.warning(
                    "redaccion_fallida analisis=%s evidencia=%s accion=%s %s",
                    analisis_id, evidencia_id, accion_evidencia, describir_error(exc),
                )
                mensaje_evidencia = _sanear(getattr(exc, "mensaje", str(exc)))
                tratamientos.append((accion_evidencia, codigo_evidencia, mensaje_evidencia))
                registrar_fallo = deps.get("registrar_fallo")
                if registrar_fallo is not None:
                    try:
                        registrar_fallo(
                            analisis_id, trabajo.get("reporte_id"), evidencia_id,
                            codigo_evidencia, mensaje_evidencia,
                            etapa="redaccion", componente="NeuralMask",
                            accion=accion_evidencia,
                        )
                    except TypeError:
                        try:
                            registrar_fallo(
                                analisis_id, trabajo.get("reporte_id"), codigo_evidencia,
                                _sanear(f"evidencia {evidencia_id}: {mensaje_evidencia}"),
                            )
                        except TypeError:
                            registrar_fallo(evidencia_id, codigo_evidencia, mensaje_evidencia)
            accion = (
                "marcar_analisis_incompleto"
                if any(item[0] == "marcar_analisis_incompleto" for item in tratamientos)
                else "reintentar_analisis"
            )
            codigo = next((item[1] for item in tratamientos if item[0] == accion), tratamientos[0][1])
            mensajes = "; ".join(
                f"evidencia {evidencia_id}: {mensaje}"
                for (evidencia_id, _exc), (_accion, _codigo, mensaje)
                in zip(fallos_redaccion, tratamientos)
            )
            mensaje = _sanear(mensajes)
            # Las evidencias válidas siguen hasta PixelGuard. El resultado que
            # produzca esta pasada solo puede alimentar persistencia parcial:
            # nunca se valida ni se emite un score/cierre global incompleto.
            validas_ids = [eid for eid in evidencias_ids if eid in redacciones_por_id]
            if validas_ids:
                mediciones_validas = (
                    {eid: mediciones[eid] for eid in validas_ids if eid in mediciones}
                    if mediciones is not None else None
                )
                preparar = deps.get("preparar_duplicados")
                ca4_activo = "sha256_dup" in getattr(perfil, "umbrales", {})
                contextos_validos = None
                if ca4_activo and callable(preparar):
                    metas_validas = [
                        metadatos[evidencias_ids.index(eid)]
                        for eid in validas_ids
                        if evidencias_ids.index(eid) < len(metadatos or [])
                    ]
                    contextos_validos = preparar(
                        validas_ids,
                        [originales_por_id[eid] for eid in validas_ids],
                        perfil,
                        metas_validas,
                    )
                    vecinos_validos = [
                        candidato
                        for contexto in contextos_validos.values()
                        for candidato in (contexto.get("vecinos", {}).get("candidatos", [])
                                          if isinstance(contexto.get("vecinos"), dict) else [])
                    ]
                else:
                    vecinos_validos = deps["buscar_vecinos"](validas_ids)
                if contexto_reporte is not None:
                    if contextos_validos is None:
                        contextos_validos = {}
                    for evidencia_id in validas_ids:
                        contextos_validos.setdefault(evidencia_id, {})[
                            "contexto"
                        ] = contexto_reporte
                productores_parciales = None
                fabrica = deps.get("productores_por_etapa")
                if ca4_activo and fabrica is not None:
                    productores_parciales = (
                        fabrica(perfil) if callable(fabrica) else fabrica
                    )
                kwargs_parcial: dict[str, Any] = {}
                if contextos_validos is not None:
                    kwargs_parcial["contextos_por_evidencia"] = contextos_validos
                    kwargs_parcial["intento"] = intento
                if productores_parciales is not None:
                    kwargs_parcial["productores"] = productores_parciales
                parcial = deps["llamar_pixelguard"](
                    [originales_por_id[eid] for eid in validas_ids],
                    vecinos_validos, perfil, mediciones_validas,
                    origen_corrida if "inspeccionar_integridad" in deps else "simulado",
                    **kwargs_parcial,
                )
                if isinstance(parcial, dict):
                    parcial["artefactos"] = [
                        artefacto for eid in validas_ids
                        for artefacto in redacciones_por_id[eid].get("artefactos", [])
                    ]
                    # La persistencia parcial es un puerto productivo obligatorio
                    # cuando hay evidencias validas; sus errores deben propagar.
                    deps["persistir_parcial"](parcial, trabajo, perfil, validas_ids)
                    _persistir_etapas_cierre(deps, analisis_id, parcial.get("etapas"))
            log.warning(
                "corrida_cerrada_por_redaccion analisis=%s accion=%s codigo=%s "
                "evidencias_fallidas=%d evidencias_validas=%d",
                analisis_id, accion, sanear_log(codigo, 80),
                len(fallos_redaccion), len(validas_ids),
            )
            if accion == "marcar_analisis_incompleto":
                deps["marcar_incompleto"](analisis_id, codigo, mensaje)
            else:
                deps["reintentar"](analisis_id, codigo, mensaje)
            return DecisionCierre(accion, codigo, mensaje, backoff_para_intento(max(intento, 0)))

        # CA5: el checkpoint de embeddings se confirma antes de cualquier
        # búsqueda. Las huellas presentes se reutilizan sin inferencia.
        embeddings_reutilizados: list[dict[str, Any]] | None = None
        contextos_ca5: dict[str, dict[str, Any]] = {}
        declaraciones_embeddings = getattr(perfil, "productores_por_etapa", {}).get("embeddings", ())
        if any(d.productor_id == "dinov2_embeddings" or d.modelo_id == "embedding-dinov2-base-f9e44c8"
               for d in declaraciones_embeddings):
            embeddings_reutilizados, contextos_ca5 = _preparar_embeddings_ca5(
                deps, trabajo, perfil, originales, metadatos,
            )

        # Vecinos: intentar primero; en fallo del puerto, NO emitir como
        # "sin coincidencias". Las señales de familia `duplicado` se materializan
        # como `fallida` con motivo `recurso_no_accesible` (lo hace el pipeline
        # al ejecutar el productor sin `vecinos` autorizado con motivo de fallo).
        vecinos: list[dict[str, Any]] = []
        vecinos_ok = True
        preparar = deps.get("preparar_duplicados")
        ca4_activo = "sha256_dup" in getattr(perfil, "umbrales", {})
        contextos_preparados: dict[str, dict[str, Any]] | None = None
        if ca4_activo and callable(preparar):
            contextos_preparados = preparar(
                evidencias_ids, originales, perfil, metadatos
            )
            vecinos = [
                candidato
                for contexto in contextos_preparados.values()
                for candidato in (contexto.get("vecinos", {}).get("candidatos", [])
                                  if isinstance(contexto.get("vecinos"), dict) else [])
            ]
        elif deps.get("buscar_vecinos") is not None:
            try:
                vecinos = deps["buscar_vecinos"](evidencias_ids)
            except Exception as exc:  # noqa: BLE001
                vecinos_ok = False
                codigo_v = getattr(exc, "codigo", "vecinos_no_disponibles")
                mensaje_v = _sanear(getattr(exc, "mensaje", str(exc)))
                registrar = deps.get("registrar_fallo")
                if registrar is not None:
                    try:
                        registrar(
                            analisis_id, trabajo.get("reporte_id"),
                            None, codigo_v, mensaje_v,
                            etapa="duplicados", componente="BuscarVecinos",
                            accion="marcar_analisis_incompleto",
                        )
                    except TypeError:
                        try:
                            registrar(
                                analisis_id, trabajo.get("reporte_id"),
                                codigo_v, mensaje_v,
                            )
                        except TypeError:
                            registrar(None, codigo_v, mensaje_v)

        # Construir `productores` desde el perfil + callables inyectados.
        # Si el caller no inyecta `productores_por_etapa` (mapa etapa → callable),
        # el adaptador del worker conserva el flujo legacy (ejecutores).
        productores_inyectados = deps.get("productores_por_etapa")
        productores_para_pipeline: dict[str, list[Any]] = {}
        productores_callables_legado: dict[str, Callable[[], dict[str, Any]]] = {}
        inyectados: dict[str, list[Any]] = {}
        if callable(productores_inyectados) or isinstance(
            productores_inyectados, dict
        ):
            try:
                inyectados = (
                    productores_inyectados(perfil)
                    if callable(productores_inyectados) and not isinstance(
                        productores_inyectados, dict
                    )
                    else productores_inyectados
                ) or {}
            except Exception as exc:
                raise ResultadoRechazado(
                    CODIGO_BLOQUEANTE,
                    f"fábrica de productores no disponible: {_sanear(str(exc))}",
                    analisis_id,
                    trabajo.get("reporte_id"),
                ) from exc
            for etapa, prods in inyectados.items():
                # Si nos pasaron ejecutores simples, los tratamos como legacy.
                if all(callable(p) for p in prods):
                    productores_callables_legado[etapa] = (
                        lambda p=list(prods): _combinar_legacy(p)
                    )
                else:
                    productores_para_pipeline[etapa] = list(prods)

        # Cuando vecinos falla, no silenciamos: declaramos `VecinosInaccesibles`
        # en la familia `duplicado` y exigimos al productor que materialice
        # sus `senales_esperadas` como `fallida` (motivo `recurso_no_accesible`).
        if not vecinos_ok:
            vecinos = []

        # Construir `contextos_por_evidencia` (original, metadatos, vecinos,
        # resultados_previos) para los productores que los requieran.
        resultados_previos: dict[str, list[dict[str, Any]]] = {}
        if mediciones is not None:
            for eid, meds in mediciones.items():
                resultados_previos[eid] = list(meds)
        contextos_por_evidencia: dict[str, dict[str, Any]] = {}
        originales_por_id_list = list(originales or [])
        for i, eid in enumerate(evidencias_ids):
            if contextos_preparados is not None and eid in contextos_preparados:
                contexto = dict(contextos_preparados[eid])
                contexto["resultados_previos"] = list(resultados_previos.get(eid, []))
                if eid in contextos_ca5:
                    contexto["near_duplicates"] = contextos_ca5[eid]
                if contexto_reporte is not None:
                    contexto["contexto"] = contexto_reporte
                contextos_por_evidencia[eid] = contexto
                continue
            vecinos_contexto: Any = vecinos
            if ca4_activo:
                # Legacy neighbors lack the structured hash contract. Preserve
                # the failure explicitly instead of manufacturing false.
                vecinos_contexto = {
                    "estado": "no_evaluable",
                    "candidatos": [],
                    "phash_actual": None,
                }
            contextos_por_evidencia[eid] = {
                "original": (
                    originales_por_id_list[i]
                    if i < len(originales_por_id_list) else b""
                ),
                "metadatos": (
                    metadatos[i]
                    if i < len(metadatos) else None
                ),
                "vecinos": vecinos_contexto,
                "resultados_previos": dict(resultados_previos.get(eid, {}))
                if isinstance(resultados_previos.get(eid), dict)
                else list(resultados_previos.get(eid, [])),
            }
            if contexto_reporte is not None:
                contextos_por_evidencia[eid]["contexto"] = contexto_reporte
            if eid in contextos_ca5:
                contextos_por_evidencia[eid]["near_duplicates"] = contextos_ca5[eid]

        # Metadatos de trazabilidad para los productores remotos: origen del
        # dato, evidencia y corrida. No incluyen bytes, rutas ni credenciales.
        for i, eid in enumerate(evidencias_ids):
            contexto_evidencia = contextos_por_evidencia.setdefault(eid, {})
            contexto_evidencia.setdefault("origen_dato", origen_corrida)
            contexto_evidencia.setdefault("evidencia_id", eid)
            contexto_evidencia.setdefault("analisis_id", analisis_id)

        _latir(deps, analisis_id)
        # Calidad VLM: medición de entrada pre-pipeline (peso 0). El puente ya
        # corrió; un dict nuevo por evidencia evita mutar el de entrada y la
        # colisión con los stubs diferidos (que emiten mediciones vacías).
        mediciones = _inyectar_calidad_vlm(
            mediciones, redacciones_por_id, perfil, origen_dato=origen_corrida,
        )
        llamar_pixelguard = deps["llamar_pixelguard"]
        # `inspeccionar_integridad` se conserva como discriminador de la
        # nueva vs. la antigua composición. Si no se inyecta, se usa la ruta
        # legacy (sin productores multi-productor ni intento).
        if "inspeccionar_integridad" in deps:
            # Discriminar modo multi-productor vs legacy según lo inyectado.
            if productores_para_pipeline or (
                inyectados and not productores_callables_legado
            ):
                resultado = llamar_pixelguard(
                    originales, vecinos, perfil, mediciones,
                    origen_corrida,
                    productores=productores_para_pipeline or inyectados,
                    contextos_por_evidencia=contextos_por_evidencia,
                    intento=intento,
                    metricas_deterministicas=metricas_deterministicas,
                    embeddings_reutilizados=embeddings_reutilizados,
                )
            else:
                resultado = llamar_pixelguard(
                    originales, vecinos, perfil, mediciones, origen_corrida,
                    ejecutores=productores_callables_legado or {},
                    intento=intento,
                    metricas_deterministicas=metricas_deterministicas,
                )
        else:
            # Path legacy (sin `inspeccionar_integridad`): argumentos mínimos
            # para `llamar_pixelguard`. Sin mediciones ni intento — el
            # orquestador histórico no conocía el flujo multi-productor ni
            # el intento global explícito.
            resultado = llamar_pixelguard(originales, vecinos, perfil)
        if isinstance(resultado, OutcomeCorrida):
            error = resultado.error.model_dump() if resultado.error is not None else {
                "codigo": "corrida_incompleta", "mensaje": "corrida incompleta"
            }
            mensaje_incompleto = _sanear(error.get("mensaje", "corrida incompleta"))
            log.warning(
                "corrida_incompleta analisis=%s codigo=%s",
                analisis_id, sanear_log(error.get("codigo", "corrida_incompleta"), 80),
            )
            _persistir_etapas_cierre(deps, analisis_id, resultado.etapas)
            deps["marcar_incompleto"](
                analisis_id, error.get("codigo", "corrida_incompleta"), mensaje_incompleto
            )
            return DecisionCierre(
                "marcar_analisis_incompleto",
                error.get("codigo", "corrida_incompleta"),
                mensaje_incompleto,
                backoff_para_intento(max(intento, 0)),
            )
        # Fusión de artefactos por ruta: se conservan los derivados de PixelGuard
        # (p. ej. el mapa forense de splicing) y los de redacción. Una colisión
        # con metadatos distintos es un resultado inválido, nunca un reemplazo
        # silencioso de la lista de PixelGuard. Los artefactos sin `ruta_storage`
        # (dobles de test) se conservan tal cual.
        combinados = list(resultado.get("artefactos", []) or [])
        por_ruta: dict[str, dict[str, Any]] = {
            str(artefacto.get("ruta_storage")): artefacto
            for artefacto in combinados
            if artefacto.get("ruta_storage")
        }
        for redaccion in redacciones:
            for artefacto in redaccion.get("artefactos", []) or []:
                ruta = artefacto.get("ruta_storage")
                if ruta and ruta in por_ruta:
                    if por_ruta[ruta] != artefacto:
                        raise ResultadoInvalido(
                            f"artefactos: colisión con metadatos distintos en {ruta!r}"
                        )
                    continue
                if ruta:
                    por_ruta[ruta] = artefacto
                combinados.append(artefacto)
        resultado["artefactos"] = combinados
        # Reconciliación post-fusión: los artefactos `redactada`/`miniatura` de
        # `coordinar_redaccion` recién existen aquí (se fusionan DESPUÉS de
        # `llamar_pixelguard`), así que el pipeline no pudo verlos. Se re-aplica
        # el helper con los artefactos combinados: `redaccion`/`miniatura`
        # omitidas con evidencia se reportan `ok` (idempotente: las etapas ya
        # `ok` no se retocan). Las señales y el score no se re-chequean aquí
        # (el pipeline ya reconcilió ambos con sus mediciones y el agregado);
        # pasar `{}` no es un atajo: en este punto la única evidencia nueva son
        # los artefactos fusionados.
        etapas_resultado = resultado.get("etapas")
        if isinstance(etapas_resultado, list):
            resultado["etapas"] = reconciliar_etapas_ejecutadas_fuera_de_registro(
                etapas_resultado,
                {},
                combinados,
                None,
                perfil=perfil,
            )
        # VLM: persistencia de clasificación/detecciones y corrección del estado
        # declarado de las tres etapas worker-side, antes de la validación
        # contractual (el constructor canónico mantiene el contrato cerrado).
        persistencias_vlm = _persistir_vlm(
            deps, trabajo, analisis_id, redacciones_por_id, perfil,
        )
        etapas_a_corregir = resultado.get("etapas")
        if isinstance(etapas_a_corregir, list):
            resultado["etapas"] = _corregir_etapas_worker(
                etapas_a_corregir, redacciones_por_id, perfil, persistencias_vlm,
            )
        # RUNT simulado: solo con el productor declarado por el perfil y en modo
        # mock. Reemplaza la etapa por la del puente (crudo efímero → ficha
        # persistida); sin declaración (v10) la etapa conserva el stub omitido.
        if _runt_declarado(perfil) and _runt_modo(deps) == "mock":
            resultado["etapas"] = _aplicar_runt(
                resultado.get("etapas"), deps, trabajo, redacciones_por_id, perfil,
            )
        # Comparador de atributos del vehículo objetivo (CA-runt-comparador-alerta):
        # etapa worker-side, orden 12, activa SOLO si el perfil declara el VLM
        # innti (misma capacidad que alimenta la observación). Sin ficha ni
        # observación → omitida; con al menos un lado compara de forma
        # determinística y persiste en la fila objetivo (UPDATE-only, sin crear fila).
        if _comparador_declarado(perfil):
            resultado["etapas"] = _aplicar_comparador(
                resultado.get("etapas"), deps, trabajo, redacciones_por_id, perfil,
            )
        validador = deps.get("validar", validar_resultado)
        try:
            validador(
                resultado, perfil,
                analisis_id=analisis_id, reporte_id=trabajo.get("reporte_id"),
            )
        except ResultadoRechazado:
            # El rechazo pre-persistencia no debe borrar el recorrido: se
            # conserva el post-mortem por etapas antes de propagar el rechazo.
            _persistir_etapas_cierre(deps, analisis_id, resultado.get("etapas"))
            raise
        persistir_deterministas = deps.get("persistir_senales_deterministicas")
        if persistir_deterministas is not None and resumenes_deterministicos:
            persistir_deterministas(resumenes_deterministicos)
        persistir = deps["persistir"]
        if contexto_reporte is not None:
            persistir(resultado, trabajo, perfil, contexto_reporte)
        else:
            persistir(resultado, trabajo, perfil)
        ejecutar_neurocnt = deps.get("ejecutar_neurocnt")
        if callable(ejecutar_neurocnt):
            cierre_neurocnt = _cierre_neurocnt(deps, ejecutar_neurocnt, trabajo, perfil, analisis_id, intento)
            if cierre_neurocnt is not None:
                return cierre_neurocnt
        deps["completar"](analisis_id)
        return DecisionCierre("completar", "ok", "corrida completada")
    except Exception as exc:  # noqa: BLE001 — el tratamiento operativo decide
        if not isinstance(exc, CorridaAbortada):
            # Un fallo provocado por un puerto abortado (p. ej. envuelto por un
            # adaptador) se cierra como el aborto, no como el fallo derivado.
            exc = _abortada(deps) or exc
        if isinstance(exc, CorridaAbortada) and not exc.cerrable:
            return _abandonar(analisis_id, exc)
        log.warning(
            "corrida_fallida analisis=%s fase=%s %s",
            analisis_id, sanear_log(getattr(exc, "fase", "-"), 40), describir_error(exc),
        )
        accion = decidir_tratamiento(exc)
        if getattr(exc, "fase", None) in {"generacion", "persistencia", "busqueda", "evaluacion"}:
            _registrar_fallo_embedding(deps, trabajo, exc, accion)
        # Sin código propio (p. ej. SenalesInsuficientes de PixelGuard) se usa el de
        # la política única, que reconoce los códigos catalogados en el mensaje.
        codigo = getattr(exc, "codigo", None) or clasificar_error(
            exc, codigo_por_defecto=CODIGO_REINTENTABLE).codigo
        mensaje = _sanear(getattr(exc, "mensaje", str(exc)))
        backoff = backoff_para_intento(max(intento, 0))
        try:
            if accion == "marcar_analisis_incompleto":
                deps["marcar_incompleto"](analisis_id, codigo, mensaje)
            else:
                deps["reintentar"](analisis_id, codigo, mensaje)
        except CorridaAbortada as cierre:
            if cierre.cerrable:
                raise
            return _abandonar(analisis_id, cierre)
        return DecisionCierre(accion, codigo, mensaje, backoff)


def _abortada(deps: dict[str, Callable[..., Any]]) -> CorridaAbortada | None:
    """Aborto vigente de la corrida (plazo, posesión, apagado) si el runtime lo inyecta."""
    verificar = deps.get("verificar_corrida")
    if not callable(verificar):
        return None
    try:
        verificar()
    except CorridaAbortada as exc:
        return exc
    return None


def _latir(deps: dict[str, Callable[..., Any]], analisis_id: Any) -> None:
    """Latido dentro de la corrida; ``False`` = la corrida ya es de otro worker."""
    if deps.get("latir", lambda _aid: None)(analisis_id) is False:
        raise posesion_perdida()


def _abandonar(analisis_id: Any, exc: CorridaAbortada) -> DecisionCierre:
    """La corrida ya no es de este worker (o se liberó al apagar): sin cierre ni escritura."""
    log.warning("corrida_abandonada analisis=%s codigo=%s", analisis_id, exc.codigo)
    return DecisionCierre("abandonar", exc.codigo, exc.codigo)


def _cierre_neurocnt(
    deps: dict[str, Callable[..., Any]],
    ejecutar_neurocnt: Callable[..., Any],
    trabajo: dict[str, Any],
    perfil: Any,
    analisis_id: Any,
    intento: int,
) -> DecisionCierre | None:
    """Ejecuta el subtrabajo NeuroCNT y mapea su desenlace al cierre de la corrida.

    NeuroCNT es una frontera opcional con estado y custodia propios. Un subtrabajo
    terminal —completado, o `fallida_definitiva` (p. ej. candidatas rechazadas)—
    deja el análisis antifraude seguir hacia `completar`: el fallo queda registrado
    en `neurocnt_ejecuciones` y no marca incompleto el antifraude. Un subtrabajo
    vivo (fallo transitorio, posesión perdida, no tomado u otro desenlace) reintenta
    el análisis, porque la base no deja completarlo con un subtrabajo pendiente.
    Solo un registro fallido de forma definitiva, que no deja estado propio donde
    conservar el fallo, marca el análisis incompleto. El subtrabajo nunca escribe
    estados administrativos. Sin hook el comportamiento no cambia.
    """
    resultado = ejecutar_neurocnt(trabajo, perfil)
    if resultado is None:
        return None
    accion = getattr(resultado, "accion", None)
    codigo = getattr(resultado, "codigo", None)
    if not isinstance(codigo, str) or not codigo:
        codigo = "neurocnt_worker_fase_fallida"
    if accion in {"completada", "completada_con_omisiones"}:
        return None
    registrada = getattr(resultado, "ejecucion_id", None) is not None
    if accion == "fallida_definitiva" and registrada:
        log.info("neurocnt_fallo_definitivo_registrado analisis=%s codigo=%s",
                 analisis_id, codigo)
        return None
    mensaje = _sanear(str(getattr(resultado, "mensaje", "") or "subtrabajo NeuroCNT no completado"))
    backoff = backoff_para_intento(max(intento, 0))
    if accion == "fallida_definitiva":
        deps["marcar_incompleto"](analisis_id, codigo, mensaje)
        return DecisionCierre("marcar_analisis_incompleto", codigo, mensaje, backoff)
    deps["reintentar"](analisis_id, codigo, mensaje)
    return DecisionCierre("reintentar_analisis", codigo, mensaje, backoff)


def _sanear(texto: str, max_chars: int = 2000) -> str:
    # Mismas reglas que los logs: URLs firmadas, tokens, correos y placas fuera.
    return sanear_texto(texto, max_chars)


def _combinar_legacy(
    productores: list[Callable[[], dict[str, Any]]],
) -> dict[str, Any]:
    """Combina callables legacy en un dict agregado (metricas + omitidas)."""
    agregado: dict[str, Any] = {"metricas": {}, "senales_omitidas": []}
    omitidas: set[str] = set()
    for prod in productores:
        try:
            producido = prod() or {}
        except Exception as exc:  # noqa: BLE001
            return {
                # Clase, SQLSTATE y código; nunca el mensaje crudo (puede citar
                # rutas, URLs firmadas o datos del reporte).
                "metricas": {"error_legacy": describir_error(exc)[:120]},
                "senales_omitidas": [],
            }
        for k, v in (producido.get("metricas") or {}).items():
            agregado["metricas"].setdefault(k, v)
        for o in producido.get("senales_omitidas") or []:
            if o not in omitidas:
                omitidas.add(o)
                agregado["senales_omitidas"].append(o)
    return agregado
