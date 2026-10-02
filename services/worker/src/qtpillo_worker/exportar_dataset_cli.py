"""Exporta el dataset de entrenamiento a Cloudflare R2 (DA-91, DA-92; RD-08): casos seudonimizados, redactadas del
nivel completo, retiros y manifiesto. Corre como tarea programada fuera de la cola del worker.

Garantías
- Apagada por defecto: sin ``QTPILLO_EXPORTACION_HABILITADA=1`` sale con 0 («desactivada») sin abrir la base ni la
  red. ``--comprobar`` es la excepción: solo escribe y borra un objeto de prueba en ``comprobaciones/``.
- Encendida, valida todo antes de la red: variables, forma de la cuenta y del bucket, sal de al menos 32 bytes,
  límite y que ``caso_entrenamiento.v1`` y ``manifiesto_entrenamiento.v1`` estén publicados en
  ``qtpillo_contratos``.
- Conecta a la base como ``qtpillo_worker`` y solo llama a las funciones del lote 134 y a
  ``registrar_acceso_evidencia``; ``SUPABASE_SERVICE_ROLE_KEY`` solo descarga la derivada redactada de Storage
  después de registrar el acceso. Ninguna transacción queda abierta durante una llamada de red.
- Idempotente: claves deterministas, HEAD antes de escribir y DELETE que tolera el ausente; repetir una corrida
  interrumpida no duplica objetos.
- ``--dry-run`` solo lee la base: cuenta retiros y pendientes por nivel y valida los casos que puede componer sin
  descargar; no abre la exportación, no registra accesos y no llama a R2.
- La salida (JSON en stdout, avisos en stderr) no lleva secretos, placas, seudónimos ni identificadores de reporte;
  los avisos de un caso descartado llevan solo su ``reporte_id`` y el código del motivo.

Uso
    python -m qtpillo_worker.exportar_dataset_cli [--dry-run] [--limite N] [--solo-retiros]
    python -m qtpillo_worker.exportar_dataset_cli --comprobar

Entorno: ``QTPILLO_EXPORTACION_HABILITADA``, ``CLOUDFLARE_ACCOUNT_ID``, ``R2_BUCKET``, ``R2_ACCESS_KEY_ID`` (id del
token de objetos), ``R2_SECRET_ACCESS_KEY`` (SHA-256 del valor del token), ``QTPILLO_DATASET_SAL``,
``QTPILLO_DATABASE_URL``, ``SUPABASE_URL``, ``SUPABASE_SERVICE_ROLE_KEY``; opcional ``QTPILLO_EXPORTACION_LIMITE``
(casos por corrida, defecto 200). Local: ``source scripts/entorno.sh worker``.

``--comprobar`` mide además el alcance del token con un PUT a otro bucket (``--bucket-ajeno`` para la prueba
concluyente con un bucket temporal): un token que puede operar fuera de ``R2_BUCKET`` termina con 2.

Códigos de salida: 0 hecho, sin trabajo, desactivada o dry-run sin hallazgos · 1 fallo remoto (R2, Storage o la
base), casos que no se exportaron o alcance inconcluso · 2 configuración o uso (sin red) o token con alcance de
cuenta.
"""

from __future__ import annotations

import argparse
import contextlib
import json
import logging
import os
import sys
from collections.abc import Callable, Mapping
from datetime import datetime
from typing import IO, Any

from .adaptadores.objetos.r2 import PATRON_BUCKET
from .config import ConfiguracionExportacion, ConfiguracionInvalida, cargar_configuracion_exportacion, \
    validar_limite_exportacion
from .exportacion_entrenamiento import (
    ErrorCaso,
    ErrorConfiguracionExportacion,
    ErrorRemotoExportacion,
    Resumen,
    Validador,
    comprobar_alcance,
    comprobar_r2,
    ejecutar_exportacion,
    validadores_por_defecto,
    validar_sal,
)

CODIGO_OK = 0
CODIGO_FALLO = 1
CODIGO_CONFIGURACION = 2


def construir_argumentos() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m qtpillo_worker.exportar_dataset_cli",
        description="Exporta a Cloudflare R2 el dataset de entrenamiento (casos, redactadas, retiros y manifiesto).",
    )
    parser.add_argument("--dry-run", action="store_true", help="solo lee la base y valida; no escribe en ningún lado")
    parser.add_argument("--limite", default=None, help="casos pendientes por corrida (1-5000)")
    parser.add_argument("--solo-retiros", action="store_true", help="aplica los retiros y no exporta casos")
    parser.add_argument("--comprobar", action="store_true",
                        help="PUT, HEAD y DELETE de un objeto de prueba en comprobaciones/ y alcance del token "
                        "(no exige la bandera)")
    parser.add_argument("--bucket-ajeno", default=None,
                        help="con --comprobar: bucket temporal ajeno que SÍ existe, para la prueba concluyente de "
                        "alcance (403 = token limitado; 2xx = alcance de cuenta)")
    return parser


def _construir_objetos(configuracion: ConfiguracionExportacion, transporte: Any, reloj: Any, dormir: Any) -> Any:
    from .adaptadores.objetos.r2 import ClienteR2, ConfiguracionR2

    opciones: dict[str, Any] = {"transporte": transporte}
    if reloj is not None:
        opciones["reloj"] = reloj
    if dormir is not None:
        opciones["dormir"] = dormir
    return ClienteR2(ConfiguracionR2(configuracion.cuenta_id, configuracion.bucket, configuracion.r2_id_clave,
                                     configuracion.r2_secreto), **opciones)


def _repositorio_por_defecto(database_url: str) -> Any:
    from .adaptadores.persistencia.entrenamiento import RepositorioEntrenamiento

    return RepositorioEntrenamiento(database_url)


def _storage_por_defecto(url: str, service_role_key: str) -> Any:
    from .adaptadores.storage.supabase import SupabaseStorage

    return SupabaseStorage(url, service_role_key)


def _validar_r2(configuracion: ConfiguracionExportacion) -> None:
    from .adaptadores.objetos.r2 import ConfiguracionR2, ConfiguracionR2Invalida

    try:
        ConfiguracionR2(configuracion.cuenta_id, configuracion.bucket, configuracion.r2_id_clave,
                        configuracion.r2_secreto)
    except ConfiguracionR2Invalida as exc:
        raise ErrorConfiguracionExportacion(str(exc)) from None


def _estado_exportacion(configuracion: ConfiguracionExportacion) -> str:
    if not configuracion.habilitada:
        return "desactivada"
    faltan = configuracion.faltantes()
    return f"incompleta: faltan {' '.join(faltan)}" if faltan else "lista"


def _comprobar(configuracion: ConfiguracionExportacion, registrar: Callable[[str], None], *, transporte: Any,
               reloj: Any, dormir: Any, bucket_ajeno: str | None = None) -> dict[str, Any]:
    faltan = configuracion.faltantes_r2()
    if faltan:
        raise ErrorConfiguracionExportacion(f"faltan variables de entorno: {' '.join(faltan)}")
    _validar_r2(configuracion)
    sal: bytes | None = None
    estado_sal = "sin_sal"
    if configuracion.sal:
        try:
            sal = validar_sal(configuracion.sal)
        except ErrorConfiguracionExportacion:
            estado_sal = "invalida"
    registrar(f"comprobando el bucket {configuracion.bucket} con un objeto de prueba en comprobaciones/")
    with _construir_objetos(configuracion, transporte, reloj, dormir) as objetos:
        resultado = comprobar_r2(objetos, reloj=reloj, sal=sal)
        registrar("comprobando el alcance del token con un PUT a otro bucket "
                  + ("(bucket temporal indicado)" if bucket_ajeno else "(bucket inexistente aleatorio)"))
        resultado["alcance"] = comprobar_alcance(objetos, bucket_ajeno=bucket_ajeno, reloj=reloj)
    resultado.setdefault("sal", estado_sal)
    resultado["exportacion"] = _estado_exportacion(configuracion)
    return resultado


def _codigo(resumen: Resumen) -> int:
    if resumen.casos_con_error or resumen.estado == "fallida":
        return CODIGO_FALLO
    return CODIGO_OK


def main(
    argv: list[str] | None = None,
    entorno: Mapping[str, str] | None = None,
    stdout: IO[str] | None = None,
    stderr: IO[str] | None = None,
    *,
    transporte_r2: Any = None,
    construir_repositorio: Callable[[str], Any] | None = None,
    construir_storage: Callable[[str, str], Any] | None = None,
    validadores: tuple[Validador, Validador] | None = None,
    reloj: Callable[[], datetime] | None = None,
    dormir: Callable[[float], None] | None = None,
) -> int:
    argv = sys.argv[1:] if argv is None else argv
    entorno = os.environ if entorno is None else entorno
    if stdout is None or stderr is None:
        for estandar in (sys.stdout, sys.stderr):
            with contextlib.suppress(AttributeError, ValueError):
                estandar.reconfigure(encoding="utf-8", errors="backslashreplace")  # type: ignore[union-attr]
    stdout = stdout or sys.stdout
    stderr = stderr or sys.stderr

    def registrar(mensaje: str) -> None:
        print(f"exportar_dataset: {mensaje}", file=stderr)

    def emitir(datos: Mapping[str, Any]) -> None:
        print(json.dumps(datos, ensure_ascii=False, indent=2, sort_keys=True), file=stdout)

    try:
        try:
            args = construir_argumentos().parse_args(argv)
        except SystemExit as exc:
            return CODIGO_OK if exc.code in (0, None) else CODIGO_CONFIGURACION
        configuracion = cargar_configuracion_exportacion(entorno)

        if args.bucket_ajeno is not None and not args.comprobar:
            raise ErrorConfiguracionExportacion("--bucket-ajeno solo se usa con --comprobar")
        if args.comprobar:
            if args.dry_run or args.solo_retiros or args.limite is not None:
                raise ErrorConfiguracionExportacion("--comprobar se usa sola")
            if args.bucket_ajeno is not None and (not PATRON_BUCKET.match(args.bucket_ajeno)
                                                  or args.bucket_ajeno == configuracion.bucket):
                raise ErrorConfiguracionExportacion("--bucket-ajeno debe ser otro nombre de bucket de R2 válido")
            resultado = _comprobar(configuracion, registrar, transporte=transporte_r2, reloj=reloj, dormir=dormir,
                                   bucket_ajeno=args.bucket_ajeno)
            emitir(resultado)
            alcance = resultado["alcance"]
            if alcance["alcance"] == "cuenta":
                registrar(f"alcance: el token de objetos puede operar fuera de {configuracion.bucket} (HTTP "
                          f"{alcance['estado_http']} {alcance['codigo_s3'] or ''}). Recrear en el panel un token "
                          f"«Object Read & Write» limitado al bucket {configuracion.bucket}, actualizar "
                          "R2_ACCESS_KEY_ID y R2_SECRET_ACCESS_KEY y revocar el anterior")
                return CODIGO_CONFIGURACION
            if alcance["alcance"] != "bucket":
                registrar(f"alcance inconcluso (HTTP {alcance['estado_http']}): repetir con --bucket-ajeno y un "
                          "bucket temporal creado con el MCP (infra/cloudflare-r2/README.md)")
                return CODIGO_FALLO
            return CODIGO_OK

        if not configuracion.habilitada:
            registrar("desactivada (QTPILLO_EXPORTACION_HABILITADA no es 1): no se toca la base ni R2")
            emitir({"estado": "desactivada"})
            return CODIGO_OK

        faltan = configuracion.faltantes()
        if faltan:
            raise ErrorConfiguracionExportacion(f"faltan variables de entorno: {' '.join(faltan)}")
        sal = validar_sal(configuracion.sal)
        _validar_r2(configuracion)
        limite = (validar_limite_exportacion(args.limite, "--limite") if args.limite is not None
                  else configuracion.limite)
        validar_caso, validar_manifiesto = validadores or validadores_por_defecto()

        repositorio = (construir_repositorio or _repositorio_por_defecto)(configuracion.database_url)
        modo = "dry-run" if args.dry_run else ("solo retiros" if args.solo_retiros else "exportar")
        registrar(f"bucket {configuracion.bucket} · límite {limite} · {modo}")
        if args.dry_run:
            resumen = ejecutar_exportacion(repositorio=repositorio, objetos=None, storage=None, sal=sal,
                                           limite=limite, validar_caso=validar_caso,
                                           validar_manifiesto=validar_manifiesto, dry_run=True,
                                           solo_retiros=args.solo_retiros, reloj=reloj)
        else:
            storage = (construir_storage or _storage_por_defecto)(configuracion.supabase_url,
                                                                  configuracion.service_role_key)
            with _construir_objetos(configuracion, transporte_r2, reloj, dormir) as objetos:
                try:
                    resumen = ejecutar_exportacion(repositorio=repositorio, objetos=objetos, storage=storage,
                                                   sal=sal, limite=limite, validar_caso=validar_caso,
                                                   validar_manifiesto=validar_manifiesto,
                                                   solo_retiros=args.solo_retiros, reloj=reloj)
                except ErrorRemotoExportacion as exc:
                    registrar(f"fallo: {exc}")
                    emitir({"estado": "fallida", "codigo": exc.codigo})
                    return CODIGO_FALLO
    except (ConfiguracionInvalida, ErrorConfiguracionExportacion) as exc:
        registrar(f"configuración: {exc}")
        return CODIGO_CONFIGURACION
    except (ErrorRemotoExportacion, ErrorCaso) as exc:
        registrar(f"fallo: {exc}")
        return CODIGO_FALLO
    except Exception as exc:  # noqa: BLE001 - nunca un traceback que arrastre un valor sensible
        from .adaptadores.objetos.r2 import describir

        registrar(f"fallo: {describir(exc)}")
        return CODIGO_FALLO
    if resumen.casos_con_error:
        registrar(f"{resumen.casos_con_error} caso(s) sin exportar: {json.dumps(resumen.errores, sort_keys=True)}")
    emitir(resumen.como_dict())
    return _codigo(resumen)


def _configurar_registros() -> None:
    nivel = os.environ.get("WORKER_LOG_LEVEL", "INFO").upper()
    logging.basicConfig(level=getattr(logging, nivel, logging.INFO), stream=sys.stderr,
                        format="%(levelname)s %(name)s %(message)s")
    # httpx registra en INFO la URL completa de cada solicitud: la clave del objeto lleva el seudónimo.
    for ruidoso in ("httpx", "httpcore"):
        logging.getLogger(ruidoso).setLevel(logging.WARNING)


if __name__ == "__main__":
    _configurar_registros()
    raise SystemExit(main())
