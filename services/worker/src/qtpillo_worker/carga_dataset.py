"""Driver de producción: incorpora el corpus local a `public.dataset_muestras`.

Une tres fuentes: el corpus local (`descubrir_muestras`, que respeta las
subcarpetas por categoría), el mapeo de Storage producido por `carga_corpus_cli`
(`(categoria, nombre_archivo) → {ruta_storage, estado}`) y el manifiesto
declarativo. Por cada declaración del manifiesto llama a `incorporar_una` con la
ruta local y la clave de contenido, y persiste la muestra y su distribución.

NO sube binarios ni inventa versiones: la versión debe existir en
`dataset_versiones` y los objetos deben estar ya en Storage (los sube
`carga_corpus_cli`). Escribe exclusivamente en `dataset_muestras` y
`dataset_distribucion` con el rol worker, nunca con `service_role`.

El reporte distingue las tres clases de toda muestra válida (`nueva`,
`reutilizada`, `duplicado_contenido_existente`) y agrupa las exclusiones por
causa. No contiene rutas locales.
"""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from qtpillo_pixelguard.dataset import EstadoCorpus, MuestraInvalida

from .carga_corpus import descubrir_muestras
from .dataset import LIMITE_BYTES_DEFECTO, IncorporadorMuestras, leer_manifesto

# Solo las muestras cuyo objeto quedó presente en Storage producen una clave
# utilizable; una entrada en error no la tiene.
_ESTADOS_CON_CLAVE: tuple[str, ...] = ("subida", "ya_existe")


@dataclass(frozen=True)
class ResultadoCarga:
    """Reporte de la incorporación: estado observable + clases + exclusiones."""

    estado: EstadoCorpus
    nuevas: int = 0
    reutilizadas: int = 0
    duplicadas_contenido_existente: int = 0
    excluidas_por_causa: dict[str, int] = field(default_factory=dict)
    muestras: list[dict[str, Any]] = field(default_factory=list)

    def incorporacion(self) -> dict[str, Any]:
        """Bloque `incorporacion` del reporte, sin rutas locales."""
        return {
            "nuevas": self.nuevas,
            "reutilizadas": self.reutilizadas,
            "duplicadas_contenido_existente": self.duplicadas_contenido_existente,
            "excluidas_por_causa": dict(sorted(self.excluidas_por_causa.items())),
            "muestras": self.muestras,
        }


def leer_mapeo(mapeo_ruta: str) -> dict[tuple[str, str], dict[str, str]]:
    """Devuelve `(categoria, nombre_archivo) → {ruta_storage, estado}`.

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

    entradas: dict[tuple[str, str], dict[str, str]] = {}
    for fila in filas:
        if not isinstance(fila, dict):
            raise MuestraInvalida("mapeo: cada muestra debe ser un objeto")
        categoria = fila.get("categoria")
        nombre_archivo = fila.get("nombre_archivo")
        clave = fila.get("ruta_storage")
        estado = fila.get("estado")
        if not categoria or not nombre_archivo or not clave:
            continue
        if estado not in _ESTADOS_CON_CLAVE:
            continue
        entradas[(str(categoria), str(nombre_archivo))] = {
            "ruta_storage": str(clave), "estado": str(estado),
        }
    return entradas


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
    limite_bytes: int | None = None,
    repositorio: Any,
) -> ResultadoCarga:
    """Incorpora el corpus local y devuelve el reporte de la corrida.

    `repositorio` expone `insertar_muestra_dataset(fila)`,
    `actualizar_distribucion_dataset(fila)`, `identidades_contenido()` y
    `limite_dataset_bytes()` (patrón de
    `adaptadores/persistencia/postgres.py`). Una muestra ausente del corpus
    local, sin clave de Storage o que supera el límite queda excluida con una
    causa del whitelist, sin abortar el lote.
    """
    locales = _mapa_local(origen)
    mapeo = leer_mapeo(mapeo_ruta)
    declaraciones = leer_manifesto(manifiesto_ruta)
    identidades_previas = repositorio.identidades_contenido()
    limite = limite_bytes
    if limite is None:
        limite = repositorio.limite_dataset_bytes() or LIMITE_BYTES_DEFECTO

    incorporador = IncorporadorMuestras(
        version_id=version_id,
        cantidad_objetivo=cantidad_objetivo,
        persistir=repositorio.insertar_muestra_dataset,
        actualizar_distribucion=repositorio.actualizar_distribucion_dataset,
        limite_bytes=limite,
        identidades_previas=identidades_previas,
    )
    clases: dict[str, int] = defaultdict(int)
    for declaracion in declaraciones:
        clave_muestra = (declaracion.categoria, declaracion.nombre_archivo)
        entrada = mapeo.get(clave_muestra) or {}
        resultado = incorporador.incorporar_una(
            declaracion,
            locales.get(clave_muestra),
            clave_storage=entrada.get("ruta_storage"),
            reutilizada=entrada.get("estado") == "ya_existe",
        )
        if resultado.get("estado") == "valida":
            clases[str(resultado.get("clase"))] += 1
    incorporador.consolidar()

    excluidas_por_causa = Counter(
        str(exclusion.get("causa")) for exclusion in incorporador.excluidas)
    return ResultadoCarga(
        estado=incorporador.estado(),
        nuevas=clases["nueva"],
        reutilizadas=clases["reutilizada"],
        duplicadas_contenido_existente=clases["duplicado_contenido_existente"],
        excluidas_por_causa=dict(excluidas_por_causa),
        muestras=incorporador.validas,
    )


__all__ = ["ResultadoCarga", "cargar_dataset", "leer_mapeo"]
