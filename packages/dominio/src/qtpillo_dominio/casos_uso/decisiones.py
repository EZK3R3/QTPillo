"""E4: decisión humana, firma Ed25519 del evento y sello OTS (§6.1; DA-22, DA-23, DA-36).

Orden fijo: (1) `registrar_decision` es la única llamada cuyo error llega al cliente; (2) la firma y (3) el sello
son posteriores y sus fallos quedan visibles como `firma.estado = pendiente` o `sello.estado = no_solicitado`,
nunca deshacen la decisión (una decisión humana no se revierte por un fallo técnico). (4) Auditoría de cada paso:
las filas de firma llevan `reporte_id` y el objeto `decision` (el evento firmado va en `detalle.evento_id`, que es
bigint y no cabe en `objeto_id`); la del sello lleva `reporte_id` y el objeto `sello` con su id. Nunca la firma.
"""

from __future__ import annotations

from uuid import UUID

from pydantic import ValidationError

from qtpillo_dominio.casos_uso.comun import auditar_sin_fallar, milisegundos
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario
from qtpillo_dominio.modelos import (
    CustodiaDecision,
    DecisionBase,
    DecisionRegistradaV1,
    DecisionSolicitudV1,
    FirmaDecision,
    RegistroAuditoria,
    ResultadoCalendario,
    SelloDecision,
    a_iso8601,
)
from qtpillo_dominio.puertos import Auditor, CalendarioSellos, FirmadorEventos, Reloj, RepositorioServicio

CLAVES_DETALLE_SELLO = frozenset({"calendario", "http_status", "error"})
PROVEEDOR_SELLO = "opentimestamps"
OBJETO_DECISION = "decision"
OBJETO_SELLO = "sello"


def registrar_decision(
    usuario: Usuario,
    reporte_id: UUID,
    solicitud: DecisionSolicitudV1,
    *,
    servicio: RepositorioServicio,
    firmador: FirmadorEventos | None,
    calendario: CalendarioSellos | None,
    reloj: Reloj,
) -> DecisionRegistradaV1:
    """Registra la decisión por `registrar_decision_api` con los claims del validador; luego firma y sella."""
    base = servicio.registrar_decision(usuario, reporte_id, solicitud.model_dump(mode="json", exclude_none=True))
    firma = _firmar(base, reporte_id, usuario, servicio=servicio, firmador=firmador, reloj=reloj)
    sello = _sellar(base, reporte_id, usuario, servicio=servicio, calendario=calendario, reloj=reloj)
    try:
        return DecisionRegistradaV1(
            decision_id=str(base.decision_id),
            reporte_id=str(reporte_id),
            accion=solicitud.accion,
            estado_reporte=base.estado_reporte,
            creado_en=a_iso8601(base.creado_en),
            custodia=CustodiaDecision(evento_id=base.evento.id, secuencia=base.evento.secuencia, hash=base.evento.hash),
            firma=firma,
            sello=sello,
        )
    except ValidationError as exc:
        raise ErrorDominio("respuesta_invalida", "dependencia") from exc


def _pendiente(motivo: str, *, clave_firma_id: UUID | None = None, huella: str | None = None) -> FirmaDecision:
    return FirmaDecision(
        estado="pendiente",
        motivo=motivo,  # type: ignore[arg-type]
        clave_firma_id=None if clave_firma_id is None else str(clave_firma_id),
        huella=huella,
    )


def _firmar(
    base: DecisionBase,
    reporte_id: UUID,
    usuario: Usuario,
    *,
    servicio: RepositorioServicio,
    firmador: FirmadorEventos | None,
    reloj: Reloj,
    auditor: Auditor | None = None,
) -> FirmaDecision:
    """Ed25519 sobre los 64 hex del hash cabeza; `custodia_inmutable` con el evento ya firmado cuenta como firmada.

    La constancia va a `auditor` (por defecto, `servicio`); la integración la recoge en su única fila (E10).
    """
    inicio = reloj.ahora()
    if firmador is None:
        firma = _pendiente("clave_no_configurada")
    else:
        huella = firmador.huella
        clave_id: UUID | None = None
        try:
            clave_id = servicio.clave_firma_vigente(huella)
            if clave_id is None:
                firma = _pendiente("clave_no_registrada", huella=huella)
            else:
                firma_bytes = firmador.firmar(base.evento.hash.encode("ascii"))
                try:
                    servicio.firmar_evento(base.evento.id, clave_id, firma_bytes)
                    firmada = True
                except ErrorDominio as exc:
                    if exc.code != "custodia_inmutable":
                        raise
                    firmada = servicio.evento_firmado(base.evento.id)
                if firmada:
                    firma = FirmaDecision(estado="firmada", motivo=None, clave_firma_id=str(clave_id), huella=huella)
                else:
                    firma = _pendiente("error_firma", clave_firma_id=clave_id, huella=huella)
        except Exception:  # noqa: BLE001 — la firma nunca deshace la decisión
            firma = _pendiente("error_firma", clave_firma_id=clave_id, huella=huella)

    firmada = firma.estado == "firmada"
    detalle: dict[str, object] = {"evento_id": base.evento.id, "secuencia": base.evento.secuencia}
    clave_firma_id = firma.model_dump(mode="json")["clave_firma_id"]
    if clave_firma_id is not None:
        detalle["clave_firma_id"] = clave_firma_id
    if not firmada:
        detalle["motivo"] = firma.motivo
    auditar_sin_fallar(
        servicio if auditor is None else auditor,
        RegistroAuditoria(
            accion="api.decision_firmada" if firmada else "api.firma_pendiente",
            actor_tipo="sistema",
            resultado="ok" if firmada else "pendiente",
            actor_id=usuario.uid,
            detalle=detalle,
            duracion_ms=milisegundos(inicio, reloj.ahora()),
            reporte_id=reporte_id,
            objeto_tipo=OBJETO_DECISION,
            objeto_id=base.decision_id,
        ),
    )
    return firma


def _sellar(
    base: DecisionBase,
    reporte_id: UUID,
    usuario: Usuario,
    *,
    servicio: RepositorioServicio,
    calendario: CalendarioSellos | None,
    reloj: Reloj,
    auditor: Auditor | None = None,
) -> SelloDecision:
    """Envía el hash al calendario fuera de transacción y deja la fila `pendiente` en `sellos_tiempo`; la confirma el worker."""
    if calendario is None:
        return SelloDecision(estado="no_solicitado", sello_id=None, proveedor=None, enviado_a_calendario=False)

    inicio = reloj.ahora()
    try:
        resultado = calendario.enviar(base.evento.hash)
    except Exception:  # noqa: BLE001 — calendario caído: se solicita el sello sin prueba
        resultado = ResultadoCalendario(prueba=None, detalle={"error": "calendario_no_disponible"})
    enviado = resultado.prueba is not None
    detalle = {clave: valor for clave, valor in resultado.detalle.items() if clave in CLAVES_DETALLE_SELLO}

    try:
        sello_id = servicio.solicitar_sello(reporte_id, base.evento.hash, resultado.prueba, detalle)
    except Exception:  # noqa: BLE001 — el sello nunca deshace la decisión
        return SelloDecision(estado="no_solicitado", sello_id=None, proveedor=None, enviado_a_calendario=enviado)

    auditar_sin_fallar(
        servicio if auditor is None else auditor,
        RegistroAuditoria(
            accion="api.sello_solicitado",
            actor_tipo="sistema",
            resultado="ok",
            actor_id=usuario.uid,
            detalle={"enviado_a_calendario": enviado, "evento_id": base.evento.id, "decision_id": str(base.decision_id)},
            duracion_ms=milisegundos(inicio, reloj.ahora()),
            reporte_id=reporte_id,
            objeto_tipo=OBJETO_SELLO,
            objeto_id=sello_id,
        ),
    )
    return SelloDecision(estado="pendiente", sello_id=str(sello_id), proveedor=PROVEEDOR_SELLO, enviado_a_calendario=enviado)


__all__ = ["CLAVES_DETALLE_SELLO", "OBJETO_DECISION", "OBJETO_SELLO", "PROVEEDOR_SELLO", "registrar_decision"]
