"""Catálogo de herramientas del asistente: se ejecutan en el dispositivo de la persona, con los motores de la web.

El servidor nunca las ejecuta: las ofrece al modelo, valida con rigor lo que el modelo pide y emite la llamada para que
la web la resuelva y reenvíe el resultado. Así la placa no sale del teléfono (el modelo solo ve `[PLACA_n]`) y la lógica
de pico y placa, valores y verificación vive una sola vez.

| herramienta | argumentos | superficies |
|---|---|---|
| `consultar_infracciones` | `codigo?` `^[A-Z]\\.[0-9]{2}$` | portal, todo |
| `consultar_pico_y_placa` | `ciudad` 2..60 letras, `tipo_vehiculo?`, `placa?` `[PLACA_n]`, `digito?` 0..9, `fecha?` AAAA-MM-DD, `hora?` HH:mm | portal, todo |
| `verificar_expediente` | `numero` `QTP-AAAA-NNNNNN` | portal, backoffice, todo |
| `consultar_cifras_publicas` | ninguno | portal, todo |

Las cuatro sirven a las dos audiencias y ninguna escribe: son de solo lectura.

Una llamada nueva del modelo pasa por `validar_llamada`: entrada tolerante, salida estricta. Primero se normaliza (se
ignoran claves ajenas, se corrigen formas comunes y se quitan los opcionales ilegibles) y después se valida con el
modelo estricto, así que lo emitido solo lleva claves del esquema con valores válidos:

| herramienta | campo | normalización |
|---|---|---|
| `consultar_pico_y_placa` | `ciudad` | recorta y une espacios; vacía o inválida → la llamada es inválida |
| | `placa` | si no es `[PLACA_n]` («tu placa», «[PLACA]», «PLACA_1», con espacios…): el único marcador de los mensajes de la persona; con varios, el del número que traiga o el último mencionado; sin ninguno, se quita |
| | `fecha` | `AAAA-MM-DD` o `AAAA/MM/DD` real y dentro de [hoy − 7, hoy + 60] días (Bogotá); otra cosa («hoy», «mañana», otro año) se quita y la web usa la de hoy |
| | `hora` | `H:mm`, `HH:mm` o `HH:mm:ss` → `HH:mm`; otra cosa se quita |
| | `tipo_vehiculo` | sinónimos (automóvil, auto, particular, camioneta → `carro`; motocicleta, motico → `moto`; buseta → `bus`; volqueta → `camion`); desconocido se quita |
| | `digito` | entero o texto de un dígito 0..9 → entero; otra cosa se quita |
| `consultar_infracciones` | `codigo` | `c14`, `C 14`, `c-14`, `C.14 literal e` → `C.14`; ilegible se quita (lista del catálogo) |
| `verificar_expediente` | `numero` | `qtp-2026-000123`, `QTP 2026 000123` → `QTP-2026-000123`; ilegible → la llamada es inválida |
| `consultar_cifras_publicas` | — | cualquier clave se ignora |

Cada llamada deja sus ajustes (`placa.marcador`, `fecha.quitada`…) y, si es inválida, sus errores como
`herramienta:campo.tipo_de_error`: solo nombres de campos y tipos, nunca valores.
"""

from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError, field_validator

from qtpillo_dominio.puertos import HerramientaMotor

NombreHerramienta = Literal["consultar_infracciones", "consultar_pico_y_placa", "verificar_expediente", "consultar_cifras_publicas"]
MAX_BYTES_RESULTADO = 4096
PATRON_LLAMADA_ID = r"^[A-Za-z0-9_-]{1,64}$"
DIAS_ANTES_DE_HOY = 7
DIAS_DESPUES_DE_HOY = 60


class _Argumentos(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, str_strip_whitespace=True)


class ArgumentosInfracciones(_Argumentos):
    codigo: Annotated[str, StringConstraints(pattern=r"^[A-Z]\.[0-9]{2}$")] | None = None


class ArgumentosPicoPlaca(_Argumentos):
    ciudad: Annotated[str, StringConstraints(min_length=2, max_length=60, pattern=r"^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ .'-]{2,60}$")]
    tipo_vehiculo: Literal["carro", "moto", "taxi", "bus", "camion", "otro"] | None = None
    placa: Annotated[str, StringConstraints(pattern=r"^\[PLACA_[1-9]\]$")] | None = None
    digito: Annotated[int, Field(ge=0, le=9, strict=False)] | None = None
    fecha: Annotated[str, StringConstraints(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")] | None = None
    hora: Annotated[str, StringConstraints(pattern=r"^([01][0-9]|2[0-3]):[0-5][0-9]$")] | None = None

    @field_validator("digito", mode="before")
    @classmethod
    def _sin_booleanos(cls, valor: object) -> object:
        if isinstance(valor, bool) or isinstance(valor, float):
            raise ValueError("digito entero")
        return valor

    @field_validator("fecha")
    @classmethod
    def _fecha_real(cls, valor: str | None) -> str | None:
        if valor is not None:
            date.fromisoformat(valor)
        return valor


class ArgumentosVerificar(_Argumentos):
    numero: Annotated[str, StringConstraints(pattern=r"^QTP-[0-9]{4}-[0-9]{6}$")]


class ArgumentosCifras(_Argumentos):
    pass


@dataclass(frozen=True)
class Herramienta:
    """Herramienta del catálogo: lo que ve el modelo (descripción y parámetros) y dónde se puede ejecutar."""

    nombre: NombreHerramienta
    descripcion: str
    parametros: Mapping[str, Any]
    argumentos: type[_Argumentos]
    superficies: frozenset[str]
    audiencias: frozenset[str] = field(default_factory=lambda: frozenset({"publico", "personal"}))

    def para_motor(self) -> HerramientaMotor:
        return HerramientaMotor(self.nombre, self.descripcion, self.parametros)


def _objeto(propiedades: Mapping[str, Any], requeridas: Iterable[str] = ()) -> dict[str, Any]:
    return {"type": "object", "properties": dict(propiedades), "required": list(requeridas), "additionalProperties": False}


CATALOGO: tuple[Herramienta, ...] = (
    Herramienta(
        nombre="consultar_infracciones",
        descripcion=(
            "Catálogo oficial vigente de infracciones de tránsito (Res. 3027 de 2010) con el SMLDV del año. Úsala para la "
            "descripción, los literales, el valor en SMLDV o en pesos, los descuentos o si inmoviliza. Con codigo devuelve "
            "esa infracción; sin codigo, el año, el SMLDV y la lista de códigos."
        ),
        parametros=_objeto(
            {"codigo": {"type": "string", "pattern": r"^[A-Z]\.[0-9]{2}$", "description": "Código oficial, por ejemplo C.02, C.14 o C.24."}}
        ),
        argumentos=ArgumentosInfracciones,
        superficies=frozenset({"portal", "todo"}),
    ),
    Herramienta(
        nombre="consultar_pico_y_placa",
        descripcion=(
            "Calcula en el teléfono de la persona si hay pico y placa en una ciudad del catálogo. Requiere ciudad. Con placa "
            "(marca [PLACA_n] tal cual) o digito dice si aplica ese día y la franja; sin ninguno devuelve las reglas de la "
            "semana. Si no hay fecha usa la de hoy en Bogotá."
        ),
        parametros=_objeto(
            {
                "ciudad": {"type": "string", "minLength": 2, "maxLength": 60, "description": "Ciudad, por ejemplo Medellín o Bogotá."},
                "tipo_vehiculo": {"type": "string", "enum": ["carro", "moto", "taxi", "bus", "camion", "otro"]},
                "placa": {"type": "string", "pattern": r"^\[PLACA_[1-9]\]$", "description": "Marca de placa del mensaje, por ejemplo [PLACA_1]."},
                "digito": {"type": "integer", "minimum": 0, "maximum": 9, "description": "Último dígito de la placa."},
                "fecha": {"type": "string", "pattern": r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$", "description": "Fecha AAAA-MM-DD."},
                "hora": {"type": "string", "pattern": r"^([01][0-9]|2[0-3]):[0-5][0-9]$", "description": "Hora HH:mm, 24 horas."},
            },
            ["ciudad"],
        ),
        argumentos=ArgumentosPicoPlaca,
        superficies=frozenset({"portal", "todo"}),
    ),
    Herramienta(
        nombre="verificar_expediente",
        descripcion=(
            "Verificación pública de un expediente por su número QTP-AAAA-NNNNNN: si existe, su estado público y si la "
            "cadena de custodia, los sellos de tiempo y la firma están íntegros. Nunca devuelve datos personales."
        ),
        parametros=_objeto(
            {"numero": {"type": "string", "pattern": r"^QTP-[0-9]{4}-[0-9]{6}$", "description": "Número QTP-AAAA-NNNNNN."}},
            ["numero"],
        ),
        argumentos=ArgumentosVerificar,
        superficies=frozenset({"portal", "backoffice", "todo"}),
    ),
    Herramienta(
        nombre="consultar_cifras_publicas",
        descripcion=(
            "Cifras públicas agregadas del piloto (reportes recibidos, en proceso, aprobados, rechazados, integridad), "
            "con la última instantánea publicada y la supresión de cifras pequeñas."
        ),
        parametros=_objeto({}),
        argumentos=ArgumentosCifras,
        superficies=frozenset({"portal", "todo"}),
    ),
)
POR_NOMBRE: Mapping[str, Herramienta] = {h.nombre: h for h in CATALOGO}


def herramientas_ofrecidas(declaradas: Iterable[str], *, audiencia: str, superficie: str) -> tuple[Herramienta, ...]:
    """Intersección de lo que la web sabe ejecutar con el catálogo de la audiencia y la superficie, en orden del catálogo."""
    pedidas = set(declaradas)
    return tuple(h for h in CATALOGO if h.nombre in pedidas and superficie in h.superficies and audiencia in h.audiencias)


# ------------------------------------------------------------------------------------------------ normalización

_QUITAR = object()
PATRON_MARCADOR = re.compile(r"\[PLACA_([1-9])\]")
_NUMERO_EN_MARCA = re.compile(r"placa\W{0,3}_?\s*([1-9])(?!\d)|^\D*([1-9])\D*$", re.IGNORECASE)
_FECHA = re.compile(r"^\s*(\d{4})[-/](\d{1,2})[-/](\d{1,2})\s*$")
_HORA = re.compile(r"^\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*$")
_CODIGO = re.compile(r"^\s*([A-Za-z])\s*[.\-_ ]?\s*(\d{1,2})(?!\d)")
_EXPEDIENTE = re.compile(r"^\s*QTP\s*[-_ ]?\s*(\d{4})\s*[-_ ]?\s*(\d{6})\s*$", re.IGNORECASE)
VEHICULOS = {
    "carro": "carro", "auto": "carro", "automovil": "carro", "particular": "carro", "carro particular": "carro",
    "vehiculo particular": "carro", "vehiculo": "carro", "coche": "carro", "camioneta": "carro", "campero": "carro",
    "moto": "moto", "motocicleta": "moto", "motico": "moto", "motoneta": "moto",
    "taxi": "taxi", "bus": "bus", "buseta": "bus", "microbus": "bus", "camion": "camion", "volqueta": "camion",
    "otro": "otro",
}


@dataclass(frozen=True)
class Validacion:
    """Resultado de validar una llamada del modelo: argumentos estrictos o `None`, ajustes hechos y errores sin valores."""

    argumentos: dict[str, str | int] | None
    ajustes: tuple[str, ...] = ()
    errores: tuple[str, ...] = ()


def _sin_tildes(texto: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", texto) if unicodedata.category(c) != "Mn")


def _placa(valor: object, marcadores: Sequence[str]) -> tuple[object, str | None]:
    if isinstance(valor, str) and PATRON_MARCADOR.fullmatch(valor.strip()):
        return valor.strip(), None if valor == valor.strip() else "placa.recortada"
    unicos = list(dict.fromkeys(marcadores))
    if not unicos:
        return _QUITAR, "placa.quitada"
    if len(unicos) == 1:
        return unicos[0], "placa.marcador"
    numero = _NUMERO_EN_MARCA.search(str(valor)) if isinstance(valor, (str, int)) and not isinstance(valor, bool) else None
    if numero is not None:
        candidato = f"[PLACA_{numero.group(1) or numero.group(2)}]"
        if candidato in unicos:
            return candidato, "placa.marcador"
    return marcadores[-1], "placa.marcador"


def _fecha(valor: object, hoy: date | None) -> tuple[object, str | None]:
    coincidencia = _FECHA.match(valor) if isinstance(valor, str) else None
    if coincidencia is None:
        return _QUITAR, "fecha.quitada"
    try:
        fecha = date(*(int(parte) for parte in coincidencia.groups()))
    except ValueError:
        return _QUITAR, "fecha.quitada"
    if hoy is not None and not fecha_en_ventana(fecha, hoy):
        return _QUITAR, "fecha.fuera_de_ventana"
    return fecha.isoformat(), None if fecha.isoformat() == valor else "fecha.normalizada"


def _hora(valor: object) -> tuple[object, str | None]:
    coincidencia = _HORA.match(valor) if isinstance(valor, str) else None
    if coincidencia is None:
        return _QUITAR, "hora.quitada"
    horas, minutos, segundos = int(coincidencia.group(1)), int(coincidencia.group(2)), coincidencia.group(3)
    if horas > 23 or minutos > 59 or (segundos is not None and int(segundos) > 59):
        return _QUITAR, "hora.quitada"
    hora = f"{horas:02d}:{minutos:02d}"
    return hora, None if hora == valor else "hora.normalizada"


def _vehiculo(valor: object) -> tuple[object, str | None]:
    clave = " ".join(_sin_tildes(valor).lower().split()) if isinstance(valor, str) else ""
    tipo = VEHICULOS.get(clave)
    if tipo is None:
        return _QUITAR, "tipo_vehiculo.quitado"
    return tipo, None if tipo == valor else "tipo_vehiculo.sinonimo"


def _digito(valor: object) -> tuple[object, str | None]:
    if isinstance(valor, bool):
        return _QUITAR, "digito.quitado"
    if isinstance(valor, int) and 0 <= valor <= 9:
        return valor, None
    if isinstance(valor, float) and valor.is_integer() and 0 <= valor <= 9:
        return int(valor), "digito.normalizado"
    if isinstance(valor, str) and valor.strip().isdigit() and len(valor.strip()) == 1:
        return int(valor.strip()), "digito.normalizado"
    return _QUITAR, "digito.quitado"


def _texto_unido(valor: object) -> object:
    return " ".join(valor.split()) if isinstance(valor, str) else valor


def _normalizar_pico_placa(argumentos: Mapping[str, Any], marcadores: Sequence[str], hoy: date | None) -> tuple[dict, list[str]]:
    salida: dict[str, object] = {}
    ajustes: list[str] = []
    for clave, valor in argumentos.items():
        if clave == "ciudad":
            nuevo, ajuste = _texto_unido(valor), None
        elif clave == "placa":
            nuevo, ajuste = _placa(valor, marcadores)
        elif clave == "fecha":
            nuevo, ajuste = _fecha(valor, hoy)
        elif clave == "hora":
            nuevo, ajuste = _hora(valor)
        elif clave == "tipo_vehiculo":
            nuevo, ajuste = _vehiculo(valor)
        elif clave == "digito":
            nuevo, ajuste = _digito(valor)
        else:
            nuevo, ajuste = _QUITAR, "claves_ajenas.ignoradas"
        if ajuste is not None and ajuste not in ajustes:
            ajustes.append(ajuste)
        if nuevo is not _QUITAR:
            salida[clave] = nuevo
    return salida, ajustes


def _normalizar_infracciones(argumentos: Mapping[str, Any], marcadores: Sequence[str], hoy: date | None) -> tuple[dict, list[str]]:
    salida: dict[str, object] = {}
    ajustes = ["claves_ajenas.ignoradas"] if set(argumentos) - {"codigo"} else []
    if "codigo" in argumentos:
        valor = argumentos["codigo"]
        coincidencia = _CODIGO.match(valor) if isinstance(valor, str) else None
        if coincidencia is None:
            ajustes.append("codigo.quitado")
        else:
            salida["codigo"] = f"{coincidencia.group(1).upper()}.{int(coincidencia.group(2)):02d}"
            if salida["codigo"] != valor:
                ajustes.append("codigo.normalizado")
    return salida, ajustes


def _normalizar_verificar(argumentos: Mapping[str, Any], marcadores: Sequence[str], hoy: date | None) -> tuple[dict, list[str]]:
    salida: dict[str, object] = {}
    ajustes = ["claves_ajenas.ignoradas"] if set(argumentos) - {"numero"} else []
    if "numero" in argumentos:
        valor = argumentos["numero"]
        coincidencia = _EXPEDIENTE.match(valor) if isinstance(valor, str) else None
        salida["numero"] = f"QTP-{coincidencia.group(1)}-{coincidencia.group(2)}" if coincidencia else valor
        if coincidencia and salida["numero"] != valor:
            ajustes.append("numero.normalizado")
    return salida, ajustes


def _normalizar_cifras(argumentos: Mapping[str, Any], marcadores: Sequence[str], hoy: date | None) -> tuple[dict, list[str]]:
    return {}, (["claves_ajenas.ignoradas"] if argumentos else [])


NORMALIZADORES: Mapping[str, Callable[[Mapping[str, Any], Sequence[str], date | None], tuple[dict, list[str]]]] = {
    "consultar_pico_y_placa": _normalizar_pico_placa,
    "consultar_infracciones": _normalizar_infracciones,
    "verificar_expediente": _normalizar_verificar,
    "consultar_cifras_publicas": _normalizar_cifras,
}


def validar_llamada(
    nombre: str,
    argumentos: object,
    ofrecidas: Iterable[Herramienta],
    *,
    hoy: date | None = None,
    marcadores: Sequence[str] = (),
) -> Validacion:
    """Llamada nueva del modelo: normaliza la entrada con tolerancia y valida con el modelo estricto.

    `marcadores` son los `[PLACA_n]` de los mensajes de la persona, en orden de aparición. Los errores y ajustes solo
    nombran la herramienta, el campo y el tipo, nunca un valor.
    """
    etiqueta = nombre if nombre in POR_NOMBRE else "desconocida"
    herramienta = next((h for h in ofrecidas if h.nombre == nombre), None)
    if herramienta is None:
        return Validacion(None, errores=(f"{etiqueta}:herramienta.no_ofrecida",))
    if isinstance(argumentos, str):
        try:
            argumentos = json.loads(argumentos.strip() or "{}")
        except ValueError:
            return Validacion(None, errores=(f"{etiqueta}:argumentos.json_invalido",))
    if not isinstance(argumentos, Mapping):
        return Validacion(None, errores=(f"{etiqueta}:argumentos.no_es_objeto",))
    presentes = {clave: valor for clave, valor in argumentos.items() if valor is not None}
    normalizados, ajustes = NORMALIZADORES[nombre](presentes, marcadores, hoy)
    try:
        modelo = herramienta.argumentos.model_validate(normalizados)
    except ValidationError as exc:
        errores = tuple(
            f"{etiqueta}:{'.'.join(str(parte) for parte in error['loc']) or 'argumentos'}.{error['type']}"
            for error in exc.errors(include_input=False, include_url=False)
        )
        return Validacion(None, tuple(f"{etiqueta}:{a}" for a in ajustes), errores)
    except (ValueError, TypeError):
        return Validacion(None, tuple(f"{etiqueta}:{a}" for a in ajustes), (f"{etiqueta}:argumentos.valor_invalido",))
    return Validacion(modelo.model_dump(exclude_none=True), tuple(f"{etiqueta}:{a}" for a in ajustes))


def validar_argumentos(
    nombre: str, argumentos: object, ofrecidas: Iterable[Herramienta], *, hoy: date | None = None
) -> dict[str, str | int] | None:
    """Validación estricta de argumentos ya emitidos (los del historial que reenvía la web): los argumentos si `nombre`
    fue ofrecida y cumplen su esquema, `None` si no.

    `argumentos` puede ser JSON o un objeto. Los `null` cuentan como ausentes; cualquier clave desconocida, tipo
    incorrecto, rango o patrón fuera invalida la llamada completa. Con `hoy`, una `fecha` fuera de la ventana de consulta
    se quita (la llamada sigue siendo válida). Las llamadas nuevas del modelo pasan por `validar_llamada`.
    """
    herramienta = next((h for h in ofrecidas if h.nombre == nombre), None)
    if herramienta is None:
        return None
    if isinstance(argumentos, str):
        texto = argumentos.strip() or "{}"
        try:
            argumentos = json.loads(texto)
        except ValueError:
            return None
    if not isinstance(argumentos, Mapping):
        return None
    try:
        modelo = herramienta.argumentos.model_validate({k: v for k, v in argumentos.items() if v is not None})
    except (ValidationError, ValueError, TypeError):
        return None
    validos = {k: v for k, v in modelo.model_dump(exclude_none=True).items()}
    fecha = validos.get("fecha")
    if hoy is not None and isinstance(fecha, str) and not fecha_en_ventana(date.fromisoformat(fecha), hoy):
        del validos["fecha"]
    return validos


def fecha_en_ventana(fecha: date, hoy: date) -> bool:
    """`fecha` está entre `hoy − 7 días` y `hoy + 60 días`: un año equivocado del modelo queda fuera."""
    return hoy - timedelta(days=DIAS_ANTES_DE_HOY) <= fecha <= hoy + timedelta(days=DIAS_DESPUES_DE_HOY)


def tamano_resultado(resultado: object) -> int:
    """Bytes del resultado serializado en JSON compacto UTF-8 (lo que se compara con `MAX_BYTES_RESULTADO`)."""
    return len(json.dumps(resultado, ensure_ascii=False, separators=(",", ":"), default=str).encode("utf-8"))


__all__ = [
    "CATALOGO",
    "MAX_BYTES_RESULTADO",
    "POR_NOMBRE",
    "PATRON_LLAMADA_ID",
    "ArgumentosCifras",
    "ArgumentosInfracciones",
    "ArgumentosPicoPlaca",
    "ArgumentosVerificar",
    "DIAS_ANTES_DE_HOY",
    "DIAS_DESPUES_DE_HOY",
    "Herramienta",
    "NombreHerramienta",
    "PATRON_MARCADOR",
    "VEHICULOS",
    "Validacion",
    "fecha_en_ventana",
    "herramientas_ofrecidas",
    "tamano_resultado",
    "validar_argumentos",
    "validar_llamada",
]
