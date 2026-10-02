"""Persistencia SQL idempotente del resultado PixelGuard.

Cada fase usa una conexión/transacción independiente.  El rol del proceso solo
recibe permisos sobre las tablas mediante RLS; este adaptador no cambia estados
de ``analisis`` y nunca usa el service role.
"""

from __future__ import annotations

import json
import logging
import re
from contextlib import contextmanager
from decimal import Decimal
from pathlib import Path
from typing import Any, Callable, Iterator
from uuid import UUID

from . import ORDEN_FASES, construir_plan, validar_previo_a_escribir
from .etapas import proyectar_etapas
from ..storage import a_fila_derivada
from ...errores import describir_error, mensaje_diag, sanear_texto, traducir_error_sql

log = logging.getLogger(__name__)


def _sqlstate(exc: BaseException) -> str:
    """SQLSTATE sin conservar texto crudo; misma resolución que ``errores.py``."""
    return str(
        getattr(exc, "sqlstate", None)
        or getattr(exc, "pgcode", None)
        or getattr(getattr(exc, "diag", None), "sqlstate", "")
        or ""
    )


def _diag(exc: BaseException, campo: str) -> Any:
    """Campo del diagnóstico psycopg (p. ej. ``table_name``) o ``None``."""
    return getattr(getattr(exc, "diag", None), campo, None)


def _valor(obj: Any, clave: str, default: Any = None) -> Any:
    if isinstance(obj, dict):
        return obj.get(clave, default)
    return getattr(obj, clave, default)


def _json(valor: Any) -> str:
    return json.dumps(valor if valor is not None else {}, separators=(",", ":"))


def _json_opcional(valor: Any) -> str | None:
    """Serializa a JSON o devuelve NULL cuando el campo no aplica."""
    return None if valor is None else _json(valor)


def _bbox_objetivo(valor: Any) -> list[float] | None:
    """Normaliza la bbox 0..1 del objeto objetivo; ``None`` si no es utilizable.

    Debe coincidir con la validez que exige NeuralMask: cuatro números en
    ``[0, 1]`` y ancho/alto positivos. Un valor dudoso se descarta para que el
    llamante quede en fail-closed (no se pasa la clave y todas las placas se
    ocultan). El booleano se rechaza porque en Python es subclase de ``int``.
    """
    if not isinstance(valor, (list, tuple)) or len(valor) != 4:
        return None
    normalizada: list[float] = []
    for item in valor:
        if isinstance(item, bool) or not isinstance(item, (int, float)):
            return None
        numero = float(item)
        if not (0.0 <= numero <= 1.0):
            return None
        normalizada.append(numero)
    if normalizada[2] <= 0.0 or normalizada[3] <= 0.0:
        return None
    return normalizada


#: Lado de la caja alrededor del tap; el MISMO valor que usa el front
#: (``cajaDesdePunto`` en ``vehiculo.logica.ts``). No se inventa un umbral nuevo.
LADO_CAJA_TAP = 0.3


def _es_numero(valor: Any) -> bool:
    """Número real (admite ``Decimal``: ``tap_x``/``tap_y`` son ``numeric``).

    El booleano se rechaza porque en Python es subclase de ``int`` y no es una
    coordenada válida.
    """
    return not isinstance(valor, bool) and isinstance(valor, (int, float, Decimal))


def caja_desde_punto(x: Any, y: Any, lado: float = LADO_CAJA_TAP) -> list[float] | None:
    """Caja cuadrada de ``lado`` centrada en el punto, recortada a la imagen.

    Espejo de ``cajaDesdePunto`` del front
    (``apps/web/src/app/funcionalidades/backoffice/expediente/vehiculo.logica.ts``):
    el ciudadano marca un punto 0..1 y el objetivo es una zona cuadrada a su
    alrededor. Devuelve ``None`` fail-closed si el punto no es numérico, cae
    fuera de ``[0, 1]`` o el lado no es un cuadrado positivo que quepa en la
    imagen; el llamante queda entonces sin ubicación objetivo y todas las placas
    se ocultan. La bbox resultante cumple la validez de NeuralMask
    (``_bbox_valida``): ``[x0, y0, lado, lado]`` con ``x0 + lado <= 1`` y
    ``y0 + lado <= 1``.
    """
    if not _es_numero(x) or not _es_numero(y):
        return None
    xf = float(x)
    yf = float(y)
    if not (0.0 <= xf <= 1.0 and 0.0 <= yf <= 1.0):
        return None
    if not _es_numero(lado):
        return None
    ladof = float(lado)
    if not (0.0 < ladof <= 1.0):
        return None
    mitad = ladof / 2.0
    x0 = min(max(0.0, xf - mitad), 1.0 - ladof)
    y0 = min(max(0.0, yf - mitad), 1.0 - ladof)
    return [x0, y0, ladof, ladof]


#: Formato admitido por la base (`vehiculos_placa_formato`, migración 08):
#: tres letras, dos dígitos y un último dígito o letra.
_PLACA_BASE_RE = re.compile(r"^[A-Z]{3}[0-9]{2}[0-9A-Z]$")


def normalizar_placa_base(texto: Any) -> str | None:
    """Normaliza una lectura al formato admitido por la base, o ``None``.

    Mayúsculas y sin espacios ni guiones; lo que no cumple exactamente el
    formato ``AAA00A`` se descarta sin corregir, completar ni inventar
    caracteres. Nunca lanza ni registra el valor.
    """
    if texto is None:
        return None
    candidato = re.sub(r"[\s\-]", "", str(texto).upper())
    return candidato if _PLACA_BASE_RE.match(candidato) else None


#: Clases vehiculares del enum `tipo_vehiculo` que una detección VLM puede
#: registrar como vehículo no objetivo.
_CLASES_VEHICULO_VLM: dict[str, str] = {
    "carro": "carro", "moto": "moto", "taxi": "taxi",
    "bus": "bus", "camion": "camion", "bicicleta": "bicicleta",
}

_CODIGO_VLM_RE = re.compile(r"^[A-H][.][0-9]{2}$")
_LITERAL_VLM_RE = re.compile(r"^[a-z]$")


def _propuesta_vlm_valida(propuesta: Any) -> bool:
    """Forma mínima de ``vlm_salida.v1`` antes de persistir una clasificación.

    Espeja el CHECK de la base y ``propuesta_valida`` (neuralmask): no sustituye
    la FK compuesta ni el esquema, solo evita escribir una propuesta claramente
    inválida. El ``razonamiento`` puede ser vacío: el contrato solo exige
    ``string`` ≤2000.
    """
    if not isinstance(propuesta, dict):
        return False
    codigo = propuesta.get("codigo")
    if codigo is not None and (
        not isinstance(codigo, str) or not _CODIGO_VLM_RE.match(codigo)
    ):
        return False
    literal = propuesta.get("literal")
    if literal is not None and (
        not isinstance(literal, str) or not _LITERAL_VLM_RE.match(literal)
    ):
        return False
    confianza = propuesta.get("confianza")
    if isinstance(confianza, bool) or not isinstance(confianza, (int, float, Decimal)):
        return False
    if not 0 <= float(confianza) <= 1:
        return False
    razonamiento = propuesta.get("razonamiento")
    if not isinstance(razonamiento, str) or len(razonamiento) > 2000:
        return False
    return True


#: Clave reservada con los metadatos del transporte VLM (``vlm_innti.CLAVE_METADATOS_TRANSPORTE``).
_CLAVE_METADATOS_VLM = "_traza"
#: Guardrails que el transporte puede afirmar; ``fuera_de_catalogo`` lo decide la base.
_GUARDRAILS_TRANSPORTE_VLM = ("texto_en_imagen", "inyeccion_sospechosa", "salida_truncada")
_TRAZA_VLM_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,200}$")


def _entero_no_negativo(valor: Any) -> int | None:
    if isinstance(valor, bool) or not isinstance(valor, int) or valor < 0:
        return None
    return valor


def _metadatos_vlm(metadatos: Any) -> tuple[str | None, int | None, int | None, dict[str, bool]]:
    """``(traza_id, tokens_entrada, tokens_salida, guardrails)`` saneados del transporte.

    Solo pasan una traza con forma segura, enteros no negativos y booleanos de
    las tres claves que el transporte afirma; lo demás se descarta sin eco.
    """
    if not isinstance(metadatos, dict):
        return None, None, None, {}
    traza = metadatos.get("traza_id")
    traza_id = traza if isinstance(traza, str) and _TRAZA_VLM_RE.fullmatch(traza) else None
    crudos = metadatos.get("guardrails")
    guardrails = {
        clave: crudos[clave]
        for clave in _GUARDRAILS_TRANSPORTE_VLM
        if isinstance(crudos, dict) and isinstance(crudos.get(clave), bool)
    }
    return (
        traza_id,
        _entero_no_negativo(metadatos.get("tokens_entrada")),
        _entero_no_negativo(metadatos.get("tokens_salida")),
        guardrails,
    )


_PROMPT_VERSION_VLM_RE = re.compile(r"^[a-z][a-z0-9_]*[.]v[0-9]{1,3}$")


def _prompt_version_vlm(metadatos: Any) -> str | None:
    """``prompt_version`` con forma de versión de prompt (``clasificacion.v1``), o ``None``."""
    valor = metadatos.get("prompt_version") if isinstance(metadatos, dict) else None
    return valor if isinstance(valor, str) and _PROMPT_VERSION_VLM_RE.fullmatch(valor) else None


def _normalizar_identificador(valor: Any) -> str | None:
    """Normaliza un identificador a ``str`` no vacío, o ``None``.

    La base entrega ``reporte_id``/``evidencia_id`` como ``uuid.UUID``; los
    registradores aceptan la forma equivalente normalizándola, de modo que la
    lectura nunca se pierde por la forma del identificador (#7152/#7155). Un
    ``None``, un booleano, un texto vacío o un valor no normalizable queda
    ``None``: el llamante responde ``reporte_invalido``/``evidencia_invalida``
    sin tocar la base. Nunca registra el valor.
    """
    if valor is None or isinstance(valor, bool):
        return None
    if isinstance(valor, str):
        return valor.strip() or None
    if isinstance(valor, UUID):
        return str(valor)
    try:
        texto = str(valor).strip()
    except Exception:  # noqa: BLE001 — un __str__ roto no tumba el registro
        return None
    return texto or None


def _filas_afectadas(cur: Any) -> int | None:
    """Filas afectadas por la última sentencia, o ``None`` sin confirmación.

    Fail-closed: un driver que no informa un ``rowcount`` entero no confirma la
    escritura, así que el llamante la trata como fallo observable en vez de
    declarar un «guardado» aparente (CA §escritura, #7155 hallazgo 6).
    """
    valor = getattr(cur, "rowcount", None)
    if isinstance(valor, bool) or not isinstance(valor, int):
        return None
    return valor


class _Invalido:
    """Centinela de validación: distingue «inválido» de un ``None`` legítimo."""


_INVALIDO = _Invalido()


def _texto_corto(valor: Any, *, maximo: int = 200) -> Any:
    """``str`` no vacío ≤``maximo``, ``None`` legítimo o el centinela inválido."""
    if valor is None:
        return None
    if isinstance(valor, str) and valor and len(valor) <= maximo:
        return valor
    return _INVALIDO


#: Tipos admitidos por clave de ``runt_snapshot.v1`` (additionalProperties=false).
def _runt_snapshot_valido(valor: Any) -> Any:
    """Valida la lista blanca de ``runt_snapshot.v1``; centinela si es inválida.

    No invoca jsonschema: cierra el dominio a mano (siete claves exactas y sus
    tipos ``bool|null``/``str|null``) para no tocar la base con una clave extra
    que el CHECK rechazaría. ``None`` es un valor legítimo (sin resultado).
    """
    from ..inferencia.runt_mock import CLAVES_RUNT_SNAPSHOT

    if valor is None:
        return None
    if not isinstance(valor, dict):
        return _INVALIDO
    if set(valor) - set(CLAVES_RUNT_SNAPSHOT):
        return _INVALIDO
    for clave in ("soat_vigente", "rtm_vigente"):
        if not isinstance(valor.get(clave), (bool, type(None))):
            return _INVALIDO
    for clave in ("soat_vence", "rtm_vence", "clase", "servicio", "consultado_en"):
        item = valor.get(clave)
        if not isinstance(item, (str, type(None))):
            return _INVALIDO
    return {clave: valor.get(clave) for clave in CLAVES_RUNT_SNAPSHOT}


#: Dominio cerrado de `comparacion_vehiculo.v1` (additionalProperties=false).
_COMPARACION_RESULTADOS = ("coincide", "discrepa", "indeterminado")
_COMPARACION_CLAVES = frozenset({"color", "marca", "clase", "fuente_ficha"})


def _texto_o_none(valor: Any) -> str | None:
    """``str`` no vacío tal cual, o ``None`` (sin el centinela de descarte)."""
    return valor if isinstance(valor, str) and valor else None


def _confianza_rango(valor: Any) -> Any:
    """Confianza 0..1 (admite ``Decimal``), ``None`` legítimo o centinela inválido."""
    if valor is None:
        return None
    if isinstance(valor, bool) or not isinstance(valor, (int, float, Decimal)):
        return _INVALIDO
    numero = float(valor)
    if not 0.0 <= numero <= 1.0:
        return _INVALIDO
    return numero


def _comparacion_atributo_valida(valor: Any) -> bool:
    """Forma de un atributo de `comparacion_vehiculo.v1` (color/marca/clase)."""
    if not isinstance(valor, dict):
        return False
    if set(valor) - {"observado", "registral", "resultado", "confianzas"}:
        return False
    if valor.get("resultado") not in _COMPARACION_RESULTADOS:
        return False
    for clave in ("observado", "registral"):
        item = valor.get(clave)
        if item is not None and (not isinstance(item, str) or len(item) > 200):
            return False
    conf = valor.get("confianzas")
    if conf is not None:
        if not isinstance(conf, dict) or set(conf) - {"observado", "registral"}:
            return False
        for clave in ("observado", "registral"):
            item = conf.get(clave)
            if item is not None and _confianza_rango(item) is _INVALIDO:
                return False
    return True


def _comparacion_valida(valor: Any) -> bool:
    """Cierra el dominio de `comparacion_vehiculo.v1` antes de escribir el CHECK.

    No invoca jsonschema: rechaza clave extra, resultado fuera de enum y
    confianzas fuera de rango para no tocar la base con un payload que el CHECK
    rechazaría. El front NUNCA recalcula: esta comparación es un dato del servidor.
    """
    if not isinstance(valor, dict):
        return False
    if set(valor) - _COMPARACION_CLAVES:
        return False
    if "color" not in valor or "marca" not in valor:
        return False
    if valor.get("fuente_ficha") != "mock":
        return False
    if not _comparacion_atributo_valida(valor.get("color")):
        return False
    if not _comparacion_atributo_valida(valor.get("marca")):
        return False
    clase = valor.get("clase")
    if clase is not None and not _comparacion_atributo_valida(clase):
        return False
    return True


class PostgresRepositorio:
    """Repositorio de las seis fases, con commit y rollback por fase.

    ``connect`` se inyecta para que los tests puedan usar una conexión falsa y
    para impedir conexiones durante import.  No se mantienen conexiones ni
    locks mientras el motor o Storage están trabajando.
    """

    def __init__(self, database_url: str, *, connect: Callable[..., Any] | None = None,
                 fijar_embedding_ca5: Callable[..., Any] | None = None,
                 persistir_contexto_geotemporal_reporte: Callable[..., Any] | None = None):
        self.database_url = database_url
        self._connect = connect
        self._fijar_embedding_ca5 = fijar_embedding_ca5
        self._persistir_contexto_geotemporal_reporte = persistir_contexto_geotemporal_reporte

    def _factory(self) -> Callable[..., Any]:
        if self._connect is not None:
            return self._connect
        # connect_timeout acotado: un host que no responde no bloquea la corrida.
        from ..postgres import conectar_psycopg

        return conectar_psycopg()

    def comprobar_disponibilidad(self) -> bool:
        try:
            with self._fase("readiness") as cur:
                self._ejecutar(cur, "select 1", ())
            return True
        except Exception as exc:  # noqa: BLE001
            log.warning("persistencia_sonda_fallida %s", describir_error(exc))
            return False

    def consultar_mapa_forense(self, evidencia_id: str, modelo_id: str) -> dict[str, str] | None:
        """Mapa forense vivo ya registrado para (original, modelo): su id y su sha256.

        `evidencias_mapa_forense_uq` admite uno por pareja; el reintento de una corrida
        lo reutiliza en vez de subir otro.
        """
        with self._fase("consultar_mapa_forense") as cur:
            self._ejecutar(cur, """
                select id, sha256_servidor
                  from public.evidencias
                 where tipo = 'mapa_forense'
                   and derivada_de = %s
                   and modelo_id = %s
                   and purgado_en is null
            """, (evidencia_id, modelo_id))
            row = cur.fetchone()
        return None if row is None else {"id": str(row[0]), "sha256": str(row[1])}

    def consultar_derivada(self, evidencia_id: str, modelo_id: str) -> str | None:
        """Return only a reconciled derivative id (row + Storage object)."""
        with self._fase("consultar_derivada") as cur:
            self._ejecutar(cur, "select public.neuralmask_derivada_valida(%s,%s)",
                           (evidencia_id, modelo_id))
            row = cur.fetchone()
        return None if row is None or row[0] is None else str(row[0])

    def ruta_derivada_por_id(self, derivada_id: Any) -> dict[str, str] | None:
        """Ubicación ``(bucket, ruta_storage)`` de una derivada redactada viva.

        Accesor acotado para la lectura OCR de las corridas que reutilizan la
        derivada ya publicada (devolución de un expediente): dado el id
        reconciliado por ``consultar_derivada`` devuelve la ubicación de la fila
        ``public.evidencias`` viva y de tipo ``redactada``. Ausente, purgada,
        con id inválido o sin ubicación → ``None`` sin lanzar; el llamante queda
        en fail-closed (sin intento de lectura). Nunca registra bytes ni la ruta.
        """
        if not isinstance(derivada_id, str) or not derivada_id.strip():
            return None
        try:
            UUID(derivada_id)
        except (TypeError, ValueError):
            return None
        with self._fase("ruta_derivada_por_id") as cur:
            self._ejecutar(cur, """
                select bucket, ruta_storage
                  from public.evidencias
                 where id = %s
                   and tipo = 'redactada'
                   and purgado_en is null
            """, (derivada_id,))
            fila = cur.fetchone()
        if fila is None or fila[0] is None or fila[1] is None:
            return None
        return {"bucket": str(fila[0]), "ruta_storage": str(fila[1])}

    def objetivo_redaccion(
        self, reporte_id: str | None, evidencia_ids: list[str],
    ) -> dict[str, Any]:
        """Mapa ``placa_objetivo_por_evidencia`` del vehículo objetivo del reporte.

        Prefiere la fila objetivo de ``vehiculos_reporte`` (bbox ya persistida por
        la etapa de detección en producción); si no existe o su bbox no es
        utilizable, usa ``reportes.metadatos_captura -> 'objetivo' -> 'bbox'``
        (la caja que eligió el dispositivo en el navegador); si tampoco hay caja
        de dispositivo, deriva una zona cuadrada de lado ``LADO_CAJA_TAP``
        alrededor del punto ``reportes.tap_x/tap_y`` (el tap del ciudadano). En
        las tres fuentes la evidencia es la principal de la corrida
        (``es_principal``; si no, ``orden`` mínimo). La forma de retorno es
        ``{"placa_objetivo_por_evidencia": {ev_id: bbox}}``.

        Una bbox/tap ausente, fuera de ``[0, 1]`` o degenerado no produce entrada:
        el llamante queda en fail-closed (todas las placas ocultas) y el puerto
        nunca lanza por un tap malo. El log señala la fuente resuelta
        (``objetivo|metadatos|tap|ninguna``) sin PII: nunca se persisten bytes,
        la bbox ni las coordenadas del tap.
        """
        vacio = {"placa_objetivo_por_evidencia": {}}
        if not reporte_id:
            log.info("objetivo_redaccion_resuelto fuente=ninguna")
            return vacio
        evidencia_id: str | None = None
        bbox: list[float] | None = None
        fuente = "ninguna"
        with self._fase("objetivo_redaccion") as cur:
            self._ejecutar(cur, """
                select evidencia_id::text, bbox
                  from public.vehiculos_reporte
                 where reporte_id = %s and es_objetivo
                 limit 1
            """, (reporte_id,))
            fila = cur.fetchone()
            if fila is not None:
                # Fila objetivo autoritativa: si su bbox no es utilizable se
                # conserva el fail-closed histórico (no se cae al siguiente nivel).
                evidencia_id, bbox = fila[0], _bbox_objetivo(fila[1])
                if evidencia_id is not None and bbox is not None:
                    fuente = "objetivo"
            else:
                self._ejecutar(cur, """
                    select e.id::text,
                           r.metadatos_captura -> 'objetivo' -> 'bbox'
                      from public.reportes r
                      join public.evidencias e on e.id = any(%s::uuid[])
                     where r.id = %s
                     order by e.es_principal desc, e.orden asc
                     limit 1
                """, (list(evidencia_ids or []), reporte_id))
                fila = cur.fetchone()
                if fila is not None:
                    evidencia_id, bbox = fila[0], _bbox_objetivo(fila[1])
                    if evidencia_id is not None and bbox is not None:
                        fuente = "metadatos"
                    elif evidencia_id is not None:
                        # Tercer nivel: zona alrededor del tap del ciudadano sobre
                        # la misma evidencia principal.
                        self._ejecutar(cur, """
                            select e.id::text, r.tap_x, r.tap_y
                              from public.reportes r
                              join public.evidencias e on e.id = any(%s::uuid[])
                             where r.id = %s
                             order by e.es_principal desc, e.orden asc
                             limit 1
                        """, (list(evidencia_ids or []), reporte_id))
                        fila_tap = cur.fetchone()
                        caja = None if fila_tap is None else caja_desde_punto(fila_tap[1], fila_tap[2])
                        if fila_tap is not None and fila_tap[0] is not None and caja is not None:
                            evidencia_id, bbox, fuente = fila_tap[0], caja, "tap"
        log.info("objetivo_redaccion_resuelto fuente=%s", fuente)
        if fuente == "ninguna" or evidencia_id is None or bbox is None:
            return vacio
        return {"placa_objetivo_por_evidencia": {str(evidencia_id): bbox}}

    def leer_objetivo_vehiculo(self, reporte_id: Any) -> dict[str, Any] | None:
        """Ficha registral y comparación del vehículo objetivo, o ``None``.

        Lee la fila objetivo de ``vehiculos_reporte``: ``color``/``marca``
        registrales, ``runt_snapshot -> clase`` y la ``comparacion_vehiculo`` ya
        persistida. Sin fila devuelve ``None`` (el comparador queda sin ficha y no
        inventa valores). Nunca registra los valores leídos.
        """
        reporte_id = _normalizar_identificador(reporte_id)
        if reporte_id is None:
            return None
        with self._fase("leer_objetivo_vehiculo") as cur:
            self._ejecutar(cur, """
                select color, marca, runt_snapshot -> 'clase', comparacion_vehiculo
                  from public.vehiculos_reporte
                 where reporte_id = %s and es_objetivo
                 limit 1
            """, (reporte_id,))
            fila = cur.fetchone()
        if fila is None:
            return None
        comparacion = fila[3] if isinstance(fila[3], (dict, type(None))) else None
        return {
            "color": _texto_o_none(fila[0]),
            "marca": _texto_o_none(fila[1]),
            "clase": _texto_o_none(fila[2]),
            "comparacion_vehiculo": comparacion,
        }

    def registrar_lectura_placa(
        self,
        reporte_id: Any,
        evidencia_id: Any,
        bbox_objetivo: Any,
        texto: Any,
        confianza: Any,
        modelo_clave: str = "ocr-plate-recognizer",
    ) -> dict[str, Any]:
        """Registra la lectura OCR en la ficha del vehículo objetivo (upsert).

        Valida en Python ANTES de escribir: un texto fuera de formato, una
        confianza o una bbox inválidas se descartan sin tocar la base
        (fail-closed, sin corregir ni inventar caracteres). Sin el alta del
        modelo la lectura no se registra. La fila objetivo del reporte se crea
        si no existe y se actualiza si existe (nunca un INSERT ciego que rompa
        ``vehiculos_objetivo_uq``). Toda lectura utilizable se persiste con
        ``intento_estado='obtenida'``: ningún descarte ni fallo posterior puede
        presentarla como «sin lectura». El retorno y el log jamás contienen la
        placa, la confianza ni la bbox.
        """
        reporte_id = _normalizar_identificador(reporte_id)
        if reporte_id is None:
            return {"estado": "descartada", "motivo": "reporte_invalido"}
        evidencia_id = _normalizar_identificador(evidencia_id)
        if evidencia_id is None:
            return {"estado": "descartada", "motivo": "evidencia_invalida"}
        if isinstance(confianza, bool) or not isinstance(confianza, (int, float, Decimal)):
            return {"estado": "descartada", "motivo": "confianza_invalida"}
        confianza_num = float(confianza)
        if not 0 < confianza_num <= 1:
            return {"estado": "descartada", "motivo": "confianza_invalida"}
        placa = normalizar_placa_base(texto)
        if placa is None:
            return {"estado": "descartada", "motivo": "formato_no_admitido"}
        bbox = _bbox_objetivo(bbox_objetivo)
        if bbox is None:
            return {"estado": "descartada", "motivo": "bbox_invalida"}
        estado = "no_registrada"
        motivo: str | None = "modelo_sin_alta"
        with self._fase("registrar_lectura_placa") as cur:
            self._ejecutar(
                cur,
                "select id::text from public.modelos_ia where clave = %s and activo",
                (modelo_clave,),
            )
            fila_modelo = cur.fetchone()
            if fila_modelo is not None and fila_modelo[0] is not None:
                modelo_ocr_id = str(fila_modelo[0])
                self._ejecutar(
                    cur,
                    "select id::text from public.vehiculos_reporte "
                    "where reporte_id = %s and es_objetivo limit 1",
                    (reporte_id,),
                )
                fila_objetivo = cur.fetchone()
                if fila_objetivo is None or fila_objetivo[0] is None:
                    self._ejecutar(cur, """
                        insert into public.vehiculos_reporte
                          (reporte_id, evidencia_id, es_objetivo, bbox, placa,
                           placa_confianza, modelo_ocr_id, intento_estado,
                           consulta_fallida)
                        values (%s, %s, true, %s::jsonb, %s, %s, %s, 'obtenida', false)
                    """, (reporte_id, evidencia_id, _json(bbox), placa,
                          confianza_num, modelo_ocr_id))
                    estado, motivo = "registrada", None
                else:
                    self._ejecutar(cur, """
                        update public.vehiculos_reporte
                           set evidencia_id = %s, bbox = %s::jsonb, placa = %s,
                               placa_confianza = %s, modelo_ocr_id = %s,
                               intento_estado = 'obtenida', consulta_fallida = false
                         where id = %s
                    """, (evidencia_id, _json(bbox), placa, confianza_num,
                          modelo_ocr_id, str(fila_objetivo[0])))
                    estado, motivo = "actualizada", None
                # Confirmación por filas: solo una escritura que afecta al menos
                # una fila declara éxito. 0 filas o un driver sin `rowcount` es
                # fallo observable, nunca un «guardado» aparente (#7155 hallazgo 6).
                if not _filas_afectadas(cur):
                    estado, motivo = "fallida", "escritura_sin_filas"
                    log.warning("lectura_placa_no_confirmada estado=%s", estado)
        log.info("lectura_placa_registrada estado=%s", estado)
        if motivo is not None:
            return {"estado": estado, "motivo": motivo}
        return {"estado": estado}

    def registrar_ficha_runt(
        self,
        reporte_id: Any,
        color: Any,
        marca: Any,
        runt_snapshot: Any,
        runt_fuente: Any = "mock",
    ) -> dict[str, Any]:
        """Registra la ficha RUNT minimizada en la fila objetivo (UPDATE-only).

        Valida en Python ANTES de escribir: color/marca ≤200, ``runt_fuente`` en
        ``{mock, None}`` y ``runt_snapshot`` con SOLO las siete claves de
        ``runt_snapshot.v1`` y sus tipos. Un valor inválido se descarta sin tocar
        la base. RUNT NO crea fila: la fila objetivo la materializan detección/OCR;
        sin fila se informa ``sin_fila`` (jamás un INSERT ciego que rompa
        ``vehiculos_objetivo_uq``). La escritura se confirma por ``rowcount``: 0
        filas es fallo observable. El log y el retorno jamás contienen la ficha.
        """
        reporte_id = _normalizar_identificador(reporte_id)
        if reporte_id is None:
            return {"estado": "descartada", "motivo": "reporte_invalido"}
        color = _texto_corto(color)
        if color is _INVALIDO:
            return {"estado": "descartada", "motivo": "color_invalido"}
        marca = _texto_corto(marca)
        if marca is _INVALIDO:
            return {"estado": "descartada", "motivo": "marca_invalida"}
        if runt_fuente not in (None, "mock"):
            return {"estado": "descartada", "motivo": "fuente_invalida"}
        snapshot = _runt_snapshot_valido(runt_snapshot)
        if snapshot is _INVALIDO:
            return {"estado": "descartada", "motivo": "snapshot_invalido"}
        if (snapshot is None) != (runt_fuente is None):
            return {"estado": "descartada", "motivo": "ficha_incoherente"}
        estado = "sin_fila"
        with self._fase("registrar_ficha_runt") as cur:
            self._ejecutar(
                cur,
                "select id::text from public.vehiculos_reporte "
                "where reporte_id = %s and es_objetivo limit 1",
                (reporte_id,),
            )
            fila = cur.fetchone()
            if fila is not None and fila[0] is not None:
                self._ejecutar(cur, """
                    update public.vehiculos_reporte
                       set color = %s, marca = %s, runt_snapshot = %s::jsonb,
                           runt_fuente = %s
                     where id = %s
                """, (color, marca, _json_opcional(snapshot), runt_fuente, str(fila[0])))
                if not _filas_afectadas(cur):
                    estado = "fallida"
                    log.warning("ficha_runt_no_confirmada estado=%s", estado)
                else:
                    estado = "actualizada"
        log.info("ficha_runt_registrada estado=%s", estado)
        if estado == "fallida":
            return {"estado": estado, "motivo": "escritura_sin_filas"}
        return {"estado": estado}

    def registrar_comparador_vehiculo(
        self,
        reporte_id: Any,
        color_obs: Any,
        marca_obs: Any,
        clase_obs: Any,
        color_obs_conf: Any,
        marca_obs_conf: Any,
        clase_obs_conf: Any,
        comparacion_vehiculo: Any,
    ) -> dict[str, Any]:
        """Registra la observación visual y la comparación en la fila objetivo.

        Valida en Python ANTES de escribir: textos ≤200, confianzas 0..1 y
        ``comparacion_vehiculo`` conforme a ``comparacion_vehiculo.v1``
        (additionalProperties=false, resultado en enum). Un valor inválido se
        descarta sin tocar la base. UPDATE-only sobre la fila objetivo
        (``vehiculos_objetivo_uq``); el comparador NO crea fila (la crean
        detección/OCR con bbox): sin fila se informa ``sin_fila``. La escritura se
        confirma por ``rowcount``: 0 filas es fallo observable. Nunca registra
        color/marca/clase ni la comparación en el log.
        """
        reporte_id = _normalizar_identificador(reporte_id)
        if reporte_id is None:
            return {"estado": "descartada", "motivo": "reporte_invalido"}
        color = _texto_corto(color_obs)
        if color is _INVALIDO:
            return {"estado": "descartada", "motivo": "color_obs_invalido"}
        marca = _texto_corto(marca_obs)
        if marca is _INVALIDO:
            return {"estado": "descartada", "motivo": "marca_obs_invalida"}
        clase = _texto_corto(clase_obs)
        if clase is _INVALIDO:
            return {"estado": "descartada", "motivo": "clase_obs_invalida"}
        confianzas = []
        for nombre, valor in (
            ("color_obs_conf", color_obs_conf),
            ("marca_obs_conf", marca_obs_conf),
            ("clase_obs_conf", clase_obs_conf),
        ):
            confianza = _confianza_rango(valor)
            if confianza is _INVALIDO:
                return {"estado": "descartada", "motivo": f"{nombre}_invalida"}
            confianzas.append(confianza)
        if not _comparacion_valida(comparacion_vehiculo):
            return {"estado": "descartada", "motivo": "comparacion_invalida"}
        estado = "sin_fila"
        with self._fase("registrar_comparador_vehiculo") as cur:
            self._ejecutar(
                cur,
                "select id::text from public.vehiculos_reporte "
                "where reporte_id = %s and es_objetivo limit 1",
                (reporte_id,),
            )
            fila = cur.fetchone()
            if fila is not None and fila[0] is not None:
                self._ejecutar(cur, """
                    update public.vehiculos_reporte
                       set color_obs = %s, marca_obs = %s, clase_obs = %s,
                           color_obs_conf = %s, marca_obs_conf = %s, clase_obs_conf = %s,
                           comparacion_vehiculo = %s::jsonb
                     where id = %s
                """, (color, marca, clase, confianzas[0], confianzas[1], confianzas[2],
                      _json(comparacion_vehiculo), str(fila[0])))
                if not _filas_afectadas(cur):
                    estado = "fallida"
                    log.warning("comparador_vehiculo_no_confirmado estado=%s", estado)
                else:
                    estado = "actualizada"
        log.info("comparador_vehiculo_registrado estado=%s", estado)
        if estado == "fallida":
            return {"estado": estado, "motivo": "escritura_sin_filas"}
        return {"estado": estado}

    def registrar_intento_placa(
        self,
        reporte_id: Any,
        evidencia_id: Any,
        estado: Any,
        bbox_objetivo: Any = None,
    ) -> dict[str, Any]:
        """Registra el resultado del intento de lectura cuando NO hay lectura utilizable.

        ``estado`` admite ``no_intentada`` / ``en_curso`` / ``sin_resultado``. Solo
        se escribe sobre la fila objetivo cuando su ``placa`` es NULL: una lectura
        utilizable nunca se degrada a «sin lectura» (CA §3.5). Si la fila no existe
        se crea únicamente cuando la bbox objetivo es utilizable; si no, no hay
        dónde registrar y se informa ``sin_fila`` sin romper la corrida.
        """
        reporte_id = _normalizar_identificador(reporte_id)
        if reporte_id is None:
            return {"estado": "descartada", "motivo": "reporte_invalido"}
        evidencia_id = _normalizar_identificador(evidencia_id)
        if evidencia_id is None:
            return {"estado": "descartada", "motivo": "evidencia_invalida"}
        if estado not in ("no_intentada", "en_curso", "sin_resultado"):
            return {"estado": "descartada", "motivo": "estado_invalido"}
        with self._fase("registrar_intento_placa") as cur:
            self._ejecutar(
                cur,
                "select id::text, placa from public.vehiculos_reporte "
                "where reporte_id = %s and es_objetivo limit 1",
                (reporte_id,),
            )
            fila = cur.fetchone()
            if fila is not None and fila[0] is not None:
                if fila[1] is not None:
                    # Hay lectura utilizable: el intento no la pisa (CA §3.5).
                    return {"estado": "conservada", "intento": estado}
                self._ejecutar(
                    cur,
                    "update public.vehiculos_reporte set intento_estado = %s "
                    "where id = %s and placa is null",
                    (estado, str(fila[0])),
                )
                return {"estado": "actualizado", "intento": estado}
            bbox = _bbox_objetivo(bbox_objetivo)
            if bbox is None:
                return {"estado": "sin_fila", "motivo": "bbox_no_utilizable"}
            self._ejecutar(cur, """
                insert into public.vehiculos_reporte
                  (reporte_id, evidencia_id, es_objetivo, bbox, intento_estado)
                values (%s, %s, true, %s::jsonb, %s)
            """, (reporte_id, evidencia_id, _json(bbox), estado))
            return {"estado": "registrado", "intento": estado}

    def parametros_modelo(self, modelo_id: Any) -> dict[str, Any] | None:
        """``modelos_ia.parametros`` de una fila activa, o ``None`` si no existe.

        Es la fuente del plazo y los intentos del VLM de capacidades: la fila que
        el perfil declara, no una constante del código. El ``jsonb`` llega como
        ``dict`` (psycopg) o como texto JSON; cualquier otra forma es ``None``.
        """
        modelo = _normalizar_identificador(modelo_id)
        if modelo is None:
            return None
        with self._fase("parametros_modelo") as cur:
            self._ejecutar(
                cur,
                "select parametros from public.modelos_ia where id = %s::uuid and activo",
                (modelo,),
            )
            fila = cur.fetchone()
        valor = fila[0] if fila is not None else None
        if isinstance(valor, (str, bytes, bytearray)):
            try:
                valor = json.loads(valor)
            except ValueError:
                return None
        return dict(valor) if isinstance(valor, dict) else None

    def registrar_clasificacion_vlm(
        self,
        reporte_id: Any,
        analisis_id: Any,
        evidencia_id: Any,
        propuesta: Any,
        modelo_id: Any,
        prompt_version: str | None = None,
        *,
        finish_reason: str | None = None,
    ) -> dict[str, Any]:
        """Persiste una clasificación de fuente ``vlm`` (propuesta de la Res. 3027).

        Valida la forma mínima en Python antes de escribir: una propuesta
        inválida se descarta sin tocar la base. El código/literal los valida la
        base por FK compuesta y el esquema vlm por CHECK; un rechazo de la base
        hace rollback de la fase y se reporta como descartada (la corrida sigue).
        Nunca se captura la FK como éxito ni se registra el literal.

        Los metadatos del transporte (clave reservada ``_traza``: ``traza_id``,
        ``prompt_version``, tokens y guardrails) se separan de la salida del modelo:
        ``respuesta_cruda`` es solo ``vlm_salida.v1`` y los metadatos van a sus
        columnas. Guardrails (``clasificaciones.guardrails``): inyección sospechada y
        texto en la escena según el razonamiento, salida truncada según
        ``finish_reason``, unidos a los que afirmó el transporte; y fuera de catálogo
        según el catálogo de la base, consultado en la misma transacción: un código o
        par inexistente se registra sin código (la señal queda para el validador y
        para ``v_metricas_guardrails``) y uno retirado (``vigente = false``) se
        registra con su código y la marca. La verificación del texto (``verificado``)
        es otra deuda, visible en el backoffice, y no convierte un código vigente en
        ajeno. El razonamiento se sanea (sin placas, documentos, correos ni secretos)
        antes de escribir, también dentro de ``respuesta_cruda``.

        ``prompt_version`` sale del transporte (``_traza``), que lo fija junto al texto
        canónico del prompt; sin él, el llamador lo pasa, y como último recurso se usa
        la constante del adaptador que versiona ese mismo texto (nunca un literal aquí).
        """
        reporte_id = _normalizar_identificador(reporte_id)
        if reporte_id is None:
            return {"estado": "descartada", "motivo": "reporte_invalido"}
        analisis = _normalizar_identificador(analisis_id)
        if analisis is None:
            return {"estado": "descartada", "motivo": "analisis_invalido"}
        evidencia_id = _normalizar_identificador(evidencia_id)
        if evidencia_id is None:
            return {"estado": "descartada", "motivo": "evidencia_invalida"}
        modelo = _normalizar_identificador(modelo_id)
        if modelo is None:
            return {"estado": "descartada", "motivo": "modelo_invalido"}
        metadatos: Any = None
        if isinstance(propuesta, dict):
            metadatos = propuesta.get(_CLAVE_METADATOS_VLM)
            propuesta = {k: v for k, v in propuesta.items() if k != _CLAVE_METADATOS_VLM}
        if not _propuesta_vlm_valida(propuesta):
            return {"estado": "descartada", "motivo": "propuesta_invalida"}
        from ..inferencia.vlm_innti import PROMPT_VERSION_CLASIFICACION, guardrails_clasificacion

        traza_id, tokens_entrada, tokens_salida, guardrails_transporte = _metadatos_vlm(metadatos)
        guardrails = guardrails_clasificacion(propuesta, finish_reason=finish_reason)
        for clave, valor in guardrails_transporte.items():
            guardrails[clave] = guardrails[clave] or valor
        prompt_version = (
            _prompt_version_vlm(metadatos) or _prompt_version_vlm({"prompt_version": prompt_version})
            or PROMPT_VERSION_CLASIFICACION
        )
        codigo = propuesta.get("codigo")
        literal = propuesta.get("literal")
        confianza = float(propuesta["confianza"])
        razonamiento = sanear_texto(propuesta["razonamiento"], 2000)
        cruda = dict(propuesta, razonamiento=razonamiento)
        if isinstance(cruda.get("texto_en_imagen"), str):
            cruda["texto_en_imagen"] = sanear_texto(cruda["texto_en_imagen"], 500)
        evidencia_visual = propuesta.get("evidencia_visual")
        try:
            with self._fase("registrar_clasificacion_vlm") as cur:
                if codigo is not None:
                    self._ejecutar(cur, """
                        select exists (select 1 from public.infracciones where codigo = %s)
                           and (%s::text is null or exists (
                                 select 1 from public.infraccion_literales
                                  where codigo_infraccion = %s and literal = %s))
                           as en_catalogo,
                               exists (select 1 from public.infracciones
                                        where codigo = %s and vigente)
                           and (%s::text is null or exists (
                                 select 1 from public.infraccion_literales
                                  where codigo_infraccion = %s and literal = %s and vigente))
                           as vigente
                    """, (codigo, literal, codigo, literal, codigo, literal, codigo, literal))
                    fila = _fila_cursor(cur)
                    if fila is not None and fila.get("en_catalogo") is False:
                        # Inexistente: la FK lo rechazaría; se registra sin código y marcado.
                        guardrails["fuera_de_catalogo"] = True
                        codigo = literal = None
                    elif fila is not None and fila.get("vigente") is False:
                        # Retirado del catálogo: conserva su código (FK válida) y la marca.
                        guardrails["fuera_de_catalogo"] = True
                self._ejecutar(cur, """
                    insert into public.clasificaciones
                      (analisis_id, reporte_id, fuente, codigo_infraccion, literal,
                       confianza, razonamiento, evidencia_visual, respuesta_cruda,
                       esquema_valido, modelo_id, prompt_version, traza_id,
                       tokens_entrada, tokens_salida, guardrails)
                    values (%s, %s, 'vlm', %s, %s, %s, %s, %s::jsonb, %s::jsonb,
                            true, %s, %s, %s, %s, %s, %s::jsonb)
                """, (
                    analisis, reporte_id, codigo, literal, confianza, razonamiento,
                    _json(evidencia_visual if isinstance(evidencia_visual, list) else []),
                    _json(cruda), modelo, prompt_version, traza_id,
                    tokens_entrada, tokens_salida, _json(guardrails),
                ))
        except Exception as exc:  # noqa: BLE001 — rechazo de la base = descartada
            log.warning(
                "clasificacion_vlm_no_persistida clase=%s", type(exc).__name__,
            )
            return {"estado": "descartada", "motivo": "persistencia_rechazada"}
        return {"estado": "registrada"}

    def registrar_detecciones_vlm(
        self,
        reporte_id: Any,
        evidencia_id: Any,
        detecciones: Any,
        modelo_clave: str | None = None,
    ) -> dict[str, Any]:
        """Registra detecciones VLM como vehículos no objetivo (``es_objetivo=false``).

        Solo las clases vehiculares del enum se insertan; clases no vehiculares
        (p. ej. ``persona``) o bboxes no utilizables se omiten con un conteo, sin
        exponer la clase cruda. ``qtpillo_worker`` no tiene DELETE sobre
        ``vehiculos_reporte``: la idempotencia ante reintento es «la primera
        escritura gana», en una sola sentencia cuyo ``not exists`` se evalúa con la
        instantánea previa al INSERT (entran todas las filas la primera vez y
        ninguna si (reporte, evidencia) ya tiene no-objetivo). JAMÁS toca
        ``es_objetivo=true`` (propiedad del camino de lectura de placa).
        """
        del modelo_clave  # la trazabilidad viaja en la etapa `deteccion`
        reporte_id = _normalizar_identificador(reporte_id)
        if reporte_id is None:
            return {"estado": "descartada", "motivo": "reporte_invalido"}
        evidencia_id = _normalizar_identificador(evidencia_id)
        if evidencia_id is None:
            return {"estado": "descartada", "motivo": "evidencia_invalida"}
        if not isinstance(detecciones, list):
            return {"estado": "descartada", "motivo": "detecciones_invalidas"}
        filas: list[tuple[str, list[float]]] = []
        omitidas = 0
        for deteccion in detecciones:
            if not isinstance(deteccion, dict):
                omitidas += 1
                continue
            clase = deteccion.get("clase")
            tipo = (
                _CLASES_VEHICULO_VLM.get(str(clase).lower())
                if isinstance(clase, str) else None
            )
            if tipo is None:
                omitidas += 1
                continue
            bbox = _bbox_objetivo(deteccion.get("bbox"))
            if bbox is None:
                omitidas += 1
                continue
            filas.append((tipo, bbox))
        if omitidas:
            log.info("detecciones_vlm_omitidas n=%d", omitidas)
        if not filas:
            return {"estado": "registradas", "n": 0}
        lote = [{"tipo": tipo, "bbox": bbox} for tipo, bbox in filas]
        try:
            with self._fase("registrar_detecciones_vlm") as cur:
                self._ejecutar(cur, """
                    insert into public.vehiculos_reporte
                      (reporte_id, evidencia_id, es_objetivo, bbox, tipo_vehiculo)
                    select %s::uuid, %s::uuid, false, d.bbox, d.tipo::public.tipo_vehiculo
                      from jsonb_to_recordset(%s::jsonb) as d(tipo text, bbox jsonb)
                     where not exists (
                       select 1 from public.vehiculos_reporte v
                        where v.reporte_id = %s::uuid and v.evidencia_id = %s::uuid
                          and v.es_objetivo = false)
                """, (reporte_id, evidencia_id, _json(lote), reporte_id, evidencia_id))
                insertadas = getattr(cur, "rowcount", -1)
        except Exception as exc:  # noqa: BLE001 — rechazo de la base = descartada
            log.warning(
                "detecciones_vlm_no_persistidas clase=%s", type(exc).__name__,
            )
            return {"estado": "descartada", "motivo": "persistencia_rechazada"}
        if insertadas == 0:
            return {"estado": "registradas", "n": 0, "previas_conservadas": True}
        return {"estado": "registradas", "n": len(filas)}

    def preparar_benchmark_recaptura(self, version: str, particion: str = "test") -> list[dict[str, Any]]:
        """Obtiene solo metadatos autorizados; los bytes los resuelve Storage en memoria."""
        if not version or particion != "test":
            raise ValueError("benchmark requiere version y particion test explícitas")
        with self._fase("benchmark_preparar") as cur:
            self._ejecutar(cur, "select * from public.preparar_benchmark_recaptura(%s,%s)", (version, particion))
            columnas = [item.name for item in getattr(cur, "description", ())]
            filas = cur.fetchall() or []
        return [dict(zip(columnas, fila)) for fila in filas]

    def preparar_benchmark_ia_generada(self, version: str, particion: str = "test") -> list[dict[str, Any]]:
        """Metadatos autorizados del corpus IA; los bytes los resuelve Storage."""
        if not version or particion != "test":
            raise ValueError("benchmark IA requiere version y particion test explícitas")
        with self._fase("benchmark_preparar_ia") as cur:
            self._ejecutar(cur, "select * from public.preparar_benchmark_ia_generada(%s,%s)", (version, particion))
            columnas = [item.name for item in getattr(cur, "description", ())]
            filas = cur.fetchall() or []
        return [dict(zip(columnas, fila)) for fila in filas]

    def preparar_benchmark_splicing(self, version: str, particion: str = "test") -> list[dict[str, Any]]:
        """Metadatos autorizados del corpus de splicing con su anotación; bytes vía Storage."""
        if not version or particion != "test":
            raise ValueError("benchmark splicing requiere version y particion test explícitas")
        with self._fase("benchmark_preparar_splicing") as cur:
            self._ejecutar(cur, "select * from public.preparar_benchmark_splicing(%s,%s)", (version, particion))
            columnas = [item.name for item in getattr(cur, "description", ())]
            filas = cur.fetchall() or []
        return [dict(zip(columnas, fila)) for fila in filas]

    # --- Gobierno del corpus (dataset_muestras / dataset_distribucion) --------
    # El worker inserta muestras con la policy `dataset_muestras_insert_worker`
    # y materializa la distribución; nunca usa service_role contra tablas.

    def insertar_muestra_dataset(self, fila: dict[str, Any]) -> str | None:
        """INSERT idempotente de una muestra; devuelve el id de la fila existente.

        `etiqueta_fraude` es columna generada: no se incluye. El resto de
        claves del dict de incorporación que no son columnas (tamaño, mime,
        etc.) tampoco se envían. El conflicto es por `(dataset_version, sha256)`:
        la misma versión no admite el mismo contenido dos veces, pero el mismo
        contenido puede estar en otra versión. En la reincorporación la anotación
        nunca se pierde: el UPDATE conserva la vigente si la nueva viene vacía
        (`coalesce(excluded, existente)`), de modo que ninguna muestra puede
        pasar de anotada a no anotada por el solo hecho de registrarse.
        """
        with self._fase("dataset_muestra") as cur:
            self._ejecutar(cur, """
                insert into public.dataset_muestras
                  (nombre_archivo, categoria, etiqueta_plagio, generador,
                   codigo_esperado, literal_esperado, placa_esperada, licencia,
                   fuente, origen_captura, dataset_version, split, sha256,
                   ruta_storage, notas, etiquetas_recaptura, etiquetas_ia_generada,
                   etiquetas_splicing)
                values (%s,%s::public.categoria_muestra,%s,%s,%s,%s,%s,%s,%s,
                        %s::public.origen_captura,%s,%s,%s,%s,%s,%s::jsonb,%s::jsonb,%s::jsonb)
                on conflict (dataset_version, sha256) do update set
                  etiquetas_splicing = coalesce(excluded.etiquetas_splicing, public.dataset_muestras.etiquetas_splicing)
                returning id
            """, (
                fila["nombre_archivo"], fila["categoria"],
                bool(fila.get("etiqueta_plagio", False)), fila.get("generador"),
                fila.get("codigo_esperado"), fila.get("literal_esperado"),
                fila.get("placa_esperada"), fila["licencia"], fila.get("fuente"),
                fila.get("origen_captura", "desconocido"), fila["dataset_version"],
                fila["split"], fila["sha256"], fila.get("ruta_storage"),
                fila.get("notas"),
                _json_opcional(fila.get("etiquetas_recaptura")),
                _json_opcional(fila.get("etiquetas_ia_generada")),
                _json_opcional(fila.get("etiquetas_splicing")),
            ))
            row = cur.fetchone()
            if row is None or row[0] is None:
                # Reenvío idempotente: la fila ya existía y `do nothing` no devolvió id.
                self._ejecutar(cur, """
                    select id from public.dataset_muestras
                     where dataset_version = %s and sha256 = %s
                """, (fila["dataset_version"], fila["sha256"]))
                row = cur.fetchone()
        return None if row is None or row[0] is None else str(row[0])

    def contenidos_por_sha(self) -> dict[str, str]:
        """Mapa `sha256 → ruta_storage` de contenidos en versiones NO retiradas.

        Es la fuente de reutilización de la subida: un contenido presente no se
        transfiere. Las versiones retiradas no cuentan y una ruta nula no sirve.
        """
        with self._fase("contenidos_previos") as cur:
            self._ejecutar(cur, """
                select distinct on (dm.sha256) dm.sha256, dm.ruta_storage
                  from public.dataset_muestras dm
                  join public.dataset_versiones v on v.clave = dm.dataset_version
                 where v.estado <> 'retirado'
                   and dm.sha256 is not null
                   and dm.ruta_storage is not null
                 order by dm.sha256, dm.creado_en desc
            """, ())
            filas = cur.fetchall() or []
        return {str(sha): str(ruta) for sha, ruta in filas}

    def identidades_contenido(self) -> set[tuple[str, str, str]]:
        """Identidades `(sha256, categoria, nombre_archivo)` ya persistidas."""
        with self._fase("identidades_contenido") as cur:
            self._ejecutar(cur, """
                select distinct dm.sha256, dm.categoria::text, dm.nombre_archivo
                  from public.dataset_muestras dm
                 where dm.sha256 is not null
            """, ())
            filas = cur.fetchall() or []
        return {(str(sha), str(cat), str(nombre)) for sha, cat, nombre in filas}

    def limite_dataset_bytes(self) -> int | None:
        """Límite por muestra de la configuración vigente `dataset_limites`, o None."""
        with self._fase("dataset_limite") as cur:
            self._ejecutar(cur, """
                select (public.config_vigente('dataset_limites')).valor -> 'limite_bytes'
            """, ())
            row = cur.fetchone()
        return None if row is None or row[0] is None else int(row[0])

    def version_id_por_clave(self, clave: str) -> str | None:
        """UUID de una versión por su clave `ds-YYYY-MM-vN`; None si no existe."""
        with self._fase("dataset_version_id") as cur:
            self._ejecutar(cur, "select id from public.dataset_versiones where clave = %s",
                           (clave,))
            row = cur.fetchone()
        return None if row is None or row[0] is None else str(row[0])

    def retirar_version(self, version_id: str) -> dict[str, Any]:
        """RPC `dataset_retirar_version`: transiciona y analiza los contenidos."""
        with self._fase("dataset_retirar") as cur:
            self._ejecutar(cur, "select public.dataset_retirar_version(%s)", (version_id,))
            row = cur.fetchone()
        if row is None or row[0] is None:
            raise RuntimeError("dataset_retirar_version_sin_respuesta")
        return dict(row[0])

    def registrar_retiro_version(self, fila: dict[str, Any]) -> str | None:
        """INSERT de la constancia del retiro de versión; devuelve su id."""
        with self._fase("dataset_retiro_version") as cur:
            self._ejecutar(cur, """
                insert into public.dataset_retiros_version
                  (version_id, clave, retirado_por, muestras_desvinculadas,
                   contenidos_compartidos, contenidos_huerfanos, borrados,
                   pendientes, detalle)
                values (%s,%s,%s,%s,%s,%s,%s,%s,%s::jsonb)
                returning id
            """, (
                fila["version_id"], fila["clave"], fila.get("retirado_por"),
                int(fila.get("muestras_desvinculadas", 0)),
                int(fila.get("contenidos_compartidos", 0)),
                int(fila.get("contenidos_huerfanos", 0)),
                int(fila.get("borrados", 0)), int(fila.get("pendientes", 0)),
                _json(fila.get("detalle", {})),
            ))
            row = cur.fetchone()
        return None if row is None or row[0] is None else str(row[0])

    def actualizar_distribucion_dataset(self, fila: dict[str, Any]) -> None:
        """UPSERT de la distribución materializada por (versión, categoría).

        `fila["version_id"]` es la CLAVE de la versión (`ds-YYYY-MM-vN`); la
        fila de `dataset_distribucion` referencia su UUID, que se resuelve aquí.
        """
        with self._fase("dataset_distribucion") as cur:
            self._ejecutar(cur, """
                insert into public.dataset_distribucion
                  (version_id, categoria, cantidad_declarada, cantidad_encontrada,
                   cantidad_valida, cantidad_excluida)
                select v.id, %s::public.categoria_muestra, %s, %s, %s, %s
                  from public.dataset_versiones v
                 where v.clave = %s
                on conflict (version_id, categoria) do update set
                  cantidad_declarada = excluded.cantidad_declarada,
                  cantidad_encontrada = excluded.cantidad_encontrada,
                  cantidad_valida = excluded.cantidad_valida,
                  cantidad_excluida = excluded.cantidad_excluida,
                  actualizado_en = now()
            """, (
                fila["categoria"], fila["declarada"], fila["encontrada"],
                fila["valida"], fila["excluida"], fila["version_id"],
            ))

    def registrar_evaluacion_corrida(self, payload: dict[str, Any]) -> str:
        """Persiste únicamente el agregado mediante la RPC idempotente existente."""
        if not isinstance(payload, dict):
            raise TypeError("payload de evaluación debe ser objeto")
        with self._fase("benchmark_registrar") as cur:
            self._ejecutar(cur, "select public.registrar_evaluacion_corrida(%s::jsonb)", (_json(payload),))
            row = cur.fetchone()
        if not row or row[0] is None:
            raise RuntimeError("evaluacion_corrida_sin_id")
        return str(row[0])

    # --- Gobierno del productor local de splicing/copy-move (CA9) -------------
    # RPC-only, misma disciplina que CA8: el repositorio nunca escribe las
    # tablas de proveedores/transferencias directamente.
    def autorizar_proveedor_splicing(
        self, nombre: str, proposito: str, destino_base_url: str, datos: list[str],
        retencion_modo: str | None, retencion_dias: int | None,
        retencion_vigencia: str | None, limite_costo_usd: float,
        limite_segundos: int, autorizado_por: str | None,
    ) -> str | None:
        with self._fase("autorizar_proveedor_splicing") as cur:
            self._ejecutar(
                cur,
                "select * from public.autorizar_proveedor_splicing(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                (nombre, proposito, destino_base_url, datos, retencion_modo,
                 retencion_dias, retencion_vigencia, limite_costo_usd,
                 limite_segundos, autorizado_por),
            )
            row = cur.fetchone()
        return None if row is None or row[0] is None else str(row[0])

    def consultar_aceptacion_proveedor_splicing(
        self, servicio: str, modelo: str, revision: str, prompt: str,
    ) -> bool:
        with self._fase("consultar_aceptacion_splicing") as cur:
            self._ejecutar(
                cur,
                "select public.consultar_aceptacion_proveedor_splicing(%s,%s,%s,%s)",
                (servicio, modelo, revision, prompt),
            )
            row = cur.fetchone()
        return bool(row[0]) if row is not None else False

    def reservar_transferencia_splicing(
        self, version: str, proveedor_nombre: str, contexto: str,
        muestra_id: str | None, servicio: str, modelo: str, revision: str,
        prompt: str, costo_estimado: float | None, datos: list[str],
    ) -> str | None:
        with self._fase("reservar_transferencia_splicing") as cur:
            self._ejecutar(
                cur,
                "select * from public.reservar_transferencia_splicing(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                (version, proveedor_nombre, contexto, muestra_id, servicio,
                 modelo, revision, prompt, costo_estimado, datos),
            )
            row = cur.fetchone()
        return None if row is None or row[0] is None else str(row[0])

    def cerrar_transferencia_splicing(
        self, transferencia_id: str, resultado: str, volumen_bytes: int | None,
        costo_usd: float | None, eliminacion_verificada: bool,
    ) -> None:
        with self._fase("cerrar_transferencia_splicing") as cur:
            self._ejecutar(
                cur,
                "select public.cerrar_transferencia_splicing(%s,%s,%s,%s,%s)",
                (transferencia_id, resultado, volumen_bytes, costo_usd,
                 eliminacion_verificada),
            )

    def transferencias_splicing_abiertas(self, version: str) -> bool:
        with self._fase("transferencias_splicing_abiertas") as cur:
            self._ejecutar(
                cur, "select public.transferencias_splicing_abiertas(%s)", (version,),
            )
            row = cur.fetchone()
        return bool(row[0]) if row is not None else False

    def registrar_derivada(self, artefacto: dict[str, Any]) -> dict[str, Any]:
        """Register an already uploaded derivative before any consumer sees it."""
        with self._fase("registrar_derivada") as cur:
            self._ejecutar(cur, """
                insert into public.evidencias
                  (reporte_id, tipo, orden, bucket, ruta_storage, mime,
                   tamano_bytes, ancho_px, alto_px, sha256_servidor,
                   derivada_de, modelo_id, regiones_redactadas)
                select reporte_id, %s, 1, 'evidencias-derivadas', %s, %s,
                       %s, %s, %s, %s, id, %s, %s::jsonb
                  from public.evidencias where id = %s
                on conflict (ruta_storage) do nothing
                returning id
            """, (artefacto["tipo"], artefacto["ruta_storage"], artefacto["mime"],
                   artefacto["tamano_bytes"], artefacto["ancho_px"],
                   artefacto["alto_px"], artefacto["sha256"],
                   # Sin regiones (el mapa forense) va NULL: `evidencias_regiones_esquema`
                   # solo admite NULL o un array de regiones.
                   artefacto.get("modelo_id"), _json_opcional(artefacto.get("regiones_redactadas")),
                   artefacto["evidencia_id"]))
            row = cur.fetchone()
            if row is None:
                self._ejecutar(cur, "select id from public.evidencias where ruta_storage = %s",
                               (artefacto["ruta_storage"],))
                row = cur.fetchone()
        return {**artefacto, "id": str(row[0]) if row else artefacto["evidencia_id"]}

    def marcar_derivada_verificada(self, evidencia_id: str) -> str:
        """Fija la integridad de la derivada redactada ya reconciliada.

        Escribe una sola vez (`coalesce`) sobre la fila existente y solo si es
        una redactada viva; no toca originales ni miniaturas. Falla cerrado: si
        la base rechaza el UPDATE, la excepción se propaga a la fase de redacción.
        """
        with self._fase("evidencias_derivada_verificada") as cur:
            self._ejecutar(cur, """
                update public.evidencias
                   set integridad_verificada_en = coalesce(integridad_verificada_en, now())
                 where id = %s
                   and tipo = 'redactada'
                   and purgado_en is null
            """, (evidencia_id,))
        return "evidencias_derivada_verificada"

    @contextmanager
    def _fase(self, nombre: str) -> Iterator[Any]:
        """Abre exactamente una transacción para una fase."""
        conexion = self._factory()(self.database_url)
        try:
            cursor = conexion.cursor()
            try:
                yield cursor
            except Exception as exc:
                conexion.rollback()
                log.warning(
                    "persistencia_fase_fallida fase=%s clase=%s sqlstate=%s tabla=%s restriccion=%s mensaje=%s",
                    nombre, type(exc).__name__, _sqlstate(exc) or "-",
                    _diag(exc, "table_name") or "-", _diag(exc, "constraint_name") or "-",
                    mensaje_diag(exc),
                )
                # Contract validation errors originate in this adapter, not in
                # SQL. Preserve their public exception type; SQL/driver
                # failures still go through the single safe policy.
                if isinstance(exc, ValueError):
                    raise
                raise traducir_error_sql(exc, fase="persistencia") from exc
            else:
                try:
                    conexion.commit()
                except Exception as exc:  # noqa: BLE001
                    log.warning(
                        "persistencia_fase_fallida fase=%s clase=%s sqlstate=%s tabla=%s restriccion=%s mensaje=%s",
                        nombre, type(exc).__name__, _sqlstate(exc) or "-",
                        _diag(exc, "table_name") or "-", _diag(exc, "constraint_name") or "-",
                        mensaje_diag(exc),
                    )
                    raise traducir_error_sql(exc, fase="persistencia") from exc
            finally:
                close = getattr(cursor, "close", None)
                if close:
                    close()
        finally:
            close = getattr(conexion, "close", None)
            if close:
                close()

    @staticmethod
    def _ejecutar(cur: Any, sql: str, params: tuple[Any, ...]) -> None:
        cur.execute(sql, params)

    def escribir_etapas(
        self, analisis_id: str, etapas: list[dict[str, Any]],
        *, detalle: str = "detallado",
    ) -> str:
        filas = proyectar_etapas(etapas, detalle)
        with self._fase("analisis_etapas") as cur:
            for etapa in filas:
                self._ejecutar(cur, """
                    insert into public.analisis_etapas
                      (analisis_id, etapa, orden, estado, motivo_omision,
                       senales_omitidas, modelo_id, iniciado_en, finalizado_en,
                       error, metricas)
                    values (%s,%s,%s,%s,%s,%s::jsonb,%s,%s,%s,%s,%s::jsonb)
                    on conflict (analisis_id, etapa) do nothing
                """, (analisis_id, etapa["etapa"], etapa.get("orden", 1),
                       etapa.get("estado", "ok"), etapa.get("motivo_omision"),
                       _json(etapa.get("senales_omitidas", [])), etapa.get("modelo_id"),
                       etapa.get("iniciado_en"), etapa.get("finalizado_en"),
                       etapa.get("error"), _json(etapa.get("metricas", {}))))
            if not filas:
                self._ejecutar(cur, "select 1", ())
        return "analisis_etapas"

    def persistir_senales_deterministicas(
        self, resumenes: list[dict[str, Any]]
    ) -> str:
        """Fija EXIF/C2PA seguros y la verificación sin mutar el original.

        La operación es idempotente: solo llena columnas nulas o reaplica el
        mismo valor. Un resumen distinto previamente fijado no se sobrescribe.
        Bytes, ruta y hashes no forman parte del UPDATE.
        """
        with self._fase("evidencias_deterministicas") as cur:
            for resumen in resumenes:
                exif = resumen.get("exif_saneado")
                c2pa = resumen.get("c2pa")
                exif_json = _json(exif) if exif is not None else None
                c2pa_json = _json(c2pa) if c2pa is not None else None
                self._ejecutar(cur, """
                    update public.evidencias
                       set exif_saneado = coalesce(exif_saneado, %s::jsonb),
                           c2pa = coalesce(c2pa, %s::jsonb),
                           integridad_verificada_en = case
                             when %s then coalesce(integridad_verificada_en, now())
                             else integridad_verificada_en
                           end
                     where id = %s
                       and tipo = 'original'
                       and (%s::jsonb is null or exif_saneado is null or exif_saneado = %s::jsonb)
                       and (%s::jsonb is null or c2pa is null or c2pa = %s::jsonb)
                """, (
                    exif_json,
                    c2pa_json,
                    bool(resumen.get("integridad_verificada")),
                    resumen["evidencia_id"],
                    exif_json,
                    exif_json,
                    c2pa_json,
                    c2pa_json,
                ))
            if not resumenes:
                self._ejecutar(cur, "select 1", ())
        return "evidencias_deterministicas"

    def escribir_contexto(self, analisis_id: str, origen_dato: str, contexto: dict[str, Any] | None = None, **datos: Any) -> str:
        if contexto is None:
            with self._fase("contexto") as cur:
                self._ejecutar(cur, """
                    insert into public.contexto_reporte (reporte_id, origen_dato, fuentes,
                                                         calculado_en, pipeline_version)
                    select reporte_id, %s, %s::jsonb, now(), %s
                      from public.analisis where id = %s
                    on conflict (reporte_id) do nothing
                """, (origen_dato, _json(datos.get("fuentes", [])), datos.get("pipeline_version"), analisis_id))
            return "contexto"
        payload = contexto or {"origen_dato": origen_dato, **datos}
        if not payload:
            raise ValueError("contexto_geotemporal_reporte_ausente")
        if self._persistir_contexto_geotemporal_reporte is not None:
            confirmacion = self._persistir_contexto_geotemporal_reporte(analisis_id, payload)
            _validar_confirmacion_contexto(confirmacion)
            return "contexto"
        with self._fase("contexto") as cur:
            self._ejecutar(cur, "select * from public.persistir_contexto_geotemporal_reporte(%s,%s::jsonb)", (analisis_id, _json(payload)))
            confirmacion = _fila_cursor(cur)
        _validar_confirmacion_contexto(confirmacion)
        return "contexto"

    def _contexto_reporte_existe(self, reporte_id: str) -> bool:
        """True si el contexto geotemporal del reporte ya está persistido.

        La precondición de corrida persiste el contexto con frescura garantizada
        antes del pipeline (`orquestacion/analisis.py`). Re-invocar el RPC con el
        payload de la corrida al cerrar viola el presupuesto de frescura del RPC
        —su chequeo de idempotencia corre después del de frescura— y convierte un
        no-op esperado en un fallo `postgres_io`. El re-persist tardío solo actúa
        como red de seguridad cuando la fila todavía no existe.
        """
        with self._fase("contexto_existente") as cur:
            self._ejecutar(
                cur,
                "select 1 from public.contexto_reporte where reporte_id = %s limit 1",
                (reporte_id,),
            )
            fila = cur.fetchone()
        return fila is not None

    def escribir_derivadas(self, analisis_id: str, artefactos: list[dict[str, Any]]) -> str:
        with self._fase("derivadas") as cur:
            for arte in artefactos:
                fila = a_fila_derivada(arte)
                self._ejecutar(cur, """
                    insert into public.evidencias
                      (reporte_id, tipo, orden, bucket, ruta_storage, mime,
                       tamano_bytes, ancho_px, alto_px, sha256_servidor,
                       derivada_de, modelo_id, regiones_redactadas)
                    select reporte_id, %s, %s, 'evidencias-derivadas', %s, %s,
                           %s, %s, %s, %s, %s, %s, %s::jsonb
                      from public.analisis where id = %s
                    on conflict (ruta_storage) do nothing
                """, (fila["tipo"], fila.get("orden", 1), fila["ruta_storage"],
                       fila["mime"], fila["tamano_bytes"], fila["ancho_px"],
                       fila["alto_px"], fila["sha256"], fila["derivada_de"],
                       # Igual que registrar_derivada: sin regiones va NULL. El CHECK se
                       # evalúa antes del árbitro de `on conflict`, también para un mapa
                       # que el productor ya registró.
                       fila.get("modelo_id"), _json_opcional(fila.get("regiones_redactadas")),
                       analisis_id))
            if not artefactos:
                self._ejecutar(cur, "select 1", ())
        return "derivadas"

    def escribir_embeddings(self, analisis_id: str, embeddings: list[dict[str, Any]],
                            perfil_id: str | None = None) -> str:
        with self._fase("embeddings") as cur:
            for emb in embeddings:
                vector = emb.get("embedding", [])
                if len(vector) != 768:
                    raise ValueError("embedding_dimension_invalida: se espera 768")
                perfil = perfil_id or emb.get("perfil_id", "")
                revision = emb.get("revision_modelo", "")
                if self._fijar_embedding_ca5 is not None:
                    self._fijar_embedding_ca5(
                        emb["evidencia_id"], emb["modelo_id"], perfil, revision, vector,
                    )
                else:
                    parametros = (
                        emb["evidencia_id"], emb["modelo_id"], perfil, revision,
                        "[" + ",".join(str(float(x)) for x in vector) + "]",
                    )
                    self._ejecutar(cur, """
                        select * from antifraude.fijar_embedding_ca5(
                          %s,%s,%s,%s,%s::extensions.vector)
                    """, parametros)
            if not embeddings:
                self._ejecutar(cur, "select 1", ())
        return "embeddings"

    @staticmethod
    def _payload_senal(senal: dict[str, Any]) -> dict[str, Any]:
        """Proyecta una señal al payload de la RPC, respetando la frontera de la base.

        El contrato de `senales_antifraude_coherente` prohíbe `valor`/`valor_bool`
        en señales no evaluadas (incluida shadow); el indicador crudo del modelo
        shadow viaja en `detalle` y nunca aporta al score (peso 0). El resultado en
        memoria conserva el valor para observabilidad; el payload persistido lo omite.
        """
        estado_senal = senal.get("estado_evaluacion", "evaluada")
        valor = senal.get("valor")
        valor_bool = senal.get("valor_bool")
        if estado_senal == "shadow":
            valor = None
            valor_bool = None
        return {
            "familia": senal["familia"],
            "clave": senal["clave"],
            "estado_evaluacion": estado_senal,
            "motivo_omision": senal.get("motivo_omision"),
            "valor": valor,
            "valor_bool": valor_bool,
            "puntaje": senal.get("puntaje"),
            "confianza": senal.get("confianza"),
            "peso_nominal": senal.get("peso_nominal", senal.get("peso", 0)),
            "peso": senal.get("peso", 0),
            "umbral_aplicado": senal.get("umbral_aplicado"),
            "modelo_id": senal.get("modelo_id"),
            "evidencia_salida_id": senal.get("evidencia_salida_id"),
            "explicacion": senal.get("explicacion", "PixelGuard"),
            "detalle": senal.get("detalle") or {},
        }

    @staticmethod
    def _payload_score(evidencia: dict[str, Any]) -> dict[str, Any]:
        """Proyecta el score del par al payload `p_score` de la RPC."""
        return {
            "score_bruto": evidencia["score_bruto"],
            "score": evidencia["score"],
            "decision_umbral": evidencia["decision_umbral"],
            "probabilidad_plagio": evidencia.get("probabilidad_plagio"),
            "vetos_aplicados": evidencia.get("vetos_aplicados") or [],
            "senales_evaluadas": evidencia.get("senales_evaluadas", 0),
            "senales_omitidas": evidencia.get("senales_omitidas") or [],
            "confianza_media": evidencia.get("confianza_media"),
        }

    def _reconciliar_senales_score(self, cur: Any, analisis_id: str,
                                   evidencia: dict[str, Any]) -> None:
        """Invoca la RPC por par: D1 (señales) y D2 (score) en una sola transacción.

        El rol `qtpillo_worker` solo tiene SELECT, INSERT sobre las tablas del
        resultado y RLS sin policies de DELETE/UPDATE, así que el reconcile directo
        falla con 42501; la RPC SECURITY DEFINER concentra el privilegio de escritura
        sin ensanchar los grants de tabla.
        """
        senales = [self._payload_senal(s) for s in (evidencia.get("senales") or [])]
        self._ejecutar(cur, """
            select antifraude.reconciliar_senales_score(%s,%s,%s::jsonb,%s::jsonb)
        """, (analisis_id, evidencia["evidencia_id"],
              _json(senales), _json(self._payload_score(evidencia))))

    def escribir_senales_y_scores_evidencia(self, analisis_id: str,
                                            evidencias: list[dict[str, Any]]) -> str:
        """Reconcilia señales y score de cada par en una sola transacción (D1/D2/D3).

        Una única `_fase` para todo el payload: la RPC resuelve D1 (borra claves
        ausentes + upsert de señales) y D2 (upsert del score) por par, de modo que
        el BEFORE INSERT de `scores_evidencia_coherente` ve el conteo ya
        reconciliado y un reintento divergente no dispara
        `senales_evaluadas_incoherente`.
        """
        with self._fase("senales_scores_evidencia") as cur:
            for evidencia in evidencias:
                self._reconciliar_senales_score(cur, analisis_id, evidencia)
            if not evidencias:
                self._ejecutar(cur, "select 1", ())
        return "senales_scores_evidencia"

    def escribir_scores(self, analisis_id: str, reporte_id: str, perfil_id: str,
                        resultado: dict[str, Any], perfil: Any) -> dict[str, Any]:
        fila = (analisis_id, reporte_id, perfil_id, resultado["score_bruto"], resultado["score"],
                float(_valor(perfil, "umbral_bajo")), float(_valor(perfil, "umbral_alto")),
                resultado["decision_umbral"], resultado["revision_sugerida"],
                resultado.get("evidencia_determinante_id"), resultado.get("probabilidad_plagio"),
                resultado.get("probabilidad_fraude"), _json(resultado.get("vetos_aplicados", [])),
                _json(resultado.get("senales_omitidas", [])), _json(resultado["agregacion"]),
                _json(_construir_score_card(resultado, perfil)))
        with self._fase("scores") as cur:
            self._ejecutar(cur, """
                insert into antifraude.scores
                  (analisis_id,reporte_id,perfil_ejecucion_id,score_bruto,score,
                   umbral_bajo,umbral_alto,decision_umbral,revision_sugerida,
                   evidencia_determinante_id,probabilidad_plagio,probabilidad_fraude,
                   vetos_aplicados,senales_omitidas,agregacion,score_card)
                values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s::jsonb,%s::jsonb,%s::jsonb,%s::jsonb)
                on conflict (analisis_id) do nothing
            """, fila)
        return {"analisis_id": analisis_id, "reporte_id": reporte_id, "perfil_ejecucion_id": perfil_id,
                 "score": resultado["score"], "estado": "completado"}

    def persistir_resultado(self, resultado: dict[str, Any], trabajo: dict[str, Any], perfil: Any, contexto: dict[str, Any] | None = None) -> dict[str, Any]:
        """Persiste las seis fases, dejando completar al orquestador."""
        validar_previo_a_escribir(resultado)
        if contexto is None:
            contexto = trabajo.get("contexto")
        from ...contexto import perfil_requiere_contexto_geotemporal_reporte
        requiere_contexto = perfil_requiere_contexto_geotemporal_reporte(perfil)
        if contexto is None and requiere_contexto:
            raise ValueError("contexto_geotemporal_reporte_ausente")
        if contexto is not None:
            from ...contexto import validar_contexto
            validar_contexto(contexto)
        aid = trabajo["analisis_id"]
        self.escribir_etapas(aid, resultado.get("etapas", []) or [])
        if contexto is None:
            self.escribir_contexto(aid, resultado.get("origen_dato", "simulado"))
        elif not self._contexto_reporte_existe(trabajo["reporte_id"]):
            # Solo la ausencia de la fila justifica re-persistir; con la
            # precondición ya confirmada el re-persist tardío violaría el
            # presupuesto de frescura del RPC.
            self.escribir_contexto(aid, contexto.get("origen_dato", resultado.get("origen_dato", "simulado")), contexto)
        self.escribir_derivadas(aid, resultado.get("artefactos", []) or [])
        self.escribir_embeddings(aid, resultado.get("embeddings", []) or [],
                                 trabajo.get("perfil_ejecucion_id"))
        # Señales + scores por evidencia en una sola transacción: el BEFORE INSERT
        # de `scores_evidencia_coherente` debe ver el conteo ya reconciliado (D3).
        self.escribir_senales_y_scores_evidencia(aid, resultado.get("evidencias", []) or [])
        return self.escribir_scores(
            aid, trabajo["reporte_id"], trabajo["perfil_ejecucion_id"], resultado, perfil
        )

    def persistir_parcial(
        self, resultado: dict[str, Any], trabajo: dict[str, Any],
        perfil: Any, evidencias_validas: list[str],
    ) -> dict[str, Any]:
        """Persiste únicamente datos por evidencia de una corrida incompleta.

        Una parcial nunca crea score global, contexto, etapas ni dispara el
        cierre del análisis. Los dos escritores son idempotentes y reciben
        exclusivamente evidencias que terminaron la fase solicitada.
        """
        if not isinstance(resultado, dict):
            raise TypeError("persistir_parcial requiere un resultado materializado")
        validas = set(evidencias_validas)
        evidencias = [
            ev for ev in (resultado.get("evidencias", []) or [])
            if ev.get("evidencia_id") in validas
        ]
        embeddings = [
            emb for emb in (resultado.get("embeddings", []) or [])
            if emb.get("evidencia_id") in validas
        ]
        aid = trabajo["analisis_id"]
        # Solo los pares de `evidencias_validas` (D7); señales y scores en una
        # misma transacción para que el trigger vea el conteo reconciliado (D3).
        self.escribir_senales_y_scores_evidencia(aid, evidencias)
        self.escribir_embeddings(aid, embeddings, trabajo.get("perfil_ejecucion_id"))
        return {"analisis_id": aid, "evidencias": len(evidencias), "estado": "parcial"}


def _esquema_score_card() -> dict[str, Any]:
    schema_path = next(
        padre / "packages" / "contracts" / "schemas" / "score_card.v3.json"
        for padre in (Path(__file__).resolve().parent, *Path(__file__).resolve().parents)
        if (padre / "packages" / "contracts" / "schemas" / "score_card.v3.json").is_file()
    )
    with open(schema_path, encoding="utf-8") as fh:
        return json.load(fh)


def _senal_score_card(senal: dict[str, Any], detalle_permitido: frozenset[str]) -> dict[str, Any]:
    """Señal de la score card: el detalle se proyecta a las claves que declara score_card.v3.

    El detalle completo (senal_detalle.v1, p. ej. `servicio`, `prompt_version` y `categorias_ia` de
    IA generada) se persiste en senales_antifraude.detalle; la score card solo expone lo que admite su
    contrato, que es el mismo literal del CHECK `scores_card_esquema` de la base.
    """
    fila = {clave: senal[clave] for clave in (
        "clave", "familia", "estado_evaluacion", "motivo_omision", "valor",
        "valor_bool", "puntaje", "confianza", "peso_nominal", "peso",
        "contribucion", "penalizacion", "umbral_aplicado", "modelo_id",
        "explicacion", "evidencia_salida_id",
        "detalle",
    )}
    if isinstance(fila["detalle"], dict):
        fila["detalle"] = {c: v for c, v in fila["detalle"].items() if c in detalle_permitido}
    return fila


def _construir_score_card(resultado: dict[str, Any], perfil: Any) -> dict[str, Any]:
    """Construye y valida el snapshot cerrado exigido por score_card.v3."""
    esquema = _esquema_score_card()
    detalle_permitido = frozenset(esquema["$defs"]["senal"]["properties"]["detalle"]["properties"])
    evidencias = []
    vetos = []
    omitidas = []
    for orden, evidencia in enumerate(resultado.get("evidencias", []) or [], 1):
        bloque = {
            "evidencia_id": evidencia["evidencia_id"], "orden": orden,
            "score": evidencia["score"], "score_bruto": evidencia["score_bruto"],
            "decision_umbral": evidencia["decision_umbral"],
            "probabilidad_plagio": evidencia.get("probabilidad_plagio"),
            "senales_evaluadas": evidencia.get("senales_evaluadas", 0),
            "confianza_media": evidencia.get("confianza_media"),
            "senales": [
                _senal_score_card(senal, detalle_permitido)
                for senal in evidencia.get("senales", []) or []
            ],
            "vetos": evidencia.get("vetos_aplicados", []),
            "omitidas": evidencia.get("senales_omitidas", []),
        }
        evidencias.append(bloque)
        vetos.extend({"evidencia_id": evidencia["evidencia_id"], **v} for v in bloque["vetos"])
        omitidas.extend(bloque["omitidas"])

    perfil_clave = _valor(perfil, "clave", resultado.get("perfil_clave"))
    if not perfil_clave:
        raise ValueError("score_card.v3 requiere perfil.clave")
    score_card = {
        "version": 3, "score": resultado["score"], "score_bruto": resultado["score_bruto"],
        "decision_umbral": resultado["decision_umbral"],
        "umbral_bajo": float(_valor(perfil, "umbral_bajo")),
        "umbral_alto": float(_valor(perfil, "umbral_alto")),
        "perfil_id": resultado["perfil_id"], "perfil_clave": perfil_clave,
        "calibrado": bool(_valor(perfil, "calibrado")),
        "probabilidad_plagio": resultado.get("probabilidad_plagio"),
        "probabilidad_fraude": resultado.get("probabilidad_fraude"),
        "revision_sugerida": resultado["revision_sugerida"],
        "evidencia_determinante_id": resultado.get("evidencia_determinante_id"),
        "evidencias": evidencias, "agregacion": resultado["agregacion"],
        "vetos": vetos, "omitidas": omitidas,
        "senales_evaluadas": sum(e["senales_evaluadas"] for e in evidencias),
        "senales_catalogo": resultado.get("senales_catalogo", len(_valor(perfil, "umbrales", {}) or {})),
    }
    import jsonschema
    jsonschema.validate(score_card, esquema)
    return score_card


def _fila_cursor(cur: Any) -> dict[str, Any] | None:
    """Materializa el retorno de una RPC para validar su confirmación."""
    fetchone = getattr(cur, "fetchone", None)
    fila = fetchone() if callable(fetchone) else None
    if fila is None:
        return None
    if hasattr(fila, "keys"):
        return dict(fila)
    descripcion = getattr(cur, "description", ()) or ()
    nombres = [dato.name if hasattr(dato, "name") else dato[0] for dato in descripcion]
    return dict(zip(nombres, fila))


def _validar_confirmacion_contexto(confirmacion: Any) -> None:
    if not isinstance(confirmacion, dict):
        raise ValueError("contexto_geotemporal_reporte_confirmacion_invalida")
    if confirmacion.get("estado") not in {"insertado", "actualizado", "conservado"}:
        raise ValueError("contexto_geotemporal_reporte_confirmacion_invalida")
    if confirmacion.get("reporte_id") is None:
        raise ValueError("contexto_geotemporal_reporte_confirmacion_invalida")
