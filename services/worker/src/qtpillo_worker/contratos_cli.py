"""CLI de verificación barata del perfil vigente.

Sin base de datos, sin red y sin opt-in: carga el snapshot congelado, corre las
verificaciones de capacidad, coherencia y formato, e imprime un JSON determinista
con los hallazgos. Exits: 0 sin hallazgos, 2 con hallazgos o snapshot inválido.
"""

from __future__ import annotations

import argparse
import json
import sys
from typing import Any, Sequence

from .contratos_perfil import (
    SnapshotInvalido,
    cargar_snapshot_perfil,
    perfil_desde_snapshot,
    verificar_capacidad,
    verificar_coherencia,
    verificar_formato_identificadores,
)


def _imprimir(documento: dict[str, Any]) -> None:
    print(json.dumps(documento, separators=(",", ":"), ensure_ascii=False, sort_keys=True))


def _parsear(argv: Sequence[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="qtpillo_worker.contratos_cli",
        description="Verificación barata del perfil vigente (sin DB, sin red).",
    )
    parser.add_argument("--snapshot", default=None,
                        help="Ruta del snapshot congelado (default: fixture del repo).")
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    args = _parsear(argv)
    try:
        snapshot = cargar_snapshot_perfil(args.snapshot)
    except SnapshotInvalido as exc:
        _imprimir({
            "ok": False,
            "codigo": "contratos_configuracion_invalida",
            "detalle": str(exc),
        })
        return 2

    perfil = perfil_desde_snapshot(snapshot)
    capacidad = verificar_capacidad(perfil)
    coherencia = verificar_coherencia(perfil, snapshot["catalogo"])
    formato = verificar_formato_identificadores()

    hallazgos: list[dict[str, Any]] = [
        {"tipo": "capacidad_sin_productor", **item}
        for item in capacidad["sin_capacidad"]
    ]
    hallazgos.extend(coherencia["hallazgos"])
    if not formato["ok"]:
        hallazgos.append({"tipo": "formato_identificadores"})

    meta = snapshot["_meta"]
    _imprimir({
        "ok": not hallazgos,
        "snapshot": {
            "clave": meta.get("clave"),
            "origen": meta.get("origen"),
            "capturado_en": meta.get("capturado_en"),
            "commit": meta.get("commit"),
        },
        "capacidad": capacidad,
        "coherencia": coherencia,
        "formato": formato,
        "resumen": {"hallazgos": len(hallazgos)},
    })
    return 0 if not hallazgos else 2


if __name__ == "__main__":
    sys.exit(main())
