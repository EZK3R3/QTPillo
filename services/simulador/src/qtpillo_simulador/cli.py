"""CLI del simulador: `reservar`, `corridas` y `evaluacion generar|registrar` (design-anexo §7).

Códigos de salida: 0 correcto · 1 error de ejecución · 2 argumentos o configuración
inválidos (incluida la guarda de host y una conexión que no sea `qtpillo_simulador`).
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import uuid
from typing import Any, Callable, Mapping

import httpx

from . import VERSION
from .base import Conexion, conectar
from .configuracion import Configuracion, ConfiguracionInvalida
from .mediciones import ESCENARIOS


def _uuid(valor: str) -> str:
    try:
        return str(uuid.UUID(valor))
    except (ValueError, AttributeError, TypeError) as exc:
        raise argparse.ArgumentTypeError(f"{valor!r} no es un UUID") from exc


def _entero_positivo(valor: str) -> int:
    try:
        n = int(valor)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"{valor!r} no es un entero") from exc
    if n < 1:
        raise argparse.ArgumentTypeError("debe ser >= 1")
    return n


def construir_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="simular.py",
        description="Simulador de corridas de QTPillo (rol qtpillo_simulador; nunca el worker).",
    )
    parser.add_argument("--version", action="version", version=f"qtpillo-simulador {VERSION}")
    sub = parser.add_subparsers(dest="comando", required=True)

    reservar = sub.add_parser(
        "reservar", help="reserva corridas pendientes del worker para simulación (sesión de administración)")
    reservar.add_argument("--analisis-id", dest="analisis_ids", action="append", type=_uuid, default=[])
    reservar.add_argument("--autor-id", type=_uuid, default=None)
    reservar.add_argument("--max-corridas", type=_entero_positivo, default=1)
    reservar.add_argument("--dry-run", action="store_true")

    corridas = sub.add_parser("corridas", help="toma corridas reservadas y las procesa con PixelGuard puro")
    corridas.add_argument("--max-corridas", type=_entero_positivo, default=1)
    corridas.add_argument("--escenario", choices=ESCENARIOS, default="revisar")
    corridas.add_argument("--derivadas", action="store_true",
                          help="sube redactada y miniatura sintéticas (service_role solo en Storage)")
    corridas.add_argument("--semilla", type=int, default=7)
    corridas.add_argument("--dry-run", action="store_true")

    evaluacion = sub.add_parser("evaluacion", help="evaluaciones simuladas (evaluacion_corrida.v1)")
    sub_eval = evaluacion.add_subparsers(dest="accion", required=True)
    generar = sub_eval.add_parser("generar", help="escribe en stdout un evaluacion_corrida.v1 simulado y coherente")
    generar.add_argument("--particion", choices=("train", "valid", "test", "completo"), default="test")
    generar.add_argument("--fecha", required=True, help="instante ISO 8601 de la corrida (UTC si no trae zona)")
    generar.add_argument("--semilla", type=int, required=True)
    generar.add_argument("--perfil-ejecucion-id", type=_uuid, default=None,
                         help="sin él se usa el de la última corrida simulada legible en la base")
    generar.add_argument("--dataset-version", default=None, help="ds-YYYY-MM-vN; por defecto derivado de --fecha")
    generar.add_argument("--corridas", type=_entero_positivo, default=45)
    registrar = sub_eval.add_parser(
        "registrar", help="registra un archivo evaluacion_corrida.v1 por registrar_evaluacion_corrida")
    registrar.add_argument("--archivo", required=True)
    return parser


def _error(mensaje: str, error: Callable[[str], None]) -> None:
    error(f"simular: {mensaje}")


def main(
    argv: list[str] | None = None,
    entorno: Mapping[str, str] | None = None,
    *,
    cliente_http: httpx.Client | None = None,
    conectar_base: Callable[[Configuracion], Conexion] | None = None,
    salida: Callable[[str], None] | None = None,
    error: Callable[[str], None] | None = None,
) -> int:
    salida = salida or print
    error = error or (lambda m: print(m, file=sys.stderr))
    parser = construir_parser()
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:  # argparse ya imprimió el motivo
        return int(exc.code or 0)

    try:
        config = Configuracion.desde_entorno(entorno if entorno is not None else os.environ)
    except ConfiguracionInvalida as exc:
        _error(str(exc), error)
        return exc.codigo_salida

    def abrir(cfg: Configuracion) -> Conexion:
        # La guarda de host se ejerce aquí, antes de cualquier conexión, sea cual sea el conector.
        cfg.validar_hosts(base=True)
        return (conectar_base or conectar)(cfg)

    try:
        if args.comando == "reservar":
            if not args.analisis_ids and not args.autor_id:
                _error("reservar exige --analisis-id (repetible) o --autor-id; no se toca la red", error)
                return 2
            from . import reservar as mod_reservar

            return mod_reservar.ejecutar(
                config, analisis_ids=list(args.analisis_ids), autor_id=args.autor_id,
                max_corridas=args.max_corridas, dry_run=args.dry_run, cliente=cliente_http, salida=salida,
            )

        if args.comando == "corridas":
            from . import corridas as mod_corridas

            if args.derivadas:
                config.exigir("service_role_key", "supabase_url")
                config.validar_hosts(supabase=True)
            base = abrir(config)
            try:
                return mod_corridas.ejecutar(
                    config, max_corridas=args.max_corridas, escenario=args.escenario, semilla=args.semilla,
                    derivadas=args.derivadas, dry_run=args.dry_run, base=base, cliente_http=cliente_http,
                    salida=salida,
                )
            finally:
                base.close()

        if args.comando == "evaluacion":
            from . import evaluacion as mod_eval

            if args.accion == "generar":
                perfil_id = args.perfil_ejecucion_id
                if perfil_id is None:
                    base = abrir(config)
                    try:
                        perfil_id = mod_eval.perfil_ultima_corrida_simulada(base)
                    finally:
                        base.close()
                    if perfil_id is None:
                        _error("no hay corrida simulada legible de la que tomar el perfil; "
                               "usa --perfil-ejecucion-id", error)
                        return 1
                payload = mod_eval.generar(
                    particion=args.particion, fecha=args.fecha, semilla=args.semilla,
                    perfil_ejecucion_id=perfil_id, dataset_version=args.dataset_version, corridas=args.corridas,
                )
                salida(json.dumps(payload, ensure_ascii=False, indent=2))
                return 0
            if args.accion == "registrar":
                with open(args.archivo, encoding="utf-8") as fh:
                    payload: Any = json.load(fh)
                if isinstance(payload, dict) and "value" in payload and "version" not in payload:
                    payload = payload["value"]  # admite el formato de packages/contracts/examples
                base = abrir(config)
                try:
                    evaluacion_id = mod_eval.registrar(base, payload)
                finally:
                    base.close()
                salida(json.dumps({"evaluacion_id": evaluacion_id, "origen_dato": "simulado"}))
                return 0
        _error(f"comando desconocido {args.comando!r}", error)
        return 2
    except ConfiguracionInvalida as exc:
        _error(str(exc), error)
        return exc.codigo_salida
    except (ValueError, FileNotFoundError, json.JSONDecodeError) as exc:
        _error(str(exc), error)
        return 2 if isinstance(exc, ValueError) and not isinstance(exc, json.JSONDecodeError) else 1
    except Exception as exc:  # noqa: BLE001 - nunca se vuelca la excepción cruda (podría llevar URLs)
        from .base import mensaje_saneado

        _error(mensaje_saneado(exc, 500), error)
        return 1


__all__ = ["construir_parser", "main"]
