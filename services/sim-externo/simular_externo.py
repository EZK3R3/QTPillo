"""Punto de entrada del simulador externo (SSDD/Dei) de QTPillo.

    python -m uv run --frozen python services/sim-externo/simular_externo.py {listar | escenario <nombre> | todos} \
        [--transporte mcp|rest] [--semilla N] [--json] [--informe f.md] [--receptor http://127.0.0.1:8765] [--dry-run]

Añade `src` al `sys.path` y delega en `qtpillo_sim_externo.cli.main()`. Toda la configuración llega por variables de
entorno (README §Configuración); ninguna clave ni JWT se acepta por argumento.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "src"))

from qtpillo_sim_externo.cli import main

if __name__ == "__main__":
    raise SystemExit(main())
