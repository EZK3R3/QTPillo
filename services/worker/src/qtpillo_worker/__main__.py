"""Entrypoint `python -m qtpillo_worker`."""

from __future__ import annotations

import logging
import signal

from .config import cargar_configuracion
from .adaptadores.postgres import PostgresWorker
from .adaptadores.persistencia.postgres import PostgresRepositorio
from .adaptadores.storage import SupabaseStorage
from .pixelguard import ejecutar_pixelguard
from .runtime import WorkerRuntime


def main() -> None:
    config = cargar_configuracion()
    logging.basicConfig(level=getattr(logging, config.log_level, logging.INFO), format="%(levelname)s %(message)s")
    postgres = PostgresWorker(config.database_url)
    repositorio = PostgresRepositorio(config.database_url)
    storage = SupabaseStorage(config.supabase_url, config.service_role_key)

    def descargar(ids):
        originales = []
        for evidencia_id in ids:
            acceso = postgres.registrar_acceso(evidencia_id, "analisis")
            if not acceso:
                raise RuntimeError("Storage no devolvió una referencia autorizada")
            originales.append(storage.descargar_origen(acceso["bucket"], acceso["ruta_storage"]))
        return originales

    def corrida():
        return {
            "tomar_analisis": lambda: postgres.tomar_analisis(config.worker_id),
            "perfil_por_id": postgres.perfil_por_id,
            "registrar_acceso": lambda *_args: None,  # ya registrado antes de HTTP
            "descargar_origen": descargar,
            "buscar_vecinos": lambda ids: [
                row for evidencia_id in ids
                for row in postgres.buscar_vecinos(evidencia_id, 0.92)
            ],
            "llamar_pixelguard": ejecutar_pixelguard,
            "persistir": repositorio.persistir_resultado,
            "completar": postgres.completar_analisis,
            "reintentar": postgres.reintentar_analisis,
            "marcar_incompleto": postgres.marcar_analisis_incompleto,
            "latir": postgres.latir_analisis,
        }

    runtime = WorkerRuntime(config, {
        "comprobar_dependencias": lambda: all((
            postgres.comprobar_disponibilidad(),
            storage.comprobar_disponibilidad(),
            repositorio.comprobar_disponibilidad(),
        )),
        "corrida": corrida,
    })
    signal.signal(signal.SIGTERM, lambda *_: runtime.solicitar_apagado())
    signal.signal(signal.SIGINT, lambda *_: runtime.solicitar_apagado())
    runtime.run()


if __name__ == "__main__":
    main()
