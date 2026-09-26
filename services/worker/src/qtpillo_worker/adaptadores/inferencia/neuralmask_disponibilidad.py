"""Disponibilidad de la redacción NeuralMask/EgoBlur sin inferir ni tocar la cola.

La redacción precede a PixelGuard: sin ella toda corrida se reintenta hasta
`fallido` sin producir nada, así que la readiness del worker la exige. La sonda
barata (cada sondeo) comprueba configuración, runtime aislado resuelto, par JIT
presente y manifiesto operativo apto. El modo profundo (preflight) añade lo que la
frontera verifica antes de cada inferencia: versiones exactas del runtime
(`check.py`) e identidad tamaño + SHA-256 de ambos JIT contra el manifiesto.

Solo expone fase y código: nunca rutas, hashes ni datos personales.
"""

from __future__ import annotations

import os
from typing import Any

CODIGO_POR_FASE = {
    "configuracion": "neuralmask_configuracion_invalida",
    "runtime": "neuralmask_runtime_no_disponible",
    "pesos": "neuralmask_pesos_ausentes",
    "manifiesto": "neuralmask_manifiesto_no_apto",
    "versiones": "neuralmask_runtime_incompatible",
    "identidad": "neuralmask_pesos_no_verifican",
}
CODIGO_TIMEOUT = "neuralmask_timeout"


class NeuralMaskNoDisponible(RuntimeError):
    """La redacción no puede correr. `codigo` y `fase` son tokens seguros para logs."""

    def __init__(self, fase: str, *, timeout: bool = False) -> None:
        codigo = CODIGO_TIMEOUT if timeout else CODIGO_POR_FASE[fase]
        super().__init__(codigo)
        self.codigo = codigo
        self.fase = fase


def comprobar_neuralmask(*, profundo: bool = False) -> dict[str, Any]:
    """Devuelve el informe de disponibilidad o lanza `NeuralMaskNoDisponible`.

    Lee la misma configuración que la redacción (`NEURALMASK_EGOBLUR_*`,
    `MODELOS_DIR`, `EGOBLUR_RUNTIME_DIR`, `EGOBLUR_RUNTIME_PYTHON`). El modo
    profundo ejecuta `check.py` en el runtime aislado con el timeout de la
    capacidad y lee ambos JIT completos: se usa una vez (preflight), no en cada
    sondeo.
    """
    from neuralmask.deteccion import resolver_config
    from neuralmask.egoblur_frontera_aislada import (
        resolver_runtime,
        verificar_artefactos,
        verificar_runtime,
    )
    from neuralmask.egoblur_manifiesto import cargar_manifiesto, validar_manifiesto
    from neuralmask.redaccion import NeuralMaskError

    fase = "configuracion"
    try:
        config = resolver_config()
        fase = "runtime"
        runtime = resolver_runtime()
        fase = "pesos"
        if not all(os.path.isfile(ruta) for ruta in (config["cara_pesos"], config["placa_pesos"])):
            raise NeuralMaskNoDisponible(fase)
        fase = "manifiesto"
        apto, _fallos = validar_manifiesto(cargar_manifiesto(config["manifiesto"]))
        if not apto:
            raise NeuralMaskNoDisponible(fase)
        informe: dict[str, Any] = {"ok": True, "fase": "lista", "profundo": profundo}
        if profundo:
            fase = "versiones"
            versiones = verificar_runtime(runtime, config["timeout_ms"])
            fase = "identidad"
            verificar_artefactos(config["cara_pesos"], config["placa_pesos"], config["manifiesto"])
            informe["runtime"] = {
                clave: versiones.get(clave)
                for clave in ("python", "egoblur", "torch", "torchvision")
            }
        return informe
    except NeuralMaskNoDisponible:
        raise
    except NeuralMaskError as exc:
        raise NeuralMaskNoDisponible(fase, timeout=exc.codigo == "TIMEOUT") from None
    except Exception:  # noqa: BLE001 - la causa pública es la fase, nunca el mensaje
        raise NeuralMaskNoDisponible(fase) from None


__all__ = ["CODIGO_POR_FASE", "CODIGO_TIMEOUT", "NeuralMaskNoDisponible", "comprobar_neuralmask"]
