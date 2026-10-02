"""Worker tests run against the installed workspace packages.

Esta carpeta va en `sys.path` para que los módulos de apoyo compartidos (por ejemplo
`neurocnt_operacion_dobles`) se importen también con `--import-mode=importlib`.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
