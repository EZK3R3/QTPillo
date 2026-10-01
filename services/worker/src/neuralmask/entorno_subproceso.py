"""Entorno mínimo explícito para los runtimes aislados (EgoBlur, CAT-Net).

Esos procesos decodifican bytes del ciudadano con bibliotecas propias (CAT-Net con
Python 3.6 y Pillow 8.4). No heredan el entorno del worker: nunca reciben
``SUPABASE_SERVICE_ROLE_KEY``, ``DATABASE_URL``/``SUPABASE_DB_URL``,
``INNTI_DEV_API_KEY``, tokens de OCR ni ninguna otra credencial. Solo pasan:

- lo que el sistema necesita para arrancar un intérprete (PATH, HOME, el
  directorio temporal, el idioma y, en Windows, las variables del sistema);
- los hilos de las bibliotecas numéricas;
- las variables con los prefijos que el runtime declara (``EGOBLUR_``, ``CATNET_``)
  y, para el envoltorio Docker de CAT-Net, las del cliente Docker;
- el techo de píxeles de OpenCV (``CV_IO_MAX_IMAGE_PIXELS``);
- ``extra``, fijado por el llamador.

Una variable con prefijo permitido cuyo nombre sugiere un secreto se descarta igual.
"""

from __future__ import annotations

import os
import re
from collections.abc import Iterable, Mapping

from .imagen_segura import entorno_opencv

#: Variables de sistema que un intérprete o el cliente Docker necesitan.
VARIABLES_SISTEMA: tuple[str, ...] = (
    "PATH", "HOME", "TMPDIR", "TMP", "TEMP", "LANG", "LC_ALL", "LC_CTYPE", "TZ",
    # Windows: sin SYSTEMROOT un intérprete hijo no inicializa sockets ni random.
    "SYSTEMROOT", "SystemRoot", "WINDIR", "COMSPEC", "PATHEXT", "USERPROFILE",
    "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "NUMBER_OF_PROCESSORS",
)
#: Hilos de las bibliotecas numéricas (afectan rendimiento, no seguridad).
VARIABLES_HILOS: tuple[str, ...] = (
    "OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS", "NUMEXPR_NUM_THREADS",
)
#: Cliente Docker (solo el envoltorio Docker de CAT-Net lo usa).
VARIABLES_DOCKER: tuple[str, ...] = (
    "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG", "DOCKER_CERT_PATH", "DOCKER_TLS_VERIFY",
)
_NOMBRE_SECRETO = re.compile(r"(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|_URL$|DSN)", re.IGNORECASE)


def entorno_minimo(
    *,
    prefijos: Iterable[str] = (),
    nombres: Iterable[str] = (),
    extra: Mapping[str, str] | None = None,
    origen: Mapping[str, str] | None = None,
) -> dict[str, str]:
    """Entorno explícito para un proceso hijo; nunca una copia de ``os.environ``."""
    fuente = os.environ if origen is None else origen
    permitidas = set(VARIABLES_SISTEMA) | set(VARIABLES_HILOS) | set(nombres)
    prefijos = tuple(prefijos)
    entorno: dict[str, str] = {}
    for nombre, valor in fuente.items():
        if nombre in permitidas:
            entorno[nombre] = valor
        elif prefijos and nombre.startswith(prefijos) and not _NOMBRE_SECRETO.search(nombre):
            entorno[nombre] = valor
    entorno.update(entorno_opencv())
    if extra:
        entorno.update({str(k): str(v) for k, v in extra.items()})
    return entorno


__all__ = ["VARIABLES_DOCKER", "VARIABLES_HILOS", "VARIABLES_SISTEMA", "entorno_minimo"]
