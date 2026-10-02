"""Entrypoint `python -m qtpillo_worker`.

Sin argumentos toma corridas de la cola mientras la readiness lo permita.
`--preflight` corre cada sonda una vez (más la carga del perfil vigente en
PixelGuard), imprime un JSON sin secretos y sale sin tomar trabajo (0 listo,
1 no listo).
"""

from __future__ import annotations

import argparse
import json
import logging
import signal
import sys
import threading
from collections.abc import Callable, Mapping, Sequence
from typing import Any

from .config import (
    HOSTS_APROBADOS_INNTI_DEV,
    cargar_configuracion,
    cargar_configuracion_neurocnt,
    cargar_configuracion_neurocnt_evaluador,
    cargar_configuracion_neurocnt_vlm,
    cargar_configuracion_ocr,
    cargar_configuracion_remota,
    cargar_configuracion_runt,
    cargar_configuracion_vlm_innti,
    video_original_autorizado,
)
from .adaptadores.postgres import PostgresWorker, conectar_psycopg
from .adaptadores.persistencia.postgres import PostgresRepositorio
from .adaptadores.persistencia.neurocnt import RepositorioNeuroCNTPostgres
from .adaptadores.storage import SupabaseStorage
from .avisos import ejecutar_ciclo_avisos
from qtpillo_adaptadores.avisos_postgres import RepositorioAvisosPostgres
from qtpillo_adaptadores.avisos_salida import crear_firmador_aviso, huella_sha256
from qtpillo_adaptadores.webhook_destino import PublicadorEnrutado, PublicadorHttp, PublicadorMock
from .pixelguard import ejecutar_pixelguard
from .composicion import construir_dependencias_corrida
from .runtime import WorkerRuntime
from .orquestacion.redaccion import coordinar_redaccion
from .orquestacion.neurocnt import ejecutar_subtrabajo_neurocnt
from .adaptadores.fuentes.open_meteo import OpenMeteoClient
from .adaptadores.fuentes.overpass import OverpassClient
from .adaptadores.fuentes.fixtures_contexto import cargar_fixtures_desarrollo
from .adaptadores.fuentes.consulta_normativa import ConsultaNormativaWeb
from .adaptadores.fuentes.consulta_normativa_repositorio import RepositorioConsultasPostgres
from .adaptadores.inferencia.dinov2 import DinoV2Inferencia, validar_snapshot
from .adaptadores.inferencia.neurocnt_evaluador import (
    CLAVE_MODELO_NEUROCNT_EVALUADOR,
    PROMPT_VERSION_NEUROCNT_EVALUADOR,
    PROMPT_VERSIONS_NEUROCNT_EVALUADOR_ADMITIDAS,
)
from .adaptadores.inferencia.neurocnt_vlm import (
    CLAVE_MODELO_NEUROCNT_VLM,
    PROMPT_VERSIONS_NEUROCNT_VLM_ADMITIDAS,
)
from .adaptadores.inferencia.ia_generada import (
    GobiernoIA,
    SERVICIO_IA_GENERADA,
)
from .adaptadores.inferencia.neuralmask_disponibilidad import comprobar_neuralmask
from .errores import describir_error
from .orquestacion.contexto import CoordinadorContexto

log = logging.getLogger(__name__)

#: Coordinador de redacción de producción. Un arnés que inyecta el suyo en
#: `coordinar_redaccion` no depende de EgoBlur y su readiness no lo exige.
COORDINADOR_REDACCION_PRODUCTIVO = coordinar_redaccion
#: Snapshots DINOv2 ya validados en este proceso: el modelo se carga una vez al
#: arrancar y re-leer ~700 MB en cada sondeo mientras el worker no está listo no
#: cambia lo que corre.
_SNAPSHOTS_DINOV2_VALIDADOS: set[str] = set()


class AccesosPorCorrida:
    """Referencias de acceso auditado vigentes solo dentro de una corrida.

    Cada corrida corre en su hilo del pool: el mapa es local al hilo y la corrida
    lo reinicia al empezar, de modo que un análisis nunca reutiliza el acceso que
    registró otro análisis ni una referencia de Storage de una corrida anterior.
    """

    def __init__(self) -> None:
        self._local = threading.local()

    def _mapa(self) -> dict:
        mapa = getattr(self._local, "accesos", None)
        if mapa is None:
            mapa = {}
            self._local.accesos = mapa
        return mapa

    def reiniciar(self) -> None:
        self._local.accesos = {}

    def obtener(self, evidencia_id):
        return self._mapa().get(evidencia_id)

    def fijar(self, evidencia_id, acceso) -> None:
        self._mapa()[evidencia_id] = acceso

    # Vista compatible con el parámetro `accesos` de
    # `composicion.construir_dependencias_corrida`: el mapa por corrida se usa
    # como el dict de accesos que antes vivía suelto en `main`.
    def get(self, evidencia_id, default=None):
        return self._mapa().get(evidencia_id, default)

    def __setitem__(self, evidencia_id, acceso) -> None:
        self._mapa()[evidencia_id] = acceso


def construir_gobierno_ia(postgres: PostgresWorker) -> GobiernoIA:
    """Gobierno productivo del productor remoto: callbacks, sin red al construir."""

    def _reservar(**kwargs) -> str | None:
        return postgres.reservar_transferencia_ia_generada(
            kwargs["version"], kwargs["proveedor_nombre"], kwargs["contexto"],
            kwargs["muestra_id"], kwargs["servicio"], kwargs["modelo"],
            kwargs["revision"], kwargs["prompt"], kwargs["costo_estimado"],
            kwargs["datos"],
        )

    def _fijar_cache(sha: str, proveedor: str, servicio: str, modelo: str,
                     revision: str, prompt: str, estado: str,
                     clasificacion: str | None, indicador: float | None,
                     confianza: float | None):
        return postgres.fijar_cache_ia_generada(
            sha, proveedor, servicio, modelo, revision, prompt, estado,
            clasificacion, indicador, confianza,
        )

    return GobiernoIA(
        autorizacion=lambda: postgres.consultar_autorizacion_proveedor_ia_generada(
            SERVICIO_IA_GENERADA),
        aceptacion=lambda servicio, modelo, revision, prompt: bool(
            postgres.consultar_aceptacion_proveedor_ia_generada(
                servicio, modelo, revision, prompt)),
        reservar=_reservar,
        cerrar=lambda tid, resultado, vol, costo, elim: (
            postgres.cerrar_transferencia_ia_generada(
                tid, resultado, vol, costo, elim)),
        consultar_cache=lambda sha, servicio, modelo, revision, prompt: (
            postgres.consultar_cache_ia_generada(sha, servicio, modelo, revision, prompt)),
        fijar_cache=_fijar_cache,
    )


def construir_proveedores_ia(
    postgres: PostgresWorker, configuracion_worker,
    configuracion_remota=None,
) -> dict[str, object]:
    """Wiring runtime: solo `innti-dev`, con gobierno fail-closed.

    Sin API key, autorización o aceptación vigente la señal queda desactivada
    o no evaluable; el adapter nunca abre red sin gobierno. La versión de
    dataset de la reserva proviene de `DATASET_VERSION_INICIAL`; si falta,
    `version_dataset` queda en `None` y el adapter no reserva (fail-closed).
    La clave es la de `innti-dev` y viaja solo a los hosts de su gateway
    (`HOSTS_APROBADOS_INNTI_DEV`), cualquiera sea el destino que autorice la base.
    """
    remota = configuracion_remota or cargar_configuracion_remota()
    version_dataset = str(
        getattr(configuracion_worker, "dataset_version_inicial", "") or ""
    ).strip() or None
    return {
        "api_key": remota.innti_dev_api_key,
        "hosts_aprobados": HOSTS_APROBADOS_INNTI_DEV,
        "gobierno": construir_gobierno_ia(postgres),
        "version_dataset": version_dataset,
    }


def comprobar_dinov2_listo(config, adaptador) -> bool:
    """Readiness verifica el mismo directorio configurado que usa el adaptador.

    La validación completa (manifiesto, revisión y checksums) se hace una vez por
    directorio y proceso; los sondeos siguientes solo confirman el adaptador.
    """
    if adaptador is None or not callable(adaptador):
        return False
    directorio = str(config.dinov2_modelo_dir)
    if directorio in _SNAPSHOTS_DINOV2_VALIDADOS:
        return True
    if not validar_snapshot(config.dinov2_modelo_dir):
        return False
    _SNAPSHOTS_DINOV2_VALIDADOS.add(directorio)
    return True


def comprobar_neuralmask_listo(coordinador: Any = None, *, profundo: bool = False) -> Any:
    """Readiness de la redacción: exige EgoBlur disponible con el coordinador de producción.

    Lanza `NeuralMaskNoDisponible` (fase y código seguros) si falta el runtime, el
    par JIT o el manifiesto operativo apto; así un worker sin redacción no toma
    corridas que solo podría reintentar hasta `fallido`.
    """
    coordinador = coordinar_redaccion if coordinador is None else coordinador
    if not callable(coordinador):
        return False
    if coordinador is not COORDINADOR_REDACCION_PRODUCTIVO:
        return True
    return comprobar_neuralmask(profundo=profundo)


def comprobar_neurocnt_listo(repositorio_neurocnt: Any, config_vlm: Any, config_evaluador: Any) -> bool:
    """Readiness del subtrabajo NeuroCNT: operación cableada e identidad de cada frontera activa.

    Para cada frontera habilitada exige en `modelos_ia` la clave activa con su tipo y
    un `prompt_version` que el código sabe ejecutar, y que su id coincida con
    `NEUROCNT_*_MODELO_ID`: la corrida compone la solicitud con el id de la base y el
    adaptador la rechaza si difiere del configurado (p. ej. UUID de otra base). El
    evaluador admite `PROMPT_VERSIONS_NEUROCNT_EVALUADOR_ADMITIDAS`: un worker desplegado
    antes de que la base pase la identidad a v3 sigue listo y evalúa con v2, sin casos. La
    percepción admite `PROMPT_VERSIONS_NEUROCNT_VLM_ADMITIDAS` con la misma regla: la identidad
    visual v2 sigue lista y percibe con el texto v2 hasta que la base publique la v3.
    """
    if not callable(ejecutar_subtrabajo_neurocnt):
        return False
    fronteras = []
    if config_vlm.habilitado:
        fronteras.append((CLAVE_MODELO_NEUROCNT_VLM, "vlm", PROMPT_VERSIONS_NEUROCNT_VLM_ADMITIDAS,
                          config_vlm.modelo_id))
    if config_evaluador.habilitado:
        fronteras.append((CLAVE_MODELO_NEUROCNT_EVALUADOR, "llm",
                          PROMPT_VERSIONS_NEUROCNT_EVALUADOR_ADMITIDAS, config_evaluador.modelo_id))
    try:
        for clave, tipo, versiones, modelo_id in fronteras:
            identidad = repositorio_neurocnt.identidad_modelo(clave)
            if not identidad or not identidad.get("activo") \
                    or str(identidad.get("tipo")) != tipo \
                    or identidad.get("prompt_version") not in versiones \
                    or str(identidad.get("id")).lower() != str(modelo_id).lower():
                return False
    except Exception:  # noqa: BLE001
        return False
    return True


class PerfilVigenteNoUtilizable(RuntimeError):
    """El perfil vigente no carga en PixelGuard: las corridas nuevas no podrían correr."""

    def __init__(self, codigo: str, motivo: str = "") -> None:
        super().__init__(codigo)
        self.codigo = codigo
        self.motivo = motivo


def comprobar_perfil_vigente(postgres: PostgresWorker) -> dict[str, Any]:
    """Preflight: el perfil con el que se encolan las corridas nuevas carga en PixelGuard.

    El motivo de un rechazo es la guarda del cargador (claves de configuración, sin
    datos de reportes), saneado para logs.
    """
    from qtpillo_pixelguard.contratos import PerfilInvalido

    from .errores import sanear_log

    try:
        perfil = postgres.perfil_vigente()
    except PerfilInvalido as exc:
        raise PerfilVigenteNoUtilizable("perfil_vigente_invalido", sanear_log(str(exc), 200)) from None
    if perfil is None:
        raise PerfilVigenteNoUtilizable("perfil_vigente_ausente")
    return {"clave": perfil.clave}


_REQUISITOS_IA_GENERADA = (
    "clave_configurada", "version_dataset_configurada", "autorizado",
    "destino_aprobado", "aceptacion_vigente",
)


class RuntimeVideoNoDisponible(RuntimeError):
    """Falta un binario/insumo del runtime de video (ffmpeg/ffprobe). Falla operativa distinguible."""

    def __init__(self, motivo: str) -> None:
        super().__init__("runtime_video_no_disponible")
        self.fase = "runtime"
        self.motivo = motivo


def construir_motor_video(
    config_vlm: Any,
    repo_motor: Any,
    *,
    autorizado: bool,
    cliente: Any = None,
    analizar: Any = None,
) -> Callable[[str], Any]:
    """Motor de video posterior al clip, con la puerta de envío del original.

    Al VLM de video va el clip ORIGINAL (rostros y placas sin redactar) hacia un tercero.
    Solo se construye el cliente si el VLM está habilitado Y
    `NEUROCNT_VIDEO_ORIGINAL_AUTORIZADO=1`. Sin la autorización no se descarga ni se
    envía el clip: el motor responde `no_completado` (`video_vlm_no_autorizado`), igual
    que cuando no hay VLM, sin escribir nada; el clip conserva su estado `procesado`, sin
    propuesta de video y sin reintentos.
    """
    if cliente is None:
        from .adaptadores.inferencia.neurocnt_vlm_video import NeuroCNTVLMVideoInntiDev as cliente
    if analizar is None:
        from .video_motor import analizar_clip_video as analizar

    def motor(reporte_id: str):
        if not autorizado:
            from .video_motor.analizar_clip import _fallo

            return _fallo(reporte_id, "video_vlm_no_autorizado", "configuracion")
        vlm = None
        if config_vlm.habilitado:
            clip = repo_motor.cargar_clip(reporte_id) or {}
            if clip.get("contenido"):
                datos = (clip["contenido"], clip.get("mime"), int(clip.get("duracion_ms") or 0))
                vlm = cliente(
                    configuracion=config_vlm,
                    resolver_clip=lambda _evidencia_id: datos,
                    transporte=None,
                )
        return analizar(reporte_id, repositorio_clip=repo_motor, vlm_video=vlm)

    return motor


def comprobar_ffmpeg() -> bool:
    """Preflight/sonda del runtime de video: ffmpeg y ffprobe en el PATH y ejecutables.

    Falla ruidosa y accionable (fase/motivo sin secretos) ANTES de tomar trabajo; el worker no
    procesa clips ni genera video temporal sin ambos binarios.
    """
    import shutil
    import subprocess

    faltantes = [b for b in ("ffmpeg", "ffprobe") if shutil.which(b) is None]
    if faltantes:
        raise RuntimeVideoNoDisponible(
            "ffmpeg/ffprobe ausentes en la imagen (%s): instalar con "
            "`apt-get install -y --no-install-recommends ffmpeg` en infra/contenedores/worker.Dockerfile"
            % ",".join(faltantes)
        )
    for binario in ("ffmpeg", "ffprobe"):
        try:
            proc = subprocess.run(
                [shutil.which(binario), "-version"], shell=False, capture_output=True, timeout=10
            )
        except Exception:  # noqa: BLE001 - solo se reporta el binario afectado, sin mensaje crudo
            raise RuntimeVideoNoDisponible("%s no ejecutable" % binario) from None
        if proc.returncode != 0:
            raise RuntimeVideoNoDisponible("%s -version fallo" % binario)
    return True


def diagnosticar_ia_generada(postgres: Any, proveedores_ia: Mapping[str, Any]) -> dict[str, Any]:
    """Preflight informativo del productor shadow de IA generada; no cuenta para `listo`.

    Solo lee el perfil vigente, la autorización del proveedor y la aceptación de
    smoke. `activo` indica que una corrida construiría el request: perfil en shadow,
    clave, versión de dataset, autorización con destino en la allowlist de la clave
    y aceptación vigente de la revisión del perfil. Una señal shadow nunca bloquea
    la corrida, así que su ausencia no vuelve no listo al worker.
    """
    from .adaptadores.inferencia.innti_http import destino_https_aprobado

    informe: dict[str, Any] = {"activo": False}
    try:
        perfil = postgres.perfil_vigente()
        config_ia = dict(getattr(perfil, "ia_generada", None) or {}) if perfil is not None else {}
        informe["modo"] = config_ia.get("modo")
        if config_ia.get("modo") != "shadow":
            return informe
        servicio = str(config_ia.get("servicio") or "")
        revision = str(config_ia.get("revision_autorizada") or "")
        prompt = str(config_ia.get("prompt_version") or "")
        autorizacion = postgres.consultar_autorizacion_proveedor_ia_generada(servicio) or {}
        aceptada = postgres.consultar_aceptacion_proveedor_ia_generada(
            servicio, servicio, revision, prompt)
    except Exception as exc:  # noqa: BLE001 - solo clase y código, nunca el mensaje
        informe["causa"] = describir_error(exc)
        return informe
    autorizado = bool(autorizacion.get("autorizado"))
    informe.update({
        "servicio": servicio,
        "revision": revision,
        "clave_configurada": bool(proveedores_ia.get("api_key")),
        "version_dataset_configurada": bool(proveedores_ia.get("version_dataset")),
        "autorizado": autorizado,
        "destino_aprobado": autorizado and destino_https_aprobado(
            str(autorizacion.get("destino_base_url") or ""),
            frozenset(proveedores_ia.get("hosts_aprobados") or ())),
        "aceptacion_vigente": bool(aceptada),
    })
    informe["activo"] = all(informe[requisito] for requisito in _REQUISITOS_IA_GENERADA)
    return informe


def diagnosticar_sondas(sondas: Mapping[str, Callable[[], Any]]) -> dict[str, Any]:
    """Corre cada sonda una vez, sin tomar trabajo. Solo códigos y detalles seguros."""
    resultado: dict[str, dict[str, Any]] = {}
    for nombre in sorted(sondas):
        entrada: dict[str, Any]
        try:
            valor = sondas[nombre]()
            entrada = {"ok": bool(valor)}
            if isinstance(valor, dict):
                entrada["detalle"] = {
                    clave: dato for clave, dato in valor.items()
                    if isinstance(dato, (str, int, float, bool, dict)) or dato is None
                }
        except Exception as exc:  # noqa: BLE001 - se informa clase y código, nunca el mensaje
            entrada = {"ok": False, "causa": describir_error(exc)}
            for atributo in ("fase", "motivo"):
                valor_seguro = getattr(exc, atributo, None)
                if isinstance(valor_seguro, str) and valor_seguro:
                    entrada[atributo] = valor_seguro
        resultado[nombre.removeprefix("comprobar_")] = entrada
    return {"listo": all(item["ok"] for item in resultado.values()), "sondas": resultado}


def _argumentos(argv: Sequence[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="python -m qtpillo_worker",
        description=(
            "Worker de QTPillo: toma corridas de la tabla analisis con la configuración "
            "del entorno (scripts/entorno.sh worker)."
        ),
    )
    parser.add_argument(
        "--preflight", action="store_true",
        help=("comprueba Postgres, Storage, persistencia, NeuralMask/EgoBlur (versiones e "
              "identidad de los pesos), PixelGuard, DINOv2, NeuroCNT y que el perfil vigente "
              "cargue en PixelGuard una sola vez, imprime un JSON sin secretos y sale sin "
              "tocar la cola (0 listo, 1 no listo)"),
    )
    parser.add_argument(
        "--avisos-once", action="store_true",
        help=("corre una sola pasada del job de avisos salientes (reconciliación + reintentos "
              "pendientes), imprime un JSON sin secretos y sale; no toma corridas de la cola"),
    )
    parser.add_argument(
        "--clip", metavar="REPORTE_ID", default=None,
        help=("procesa un clip (CA-worker-video-clip) por reporte_id con la configuración del "
              "entorno, imprime un JSON sin secretos y sale; no toma corridas de la cola de foto"),
    )
    parser.add_argument(
        "--video-temporal", metavar="SOLICITUD_ID", default=None,
        help=("genera el video anonimizado temporal de una solicitud (CA-backoffice-visor-secuencia), "
              "imprime un JSON sin secretos y sale; no toma corridas de la cola de foto"),
    )
    parser.add_argument(
        "--purgar-videos", action="store_true",
        help=("purga las copias temporales de video vencidas, imprime un JSON sin secretos y sale"),
    )
    return parser.parse_args(argv)


#: Clientes HTTP cuyo log INFO/DEBUG imprime la URL completa de cada pedido: las de
#: Open-Meteo y Overpass llevan las coordenadas exactas del reporte. Quedan en WARNING
#: aunque `LOG_LEVEL` sea INFO o DEBUG (privacidad, Ley 1581).
REGISTROS_HTTP_SILENCIADOS = ("httpx", "httpcore")


def configurar_registros(nivel: str) -> None:
    """Nivel global del proceso y clientes HTTP en WARNING (sin URLs con coordenadas en los logs)."""
    logging.basicConfig(level=getattr(logging, nivel, logging.INFO), format="%(levelname)s %(message)s")
    for nombre in REGISTROS_HTTP_SILENCIADOS:
        logging.getLogger(nombre).setLevel(logging.WARNING)


def main(argv: Sequence[str] | None = None) -> int:
    args = _argumentos(argv)
    config = cargar_configuracion()
    configurar_registros(config.log_level)
    postgres = PostgresWorker(config.database_url)
    repositorio = PostgresRepositorio(
        config.database_url,
        fijar_embedding_ca5=postgres.fijar_embedding_ca5,
        persistir_contexto_geotemporal_reporte=postgres.persistir_contexto_geotemporal_reporte,
    )
    storage = SupabaseStorage(config.supabase_url, config.service_role_key)
    if args.clip:
        # Enchufe mínimo del worker de video (CA-worker-video-clip): una corrida
        # puntual por reporte_id, aislada de la cola de foto. JSON sin PII.
        # CA-worker-clips-automatico T1/T6: las escrituras van por RPC del lote 129
        # (el rol real qtpillo_worker no tiene INSERT/UPDATE directo en las tablas).
        from .video_clip import ejecutar_procesamiento_clip
        from .video_clip.persistencia_rpc import RepositorioClipsRpc

        repo_clip = RepositorioClipsRpc(
            config.database_url, worker_id=config.worker_id,
            lease_s=int(3 * config.heartbeat_interval_s),
        )
        reclamo = repo_clip.reclamar(args.clip)
        resultado = ejecutar_procesamiento_clip(args.clip, repositorio=repo_clip, storage=storage)
        cierre = None
        if reclamo:
            cierre = repo_clip.cerrar(
                args.clip, resultado.estado, etapa=resultado.etapa, codigo=resultado.codigo,
                reintentable=(resultado.estado == "fallido" and resultado.reintentable),
            )
        print(json.dumps({
            "modo": "clip-once",
            "estado": resultado.estado,
            "etapa": resultado.etapa,
            "codigo": resultado.codigo,
            "reintentable": resultado.reintentable,
            "reutilizada": resultado.reutilizada,
            "reclamado": bool(reclamo),
            "cierre": cierre,
            "fotogramas": len(resultado.fotogramas),
        }, sort_keys=True))
        return 0 if resultado.estado == "procesado" else 1
    if args.video_temporal or args.purgar_videos:
        # Enchufe mínimo del video temporal (CA-backoffice-visor-secuencia): generación puntual o
        # purga de vencidos, aisladas de la cola de foto. JSON sin PII.
        # CA-worker-clips-automatico T5/T6: escrituras por RPC del lote 129.
        from .video_temporal import (
            DependenciasVideoTemporal,
            RepositorioVideoTemporal,
            generar_video_temporal,
            purgar_videos_vencidos,
        )

        deps = DependenciasVideoTemporal(
            repositorio=RepositorioVideoTemporal(
                config.database_url, worker_id=config.worker_id,
                lease_s=int(3 * config.heartbeat_interval_s),
            ),
            storage=storage,
        )
        if args.purgar_videos:
            purgados = purgar_videos_vencidos(deps)
            print(json.dumps({"modo": "purgar-videos", "purgados": purgados}, sort_keys=True))
            return 0
        informe = generar_video_temporal(args.video_temporal, deps)
        print(json.dumps({"modo": "video-temporal", **informe}, sort_keys=True))
        return 0 if informe.get("estado") == "listo" else 1
    dinov2 = DinoV2Inferencia(config.dinov2_modelo_dir) if config.dinov2_modelo_dir else None
    entorno = config.entorno
    config_neurocnt = cargar_configuracion_neurocnt()
    config_neurocnt_vlm = cargar_configuracion_neurocnt_vlm()
    config_neurocnt_evaluador = cargar_configuracion_neurocnt_evaluador()
    # La lectura OCR arranca apagada: sin bandera/URL/token la composición no
    # inyecta `ocr_por_evidencia` y no se abre ninguna llamada al proveedor.
    config_ocr = cargar_configuracion_ocr()
    # Destino del VLM innti (clasificacion_vlm/deteccion): gateway por defecto
    # validado por allowlist; el modelo lo resuelve la declaración del perfil.
    config_vlm = cargar_configuracion_vlm_innti()
    # RUNT: el simulador local es el default (`mock`); `PLACAPI_KEY` pertenece al
    # adaptador real futuro y no se lee en mock.
    config_runt = cargar_configuracion_runt()
    repositorio_neurocnt = RepositorioNeuroCNTPostgres(config.database_url, entorno=entorno)
    # Provider wrappers own the process-wide LRU, semaphore and rate limiter.
    # Coordinadores remain per corrida so transient report state is not shared.
    open_meteo = OpenMeteoClient(config.open_meteo_base_url, entorno=entorno)
    overpass = OverpassClient(config.overpass_url, entorno=entorno)
    fixtures_contexto = cargar_fixtures_desarrollo() if entorno == "desarrollo" else None
    # El runtime solo registra `innti-dev` y conserva fail-closed: sin API key,
    # autorización o aceptación vigente la señal queda desactivada/no evaluable.
    proveedores_ia = construir_proveedores_ia(postgres, config)

    accesos_corrida = AccesosPorCorrida()

    # Aviso saliente (CA-webhook-saliente-ssdd): reintentos y reconciliación en un
    # hilo propio del worker (runtime), sin broker nuevo. La clave privada de custodia es
    # opcional: sin ella el aviso se crea sin firma y nunca se transmite.
    # connect_timeout acotado, como el resto de los adaptadores del worker.
    avisos_repo = RepositorioAvisosPostgres(config.database_url, conectar=conectar_psycopg())
    firmador_aviso = crear_firmador_aviso(config.firma_privada_path) if config.firma_privada_path else None
    huella_avisos = huella_sha256()
    publicador_avisos = PublicadorEnrutado(real=PublicadorHttp(), mock=PublicadorMock())

    # Runtime del proceso (aún no existe en `--avisos-once`): al apagar, el job deja de
    # publicar avisos nuevos de su lote; los que no salieron vuelven a ser reclamables.
    runtime_actual: list[WorkerRuntime] = []

    def job_avisos() -> dict[str, int]:
        return ejecutar_ciclo_avisos(
            repositorio=avisos_repo,
            publicador=publicador_avisos,
            firmador=firmador_aviso,
            huella=huella_avisos,
            continuar=lambda: not (runtime_actual and runtime_actual[0].estado.apagando),
        )

    video_autorizado = video_original_autorizado()
    if config_neurocnt_vlm.habilitado and not video_autorizado:
        log.info("video_vlm_desactivado motivo=sin_autorizacion_envio_original "
                 "variable=NEUROCNT_VIDEO_ORIGINAL_AUTORIZADO")

    def _motor_video():
        """Motor de análisis posterior de clips (D8) con puertos reales, tras la puerta de autorización."""
        from .video_motor.persistencia import RepositorioVideoMotor

        return construir_motor_video(
            config_neurocnt_vlm, RepositorioVideoMotor(config.database_url, storage),
            autorizado=video_autorizado,
        )

    def job_video() -> dict[str, Any]:
        """Ciclo automático de clips + video temporal (CA-worker-clips-automatico T2/T5)."""
        from .video_clip.despacho import DependenciasDespacho, ciclo_despacho_clips
        from .video_clip.persistencia_rpc import RepositorioClipsRpc
        from .video_temporal import DependenciasVideoTemporal, RepositorioVideoTemporal
        from .video_temporal.despacho import (
            DependenciasDespachoTemporal,
            ciclo_despacho_video_temporal,
        )

        lease_s = int(3 * config.heartbeat_interval_s)
        salida: dict[str, Any] = {}

        def seguir() -> bool:
            # Al apagar no se reclama otro clip ni otra solicitud de video temporal.
            return not (runtime_actual and runtime_actual[0].estado.apagando)

        try:
            deps_clip = DependenciasDespacho(
                repositorio=RepositorioClipsRpc(
                    config.database_url, worker_id=config.worker_id, lease_s=lease_s),
                storage=storage,
                worker_id=config.worker_id,
                lease_s=lease_s,
                heartbeat_interval_s=config.heartbeat_interval_s,
                limite=max(1, int(config.concurrency)),
                motor=_motor_video(),
            )
            salida["clips"] = ciclo_despacho_clips(deps_clip, continuar=seguir)
        except Exception as exc:  # noqa: BLE001 - el video no tumba el ciclo de la cola de foto
            log.warning("worker_video_clips_failed %s", describir_error(exc))
        try:
            deps_temporal = DependenciasDespachoTemporal(
                video=DependenciasVideoTemporal(
                    repositorio=RepositorioVideoTemporal(
                        config.database_url, worker_id=config.worker_id, lease_s=lease_s),
                    storage=storage,
                ),
                heartbeat_interval_s=config.heartbeat_interval_s,
            )
            salida["video_temporal"] = ciclo_despacho_video_temporal(deps_temporal, continuar=seguir)
        except Exception as exc:  # noqa: BLE001
            log.warning("worker_video_temporal_failed %s", describir_error(exc))
        return salida

    def consulta_proveedor(token: str) -> ConsultaNormativaWeb:
        return ConsultaNormativaWeb(
            repositorio=RepositorioConsultasPostgres(
                config.database_url, token=token, entorno=entorno,
            ),
            entorno=entorno,
        )

    def corrida():
        # La raíz de composición vive en `composicion.py` para que el arnés E2E
        # corra la MISMA composición que producción con la IA congelada.
        accesos_corrida.reiniciar()
        coordinador = CoordinadorContexto(
            open_meteo=open_meteo,
            overpass=overpass,
            entorno=entorno,
            fixtures=fixtures_contexto,
        )
        return construir_dependencias_corrida(
            config=config,
            postgres=postgres,
            repositorio=repositorio,
            storage=storage,
            coordinador_contexto=coordinador,
            dinov2=dinov2,
            proveedores_ia=proveedores_ia,
            coordinar_redaccion_fn=coordinar_redaccion,
            accesos=accesos_corrida,
            incluir_neurocnt=True,
            repositorio_neurocnt=repositorio_neurocnt,
            consulta_proveedor=consulta_proveedor,
            config_neurocnt=config_neurocnt,
            config_neurocnt_vlm=config_neurocnt_vlm,
            config_neurocnt_evaluador=config_neurocnt_evaluador,
            config_ocr=config_ocr,
            config_vlm=config_vlm,
            config_runt=config_runt,
        )

    def comprobar_dinov2() -> bool:
        return comprobar_dinov2_listo(config, dinov2)

    def comprobar_neurocnt() -> bool:
        return comprobar_neurocnt_listo(
            repositorio_neurocnt, config_neurocnt_vlm, config_neurocnt_evaluador)

    sondas: dict[str, Callable[[], Any]] = {
        "comprobar_postgres": postgres.comprobar_disponibilidad,
        "comprobar_storage": storage.comprobar_disponibilidad,
        "comprobar_persistencia": repositorio.comprobar_disponibilidad,
        "comprobar_neuralmask": lambda: comprobar_neuralmask_listo(profundo=args.preflight),
        "comprobar_ffmpeg": comprobar_ffmpeg,
        "comprobar_pixelguard": lambda: callable(ejecutar_pixelguard),
        "comprobar_dinov2": comprobar_dinov2,
        "comprobar_neurocnt": comprobar_neurocnt,
    }
    if args.preflight:
        sondas["comprobar_perfil_vigente"] = lambda: comprobar_perfil_vigente(postgres)
        informe = diagnosticar_sondas(sondas)
        informe["ia_generada"] = diagnosticar_ia_generada(postgres, proveedores_ia)
        informe.update({"modo": "preflight", "worker_id": config.worker_id,
                        "entorno": config.entorno})
        # ASCII escapado: la consola de Windows redirigida no escribe UTF-8.
        print(json.dumps(informe, sort_keys=True))
        return 0 if informe["listo"] else 1
    if args.avisos_once:
        try:
            informe = job_avisos()
            informe = {**informe, "modo": "avisos-once", "ok": True}
        except Exception as exc:  # noqa: BLE001 - solo clase y código, nunca el mensaje
            informe = {"modo": "avisos-once", "ok": False, "causa": describir_error(exc)}
        print(json.dumps(informe, sort_keys=True))
        return 0 if informe["ok"] else 1
    runtime = WorkerRuntime(config, {"readiness_estricta": True, **sondas, "corrida": corrida,
                                     "job_avisos": job_avisos, "job_video": job_video})
    runtime_actual.append(runtime)

    def apagar(numero: int, _marco: Any) -> None:
        # Deja de tomar trabajo; `run` concede WORKER_SHUTDOWN_GRACE_S a la corrida en
        # curso y, si no termina, la devuelve a la cola con liberar_analisis.
        log.info("worker_senal_apagado senal=%s", numero)
        runtime.solicitar_apagado()

    signal.signal(signal.SIGTERM, apagar)
    signal.signal(signal.SIGINT, apagar)
    runtime.run()
    return 0


if __name__ == "__main__":
    sys.exit(main())
