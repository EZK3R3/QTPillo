"""Subcomando `reservar`: sesión JWT de administración + `rpc/reservar_analisis_simulacion`.

Nunca usa `service_role` ni la base directa: toda la reserva pasa por GoTrue y PostgREST
con la sesión de la persona administradora, exactamente como lo hará el backoffice.
Supuestos [No verificado] aislados en funciones pequeñas: forma del password grant de
GoTrue (`iniciar_sesion_administrador`) y embebido `reportes!inner` de PostgREST
(`listar_pendientes_por_autor`).
"""

from __future__ import annotations

import json
from typing import Any, Callable

import httpx

from .configuracion import Configuracion

RPC_RESERVAR = "/rest/v1/rpc/reservar_analisis_simulacion"
MOTIVOS_ESPERADOS = ("analisis_no_reservable", "analisis_inexistente",
                     "reservar_analisis_simulacion_no_autorizado")


class ReservaFallida(RuntimeError):
    """Fallo no recuperable de la reserva (sesión, red); el mensaje nunca lleva credenciales."""


def _cabeceras(anon_key: str, token: str | None = None) -> dict[str, str]:
    cabeceras = {"apikey": anon_key, "Content-Type": "application/json", "Accept": "application/json"}
    if token:
        cabeceras["Authorization"] = f"Bearer {token}"
    return cabeceras


def iniciar_sesion_administrador(cliente: httpx.Client, config: Configuracion) -> str:
    """[No verificado] Password grant de GoTrue: `POST /auth/v1/token?grant_type=password`.

    Cuerpo `{email, password}` con `apikey` anon; respuesta `{access_token, ...}`. El correo
    y la contraseña vienen del entorno y no se ecoan en ningún error.
    """
    respuesta = cliente.post(
        f"{config.supabase_url}/auth/v1/token",
        params={"grant_type": "password"},
        headers=_cabeceras(config.anon_key or ""),
        json={"email": config.admin_email, "password": config.admin_password},
    )
    if respuesta.status_code != 200:
        raise ReservaFallida(f"GoTrue rechazó la sesión de administración (HTTP {respuesta.status_code})")
    try:
        token = respuesta.json().get("access_token")
    except ValueError as exc:
        raise ReservaFallida("GoTrue devolvió una respuesta no JSON") from exc
    if not token:
        raise ReservaFallida("GoTrue no devolvió access_token")
    return str(token)


def listar_pendientes_por_autor(
    cliente: httpx.Client, config: Configuracion, token: str, autor_id: str, limite: int
) -> list[dict[str, Any]]:
    """[I] Corridas pendientes del worker de los reportes de un autor, por antigüedad."""
    respuesta = cliente.get(
        f"{config.supabase_url}/rest/v1/analisis",
        params={
            "select": "id,reporte_id,creado_en,reportes!inner(autor_id)",
            "estado": "eq.pendiente",
            "consumidor": "eq.worker",
            "reportes.autor_id": f"eq.{autor_id}",
            "order": "creado_en.asc",
            "limit": str(limite),
        },
        headers=_cabeceras(config.anon_key or "", token),
    )
    if respuesta.status_code != 200:
        raise ReservaFallida(f"PostgREST rechazó la consulta de candidatos (HTTP {respuesta.status_code})")
    return [{"analisis_id": str(f["id"]), "reporte_id": str(f.get("reporte_id"))} for f in respuesta.json()]


def describir_analisis(
    cliente: httpx.Client, config: Configuracion, token: str, analisis_ids: list[str]
) -> list[dict[str, Any]]:
    """Completa `reporte_id` de las corridas indicadas por id; las no visibles quedan sin reporte."""
    conocidos: dict[str, str | None] = {}
    if analisis_ids:
        respuesta = cliente.get(
            f"{config.supabase_url}/rest/v1/analisis",
            params={"select": "id,reporte_id", "id": "in.(" + ",".join(analisis_ids) + ")"},
            headers=_cabeceras(config.anon_key or "", token),
        )
        if respuesta.status_code == 200:
            for f in respuesta.json():
                conocidos[str(f["id"])] = str(f.get("reporte_id")) if f.get("reporte_id") else None
    return [{"analisis_id": a, "reporte_id": conocidos.get(a)} for a in analisis_ids]


def _motivo_de_error(respuesta: httpx.Response) -> str:
    """Prefijo `^[a-z_]+:` del mensaje de PostgREST; nunca el mensaje completo."""
    try:
        mensaje = str(respuesta.json().get("message") or "")
    except ValueError:
        mensaje = ""
    prefijo = mensaje.split(":", 1)[0].strip()
    if prefijo in MOTIVOS_ESPERADOS:
        return prefijo
    return f"http_{respuesta.status_code}"


def reservar_una(cliente: httpx.Client, config: Configuracion, token: str, analisis_id: str) -> tuple[bool, str | None]:
    respuesta = cliente.post(
        f"{config.supabase_url}{RPC_RESERVAR}",
        headers=_cabeceras(config.anon_key or "", token),
        json={"p_analisis_id": analisis_id},
    )
    if 200 <= respuesta.status_code < 300:
        return True, None
    return False, _motivo_de_error(respuesta)


def ejecutar(
    config: Configuracion,
    *,
    analisis_ids: list[str],
    autor_id: str | None,
    max_corridas: int,
    dry_run: bool,
    cliente: httpx.Client | None = None,
    salida: Callable[[str], None] = print,
) -> int:
    """Reserva hasta `max_corridas`; una línea JSON por candidato. Devuelve el código de salida."""
    if not analisis_ids and not autor_id:
        raise ValueError("reservar exige --analisis-id o --autor-id")
    if max_corridas < 1:
        raise ValueError("--max-corridas debe ser >= 1")
    config.exigir("supabase_url", "anon_key", "admin_email", "admin_password")
    config.validar_hosts(supabase=True)

    propio = cliente is None
    cliente = cliente or httpx.Client(timeout=httpx.Timeout(20.0))
    try:
        token = iniciar_sesion_administrador(cliente, config)
        if analisis_ids:
            candidatos = describir_analisis(cliente, config, token, list(dict.fromkeys(analisis_ids)))
        else:
            candidatos = listar_pendientes_por_autor(cliente, config, token, autor_id or "", max_corridas)
        for candidato in candidatos[:max_corridas]:
            registro: dict[str, Any] = {"analisis_id": candidato["analisis_id"],
                                        "reporte_id": candidato.get("reporte_id"), "reservado": False}
            if dry_run:
                registro["dry_run"] = True
            else:
                reservado, motivo = reservar_una(cliente, config, token, candidato["analisis_id"])
                registro["reservado"] = reservado
                if motivo:
                    registro["motivo"] = motivo
            salida(json.dumps(registro, ensure_ascii=False))
    finally:
        if propio:
            cliente.close()
    return 0


__all__ = [
    "RPC_RESERVAR", "ReservaFallida", "iniciar_sesion_administrador", "listar_pendientes_por_autor",
    "describir_analisis", "reservar_una", "ejecutar",
]
