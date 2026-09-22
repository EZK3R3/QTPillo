"""Calendario OpenTimestamps por HTTP mínimo (puerto `CalendarioSellos`; DA-23, sin `opentimestamps-client`).

`POST <calendario>/digest` con los 32 bytes del hash, `Accept: application/vnd.opentimestamps.v1`, timeout 5 s
[No verificado: forma exacta de la respuesta del calendario]. La respuesta binaria se guarda como `prueba` pendiente;
el worker la confirma después. Se invoca fuera de cualquier transacción; con `OTS_CALENDARS` vacío no existe adaptador
y el dominio deja `sello.estado = no_solicitado`.
"""

from __future__ import annotations

from collections.abc import Sequence

import httpx

from qtpillo_dominio.modelos import ResultadoCalendario

TIMEOUT_SEGUNDOS = 5.0
TAMANO_MAXIMO_PRUEBA = 8192
ACEPTA = "application/vnd.opentimestamps.v1"


class CalendarioOts:
    def __init__(self, calendarios: Sequence[str], cliente: httpx.Client | None = None) -> None:
        self._calendarios = [c.rstrip("/") for c in calendarios if c]
        if not self._calendarios:
            raise ValueError("CalendarioOts exige al menos un calendario")
        self._cliente = cliente or httpx.Client(timeout=TIMEOUT_SEGUNDOS)

    def enviar(self, hash_hex: str) -> ResultadoCalendario:
        """Prueba del primer calendario que responda 200; si ninguno responde, `prueba=None` con el motivo."""
        digest = bytes.fromhex(hash_hex)
        detalle: dict[str, object] = {}
        for calendario in self._calendarios:
            detalle = {"calendario": calendario}
            try:
                respuesta = self._cliente.post(
                    f"{calendario}/digest",
                    content=digest,
                    headers={"Accept": ACEPTA, "Content-Type": "application/octet-stream"},
                    timeout=TIMEOUT_SEGUNDOS,
                )
            except httpx.HTTPError:
                detalle["error"] = "calendario_no_disponible"
                continue
            detalle["http_status"] = respuesta.status_code
            if respuesta.status_code != 200:
                detalle["error"] = "respuesta_no_ok"
                continue
            if not respuesta.content or len(respuesta.content) > TAMANO_MAXIMO_PRUEBA:
                detalle["error"] = "prueba_invalida"
                continue
            return ResultadoCalendario(prueba=respuesta.content, detalle=detalle)
        return ResultadoCalendario(prueba=None, detalle=detalle)


__all__ = ["ACEPTA", "CalendarioOts", "TAMANO_MAXIMO_PRUEBA", "TIMEOUT_SEGUNDOS"]
