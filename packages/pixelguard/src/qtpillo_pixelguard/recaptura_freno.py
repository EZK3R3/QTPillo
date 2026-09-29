"""Freno de recaptura confirmada: confirmación por foto, tope de revisión y OR.

Módulo puro: no conoce base, red ni Storage. Traduce la señal shadow de
recaptura (`moire_fft`, familia `recaptura`) a tres decisiones:

- si la foto queda **confirmada** (conjunción triple: resultado válido +
  confianza mínima + al menos una categoría compatible);
- el **tope de revisión** derivado del perfil (`umbral_alto - 1`);
- la **revisión sugerida** combinada (divergencia OR alguna confirmada).

El indicador numérico del detector (`valor`/`valor_bool`) NUNCA se lee: no está
disponible en la observación vigente y no se fabrica. La confirmación tampoco
mira corridas simuladas.
"""

from __future__ import annotations

from typing import Any

#: Único knob de confirmación (desarrollo = producción = 0.90 por CA). Sin perfil
#: ni variable de entorno: si una etapa futura pide valores por entorno, se abre
#: el contrato cerrado del pipeline entonces.
CONFIANZA_MINIMA_RECAPTURA = 0.90

#: Vocabulario cerrado de categorías compatibles (`senal_detalle.v1`): fijo por CA,
#: sin normalización de alias.
CATEGORIAS_RECAPTURA_CONFIRMABLES = frozenset(
    {"moire", "cuadricula_pixeles", "bandas_refresco", "reflejos"}
)

#: Revisión del detector autorizada para confirmar (perfil v13, pipeline v10).
REVISION_DETECTORA_AUTORIZADA = "recaptura_fft_cpu.v1"

#: Estados de evaluación de la señal que pueden confirmar (D1): el detector corre
#: en `shadow`; exigir `evaluada` haría el freno inalcanzable.
_ESTADOS_EVALUABLES = ("shadow", "evaluada")


def foto_confirmada(senal: dict[str, Any], origen_corrida: str) -> bool:
    """True si la foto queda confirmada como recaptura.

    Orden de la conjunción (precedencia del chequeo de simulado primero):
      1. corrida simulada → no confirma;
      2. no es una señal de recaptura válida (`familia`/`estado_evaluacion`);
      3. detalle con `origen_dato == 'simulado'` → no confirma;
      4. `detalle.estado_detector != 'evaluada'` → no confirma;
      5. confianza de la medición ausente o < `CONFIANZA_MINIMA_RECAPTURA`;
      6. sin categorías compatibles tras intersectar el vocabulario cerrado.

    No recibe ni lee el indicador numérico (`valor`/`valor_bool`).
    """
    if origen_corrida == "simulado":
        return False
    if not isinstance(senal, dict):
        return False
    if senal.get("familia") != "recaptura":
        return False
    if senal.get("estado_evaluacion") not in _ESTADOS_EVALUABLES:
        return False
    detalle = senal.get("detalle")
    if not isinstance(detalle, dict):
        return False
    if detalle.get("origen_dato") == "simulado":
        return False
    if detalle.get("estado_detector") != "evaluada":
        return False
    confianza = senal.get("confianza")
    if confianza is None:
        return False
    try:
        conf = float(confianza)
    except (TypeError, ValueError):
        return False
    if conf < CONFIANZA_MINIMA_RECAPTURA:
        return False
    categorias = detalle.get("categorias") or []
    if not isinstance(categorias, (list, tuple)):
        return False
    if not any(c in CATEGORIAS_RECAPTURA_CONFIRMABLES for c in categorias):
        return False
    return True


def tope_revision(perfil: Any) -> int:
    """Tope de la banda de revisión, derivado del perfil (`umbral_alto - 1`).

    No se hardcodea 69: si un perfil futuro trae otro `umbral_alto`, el freno
    sigue cayendo en la banda `revisar` sin cambiar código.
    """
    return int(perfil.umbral_alto) - 1


def aplicar_freno_evidencia(score_ev: float, confirmada: bool, perfil: Any) -> float:
    """Cap de revisión para una evidencia confirmada; intacta si no lo está.

    `min(score_ev, TOPE_REVISION)` nunca sube el score y nunca rescata un caso
    ya por debajo de la banda de revisión.
    """
    if not confirmada:
        return score_ev
    return min(float(score_ev), float(tope_revision(perfil)))


def revision_con_freno(
    revision_divergencia: bool, confirmadas: list[bool]
) -> bool:
    """Revisión sugerida final: divergencia OR alguna foto confirmada."""
    return bool(revision_divergencia) or any(bool(c) for c in confirmadas)


__all__ = [
    "CATEGORIAS_RECAPTURA_CONFIRMABLES",
    "CONFIANZA_MINIMA_RECAPTURA",
    "REVISION_DETECTORA_AUTORIZADA",
    "aplicar_freno_evidencia",
    "foto_confirmada",
    "revision_con_freno",
    "tope_revision",
]
