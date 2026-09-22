"""CLI de carga del corpus privado a Supabase Storage (bucket `dataset`).

Sube los binarios de `<origen>/<categoria>/**` con clave igual al sha256 del contenido y
escribe el mapeo resultante en `--out`. Antes de subir lee de la base el límite por muestra
(`dataset_limites`) y los contenidos ya presentes, de modo que una versión nueva no transfiere
lo que ya está en Storage. No escribe en la base: el JSON es el insumo del manifiesto. No
imprime credenciales ni rutas locales.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

from .adaptadores.persistencia.postgres import PostgresRepositorio
from .adaptadores.storage.supabase import SupabaseStorage
from .carga_corpus import subir_corpus
from .config import ConfiguracionInvalida, cargar_configuracion_dataset
from .dataset import LIMITE_BYTES_DEFECTO

VERSION_RE = re.compile(r"^ds-\d{4}-\d{2}-v\d+$")


def _parsear(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origen", default="../QTPillo-corpus/corpus")
    parser.add_argument("--version", required=True,
                        help="Versión de dataset, patrón ds-YYYY-MM-vN")
    parser.add_argument("--out", default="mapeo-corpus.json")
    parser.add_argument("--sobrescribir", action="store_true",
                        help="Pisa objetos existentes (x-upsert: true)")
    return parser.parse_args(argv)


def construir_storage(url: str, service_role_key: str) -> SupabaseStorage:
    """Punto de inyección del cliente de Storage (tests con storage falso)."""
    return SupabaseStorage(url, service_role_key)


def construir_repositorio(database_url: str) -> PostgresRepositorio:
    """Punto de inyección del repositorio (tests con repositorio falso)."""
    return PostgresRepositorio(database_url)


def main(argv: list[str] | None = None) -> int:
    args = _parsear(argv)
    if not VERSION_RE.match(args.version):
        print(f"error: --version inválida: {args.version!r}", file=sys.stderr)
        return 2

    url = os.environ.get("SUPABASE_URL", "").strip()
    service_role_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not url or not service_role_key:
        print("error: SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY son requeridos",
              file=sys.stderr)
        return 2
    try:
        bucket = cargar_configuracion_dataset(os.environ).dataset_bucket
    except ConfiguracionInvalida as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    database_url = os.environ.get("QTPILLO_DATABASE_URL", "").strip()
    if not database_url:
        print("error: QTPILLO_DATABASE_URL es requerida", file=sys.stderr)
        return 2
    repositorio = construir_repositorio(database_url)
    limite_bytes = repositorio.limite_dataset_bytes() or LIMITE_BYTES_DEFECTO
    contenidos_previos = repositorio.contenidos_por_sha()

    storage = construir_storage(url, service_role_key)
    resultado = subir_corpus(args.origen, args.version, storage, bucket,
                             limite_bytes=limite_bytes,
                             contenidos_previos=contenidos_previos,
                             sobrescribir=args.sobrescribir)
    Path(args.out).write_text(
        json.dumps(resultado, ensure_ascii=False, indent=2), encoding="utf-8")
    resumen = resultado["resumen"]
    print(f"total={resumen['total']} subidas={resumen['subidas']} "
          f"ya_existen={resumen['ya_existen']} errores={resumen['errores']}")
    return 1 if resumen["errores"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
