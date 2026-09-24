"""Entrypoint `python -m qtpillo_worker`."""

from __future__ import annotations

import logging
import signal
import threading

from .config import (
    cargar_configuracion,
    cargar_configuracion_neurocnt,
    cargar_configuracion_neurocnt_evaluador,
    cargar_configuracion_neurocnt_vlm,
    cargar_configuracion_remota,
)
from .adaptadores.postgres import PostgresWorker
from .adaptadores.persistencia.postgres import PostgresRepositorio
from .adaptadores.persistencia.neurocnt import RepositorioNeuroCNTPostgres
from .adaptadores.storage import SupabaseStorage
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
)
from .adaptadores.inferencia.neurocnt_vlm import (
    CLAVE_MODELO_NEUROCNT_VLM,
    PROMPT_VERSION_NEUROCNT_VLM,
)
from .adaptadores.inferencia.ia_generada import (
    GobiernoIA,
    SERVICIO_IA_GENERADA,
)
from .orquestacion.contexto import CoordinadorContexto

log = logging.getLogger(__name__)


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
    """
    remota = configuracion_remota or cargar_configuracion_remota()
    version_dataset = str(
        getattr(configuracion_worker, "dataset_version_inicial", "") or ""
    ).strip() or None
    return {
        "api_key": remota.innti_dev_api_key,
        "gobierno": construir_gobierno_ia(postgres),
        "version_dataset": version_dataset,
    }


def comprobar_dinov2_listo(config, adaptador) -> bool:
    """Readiness verifica el mismo directorio configurado que usa el adaptador."""
    return bool(
        adaptador is not None
        and callable(adaptador)
        and validar_snapshot(config.dinov2_modelo_dir)
    )


def main() -> None:
    config = cargar_configuracion()
    logging.basicConfig(level=getattr(logging, config.log_level, logging.INFO), format="%(levelname)s %(message)s")
    postgres = PostgresWorker(config.database_url)
    repositorio = PostgresRepositorio(
        config.database_url,
        fijar_embedding_ca5=postgres.fijar_embedding_ca5,
        persistir_contexto_geotemporal_reporte=postgres.persistir_contexto_geotemporal_reporte,
    )
    storage = SupabaseStorage(config.supabase_url, config.service_role_key)
    dinov2 = DinoV2Inferencia(config.dinov2_modelo_dir) if config.dinov2_modelo_dir else None
    entorno = config.entorno
    config_neurocnt = cargar_configuracion_neurocnt()
    config_neurocnt_vlm = cargar_configuracion_neurocnt_vlm()
    config_neurocnt_evaluador = cargar_configuracion_neurocnt_evaluador()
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
        )

    def comprobar_dinov2() -> bool:
        return comprobar_dinov2_listo(config, dinov2)

    def comprobar_neurocnt() -> bool:
        """Readiness del subtrabajo: operación cableada e identidades de frontera activa."""
        if not callable(ejecutar_subtrabajo_neurocnt):
            return False
        fronteras = []
        if config_neurocnt_vlm.habilitado:
            fronteras.append((CLAVE_MODELO_NEUROCNT_VLM, "vlm", PROMPT_VERSION_NEUROCNT_VLM))
        if config_neurocnt_evaluador.habilitado:
            fronteras.append((CLAVE_MODELO_NEUROCNT_EVALUADOR, "llm",
                              PROMPT_VERSION_NEUROCNT_EVALUADOR))
        try:
            for clave, tipo, prompt_version in fronteras:
                identidad = repositorio_neurocnt.identidad_modelo(clave)
                if not identidad or not identidad.get("activo") \
                        or str(identidad.get("tipo")) != tipo \
                        or identidad.get("prompt_version") != prompt_version:
                    return False
        except Exception:  # noqa: BLE001
            return False
        return True

    runtime = WorkerRuntime(config, {
        "readiness_estricta": True,
        "comprobar_postgres": postgres.comprobar_disponibilidad,
        "comprobar_storage": storage.comprobar_disponibilidad,
        "comprobar_persistencia": repositorio.comprobar_disponibilidad,
        "comprobar_neuralmask": lambda: callable(coordinar_redaccion),
        "comprobar_pixelguard": lambda: callable(ejecutar_pixelguard),
        "comprobar_dinov2": comprobar_dinov2,
        "comprobar_neurocnt": comprobar_neurocnt,
        "corrida": corrida,
    })
    signal.signal(signal.SIGTERM, lambda *_: runtime.solicitar_apagado())
    signal.signal(signal.SIGINT, lambda *_: runtime.solicitar_apagado())
    runtime.run()


if __name__ == "__main__":
    main()
