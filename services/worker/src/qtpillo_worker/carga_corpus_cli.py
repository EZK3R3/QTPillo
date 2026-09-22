"""CLI de carga del corpus privado a Supabase Storage (bucket `dataset`).

Sube los binarios de `<origen>/<categoria>/**` con clave determinista
`<version>/<categoria>/<nombre_archivo>` y escribe el mapeo resultante en
`--out`. No escribe en la base de datos: el JSON es el insumo del manifiesto.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

from .adaptadores.storage.supabase import SupabaseStorage
from .carga_corpus import subir_corpus
from .config import ConfiguracionInvalida, cargar_configuracion_dataset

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

    storage = construir_storage(url, service_role_key)
    resultado = subir_corpus(args.origen, args.version, storage, bucket,
                             sobrescribir=args.sobrescribir)
    Path(args.out).write_text(
        json.dumps(resultado, ensure_ascii=False, indent=2), encoding="utf-8")
    resumen = resultado["resumen"]
    print(f"total={resumen['total']} subidas={resumen['subidas']} "
          f"ya_existen={resumen['ya_existen']} errores={resumen['errores']}")
    return 1 if resumen["errores"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
