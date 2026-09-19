"""Configuración operativa validada y sin secretos serializables."""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Mapping


class ConfiguracionInvalida(ValueError):
    """El proceso no puede arrancar con la configuración recibida."""


@dataclass(frozen=True, slots=True)
class ConfiguracionWorker:
    worker_id: str
    database_url: str
    supabase_url: str
    service_role_key: str
    concurrency: int = 1
    poll_interval_s: float = 5
    heartbeat_interval_s: float = 30
    max_run_seconds: float = 540
    log_level: str = "INFO"
    entorno: str = "produccion"
    # Versión de dataset que el runtime usa como `version_id` de la reserva de
    # transferencias remotas de IA generada. Vacío = el adapter no reserva y la
    # señal queda no evaluable (fail-closed); no se inventa un default.
    dataset_version_inicial: str = ""
    dinov2_modelo_dir: str = ""
    open_meteo_base_url: str = "https://archive-api.open-meteo.com/v1/archive"
    overpass_url: str = "https://overpass-api.de/api/interpreter"
    # CAT-Net v2 (CA9): ruta del runtime aislado, checkout provisionado y pesos.
    # Vacíos = productor desactivado fail-closed; una configuración inválida no
    # impide el arranque, solo deja CAT desactivado.
    catnet_runtime_dir: str = ""
    catnet_runtime_python: str = ""
    catnet_source_dir: str = ""
    catnet_pesos: str = ""
    catnet_manifiesto: str = ""
    # Presupuesto solicitado del productor. No se usa crudo: la construcción
    # validada de la frontera (`configuracion_validada`) lo acota a 150 s por
    # evidencia, al límite de corrida y al margen del Worker
    # (`WORKER_MAX_RUN_SECONDS - 90 s`); si no alcanza, CAT queda desactivado.
    # El default coincide con `.env.example`.
    catnet_timeout_ms: int = 450000
    catnet_num_threads: int = 4

    def __repr__(self) -> str:  # never expose credentials in diagnostics
        return ("ConfiguracionWorker(worker_id={!r}, concurrency={!r}, "
                "poll_interval_s={!r}, heartbeat_interval_s={!r}, "
                "max_run_seconds={!r}, log_level={!r})").format(
                    self.worker_id, self.concurrency, self.poll_interval_s,
                    self.heartbeat_interval_s, self.max_run_seconds, self.log_level)


@dataclass(frozen=True, slots=True)
class ConfiguracionDataset:
    """Configuración del corpus privado y del benchmark reproducible.

    No incluye el bucket como secreto en `__repr__` (es una ruta, no una
    API key), pero seguimos la disciplina: si en el futuro el bucket
    contiene tokens en el path, revisar este método.
    """

    dataset_bucket: str
    dataset_version_inicial: str = "esperando_corpus"
    retencion_dias: int = 90
    benchmark_precision_min: float = 0.85
    benchmark_recall_min: float = 0.80
    max_imagenes: int = 75

    def __repr__(self) -> str:
        return ("ConfiguracionDataset(dataset_version_inicial={!r}, "
                "retencion_dias={!r}, benchmark_precision_min={!r}, "
                "benchmark_recall_min={!r}, max_imagenes={!r})").format(
                    self.dataset_version_inicial, self.retencion_dias,
                    self.benchmark_precision_min, self.benchmark_recall_min,
                    self.max_imagenes)


def _required(env: Mapping[str, str], name: str) -> str:
    value = env.get(name, "").strip()
    if not value:
        raise ConfiguracionInvalida(f"{name} requerido")
    return value


def _number(env: Mapping[str, str], name: str, default: str, *, integer=False) -> float | int:
    raw = env.get(name, default)
    try:
        value = int(raw) if integer else float(raw)
    except (TypeError, ValueError) as exc:
        raise ConfiguracionInvalida(f"{name} inválido") from exc
    if value <= 0:
        raise ConfiguracionInvalida(f"{name} debe ser positivo")
    return value


def cargar_configuracion(env: Mapping[str, str] | None = None, *, produccion: bool = True) -> ConfiguracionWorker:
    env = os.environ if env is None else env
    service_key = _required(env, "SUPABASE_SERVICE_ROLE_KEY") if produccion else env.get("SUPABASE_SERVICE_ROLE_KEY", "")
    concurrency = _number(env, "WORKER_CONCURRENCY", "1", integer=True)
    if concurrency > 8:
        raise ConfiguracionInvalida("WORKER_CONCURRENCY máximo 8")
    heartbeat = _number(env, "WORKER_HEARTBEAT_INTERVAL_S", "30")
    if heartbeat >= 600:
        raise ConfiguracionInvalida("WORKER_HEARTBEAT_INTERVAL_S debe ser menor que 600")
    entorno = env.get("QTPILLO_ENTORNO", "produccion").strip().lower()
    if entorno not in {"desarrollo", "produccion"}:
        raise ConfiguracionInvalida("QTPILLO_ENTORNO debe ser desarrollo|produccion")
    modelo_dir = env.get("DINOV2_MODELO_DIR", "").strip()
    if entorno == "produccion" and not modelo_dir:
        raise ConfiguracionInvalida("DINOV2_MODELO_DIR requerido")
    # `DATASET_VERSION_INICIAL` es la etiqueta de la versión vigente del corpus
    # privado; el runtime la usa como `version_id` de la reserva remota. Si
    # falta queda vacía y el adapter conserva el fail-closed (no reserva).
    version_dataset = env.get("DATASET_VERSION_INICIAL", "").strip()
    open_meteo = env.get("OPEN_METEO_BASE_URL", "https://archive-api.open-meteo.com/v1/archive").strip()
    overpass = env.get("OVERPASS_URL", "https://overpass-api.de/api/interpreter").strip()
    if entorno == "produccion":
        from .adaptadores.fuentes.geotemporal import validar_destino
        try:
            open_meteo = validar_destino(open_meteo, ("https://archive-api.open-meteo.com/v1/archive",), produccion=True)
            overpass = validar_destino(overpass, ("https://overpass-api.de/api/interpreter",), produccion=True)
        except ValueError as exc:
            raise ConfiguracionInvalida("destinos de contexto geotemporal inválidos") from exc
    return ConfiguracionWorker(
        worker_id=_required(env, "QTPILLO_WORKER_ID"),
        database_url=_required(env, "QTPILLO_DATABASE_URL"),
        supabase_url=_required(env, "SUPABASE_URL").rstrip("/"),
        service_role_key=service_key,
        concurrency=concurrency,
        poll_interval_s=_number(env, "WORKER_POLL_INTERVAL_S", "5"),
        heartbeat_interval_s=heartbeat,
        max_run_seconds=_number(env, "WORKER_MAX_RUN_SECONDS", "540"),
        log_level=env.get("WORKER_LOG_LEVEL", "INFO").upper(),
        entorno=entorno,
        dataset_version_inicial=version_dataset,
        dinov2_modelo_dir=modelo_dir,
        open_meteo_base_url=open_meteo,
        overpass_url=overpass,
        catnet_runtime_dir=env.get("CATNET_RUNTIME_DIR", "").strip(),
        catnet_runtime_python=env.get("CATNET_RUNTIME_PYTHON", "").strip(),
        catnet_source_dir=env.get("CATNET_SOURCE_DIR", "").strip(),
        catnet_pesos=env.get("CATNET_PESOS", "").strip(),
        catnet_manifiesto=env.get("CATNET_MANIFIESTO", "").strip(),
        catnet_timeout_ms=_catnet_entero(env, "CATNET_TIMEOUT_MS", 450000),
        catnet_num_threads=_catnet_entero(env, "CATNET_NUM_THREADS", 4, maximo=8),
    )


def _catnet_entero(env: Mapping[str, str], nombre: str, default: int, *, maximo: int | None = None) -> int:
    """Lee un entero CAT-Net; un valor inválido deja CAT desactivado, no rompe."""
    try:
        valor = int(env.get(nombre, str(default)))
    except (TypeError, ValueError):
        return default
    if valor <= 0:
        return default
    if maximo is not None:
        return min(valor, maximo)
    return valor


def cargar_configuracion_dataset(env: Mapping[str, str] | None = None) -> ConfiguracionDataset:
    """Carga ConfiguracionDataset desde entorno con validaciones.

    Variables leídas:
    - DATASET_BUCKET (required)
    - DATASET_VERSION_INICIAL (default "esperando_corpus")
    - DATASET_RETENCION_DIAS (default 90, integer, > 0)
    - DATASET_BENCHMARK_PRECISION_MIN (default 0.85)
    - DATASET_BENCHMARK_RECALL_MIN (default 0.80)
    - DATASET_MAX_IMAGENES (default 75, integer, rango 45-75)

    El bucket NO es una credencial pero se redacta igualmente en `__repr__`
    para mantener la disciplina de no loguear rutas de Storage.
    """
    env = os.environ if env is None else env
    bucket = _required(env, "DATASET_BUCKET")
    if bucket != bucket.strip():
        bucket = bucket.strip()
    version_inicial_raw = env.get("DATASET_VERSION_INICIAL", "esperando_corpus").strip()
    retencion = _number(env, "DATASET_RETENCION_DIAS", "90", integer=True)
    precision_min = _number(env, "DATASET_BENCHMARK_PRECISION_MIN", "0.85")
    recall_min = _number(env, "DATASET_BENCHMARK_RECALL_MIN", "0.80")
    max_imagenes_raw = env.get("DATASET_MAX_IMAGENES", "75")
    try:
        max_imagenes = int(max_imagenes_raw)
    except (TypeError, ValueError) as exc:
        raise ConfiguracionInvalida("DATASET_MAX_IMAGENES inválido") from exc
    if max_imagenes < 45 or max_imagenes > 75:
        raise ConfiguracionInvalida("DATASET_MAX_IMAGENES debe estar entre 45 y 75")
    if precision_min < 0 or precision_min > 1:
        raise ConfiguracionInvalida("DATASET_BENCHMARK_PRECISION_MIN debe estar entre 0 y 1")
    if recall_min < 0 or recall_min > 1:
        raise ConfiguracionInvalida("DATASET_BENCHMARK_RECALL_MIN debe estar entre 0 y 1")
    return ConfiguracionDataset(
        dataset_bucket=bucket,
        dataset_version_inicial=version_inicial_raw or "esperando_corpus",
        retencion_dias=retencion,
        benchmark_precision_min=precision_min,
        benchmark_recall_min=recall_min,
        max_imagenes=max_imagenes,
    )


@dataclass(frozen=True, slots=True)
class ConfiguracionProveedoresRemotos:
    """API keys de los proveedores remotos, nunca serializables.

    Solo `innti-dev` se usa en runtime; la clave del secundario existe para
    smoke/benchmark opt-in. Ambas son opcionales: sin autorización persistida
    el productor queda desactivado y no se construye ningún request.
    """

    innti_dev_api_key: str = ""
    opencode_go_api_key: str = ""

    def __repr__(self) -> str:  # nunca exponer credenciales
        return ("ConfiguracionProveedoresRemotos(innti_dev_configurado={!r}, "
                "opencode_go_configurado={!r})").format(
                    bool(self.innti_dev_api_key), bool(self.opencode_go_api_key))


def cargar_configuracion_remota(
    env: Mapping[str, str] | None = None,
) -> ConfiguracionProveedoresRemotos:
    env = os.environ if env is None else env
    return ConfiguracionProveedoresRemotos(
        innti_dev_api_key=env.get("INNTI_DEV_API_KEY", "").strip(),
        opencode_go_api_key=env.get("OPENCODE_GO_API_KEY", "").strip(),
    )
