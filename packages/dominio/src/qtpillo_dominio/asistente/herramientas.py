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

Las cuatro sirven a las dos audiencias y ninguna escribe: son de solo lectura. En una llamada nueva del modelo, la
`fecha` de pico y placa fuera de [hoy − 7 días, hoy + 60 días] (hora de Bogotá) se descarta y la web usa la de hoy.
"""

from __future__ import annotations

import json
from collections.abc import Iterable, Mapping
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


def validar_argumentos(
    nombre: str, argumentos: object, ofrecidas: Iterable[Herramienta], *, hoy: date | None = None
) -> dict[str, str | int] | None:
    """Argumentos normalizados si `nombre` fue ofrecida y cumplen su esquema; `None` si no (la llamada se descarta).

    `argumentos` puede ser el JSON que emitió el modelo o un objeto. Los `null` cuentan como ausentes; cualquier clave
    desconocida, tipo incorrecto, rango o patrón fuera invalida la llamada completa. Con `hoy`, una `fecha` fuera de la
    ventana de consulta se quita (la llamada sigue siendo válida).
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
    "fecha_en_ventana",
    "herramientas_ofrecidas",
    "tamano_resultado",
    "validar_argumentos",
]
