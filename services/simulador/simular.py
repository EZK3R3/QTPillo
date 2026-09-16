"""Punto de entrada del simulador de QTPillo.

    python -m uv run --frozen python services/simulador/simular.py <reservar|corridas|evaluacion> ...

Añade `src` al `sys.path` y delega en `qtpillo_simulador.cli.main()`. Toda la
configuración llega por variables de entorno (README §Configuración); ningún secreto se
acepta por argumento.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "src"))

from qtpillo_simulador.cli import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
