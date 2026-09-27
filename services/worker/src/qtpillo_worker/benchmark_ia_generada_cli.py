"""Comando operativo del benchmark gobernado de IA generada (shadow).

Subcomandos:
  smoke --candidato <vigente> --imagen PATH
  run   --version ds-... --particion test --perfil-ejecucion-id UUID

Las opciones de candidato se derivan del estado persistido (modelo
`activo=true` + autorización de proveedor vigente), nunca de una lista fija:
un modelo retirado no es candidato. `run` persiste únicamente el agregado y
emite stdout mínimo; ninguna ruta, token, respuesta cruda ni bytes salen por
consola.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from typing import Any

from qtpillo_pixelguard.dataset import CANDIDATOS_IA_GENERADA

from .adaptadores.inferencia.ia_generada import (
    SERVICIO_IA_GENERADA,
    SERVICIO_SECUNDARIO_IA_GENERADA,
    GobiernoIA,
    IAGeneradaRemota,
    PROMPT_VERSION_IA_GENERADA,
    revision_autorizada,
)
from .benchmark_ia_generada import (
    ejecutar_benchmark_ia_generada,
    reporte_a_evaluacion_corrida,
)
from .config import (
    HOSTS_APROBADOS_INNTI_DEV,
    HOSTS_APROBADOS_OPENCODE_GO,
    ConfiguracionProveedoresRemotos,
    cargar_configuracion_dataset,
    cargar_configuracion_remota,
)


def candidatos_ia_generada_activos(worker: Any) -> tuple[str, ...]:
    """Candidatos vigentes del benchmark: modelo activo Y autorización vigente.

    La pertenencia se decide por ESTADO persistido, nunca por una lista
    hardcodeada: `CANDIDATOS_IA_GENERADA` es el universo histórico conocido
    (conservado por compatibilidad) y se filtra por `modelos_ia.activo` más la
    autorización activa del proveedor. Un modelo retirado (`activo=false`) o un
    proveedor revocado (`autorizado=false`) queda fuera sin tocar el código.
    """
    return tuple(
        nombre for nombre in CANDIDATOS_IA_GENERADA
        if worker.modelo_ia_activo(nombre)
        and worker.consultar_autorizacion_proveedor_ia_generada(nombre) is not None
    )


def _credencial_remota(
    config: ConfiguracionProveedoresRemotos, candidato: str,
) -> tuple[str, frozenset[str]]:
    """Clave del gateway del candidato y los únicos hosts a los que puede viajar.

    `innti-dev` usa la clave del gateway de Quipux y el secundario la de OpenCode
    Go; cada una solo viaja a los hosts de su proveedor, aunque la autorización de
    la base declare otro destino. Un candidato sin proveedor conocido no recibe
    clave ni destino.
    """
    if candidato == SERVICIO_IA_GENERADA:
        return config.innti_dev_api_key, HOSTS_APROBADOS_INNTI_DEV
    if candidato == SERVICIO_SECUNDARIO_IA_GENERADA:
        return config.opencode_go_api_key, HOSTS_APROBADOS_OPENCODE_GO
    return "", frozenset()


def _gobierno(
    worker: Any, servicio: str, *, registro: dict[str, Any] | None = None,
) -> GobiernoIA:
    def _reservar(**kwargs: Any) -> str | None:
        transferencia_id = worker.reservar_transferencia_ia_generada(
            kwargs["version"], kwargs["proveedor_nombre"], kwargs["contexto"],
            kwargs["muestra_id"], kwargs["servicio"], kwargs["modelo"],
            kwargs["revision"], kwargs["prompt"], kwargs["costo_estimado"],
            kwargs["datos"],
        )
        if registro is not None:
            registro["transferencia_id"] = transferencia_id
        return transferencia_id

    def _fijar(sha: str, proveedor: str, servicio_: str, modelo: str, revision: str,
               prompt: str, estado: str, clasificacion: str | None,
               indicador: float | None, confianza: float | None) -> Any:
        return worker.fijar_cache_ia_generada(
            sha, proveedor, servicio_, modelo, revision, prompt, estado,
            clasificacion, indicador, confianza)

    return GobiernoIA(
        autorizacion=lambda: worker.consultar_autorizacion_proveedor_ia_generada(servicio),
        # Aceptación real persistida, no un `True` fijo: sin smoke vigente el
        # adapter no reserva ni transfiere.
        aceptacion=lambda servicio_, modelo, revision, prompt: bool(
            worker.consultar_aceptacion_proveedor_ia_generada(
                servicio_, modelo, revision, prompt)),
        reservar=_reservar,
        cerrar=lambda tid, resultado, vol, costo, elim: worker.cerrar_transferencia_ia_generada(
            tid, resultado, vol, costo, elim),
        consultar_cache=lambda sha, servicio_, modelo, revision, prompt: (
            worker.consultar_cache_ia_generada(sha, servicio_, modelo, revision, prompt)),
        fijar_cache=_fijar,
    )


def construir_adaptador(
    worker: Any, servicio: str, api_key: str, version: str,
    *, transporte: Any = None, registro: dict[str, Any] | None = None,
    hosts_aprobados: frozenset[str] | None = None,
) -> IAGeneradaRemota:
    return IAGeneradaRemota(
        servicio=servicio, revision=revision_autorizada(servicio),
        api_key=api_key, transporte=transporte,
        gobierno=_gobierno(worker, servicio, registro=registro),
        version_dataset=version, hosts_aprobados=hosts_aprobados,
    )


def ejecutar_smoke(
    worker: Any, *, candidato: str, imagen: bytes, api_key: str, version: str,
    transporte: Any = None, hosts_aprobados: frozenset[str] | None = None,
) -> dict[str, Any]:
    """Aceptación explícita: una imagen, una transferencia auditada, cero métricas.

    El smoke reserva con `contexto='smoke'` (exento del guard de aceptación),
    evalúa y recién entonces registra la aceptación, vinculada a su
    `transferencia_id` real.
    """
    registro: dict[str, Any] = {}
    adaptador = construir_adaptador(
        worker, candidato, api_key, version, transporte=transporte, registro=registro,
        hosts_aprobados=hosts_aprobados)
    resultado = adaptador.evaluar(imagen, contexto="smoke", origen_dato="real")
    estado = resultado["detalle"]["estado_detector"]
    if estado in ("evaluada", "abstencion"):
        autorizacion = worker.consultar_autorizacion_proveedor_ia_generada(candidato) or {}
        worker.registrar_aceptacion_proveedor(
            str(autorizacion.get("id")), candidato, candidato,
            revision_autorizada(candidato),
            PROMPT_VERSION_IA_GENERADA, hashlib.sha256(imagen).hexdigest(),
            registro.get("transferencia_id"),
        )
    return {"candidato": candidato, "estado": estado,
            "causa": resultado["detalle"]["causa"],
            "oficial": False}


def ejecutar_run(
    worker: Any, repositorio: Any, *,
    version: str, particion: str, perfil_ejecucion_id: str,
    muestras: list[dict[str, Any]], candidatos: dict[str, Any],
    cargador_binarios: Any = None, herramienta_version: str = "1.0.0",
    commit: str | None = None,
    smoke_vigente: bool | None = None,
    autorizaciones_vigentes: bool | None = None,
    transferencias_cerradas: bool | None = None,
) -> dict[str, Any]:
    if not muestras:
        raise RuntimeError("dataset_benchmark_sin_muestras_autorizadas")
    # Oficialidad derivada del estado persistido, nunca asertada por el CLI.
    if autorizaciones_vigentes is None:
        autorizaciones_vigentes = all(
            worker.consultar_autorizacion_proveedor_ia_generada(nombre) is not None
            for nombre in candidatos
        )
    if smoke_vigente is None:
        smoke_vigente = all(
            worker.consultar_aceptacion_proveedor_ia_generada(
                nombre, nombre, revision_autorizada(nombre), PROMPT_VERSION_IA_GENERADA)
            for nombre in candidatos
        )
    if transferencias_cerradas is None:
        transferencias_cerradas = not worker.hay_transferencias_abiertas_ia_generada(version)
    metadata = muestras[0]
    dataset_hash = str(metadata.get("dataset_hash") or "")
    dataset_estado = {
        "estado": metadata.get("dataset_estado"),
        "activo": metadata.get("dataset_activo") is True,
    }
    reporte = ejecutar_benchmark_ia_generada(
        version, candidatos, muestras=muestras, particion=particion,
        cargador_binarios=cargador_binarios, dataset_estado=dataset_estado,
        dataset_hash=dataset_hash, hash_esperado=dataset_hash, origen_dato="real",
        smoke_vigente=smoke_vigente, autorizaciones_vigentes=autorizaciones_vigentes,
        transferencias_cerradas=transferencias_cerradas,
    )
    payload = reporte_a_evaluacion_corrida(
        reporte, perfil_ejecucion_id=perfil_ejecucion_id,
        herramienta_version=herramienta_version, commit=commit,
        semilla=metadata.get("semilla"),
    )
    evaluacion_id = repositorio.registrar_evaluacion_corrida(payload)
    bloque = payload["resultados"]["ia_generada_shadow"]
    return {"evaluacion_id": evaluacion_id, "oficialidad": bloque["oficialidad"],
            "estado": payload["estado"]}


def construir_parser(candidatos: tuple[str, ...]) -> argparse.ArgumentParser:
    """Parser con las `choices` del smoke derivadas del estado persistido.

    Recibe los candidatos ya resueltos (`candidatos_ia_generada_activos`): un
    candidato retirado no es una opción válida del smoke.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="comando", required=True)

    smoke = sub.add_parser("smoke")
    smoke.add_argument("--candidato", choices=candidatos, required=True)
    smoke.add_argument("--imagen", required=True)
    smoke.add_argument("--version", required=True)

    run = sub.add_parser("run")
    run.add_argument("--version", required=True)
    run.add_argument("--particion", choices=("test",), required=True)
    run.add_argument("--perfil-ejecucion-id", required=True)
    run.add_argument("--herramienta-version", default="1.0.0")
    run.add_argument("--commit", default=os.environ.get("GIT_COMMIT"))
    return parser


def main(argv: list[str] | None = None) -> int:
    from .adaptadores.persistencia.postgres import PostgresRepositorio
    from .adaptadores.postgres import PostgresWorker
    from .adaptadores.storage.supabase import SupabaseStorage

    worker = PostgresWorker(os.environ["QTPILLO_DATABASE_URL"])
    # `run` y `smoke` operan solo sobre candidatos vigentes: un modelo retirado
    # (`activo=false`) o un proveedor revocado queda fuera por ESTADO.
    candidatos_activos = candidatos_ia_generada_activos(worker)
    args = construir_parser(candidatos_activos).parse_args(argv)
    config = cargar_configuracion_remota(os.environ)
    if args.comando == "smoke":
        with open(args.imagen, "rb") as fh:
            imagen = fh.read()
        clave, hosts = _credencial_remota(config, args.candidato)
        salida = ejecutar_smoke(worker, candidato=args.candidato, imagen=imagen,
                                api_key=clave, version=args.version,
                                hosts_aprobados=hosts)
    else:
        repositorio = PostgresRepositorio(os.environ["QTPILLO_DATABASE_URL"])
        muestras = repositorio.preparar_benchmark_ia_generada(args.version, args.particion)
        storage = SupabaseStorage(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"])
        bucket = cargar_configuracion_dataset(os.environ).dataset_bucket
        candidatos = {}
        for nombre in candidatos_activos:
            clave, hosts = _credencial_remota(config, nombre)
            candidatos[nombre] = construir_adaptador(
                worker, nombre, clave, args.version, hosts_aprobados=hosts)
        salida = ejecutar_run(
            worker, repositorio, version=args.version, particion=args.particion,
            perfil_ejecucion_id=args.perfil_ejecucion_id, muestras=muestras,
            candidatos=candidatos,
            cargador_binarios=lambda m: storage.descargar_objeto(bucket, str(m["ruta_storage"])),
            herramienta_version=args.herramienta_version, commit=args.commit,
        )
    print(json.dumps(salida, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
