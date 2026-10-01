"""Simulador del proveedor RUNT: respuesta cruda reproducible + ficha minimizada.

Dos superficies separadas a propósito:

- ``generar_respuesta_cruda`` produce el payload AMPLIO del proveedor (los seis
  grupos del inventario investigado en #7619) de forma sintética, aleatoria y
  reproducible por semilla. Ese crudo es EFÍMERO: nunca se persiste.
- ``normalizar_ficha`` deriva la ficha MINIMIZADA que sí puede persistirse,
  aplicando la lista blanca de ``runt_snapshot.v1`` y L07 (nunca propietario,
  documento del propietario ni histórico de propietarios).

Los nombres de propiedades del crudo marcados aquí son **[No verificado]**: el
inventario describe el producto investigado, no un contrato universal del RUNT.
La normalización es la frontera contractual; el crudo solo la ejercita.

Sin red, sin credenciales y sin base: el mock es un productor local.
"""

from __future__ import annotations

import hashlib
import random
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Mapping

RUNT_REVISION = "runt-mock.v1"
PRODUCTOR_RUNT_MOCK = "runt_mock"
MODELO_RUNT_MOCK = "runt-mock-v1"
SENAL_RUNT_FICHA = "runt_ficha"
FAMILIA_RUNT_FICHA = "procedencia"
FUENTE_RUNT_MOCK = "mock"
RUNT_FUENTE_MOCK = "mock"

#: Las siete situaciones reproducibles acordadas por el CA.
CASOS_RUNT: tuple[str, ...] = (
    "coincidencia",
    "color_discrepante",
    "clase_discrepante",
    "atributo_ausente",
    "ficha_antigua",
    "placa_no_encontrada",
    "proveedor_caido",
)
CASO_DEFAULT = "coincidencia"

#: Los cinco casos de ÉXITO del sorteo automático (orden fijo, sin PII). El modo
#: auto nunca elige ``placa_no_encontrada`` ni ``proveedor_caido``: esos casos de
#: fallo solo se alcanzan por selección explícita o en pruebas.
POOL_AUTO_RUNT: tuple[str, ...] = (
    "coincidencia",
    "color_discrepante",
    "clase_discrepante",
    "atributo_ausente",
    "ficha_antigua",
)

#: Listas sintéticas cerradas. Nombres y valores [No verificado] respecto de un
#: proveedor real; solo alimentan el exercício de la frontera crudo→ficha.
MARCAS_MOCK: tuple[str, ...] = ("CHEVROLET", "RENAULT", "TOYOTA", "MAZDA", "KIA")
COLORES_MOCK: tuple[str, ...] = ("BLANCO", "NEGRO", "GRIS", "ROJO", "AZUL", "PLATA")
CLASES_MOCK: tuple[str, ...] = ("AUTOMOVIL", "CAMIONETA", "CAMPERO", "MOTOCICLETA")
SERVICIOS_MOCK: tuple[str, ...] = ("PARTICULAR", "PUBLICO")
ESTADOS_REGISTRALES_MOCK: tuple[str, ...] = ("ACTIVO", "INACTIVO", "MATRICULA_INICIAL")
ASEGURADORAS_MOCK: tuple[str, ...] = ("SEGUROS_MOCK_SA", "ASEGURADORA_MOCK_LTDA")
CDA_MOCK = "CDA_MOCK_001"

#: Whitelist exacta de ``runt_snapshot.v1`` (additionalProperties=false).
CLAVES_RUNT_SNAPSHOT: tuple[str, ...] = (
    "soat_vigente",
    "soat_vence",
    "rtm_vigente",
    "rtm_vence",
    "clase",
    "servicio",
    "consultado_en",
)

#: Claves del complemento interno que NO viajan a la columna persistida.
CLAVES_ETAPA_RUNT: tuple[str, ...] = (
    "estado_registral",
    "antiguedad_dias",
    "resultado",
    "caso",
    "l07_filtrado",
)

#: L07: ni el generador ni el normalizador emiten jamás estos datos.
_CLAVES_L07: frozenset[str] = frozenset({
    "propietario",
    "propietarios",
    "documento",
    "documento_propietario",
    "documento_propietario_tipo",
    "historico_propietarios",
    "historial_propietarios",
})

_PLACA_RE = re.compile(r"^[A-Z]{3}[0-9]{2}[0-9A-Z]$")


class RuntMockError(RuntimeError):
    """Fallo simulado del proveedor con causa estable (sin PII)."""

    def __init__(self, causa: str, *, reintentable: bool = False) -> None:
        self.causa = causa
        self.codigo = causa
        self.reintentable = reintentable
        super().__init__(causa)


def _ahora_utc() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _generador(semilla: int, placa: str, caso: str) -> random.Random:
    """Generador reproducible: sha256 de ``semilla:placa:caso`` (patrón simulador)."""
    huella = hashlib.sha256(f"{semilla}:{placa}:{caso}".encode("utf-8")).digest()
    return random.Random(int.from_bytes(huella[:8], "big"))


def normalizar_placa_simulada(texto: Any) -> str | None:
    """Normaliza una placa al formato de la base o ``None`` (nunca inventa)."""
    if not isinstance(texto, str):
        return None
    candidato = re.sub(r"[\s\-]", "", texto.upper())
    return candidato if _PLACA_RE.match(candidato) else None


def seleccionar_caso_runt(placa: str, semilla: int) -> str:
    """Elige uno de los cinco casos de éxito de forma reproducible por placa+semilla.

    Función pura y sin I/O: la misma ``(placa, semilla)`` siempre devuelve el
    mismo caso, así que dos corridas del mismo reporte (misma placa, misma
    ``RUNT_SEMILLA``) consultan el mismo caso y obtienen idéntica respuesta. Cambiar
    la semilla puede cambiar el caso elegido, nunca la reproducibilidad.

    La placa se normaliza con ``normalizar_placa_simulada``; una placa ilegible no
    entra al sorteo (``ValueError('placa_no_legible')``). Los casos de fallo
    (``placa_no_encontrada`` y ``proveedor_caido``) quedan FUERA del sorteo.
    """
    placa_norm = normalizar_placa_simulada(placa)
    if placa_norm is None:
        raise ValueError("placa_no_legible")
    semilla_int = _entero(semilla)
    digest = hashlib.sha256(f"{semilla_int}:{placa_norm}".encode("utf-8")).digest()
    indice = int.from_bytes(digest[:8], "big") % len(POOL_AUTO_RUNT)
    return POOL_AUTO_RUNT[indice]


def _texto_mock(gen: random.Random, prefijo: str, largo: int, digitos: bool = False) -> str:
    alfabeto = "0123456789" if digitos else "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
    return prefijo + "".join(gen.choice(alfabeto) for _ in range(largo))


def generar_respuesta_cruda(
    placa: str,
    semilla: int,
    caso: str,
    *,
    ahora: datetime | None = None,
) -> dict[str, Any]:
    """Genera la respuesta cruda completa del proveedor simulado.

    Reproducible: la misma ``(placa, semilla, caso, ahora)`` produce el mismo
    dict. ``ahora`` es inyectable para fijar el instante de consulta en pruebas;
    por defecto usa el reloj del sistema. Una placa ilegible no consulta
    (``ValueError('placa_no_legible')``); ``placa_no_encontrada`` no inventa
    grupos (``{'sin_resultado': True}``); ``proveedor_caido`` lanza
    ``RuntMockError('proveedor_simulado_caido')``.

    NUNCA emite propietario, documento del propietario ni histórico de
    propietarios, ni siquiera en el crudo (L07).
    """
    if caso not in CASOS_RUNT:
        raise ValueError("caso_no_admitido")
    placa_norm = normalizar_placa_simulada(placa)
    if placa_norm is None:
        raise ValueError("placa_no_legible")
    if caso == "proveedor_caido":
        raise RuntMockError("proveedor_simulado_caido", reintentable=False)
    if caso == "placa_no_encontrada":
        return {"sin_resultado": True, "placa": placa_norm}

    ahora = ahora or _ahora_utc()
    gen = _generador(semilla, placa_norm, caso)
    consultado = ahora - timedelta(days=400) if caso == "ficha_antigua" else ahora

    marca = gen.choice(MARCAS_MOCK)
    color = gen.choice(COLORES_MOCK)
    clase = gen.choice(CLASES_MOCK)
    if caso == "color_discrepante":
        # El valor difiere del esperado por observación (CA2); acá solo prepara el dato.
        color = "ROJO" if color != "ROJO" else "AZUL"
    if caso == "clase_discrepante":
        clase = "CAMIONETA" if clase != "CAMIONETA" else "AUTOMOVIL"
    if caso == "atributo_ausente":
        # Ausencia preservada: ni color ni SOAT vigente se inventan.
        color = None

    soat_vigente: bool | None = True
    soat_vence: str | None = _iso(ahora + timedelta(days=gen.randint(30, 300)))
    if caso == "atributo_ausente":
        soat_vigente = None
        soat_vence = None

    crudo: dict[str, Any] = {
        "identificacion": {
            "placa": placa_norm,
            "vin": _texto_mock(gen, "", 17),          # [No verificado]
            "noVin": _texto_mock(gen, "", 17),        # [No verificado]
            "serie": _texto_mock(gen, "", 15),        # [No verificado]
            "noMotor": _texto_mock(gen, "", 14),      # [No verificado]
            "noChasis": _texto_mock(gen, "", 17),     # [No verificado]
        },
        "caracteristicas": {
            "marca": marca,
            "linea": f"LINEA-{gen.randint(1, 20)}",   # [No verificado]
            "modelo": gen.randint(2005, 2025),        # [No verificado]
            "anio": gen.randint(2005, 2025),          # [No verificado]
            "color": color,
            "clase": clase,
            "tipoServicio": gen.choice(SERVICIOS_MOCK),
            "cilindraje": gen.randint(1000, 3000),    # [No verificado]
        },
        "estado_registral": {
            "estado": gen.choice(ESTADOS_REGISTRALES_MOCK),
            "limitaciones": [],                       # [No verificado]
            "prendas": [],                            # [No verificado]
            "embargos": [],                           # [No verificado]
            "accidentes": [],                         # [No verificado]
        },
        "soat": [{
            "entidad": gen.choice(ASEGURADORAS_MOCK),  # [No verificado]
            "numeroPoliza": _texto_mock(gen, "", 10, digitos=True),  # [No verificado]
            "vigenteDesde": _iso(ahora - timedelta(days=gen.randint(1, 30))),
            "vigenteHasta": soat_vence,               # [No verificado]
            "estado": "VIGENTE" if soat_vigente else "VENCIDO",
            "vigente": soat_vigente,
            "vence": soat_vence,
        }],
        "tecnomecanica": [{
            "cda": CDA_MOCK,                          # [No verificado]
            "numeroCertificado": _texto_mock(gen, "", 10, digitos=True),  # [No verificado]
            "vigenteDesde": _iso(ahora - timedelta(days=gen.randint(1, 60))),
            "vigenteHasta": _iso(ahora + timedelta(days=gen.randint(30, 300))),  # [No verificado]
            "estado": "VIGENTE",
            "vigente": True,
            "vence": _iso(ahora + timedelta(days=gen.randint(30, 300))),  # [No verificado]
        }],
        "metadatos": {
            "fuente": FUENTE_RUNT_MOCK,               # etiqueta explícita de simulacro
            "consultado_en": _iso(consultado),
            # Señuelo interno: un modo live/cache simulado NUNCA se propaga al flujo.
            "mode": gen.choice(("live", "cache")),    # [No verificado]
        },
    }
    return crudo


def _l07_presente(valor: Any) -> bool:
    """``True`` si el crudo trae alguna clave L07 (se elimina por lista blanca)."""
    if isinstance(valor, dict):
        for clave, hijo in valor.items():
            if clave in _CLAVES_L07:
                return True
            if _l07_presente(hijo):
                return True
    elif isinstance(valor, list):
        return any(_l07_presente(item) for item in valor)
    return False


def _bool_o_null(valor: Any) -> bool | None:
    return valor if isinstance(valor, bool) else None


def _str_o_null(valor: Any, *, maximo: int = 200) -> str | None:
    if isinstance(valor, str) and valor:
        return valor[:maximo]
    return None


def _espina(grupo: Any) -> dict[str, Any]:
    return grupo if isinstance(grupo, dict) else {}


def _primera_lista(valor: Any) -> dict[str, Any]:
    if isinstance(valor, list) and valor and isinstance(valor[0], dict):
        return valor[0]
    return {}


def _antiguedad_dias(consultado_en: str | None, ahora: datetime) -> int | None:
    if not consultado_en:
        return None
    try:
        marca = datetime.fromisoformat(consultado_en.replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None
    if marca.tzinfo is None:
        marca = marca.replace(tzinfo=timezone.utc)
    return max(0, (ahora - marca).days)


def normalizar_ficha(cruda: dict[str, Any], *, caso: str | None = None) -> dict[str, Any]:
    """Deriva la ficha minimizada (lista blanca) desde el crudo efímero.

    Copia SOLO las siete claves de ``runt_snapshot.v1`` más ``color``/``marca``
    registrales; descarta VIN/serie/motor/chasis/cilindraje/línea/modelo/pólizas/
    entidades/CDA/modo y cualquier dato L07. ``estado_registral`` queda en el
    complemento ``_etapa`` (nunca en la columna). Un crudo sin resultado devuelve
    snapshot ``None`` distinguible de un éxito. ``caso`` es solo trazabilidad
    interna del complemento (no se persiste).
    """
    vacio: dict[str, Any] = {
        "color": None,
        "marca": None,
        "runt_snapshot": None,
        "runt_fuente": None,
        "_etapa": {
            "estado_registral": None,
            "antiguedad_dias": None,
            "resultado": "placa_sin_resultado",
            "caso": caso,
            "l07_filtrado": False,
        },
    }
    if not isinstance(cruda, dict):
        return vacio
    if cruda.get("sin_resultado"):
        return vacio

    l07 = _l07_presente(cruda)

    caracteristicas = _espina(cruda.get("caracteristicas"))
    metadatos = _espina(cruda.get("metadatos"))
    soat = _primera_lista(cruda.get("soat"))
    rtm = _primera_lista(cruda.get("tecnomecanica"))

    consultado_en = _str_o_null(metadatos.get("consultado_en"))
    snapshot = {
        "soat_vigente": _bool_o_null(soat.get("vigente")),
        "soat_vence": _str_o_null(soat.get("vence")),
        "rtm_vigente": _bool_o_null(rtm.get("vigente")),
        "rtm_vence": _str_o_null(rtm.get("vence")),
        "clase": _str_o_null(caracteristicas.get("clase")),
        "servicio": _str_o_null(caracteristicas.get("tipoServicio")),
        "consultado_en": consultado_en,
    }
    # Cierre manual del dominio: solo las siete claves y tipos admitidos. No se
    # invoca jsonschema en producción; la validación formal vive en los tests.
    if set(snapshot) != set(CLAVES_RUNT_SNAPSHOT):
        snapshot = {clave: snapshot.get(clave) for clave in CLAVES_RUNT_SNAPSHOT}

    estado_registral = _espina(cruda.get("estado_registral")) or None

    return {
        "color": _str_o_null(caracteristicas.get("color")),
        "marca": _str_o_null(caracteristicas.get("marca")),
        "runt_snapshot": snapshot,
        "runt_fuente": RUNT_FUENTE_MOCK,
        "_etapa": {
            "estado_registral": estado_registral,
            "antiguedad_dias": _antiguedad_dias(consultado_en, _ahora_utc()),
            "resultado": caso or "ficha",
            "caso": caso,
            "l07_filtrado": l07,
        },
    }


def _medicion(
    *,
    estado: str,
    contexto: Mapping[str, Any],
    valor: float | None = None,
    valor_bool: bool | None = None,
    confianza: float | None = None,
    motivo_omision: str | None = None,
    explicacion: str,
    detalle: dict[str, Any],
) -> dict[str, Any]:
    return {
        "clave": SENAL_RUNT_FICHA,
        "familia": FAMILIA_RUNT_FICHA,
        "estado": estado,
        "motivo_omision": motivo_omision,
        "valor": valor,
        "valor_bool": valor_bool,
        "confianza": confianza,
        "modelo_clave": MODELO_RUNT_MOCK,
        "explicacion": explicacion,
        "detalle": {
            "origen_dato": str(contexto.get("origen_dato") or "simulado"),
            **detalle,
        },
    }


def productor_runt_mock(
    contextos: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Productor de la etapa ``runt``: mide la ficha simulada por evidencia.

    Cada contexto aporta ``placa``, ``semilla`` y ``caso``. La medición queda
    ``evaluada`` con ``origen_dato='simulado'`` y ``detalle.fuente='mock'``; una
    placa sin resultado es distinguible (``valor=None``) y un proveedor caído
    levanta ``RuntMockError`` para que la etapa cierre ``fallido``.
    """
    if not isinstance(contextos, dict):
        raise RuntMockError("contextos_invalidos")
    mediciones: dict[str, list[dict[str, Any]]] = {}
    evaluadas = 0
    for evidencia_id, contexto in contextos.items():
        contexto = contexto if isinstance(contexto, dict) else {}
        placa = normalizar_placa_simulada(contexto.get("placa"))
        semilla = _entero(contexto.get("semilla"))
        # El sentinel del modo auto es la AUSENCIA de `caso`: `CASO_DEFAULT`
        # ('coincidencia') es un valor explícito válido y se respeta literal.
        caso_explicito = contexto.get("caso")
        if placa is None:
            mediciones[evidencia_id] = [_medicion(
                estado="omitida", contexto=contexto, motivo_omision="dato_ausente",
                explicacion="etapa runt sin placa legible (dato_ausente)",
                detalle={
                    "estado_detector": "omitida", "causa": "dato_ausente",
                    "productor_id": PRODUCTOR_RUNT_MOCK,
                    "revision": RUNT_REVISION, "fuente": FUENTE_RUNT_MOCK,
                    "simulado": True,
                    "caso": str(caso_explicito or CASO_DEFAULT),
                    "caso_auto": False,
                },
            )]
            continue
        # Sin caso explícito, el caso sale del sorteo reproducible por placa+semilla.
        caso_auto = not caso_explicito
        caso = (seleccionar_caso_runt(placa, semilla) if caso_auto
                else str(caso_explicito))
        cruda = generar_respuesta_cruda(placa, semilla, caso)
        ficha = normalizar_ficha(cruda)
        sin_resultado = bool(cruda.get("sin_resultado"))
        resultado = "placa_sin_resultado" if sin_resultado else caso
        mediciones[evidencia_id] = [_medicion(
            estado="evaluada", contexto=contexto,
            valor=None if sin_resultado else 1.0,
            valor_bool=None,
            confianza=None if sin_resultado else 0.9,
            explicacion=(
                "consulta RUNT simulada sin resultado"
                if sin_resultado else "consulta RUNT simulada (mock)"
            ),
            detalle={
                "estado_detector": "evaluada",
                "causa": "placa_sin_resultado" if sin_resultado else "consulta_simulada",
                "productor_id": PRODUCTOR_RUNT_MOCK,
                "revision": RUNT_REVISION,
                "fuente": FUENTE_RUNT_MOCK,
                "simulado": True,
                "caso": caso,
                "caso_auto": caso_auto,
                "resultado": resultado,
            },
        )]
        evaluadas += 1
    return {
        "mediciones_por_evidencia": mediciones,
        "embeddings": [],
        "artefactos": [],
        "metricas": {
            "fuente": FUENTE_RUNT_MOCK,
            "simulado": True,
            "pool_auto": True,
            "evidencias_evaluadas": evaluadas,
            "revision_modelo": RUNT_REVISION,
        },
    }


def productor_runt_desactivado(
    contextos: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Stub fail-closed cuando la etapa queda desactivada por configuración."""
    return {
        "mediciones_por_evidencia": {
            evidencia_id: [{
                "clave": SENAL_RUNT_FICHA, "familia": FAMILIA_RUNT_FICHA,
                "estado": "omitida", "motivo_omision": "desactivada_por_configuracion",
                "valor": None, "valor_bool": None, "confianza": None,
                "modelo_clave": MODELO_RUNT_MOCK,
                "explicacion": "productor RUNT desactivado por configuración",
                "detalle": {
                    "estado_detector": "desactivada",
                    "causa": "desactivada_por_configuracion", "modo": "desactivado",
                    "revision_modelo": RUNT_REVISION,
                    "productor_id": PRODUCTOR_RUNT_MOCK,
                    "fuente": FUENTE_RUNT_MOCK,
                    "origen_dato": str(ctx.get("origen_dato") or "simulado"),
                },
            }]
            for evidencia_id, ctx in (contextos or {}).items()
        },
        "embeddings": [], "artefactos": [],
        "metricas": {"estado_detector": "desactivada", "fuente": FUENTE_RUNT_MOCK},
    }


def _entero(valor: Any) -> int:
    if isinstance(valor, bool):
        return 0
    try:
        return int(valor)
    except (TypeError, ValueError):
        return 0


__all__ = [
    "CASO_DEFAULT",
    "CASOS_RUNT",
    "CLAVES_ETAPA_RUNT",
    "CLAVES_RUNT_SNAPSHOT",
    "FAMILIA_RUNT_FICHA",
    "FUENTE_RUNT_MOCK",
    "MODELO_RUNT_MOCK",
    "POOL_AUTO_RUNT",
    "PRODUCTOR_RUNT_MOCK",
    "RUNT_REVISION",
    "RuntMockError",
    "SENAL_RUNT_FICHA",
    "generar_respuesta_cruda",
    "normalizar_ficha",
    "normalizar_placa_simulada",
    "productor_runt_desactivado",
    "productor_runt_mock",
    "seleccionar_caso_runt",
]
