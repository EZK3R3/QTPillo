"""CLI del retiro de una versión del corpus privado (bucket `dataset`).

Retira la versión indicada, borra SOLO sus contenidos huérfanos y registra la constancia.
Requiere `QTPILLO_DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` y
`DATASET_BUCKET`. Imprime el reporte en JSON sin secretos ni rutas locales. Sale con 1 si
quedaron pendientes de borrado y con 0 si el retiro quedó completo.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys

from qtpillo_pixelguard.dataset import RetiroIncompleto

from .adaptadores.persistencia.postgres import PostgresRepositorio
from .adaptadores.storage.supabase import SupabaseStorage
from .config import ConfiguracionInvalida, cargar_configuracion_dataset
from .retiro_version import retirar_version

VERSION_RE = re.compile(r"^ds-\d{4}-\d{2}-v\d+$")


def _parsear(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True,
                        help="Clave de versión a retirar, patrón ds-YYYY-MM-vN")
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
    database_url = os.environ.get("QTPILLO_DATABASE_URL", "").strip()
    if not url or not service_role_key or not database_url:
        print("error: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY y QTPILLO_DATABASE_URL son requeridos",
              file=sys.stderr)
        return 2
    try:
        bucket = cargar_configuracion_dataset(os.environ).dataset_bucket
    except ConfiguracionInvalida as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    storage = construir_storage(url, service_role_key)
    repositorio = construir_repositorio(database_url)
    try:
        reporte = retirar_version(args.version, repositorio=repositorio,
                                  storage=storage, bucket=bucket)
    except RetiroIncompleto as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    print(json.dumps(reporte, ensure_ascii=False, separators=(",", ":")))
    return 1 if reporte["pendientes"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
