"""Informe Markdown de una corrida: pasos, códigos, latencias y filas de auditoría esperadas; nunca claves ni JWT.

Se escribe a partir de los `ResultadoPaso` (que ya no contienen secretos) y de metadatos no sensibles de la corrida
(orígenes del MCP y de la API, semilla, fecha). Una última comprobación rechaza el texto si contuviera algo con forma
de api key (`qtp_<64 hex>`) o de JWT (`eyJ…`).
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from qtpillo_sim_externo.escenarios import ResultadoPaso

PATRONES_SECRETOS = (re.compile(r"qtp_[0-9a-f]{64}"), re.compile(r"eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+"))


class InformeConSecretos(RuntimeError):
    """El informe contendría un secreto; no se escribe."""


def _celda(valor: Any) -> str:
    texto = "—" if valor is None or valor == "" else str(valor)
    return texto.replace("|", "\\|").replace("\n", " ")


def resumen(resultados: Sequence[ResultadoPaso]) -> dict[str, int]:
    conteo = {"pasos": len(resultados), "ok": 0, "fallo": 0, "omitido": 0, "planificado": 0}
    for resultado in resultados:
        conteo[resultado.estado] = conteo.get(resultado.estado, 0) + 1
    return conteo


def generar(resultados: Sequence[ResultadoPaso], metadatos: Mapping[str, Any]) -> str:
    conteo = resumen(resultados)
    lineas = [
        "# Informe del simulador externo (SSDD/Dei)",
        "",
        f"- Fecha: {metadatos.get('fecha', '—')}",
        f"- MCP: {metadatos.get('mcp_url') or '—'} · API: {metadatos.get('api_url') or '—'}",
        f"- Semilla: {metadatos.get('semilla', 'la de cada escenario')} · Modo: {metadatos.get('modo', 'real')}",
        (
            f"- Pasos: {conteo['pasos']} · ok {conteo['ok']} · fallo {conteo['fallo']} · omitido {conteo['omitido']}"
            + (f" · planificado {conteo['planificado']}" if conteo["planificado"] else "")
        ),
        "",
        (
            "Las filas de auditoría son las que el servidor debe haber escrito en `auditoria_log` (una por llamada); el "
            "simulador no lee la base. QTPillo no emite webhooks."
        ),
        "",
    ]
    escenario_actual = None
    for resultado in resultados:
        if (resultado.escenario, resultado.transporte) != escenario_actual:
            escenario_actual = (resultado.escenario, resultado.transporte)
            lineas += [
                "",
                f"## {resultado.escenario} · {resultado.transporte}",
                "",
                "| paso | petición | estado | código | esperado | ms | auditoría esperada | custodia | motivo |",
                "|---|---|---|---|---|---|---|---|---|",
            ]
        peticion = resultado.peticion_resumen.get("http") or f"tools/call {resultado.peticion_resumen.get('tool')}"
        auditoria = resultado.auditoria_esperada
        filas = f" ×{auditoria['filas']}" if auditoria.get("filas", 1) > 1 else ""
        codigo = resultado.codigo or ("ok" if resultado.estado == "ok" else None)
        if resultado.repeticiones:
            codigo = ", ".join(f"{k}={v}" for k, v in resultado.repeticiones.items())
        lineas.append(
            "| " + " | ".join(_celda(v) for v in (
                resultado.paso,
                peticion,
                resultado.estado,
                codigo,
                resultado.esperado,
                resultado.duracion_ms,
                f"{auditoria['accion']} → {auditoria['resultado']}{filas}",
                resultado.custodia_esperada,
                resultado.motivo,
            )) + " |"
        )
    texto = "\n".join(lineas) + "\n"
    if any(patron.search(texto) for patron in PATRONES_SECRETOS):
        raise InformeConSecretos("el informe contendría una api key o un JWT")
    return texto


def escribir(ruta: Path, resultados: Sequence[ResultadoPaso], metadatos: Mapping[str, Any]) -> None:
    ruta.write_text(generar(resultados, metadatos), encoding="utf-8", newline="\n")


__all__ = ["InformeConSecretos", "escribir", "generar", "resumen"]
