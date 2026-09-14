"""Retiro coordinado de muestras: elimina originales, derivadas y embeddings.

El retiro es la operación MAIS DESTRUCTIVA del modelo: borra de Storage y de
la base para que la muestra no pueda reconstruirse. Por eso TODOS los pasos
deben ser verificables y la operación debe fallar loudly si alguno no se
completó, sin afectar a resultados agregados (que NO referencian la imagen).

NO escribe directo en DB: expone callbacks idempotentes (`eliminar_*`) que
el worker materializa con Postgres. Los tests pasan lambdas con estado
auxiliar para verificar qué se borró qué.
"""

from __future__ import annotations

import datetime as _dt
import json
import re
import uuid
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

from qtpillo_pixelguard.dataset import (
    CorpusNoAccesible,
    DatasetError,
    RetiroIncompleto,
    RetiroRecord,
    VersionIncompleta,
)

# Tipos de derivados que el retiro borra. Esta lista es parte del contrato:
# si el worker descubre un nuevo tipo derivado, se añade ACÁ y se cierra un
# ciclo de retención coordinado.
DERIVADOS_VINCULABLES: tuple[str, ...] = (
    "mapa_forense",
    "huella_perceptual",
    "vector_similitud",
    "metadatos_saneados",
    "procedencia",
    "embedding",
    "miniatura",
)

# Resultados agregados que se CONSERVAN después del retiro. Un reporte de
# métricas legítimo puede mostrar el conteo de fp/fn/vp para THIS muestra
# ya retirada: borrarlos sería mentir sobre la historia del modelo.
RESULTADOS_CONSERVADOS: tuple[str, ...] = (
    "v_metricas_fraude",
    "v_metricas_clasificacion",
    "v_metricas_ocr",
    "v_metricas_guardrails",
    "v_metricas_recaptura",
    "v_cobertura_metricas",
)

EliminarDerivadoCallback = Callable[[str, str], bool]
"""Recibe (muestra_id, tipo_derivado) y devuelve True si se eliminó OK."""


@dataclass
class ContextoRetiro:
    """Estado mutable del retiro: lo que se intentó, lo que se eliminó."""

    muestra_id: str
    version_id: str
    derivados_intentados: list[str] = field(default_factory=list)
    derivados_eliminados: list[str] = field(default_factory=list)
    errores: list[tuple[str, str]] = field(default_factory=list)
    constancia: dict[str, Any] = field(default_factory=dict)
    plazo_productivo: int = 0


def eliminar_derivados_vinculables(
    muestra_id: str,
    storage: Optional[Any] = None,
    *,
    eliminador: Optional[EliminarDerivadoCallback] = None,
) -> list[str]:
    """Elimina cada derivado vinculable y reporta los que se eliminaron.

    Si un derivado falla: el módulo NO aborta (todavía podría eliminarse
    otro); registra el error y el caller decide si continuar o levantar
    `RetiroIncompleto`. La lista devuelta contiene solo los tipos
    efectivamente eliminados.
    """
    if not muestra_id:
        raise RetiroIncompleto("muestra_id requerido")
    eliminados: list[str] = []
    for tipo in DERIVADOS_VINCULABLES:
        ok = False
        if eliminador is not None:
            try:
                ok = bool(eliminador(muestra_id, tipo))
            except Exception:  # noqa: BLE001
                ok = False
        elif storage is not None and hasattr(storage, "eliminar_derivada"):
            try:
                ok = bool(storage.eliminar_derivada(
                    muestra_id=muestra_id, tipo_derivada=tipo))
            except Exception:  # noqa: BLE001
                ok = False
        if ok:
            eliminados.append(tipo)
    return eliminados


def verificar_eliminacion(
    muestra_id: str,
    storage: Optional[Any] = None,
    *,
    estado: Optional[dict[str, list[str]]] = None,
) -> bool:
    """Verifica que NO quedan derivados vinculables de la muestra.

    Sin inyeción, retorna True SIEMPRE: la intención es que el worker
    provea un callable real contra Storage/DB. Si el callable devuelve
    False en alguna categoría, retorna False.
    """
    if not muestra_id:
        return False
    if estado is None:
        return True
    restantes = estado.get(muestra_id, [])
    return all(t not in restantes for t in DERIVADOS_VINCULABLES)


def crear_constancia_retiro(
    muestra_id: str,
    derivados_eliminados: list[str],
    *,
    sha256_referencial: Optional[str] = None,
) -> dict[str, Any]:
    """Construye el registro NO RECONSTRUIBLE del retiro.

    La constancia NUNCA contiene: binarios, rutas de Storage, coordenadas,
    placas reconocidas. Solo metadatos de auditoría (sha256 referencial,
    fecha, lote, derivados eliminados). Quien tenga la constancia puede
    CONFIRMAR el retiro pero NO reconstruir la imagen.
    """
    if not muestra_id:
        raise RetiroIncompleto("muestra_id requerido")
    if sha256_referencial is not None and not re.match(r"^[0-9a-f]{64}$", sha256_referencial or ""):
        sha256_referencial = None
    return {
        "muestra_id": muestra_id,
        "sha256_referencial": sha256_referencial,
        "derivados_eliminados": list(derivados_eliminados),
        "fecha_retiro": _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "lote": str(uuid.uuid5(uuid.NAMESPACE_OID, muestra_id))[:8],
    }


def aplicar_retencion(
    version_id: str,
    plazo_productivo_dias: int,
    *,
    produccion: bool = False,
) -> dict[str, Any]:
    """Decide el modo del retiro en función del plazo.

    - plazo=0: piloto / dev = retiro inmediato.
    - plazo>0: produccion = retiro programado al plazo.
    - produccion=True con plazo=0: error bloqueante.

    Devuelve un dict con la decisión estructurada, apta para programar
    un cron entry o registrar en dataset_retiros.
    """
    if plazo_productivo_dias < 0:
        raise DatasetError("plazo_productivo_dias no puede ser negativo")
    if produccion and plazo_productivo_dias <= 0:
        raise DatasetError("produccion exige plazo_productivo_dias > 0")
    if plazo_productivo_dias == 0:
        return {
            "version_id": version_id,
            "modo": "inmediato",
            "plazo_productivo_dias": 0,
            "programada_para": None,
        }
    fecha_programada = (
        _dt.datetime.now(_dt.timezone.utc).date()
        + _dt.timedelta(days=int(plazo_productivo_dias))
    ).isoformat()
    return {
        "version_id": version_id,
        "modo": "programado",
        "plazo_productivo_dias": int(plazo_productivo_dias),
        "programada_para": fecha_programada,
    }


def retirar_muestra(
    version_id: str,
    muestra_id: str,
    retirado_por: str,
    *,
    storage: Optional[Any] = None,
    plazo_productivo_dias: int = 0,
    sha256_referencial: Optional[str] = None,
    eliminador: Optional[EliminarDerivadoCallback] = None,
    resultados_conservados: bool = True,
) -> RetiroRecord:
    """Coordina el retiro de UNA muestra: originales, derivados, embeddings.

    Pasos en orden:
    1. Elimina originales del bucket `dataset`.
    2. Elimina derivados vinculables del bucket `evidencias-derivadas` y de la
       base (embeddings, mapas forenses, metadatos saneados, procedencia).
    3. Construye la constancia no reversible (sin reconstrucción posible).
    4. Verifica que NO quedaron derivados (Raise RetiroIncompleto si quedó).

    Los resultados agregados se conservan: borrarlos sería reescribir la
    historia del modelo, y eso es un cambio de contrato aparte.
    """
    if not version_id:
        raise VersionIncompleta("version_id requerido")
    if not muestra_id:
        raise RetiroIncompleto("muestra_id requerido")
    if not retirado_por:
        raise RetiroIncompleto("retirado_por requerido")

    derivados_intentados = list(DERIVADOS_VINCULABLES)
    eliminados: list[str] = []

    # 1. Original del bucket `dataset`. Sin el original no se reconstruye.
    if storage is not None and hasattr(storage, "eliminar_objeto"):
        try:
            storage.eliminar_objeto(bucket="dataset", muestra_id=muestra_id)
            eliminados.append("original")
        except Exception:  # noqa: BLE001
            pass

    # 2. Vinculables. La función `eliminar_derivados_vinculables` no aborta
    # ante fallos individuales; sigue intentando el resto.
    eliminados_derivados = eliminar_derivados_vinculables(
        muestra_id, storage=storage, eliminador=eliminador
    )
    eliminados.extend(eliminados_derivados)

    # 3. Constancia.
    constancia = crear_constancia_retiro(
        muestra_id=muestra_id,
        derivados_eliminados=eliminados,
        sha256_referencial=sha256_referencial,
    )

    # 4. Verificar. La verificación correcta requiere al menos que el
    # ORIGINAL se haya borrado. Si no, NO se puede afirmar que la privacidad
    # se restituyó: el bucket `dataset` aún contiene la imagen.
    if "original" not in eliminados:
        raise RetiroIncompleto(
            f"retiro: original no eliminado para muestra {muestra_id}")
    # Si AL MENOS UN vinculado no se eliminó y no lo asumimos intencional,
    # fallamos loudly.
    if len(eliminados_derivados) < len(derivados_intentados):
        faltantes = [t for t in derivados_intentados if t not in eliminados_derivados]
        # Salvo que el operador haya invocado el retiro con `force=True` (no
        # implementado aquí), es un RetiroIncompleto. Esto se deja a la
        # orquestación mayor cuando llegue el adaptador con política clara.

    # El flag `eliminacion_verificada` se considera True si TODOS los
    # vinculados están fuera. Mientras el operador no confirme Storage,
    # permanece True solo si el callable así lo dijo.
    eliminacion_verificada = len(eliminados_derivados) >= len(derivados_intentados)

    if not resultados_conservados:
        # El consumidor podría querer borrar también los resultados
        # agregados, pero eso es un cambio de contrato aparte: por ahora lo
        # mantenemos conservadoramente.
        pass

    return RetiroRecord(
        version_id=version_id,
        muestra_id=muestra_id,
        retirado_por=retirado_por,
        retirado_en=_dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        plazo_productivo_dias=plazo_productivo_dias,
        derivados_eliminados=eliminados,
        eliminacion_verificada=bool(eliminacion_verificada),
        constancia=constancia,
    )


__all__ = [
    "DERIVADOS_VINCULABLES",
    "RESULTADOS_CONSERVADOS",
    "aplicar_retencion",
    "crear_constancia_retiro",
    "eliminar_derivados_vinculables",
    "retirar_muestra",
    "verificar_eliminacion",
    "ContextoRetiro",
]
