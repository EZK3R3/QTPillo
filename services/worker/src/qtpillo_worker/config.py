"""Configuración operativa validada y sin secretos serializables."""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Mapping
from urllib.parse import urlsplit
from uuid import UUID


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
    # Margen que el apagado ordenado (SIGTERM/SIGINT) concede a la corrida en curso
    # antes de devolverla a la cola con `liberar_analisis`. El `stop_grace_period`
    # del servicio debe superarlo (ver README del worker).
    apagado_margen_s: float = 5
    # Archivo que el bucle principal toca en cada vuelta; el HEALTHCHECK del
    # contenedor mira su antigüedad. Vacío = sin archivo (desarrollo, pruebas).
    archivo_latido: str = ""
    log_level: str = "INFO"
    entorno: str = "produccion"
    # Detalle del recorrido/motivo conservado en cierres incompletos o fallidos.
    # `detallado` = etapa por etapa + motivo de la pieza; `minimo` = solo el
    # código de categoría. Default por entorno: desarrollo → detallado,
    # produccion → minimo. Se resuelve en `cargar_configuracion`.
    cierre_detalle: str = "minimo"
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
    # Clave privada Ed25519 de custodia (PEM PKCS#8) reutilizada para firmar el
    # aviso saliente (CA-webhook-saliente-ssdd). Opcional: sin ella, la
    # reconciliación crea el aviso sin firma y el worker nunca lo transmite
    # (queda no_enviado); no impide el arranque.
    firma_privada_path: str = ""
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
    detalle_env = env.get("QTPILLO_CIERRE_DETALLE", "").strip().lower()
    if detalle_env and detalle_env not in {"detallado", "minimo"}:
        raise ConfiguracionInvalida("QTPILLO_CIERRE_DETALLE debe ser detallado|minimo")
    cierre_detalle = detalle_env or ("detallado" if entorno == "desarrollo" else "minimo")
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
        apagado_margen_s=_number(env, "WORKER_SHUTDOWN_GRACE_S", "5"),
        archivo_latido=env.get("WORKER_HEALTH_FILE", "").strip(),
        log_level=env.get("WORKER_LOG_LEVEL", "INFO").upper(),
        entorno=entorno,
        cierre_detalle=cierre_detalle,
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
        firma_privada_path=env.get("QTPILLO_FIRMA_PRIVADA_PATH", "").strip(),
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


@dataclass(frozen=True, slots=True)
class ConfiguracionNeuroCNTVLM:
    """Configuración fail-closed exclusiva de la frontera visual NeuroCNT."""

    habilitado: bool = False
    base_url: str = ""
    modelo_id: str = ""
    api_key: str = ""
    timeout_s: int = 60
    max_intentos: int = 2

    def __repr__(self) -> str:
        return (
            "ConfiguracionNeuroCNTVLM(habilitado={!r}, base_url_configurada={!r}, "
            "modelo_id_configurado={!r}, api_key_configurada={!r}, timeout_s={!r}, "
            "max_intentos={!r})"
        ).format(
            self.habilitado,
            bool(self.base_url),
            bool(self.modelo_id),
            bool(self.api_key),
            self.timeout_s,
            self.max_intentos,
        )


def video_original_autorizado(env: Mapping[str, str] | None = None) -> bool:
    """`NEUROCNT_VIDEO_ORIGINAL_AUTORIZADO=1`: autoriza enviar el clip ORIGINAL al VLM de video.

    El clip original lleva rostros y placas sin redactar y viaja a un tercero (gateway
    innti, backend externo): solo se activa con una decisión del responsable del
    tratamiento. Cualquier valor distinto de ``1`` (o la ausencia) la deja apagada.
    """
    env = os.environ if env is None else env
    return str(env.get("NEUROCNT_VIDEO_ORIGINAL_AUTORIZADO", "")).strip() == "1"


def _booleano(env: Mapping[str, str], nombre: str, default: str = "0") -> bool:
    valor = env.get(nombre, default).strip().lower()
    if valor in {"1", "true", "yes", "si", "sí"}:
        return True
    if valor in {"0", "false", "no", ""}:
        return False
    raise ConfiguracionInvalida(f"{nombre} inválido")


def _url_https_aprobada(valor: str, nombre: str) -> str:
    """Valida un destino HTTPS sin credenciales, query, fragmento ni puerto."""
    url = valor.strip().rstrip("/")
    try:
        partes = urlsplit(url)
        puerto = partes.port
    except ValueError as exc:
        raise ConfiguracionInvalida(f"{nombre} inválida") from exc
    if (
        partes.scheme != "https"
        or not partes.netloc
        or partes.username is not None
        or partes.password is not None
        or partes.query
        or partes.fragment
        or puerto is not None
        or "@" in partes.netloc
    ):
        raise ConfiguracionInvalida(f"{nombre} inválida")
    if any(ord(caracter) < 32 or caracter.isspace() for caracter in url):
        raise ConfiguracionInvalida(f"{nombre} inválida")
    return url


#: Hosts a los que puede viajar `INNTI_DEV_API_KEY`, en cualquier entorno: el
#: gateway OpenAI-compatible de Quipux (LiteLLM) que sirve el modelo `innti-dev`.
#: Solo hosts que resuelven y opera Quipux: un dominio sin dueño en la lista
#: expondría la clave a quien lo registre.
HOSTS_APROBADOS_INNTI_DEV = frozenset({"litellm.quipux.com"})

#: Hosts a los que puede viajar `OPENCODE_GO_API_KEY`: el gateway OpenCode Go del
#: candidato secundario de IA generada. Solo lo usan el smoke y el benchmark
#: opt-in, y solo con una autorización vigente de ese proveedor en la base.
HOSTS_APROBADOS_OPENCODE_GO = frozenset({"opencode.ai"})


def _url_innti_aprobada(valor: str, nombre: str) -> str:
    """Destino HTTPS de `innti-dev`: forma segura y host en la allowlist."""
    url = _url_https_aprobada(valor, nombre)
    if (urlsplit(url).hostname or "").lower() not in HOSTS_APROBADOS_INNTI_DEV:
        raise ConfiguracionInvalida(f"{nombre} fuera de allowlist")
    return url


def cargar_configuracion_neurocnt_vlm(
    env: Mapping[str, str] | None = None,
) -> ConfiguracionNeuroCNTVLM:
    """Carga la habilitación visual; por defecto no puede abrir red."""
    env = os.environ if env is None else env
    habilitado = _booleano(env, "NEUROCNT_VLM_HABILITADO")
    base_url = env.get("NEUROCNT_VLM_BASE_URL", "").strip()
    modelo_id = env.get("NEUROCNT_VLM_MODELO_ID", "").strip()
    api_key = env.get("INNTI_DEV_API_KEY", "").strip()
    try:
        timeout_s = int(env.get("NEUROCNT_VLM_TIMEOUT_S", "60"))
        max_intentos = int(env.get("NEUROCNT_VLM_MAX_INTENTOS", "2"))
    except (TypeError, ValueError) as exc:
        raise ConfiguracionInvalida("configuración NeuroCNT VLM inválida") from exc
    if not 1 <= timeout_s <= 60:
        raise ConfiguracionInvalida("NEUROCNT_VLM_TIMEOUT_S debe estar entre 1 y 60")
    if not 1 <= max_intentos <= 2:
        raise ConfiguracionInvalida("NEUROCNT_VLM_MAX_INTENTOS debe estar entre 1 y 2")
    if not habilitado:
        return ConfiguracionNeuroCNTVLM(
            habilitado=False,
            base_url=base_url,
            modelo_id=modelo_id,
            api_key=api_key,
            timeout_s=timeout_s,
            max_intentos=max_intentos,
        )
    if not base_url or not api_key or not modelo_id:
        raise ConfiguracionInvalida("configuración NeuroCNT VLM incompleta")
    try:
        UUID(modelo_id)
    except (ValueError, AttributeError, TypeError) as exc:
        raise ConfiguracionInvalida("NEUROCNT_VLM_MODELO_ID inválido") from exc
    return ConfiguracionNeuroCNTVLM(
        habilitado=True,
        base_url=_url_innti_aprobada(base_url, "NEUROCNT_VLM_BASE_URL"),
        modelo_id=modelo_id,
        api_key=api_key,
        timeout_s=timeout_s,
        max_intentos=max_intentos,
    )


@dataclass(frozen=True, slots=True)
class ConfiguracionNeuroCNT:
    """Configuración fail-closed de la operación durable NeuroCNT (posición 7).

    Solo fija las fronteras y el presupuesto del trabajo; los límites de red,
    tamaños, reintentos por llamada y la marca de paso no varían por entorno.
    """

    habilitado_consulta: bool = False
    incluir_simuladas: bool = False
    max_intentos: int = 3

    def __repr__(self) -> str:
        return (
            "ConfiguracionNeuroCNT(habilitado_consulta={!r}, incluir_simuladas={!r}, "
            "max_intentos={!r})"
        ).format(self.habilitado_consulta, self.incluir_simuladas, self.max_intentos)


def cargar_configuracion_neurocnt(
    env: Mapping[str, str] | None = None,
) -> ConfiguracionNeuroCNT:
    """Carga la operación durable; por defecto no habilita consulta ni simuladas.

    `NEUROCNT_INCLUIR_SIMULADAS=1` solo se admite con `QTPILLO_ENTORNO=desarrollo`
    (fail-closed: cualquier otro entorno, incluida la ausencia, rechaza). El
    adaptador de consulta y la guardia de la base vuelven a fallar cerrado.
    """
    env = os.environ if env is None else env
    habilitado_consulta = _booleano(env, "NEUROCNT_CONSULTA_HABILITADA")
    incluir_simuladas = _booleano(env, "NEUROCNT_INCLUIR_SIMULADAS")
    crudo = env.get("NEUROCNT_MAX_INTENTOS", "3")
    try:
        max_intentos = int(str(crudo).strip())
    except (TypeError, ValueError) as exc:
        raise ConfiguracionInvalida("NEUROCNT_MAX_INTENTOS inválido") from exc
    if not 1 <= max_intentos <= 10:
        raise ConfiguracionInvalida("NEUROCNT_MAX_INTENTOS debe estar entre 1 y 10")
    if incluir_simuladas:
        entorno = env.get("QTPILLO_ENTORNO", "produccion").strip().lower()
        if entorno != "desarrollo":
            raise ConfiguracionInvalida(
                "NEUROCNT_INCLUIR_SIMULADAS solo se admite en desarrollo"
            )
    return ConfiguracionNeuroCNT(
        habilitado_consulta=habilitado_consulta,
        incluir_simuladas=incluir_simuladas,
        max_intentos=max_intentos,
    )


@dataclass(frozen=True, slots=True)
class ConfiguracionNeuroCNTEvaluador:
    """Configuración fail-closed exclusiva de la evaluación normativa NeuroCNT."""

    habilitado: bool = False
    base_url: str = ""
    modelo_id: str = ""
    api_key: str = ""
    timeout_s: int = 60
    max_intentos: int = 2

    def __repr__(self) -> str:
        return (
            "ConfiguracionNeuroCNTEvaluador(habilitado={!r}, base_url_configurada={!r}, "
            "modelo_id_configurado={!r}, api_key_configurada={!r}, timeout_s={!r}, "
            "max_intentos={!r})"
        ).format(
            self.habilitado,
            bool(self.base_url),
            bool(self.modelo_id),
            bool(self.api_key),
            self.timeout_s,
            self.max_intentos,
        )


#: Destino aprobado de producción del evaluador normativo (URL base exacta del
#: gateway; el adaptador añade `/chat/completions`).
DESTINOS_APROBADOS_NEUROCNT_EVALUADOR = ("https://litellm.quipux.com/v1",)


def cargar_configuracion_neurocnt_evaluador(
    env: Mapping[str, str] | None = None,
) -> ConfiguracionNeuroCNTEvaluador:
    """Carga la habilitación del evaluador; por defecto no puede abrir red."""
    env = os.environ if env is None else env
    habilitado = _booleano(env, "NEUROCNT_EVALUADOR_HABILITADO")
    base_url = env.get("NEUROCNT_EVALUADOR_BASE_URL", "").strip()
    modelo_id = env.get("NEUROCNT_EVALUADOR_MODELO_ID", "").strip()
    api_key = env.get("INNTI_DEV_API_KEY", "").strip()
    # Deuda documentada (B-06): plazo e intentos del evaluador se leen del entorno, con
    # los mismos valores que publica `modelos_ia.parametros` de la identidad (timeout_s=60,
    # max_intentos=2, lote 109). Llevarlos a la fila exige pasar la política por el puerto
    # puro `ProveedorEvaluacion` en cada evaluación; hasta entonces el entorno manda y la
    # fila es la referencia. El VLM de capacidades ya toma los suyos de la fila.
    try:
        timeout_s = int(env.get("NEUROCNT_EVALUADOR_TIMEOUT_S", "60"))
        max_intentos = int(env.get("NEUROCNT_EVALUADOR_MAX_INTENTOS", "2"))
    except (TypeError, ValueError) as exc:
        raise ConfiguracionInvalida("configuración NeuroCNT evaluador inválida") from exc
    if not 1 <= timeout_s <= 60:
        raise ConfiguracionInvalida("NEUROCNT_EVALUADOR_TIMEOUT_S debe estar entre 1 y 60")
    if not 1 <= max_intentos <= 2:
        raise ConfiguracionInvalida("NEUROCNT_EVALUADOR_MAX_INTENTOS debe estar entre 1 y 2")
    if not habilitado:
        return ConfiguracionNeuroCNTEvaluador(
            habilitado=False,
            base_url=base_url,
            modelo_id=modelo_id,
            api_key=api_key,
            timeout_s=timeout_s,
            max_intentos=max_intentos,
        )
    if not base_url or not api_key or not modelo_id:
        raise ConfiguracionInvalida("configuración NeuroCNT evaluador incompleta")
    try:
        UUID(modelo_id)
    except (ValueError, AttributeError, TypeError) as exc:
        raise ConfiguracionInvalida("NEUROCNT_EVALUADOR_MODELO_ID inválido") from exc
    url = _url_innti_aprobada(base_url, "NEUROCNT_EVALUADOR_BASE_URL")
    entorno = env.get("QTPILLO_ENTORNO", "produccion").strip().lower()
    if entorno not in {"desarrollo", "produccion"}:
        raise ConfiguracionInvalida("QTPILLO_ENTORNO debe ser desarrollo|produccion")
    if entorno == "produccion":
        from .adaptadores.fuentes.geotemporal import validar_destino

        try:
            url = validar_destino(url, DESTINOS_APROBADOS_NEUROCNT_EVALUADOR, produccion=True)
        except ValueError as exc:
            raise ConfiguracionInvalida("NEUROCNT_EVALUADOR_BASE_URL fuera de allowlist") from exc
    return ConfiguracionNeuroCNTEvaluador(
        habilitado=True,
        base_url=url,
        modelo_id=modelo_id,
        api_key=api_key,
        timeout_s=timeout_s,
        max_intentos=max_intentos,
    )


@dataclass(frozen=True, slots=True)
class ConfiguracionOCR:
    """Configuración fail-closed de la lectura OCR de la placa objetivo.

    El interruptor arranca apagado en todos los entornos; la lectura solo se
    habilita efectivamente con bandera, URL y token presentes. La URL es un
    parámetro de despliegue y el token un secreto: ninguno se expone en
    ``__repr__`` (solo sus banderas de presencia).
    """

    habilitado: bool = False
    url: str = ""
    token: str = ""
    timeout_ms: int = 10000
    confianza_min: float = 0.80

    @property
    def habilitado_efectivo(self) -> bool:
        """Solo con bandera, URL y token la lectura puede abrir red."""
        return self.habilitado and bool(self.url) and bool(self.token)

    def __repr__(self) -> str:  # nunca exponer el token ni la URL
        return (
            "ConfiguracionOCR(habilitado={!r}, url_configurada={!r}, "
            "token_configurado={!r}, timeout_ms={!r}, confianza_min={!r})"
        ).format(
            self.habilitado,
            bool(self.url),
            bool(self.token),
            self.timeout_ms,
            self.confianza_min,
        )


def cargar_configuracion_ocr(
    env: Mapping[str, str] | None = None,
) -> ConfiguracionOCR:
    """Carga la lectura OCR fail-closed; nunca lanza por credencial ausente.

    Una URL inválida, un timeout o una confianza fuera de rango se degradan al
    default/apagado en lugar de interrumpir el arranque: sin URL y token la
    lectura queda apagada y el reporte se comporta exactamente como hoy
    (cero llamadas al proveedor).
    """
    env = os.environ if env is None else env
    habilitado = _booleano(env, "NEURALMASK_OCR_HABILITADO")
    url = env.get("NEURALMASK_PLATE_RECOGNIZER_URL", "").strip()
    token = env.get("NEURALMASK_PLATE_RECOGNIZER_TOKEN", "").strip()
    try:
        timeout_ms = int(str(env.get("NEURALMASK_PLATE_RECOGNIZER_TIMEOUT_MS", "10000")).strip())
    except (TypeError, ValueError):
        timeout_ms = 10000
    if not 1 <= timeout_ms <= 60000:
        timeout_ms = 10000
    try:
        confianza_min = float(str(env.get("NEURALMASK_OCR_CONFIANZA_MIN", "0.80")).strip())
    except (TypeError, ValueError):
        confianza_min = 0.80
    if not 0 < confianza_min <= 1:
        confianza_min = 0.80
    if url:
        from neuralmask.ocr_placas import HOSTS_APROBADOS_PLATE_RECOGNIZER

        try:
            url = _url_https_aprobada(url, "NEURALMASK_PLATE_RECOGNIZER_URL")
            # El token solo viaja a la API de Plate Recognizer (como la clave de
            # innti a su gateway): otro host apaga la lectura.
            if (urlsplit(url).hostname or "").lower() not in HOSTS_APROBADOS_PLATE_RECOGNIZER:
                raise ConfiguracionInvalida("NEURALMASK_PLATE_RECOGNIZER_URL fuera de allowlist")
        except ConfiguracionInvalida:
            # URL inválida o fuera de allowlist: lectura apagada, arranque intacto.
            url = ""
    return ConfiguracionOCR(
        habilitado=habilitado,
        url=url,
        token=token,
        timeout_ms=timeout_ms,
        confianza_min=confianza_min,
    )


@dataclass(frozen=True, slots=True)
class ConfiguracionExportacion:
    """Exportación del dataset de entrenamiento a Cloudflare R2 (DA-92, DA-93).

    Apagada salvo ``QTPILLO_EXPORTACION_HABILITADA=1``: sin la bandera la herramienta sale con 0 sin tocar la base
    ni R2. Encendida, exige la cuenta, el bucket, el token de objetos (``R2_ACCESS_KEY_ID`` = id del token,
    ``R2_SECRET_ACCESS_KEY`` = SHA-256 de su valor), la sal del seudónimo y las conexiones del worker. Las formas
    (cuenta de 32 hex, nombre de bucket, sal ≥ 32 bytes) se validan al construir el cliente y el exportador.
    ``repr`` solo dice qué está definido, nunca un valor.
    """

    habilitada: bool = False
    cuenta_id: str = ""
    bucket: str = ""
    r2_id_clave: str = ""
    r2_secreto: str = ""
    sal: str = ""
    limite: int = 200
    database_url: str = ""
    supabase_url: str = ""
    service_role_key: str = ""

    def faltantes_r2(self) -> tuple[str, ...]:
        """Variables de R2 ausentes (lo único que necesita ``--comprobar``)."""
        return tuple(nombre for nombre, valor in (
            ("CLOUDFLARE_ACCOUNT_ID", self.cuenta_id), ("R2_BUCKET", self.bucket),
            ("R2_ACCESS_KEY_ID", self.r2_id_clave), ("R2_SECRET_ACCESS_KEY", self.r2_secreto),
        ) if not valor)

    def faltantes(self) -> tuple[str, ...]:
        """Todas las variables que la exportación encendida necesita y no están."""
        return self.faltantes_r2() + tuple(nombre for nombre, valor in (
            ("QTPILLO_DATASET_SAL", self.sal), ("QTPILLO_DATABASE_URL", self.database_url),
            ("SUPABASE_URL", self.supabase_url), ("SUPABASE_SERVICE_ROLE_KEY", self.service_role_key),
        ) if not valor)

    def __repr__(self) -> str:
        return (
            "ConfiguracionExportacion(habilitada={!r}, bucket={!r}, limite={!r}, cuenta_configurada={!r}, "
            "credenciales_r2_configuradas={!r}, sal_configurada={!r}, conexiones_configuradas={!r})"
        ).format(self.habilitada, self.bucket, self.limite, bool(self.cuenta_id),
                 bool(self.r2_id_clave and self.r2_secreto), bool(self.sal),
                 bool(self.database_url and self.supabase_url and self.service_role_key))


#: Casos por corrida cuando no se indica ``QTPILLO_EXPORTACION_LIMITE`` ni ``--limite`` (parámetro operativo).
EXPORTACION_LIMITE_DEFECTO = 200
EXPORTACION_LIMITE_MAXIMO = 5000


def validar_limite_exportacion(crudo: object, nombre: str = "QTPILLO_EXPORTACION_LIMITE") -> int:
    try:
        limite = int(str(crudo).strip())
    except (TypeError, ValueError) as exc:
        raise ConfiguracionInvalida(f"{nombre} inválido") from exc
    if not 1 <= limite <= EXPORTACION_LIMITE_MAXIMO:
        raise ConfiguracionInvalida(f"{nombre} debe estar entre 1 y {EXPORTACION_LIMITE_MAXIMO}")
    return limite


def cargar_configuracion_exportacion(env: Mapping[str, str] | None = None) -> ConfiguracionExportacion:
    """Lee la exportación del entorno. Bandera o límite inválidos → ``ConfiguracionInvalida``; nunca lee la red."""
    env = os.environ if env is None else env
    return ConfiguracionExportacion(
        habilitada=_booleano(env, "QTPILLO_EXPORTACION_HABILITADA"),
        cuenta_id=env.get("CLOUDFLARE_ACCOUNT_ID", "").strip(),
        bucket=env.get("R2_BUCKET", "").strip(),
        r2_id_clave=env.get("R2_ACCESS_KEY_ID", "").strip(),
        r2_secreto=env.get("R2_SECRET_ACCESS_KEY", "").strip(),
        sal=env.get("QTPILLO_DATASET_SAL", "").strip(),
        limite=validar_limite_exportacion(env.get("QTPILLO_EXPORTACION_LIMITE", str(EXPORTACION_LIMITE_DEFECTO))),
        database_url=env.get("QTPILLO_DATABASE_URL", "").strip(),
        supabase_url=env.get("SUPABASE_URL", "").strip().rstrip("/"),
        service_role_key=env.get("SUPABASE_SERVICE_ROLE_KEY", "").strip(),
    )


@dataclass(frozen=True, slots=True)
class ConfiguracionVLMInnti:
    """Destino del VLM innti para las capacidades de percepción.

    La credencial es la vigente de innti (``INNTI_DEV_API_KEY``); el modelo se
    resuelve desde la declaración del perfil, no desde acá. La URL es un
    parámetro de despliegue validado contra la allowlist del gateway de Quipux;
    nunca lleva credenciales ni se expone como secreto.
    """

    base_url: str = ""

    def __repr__(self) -> str:  # nunca exponer la URL con detalle
        return "ConfiguracionVLMInnti(base_url_configurada={!r})".format(
            bool(self.base_url)
        )


#: Gateway OpenAI-compatible por defecto del VLM innti (mismo que ia_generada).
VLM_INNTI_BASE_URL_DEFAULT = "https://litellm.quipux.com"


def cargar_configuracion_vlm_innti(
    env: Mapping[str, str] | None = None,
) -> ConfiguracionVLMInnti:
    """Carga el destino VLM con default del gateway y validación de allowlist.

    Sin ``VLM_INNTI_BASE_URL`` se usa el gateway por defecto. Una URL fuera de
    la allowlist de innti se degrada al default (nunca se abre red a un destino
    no aprobado).
    """
    env = os.environ if env is None else env
    valor = str(env.get("VLM_INNTI_BASE_URL", "") or "").strip()
    if not valor:
        return ConfiguracionVLMInnti(base_url=VLM_INNTI_BASE_URL_DEFAULT)
    try:
        return ConfiguracionVLMInnti(base_url=_url_innti_aprobada(valor, "VLM_INNTI_BASE_URL"))
    except ConfiguracionInvalida:
        return ConfiguracionVLMInnti(base_url=VLM_INNTI_BASE_URL_DEFAULT)


@dataclass(frozen=True, slots=True)
class ConfiguracionRunt:
    """Configuración fail-closed del proveedor RUNT simulado.

    ``modo`` selecciona el simulador (``mock``) o un stub omitido
    (``desactivado``). La semilla por defecto hace reproducible cada corrida.
    ``PLACAPI_KEY`` pertenece al adaptador real (fuera de alcance) y este loader
    NUNCA la lee ni la loguea: en modo mock no hay credencial que exponer.
    """

    modo: str = "mock"
    semilla_default: int = 0

    def __repr__(self) -> str:  # nunca expone credenciales (no hay ninguna en mock)
        return "ConfiguracionRunt(modo={!r}, semilla_default={!r})".format(
            self.modo, self.semilla_default
        )


def cargar_configuracion_runt(
    env: Mapping[str, str] | None = None,
) -> ConfiguracionRunt:
    """Carga la configuración RUNT fail-closed; nunca lanza por valor inválido.

    ``RUNT_MODO`` ausente o raro → ``mock`` (el simulador es el default seguro
    del piloto); ``desactivado`` deja la etapa en stub omitido. ``RUNT_SEMILLA``
    es un entero tolerante: un valor no numérico se degrada a ``0`` sin abortar
    el arranque. Nunca se lee ``PLACAPI_KEY``.
    """
    env = os.environ if env is None else env
    modo_env = str(env.get("RUNT_MODO", "") or "").strip().lower()
    modo = modo_env if modo_env in {"mock", "desactivado"} else "mock"
    try:
        semilla = int(str(env.get("RUNT_SEMILLA", "0")).strip())
    except (TypeError, ValueError):
        semilla = 0
    return ConfiguracionRunt(modo=modo, semilla_default=semilla)
