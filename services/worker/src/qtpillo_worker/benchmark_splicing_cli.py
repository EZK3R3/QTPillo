"""CLI del benchmark gobernado de splicing/copy-move (CA9).

- ``generate``: genera fixtures controladas a un directorio explícito.
- ``smoke``: prueba mínima de aceptación de un candidato remoto (requiere
  adaptador y gobierno inyectados; sin ellos responde exclusión y cero red).
- ``run``: corre el benchmark local y persiste solo el agregado.

La composición normal no instala cliente HTTP: sin adaptador autorizado el
candidato remoto queda excluido y el local continúa como incompleto/no_oficial.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path
from typing import Any, Callable, Optional

from .benchmark_splicing import (
    CAUSAS_NO_OFICIALIDAD,
    construir_reporte,
    evaluar_candidato,
    exclusiones,
)
from .splicing_fixtures import ObjetivoAutentico, escribir_salida, generar_manifiesto


def _leer_autenticas(directorio: Path) -> list[ObjetivoAutentico]:
    autenticas: list[ObjetivoAutentico] = []
    for ruta in sorted(directorio.glob("*.jpg")):
        contenido = ruta.read_bytes()
        autenticas.append(ObjetivoAutentico(
            nombre=ruta.name,
            sha256=hashlib.sha256(contenido).hexdigest(),
            contenido=contenido,
        ))
    return autenticas


def _cmd_generate(args: argparse.Namespace) -> int:
    origen = Path(args.fuente)
    autenticas = _leer_autenticas(origen)
    if not autenticas:
        print("generate: sin autenticas autorizadas", file=sys.stderr)
        return 2
    generadas, manifiesto = generar_manifiesto(
        autenticas, autenticas, semilla=args.seed, version=args.version,
    )
    ruta = escribir_salida(generadas, manifiesto, Path(args.out_dir))
    print(f"generate: {manifiesto['total']} manipulaciones; manifiesto {ruta.name}")
    return 0


def _cmd_smoke(args: argparse.Namespace, deps: Optional[dict[str, Any]]) -> int:
    if not deps or not callable(deps.get("adaptador_remoto")):
        print("smoke: turbolens excluido (adaptador_no_disponible); cero transferencias")
        return 0
    resultado = deps["adaptador_remoto"](args.imagen)
    if not resultado:
        print("smoke: sin salida estructurada utilizable", file=sys.stderr)
        return 2
    print("smoke: aceptación registrada")
    return 0


def _cmd_run(args: argparse.Namespace, deps: Optional[dict[str, Any]]) -> int:
    if not deps or not callable(deps.get("ejecutar")):
        print("run: requiere ejecucion inyectada (benchmark gobernado)", file=sys.stderr)
        return 2
    muestras = deps["ejecutar"](version=args.version, particion=args.particion)
    resultado = evaluar_candidato(muestras, candidato="splicing-catnet")
    excluidos = exclusiones(
        turbolens_causa="autorizacion_ausente" if not args.remoto_autorizado else None,
        trufor_causa="licencia_no_aprobada",
    )
    reporte = construir_reporte(
        revision=deps.get("revision", ""),
        revision_pesos_sha256=deps.get("revision_pesos_sha256", "0" * 64),
        origen_dato=args.origen,
        resultados=[resultado],
        variantes=resultado["por_variante"],
        localizacion=resultado["localizacion"],
        candidatos_excluidos=excluidos,
        catalogo_completo=deps.get("catalogo_completo", False),
        dataset_listo=deps.get("dataset_listo", False),
        dataset_activo=deps.get("dataset_activo", False),
        hash_coincide=deps.get("hash_coincide", False),
        particion=args.particion,
        remoto_autorizado=args.remoto_autorizado,
        transferencias_cerradas=deps.get("transferencias_cerradas", True),
    )
    if callable(deps.get("persistir")):
        deps["persistir"](reporte)
    print(json.dumps({
        "oficialidad": reporte["oficialidad"],
        "causas": reporte["causas_no_oficialidad"],
        "cobertura": resultado["cobertura"],
    }, ensure_ascii=False))
    return 0


def construir_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="comando", required=True)

    generate = sub.add_parser("generate")
    generate.add_argument("--version", required=True)
    generate.add_argument("--seed", type=int, required=True)
    generate.add_argument("--fuente", required=True, help="directorio de autenticas")
    generate.add_argument("--out-dir", required=True)

    smoke = sub.add_parser("smoke")
    smoke.add_argument("--candidato", default="turbolens")
    smoke.add_argument("--imagen", required=True)

    run = sub.add_parser("run")
    run.add_argument("--version", required=True)
    run.add_argument("--particion", default="test")
    run.add_argument("--origen", choices=["real", "simulado"], default="simulado")
    run.add_argument("--perfil-ejecucion-id", default="")
    run.add_argument("--remoto-autorizado", action="store_true")
    return parser


def main(argv: Optional[list[str]] = None, *, deps: Optional[dict[str, Any]] = None) -> int:
    args = construir_parser().parse_args(argv)
    if args.comando == "generate":
        return _cmd_generate(args)
    if args.comando == "smoke":
        return _cmd_smoke(args, deps)
    return _cmd_run(args, deps)


if __name__ == "__main__":
    raise SystemExit(main())
