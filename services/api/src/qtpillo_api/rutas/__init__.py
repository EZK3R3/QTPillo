"""Las diecisiete rutas de `/v1` y el manejador global de errores `problema.v1`.

| ruta | identidad | caso de uso |
|---|---|---|
| `GET /v1/salud` | pública | — |
| `POST /v1/reportes/{reporte_id}/originales` | JWT | `recibir_original` |
| `POST /v1/reportes` | JWT + `Qtpillo-Recibos` | `ingerir_reporte` |
| `GET /v1/evidencias/{evidencia_id}/url` | JWT | `url_evidencia` |
| `POST /v1/reportes/{reporte_id}/decisiones` | JWT validador | `registrar_decision` |
| `GET /v1/reportes/{reporte_id}/ficha-integrada` | JWT validador o administrador | `consultar_ficha_integrada` |
| `GET /v1/verificar/{numero_expediente}` | pública | `verificar_expediente` |
| `GET /v1/integracion/expedientes/{numero_expediente}` | api key | `consultar_expediente` |
| `GET /v1/integracion/reportes` | api key | `listar_reportes` |
| `POST /v1/integracion/expedientes/{numero_expediente}/decisiones` | api key + `Qtpillo-Validador` | `decidir_integracion` |
| `GET /v1/integracion/expedientes/{numero_expediente}/integridad` | api key | `verificar_integridad_integracion` |
| `GET /v1/integracion/estadisticas` | api key | `estadisticas` |
| `POST /v1/integracion/saliente/mock` | api key | destino simulado del aviso saliente |
| `GET /v1/integracion/avisos` | api key + `Qtpillo-Validador` | listado paginado de avisos salientes |
| `GET /v1/integracion/avisos/conteos` | api key + `Qtpillo-Validador` | conteos de avisos salientes |
| `POST /v1/asistente/respuestas` | pública; JWT opcional del personal | `preparar_turno` + `responder_asistente` |
| `GET /v1/voz` | pública | `MotorVoz` (estado) |
| `POST /v1/voz/audio` | pública; JWT opcional (identidad del límite) | `MotorVoz.sintetizar` |
"""

from __future__ import annotations

from fastapi import APIRouter

PREFIJO = "/v1"


def enrutador() -> APIRouter:
    """Router de `/v1`. Las rutas se importan aquí y no al cargar el paquete: así `qtpillo_api.rutas.errores` se puede
    importar desde `seguridad/` sin ciclo."""
    from qtpillo_api.rutas import (
        asistente, avisos, evidencias, ficha, integracion, reportes, salud, verificacion, videos, voz,
    )

    raiz = APIRouter(prefix=PREFIJO)
    for modulo in (salud, reportes, evidencias, ficha, verificacion, integracion, avisos, videos, asistente, voz):
        raiz.include_router(modulo.router)
    return raiz


__all__ = ["PREFIJO", "enrutador"]
