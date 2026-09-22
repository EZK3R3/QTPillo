"""CLI del driver de incorporación del corpus local a `public.dataset_muestras`.

Une el corpus local, el mapeo de Storage y el manifiesto declarativo, y
persiste cada muestra con `ruta_storage` = clave de Storage, materializando la
distribución de la versión.

Requiere `QTPILLO_DATABASE_URL` (rol `qtpillo_worker`). La versión debe existir
en `dataset_versiones`; los objetos deben estar ya en Storage. No imprime
credenciales ni rutas absolutas: solo el estado y el reporte de incorporación en
JSON (`{"version", "estado", "incorporacion"}`).
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys

from qtpillo_pixelguard.dataset import MuestraInvalida

from .adaptadores.persistencia.postgres import PostgresRepositorio
from .carga_dataset import cargar_dataset

VERSION_RE = re.compile(r"^ds-\d{4}-\d{2}-v\d+$")


def _parsear(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True,
                        help="Clave de versión, patrón ds-YYYY-MM-vN")
    parser.add_argument("--origen", default="../QTPillo-corpus/corpus")
    parser.add_argument("--mapeo", required=True,
                        help="JSON de mapeo producido por carga_corpus_cli")
    parser.add_argument("--manifiesto", required=True)
    parser.add_argument("--cantidad-objetivo", type=int, default=45)
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = _parsear(argv)
    if not VERSION_RE.match(args.version):
        print(f"error: --version inválida: {args.version!r}", file=sys.stderr)
        return 2

    database_url = os.environ.get("QTPILLO_DATABASE_URL", "").strip()
    if not database_url:
        print("error: QTPILLO_DATABASE_URL es requerida", file=sys.stderr)
        return 2

    repositorio = PostgresRepositorio(database_url)
    try:
        resultado = cargar_dataset(
            args.version,
            origen=args.origen,
            mapeo_ruta=args.mapeo,
            manifiesto_ruta=args.manifiesto,
            cantidad_objetivo=args.cantidad_objetivo,
            repositorio=repositorio,
        )
    except MuestraInvalida as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    print(json.dumps({
        "version": args.version,
        "estado": resultado.estado.model_dump(),
        "incorporacion": resultado.incorporacion(),
    }, ensure_ascii=False, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
