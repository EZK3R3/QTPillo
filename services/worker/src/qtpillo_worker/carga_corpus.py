"""Carga de los binarios del corpus privado a Supabase Storage.

Recorre el árbol local del corpus (`<origen>/<categoria>/**`), calcula el
sha256 de cada binario y lo sube al bucket único (`dataset`) con una clave
determinista `<version>/<categoria>/<nombre_archivo>`.

NO escribe en la base de datos: el mapeo `nombre_archivo → ruta_storage` que
devuelve `subir_corpus` es el insumo del manifiesto. Tampoco usa los métodos de
evidencia (`descargar_origen`/`subir_derivada`): la clave de corpus no cumple el
patrón uuid de evidencia, por eso se apoya en `subir_objeto`/`descargar_objeto`.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from qtpillo_pixelguard.dataset import CATEGORIAS_MUESTRA, MuestraInvalida

from .adaptadores.storage.supabase import AccesoTransitorio
from .dataset import calcular_identidad

_MIMES_POR_SUFIJO: dict[str, str] = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".heic": "image/heic",
}


def descubrir_muestras(origen: str) -> list[dict[str, str]]:
    """Recorre `<origen>/<categoria>/**` y devuelve las muestras del corpus.

    El primer segmento bajo `origen` debe ser una categoría cerrada
    (`CATEGORIAS_MUESTRA`); cualquier otra ruta se ignora (así quedan fuera
    `_descartadas/`, `evaluacion/` y los archivos sueltos de la raíz).
    `nombre_archivo` es el basename: si dos binarios de la misma categoría
    comparten basename, la clave destino colisionaría y se levanta
    `MuestraInvalida`.
    """
    base = Path(origen)
    if not base.is_dir():
        raise MuestraInvalida(f"origen de corpus no encontrado: {origen}")

    muestras: list[dict[str, str]] = []
    vistos: dict[str, dict[str, str]] = {}
    for ruta in sorted(base.rglob("*")):
        if not ruta.is_file():
            continue
        partes = ruta.relative_to(base).parts
        if len(partes) < 2:
            continue  # archivo suelto en la raíz: no pertenece a ninguna categoría
        categoria = partes[0]
        if categoria not in CATEGORIAS_MUESTRA:
            continue  # `_descartadas/`, `evaluacion/` u otra carpeta fuera del contrato
        nombre_archivo = partes[-1]
        por_categoria = vistos.setdefault(categoria, {})
        if nombre_archivo in por_categoria:
            raise MuestraInvalida(
                f"nombre_archivo duplicado en la categoría {categoria}: {nombre_archivo}"
            )
        por_categoria[nombre_archivo] = str(ruta)
        muestras.append({
            "categoria": categoria,
            "nombre_archivo": nombre_archivo,
            "ruta_local": str(ruta),
        })
    return muestras


def clave_destino(version: str, categoria: str, nombre_archivo: str) -> str:
    """Clave determinista de Storage: `<version>/<categoria>/<nombre_archivo>`."""
    return f"{version}/{categoria}/{nombre_archivo}"


def _mime_por_sufijo(nombre_archivo: str) -> str:
    mime = _MIMES_POR_SUFIJO.get(Path(nombre_archivo).suffix.lower())
    if mime is None:
        raise MuestraInvalida(f"extensión no soportada: {nombre_archivo!r}")
    return mime


def subir_corpus(origen: str, version: str, storage: Any, bucket: str, *,
                 sobrescribir: bool = False) -> dict[str, Any]:
    """Sube cada muestra del corpus y devuelve el mapeo y el resumen.

    Un fallo individual no aborta el lote: se registra `estado="error"` con una
    causa canónica y se continúa. El resultado NO contiene rutas locales.
    """
    muestras = descubrir_muestras(origen)
    resultados: list[dict[str, Any]] = []
    subidas = ya_existen = errores = 0

    for muestra in muestras:
        categoria = muestra["categoria"]
        nombre_archivo = muestra["nombre_archivo"]
        clave = clave_destino(version, categoria, nombre_archivo)
        entrada: dict[str, Any] = {
            "nombre_archivo": nombre_archivo,
            "categoria": categoria,
            "sha256": None,
            "ruta_storage": clave,
            "estado": "error",
            "causa": None,
        }

        try:
            mime = _mime_por_sufijo(nombre_archivo)
        except MuestraInvalida:
            entrada["causa"] = "extension_no_soportada"
            errores += 1
            resultados.append(entrada)
            continue

        try:
            sha256, _ = calcular_identidad(muestra["ruta_local"])
            contenido = Path(muestra["ruta_local"]).read_bytes()
        except (MuestraInvalida, OSError):
            entrada["causa"] = "binario_ilegible"
            errores += 1
            resultados.append(entrada)
            continue

        entrada["sha256"] = sha256
        try:
            storage.subir_objeto(bucket, clave, contenido, mime, sobrescribir=sobrescribir)
        except AccesoTransitorio as exc:
            causa = getattr(exc, "causa", None)
            if causa == "objeto_ya_existe":
                entrada["estado"] = "ya_existe"
                ya_existen += 1
            else:
                entrada["causa"] = ("objeto_rechazado" if causa == "objeto_rechazado"
                                    else "storage_no_disponible")
                errores += 1
            resultados.append(entrada)
            continue

        entrada["estado"] = "subida"
        subidas += 1
        resultados.append(entrada)

    return {
        "muestras": resultados,
        "resumen": {
            "total": len(resultados),
            "subidas": subidas,
            "ya_existen": ya_existen,
            "errores": errores,
        },
    }


__all__ = ["clave_destino", "descubrir_muestras", "subir_corpus"]
