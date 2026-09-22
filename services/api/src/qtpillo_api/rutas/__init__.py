"""Las once rutas de `/v1` y el manejador global de errores `problema.v1`.

| ruta | identidad | caso de uso |
|---|---|---|
| `GET /v1/salud` | pública | — |
| `POST /v1/reportes/{reporte_id}/originales` | JWT | `recibir_original` |
| `POST /v1/reportes` | JWT + `Qtpillo-Recibos` | `ingerir_reporte` |
| `GET /v1/evidencias/{evidencia_id}/url` | JWT | `url_evidencia` |
| `POST /v1/reportes/{reporte_id}/decisiones` | JWT validador | `registrar_decision` |
| `GET /v1/verificar/{numero_expediente}` | pública | `verificar_expediente` |
| `GET /v1/integracion/expedientes/{numero_expediente}` | api key | `consultar_expediente` |
| `GET /v1/integracion/reportes` | api key | `listar_reportes` |
| `POST /v1/integracion/expedientes/{numero_expediente}/decisiones` | api key + `Qtpillo-Validador` | `decidir_integracion` |
| `GET /v1/integracion/expedientes/{numero_expediente}/integridad` | api key | `verificar_integridad_integracion` |
| `GET /v1/integracion/estadisticas` | api key | `estadisticas` |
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
