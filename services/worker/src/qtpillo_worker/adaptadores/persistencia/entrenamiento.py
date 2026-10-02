"""Persistencia de la exportación del dataset (lote 144) como ``qtpillo_worker``: solo funciones autorizadas.

Cada método abre su conexión, ejecuta una función, confirma y cierra: ninguna transacción queda abierta mientras
el exportador habla con R2 o con Storage. Las funciones son SECURITY DEFINER y solo ``qtpillo_worker`` puede
ejecutarlas (42501 para el resto):

- ``public.abrir_exportacion_entrenamiento(p_bucket, p_prefijo, p_contrato, p_herramienta_version) → uuid``
- ``public.casos_entrenamiento_pendientes(p_limite) → table(reporte_id, nivel, materia, redactadas[,
  imagenes_sha256])`` (``redactadas`` = ``[{evidencia_id, orden, ruta[, sha256]}]``, solo en el nivel completo)
- ``public.registrar_casos_exportados(p_exportacion_id, p_casos jsonb)`` con
  ``[{reporte_id, nivel, huella_caso, fotos_exportadas}]``
- ``public.retiros_entrenamiento_pendientes() → table(reporte_id, tipo[, imagenes_sha256])``
- ``public.confirmar_retiros_entrenamiento(p_exportacion_id, p_retiros jsonb)`` con ``[{reporte_id, tipo}]``
- ``public.cerrar_exportacion_entrenamiento(p_exportacion_id, p_estado, p_resumen jsonb)``
- ``public.registrar_acceso_evidencia(p_evidencia_id, p_motivo)`` antes de descargar cada redactada (actor ``ia``)

Los errores salen como ``ErrorPersistenciaEntrenamiento`` con la función, la clase y el SQLSTATE; el mensaje del
diagnóstico pasa por ``sanear_log`` y nunca incluye los parámetros.
"""

from __future__ import annotations

import json
import logging
from collections.abc import Callable, Mapping, Sequence
from typing import Any

from ...errores import mensaje_diag

log = logging.getLogger(__name__)

MOTIVO_ACCESO = "entrenamiento"


class ErrorPersistenciaEntrenamiento(RuntimeError):
    def __init__(self, funcion: str, clase: str, sqlstate: str, mensaje: str) -> None:
        super().__init__(f"{funcion}: {clase} sqlstate={sqlstate or '-'} {mensaje}")
        self.funcion = funcion
        self.sqlstate = sqlstate


def _sqlstate(exc: BaseException) -> str:
    return str(getattr(exc, "sqlstate", None) or getattr(getattr(exc, "diag", None), "sqlstate", "") or "")


def _jsonb(valor: Any) -> str:
    return json.dumps(valor, ensure_ascii=False, separators=(",", ":"), default=str)


class RepositorioEntrenamiento:
    """Puerto ``PuertoRepositorio`` de ``exportacion_entrenamiento`` sobre psycopg v3 (conexión inyectable)."""

    def __init__(self, database_url: str, *, connect: Callable[..., Any] | None = None) -> None:
        self._database_url = database_url
        self._connect = connect

    def __repr__(self) -> str:
        return "RepositorioEntrenamiento(conexion=(definida))"

    def _factory(self) -> Callable[..., Any]:
        if self._connect is not None:
            return self._connect
        import psycopg

        return psycopg.connect

    def _llamar(self, funcion: str, sql: str, params: tuple[Any, ...]) -> list[dict[str, Any]]:
        try:
            with self._factory()(self._database_url) as conexion:
                with conexion.cursor() as cursor:
                    cursor.execute(sql, params)
                    filas = cursor.fetchall() if cursor.description else []
                    nombres = [d.name if hasattr(d, "name") else d[0] for d in (cursor.description or [])]
                conexion.commit()
        except Exception as exc:  # noqa: BLE001 - se traduce sin parámetros ni texto crudo
            sqlstate = _sqlstate(exc)
            mensaje = mensaje_diag(exc, 160)
            log.warning("entrenamiento_rpc_fallida funcion=%s clase=%s sqlstate=%s mensaje=%s",
                        funcion, type(exc).__name__, sqlstate or "-", mensaje)
            raise ErrorPersistenciaEntrenamiento(funcion, type(exc).__name__, sqlstate, mensaje) from None
        return [dict(fila) if hasattr(fila, "keys") else dict(zip(nombres, fila)) for fila in filas]

    @staticmethod
    def _escalar(filas: list[dict[str, Any]]) -> Any:
        return next(iter(filas[0].values())) if filas else None

    # ------------------------------------------------------------------
    def abrir_exportacion(self, *, bucket: str, prefijo: str, contrato: str, herramienta_version: str) -> str:
        filas = self._llamar(
            "abrir_exportacion_entrenamiento",
            "select public.abrir_exportacion_entrenamiento(p_bucket => %s, p_prefijo => %s, p_contrato => %s, "
            "p_herramienta_version => %s) as exportacion_id",
            (bucket, prefijo, contrato, herramienta_version))
        exportacion_id = self._escalar(filas)
        if not exportacion_id:
            raise ErrorPersistenciaEntrenamiento("abrir_exportacion_entrenamiento", "SinResultado", "", "-")
        return str(exportacion_id)

    def casos_pendientes(self, limite: int) -> list[dict[str, Any]]:
        return self._llamar("casos_entrenamiento_pendientes",
                            "select * from public.casos_entrenamiento_pendientes(p_limite => %s)", (int(limite),))

    def registrar_casos(self, exportacion_id: str, casos: Sequence[Mapping[str, Any]]) -> None:
        self._llamar("registrar_casos_exportados",
                     "select public.registrar_casos_exportados(p_exportacion_id => %s, p_casos => %s::jsonb)",
                     (exportacion_id, _jsonb(list(casos))))

    def retiros_pendientes(self) -> list[dict[str, Any]]:
        return self._llamar("retiros_entrenamiento_pendientes",
                            "select * from public.retiros_entrenamiento_pendientes()", ())

    def confirmar_retiros(self, exportacion_id: str, retiros: Sequence[Mapping[str, Any]]) -> None:
        self._llamar("confirmar_retiros_entrenamiento",
                     "select public.confirmar_retiros_entrenamiento(p_exportacion_id => %s, p_retiros => %s::jsonb)",
                     (exportacion_id, _jsonb(list(retiros))))

    def cerrar_exportacion(self, exportacion_id: str, *, estado: str, resumen: Mapping[str, Any]) -> None:
        self._llamar("cerrar_exportacion_entrenamiento",
                     "select public.cerrar_exportacion_entrenamiento(p_exportacion_id => %s, p_estado => %s, "
                     "p_resumen => %s::jsonb)",
                     (exportacion_id, estado, _jsonb(dict(resumen))))

    def registrar_acceso(self, evidencia_id: str) -> dict[str, Any] | None:
        filas = self._llamar("registrar_acceso_evidencia",
                             "select * from public.registrar_acceso_evidencia(%s, %s)", (evidencia_id, MOTIVO_ACCESO))
        return filas[0] if filas else None
