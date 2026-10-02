"""Ficha integrada del vehículo objetivo para el personal (DA-96): RUNT (vehículo, propietario, licencia) y SIMIT.

Orden fijo de `consultar_ficha_integrada`:

1. Sesión anónima o rol de `perfiles` fuera de validación y administración → `no_autorizado` (403), sin leer el
   expediente. La RLS sola no basta: el autor también lee el vehículo de su propio reporte.
2. `LectorFicha.expediente_ficha()` con el JWT: `None` → `reporte_no_encontrado` (404).
3. La placa sale del vehículo objetivo del expediente, nunca de un parámetro. Sin fila objetivo, ilegible o fuera
   del patrón → `estado = sin_placa`, sin consultar ninguna fuente.
4. `ProveedorRegistros.consultar(placa, contexto)`; si el proveedor falla entero, las cuatro fuentes quedan
   `no_disponible` y sus secciones en null.
5. Fallo cerrado por sección: cada sección se valida contra `ficha_integrada.v1` por separado; la que no cumple se
   descarta (null) y su fuente pasa a `no_disponible`. El documento completo se valida al final
   (`respuesta_invalida` si aun así no cumple).
6. Una fila de `auditoria_log` (`consultar_ficha_integrada`) por desenlace: `detalle` con el proveedor, el estado y
   el resultado de cada fuente; nunca la placa ni un dato de la ficha. Nada de la ficha se guarda.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Mapping
from datetime import UTC, date, datetime, timedelta, timezone
from uuid import UUID

from pydantic import ValidationError

from qtpillo_dominio.casos_uso.comun import auditar_sin_fallar, milisegundos
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario
from qtpillo_dominio.modelos import (
    ContextoRegistros,
    ExpedienteFicha,
    FichaIntegradaV1,
    FichaRegistros,
    RegistroAuditoria,
    SeccionRegistro,
    VehiculoObjetivo,
    a_iso8601,
)
from qtpillo_dominio.puertos import Auditor, LectorFicha, ProveedorRegistros, Reloj

_log = logging.getLogger("qtpillo_dominio.ficha_integrada")

ACCION_FICHA = "consultar_ficha_integrada"
OBJETO_FICHA = "reporte"
ESQUEMA_FICHA = "ficha_integrada.v1"
ROLES_PERSONAL = frozenset({"validador", "administrador"})
#: Fuente → sección de `ficha_integrada.v1`, en el orden en que se publican.
SISTEMAS: tuple[tuple[str, str], ...] = (
    ("runt_vehiculos", "vehiculo"),
    ("runt_personas", "propietario"),
    ("runt_licencias", "licencia"),
    ("simit", "simit"),
)
PATRON_PLACA = re.compile(r"^[A-Z]{3}[0-9]{2}[0-9A-Z]$")
#: Colombia no tiene horario de verano: UTC-5 fijo da «hoy» en Bogotá sin base de zonas horarias.
ZONA_BOGOTA = timezone(timedelta(hours=-5), "America/Bogota")
NO_DISPONIBLE = SeccionRegistro("no_disponible")


def placa_consultable(vehiculo: VehiculoObjetivo | None) -> str | None:
    """Placa del vehículo objetivo si es legible y cumple `^[A-Z]{3}[0-9]{2}[0-9A-Z]$`; si no, `None`."""
    if vehiculo is None or not vehiculo.placa_legible or not isinstance(vehiculo.placa, str):
        return None
    placa = vehiculo.placa.strip().upper()
    return placa if PATRON_PLACA.fullmatch(placa) else None


def fecha_bogota(instante: datetime) -> date:
    return instante.astimezone(ZONA_BOGOTA).date()


def contexto_registros(expediente: ExpedienteFicha, fecha_referencia: date) -> ContextoRegistros:
    """Lo observado y lo persistido del vehículo objetivo, la ciudad del reporte y la fecha de referencia."""
    vehiculo = expediente.vehiculo or VehiculoObjetivo(placa=None)
    return ContextoRegistros(
        fecha_referencia=fecha_referencia,
        tipo_vehiculo=vehiculo.tipo_vehiculo or expediente.tipo_vehiculo_declarado,
        color_registral=vehiculo.color,
        marca_registral=vehiculo.marca,
        runt_snapshot=vehiculo.runt_snapshot,
        color_observado=vehiculo.color_observado,
        color_observado_confianza=vehiculo.color_observado_confianza,
        marca_observada=vehiculo.marca_observada,
        marca_observada_confianza=vehiculo.marca_observada_confianza,
        clase_observada=vehiculo.clase_observada,
        clase_observada_confianza=vehiculo.clase_observada_confianza,
        ciudad_codigo=expediente.ciudad_codigo,
        ciudad_nombre=expediente.ciudad_nombre,
    )


def _documento(
    reporte_id: UUID, *, consultado_en: str, simulado: bool, placa: str | None, estados: Mapping[str, str],
    secciones: Mapping[str, object],
) -> dict[str, object]:
    modo = "simulado" if simulado else "real"
    return {
        "schema_version": ESQUEMA_FICHA,
        "reporte_id": str(reporte_id),
        "estado": "consultada" if placa is not None else "sin_placa",
        "simulado": simulado,
        "consultado_en": consultado_en,
        "placa": placa,
        "fuentes": [
            {"sistema": sistema, "modo": modo, "estado": estados[sistema]} for sistema, _ in SISTEMAS if sistema in estados
        ],
        **{seccion: secciones.get(seccion) for _, seccion in SISTEMAS},
    }


def _cumple(documento: Mapping[str, object]) -> bool:
    try:
        FichaIntegradaV1.model_validate(documento)
    except (ValidationError, ValueError):
        return False
    return True


def armar_ficha(
    reporte_id: UUID, *, consultado_en: str, simulado: bool, placa: str | None, registros: FichaRegistros | None
) -> FichaIntegradaV1:
    """Compone `ficha_integrada.v1`. Sin placa: `sin_placa`, sin fuentes. Con placa: una fuente por sistema; la sección
    que no cumple el contrato se descarta y su fuente queda `no_disponible`. Lanza `respuesta_invalida` si el
    documento final no cumple."""
    if placa is None:
        documento = _documento(reporte_id, consultado_en=consultado_en, simulado=simulado, placa=None, estados={}, secciones={})
    else:
        respuesta = registros or FichaRegistros(NO_DISPONIBLE, NO_DISPONIBLE, NO_DISPONIBLE, NO_DISPONIBLE)
        estados: dict[str, str] = {}
        candidatas: dict[str, object] = {}
        for sistema, seccion in SISTEMAS:
            parte = getattr(respuesta, seccion, None)
            if not isinstance(parte, SeccionRegistro):
                parte = NO_DISPONIBLE
            if parte.estado == "ok" and isinstance(parte.datos, Mapping):
                estados[sistema] = "ok"
                candidatas[seccion] = dict(parte.datos)
            else:
                estados[sistema] = "no_disponible" if parte.estado == "ok" else parte.estado
        base = _documento(reporte_id, consultado_en=consultado_en, simulado=simulado, placa=placa, estados=estados, secciones={})
        validas: dict[str, object] = {}
        for sistema, seccion in SISTEMAS:
            if seccion not in candidatas:
                continue
            if _cumple({**base, seccion: candidatas[seccion]}):
                validas[seccion] = candidatas[seccion]
            else:
                estados[sistema] = "no_disponible"
                _log.warning("seccion de la ficha fuera de contrato descartada fuente=%s", sistema)
        documento = _documento(
            reporte_id, consultado_en=consultado_en, simulado=simulado, placa=placa, estados=estados, secciones=validas
        )
    try:
        return FichaIntegradaV1.model_validate(documento)
    except (ValidationError, ValueError) as exc:
        raise ErrorDominio("respuesta_invalida", "dependencia") from exc


def _resumen_fuentes(ficha: FichaIntegradaV1) -> dict[str, str]:
    return {fuente.sistema: fuente.estado for fuente in ficha.fuentes}


def consultar_ficha_integrada(
    usuario: Usuario,
    reporte_id: UUID,
    *,
    lector: LectorFicha,
    proveedor: ProveedorRegistros,
    reloj: Reloj,
    auditor: Auditor,
) -> FichaIntegradaV1:
    """Ficha integrada del vehículo objetivo del reporte, solo para validación y administración (ver el módulo)."""
    inicio = reloj.ahora()
    nombre_proveedor = str(getattr(proveedor, "nombre", "desconocido"))[:40] or "desconocido"

    def auditar(resultado: str, detalle: Mapping[str, object], *, con_reporte: bool = False) -> None:
        auditar_sin_fallar(
            auditor,
            RegistroAuditoria(
                accion=ACCION_FICHA,
                actor_tipo="sistema",
                resultado=resultado,
                actor_id=usuario.uid,
                detalle={"proveedor": nombre_proveedor, **detalle},
                duracion_ms=milisegundos(inicio, reloj.ahora()),
                reporte_id=reporte_id if con_reporte else None,
                objeto_tipo=OBJETO_FICHA,
                objeto_id=reporte_id,
            ),
        )

    if usuario.anonimo or lector.rol_perfil(usuario) not in ROLES_PERSONAL:
        auditar("no_autorizado", {})
        raise ErrorDominio("no_autorizado", "prohibido")

    expediente = lector.expediente_ficha(usuario, reporte_id)
    if expediente is None:
        auditar("reporte_no_encontrado", {})
        raise ErrorDominio("reporte_no_encontrado", "no_encontrado")

    simulado = bool(getattr(proveedor, "simulado", False))
    ahora = reloj.ahora()
    consultado_en = a_iso8601(ahora.astimezone(UTC).replace(microsecond=0))
    placa = placa_consultable(expediente.vehiculo)
    registros: FichaRegistros | None = None
    if placa is not None:
        try:
            registros = proveedor.consultar(placa, contexto_registros(expediente, fecha_bogota(ahora)))
        except Exception as exc:  # noqa: BLE001 — una fuente caída nunca tumba el expediente
            _log.warning("proveedor de registros no disponible proveedor=%s error=%s", nombre_proveedor, type(exc).__name__)
            registros = None
    try:
        ficha = armar_ficha(reporte_id, consultado_en=consultado_en, simulado=simulado, placa=placa, registros=registros)
    except ErrorDominio as exc:
        auditar(exc.code, {"estado": "consultada" if placa else "sin_placa"}, con_reporte=True)
        raise
    auditar("ok", {"estado": ficha.estado, "fuentes": _resumen_fuentes(ficha)}, con_reporte=True)
    return ficha


__all__ = [
    "ACCION_FICHA",
    "ESQUEMA_FICHA",
    "OBJETO_FICHA",
    "PATRON_PLACA",
    "ROLES_PERSONAL",
    "SISTEMAS",
    "ZONA_BOGOTA",
    "armar_ficha",
    "consultar_ficha_integrada",
    "contexto_registros",
    "fecha_bogota",
    "placa_consultable",
]
