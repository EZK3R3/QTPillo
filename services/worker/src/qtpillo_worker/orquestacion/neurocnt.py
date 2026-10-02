"""Operación durable NeuroCNT: registro, posesión, tres fases reanudables y cierre.

Reglas únicas que implementa este módulo (plan CA-neurocnt-worker, D5-D11):

- Una transacción por apertura y una por cierre de fase; la red vive afuera.
  Cada escritura fija ``qtpillo.neurocnt_token`` (y ``qtpillo.entorno``).
- La marca de paso es estable (``principal``): al reintentar se reutiliza la fila
  cerrada correcta (extracción ``valida``; consulta ``completada|sin_resultados``;
  evaluación ``con_candidatas|sin_coincidencias|datos_insuficientes``) y nunca se
  reescribe una fase confirmada.
- Regla única de desenlace por fase (núcleo): vacío válido, omisión o fallo. Un
  fallo cierra la ejecución (``fallida_reintentable`` si es transitorio,
  ``fallida_definitiva`` si es de contrato/contenido) y no ejecuta las siguientes.
- Omisiones de proceso: capacidades no resueltas, en orden ``CLAVES_CAPACIDADES``,
  sin duplicados, con el vocabulario cerrado del proceso. La lista del evaluador
  (``respuesta_canonica``) nunca se copia: son dos listas distintas.
- La corrida registra su subtrabajo y lo toma por id (``tomar_de``): nunca
  procesa ni recibe el desenlace de la ejecución de otro análisis.
- La ejecución no completa el análisis transversal; el hook de la corrida
  completa el análisis cuando el subtrabajo quedó en un estado terminal
  (completado o ``fallida_definitiva``, que queda registrado con su propio
  estado) y lo reintenta mientras el subtrabajo siga vivo.
- Sin contenido sensible en eventos, errores ni filas: códigos, conteos,
  versiones y trazas; nunca prompt, respuesta cruda, CoT, placa ni PII.
"""

from __future__ import annotations

import logging
import re
import threading
from dataclasses import dataclass, field
from typing import Any, Callable, Mapping, Sequence
from uuid import uuid4

from qtpillo_clasificador import (
    CLAVES_CAPACIDADES,
    CapacidadesInvalidas,
    ContratoInvalido,
    ConsultaInvalida,
    EvaluacionInvalida,
    FuenteAutorizada,
    HechosInvalidos,
    componer_caso,
    componer_casos_referencia,
    validar_configuracion_casos_referencia,
    componer_solicitud_consulta,
    componer_solicitud_evaluacion,
    componer_solicitud_visual,
    evaluar_normativo,
    extraer_hechos,
    particionar_capacidades,
    validar_resultado_consulta,
)

from ..adaptadores.inferencia.neurocnt_evaluador import (
    CATALOGO_VERSION_NEUROCNT_EVALUADOR,
    CLAVE_MODELO_NEUROCNT_EVALUADOR,
    CONFIANZA_VERSION_NEUROCNT_EVALUADOR,
    PROMPT_VERSION_NEUROCNT_EVALUADOR_V3,
    PROMPT_VERSIONS_NEUROCNT_EVALUADOR_ADMITIDAS,
    SCHEMA_ENTRADA_POR_PROMPT,
    SCHEMA_SALIDA_NEUROCNT_EVALUADOR,
)
from ..adaptadores.inferencia.neurocnt_vlm import (
    CATALOGO_VERSION_NEUROCNT_VLM,
    CLAVE_MODELO_NEUROCNT_VLM,
    CLAVES_CATALOGO,
    LARGO_MOTIVO,
    MAX_MOTIVOS,
    PROMPT_VERSIONS_NEUROCNT_VLM_ADMITIDAS,
    SCHEMA_SALIDA_NEUROCNT_VLM,
)
from ..adaptadores.persistencia.neurocnt import PosesionPerdida
from ..config import ConfiguracionNeuroCNT
from ..errores import describir_error

log = logging.getLogger(__name__)

#: Marca de paso estable por operación lógica; cambiarla rompe el contrato.
PASO_PRINCIPAL = "principal"
#: Derivadas por llamada visual (el manifiesto admite 1..20).
LIMITE_EVIDENCIAS = 20
#: Identidad del trabajo: una clave idempotente por análisis y versión.
CLAVE_IDEMPOTENCIA = "neurocnt:{analisis_id}:v{version}"

#: Versión del aviso que declara la finalidad IA sobre el relato del ciudadano. Solo un reporte cuyo
#: aviso aceptado sea esta versión o posterior autoriza entregar la descripción al evaluador.
VERSION_AVISO_RELATO = "2026-09-v3"

#: Motivos de omisión del proceso (vocabulario cerrado del plan).
FRONTERA_DESHABILITADA = "frontera_deshabilitada"
SIN_DERIVADAS_PROCESABLES = "sin_derivadas_procesables"
SIN_FUENTES_HABILITADAS = "sin_fuentes_habilitadas"
SIN_SOPORTE_NORMATIVO = "sin_soporte_normativo"
SIN_CATALOGO_HABILITADO = "sin_catalogo_habilitado"

#: Desenlace de los casos de referencia de una evaluación (vocabulario cerrado, sin contenido).
CASOS_ENTREGADOS = "casos_referencia_entregados"
CASOS_VERSION_SIN_APARTADO = "casos_referencia_version_sin_apartado"
CASOS_SIN_CONFIGURACION = "casos_referencia_sin_configuracion"
CASOS_APAGADOS = "casos_referencia_apagados"
CASOS_LECTURA_FALLIDA = "casos_referencia_lectura_fallida"
CASOS_FORMA_INVALIDA = "casos_referencia_forma_invalida"
CASOS_SIN_ORIGEN = "casos_referencia_sin_origen"

#: Capacidades que dependen de la frontera visual.
CAPACIDADES_VISUALES = ("hechos_visuales", "casco", "estacionamiento", "bloqueo_calzada")

#: Códigos de la consulta normativa cuyo fallo es transitorio (adaptador web).
CODIGOS_CONSULTA_TRANSITORIOS = frozenset({"conectividad", "http_transitorio"})

_RESPUESTA_VISUAL_VACIA: dict[str, Any] = {
    "schema_version": "neurocnt_hechos_visuales.v1",
    "hechos": [],
}
_RESPUESTA_EVALUACION_FALLIDA: dict[str, Any] = {
    "schema_version": "neurocnt_resultado_normativo.v1",
    "estado": "fallida",
    "candidatas": [],
    "omisiones": [],
}
_RESPUESTA_DATOS_INSUFICIENTES: dict[str, Any] = {
    "schema_version": "neurocnt_resultado_normativo.v1",
    "estado": "datos_insuficientes",
    "candidatas": [],
    "omisiones": [],
}

MENSAJES_OPERACION: dict[str, str] = {
    "cola_vacia": "cola sin trabajos disponibles",
    "completada": "subtrabajo NeuroCNT completado",
    "completada_con_omisiones": "subtrabajo NeuroCNT completado con capacidades omitidas",
    "neurocnt_posesion_invalida": "la posesión del trabajo se perdió; otro ejecutor debe recuperarlo",
    "neurocnt_worker_extraccion_invalida": "la extracción visual no es válida; no se produjeron hechos",
    "neurocnt_worker_consulta_invalida": "el resultado de consulta normativa no es entregable",
    "neurocnt_worker_evaluacion_invalida": "la evaluación normativa no es válida",
    "neurocnt_worker_candidatas_rechazadas": "ninguna candidata superó la depuración del núcleo",
    "neurocnt_worker_vlm_identidad_invalida": "la identidad del modelo visual no está activa o no corresponde",
    "neurocnt_worker_evaluador_identidad_invalida": "la identidad del modelo evaluador no está activa o no corresponde",
    "neurocnt_worker_catalogo_percepcion_incompleto": "el catálogo de percepción no cubre las claves exigidas",
    "neurocnt_worker_consulta_fallida": "la consulta normativa no pudo completarse",
    "neurocnt_worker_fase_fallida": "una fase de la operación NeuroCNT falló",
    "neurocnt_worker_registro_fallido": "no se pudo registrar el subtrabajo NeuroCNT",
    "neurocnt_worker_persistencia_rechazada": "la base rechazó el cierre de una fase NeuroCNT por una restricción",
    "neurocnt_worker_sin_finalizar": "la ejecución NeuroCNT sigue en_proceso: no se pudo finalizar y la recupera su lease",
    "neurocnt_ejecucion_no_tomada": "el subtrabajo NeuroCNT de la corrida no está disponible ahora",
    "neurocnt_ejecucion_ajena": "la ejecución tomada no pertenece al análisis de la corrida",
}

_PATRON_CODIGO = re.compile(r"^[a-z][a-z0-9_]{2,99}$")


@dataclass(frozen=True, slots=True)
class ResultadoOperacion:
    """Desenlace de un ciclo de la operación durable."""

    accion: str
    codigo: str
    mensaje: str
    ejecucion_id: str | None = None
    intentos: int = 0
    fases: tuple[dict[str, str], ...] = ()
    omisiones: tuple[dict[str, str], ...] = ()

    def __repr__(self) -> str:
        return (
            "ResultadoOperacion(accion={!r}, codigo={!r}, ejecucion_id={!r}, "
            "intentos={!r}, fases={!r}, omisiones={!r})"
        ).format(self.accion, self.codigo, self.ejecucion_id, self.intentos,
                 self.fases, self.omisiones)


class _FalloFase(Exception):
    """Fallo de una fase ya cerrada; la ejecución no ejecuta las siguientes."""

    def __init__(self, codigo: str, reintentable: bool, fase: str) -> None:
        self.codigo = codigo
        self.reintentable = bool(reintentable)
        self.fase = fase
        self.mensaje = MENSAJES_OPERACION.get(codigo, MENSAJES_OPERACION["neurocnt_worker_fase_fallida"])
        super().__init__(self.codigo)


@dataclass
class _Estado:
    """Estado mutable de un ciclo; nada de esto sale en los eventos."""

    ejecucion_id: str
    analisis_id: str
    reporte_id: str
    token: str
    intento: int
    max_intentos: int
    contexto: dict[str, Any] = field(default_factory=dict)
    vehiculo: dict[str, Any] | None = None
    hechos: list[dict[str, Any]] = field(default_factory=list)
    derivadas_procesables: bool = False
    catalogo: list[dict[str, Any]] | None = None
    consultas: list[dict[str, Any]] = field(default_factory=list)
    omitidas: dict[str, str] = field(default_factory=dict)
    fases: list[dict[str, str]] = field(default_factory=list)


class _Latido:
    """Hilo de latido: renueva la posesión antes de vencer el lease."""

    def __init__(
        self, latir: Callable[[str, str], None], estado: _Estado,
        intervalo_s: float, observador: Callable[[Mapping[str, Any]], None] | None,
    ) -> None:
        self._latir = latir
        self._estado = estado
        self._intervalo_s = float(intervalo_s or 0)
        self._observador = observador
        self._stop = threading.Event()
        self._hilo: threading.Thread | None = None

    def __enter__(self) -> "_Latido":
        if self._intervalo_s > 0:
            self._hilo = threading.Thread(target=self._bucle, daemon=True)
            self._hilo.start()
        return self

    def __exit__(self, *_exc: object) -> None:
        self._stop.set()
        if self._hilo is not None:
            self._hilo.join(timeout=1)

    def _bucle(self) -> None:
        while not self._stop.wait(self._intervalo_s):
            try:
                self._latir(self._estado.ejecucion_id, self._estado.token)
            except Exception as exc:  # noqa: BLE001
                _emitir(self._observador, {
                    "etapa": "latido", "resultado": "fallo",
                    "codigo": getattr(exc, "codigo", "neurocnt_worker_latido_fallido"),
                })


def _emitir(
    observador: Callable[[Mapping[str, Any]], None] | None, evento: dict[str, Any],
) -> None:
    if observador is None:
        return
    try:
        observador(dict(evento))
    except Exception:  # noqa: BLE001
        pass


def _frontera_activa(proveedor: Any) -> bool:
    return bool(getattr(getattr(proveedor, "configuracion", None), "habilitado", False))


def _identidad_valida(identidad: Mapping[str, Any] | None, tipo: str, prompt_version: str) -> bool:
    return bool(
        identidad
        and identidad.get("activo")
        and str(identidad.get("tipo")) == tipo
        and identidad.get("prompt_version") == prompt_version
    )


def _codigo_y_reintento(error: BaseException, fase: str) -> tuple[str, bool]:
    """Código seguro y reintentabilidad de un fallo de fase, sin texto crudo."""
    if isinstance(error, PosesionPerdida):
        return "neurocnt_posesion_invalida", True
    if isinstance(error, HechosInvalidos):
        return "neurocnt_worker_extraccion_invalida", False
    if isinstance(error, ConsultaInvalida):
        return "neurocnt_worker_consulta_invalida", False
    if isinstance(error, EvaluacionInvalida):
        return "neurocnt_worker_evaluacion_invalida", False
    if isinstance(error, CapacidadesInvalidas):
        return "neurocnt_worker_capacidades_invalidas", False
    if isinstance(error, ContratoInvalido):
        return f"neurocnt_worker_{fase}_contrato_invalido", False
    codigo = getattr(error, "codigo", None)
    if isinstance(codigo, str) and _PATRON_CODIGO.fullmatch(codigo):
        return codigo, bool(getattr(error, "reintentable", False))
    return f"neurocnt_worker_{fase}_fallida", True


def _motivos_seguros(motivos: object) -> list[str]:
    """Hasta `MAX_MOTIVOS` diagnósticos acotados: rutas, palabras clave y nombres de guarda."""
    if isinstance(motivos, str) or not isinstance(motivos, (list, tuple)):
        return []
    return [str(motivo)[:LARGO_MOTIVO] for motivo in motivos[:MAX_MOTIVOS]]


def _motivos_nucleo(error: HechosInvalidos) -> list[str]:
    """Motivos de un rechazo del núcleo (`errores` semánticos o `esquema`), nunca valores."""
    detalle = getattr(error, "detalle", None) or {}
    crudos = [*(detalle.get("errores") or ()),
              *(f"esquema {motivo}" for motivo in detalle.get("esquema") or ())]
    return _motivos_seguros(crudos)


def _cerrar_sin_salida(cerrar: Callable[[], Any], *, ejecucion_id: str, llamada: str) -> bool:
    """Cierra como fallida una llamada cuyo cierre con salida no se pudo confirmar.

    La posesión perdida se propaga (otro ejecutor la tiene). Cualquier otro error se registra con
    la ejecución y se absorbe: la llamada queda abierta, `finalizar` la verá pendiente y la
    operación informa `sin_finalizar`; el fallo original sigue siendo el desenlace de la fase.
    """
    try:
        cerrar()
    except PosesionPerdida:
        raise
    except Exception as exc:  # noqa: BLE001
        log.warning("neurocnt_cierre_fallida_no_confirmado ejecucion=%s llamada=%s %s",
                    ejecucion_id, llamada, describir_error(exc))
        return False
    return True


def _cerrar_con_respaldo(
    cerrar: Callable[[], Any], respaldo: Callable[[], Any] | None, *, ejecucion_id: str, llamada: str,
) -> bool:
    """Cierre de una llamada con un respaldo `fallida` si la base rechaza el primero."""
    try:
        cerrar()
    except PosesionPerdida:
        raise
    except Exception as exc:  # noqa: BLE001
        log.warning("neurocnt_cierre_no_confirmado ejecucion=%s llamada=%s %s",
                    ejecucion_id, llamada, describir_error(exc))
        return respaldo is not None and _cerrar_sin_salida(
            respaldo, ejecucion_id=ejecucion_id, llamada=llamada)
    return True


def _ordenar_catalogo(filas: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]] | None:
    """Catálogo de percepción exactamente en el orden que exige el adaptador VLM."""
    por_clave = {str(fila["clave"]): fila for fila in filas}
    if set(por_clave) != set(CLAVES_CATALOGO):
        return None
    return [
        {clave: por_clave[clave_esperada][clave] for clave in (
            "clave", "tipo_valor", "valores_permitidos", "cardinalidad",
            "requiere_soporte_visual", "version")}
        for clave_esperada in CLAVES_CATALOGO
    ]


def _evidencia_manifiesto(evidencia: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "evidencia_id": str(evidencia["evidencia_id"]),
        "orden": int(evidencia["orden"]),
        "transformacion_version": str(evidencia["transformacion_version"]),
        "mime_type": str(evidencia["mime"]),
        "bytes": int(evidencia["bytes"]),
        "longitud_px": int(evidencia["ancho_px"]),
        "altura_px": int(evidencia["alto_px"]),
    }


def _fuente_autorizada(fuente: Mapping[str, Any]) -> FuenteAutorizada:
    from urllib.parse import urlsplit

    url_base = str(fuente["url_base"])
    return FuenteAutorizada(
        fuente_id=str(fuente["id"]),
        vigente=bool(fuente.get("activa")) and bool(fuente.get("verificada")),
        host_permitido=str(fuente["dominio"]),
        jurisdiccion=None if fuente.get("jurisdiccion") is None else str(fuente["jurisdiccion"]),
        ruta_permitida=urlsplit(url_base).path or "/",
    )


def _pendientes(estado: _Estado) -> list[str]:
    return [capacidad for capacidad in CLAVES_CAPACIDADES if capacidad not in estado.omitidas]


def _cerrar_consultas_abiertas(repositorio: Any, estado: _Estado) -> None:
    cerrar = getattr(repositorio, "cerrar_consultas_abiertas", None)
    if callable(cerrar):
        cerrar(estado.ejecucion_id, estado.token,
               error_codigo="neurocnt_worker_consulta_fallida")


def _fase_visual(
    deps: Mapping[str, Any], estado: _Estado,
    observador: Callable[[Mapping[str, Any]], None] | None,
) -> None:
    """Observación visual: reutiliza la extracción válida o ejecuta y cierra."""
    repositorio = deps["repositorio"]
    vlm = deps.get("vlm")
    if not _frontera_activa(vlm):
        for capacidad in CAPACIDADES_VISUALES:
            estado.omitidas[capacidad] = FRONTERA_DESHABILITADA
        estado.fases.append({"fase": "visual", "estado": "omitida",
                             "codigo": FRONTERA_DESHABILITADA})
        return
    derivadas = repositorio.evidencias_procesables(estado.reporte_id)
    derivadas = derivadas[:LIMITE_EVIDENCIAS]
    if not derivadas:
        estado.omitidas["hechos_visuales"] = SIN_DERIVADAS_PROCESABLES
        estado.fases.append({"fase": "visual", "estado": "omitida",
                             "codigo": SIN_DERIVADAS_PROCESABLES})
        return
    confirmada = repositorio.extraccion_confirmada(estado.ejecucion_id, paso_clave=PASO_PRINCIPAL)
    if confirmada is not None:
        estado.hechos = repositorio.hechos_de_ejecucion(
            estado.ejecucion_id, paso_clave=PASO_PRINCIPAL)
        estado.derivadas_procesables = True
        estado.fases.append({"fase": "visual", "estado": "reutilizada", "codigo": "valida"})
        return
    identidad = repositorio.identidad_modelo(CLAVE_MODELO_NEUROCNT_VLM)
    # La identidad de `modelos_ia` decide el prompt: v3 cuando la base la publica; una base con la
    # identidad v2 sigue percibiendo con v2.
    if not any(_identidad_valida(identidad, "vlm", version)
               for version in PROMPT_VERSIONS_NEUROCNT_VLM_ADMITIDAS):
        raise _FalloFase("neurocnt_worker_vlm_identidad_invalida", False, "visual")
    catalogo = _ordenar_catalogo(
        repositorio.catalogo_percepcion(version=CATALOGO_VERSION_NEUROCNT_VLM))
    if catalogo is None:
        raise _FalloFase("neurocnt_worker_catalogo_percepcion_incompleto", False, "visual")
    extraccion_id = str(uuid4())
    evidencias = [_evidencia_manifiesto(evidencia) for evidencia in derivadas]
    solicitud = componer_solicitud_visual(
        extraccion_id=extraccion_id,
        modelo_id=str(identidad["id"]),
        prompt_version=str(identidad["prompt_version"]),
        catalogo_version=CATALOGO_VERSION_NEUROCNT_VLM,
        evidencias=evidencias,
        catalogo=catalogo,
    )
    repositorio.abrir_extraccion(
        extraccion_id=extraccion_id, ejecucion_id=estado.ejecucion_id, token=estado.token,
        modelo_id=str(identidad["id"]), prompt_version=str(identidad["prompt_version"]),
        schema_version=SCHEMA_SALIDA_NEUROCNT_VLM, entrada_canonica=solicitud,
        paso_clave=PASO_PRINCIPAL,
    )
    entregadas = [(evidencia["evidencia_id"], evidencia["orden"]) for evidencia in evidencias]
    try:
        salida = extraer_hechos(solicitud, proveedor=vlm)
    except HechosInvalidos as exc:
        _cerrar_con_respaldo(
            lambda: repositorio.cerrar_extraccion(
                extraccion_id=extraccion_id, token=estado.token, estado="invalida",
                respuesta_canonica=dict(_RESPUESTA_VISUAL_VACIA), evidencias=entregadas,
            ),
            lambda: repositorio.cerrar_extraccion(
                extraccion_id=extraccion_id, token=estado.token, estado="fallida",
                evidencias=entregadas,
            ),
            ejecucion_id=estado.ejecucion_id, llamada="extraccion",
        )
        _emitir(observador, {
            "etapa": "visual", "estado": "invalida",
            "codigo": "neurocnt_worker_extraccion_invalida", "evidencias": len(entregadas),
            "motivos": _motivos_nucleo(exc),
        })
        raise _FalloFase("neurocnt_worker_extraccion_invalida", False, "visual") from exc
    except Exception as exc:  # noqa: BLE001
        codigo, reintentable = _codigo_y_reintento(exc, "visual")
        _cerrar_sin_salida(lambda: repositorio.cerrar_extraccion(
            extraccion_id=extraccion_id, token=estado.token, estado="fallida",
            evidencias=entregadas,
        ), ejecucion_id=estado.ejecucion_id, llamada="extraccion")
        evento: dict[str, Any] = {
            "etapa": "visual", "estado": "fallida", "codigo": codigo,
            "reintentable": reintentable, "evidencias": len(entregadas),
        }
        motivos = _motivos_seguros(getattr(exc, "motivos", ()))
        if motivos:
            evento["motivos"] = motivos
        _emitir(observador, evento)
        raise _FalloFase(codigo, reintentable, "visual") from exc
    try:
        repositorio.cerrar_extraccion(
            extraccion_id=extraccion_id, token=estado.token, estado="valida",
            respuesta_canonica=dict(salida), evidencias=entregadas,
            hechos=list(salida.get("hechos") or []),
        )
    except PosesionPerdida:
        raise
    except Exception as exc:  # noqa: BLE001
        # La transacción del cierre válido se deshizo: sin cerrar la llamada como fallida,
        # finalizar_neurocnt la vería pendiente y la ejecución quedaría en_proceso hasta el lease.
        codigo, reintentable = _codigo_y_reintento(exc, "visual")
        _cerrar_sin_salida(lambda: repositorio.cerrar_extraccion(
            extraccion_id=extraccion_id, token=estado.token, estado="fallida",
            evidencias=entregadas,
        ), ejecucion_id=estado.ejecucion_id, llamada="extraccion")
        _emitir(observador, {
            "etapa": "visual", "estado": "fallida", "codigo": codigo,
            "reintentable": reintentable, "evidencias": len(entregadas),
            "cierre": "persistencia",
        })
        raise _FalloFase(codigo, reintentable, "visual") from exc
    estado.hechos = repositorio.hechos_de_ejecucion(
        estado.ejecucion_id, paso_clave=PASO_PRINCIPAL)
    estado.derivadas_procesables = True
    estado.fases.append({"fase": "visual", "estado": "valida", "codigo": "valida"})
    _emitir(observador, {
        "etapa": "visual", "estado": "valida",
        "evidencias": len(entregadas), "hechos": len(estado.hechos),
    })


def _fase_consulta(
    deps: Mapping[str, Any], estado: _Estado, config: ConfiguracionNeuroCNT,
    observador: Callable[[Mapping[str, Any]], None] | None,
) -> None:
    """Consulta institucional: reutiliza consultas cerradas o consulta por fuente."""
    repositorio = deps["repositorio"]
    requieren_soporte = [c for c in _pendientes(estado) if c != "hechos_visuales"]
    if not requieren_soporte:
        estado.fases.append({"fase": "consulta", "estado": "omitida",
                             "codigo": "sin_capacidades_con_soporte"})
        return
    if not config.habilitado_consulta:
        for capacidad in requieren_soporte:
            estado.omitidas[capacidad] = FRONTERA_DESHABILITADA
        estado.fases.append({"fase": "consulta", "estado": "omitida",
                             "codigo": FRONTERA_DESHABILITADA})
        return
    if estado.catalogo is None:
        estado.catalogo = repositorio.catalogo_habilitado()
    if not estado.catalogo:
        for capacidad in requieren_soporte:
            estado.omitidas[capacidad] = SIN_CATALOGO_HABILITADO
        estado.fases.append({"fase": "consulta", "estado": "omitida",
                             "codigo": SIN_CATALOGO_HABILITADO})
        return
    jurisdiccion = estado.contexto.get("ciudad_id") if estado.contexto.get("disponible") else None
    fecha_local = estado.contexto.get("fecha_hora_local") if estado.contexto.get("disponible") else None
    fecha = str(fecha_local)[:10] if isinstance(fecha_local, str) and len(fecha_local) >= 10 else None
    fuentes = repositorio.fuentes_habilitadas(jurisdiccion, fecha, config.incluir_simuladas)
    if not fuentes:
        for capacidad in requieren_soporte:
            estado.omitidas[capacidad] = SIN_FUENTES_HABILITADAS
        estado.fases.append({"fase": "consulta", "estado": "omitida",
                             "codigo": SIN_FUENTES_HABILITADAS})
        return
    codigos = sorted({str(fila["codigo"]) for fila in estado.catalogo})
    confirmadas = {
        str(consulta["fuente_id"]): consulta
        for consulta in repositorio.consultas_confirmadas(
            estado.ejecucion_id, paso_clave=PASO_PRINCIPAL)
    }
    consultas: list[dict[str, Any]] = []
    for fuente in fuentes:
        existente = confirmadas.get(str(fuente["id"]))
        if existente is not None:
            consultas.append(dict(existente))
            continue
        solicitud = componer_solicitud_consulta(
            ejecucion_id=estado.ejecucion_id, fuente_id=str(fuente["id"]),
            hechos=estado.hechos, jurisdiccion=jurisdiccion, fecha=fecha,
            codigos_habilitados=codigos,
        )
        proveedor = deps["consulta_proveedor"](estado.token)
        try:
            resultado = proveedor.consultar(solicitud)
        except Exception as exc:  # noqa: BLE001
            _cerrar_consultas_abiertas(repositorio, estado)
            codigo, reintentable = _codigo_y_reintento(exc, "consulta")
            _emitir(observador, {"etapa": "consulta", "estado": "fallida",
                                 "codigo": codigo, "reintentable": reintentable})
            raise _FalloFase(codigo, reintentable, "consulta") from exc
        creadas = [dict(consulta) for consulta in (resultado.get("consultas") or [])]
        try:
            validar_resultado_consulta(
                resultado, solicitud=solicitud, fuente=_fuente_autorizada(fuente),
                consultas_autorizadas=[consulta["consulta_id"] for consulta in creadas],
            )
        except (ConsultaInvalida, ContratoInvalido) as exc:
            _cerrar_consultas_abiertas(repositorio, estado)
            raise _FalloFase("neurocnt_worker_consulta_invalida", False, "consulta") from exc
        fallida = next((consulta for consulta in creadas if consulta.get("estado") == "fallida"), None)
        if fallida is not None:
            codigo = _codigo_consulta_fallida(repositorio, str(fallida["consulta_id"]))
            reintentable = codigo in CODIGOS_CONSULTA_TRANSITORIOS
            _emitir(observador, {"etapa": "consulta", "estado": "fallida",
                                 "codigo": codigo, "reintentable": reintentable})
            raise _FalloFase(codigo or "neurocnt_worker_consulta_fallida", reintentable, "consulta")
        consultas.extend(creadas)
    estado.consultas = consultas
    con_fragmentos = any(consulta.get("resultados") for consulta in consultas)
    if not con_fragmentos:
        for capacidad in requieren_soporte:
            estado.omitidas[capacidad] = SIN_SOPORTE_NORMATIVO
        estado.fases.append({"fase": "consulta", "estado": "sin_fragmentos",
                             "codigo": SIN_SOPORTE_NORMATIVO})
    else:
        estado.fases.append({"fase": "consulta", "estado": "cerrada",
                             "codigo": "completada"})
    _emitir(observador, {
        "etapa": "consulta", "estado": "cerrada" if con_fragmentos else "sin_fragmentos",
        "fuentes": len(fuentes), "consultas": len(consultas),
        "fragmentos": sum(len(consulta.get("resultados") or []) for consulta in consultas),
    })


def _codigo_consulta_fallida(repositorio: Any, consulta_id: str) -> str | None:
    lector = getattr(repositorio, "consulta", None)
    if not callable(lector):
        return None
    try:
        fila = lector(consulta_id)
    except Exception:  # noqa: BLE001
        return None
    if not fila:
        return None
    codigo = fila.get("error_codigo")
    return str(codigo) if isinstance(codigo, str) and _PATRON_CODIGO.fullmatch(codigo) else None


def _omitir_por_evaluacion_omitida(estado: _Estado, pendientes: Sequence[str]) -> None:
    """La evaluación no produjo juicio: las capacidades quedan omitidas por proceso.

    `hechos_visuales` no se omite aquí: la percepción ya se ejecutó y no requiere
    soporte normativo; el resto de las capacidades quedan sin juicio.
    """
    for capacidad in pendientes:
        if capacidad == "hechos_visuales":
            continue
        estado.omitidas[capacidad] = SIN_SOPORTE_NORMATIVO


def _relato_para_evaluacion(repositorio: Any, reporte_id: str) -> tuple[dict[str, Any] | None, bool]:
    """Relato entregable y declaración de finalidad, leídos del reporte en la corrida.

    La puerta se abre solo si el aviso que el ciudadano aceptó declara la finalidad IA-relato
    (versión nueva o posterior) y la descripción no es blanco. En cualquier otro caso se evalúa por el
    camino actual, sin relato y sin estado nuevo. Nunca copia ni registra el texto.
    """
    lector = getattr(repositorio, "relato_autorizado", None)
    if not callable(lector):
        return None, False
    try:
        fila = lector(reporte_id) or {}
    except Exception:  # noqa: BLE001 — la ausencia de relato no reintenta la corrida
        return None, False
    aviso = fila.get("aviso_version")
    declara = isinstance(aviso, str) and aviso >= VERSION_AVISO_RELATO
    texto = fila.get("texto")
    if not declara or not isinstance(texto, str) or not texto.strip():
        return None, declara
    return {"texto": texto, "aviso_version": aviso}, True


@dataclass(frozen=True, slots=True)
class _CasosEvaluacion:
    """Apartado de antecedentes del equipo para la solicitud v3 y su desenlace auditable."""

    apartado: dict[str, Any] | None
    desenlace: str
    patrones: int = 0
    descartados: int = 0


def _casos_para_evaluacion(
    repositorio: Any, estado: _Estado, prompt_version: str,
) -> _CasosEvaluacion:
    """Antecedentes agregados del equipo para el evaluador v3; nunca bloquean la evaluación.

    Solo el prompt v3 sabe leerlos. Sin configuración publicada, con el interruptor apagado,
    con la lectura fallida, con patrones suprimidos (k mínimo) o con una forma inválida, la
    evaluación sigue sin el apartado y el desenlace queda en el evento (sin contenido). Las
    lecturas son de base: ninguna red se abre aquí.
    """
    if prompt_version != PROMPT_VERSION_NEUROCNT_EVALUADOR_V3:
        return _CasosEvaluacion(None, CASOS_VERSION_SIN_APARTADO)
    leer_configuracion = getattr(repositorio, "casos_referencia_configuracion", None)
    leer_casos = getattr(repositorio, "casos_parecidos", None)
    if not callable(leer_configuracion) or not callable(leer_casos):
        return _CasosEvaluacion(None, CASOS_SIN_CONFIGURACION)
    try:
        valor = leer_configuracion()
        if valor is None:
            return _CasosEvaluacion(None, CASOS_SIN_CONFIGURACION)
        configuracion = validar_configuracion_casos_referencia(valor)
    except Exception:  # noqa: BLE001 — sin interruptor legible y válido se evalúa sin casos
        return _CasosEvaluacion(None, CASOS_SIN_CONFIGURACION)
    if not configuracion.habilitado:
        return _CasosEvaluacion(None, CASOS_APAGADOS)
    max_casos = configuracion.max_casos
    try:
        crudos = leer_casos(estado.reporte_id, estado.analisis_id)
    except Exception:  # noqa: BLE001 — la ausencia de antecedentes no reintenta la corrida
        return _CasosEvaluacion(None, CASOS_LECTURA_FALLIDA)
    if crudos is None:
        # Sin la fila del análisis no hay origen (DA-67) que asumir: sin apartado.
        return _CasosEvaluacion(None, CASOS_SIN_ORIGEN)
    try:
        compuesto = componer_casos_referencia(crudos, max_patrones=max_casos)
    except (ContratoInvalido, TypeError, ValueError, AttributeError):
        return _CasosEvaluacion(None, CASOS_FORMA_INVALIDA)
    return _CasosEvaluacion(
        compuesto.apartado,
        CASOS_ENTREGADOS if compuesto.apartado is not None else compuesto.motivo,
        compuesto.patrones, compuesto.descartados,
    )


def _traza_evaluacion(evaluador: Any, evaluacion_id: str) -> dict[str, Any]:
    """Traza, tokens y costo que el adaptador conservó para la evaluación, saneados."""
    lector = getattr(evaluador, "traza_evaluacion", None)
    if not callable(lector):
        return {}
    try:
        traza = lector(evaluacion_id) or {}
    except Exception:  # noqa: BLE001 — la traza es auditoría, no condición del cierre
        return {}
    salida: dict[str, Any] = {}
    traza_id = traza.get("traza_id") if isinstance(traza, Mapping) else None
    if isinstance(traza_id, str) and re.fullmatch(r"[A-Za-z0-9_.:-]{1,200}", traza_id):
        salida["traza_id"] = traza_id
    for nombre in ("tokens_entrada", "tokens_salida"):
        valor = traza.get(nombre) if isinstance(traza, Mapping) else None
        if isinstance(valor, int) and not isinstance(valor, bool) and valor >= 0:
            salida[nombre] = valor
    costo = traza.get("costo_usd") if isinstance(traza, Mapping) else None
    if isinstance(costo, (int, float)) and not isinstance(costo, bool) and costo >= 0:
        salida["costo_usd"] = float(costo)
    return salida


def _fase_evaluacion(
    deps: Mapping[str, Any], estado: _Estado,
    observador: Callable[[Mapping[str, Any]], None] | None,
) -> None:
    """Evaluación normativa: snapshot completo, depuración y cierre."""
    repositorio = deps["repositorio"]
    pendientes = _pendientes(estado)
    if not pendientes:
        estado.fases.append({"fase": "evaluacion", "estado": "omitida",
                             "codigo": "sin_capacidades"})
        return
    if not _frontera_activa(deps.get("evaluador")):
        for capacidad in pendientes:
            if capacidad != "hechos_visuales":
                estado.omitidas[capacidad] = FRONTERA_DESHABILITADA
        estado.fases.append({"fase": "evaluacion", "estado": "omitida",
                             "codigo": FRONTERA_DESHABILITADA})
        return
    if estado.catalogo is None:
        estado.catalogo = repositorio.catalogo_habilitado()
    if not estado.catalogo:
        for capacidad in pendientes:
            if capacidad != "hechos_visuales":
                estado.omitidas[capacidad] = SIN_CATALOGO_HABILITADO
        estado.fases.append({"fase": "evaluacion", "estado": "omitida",
                             "codigo": SIN_CATALOGO_HABILITADO})
        return
    confirmada = repositorio.evaluacion_confirmada(estado.ejecucion_id, paso_clave=PASO_PRINCIPAL)
    if confirmada is not None:
        if str(confirmada.get("estado")) == "datos_insuficientes":
            _omitir_por_evaluacion_omitida(estado, pendientes)
        estado.fases.append({"fase": "evaluacion", "estado": str(confirmada.get("estado")),
                             "codigo": "reutilizada"})
        return
    caso = componer_caso(
        ejecucion_id=estado.ejecucion_id, hechos=estado.hechos, contexto=estado.contexto,
        vehiculo=estado.vehiculo, derivadas_procesables=estado.derivadas_procesables,
    )
    identidad = repositorio.identidad_modelo(CLAVE_MODELO_NEUROCNT_EVALUADOR)
    # La identidad de `modelos_ia` decide la versión: v3 desde el lote `neurocnt_casos_referencia`; una base con la
    # identidad v2 sigue evaluando con v2 (la base exige que coincidan, lote 28).
    if not any(_identidad_valida(identidad, "llm", version)
               for version in PROMPT_VERSIONS_NEUROCNT_EVALUADOR_ADMITIDAS):
        raise _FalloFase("neurocnt_worker_evaluador_identidad_invalida", False, "evaluacion")
    prompt_version = str(identidad["prompt_version"])
    evaluacion_id = str(uuid4())
    relato, aviso_declara_finalidad = _relato_para_evaluacion(repositorio, estado.reporte_id)
    casos = _casos_para_evaluacion(repositorio, estado, prompt_version)
    solicitud = componer_solicitud_evaluacion(
        evaluacion_id=evaluacion_id, modelo_id=str(identidad["id"]),
        prompt_version=prompt_version,
        catalogo_version=CATALOGO_VERSION_NEUROCNT_EVALUADOR,
        confianza_version=CONFIANZA_VERSION_NEUROCNT_EVALUADOR,
        caso=caso, consultas=estado.consultas, catalogo_habilitado=estado.catalogo,
        relato=relato, aviso_declara_finalidad=aviso_declara_finalidad,
        schema_version=SCHEMA_ENTRADA_POR_PROMPT[prompt_version],
        casos_referencia=casos.apartado,
    )
    _emitir(observador, {
        "etapa": "casos_referencia", "estado": casos.desenlace,
        "patrones": casos.patrones, "descartados": casos.descartados,
    })
    repositorio.abrir_evaluacion(
        evaluacion_id=evaluacion_id, ejecucion_id=estado.ejecucion_id, token=estado.token,
        modelo_id=str(identidad["id"]), prompt_version=str(identidad["prompt_version"]),
        schema_version=SCHEMA_SALIDA_NEUROCNT_EVALUADOR, entrada_canonica=solicitud,
        paso_clave=PASO_PRINCIPAL,
    )
    hechos_ids = [str(hecho["hecho_id"]) for hecho in estado.hechos]
    consultas_ids = [str(consulta["consulta_id"]) for consulta in estado.consultas]
    con_fragmentos = any(consulta.get("resultados") for consulta in estado.consultas)
    def _cerrar_evaluacion_fallida() -> None:
        repositorio.cerrar_evaluacion(
            evaluacion_id=evaluacion_id, token=estado.token, estado="fallida",
            respuesta_canonica=dict(_RESPUESTA_EVALUACION_FALLIDA),
            analisis_id=estado.analisis_id, reporte_id=estado.reporte_id,
            ejecucion_id=estado.ejecucion_id, hechos_ids=hechos_ids,
            consultas_ids=consultas_ids,
        )

    if not con_fragmentos:
        try:
            repositorio.cerrar_evaluacion(
                evaluacion_id=evaluacion_id, token=estado.token, estado="datos_insuficientes",
                respuesta_canonica=dict(_RESPUESTA_DATOS_INSUFICIENTES),
                analisis_id=estado.analisis_id, reporte_id=estado.reporte_id,
                ejecucion_id=estado.ejecucion_id, hechos_ids=hechos_ids,
                consultas_ids=consultas_ids,
            )
        except PosesionPerdida:
            raise
        except Exception as exc:  # noqa: BLE001
            codigo, reintentable = _codigo_y_reintento(exc, "evaluacion")
            _cerrar_sin_salida(_cerrar_evaluacion_fallida,
                               ejecucion_id=estado.ejecucion_id, llamada="evaluacion")
            _emitir(observador, {"etapa": "evaluacion", "estado": "fallida", "codigo": codigo,
                                 "reintentable": reintentable, "cierre": "persistencia"})
            raise _FalloFase(codigo, reintentable, "evaluacion") from exc
        _omitir_por_evaluacion_omitida(estado, pendientes)
        estado.fases.append({"fase": "evaluacion", "estado": "datos_insuficientes",
                             "codigo": SIN_SOPORTE_NORMATIVO})
        _emitir(observador, {"etapa": "evaluacion", "estado": "datos_insuficientes",
                             "codigo": SIN_SOPORTE_NORMATIVO, "relato": relato is not None,
                             "hechos": len(hechos_ids), "consultas": len(consultas_ids)})
        return
    try:
        depurado = evaluar_normativo(solicitud, proveedor=deps["evaluador"])
    except EvaluacionInvalida as exc:
        _cerrar_sin_salida(_cerrar_evaluacion_fallida,
                           ejecucion_id=estado.ejecucion_id, llamada="evaluacion")
        raise _FalloFase("neurocnt_worker_evaluacion_invalida", False, "evaluacion") from exc
    except Exception as exc:  # noqa: BLE001
        codigo, reintentable = _codigo_y_reintento(exc, "evaluacion")
        _cerrar_sin_salida(_cerrar_evaluacion_fallida,
                           ejecucion_id=estado.ejecucion_id, llamada="evaluacion")
        _emitir(observador, {"etapa": "evaluacion", "estado": "fallida",
                             "codigo": codigo, "reintentable": reintentable})
        raise _FalloFase(codigo, reintentable, "evaluacion") from exc
    resultado = dict(depurado.resultado)
    estado_evaluacion = str(resultado.get("estado"))
    candidatas = [dict(candidata) for candidata in (resultado.get("candidatas") or [])]
    try:
        repositorio.cerrar_evaluacion(
            evaluacion_id=evaluacion_id, token=estado.token, estado=estado_evaluacion,
            respuesta_canonica=resultado, analisis_id=estado.analisis_id,
            reporte_id=estado.reporte_id, ejecucion_id=estado.ejecucion_id,
            hechos_ids=hechos_ids, consultas_ids=consultas_ids, candidatas=candidatas,
            **_traza_evaluacion(deps["evaluador"], evaluacion_id),
        )
    except PosesionPerdida:
        raise
    except Exception as exc:  # noqa: BLE001
        # Mismo criterio que la percepción: la llamada se cierra fallida para que la ejecución
        # pueda finalizar en lugar de quedar en_proceso hasta el lease.
        codigo, reintentable = _codigo_y_reintento(exc, "evaluacion")
        _cerrar_sin_salida(_cerrar_evaluacion_fallida,
                           ejecucion_id=estado.ejecucion_id, llamada="evaluacion")
        _emitir(observador, {"etapa": "evaluacion", "estado": "fallida", "codigo": codigo,
                             "reintentable": reintentable, "cierre": "persistencia"})
        raise _FalloFase(codigo, reintentable, "evaluacion") from exc
    if estado_evaluacion == "fallida":
        _emitir(observador, {"etapa": "evaluacion", "estado": "fallida",
                             "codigo": "neurocnt_worker_candidatas_rechazadas",
                             "rechazos": len(depurado.rechazos)})
        raise _FalloFase("neurocnt_worker_candidatas_rechazadas", False, "evaluacion")
    if estado_evaluacion == "datos_insuficientes":
        _omitir_por_evaluacion_omitida(estado, pendientes)
    estado.fases.append({"fase": "evaluacion", "estado": estado_evaluacion,
                         "codigo": None if estado_evaluacion != "datos_insuficientes"
                         else SIN_SOPORTE_NORMATIVO,
                         "casos_referencia": casos.desenlace})
    _emitir(observador, {
        "etapa": "evaluacion", "estado": estado_evaluacion,
        "candidatas": len(candidatas), "rechazos": len(depurado.rechazos),
        "hechos": len(hechos_ids), "consultas": len(consultas_ids),
        "relato": relato is not None, "casos_referencia": casos.desenlace,
    })


def _omisiones_ordenadas(estado: _Estado) -> list[dict[str, str]]:
    return [
        {"capacidad": capacidad, "motivo": estado.omitidas[capacidad]}
        for capacidad in CLAVES_CAPACIDADES
        if capacidad in estado.omitidas
    ]


def _finalizar_completada(
    repositorio: Any, estado: _Estado,
    observador: Callable[[Mapping[str, Any]], None] | None,
) -> ResultadoOperacion:
    omisiones = _omisiones_ordenadas(estado)
    estado_terminal = "completada" if not omisiones else "completada_con_omisiones"
    repositorio.finalizar(
        estado.ejecucion_id, estado.token, estado_terminal, None, omisiones)
    _emitir(observador, {
        "etapa": "cierre", "estado": estado_terminal,
        "omitidas": len(omisiones), "fases": [fase["fase"] for fase in estado.fases],
    })
    return ResultadoOperacion(
        estado_terminal, estado_terminal, MENSAJES_OPERACION[estado_terminal],
        estado.ejecucion_id, estado.intento, tuple(estado.fases),
        tuple(omisiones),
    )


def _finalizar_fallo(
    repositorio: Any, estado: _Estado, fallo: _FalloFase,
    observador: Callable[[Mapping[str, Any]], None] | None,
) -> ResultadoOperacion:
    estado_terminal = "fallida_reintentable" if fallo.reintentable else "fallida_definitiva"
    estado.fases.append({"fase": fallo.fase, "estado": "fallida", "codigo": fallo.codigo})
    try:
        repositorio.finalizar(estado.ejecucion_id, estado.token, estado_terminal, fallo.codigo, ())
    except PosesionPerdida:
        _emitir(observador, {"etapa": "cierre", "estado": "posesion_perdida",
                             "codigo": "neurocnt_posesion_invalida"})
        return ResultadoOperacion(
            "posesion_perdida", "neurocnt_posesion_invalida",
            MENSAJES_OPERACION["neurocnt_posesion_invalida"],
            estado.ejecucion_id, estado.intento, tuple(estado.fases), (),
        )
    except Exception as exc:  # noqa: BLE001
        return _sin_finalizar(estado, exc, observador, causa=fallo.codigo)
    _emitir(observador, {"etapa": "cierre", "estado": estado_terminal,
                         "codigo": fallo.codigo})
    return ResultadoOperacion(
        estado_terminal, fallo.codigo, fallo.mensaje,
        estado.ejecucion_id, estado.intento, tuple(estado.fases), (),
    )


def _sin_finalizar(
    estado: _Estado, error: BaseException,
    observador: Callable[[Mapping[str, Any]], None] | None, *, causa: str,
) -> ResultadoOperacion:
    """`finalizar` falló: la ejecución sigue en_proceso y eso es lo que se informa.

    Nunca se declara un estado terminal que la base no registró; el lease vencido (y la
    recuperación de ejecuciones colgadas) la cierra, y la corrida reintenta el análisis.
    """
    codigo = getattr(error, "codigo", None)
    if not isinstance(codigo, str) or not _PATRON_CODIGO.fullmatch(codigo):
        codigo = "neurocnt_worker_cierre_fallido"
    log.warning("neurocnt_sin_finalizar ejecucion=%s causa=%s %s",
                estado.ejecucion_id, causa, describir_error(error))
    _emitir(observador, {"etapa": "cierre", "estado": "sin_finalizar", "codigo": codigo,
                         "causa": causa, "ejecucion_id": estado.ejecucion_id})
    return ResultadoOperacion(
        "sin_finalizar", "neurocnt_worker_sin_finalizar",
        MENSAJES_OPERACION["neurocnt_worker_sin_finalizar"],
        estado.ejecucion_id, estado.intento, tuple(estado.fases), (),
    )


#: Estados terminales de una ejecución (la base los declara inmutables).
ESTADOS_TERMINALES = frozenset({"completada", "completada_con_omisiones", "fallida_definitiva"})


def _desenlace_no_tomada(
    repositorio: Any, deps: Mapping[str, Any],
    observador: Callable[[Mapping[str, Any]], None] | None,
) -> ResultadoOperacion:
    """La ejecución pedida no se pudo tomar: su desenlace es su estado actual.

    Cerrada (en esta corrida o en un intento anterior del mismo análisis) devuelve
    ese estado terminal; viva en manos de otro ejecutor, o bloqueada, devuelve
    ``no_tomada`` para que el análisis se reintente. Nunca toma otra ejecución.
    """
    ejecucion_id = str(deps["ejecucion_id"])
    fila = repositorio.ejecucion(ejecucion_id)
    if fila is not None and deps.get("analisis_id") \
            and str(fila.get("analisis_id")) != str(deps["analisis_id"]):
        return _resultado_ajeno(ejecucion_id, observador)
    estado = None if fila is None else str(fila.get("estado"))
    if estado in ESTADOS_TERMINALES:
        codigo = estado
        if estado == "fallida_definitiva":
            error = fila.get("error_codigo")
            codigo = str(error) if isinstance(error, str) and _PATRON_CODIGO.fullmatch(error) \
                else "neurocnt_worker_fase_fallida"
        _emitir(observador, {"etapa": "toma", "resultado": "cerrada",
                             "estado": estado, "ejecucion_id": ejecucion_id})
        return ResultadoOperacion(
            estado, codigo,
            MENSAJES_OPERACION.get(codigo, MENSAJES_OPERACION["neurocnt_worker_fase_fallida"]),
            ejecucion_id, int(fila.get("intento") or 0),
        )
    _emitir(observador, {"etapa": "toma", "resultado": "no_tomada",
                         "codigo": "neurocnt_ejecucion_no_tomada",
                         "ejecucion_id": ejecucion_id})
    return ResultadoOperacion(
        "no_tomada", "neurocnt_ejecucion_no_tomada",
        MENSAJES_OPERACION["neurocnt_ejecucion_no_tomada"], ejecucion_id,
        0 if fila is None else int(fila.get("intento") or 0),
    )


def _resultado_ajeno(
    ejecucion_id: str, observador: Callable[[Mapping[str, Any]], None] | None,
) -> ResultadoOperacion:
    _emitir(observador, {"etapa": "toma", "resultado": "ajena",
                         "codigo": "neurocnt_ejecucion_ajena", "ejecucion_id": ejecucion_id})
    return ResultadoOperacion(
        "ejecucion_ajena", "neurocnt_ejecucion_ajena",
        MENSAJES_OPERACION["neurocnt_ejecucion_ajena"], ejecucion_id,
    )


def _ejecucion_ajena(
    trabajo: Mapping[str, Any], deps: Mapping[str, Any],
    observador: Callable[[Mapping[str, Any]], None] | None,
) -> ResultadoOperacion | None:
    """La fila tomada debe ser la pedida y pertenecer al análisis de la corrida.

    Si no lo es, no se ejecuta ninguna fase: la posesión caduca por lease y ningún
    desenlace de otro expediente llega al análisis de la corrida.
    """
    pedida = str(deps["ejecucion_id"])
    analisis = deps.get("analisis_id")
    if str(trabajo.get("id")) != pedida or (
            analisis and str(trabajo.get("analisis_id")) != str(analisis)):
        return _resultado_ajeno(pedida, observador)
    return None


def procesar_ejecucion_neurocnt(
    deps: Mapping[str, Any], *, config: ConfiguracionNeuroCNT,
    observador: Callable[[Mapping[str, Any]], None] | None = None,
) -> ResultadoOperacion:
    """Un ciclo durable: reclama un trabajo, ejecuta las tres fases y cierra.

    ``deps``: ``repositorio`` (contrato de `RepositorioNeuroCNT`), ``vlm`` y
    ``evaluador`` (proveedores con su ``configuracion.habilitado``),
    ``consulta_proveedor(token)``, ``worker_id`` e ``intervalo_latido_s``.

    Con ``ejecucion_id`` (y ``analisis_id``) toma exactamente esa ejecución con
    ``tomar_de``: es el modo de la corrida, que solo procesa el subtrabajo que
    registró. Sin ``ejecucion_id`` toma el trabajo tomable más antiguo (modo de
    recuperación operativa) y sin trabajo devuelve ``cola_vacia`` sin abrir red.
    """
    repositorio = deps["repositorio"]
    worker_id = str(deps.get("worker_id") or "neurocnt-worker")
    ejecucion_pedida = deps.get("ejecucion_id")
    if ejecucion_pedida:
        trabajo = repositorio.tomar_de(worker_id, str(ejecucion_pedida))
        if not trabajo:
            return _desenlace_no_tomada(repositorio, deps, observador)
        ajeno = _ejecucion_ajena(trabajo, deps, observador)
        if ajeno is not None:
            return ajeno
    else:
        trabajo = repositorio.tomar(worker_id)
        if not trabajo:
            _emitir(observador, {"etapa": "toma", "resultado": "cola_vacia"})
            return ResultadoOperacion(
                "cola_vacia", "cola_vacia", MENSAJES_OPERACION["cola_vacia"])
    estado = _Estado(
        ejecucion_id=str(trabajo["id"]),
        analisis_id=str(trabajo["analisis_id"]),
        reporte_id=str(trabajo["reporte_id"]),
        token=str(trabajo["token"]),
        intento=int(trabajo.get("intento", 1)),
        max_intentos=int(trabajo.get("max_intentos", 1)),
    )
    _emitir(observador, {
        "etapa": "toma", "resultado": "en_proceso", "ejecucion_id": estado.ejecucion_id,
        "intento": estado.intento, "intentos_max": estado.max_intentos,
    })
    latido = _Latido(
        repositorio.latir, estado, deps.get("intervalo_latido_s", 30), observador)
    with latido:
        try:
            estado.contexto = repositorio.contexto_canonico(estado.reporte_id)
            estado.vehiculo = repositorio.vehiculo_objetivo(estado.reporte_id)
            _fase_visual(deps, estado, observador)
            derivadas_procesables = estado.derivadas_procesables
            _, omitidas_nucleo = particionar_capacidades(
                hechos=estado.hechos, contexto=estado.contexto, vehiculo=estado.vehiculo,
                derivadas_procesables=derivadas_procesables,
            )
            for omision in omitidas_nucleo:
                estado.omitidas.setdefault(omision["capacidad"], omision["motivo"])
            _fase_consulta(deps, estado, config, observador)
            _fase_evaluacion(deps, estado, observador)
        except PosesionPerdida as exc:
            _emitir(observador, {"etapa": "cierre", "estado": "posesion_perdida",
                                 "codigo": "neurocnt_posesion_invalida"})
            return ResultadoOperacion(
                "posesion_perdida", "neurocnt_posesion_invalida",
                MENSAJES_OPERACION["neurocnt_posesion_invalida"],
                estado.ejecucion_id, estado.intento, tuple(estado.fases), (),
            )
        except _FalloFase as fallo:
            return _finalizar_fallo(repositorio, estado, fallo, observador)
        except Exception as exc:  # noqa: BLE001
            codigo, reintentable = _codigo_y_reintento(exc, "operacion")
            return _finalizar_fallo(
                repositorio, estado, _FalloFase(codigo, reintentable, "operacion"), observador)
        try:
            return _finalizar_completada(repositorio, estado, observador)
        except PosesionPerdida:
            _emitir(observador, {"etapa": "cierre", "estado": "posesion_perdida",
                                 "codigo": "neurocnt_posesion_invalida"})
            return ResultadoOperacion(
                "posesion_perdida", "neurocnt_posesion_invalida",
                MENSAJES_OPERACION["neurocnt_posesion_invalida"],
                estado.ejecucion_id, estado.intento, tuple(estado.fases), (),
            )
        except Exception as exc:  # noqa: BLE001
            return _sin_finalizar(estado, exc, observador, causa="completada")


def construir_dependencias_neurocnt(
    *, repositorio: Any, vlm: Any, evaluador: Any,
    consulta_proveedor: Callable[[str], Any], worker_id: str,
    intervalo_latido_s: float = 30,
    ejecucion_id: str | None = None, analisis_id: str | None = None,
) -> dict[str, Any]:
    """Contrato de dependencias del ciclo, sin construir adaptadores ni abrir red.

    ``ejecucion_id`` y ``analisis_id`` fijan la toma a la ejecución registrada por
    la corrida; sin ellos el ciclo toma de la cola global.
    """
    deps: dict[str, Any] = {
        "repositorio": repositorio,
        "vlm": vlm,
        "evaluador": evaluador,
        "consulta_proveedor": consulta_proveedor,
        "worker_id": worker_id,
        "intervalo_latido_s": intervalo_latido_s,
    }
    if ejecucion_id is not None:
        deps["ejecucion_id"] = str(ejecucion_id)
        deps["analisis_id"] = None if analisis_id is None else str(analisis_id)
    return deps


def ejecutar_subtrabajo_neurocnt(
    trabajo: Mapping[str, Any], *, repositorio: Any, vlm: Any, evaluador: Any,
    consulta_proveedor: Callable[[str], Any], worker_id: str,
    config: ConfiguracionNeuroCNT, intervalo_latido_s: float = 30,
    observador: Callable[[Mapping[str, Any]], None] | None = None,
) -> ResultadoOperacion:
    """Hook de la corrida: registra el subtrabajo del análisis y procesa solo ese.

    ``registrar`` es idempotente por ``neurocnt:{analisis_id}:v1`` y devuelve el
    id de la ejecución; la toma se hace por ese id (``tomar_de``), de modo que el
    desenlace que vuelve a la corrida es siempre el de su propio análisis.
    """
    analisis_id = str(trabajo["analisis_id"])
    try:
        ejecucion_id = repositorio.registrar(
            analisis_id=analisis_id,
            reporte_id=str(trabajo["reporte_id"]),
            idempotency_key=CLAVE_IDEMPOTENCIA.format(analisis_id=analisis_id, version=1),
            version=1,
            max_intentos=config.max_intentos,
        )
    except Exception as exc:  # noqa: BLE001 — el desenlace decide el hook
        codigo = getattr(exc, "codigo", None)
        if not isinstance(codigo, str) or not _PATRON_CODIGO.fullmatch(codigo):
            codigo = "neurocnt_worker_registro_fallido"
        reintentable = bool(getattr(exc, "reintentable", False))
        _emitir(observador, {"etapa": "registro", "resultado": "fallo", "codigo": codigo,
                             "reintentable": reintentable})
        return ResultadoOperacion(
            "fallida_reintentable" if reintentable else "fallida_definitiva",
            codigo, MENSAJES_OPERACION["neurocnt_worker_registro_fallido"],
        )
    return procesar_ejecucion_neurocnt(
        construir_dependencias_neurocnt(
            repositorio=repositorio, vlm=vlm, evaluador=evaluador,
            consulta_proveedor=consulta_proveedor, worker_id=worker_id,
            intervalo_latido_s=intervalo_latido_s,
            ejecucion_id=str(ejecucion_id), analisis_id=analisis_id,
        ),
        config=config,
        observador=observador,
    )


__all__ = [
    "CAPACIDADES_VISUALES",
    "CASOS_APAGADOS",
    "CASOS_ENTREGADOS",
    "CASOS_FORMA_INVALIDA",
    "CASOS_LECTURA_FALLIDA",
    "CASOS_VERSION_SIN_APARTADO",
    "CASOS_SIN_CONFIGURACION",
    "CASOS_SIN_ORIGEN",
    "CLAVE_IDEMPOTENCIA",
    "ESTADOS_TERMINALES",
    "FRONTERA_DESHABILITADA",
    "LIMITE_EVIDENCIAS",
    "MENSAJES_OPERACION",
    "PASO_PRINCIPAL",
    "SIN_CATALOGO_HABILITADO",
    "SIN_DERIVADAS_PROCESABLES",
    "SIN_FUENTES_HABILITADAS",
    "SIN_SOPORTE_NORMATIVO",
    "VERSION_AVISO_RELATO",
    "ResultadoOperacion",
    "construir_dependencias_neurocnt",
    "ejecutar_subtrabajo_neurocnt",
    "procesar_ejecucion_neurocnt",
]
