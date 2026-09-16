"""Mediciones sintéticas deterministas para PixelGuard.

Una medición `evaluada` por señal del perfil y por evidencia, en la zona buena
(`aceptar`), intermedia (`revisar`) o mala sin veto (`descartar`). Las zonas se definen
como fracciones de las bandas del perfil (`umbral_bajo`, `umbral_alto`) y los valores se
obtienen invirtiendo la normalización declarada en el perfil (rampa o escalón): ningún
umbral, peso ni banda vive aquí. Determinismo: SHA-256 de
`semilla:analisis_id:evidencia_id:clave` siembra el generador de cada medición.
"""

from __future__ import annotations

import hashlib
import random
from typing import Any

from qtpillo_pixelguard.pipeline import evaluar_compuerta

from .perfil import PerfilSimulador

ESCENARIOS = ("aceptar", "revisar", "descartar")
CONFIANZA_SIMULADA = 0.90
MOTIVO_COMPUERTA_CERRADA = "sin_sospecha_previa"
MOTIVO_SIN_MODELO = "desactivada_por_configuracion"


class EscenarioInvalido(ValueError):
    pass


def _generador(semilla: int, *partes: str) -> random.Random:
    huella = hashlib.sha256(":".join([str(semilla), *partes]).encode("utf-8")).digest()
    return random.Random(int.from_bytes(huella[:8], "big"))


def zona_puntaje(escenario: str, umbral_bajo: float, umbral_alto: float) -> tuple[float, float]:
    """Rango de puntaje objetivo (0..100) de cada escenario, relativo a las bandas del perfil."""
    if escenario not in ESCENARIOS:
        raise EscenarioInvalido(f"escenario {escenario!r}: se espera uno de {ESCENARIOS}")
    ancho = umbral_alto - umbral_bajo
    if escenario == "descartar":
        return (0.10 * umbral_bajo, 0.75 * umbral_bajo)
    if escenario == "revisar":
        return (umbral_bajo + 0.15 * ancho, umbral_alto - 0.15 * ancho)
    return (umbral_alto + 0.50 * (100.0 - umbral_alto), 100.0)


def _veto_dispara(valor_num: float, veto: dict[str, Any] | None) -> bool:
    if not veto:
        return False
    umbral = float(veto["valor"])
    operador = veto.get("operador")
    return (valor_num >= umbral) if operador == "gte" else (valor_num <= umbral) if operador == "lte" else False


def _valor_rampa(puntaje: float, params: dict[str, Any], veto: dict[str, Any] | None) -> float:
    """Invierte p = 100·(v_malo − v)/(v_malo − v_bueno) y aparta el valor de la zona de veto."""
    bueno, malo = float(params["v_bueno"]), float(params["v_malo"])
    valor = malo - (puntaje / 100.0) * (malo - bueno)
    if veto and _veto_dispara(valor, veto):
        umbral = float(veto["valor"])
        margen = abs(malo - bueno) * 0.05
        valor = umbral - margen if veto.get("operador") == "gte" else umbral + margen
    return round(valor, 4)


def _valor_escalon(objetivo: float, params: dict[str, Any], veto: dict[str, Any] | None) -> bool:
    """Elige True/False (nunca null: una booleana evaluada exige valor_bool) sin disparar veto."""
    candidatos = {True: float(params["p_verdadero"]), False: float(params["p_falso"])}
    admisibles = {b: p for b, p in candidatos.items() if not _veto_dispara(1.0 if b else 0.0, veto)}
    if not admisibles:
        admisibles = candidatos
    return min(admisibles, key=lambda b: (abs(admisibles[b] - objetivo), not b))


def _medicion_base(clave: str, familia: str, escenario: str) -> dict[str, Any]:
    return {
        "clave": clave, "familia": familia, "estado": "evaluada", "motivo_omision": None,
        "valor": None, "valor_bool": None, "confianza": CONFIANZA_SIMULADA, "modelo_id": None,
        "explicacion": f"Medición simulada de {clave} (escenario {escenario})",
        "detalle": {"origen_dato": "simulado", "nota": "medición sintética del simulador"},
    }


def _omitida(medicion: dict[str, Any], motivo: str) -> dict[str, Any]:
    return {**medicion, "estado": "omitida", "motivo_omision": motivo, "valor": None,
            "valor_bool": None, "confianza": None, "modelo_id": None,
            "explicacion": f"{medicion['clave']} omitida: {motivo}"}


def generar_mediciones(
    perfil_sim: PerfilSimulador,
    analisis_id: str,
    evidencias: list[str],
    *,
    escenario: str,
    semilla: int,
) -> tuple[dict[str, list[dict[str, Any]]], dict[str, float], dict[str, list[str]]]:
    """Mediciones por evidencia, valores para compuertas y señales omitidas por etapa.

    Las señales de ámbito `reporte` se miden una vez y se replican en cada evidencia.
    Una etapa cuya compuerta del perfil queda cerrada deja sus señales `omitida` con
    `sin_sospecha_previa`; una señal que exige modelo sin modelo en el perfil queda
    `omitida` con `desactivada_por_configuracion`.
    """
    perfil = perfil_sim.perfil
    bajo, alto = zona_puntaje(escenario, perfil.umbral_bajo, perfil.umbral_alto)
    objetivo = (bajo + alto) / 2.0
    catalogo = perfil_sim.catalogo

    mediciones: dict[str, list[dict[str, Any]]] = {eid: [] for eid in evidencias}
    valores_reporte: dict[str, dict[str, Any]] = {}
    for eid in evidencias:
        for clave in sorted(perfil.umbrales):
            cfg = perfil.umbrales[clave]
            senal = catalogo[clave]
            semilla_partes = (analisis_id, "reporte" if senal.ambito == "reporte" else eid, clave)
            if senal.ambito == "reporte" and clave in valores_reporte:
                mediciones[eid].append(dict(valores_reporte[clave]))
                continue
            gen = _generador(semilla, *semilla_partes)
            med = _medicion_base(clave, cfg["familia"], escenario)
            modo = cfg.get("normalizacion")
            veto = cfg.get("veto")
            # El tipo del valor lo fija la normalización del perfil (es lo que PixelGuard
            # normaliza); si discrepa del catálogo, el trigger senales_antifraude_coherente
            # lo rechazará al persistir, que es donde esa incoherencia debe aflorar.
            if modo == "rampa":
                med["valor"] = _valor_rampa(gen.uniform(bajo, alto), cfg["params"], veto)
            elif modo == "escalon":
                med["valor_bool"] = _valor_escalon(objetivo, cfg["params"], veto)
            elif senal.tipo_valor == "booleano":  # identidad: puntaje 100 fijo
                med["valor_bool"] = True
            else:
                med["valor"] = round(gen.uniform(0.0, 1.0), 4)
            if senal.requiere_modelo:
                modelo = perfil_sim.modelo_por_senal.get(clave)
                if modelo is None:
                    med = _omitida(med, MOTIVO_SIN_MODELO)
                else:
                    med["modelo_id"] = modelo
            if senal.ambito == "reporte":
                valores_reporte[clave] = med
            mediciones[eid].append(med)

    valores_compuertas: dict[str, float] = {}
    for meds in mediciones.values():
        for med in meds:
            if med["estado"] == "evaluada" and med["valor"] is not None:
                valores_compuertas[med["clave"]] = max(valores_compuertas.get(med["clave"], float("-inf")),
                                                       float(med["valor"]))

    omitidas_por_etapa: dict[str, list[str]] = {}
    for etapa, condicion in (perfil.compuertas or {}).items():
        if condicion is None or evaluar_compuerta(condicion, valores_compuertas):
            continue
        claves_etapa = sorted(c for c in perfil.umbrales if catalogo[c].etapa == etapa)
        omitidas_por_etapa[etapa] = claves_etapa
        for meds in mediciones.values():
            for indice, med in enumerate(meds):
                if med["clave"] in claves_etapa and med["estado"] == "evaluada":
                    meds[indice] = _omitida(med, MOTIVO_COMPUERTA_CERRADA)
    return mediciones, valores_compuertas, omitidas_por_etapa


__all__ = [
    "ESCENARIOS", "CONFIANZA_SIMULADA", "EscenarioInvalido", "zona_puntaje", "generar_mediciones",
]
