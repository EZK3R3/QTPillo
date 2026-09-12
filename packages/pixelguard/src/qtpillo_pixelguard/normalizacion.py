"""Normalización de señales según el perfil (rampa, escalón, identidad)."""

from __future__ import annotations

from typing import Any, Optional

from .contratos import ErrorContractual


def normalizar_rampa(valor: float, v_bueno: float, v_malo: float) -> float:
    """p = 100 · clamp((v_malo − v) / (v_malo − v_bueno), 0, 1).

    Se invierte sola si v_bueno > v_malo. Si v_bueno == v_malo es degenerada.
    """
    try:
        v = float(valor)
        bueno = float(v_bueno)
        malo = float(v_malo)
    except (TypeError, ValueError) as exc:
        raise ErrorContractual(f"rampa: valor no numérico ({exc})") from exc
    if malo == bueno:
        raise ErrorContractual("rampa: v_bueno == v_malo (degenerada)")
    ratio = (malo - v) / (malo - bueno)
    ratio = min(1.0, max(0.0, ratio))
    return round(ratio * 100.0, 2)


def normalizar_escalon(
    valor: Optional[bool],
    p_verdadero: float,
    p_falso: float,
    p_nulo: float,
) -> float:
    """Escalón de tres estados: verdadero / falso / no determinado (null)."""
    for nombre, p in (
        ("p_verdadero", p_verdadero),
        ("p_falso", p_falso),
        ("p_nulo", p_nulo),
    ):
        if not isinstance(p, (int, float)) or not 0 <= p <= 100:
            raise ErrorContractual(f"escalon: {nombre} debe ser 0..100")
    if valor is True:
        return float(p_verdadero)
    if valor is False:
        return float(p_falso)
    if valor is None:
        return float(p_nulo)
    raise ErrorContractual("escalon: valor debe ser bool o null")


def normalizar_identidad() -> float:
    """Identidad: siempre 100 (informativas que se muestran sin mover el score)."""
    return 100.0


def normalizar(
    clave: str,
    valor: Any,
    valor_bool: Any,
    umbral_cfg: dict[str, Any],
) -> tuple[float, Optional[float]]:
    """Aplica la normalización del perfil. Retorna (puntaje, umbral_aplicado)."""
    modo = umbral_cfg.get("normalizacion")
    if "params" not in umbral_cfg or not isinstance(umbral_cfg["params"], dict):
        raise ErrorContractual(f"normalizar {clave}: params explícitos requeridos")
    params = umbral_cfg["params"]
    umbral = umbral_cfg.get("umbral")
    if modo == "rampa":
        if valor is None:
            raise ErrorContractual(f"normalizar {clave}: rampa exige valor continuo")
        puntaje = normalizar_rampa(valor, params["v_bueno"], params["v_malo"])
    elif modo == "escalon":
        if valor_bool is not None and valor is not None:
            raise ErrorContractual(
                f"normalizar {clave}: valor y valor_bool a la vez (ambiguo)"
            )
        if valor_bool is None and valor is None:
            puntaje = normalizar_escalon(
                None, params["p_verdadero"], params["p_falso"], params["p_nulo"]
            )
        elif isinstance(valor_bool, bool):
            puntaje = normalizar_escalon(
                valor_bool, params["p_verdadero"], params["p_falso"], params["p_nulo"]
            )
        elif isinstance(valor, bool):
            puntaje = normalizar_escalon(
                valor, params["p_verdadero"], params["p_falso"], params["p_nulo"]
            )
        else:
            raise ErrorContractual(
                f"normalizar {clave}: escalon exige bool o null"
            )
    elif modo == "identidad":
        puntaje = normalizar_identidad()
    else:
        raise ErrorContractual(f"normalizar {clave}: modo desconocido {modo!r}")
    umbral_aplicado = float(umbral) if isinstance(umbral, (int, float)) else None
    return puntaje, umbral_aplicado
