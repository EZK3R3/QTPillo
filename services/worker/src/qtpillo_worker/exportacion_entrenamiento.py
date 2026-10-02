"""Exportación del dataset de entrenamiento a Cloudflare R2 (DA-91, DA-92; RD-06 a RD-09).

Reglas puras (seudónimo, claves, composición, minimización, manifiesto) y la orquestación de una corrida sobre
tres puertos inyectados: el repositorio (funciones del lote 144, solo ``qtpillo_worker``), el almacén de objetos
(R2) y Storage (la derivada redactada). Este módulo no abre red ni base: cada puerto llama y vuelve, de modo que
ninguna llamada de red ocurre dentro de una transacción.

Qué queda en el bucket (privado):

- ``casos/v1/<seudonimo>.json``: un objeto por reporte, ``caso_entrenamiento.v1``. ``seudonimo`` =
  HMAC-SHA256(``QTPILLO_DATASET_SAL``, ``reporte_id``) en hexadecimal; la sal nunca sale del worker.
- ``fotos/v1/<seudonimo>/<orden>.jpg``: la derivada redactada de cada evidencia, solo en el nivel completo (aviso
  2026-10-v4 sin exclusión). Nunca el original: la descarga pasa por ``registrar_acceso_evidencia`` (actor ``ia``,
  deja ``evidencia_accedida``) y se exigen el bucket de derivadas, la ruta de una redactada y un JPEG.
- ``manifiestos/<AAAA-MM-DD>/<HHMMSS>Z.json``: ``manifiesto_entrenamiento.v1`` de la corrida; su SHA-256 queda
  en la base al cerrar la exportación.
- ``control/v1/sal.json``: huella no reversible de la sal. Si la sal cambia, la corrida se detiene: con otra sal
  los retiros no encontrarían los objetos ya publicados.
- ``comprobaciones/``: objeto de prueba de ``--comprobar`` (PUT, HEAD, DELETE).

Retiros: purga → se borran las fotos y el caso; exclusión posterior → se borran las fotos y el caso completo (lleva
la placa), que vuelve como pendiente reducido y se reescribe en la misma corrida o en la siguiente. Las claves de las fotos son deterministas (seudónimo y orden), así que
un retiro las borra todas aunque el caso publicado no las listara. Reescribir un caso borra las fotos que ya no
lleva (en el nivel reducido, todas). Idempotencia: HEAD con el SHA-256 del objeto antes de escribir (un caso igual
cuenta como «sin cambios») y DELETE que tolera el objeto ausente.

Doble cinturón de minimización: además del contrato, cada caso se recorre entero y se rechaza si trae un
identificador real (cualquier UUID), coordenadas, relato, comentarios, motivos o rutas de Storage, y, en el nivel
reducido, una placa o fotos.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import re
import secrets
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from typing import Any, Protocol
from uuid import UUID

from .adaptadores.storage import MAX_BYTES as MAX_FOTO_BYTES
from .adaptadores.storage import RUTA_STORAGE_RE

log = logging.getLogger(__name__)

CONTRATO_CASO = "caso_entrenamiento.v1"
CONTRATO_MANIFIESTO = "manifiesto_entrenamiento.v1"
CAMPO_CONTRATO = "schema_version"
HERRAMIENTA_VERSION = "qtpillo_worker.exportar_dataset_cli/1"
PREFIJO_CASOS = "casos/v1/"
PREFIJO_FOTOS = "fotos/v1/"
PREFIJO_MANIFIESTOS = "manifiestos/"
PREFIJO_COMPROBACIONES = "comprobaciones/"
CLAVE_CONTROL_SAL = "control/v1/sal.json"
BUCKET_DERIVADAS = "evidencias-derivadas"
NIVELES = ("completo", "reducido")
TIPOS_RETIRO = ("total", "fotos")
SAL_MIN_BYTES = 32
MAX_FOTOS_POR_CASO = 3
ORDENES = tuple(range(1, MAX_FOTOS_POR_CASO + 1))
MAX_CASO_BYTES = 1024 * 1024
TIPO_JSON = "application/json"
TIPO_JPEG = "image/jpeg"
_CONTEXTO_HUELLA_SAL = b"qtpillo.dataset.sal.huella.v1"

PATRON_SHA256 = re.compile(r"^[0-9a-f]{64}$")
PATRON_SEUDONIMO = PATRON_SHA256
PATRON_UUID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
PATRON_PLACA = re.compile(r"^[A-Z]{3}[ -]?[0-9]{2}[0-9A-Z]$", re.IGNORECASE)
PATRON_CLAVE_FOTO = re.compile(r"^fotos/v1/[0-9a-f]{64}/[1-3]\.jpg$")

# Claves que no pueden aparecer en ningún nivel (identificadores reales, ubicación precisa, texto libre del
# ciudadano o del personal y ubicaciones de Storage). La comparación es exacta y sin distinguir mayúsculas.
CLAVES_PROHIBIDAS = frozenset({
    "id", "reporte_id", "evidencia_id", "autor_id", "usuario_id", "validador_id", "decision_id", "analisis_id",
    "vehiculo_id", "clasificacion_id", "retroalimentacion_id", "numero", "numero_reporte", "radicado",
    "latitud", "longitud", "lat", "lon", "lng", "coordenadas", "ubicacion", "geom", "geometria", "direccion",
    "relato", "descripcion_ciudadano", "comentario", "comentarios", "motivo", "motivo_rechazo",
    "ruta_storage", "bucket", "url", "url_firmada", "original", "sha256_original", "hash_cliente",
    "correo", "email", "telefono", "documento", "ip",
})
# En el nivel reducido, además: nada de fotos ni de placa.
CLAVES_PROHIBIDAS_REDUCIDO = frozenset({"fotos", "imagenes", "redactadas"})
CLAVES_RESERVADAS = (CAMPO_CONTRATO, "seudonimo", "nivel", "fotos")


# ---------------------------------------------------------------------------
# Errores
# ---------------------------------------------------------------------------
class ErrorExportacion(Exception):
    codigo = "exportacion_fallida"

    def __init__(self, mensaje: str, *, codigo: str | None = None) -> None:
        super().__init__(mensaje)
        if codigo:
            self.codigo = codigo


class ErrorConfiguracionExportacion(ErrorExportacion):
    """Configuración, contrato no publicado o sal distinta de la del bucket: la corrida no empieza (código 2)."""

    codigo = "configuracion_invalida"


class ErrorCaso(ErrorExportacion):
    """Un caso no se exporta (contrato, minimización, forma de la fila o de la redactada); la corrida sigue."""

    codigo = "caso_invalido"


class ErrorRemotoExportacion(ErrorExportacion):
    """R2, Storage o la base fallaron a mitad de la corrida: se registra lo hecho y se cierra como fallida."""

    codigo = "fallo_remoto"


# ---------------------------------------------------------------------------
# Puertos
# ---------------------------------------------------------------------------
class PuertoRepositorio(Protocol):
    def abrir_exportacion(self, *, bucket: str, prefijo: str, contrato: str, herramienta_version: str) -> str: ...
    def casos_pendientes(self, limite: int) -> list[Mapping[str, Any]]: ...
    def registrar_casos(self, exportacion_id: str, casos: Sequence[Mapping[str, Any]]) -> None: ...
    def retiros_pendientes(self) -> list[Mapping[str, Any]]: ...
    def confirmar_retiros(self, exportacion_id: str, retiros: Sequence[Mapping[str, Any]]) -> None: ...
    def cerrar_exportacion(self, exportacion_id: str, *, estado: str, resumen: Mapping[str, Any]) -> None: ...
    def registrar_acceso(self, evidencia_id: str) -> Mapping[str, Any] | None: ...


class PuertoObjetos(Protocol):
    bucket: str

    def poner(self, clave: str, contenido: bytes, *, tipo_contenido: str, sha256: str | None = None) -> str: ...
    def metadatos(self, clave: str) -> Any | None: ...
    def obtener(self, clave: str, *, max_bytes: int = ...) -> bytes | None: ...
    def borrar(self, clave: str) -> None: ...


class PuertoStorage(Protocol):
    def descargar_origen(self, bucket: str, ruta: str, *, timeout: float = ...) -> bytes: ...


Validador = Callable[[Mapping[str, Any]], None]


# ---------------------------------------------------------------------------
# Reglas puras
# ---------------------------------------------------------------------------
def validar_sal(sal: str | bytes) -> bytes:
    """La sal del seudónimo como bytes; al menos 32 bytes (p. ej. ``secrets.token_hex(32)``)."""
    crudo = sal.encode("utf-8") if isinstance(sal, str) else bytes(sal)
    if len(crudo) < SAL_MIN_BYTES:
        raise ErrorConfiguracionExportacion(f"QTPILLO_DATASET_SAL debe tener al menos {SAL_MIN_BYTES} bytes")
    return crudo


def _uuid(valor: object, nombre: str) -> str:
    try:
        return str(UUID(str(valor)))
    except (TypeError, ValueError, AttributeError):
        raise ErrorCaso(f"{nombre} inválido", codigo="fila_invalida") from None


def seudonimo(sal: bytes, reporte_id: str) -> str:
    """HMAC-SHA256(sal, reporte_id en forma canónica) en hexadecimal: estable, no reversible sin la sal."""
    return hmac.new(sal, _uuid(reporte_id, "reporte_id").encode("ascii"), hashlib.sha256).hexdigest()


def huella_sal(sal: bytes) -> str:
    """Identifica la sal sin revelarla: los primeros 16 hex de HMAC(sal, contexto fijo)."""
    return hmac.new(sal, _CONTEXTO_HUELLA_SAL, hashlib.sha256).hexdigest()[:16]


def clave_caso(seudonimo_caso: str) -> str:
    if not PATRON_SEUDONIMO.match(seudonimo_caso):
        raise ValueError("seudónimo inválido")
    return f"{PREFIJO_CASOS}{seudonimo_caso}.json"


def clave_foto(seudonimo_caso: str, orden: int) -> str:
    if not PATRON_SEUDONIMO.match(seudonimo_caso) or orden not in ORDENES:
        raise ValueError("seudónimo u orden inválidos")
    return f"{PREFIJO_FOTOS}{seudonimo_caso}/{orden}.jpg"


def _utc(momento: datetime) -> datetime:
    if momento.tzinfo is None:
        raise ValueError("la hora debe llevar zona horaria")
    return momento.astimezone(UTC)


def clave_manifiesto(momento: datetime) -> str:
    momento = _utc(momento)
    return f"{PREFIJO_MANIFIESTOS}{momento:%Y-%m-%d}/{momento:%H%M%S}Z.json"


def clave_comprobacion(momento: datetime, sufijo: str) -> str:
    return f"{PREFIJO_COMPROBACIONES}{_utc(momento):%Y%m%dT%H%M%SZ}-{sufijo}.txt"


def iso_utc(momento: datetime) -> str:
    return _utc(momento).strftime("%Y-%m-%dT%H:%M:%SZ")


def serializar(documento: Mapping[str, Any]) -> bytes:
    """JSON canónico (claves ordenadas, sin espacios, UTF-8): los mismos datos dan los mismos bytes y la misma huella."""
    return json.dumps(documento, ensure_ascii=False, sort_keys=True, separators=(",", ":"),
                      allow_nan=False).encode("utf-8")


def sha256_hex(contenido: bytes) -> str:
    return hashlib.sha256(contenido).hexdigest()


def es_jpeg(contenido: bytes) -> bool:
    return contenido[:3] == b"\xff\xd8\xff"


def fotos_listadas(documento: object) -> list[str]:
    """Claves ``fotos/v1/<seudonimo>/<orden>.jpg`` que lista un caso ya publicado (ignora cualquier otra forma)."""
    if not isinstance(documento, Mapping):
        return []
    claves: list[str] = []
    for foto in documento.get("fotos") or []:
        clave = foto.get("clave") if isinstance(foto, Mapping) else None
        if isinstance(clave, str) and PATRON_CLAVE_FOTO.match(clave) and clave not in claves:
            claves.append(clave)
    return claves


def _ruta(partes: Sequence[str | int]) -> str:
    return "$" + "".join(f"/{parte}" for parte in partes)


def verificar_minimizacion(documento: Mapping[str, Any], nivel: str) -> None:
    """Recorre el caso entero; con un dato prohibido lanza ``ErrorCaso`` con la ruta (nunca el valor)."""
    prohibidas = CLAVES_PROHIBIDAS | (CLAVES_PROHIBIDAS_REDUCIDO if nivel == "reducido" else frozenset())

    def visitar(valor: Any, ruta: list[str | int]) -> None:
        if isinstance(valor, Mapping):
            for clave, interno in valor.items():
                nombre = str(clave).lower()
                if nombre in prohibidas or (nivel == "reducido" and "placa" in nombre):
                    raise ErrorCaso(f"caso_dato_prohibido: {_ruta([*ruta, str(clave)])}", codigo="caso_dato_prohibido")
                visitar(interno, [*ruta, str(clave)])
        elif isinstance(valor, (list, tuple)):
            for indice, interno in enumerate(valor):
                visitar(interno, [*ruta, indice])
        elif isinstance(valor, str):
            if PATRON_UUID.match(valor.strip()):
                raise ErrorCaso(f"caso_identificador_real: {_ruta(ruta)}", codigo="caso_dato_prohibido")
            if nivel == "reducido" and PATRON_PLACA.match(valor.strip()):
                raise ErrorCaso(f"caso_placa_en_reducido: {_ruta(ruta)}", codigo="caso_dato_prohibido")

    visitar(documento, [])


def componer_caso(materia: Mapping[str, Any], *, seudonimo_caso: str, nivel: str,
                  fotos: Sequence[Mapping[str, Any]] = ()) -> dict[str, Any]:
    """Caso = materia minimizada por la base + lo que solo el worker sabe (contrato, seudónimo, nivel y fotos)."""
    if nivel not in NIVELES:
        raise ErrorCaso("nivel inválido", codigo="fila_invalida")
    if nivel == "reducido" and fotos:
        raise ErrorCaso("fotos en nivel reducido", codigo="caso_dato_prohibido")
    caso: dict[str, Any] = {clave: valor for clave, valor in materia.items() if clave not in CLAVES_RESERVADAS}
    caso.update({CAMPO_CONTRATO: CONTRATO_CASO, "seudonimo": seudonimo_caso, "nivel": nivel})
    if nivel == "completo" and fotos:
        caso["fotos"] = sorted((dict(foto) for foto in fotos), key=lambda foto: foto["orden"])
    return caso


def componer_manifiesto(*, creado_en: datetime, casos: Sequence[Mapping[str, Any]], totales: Mapping[str, int],
                        huella: str) -> dict[str, Any]:
    return {
        CAMPO_CONTRATO: CONTRATO_MANIFIESTO,
        "creado_en": iso_utc(creado_en),
        "herramienta_version": HERRAMIENTA_VERSION,
        "contrato_caso": CONTRATO_CASO,
        "huella_sal": huella,
        "casos": sorted((dict(caso) for caso in casos), key=lambda caso: caso["clave"]),
        "totales": dict(totales),
    }


def validadores_por_defecto() -> tuple[Validador, Validador]:
    """Validadores de ``caso_entrenamiento.v1`` y ``manifiesto_entrenamiento.v1`` desde ``qtpillo_contratos``.

    Sin el contrato publicado la exportación no puede empezar (``ErrorConfiguracionExportacion``).
    """
    try:
        import qtpillo_contratos
    except ImportError:  # pragma: no cover - el paquete es dependencia del worker
        raise ErrorConfiguracionExportacion("qtpillo_contratos no disponible", codigo="contrato_no_publicado") from None
    modelos = []
    for nombre_modelo, contrato in (("CasoEntrenamientoV1", CONTRATO_CASO),
                                     ("ManifiestoEntrenamientoV1", CONTRATO_MANIFIESTO)):
        modelo = getattr(qtpillo_contratos, nombre_modelo, None)
        if modelo is None:
            raise ErrorConfiguracionExportacion(f"contrato_no_publicado: {contrato}", codigo="contrato_no_publicado")
        modelos.append((modelo, contrato))

    def crear(modelo: Any, contrato: str) -> Validador:
        def validar(documento: Mapping[str, Any]) -> None:
            try:
                modelo.model_validate(dict(documento))
            except Exception as exc:  # noqa: BLE001 - pydantic.ValidationError sin el dato rechazado
                errores = getattr(exc, "errors", None)
                detalle = "; ".join(str(e.get("msg", "")) for e in errores(include_url=False, include_input=False)) \
                    if callable(errores) else type(exc).__name__
                raise ErrorCaso(f"{contrato} inválido: {detalle[:300]}", codigo="contrato_invalido") from None
        return validar

    return crear(*modelos[0]), crear(*modelos[1])


# ---------------------------------------------------------------------------
# Filas del repositorio
# ---------------------------------------------------------------------------
def _json(valor: Any, nombre: str) -> Any:
    if isinstance(valor, (str, bytes, bytearray)):
        try:
            return json.loads(valor)
        except ValueError:
            raise ErrorCaso(f"{nombre} no es JSON", codigo="fila_invalida") from None
    return valor


@dataclass(frozen=True)
class Redactada:
    evidencia_id: str
    orden: int
    sha256: str | None


@dataclass(frozen=True)
class CasoPendiente:
    reporte_id: str
    nivel: str
    materia: Mapping[str, Any]
    redactadas: tuple[Redactada, ...]
    # Huella que la base calculó sobre la materia al listar el pendiente: el worker la devuelve tal cual al
    # registrar, para que la base compare con su propio cálculo (la del objeto incluye seudónimo y fotos).
    huella_materia: str | None = None


@dataclass(frozen=True)
class RetiroPendiente:
    reporte_id: str
    tipo: str


def leer_pendiente(fila: Mapping[str, Any]) -> CasoPendiente:
    reporte_id = _uuid(fila.get("reporte_id"), "reporte_id")
    nivel = str(fila.get("nivel") or "")
    if nivel not in NIVELES:
        raise ErrorCaso("nivel inválido", codigo="fila_invalida")
    materia = _json(fila.get("materia"), "materia")
    if not isinstance(materia, Mapping):
        raise ErrorCaso("materia no es un objeto", codigo="fila_invalida")
    crudas = _json(fila.get("redactadas"), "redactadas") or []
    if not isinstance(crudas, list):
        raise ErrorCaso("redactadas no es una lista", codigo="fila_invalida")
    if nivel == "reducido" and crudas:
        raise ErrorCaso("redactadas en nivel reducido", codigo="caso_dato_prohibido")
    if len(crudas) > MAX_FOTOS_POR_CASO:
        raise ErrorCaso("más redactadas de las admitidas", codigo="fila_invalida")
    redactadas: list[Redactada] = []
    for item in crudas:
        if not isinstance(item, Mapping):
            raise ErrorCaso("redactada sin forma", codigo="fila_invalida")
        try:
            orden = int(item.get("orden"))
        except (TypeError, ValueError):
            raise ErrorCaso("orden de redactada inválido", codigo="fila_invalida") from None
        if orden not in ORDENES:
            raise ErrorCaso("orden de redactada inválido", codigo="fila_invalida")
        sha = str(item.get("sha256") or "").strip().lower() or None
        redactadas.append(Redactada(_uuid(item.get("evidencia_id"), "evidencia_id"), orden,
                                    sha if sha and PATRON_SHA256.match(sha) else None))
    if len({r.orden for r in redactadas}) != len(redactadas):
        raise ErrorCaso("orden de redactada repetido", codigo="fila_invalida")
    huella_materia = fila.get("huella_materia")
    if huella_materia is not None and (not isinstance(huella_materia, str) or not 1 <= len(huella_materia) <= 128):
        raise ErrorCaso("huella_materia inválida", codigo="fila_invalida")
    return CasoPendiente(reporte_id, nivel, materia, tuple(sorted(redactadas, key=lambda r: r.orden)),
                         huella_materia)


def leer_retiro(fila: Mapping[str, Any]) -> RetiroPendiente:
    tipo = str(fila.get("tipo") or "")
    if tipo not in TIPOS_RETIRO:
        raise ErrorCaso("tipo de retiro inválido", codigo="fila_invalida")
    return RetiroPendiente(_uuid(fila.get("reporte_id"), "reporte_id"), tipo)


# ---------------------------------------------------------------------------
# Corrida
# ---------------------------------------------------------------------------
@dataclass
class Resumen:
    modo: str
    estado: str = "sin_trabajo"
    casos_subidos: int = 0
    casos_sin_cambios: int = 0
    casos_con_error: int = 0
    fotos_subidas: int = 0
    fotos_reutilizadas: int = 0
    fotos_borradas: int = 0
    retiros_total: int = 0
    retiros_fotos: int = 0
    por_nivel: dict[str, int] = field(default_factory=lambda: {nivel: 0 for nivel in NIVELES})
    errores: dict[str, int] = field(default_factory=dict)
    manifiesto: str | None = None
    manifiesto_sha256: str | None = None
    casos_pendientes: int = 0
    retiros_pendientes: int = 0
    casos_sin_validar: int = 0

    def contar_error(self, codigo: str) -> None:
        self.casos_con_error += 1
        self.errores[codigo] = self.errores.get(codigo, 0) + 1

    def como_dict(self) -> dict[str, Any]:
        datos = asdict(self)
        if self.modo != "dry-run":
            for clave in ("casos_pendientes", "retiros_pendientes", "casos_sin_validar"):
                datos.pop(clave)
        return datos


@dataclass
class _Corrida:
    repositorio: PuertoRepositorio
    objetos: PuertoObjetos
    storage: PuertoStorage
    sal: bytes
    validar_caso: Validador
    validar_manifiesto: Validador
    reloj: Callable[[], datetime]
    resumen: Resumen
    exportacion_id: str | None = None
    registros: list[dict[str, Any]] = field(default_factory=list)
    manifiesto_casos: list[dict[str, Any]] = field(default_factory=list)
    retiros_hechos: list[dict[str, str]] = field(default_factory=list)
    fotos_borradas: set[str] = field(default_factory=set)

    def abrir(self) -> str:
        if self.exportacion_id is None:
            self.exportacion_id = str(self.repositorio.abrir_exportacion(
                bucket=self.objetos.bucket, prefijo=PREFIJO_CASOS, contrato=CONTRATO_CASO,
                herramienta_version=HERRAMIENTA_VERSION))
        return self.exportacion_id

    # --- sal --------------------------------------------------------------
    def comprobar_sal(self) -> None:
        huella = huella_sal(self.sal)
        crudo = self.objetos.obtener(CLAVE_CONTROL_SAL, max_bytes=4096)
        if crudo is None:
            documento = {"algoritmo": "hmac-sha256", "huella_sal": huella, "creado_en": iso_utc(self.reloj())}
            self.objetos.poner(CLAVE_CONTROL_SAL, serializar(documento), tipo_contenido=TIPO_JSON)
            return
        try:
            registrada = json.loads(crudo).get("huella_sal")
        except (ValueError, AttributeError):
            registrada = None
        if registrada != huella:
            raise ErrorConfiguracionExportacion(
                "QTPILLO_DATASET_SAL no coincide con la del bucket: los retiros no encontrarían los objetos",
                codigo="sal_distinta")

    # --- fotos ------------------------------------------------------------
    def _fotos_publicadas(self, clave: str) -> list[str]:
        crudo = self.objetos.obtener(clave, max_bytes=MAX_CASO_BYTES)
        if crudo is None:
            return []
        try:
            return fotos_listadas(json.loads(crudo))
        except ValueError:
            log.warning("exportacion_caso_publicado_ilegible prefijo=casos/")
            return []

    def _borrar_foto(self, clave: str, *, contar: bool) -> None:
        """DELETE de una foto una sola vez por corrida; ``contar`` solo si se sabe que existía."""
        if clave in self.fotos_borradas:
            return
        self.objetos.borrar(clave)
        self.fotos_borradas.add(clave)
        if contar:
            self.resumen.fotos_borradas += 1

    def _borrar_fotos(self, seudonimo_caso: str, listadas: Sequence[str], *, conservar: Iterable[str] = ()) -> None:
        """Borra las fotos del caso salvo ``conservar``: las listadas y, por ser deterministas, todos los órdenes."""
        conservadas = set(conservar)
        for clave in [*listadas, *(clave_foto(seudonimo_caso, orden) for orden in ORDENES)]:
            if clave not in conservadas:
                self._borrar_foto(clave, contar=clave in listadas)

    def _foto(self, seudonimo_caso: str, redactada: Redactada, subidas: list[str]) -> dict[str, Any]:
        clave = clave_foto(seudonimo_caso, redactada.orden)
        publicada = self.objetos.metadatos(clave)
        sha_publicada = getattr(publicada, "sha256", None) if publicada is not None else None
        if redactada.sha256 is not None and sha_publicada == redactada.sha256:
            self.resumen.fotos_reutilizadas += 1
            return {"orden": redactada.orden, "clave": clave, "sha256": redactada.sha256}
        acceso = self.repositorio.registrar_acceso(redactada.evidencia_id)
        if not acceso:
            raise ErrorCaso("acceso a la redactada no autorizado", codigo="acceso_no_autorizado")
        bucket, ruta = str(acceso.get("bucket") or ""), str(acceso.get("ruta_storage") or "")
        if bucket != BUCKET_DERIVADAS or not RUTA_STORAGE_RE.match(ruta) or "_redactada." not in ruta:
            raise ErrorCaso("la evidencia no es una derivada redactada", codigo="no_es_redactada")
        contenido = self.storage.descargar_origen(bucket, ruta)
        if not contenido or len(contenido) > MAX_FOTO_BYTES or not es_jpeg(contenido):
            raise ErrorCaso("la redactada no es un JPEG válido", codigo="redactada_formato")
        sha = sha256_hex(contenido)
        if redactada.sha256 is not None and sha != redactada.sha256:
            raise ErrorCaso("la redactada no coincide con su sha256", codigo="redactada_integridad")
        if sha_publicada == sha:
            self.resumen.fotos_reutilizadas += 1
        else:
            self.objetos.poner(clave, contenido, tipo_contenido=TIPO_JPEG, sha256=sha)
            if publicada is None:
                subidas.append(clave)  # no existía: la compensación puede borrarla
            self.resumen.fotos_subidas += 1
        return {"orden": redactada.orden, "clave": clave, "sha256": sha}

    def _compensar(self, subidas: list[str]) -> None:
        """Borra las fotos nuevas de este intento (ningún caso publicado las lista). Mejor esfuerzo."""
        for clave in subidas:
            try:
                self.objetos.borrar(clave)
                self.resumen.fotos_subidas -= 1
            except Exception as exc:  # noqa: BLE001 - R2 caído: el retiro o el ciclo de vida las retiran
                log.warning("exportacion_compensacion_fallida %s", _describir(exc))

    # --- retiros ----------------------------------------------------------
    def retirar(self, retiro: RetiroPendiente) -> None:
        seudonimo_caso = seudonimo(self.sal, retiro.reporte_id)
        clave = clave_caso(seudonimo_caso)
        # primero las fotos: un corte deja el caso que las lista y la corrida siguiente repite el retiro
        self._borrar_fotos(seudonimo_caso, self._fotos_publicadas(clave))
        # El caso también se borra en el retiro de fotos: el publicado es del nivel completo y lleva la placa. La base
        # lo deja pendiente en reducido y se reescribe así en esta corrida o en la siguiente (también con
        # --solo-retiros, que no exporta), sin que la placa sobreviva al retiro.
        self.objetos.borrar(clave)
        if retiro.tipo == "total":
            self.resumen.retiros_total += 1
        else:
            self.resumen.retiros_fotos += 1
        self.retiros_hechos.append({"reporte_id": retiro.reporte_id, "tipo": retiro.tipo})

    # --- casos ------------------------------------------------------------
    def exportar(self, caso: CasoPendiente) -> None:
        seudonimo_caso = seudonimo(self.sal, caso.reporte_id)
        clave = clave_caso(seudonimo_caso)
        subidas: list[str] = []
        try:
            fotos = [self._foto(seudonimo_caso, redactada, subidas) for redactada in caso.redactadas]
            documento = componer_caso(caso.materia, seudonimo_caso=seudonimo_caso, nivel=caso.nivel, fotos=fotos)
            verificar_minimizacion(documento, caso.nivel)
            self.validar_caso(documento)
            cuerpo = serializar(documento)
            if len(cuerpo) > MAX_CASO_BYTES:
                raise ErrorCaso("caso mayor que el límite", codigo="caso_demasiado_grande")
            huella = sha256_hex(cuerpo)
            publicado = self.objetos.metadatos(clave)
            sin_cambios = publicado is not None and getattr(publicado, "sha256", None) == huella
            if not sin_cambios:
                anteriores = self._fotos_publicadas(clave) if publicado is not None else []
                self.objetos.poner(clave, cuerpo, tipo_contenido=TIPO_JSON, sha256=huella)
        except BaseException:
            self._compensar(subidas)
            raise
        if sin_cambios:
            self.resumen.casos_sin_cambios += 1
        else:
            # después del PUT: ningún caso publicado lista una foto borrada; en el reducido, todas
            self._borrar_fotos(seudonimo_caso, anteriores, conservar=(foto["clave"] for foto in fotos))
            self.resumen.casos_subidos += 1
        self.resumen.por_nivel[caso.nivel] += 1
        registro: dict[str, Any] = {"reporte_id": caso.reporte_id, "nivel": caso.nivel, "huella_caso": huella,
                                    "fotos_exportadas": len(fotos)}
        if caso.huella_materia is not None:
            registro["huella_materia"] = caso.huella_materia
        self.registros.append(registro)
        self.manifiesto_casos.append({"clave": clave, "sha256": huella, "nivel": caso.nivel, "fotos": len(fotos)})

    # --- cierre -----------------------------------------------------------
    def totales(self) -> dict[str, int]:
        r = self.resumen
        return {"casos_subidos": r.casos_subidos, "casos_sin_cambios": r.casos_sin_cambios,
                "casos_con_error": r.casos_con_error, "fotos_subidas": r.fotos_subidas,
                "fotos_borradas": r.fotos_borradas, "retiros_total": r.retiros_total,
                "retiros_fotos": r.retiros_fotos}

    def resumen_base(self, estado: str) -> dict[str, Any]:
        r = self.resumen
        return {"estado": estado, **self.totales(), "retiros": r.retiros_total + r.retiros_fotos,
                "manifiesto_sha256": r.manifiesto_sha256}

    def publicar_manifiesto(self) -> None:
        momento = self.reloj()
        manifiesto = componer_manifiesto(creado_en=momento, casos=self.manifiesto_casos, totales=self.totales(),
                                         huella=huella_sal(self.sal))
        self.validar_manifiesto(manifiesto)
        cuerpo = serializar(manifiesto)
        clave = clave_manifiesto(momento)
        sha = sha256_hex(cuerpo)
        self.objetos.poner(clave, cuerpo, tipo_contenido=TIPO_JSON, sha256=sha)
        self.resumen.manifiesto, self.resumen.manifiesto_sha256 = clave, sha


def _leer(filas: Iterable[Mapping[str, Any]], lector: Callable[[Mapping[str, Any]], Any],
          resumen: Resumen) -> list[Any]:
    leidas = []
    for fila in filas:
        try:
            leidas.append(lector(fila))
        except ErrorCaso as exc:
            log.warning("exportacion_fila_descartada codigo=%s", exc.codigo)
            resumen.contar_error(exc.codigo)
    return leidas


def ejecutar_exportacion(
    *,
    repositorio: PuertoRepositorio,
    objetos: PuertoObjetos | None,
    storage: PuertoStorage | None,
    sal: bytes,
    limite: int,
    validar_caso: Validador,
    validar_manifiesto: Validador,
    dry_run: bool = False,
    solo_retiros: bool = False,
    reloj: Callable[[], datetime] | None = None,
) -> Resumen:
    """Una corrida: sal → retiros → confirmación → pendientes → registro → manifiesto → cierre.

    ``dry_run`` solo lee la base (retiros y pendientes), compone y valida lo que puede sin descargar ni escribir
    nada: no abre la exportación, no registra accesos y no llama a R2.
    """
    reloj = reloj or (lambda: datetime.now(UTC))
    if dry_run:
        return _simular(repositorio, sal, limite, validar_caso, solo_retiros)
    if objetos is None or storage is None:
        raise ErrorConfiguracionExportacion("faltan R2 o Storage para exportar")
    corrida = _Corrida(repositorio, objetos, storage, sal, validar_caso, validar_manifiesto, reloj,
                       Resumen(modo="aplicar"))
    resumen = corrida.resumen
    try:
        corrida.comprobar_sal()
        retiros = _leer(repositorio.retiros_pendientes(), leer_retiro, resumen)
        if retiros:
            corrida.abrir()
            try:
                for retiro in retiros:
                    corrida.retirar(retiro)
            finally:
                if corrida.retiros_hechos:
                    repositorio.confirmar_retiros(corrida.abrir(), corrida.retiros_hechos)
        if not solo_retiros:
            pendientes = _leer(repositorio.casos_pendientes(limite), leer_pendiente, resumen)
            if pendientes:
                corrida.abrir()
            for caso in pendientes:
                try:
                    corrida.exportar(caso)
                except ErrorCaso as exc:
                    log.warning("exportacion_caso_descartado reporte=%s codigo=%s", caso.reporte_id, exc.codigo)
                    resumen.contar_error(exc.codigo)
        if corrida.exportacion_id is None:
            resumen.estado = "fallida" if resumen.casos_con_error else "sin_trabajo"
            return resumen
        if corrida.registros:
            repositorio.registrar_casos(corrida.exportacion_id, corrida.registros)
            corrida.registros = []
        corrida.publicar_manifiesto()
    except ErrorConfiguracionExportacion:
        raise
    except Exception as exc:
        resumen.estado = "fallida"
        _cerrar_tras_fallo(corrida)
        raise ErrorRemotoExportacion(f"corrida interrumpida: {_describir(exc)}") from None
    resumen.estado = "fallida" if resumen.casos_con_error else "completada"
    repositorio.cerrar_exportacion(corrida.exportacion_id, estado=resumen.estado,
                                   resumen=corrida.resumen_base(resumen.estado))
    return resumen


def _describir(exc: BaseException) -> str:
    """Clase y mensaje acotado: los errores de R2, Storage y la base ya vienen sin secretos ni datos personales."""
    from .errores import sanear_log

    return f"{type(exc).__name__}: {sanear_log(str(exc), 200)}"


def _cerrar_tras_fallo(corrida: _Corrida) -> None:
    """Mejor esfuerzo: registra los casos ya publicados y cierra la exportación como fallida."""
    if corrida.exportacion_id is None:
        return
    try:
        if corrida.registros:
            corrida.repositorio.registrar_casos(corrida.exportacion_id, corrida.registros)
            corrida.registros = []
    except Exception as exc:  # noqa: BLE001
        log.warning("exportacion_registro_tras_fallo_fallido %s", _describir(exc))
    try:
        corrida.repositorio.cerrar_exportacion(corrida.exportacion_id, estado="fallida",
                                               resumen=corrida.resumen_base("fallida"))
    except Exception as exc:  # noqa: BLE001
        log.warning("exportacion_cierre_tras_fallo_fallido %s", _describir(exc))


def _simular(repositorio: PuertoRepositorio, sal: bytes, limite: int, validar_caso: Validador,
             solo_retiros: bool) -> Resumen:
    resumen = Resumen(modo="dry-run", estado="dry-run")
    retiros = _leer(repositorio.retiros_pendientes(), leer_retiro, resumen)
    resumen.retiros_pendientes = len(retiros)
    for retiro in retiros:
        if retiro.tipo == "total":
            resumen.retiros_total += 1
        else:
            resumen.retiros_fotos += 1
    if solo_retiros:
        return resumen
    pendientes = _leer(repositorio.casos_pendientes(limite), leer_pendiente, resumen)
    resumen.casos_pendientes = len(pendientes)
    for caso in pendientes:
        resumen.por_nivel[caso.nivel] += 1
        if any(redactada.sha256 is None for redactada in caso.redactadas):
            resumen.casos_sin_validar += 1  # sin el hash de la redactada no se compone sin descargarla
            continue
        try:
            seudonimo_caso = seudonimo(sal, caso.reporte_id)
            fotos = [{"orden": r.orden, "clave": clave_foto(seudonimo_caso, r.orden), "sha256": r.sha256}
                     for r in caso.redactadas]
            documento = componer_caso(caso.materia, seudonimo_caso=seudonimo_caso, nivel=caso.nivel, fotos=fotos)
            verificar_minimizacion(documento, caso.nivel)
            validar_caso(documento)
        except ErrorCaso as exc:
            log.warning("exportacion_caso_invalido reporte=%s codigo=%s", caso.reporte_id, exc.codigo)
            resumen.contar_error(exc.codigo)
    return resumen


PREFIJO_BUCKET_ALCANCE = "qtpillo-alcance-"


def comprobar_alcance(objetos: Any, *, bucket_ajeno: str | None = None,
                      reloj: Callable[[], datetime] | None = None) -> dict[str, Any]:
    """Mide si el token de objetos puede operar fuera de ``R2_BUCKET`` con un PUT a otro bucket.

    Referencia de errores de R2 (https://developers.cloudflare.com/r2/api/error-codes/): ``AccessDenied`` = 403
    «Insufficient permissions for the requested operation»; ``NoSuchBucket`` = 404 «The specified bucket does not
    exist». Sin ``bucket_ajeno`` se sondea un bucket inexistente ``qtpillo-alcance-<hex>``: 403 = el token no alcanza
    otros buckets; 404 = R2 evaluó la existencia del bucket, es decir, el token tiene alcance de cuenta. La
    documentación no fija en qué orden R2 evalúa permisos y existencia para un token limitado, así que la prueba
    concluyente es ``bucket_ajeno`` = un bucket temporal que sí existe (creado y borrado con el MCP): 403 = limitado;
    2xx = alcance de cuenta (el objeto de prueba se borra). Cualquier otra respuesta queda «inconcluso».
    """
    momento = (reloj or (lambda: datetime.now(UTC)))()
    temporal = bucket_ajeno is not None
    bucket = bucket_ajeno or f"{PREFIJO_BUCKET_ALCANCE}{secrets.token_hex(16)}"
    clave = clave_comprobacion(momento, "alcance")
    estado, codigo = objetos.sondear_bucket(bucket, clave, f"qtpillo alcance {iso_utc(momento)}\n".encode("ascii"))
    if estado == 403:
        alcance = "bucket"
    elif 200 <= estado < 300 or (estado == 404 and codigo == "NoSuchBucket" and not temporal):
        alcance = "cuenta"
    else:
        alcance = "inconcluso"
    return {"alcance": alcance, "metodo": "bucket_temporal" if temporal else "bucket_inexistente",
            "bucket_sondeado": bucket, "estado_http": estado, "codigo_s3": codigo}


def comprobar_r2(objetos: PuertoObjetos, *, reloj: Callable[[], datetime] | None = None,
                 sal: bytes | None = None) -> dict[str, Any]:
    """PUT, HEAD y DELETE de un objeto de prueba en ``comprobaciones/`` y, con sal, si coincide con la del bucket."""
    momento = (reloj or (lambda: datetime.now(UTC)))()
    clave = clave_comprobacion(momento, secrets.token_hex(4))
    contenido = f"qtpillo comprobacion {iso_utc(momento)}\n".encode("ascii")
    sha = sha256_hex(contenido)
    objetos.poner(clave, contenido, tipo_contenido="text/plain", sha256=sha)
    meta = objetos.metadatos(clave)
    if meta is None or getattr(meta, "sha256", None) != sha:
        objetos.borrar(clave)
        raise ErrorRemotoExportacion("HEAD no devolvió el objeto de prueba con su sha256")
    objetos.borrar(clave)
    if objetos.metadatos(clave) is not None:
        raise ErrorRemotoExportacion("DELETE no retiró el objeto de prueba")
    resultado: dict[str, Any] = {"comprobacion": "ok", "bucket": objetos.bucket, "operaciones": ["PUT", "HEAD", "DELETE"]}
    if sal is not None:
        crudo = objetos.obtener(CLAVE_CONTROL_SAL, max_bytes=4096)
        if crudo is None:
            resultado["sal"] = "sin_registro"
        else:
            try:
                registrada = json.loads(crudo).get("huella_sal")
            except (ValueError, AttributeError):
                registrada = None
            resultado["sal"] = "coincide" if registrada == huella_sal(sal) else "no_coincide"
    return resultado
