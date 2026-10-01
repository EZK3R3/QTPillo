"""Worker: reintentos pendientes de avisos salientes y reconciliación (CA-webhook-saliente-ssdd, T6).

Dos trabajos, ambos idempotentes y sin reabrir nada:
- `procesar_avisos_pendientes`: toma avisos `pendiente` con `intentos < 3` y `proximo_intento_en` vencido
  (`SELECT ... FOR UPDATE SKIP LOCKED` en el repositorio), los publica al destino **vigente** al momento del intento
  y registra el intento. El tope de tres, el backoff 60 s/300 s y el cierre terminal `no_enviado` los gobierna la base
  (`registrar_intento`); el adaptador no reintenta ni redirige. El cuerpo se reenvía desde `avisos_salientes.cuerpo`
  sin recalcularlo; sin firma no se transmite (consume intento hasta cerrar en `no_enviado`, como la API).
- `reconciliar_avisos`: decisiones humanas finales notificables que quedaron sin aviso (proceso caído entre la
  decisión y el hook) generan su aviso pendiente reutilizando el dominio; la idempotencia es por `(reporte_id, evento_id)`.

La red ocurre fuera de transacción: cada método del repositorio abre y cierra su propia conexión, y el publicador
recibe bytes ya canónicos.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from datetime import datetime
from typing import Protocol
from uuid import UUID

from qtpillo_adaptadores.avisos_salida import AvisoSaliente, asesor_aviso, cuerpo_canonico, es_notificable

from .errores import describir_error

_log = logging.getLogger(__name__)

LOTE_POR_DEFECTO = 50
CONFIG_POR_DEFECTO: Mapping[str, object] = {"version": 1, "destino": "mock", "timeout_ms": 5000}


class RepositorioAvisosWorker(Protocol):
    """Persistencia que el worker necesita (la implementa `qtpillo_adaptadores.avisos_postgres`)."""

    def configuracion(self) -> Mapping[str, object]: ...

    def avisos_pendientes(self, lote: int = LOTE_POR_DEFECTO) -> list[AvisoSaliente]: ...

    def registrar_intento(self, aviso_id: UUID, http_status: int | None, ok: bool, error: str | None) -> AvisoSaliente: ...

    def candidatos_reconciliacion(self, lote: int = LOTE_POR_DEFECTO) -> list[Mapping[str, object]]: ...


class PublicadorAviso(Protocol):
    """Publicador enrutado por destino (`qtpillo_adaptadores.webhook_destino`)."""

    def publicar(
        self,
        destino: str,
        url: str | None,
        cuerpo: bytes,
        *,
        aviso_id: str,
        firma_b64: str,
        kid: str,
        huella: str,
        hash_cuerpo: str,
    ) -> tuple[bool, int | None, str | None]: ...


def _destino(config: Mapping[str, object]) -> tuple[str, str | None]:
    """Destino vigente y URL a usar; nunca cambia de destino al fallar (sin fallback)."""
    valor = {**CONFIG_POR_DEFECTO, **config}
    destino = "real" if str(valor.get("destino")) == "real" else "mock"
    url = str(valor["url_real"]) if destino == "real" and valor.get("url_real") else None
    return destino, url


def _instante(valor: object) -> datetime:
    if isinstance(valor, datetime):
        return valor
    return datetime.fromisoformat(str(valor).replace("Z", "+00:00"))


def _sin_nulos(datos: Mapping[str, object]) -> dict[str, object]:
    return {clave: valor for clave, valor in datos.items() if valor is not None and valor != ""}


def _recomendacion(candidato: Mapping[str, object]) -> dict[str, object] | None:
    """Mismo recorte que la API: clasificación + score vigente, sin filas vacías."""
    clasificacion = candidato.get("clasificacion")
    if not isinstance(clasificacion, Mapping):
        return None
    datos: dict[str, object] = _sin_nulos(
        {
            "codigo": clasificacion.get("codigo"),
            "literal": clasificacion.get("literal"),
            "confianza": clasificacion.get("confianza"),
        }
    )
    score = candidato.get("score")
    if isinstance(score, Mapping):
        datos.update(_sin_nulos({"puntaje": score.get("score"), "banda": score.get("decision_umbral")}))
    return datos or None


def _vehiculo(candidato: Mapping[str, object]) -> dict[str, object] | None:
    vehiculo = candidato.get("vehiculo")
    if not isinstance(vehiculo, Mapping):
        return None
    datos = _sin_nulos(
        {
            "tipo_vehiculo": vehiculo.get("tipo"),
            "placa": vehiculo.get("placa"),
            "placa_legible": vehiculo.get("placa_legible"),
            "marca": vehiculo.get("marca"),
            "color": vehiculo.get("color"),
        }
    )
    return datos or None


def procesar_avisos_pendientes(
    *,
    repositorio: RepositorioAvisosWorker,
    publicador: PublicadorAviso,
    lote: int = LOTE_POR_DEFECTO,
    log: logging.Logger | None = None,
) -> dict[str, int]:
    """Publica los avisos pendientes vencidos y registra cada intento; nunca propaga el fallo de uno a los demás."""
    log = log or _log
    contadores = {"procesados": 0, "enviados": 0, "no_enviados": 0, "errores": 0}
    destino, url = _destino(repositorio.configuracion())
    for aviso in repositorio.avisos_pendientes(lote):
        contadores["procesados"] += 1
        try:
            if aviso.firma_b64 is None:
                # Sin firma no se transmite un cuerpo; se consume el intento y la base cierra a no_enviado al tercero.
                fila = repositorio.registrar_intento(aviso.aviso_id, None, False, "firma_no_disponible")
            else:
                cuerpo = cuerpo_canonico(aviso.cuerpo)
                ok, status, error = publicador.publicar(
                    destino,
                    url,
                    cuerpo,
                    aviso_id=str(aviso.aviso_id),
                    firma_b64=aviso.firma_b64,
                    kid=aviso.kid or "",
                    huella=aviso.huella or "",
                    hash_cuerpo=aviso.hash_cuerpo,
                )
                fila = repositorio.registrar_intento(aviso.aviso_id, status, ok, error)
            if fila.resultado == "enviado":
                contadores["enviados"] += 1
            elif fila.resultado == "no_enviado":
                contadores["no_enviados"] += 1
        except Exception as exc:  # noqa: BLE001 — un aviso no tumba el lote (p. ej. `aviso_cerrado` de otro worker)
            contadores["errores"] += 1
            log.warning("aviso_no_procesado aviso_id=%s causa=%s", aviso.aviso_id, describir_error(exc))
    return contadores


def reconciliar_avisos(
    *,
    repositorio: RepositorioAvisosWorker,
    firmador: object | None,
    huella: object,
    lote: int = LOTE_POR_DEFECTO,
    log: logging.Logger | None = None,
) -> dict[str, int]:
    """Crea el aviso pendiente de las decisiones notificables que quedaron sin él (idempotente)."""
    log = log or _log
    creados = 0
    destino, url = _destino(repositorio.configuracion())
    for candidato in repositorio.candidatos_reconciliacion(lote):
        estado = str(candidato.get("estado_notificado") or "")
        if not es_notificable(estado):
            continue
        try:
            aviso = asesor_aviso(
                reporte_id=UUID(str(candidato["reporte_id"])),
                numero_expediente=str(candidato["numero_expediente"]),
                estado_reporte=estado,
                decidido_en=_instante(candidato["decidido_en"]),
                evento_id=int(candidato["evento_id"]),  # type: ignore[arg-type]
                secuencia=int(candidato["secuencia"]),  # type: ignore[arg-type]
                hash_evento=str(candidato["hash_evento"]),
                destino=destino,
                url=url,
                repositorio=repositorio,
                firmador=firmador,
                huella=huella,
                codigo_confirmado=candidato.get("codigo_confirmado"),
                categoria_motivo=candidato.get("categoria_motivo"),
                recomendacion=_recomendacion(candidato),
                vehiculo=_vehiculo(candidato),
            )
            if aviso is not None:
                creados += 1
        except Exception as exc:  # noqa: BLE001 — un candidato no tumba la reconciliación
            log.warning(
                "reconciliacion_aviso_fallida reporte_id=%s causa=%s",
                candidato.get("reporte_id"),
                describir_error(exc),
            )
    return {"creados": creados}


def ejecutar_ciclo_avisos(
    *,
    repositorio: RepositorioAvisosWorker,
    publicador: PublicadorAviso,
    firmador: object | None,
    huella: object,
    lote: int = LOTE_POR_DEFECTO,
    log: logging.Logger | None = None,
) -> dict[str, int]:
    """Reconcilia lo faltante y luego reintenta lo pendiente; un solo punto de entrada para el loop del worker."""
    recon = reconciliar_avisos(repositorio=repositorio, firmador=firmador, huella=huella, lote=lote, log=log)
    proceso = procesar_avisos_pendientes(repositorio=repositorio, publicador=publicador, lote=lote, log=log)
    return {**recon, **proceso}


__all__ = [
    "CONFIG_POR_DEFECTO",
    "LOTE_POR_DEFECTO",
    "PublicadorAviso",
    "RepositorioAvisosWorker",
    "ejecutar_ciclo_avisos",
    "procesar_avisos_pendientes",
    "reconciliar_avisos",
]