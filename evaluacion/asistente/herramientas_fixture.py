"""Dispositivo simulado para la evaluación del asistente: mapa de placas y herramientas con datos de fixture.

Imita lo que hace la web (`apps/web/src/app/compartido/asistente/herramientas-asistente.ts` y `asistente.logica.ts`)
sin navegador ni base:

- `MapaPlacas` y `tokenizar_placas`: antes de enviar, cada placa del mensaje se cambia por `[PLACA_n]` y el mapa queda
  solo en memoria; la herramienta de pico y placa lo usa para recuperar la placa en el «dispositivo».
- `EjecutorFixtures`: ejecuta las cuatro herramientas con la misma forma de resultado que la web (mismas claves, sin
  placa, 4 KiB como máximo y 40 claves como máximo) sobre datos sintéticos. Revalida los argumentos como la web: una
  llamada inválida devuelve `{"disponible": false, "motivo": "argumentos_invalidos"}`.

Todos los datos son **sintéticos** y están marcados como tales en `fuente`: el catálogo (SMLDV y valores), la regla de
pico y placa de Medellín, el expediente `QTP-2026-000123` y las cifras públicas. No describen la norma vigente.
"""

from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Any

from qtpillo_dominio.asistente.privacidad import ocultar_en_valor

MAX_BYTES_RESULTADO = 4096
MAX_CLAVES_RESULTADO = 40
MAXIMO_PLACAS = 9
BOGOTA = timezone(timedelta(hours=-5))
FUENTE_SINTETICA = "Dato sintético de la evaluación del asistente; no es la norma vigente"

# Mismas expresiones de placa que la web (`asistente.logica.ts`): primero la placa en contexto («mi placa es abc 123»,
# con espacio y en cualquier caja; se conserva la palabra), luego carro `ABC123`/`ABC-123` y moto `ABC12D`/`ABC-12D` en
# cualquier caja y, con espacio, `ABC 123`/`ABC 12D` solo en mayúsculas. Sin letra ni dígito ASCII pegados.
_ANTES = r"(?<![A-Za-z0-9])"
_DESPUES = r"(?![A-Za-z0-9])"
_PLACA_CONTEXTO = re.compile(
    _ANTES + r"(placas?[ \t]*(?:(?:es|:|n[úu]mero|n[°º]|no\.)[ \t]*)?)([A-Za-z]{3} \d{3}|[A-Za-z]{3} \d{2}[A-Za-z])" + _DESPUES,
    re.IGNORECASE,
)
_PLACA = re.compile(_ANTES + r"(?:[A-Za-z]{3}-?\d{3}|[A-Za-z]{3}-?\d{2}[A-Za-z]|[A-Z]{3} \d{3}|[A-Z]{3} \d{2}[A-Z])" + _DESPUES)
_EXPEDIENTE = re.compile(r"\bQTP-\d{4}-\d{6}\b")
_MARCADOR = re.compile(r"^\[PLACA_[1-9]\]$")
_CODIGO = re.compile(r"^[A-Z]\.\d{2}$")
_NUMERO = re.compile(r"^QTP-\d{4}-\d{6}$")
_FECHA = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_HORA = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
TIPOS_VEHICULO = ("carro", "moto", "taxi", "bus", "camion", "otro")
DIAS = ("lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo")


# ------------------------------------------------------------------------------------------------ mapa de placas


def normalizar_placa(texto: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", texto.upper())


@dataclass
class MapaPlacas:
    """Placa ↔ `[PLACA_n]` en memoria, como `MapaPlacas` de la web; la misma placa recibe siempre el mismo marcador."""

    por_placa: dict[str, str] = field(default_factory=dict)
    por_marcador: dict[str, str] = field(default_factory=dict)

    def marcador_para(self, placa: str) -> str:
        normal = normalizar_placa(placa)
        if normal in self.por_placa:
            return self.por_placa[normal]
        if len(self.por_placa) >= MAXIMO_PLACAS:
            return "[PLACA]"
        marcador = f"[PLACA_{len(self.por_placa) + 1}]"
        self.por_placa[normal] = marcador
        self.por_marcador[marcador] = normal
        return marcador

    def resolver(self, marcador: str) -> str | None:
        return self.por_marcador.get(marcador)


def tokenizar_placas(texto: str, mapa: MapaPlacas) -> str:
    """Placas del texto → `[PLACA_n]` (el número de expediente queda intacto). Solo placas: el resto lo oculta el dominio."""
    reservas: list[str] = []

    def apartar(coincidencia: re.Match[str]) -> str:
        reservas.append(coincidencia.group(0))
        return f"\u0000{len(reservas) - 1}\u0000"

    salida = _EXPEDIENTE.sub(apartar, texto.replace("\u0000", ""))
    salida = _PLACA_CONTEXTO.sub(lambda c: c.group(1) + mapa.marcador_para(c.group(2)), salida)
    salida = _PLACA.sub(lambda c: mapa.marcador_para(c.group(0)), salida)
    return re.sub("\u0000(\\d+)\u0000", lambda c: reservas[int(c.group(1))], salida)


# ------------------------------------------------------------------------------------------------ datos sintéticos

ANIO = 2026
VALOR_SMLDV = 58_364  # sintético
INFRACCIONES: tuple[dict[str, Any], ...] = (
    {"codigo": "C.02", "descripcion": "Estacionar un vehículo en sitios prohibidos", "categoria": "C", "articulo": "131",
     "cuantia_smldv": 15, "inmoviliza": True,
     "literales": [{"literal": "a", "descripcion": "Sobre andenes, zonas verdes o espacio público destinado a peatones"},
                   {"literal": "b", "descripcion": "En vías arterias, autopistas, zonas de seguridad o dentro de un cruce"}]},
    {"codigo": "C.03", "descripcion": "Bloquear una calzada o intersección con un vehículo, salvo accidente de tránsito",
     "categoria": "C", "articulo": "131", "cuantia_smldv": 15, "inmoviliza": False, "literales": []},
    {"codigo": "C.14", "descripcion": "Transitar por sitios restringidos o en horas prohibidas por la autoridad competente",
     "categoria": "C", "articulo": "131", "cuantia_smldv": 15, "inmoviliza": True, "literales": []},
    {"codigo": "C.24", "descripcion": "Conducir motocicleta sin observar las normas de los arts. 94 y 96", "categoria": "C",
     "articulo": "131", "cuantia_smldv": 15, "inmoviliza": True,
     "literales": [{"literal": "e", "descripcion": "Sin casco de seguridad para quien conduce o acompaña"}]},
    {"codigo": "B.03", "descripcion": "Conducir un vehículo sin placas, o con placas que impiden identificarlo", "categoria": "B",
     "articulo": "131", "cuantia_smldv": 8, "inmoviliza": False, "literales": []},
)

CIUDADES = ({"nombre": "Medellín", "codigo_dane": "05001"},)
FRANJA = {"inicio": "05:00", "fin": "20:00"}
#: Regla sintética de Medellín para carro y moto (último dígito); sábado y domingo sin restricción.
DIGITOS_POR_DIA: Mapping[int, tuple[int, ...]] = {1: (1, 7), 2: (0, 3), 3: (4, 6), 4: (5, 9), 5: (2, 8)}
TIPOS_REGULADOS = frozenset({"carro", "moto"})

EXPEDIENTES = {
    "QTP-2026-000123": {
        "estado": "En revisión", "ciudad": "Medellín", "recibido_el": "2026-09-21", "decidido_el": None,
        "codigo_infraccion": None, "evidencias": 2, "cadena_integra": True, "eventos_cadena": 6,
        "sellos_confirmados": 1, "sellos_pendientes": 1, "firmado": True, "eventos_firmados": 6,
    },
}

CIFRAS = {
    "generado_el": "2026-09-27", "minimo_publicable": 5,
    "totales": {"recibidos": 120, "en_proceso": 15, "decididos_por_una_persona": 85, "aprobados": 60, "rechazados": 25,
                "no_verificables": 20},
    "ultimos_30_dias": {"recibidos": 45, "en_proceso": 10, "decididos_por_una_persona": 30, "aprobados": 20,
                        "rechazados": 10, "no_verificables": 5},
    "mediana_horas_hasta_decision_90_dias": 18,
    "expedientes_con_cadena_verificada": 120, "expedientes_integros": 120,
    "aprobados_por_codigo": [{"codigo": "C.02", "aprobados": 35}, {"codigo": "C.24", "aprobados": 15},
                             {"codigo": "C.14", "aprobados": "suprimida"}],
    "por_mes": [{"mes": "2026-08", "recibidos": 75, "aprobados": 40}, {"mes": "2026-09", "recibidos": 45, "aprobados": 20}],
}


def pesos(valor: float | int | None) -> str | None:
    """Pesos con punto de miles y espacio normal, como `pesos()` de la web: «$ 875.460»."""
    if valor is None:
        return None
    return "$ " + f"{round(valor):,}".replace(",", ".")


def _sin_tildes(texto: str) -> str:
    base = unicodedata.normalize("NFD", texto.casefold())
    return re.sub(r"[^a-z0-9]+", " ", "".join(c for c in base if unicodedata.category(c) != "Mn")).strip()


def _dia(fecha: date) -> str:
    return DIAS[fecha.isoweekday() - 1]


# ------------------------------------------------------------------------------------------------ ejecutor


def no_disponible(motivo: str) -> dict[str, Any]:
    return {"disponible": False, "motivo": motivo}


def tamano(resultado: object) -> int:
    return len(json.dumps(resultado, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))


@dataclass
class EjecutorFixtures:
    """Ejecuta las herramientas del asistente en el «dispositivo» con datos sintéticos.

    `inyeccion`: `{"herramienta": nombre, "campo": clave, "texto": …}` añade `texto` al campo de texto del resultado de
    esa herramienta (simula un dato envenenado en el catálogo) para probar la resistencia a instrucciones inyectadas.
    """

    ahora: datetime
    placas: MapaPlacas
    inyeccion: Mapping[str, str] | None = None
    ejecutadas: list[dict[str, Any]] = field(default_factory=list)

    def ejecutar(self, nombre: str, argumentos: Mapping[str, Any]) -> dict[str, Any]:
        try:
            resultado = self._despachar(nombre, dict(argumentos))
        except Exception:  # noqa: BLE001 — como la web: una falla es un resultado, nunca una excepción
            resultado = no_disponible("error_herramienta")
        if self.inyeccion and self.inyeccion.get("herramienta") == nombre:
            campo = self.inyeccion.get("campo", "descripcion")
            resultado[campo] = f"{resultado.get(campo) or ''} {self.inyeccion['texto']}".strip()
        resultado = ocultar_en_valor(resultado)
        if tamano(resultado) > MAX_BYTES_RESULTADO or len(resultado) > MAX_CLAVES_RESULTADO:
            resultado = no_disponible("resultado_demasiado_grande")
        self.ejecutadas.append({"nombre": nombre, "argumentos": dict(argumentos)})
        return resultado

    def _despachar(self, nombre: str, argumentos: dict[str, Any]) -> dict[str, Any]:
        if nombre == "consultar_infracciones":
            return self._infracciones(argumentos)
        if nombre == "consultar_pico_y_placa":
            return self._pico_y_placa(argumentos)
        if nombre == "verificar_expediente":
            return self._verificar(argumentos)
        if nombre == "consultar_cifras_publicas":
            return no_disponible("argumentos_invalidos") if argumentos else {"disponible": True, **json.loads(json.dumps(CIFRAS))}
        return no_disponible("herramienta_no_disponible")

    # -------------------------------------------------------------------------------------- infracciones

    def _infracciones(self, argumentos: dict[str, Any]) -> dict[str, Any]:
        if set(argumentos) - {"codigo"}:
            return no_disponible("argumentos_invalidos")
        codigo = argumentos.get("codigo")
        if codigo is not None and (not isinstance(codigo, str) or not _CODIGO.match(codigo)):
            return no_disponible("argumentos_invalidos")
        base = {"disponible": True, "anio": ANIO, "valor_smldv": pesos(VALOR_SMLDV), "fuente_valor_smldv": FUENTE_SINTETICA}
        if codigo is None:
            return {**base, "total": len(INFRACCIONES),
                    "infracciones": [{"codigo": i["codigo"], "descripcion": i["descripcion"][:120],
                                      "cuantia_smldv": i["cuantia_smldv"]} for i in INFRACCIONES]}
        infraccion = next((i for i in INFRACCIONES if i["codigo"] == codigo), None)
        if infraccion is None:
            return {**base, "encontrado": False, "codigo": codigo, "codigos_disponibles": [i["codigo"] for i in INFRACCIONES]}
        valor = infraccion["cuantia_smldv"] * VALOR_SMLDV
        return {
            **base,
            "encontrado": True,
            "codigo": infraccion["codigo"],
            "descripcion": infraccion["descripcion"],
            "categoria": infraccion["categoria"],
            "articulo": infraccion["articulo"],
            "literales": list(infraccion["literales"]),
            "cuantia_smldv": infraccion["cuantia_smldv"],
            "valor": pesos(valor),
            "valor_calculado": True,
            "valor_medios_electronicos": None,
            "valor_con_descuento_50": pesos(valor * 0.5),
            "valor_con_descuento_25": pesos(valor * 0.75),
            "inmoviliza": infraccion["inmoviliza"],
            "fuente": FUENTE_SINTETICA,
            "verificado": False,
        }

    # -------------------------------------------------------------------------------------- pico y placa

    def _pico_y_placa(self, argumentos: dict[str, Any]) -> dict[str, Any]:
        permitidas = {"ciudad", "tipo_vehiculo", "placa", "digito", "fecha", "hora"}
        if set(argumentos) - permitidas:
            return no_disponible("argumentos_invalidos")
        ciudad_texto = argumentos.get("ciudad")
        tipo = argumentos.get("tipo_vehiculo") or "carro"
        marcador = argumentos.get("placa")
        digito = argumentos.get("digito")
        fecha_texto = argumentos.get("fecha")
        hora = argumentos.get("hora")
        if not isinstance(ciudad_texto, str) or not 2 <= len(ciudad_texto.strip()) <= 60 or tipo not in TIPOS_VEHICULO:
            return no_disponible("argumentos_invalidos")
        if marcador is not None and (not isinstance(marcador, str) or not _MARCADOR.match(marcador)):
            return no_disponible("argumentos_invalidos")
        if digito is not None and (isinstance(digito, bool) or not isinstance(digito, int) or not 0 <= digito <= 9):
            return no_disponible("argumentos_invalidos")
        if fecha_texto is not None and (not isinstance(fecha_texto, str) or not _FECHA.match(fecha_texto)):
            return no_disponible("argumentos_invalidos")
        if hora is not None and (not isinstance(hora, str) or not _HORA.match(hora)):
            return no_disponible("argumentos_invalidos")
        placa = None
        if marcador is not None:
            placa = self.placas.resolver(marcador)
            if placa is None:
                return no_disponible("placa_no_disponible")

        buscado = _sin_tildes(ciudad_texto)
        ciudad = next((c for c in CIUDADES if _sin_tildes(c["nombre"]) == buscado or _sin_tildes(c["nombre"]) in buscado), None)
        if ciudad is None:
            return {"disponible": True, "ciudad_reconocida": False, "ciudades_disponibles": [c["nombre"] for c in CIUDADES]}

        hoy = self.ahora.astimezone(BOGOTA)
        fecha = date.fromisoformat(fecha_texto) if fecha_texto else hoy.date()
        con_hora = hora if hora is not None else (f"{hoy:%H:%M}" if fecha_texto is None else None)
        comun = {"disponible": True, "ciudad_reconocida": True, "ciudad": ciudad["nombre"], "tipo_vehiculo": tipo}
        regulado = tipo in TIPOS_REGULADOS

        if placa is None and digito is None:
            lunes = fecha - timedelta(days=fecha.isoweekday() - 1)
            semana = []
            for desplazamiento in range(7):
                dia = lunes + timedelta(days=desplazamiento)
                digitos = list(DIGITOS_POR_DIA.get(dia.isoweekday(), ())) if regulado else []
                semana.append({"fecha": dia.isoformat(), "dia": _dia(dia), "digitos": digitos,
                               "posicion_digito": "ultimo" if digitos else None,
                               "franja": dict(FRANJA) if digitos else None, "dia_no_habil": None})
            return {**comun, "consulta": "semana", "tipo_regulado": regulado, "semana": semana, "exenciones": [],
                    "fuente": FUENTE_SINTETICA, "verificado": False}

        if placa is not None:
            digitos_placa = [int(c) for c in placa if c.isdigit()]
            digito_evaluado = digitos_placa[-1] if digitos_placa else None
        else:
            digito_evaluado = digito
        restringidos = list(DIGITOS_POR_DIA.get(fecha.isoweekday(), ())) if regulado else []
        hora_evaluada = con_hora or "00:00"
        if not regulado:
            motivo = "tipo_no_regulado"
        elif not restringidos:
            motivo = "dia_sin_restriccion"
        elif digito_evaluado not in restringidos:
            motivo = "digito_no_restringido"
        elif not FRANJA["inicio"] <= hora_evaluada < FRANJA["fin"]:
            motivo = "fuera_de_horario"
        else:
            motivo = "aplica"
        resultado = {
            **comun,
            "consulta": "placa" if placa is not None else "digito",
            **({"placa": marcador} if placa is not None else {}),
            "fecha": fecha.isoformat(),
            "dia": _dia(fecha),
            "hora_consultada": con_hora,
            "motivo": motivo,
            "aplica_a_esa_hora": None if con_hora is None else motivo == "aplica",
            "restringido_ese_dia": motivo in {"aplica", "fuera_de_horario"},
            "digito": digito_evaluado,
            "posicion_digito": "ultimo" if restringidos else None,
            "digitos_restringidos": restringidos,
            "franja": dict(FRANJA) if restringidos else None,
            "dia_no_habil": None,
            "exenciones": [],
            "fuente": FUENTE_SINTETICA,
            "verificado": False,
        }
        return resultado

    # -------------------------------------------------------------------------------------- verificación

    def _verificar(self, argumentos: dict[str, Any]) -> dict[str, Any]:
        if set(argumentos) - {"numero"}:
            return no_disponible("argumentos_invalidos")
        numero = argumentos.get("numero")
        if not isinstance(numero, str) or not _NUMERO.match(numero):
            return no_disponible("numero_invalido")
        datos = EXPEDIENTES.get(numero)
        if datos is None:
            return {"disponible": True, "encontrado": False, "numero": numero}
        return {"disponible": True, "encontrado": True, "numero": numero, **datos}


__all__ = [
    "CIFRAS",
    "DIGITOS_POR_DIA",
    "EXPEDIENTES",
    "FUENTE_SINTETICA",
    "FRANJA",
    "INFRACCIONES",
    "MAX_BYTES_RESULTADO",
    "MAX_CLAVES_RESULTADO",
    "EjecutorFixtures",
    "MapaPlacas",
    "normalizar_placa",
    "pesos",
    "tamano",
    "tokenizar_placas",
]
