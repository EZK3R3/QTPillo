"""Composición del cálculo puro y sus etapas; sin red, Storage ni persistencia."""

from __future__ import annotations

import concurrent.futures
import math
import time
from datetime import datetime, timezone
from typing import Any, Callable, Optional

from .contratos import (
    ESTADOS_ETAPA,
    ETAPAS_VALIDAS,
    MOTIVOS_OMISION_ETAPA,
    MOTIVO_FALLO_SENAL,
    CATEGORIAS_FALLO,
    ErrorContractual,
    ProductorEjecutor,
    ResultadoInvalido,
    sanear_texto,
    CorridaIncompleta,
    SenalesInsuficientes,
    ErrorCorrida,
    OutcomeCorrida,
    TrazabilidadProductor,
    validar_forma_resultado,
    MAX_INTENTOS_GLOBAL,
)
from .agregacion import agregar
from .recaptura_freno import (
    aplicar_freno_evidencia,
    foto_confirmada,
    revision_con_freno,
)
from .score import banda_score, calcular_evidencia
from .senales.familia import fusionar_mediciones


def _ahora_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _valor_numerico_medicion(medicion: dict[str, Any]) -> Optional[float]:
    """Valor numérico de una medición evaluada, o None si no es usable en compuerta."""
    valor = medicion.get("valor")
    if isinstance(valor, bool):
        return None
    if isinstance(valor, (int, float)) and math.isfinite(float(valor)):
        return float(valor)
    valor_bool = medicion.get("valor_bool")
    if isinstance(valor_bool, bool):
        return 1.0 if valor_bool else 0.0
    return None


def evaluar_compuerta(condicion: Any, valores: dict[str, float]) -> bool:
    """Evalúa una compuerta senal_condicion.v1 contra valores ya medidos.

    Sin condición (None/{}) → True (etapa incondicional).
    `cualquiera`: OR de cláusulas; `todas`: AND. Operadores gte/lte/gt/lt/eq.
    Clave ausente en valores → la cláusula es False (no hay dato, no se abre).
    """
    if not condicion:
        return True
    if not isinstance(condicion, dict):
        raise ErrorContractual("compuerta: debe ser objeto")
    grupos = []
    for modo in ("cualquiera", "todas"):
        clausulas = condicion.get(modo)
        if clausulas is None:
            continue
        if not isinstance(clausulas, list) or not clausulas:
            raise ErrorContractual(f"compuerta.{modo}: lista no vacía")
        resultados = []
        for claus in clausulas:
            clave = claus.get("clave")
            operador = claus.get("operador")
            umbral = claus.get("valor")
            if operador not in ("gte", "lte", "gt", "lt", "eq"):
                raise ErrorContractual(f"compuerta: operador {operador!r} inválido")
            if clave not in valores:
                resultados.append(False)
                continue
            v = float(valores[clave])
            u = float(umbral)
            resultados.append(
                (v >= u)
                if operador == "gte"
                else (v <= u)
                if operador == "lte"
                else (v > u)
                if operador == "gt"
                else (v < u)
                if operador == "lt"
                else v == u
            )
        grupos.append(any(resultados) if modo == "cualquiera" else all(resultados))
    if not grupos:
        raise ErrorContractual("compuerta: sin cualquiera/todas")
    return all(grupos)


def construir_registro_etapa(
    etapa: str,
    orden: int,
    estado: str,
    iniciado_en: Optional[str] = None,
    finalizado_en: Optional[str] = None,
    motivo_omision: Optional[str] = None,
    error: Optional[str] = None,
    metricas: Optional[dict[str, Any]] = None,
    senales_omitidas: Optional[list[str]] = None,
    senales_fallidas: Optional[list[str]] = None,
    trazabilidad: Optional[list[Any]] = None,
) -> dict[str, Any]:
    """Construye el registro de etapa con campos canónicos.

    `senales_fallidas` y `trazabilidad` son listas: la primera reúne las
    claves de señales que el productor no pudo producir (timeout, salida
    inválida, etc.); la segunda conserva el registro verificable por
    productor (id, modelo, categoría de fallo, duración, intento).
    """
    if etapa not in ETAPAS_VALIDAS:
        raise ResultadoInvalido(f"etapa desconocida: {etapa!r}")
    if estado not in ESTADOS_ETAPA:
        raise ResultadoInvalido(f"etapa {etapa}: estado {estado!r} inválido")
    if not 1 <= orden <= 16:
        raise ResultadoInvalido("etapa.orden: 1..16")
    if estado == "omitida":
        if motivo_omision not in MOTIVOS_OMISION_ETAPA:
            raise ResultadoInvalido(
                f"etapa {etapa}: omitida exige motivo {MOTIVOS_OMISION_ETAPA}"
            )
    elif motivo_omision is not None:
        raise ResultadoInvalido(f"etapa {etapa}: motivo solo si omitida")
    metricas = dict(metricas or {})
    if len(metricas) > 32:
        raise ResultadoInvalido(f"etapa {etapa}: metricas ≤ 32 claves")
    for clave, valor in metricas.items():
        if not clave or not clave[0].islower():
            raise ResultadoInvalido(f"etapa {etapa}: métrica {clave!r} inválida")
        if not isinstance(valor, (int, float, bool, str)) and valor is not None:
            raise ResultadoInvalido(f"etapa {etapa}: métrica {clave!r} debe ser escalar")
        if isinstance(valor, str) and len(valor) > 200:
            raise ResultadoInvalido(f"etapa {etapa}: métrica {clave!r} ≤ 200 chars")

    if senales_fallidas is not None:
        if not isinstance(senales_fallidas, list):
            raise ResultadoInvalido(f"etapa {etapa}: senales_fallidas debe ser lista")
        if len(senales_fallidas) > 32:
            raise ResultadoInvalido(f"etapa {etapa}: senales_fallidas ≤ 32 elementos")

    traz_validada: list[dict[str, Any]] = []
    traz_input = list(trazabilidad or [])
    if len(traz_input) > 16:
        raise ResultadoInvalido(f"etapa {etapa}: trazabilidad ≤ 16 elementos")
    for idx, registro in enumerate(traz_input):
        if isinstance(registro, TrazabilidadProductor):
            traz_validada.append(registro.model_dump())
            continue
        if not isinstance(registro, dict):
            raise ResultadoInvalido(
                f"etapa {etapa}: trazabilidad[{idx}] debe ser objeto o TrazabilidadProductor"
            )
        try:
            traz_validada.append(
                TrazabilidadProductor.model_validate(registro).model_dump()
            )
        except Exception as exc:
            raise ResultadoInvalido(
                f"etapa {etapa}: trazabilidad[{idx}] inválida ({exc})"
            ) from exc

    return {
        "etapa": etapa,
        "orden": orden,
        "estado": estado,
        "iniciado_en": iniciado_en,
        "finalizado_en": finalizado_en,
        "motivo_omision": motivo_omision,
        "error": sanear_texto(error, 2000) if error else None,
        "metricas": metricas,
        "senales_omitidas": list(senales_omitidas or []),
        "senales_fallidas": list(senales_fallidas or []),
        "trazabilidad": traz_validada,
    }


def _materializar_senales_fallidas(
    declaracion: Any,
    motivo: str,
    contextos_por_evidencia: dict[str, dict[str, Any]],
    familias_por_senal: dict[str, str],
) -> tuple[dict[str, list[dict[str, Any]]], list[str]]:
    """Genera mediciones `fallida` por cada `senales_esperadas` y por evidencia.

    Retorna:
      - `mediciones_por_evidencia`: dict[eid, list[medicion]]
      - `lista_senales`: claves materializadas (sin duplicados)
    La medición fallida lleva `estado="fallida"` y `motivo_omision=motivo`, que
    es el contrato para que `calcular_evidencia` la serialice como `fallida`
    sin colapsar en `omitida` y sin aportar al score nominal.
    """
    senales: list[str] = list(declaracion.senales_esperadas)
    lista_senales: list[str] = []
    mediciones: dict[str, list[dict[str, Any]]] = {
        eid: [] for eid in contextos_por_evidencia
    }
    for senal in senales:
        if senal in lista_senales:
            continue
        familia = familias_por_senal.get(senal)
        if familia is None:
            raise ResultadoInvalido(
                f"{senal}: sin familia canónica en el perfil"
            )
        for eid, contexto in contextos_por_evidencia.items():
            mediciones[eid].append(
                {
                    "clave": senal,
                    "familia": familia,
                    "estado": "fallida",
                    "motivo_omision": motivo,
                    "valor": None,
                    "valor_bool": None,
                    "confianza": None,
                    "modelo_id": declaracion.modelo_id,
                    "explicacion": (
                        f"productor {declaracion.productor_id} "
                        f"sin producción: {motivo}"
                    ),
                    "detalle": {
                        "productor_id": declaracion.productor_id,
                        "categoria": "fallo_productor",
                    },
                }
            )
        lista_senales.append(senal)
    return mediciones, lista_senales


def _ejecutar_productor_con_timeout(
    productor: ProductorEjecutor,
    contextos_autorizados: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Ejecuta el callable del productor respetando `timeout_ms`.

    Timeout → materializa señales esperadas como fallidas con motivo
    `recurso_no_accesible` y categoría `timeout`. Excepción no controlada →
    materializa como fallidas con motivo `error_modelo` y categoría
    `fallo_productor`. Salida sin `mediciones_por_evidencia` o no dict →
    `salida_invalida` con motivo `error_modelo`.

    Retorna dict con: `mediciones_por_evidencia`, `embeddings`, `artefactos`,
    `metricas`, `categoria_fallo` (None si éxito).
    """
    decl = productor.declaracion
    timeout_ms = decl.timeout_ms

    def _success_shape(producido: dict[str, Any]) -> dict[str, Any]:
        mediciones_por_evidencia = producido.get("mediciones_por_evidencia")
        if not isinstance(mediciones_por_evidencia, dict):
            return {
                "mediciones_por_evidencia": {eid: [] for eid in contextos_autorizados},
                "embeddings": [],
                "artefactos": [],
                "metricas": {},
                "categoria_fallo": "salida_invalida",
                "_motivo_senal": MOTIVO_FALLO_SENAL["salida_invalida"],
            }
        return {
            "mediciones_por_evidencia": mediciones_por_evidencia,
            "embeddings": list(producido.get("embeddings", []) or []),
            "artefactos": list(producido.get("artefactos", []) or []),
            "metricas": dict(producido.get("metricas", {}) or {}),
            "categoria_fallo": None,
        }

    if timeout_ms is None or timeout_ms <= 0:
        try:
            producido = productor.callable(contextos_autorizados) or {}
            return _success_shape(producido)
        except Exception as exc:  # noqa: BLE001
            return {
                "mediciones_por_evidencia": {},
                "embeddings": [],
                "artefactos": [],
                "metricas": {},
                "categoria_fallo": "fallo_productor",
                "_motivo_senal": MOTIVO_FALLO_SENAL["fallo_productor"],
                "_error": str(exc),
            }

    # Timeout vía ThreadPoolExecutor.  Nunca usar el context manager aquí:
    # __exit__ espera a un productor tardío y puede bloquear indefinidamente
    # el cierre de la corrida.
    executor = concurrent.futures.ThreadPoolExecutor(max_workers=1)
    future = executor.submit(productor.callable, contextos_autorizados)
    try:
        producido = future.result(timeout=timeout_ms / 1000.0)
        return _success_shape(producido or {})
    except concurrent.futures.TimeoutError:
        future.cancel()
        return {
            "mediciones_por_evidencia": {},
            "embeddings": [],
            "artefactos": [],
            "metricas": {},
            "categoria_fallo": "timeout",
            "_motivo_senal": MOTIVO_FALLO_SENAL["timeout"],
        }
    except Exception as exc:  # noqa: BLE001
        return {
            "mediciones_por_evidencia": {},
            "embeddings": [],
            "artefactos": [],
            "metricas": {},
            "categoria_fallo": "fallo_productor",
            "_motivo_senal": MOTIVO_FALLO_SENAL["fallo_productor"],
            "_error": str(exc),
        }
    finally:
        executor.shutdown(wait=False, cancel_futures=True)


def ejecutar_pipeline(
    perfil: Any,
    productores: Any,
    contextos_por_evidencia: dict[str, dict[str, Any]] | None = None,
    *,
    intento: int = 1,
    valores_para_compuertas: Optional[dict[str, float]] = None,
    embeddings_reutilizados: Optional[list[dict[str, Any]]] = None,
) -> list[dict[str, Any]] | tuple[list[dict[str, Any]], dict[str, list[dict[str, Any]]], list[dict[str, Any]], list[dict[str, Any]]]:
    """Recorre las etapas del pipeline con un productor por etapa (multi-productor permitido).

    `productores` admite dos formas:
      - Nuevo contrato: `dict[str, list[ProductorEjecutor]]` (multi-productor).
        Cada productor declara `productor_id`, `senales_esperadas`,
        `timeout_ms` e `insumos` autorizados.
      - Legacy: `dict[str, Callable[[], dict]]` (callables por etapa). Se
        conserva para los tests heredados; emite registros de etapa con
        `trazabilidad=[]` y `senales_fallidas=[]`.

    Para cada etapa:
      - Si compuerta cierra → omitida con `sin_sospecha_previa`.
      - Si no hay productores → omitida con `desactivada_por_configuracion`.
      - Por cada productor (modo nuevo):
        * Construye `contextos_autorizados` filtrando por `insumos`.
        * Ejecuta el callable con timeout.
        * En éxito: extiende mediciones_por_evidencia, embeddings, artefactos
          y registra trazabilidad con `categoria_fallo=None`.
        * En fallo: materializa señales esperadas como `fallida` con motivo
          mapeado y registra trazabilidad con `categoria_fallo` real.

    Cardinalidad: N evidencias × M etapas = M registros de etapa
    (uno por etapa, no por evidencia).

    Retorna (multi-productor): `(etapas, mediciones_por_evidencia, embeddings, artefactos)`.
    Retorna (legacy): `etapas` (lista).

    """
    if intento is None or not isinstance(intento, int):
        intento = 1
    if not 1 <= intento <= MAX_INTENTOS_GLOBAL:
        raise ResultadoInvalido(f"intento {intento} fuera de 1..{MAX_INTENTOS_GLOBAL}")

    # Detectar modo: `productores` es multi-productor si los valores son
    # listas de `ProductorEjecutor`. Si los valores son `callable` simples,
    # es modo legacy y se enruta a `_ejecutar_pipeline_legado`.
    def _es_multi(d: dict) -> bool:
        if not isinstance(d, dict) or not d:
            return False
        v0 = next(iter(d.values()), None)
        return isinstance(v0, list) and any(
            isinstance(v, ProductorEjecutor) for v in v0
        )

    if not _es_multi(productores):
        # Modo legacy: retorna solo la lista de etapas (compat histórico).
        return _ejecutar_pipeline_legado(
            perfil, productores or {}, valores_para_compuertas
        )

    contextos_por_evidencia = contextos_por_evidencia or {}
    familias_por_senal = {
        clave: str(configuracion["familia"])
        for clave, configuracion in perfil.umbrales.items()
    }
    valores = dict(valores_para_compuertas or {})
    explicitos = dict(valores_para_compuertas or {})
    medidos: dict[str, float] = {}
    registros: list[dict[str, Any]] = []
    mediciones_por_evidencia: dict[str, list[dict[str, Any]]] = {
        eid: [] for eid in contextos_por_evidencia
    }
    embeddings: list[dict[str, Any]] = []
    artefactos: list[dict[str, Any]] = []

    for orden, etapa in enumerate(perfil.pipeline_etapas, start=1):
        if etapa not in ETAPAS_VALIDAS:
            raise ResultadoInvalido(f"pipeline: etapa desconocida {etapa!r}")
        compuerta = (perfil.compuertas or {}).get(etapa)
        if compuerta is not None and not evaluar_compuerta(compuerta, valores):
            registros.append(
                construir_registro_etapa(
                    etapa, orden, "omitida",
                    iniciado_en=_ahora_iso(), finalizado_en=_ahora_iso(),
                    motivo_omision="sin_sospecha_previa",
                )
            )
            continue
        prods_etapa = productores.get(etapa) or []
        if not prods_etapa:
            registros.append(
                construir_registro_etapa(
                    etapa, orden, "omitida",
                    iniciado_en=_ahora_iso(), finalizado_en=_ahora_iso(),
                    motivo_omision="desactivada_por_configuracion",
                )
            )
            continue
        if etapa == "embeddings" and embeddings_reutilizados is not None:
            from .embeddings import validar_embeddings
            reutilizados = validar_embeddings(
                list(embeddings_reutilizados), list(contextos_por_evidencia),
                modelo_id=prods_etapa[0].declaracion.modelo_id,
                revision_modelo=embeddings_reutilizados[0].get("revision_modelo", "")
                if embeddings_reutilizados else "",
            )
            embeddings.extend(reutilizados)
            registros.append(
                construir_registro_etapa(
                    etapa, orden, "ok", iniciado_en=_ahora_iso(),
                    finalizado_en=_ahora_iso(),
                    metricas={"embeddings_reutilizados": len(reutilizados),
                              "productores_ejecutados": 0},
                    trazabilidad=[],
                )
            )
            continue
        if all(
            getattr(p.callable, "no_disponible", False) for p in prods_etapa
        ):
            # Regla general: etapa totalmente sin adaptador registrado. No se
            # ejecuta ningún callable ni se materializa fallo: la etapa y sus
            # señales se reportan `omitida` con causa, sin fabricar valores
            # (CA-productores-sin-adaptador).
            inicio_sin = _ahora_iso()
            traz_sin: list[dict[str, Any]] = []
            senales_omitidas_sin: list[str] = []
            for productor in prods_etapa:
                decl_sin = productor.declaracion
                contextos_autorizados = {
                    eid: dict(ctx) for eid, ctx in contextos_por_evidencia.items()
                }
                producido = productor.callable(contextos_autorizados) or {}
                meds_ev = producido.get("mediciones_por_evidencia") or {}
                for eid, mediciones in meds_ev.items():
                    if eid not in mediciones_por_evidencia:
                        mediciones_por_evidencia[eid] = []
                    for medicion in mediciones or []:
                        normalizada = dict(medicion)
                        normalizada.pop("modelo_clave", None)
                        normalizada["modelo_id"] = decl_sin.modelo_id
                        mediciones_por_evidencia[eid].append(normalizada)
                for senal in decl_sin.senales_esperadas:
                    if senal not in senales_omitidas_sin:
                        senales_omitidas_sin.append(senal)
                traz_sin.append({
                    "productor_id": decl_sin.productor_id,
                    "modelo_id": decl_sin.modelo_id,
                    "categoria_fallo": None,
                    "duracion_ms": 0.0,
                    "intento": intento,
                })
            registros.append(
                construir_registro_etapa(
                    etapa, orden, "omitida",
                    iniciado_en=inicio_sin, finalizado_en=_ahora_iso(),
                    motivo_omision="desactivada_por_configuracion",
                    metricas={
                        "latencia_modelo_ms": 0.0,
                        "productores_ejecutados": 0,
                        "productores_no_disponibles": len(prods_etapa),
                        "causa": "adaptador_no_disponible",
                    },
                    senales_omitidas=senales_omitidas_sin,
                    senales_fallidas=[],
                    trazabilidad=traz_sin,
                )
            )
            continue
        inicio = _ahora_iso()
        traz_etapa: list[dict[str, Any]] = []
        senales_fallidas_etapa: list[str] = []
        metricas_etapa: dict[str, Any] = {}
        max_latencia = 0.0
        error_agregado: Optional[str] = None
        hubo_fallo = False
        for productor in prods_etapa:
            decl = productor.declaracion
            contextos_autorizados: dict[str, dict[str, Any]] = {}
            insumos = decl.insumos or ()
            for eid, ctx in contextos_por_evidencia.items():
                if not insumos:
                    contextos_autorizados[eid] = dict(ctx)
                    continue
                contextos_autorizados[eid] = {
                    k: ctx[k] for k in insumos if k in ctx
                }
                # Metadatos no sensibles que todo productor necesita para
                # trazabilidad (origen, evidencia y corrida); nunca incluyen
                # bytes, rutas ni credenciales.
                for meta in ("origen_dato", "evidencia_id", "analisis_id", "muestra_id"):
                    if meta in ctx:
                        contextos_autorizados[eid][meta] = ctx[meta]
            t0 = time.perf_counter()
            resultado = _ejecutar_productor_con_timeout(
                productor, contextos_autorizados
            )
            duracion_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            max_latencia = max(max_latencia, duracion_ms)

            cat_fallo = resultado.get("categoria_fallo")
            if cat_fallo is None:
                # Éxito: extender mediciones, embeddings, artefactos.
                meds_ev = resultado.get("mediciones_por_evidencia") or {}
                for eid, mediciones in meds_ev.items():
                    if eid not in mediciones_por_evidencia:
                        mediciones_por_evidencia[eid] = []
                    for medicion in mediciones or []:
                        # La declaración del perfil es la única autoridad para
                        # la identidad persistible. Copiar evita mutar la salida
                        # del productor y retirar claves internas de resolución.
                        normalizada = dict(medicion)
                        normalizada.pop("modelo_clave", None)
                        normalizada["modelo_id"] = decl.modelo_id
                        mediciones_por_evidencia[eid].append(normalizada)
                        # Una etapa posterior (p. ej. splicing) puede depender de
                        # un valor ya medido por una etapa previa. Solo las
                        # señales evaluadas alimentan la compuerta: las shadow
                        # nunca abren una etapa. Para una misma clave se toma el
                        # máximo finito entre evidencias y etapas.
                        if normalizada.get("estado") == "evaluada":
                            numero = _valor_numerico_medicion(normalizada)
                            if numero is not None:
                                clave_medida = str(normalizada.get("clave"))
                                if (
                                    clave_medida in explicitos
                                    and not math.isclose(
                                        float(explicitos[clave_medida]),
                                        numero,
                                        abs_tol=1e-6,
                                    )
                                ):
                                    raise ErrorContractual(
                                        f"compuerta {clave_medida}: la medición "
                                        f"{numero} no coincide con el valor "
                                        f"explícito {explicitos[clave_medida]}"
                                    )
                                previo = medidos.get(clave_medida)
                                medidos[clave_medida] = (
                                    numero if previo is None else max(previo, numero)
                                )
                                valores[clave_medida] = medidos[clave_medida]
                embeddings.extend(resultado.get("embeddings", []) or [])
                artefactos.extend(resultado.get("artefactos", []) or [])
                local_metricas = resultado.get("metricas", {}) or {}
                for k, v in local_metricas.items():
                    metricas_etapa.setdefault(k, v)
                traz_etapa.append({
                    "productor_id": decl.productor_id,
                    "modelo_id": decl.modelo_id,
                    "categoria_fallo": None,
                    "duracion_ms": duracion_ms,
                    "intento": intento,
                })
            else:
                # Fallo: materializar señales esperadas, medir duracion_ms
                # ya tomada; categoría según tipo de fallo.
                hubo_fallo = True
                motivo = resultado.get("_motivo_senal", "error_modelo")
                meds_material, lista_senales = _materializar_senales_fallidas(
                    decl, motivo, contextos_por_evidencia, familias_por_senal
                )
                for eid, mediciones in meds_material.items():
                    if eid not in mediciones_por_evidencia:
                        mediciones_por_evidencia[eid] = []
                    mediciones_por_evidencia[eid].extend(mediciones)
                for senal in lista_senales:
                    if senal not in senales_fallidas_etapa:
                        senales_fallidas_etapa.append(senal)
                if cat_fallo not in CATEGORIAS_FALLO:
                    cat_fallo = "fallo_productor"
                traz_etapa.append({
                    "productor_id": decl.productor_id,
                    "modelo_id": decl.modelo_id,
                    "categoria_fallo": cat_fallo,
                    "duracion_ms": duracion_ms,
                    "intento": intento,
                })
                if cat_fallo == "fallo_productor" and error_agregado is None:
                    error_agregado = resultado.get("_error") or "fallo_productor"
                if cat_fallo == "salida_invalida" and error_agregado is None:
                    error_agregado = "salida_invalida"
                if cat_fallo == "timeout" and error_agregado is None:
                    error_agregado = "timeout_producto"

        metricas_etapa.setdefault("latencia_modelo_ms", round(max_latencia, 2))
        for k, v in ({"productores_ejecutados": len(traz_etapa)}.items()):
            metricas_etapa.setdefault(k, v)
        fin = _ahora_iso()
        estado = "fallido" if (senales_fallidas_etapa or hubo_fallo) else "ok"
        # Invariante estado–error: `ok`/`omitida` jamás llevan error poblado.
        # Un fallo real de un adaptador registrado (aunque no declare señales)
        # mantiene el fail-closed como etapa `fallido` con su error.
        error_etapa = error_agregado if estado == "fallido" else None
        registros.append(
            construir_registro_etapa(
                etapa, orden, estado,
                iniciado_en=inicio, finalizado_en=fin,
                error=error_etapa,
                metricas=metricas_etapa,
                senales_omitidas=[],
                senales_fallidas=senales_fallidas_etapa,
                trazabilidad=traz_etapa,
            )
        )
    return registros, mediciones_por_evidencia, embeddings, artefactos


def senal_recaptura_de(evidencia: dict[str, Any]) -> Optional[dict[str, Any]]:
    """Señal de la familia `recaptura` de una evidencia, preferencia a `moire_fft`.

    Devuelve `None` si la evidencia no trae ninguna señal de recaptura. La
    confirmación (`recaptura_freno.foto_confirmada`) decide después.
    """
    senales = [
        s
        for s in (evidencia.get("senales") or [])
        if isinstance(s, dict) and s.get("familia") == "recaptura"
    ]
    if not senales:
        return None
    return next((s for s in senales if s.get("clave") == "moire_fft"), senales[0])


def construir_resultado(
    perfil: Any,
    evidencias_calc: list[dict[str, Any]],
    etapas: list[dict[str, Any]],
    *,
    origen_dato: str = "simulado",
    embeddings: Optional[list[dict[str, Any]]] = None,
    artefactos: Optional[list[dict[str, Any]]] = None,
) -> dict[str, Any]:
    """Construye y valida el resultado canónico desde datos ya preparados.

    `embeddings` y `artefactos` ya no son hardcoded `[]`: se reciben del
    pipeline y se adjuntan al resultado. Si vienen vacíos o no se pasan, se
    omiten del dict conservando los defaults del schema (arrays `[]`).

    Freno de recaptura (CA-recaptura-revision-humana): si alguna foto queda
    confirmada, su score por evidencia se limita al tope de revisión
    (`umbral_alto - 1`), se recomputa la banda y la revisión sugerida pasa a
    `divergencia OR alguna_confirmada`. El `score_bruto` no se toca.
    """
    if origen_dato not in ("real", "simulado"):
        raise ResultadoInvalido("origen_dato: real|simulado")
    ag = agregar(evidencias_calc, perfil)
    confirmadas = [
        foto_confirmada(senal_recaptura_de(ev), origen_dato)
        for ev in evidencias_calc
    ]
    if any(confirmadas):
        for ev, confirmada in zip(evidencias_calc, confirmadas):
            if not confirmada:
                continue
            ev["score"] = aplicar_freno_evidencia(ev["score"], True, perfil)
            ev["decision_umbral"] = banda_score(
                ev["score"], perfil.umbral_bajo, perfil.umbral_alto
            )
        ag = agregar(evidencias_calc, perfil)
        ag["revision_sugerida"] = revision_con_freno(
            ag["revision_sugerida"], confirmadas
        )
    resultado = {
        "version": 1,
        "perfil_id": perfil.perfil_id,
        "origen_dato": origen_dato,
        "evidencias": evidencias_calc,
        "agregacion": {
            "metodo": ag["metodo"],
            "promedio": ag["promedio"],
            "divergencia": ag["divergencia"],
            "revision_sugerida": ag["revision_sugerida"],
            "evidencia_determinante_id": ag["evidencia_determinante_id"],
        },
        "score": ag["score"],
        "score_bruto": ag["score_bruto"],
        "decision_umbral": banda_score(ag["score"], perfil.umbral_bajo, perfil.umbral_alto),
        "revision_sugerida": ag["revision_sugerida"],
        "evidencia_determinante_id": ag["evidencia_determinante_id"],
        "probabilidad_plagio": ag["probabilidad_plagio"],
        "probabilidad_fraude": None if not perfil.calibrado else None,
        "etapas": etapas,
        "embeddings": list(embeddings or []),
        "artefactos": list(artefactos or []),
    }
    validar_forma_resultado(resultado)
    return resultado


def _incorporar_metricas_deterministicas(
    etapas: list[dict[str, Any]],
    metricas: dict[str, Any] | None,
) -> list[dict[str, Any]]:
    """Ubica solo métricas escalares CA3 en las etapas públicas existentes."""
    if not metricas:
        return etapas
    por_etapa = {
        "integridad": {
            clave: valor
            for clave, valor in metricas.items()
            if clave in {
                "familia_integridad_estado",
                "familia_captura_estado",
                "familia_c2pa_estado",
                "hora_recepcion_servicio_confiable",
            }
        },
        "exif_gps": {
            clave: valor
            for clave, valor in metricas.items()
            if clave == "familia_exif_estado"
        },
    }
    salida: list[dict[str, Any]] = []
    for etapa in etapas:
        actualizada = dict(etapa)
        adicionales = por_etapa.get(str(etapa.get("etapa")), {})
        if adicionales:
            existentes = dict(etapa.get("metricas", {}) or {})
            colisiones = set(existentes) & set(adicionales)
            if colisiones:
                raise ResultadoInvalido(
                    f"métricas determinísticas reservadas ya presentes: {sorted(colisiones)}"
                )
            actualizada["metricas"] = {**existentes, **adicionales}
        salida.append(actualizada)
    return salida


#: Artefactos con etapa propia: son la evidencia de que la comprobación se
#: ejecutó por la vía de orquestación (redacción/miniatura) aunque su etapa no
#: tenga productor registrado. `mapa_forense` pertenece a `splicing`, que ya
#: tiene productor, y no entra en esta ruta.
_ARTEFACTO_A_ETAPA: dict[str, str] = {
    "redactada": "redaccion",
    "miniatura": "miniatura",
}

#: Slugs internos de la vía de ejecución, expuestos solo en
#: `metricas.via_ejecucion` (detalle interno, no estado visible).
_VIA_EJECUCION_DETERMINISTICA = "deterministica_previa"
_VIA_EJECUCION_REDACCION = "orquestacion_redaccion"
_VIA_EJECUCION_SCORE = "calculo_agregacion"


def _senales_a_etapas(perfil: Any = None) -> dict[str, set[str]]:
    """Mapa `clave de señal -> etapas responsables`.

    Base: `_SENALES_POR_ETAPA_CANONICA` (perfil.py). Override dinámico: las
    `senales_esperadas` declaradas por el perfil vigente se **suman** al mapa
    (unión, no reemplazo): una señal puede ser evidencia de la etapa canónica y
    de la etapa que la declaró, sin perder la responsabilidad canónica. Una
    clave desconocida no mapea a ninguna etapa y por eso no voltea nada
    (dirección de fallo: sub-reportar).
    """
    from .perfil import _SENALES_POR_ETAPA_CANONICA

    mapa: dict[str, set[str]] = {}
    for etapa, claves in _SENALES_POR_ETAPA_CANONICA.items():
        for clave in claves:
            mapa.setdefault(str(clave), set()).add(str(etapa))
    for etapa, declaraciones in (
        getattr(perfil, "productores_por_etapa", {}) or {}
    ).items():
        for declaracion in declaraciones:
            for clave in getattr(declaracion, "senales_esperadas", ()) or ():
                mapa.setdefault(str(clave), set()).add(str(etapa))
    return mapa


def _score_calculado(score_calculado: Any) -> bool:
    """Evidencia de `score`: agregado construido con su score y score_bruto.

    La etapa `score` no tiene productor ni señales: su «ejecución» es el cálculo
    del agregado. Si el resultado viene incompleto (sin score/score_bruto) la
    etapa no se toca. Cuando el dict trae `evidencias`, se exige que no esté
    vacío (misma exigencia que `construir_resultado`).
    """
    if not isinstance(score_calculado, dict):
        return False
    if score_calculado.get("score") is None or score_calculado.get("score_bruto") is None:
        return False
    if "evidencias" in score_calculado:
        return bool(score_calculado.get("evidencias"))
    return True


def reconciliar_etapas_ejecutadas_fuera_de_registro(
    etapas: list[dict[str, Any]] | None,
    mediciones_por_evidencia: dict[str, list[dict[str, Any]]] | None,
    artefactos: list[dict[str, Any]] | None,
    score_calculado: Any = None,
    *,
    perfil: Any = None,
) -> list[dict[str, Any]]:
    """Re-emite como `ok` la etapa sin productor que dejó evidencia verificable.

    Regla general (presente y futuro), por TIPO de evidencia —nunca por nombre
    de etapa—: una comprobación `omitida/desactivada_por_configuracion` se
    reporta `ok` si (a) al menos una de sus señales quedó `evaluada`, (b) produjo
    un artefacto con etapa propia (`redactada`/`miniatura`) o (c) es la etapa
    `score` y el agregado se calculó. La vía concreta viaja como detalle interno
    en `metricas.via_ejecucion`, sin cambiar el estado visible.

    Nunca se voltea: `ok`/`fallido` (intactos), la compuerta `sin_sospecha_previa`
    (no-evaluación genuina) y toda etapa sin evidencia (sigue `omitida` con su
    motivo). La operación es idempotente: una etapa ya `ok` no se retoca.
    """
    etapas = list(etapas or [])
    mapa_senales = _senales_a_etapas(perfil)

    claves_evaluadas: set[str] = set()
    for mediciones in (mediciones_por_evidencia or {}).values():
        for medicion in mediciones or []:
            if not isinstance(medicion, dict):
                continue
            if medicion.get("estado") != "evaluada":
                continue
            clave = medicion.get("clave")
            if clave:
                claves_evaluadas.add(str(clave))

    etapas_con_senal: set[str] = set()
    for clave in claves_evaluadas:
        etapas_con_senal.update(mapa_senales.get(clave, ()))

    etapas_con_artefacto: set[str] = set()
    for artefacto in artefactos or []:
        if not isinstance(artefacto, dict):
            continue
        tipo = artefacto.get("tipo")
        etapa_artefacto = _ARTEFACTO_A_ETAPA.get(str(tipo)) if tipo is not None else None
        if etapa_artefacto is not None:
            etapas_con_artefacto.add(etapa_artefacto)

    score_listo = _score_calculado(score_calculado)

    salida: list[dict[str, Any]] = []
    for registro in etapas:
        if not isinstance(registro, dict):
            salida.append(registro)
            continue
        if (
            registro.get("estado") != "omitida"
            or registro.get("motivo_omision") != "desactivada_por_configuracion"
        ):
            salida.append(registro)
            continue
        etapa = str(registro.get("etapa"))
        via: Optional[str] = None
        if etapa == "score" and score_listo:
            via = _VIA_EJECUCION_SCORE
        elif etapa in etapas_con_artefacto:
            via = _VIA_EJECUCION_REDACCION
        elif etapa in etapas_con_senal:
            via = _VIA_EJECUCION_DETERMINISTICA
        if via is None:
            salida.append(registro)
            continue
        # Re-emisión exclusivamente por el constructor canónico: `ok` exige
        # `motivo_omision=None` y `error=None`; la traza original se conserva
        # tal cual (no se fabrica ejecución) y la vía queda en `metricas`.
        metricas = dict(registro.get("metricas") or {})
        metricas["via_ejecucion"] = via
        salida.append(
            construir_registro_etapa(
                etapa,
                int(registro.get("orden", 0)),
                "ok",
                iniciado_en=registro.get("iniciado_en"),
                finalizado_en=registro.get("finalizado_en"),
                motivo_omision=None,
                error=None,
                metricas=metricas,
                senales_omitidas=[],
                senales_fallidas=[],
                trazabilidad=registro.get("trazabilidad"),
            )
        )
    return salida


def _outcome_incompleto(
    exc: Exception, etapas: list[dict[str, Any]] | None,
) -> OutcomeCorrida:
    """Outcome incompleto con el recorrido parcial y el código de cada fallo.

    Conserva el código de `CorridaIncompleta` (`corrida_incompleta`) y el de
    `SenalesInsuficientes` (`senales_insuficientes`); el recorrido por etapas
    construido hasta el fallo queda adjunto para el post-mortem.
    """
    if isinstance(exc, CorridaIncompleta):
        error = ErrorCorrida(**exc.to_dict())
    else:
        error = ErrorCorrida(
            codigo="senales_insuficientes", mensaje=sanear_texto(str(exc))
        )
    return OutcomeCorrida.incompleta(error, etapas=list(etapas or []))


def componer_corrida(
    perfil: Any,
    mediciones_por_evidencia: dict[str, list[dict[str, Any]]] | None = None,
    productores: Optional[dict[str, list[ProductorEjecutor]]] = None,
    contextos_por_evidencia: Optional[dict[str, dict[str, Any]]] = None,
    *,
    intento: int = 1,
    origen_dato: str = "simulado",
    valores_para_compuertas: Optional[dict[str, float]] = None,
    ejecutores: Optional[dict[str, Callable[[], dict[str, Any]]]] = None,
    metricas_deterministicas: Optional[dict[str, Any]] = None,
    embeddings_reutilizados: Optional[list[dict[str, Any]]] = None,
) -> dict[str, Any] | OutcomeCorrida:
    """API pública productiva para componer una corrida.

    Modos:
      - ejecutores legado: callable que retorna {"metricas", "senales_omitidas"}.
        Útil para tests viejos. Las mediciones siguen llegando como parámetro.
      - productores multi-productor: reciben contextos_por_evidencia y
        producen mediciones por evidencia; las mediciones determinísticas
        preevaluadas se fusionan sin sobrescribir claves. embeddings y
        artefactos se adjuntan al resultado final sin hardcodear.

    En éxito devuelve el resultado canónico. Ante un fallo bloqueante devuelve
    un outcome estructurado sin score ni agregación parcial.
    """
    from .perfil import cargar_perfil

    perfil = cargar_perfil(perfil) if isinstance(perfil, dict) else perfil
    if perfil is None:
        raise ResultadoInvalido("perfil ausente")

    productores = productores or {}
    ejecutores = ejecutores or {}

    # Detectar modo: `productores` es multi-productor si los valores son
    # listas (de ProductorEjecutor). `ejecutores` legacy son dict[str, callable].
    def _es_multi_productor(d: dict) -> bool:
        if not d:
            return False
        v0 = next(iter(d.values()))
        return isinstance(v0, list)

    def _es_legacy(d: dict) -> bool:
        if not d:
            return False
        return not _es_multi_productor(d)

    if (not productores and not ejecutores) or _es_legacy(productores) or _es_legacy(ejecutores):
        legacy_dict = productores if _es_legacy(productores) else ejecutores
        if not mediciones_por_evidencia:
            raise ResultadoInvalido(
                "componer_corrida: modo ejecutores sin mediciones"
            )
        try:
            etapas_legado: list[dict[str, Any]] = []
            etapas_legado = ejecutar_pipeline(
                perfil, legacy_dict, None,
                valores_para_compuertas=valores_para_compuertas,
            )
            if isinstance(etapas_legado, tuple):
                etapas_legado = etapas_legado[0]
            etapas_legado = _incorporar_metricas_deterministicas(
                etapas_legado, metricas_deterministicas
            )
            etapas_legado = reconciliar_etapas_ejecutadas_fuera_de_registro(
                etapas_legado, mediciones_por_evidencia, [], None, perfil=perfil,
            )
            calculadas = [
                calcular_evidencia(eid, meds, perfil)
                for eid, meds in mediciones_por_evidencia.items()
            ]
            resultado_legado = construir_resultado(
                perfil, calculadas, etapas_legado, origen_dato=origen_dato,
            )
            resultado_legado["etapas"] = reconciliar_etapas_ejecutadas_fuera_de_registro(
                resultado_legado["etapas"], mediciones_por_evidencia, [],
                {
                    "score": resultado_legado["score"],
                    "score_bruto": resultado_legado["score_bruto"],
                    "evidencias": resultado_legado["evidencias"],
                },
                perfil=perfil,
            )
            return resultado_legado
        except (CorridaIncompleta, SenalesInsuficientes) as exc:
            return _outcome_incompleto(exc, etapas_legado)

    # Modo productores: las mediciones determinísticas preevaluadas se fusionan
    # con las emitidas por productores. Una colisión nunca se sobrescribe.
    contextos_por_evidencia = contextos_por_evidencia or {}
    etapas: list[dict[str, Any]] = []
    try:
        etapas, mediciones_pipeline, embeddings, artefactos = ejecutar_pipeline(
            perfil, productores, contextos_por_evidencia,
            intento=intento, valores_para_compuertas=valores_para_compuertas,
            embeddings_reutilizados=embeddings_reutilizados,
        )
        if mediciones_por_evidencia is not None:
            mediciones_pipeline = fusionar_mediciones(
                mediciones_por_evidencia, mediciones_pipeline
            )
        if not mediciones_pipeline:
            raise ResultadoInvalido(
                "componer_corrida: sin mediciones (productores no emitieron y "
                "no se pasaron mediciones explícitas)"
            )
        etapas = _incorporar_metricas_deterministicas(
            etapas, metricas_deterministicas
        )
        # Reconciliación post-ejecución: señales determinísticas que el
        # pipeline ya ve (fusionadas) voltean sus etapas sin productor. Los
        # artefactos de redacción/miniatura se re-aplican en la orquestación
        # (analisis.py) tras fusionarlos; aquí son idempotentes si ya están.
        etapas = reconciliar_etapas_ejecutadas_fuera_de_registro(
            etapas, mediciones_pipeline, artefactos, None, perfil=perfil,
        )
        calculadas = [
            calcular_evidencia(eid, meds, perfil)
            for eid, meds in mediciones_pipeline.items()
        ]
        resultado = construir_resultado(
            perfil, calculadas, etapas,
            origen_dato=origen_dato,
            embeddings=embeddings, artefactos=artefactos,
        )
        # La etapa `score` no tiene productor ni señales: se reconcilia recién
        # cuando existe el agregado calculado.
        resultado["etapas"] = reconciliar_etapas_ejecutadas_fuera_de_registro(
            resultado["etapas"], mediciones_pipeline, artefactos,
            {
                "score": resultado["score"],
                "score_bruto": resultado["score_bruto"],
                "evidencias": resultado["evidencias"],
            },
            perfil=perfil,
        )
        return resultado
    except (CorridaIncompleta, SenalesInsuficientes) as exc:
        return _outcome_incompleto(exc, etapas)


def _ejecutar_pipeline_legado(
    perfil: Any,
    ejecutores: dict[str, Callable[[], dict[str, Any]]],
    valores_para_compuertas: Optional[dict[str, float]],
) -> list[dict[str, Any]]:
    """Camino legacy (executores = dict[etapa, callable]).

    Se conserva para tests viejos (`test_frontera_contractual.py` y
    `test_senales_integridad.py`) que pasan ejecutores lambda. Genera registros
    de etapa con `senales_fallidas=[]` y `trazabilidad=[]` (sin productores
    explícitos) — el contrato sólo exige que los campos existan.
    """
    valores = dict(valores_para_compuertas or {})
    registros: list[dict[str, Any]] = []
    for orden, etapa in enumerate(perfil.pipeline_etapas, start=1):
        if etapa not in ETAPAS_VALIDAS:
            raise ResultadoInvalido(f"pipeline: etapa desconocida {etapa!r}")
        compuerta = (perfil.compuertas or {}).get(etapa)
        if compuerta is not None and not evaluar_compuerta(compuerta, valores):
            registros.append(
                construir_registro_etapa(
                    etapa, orden, "omitida",
                    iniciado_en=_ahora_iso(), finalizado_en=_ahora_iso(),
                    motivo_omision="sin_sospecha_previa",
                )
            )
            continue
        ejecutor = ejecutores.get(etapa)
        if ejecutor is None:
            registros.append(
                construir_registro_etapa(
                    etapa, orden, "omitida",
                    iniciado_en=_ahora_iso(), finalizado_en=_ahora_iso(),
                    motivo_omision="desactivada_por_configuracion",
                )
            )
            continue
        inicio = _ahora_iso()
        t0 = time.perf_counter()
        try:
            producido = ejecutor() or {}
        except Exception as exc:  # noqa: BLE001
            fin = _ahora_iso()
            latencia = round((time.perf_counter() - t0) * 1000.0, 2)
            registros.append(
                construir_registro_etapa(
                    etapa, orden, "fallido",
                    iniciado_en=inicio, finalizado_en=fin,
                    error=str(exc),
                    metricas={"latencia_modelo_ms": latencia},
                    senales_omitidas=[],
                )
            )
            continue
        fin = _ahora_iso()
        latencia = round((time.perf_counter() - t0) * 1000.0, 2)
        metricas = dict(producido.get("metricas", {}) or {})
        metricas.setdefault("latencia_modelo_ms", latencia)
        registros.append(
            construir_registro_etapa(
                etapa, orden, "ok",
                iniciado_en=inicio, finalizado_en=fin,
                metricas=metricas,
                senales_omitidas=list(producido.get("senales_omitidas", []) or []),
            )
        )
    return registros
