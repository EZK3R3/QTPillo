"""`MotorInnti`: el `MotorConversacional` del asistente sobre el gateway OpenAI-compatible de Innti (LiteLLM de Quipux).

`POST {base_url}/chat/completions` con `stream: true` y `stream_options.include_usage`, mensajes y herramientas en
formato OpenAI (`tools` de tipo `function`), `temperature` 0,2, `max_tokens` 1200 (el modelo razona antes de responder
y necesita margen) y `reasoning_effort` configurable (defecto `minimal`). Cabeceras `Authorization: Bearer`,
`Accept: text/event-stream` y `X-Request-ID` (uuid4).

Seguridad y robustez:
- La clave solo viaja a `HOSTS_APROBADOS_INNTI` por HTTPS sin credenciales, consulta, fragmento ni puerto (loopback solo
  si la configuración lo permite); se comprueba antes de cada envío. `follow_redirects=False`.
- Tiempos: conexión 5 s; primer byte 10 s desde el envío (cabeceras y primer dato); 20 s sin datos después; 45 s en
  total. Un hilo lector solo lee el cuerpo crudo (se pide `Accept-Encoding: identity`; gzip o deflate se descomprimen
  con `zlib` y un tope de bytes) y entrega los trozos por una cola, así esos plazos se cumplen aunque el gateway calle.
  El hilo principal es el único que cierra la respuesta. Cierre normal (`[DONE]` o `finish_reason` visto): espera al
  lector hasta 0,5 s para que lea el final del cuerpo y la conexión vuelva al pool (keep-alive). Plazo agotado,
  cancelación o error: apaga el socket para que el lector salga enseguida también en Linux.
- Tope de 512 KiB leídos.
- Un reintento mientras no se haya entregado ningún fragmento: ante 408, 425, 429 o 5xx, error de conexión, primer byte
  agotado, silencio o corte sin texto, error dentro del stream, marcado de herramienta que no se puede leer o fin por
  `length` sin texto (el razonamiento gastó los tokens; se repite con `max_tokens_reintento`). Nunca después de
  entregar texto.
- Parser SSE incremental: líneas `data:` (también en varias líneas por evento), comentarios, `[DONE]`, deltas de
  `content`, `tool_calls` acumulados por `index` (`id` y `name` en el primer delta, `arguments` en trozos),
  `finish_reason`, `usage` y `model`; un stream que termina sin `[DONE]` ni `finish_reason` está interrumpido.
- Marcado de herramientas en el texto: `innti-dev` (MiniMax por debajo) a veces escribe la llamada en `content`
  (`<tool_call>`, `<invoke name="…">`, `<parameter name="…">` o `<invoke>` anidado para cada parámetro, el separador
  `]<]minimax[>[`, o `[tool_call]` con el nombre y un objeto JSON). `FiltroMarcado` retiene el texto desde un `<`,
  `[` o `]` sospechoso hasta decidir y convierte el bloque en `LlamadaMotor`; si no se puede leer, es una falla (con
  reintento si aún no se entregó texto).
- Errores: `ErrorDominio(code, "dependencia", {estado | motivo})` con `code` en `CODES_MOTOR`; nunca el cuerpo, la URL
  ni la clave. `repr` sin clave.
- Observador: un evento por transmisión con `traza_id`, `proveedor_traza_id` saneado, estado HTTP, intentos, causas de
  los reintentos, resultado y causa final, duración, primer token, tokens (y en caché), costo si llega, bytes,
  herramientas y si hubo marcado; nunca prompt ni respuesta.
"""

from __future__ import annotations

import json
import logging
import queue
import sys
import re
import socket
import threading
import time
import zlib
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass, field
from typing import Any
from uuid import uuid4

import httpx

from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.puertos import FinMotor, FragmentoMotor, LlamadaMotor, MensajeMotor, PeticionMotor, TextoMotor

from qtpillo_adaptadores.configuracion import URL_INNTI_POR_DEFECTO, destino_innti_aprobado

MODELO_POR_DEFECTO = "innti-dev"
RAZONAMIENTO_POR_DEFECTO = "minimal"
RAZONAMIENTOS = frozenset({"minimal", "low", "medium", "high"})
ESTADOS_REINTENTABLES = frozenset({408, 425, 429, 500, 502, 503, 504})
PATRON_TRAZA = re.compile(r"^[A-Za-z0-9._:-]{1,80}$")
PATRON_MODELO = re.compile(r"^[A-Za-z0-9._:/-]{1,60}$")
CABECERAS_TRAZA = ("x-litellm-call-id", "x-request-id")
CABECERA_COSTO = "x-litellm-response-cost"
ROLES = {"sistema": "system", "usuario": "user", "asistente": "assistant", "herramienta": "tool"}
ESPERA_REINTENTO_MAXIMA = 2.0
ESPERA_CIERRE_NORMAL = 0.5
CODIFICACIONES_ZLIB = {"gzip": 16 + zlib.MAX_WBITS, "x-gzip": 16 + zlib.MAX_WBITS, "deflate": zlib.MAX_WBITS}
_log = logging.getLogger("qtpillo_adaptadores.innti")

# ------------------------------------------------------------------------------------------ marcado en el texto

SEPARADOR_MINIMAX = "]<]minimax[>["
MAX_MARCADO = 16 * 1024
_INICIO_MARCADO = re.compile(r"<(?:minimax:)?tool_call\s*>|\[tool_call\]|<invoke[\s>]|<parameter[\s>]", re.IGNORECASE)
_FIN_MARCADO = re.compile(r"</(?:minimax:)?tool_call\s*>|\[/tool_call\]", re.IGNORECASE)
_PREFIJOS_MARCADO = (
    SEPARADOR_MINIMAX, "<tool_call>", "<minimax:tool_call>", "[tool_call]", "<invoke ", "<invoke>", "<parameter ",
    "<parameter>",
)
_BLOQUE_CORCHETES = re.compile(r"\[tool_call\](.*?)(?:\[/tool_call\]|\Z)", re.IGNORECASE | re.DOTALL)
_NOMBRE_SUELTO = re.compile(r"\s*([A-Za-z_][A-Za-z0-9_]{0,63})\s*(.*)\Z", re.DOTALL)
_LARGO_PREFIJO = max(len(p) for p in _PREFIJOS_MARCADO)
_ETIQUETA = re.compile(r"<(/?)\s*(invoke|parameter|(?:minimax:)?tool_call)\b([^>]*)>", re.IGNORECASE)
_NOMBRE = re.compile(r"""name\s*=\s*["']?([A-Za-z0-9_.:-]+)""", re.IGNORECASE)


class MarcadoIlegible(Exception):
    """Marcado de herramienta en el texto que no se pudo convertir en llamadas."""


def _coercer(valor: str, esquema: Mapping[str, Any]) -> Any:
    """Valor de un parámetro del marcado con el tipo que declara el esquema de la herramienta."""
    texto = valor.strip().strip('"').strip("'").strip()
    tipo = esquema.get("type") if isinstance(esquema, Mapping) else None
    if tipo == "integer" and re.fullmatch(r"-?\d{1,9}", texto):
        return int(texto)
    if tipo == "boolean" and texto.lower() in {"true", "false"}:
        return texto.lower() == "true"
    return texto


def _objeto_json(texto: str) -> dict[str, Any] | None:
    texto = texto.strip()
    if texto.startswith("(") and texto.endswith(")"):
        texto = texto[1:-1].strip()
    if not texto:
        return {}
    try:
        objeto = json.loads(texto)
    except ValueError:
        return None
    return objeto if isinstance(objeto, dict) else None


def _parsear_corchetes(bloque: str, herramientas: Mapping[str, Mapping[str, Any]]) -> list[tuple[str, dict[str, Any]]]:
    """`[tool_call] nombre {json} [/tool_call]` o `[tool_call] {"name": …, "arguments": {…}} [/tool_call]`."""
    llamadas: list[tuple[str, dict[str, Any]]] = []
    for coincidencia in _BLOQUE_CORCHETES.finditer(bloque):
        contenido = coincidencia.group(1).strip()
        if "<invoke" in contenido.lower():
            llamadas += parsear_marcado(contenido, herramientas)
            continue
        entero = _objeto_json(contenido)
        if entero is not None and isinstance(entero.get("name"), str):
            argumentos = entero.get("arguments", entero.get("parameters", {}))
            if isinstance(argumentos, str):
                argumentos = _objeto_json(argumentos)
            if isinstance(argumentos, dict):
                llamadas.append((entero["name"], argumentos))
            continue
        suelto = _NOMBRE_SUELTO.match(contenido)
        if suelto is None:
            continue
        argumentos = _objeto_json(suelto.group(2))
        if argumentos is not None:
            llamadas.append((suelto.group(1), argumentos))
    return llamadas


def parsear_marcado(bloque: str, herramientas: Mapping[str, Mapping[str, Any]]) -> list[tuple[str, dict[str, Any]]]:
    """Llamadas `(nombre, argumentos)` de un bloque de marcado; tolera etiquetas mal cerradas.

    Una `<invoke>` abre una llamada si es la primera o si su nombre es una herramienta ofrecida; cualquier otra
    `<invoke>` o `<parameter>` con nombre es un parámetro, con el texto hasta la etiqueta siguiente como valor. Un
    objeto JSON dentro de la llamada se toma como sus argumentos.
    """
    if _BLOQUE_CORCHETES.search(bloque):
        return _parsear_corchetes(bloque.replace(SEPARADOR_MINIMAX, ""), herramientas)
    llamadas: list[tuple[str, dict[str, Any]]] = []
    etiquetas = list(_ETIQUETA.finditer(bloque.replace(SEPARADOR_MINIMAX, "")))
    texto = bloque.replace(SEPARADOR_MINIMAX, "")
    for posicion, etiqueta in enumerate(etiquetas):
        cierre, tipo = etiqueta.group(1), etiqueta.group(2).lower()
        if cierre or tipo.endswith("tool_call"):
            continue
        nombre = _NOMBRE.search(etiqueta.group(3))
        if nombre is None:
            continue
        fin = etiquetas[posicion + 1].start() if posicion + 1 < len(etiquetas) else len(texto)
        valor = texto[etiqueta.end() : fin]
        if tipo == "invoke" and (not llamadas or nombre.group(1) in herramientas):
            argumentos: dict[str, Any] = {}
            if valor.strip().startswith("{"):
                try:
                    objeto = json.loads(valor)
                except ValueError:
                    objeto = None
                if isinstance(objeto, dict):
                    argumentos.update(objeto)
            llamadas.append((nombre.group(1), argumentos))
        elif llamadas:
            propiedades = herramientas.get(llamadas[-1][0], {}).get("properties", {})
            llamadas[-1][1][nombre.group(1)] = _coercer(valor, propiedades.get(nombre.group(1), {}))
    return llamadas


class FiltroMarcado:
    """Separa del `content` en streaming el marcado de herramientas: `alimentar` devuelve el texto seguro y guarda las
    llamadas leídas en `llamadas`; `cerrar` entrega lo retenido. Un bloque ilegible lanza `MarcadoIlegible`."""

    def __init__(self, herramientas: Mapping[str, Mapping[str, Any]]) -> None:
        self._herramientas = herramientas
        self._pendiente = ""
        self._bloque: str | None = None
        self.llamadas: list[LlamadaMotor] = []
        self.detectado = False

    def _cerrar_bloque(self, bloque: str) -> None:
        leidas = parsear_marcado(bloque, self._herramientas)
        if not leidas:
            raise MarcadoIlegible
        for nombre, argumentos in leidas:
            self.llamadas.append(
                LlamadaMotor(f"marcado_{len(self.llamadas) + 1}", nombre, json.dumps(argumentos, ensure_ascii=False))
            )

    @staticmethod
    def _retener(texto: str) -> int:
        for posicion in range(max(0, len(texto) - _LARGO_PREFIJO), len(texto)):
            if texto[posicion] in "]<[":
                cola = texto[posicion:].lower()
                if any(prefijo.startswith(cola) for prefijo in _PREFIJOS_MARCADO):
                    return posicion
        return len(texto)

    def alimentar(self, fragmento: str) -> str:
        self._pendiente = (self._pendiente + fragmento).replace(SEPARADOR_MINIMAX, "")
        salida: list[str] = []
        while True:
            if self._bloque is not None:
                self._bloque += self._pendiente
                self._pendiente = ""
                fin = _FIN_MARCADO.search(self._bloque)
                if fin is None:
                    if len(self._bloque) > MAX_MARCADO:
                        raise MarcadoIlegible
                    break
                self._cerrar_bloque(self._bloque[: fin.end()])
                self._pendiente, self._bloque = self._bloque[fin.end() :], None
                continue
            inicio = _INICIO_MARCADO.search(self._pendiente)
            if inicio is not None:
                salida.append(self._pendiente[: inicio.start()])
                self._bloque, self._pendiente = self._pendiente[inicio.start() :], ""
                self.detectado = True
                continue
            corte = self._retener(self._pendiente)
            salida.append(self._pendiente[:corte])
            self._pendiente = self._pendiente[corte:]
            break
        return "".join(salida)

    def cerrar(self) -> str:
        resto, self._pendiente = self._pendiente.replace(SEPARADOR_MINIMAX, ""), ""
        if self._bloque is not None:
            bloque, self._bloque = self._bloque + resto, None
            self._cerrar_bloque(bloque)
            return ""
        return resto


# ------------------------------------------------------------------------------------------ configuración y estado


@dataclass(frozen=True, repr=False)
class ConfiguracionInnti:
    """Parámetros del motor; `api_key` nunca aparece en `repr`."""

    api_key: str = field(repr=False)
    base_url: str = URL_INNTI_POR_DEFECTO
    modelo: str = MODELO_POR_DEFECTO
    razonamiento: str | None = RAZONAMIENTO_POR_DEFECTO
    temperatura: float = 0.2
    max_tokens: int = 1200
    max_tokens_reintento: int = 2000
    timeout_conexion: float = 5.0
    timeout_primer_byte: float = 10.0
    timeout_lectura: float = 20.0
    timeout_total: float = 45.0
    max_bytes: int = 512 * 1024
    permitir_loopback: bool = False

    def __repr__(self) -> str:
        return (
            f"ConfiguracionInnti(base_url={self.base_url!r}, modelo={self.modelo!r}, razonamiento={self.razonamiento!r}, "
            f"max_tokens={self.max_tokens}, permitir_loopback={self.permitir_loopback})"
        )

    __str__ = __repr__


@dataclass
class _Estado:
    """Métricas de toda la transmisión (todos los intentos)."""

    traza_id: str
    intentos: int = 0
    estado_http: int | None = None
    proveedor_traza_id: str | None = None
    bytes: int = 0
    entregados: int = 0
    textos: int = 0
    primer_token_ms: float | None = None
    modelo: str | None = None
    tokens_entrada: int | None = None
    tokens_salida: int | None = None
    tokens_cache: int | None = None
    costo: float | None = None
    herramientas: int = 0
    marcado: bool = False
    finish_reason: str | None = None
    resultado: str = "cerrado"
    causa: str | None = None
    reintentos: list[str] = field(default_factory=list)


@dataclass
class _Intento:
    """Estado del parser de un intento."""

    filtro: FiltroMarcado
    datos: list[str] = field(default_factory=list)
    llamadas: dict[int, dict[str, str]] = field(default_factory=dict)
    recibido: bool = False
    hecho: bool = False
    finish_reason: str | None = None


class _Reintentable(Exception):
    """Falla sin fragmentos entregados: se puede repetir la petición una vez."""

    def __init__(self, motivo: str, *, code: str = "motor_no_disponible", **detalle: object) -> None:
        super().__init__(motivo)
        self.motivo = motivo
        self.code = code
        self.detalle = {"motivo": motivo, **detalle}


class _Plazo(Exception):
    def __init__(self, motivo: str) -> None:
        super().__init__(motivo)
        self.motivo = motivo


class _Transporte(Exception):
    """Falla del hilo lector; `clase` es la de la excepción original (para la causa del reintento)."""

    def __init__(self, clase: str) -> None:
        super().__init__(clase)
        self.clase = clase


class _Excedido(Exception):
    """El cuerpo descomprimido supera el tope de bytes."""


class Descompresor:
    """gzip o deflate (con o sin cabecera zlib) por trozos, sin producir más de `limite` bytes en total.

    En deflate, los dos primeros bytes deciden si hay cabecera zlib (RFC 1950) o es deflate crudo (RFC 1951).
    """

    def __init__(self, codificacion: str, limite: int) -> None:
        self._limite = limite
        self._producidos = 0
        self._cabecera = b""
        self._objeto: Any = None if codificacion == "deflate" else zlib.decompressobj(CODIFICACIONES_ZLIB[codificacion])

    def _salida(self, datos: bytes) -> bytes:
        self._producidos += len(datos)
        if self._producidos > self._limite:
            raise _Excedido
        return datos

    def alimentar(self, datos: bytes) -> bytes:
        if self._objeto is None:
            self._cabecera += datos
            if len(self._cabecera) < 2:
                return b""
            cmf, flg = self._cabecera[0], self._cabecera[1]
            con_cabecera = cmf & 0x0F == 8 and (cmf * 256 + flg) % 31 == 0
            self._objeto = zlib.decompressobj(zlib.MAX_WBITS if con_cabecera else -zlib.MAX_WBITS)
            datos, self._cabecera = self._cabecera, b""
        salida = self._objeto.decompress(datos, self._limite - self._producidos + 1)
        if self._objeto.unconsumed_tail:
            raise _Excedido
        return self._salida(salida)

    def cerrar(self) -> bytes:
        if self._objeto is None:
            return self.alimentar(b"") if len(self._cabecera) >= 2 else b""
        return self._salida(self._objeto.flush())


_FIN_LECTOR = object()


def _falla(code: str, **detalle: object) -> ErrorDominio:
    return ErrorDominio(code, "dependencia", detalle)


def _entero(valor: object) -> int | None:
    return valor if isinstance(valor, int) and not isinstance(valor, bool) and valor >= 0 else None


def _decimal(valor: object) -> float | None:
    try:
        numero = float(valor)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    return numero if numero >= 0 and numero == numero and numero != float("inf") else None


def _saneado(valor: str | None, patron: re.Pattern[str]) -> str | None:
    return valor if valor is not None and patron.fullmatch(valor) else None


def mensajes_openai(mensajes: tuple[MensajeMotor, ...]) -> list[dict[str, Any]]:
    """Mensajes neutros → formato OpenAI, uno a uno. Los dos de sistema van separados: el estable queda idéntico entre
    peticiones y el gateway lo reutiliza de su caché de prefijo (medido: unos 8 800 tokens en caché por petición)."""
    salida: list[dict[str, Any]] = []
    for mensaje in mensajes:
        rol = ROLES[mensaje.rol]
        if rol == "assistant" and mensaje.llamadas:
            salida.append(
                {
                    "role": "assistant",
                    "content": mensaje.texto or None,
                    "tool_calls": [
                        {"id": ll.id, "type": "function", "function": {"name": ll.nombre, "arguments": ll.argumentos_json}}
                        for ll in mensaje.llamadas
                    ],
                }
            )
        elif rol == "tool":
            salida.append({"role": "tool", "tool_call_id": mensaje.llamada_id, "name": mensaje.nombre, "content": mensaje.texto})
        else:
            salida.append({"role": rol, "content": mensaje.texto})
    return salida


class MotorInnti:
    """Implementación de `MotorConversacional` con `httpx.Client` síncrono (el stream se itera en el threadpool)."""

    def __init__(
        self,
        configuracion: ConfiguracionInnti,
        *,
        cliente: httpx.Client | None = None,
        observador: Callable[[Mapping[str, Any]], None] | None = None,
        reloj: Callable[[], float] = time.monotonic,
        dormir: Callable[[float], None] = time.sleep,
        generador_id: Callable[[], str] = lambda: str(uuid4()),
    ) -> None:
        self._config = configuracion
        self._cliente = cliente or httpx.Client(follow_redirects=False)
        self._observador = observador or _observar_en_log
        self._reloj = reloj
        self._dormir = dormir
        self._generador_id = generador_id
        self._lectores: list[threading.Thread] = []

    @property
    def modelo(self) -> str:
        return self._config.modelo

    def lectores_vivos(self) -> int:
        """Hilos lectores que siguen vivos (diagnóstico y pruebas); los terminados se olvidan."""
        self._lectores = [hilo for hilo in self._lectores if hilo.is_alive()]
        return len(self._lectores)

    def __repr__(self) -> str:
        return f"MotorInnti(base_url={self._config.base_url!r}, modelo={self._config.modelo!r})"

    __str__ = __repr__

    # ------------------------------------------------------------------------------------------ petición

    def cuerpo(self, peticion: PeticionMotor) -> dict[str, Any]:
        cuerpo: dict[str, Any] = {
            "model": self._config.modelo,
            "messages": mensajes_openai(peticion.mensajes),
            "stream": True,
            "stream_options": {"include_usage": True},
            "temperature": self._config.temperatura,
            "max_tokens": self._config.max_tokens,
        }
        if self._config.razonamiento:
            cuerpo["reasoning_effort"] = self._config.razonamiento
        if peticion.herramientas:
            cuerpo["tools"] = [
                {"type": "function", "function": {"name": h.nombre, "description": h.descripcion, "parameters": dict(h.parametros)}}
                for h in peticion.herramientas
            ]
            cuerpo["tool_choice"] = "auto"
        return cuerpo

    def _cabeceras(self, traza_id: str) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self._config.api_key}",
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
            "Accept-Encoding": "identity",
            "X-Request-ID": traza_id,
        }

    def _timeout(self) -> httpx.Timeout:
        """Hasta las cabeceras rige el plazo del primer byte; el cuerpo lo vigila `_trozos`."""
        return httpx.Timeout(
            connect=self._config.timeout_conexion,
            read=self._config.timeout_primer_byte,
            write=self._config.timeout_lectura,
            pool=self._config.timeout_conexion,
        )

    # ------------------------------------------------------------------------------------------ transmisión

    def transmitir(self, peticion: PeticionMotor) -> Iterator[FragmentoMotor]:
        url = f"{self._config.base_url}/chat/completions"
        estado = _Estado(traza_id=self._generador_id())
        inicio = self._reloj()
        herramientas = {h.nombre: dict(h.parametros) for h in peticion.herramientas}
        try:
            if not destino_innti_aprobado(url, permitir_loopback=self._config.permitir_loopback):
                raise _falla("motor_no_disponible", motivo="destino_no_aprobado")
            cuerpo = self.cuerpo(peticion)
            for intento in (1, 2):
                estado.intentos = intento
                try:
                    yield from self._intento(url, cuerpo, herramientas, inicio, estado)
                    estado.resultado = "ok"
                    return
                except _Reintentable as exc:
                    restante = self._config.timeout_total - (self._reloj() - inicio)
                    if intento == 1 and estado.entregados == 0 and restante > 1.0:
                        estado.reintentos.append(exc.motivo)
                        if exc.motivo == "longitud_sin_texto":
                            cuerpo = {**cuerpo, "max_tokens": max(self._config.max_tokens_reintento, self._config.max_tokens)}
                        continue
                    estado.causa = exc.motivo
                    raise _falla(exc.code, **exc.detalle) from None
            raise _falla("motor_no_disponible", motivo="reintentos")
        except ErrorDominio as exc:
            estado.resultado = exc.code
            motivo = exc.detalle.get("motivo")
            estado.causa = estado.causa or (motivo if isinstance(motivo, str) else None)
            raise
        finally:
            self._reportar(estado, inicio)

    def _intento(self, url: str, cuerpo: Mapping[str, Any], herramientas: Mapping[str, Mapping[str, Any]], inicio: float,
                 estado: _Estado) -> Iterator[FragmentoMotor]:
        envio = self._reloj()
        try:
            with self._cliente.stream(
                "POST", url, json=dict(cuerpo), headers=self._cabeceras(estado.traza_id), timeout=self._timeout(),
                follow_redirects=False,
            ) as respuesta:
                estado.estado_http = respuesta.status_code
                estado.proveedor_traza_id = next(
                    (t for t in (_saneado(respuesta.headers.get(c), PATRON_TRAZA) for c in CABECERAS_TRAZA) if t), None
                )
                estado.costo = _decimal(respuesta.headers.get(CABECERA_COSTO))
                if respuesta.status_code != 200:
                    if respuesta.status_code in ESTADOS_REINTENTABLES:
                        if estado.intentos == 1:
                            self._esperar(respuesta)
                        raise _Reintentable("estado_http", estado=respuesta.status_code)
                    code = "motor_no_disponible" if respuesta.status_code >= 500 else "motor_rechazo"
                    raise _falla(code, estado=respuesta.status_code)
                self._ampliar_lectura(respuesta)
                yield from self._leer(respuesta, envio, inicio, estado, FiltroMarcado(herramientas))
        except (httpx.ConnectError, httpx.ConnectTimeout):
            raise _Reintentable("conexion") from None
        except httpx.TimeoutException:
            raise _Reintentable("primer_byte_agotado") from None
        except httpx.HTTPError as exc:
            raise _Reintentable(f"transporte:{type(exc).__name__}") from None

    def _ampliar_lectura(self, respuesta: httpx.Response) -> None:
        """Después de las cabeceras, el socket espera hasta `timeout_lectura`; los plazos finos los aplica la cola."""
        try:
            respuesta.request.extensions["timeout"]["read"] = self._config.timeout_lectura
        except (KeyError, TypeError):
            pass

    def _esperar(self, respuesta: httpx.Response) -> None:
        sugerida = _decimal(respuesta.headers.get("retry-after"))
        self._dormir(min(sugerida if sugerida is not None else 0.5, ESPERA_REINTENTO_MAXIMA))

    def _trozos(self, respuesta: httpx.Response, envio: float, inicio: float, intento: _Intento) -> Iterator[bytes]:
        """Trozos del cuerpo leídos por un hilo: primer byte hasta `envio + timeout_primer_byte`, luego `timeout_lectura`
        entre trozos y nunca más allá de `inicio + timeout_total` (lanza `_Plazo`); gzip o deflate se descomprimen aquí.

        El lector solo itera `respuesta.stream` (sin decodificar ni cerrar); el hilo principal es el único que cierra la
        respuesta (al salir del `with` de `_intento`). Al terminar este generador:
        - cierre normal (`[DONE]` o `finish_reason` visto): el lector sigue hasta leer el final del cuerpo (el
          terminador del chunked) y se le espera hasta `ESPERA_CIERRE_NORMAL`, así la conexión vuelve al pool;
        - plazo agotado, cancelación, error, o un lector que no termina en esa espera: `detener` y `_despertar`, que
          apaga el socket para que un `recv` bloqueado vuelva enseguida.
        """
        cola: queue.SimpleQueue[object] = queue.SimpleQueue()
        detener = threading.Event()
        terminado = threading.Event()
        codificacion = respuesta.headers.get("content-encoding", "identity").strip().lower()
        descompresor = Descompresor(codificacion, self._config.max_bytes) if codificacion in CODIFICACIONES_ZLIB else None

        def leer() -> None:
            try:
                for trozo in respuesta.stream:
                    if detener.is_set():
                        return
                    cola.put(trozo)
            except BaseException as exc:  # noqa: BLE001 — se entrega al hilo que consume
                cola.put(exc)
                return
            finally:
                terminado.set()
            cola.put(_FIN_LECTOR)

        lector = threading.Thread(target=leer, name="innti-lector", daemon=True)
        self._lectores.append(lector)
        lector.start()
        try:
            while True:
                ahora = self._reloj()
                total = inicio + self._config.timeout_total - ahora
                fase = (self._config.timeout_lectura if intento.recibido
                        else envio + self._config.timeout_primer_byte - ahora)
                espera = min(total, fase)
                if espera <= 0:
                    raise _Plazo("tiempo_total" if total <= fase else "primer_byte_agotado")
                try:
                    elemento = cola.get(timeout=espera)
                except queue.Empty:
                    raise _Plazo("tiempo_total" if total <= fase else
                                 ("lectura_agotada" if intento.recibido else "primer_byte_agotado")) from None
                if elemento is _FIN_LECTOR:
                    if descompresor is not None:
                        resto = descompresor.cerrar()
                        if resto:
                            yield resto
                    return
                if isinstance(elemento, BaseException):
                    if isinstance(elemento, httpx.TimeoutException):
                        raise _Plazo("lectura_agotada" if intento.recibido else "primer_byte_agotado")
                    raise _Transporte(type(elemento).__name__)
                trozo = elemento if descompresor is None else descompresor.alimentar(elemento)  # type: ignore[arg-type]
                if trozo:
                    yield trozo
        finally:
            normal = intento.hecho or intento.finish_reason is not None
            if not (normal and terminado.wait(ESPERA_CIERRE_NORMAL)):
                detener.set()
                if not terminado.is_set():
                    self._despertar(respuesta)

    @staticmethod
    def _despertar(respuesta: httpx.Response) -> None:
        """Apaga el socket de la respuesta (si el transporte lo expone) para que el hilo lector salga de `recv`."""
        flujo = respuesta.extensions.get("network_stream")
        conexion = flujo.get_extra_info("socket") if flujo is not None and hasattr(flujo, "get_extra_info") else None
        if isinstance(conexion, socket.socket):
            try:
                socket.socket.shutdown(conexion, socket.SHUT_RDWR)
            except OSError:
                pass

    def _leer(self, respuesta: httpx.Response, envio: float, inicio: float, estado: _Estado,
              filtro: FiltroMarcado) -> Iterator[FragmentoMotor]:
        declarado = respuesta.headers.get("content-length")
        if declarado is not None and declarado.strip().isdigit() and int(declarado) > self._config.max_bytes:
            raise _falla("motor_no_disponible", motivo="respuesta_excedida")
        if "text/event-stream" not in respuesta.headers.get("content-type", ""):
            raise _falla("motor_no_disponible", motivo="tipo_de_contenido")
        codificacion = respuesta.headers.get("content-encoding", "identity").strip().lower()
        if codificacion not in {"", "identity", *CODIFICACIONES_ZLIB}:
            raise _falla("motor_no_disponible", motivo="codificacion_no_soportada")
        intento = _Intento(filtro=filtro)
        pendiente = b""
        trozos = self._trozos(respuesta, envio, inicio, intento)
        try:
            for trozo in trozos:
                if not trozo:
                    continue
                estado.bytes += len(trozo)
                intento.recibido = True
                if estado.bytes > self._config.max_bytes:
                    raise self._corte(estado, "respuesta_excedida")
                if self._reloj() - inicio > self._config.timeout_total:
                    raise self._corte(estado, "tiempo_total")
                pendiente += trozo
                while b"\n" in pendiente and not intento.hecho:
                    linea, pendiente = pendiente.split(b"\n", 1)
                    yield from self._contar(self._linea(linea.rstrip(b"\r"), inicio, estado, intento), estado)
                if intento.hecho:
                    break
            if not intento.hecho:
                if pendiente:
                    yield from self._contar(self._linea(pendiente.rstrip(b"\r"), inicio, estado, intento), estado)
                if intento.datos:
                    yield from self._contar(self._evento("\n".join(intento.datos), inicio, estado, intento), estado)
            if not intento.hecho and intento.finish_reason is None:
                raise self._corte(estado, "stream_incompleto")
            yield from self._contar(self._texto(filtro.cerrar(), inicio, estado), estado)
            if intento.finish_reason == "length" and estado.textos == 0 and not intento.llamadas and not filtro.llamadas:
                raise _Reintentable("longitud_sin_texto")
        except MarcadoIlegible:
            raise self._corte(estado, "marcado_herramienta") from None
        except _Plazo as plazo:
            raise self._corte(estado, plazo.motivo) from None
        except (_Excedido, zlib.error):
            raise self._corte(estado, "respuesta_excedida" if not isinstance(sys.exc_info()[1], zlib.error)
                              else "codificacion") from None
        except _Transporte as exc:
            raise self._corte(estado, f"transporte:{exc.clase}") from None
        except httpx.HTTPError as exc:
            raise self._corte(estado, f"transporte:{type(exc).__name__}") from None
        finally:
            trozos.close()
        estado.marcado = estado.marcado or filtro.detectado
        llamadas = [
            LlamadaMotor(ll["id"] or f"call_{indice}", ll["nombre"], ll["argumentos"])
            for indice, ll in sorted(intento.llamadas.items())
        ] + filtro.llamadas
        estado.finish_reason = intento.finish_reason
        for llamada in llamadas:
            estado.herramientas += 1
            estado.entregados += 1
            yield llamada
        modelo = _saneado(estado.modelo, PATRON_MODELO) or self._config.modelo
        yield FinMotor(modelo=modelo, motivo=intento.finish_reason, tokens_entrada=estado.tokens_entrada,
                       tokens_salida=estado.tokens_salida)

    @staticmethod
    def _corte(estado: _Estado, motivo: str) -> Exception:
        """Sin texto entregado la falla se puede reintentar; con texto, la respuesta quedó interrumpida."""
        if estado.textos == 0:
            return _Reintentable(motivo)
        return _falla("motor_interrumpido", motivo=motivo)

    @staticmethod
    def _contar(fragmentos: Iterator[FragmentoMotor], estado: _Estado) -> Iterator[FragmentoMotor]:
        for fragmento in fragmentos:
            estado.entregados += 1
            if isinstance(fragmento, TextoMotor) and fragmento.texto.strip():
                estado.textos += 1
            yield fragmento

    def _texto(self, texto: str, inicio: float, estado: _Estado) -> Iterator[FragmentoMotor]:
        if not texto:
            return
        if estado.primer_token_ms is None and texto.strip():
            estado.primer_token_ms = round((self._reloj() - inicio) * 1000, 1)
        yield TextoMotor(texto)

    def _linea(self, linea: bytes, inicio: float, estado: _Estado, intento: _Intento) -> Iterator[FragmentoMotor]:
        if not linea:
            if intento.datos:
                texto = "\n".join(intento.datos)
                intento.datos.clear()
                yield from self._evento(texto, inicio, estado, intento)
            return
        if linea.startswith(b":"):
            return
        campo, _, valor = linea.partition(b":")
        if campo != b"data":
            return
        try:
            intento.datos.append((valor[1:] if valor.startswith(b" ") else valor).decode("utf-8"))
        except UnicodeDecodeError:
            raise self._corte(estado, "codificacion") from None

    def _evento(self, texto: str, inicio: float, estado: _Estado, intento: _Intento) -> Iterator[FragmentoMotor]:
        if texto.strip() == "[DONE]":
            intento.hecho = True
            return
        try:
            evento = json.loads(texto)
        except ValueError:
            raise self._corte(estado, "json_invalido") from None
        if not isinstance(evento, Mapping):
            return
        if evento.get("error") is not None:
            raise self._corte(estado, "error_en_stream")
        if isinstance(evento.get("model"), str):
            estado.modelo = evento["model"]
        uso = evento.get("usage")
        if isinstance(uso, Mapping):
            estado.tokens_entrada = _entero(uso.get("prompt_tokens"))
            estado.tokens_salida = _entero(uso.get("completion_tokens"))
            detalle = uso.get("prompt_tokens_details")
            estado.tokens_cache = _entero(detalle.get("cached_tokens")) if isinstance(detalle, Mapping) else _entero(uso.get("cached_tokens"))
            estado.costo = _decimal(uso.get("cost")) if uso.get("cost") is not None else estado.costo
        opciones = evento.get("choices")
        if not isinstance(opciones, list) or not opciones or not isinstance(opciones[0], Mapping):
            return
        opcion = opciones[0]
        if isinstance(opcion.get("finish_reason"), str):
            intento.finish_reason = opcion["finish_reason"][:40]
        delta = opcion.get("delta")
        if not isinstance(delta, Mapping):
            return
        contenido = delta.get("content")
        if isinstance(contenido, str) and contenido:
            yield from self._texto(intento.filtro.alimentar(contenido), inicio, estado)
        for parcial in delta.get("tool_calls") or []:
            if isinstance(parcial, Mapping):
                self._acumular(parcial, intento)

    @staticmethod
    def _acumular(parcial: Mapping[str, Any], intento: _Intento) -> None:
        indice = parcial.get("index")
        indice = indice if isinstance(indice, int) and not isinstance(indice, bool) else len(intento.llamadas)
        llamada = intento.llamadas.setdefault(indice, {"id": "", "nombre": "", "argumentos": ""})
        if isinstance(parcial.get("id"), str) and parcial["id"] and not llamada["id"]:
            llamada["id"] = parcial["id"]
        funcion = parcial.get("function")
        if not isinstance(funcion, Mapping):
            return
        nombre = funcion.get("name")
        if isinstance(nombre, str) and nombre:
            if not llamada["nombre"] or nombre.startswith(llamada["nombre"]):
                llamada["nombre"] = nombre
            elif not llamada["nombre"].endswith(nombre):
                llamada["nombre"] += nombre
        argumentos = funcion.get("arguments")
        if isinstance(argumentos, str):
            llamada["argumentos"] += argumentos
        elif isinstance(argumentos, Mapping):
            llamada["argumentos"] = json.dumps(argumentos, ensure_ascii=False)

    def _reportar(self, estado: _Estado, inicio: float) -> None:
        evento = {
            "evento": "innti_transmision",
            "traza_id": estado.traza_id,
            "proveedor_traza_id": estado.proveedor_traza_id,
            "modelo": _saneado(estado.modelo, PATRON_MODELO) or self._config.modelo,
            "estado_http": estado.estado_http,
            "intentos": estado.intentos,
            "reintentos": ",".join(estado.reintentos) or None,
            "resultado": estado.resultado,
            "causa": estado.causa,
            "duracion_ms": round((self._reloj() - inicio) * 1000, 1),
            "primer_token_ms": estado.primer_token_ms,
            "tokens_entrada": estado.tokens_entrada,
            "tokens_salida": estado.tokens_salida,
            "tokens_cache": estado.tokens_cache,
            "costo": estado.costo,
            "bytes": estado.bytes,
            "herramientas": estado.herramientas,
            "marcado": estado.marcado,
            "finish_reason": estado.finish_reason,
        }
        try:
            self._observador(evento)
        except Exception:  # noqa: BLE001 — la observabilidad nunca rompe la respuesta
            _log.warning("observador del motor fallo traza_id=%s", estado.traza_id)


def _observar_en_log(evento: Mapping[str, Any]) -> None:
    _log.info(" ".join(f"{clave}={valor}" for clave, valor in evento.items()))


__all__ = [
    "CODIFICACIONES_ZLIB",
    "ConfiguracionInnti",
    "Descompresor",
    "ESPERA_CIERRE_NORMAL",
    "ESTADOS_REINTENTABLES",
    "FiltroMarcado",
    "MODELO_POR_DEFECTO",
    "MarcadoIlegible",
    "MotorInnti",
    "RAZONAMIENTOS",
    "RAZONAMIENTO_POR_DEFECTO",
    "SEPARADOR_MINIMAX",
    "mensajes_openai",
    "parsear_marcado",
]
