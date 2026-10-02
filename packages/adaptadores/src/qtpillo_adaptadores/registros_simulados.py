"""Proveedor simulado de registros (DA-96): RUNT (vehículo, propietario, licencia) y SIMIT inventados, sin red.

`RegistrosSimulados` implementa `qtpillo_dominio.puertos.ProveedorRegistros`. Todos los datos son inventados: la
ficha declara `simulado = true` y cada fuente `modo: simulado`. Conectar RUNT y SIMIT reales es escribir otro
adaptador del mismo puerto y elegirlo con `QTPILLO_REGISTROS_PROVEEDOR`; la web y el dominio no cambian.

Determinismo: la misma placa, semilla, contexto y fecha de referencia dan la misma ficha. Cada sección tiene su
generador, derivado de `sha256(f"{semilla}:{placa}:{seccion}")`. Las vigencias que se renuevan cada año (SOAT y
revisión técnico-mecánica vigentes) caen en el aniversario de la matrícula o de la primera revisión, así que no se
mueven de un día a otro; las fechas relativas (un SOAT vencido, la expedición de la licencia, los comparendos) se
cuentan desde el primer día del mes de la fecha de referencia.

Realismo modesto: la clase sale del formato de la placa (`AAA12A` es una moto) y del tipo observado o declarado
(taxi → automóvil de servicio público, amarillo; bus → bus o buseta pública; camión → camión). Marca y color: los
registrales persistidos si existen; si no, los que observó el VLM con confianza ≥ 0,6; si no, listas del mercado
colombiano. Así la ficha no contradice lo que ve el validador. Las entidades (bancos, aseguradoras, CDA, juzgados y
empresas) son ficticias y lo dicen («de demostración»); los teléfonos llevan el 555 de ficción y los correos el
dominio reservado `.example` (RFC 2606). Los códigos y las descripciones de los comparendos son los del catálogo
vigente (`20260908002000_20_datos_infracciones.sql`); el `valor` es una constante de demostración por código:
QTPillo no calcula multas.
"""

from __future__ import annotations

import hashlib
import random
import re
import unicodedata
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from typing import TypeVar

from qtpillo_dominio.modelos import ContextoRegistros, FichaRegistros, SeccionRegistro

NOMBRE_PROVEEDOR = "simulado"
PROVEEDORES_REGISTROS = frozenset({NOMBRE_PROVEEDOR})
SEMILLA_POR_DEFECTO = 3027
SEMILLA_MAXIMA = 2**31 - 1
CONFIANZA_MINIMA_OBSERVADA = 0.6
PATRON_PLACA = re.compile(r"^[A-Z]{3}[0-9]{2}[0-9A-Z]$")
PATRON_PLACA_MOTO = re.compile(r"^[A-Z]{3}[0-9]{2}[A-Z]$")

T = TypeVar("T")

# ----------------------------------------------------------------------------------------------- catálogo del parque


@dataclass(frozen=True)
class Linea:
    """Línea del parque automotor colombiano con sus características de ficha. Los prefijos del motor y del VIN son
    plausibles por marca, no verificados contra el fabricante. `peso` 0: solo se elige si la marca la pide."""

    marca: str
    linea: str
    clase: str
    carroceria: str
    combustible: str
    cilindraje: int | None
    capacidad: int
    puertas: int | None
    motor: str
    wmi: tuple[str, ...]
    peso: float = 1.0
    publico: bool = False


def _l(marca: str, linea: str, clase: str, carroceria: str, combustible: str, cilindraje: int | None, capacidad: int,
       puertas: int | None, motor: str, wmi: tuple[str, ...], peso: float = 1.0, publico: bool = False) -> Linea:
    return Linea(marca, linea, clase, carroceria, combustible, cilindraje, capacidad, puertas, motor, wmi, peso, publico)


CATALOGO: tuple[Linea, ...] = (
    # automóviles particulares
    _l("RENAULT", "LOGAN", "automovil", "SEDAN", "gasolina", 1598, 5, 4, "H4M", ("9FB",), 5),
    _l("RENAULT", "SANDERO", "automovil", "HATCHBACK", "gasolina", 1598, 5, 5, "H4M", ("9FB",), 5),
    _l("RENAULT", "STEPWAY", "automovil", "HATCHBACK", "gasolina", 1598, 5, 5, "H4M", ("9FB",), 4),
    _l("CHEVROLET", "SPARK GT", "automovil", "HATCHBACK", "gasolina", 1206, 5, 5, "B12D1", ("9GA",), 6),
    _l("CHEVROLET", "ONIX", "automovil", "SEDAN", "gasolina", 999, 5, 4, "B10XFT", ("9BG",), 5),
    _l("MAZDA", "MAZDA 2", "automovil", "SEDAN", "gasolina", 1496, 5, 4, "P5", ("3MD", "MM7"), 5),
    _l("MAZDA", "MAZDA 3", "automovil", "SEDAN", "gasolina", 1998, 5, 4, "PE", ("3MZ", "JM1"), 4),
    _l("KIA", "PICANTO", "automovil", "HATCHBACK", "gasolina", 1248, 5, 5, "G4LA", ("KNA",), 6),
    _l("KIA", "RIO", "automovil", "SEDAN", "gasolina", 1368, 5, 4, "G4LC", ("KNA",), 4),
    _l("TOYOTA", "COROLLA", "automovil", "SEDAN", "gasolina", 1798, 5, 4, "2ZR", ("9BR",), 3),
    _l("NISSAN", "VERSA", "automovil", "SEDAN", "gasolina", 1598, 5, 4, "HR16", ("3N1",), 3),
    _l("NISSAN", "MARCH", "automovil", "HATCHBACK", "gasolina", 1598, 5, 5, "HR16", ("3N1",), 3),
    _l("SUZUKI", "SWIFT", "automovil", "HATCHBACK", "gasolina", 1197, 5, 5, "K12M", ("MA3",), 3),
    # camionetas y camperos particulares
    _l("RENAULT", "DUSTER", "camioneta", "WAGON", "gasolina", 1598, 5, 5, "K4M", ("9FB",), 6),
    _l("CHEVROLET", "TRACKER", "camioneta", "WAGON", "gasolina", 1199, 5, 5, "B12XFT", ("9BG",), 5),
    _l("MAZDA", "CX-30", "camioneta", "WAGON", "gasolina", 1998, 5, 5, "PE", ("3MV", "JM1"), 4),
    _l("TOYOTA", "HILUX", "camioneta", "DOBLE CABINA", "diesel", 2393, 5, 4, "2GD", ("MR0",), 4),
    _l("TOYOTA", "FORTUNER", "camioneta", "WAGON", "diesel", 2755, 7, 5, "1GD", ("MR0",), 2),
    _l("SUZUKI", "JIMNY", "campero", "WAGON", "gasolina", 1462, 4, 3, "K15B", ("JS3",), 3),
    _l("TOYOTA", "LAND CRUISER PRADO", "campero", "WAGON", "diesel", 2755, 7, 5, "1GD", ("JTE",), 1),
    # taxis (automóvil de servicio público)
    _l("KIA", "PICANTO", "automovil", "HATCHBACK", "gasolina", 1086, 5, 5, "G4HG", ("KNA",), 5, True),
    _l("HYUNDAI", "GRAND I10", "automovil", "HATCHBACK", "gasolina", 1248, 5, 5, "G4LA", ("MAL",), 4, True),
    _l("CHEVROLET", "SPARK GT", "automovil", "HATCHBACK", "gasolina", 1206, 5, 5, "B12D1", ("9GA",), 3, True),
    _l("RENAULT", "LOGAN", "automovil", "SEDAN", "gasolina", 1598, 5, 4, "K7M", ("9FB",), 1, True),
    # buses y busetas de servicio público
    _l("CHEVROLET", "NPR", "buseta", "CERRADA", "diesel", 5193, 25, 2, "4HK1", ("9GC",), 4, True),
    _l("MERCEDES BENZ", "LO 916", "buseta", "CERRADA", "diesel", 4249, 28, 2, "OM904LA", ("9BM",), 2, True),
    _l("CHEVROLET", "NQR", "bus", "CERRADA", "diesel", 5193, 40, 2, "4HK1", ("9GC",), 3, True),
    _l("HINO", "FC", "bus", "CERRADA", "diesel", 5123, 42, 2, "J05E", ("JHH",), 2, True),
    # camiones
    _l("CHEVROLET", "NHR", "camion", "FURGON", "diesel", 2999, 3, 2, "4JJ1", ("9GC",), 4),
    _l("CHEVROLET", "NPR", "camion", "ESTACAS", "diesel", 5193, 3, 2, "4HK1", ("9GC",), 4),
    _l("HINO", "DUTRO", "camion", "FURGON", "diesel", 4009, 3, 2, "N04C", ("JHH",), 3),
    _l("FOTON", "AUMARK", "camion", "ESTACAS", "diesel", 2776, 3, 2, "ISF28", ("LVB",), 2),
    # motocicletas
    _l("YAMAHA", "XTZ 125", "motocicleta", "SIN CARROCERIA", "gasolina", 124, 2, None, "E3X", ("9FK",), 4),
    _l("YAMAHA", "FZ 2.0", "motocicleta", "SIN CARROCERIA", "gasolina", 149, 2, None, "G3H", ("ME1",), 3),
    _l("YAMAHA", "NMAX", "motocicleta", "SIN CARROCERIA", "gasolina", 155, 2, None, "G3E", ("ME1",), 3),
    _l("HONDA", "CB 125F", "motocicleta", "SIN CARROCERIA", "gasolina", 124, 2, None, "JC75E", ("9FM",), 4),
    _l("HONDA", "XR 150L", "motocicleta", "SIN CARROCERIA", "gasolina", 149, 2, None, "KD07E", ("9FM",), 3),
    _l("BAJAJ", "BOXER CT100", "motocicleta", "SIN CARROCERIA", "gasolina", 99, 2, None, "DUZ", ("MD2",), 6),
    _l("BAJAJ", "PULSAR NS 200", "motocicleta", "SIN CARROCERIA", "gasolina", 199, 2, None, "JLZ", ("MD2",), 3),
    _l("AKT", "NKD 125", "motocicleta", "SIN CARROCERIA", "gasolina", 124, 2, None, "156FMJ", ("9FL",), 5),
    _l("SUZUKI", "GN 125", "motocicleta", "SIN CARROCERIA", "gasolina", 124, 2, None, "F4A", ("9FS",), 3),
    _l("TVS", "APACHE 160", "motocicleta", "SIN CARROCERIA", "gasolina", 160, 2, None, "KE4", ("MD6",), 3),
    # solo cuando la marca registral u observada las pide (peso 0)
    _l("HYUNDAI", "ACCENT", "automovil", "SEDAN", "gasolina", 1591, 5, 4, "G4FC", ("KMH",), 0),
    _l("HYUNDAI", "TUCSON", "camioneta", "WAGON", "gasolina", 1999, 5, 5, "G4NA", ("KMH",), 0),
    _l("KIA", "SPORTAGE", "camioneta", "WAGON", "gasolina", 1999, 5, 5, "G4NA", ("KNA",), 0),
    _l("VOLKSWAGEN", "GOL", "automovil", "HATCHBACK", "gasolina", 1598, 5, 5, "CFZ", ("9BW",), 0),
    _l("VOLKSWAGEN", "TIGUAN", "camioneta", "WAGON", "gasolina", 1984, 5, 5, "CZP", ("WVG",), 0),
    _l("FORD", "ESCAPE", "camioneta", "WAGON", "gasolina", 1999, 5, 5, "R9DA", ("1FM",), 0),
    _l("FORD", "RANGER", "camioneta", "DOBLE CABINA", "diesel", 3198, 5, 4, "SA2W", ("8AF",), 0),
    _l("MITSUBISHI", "L200", "camioneta", "DOBLE CABINA", "diesel", 2442, 5, 4, "4N15", ("MMB",), 0),
    _l("NISSAN", "KICKS", "camioneta", "WAGON", "gasolina", 1598, 5, 5, "HR16", ("3N1",), 0),
    _l("NISSAN", "FRONTIER", "camioneta", "DOBLE CABINA", "diesel", 2298, 5, 4, "YS23", ("3N6",), 0),
    _l("HONDA", "CR-V", "camioneta", "WAGON", "gasolina", 1997, 5, 5, "R20A", ("SHS",), 0),
    _l("SUZUKI", "VITARA", "camioneta", "WAGON", "gasolina", 1462, 5, 5, "K15B", ("TSM",), 0),
    _l("KTM", "DUKE 200", "motocicleta", "SIN CARROCERIA", "gasolina", 199, 2, None, "JUD", ("MD2",), 0),
    _l("HERO", "ECO DELUXE", "motocicleta", "SIN CARROCERIA", "gasolina", 97, 2, None, "HA10", ("MBL",), 0),
)
#: Línea genérica por clase para una marca registral u observada que el catálogo no tiene: se conserva la marca.
GENERICAS: Mapping[str, Linea] = {
    "automovil": _l("", "SEDAN", "automovil", "SEDAN", "gasolina", 1598, 5, 4, "M16", ("9FX",), 0),
    "camioneta": _l("", "SUV", "camioneta", "WAGON", "gasolina", 1998, 5, 5, "M20", ("9FX",), 0),
    "campero": _l("", "4X4", "campero", "WAGON", "gasolina", 1998, 5, 5, "M20", ("9FX",), 0),
    "bus": _l("", "BUS", "bus", "CERRADA", "diesel", 5193, 40, 2, "D52", ("9FX",), 0, True),
    "buseta": _l("", "BUSETA", "buseta", "CERRADA", "diesel", 4249, 25, 2, "D42", ("9FX",), 0, True),
    "camion": _l("", "CAMION", "camion", "ESTACAS", "diesel", 2999, 3, 2, "D30", ("9FX",), 0),
    "motocicleta": _l("", "STANDARD", "motocicleta", "SIN CARROCERIA", "gasolina", 124, 2, None, "M125", ("9FX",), 0),
}
CLASES_LIVIANAS = ("automovil", "camioneta", "campero")
ALIAS_MARCAS: Mapping[str, str] = {
    "CHEVY": "CHEVROLET",
    "VW": "VOLKSWAGEN",
    "MERCEDES": "MERCEDES BENZ",
    "MERCEDES-BENZ": "MERCEDES BENZ",
    "MERCEDESBENZ": "MERCEDES BENZ",
    "SOFASA": "RENAULT",
    "AUTECO": "BAJAJ",
    "AKT MOTOS": "AKT",
}
MARCAS_CATALOGO = frozenset(linea.marca for linea in CATALOGO)

COLORES_REGISTRO: tuple[tuple[str, float], ...] = (
    ("BLANCO", 30), ("GRIS ESTRELLA", 22), ("NEGRO", 16), ("PLATA", 14), ("ROJO", 10), ("AZUL", 8),
)
COLORES_MOTO: tuple[tuple[str, float], ...] = (("NEGRO", 40), ("ROJO", 18), ("AZUL", 14), ("BLANCO", 14), ("GRIS ESTRELLA", 14))
COLORES_BUS: tuple[tuple[str, float], ...] = (("BLANCO", 40), ("VERDE", 20), ("AZUL", 20), ("ROJO", 20))
COLOR_TAXI = "AMARILLO"
#: Color observado (palabra base) → color de registro.
COLORES_OBSERVADOS: Mapping[str, str] = {
    "BLANCO": "BLANCO", "BLANCA": "BLANCO", "WHITE": "BLANCO",
    "NEGRO": "NEGRO", "NEGRA": "NEGRO", "BLACK": "NEGRO",
    "GRIS": "GRIS ESTRELLA", "GREY": "GRIS ESTRELLA", "GRAY": "GRIS ESTRELLA",
    "PLATA": "PLATA", "PLATEADO": "PLATA", "PLATEADA": "PLATA", "SILVER": "PLATA",
    "ROJO": "ROJO", "ROJA": "ROJO", "RED": "ROJO",
    "AZUL": "AZUL", "BLUE": "AZUL",
    "AMARILLO": "AMARILLO", "AMARILLA": "AMARILLO", "YELLOW": "AMARILLO",
    "VERDE": "VERDE", "GREEN": "VERDE",
    "BEIGE": "BEIGE", "CAFE": "CAFE", "MARRON": "CAFE", "BROWN": "CAFE",
    "NARANJA": "NARANJA", "ORANGE": "NARANJA", "VINOTINTO": "VINOTINTO",
}
#: Clase observada o registral (palabra) → clase de `ficha_integrada.v1`.
CLASES_TEXTO: Mapping[str, str] = {
    "AUTOMOVIL": "automovil", "AUTO": "automovil", "CARRO": "automovil", "SEDAN": "automovil", "HATCHBACK": "automovil",
    "TAXI": "automovil", "CAMIONETA": "camioneta", "SUV": "camioneta", "PICKUP": "camioneta", "VAN": "camioneta",
    "CAMPERO": "campero", "JEEP": "campero", "TODOTERRENO": "campero", "BUS": "bus", "BUSETA": "buseta",
    "MICROBUS": "microbus", "CAMION": "camion", "TRACTOCAMION": "tractocamion", "VOLQUETA": "volqueta",
    "MOTO": "motocicleta", "MOTOCICLETA": "motocicleta",
}

# ----------------------------------------------------------------------------------------------- territorio

CIUDADES: Mapping[str, str] = {"05001": "Medellín", "11001": "Bogotá D.C.", "76001": "Cali"}
CIUDAD_POR_DEFECTO = ("05001", "Medellín")
VECINOS: Mapping[str, tuple[str, ...]] = {"05001": ("Envigado", "Bello", "Itagüí", "Sabaneta")}
INDICATIVOS: Mapping[str, str] = {"05001": "604", "11001": "601", "76001": "602"}

# ----------------------------------------------------------------------------------------------- personas y entidades

NOMBRES_MUJER = (
    "Laura", "Valentina", "Daniela", "Mariana", "Camila", "Natalia", "Paula", "Sara", "Andrea", "Carolina",
    "Juliana", "Luisa", "Diana", "Sandra", "Gloria", "Ana", "Marcela", "Alejandra", "Lina", "Isabel",
)
NOMBRES_HOMBRE = (
    "Juan", "Andrés", "Carlos", "Santiago", "Sebastián", "Felipe", "Alejandro", "Jorge", "Luis", "Diego",
    "Mateo", "David", "Julián", "Esteban", "Camilo", "Mauricio", "Jhon", "Óscar", "Hernán", "Fabio",
)
APELLIDOS = (
    "Gómez", "Restrepo", "Rodríguez", "López", "Martínez", "García", "Hernández", "Pérez", "Sánchez", "Ramírez",
    "Torres", "Flórez", "Rivera", "Gutiérrez", "Muñoz", "Rojas", "Díaz", "Moreno", "Jiménez", "Vargas",
    "Castro", "Ortiz", "Ruiz", "Álvarez", "Mejía", "Zapata", "Osorio", "Cardona", "Quintero", "Arango",
    "Vélez", "Montoya", "Agudelo", "Ospina", "Echeverri", "Giraldo", "Henao", "Salazar", "Valencia", "Correa",
    "Bedoya", "Londoño", "Betancur", "Posada", "Marín", "Toro", "Hoyos", "Franco",
)
EMPRESAS = (
    "Transportes de demostración S.A.S.",
    "Logística de demostración S.A.S.",
    "Inversiones de demostración S.A.S.",
    "Servicios Especiales de demostración S.A.S.",
)
ENTIDADES_PRENDA = ("Banco de demostración S.A.", "Financiera de demostración S.A.")
ASEGURADORAS = (
    "Aseguradora de demostración S.A.",
    "Aseguradora Andina de demostración S.A.",
    "Compañía de Seguros de demostración S.A.",
)
VIAS = (("Calle", 45), ("Carrera", 40), ("Diagonal", 6), ("Transversal", 5), ("Circular", 4))
PREFIJOS_CELULAR = ("300", "301", "302", "304", "305", "310", "311", "312", "313", "314", "315", "316", "317", "318",
                    "320", "321", "350", "351")
PREFIJOS_CC_8 = ("32", "39", "42", "43", "70", "71", "98", "15", "21", "52", "79", "80")
PESOS_NIT = (3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71)

# ----------------------------------------------------------------------------------------------- SIMIT

#: Descripción corta oficial copiada del catálogo vigente (`public.infracciones`, lote 20). No es texto legal nuevo.
DESCRIPCIONES_INFRACCION: Mapping[str, str] = {
    "C.02": "Estacionar un vehículo en sitios prohibidos",
    "C.03": "Bloquear una calzada o intersección con un vehículo, salvo accidente",
    "C.14": "Transitar por sitios restringidos o en horas prohibidas por la autoridad competente",
    "C.24": "Conducir motocicleta sin observar las normas de los arts. 94 y 96",
    "B.03": "Transitar sin placas, o con placas ilegibles o adulteradas",
}
#: Valor de DEMOSTRACIÓN de un comparendo por código, en pesos. Constante declarada aquí, no derivada de ningún
#: salario ni tarifa: QTPillo no calcula multas y un proveedor real informa el valor de cada comparendo.
VALORES_DEMOSTRACION: Mapping[str, int] = {"C.02": 711750, "C.03": 711750, "C.14": 711750, "C.24": 711750, "B.03": 379600}
CODIGOS_CARRO = (("C.02", 35), ("C.14", 30), ("C.03", 15), ("B.03", 10))
CODIGOS_MOTO = (("C.02", 25), ("C.14", 20), ("C.03", 10), ("B.03", 15), ("C.24", 30))
ESTADOS_COMPARENDO = (("pagado", 55), ("pendiente", 30), ("acuerdo_pago", 10), ("impugnado", 5))
ESTADOS_PENDIENTES = frozenset({"pendiente", "acuerdo_pago", "cobro_coactivo"})

# ----------------------------------------------------------------------------------------------- VIN

ALFABETO_VIN = "ABCDEFGHJKLMNPRSTUVWXYZ0123456789"
LETRAS_VIN = "ABCDEFGHJKLMNPRSTUVWXYZ"
CODIGO_ANIO_VIN: Mapping[int, str] = {
    2008: "8", 2009: "9", 2010: "A", 2011: "B", 2012: "C", 2013: "D", 2014: "E", 2015: "F", 2016: "G", 2017: "H",
    2018: "J", 2019: "K", 2020: "L", 2021: "M", 2022: "N", 2023: "P", 2024: "R", 2025: "S", 2026: "T", 2027: "V",
}
MODELO_MINIMO = 2008
MODELO_MAXIMO = 2026


# ----------------------------------------------------------------------------------------------- utilidades


def generador(semilla: int, placa: str, seccion: str) -> random.Random:
    """Generador de una sección: `sha256(f"{semilla}:{placa}:{seccion}")`, como el simulador RUNT del worker."""
    huella = hashlib.sha256(f"{semilla}:{placa}:{seccion}".encode()).digest()
    return random.Random(int.from_bytes(huella[:8], "big"))


def ponderado(rng: random.Random, opciones: Sequence[tuple[T, float]]) -> T:
    total = sum(peso for _, peso in opciones)
    punto = rng.random() * total
    acumulado = 0.0
    for valor, peso in opciones:
        acumulado += peso
        if punto < acumulado:
            return valor
    return opciones[-1][0]


def sin_tildes(texto: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", texto) if not unicodedata.combining(c))


def normalizar(texto: object, *, maximo: int = 60) -> str | None:
    """Texto de registro: mayúsculas sin tildes, solo letras, dígitos, espacio, punto y guion; `None` si queda vacío."""
    if not isinstance(texto, str):
        return None
    limpio = re.sub(r"[^A-Z0-9 .-]", " ", sin_tildes(texto).upper())
    limpio = re.sub(r"\s+", " ", limpio).strip()
    return limpio[:maximo].strip() or None


def sumar_anios(fecha: date, anios: int) -> date:
    try:
        return fecha.replace(year=fecha.year + anios)
    except ValueError:  # 29 de febrero
        return fecha.replace(year=fecha.year + anios, day=28)


def ultimo_aniversario(base: date, referencia: date) -> date:
    """El aniversario de `base` más reciente que no pasa de `referencia` (`base` si aún no cumple un año)."""
    if base >= referencia:
        return base
    candidato = sumar_anios(base, referencia.year - base.year)
    return candidato if candidato <= referencia else sumar_anios(base, referencia.year - base.year - 1)


def _iso(fecha: date | None) -> str | None:
    return None if fecha is None else fecha.isoformat()


def _digitos(rng: random.Random, cantidad: int) -> str:
    return "".join(rng.choice("0123456789") for _ in range(cantidad))


def _texto_vin(rng: random.Random, cantidad: int, alfabeto: str = ALFABETO_VIN) -> str:
    return "".join(rng.choice(alfabeto) for _ in range(cantidad))


def digito_verificacion_nit(base: str) -> int:
    """Dígito de verificación del NIT (módulo 11 con los pesos de la DIAN)."""
    suma = sum(int(digito) * peso for digito, peso in zip(reversed(base), PESOS_NIT, strict=False))
    residuo = suma % 11
    return residuo if residuo in (0, 1) else 11 - residuo


def _confiable(valor: object, confianza: object) -> bool:
    return (
        isinstance(valor, str) and bool(valor.strip())
        and isinstance(confianza, (int, float)) and not isinstance(confianza, bool)
        and confianza >= CONFIANZA_MINIMA_OBSERVADA
    )


def _fecha_texto(valor: object) -> date | None:
    if not isinstance(valor, str) or len(valor) < 10:
        return None
    try:
        return date.fromisoformat(valor[:10])
    except ValueError:
        return None


def _marca_conocida(texto: str | None) -> tuple[str | None, str | None]:
    """`(marca del catálogo, texto de la línea)` reconocidos en un texto normalizado; `(None, None)` si no hay marca."""
    if not texto:
        return None, None
    for alias, marca in sorted(ALIAS_MARCAS.items(), key=lambda par: -len(par[0])):
        if texto == alias or texto.startswith(alias + " "):
            return marca, texto[len(alias):].strip() or None
    for marca in sorted(MARCAS_CATALOGO, key=len, reverse=True):
        if texto == marca or texto.startswith(marca + " "):
            return marca, texto[len(marca):].strip() or None
    return None, None


def _clase_de_texto(texto: object) -> str | None:
    normal = normalizar(texto)
    if normal is None:
        return None
    for palabra in normal.replace("-", " ").split():
        if palabra in CLASES_TEXTO:
            return CLASES_TEXTO[palabra]
    return None


# ----------------------------------------------------------------------------------------------- generación


@dataclass(frozen=True)
class _Vehiculo:
    linea: Linea
    marca: str
    clase: str
    servicio: str
    color: str
    modelo: int
    matricula: date


class _Ficha:
    """Una consulta: placa, contexto y un generador por sección."""

    def __init__(self, semilla: int, placa: str, contexto: ContextoRegistros) -> None:
        self.placa = placa
        self.contexto = contexto
        self.hoy = contexto.fecha_referencia
        self.ancla = self.hoy.replace(day=1)
        codigo = (contexto.ciudad_codigo or "").strip() or None
        nombre = (contexto.ciudad_nombre or "").strip() or (CIUDADES.get(codigo) if codigo else None)
        if not codigo or not nombre or not re.fullmatch(r"[0-9]{5}", codigo):
            codigo, nombre = CIUDAD_POR_DEFECTO
        self.ciudad_codigo = codigo
        self.ciudad = nombre[:60]
        self.organismo = f"Secretaría de Movilidad de {self.ciudad}"[:120]
        self.snapshot: Mapping[str, object] = contexto.runt_snapshot or {}
        self.rng_vehiculo = generador(semilla, placa, "vehiculo")
        self.rng_propietario = generador(semilla, placa, "propietario")
        self.rng_licencia = generador(semilla, placa, "licencia")
        self.rng_simit = generador(semilla, placa, "simit")

    # ------------------------------------------------------------------ clase, marca y color

    def _clase_y_servicio(self) -> tuple[str, str, bool]:
        """`(clase, servicio, fuerte)`; `fuerte` = la fijan la placa, lo registral o el tipo (no se cambia por la marca)."""
        rng = self.rng_vehiculo
        tipo = (self.contexto.tipo_vehiculo or "").strip().lower()
        servicio_registral = normalizar(self.snapshot.get("servicio"))
        servicio = {"PARTICULAR": "particular", "PUBLICO": "publico"}.get(servicio_registral or "", None)
        if PATRON_PLACA_MOTO.fullmatch(self.placa):
            return "motocicleta", "particular", True
        clase_registral = _clase_de_texto(self.snapshot.get("clase"))
        if clase_registral and clase_registral != "motocicleta":
            if clase_registral in ("bus", "buseta", "microbus"):
                servicio = servicio or "publico"
            return clase_registral, servicio or "particular", True
        if tipo == "taxi":
            return "automovil", "publico", True
        if tipo == "bus":
            observada = _clase_de_texto(self.contexto.clase_observada)
            clase = observada if observada in ("bus", "buseta") else ponderado(rng, (("bus", 55), ("buseta", 45)))
            return clase, "publico", True
        if tipo == "camion":
            return "camion", servicio or ponderado(rng, (("particular", 60), ("publico", 40))), True
        if _confiable(self.contexto.clase_observada, self.contexto.clase_observada_confianza):
            observada = _clase_de_texto(self.contexto.clase_observada)
            if observada in CLASES_LIVIANAS:
                es_taxi = "TAXI" in (normalizar(self.contexto.clase_observada) or "")
                return observada, "publico" if es_taxi else (servicio or "particular"), True
        clase = ponderado(rng, (("automovil", 60), ("camioneta", 32), ("campero", 8)))
        return clase, servicio or "particular", False

    def _marca_preferida(self) -> tuple[str | None, str | None]:
        """Marca (y pista de línea) registral persistida; si no, la observada con confianza ≥ 0,6."""
        registral = normalizar(self.contexto.marca_registral)
        if registral:
            return registral, None
        if _confiable(self.contexto.marca_observada, self.contexto.marca_observada_confianza):
            return normalizar(self.contexto.marca_observada), None
        return None, None

    def _linea(self, clase: str, servicio: str, fuerte: bool) -> tuple[Linea, str, str]:
        rng = self.rng_vehiculo
        publico = servicio == "publico" and clase in ("automovil", "bus", "buseta", "microbus")
        preferida, _ = self._marca_preferida()
        marca, pista = _marca_conocida(preferida)

        def candidatas(de_clase: str, *, con_peso: bool) -> list[Linea]:
            return [
                linea for linea in CATALOGO
                if linea.clase == de_clase and (linea.publico == publico or de_clase in ("camion",))
                and (linea.peso > 0 or not con_peso)
            ]

        if preferida is None:
            opciones = candidatas(clase, con_peso=True) or [GENERICAS[clase]]
            linea = ponderado(rng, [(linea, linea.peso or 1.0) for linea in opciones])
            return linea, clase, linea.marca or "SIN MARCA"
        if marca is not None:
            de_marca = [linea for linea in candidatas(clase, con_peso=False) if linea.marca == marca]
            if not de_marca and not fuerte:
                for otra in CLASES_LIVIANAS:
                    de_marca = [linea for linea in candidatas(otra, con_peso=False) if linea.marca == marca]
                    if de_marca:
                        clase = otra
                        break
            if de_marca:
                por_pista = [linea for linea in de_marca if pista and pista.startswith(linea.linea)]
                elegibles = por_pista or de_marca
                linea = ponderado(rng, [(linea, linea.peso or 1.0) for linea in elegibles])
                return linea, clase, marca
            return GENERICAS.get(clase, GENERICAS["automovil"]), clase, marca
        return GENERICAS.get(clase, GENERICAS["automovil"]), clase, preferida[:40]

    def _color(self, clase: str, servicio: str) -> str:
        if clase == "automovil" and servicio == "publico":
            return COLOR_TAXI
        registral = normalizar(self.contexto.color_registral)
        if registral:
            return registral
        if _confiable(self.contexto.color_observado, self.contexto.color_observado_confianza):
            observado = normalizar(self.contexto.color_observado) or ""
            for palabra in observado.split():
                if palabra in COLORES_OBSERVADOS:
                    return COLORES_OBSERVADOS[palabra]
            if re.fullmatch(r"[A-Z ]{3,40}", observado):
                return observado
        lista = COLORES_MOTO if clase == "motocicleta" else COLORES_BUS if clase in ("bus", "buseta") else COLORES_REGISTRO
        return ponderado(self.rng_vehiculo, lista)

    # ------------------------------------------------------------------ fechas del vehículo

    def _modelo(self, clase: str, servicio: str) -> int:
        rng = self.rng_vehiculo
        maximo = min(MODELO_MAXIMO, self.hoy.year)
        if self.snapshot.get("rtm_vigente") is not None:
            # La ficha registral persistida ya dice algo de la revisión: el vehículo debe ser lo bastante antiguo.
            anios = 2 if (clase == "motocicleta" or servicio == "publico") else 5
            maximo = max(MODELO_MINIMO, min(maximo, self.hoy.year - anios - 1))
        anios_posibles = list(range(MODELO_MINIMO, maximo + 1))
        return ponderado(rng, [(anio, float(anio - MODELO_MINIMO + 1)) for anio in anios_posibles])

    def _matricula(self, modelo: int) -> date:
        rng = self.rng_vehiculo
        anio = modelo if (rng.random() < 0.65 or modelo + 1 > self.hoy.year) else modelo + 1
        fecha = date(anio, 1, 1) + timedelta(days=rng.randint(0, 364))
        tope = self.hoy - timedelta(days=20)
        if fecha > tope:
            fecha = max(date(modelo - 1, 7, 1), tope - timedelta(days=rng.randint(0, 70)))
        return fecha

    def vehiculo_base(self) -> _Vehiculo:
        clase, servicio, fuerte = self._clase_y_servicio()
        linea, clase, marca = self._linea(clase, servicio, fuerte)
        if clase == "motocicleta":
            servicio = "particular"
        color = self._color(clase, servicio)
        modelo = self._modelo(clase, servicio)
        return _Vehiculo(linea, marca, clase, servicio, color, modelo, self._matricula(modelo))

    # ------------------------------------------------------------------ secciones

    def propietario(self, base: _Vehiculo) -> dict[str, object]:
        rng = self.rng_propietario
        prob_juridica = {"bus": 0.7, "buseta": 0.7, "camion": 0.35}.get(base.clase, 0.25 if base.servicio == "publico" else 0.12)
        desde = base.matricula
        if rng.random() >= 0.55 and self.ancla > base.matricula:
            desde = base.matricula + timedelta(days=rng.randint(1, (self.ancla - base.matricula).days))
        if rng.random() < prob_juridica:
            empresa = rng.choice(EMPRESAS)
            base_nit = "9" + _digitos(rng, 8)
            slug = re.sub(r"[^a-z]+", "-", sin_tildes(empresa.split(" S.A.S.")[0]).lower()).strip("-")
            return {
                "tipo_persona": "juridica",
                "nombre": empresa,
                "documento": {"tipo": "NIT", "numero": f"{base_nit}-{digito_verificacion_nit(base_nit)}"},
                "municipio": self.ciudad,
                "direccion": self._direccion(rng, empresa=True),
                "telefono": f"+57 {INDICATIVOS.get(self.ciudad_codigo, '604')} 555 {rng.randint(0, 9999):04d}",
                "correo": f"contacto@{slug}.example",
                "propietario_desde": desde.isoformat(),
            }
        mujer = rng.random() < 0.5
        nombres = NOMBRES_MUJER if mujer else NOMBRES_HOMBRE
        primero = rng.choice(nombres)
        segundo = rng.choice([n for n in nombres if n != primero]) if rng.random() < 0.4 else None
        apellido1 = rng.choice(APELLIDOS)
        apellido2 = rng.choice([a for a in APELLIDOS if a != apellido1])
        nombre = " ".join(p for p in (primero, segundo, apellido1, apellido2) if p)
        documento = self._documento_persona(rng)
        municipio = self.ciudad
        vecinos = VECINOS.get(self.ciudad_codigo, ())
        if vecinos and rng.random() < 0.15:
            municipio = rng.choice(vecinos)
        usuario = re.sub(r"[^a-z]", "", sin_tildes(primero).lower()) + "." + re.sub(r"[^a-z]", "", sin_tildes(apellido1).lower())
        if rng.random() < 0.3:
            usuario += f"{rng.randint(10, 99)}"
        correo = None if rng.random() < 0.08 else f"{usuario}@correo.example"
        return {
            "tipo_persona": "natural",
            "nombre": nombre,
            "documento": documento,
            "municipio": municipio,
            "direccion": self._direccion(rng, empresa=False),
            "telefono": f"+57 {rng.choice(PREFIJOS_CELULAR)} 555 {rng.randint(0, 9999):04d}",
            "correo": correo,
            "propietario_desde": desde.isoformat(),
        }

    @staticmethod
    def _documento_persona(rng: random.Random) -> dict[str, str]:
        tirada = rng.random()
        if tirada < 0.02:
            return {"tipo": "CE", "numero": str(rng.randint(100_000, 9_999_999))}
        if tirada < 0.03:
            return {"tipo": "PPT", "numero": str(rng.randint(1_000_000, 9_999_999))}
        if rng.random() < 0.65:
            return {"tipo": "CC", "numero": rng.choice(("10", "11")) + _digitos(rng, 8)}
        return {"tipo": "CC", "numero": rng.choice(PREFIJOS_CC_8) + _digitos(rng, 6)}

    @staticmethod
    def _direccion(rng: random.Random, *, empresa: bool) -> str:
        via = ponderado(rng, VIAS)
        principal = rng.randint(25, 90) if via == "Carrera" else rng.randint(1, 115)
        letra = rng.choice("ABCD") if rng.random() < 0.15 else ""
        cruce = rng.randint(1, 115)
        letra_cruce = rng.choice("ABC") if rng.random() < 0.1 else ""
        texto = f"{via} {principal}{letra} # {cruce}{letra_cruce}-{rng.randint(1, 120)}"
        if empresa:
            texto += f", oficina {rng.randint(2, 12)}0{rng.randint(1, 9)}"
        elif rng.random() < 0.4:
            texto += rng.choice((f", apto {rng.randint(1, 25)}0{rng.randint(1, 4)}", f", int {rng.randint(101, 499)}", f", casa {rng.randint(1, 60)}"))
        return texto[:120]

    def vehiculo(self, base: _Vehiculo, propietario_desde: date) -> dict[str, object]:
        rng = self.rng_vehiculo
        linea = base.linea
        serial = rng.randint(100_000, 999_999)
        wmi = rng.choice(linea.wmi)
        vin = f"{wmi}{_texto_vin(rng, 5)}{rng.choice('0123456789X')}{CODIGO_ANIO_VIN.get(base.modelo, 'T')}{rng.choice(LETRAS_VIN)}{serial:06d}"
        motor = f"{linea.motor}{_texto_vin(rng, 4)}{serial:06d}"[:25]
        capacidad = linea.capacidad
        if base.clase == "buseta":
            capacidad = rng.choice((19, 22, 25, 28, 30))
        elif base.clase == "bus":
            capacidad = rng.choice((32, 36, 40, 42, 45))
        combustible = linea.combustible
        if linea.marca == "TOYOTA" and linea.linea == "COROLLA" and base.modelo >= 2020 and rng.random() < 0.3:
            combustible = "hibrido"
        liviano_particular = base.clase in CLASES_LIVIANAS and base.servicio == "particular"
        return {
            "identificacion": {"vin": vin, "numero_motor": motor, "numero_chasis": vin, "numero_serie": vin},
            "caracteristicas": {
                "marca": base.marca,
                "linea": linea.linea,
                "modelo": base.modelo,
                "color": base.color,
                "clase": base.clase,
                "servicio": base.servicio,
                "carroceria": linea.carroceria,
                "combustible": combustible,
                "cilindraje_cc": linea.cilindraje,
                "capacidad_pasajeros": capacidad,
                "puertas": linea.puertas,
            },
            "registro": {
                "estado": "activo",
                "fecha_matricula": base.matricula.isoformat(),
                "organismo_transito": self.organismo,
                "blindado": liviano_particular and rng.random() < 0.015,
                "importado": rng.random() < 0.10,
                "limitaciones": self._limitaciones(base, propietario_desde),
            },
            "soat": self._soat(base),
            "rtm": self._rtm(base),
        }

    def _limitaciones(self, base: _Vehiculo, propietario_desde: date) -> list[dict[str, object]]:
        rng = self.rng_vehiculo
        limitaciones: list[dict[str, object]] = []
        if rng.random() < 0.15:
            desde = max(base.matricula - timedelta(days=15), propietario_desde - timedelta(days=rng.randint(0, 10)))
            limitaciones.append({"tipo": "prenda", "entidad": rng.choice(ENTIDADES_PRENDA), "desde": desde.isoformat()})
        if rng.random() < 0.01:
            dias = max(1, (self.ancla - propietario_desde).days)
            desde = min(self.ancla, propietario_desde + timedelta(days=rng.randint(0, dias)))
            limitaciones.append(
                {"tipo": "embargo", "entidad": f"Juzgado Civil de demostración de {self.ciudad}"[:120], "desde": desde.isoformat()}
            )
        return limitaciones

    def _soat(self, base: _Vehiculo) -> dict[str, object]:
        rng = self.rng_vehiculo
        aseguradora = rng.choice(ASEGURADORAS)
        poliza = str(rng.randint(1, 9)) + _digitos(rng, rng.choice((9, 12)))
        vigente_registral = self.snapshot.get("soat_vigente")
        vence_registral = _fecha_texto(self.snapshot.get("soat_vence"))
        if vigente_registral is True and vence_registral is not None:
            estado = "vigente" if vence_registral >= self.hoy else "vencido"
            hasta = vence_registral
        elif vigente_registral is False:
            estado = "vencido"
            hasta = vence_registral if (vence_registral and vence_registral < self.hoy) else self.ancla - timedelta(days=rng.randint(10, 60))
        else:
            estado = ponderado(rng, (("vigente", 92), ("vencido", 6), ("sin_registro", 2)))
            hasta = None
            if estado == "vencido":
                hasta = self.ancla - timedelta(days=rng.randint(10, 60))
                if sumar_anios(hasta, -1) < base.matricula:
                    estado = "vigente"  # un vehículo de menos de un año no puede tener un SOAT anual vencido
            if estado == "vigente":
                desde = ultimo_aniversario(base.matricula, self.hoy)
                hasta = sumar_anios(desde, 1) - timedelta(days=1)
        if estado == "sin_registro" or hasta is None:
            return {"estado": "sin_registro", "aseguradora": None, "numero_poliza": None, "vigente_desde": None, "vigente_hasta": None}
        desde = sumar_anios(hasta + timedelta(days=1), -1)
        return {
            "estado": estado,
            "aseguradora": aseguradora,
            "numero_poliza": poliza,
            "vigente_desde": desde.isoformat(),
            "vigente_hasta": hasta.isoformat(),
        }

    def _rtm(self, base: _Vehiculo) -> dict[str, object]:
        rng = self.rng_vehiculo
        anios = 2 if (base.clase == "motocicleta" or base.servicio == "publico") else 5
        primera = sumar_anios(base.matricula, anios)
        cda = f"CDA de demostración {self.ciudad}"[:120]
        certificado = str(rng.randint(1, 9)) + _digitos(rng, rng.choice((8, 11)))
        vacia = {"cda": None, "numero_certificado": None, "vigente_desde": None, "vigente_hasta": None, "primera_exigible": primera.isoformat()}
        vigente_registral = self.snapshot.get("rtm_vigente")
        vence_registral = _fecha_texto(self.snapshot.get("rtm_vence"))
        if self.hoy < primera and vigente_registral is None:
            return {"estado": "no_exigible", **vacia}
        if vigente_registral is True and vence_registral is not None:
            estado = "vigente" if vence_registral >= self.hoy else "vencida"
            hasta = vence_registral
        elif vigente_registral is False:
            estado = "vencida"
            hasta = vence_registral if (vence_registral and vence_registral < self.hoy) else self.ancla - timedelta(days=rng.randint(10, 150))
        else:
            estado = ponderado(rng, (("vigente", 88), ("vencida", 10), ("sin_registro", 2)))
            if estado == "sin_registro":
                return {"estado": "sin_registro", **vacia}
            if estado == "vigente":
                hasta = sumar_anios(ultimo_aniversario(primera, self.hoy), 1) - timedelta(days=1)
            else:
                hasta = self.ancla - timedelta(days=rng.randint(10, 150))
        desde = sumar_anios(hasta + timedelta(days=1), -1)
        if estado == "vencida" and desde < primera - timedelta(days=30):
            return {"estado": "vencida", **vacia}  # exigible y nunca hecha: sin certificado anterior
        return {
            "estado": estado,
            "cda": cda,
            "numero_certificado": certificado,
            "vigente_desde": desde.isoformat(),
            "vigente_hasta": hasta.isoformat(),
            "primera_exigible": primera.isoformat(),
        }

    def licencia(self, base: _Vehiculo, propietario: Mapping[str, object]) -> dict[str, object] | None:
        if propietario.get("tipo_persona") != "natural":
            return None
        rng = self.rng_licencia
        if base.clase == "motocicleta":
            categorias = ["A2"] + (["B1"] if rng.random() < 0.3 else [])
        elif base.clase in ("bus", "buseta", "microbus", "camion", "tractocamion", "volqueta"):
            categorias = ["C2" if base.servicio == "publico" else "B2"] + (["A2"] if rng.random() < 0.15 else [])
        elif base.servicio == "publico":
            categorias = ["C1"] + (["A2"] if rng.random() < 0.15 else [])
        else:
            categorias = ["B1"] + (["A2"] if rng.random() < 0.25 else [])
        categorias = sorted(set(categorias))
        anios = {categoria: 3 if categoria.startswith("C") else 10 for categoria in categorias}
        estado = ponderado(rng, (("vigente", 90), ("vencida", 8), ("suspendida", 2)))
        if estado == "vencida":
            mayor = max(anios.values())
            expedida = sumar_anios(self.ancla - timedelta(days=rng.randint(30, 900)), -mayor)
        else:
            menor = min(anios.values())
            dias = (self.ancla - sumar_anios(self.ancla, -menor)).days
            expedida = self.ancla - timedelta(days=rng.randint(60, dias - 60))
        documento = propietario.get("documento")
        numero = documento.get("numero") if isinstance(documento, Mapping) else None
        return {
            "numero": str(numero),
            "estado": estado,
            "organismo": self.organismo,
            "expedida_en": expedida.isoformat(),
            "categorias": [
                {"categoria": categoria, "vigente_hasta": sumar_anios(expedida, anios[categoria]).isoformat()}
                for categoria in categorias
            ],
        }

    def simit(self, base: _Vehiculo) -> dict[str, object]:
        rng = self.rng_simit
        cantidad = ponderado(rng, ((0, 70), (1, 22), (2, 8)))
        codigos = CODIGOS_MOTO if base.clase == "motocicleta" else CODIGOS_CARRO
        comparendos: list[dict[str, object]] = []
        for _ in range(cantidad):
            codigo = ponderado(rng, codigos)
            fecha = self.ancla - timedelta(days=rng.randint(5, 700))
            comparendos.append(
                {
                    "numero": f"{self.ciudad_codigo}00000{_digitos(rng, 10)}",
                    "fecha": max(fecha, base.matricula).isoformat(),
                    "codigo": codigo,
                    "descripcion": DESCRIPCIONES_INFRACCION[codigo],
                    "ciudad": self.ciudad,
                    "estado": ponderado(rng, ESTADOS_COMPARENDO),
                    "valor": VALORES_DEMOSTRACION[codigo],
                }
            )
        comparendos.sort(key=lambda c: str(c["fecha"]), reverse=True)
        pendiente = sum(int(c["valor"]) for c in comparendos if c["estado"] in ESTADOS_PENDIENTES)  # type: ignore[arg-type]
        return {
            "paz_y_salvo": pendiente == 0,
            "total_pendiente": pendiente,
            "acuerdos_pago": sum(1 for c in comparendos if c["estado"] == "acuerdo_pago"),
            "comparendos": comparendos,
        }


class RegistrosSimulados:
    """`ProveedorRegistros` sin red: inventa la ficha de forma determinista por placa y semilla (ver el módulo)."""

    nombre = NOMBRE_PROVEEDOR
    simulado = True

    def __init__(self, semilla: int = SEMILLA_POR_DEFECTO) -> None:
        if isinstance(semilla, bool) or not isinstance(semilla, int) or not 0 <= semilla <= SEMILLA_MAXIMA:
            raise ValueError("semilla: entero entre 0 y 2147483647")
        self._semilla = semilla

    def __repr__(self) -> str:
        return f"RegistrosSimulados(semilla={self._semilla})"

    def consultar(self, placa: str, contexto: ContextoRegistros) -> FichaRegistros:
        normal = placa.strip().upper() if isinstance(placa, str) else ""
        if not PATRON_PLACA.fullmatch(normal):
            raise ValueError("placa fuera del patron")
        ficha = _Ficha(self._semilla, normal, contexto)
        base = ficha.vehiculo_base()
        propietario = ficha.propietario(base)
        vehiculo = ficha.vehiculo(base, date.fromisoformat(str(propietario["propietario_desde"])))
        licencia = ficha.licencia(base, propietario)
        return FichaRegistros(
            vehiculo=SeccionRegistro("ok", vehiculo),
            propietario=SeccionRegistro("ok", propietario),
            licencia=SeccionRegistro("ok", licencia) if licencia is not None else SeccionRegistro("sin_resultado"),
            simit=SeccionRegistro("ok", ficha.simit(base)),
        )


def crear_proveedor_registros(nombre: str, semilla: int = SEMILLA_POR_DEFECTO) -> RegistrosSimulados:
    """Proveedor elegido por `QTPILLO_REGISTROS_PROVEEDOR`; hoy solo `simulado`. Otro nombre → `ValueError`."""
    if nombre != NOMBRE_PROVEEDOR:
        raise ValueError("proveedor de registros desconocido")
    return RegistrosSimulados(semilla)


__all__ = [
    "CATALOGO",
    "DESCRIPCIONES_INFRACCION",
    "NOMBRE_PROVEEDOR",
    "PROVEEDORES_REGISTROS",
    "SEMILLA_MAXIMA",
    "SEMILLA_POR_DEFECTO",
    "VALORES_DEMOSTRACION",
    "Linea",
    "RegistrosSimulados",
    "crear_proveedor_registros",
    "digito_verificacion_nit",
    "generador",
    "ultimo_aniversario",
]
