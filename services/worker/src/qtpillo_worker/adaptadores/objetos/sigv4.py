"""Firma AWS Signature Version 4 propia, con ``hmac`` y ``hashlib``, para la API S3 de Cloudflare R2.

Implementa el algoritmo publicado por AWS (solicitud canónica → cadena a firmar → clave derivada → firma) sin
dependencias nuevas (DA-87: sin boto3). Las pruebas lo contrastan con los vectores oficiales del conjunto
``aws4_testsuite`` de AWS y con los ejemplos de firma de la API de S3.

Reglas que fija el algoritmo y que este módulo respeta:

- URI canónica: cada segmento de la ruta se codifica una sola vez con el conjunto no reservado de RFC 3986
  (``A-Z a-z 0-9 - . _ ~``), en mayúsculas y por bytes UTF-8; la barra separa segmentos y no se codifica. S3 no
  normaliza la ruta (``.``/``..`` quedan como están) ni la codifica dos veces.
- Consulta canónica: cada nombre y valor se codifica con el mismo conjunto (la barra también) y los pares se
  ordenan por nombre y después por valor ya codificados.
- Encabezados canónicos: nombre en minúsculas, valor sin espacios al principio ni al final y con los espacios
  consecutivos reducidos a uno; ordenados por nombre; los repetidos se unen con coma.
- Carga: el SHA-256 hexadecimal del cuerpo o ``UNSIGNED-PAYLOAD``. S3 exige además el encabezado
  ``x-amz-content-sha256`` con ese mismo valor, firmado.

Constantes técnicas de protocolo (no configuración de negocio): el nombre del algoritmo, el terminador del alcance,
el marcador de carga sin firmar y el formato de fecha ``AAAAMMDDTHHMMSSZ``.
"""

from __future__ import annotations

import hashlib
import hmac
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime

ALGORITMO = "AWS4-HMAC-SHA256"
TERMINADOR = "aws4_request"
CARGA_SIN_FIRMAR = "UNSIGNED-PAYLOAD"
HASH_VACIO = hashlib.sha256(b"").hexdigest()
ENCABEZADO_FECHA = "x-amz-date"
ENCABEZADO_CARGA = "x-amz-content-sha256"

_NO_RESERVADOS = frozenset(b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
_ESPACIOS = re.compile(r" {2,}")
_PATRON_MOMENTO = re.compile(r"^\d{8}T\d{6}Z$")
_PATRON_HASH = re.compile(r"^[0-9a-f]{64}$")

Encabezados = Mapping[str, str] | Iterable[tuple[str, str]]


@dataclass(frozen=True, slots=True)
class Credenciales:
    """Par de acceso de la API S3. ``repr`` nunca muestra el secreto ni el identificador completo."""

    id_clave: str
    secreto: str = field(repr=False)

    def __repr__(self) -> str:
        return f"Credenciales(id_clave={'(definida)' if self.id_clave else '(vacía)'}, secreto=(definida))"


@dataclass(frozen=True, slots=True)
class Firma:
    """Resultado de firmar: el encabezado ``Authorization`` y los pasos intermedios (para pruebas y diagnóstico)."""

    autorizacion: str
    solicitud_canonica: str
    cadena_a_firmar: str
    encabezados_firmados: str
    alcance: str


def codificar_uri(texto: str, *, conservar_barra: bool = False) -> str:
    """Codificación de RFC 3986 que exige SigV4: no reservados tal cual, el resto ``%XX`` en mayúsculas."""
    partes: list[str] = []
    for byte in texto.encode("utf-8"):
        if byte in _NO_RESERVADOS or (conservar_barra and byte == 0x2F):
            partes.append(chr(byte))
        else:
            partes.append(f"%{byte:02X}")
    return "".join(partes)


def ruta_canonica(ruta: str) -> str:
    """Ruta cruda (sin codificar) → URI canónica de S3: una sola codificación, sin normalizar segmentos."""
    if not ruta:
        return "/"
    if not ruta.startswith("/"):
        ruta = "/" + ruta
    return codificar_uri(ruta, conservar_barra=True)


def consulta_canonica(pares: Iterable[tuple[str, str]]) -> str:
    """Pares (nombre, valor) sin codificar → consulta canónica ordenada por nombre y valor codificados."""
    codificados = sorted((codificar_uri(nombre), codificar_uri(valor)) for nombre, valor in pares)
    return "&".join(f"{nombre}={valor}" for nombre, valor in codificados)


def _pares(encabezados: Encabezados) -> list[tuple[str, str]]:
    if isinstance(encabezados, Mapping):
        return [(str(nombre), str(valor)) for nombre, valor in encabezados.items()]
    return [(str(nombre), str(valor)) for nombre, valor in encabezados]


def _valor_canonico(valor: str) -> str:
    if any(caracter in valor for caracter in "\r\n"):
        raise ValueError("un encabezado firmado no admite saltos de línea")
    return _ESPACIOS.sub(" ", valor.strip())


def encabezados_canonicos(encabezados: Encabezados) -> tuple[str, str]:
    """Bloque de encabezados canónicos (cada uno terminado en salto de línea) y la lista firmada ``a;b;c``."""
    agrupados: dict[str, list[str]] = {}
    for nombre, valor in _pares(encabezados):
        clave = nombre.strip().lower()
        if not clave:
            raise ValueError("encabezado sin nombre")
        agrupados.setdefault(clave, []).append(_valor_canonico(valor))
    nombres = sorted(agrupados)
    bloque = "".join(f"{nombre}:{','.join(agrupados[nombre])}\n" for nombre in nombres)
    return bloque, ";".join(nombres)


def hash_carga(cuerpo: bytes | None, *, sin_firmar: bool = False) -> str:
    """SHA-256 hexadecimal del cuerpo (vacío si no hay) o ``UNSIGNED-PAYLOAD``."""
    if sin_firmar:
        return CARGA_SIN_FIRMAR
    return hashlib.sha256(cuerpo or b"").hexdigest()


def solicitud_canonica(
    metodo: str, ruta: str, consulta: Iterable[tuple[str, str]], encabezados: Encabezados, carga: str
) -> tuple[str, str]:
    """Solicitud canónica y lista de encabezados firmados. ``ruta`` y ``consulta`` van sin codificar."""
    if carga != CARGA_SIN_FIRMAR and not _PATRON_HASH.match(carga):
        raise ValueError("hash de carga inválido")
    bloque, firmados = encabezados_canonicos(encabezados)
    texto = "\n".join((metodo.upper(), ruta_canonica(ruta), consulta_canonica(consulta), bloque, firmados, carga))
    return texto, firmados


def momento_amz(ahora: datetime) -> str:
    """``datetime`` → ``AAAAMMDDTHHMMSSZ`` en UTC (el valor de ``x-amz-date``)."""
    if ahora.tzinfo is None:
        raise ValueError("la hora de la firma debe llevar zona horaria")
    return ahora.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")


def alcance(fecha: str, region: str, servicio: str) -> str:
    return f"{fecha}/{region}/{servicio}/{TERMINADOR}"


def cadena_a_firmar(momento: str, alcance_credencial: str, solicitud: str) -> str:
    resumen = hashlib.sha256(solicitud.encode("utf-8")).hexdigest()
    return "\n".join((ALGORITMO, momento, alcance_credencial, resumen))


def _hmac(clave: bytes, mensaje: str) -> bytes:
    return hmac.new(clave, mensaje.encode("utf-8"), hashlib.sha256).digest()


def clave_de_firma(secreto: str, fecha: str, region: str, servicio: str) -> bytes:
    """kSigning = HMAC(HMAC(HMAC(HMAC("AWS4" + secreto, fecha), región), servicio), "aws4_request")."""
    clave_fecha = _hmac(("AWS4" + secreto).encode("utf-8"), fecha)
    clave_region = _hmac(clave_fecha, region)
    clave_servicio = _hmac(clave_region, servicio)
    return _hmac(clave_servicio, TERMINADOR)


def firmar(
    metodo: str,
    ruta: str,
    consulta: Iterable[tuple[str, str]],
    encabezados: Encabezados,
    carga: str,
    credenciales: Credenciales,
    *,
    region: str,
    servicio: str,
    momento: str,
) -> Firma:
    """Firma una solicitud ya armada. ``encabezados`` debe traer ``host`` y ``x-amz-date`` (= ``momento``)."""
    if not _PATRON_MOMENTO.match(momento):
        raise ValueError("momento de firma inválido: se espera AAAAMMDDTHHMMSSZ")
    pares = _pares(encabezados)
    nombres = {nombre.strip().lower() for nombre, _ in pares}
    if "host" not in nombres:
        raise ValueError("la firma exige el encabezado host")
    texto, firmados = solicitud_canonica(metodo, ruta, consulta, pares, carga)
    alcance_credencial = alcance(momento[:8], region, servicio)
    cadena = cadena_a_firmar(momento, alcance_credencial, texto)
    clave = clave_de_firma(credenciales.secreto, momento[:8], region, servicio)
    firma_hex = hmac.new(clave, cadena.encode("utf-8"), hashlib.sha256).hexdigest()
    autorizacion = (
        f"{ALGORITMO} Credential={credenciales.id_clave}/{alcance_credencial}, "
        f"SignedHeaders={firmados}, Signature={firma_hex}"
    )
    return Firma(autorizacion, texto, cadena, firmados, alcance_credencial)


def encabezados_s3(
    metodo: str,
    host: str,
    ruta: str,
    cuerpo: bytes | None,
    credenciales: Credenciales,
    *,
    region: str,
    ahora: datetime,
    consulta: Sequence[tuple[str, str]] = (),
    extra: Mapping[str, str] | None = None,
    carga_sin_firmar: bool = False,
) -> dict[str, str]:
    """Encabezados de una solicitud S3 firmada: ``host``, ``x-amz-date``, ``x-amz-content-sha256``, los ``extra``
    (todos firmados) y ``Authorization``. ``ruta`` va sin codificar; el cliente envía ``ruta_canonica(ruta)``."""
    momento = momento_amz(ahora)
    carga = hash_carga(cuerpo, sin_firmar=carga_sin_firmar)
    encabezados: dict[str, str] = {"host": host, ENCABEZADO_FECHA: momento, ENCABEZADO_CARGA: carga}
    for nombre, valor in (extra or {}).items():
        clave = nombre.strip().lower()
        if clave in ("host", ENCABEZADO_FECHA, ENCABEZADO_CARGA, "authorization"):
            raise ValueError(f"encabezado reservado por la firma: {clave}")
        encabezados[clave] = valor
    firma = firmar(metodo, ruta, consulta, encabezados, carga, credenciales,
                   region=region, servicio="s3", momento=momento)
    return {**encabezados, "authorization": firma.autorizacion}
