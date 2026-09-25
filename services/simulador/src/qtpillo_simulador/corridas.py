"""Subcomando `corridas`: pasos 1–9 del design-anexo §7.2.

tomar_analisis_simulado → perfil_por_id (+ catálogo) → ids de originales → mediciones
sintéticas → componer_corrida (PixelGuard puro, origen_dato simulado) → persistencia por
fases, cada una en su transacción precedida de latir_analisis_simulado →
completar_analisis_simulado. Un error en cualquier fase deja la corrida en
reintentar_analisis_simulado con un mensaje saneado y el bucle continúa.
"""

from __future__ import annotations

import json
import sys
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from typing import Any, Callable, Iterator

import httpx
from qtpillo_pixelguard.contratos import OutcomeCorrida
from qtpillo_pixelguard.pipeline import componer_corrida

from . import persistencia as sql
from .base import Conexion, conectar, mensaje_saneado
from .configuracion import Configuracion
from .derivadas import filas_derivadas, subir_todas
from .mediciones import ESCENARIOS, EscenarioInvalido, generar_mediciones
from .perfil import PerfilNoAdaptable, PerfilSimulador, catalogo_desde_filas, preparar_perfil

CODIGO_ERROR = "simulador_error"
CODIGO_INCOMPLETO = "simulador_incompleto"
ETAPA_REDACCION = "redaccion"
ETAPA_VLM = "clasificacion_vlm"


@dataclass(frozen=True)
class ResultadoCorrida:
    analisis_id: str
    reporte_id: str
    numero_expediente: str | None
    estado: str | None
    banda: str | None

    def json(self) -> str:
        return json.dumps(asdict(self), ensure_ascii=False)


def _avisar(mensaje: str) -> None:
    print(mensaje, file=sys.stderr)


@contextmanager
def _fase(base: Conexion, analisis_id: str) -> Iterator[None]:
    """Una transacción por fase, precedida del latido de la corrida."""
    try:
        sql.latir(base, analisis_id)
        yield
    except Exception:
        base.rollback()
        raise
    else:
        base.commit()


def cargar_perfil_de_base(base: Conexion, perfil_id: str) -> PerfilSimulador:
    fila = sql.leer_perfil(base, perfil_id)
    if fila is None:
        raise PerfilNoAdaptable(f"perfil_por_id no devolvió el perfil {perfil_id}")
    catalogo = catalogo_desde_filas(sql.leer_catalogo(base))
    return preparar_perfil(fila, catalogo)


def componer(perfil_sim: PerfilSimulador, analisis_id: str, evidencias: list[dict[str, Any]],
             *, escenario: str, semilla: int, intento: int = 1) -> dict[str, Any] | OutcomeCorrida:
    """Mediciones sintéticas + PixelGuard puro; devuelve el resultado canónico o un outcome incompleto."""
    ids = [e["id"] for e in evidencias]
    if not 1 <= len(ids) <= 3:
        raise ValueError(f"la corrida tiene {len(ids)} originales; PixelGuard admite 1..3")
    mediciones, valores, omitidas_por_etapa = generar_mediciones(
        perfil_sim, analisis_id, ids, escenario=escenario, semilla=semilla,
    )
    ejecutores = {
        etapa: (lambda e=etapa: {"metricas": {"simulado": True},
                                 "senales_omitidas": omitidas_por_etapa.get(e, [])})
        for etapa in perfil_sim.perfil.pipeline_etapas
    }
    return componer_corrida(
        perfil_sim.perfil, mediciones, ejecutores=ejecutores, origen_dato="simulado",
        valores_para_compuertas=valores, intento=max(1, min(int(intento or 1), 3)),
    )


def persistir(base: Conexion, trabajo: dict[str, Any], perfil_sim: PerfilSimulador,
              resultado: dict[str, Any], derivadas: list[dict[str, Any]] | None) -> None:
    """Fases en el orden de §9.2; `derivadas` son las filas ya subidas a Storage (o None)."""
    aid, rid = trabajo["analisis_id"], trabajo["reporte_id"]
    with _fase(base, aid):
        sql.insertar_etapas(base, aid, resultado["etapas"], perfil_sim)
    with _fase(base, aid):
        sql.insertar_contexto(base, rid)
    if derivadas:
        with _fase(base, aid):
            sql.insertar_derivadas(base, rid, derivadas)
    with _fase(base, aid):
        sql.insertar_senales(base, aid, resultado["evidencias"])
    with _fase(base, aid):
        sql.insertar_scores_evidencia(base, aid, resultado["evidencias"])
    with _fase(base, aid):
        sql.insertar_score(base, aid, rid, perfil_sim, resultado)
    modelo_vlm = perfil_sim.modelo_de_etapa(ETAPA_VLM)
    if modelo_vlm:
        with _fase(base, aid):
            sql.insertar_clasificacion_vlm(base, aid, rid, modelo_vlm)
    else:
        _avisar(f"aviso: el perfil {perfil_sim.perfil_id} no declara modelo para {ETAPA_VLM}; "
                "sin clasificación simulada")
    with _fase(base, aid):
        sql.fijar_pipeline_version(base, aid)


def _cerrar_con_error(base: Conexion, analisis_id: str, codigo: str, exc: BaseException) -> None:
    base.rollback()
    try:
        if codigo == CODIGO_INCOMPLETO:
            sql.marcar_incompleto(base, analisis_id, codigo, mensaje_saneado(exc))
        else:
            sql.reintentar(base, analisis_id, codigo, mensaje_saneado(exc))
        base.commit()
    except Exception as exc_cierre:  # noqa: BLE001 - se informa y se sigue
        base.rollback()
        _avisar(f"aviso: no se pudo cerrar la corrida {analisis_id}: {mensaje_saneado(exc_cierre)}")


def _estado(base: Conexion, analisis_id: str) -> str | None:
    """Lee el estado de la corrida y cierra la transacción de lectura."""
    estado = sql.leer_estado_analisis(base, analisis_id)
    base.rollback()
    return estado


def _numero_expediente(base: Conexion, reporte_id: str) -> str | None:
    """Número del expediente, que la base asigna al crear el reporte; se lee mientras la corrida está reservada."""
    reporte = sql.leer_reporte(base, reporte_id)
    return (reporte or {}).get("numero_expediente")


def _resultado_final(base: Conexion, trabajo: dict[str, Any], banda: str | None, numero: str | None) -> ResultadoCorrida:
    aid, rid = trabajo["analisis_id"], trabajo["reporte_id"]
    estado = sql.leer_estado_analisis(base, aid)
    reporte = sql.leer_reporte(base, rid)
    base.rollback()
    if reporte is None and numero is None:
        _avisar(f"aviso: la RLS del simulador no deja leer el reporte {rid}; numero_expediente null")
    return ResultadoCorrida(
        analisis_id=aid, reporte_id=rid,
        numero_expediente=(reporte or {}).get("numero_expediente") or numero, estado=estado, banda=banda,
    )


def procesar_una(base: Conexion, config: Configuracion, *, escenario: str, semilla: int,
                 derivadas: bool, dry_run: bool, cliente_http: httpx.Client | None) -> ResultadoCorrida | None:
    """Toma y procesa UNA corrida reservada; None si la cola del simulador está vacía."""
    trabajo = sql.tomar(base, config.simulador_id)
    if trabajo is None:
        base.rollback()
        return None
    aid, rid = trabajo["analisis_id"], trabajo["reporte_id"]
    if not dry_run:
        base.commit()
    numero = _numero_expediente(base, rid)
    try:
        perfil_sim = cargar_perfil_de_base(base, trabajo["perfil_ejecucion_id"])
        evidencias = sql.leer_evidencias_originales(base, rid)
        salida = componer(perfil_sim, aid, evidencias, escenario=escenario, semilla=semilla,
                          intento=trabajo.get("intento") or 1)
    except Exception as exc:  # noqa: BLE001 - la corrida se reintenta con el error saneado
        if dry_run:
            base.rollback()
            raise
        _cerrar_con_error(base, aid, CODIGO_ERROR, exc)
        return ResultadoCorrida(aid, rid, numero, _estado(base, aid), None)

    if isinstance(salida, OutcomeCorrida):
        error = salida.error.mensaje if salida.error else "corrida incompleta"
        if dry_run:
            base.rollback()
            return ResultadoCorrida(aid, rid, numero, "incompleto (dry-run)", None)
        base.rollback()
        try:
            sql.latir(base, aid)
            sql.marcar_incompleto(base, aid, CODIGO_INCOMPLETO, mensaje_saneado(RuntimeError(error)))
            base.commit()
        except Exception as exc:  # noqa: BLE001
            _cerrar_con_error(base, aid, CODIGO_ERROR, exc)
        return ResultadoCorrida(aid, rid, numero, _estado(base, aid), None)

    resultado = salida
    if dry_run:
        base.rollback()
        return ResultadoCorrida(aid, rid, numero, "dry-run", resultado["decision_umbral"])
    base.rollback()

    try:
        filas = None
        if derivadas:
            config.exigir("service_role_key", "supabase_url")
            config.validar_hosts(supabase=True)
            modelo_redaccion = perfil_sim.modelo_de_etapa(ETAPA_REDACCION)
            if modelo_redaccion is None:
                raise PerfilNoAdaptable(f"el perfil no declara modelo para {ETAPA_REDACCION}; sin él no hay derivadas")
            propio = cliente_http is None
            cliente = cliente_http or httpx.Client(timeout=httpx.Timeout(30.0))
            try:
                subir_todas(cliente, config.supabase_url or "", config.service_role_key or "", evidencias)
            finally:
                if propio:
                    cliente.close()
            filas = filas_derivadas(evidencias, modelo_redaccion)
        persistir(base, trabajo, perfil_sim, resultado, filas)
        sql.completar(base, aid)
        base.commit()
    except Exception as exc:  # noqa: BLE001 - error de trigger o de Storage: reintento
        _cerrar_con_error(base, aid, CODIGO_ERROR, exc)
        _avisar(f"aviso: corrida {aid} reintentada ({CODIGO_ERROR}): {mensaje_saneado(exc, 300)}")
        return ResultadoCorrida(aid, rid, numero, _estado(base, aid), resultado["decision_umbral"])
    return _resultado_final(base, trabajo, resultado["decision_umbral"], numero)


def ejecutar(
    config: Configuracion,
    *,
    max_corridas: int,
    escenario: str,
    semilla: int,
    derivadas: bool,
    dry_run: bool,
    base: Conexion | None = None,
    cliente_http: httpx.Client | None = None,
    salida: Callable[[str], None] = print,
) -> int:
    if escenario not in ESCENARIOS:
        raise EscenarioInvalido(f"escenario {escenario!r}: se espera uno de {ESCENARIOS}")
    if max_corridas < 1:
        raise ValueError("--max-corridas debe ser >= 1")
    if derivadas:
        config.exigir("service_role_key", "supabase_url")
        config.validar_hosts(supabase=True)
    propia = base is None
    base = base or conectar(config)
    try:
        for _ in range(max_corridas):
            resultado = procesar_una(base, config, escenario=escenario, semilla=semilla,
                                     derivadas=derivadas, dry_run=dry_run, cliente_http=cliente_http)
            if resultado is None:
                break
            salida(resultado.json())
    finally:
        if propia:
            base.close()
    return 0


__all__ = [
    "CODIGO_ERROR", "CODIGO_INCOMPLETO", "ResultadoCorrida", "cargar_perfil_de_base", "componer",
    "persistir", "procesar_una", "ejecutar",
]
