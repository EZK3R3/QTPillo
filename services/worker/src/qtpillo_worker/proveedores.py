"""Autorización, registro y verificación de transferencias a proveedores remotos.

El módulo es la ÚNICA frontera entre «corpus privado» y «red». Ningún
consumidor del worker debería poder transferir un original o una derivada
sin pasar por aquí. La única autorización válida es la INSERT explícita
de un administrador en `dataset_proveedores_remotos` con autorizado=true;
todo lo demás retorna `TransferenciaNoAutorizada` sin gastar un solo byte
de transferencia.

NO escribe directo en la base: expone callbacks idempotentes que el worker
materializa cuando llegue el adaptador Postgres. Los tests los inyectan
como lambdas.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Any, Callable, Optional

from qtpillo_pixelguard.dataset import (
    AutorizacionProveedor,
    TransferenciaNoAutorizada,
)

# Categorías de datos que el worker PUEDE transferir. Si un consumidor pide
# enviar un tipo que NO está aquí, `autorizar_proveedor` lo rechaza. La lista
# es parte del contrato: ampliarla exige revisar el security-impact y abrir
# un CA nuevo.
DATOS_TRANSFERIBLES: tuple[str, ...] = (
    "imagen_miniatura",
    "metadatos_saneados",
    "resultados_agregados",
    "embedding",
    # CA8: el original solo se transfiere con destino HTTPS exacto, retención
    # verificable, costo máximo y tiempo máximo en la autorización.
    "imagen_original",
)

ProveedorCallback = Callable[[dict[str, Any]], str]
"""Devuelve el id (uuid) del proveedor persistente."""


@dataclass(frozen=True)
class TransferenciaRegistrada:
    """Resultado de `registrar_transferencia`."""

    id: str
    proveedor_id: str
    muestra_id: str
    volumen_bytes: int
    costo_usd: float
    resultado: str  # exito | fallo | abstencion
    eliminacion_verificada: bool = False


def autorizar_proveedor(
    nombre: str,
    proposito: str,
    datos_transferidos: list[str],
    condiciones_retencion: str,
    limite_costo_usd: float,
    limite_segundos: int,
    autorizado_por: str,
    *,
    limite_costo_max: float = 100.0,
    limite_segundos_max: int = 3600,
    destino_base_url: Optional[str] = None,
    retencion_modo: Optional[str] = None,
    retencion_dias: Optional[int] = None,
    retencion_vigencia: Optional[str] = None,
    persistir: Optional[ProveedorCallback] = None,
) -> AutorizacionProveedor:
    """Crea una AutorizacionProveedor válida y (opcionalmente) la persiste.

    Límites MÁXIMOS se aplican también para evitar autorizaciones sin tope
    práctico (un costo ilimitado se cierra ANTES de gastar dinero del
    usuario; un número absurdo de segundos lo cerramos ya en la autorización
    porque ningún proveedor tarda horas en una transferencia).
    """
    if not nombre:
        raise TransferenciaNoAutorizada("autorizacion: nombre requerido")
    if not autorizado_por:
        raise TransferenciaNoAutorizada("autorizacion: autorizado_por requerido")
    if datos_transferidos:
        for dato in datos_transferidos:
            if dato not in DATOS_TRANSFERIBLES:
                raise TransferenciaNoAutorizada(
                    f"autorizacion: dato {dato!r} no transferible")
    if limite_costo_usd < 0 or limite_costo_usd > limite_costo_max:
        raise TransferenciaNoAutorizada("autorizacion: limite_costo fuera de rango")
    if limite_segundos < 1 or limite_segundos > limite_segundos_max:
        raise TransferenciaNoAutorizada(
            "autorizacion: limite_segundos fuera de rango")
    if "imagen_original" in datos_transferidos:
        if not destino_base_url or not destino_base_url.startswith("https://"):
            raise TransferenciaNoAutorizada(
                "autorizacion: imagen_original exige destino HTTPS exacto")
        if retencion_modo not in ("api", "zdr_contrato") or retencion_dias is None:
            raise TransferenciaNoAutorizada(
                "autorizacion: imagen_original exige retención verificable")
        if retencion_modo == "zdr_contrato" and int(retencion_dias) != 0:
            raise TransferenciaNoAutorizada(
                "autorizacion: zdr_contrato exige retención cero")
        if not retencion_vigencia:
            raise TransferenciaNoAutorizada(
                "autorizacion: imagen_original exige vigencia de retención")

    zap = AutorizacionProveedor(
        version=1,
        nombre=nombre,
        autorizado=True,
        proposito=proposito,
        datos_transferidos=list(datos_transferidos),
        condiciones_retencion=condiciones_retencion,
        limite_costo_usd=float(limite_costo_usd),
        limite_segundos=int(limite_segundos),
        destino_base_url=destino_base_url,
        retencion_modo=retencion_modo,  # type: ignore[arg-type]
        retencion_dias=retencion_dias,
        retencion_vigencia=retencion_vigencia,
    )
    if persistir is not None:
        zap_dict = zap.model_dump()
        zap_dict["autorizado_por"] = autorizado_por
        zap_dict["id"] = persistir(zap_dict)
    return zap


def revocar_proveedor(proveedor_id: str,
                      revocaciones: Optional[dict[str, bool]] = None) -> bool:
    """Marca el proveedor como NO autorizado. NO elimina el registro.

    La revocación es rastreable: el id permanece, simplemente cambia el flag.
    Devuelve True siempre que el id fuera no vacío: si la BD detrás rechaza,
    el consumidor (worker) lo reporta; nosotros exponemos solo la decisión
    lógica.
    """
    if not proveedor_id:
        raise TransferenciaNoAutorizada("revocar: proveedor_id requerido")
    if revocaciones is not None:
        revocaciones[proveedor_id] = False
    return True


def verificar_autorizacion(
    proveedor_id: str,
    *,
    nombre: Optional[str] = None,
    proveedores: Optional[dict[str, dict[str, Any]]] = None,
) -> Optional[AutorizacionProveedor]:
    """Devuelve la autorización vigente o None si revocada / no existe.

    Acepta `nombre` como atajo de búsqueda y `proveedores` como un mapa
    inyectable de pruebas (id->dict). Sin inyeción, retorna None salvo que
    el consumidor pase un callable de lectura vía `proveedores`.
    """
    if proveedores is None:
        return None
    fila: Optional[dict[str, Any]] = None
    if proveedor_id in proveedores:
        fila = proveedores[proveedor_id]
    elif nombre and nombre in proveedores:
        fila = proveedores[nombre]
    if fila is None:
        return None
    if not fila.get("autorizado", False):
        return None
    try:
        fila_limpia = {
            "version": fila.get("version", 1),
            "nombre": fila["nombre"],
            "autorizado": True,
            "proposito": fila.get("proposito", ""),
            "datos_transferidos": list(fila.get("datos_transferidos", [])),
            "condiciones_retencion": fila.get("condiciones_retencion"),
            "limite_costo_usd": float(fila.get("limite_costo_usd", 0.0)),
            "limite_segundos": int(fila.get("limite_segundos", 300)),
            "destino_base_url": fila.get("destino_base_url"),
            "retencion_modo": fila.get("retencion_modo"),
            "retencion_dias": (
                int(fila["retencion_dias"]) if fila.get("retencion_dias") is not None else None
            ),
            "retencion_vigencia": fila.get("retencion_vigencia"),
        }
        return AutorizacionProveedor(**fila_limpia)
    except Exception:  # noqa: BLE001
        return None


def registrar_transferencia(
    version_id: str,
    proveedor_id: str,
    muestra_id: str,
    volumen_bytes: int,
    costo_usd: float,
    resultado: str,
    *,
    autorizacion: Optional[AutorizacionProveedor] = None,
    costo_acumulado: float = 0.0,
    tiempo_segundos: float = 0.0,
) -> TransferenciaRegistrada:
    """Registra una transferencia si pasa todas las validaciones.

    Lanza `TransferenciaNoAutorizada` si:
    - No hay autorización o `autorizado=False`.
    - `costo_acumulado + costo_usd > limite_costo_usd`.
    - `tiempo_segundos > limite_segundos`.
    - El `resultado` no está en el conjunto canónico.
    """
    resultados_validos = ("exito", "fallo", "abstencion")
    if resultado not in resultados_validos:
        raise TransferenciaNoAutorizada(
            f"transferencia: resultado {resultado!r} no válido")
    if not autorizacion or not autorizacion.autorizado:
        raise TransferenciaNoAutorizada("transferencia: proveedor no autorizado")
    if volumen_bytes < 0:
        raise TransferenciaNoAutorizada(
            f"transferencia: volumen {volumen_bytes} no válido")
    if costo_usd < 0:
        raise TransferenciaNoAutorizada(
            f"transferencia: costo {costo_usd} no válido")
    if costo_acumulado + costo_usd > autorizacion.limite_costo_usd:
        raise TransferenciaNoAutorizada(
            "transferencia: limite de costo excedido")
    if tiempo_segundos > autorizacion.limite_segundos:
        raise TransferenciaNoAutorizada(
            f"transferencia: duracion {tiempo_segundos}s > limite {autorizacion.limite_segundos}s")
    return TransferenciaRegistrada(
        id=str(uuid.uuid4()),
        proveedor_id=proveedor_id,
        muestra_id=muestra_id,
        volumen_bytes=int(volumen_bytes),
        costo_usd=float(costo_usd),
        resultado=resultado,
        eliminacion_verificada=False,
    )


def verificar_eliminacion_transferencia(
    transferencia_id: str,
    storage: Optional[Any] = None,
    *,
    verificaciones: Optional[dict[str, bool]] = None,
) -> bool:
    """Verifica que la copia temporal en el proveedor ya no existe.

    Con `storage=None` o sin callable `verificar_eliminacion`, se usa el
    side-channel `verificaciones` (de pruebas). En el caso real la fuente de
    verdad es una llamada al API del proveedor, registrada en
    `dataset_transferencias.eliminacion_verificada`.
    """
    if not transferencia_id:
        return False
    if storage is not None and hasattr(storage, "verificar_eliminacion_remota"):
        try:
            return bool(storage.verificar_eliminacion_remota(transferencia_id))
        except Exception:  # noqa: BLE001
            return False
    if verificaciones is None:
        return False
    return bool(verificaciones.get(transferencia_id, False))


def excluir_proveedor_no_autorizado(proveedor_id: str) -> str:
    """Devuelve una causa SEGURA para excluir un proveedor del benchmark.

    La causa NO expone datos del proveedor (nombre, contacto, etc.). Lo
    único que el reporte retiene es el id, que es opaco por convención.
    """
    if not proveedor_id:
        raise TransferenciaNoAutorizada("proveedor_id requerido")
    return "proveedor_no_autorizado"


__all__ = [
    "DATOS_TRANSFERIBLES",
    "TransferenciaRegistrada",
    "autorizar_proveedor",
    "excluir_proveedor_no_autorizado",
    "registrar_transferencia",
    "revocar_proveedor",
    "verificar_autorizacion",
    "verificar_eliminacion_transferencia",
]
