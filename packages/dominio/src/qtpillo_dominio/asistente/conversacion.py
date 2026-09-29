"""Un turno del asistente: `preparar_turno` valida y minimiza la consulta; `responder_asistente` produce los eventos.

La validación es ansiosa (DD-02): `preparar_turno` corre antes de abrir el stream y lanza
`ErrorDominio("contrato_invalido", "invalido", {"campo": …})` por las reglas que el JSON Schema no expresa:

- hay al menos un mensaje de la persona y el último es de rol `usuario` o `herramienta`;
- cada resultado responde a una llamada del mensaje de asistente anterior, con el mismo nombre y una sola vez, y el
  último bloque de resultados responde a todas sus llamadas;
- las llamadas del historial son del catálogo y con argumentos válidos;
- como máximo `max_rondas` rondas de herramientas desde la última pregunta;
- cada resultado mide como máximo 4 KiB en JSON compacto.

Luego oculta datos personales en todos los textos y resultados, recorta a las últimas `max_mensajes_usuario` preguntas
y decide qué herramientas se ofrecen (la intersección de lo que declara la web con el catálogo de la audiencia y la
superficie; ninguna al llegar al tope de rondas).

`responder_asistente` es un generador síncrono de `AsistenteEventoV1` que termina siempre con exactamente un `fin` o un
`error`: reenvía el texto del motor ya limpio (sin enlaces externos, emojis ni admiración y con un tope de caracteres),
valida las llamadas del modelo (las inválidas se descartan, DD-05; si ninguna sirve y no hubo texto, pide texto sin
herramientas) y cierra con enlaces, sugerencias y fuentes. Sin motor, o si el motor falla antes del primer texto,
responde la guía sin IA (`degradado`); si falla después, emite `error` con `motor_interrumpido`.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from pydantic import BaseModel

from qtpillo_contratos import AsistenteConsultaV1, AsistenteEventoV1
from qtpillo_dominio.asistente.conocimiento import Audiencia, Coincidencia, Conocimiento, RutaMapa, Superficie, terminos
from qtpillo_dominio.asistente.enlaces import FiltroTexto, enlaces_de, enlaces_de_respaldo, enlaces_de_rutas, rutas_permitidas
from qtpillo_dominio.asistente.herramientas import (
    CATALOGO,
    MAX_BYTES_RESULTADO,
    PATRON_MARCADOR,
    Herramienta,
    herramientas_ofrecidas,
    tamano_resultado,
    validar_argumentos,
    validar_llamada,
)
from qtpillo_dominio.asistente.instrucciones import PROMPT_VERSION, hora_bogota, mensaje_contexto, prompt_estable
from qtpillo_dominio.asistente.privacidad import ocultar_datos_personales, ocultar_en_valor
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.puertos import (
    FinMotor,
    LlamadaMotor,
    MensajeMotor,
    MotorConversacional,
    PeticionMotor,
    Reloj,
    TextoMotor,
)

PATRON_ID_LLAMADA = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-"
ENCABEZADO_GUIA = "Te respondo con la guía de QTPillo, sin inteligencia artificial."
SIN_COINCIDENCIAS_GUIA = (
    "No encontré eso en la guía. Puedo ayudarte con cómo reportar, el estado de tus reportes, la privacidad de tus "
    "datos, la verificación de un expediente, las infracciones y el pico y placa."
)
RUTAS_GUIA_POR_DEFECTO = ("/como-funciona", "/contacto")
MAX_LLAMADAS = 4
MAX_PROFUNDIDAD_RESULTADO = 10
_MARCAS_PRIVACIDAD = re.compile(r"\[(?:PLACA(?:_[1-9])?|correo|telefono|documento)\]")


@dataclass(frozen=True)
class LimitesConversacion:
    """Topes del turno. `max_caracteres_respuesta` coincide con el máximo de un mensaje `asistente` del historial."""

    max_rondas: int = 3
    max_mensajes_usuario: int = 12
    max_bytes_resultado: int = MAX_BYTES_RESULTADO
    max_caracteres_respuesta: int = 2500
    max_caracteres_evento: int = 2000


LIMITES = LimitesConversacion()


@dataclass(frozen=True)
class TurnoPreparado:
    """Consulta validada y minimizada, lista para responder; no contiene datos personales ni identificadores de ruta."""

    audiencia: Audiencia
    superficie: Superficie
    ruta: str
    ruta_mapa: RutaMapa | None
    conocimiento: Conocimiento
    instante: datetime
    historial: tuple[MensajeMotor, ...]
    herramientas: tuple[Herramienta, ...]
    rondas: int
    al_tope: bool
    pregunta: str
    ocultaciones: int
    limites: LimitesConversacion = LIMITES
    marcadores_placa: tuple[str, ...] = ()


@dataclass
class MetricasTurno:
    """Métricas de una respuesta para el log de la API; nunca contenido."""

    audiencia: str = "publico"
    rondas: int = 0
    llamadas_motor: int = 0
    herramientas_pedidas: int = 0
    herramientas_invalidas: int = 0
    herramientas_emitidas: int = 0
    ocultaciones: int = 0
    caracteres: int = 0
    degradado: bool = False
    motivo: str | None = None
    error: str | None = None
    modelo: str | None = None
    tokens_entrada: int | None = None
    tokens_salida: int | None = None
    conocimiento_version: str | None = None
    prompt_version: str = PROMPT_VERSION
    extra: dict[str, Any] = field(default_factory=dict)


def _invalido(campo: str) -> ErrorDominio:
    return ErrorDominio("contrato_invalido", "invalido", {"campo": campo})


def _profundidad(valor: object) -> int:
    """Niveles de anidamiento de un valor JSON, sin recursión (un resultado hostil no agota la pila)."""
    maxima, pendientes = 0, [(valor, 1)]
    while pendientes:
        actual, nivel = pendientes.pop()
        if isinstance(actual, Mapping):
            maxima = max(maxima, nivel)
            pendientes.extend((interno, nivel + 1) for interno in actual.values())
        elif isinstance(actual, (list, tuple)):
            maxima = max(maxima, nivel)
            pendientes.extend((interno, nivel + 1) for interno in actual)
        if maxima > MAX_PROFUNDIDAD_RESULTADO:
            break
    return maxima


def _datos(consulta: AsistenteConsultaV1 | Mapping[str, Any]) -> dict[str, Any]:
    modelo = consulta if isinstance(consulta, BaseModel) else AsistenteConsultaV1.model_validate(dict(consulta))
    for posicion, mensaje in enumerate(modelo.mensajes):
        resultado = getattr(getattr(mensaje, "root", mensaje), "resultado", None)
        if resultado is not None and _profundidad(resultado) > MAX_PROFUNDIDAD_RESULTADO:
            raise _invalido(f"mensajes/{posicion}/resultado")
    try:
        return modelo.model_dump(mode="json", exclude_unset=True)
    except (ValueError, RecursionError):
        raise _invalido("mensajes") from None


def _validar_estructura(mensajes: list[dict[str, Any]], limites: LimitesConversacion) -> int:
    """Aplica las reglas del turno y devuelve cuántas rondas de herramientas lleva la última pregunta."""
    if not any(m["rol"] == "usuario" for m in mensajes):
        raise _invalido("mensajes")
    if mensajes[-1]["rol"] not in {"usuario", "herramienta"}:
        raise _invalido(f"mensajes/{len(mensajes) - 1}/rol")
    pendientes: dict[str, str] = {}
    respondidas: set[str] = set()
    for posicion, mensaje in enumerate(mensajes):
        rol = mensaje["rol"]
        if rol == "usuario":
            pendientes, respondidas = {}, set()
        elif rol == "asistente":
            llamadas = mensaje.get("llamadas") or []
            ids = [llamada["id"] for llamada in llamadas]
            if len(set(ids)) != len(ids):
                raise _invalido(f"mensajes/{posicion}/llamadas")
            for indice, llamada in enumerate(llamadas):
                if validar_argumentos(llamada["nombre"], llamada["argumentos"], CATALOGO) is None:
                    raise _invalido(f"mensajes/{posicion}/llamadas/{indice}")
            pendientes, respondidas = {llamada["id"]: llamada["nombre"] for llamada in llamadas}, set()
        else:
            llamada_id = mensaje["llamada_id"]
            if llamada_id not in pendientes or llamada_id in respondidas:
                raise _invalido(f"mensajes/{posicion}/llamada_id")
            if pendientes[llamada_id] != mensaje["nombre"]:
                raise _invalido(f"mensajes/{posicion}/nombre")
            if tamano_resultado(mensaje["resultado"]) > limites.max_bytes_resultado:
                raise _invalido(f"mensajes/{posicion}/resultado")
            respondidas.add(llamada_id)
    if mensajes[-1]["rol"] == "herramienta" and respondidas != set(pendientes):
        raise _invalido(f"mensajes/{len(mensajes) - 1}")
    ultima_pregunta = max(i for i, m in enumerate(mensajes) if m["rol"] == "usuario")
    rondas = sum(1 for m in mensajes[ultima_pregunta + 1 :] if m["rol"] == "asistente" and m.get("llamadas"))
    if rondas > limites.max_rondas:
        raise _invalido("mensajes")
    return rondas


def _recortar(mensajes: list[dict[str, Any]], maximo: int) -> list[dict[str, Any]]:
    preguntas = [i for i, m in enumerate(mensajes) if m["rol"] == "usuario"]
    return mensajes[preguntas[-maximo] :] if len(preguntas) > maximo else mensajes


def _historial(mensajes: list[dict[str, Any]]) -> tuple[tuple[MensajeMotor, ...], str, int]:
    """Mensajes neutros ya ocultados, la última pregunta y cuántos datos personales se ocultaron."""
    conteos: dict[str, int] = {}
    respondidas = {m["llamada_id"] for m in mensajes if m["rol"] == "herramienta"}
    historial: list[MensajeMotor] = []
    pregunta = ""
    for mensaje in mensajes:
        rol = mensaje["rol"]
        if rol == "herramienta":
            resultado = ocultar_en_valor(mensaje["resultado"], conteos)
            historial.append(
                MensajeMotor(
                    "herramienta",
                    json.dumps(resultado, ensure_ascii=False, separators=(",", ":")),
                    llamada_id=mensaje["llamada_id"],
                    nombre=mensaje["nombre"],
                )
            )
            continue
        texto = ocultar_en_valor(mensaje.get("texto", ""), conteos)
        if rol == "usuario":
            historial.append(MensajeMotor("usuario", texto))
            pregunta = texto
            continue
        llamadas = tuple(
            LlamadaMotor(
                llamada["id"],
                llamada["nombre"],
                json.dumps(validar_argumentos(llamada["nombre"], llamada["argumentos"], CATALOGO), ensure_ascii=False),
            )
            for llamada in mensaje.get("llamadas") or []
            if llamada["id"] in respondidas
        )
        if texto or llamadas:
            historial.append(MensajeMotor("asistente", texto, llamadas))
    return tuple(historial), pregunta, sum(conteos.values())


def preparar_turno(
    consulta: AsistenteConsultaV1 | Mapping[str, Any],
    *,
    audiencia: Audiencia,
    conocimiento: Conocimiento,
    reloj: Reloj,
    limites: LimitesConversacion = LIMITES,
) -> TurnoPreparado:
    """Valida las reglas del turno (422 antes de transmitir), oculta datos personales y decide las herramientas."""
    datos = _datos(consulta)
    mensajes: list[dict[str, Any]] = datos["mensajes"]
    contexto: dict[str, Any] = datos["contexto"]
    rondas = _validar_estructura(mensajes, limites)
    historial, pregunta, ocultaciones = _historial(_recortar(mensajes, limites.max_mensajes_usuario))
    superficie: Superficie = contexto["superficie"]
    al_tope = rondas >= limites.max_rondas
    ofrecidas = () if al_tope else herramientas_ofrecidas(contexto["herramientas"], audiencia=audiencia, superficie=superficie)
    marcadores = tuple(
        coincidencia.group(0) for mensaje in historial if mensaje.rol == "usuario" for coincidencia in PATRON_MARCADOR.finditer(mensaje.texto)
    )
    return TurnoPreparado(
        audiencia=audiencia,
        superficie=superficie,
        ruta=contexto["ruta"],
        ruta_mapa=conocimiento.ruta_actual(contexto["ruta"], audiencia, superficie),
        conocimiento=conocimiento,
        instante=reloj.ahora(),
        historial=historial,
        herramientas=ofrecidas,
        rondas=rondas,
        al_tope=al_tope,
        pregunta=pregunta,
        ocultaciones=ocultaciones,
        limites=limites,
        marcadores_placa=marcadores,
    )


# --------------------------------------------------------------------------------------------------- respuesta


class _FalloMotor(Exception):
    def __init__(self, code: str, motivo: object = None) -> None:
        super().__init__(code)
        self.code = code
        self.motivo = motivo if isinstance(motivo, str) else None


def _peticion(turno: TurnoPreparado, *, sin_herramientas: bool) -> PeticionMotor:
    sin = sin_herramientas or turno.al_tope
    sistema = MensajeMotor("sistema", prompt_estable(turno.conocimiento, turno.audiencia, turno.superficie))
    contexto = MensajeMotor(
        "sistema",
        mensaje_contexto(
            instante=turno.instante,
            superficie=turno.superficie,
            ruta=turno.ruta,
            ruta_mapa=turno.ruta_mapa,
            herramientas=turno.herramientas,
            sin_herramientas=sin,
        ),
    )
    herramientas = () if sin else tuple(h.para_motor() for h in turno.herramientas)
    return PeticionMotor((sistema, contexto, *turno.historial), herramientas)


class _Salida:
    """Texto que ya salió hacia la persona: limpio, en eventos de hasta `max_caracteres_evento` y con tope total."""

    def __init__(self, turno: TurnoPreparado) -> None:
        self._limites = turno.limites
        self._filtro = FiltroTexto(rutas_permitidas(turno.conocimiento, turno.audiencia, turno.superficie))
        self.texto = ""
        self.lleno = False

    @property
    def emitido(self) -> bool:
        return bool(self.texto)

    @property
    def marcado_retirado(self) -> bool:
        return self._filtro.marcado_retirado

    def _eventos(self, limpio: str) -> Iterator[AsistenteEventoV1]:
        if not self.texto:
            limpio = limpio.lstrip()
        disponible = self._limites.max_caracteres_respuesta - len(self.texto)
        if len(limpio) >= disponible:
            limpio, self.lleno = limpio[: max(disponible, 0)], True
        for inicio in range(0, len(limpio), self._limites.max_caracteres_evento):
            trozo = limpio[inicio : inicio + self._limites.max_caracteres_evento]
            if trozo:
                self.texto += trozo
                yield AsistenteEventoV1(tipo="texto", texto=trozo)

    def alimentar(self, fragmento: str) -> Iterator[AsistenteEventoV1]:
        if not self.lleno:
            yield from self._eventos(self._filtro.alimentar(fragmento))

    def cerrar(self) -> Iterator[AsistenteEventoV1]:
        resto = self._filtro.cerrar()
        if resto and not self.lleno:
            yield from self._eventos(resto)


def _siguiente(fragmentos: Iterator[object]) -> object | None:
    """Siguiente fragmento del motor (`None` al terminar); cualquier fallo del adaptador es `_FalloMotor`."""
    try:
        return next(fragmentos)
    except StopIteration:
        return None
    except ErrorDominio as exc:
        raise _FalloMotor(exc.code if exc.tipo == "dependencia" else "motor_no_disponible", exc.detalle.get("motivo")) from None
    except Exception:  # noqa: BLE001 — un adaptador defectuoso no debe romper el stream ni filtrar su traza
        raise _FalloMotor("motor_no_disponible") from None


def _transmitir(motor: MotorConversacional, peticion: PeticionMotor, salida: _Salida, metricas: MetricasTurno):
    """Reenvía el texto limpio del motor y devuelve `(llamadas, fin)`; cierra siempre la transmisión del motor."""
    llamadas: list[LlamadaMotor] = []
    fin: FinMotor | None = None
    metricas.llamadas_motor += 1
    try:
        fragmentos = iter(motor.transmitir(peticion))
    except ErrorDominio as exc:
        raise _FalloMotor(exc.code if exc.tipo == "dependencia" else "motor_no_disponible", exc.detalle.get("motivo")) from None
    except Exception:  # noqa: BLE001
        raise _FalloMotor("motor_no_disponible") from None
    try:
        while (fragmento := _siguiente(fragmentos)) is not None:
            if isinstance(fragmento, TextoMotor):
                yield from salida.alimentar(fragmento.texto)
                if salida.lleno:
                    break
            elif isinstance(fragmento, LlamadaMotor):
                llamadas.append(fragmento)
            elif isinstance(fragmento, FinMotor):
                fin = fragmento
    finally:
        cerrar = getattr(fragmentos, "close", None)
        if callable(cerrar):
            cerrar()
        if salida.marcado_retirado:
            metricas.extra["marcado_retirado"] = True
    yield from salida.cerrar()
    if fin is not None:
        metricas.modelo = fin.modelo or metricas.modelo
        metricas.tokens_entrada = _sumar(metricas.tokens_entrada, fin.tokens_entrada)
        metricas.tokens_salida = _sumar(metricas.tokens_salida, fin.tokens_salida)
    elif not salida.lleno:
        raise _FalloMotor("motor_interrumpido")
    return llamadas, fin


def _sumar(actual: int | None, nuevo: int | None) -> int | None:
    return nuevo if actual is None else actual + (nuevo or 0)


def _id_llamada(propuesto: str, posicion: int, ronda: int, usados: set[str]) -> str:
    valido = 1 <= len(propuesto) <= 64 and all(c in PATRON_ID_LLAMADA for c in propuesto)
    identificador = propuesto if valido and propuesto not in usados else f"llamada_{ronda}_{posicion}"
    usados.add(identificador)
    return identificador


def _llamadas_validas(turno: TurnoPreparado, llamadas: Sequence[LlamadaMotor], metricas: MetricasTurno) -> list[dict[str, Any]]:
    """Llamadas del modelo normalizadas y válidas (4 como máximo); ajustes y errores van a las métricas, sin valores."""
    validas: list[dict[str, Any]] = []
    usados: set[str] = set()
    ajustes: list[str] = []
    errores: list[str] = []
    hoy = hora_bogota(turno.instante).date()
    for posicion, llamada in enumerate(llamadas, start=1):
        validacion = validar_llamada(llamada.nombre, llamada.argumentos_json, turno.herramientas, hoy=hoy,
                                     marcadores=turno.marcadores_placa)
        ajustes.extend(validacion.ajustes)
        errores.extend(validacion.errores)
        if validacion.argumentos is None or len(validas) >= MAX_LLAMADAS:
            continue
        validas.append({"id": _id_llamada(llamada.id, posicion, turno.rondas + 1, usados), "nombre": llamada.nombre,
                        "argumentos": validacion.argumentos})
    if ajustes:
        metricas.extra["ajustes"] = ",".join(dict.fromkeys(ajustes))
    if errores:
        metricas.extra["invalidas"] = ",".join(dict.fromkeys(errores))
    return validas


def _coincidencias(turno: TurnoPreparado, texto: str = "") -> list[Coincidencia]:
    """Fichas más afines a la pregunta (y a la respuesta, si la hay); las marcas de privacidad no cuentan."""
    consulta = _MARCAS_PRIVACIDAD.sub(" ", f"{turno.pregunta} {texto}").strip()
    return turno.conocimiento.buscar(consulta, turno.audiencia, limite=3) if consulta else []


def _sugerencias(turno: TurnoPreparado, coincidencias: Sequence[Coincidencia]) -> list[str]:
    propia = set(terminos(turno.pregunta))
    sugerencias: list[str] = []
    for coincidencia in coincidencias:
        for pregunta in coincidencia.ficha.preguntas:
            if pregunta not in sugerencias and set(terminos(pregunta)) != propia:
                sugerencias.append(pregunta)
    return sugerencias[:3]


def _fin(
    turno: TurnoPreparado,
    *,
    motivo: str,
    modelo: str | None,
    texto: str = "",
    coincidencias: Sequence[Coincidencia] = (),
) -> AsistenteEventoV1:
    enlaces: list[dict[str, str]] = []
    sugerencias: list[str] = []
    fuentes: list[dict[str, str]] = []
    if motivo != "herramientas":
        permitidas = rutas_permitidas(turno.conocimiento, turno.audiencia, turno.superficie)
        internos = enlaces_de(texto, permitidas) or enlaces_de_respaldo([c.ficha for c in coincidencias], permitidas)
        if not internos and motivo == "degradado":
            internos = enlaces_de_rutas(RUTAS_GUIA_POR_DEFECTO, permitidas)
        enlaces = [{"ruta": e.ruta, "etiqueta": e.etiqueta} for e in internos]
        sugerencias = _sugerencias(turno, coincidencias)
        fuentes = [{"id": c.ficha.id, "titulo": c.ficha.titulo} for c in coincidencias]
    return AsistenteEventoV1(
        tipo="fin",
        motivo=motivo,
        enlaces=enlaces,
        sugerencias=sugerencias,
        fuentes=fuentes,
        motor={
            "modelo": modelo if motivo != "degradado" else None,
            "degradado": motivo == "degradado",
            "audiencia": turno.audiencia,
            "prompt_version": PROMPT_VERSION,
        },
    )


def texto_guia(turno: TurnoPreparado, coincidencias: Sequence[Coincidencia]) -> str:
    """Respuesta determinista de la guía: la ficha más afín completa y los títulos de las siguientes."""
    if not coincidencias:
        return f"{ENCABEZADO_GUIA}\n\n{SIN_COINCIDENCIAS_GUIA}"
    principal = coincidencias[0].ficha
    partes = [ENCABEZADO_GUIA, f"**{principal.titulo}**", principal.contenido]
    otras = [c.ficha.titulo for c in coincidencias[1:]]
    if otras:
        partes.append("También te puede servir:\n" + "\n".join(f"- {titulo}" for titulo in otras))
    return "\n\n".join(partes)


def _guia(turno: TurnoPreparado, metricas: MetricasTurno, causa: str | None, *, separar: bool = False) -> Iterator[AsistenteEventoV1]:
    metricas.degradado = True
    metricas.motivo = "degradado"
    if causa:
        metricas.extra["causa_degradado"] = causa
    coincidencias = _coincidencias(turno)
    if separar:
        yield AsistenteEventoV1(tipo="texto", texto="\n\n")
    salida = _Salida(turno)
    yield from salida.alimentar(texto_guia(turno, coincidencias))
    yield from salida.cerrar()
    metricas.caracteres = len(salida.texto)
    yield _fin(turno, motivo="degradado", modelo=None, coincidencias=coincidencias)


def responder_asistente(
    turno: TurnoPreparado,
    *,
    motor: MotorConversacional | None,
    metricas: MetricasTurno | None = None,
    causa_sin_motor: str = "motor_no_configurado",
) -> Iterator[AsistenteEventoV1]:
    """Eventos de la respuesta; el último es siempre un `fin` o un `error`. Sin motor responde la guía y registra
    `causa_sin_motor` (por ejemplo, el cupo diario agotado)."""
    metricas = metricas if metricas is not None else MetricasTurno()
    metricas.audiencia = turno.audiencia
    metricas.rondas = turno.rondas
    metricas.ocultaciones = turno.ocultaciones
    metricas.conocimiento_version = turno.conocimiento.version
    if motor is None:
        yield from _guia(turno, metricas, causa_sin_motor)
        return

    salida = _Salida(turno)
    respaldo = getattr(motor, "modelo", None)
    metricas.modelo = respaldo if isinstance(respaldo, str) else None
    try:
        llamadas, fin = yield from _transmitir(motor, _peticion(turno, sin_herramientas=False), salida, metricas)
        validas: list[dict[str, Any]] = []
        if llamadas and not turno.al_tope:
            validas = _llamadas_validas(turno, llamadas, metricas)
            metricas.herramientas_pedidas = len(llamadas)
            metricas.herramientas_invalidas = len(llamadas) - len(validas)
        if validas:
            metricas.herramientas_emitidas = len(validas)
            metricas.motivo = "herramientas"
            metricas.caracteres = len(salida.texto)
            yield AsistenteEventoV1(tipo="herramientas", llamadas=validas)
            yield _fin(turno, motivo="herramientas", modelo=metricas.modelo)
            return
        if llamadas and not turno.al_tope:
            previo = len(salida.texto)
            llamadas, fin = yield from _transmitir(motor, _peticion(turno, sin_herramientas=True), salida, metricas)
            if salida.emitido and len(salida.texto) == previo:
                yield from _guia(turno, metricas, "motor_sin_texto", separar=True)
                return
    except _FalloMotor as fallo:
        if fallo.motivo:
            metricas.extra["causa_motor"] = fallo.motivo
        if not salida.emitido:
            yield from _guia(turno, metricas, fallo.code)
            return
        metricas.error = "motor_interrumpido"
        metricas.caracteres = len(salida.texto)
        yield AsistenteEventoV1(tipo="error", code="motor_interrumpido",
                                detail="La respuesta se cortó. Puedes intentarlo de nuevo.")
        return
    if not salida.emitido:
        yield from _guia(turno, metricas, "motor_sin_texto")
        return
    motivo = "limite_herramientas" if turno.al_tope else "completo"
    metricas.motivo = motivo
    metricas.caracteres = len(salida.texto)
    yield _fin(turno, motivo=motivo, modelo=metricas.modelo, texto=salida.texto,
               coincidencias=_coincidencias(turno, salida.texto))


__all__ = [
    "ENCABEZADO_GUIA",
    "LIMITES",
    "LimitesConversacion",
    "MetricasTurno",
    "TurnoPreparado",
    "preparar_turno",
    "responder_asistente",
    "texto_guia",
]
