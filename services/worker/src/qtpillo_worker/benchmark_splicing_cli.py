"""CLI del benchmark gobernado de splicing/copy-move (CA9).

- ``generate``: genera fixtures controladas a un directorio explícito.
- ``smoke``: prueba mínima de aceptación de un candidato remoto (requiere
  adaptador y gobierno inyectados; sin ellos responde exclusión y cero red).
- ``run``: corre el benchmark local productivo (corpus autorizado → CAT-Net →
  reporte → ``evaluacion_corrida``) y persiste solo el agregado.

La composición normal no instala cliente HTTP: el candidato remoto queda en
``candidatos_excluidos`` por gobernanza (visible, no bloqueante) y el productor
principal decide su propia oficialidad. Ninguna ruta, token ni byte sale por
consola.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from pathlib import Path
from typing import Any, Callable, Optional

from .adaptadores.inferencia.catnet import (
    REVISION_CODIGO,
    FronteraCATNet,
    resolver_configuracion,
)
from .benchmark_splicing import construir_reporte, evaluar_candidato, exclusiones
from .benchmark_splicing_ejecucion import (
    CATEGORIAS_ANOTADAS,
    construir_universo,
    evaluar_universo,
    reporte_a_evaluacion_corrida,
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


def _resolver_cargador(
    deps: dict[str, Any],
) -> Callable[[dict[str, Any]], bytes]:
    cargador = deps.get("cargador_binarios")
    if callable(cargador):
        return cargador
    from .adaptadores.storage.supabase import SupabaseStorage
    from .config import cargar_configuracion_dataset

    storage = deps.get("storage") or SupabaseStorage(
        os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    )
    bucket = deps.get("bucket") or cargar_configuracion_dataset(os.environ).dataset_bucket
    return lambda muestra: storage.descargar_objeto(bucket, str(muestra["ruta_storage"]))


def _cmd_run(args: argparse.Namespace, deps: Optional[dict[str, Any]]) -> int:
    deps = deps or {}
    repositorio = deps.get("repositorio")
    if repositorio is None:
        from .adaptadores.persistencia.postgres import PostgresRepositorio

        repositorio = PostgresRepositorio(os.environ["QTPILLO_DATABASE_URL"])
    muestras = repositorio.preparar_benchmark_splicing(args.version, args.particion)
    if not muestras:
        print("dataset_benchmark_sin_muestras_autorizadas", file=sys.stderr)
        return 2

    universo, anotacion_pendiente = construir_universo(muestras)
    if not universo:
        # Sin universo medible el validador DB rechazaría el payload: no se persiste.
        print("benchmark_splicing_sin_muestras", file=sys.stderr)
        return 2

    frontera = deps.get("frontera") or FronteraCATNet(configuracion=resolver_configuracion())
    resultados, causas_por_muestra, revision_pesos, detalles_no_medibles = evaluar_universo(
        universo, frontera=frontera, cargador_binarios=_resolver_cargador(deps),
    )

    metadata = muestras[0]
    dataset_hash = str(metadata.get("dataset_hash") or "")
    dataset_listo = metadata.get("dataset_estado") == "listo"
    dataset_activo = metadata.get("dataset_activo") is True
    # El RPC ya exige un dataset_hash válido; la coincidencia se declara desde ahí.
    hash_coincide = bool(dataset_hash)
    transferencias_cerradas = not repositorio.transferencias_splicing_abiertas(args.version)
    hay_editada_anotada = any(
        muestra["categoria"] in CATEGORIAS_ANOTADAS for muestra in universo
    )
    catalogo_completo = anotacion_pendiente == 0 and hay_editada_anotada
    # Origen derivado, nunca asertado: real solo si todas las anotaciones son real.
    origenes = {
        muestra["origen_dato"] for muestra in universo if muestra["origen_dato"] is not None
    }
    origen_dato = "real" if origenes and origenes <= {"real"} else "simulado"

    resultado = evaluar_candidato(resultados, candidato="splicing-catnet")
    # Fila en ceros = caso no medido declarado; se publica solo en stdout.
    categorias_no_medidas = [
        fila["categoria"]
        for fila in resultado["por_categoria"]
        if fila["muestras"] == 0 and fila["evaluadas"] == 0
    ]
    reporte = construir_reporte(
        revision=REVISION_CODIGO,
        revision_pesos_sha256=revision_pesos,
        origen_dato=origen_dato,
        resultados=[resultado],
        variantes=resultado["por_variante"],
        localizacion=resultado["localizacion"],
        candidatos_excluidos=exclusiones(
            turbolens_causa="autorizacion_ausente",
            trufor_causa="licencia_no_aprobada",
        ),
        catalogo_completo=catalogo_completo,
        dataset_listo=dataset_listo,
        dataset_activo=dataset_activo,
        hash_coincide=hash_coincide,
        particion=args.particion,
        transferencias_cerradas=transferencias_cerradas,
    )
    payload = reporte_a_evaluacion_corrida(
        reporte, version=args.version, dataset_hash=dataset_hash,
        particion=args.particion, perfil_ejecucion_id=args.perfil_ejecucion_id,
        herramienta_version=args.herramienta_version, commit=args.commit,
        semilla=metadata.get("semilla"),
    )
    persistir = deps.get("persistir") or repositorio.registrar_evaluacion_corrida
    evaluacion_id = persistir(payload)
    for categoria in categorias_no_medidas:
        print(f"caso no medido: {categoria} (sin material autorizado)")
    print(json.dumps({
        "evaluacion_id": evaluacion_id,
        "oficialidad": reporte["oficialidad"],
        "causas": reporte["causas_no_oficialidad"],
        "cobertura": resultado["cobertura"],
        "anotacion_pendiente": anotacion_pendiente,
        "no_evaluables": resultado["no_evaluables"],
        "fallos": resultado["fallos"],
        "causas_por_muestra": causas_por_muestra,
        "detalles_no_medibles": detalles_no_medibles,
        "categorias_no_medidas": categorias_no_medidas,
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
    run.add_argument("--particion", choices=("test",), default="test")
    run.add_argument("--perfil-ejecucion-id", required=True)
    run.add_argument("--herramienta-version", default="1.0.0")
    run.add_argument("--commit", default=os.environ.get("GIT_COMMIT"))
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
