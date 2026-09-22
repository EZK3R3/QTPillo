"""Driver de producción: incorpora el corpus local a `public.dataset_muestras`.

Une tres fuentes: el corpus local (`descubrir_muestras`, que respeta las
subcarpetas por categoría), el mapeo de Storage producido por `carga_corpus_cli`
(`nombre_archivo → ruta_storage`) y el manifiesto declarativo. Por cada
declaración del manifiesto llama a `incorporar_una` con la ruta local y la clave
de Storage, y persiste la muestra y su distribución.

NO sube binarios ni inventa versiones: la versión debe existir en
`dataset_versiones` y los objetos deben estar ya en Storage (los sube
`carga_corpus_cli`). Escribe exclusivamente en `dataset_muestras` y
`dataset_distribucion` con el rol worker, nunca con `service_role`.

`version_id` es la CLAVE de la versión (`ds-YYYY-MM-vN`), la misma que declara
el manifiesto en `dataset_version` y la que consumen los benchmarks.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from qtpillo_pixelguard.dataset import EstadoCorpus, MuestraInvalida

from .carga_corpus import descubrir_muestras
from .dataset import IncorporadorMuestras, leer_manifesto

# Solo las muestras con objeto efectivamente presente en Storage producen una
# clave utilizable; una entrada en error no la tiene.
_ESTADOS_CON_CLAVE: tuple[str, ...] = ("subida", "ya_existe")


def leer_mapeo(mapeo_ruta: str) -> dict[tuple[str, str], str]:
    """Devuelve `(categoria, nombre_archivo) → clave de Storage`.

    Acepta la forma de `carga_corpus_cli` (`{"muestras": [...]}`) o una lista
    plana de entradas. Ignora las entradas sin clave o cuyo objeto no quedó en
    Storage (estado distinto de `subida`/`ya_existe`).
    """
    ruta = Path(mapeo_ruta)
    if not ruta.is_file():
        raise MuestraInvalida(f"mapeo no encontrado: {mapeo_ruta}")
    with open(ruta, encoding="utf-8") as fh:
        contenido = json.load(fh)

    if isinstance(contenido, dict):
        filas = contenido.get("muestras", [])
    elif isinstance(contenido, list):
        filas = contenido
    else:
        raise MuestraInvalida("mapeo: se espera un objeto con 'muestras' o una lista")
    if not isinstance(filas, list):
        raise MuestraInvalida("mapeo: 'muestras' debe ser una lista")

    claves: dict[tuple[str, str], str] = {}
    for fila in filas:
        if not isinstance(fila, dict):
            raise MuestraInvalida("mapeo: cada muestra debe ser un objeto")
        categoria = fila.get("categoria")
        nombre_archivo = fila.get("nombre_archivo")
        clave = fila.get("ruta_storage")
        if not categoria or not nombre_archivo or not clave:
            continue
        if fila.get("estado") not in _ESTADOS_CON_CLAVE:
            continue
        claves[(str(categoria), str(nombre_archivo))] = str(clave)
    return claves


def _mapa_local(origen: str) -> dict[tuple[str, str], str]:
    """`(categoria, nombre_archivo) → ruta_local` del corpus en disco."""
    return {
        (muestra["categoria"], muestra["nombre_archivo"]): muestra["ruta_local"]
        for muestra in descubrir_muestras(origen)
    }


def cargar_dataset(
    version_id: str,
    *,
    origen: str,
    mapeo_ruta: str,
    manifiesto_ruta: str,
    cantidad_objetivo: int = 45,
    repositorio: Any,
) -> EstadoCorpus:
    """Incorpora el corpus local y devuelve el `EstadoCorpus` resultante.

    `repositorio` expone `insertar_muestra_dataset(fila)` y
    `actualizar_distribucion_dataset(fila)` (patrón de
    `adaptadores/persistencia/postgres.py`). Una muestra ausente del corpus
    local queda excluida con una causa del whitelist, sin abortar el lote.
    """
    locales = _mapa_local(origen)
    claves = leer_mapeo(mapeo_ruta)
    declaraciones = leer_manifesto(manifiesto_ruta)

    incorporador = IncorporadorMuestras(
        version_id=version_id,
        cantidad_objetivo=cantidad_objetivo,
        persistir=repositorio.insertar_muestra_dataset,
        actualizar_distribucion=repositorio.actualizar_distribucion_dataset,
    )
    for declaracion in declaraciones:
        clave_muestra = (declaracion.categoria, declaracion.nombre_archivo)
        incorporador.incorporar_una(
            declaracion,
            locales.get(clave_muestra),
            clave_storage=claves.get(clave_muestra),
        )
    incorporador.consolidar()
    return incorporador.estado()


__all__ = ["cargar_dataset", "leer_mapeo"]
