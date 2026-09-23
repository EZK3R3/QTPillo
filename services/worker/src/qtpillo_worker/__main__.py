"""Entrypoint `python -m qtpillo_worker`."""

from __future__ import annotations

import json
import logging
import signal
import hashlib
from types import SimpleNamespace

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
from .pixelguard import computar_phash, ejecutar_pixelguard
from .composicion import componer_dependencias, construir_productores_configurados
from .runtime import WorkerRuntime
from .orquestacion.redaccion import coordinar_redaccion
from .orquestacion.neurocnt import (
    CLAVE_IDEMPOTENCIA,
    ResultadoOperacion,
    construir_dependencias_neurocnt,
    procesar_ejecucion_neurocnt,
)
from .adaptadores.fuentes.integridad import inspeccionar_evidencias
from .adaptadores.fuentes.exif import extraer_exif_saneado
from .adaptadores.fuentes.c2pa import verificar_c2pa
from .adaptadores.fuentes.open_meteo import OpenMeteoClient
from .adaptadores.fuentes.overpass import OverpassClient
from .adaptadores.fuentes.fixtures_contexto import cargar_fixtures_desarrollo
from .adaptadores.fuentes.consulta_normativa import ConsultaNormativaWeb
from .adaptadores.fuentes.consulta_normativa_repositorio import RepositorioConsultasPostgres
from .adaptadores.inferencia.dinov2 import DinoV2Inferencia, validar_snapshot
from .adaptadores.inferencia.neurocnt_evaluador import (
    CLAVE_MODELO_NEUROCNT_EVALUADOR,
    PROMPT_VERSION_NEUROCNT_EVALUADOR,
    NeuroCNTEvaluadorInntiDev,
)
from .adaptadores.inferencia.neurocnt_vlm import (
    CLAVE_MODELO_NEUROCNT_VLM,
    PROMPT_VERSION_NEUROCNT_VLM,
    NeuroCNTVLMInntiDev,
)
from .adaptadores.inferencia.ia_generada import (
    GobiernoIA,
    SERVICIO_IA_GENERADA,
)
from .adaptadores.inferencia.catnet import FronteraCATNet, configuracion_validada
from .orquestacion.contexto import CoordinadorContexto

log = logging.getLogger(__name__)


def _observar_evento(evento: dict) -> None:
    """Telemetría segura de NeuroCNT: códigos, conteos, versiones y trazas."""
    try:
        log.info("neurocnt_evento %s", json.dumps(evento, sort_keys=True, default=str)[:1000])
    except Exception:  # noqa: BLE001
        pass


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

    accesos = {}

    def registrar_acceso(evidencia_id, motivo="analisis"):
        acceso = postgres.registrar_acceso(evidencia_id, motivo)
        if not acceso:
            raise RuntimeError("acceso de evidencia no autorizado")
        accesos[evidencia_id] = acceso
        return acceso

    def descargar(ids):
        originales = []
        for evidencia_id in ids:
            acceso = accesos.get(evidencia_id) or registrar_acceso(evidencia_id)
            if not acceso:
                raise RuntimeError("Storage no devolvió una referencia autorizada")
            originales.append(storage.descargar_origen(acceso["bucket"], acceso["ruta_storage"]))
        return originales

    def resolver_derivada(evidencia_id: str) -> bytes:
        """Acceso auditado a la derivada minimizada antes de descargar sus bytes."""
        acceso = accesos.get(evidencia_id) or registrar_acceso(evidencia_id, "neurocnt")
        if not acceso:
            raise RuntimeError("Storage no devolvió una referencia autorizada de la derivada")
        return storage.descargar_origen(acceso["bucket"], acceso["ruta_storage"])

    vlm_neurocnt = NeuroCNTVLMInntiDev(
        configuracion=config_neurocnt_vlm,
        resolver_derivada=resolver_derivada,
        observador=_observar_evento,
    )
    evaluador_neurocnt = NeuroCNTEvaluadorInntiDev(
        configuracion=config_neurocnt_evaluador,
        observador=_observar_evento,
    )

    def consulta_proveedor(token: str) -> ConsultaNormativaWeb:
        return ConsultaNormativaWeb(
            repositorio=RepositorioConsultasPostgres(
                config.database_url, token=token, entorno=entorno,
            ),
            entorno=entorno,
        )

    def escribir_derivada(evidencia_id, tipo, contenido, *, ancho_px, alto_px,
                          modelo_id, regiones_redactadas=None,
                          mime="image/jpeg", sufijo="jpg"):
        ruta = f"{evidencia_id}/{evidencia_id}/{evidencia_id}_{tipo}.{sufijo}"
        storage.subir_derivada("evidencias-derivadas", ruta, contenido, mime)
        return {
            "evidencia_id": evidencia_id, "tipo": tipo, "ruta_storage": ruta,
            "sha256": hashlib.sha256(contenido).hexdigest(),
            "mime": mime, "tamano_bytes": len(contenido),
            "ancho_px": ancho_px, "alto_px": alto_px,
            "modelo_id": modelo_id, "regiones_redactadas": regiones_redactadas,
        }

    def borrar_derivada(ruta_storage):
        storage.borrar_derivada("evidencias-derivadas", ruta_storage)

    def ejecutar_neurocnt(trabajo, perfil):
        """Registra el subtrabajo de la corrida y ejecuta un ciclo durable."""
        del perfil
        analisis_id = str(trabajo["analisis_id"])
        try:
            repositorio_neurocnt.registrar(
                analisis_id=analisis_id,
                reporte_id=str(trabajo["reporte_id"]),
                idempotency_key=CLAVE_IDEMPOTENCIA.format(analisis_id=analisis_id, version=1),
                version=1,
                max_intentos=config_neurocnt.max_intentos,
            )
        except Exception as exc:  # noqa: BLE001 — el desenlace decide el hook
            codigo = getattr(exc, "codigo", None)
            if not isinstance(codigo, str) or not codigo:
                codigo = "neurocnt_worker_registro_fallido"
            reintentable = bool(getattr(exc, "reintentable", False))
            return ResultadoOperacion(
                "fallida_reintentable" if reintentable else "fallida_definitiva",
                codigo, "no se pudo registrar el subtrabajo NeuroCNT",
            )
        return procesar_ejecucion_neurocnt(
            construir_dependencias_neurocnt(
                repositorio=repositorio_neurocnt,
                vlm=vlm_neurocnt,
                evaluador=evaluador_neurocnt,
                consulta_proveedor=consulta_proveedor,
                worker_id=config.worker_id,
                intervalo_latido_s=config.heartbeat_interval_s,
            ),
            config=config_neurocnt,
            observador=_observar_evento,
        )

    def corrida():
        registro_inferencia = {"dinov2_embeddings": dinov2} if dinov2 is not None else None
        coordinador = CoordinadorContexto(
            open_meteo=open_meteo,
            overpass=overpass,
            entorno=entorno,
            fixtures=fixtures_contexto,
        )
        deps = componer_dependencias(
            tomar_analisis=lambda: postgres.tomar_analisis(config.worker_id),
            perfil_por_id=postgres.perfil_por_id,
            almacen=SimpleNamespace(
                registrar_acceso=registrar_acceso,
                descargar_origen=lambda evidencia_id: descargar([evidencia_id])[0],
            ),
            repositorio=repositorio,
            llamar_pixelguard=ejecutar_pixelguard,
            completar=postgres.completar_analisis,
            reintentar=postgres.reintentar_analisis,
            marcar_incompleto=postgres.marcar_analisis_incompleto_definitivo,
            inspeccionar=inspeccionar_evidencias,
            metadatos_por_evidencia=postgres.metadatos_por_evidencia,
            origenes_por_evidencia=postgres.origenes_por_evidencia,
            buscar_vecinos=lambda ids: [
                row for evidencia_id in ids
                for row in postgres.buscar_vecinos(evidencia_id, 0.92)
            ],
            latir=postgres.latir_analisis,
            calcular_phash=computar_phash,
            persistir_phash=postgres.fijar_phash,
            buscar_vecinos_estructurado=postgres.buscar_vecinos_estructurado,
            construir_productores=lambda perfil: construir_productores_configurados(
                perfil, registro=registro_inferencia, configuracion_worker=config,
                proveedores_ia=proveedores_ia,
                # La ruta productiva no construye ConfiguracionCATNet directo:
                # pasa por la construcción validada que acota el presupuesto al
                # margen del Worker (WORKER_MAX_RUN_SECONDS - 90 s) y desactiva
                # CAT si el presupuesto es incompatible.
                catnet=FronteraCATNet(configuracion=configuracion_validada(
                    runtime_dir=config.catnet_runtime_dir,
                    runtime_python=config.catnet_runtime_python,
                    source_dir=config.catnet_source_dir,
                    pesos=config.catnet_pesos,
                    manifiesto=config.catnet_manifiesto,
                    timeout_ms=config.catnet_timeout_ms,
                    num_threads=config.catnet_num_threads,
                    max_run_seconds=config.max_run_seconds,
                )),
                catnet_callbacks={
                    "escribir_derivada": escribir_derivada,
                    "confirmar_registro": repositorio.registrar_derivada,
                    "borrar_derivada": borrar_derivada,
                },
            ),
            obtener_embedding_ca5=postgres.obtener_embedding_ca5,
            fijar_embedding_ca5=postgres.fijar_embedding_ca5,
            buscar_near_duplicates_ca5=postgres.buscar_near_duplicates_ca5,
            generar_embeddings_ca5=dinov2,
            configuracion_worker=config,
            obtener_contexto_geotemporal_reporte=postgres.obtener_contexto_geotemporal_reporte,
            coordinar_contexto=coordinador.preparar,
            persistir_contexto_geotemporal_reporte=postgres.persistir_contexto_geotemporal_reporte,
        )
        deps.update({
            "extraer_exif_saneado": extraer_exif_saneado,
            "verificar_c2pa": verificar_c2pa,
            "coordinar_redaccion": coordinar_redaccion,
            "consultar_derivada": repositorio.consultar_derivada,
            "escribir_derivada": escribir_derivada,
            "confirmar_registro": repositorio.registrar_derivada,
            "persistir_senales_deterministicas": repositorio.persistir_senales_deterministicas,
            "persistir_parcial": repositorio.persistir_parcial,
            "ejecutar_neurocnt": ejecutar_neurocnt,
        })
        return deps

    def comprobar_dinov2() -> bool:
        return comprobar_dinov2_listo(config, dinov2)

    def comprobar_neurocnt() -> bool:
        """Readiness del subtrabajo: operación cableada e identidades de frontera activa."""
        if not callable(procesar_ejecucion_neurocnt):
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
