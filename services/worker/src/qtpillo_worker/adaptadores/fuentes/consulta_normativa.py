"""Consulta normativa web controlada: allowlist, defensa de red y fragmentos congelados.

Implementa ``ProveedorConsultaNormativa``. El perimetro es cerrado: la fuente se toma de
la allowlist administrada por RPC, se recontrasta antes de la red y la base sigue siendo
la autoridad en el INSERT. La defensa de red resuelve y valida TODAS las direcciones,
conecta a la IP validada conservando ``Host`` y SNI, desactiva redirecciones automaticas y
revalida cada salto manual. El texto saneado es el entregable; nunca HTML crudo.
"""

from __future__ import annotations

import hashlib
import ipaddress
import os
import re
import socket
from collections.abc import Callable, Mapping, Sequence
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urljoin, urlsplit

import httpx

from qtpillo_clasificador.contratos import validar_contrato

from .consulta_normativa_ranking import ordenar, terminos_de_solicitud
from .consulta_normativa_repositorio import (
    FragmentoConsulta,
    FuenteNormativa,
    HuellaInconsistente,
    RepositorioConsultas,
)
from .consulta_normativa_saneamiento import (
    ContenidoNoSoportado,
    LimitesConsulta,
    MIMES_PERMITIDOS,
    extraer_fragmentos,
    sanear,
    tipo_mime,
)

PROVEEDOR_VERSION = "consulta-normativa-web.v1"
SUFIJO_PRUEBA = "+prueba"
ENTORNO_DESARROLLO = "desarrollo"
LARGO_REFERENCIA = 240
_LARGO_TERMINOS = 1000
_TRANSITORIOS = frozenset({408, 425, 429})
_RUTA_PERMITIDA = re.compile(r"[A-Za-z0-9_./~-]*")
_TRAVERSAL = re.compile(r"(?:^|/)[.][.]?(?:/|$)")
_REFERENCIA = re.compile(r"\b(?:ley|decreto|resoluci[oó]n|acuerdo|circular)\s+[0-9][0-9./-]{0,24}", re.IGNORECASE)


class ErrorConsultaNormativa(Exception):
    """Error estable que nunca incluye respuesta cruda, URL con secretos ni bytes."""

    MENSAJE = "La consulta normativa no pudo completarse."

    def __init__(self, codigo: str, etapa: str, reintentable: bool = False) -> None:
        self.codigo = codigo
        self.etapa = etapa
        self.reintentable = reintentable
        super().__init__(self.MENSAJE)

    def __repr__(self) -> str:
        return f"ErrorConsultaNormativa(codigo={self.codigo!r}, etapa={self.etapa!r}, reintentable={self.reintentable!r})"


def direcciones_validas(host: str, resolver: Callable[..., Any] | None = None) -> tuple[str, ...]:
    """Resuelve A/AAAA y rechaza cualquier direccion no publica (SSRF)."""
    resolver = resolver or socket.getaddrinfo
    try:
        infos = resolver(host, 443, type=socket.SOCK_STREAM)
    except (socket.gaierror, OSError) as exc:
        raise ErrorConsultaNormativa("dns_invalido", "red") from exc
    direcciones: list[str] = []
    for info in infos:
        crudo = str(info[4][0]).split("%", 1)[0]
        try:
            ip = ipaddress.ip_address(crudo)
        except ValueError as exc:
            raise ErrorConsultaNormativa("destino_prohibido", "red") from exc
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
            ip = ip.ipv4_mapped
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
            or not ip.is_global
        ):
            raise ErrorConsultaNormativa("destino_prohibido", "red")
        texto = str(ip)
        if texto not in direcciones:
            direcciones.append(texto)
    if not direcciones:
        raise ErrorConsultaNormativa("dns_invalido", "red")
    return tuple(direcciones)


def _url_permitida(url: str, fuente: FuenteNormativa) -> bool:
    """Forma cerrada: HTTPS, host exacto, ruta dentro del alcance, sin query/credenciales/%/puerto."""
    partes = urlsplit(url)
    if partes.scheme != "https" or not partes.netloc:
        return False
    if partes.netloc != partes.netloc.lower():
        return False
    if partes.username or partes.password or partes.query or partes.fragment:
        return False
    if "%" in url:
        return False
    try:
        if partes.port is not None:
            return False
    except ValueError:
        return False
    if (partes.hostname or "") != fuente.dominio.lower():
        return False
    ruta = partes.path or "/"
    if not _RUTA_PERMITIDA.fullmatch(ruta) or _TRAVERSAL.search(ruta):
        return False
    base = fuente.url_base
    return url == base or url.startswith(base.rstrip("/") + "/")


def construir_solicitud(url: str, ip: str, host: str) -> httpx.Request:
    """Solicitud ligada a la IP validada conservando ``Host`` original y SNI."""
    partes = urlsplit(url)
    autoridad = f"[{ip}]" if ":" in ip else ip
    destino = f"https://{autoridad}{partes.path or '/'}"
    return httpx.Request(
        "GET",
        destino,
        headers={"Host": host, "User-Agent": "qtpillo-neurocnt/1"},
        extensions={"sni_hostname": host},
    )


def _leer_cuerpo(response: httpx.Response, max_bytes: int) -> bytes:
    """Consume el cuerpo con corte duro en ``max_bytes + 1`` (patron de ``respuesta_http_segura``)."""
    cuerpo = bytearray()
    try:
        for chunk in response.iter_bytes():
            if not chunk:
                continue
            restante = max_bytes + 1 - len(cuerpo)
            cuerpo.extend(chunk[:restante])
            if len(cuerpo) > max_bytes:
                raise ErrorConsultaNormativa("respuesta_excede_limite", "red")
    finally:
        response.close()
    return bytes(cuerpo)


def _decodificar(cuerpo: bytes, content_type: str) -> str:
    charset = None
    for parte in (content_type or "").split(";")[1:]:
        if "charset=" in parte.lower():
            charset = parte.split("=", 1)[1].strip().strip('"').strip("'")
    for codec in (charset, "utf-8"):
        if not codec:
            continue
        try:
            return cuerpo.decode(codec)
        except (LookupError, UnicodeDecodeError):
            continue
    return cuerpo.decode("utf-8", "replace")


class ClienteConsulta:
    """Adaptador HTTP con resolucion, pinning, redirecciones manuales y reintento unico."""

    def __init__(
        self,
        *,
        transporte: Any = None,
        resolver: Callable[..., Any] | None = None,
        limites: LimitesConsulta | None = None,
    ) -> None:
        self._transporte = transporte
        self._resolver = resolver
        self._limites = limites or LimitesConsulta()

    def obtener(self, url: str, fuente: FuenteNormativa) -> tuple[str, str, str]:
        """Devuelve ``(url_final, texto, mime)`` o lanza ``ErrorConsultaNormativa``."""
        if not _url_permitida(url, fuente):
            raise ErrorConsultaNormativa("url_no_permitida", "preflight")
        actual = url
        redirecciones = 0
        while True:
            host = (urlsplit(actual).hostname or "").lower()
            direcciones = direcciones_validas(host, self._resolver)
            status, headers, cuerpo = self._con_reintentos(actual, direcciones, host)
            ubicacion = headers.get("location")
            if 300 <= status < 400 and ubicacion:
                if redirecciones >= self._limites.max_redirecciones:
                    raise ErrorConsultaNormativa("redireccion_rechazada", "red")
                destino = urljoin(actual, ubicacion)
                if not _url_permitida(destino, fuente):
                    raise ErrorConsultaNormativa("redireccion_rechazada", "red")
                redirecciones += 1
                actual = destino
                continue
            if not 200 <= status < 300:
                raise ErrorConsultaNormativa("http_invalido", "red")
            content_type = headers.get("content-type", "")
            mime = tipo_mime(content_type)
            if mime not in MIMES_PERMITIDOS:
                raise ErrorConsultaNormativa("tipo_no_soportado", "red")
            return actual, _decodificar(cuerpo, content_type), mime

    def _con_reintentos(self, url: str, direcciones: Sequence[str], host: str) -> tuple[int, Any, bytes]:
        limites = self._limites
        for intento in range(limites.intentos):
            try:
                status, headers, cuerpo = self._peticion(url, direcciones, host)
            except ErrorConsultaNormativa as exc:
                if not exc.reintentable or intento + 1 >= limites.intentos:
                    raise
                continue
            except (httpx.TimeoutException, httpx.TransportError, OSError):
                if intento + 1 >= limites.intentos:
                    raise ErrorConsultaNormativa("conectividad", "red", True) from None
                continue
            except Exception:  # noqa: BLE001
                if intento + 1 >= limites.intentos:
                    raise ErrorConsultaNormativa("conectividad", "red", True) from None
                continue
            if status in _TRANSITORIOS or status >= 500:
                if intento + 1 >= limites.intentos:
                    raise ErrorConsultaNormativa("http_transitorio", "red", True)
                continue
            return status, headers, cuerpo
        raise ErrorConsultaNormativa("conectividad", "red", True)

    def _peticion(self, url: str, direcciones: Sequence[str], host: str) -> tuple[int, Any, bytes]:
        errores: list[Exception] = []
        for ip in direcciones:
            try:
                solicitud = construir_solicitud(url, ip, host)
                with httpx.Client(
                    transport=self._transporte,
                    follow_redirects=False,
                    trust_env=False,
                    timeout=self._limites.tiempo_espera_s,
                ) as cliente:
                    respuesta = cliente.send(solicitud, stream=True)
                    content_type = respuesta.headers.get("content-type", "")
                    cuerpo = _leer_cuerpo(respuesta, self._limites.max_bytes)
                    return respuesta.status_code, respuesta.headers, cuerpo
            except ErrorConsultaNormativa:
                raise
            except Exception as exc:  # noqa: BLE001
                errores.append(exc)
        if errores:
            raise errores[-1]
        raise ErrorConsultaNormativa("dns_invalido", "red")


def _iso(instante: datetime) -> str:
    return instante.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _referencia(fragmento: str, fuente: FuenteNormativa) -> str | None:
    coincidencia = _REFERENCIA.search(fragmento)
    if coincidencia:
        return coincidencia.group(0).strip()[:LARGO_REFERENCIA] or None
    base = (fuente.referencia_oficial or "").strip()
    return base[:LARGO_REFERENCIA] or None


class ConsultaNormativaWeb:
    """Implementacion concreta de ``ProveedorConsultaNormativa``."""

    def __init__(
        self,
        *,
        repositorio: RepositorioConsultas,
        transporte: Any = None,
        resolver: Callable[..., Any] | None = None,
        limites: LimitesConsulta | None = None,
        cliente: ClienteConsulta | None = None,
        entorno: str | None = None,
        ahora: Callable[[], datetime] | None = None,
    ) -> None:
        self._repositorio = repositorio
        self._limites = limites or LimitesConsulta()
        self._cliente = cliente or ClienteConsulta(
            transporte=transporte, resolver=resolver, limites=self._limites
        )
        self._entorno = (entorno or os.environ.get("QTPILLO_ENTORNO", "produccion")).strip().lower()
        self._ahora = ahora or (lambda: datetime.now(timezone.utc))

    def __repr__(self) -> str:
        return f"ConsultaNormativaWeb(entorno={self._entorno!r}, proveedor={PROVEEDOR_VERSION!r})"

    def consultar(self, solicitud: Mapping[str, Any]) -> Mapping[str, Any]:
        validar_contrato("solicitud_consulta_normativa", solicitud)
        fuente = self._repositorio.obtener_fuente(str(solicitud.get("fuente_id")))
        if fuente is None or not fuente.activa or not fuente.verificada:
            raise ErrorConsultaNormativa("fuente_no_habilitada", "preflight")
        if fuente.simulada and self._entorno != ENTORNO_DESARROLLO:
            raise ErrorConsultaNormativa("fuente_no_habilitada", "preflight")

        terminos = terminos_de_solicitud(solicitud)
        terminos_busqueda = " ".join(terminos)[:_LARGO_TERMINOS] or "consulta"
        proveedor_version = PROVEEDOR_VERSION + (SUFIJO_PRUEBA if fuente.simulada else "")
        consulta_id = self._repositorio.abrir_consulta(
            ejecucion_id=str(solicitud.get("ejecucion_id")),
            fuente_id=fuente.id,
            entrada_canonica=dict(solicitud),
            terminos_busqueda=terminos_busqueda,
            url_solicitada=fuente.url_base,
            proveedor_version=proveedor_version,
        )

        try:
            url_final, texto, mime = self._cliente.obtener(fuente.url_base, fuente)
            limpio, titulo = sanear(texto, mime)
            bloques = extraer_fragmentos(limpio, self._limites.largo_fragmento_max)
            ordenados = ordenar(bloques, terminos, self._limites.max_fragmentos)
        except ContenidoNoSoportado:
            self._repositorio.cerrar_consulta(consulta_id, estado="fallida", error_codigo="tipo_no_soportado", fragmentos=())
            return self._resultado(consulta_id, fuente, "fallida", ())
        except ErrorConsultaNormativa as exc:
            self._repositorio.cerrar_consulta(consulta_id, estado="fallida", error_codigo=exc.codigo, fragmentos=())
            return self._resultado(consulta_id, fuente, "fallida", ())

        if not ordenados:
            self._repositorio.cerrar_consulta(consulta_id, estado="sin_resultados", error_codigo=None, fragmentos=())
            return self._resultado(consulta_id, fuente, "sin_resultados", ())

        recuperado = _iso(self._ahora())
        fragmentos = tuple(
            FragmentoConsulta(
                orden=indice,
                url_final=url_final,
                titulo=titulo,
                referencia_detectada=_referencia(fragmento, fuente),
                fragmento_snapshot=fragmento,
                hash_fragmento=hashlib.sha256(fragmento.encode("utf-8")).hexdigest(),
                recuperado_en=recuperado,
                puntaje_recuperacion=puntaje,
            )
            for indice, (fragmento, puntaje) in enumerate(ordenados, 1)
        )
        try:
            self._repositorio.cerrar_consulta(consulta_id, estado="completada", error_codigo=None, fragmentos=fragmentos)
        except HuellaInconsistente:
            return self._resultado(consulta_id, fuente, "fallida", ())
        return self._resultado(consulta_id, fuente, "completada", fragmentos)

    def _resultado(
        self,
        consulta_id: str,
        fuente: FuenteNormativa,
        estado: str,
        fragmentos: Sequence[FragmentoConsulta],
    ) -> dict[str, Any]:
        resultado = {
            "schema_version": "neurocnt_resultado_consulta_normativa.v1",
            "consultas": [{
                "consulta_id": consulta_id,
                "fuente_id": fuente.id,
                "estado": estado,
                "resultados": [
                    {
                        "orden": fragmento.orden,
                        "url_final": fragmento.url_final,
                        "titulo": fragmento.titulo,
                        "referencia_detectada": fragmento.referencia_detectada,
                        "fragmento_snapshot": fragmento.fragmento_snapshot,
                        "hash_fragmento": fragmento.hash_fragmento,
                        "recuperado_en": fragmento.recuperado_en,
                        "puntaje_recuperacion": fragmento.puntaje_recuperacion,
                    }
                    for fragmento in fragmentos
                ],
            }],
        }
        validar_contrato("resultado_consulta_normativa", resultado)
        return resultado


__all__ = [
    "ClienteConsulta",
    "ConsultaNormativaWeb",
    "ENTORNO_DESARROLLO",
    "ErrorConsultaNormativa",
    "PROVEEDOR_VERSION",
    "SUFIJO_PRUEBA",
    "construir_solicitud",
    "direcciones_validas",
]
