"""Retiro de UNA versión del corpus: desvincula muestras y borra solo huérfanos.

A diferencia de `retiro.py` (retiro por muestra), este módulo retira una VERSIÓN
completa: transiciona el estado, analiza qué contenidos siguen compartidos con
una versión no retirada (NO se borran) y borra de Storage SOLO los huérfanos. Un
fallo individual NO aborta: queda `pendiente`. La constancia se registra en
`dataset_retiros_version` sin rutas ni binarios.

El reporte que devuelve `retirar_version` NO contiene rutas de Storage,
credenciales ni rutas locales: solo conteos y el id de la constancia.
"""

from __future__ import annotations

from typing import Any

from qtpillo_pixelguard.dataset import RetiroIncompleto


def retirar_version(
    clave: str,
    *,
    repositorio: Any,
    storage: Any,
    bucket: str,
    retirado_por: str | None = None,
) -> dict[str, Any]:
    """Retira la versión `clave` y borra sus contenidos huérfanos.

    Pasos:
    1. Resuelve el `version_id` por clave (inexistente → `RetiroIncompleto`).
    2. `repositorio.retirar_version(version_id)` transiciona y analiza: devuelve
       las muestras desvinculadas, los contenidos compartidos, los huérfanos y
       sus listas de sha256.
    3. Borra cada huérfano con `storage.eliminar_objeto`; un fallo individual
       pasa a `pendiente` sin abortar.
    4. Registra la constancia y devuelve el reporte.

    Nunca borra contenido compartido ni ofrece forzar su borrado.
    """
    if not clave:
        raise RetiroIncompleto("retiro de versión: clave requerida")
    version_id = repositorio.version_id_por_clave(clave)
    if version_id is None:
        raise RetiroIncompleto(f"retiro de versión: versión inexistente {clave!r}")

    analisis = repositorio.retirar_version(version_id)

    borrados: list[str] = []
    pendientes: list[str] = []
    for huerfano in analisis.get("huerfanos") or []:
        sha = str(huerfano.get("sha256"))
        ruta = huerfano.get("ruta_storage")
        if not ruta:
            pendientes.append(sha)
            continue
        try:
            storage.eliminar_objeto(bucket, str(ruta))
        except Exception:  # noqa: BLE001 — un fallo individual no aborta el retiro
            pendientes.append(sha)
        else:
            borrados.append(sha)

    compartidos = [str(sha) for sha in (analisis.get("compartidos") or [])]
    muestras_desvinculadas = int(analisis.get("muestras_desvinculadas") or 0)
    contenidos_compartidos = int(analisis.get("contenidos_compartidos") or 0)
    contenidos_huerfanos = int(analisis.get("contenidos_huerfanos") or 0)

    constancia = {
        "version_id": version_id,
        "clave": str(analisis.get("clave") or clave),
        "retirado_por": retirado_por,
        "muestras_desvinculadas": muestras_desvinculadas,
        "contenidos_compartidos": contenidos_compartidos,
        "contenidos_huerfanos": contenidos_huerfanos,
        "borrados": len(borrados),
        "pendientes": len(pendientes),
        "detalle": {
            "borrados": sorted(borrados),
            "pendientes": sorted(pendientes),
            "compartidos": sorted(compartidos),
        },
    }
    retiro_id = repositorio.registrar_retiro_version(constancia)

    return {
        "version": clave,
        "estado_previo": analisis.get("estado_previo"),
        "muestras_desvinculadas": muestras_desvinculadas,
        "contenidos_compartidos": contenidos_compartidos,
        "contenidos_huerfanos": contenidos_huerfanos,
        "borrados": len(borrados),
        "pendientes": len(pendientes),
        "retiro_id": retiro_id,
    }


__all__ = ["retirar_version"]
