"""Integración con Innti/SSDD/Dei: los casos de uso que exponen las tools MCP y el espejo REST `/v1/integracion/*`.

La api key solo se compara en `autenticar_cliente_integracion()` (forma `qtp_<64 hex>` o `api_key_invalida` sin tocar
la base). Cada caso de uso exige su scope, minimiza según `datos_personales:leer`, valida la salida contra su contrato
(`additionalProperties: false` es la barrera contra un campo con datos personales) y deja **una** fila de auditoría por
invocación (`actor_tipo = 'integracion'`, `cliente_integracion_id`, `resultado`, `duracion_ms`, `detalle` sin datos
personales). `consultar_expediente`, `listar_reportes`, `estadisticas` y `decidir_integracion` solo emiten códigos de
`CATALOGO`; `verificar_integridad_integracion` audita con el código de `CATALOGO` y propaga el de la verificación
pública, que la ruta REST y la tool traducen con `al_catalogo` (idempotente sobre códigos del catálogo).

Decidir exige dos identidades (DA-42): la api key con `expedientes:decidir` y el JWT verificado de un validador humano
(`Usuario`); `validador_ref` es una etiqueta del integrador que solo viaja en la auditoría.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import timedelta
from typing import TypeVar
from uuid import UUID

from pydantic import ValidationError

from qtpillo_dominio.casos_uso.comun import auditar_sin_fallar, milisegundos
from qtpillo_dominio.casos_uso.decisiones import OBJETO_DECISION, _firmar, _sellar
from qtpillo_dominio.casos_uso.verificacion import PATRON_EXPEDIENTE, verificar_expediente
from qtpillo_dominio.errores import ErrorDominio, TipoError
from qtpillo_dominio.identidad import ClienteIntegracion, Usuario
from qtpillo_dominio.modelos import (
    Cursor,
    DecisionIntegracionV1,
    DecisionSolicitudV1,
    EstadisticasIntegracionV1,
    ExpedienteIntegracionV1,
    FiltrosListado,
    ListadoReportesV1,
    RegistroAuditoria,
    VerificacionExpedienteV1,
    a_iso8601,
    a_minuto_utc,
)
from qtpillo_dominio.puertos import Auditor, CalendarioSellos, FirmadorEventos, Huella, Reloj, RepositorioServicio

PATRON_API_KEY = re.compile(r"^qtp_[0-9a-f]{64}$")
PATRON_PLACA = re.compile(r"^[A-Z]{3}[0-9A-Z]{3}$")
PATRON_CODIGO = re.compile(r"^[A-H][.][0-9]{2}$")
PATRON_VALIDADOR_REF = re.compile(r"^[A-Za-z0-9._:-]{1,80}$")
PATRON_CIUDAD = re.compile(r"^[^\x00-\x1f\x7f]{1,80}$")

SCOPE_INTEGRIDAD = "integridad:verificar"
SCOPE_LEER = "expedientes:leer"
SCOPE_DECIDIR = "expedientes:decidir"
SCOPE_ESTADISTICAS = "estadisticas:leer"
SCOPE_DATOS_PERSONALES = "datos_personales:leer"

ACCION_INTEGRIDAD = "integracion.integridad_consultada"
ACCION_EXPEDIENTE = "integracion.expediente_consultado"
ACCION_LISTADO = "integracion.reportes_listados"
ACCION_ESTADISTICAS = "integracion.estadisticas_consultadas"
ACCION_DECISION = "integracion.decision_registrada"

LIMITE_POR_DEFECTO = 20
LIMITE_MAXIMO = 100
ORIGENES = ("real", "simulado")
ACCIONES_INTEGRACION = ("aprobar", "rechazar")
ESTADOS_REPORTE = frozenset(
    {"recibido", "en_analisis", "error_analisis", "descartado", "en_revision", "aprobado", "rechazado", "devuelto",
     "duplicado", "purgado"}
)

# Catálogo cerrado (contrato con el servidor MCP y la consola): code → tipo. Ningún otro code sale de estos casos de uso.
CATALOGO: Mapping[str, TipoError] = {
    "api_key_invalida": "no_autenticado",
    "scope_insuficiente": "prohibido",
    "expediente_inexistente": "no_encontrado",
    "decision_estado_invalido": "conflicto",
    "limite_llamadas": "limite",
    "validador_invalido": "prohibido",
    "contrato_invalido": "invalido",
    "decision_autoevaluacion": "prohibido",
    "confirmacion_requerida": "conflicto",
    "confirmacion_rechazada": "prohibido",
    "error_interno": "dependencia",
}
# Códigos de los adaptadores y de la base → catálogo. Lo no listado es `error_interno`.
_TRADUCCION_COMUN: Mapping[str, str] = {
    "expediente_no_encontrado": "expediente_inexistente",
    "reporte_no_encontrado": "expediente_inexistente",
    "decision_solicitud_invalida": "contrato_invalido",
}
_TRADUCCION_DECISION: Mapping[str, str] = {
    **_TRADUCCION_COMUN,
    "decision_sin_identidad": "validador_invalido",
    "decision_no_autorizada": "validador_invalido",
    "token_invalido": "validador_invalido",
    "acceso_denegado": "validador_invalido",
    "score_desactualizado": "decision_estado_invalido",
    "decision_duplicada": "decision_estado_invalido",
}

T = TypeVar("T")


def error_catalogo(code: str) -> ErrorDominio:
    return ErrorDominio(code, CATALOGO[code])


def al_catalogo(exc: BaseException, traduccion: Mapping[str, str] = _TRADUCCION_COMUN) -> ErrorDominio:
    """Error del catálogo equivalente; cualquier cosa no prevista es `error_interno` (sin detalle ni texto de la base)."""
    if isinstance(exc, ErrorDominio):
        if exc.code in CATALOGO:
            return exc if exc.tipo == CATALOGO[exc.code] else error_catalogo(exc.code)
        return error_catalogo(traduccion.get(exc.code, "error_interno"))
    return error_catalogo("error_interno")


def enmascarar_placa(placa: str | None) -> str | None:
    """`ABC123` → `ABC***`; lo que no tenga forma de placa colombiana no sale."""
    if not isinstance(placa, str) or not PATRON_PLACA.fullmatch(placa):
        return None
    return placa[:3] + "***"


# ----------------------------------------------------------------------------- existentes


def autenticar_cliente(api_key: str, *, servicio: RepositorioServicio) -> ClienteIntegracion:
    """Cliente de integración por api key; formato inválido o clave desconocida → `api_key_invalida`."""
    if not PATRON_API_KEY.fullmatch(api_key):
        raise ErrorDominio("api_key_invalida", "no_autenticado")
    cliente = servicio.autenticar_cliente(api_key)
    if cliente is None:
        raise ErrorDominio("api_key_invalida", "no_autenticado")
    return cliente


def verificar_integridad_integracion(
    cliente: ClienteIntegracion, numero: str, *, servicio: RepositorioServicio, auditor: Auditor
) -> VerificacionExpedienteV1:
    """Espejo REST de la tool `verificar_integridad`: scope `integridad:verificar` y auditoría en todo desenlace."""

    def auditar(resultado: str) -> None:
        auditar_sin_fallar(
            auditor,
            RegistroAuditoria(
                accion=ACCION_INTEGRIDAD, actor_tipo="integracion", resultado=resultado, cliente_integracion_id=cliente.id
            ),
        )

    if not cliente.tiene_scope(SCOPE_INTEGRIDAD):
        auditar("scope_insuficiente")
        raise ErrorDominio("scope_insuficiente", "prohibido")
    try:
        verificacion = verificar_expediente(numero, servicio=servicio)
    except Exception as exc:  # noqa: BLE001 — la fila guarda el code del catálogo; la excepción sigue su curso
        auditar(al_catalogo(exc).code)
        raise
    auditar("ok")
    return verificacion


# ----------------------------------------------------------------------------- ejecución auditada


class _Invocacion:
    """Una invocación de integración: acumula el `detalle` y deja exactamente una fila de auditoría al cerrar."""

    def __init__(self, cliente: ClienteIntegracion, accion: str, *, auditor: Auditor, reloj: Reloj) -> None:
        self.cliente = cliente
        self.accion = accion
        self.auditor = auditor
        self.reloj = reloj
        self.inicio = reloj.ahora()
        self.detalle: dict[str, object] = {}
        self.actor_id: UUID | None = None
        self.reporte_id: UUID | None = None
        self.objeto: tuple[str, UUID] | None = None

    def exigir(self, scope: str) -> None:
        if not self.cliente.tiene_scope(scope):
            raise error_catalogo("scope_insuficiente")

    def ejecutar(self, cuerpo: Callable[[], T], traduccion: Mapping[str, str] = _TRADUCCION_COMUN) -> T:
        try:
            resultado = cuerpo()
        except Exception as exc:  # noqa: BLE001 — todo desenlace se audita y sale como código del catálogo
            error = al_catalogo(exc, traduccion)
            self._auditar(error.code)
            raise error from exc
        self._auditar("ok")
        return resultado

    def _auditar(self, resultado: str) -> None:
        auditar_sin_fallar(
            self.auditor,
            RegistroAuditoria(
                accion=self.accion,
                actor_tipo="integracion",
                resultado=resultado,
                actor_id=self.actor_id,
                cliente_integracion_id=self.cliente.id,
                detalle=self.detalle,
                duracion_ms=milisegundos(self.inicio, self.reloj.ahora()),
                reporte_id=self.reporte_id,
                objeto_tipo=None if self.objeto is None else self.objeto[0],
                objeto_id=None if self.objeto is None else self.objeto[1],
            ),
        )


def _validar_contrato(modelo: type[T], datos: Mapping[str, object]) -> T:
    try:
        return modelo.model_validate(datos)  # type: ignore[attr-defined]
    except (ValidationError, ValueError, TypeError) as exc:
        raise error_catalogo("error_interno") from exc


def _numero_valido(numero: object) -> str:
    if not isinstance(numero, str) or not PATRON_EXPEDIENTE.fullmatch(numero):
        raise error_catalogo("contrato_invalido")
    return numero


# ----------------------------------------------------------------------------- E1–E3 consultar_expediente


def _mapa(valor: object) -> Mapping[str, object] | None:
    return valor if isinstance(valor, Mapping) else None


def _proyectar_expediente(fila: Mapping[str, object], *, datos_personales: bool, consultado_en: str) -> dict[str, object]:
    """Lista blanca campo a campo: nada que no esté aquí llega al contrato, venga lo que venga de la base."""
    analisis = _mapa(fila.get("analisis")) or {}
    clasificacion = _mapa(fila.get("clasificacion"))
    score = _mapa(fila.get("score"))
    vehiculo = _mapa(fila.get("vehiculo"))
    decision = _mapa(fila.get("decision"))
    cadena = _mapa(fila.get("cadena")) or {}
    evidencias = fila.get("evidencias") or []
    lat, lon = fila.get("latitud"), fila.get("longitud")
    placa = vehiculo.get("placa") if vehiculo else None
    return {
        "numero_expediente": fila.get("numero_expediente"),
        "estado": fila.get("estado"),
        "ciudad": fila.get("ciudad"),
        "recibido_en": a_minuto_utc(fila.get("recibido_en")),  # type: ignore[arg-type]
        "capturado_en": a_minuto_utc(fila.get("capturado_en")),  # type: ignore[arg-type]
        "analisis": {c: analisis.get(c) for c in ("version", "estado", "origen_dato")},
        "clasificacion": None
        if clasificacion is None
        else {c: clasificacion.get(c) for c in ("fuente", "codigo", "literal", "confianza")},
        "score": None
        if score is None
        else {
            **{c: score.get(c) for c in ("score", "decision_umbral", "umbral_bajo", "umbral_alto", "revision_sugerida")},
            "calculado_en": a_minuto_utc(score.get("calculado_en")),  # type: ignore[arg-type]
        },
        "vehiculo": None
        if vehiculo is None
        else {
            "tipo": vehiculo.get("tipo"),
            "placa": placa if datos_personales else enmascarar_placa(placa),  # type: ignore[arg-type]
            "placa_legible": vehiculo.get("placa_legible"),
        },
        "ubicacion": {"lat": lat, "lon": lon} if datos_personales and lat is not None and lon is not None else None,
        "decision": None
        if decision is None
        else {
            **{c: decision.get(c) for c in ("accion", "codigo_confirmado", "categoria_motivo", "via")},
            "creado_en": a_minuto_utc(decision.get("creado_en")),  # type: ignore[arg-type]
        },
        "evidencias": [
            {c: e.get(c) for c in ("id", "tipo", "orden", "sha256", "purgada")}
            for e in evidencias  # type: ignore[union-attr]
            if isinstance(e, Mapping)
        ],
        "cadena": {c: cadena.get(c) for c in ("integra", "eventos", "hash_cabeza")},
        "consultado_en": consultado_en,
    }


def consultar_expediente(
    cliente: ClienteIntegracion, numero: str, *, servicio: RepositorioServicio, auditor: Auditor, reloj: Reloj
) -> ExpedienteIntegracionV1:
    """Tool `consultar_expediente` / `GET /v1/integracion/expedientes/{numero}` (scope `expedientes:leer`)."""
    invocacion = _Invocacion(cliente, ACCION_EXPEDIENTE, auditor=auditor, reloj=reloj)
    if isinstance(numero, str) and PATRON_EXPEDIENTE.fullmatch(numero):
        invocacion.detalle["numero_expediente"] = numero

    def cuerpo() -> ExpedienteIntegracionV1:
        invocacion.exigir(SCOPE_LEER)
        valido = _numero_valido(numero)
        fila = servicio.expediente_integracion(valido)
        if fila is None:
            raise error_catalogo("expediente_inexistente")
        try:
            datos = _proyectar_expediente(
                fila,
                datos_personales=cliente.tiene_scope(SCOPE_DATOS_PERSONALES),
                consultado_en=a_iso8601(reloj.ahora()),
            )
        except (ValueError, TypeError, AttributeError) as exc:
            raise error_catalogo("error_interno") from exc
        return _validar_contrato(ExpedienteIntegracionV1, datos)

    return invocacion.ejecutar(cuerpo)


# ----------------------------------------------------------------------------- E4 listar_reportes


def _validar_filtros(filtros: FiltrosListado) -> None:
    if not isinstance(filtros, FiltrosListado):
        raise error_catalogo("contrato_invalido")
    if filtros.estados is not None and (
        not filtros.estados or any(not isinstance(e, str) or e not in ESTADOS_REPORTE for e in filtros.estados)
    ):
        raise error_catalogo("contrato_invalido")
    if filtros.ciudad is not None and (not isinstance(filtros.ciudad, str) or not PATRON_CIUDAD.fullmatch(filtros.ciudad)):
        raise error_catalogo("contrato_invalido")
    if filtros.codigo_infraccion is not None and (
        not isinstance(filtros.codigo_infraccion, str) or not PATRON_CODIGO.fullmatch(filtros.codigo_infraccion)
    ):
        raise error_catalogo("contrato_invalido")
    for instante_filtro in (filtros.desde, filtros.hasta):
        if instante_filtro is not None and (instante_filtro.tzinfo is None or instante_filtro.utcoffset() is None):
            raise error_catalogo("contrato_invalido")
    if filtros.desde is not None and filtros.hasta is not None and filtros.desde > filtros.hasta:
        raise error_catalogo("contrato_invalido")


def _limite_valido(limite: object) -> int:
    if isinstance(limite, bool) or not isinstance(limite, int) or not 1 <= limite <= LIMITE_MAXIMO:
        raise error_catalogo("contrato_invalido")
    return limite


def listar_reportes(
    cliente: ClienteIntegracion,
    filtros: FiltrosListado,
    limite: int = LIMITE_POR_DEFECTO,
    cursor: str | None = None,
    *,
    servicio: RepositorioServicio,
    auditor: Auditor,
    reloj: Reloj,
) -> ListadoReportesV1:
    """Tool `listar_reportes` / `GET /v1/integracion/reportes` (scope `expedientes:leer`); sin placa ni ubicación."""
    invocacion = _Invocacion(cliente, ACCION_LISTADO, auditor=auditor, reloj=reloj)

    def cuerpo() -> ListadoReportesV1:
        invocacion.exigir(SCOPE_LEER)
        tope = _limite_valido(limite)
        invocacion.detalle["limite"] = tope
        _validar_filtros(filtros)
        posicion: Cursor | None = None
        if cursor is not None:
            try:
                posicion = Cursor.desde_texto(cursor)
            except (ValueError, TypeError) as exc:
                raise error_catalogo("contrato_invalido") from exc
        filas = list(servicio.listar_reportes(filtros, tope + 1, posicion))
        pagina, hay_mas = filas[:tope], len(filas) > tope
        try:
            items = [
                {
                    "numero_expediente": f.get("numero_expediente"),
                    "estado": f.get("estado"),
                    "ciudad": f.get("ciudad"),
                    "recibido_en": a_minuto_utc(f.get("recibido_en")),  # type: ignore[arg-type]
                    "codigo_infraccion": f.get("codigo_infraccion"),
                    "score": f.get("score"),
                    "decision_umbral": f.get("decision_umbral"),
                }
                for f in pagina
            ]
            siguiente = None
            if hay_mas and pagina:
                ultimo = pagina[-1]
                siguiente = Cursor(recibido_en=ultimo["recibido_en"], id=UUID(str(ultimo["id"]))).a_texto()  # type: ignore[arg-type]
        except (ValueError, TypeError, KeyError, AttributeError) as exc:
            raise error_catalogo("error_interno") from exc
        invocacion.detalle["items"] = len(items)
        return _validar_contrato(ListadoReportesV1, {"items": items, "limite": tope, "siguiente_cursor": siguiente})

    return invocacion.ejecutar(cuerpo)


# ----------------------------------------------------------------------------- E5 estadisticas


def estadisticas(
    cliente: ClienteIntegracion, origen: str, *, servicio: RepositorioServicio, auditor: Auditor, reloj: Reloj
) -> EstadisticasIntegracionV1:
    """Tool `estadisticas` / `GET /v1/integracion/estadisticas` (scope `estadisticas:leer`); un solo origen, nunca mixto."""
    invocacion = _Invocacion(cliente, ACCION_ESTADISTICAS, auditor=auditor, reloj=reloj)

    def cuerpo() -> EstadisticasIntegracionV1:
        invocacion.exigir(SCOPE_ESTADISTICAS)
        if origen not in ORIGENES:
            raise error_catalogo("contrato_invalido")
        invocacion.detalle["origen"] = origen
        datos = servicio.estadisticas(origen)
        if not isinstance(datos, Mapping):
            raise error_catalogo("error_interno")
        return _validar_contrato(
            EstadisticasIntegracionV1,
            {
                "origen": origen,
                "generado_en": a_iso8601(reloj.ahora()),
                "cobertura": datos.get("cobertura"),
                "metricas": datos.get("metricas") if origen == "real" else None,
                "conteos": datos.get("conteos"),
            },
        )

    return invocacion.ejecutar(cuerpo)


# ----------------------------------------------------------------------------- E6–E8 decidir_integracion


def hash_solicitud(solicitud: DecisionSolicitudV1, *, huella: Huella) -> str:
    """SHA-256 del `DecisionSolicitudV1` canónico (claves ordenadas por el modelo, sin `None`)."""
    return huella.sha256_hex(solicitud.model_dump_json(exclude_none=True).encode("utf-8"))


@dataclass(frozen=True)
class ConfirmacionOperacion:
    """Intento exacto ya confirmado por la persona: `decidir_integracion` lo consume en la transacción de la decisión."""

    cuerpo_hash: str
    vigencia: timedelta


def exigir_confirmacion(
    usuario: Usuario | None,
    cliente: ClienteIntegracion,
    numero: str,
    solicitud: DecisionSolicitudV1,
    *,
    servicio: RepositorioServicio,
    huella: Huella,
    reloj: Reloj,
    vigencia: timedelta,
) -> ConfirmacionOperacion | None:
    """Guarda previa a `decidir_integracion` en el canal OpenCode (confirmación humana por operación).

    - Sin identidad o anónima no se pide confirmación (`None`): la decisión fallará con `validador_invalido`.
    - `confirmada` (vigente) o `aplicada` dejan continuar con la `ConfirmacionOperacion` del intento exacto; la base la
      consume (o comprueba que cubre la repetición idempotente) en la misma transacción que la decisión.
    - `cancelada` → `confirmacion_rechazada` (403).
    - Pendiente/vencida/inexistente → crea la pendiente y devuelve `confirmacion_requerida` (409).
    Nunca escribe `decisiones` ni custodia y nunca consume la confirmación.
    """
    if usuario is None or usuario.anonimo:
        return None
    accion = solicitud.accion
    cuerpo_hash = hash_solicitud(solicitud, huella=huella)
    estado = servicio.confirmacion_resolver(usuario.uid, cliente.id, numero, accion, cuerpo_hash)
    if estado in ("confirmada", "aplicada"):
        return ConfirmacionOperacion(cuerpo_hash=cuerpo_hash, vigencia=vigencia)
    if estado == "cancelada":
        raise error_catalogo("confirmacion_rechazada")
    servicio.confirmacion_solicitar(
        usuario.uid, cliente.id, numero, accion, cuerpo_hash, reloj.ahora() + vigencia
    )
    raise error_catalogo("confirmacion_requerida")


class _Recolector:
    """Recoge las constancias de firma y sello para resumirlas en la única fila de la invocación (E10)."""

    def __init__(self) -> None:
        self.registros: list[RegistroAuditoria] = []

    def auditar(self, registro: RegistroAuditoria) -> None:
        self.registros.append(registro)


def decidir_integracion(
    cliente: ClienteIntegracion,
    usuario: Usuario | None,
    numero: str,
    solicitud: DecisionSolicitudV1,
    validador_ref: str | None,
    *,
    servicio: RepositorioServicio,
    firmador: FirmadorEventos | None,
    calendario: CalendarioSellos | None,
    reloj: Reloj,
    auditor: Auditor,
    huella: Huella,
    confirmacion: ConfirmacionOperacion | None = None,
) -> DecisionIntegracionV1:
    """Tools `aprobar`/`rechazar` y `POST /v1/integracion/expedientes/{numero}/decisiones`.

    `usuario` es el validador humano ya verificado por la fachada (JWKS); `None` = JWT ausente o inválido →
    `validador_invalido`. La base inserta con `via = 'mcp'` y `validador_id = auth.uid()`; firma y sello solo con
    `repetida = false` y nunca deshacen la decisión.

    Con `confirmacion` (canal OpenCode) la decisión y la confirmación van en la misma transacción
    (`registrar_decision_mcp_confirmada`). Si la base responde `confirmacion_requerida` (la confirmación venció o ya
    cubrió otra decisión), se deja una pendiente nueva para que la persona confirme y el código se propaga.
    """
    invocacion = _Invocacion(cliente, ACCION_DECISION, auditor=auditor, reloj=reloj)
    if usuario is not None and not usuario.anonimo:
        invocacion.actor_id = usuario.uid
    if isinstance(numero, str) and PATRON_EXPEDIENTE.fullmatch(numero):
        invocacion.detalle["numero_expediente"] = numero
    accion = getattr(solicitud, "accion", None)
    if accion in ACCIONES_INTEGRACION:
        invocacion.detalle["accion"] = accion

    def cuerpo() -> DecisionIntegracionV1:
        invocacion.exigir(SCOPE_DECIDIR)
        if usuario is None or usuario.anonimo:
            raise error_catalogo("validador_invalido")
        valido = _numero_valido(numero)
        if not isinstance(solicitud, DecisionSolicitudV1) or solicitud.accion not in ACCIONES_INTEGRACION:
            raise error_catalogo("contrato_invalido")
        if validador_ref is not None and (
            not isinstance(validador_ref, str) or not PATRON_VALIDADOR_REF.fullmatch(validador_ref)
        ):
            raise error_catalogo("contrato_invalido")
        invocacion.detalle["hash_motivo"] = huella.sha256_hex(solicitud.motivo.encode("utf-8"))
        if validador_ref is not None:
            invocacion.detalle["validador_ref"] = validador_ref

        reporte_id = servicio.reporte_id_por_numero(valido)
        if reporte_id is None:
            raise error_catalogo("expediente_inexistente")
        invocacion.reporte_id = reporte_id
        datos = solicitud.model_dump(mode="json", exclude_none=True)
        if confirmacion is None:
            base = servicio.registrar_decision_mcp(usuario, reporte_id, datos, cliente.id)
        else:
            try:
                base = servicio.registrar_decision_mcp_confirmada(
                    usuario, reporte_id, datos, cliente.id, valido, confirmacion.cuerpo_hash
                )
            except ErrorDominio as exc:
                if exc.code == "confirmacion_requerida":
                    servicio.confirmacion_solicitar(
                        usuario.uid, cliente.id, valido, solicitud.accion, confirmacion.cuerpo_hash,
                        reloj.ahora() + confirmacion.vigencia,
                    )
                raise
        # La única fila de la invocación (E10) resume la decisión, su evento firmado y el sello solicitado.
        if isinstance(base.decision_id, UUID):
            invocacion.objeto = (OBJETO_DECISION, base.decision_id)
        invocacion.detalle["evento_id"] = base.evento.id
        invocacion.detalle["repetida"] = base.repetida
        if base.repetida:
            invocacion.detalle["firma"], invocacion.detalle["sello"] = "omitida", "omitido"
        else:
            constancias = _Recolector()
            firma = _firmar(base, reporte_id, usuario, servicio=servicio, firmador=firmador, reloj=reloj, auditor=constancias)
            sello = _sellar(base, reporte_id, usuario, servicio=servicio, calendario=calendario, reloj=reloj, auditor=constancias)
            invocacion.detalle["firma"], invocacion.detalle["sello"] = firma.estado, sello.estado
            sello_id = sello.model_dump(mode="json")["sello_id"]
            if sello_id is not None:
                invocacion.detalle["sello_id"] = sello_id
        try:
            creado_en = a_iso8601(base.creado_en)
        except ValueError as exc:
            raise error_catalogo("error_interno") from exc
        return _validar_contrato(
            DecisionIntegracionV1,
            {
                "decision_id": str(base.decision_id),
                "reporte_id": str(reporte_id),
                "numero_expediente": valido,
                "accion": solicitud.accion,
                "estado_reporte": base.estado_reporte,
                "creado_en": creado_en,
                "custodia": {"evento_id": base.evento.id, "secuencia": base.evento.secuencia, "hash": base.evento.hash},
                "repetida": base.repetida,
            },
        )

    return invocacion.ejecutar(cuerpo, _TRADUCCION_DECISION)


__all__ = [
    "ACCION_DECISION",
    "ACCION_ESTADISTICAS",
    "ACCION_EXPEDIENTE",
    "ACCION_INTEGRIDAD",
    "ACCION_LISTADO",
    "ACCIONES_INTEGRACION",
    "CATALOGO",
    "LIMITE_MAXIMO",
    "LIMITE_POR_DEFECTO",
    "ORIGENES",
    "PATRON_API_KEY",
    "PATRON_VALIDADOR_REF",
    "SCOPE_DATOS_PERSONALES",
    "SCOPE_DECIDIR",
    "SCOPE_ESTADISTICAS",
    "SCOPE_INTEGRIDAD",
    "SCOPE_LEER",
    "ConfirmacionOperacion",
    "Cursor",
    "FiltrosListado",
    "al_catalogo",
    "autenticar_cliente",
    "consultar_expediente",
    "decidir_integracion",
    "enmascarar_placa",
    "error_catalogo",
    "estadisticas",
    "exigir_confirmacion",
    "hash_solicitud",
    "listar_reportes",
    "verificar_integridad_integracion",
]
