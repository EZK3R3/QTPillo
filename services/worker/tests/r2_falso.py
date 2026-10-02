"""Doble de la API S3 de R2 para las pruebas del worker (sin red): un ``httpx.MockTransport`` con memoria.

Verifica cada solicitud como lo haría R2: recalcula la firma SigV4 desde lo que realmente llegó (método, ruta
cruda, consulta, encabezados firmados y cuerpo), exige región ``auto``, servicio ``s3``, la credencial esperada y
que ``x-amz-content-sha256`` sea el SHA-256 del cuerpo. Admite fallos inyectados por orden de llegada.
"""
from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from urllib.parse import parse_qsl, unquote

import httpx

from qtpillo_worker.adaptadores.objetos import sigv4

CUENTA = "0123456789abcdef0123456789abcdef"
BUCKET = "qtpillo-dataset-pruebas"
ID_CLAVE = "id-de-token-de-prueba"
SECRETO = "secreto-r2-sintetico-que-nunca-debe-salir"
HOST = f"{CUENTA}.r2.cloudflarestorage.com"
_AUTORIZACION = re.compile(
    r"^AWS4-HMAC-SHA256 Credential=([^/]+)/(\d{8})/([^/]+)/([^/]+)/aws4_request, "
    r"SignedHeaders=([a-z0-9;-]+), Signature=([0-9a-f]{64})$")


@dataclass
class Objeto:
    contenido: bytes
    tipo: str | None
    sha256: str | None


@dataclass
class ServidorR2Falso:
    objetos: dict[str, Objeto] = field(default_factory=dict)
    llamadas: list[tuple[str, str]] = field(default_factory=list)
    fallos: list[object] = field(default_factory=list)  # int (estado HTTP) o una excepción httpx
    secreto: str = SECRETO
    # Alcance del token: «bucket» (limitado a BUCKET: otro bucket responde 403 AccessDenied) o «cuenta» (otro
    # bucket inexistente responde 404 NoSuchBucket; uno de buckets_ajenos acepta la escritura).
    alcance: str = "bucket"
    buckets_ajenos: set[str] = field(default_factory=set)
    ajenas: list[tuple[str, str, str]] = field(default_factory=list)

    def transporte(self) -> httpx.MockTransport:
        return httpx.MockTransport(self._atender)

    def claves(self, prefijo: str = "") -> list[str]:
        return sorted(clave for clave in self.objetos if clave.startswith(prefijo))

    def _verificar_firma(self, request: httpx.Request) -> str:
        assert request.url.host == HOST
        ruta_cruda, _, consulta_cruda = request.url.raw_path.decode("ascii").partition("?")
        ruta = unquote(ruta_cruda)
        assert sigv4.ruta_canonica(ruta) == ruta_cruda, "la ruta enviada no es la canónica firmada"
        coincidencia = _AUTORIZACION.match(request.headers["authorization"])
        assert coincidencia, "Authorization sin la forma SigV4"
        id_clave, fecha, region, servicio, firmados, firma = coincidencia.groups()
        assert (id_clave, region, servicio) == (ID_CLAVE, "auto", "s3")
        momento = request.headers["x-amz-date"]
        assert momento.startswith(fecha)
        carga = request.headers["x-amz-content-sha256"]
        cuerpo = request.content
        assert carga == hashlib.sha256(cuerpo).hexdigest(), "XAmzContentSHA256Mismatch"
        encabezados = [(nombre, request.headers[nombre]) for nombre in firmados.split(";")]
        esperada = sigv4.firmar(request.method, ruta, parse_qsl(consulta_cruda, keep_blank_values=True),
                                encabezados, carga, sigv4.Credenciales(ID_CLAVE, self.secreto),
                                region="auto", servicio="s3", momento=momento)
        if not esperada.autorizacion.endswith(f"Signature={firma}"):
            raise AssertionError("SignatureDoesNotMatch")
        bucket, _, clave = ruta.lstrip("/").partition("/")
        assert bucket and clave, "estilo de ruta /<bucket>/<clave>"
        return bucket, clave

    def _atender(self, request: httpx.Request) -> httpx.Response:
        bucket, clave = self._verificar_firma(request)
        if bucket != BUCKET:
            self.ajenas.append((request.method, bucket, clave))
            if self.alcance == "bucket":
                return httpx.Response(403, text="<Error><Code>AccessDenied</Code></Error>")
            if bucket not in self.buckets_ajenos:
                return httpx.Response(404, text="<Error><Code>NoSuchBucket</Code></Error>")
            return httpx.Response(204 if request.method == "DELETE" else 200)
        self.llamadas.append((request.method, clave))
        if self.fallos:
            fallo = self.fallos.pop(0)
            if isinstance(fallo, Exception):
                raise fallo
            if fallo is not None:
                return httpx.Response(int(fallo), text="<Error><Code>InternalError</Code></Error>")
        if request.method == "PUT":
            sha = request.headers.get("x-amz-meta-sha256")
            self.objetos[clave] = Objeto(request.content, request.headers.get("content-type"), sha)
            return httpx.Response(200, headers={"etag": f'"{hashlib.md5(request.content).hexdigest()}"'})
        objeto = self.objetos.get(clave)
        if request.method == "HEAD":
            if objeto is None:
                return httpx.Response(404)
            encabezados = {"content-length": str(len(objeto.contenido)),
                           "etag": f'"{hashlib.md5(objeto.contenido).hexdigest()}"'}
            if objeto.sha256:
                encabezados["x-amz-meta-sha256"] = objeto.sha256
            if objeto.tipo:
                encabezados["content-type"] = objeto.tipo
            return httpx.Response(200, headers=encabezados)
        if request.method == "GET":
            if objeto is None:
                return httpx.Response(404, text="<Error><Code>NoSuchKey</Code></Error>")
            return httpx.Response(200, content=objeto.contenido)
        if request.method == "DELETE":
            self.objetos.pop(clave, None)
            return httpx.Response(204)
        return httpx.Response(405)
