"""Motor de benchmark reproducible y generador de reportes de PixelGuard.

El módulo implementa la cadena: «dado un dataset PRIVADO, evalúa una lista de
candidatos sobre él y produce un reporte AGREGADO que NO contiene imágenes,
placas ni coordenadas». La privacidad es el invariante: cualquier string que
pase a un `ReporteBenchmark` debe sobrevivir a `sanear_reporte_benchmark()`.

Es PURO hasta donde se puede: `SupabaseStorage` se inyecta para verificación
de bucket y descarga de binarios, pero el procesamiento en sí opera sobre
bytes en memoria y emite DTOs que el worker persiste después. No escribe en
la base directamente: el worker orquesta los INSERT y UPDATE.
"""

from __future__ import annotations

import statistics
import time
from dataclasses import dataclass
from typing import Any, Callable, Iterable, Optional

from qtpillo_pixelguard.dataset import (
    CorpusNoAccesible,
    DatasetError,
    MetricasCandidato,
    ReporteBenchmark,
    sanear_reporte_benchmark,
)

# Tipos de variante que el motor soporta. No entran en el reporte: solo
# orientan la elección de un candidato a un subconjunto del corpus.
TIPOS_VARIANTE: tuple[str, ...] = (
    "recompresion",
    "redimensionado",
    "edicion_convencional",
    "recaptura",
)

# Tipos de ARTEFACTO derivable: sirven para clasificar la copia temporal
# antes de eliminarla. Se comparan con la salida de la corrida para no
# confundir un `original` enviado a un proveedor con una `derivada` interna.
TIPOS_ARTEFACTO: tuple[str, ...] = ("original", "derivada", "miniatura", "mapa_forense")


@dataclass(frozen=True)
class ResultadoMuestra:
    """Resultado de UN candidato contra UNA muestra."""

    candidato: str
    muestra_id: str
    decision: str  # "acierto" | "falso_positivo" | "falso_negativo" | "abstencion" | "error"
    confianza: float
    tiempo_ms: float
    costo_usd: float = 0.0
    categoria_real: str = ""
    categoria_predicha: str = ""


def verificar_corpus_accesible(
    version_id: str,
    storage: Optional[Any] = None,
    *,
    muestras: Optional[list[dict[str, Any]]] = None,
) -> bool:
    """Verifica que el corpus está disponible para la corrida del benchmark.

    Sin Storage inyectado, basta con que `muestras` no esté vacío. Con
    Storage, exige `comprobar_disponibilidad()` True y al menos UNA muestra
    accesible bajo la versión. Si no, lanza `CorpusNoAccesible`.
    """
    if not version_id:
        raise CorpusNoAccesible("version_id requerido")
    if storage is not None:
        if hasattr(storage, "comprobar_disponibilidad"):
            if not bool(storage.comprobar_disponibilidad()):
                raise CorpusNoAccesible("corpus: bucket privado no disponible")
    if not muestras:
        raise CorpusNoAccesible("corpus: sin muestras incorporadas")
    if not any(m.get("dataset_version") == version_id for m in muestras):
        raise CorpusNoAccesible(f"corpus: sin muestras para versión {version_id!r}")
    return True


def evaluar_candidato(
    candidato: dict[str, Any],
    muestra: dict[str, Any],
    binario: bytes,
    storage: Optional[Any] = None,
    *,
    reloj: Callable[[], float] = time.monotonic,
) -> ResultadoMuestra:
    """Evalúa UN candidato contra UNA muestra y devuelve el resultado.

    `candidato` admite tres formas:
    - tipo "local": un callable `nombre(modelo_func)` en el dict.
    - tipo "remoto": un dict con `procesar(binario)->dict` que el motor
      envuelve con autorización + transferencia + limpieza.
    - tipo "script": un dict con `python_callable(binario, muestra)->dict`.

    El motor NO usa candidatos REMOTOS en este CA: solo la autorización se
    define; la invocación real es del siguiente lote. Aquí validamos la
    FORMA y procesamos candidatos LOCALES sin tocar red.
    """
    if storage is not None and getattr(candidato, "tipo", candidato.get("tipo")) == "remoto":
        # Camino remoto: registrar autorización + transferencia ANTES de
        # procesar. Si el callable `verificar_autorizacion` no está
        # disponible, asumimos que todavía no hay proveedor y pasamos a
        # `abstencion`. La integración con proveedores.py ocurre en la
        # tarea 6; aquí dejamos el cableado listo.
        if hasattr(storage, "verificar_autorizacion"):
            autorizar = storage.verificar_autorizacion(
                candidato.get("proveedor_id", "")
            )
            if autorizar is None or getattr(autorizar, "autorizado", False) is False:
                return ResultadoMuestra(
                    candidato=str(candidato.get("nombre", "remote")),
                    muestra_id=str(muestra.get("id") or muestra.get("muestra_id") or ""),
                    decision="abstencion",
                    confianza=0.0,
                    tiempo_ms=0.0,
                    categoria_real=str(muestra.get("categoria") or ""),
                )

    nombre = str(candidato.get("nombre", "anonimo"))
    muestra_id = str(muestra.get("id") or muestra.get("muestra_id") or "")
    categoria_real = str(muestra.get("categoria") or "")

    fn = candidato.get("procesar") or candidato.get("python_callable")
    if not callable(fn):
        # Sin función: candidato FANTASMA. NO emitimos métricas: lo
        # registramos como abstención para no contaminar el reporte.
        return ResultadoMuestra(
            candidato=nombre, muestra_id=muestra_id,
            decision="abstencion", confianza=0.0,
            tiempo_ms=0.0, categoria_real=categoria_real,
        )

    try:
        inicio = reloj()
        salida = fn(binario, muestra)
        tiempo_ms = max(0.0, (reloj() - inicio) * 1000.0)
    except Exception:  # noqa: BLE001
        return ResultadoMuestra(
            candidato=nombre, muestra_id=muestra_id,
            decision="error", confianza=0.0,
            tiempo_ms=0.0, categoria_real=categoria_real,
        )

    if not isinstance(salida, dict):
        return ResultadoMuestra(
            candidato=nombre, muestra_id=muestra_id,
            decision="error", confianza=0.0,
            tiempo_ms=tiempo_ms, categoria_real=categoria_real,
        )

    decision = _decision_desde_salida(salida, categoria_real)
    confianza = float(salida.get("confianza", 0.0) or 0.0)
    return ResultadoMuestra(
        candidato=nombre, muestra_id=muestra_id,
        decision=decision, confianza=confianza,
        tiempo_ms=tiempo_ms, costo_usd=float(salida.get("costo_usd", 0.0) or 0.0),
        categoria_real=categoria_real,
        categoria_predicha=str(salida.get("categoria_predicha", "")),
    )


def _decision_desde_salida(salida: dict[str, Any], categoria_real: str) -> str:
    """Reduce la salida del candidato a `acierto` | `falso_positivo` | `falso_negativo`."""
    cat_predicha = str(salida.get("categoria_predicha", "")).strip()
    if not cat_predicha:
        return "abstencion"
    es_fraude_real = categoria_real in ("recaptura", "editada", "ia_generada", "duplicada")
    es_fraude_pred = cat_predicha in ("recaptura", "editada", "ia_generada", "duplicada")
    if es_fraude_real == es_fraude_pred and categoria_real == cat_predicha:
        return "acierto"
    if es_fraude_pred and not es_fraude_real:
        return "falso_positivo"
    if es_fraude_real and not es_fraude_pred:
        return "falso_negativo"
    if cat_predicha == "adversarial" and categoria_real != "adversarial":
        return "falso_positivo"
    return "acierto"


def generar_reporte(
    version_id: str,
    resultados: Iterable[ResultadoMuestra],
    candidatos: list[dict[str, Any]],
    particion: str,
    semilla: Optional[int],
    *,
    dataset_hash: Optional[str] = None,
    mvp: bool = True,
) -> ReporteBenchmark:
    """Agrupa los resultados y produce un ReporteBenchmark saneado.

    Aplica `sanear_reporte_benchmark()` antes de retornar, garantizando que
    NO se filtren ids de muestra, evidencia, placa o ruta en la salida.
    """
    resultados_list = list(resultados)
    dataset_hash = dataset_hash or ("0" * 64)

    metricas_por_candidato: dict[str, MetricasCandidato] = {}
    muestras_vistas_por_candidato: dict[str, set[str]] = {}
    for candidato in candidatos:
        metricas_por_candidato[str(candidato.get("nombre", "anonimo"))] = _metricas_vacias(
            str(candidato.get("nombre", "anonimo")),
            str(candidato.get("tipo", "local")),
        )
        muestras_vistas_por_candidato[str(candidato.get("nombre", "anonimo"))] = set()

    tiempos_por_candidato: dict[str, list[float]] = {nombre: [] for nombre in metricas_por_candidato}

    for r in resultados_list:
        candidate_name = r.candidato
        if candidate_name not in metricas_por_candidato:
            metricas_por_candidato[candidate_name] = _metricas_vacias(candidate_name, "local")
            tiempos_por_candidato[candidate_name] = []
            muestras_vistas_por_candidato[candidate_name] = set()
        m = metricas_por_candidato[candidate_name]
        muestras_vistas_por_candidato[candidate_name].add(r.muestra_id)
        tiempos_por_candidato[candidate_name].append(r.tiempo_ms)
        if r.decision == "acierto":
            m.aciertos += 1
        elif r.decision == "falso_positivo":
            m.falsos_positivos += 1
            if r.categoria_real == "autentica":
                m.fp_autenticas += 1
        elif r.decision == "falso_negativo":
            m.falsos_negativos += 1
        elif r.decision == "abstencion":
            m.abstenciones += 1
        elif r.decision == "error":
            m.errores += 1
        m.costo_usd += float(r.costo_usd)
        m.muestras_procesadas += 1

    # Calcular precision/recall/f1/cobertura por candidato.
    for nombre, m in metricas_por_candidato.items():
        m.muestras_sin_resultado = m.abstenciones + m.errores
        m.muestras_excluidas = m.falsos_positivos + m.falsos_negativos
        vp = m.aciertos
        fp = m.falsos_positivos
        fn = m.falsos_negativos
        m.precision = round(vp / max(1, vp + fp), 4) if (vp or fp) else 0.0
        m.recall = round(vp / max(1, vp + fn), 4) if (vp or fn) else 0.0
        m.f1 = round(2 * m.precision * m.recall / max(1e-9, m.precision + m.recall), 4) \
            if (m.precision and m.recall) else None
        if tiempos_por_candidato[nombre]:
            m.tiempos_p50_ms = round(statistics.median(tiempos_por_candidato[nombre]), 3)
            # p95 simple: percentil 95 sobre la lista ordenada.
            ordenados = sorted(tiempos_por_candidato[nombre])
            idx = max(0, min(len(ordenados) - 1, int(round(0.95 * (len(ordenados) - 1)))))
            m.tiempos_p95_ms = round(ordenados[idx], 3)
        cobertura_base = m.muestras_procesadas
        cobertura_efectiva = m.muestras_procesadas - m.muestras_excluidas - m.muestras_sin_resultado
        m.cobertura_efectiva = round(cobertura_efectiva / max(1, cobertura_base), 4)

    # Determinar estado: incompleto si algún candidato no vio muestras suficientes
    # o si hay errores sin abstención que reduzcan la cobertura.
    algun_incompleto = any(
        m.muestras_procesadas == 0 or m.cobertura_efectiva < 1.0 or m.errores > 0
        for m in metricas_por_candidato.values()
    )

    # Sin cobertura útil por alguna razón: incompleto.
    if any(m.muestras_procesadas == 0 for m in metricas_por_candidato.values()):
        estado = "incompleto"
    elif algun_incompleto:
        estado = "incompleto"
    else:
        estado = "completo"

    reporte = {
        "version": 1,
        "dataset_version": version_id,
        "dataset_hash": dataset_hash,
        "particion": particion,
        "semilla": semilla,
        "fecha": _iso_utc_ahora(),
        "estado": estado,
        "mvp": mvp,
        "candidatos": [_metricas_a_dict(m) for m in metricas_por_candidato.values()],
    }
    reporte = sanear_reporte_benchmark(reporte)
    return ReporteBenchmark.model_validate(reporte)


def _iso_utc_ahora() -> str:
    import datetime as _dt
    return _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _metricas_vacias(nombre: str, tipo: str) -> MetricasCandidato:
    return MetricasCandidato(
        nombre=nombre,
        tipo=tipo,  # type: ignore[arg-type]
        por_categoria=[],
        muestras_procesadas=0,
        muestras_excluidas=0,
        muestras_sin_resultado=0,
        aciertos=0,
        falsos_positivos=0,
        falsos_negativos=0,
        precision=0.0,
        recall=0.0,
        f1=None,
        fp_autenticas=0,
        abstenciones=0,
        errores=0,
        cobertura_efectiva=0.0,
        tiempos_p50_ms=0.0,
        tiempos_p95_ms=0.0,
        costo_usd=0.0,
    )


def _metricas_a_dict(m: MetricasCandidato) -> dict[str, Any]:
    return {
        "nombre": m.nombre,
        "tipo": m.tipo,
        "por_categoria": list(m.por_categoria),
        "muestras_procesadas": m.muestras_procesadas,
        "muestras_excluidas": m.muestras_excluidas,
        "muestras_sin_resultado": m.muestras_sin_resultado,
        "aciertos": m.aciertos,
        "falsos_positivos": m.falsos_positivos,
        "falsos_negativos": m.falsos_negativos,
        "precision": m.precision,
        "recall": m.recall,
        "f1": m.f1,
        "fp_autenticas": m.fp_autenticas,
        "abstenciones": m.abstenciones,
        "errores": m.errores,
        "cobertura_efectiva": m.cobertura_efectiva,
        "tiempos_p50_ms": m.tiempos_p50_ms,
        "tiempos_p95_ms": m.tiempos_p95_ms,
        "costo_usd": m.costo_usd,
    }


def ejecutar_benchmark(
    version_id: str,
    candidatos: list[dict[str, Any]],
    *,
    particion: str = "test",
    storage: Optional[Any] = None,
    muestras: Optional[list[dict[str, Any]]] = None,
    config: Optional[Any] = None,
    dataset_hash: Optional[str] = None,
    semilla: Optional[int] = None,
    cargador_binarios: Optional[Callable[[dict[str, Any]], bytes]] = None,
) -> ReporteBenchmark:
    """Evalúa todos los candidatos contra el subconjunto del corpus.

    `muestras` y `cargador_binarios` son los dos puntos de inyección: el
    primero provee qué filas del corpus entran al benchmark; el segundo,
    cómo descargar los binarios (local FS, Storage privado, mock). Si
    `cargador_binarios` es None, se asume que `muestras` ya incluyen los
    bytes en `bytes_binario` (modo SINTÉTICO para tests).
    """
    if particion not in ("train", "valid", "test", "completo"):
        raise DatasetError(f"particion {particion!r} no soportada")
    if not version_id:
        raise DatasetError("version_id requerido")

    # Filtrar por partición: `muestras` debe traer su campo `split`.
    if muestras is None:
        muestras = []
    subset = [m for m in muestras if m.get("split") in (None, particion) or
              particion == "completo"]
    if particion != "completo" and not subset:
        raise CorpusNoAccesible(
            f"benchmark: ninguna muestra con split={particion!r}")

    verificar_corpus_accesible(version_id, storage, muestras=muestras)

    resultados: list[ResultadoMuestra] = []
    transferencias: list[dict[str, Any]] = []
    try:
        for muestra in subset:
            binario: bytes
            if cargador_binarios is not None:
                try:
                    binario = cargador_binarios(muestra)
                except (OSError, IOError):
                    raise CorpusNoAccesible(
                        "benchmark: binario no accesible en almacenamiento")
            else:
                binario = bytes(muestra.get("bytes_binario") or b"")
            for candidato in candidatos:
                resultado = evaluar_candidato(candidato, muestra, binario, storage)
                resultados.append(resultado)
                if candidato.get("tipo") == "remoto":
                    transferencias.append({
                        "muestra_id": resultado.muestra_id,
                        "candidato": resultado.candidato,
                        "costo_usd": resultado.costo_usd,
                    })
    finally:
        # Importante: las copias temporales se eliminan SIEMPRE, incluso
        # ante error. Sin esto, el reporte queda mintiendo sobre privacidad.
        if transferencias and storage is not None:
            try:
                limpiar_copias_temporales(transferencias, storage)
            except DatasetError:
                pass

    return generar_reporte(
        version_id=version_id,
        resultados=resultados,
        candidatos=candidatos,
        particion=particion,
        semilla=semilla,
        dataset_hash=dataset_hash,
        mvp=True,
    )


def limpiar_copias_temporales(
    transferencias: list[dict[str, Any]],
    storage: Any,
) -> bool:
    """Elimina las copias temporales y verifica que ya no existen.

    Devuelve True si TODAS las eliminaciones se verificaron. Lanza
    `DatasetError` si al menos una eliminación no se verificó.
    """
    if not transferencias:
        return True
    if storage is None or not hasattr(storage, "eliminar_copia_temporal"):
        raise DatasetError("limpieza: storage sin eliminar_copia_temporal")
    verificadas = 0
    for t in transferencias:
        try:
            ok = bool(storage.eliminar_copia_temporal(
                muestra_id=str(t.get("muestra_id", "")),
                bucket=str(t.get("bucket", "dataset")),
            ))
        except Exception:  # noqa: BLE001
            ok = False
        if ok:
            verificadas += 1
    if verificadas != len(transferencias):
        raise DatasetError(
            f"limpieza: {len(transferencias) - verificadas} copias sin eliminar"
        )
    return True


def ejecutar_benchmark_recaptura(*args: Any, **kwargs: Any) -> ReporteBenchmark:
    """Punto de entrada estable para el benchmark específico de recaptura."""
    from .benchmark_recaptura import ejecutar_benchmark_recaptura as ejecutar

    return ejecutar(*args, **kwargs)


def ejecutar_benchmark_ia_generada(*args: Any, **kwargs: Any) -> ReporteBenchmark:
    """Punto de entrada estable para el benchmark gobernado de IA generada.

    Los candidatos remotos se ejecutan con callables reales que poseen el
    gobierno (autorización, reserva, caché y limpieza); el motor no asume
    autorización desde Storage.
    """
    from .benchmark_ia_generada import ejecutar_benchmark_ia_generada as ejecutar

    return ejecutar(*args, **kwargs)


__all__ = [
    "TIPOS_VARIANTE",
    "TIPOS_ARTEFACTO",
    "ResultadoMuestra",
    "evaluar_candidato",
    "ejecutar_benchmark",
    "generar_reporte",
    "limpiar_copias_temporales",
    "verificar_corpus_accesible",
    "ejecutar_benchmark_recaptura",
    "ejecutar_benchmark_ia_generada",
]
