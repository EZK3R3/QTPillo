"""Comando operativo del benchmark recaptura: versión/partición explícitas."""

from __future__ import annotations

import argparse
import json
import os
from typing import Any

from .adaptadores.inferencia.recaptura import RecapturaDetectorCPU
from .benchmark_recaptura import ejecutar_benchmark_recaptura, reporte_a_evaluacion_corrida
from .adaptadores.persistencia.postgres import PostgresRepositorio
from .adaptadores.storage.supabase import SupabaseStorage
from .config import cargar_configuracion_dataset


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True)
    parser.add_argument("--particion", choices=("test",), required=True)
    parser.add_argument("--perfil-ejecucion-id", required=True)
    parser.add_argument("--herramienta-version", default="1.0.0")
    parser.add_argument("--commit", default=os.environ.get("GIT_COMMIT"))
    args = parser.parse_args(argv)
    repositorio = PostgresRepositorio(os.environ["QTPILLO_DATABASE_URL"])
    muestras = repositorio.preparar_benchmark_recaptura(args.version, args.particion)
    if not muestras:
        raise RuntimeError("dataset_benchmark_sin_muestras_autorizadas")
    metadata = muestras[0]
    dataset_hash = str(metadata.get("dataset_hash") or "")
    dataset_estado = {
        "estado": metadata.get("dataset_estado"),
        "activo": metadata.get("dataset_activo") is True,
    }
    storage = SupabaseStorage(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"])
    bucket = cargar_configuracion_dataset(os.environ).dataset_bucket
    detector = RecapturaDetectorCPU()
    reporte = ejecutar_benchmark_recaptura(
        args.version, detector, muestras=muestras, particion=args.particion,
        dataset_estado=dataset_estado,
        dataset_hash=dataset_hash,
        hash_esperado=dataset_hash,
        origen_dato="real",
        cargador_binarios=lambda muestra: storage.descargar_objeto(
            bucket, str(muestra["ruta_storage"])
        ),
    )
    payload = reporte_a_evaluacion_corrida(
        reporte,
        perfil_ejecucion_id=args.perfil_ejecucion_id,
        herramienta_version=args.herramienta_version,
        commit=args.commit,
        semilla=metadata.get("semilla"),
    )
    evaluacion_id = repositorio.registrar_evaluacion_corrida(payload)
    shadow = payload["resultados"]["recaptura_shadow"]
    print(json.dumps({"evaluacion_id": evaluacion_id,
                      "oficialidad": shadow["oficialidad"],
                      "estado": payload["estado"]}, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
