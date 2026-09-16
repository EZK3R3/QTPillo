"""Las siete rutas de `/v1` (§3 del anexo) y el manejador global de errores `problema.v1`.

| ruta | identidad | caso de uso |
|---|---|---|
| `GET /v1/salud` | pública | — |
| `POST /v1/reportes/{reporte_id}/originales` | JWT | `recibir_original` |
| `POST /v1/reportes` | JWT + `Qtpillo-Recibos` | `ingerir_reporte` |
| `GET /v1/evidencias/{evidencia_id}/url` | JWT | `url_evidencia` |
| `POST /v1/reportes/{reporte_id}/decisiones` | JWT validador | `registrar_decision` |
| `GET /v1/verificar/{numero_expediente}` | pública | `verificar_expediente` |
| `GET /v1/integracion/expedientes/{numero_expediente}/integridad` | api key | `verificar_integridad_integracion` |
"""

from __future__ import annotations

from fastapi import APIRouter

from qtpillo_api.rutas import evidencias, integracion, reportes, salud, verificacion

PREFIJO = "/v1"


def enrutador() -> APIRouter:
    raiz = APIRouter(prefix=PREFIJO)
    for modulo in (salud, reportes, evidencias, verificacion, integracion):
        raiz.include_router(modulo.router)
    return raiz


__all__ = ["PREFIJO", "enrutador"]
