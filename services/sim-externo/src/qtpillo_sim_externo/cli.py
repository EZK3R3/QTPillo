"""CLI del simulador externo.

    simular_externo.py listar [--json]
    simular_externo.py escenario <nombre> [--transporte mcp|rest] [--semilla N] [--json] [--informe f.md] [--receptor URL] [--dry-run]
    simular_externo.py todos [--transporte mcp|rest] [--semilla N] [--json] [--informe f.md] [--receptor URL] [--dry-run]

Salida: una línea JSON por paso en stdout (`escenario`, `paso`, `transporte`, `peticion_resumen`, `estado`, `codigo`,
`esperado`, `duracion_ms`, `auditoria_esperada` y, si aplica, `http_estado`, `custodia_esperada`, `motivo`,
`repeticiones`, `respuesta_resumen`). Al final, el resumen: con `--json` una línea `{"resumen": …}` en stdout; sin
ella, texto en stderr. Sin `--transporte` cada escenario corre por todos sus transportes.

Códigos de salida: `0` todos los pasos ejecutados cumplen · `1` algún paso falla · `2` argumentos o configuración
inválidos (variable ausente o fuera de guarda, escenario inexistente, receptor que no es loopback).
"""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import json
import sys
from collections.abc import Callable, Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, TextIO

import httpx

from qtpillo_sim_externo import TRANSPORTES, VERSION, informe
from qtpillo_sim_externo.cliente_mcp import ClienteMcp
from qtpillo_sim_externo.cliente_rest import ClienteRest, fabrica_http
from qtpillo_sim_externo.configuracion import ConfiguracionSimulador, ErrorConfiguracion
from qtpillo_sim_externo.escenarios import Credenciales, Ejecutor, ErrorEscenario, ResultadoPaso, cargar
from qtpillo_sim_externo.receptor import EnvioReceptor, validar_receptor
from qtpillo_sim_externo.sesion_validador import SesionValidador

SALIDA_OK, SALIDA_FALLO, SALIDA_CONFIGURACION = 0, 1, 2
Contexto = Callable[[], contextlib.AbstractAsyncContextManager[Any]]


def _semilla(valor: str) -> int:
    try:
        numero = int(valor)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("entero entre 0 y 2147483647") from exc
    if not 0 <= numero <= 2_147_483_647:
        raise argparse.ArgumentTypeError("entero entre 0 y 2147483647")
    return numero


def construir_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="simular_externo.py",
        description="Simulador de SSDD/Dei: cliente externo real del MCP y del espejo REST de QTPillo.",
    )
    parser.add_argument("--version", action="version", version=f"qtpillo-sim-externo {VERSION}")
    sub = parser.add_subparsers(dest="comando", required=True)
    listar = sub.add_parser("listar", help="lista los escenarios del contrato")
    listar.add_argument("--json", action="store_true")

    def opciones(p: argparse.ArgumentParser) -> None:
        p.add_argument("--transporte", choices=TRANSPORTES, default=None)
        p.add_argument("--semilla", type=_semilla, default=None, help="por defecto, la semilla_defecto del escenario")
        p.add_argument("--json", action="store_true", help="resumen final en JSON por stdout")
        p.add_argument("--informe", type=Path, default=None, help="informe Markdown sin claves ni JWT")
        p.add_argument("--receptor", default=None, help="bandeja local http://127.0.0.1:<puerto> (POST /recibir)")
        p.add_argument("--dry-run", action="store_true", help="muestra los pasos sin llamar a nada")

    escenario = sub.add_parser("escenario", help="ejecuta un escenario")
    escenario.add_argument("nombre")
    opciones(escenario)
    opciones(sub.add_parser("todos", help="ejecuta los diez escenarios en el orden del contrato (rate_limit al final)"))
    return parser


def _escribir_linea(salida: TextIO, datos: Mapping[str, Any]) -> None:
    salida.write(json.dumps(datos, ensure_ascii=False, separators=(",", ":")) + "\n")
    salida.flush()


def _listar(escenarios: Mapping[str, Mapping[str, Any]], como_json: bool, salida: TextIO) -> int:
    filas = [
        {
            "nombre": nombre,
            "descripcion": e["descripcion"],
            "transportes": e["transportes"],
            "semilla_defecto": e["semilla_defecto"],
            "pasos": [p["id"] for p in e["pasos"]],
            "escribe": any(p["escribe"] for p in e["pasos"]),
        }
        for nombre, e in escenarios.items()
    ]
    if como_json:
        salida.write(json.dumps(filas, ensure_ascii=False, indent=2) + "\n")
    else:
        for fila in filas:
            marca = " [escribe]" if fila["escribe"] else ""
            salida.write(f"{fila['nombre']:32} {'+'.join(fila['transportes']):9} {len(fila['pasos'])} pasos{marca}  "
                         f"{fila['descripcion']}\n")
    return SALIDA_OK


async def ejecutar(
    escenarios: Sequence[Mapping[str, Any]],
    transporte: str | None,
    semilla: int | None,
    config: ConfiguracionSimulador,
    *,
    dry_run: bool,
    transporte_http: httpx.AsyncBaseTransport | None = None,
    al_resultado: Callable[[ResultadoPaso], None] = lambda _r: None,
) -> list[ResultadoPaso]:
    fabrica = fabrica_http(config.timeout, transporte_http)
    invocadores: dict[str, Any] = {}
    if config.mcp_url:
        invocadores["mcp"] = ClienteMcp(config.mcp_url, fabrica)
    if config.api_url:
        invocadores["rest"] = ClienteRest(config.api_url, fabrica)
    sesion = None
    if config.tiene_validador:
        assert config.supabase_url and config.supabase_anon_key and config.validador_email and config.validador_password
        sesion = SesionValidador(config.supabase_url, config.supabase_anon_key, config.validador_email,
                                 config.validador_password, fabrica)
    ejecutor = Ejecutor(
        invocadores=invocadores,
        credenciales=Credenciales(config.api_key, config.api_key_restringida),
        sesion=sesion,
        expediente_designado=config.expediente,
    )
    resultados: list[ResultadoPaso] = []
    for escenario in escenarios:
        for nombre_transporte in [transporte] if transporte else escenario["transportes"]:
            if nombre_transporte not in escenario["transportes"]:
                continue
            for resultado in await ejecutor.ejecutar(escenario, nombre_transporte, semilla, dry_run=dry_run):
                resultados.append(resultado)
                al_resultado(resultado)
    return resultados


def main(
    argv: Sequence[str] | None = None,
    *,
    entorno: Mapping[str, str] | None = None,
    transporte_http: httpx.AsyncBaseTransport | None = None,
    contexto: Contexto | None = None,
    salida: TextIO | None = None,
    errores: TextIO | None = None,
) -> int:
    """Punto de entrada; `transporte_http` y `contexto` solo en pruebas (servidores en memoria, sin red)."""
    salida = salida or sys.stdout
    errores = errores or sys.stderr
    for flujo in (salida, errores):
        with contextlib.suppress(AttributeError, ValueError):
            flujo.reconfigure(encoding="utf-8")  # type: ignore[union-attr]
    try:
        args = construir_parser().parse_args(argv)
    except SystemExit as exc:
        return int(exc.code or 0)
    try:
        escenarios = cargar()
    except ErrorEscenario as exc:
        errores.write(f"escenarios: {exc}\n")
        return SALIDA_CONFIGURACION
    if args.comando == "listar":
        return _listar(escenarios, args.json, salida)
    if args.comando == "escenario" and args.nombre not in escenarios:
        errores.write(f"escenario inexistente: {args.nombre}; disponibles: {', '.join(escenarios)}\n")
        return SALIDA_CONFIGURACION
    elegidos = [escenarios[args.nombre]] if args.comando == "escenario" else list(escenarios.values())
    try:
        config = ConfiguracionSimulador.desde_entorno(entorno)
        if not args.dry_run:
            config.exigir([args.transporte] if args.transporte else TRANSPORTES)
        envio = EnvioReceptor(args.receptor) if args.receptor else None
        if args.receptor and args.dry_run:
            validar_receptor(args.receptor)
    except ErrorConfiguracion as exc:
        errores.write(f"configuración: {exc}\n")
        return SALIDA_CONFIGURACION

    def al_resultado(resultado: ResultadoPaso) -> None:
        mensaje = resultado.como_json()
        _escribir_linea(salida, mensaje)
        if envio is not None and not args.dry_run:
            envio.enviar(mensaje)

    async def correr() -> list[ResultadoPaso]:
        gestor = contexto() if contexto is not None else contextlib.nullcontext()
        async with gestor:
            return await ejecutar(elegidos, args.transporte, args.semilla, config, dry_run=args.dry_run,
                                  transporte_http=transporte_http, al_resultado=al_resultado)

    try:
        resultados = asyncio.run(correr())
    finally:
        if envio is not None:
            envio.cerrar()
    conteo = informe.resumen(resultados)
    if envio is not None and envio.fallos:
        errores.write(f"receptor: {envio.fallos} envíos fallidos\n")
    if args.informe is not None:
        metadatos = {
            "fecha": datetime.now(UTC).isoformat(timespec="seconds"),
            "mcp_url": config.mcp_url,
            "api_url": config.api_url,
            "semilla": args.semilla,
            "modo": "dry-run" if args.dry_run else "real",
        }
        informe.escribir(args.informe, resultados, metadatos)
    if args.json:
        _escribir_linea(salida, {"resumen": conteo})
    else:
        errores.write(f"pasos {conteo['pasos']} · ok {conteo['ok']} · fallo {conteo['fallo']} · omitido {conteo['omitido']}"
                      + (f" · planificado {conteo['planificado']}" if conteo["planificado"] else "") + "\n")
    return SALIDA_FALLO if conteo["fallo"] else SALIDA_OK


__all__ = ["SALIDA_CONFIGURACION", "SALIDA_FALLO", "SALIDA_OK", "construir_parser", "ejecutar", "main"]
