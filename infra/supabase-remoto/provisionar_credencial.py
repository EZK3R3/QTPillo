#!/usr/bin/env python3
"""Provisiona la credencial de un rol de servicio de QTPillo en el proyecto Supabase del reto.

Qué garantiza
- Solo actúa sobre ``qtpillo_api`` y ``qtpillo_simulador`` (lista blanca). ``qtpillo_worker`` o cualquier
  otro rol termina con código 2 antes de abrir una conexión: su credencial no se rota desde aquí.
- Solo se conecta al proyecto del reto. El ``SUPABASE_PROJECT_REF`` del entorno debe estar en la lista de
  refs permitidos (``QTPILLO_SUPABASE_REFS_PERMITIDOS``; por defecto, el ref del reto) y la URL de
  administración (``SUPABASE_POOL`` o, si falta, ``SUPABASE_DB_URL``) debe apuntar a ``db.<ref>.supabase.co``,
  ``<ref>.supabase.co`` o a un pooler Supavisor (``*.pooler.supabase.com``) con usuario ``postgres.<ref>``,
  con TLS. Ninguna de esas variables se lee de un archivo: las carga quien ejecuta.
- La contraseña en claro nunca viaja al servidor. El cliente genera ``secrets.token_urlsafe(32)``, calcula
  el verificador SCRAM-SHA-256 (RFC 5802/7677, el mismo formato que almacena PostgreSQL) y el
  ``alter role`` lleva solo ese verificador, que PostgreSQL guarda tal cual. Así la contraseña tampoco
  aparece en ``pg_stat_statements`` ni en el registro del servidor.
- Ningún secreto llega a stdout, stderr ni a los argumentos de un proceso. La URL resultante se escribe en
  el archivo de ``--salida`` con permisos restrictivos, y ese archivo debe estar fuera del repositorio o
  ser un ``.env.*.local`` que git ignora. En stdout solo van el rol, la vía, el resultado de la
  verificación y una huella SHA-256 (8 hex) de la URL escrita.
- Tras aplicar, verifica conectándose como el rol con la credencial nueva: ``current_user``,
  ``rolbypassrls = false`` y los privilegios que distinguen al rol del worker (``tomar_analisis(text)``
  sin EXECUTE). Si el rol ya tenía contraseña, rotarla exige ``--rotar``.

Uso
    provisionar_credencial.py --rol qtpillo_simulador --salida <ruta fuera del repo> [--via pooler|directo]
                              [--puerto 5432] [--pooler-host <host>] [--variable NOMBRE] [--rotar] [--dry-run]

Códigos de salida: 0 provisionado y verificado · 1 fallo de ejecución o verificación · 2 guarda o uso.
Dependencias: biblioteca estándar y psycopg 3 (solo para conectar; el cálculo SCRAM es puro).
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import stat
import stringprep
import subprocess
import sys
import unicodedata
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import IO, Any
from urllib.parse import parse_qs, quote, urlsplit

REF_POR_DEFECTO = "tbfavkyhghnxzjtbtedt"
PATRON_REF = re.compile(r"^[a-z]{20}$")
SUFIJO_POOLER = ".pooler.supabase.com"
PUERTOS_POOLER = (5432, 6543)
SSLMODES_TLS = ("require", "verify-ca", "verify-full")

# Rol → variable de entorno que consume la URL resultante (anexo §9).
ROLES_PERMITIDOS: Mapping[str, str] = {
    "qtpillo_api": "SUPABASE_API_DB_URL",
    "qtpillo_simulador": "QTPILLO_SIMULADOR_DB_URL",
}
ROL_INTOCABLE = "qtpillo_worker"

# Privilegios que se comprueban como el propio rol tras aplicar: (firma, EXECUTE esperado).
# Ambos roles quedan fuera de la cola del worker; cada uno conserva la puerta que le es propia.
COMPROBACIONES_PRIVILEGIOS: Mapping[str, tuple[tuple[str, bool], ...]] = {
    "qtpillo_simulador": (
        ("public.tomar_analisis(text)", False),
        ("public.tomar_analisis_simulado(text)", True),
    ),
    "qtpillo_api": (
        ("public.tomar_analisis(text)", False),
        ("public.firmar_evento(bigint, uuid, bytea)", True),
    ),
}

ITERACIONES_SCRAM = 4096
LONGITUD_SALT = 16  # bytes; el mismo tamaño que usa libpq (SCRAM_DEFAULT_SALT_LEN)
PATRON_VERIFICADOR = re.compile(
    r"^SCRAM-SHA-256\$(?P<iteraciones>\d+):(?P<salt>[A-Za-z0-9+/=]+)"
    r"\$(?P<stored>[A-Za-z0-9+/=]+):(?P<server>[A-Za-z0-9+/=]+)$"
)
PATRON_ENV_LOCAL = re.compile(r"^\.env\.[^/\\]+\.local$")
APLICACION = "qtpillo-provisionar-credencial"
TIEMPO_CONEXION_S = 10

CODIGO_OK = 0
CODIGO_FALLO = 1
CODIGO_GUARDA = 2


class ErrorGuarda(Exception):
    """Argumento o entorno fuera de las guardas: la herramienta termina con código 2 sin conectar."""

    codigo = CODIGO_GUARDA


class ErrorEjecucion(Exception):
    """Fallo al aplicar o verificar contra el proyecto: código 1."""

    codigo = CODIGO_FALLO


# -----------------------------------------------------------------------------
# SCRAM-SHA-256 en el cliente (RFC 5802 §3, RFC 7677, RFC 4013 para SASLprep)
# -----------------------------------------------------------------------------
def normalizar_saslprep(texto: str) -> str:
    """SASLprep (RFC 4013) con las tablas de RFC 3454 de la biblioteca estándar.

    Mapea espacios no ASCII a espacio y elimina los caracteres «mapped to nothing», normaliza NFKC y
    rechaza (ValueError) los caracteres prohibidos, los no asignados y las cadenas bidireccionales
    inválidas, igual que ``pg_saslprep`` en el servidor.
    """
    mapeado: list[str] = []
    for caracter in texto:
        if stringprep.in_table_c12(caracter):
            mapeado.append(" ")
        elif stringprep.in_table_b1(caracter):
            continue
        else:
            mapeado.append(caracter)
    normalizado = unicodedata.normalize("NFKC", "".join(mapeado))
    prohibidas = (
        stringprep.in_table_c12,
        stringprep.in_table_c21_c22,
        stringprep.in_table_c3,
        stringprep.in_table_c4,
        stringprep.in_table_c5,
        stringprep.in_table_c6,
        stringprep.in_table_c7,
        stringprep.in_table_c8,
        stringprep.in_table_c9,
    )
    for caracter in normalizado:
        if any(tabla(caracter) for tabla in prohibidas):
            raise ValueError("caracter prohibido por SASLprep")
        if stringprep.in_table_a1(caracter):
            raise ValueError("punto de codigo no asignado (SASLprep)")
    if normalizado and any(stringprep.in_table_d1(c) for c in normalizado):
        if any(stringprep.in_table_d2(c) for c in normalizado):
            raise ValueError("mezcla bidireccional invalida (SASLprep)")
        if not (stringprep.in_table_d1(normalizado[0]) and stringprep.in_table_d1(normalizado[-1])):
            raise ValueError("cadena RandALCat sin delimitar (SASLprep)")
    return normalizado


def contrasena_preparada(contrasena: str) -> bytes:
    """Bytes que entran en PBKDF2: SASLprep si es aplicable; si SASLprep la rechaza, la contraseña tal cual.

    Es el mismo criterio que ``pg_fe_scram_build_secret``/``pg_saslprep``: una contraseña con caracteres
    prohibidos no se descarta, se usa sin normalizar. Las contraseñas que genera esta herramienta son
    ASCII (``token_urlsafe``), para las que SASLprep es la identidad.
    """
    try:
        return normalizar_saslprep(contrasena).encode("utf-8")
    except ValueError:
        return contrasena.encode("utf-8")


@dataclass(frozen=True)
class ClavesScram:
    salted_password: bytes
    client_key: bytes
    stored_key: bytes
    server_key: bytes


def derivar_claves_scram(contrasena: str, salt: bytes, iteraciones: int = ITERACIONES_SCRAM) -> ClavesScram:
    """SaltedPassword, ClientKey, StoredKey y ServerKey según RFC 5802 §3 con SHA-256."""
    if iteraciones < 1:
        raise ValueError("iteraciones debe ser positivo")
    if not salt:
        raise ValueError("salt vacio")
    salted = hashlib.pbkdf2_hmac("sha256", contrasena_preparada(contrasena), salt, iteraciones)
    client_key = hmac.new(salted, b"Client Key", hashlib.sha256).digest()
    stored_key = hashlib.sha256(client_key).digest()
    server_key = hmac.new(salted, b"Server Key", hashlib.sha256).digest()
    return ClavesScram(salted, client_key, stored_key, server_key)


def construir_verificador_scram(
    contrasena: str, *, salt: bytes | None = None, iteraciones: int = ITERACIONES_SCRAM
) -> str:
    """``SCRAM-SHA-256$<iteraciones>:<salt b64>$<StoredKey b64>:<ServerKey b64>``, el formato de ``pg_authid``."""
    salt = salt if salt is not None else secrets.token_bytes(LONGITUD_SALT)
    claves = derivar_claves_scram(contrasena, salt, iteraciones)

    def b64(datos: bytes) -> str:
        return base64.b64encode(datos).decode("ascii")

    return f"SCRAM-SHA-256${iteraciones}:{b64(salt)}${b64(claves.stored_key)}:{b64(claves.server_key)}"


@dataclass(frozen=True)
class VerificadorScram:
    iteraciones: int
    salt: bytes
    stored_key: bytes
    server_key: bytes


def descomponer_verificador(verificador: str) -> VerificadorScram:
    """Inverso de ``construir_verificador_scram``; ValueError si el texto no es un verificador SCRAM-SHA-256."""
    coincidencia = PATRON_VERIFICADOR.match(verificador)
    if coincidencia is None:
        raise ValueError("no es un verificador SCRAM-SHA-256")
    return VerificadorScram(
        iteraciones=int(coincidencia["iteraciones"]),
        salt=base64.b64decode(coincidencia["salt"], validate=True),
        stored_key=base64.b64decode(coincidencia["stored"], validate=True),
        server_key=base64.b64decode(coincidencia["server"], validate=True),
    )


def generar_contrasena() -> str:
    return secrets.token_urlsafe(32)


# -----------------------------------------------------------------------------
# Guardas: rol, proyecto y URL de administración
# -----------------------------------------------------------------------------
def validar_rol(rol: str | None) -> str:
    if rol == ROL_INTOCABLE:
        raise ErrorGuarda(f"{ROL_INTOCABLE} no se provisiona ni se rota desde aquí (DA-28)")
    if rol not in ROLES_PERMITIDOS:
        raise ErrorGuarda(f"rol fuera de la lista blanca {sorted(ROLES_PERMITIDOS)}: {rol!r}")
    return rol


def refs_permitidos(entorno: Mapping[str, str]) -> frozenset[str]:
    crudo = (entorno.get("QTPILLO_SUPABASE_REFS_PERMITIDOS") or REF_POR_DEFECTO).strip()
    refs = frozenset(r.strip() for r in crudo.split(",") if r.strip())
    if not refs or any(not PATRON_REF.match(r) for r in refs):
        raise ErrorGuarda("QTPILLO_SUPABASE_REFS_PERMITIDOS: cada ref son 20 letras minusculas")
    return refs


def validar_ref(entorno: Mapping[str, str]) -> str:
    ref = (entorno.get("SUPABASE_PROJECT_REF") or "").strip()
    if not PATRON_REF.match(ref):
        raise ErrorGuarda("SUPABASE_PROJECT_REF ausente o con formato invalido")
    if ref not in refs_permitidos(entorno):
        raise ErrorGuarda("SUPABASE_PROJECT_REF no esta entre los refs permitidos: se detiene")
    return ref


@dataclass(frozen=True, repr=False)
class ConexionAdmin:
    """URL de administración validada. ``url`` nunca se imprime; ``repr`` omite todo lo sensible."""

    url: str
    host: str
    puerto: int
    usuario: str
    base: str
    ref: str
    es_pooler: bool
    sslmode: str | None

    def __repr__(self) -> str:  # pragma: no cover - defensa contra impresiones accidentales
        return f"ConexionAdmin(host={enmascarar_host(self.host)!r}, usuario={self.usuario!r})"


def validar_url_admin(url: str | None, ref: str) -> ConexionAdmin:
    """Acepta solo una URL del usuario ``postgres`` del proyecto ``ref`` en un host de Supabase con TLS."""
    if not url or not url.strip():
        raise ErrorGuarda("falta la URL de administracion (SUPABASE_POOL o SUPABASE_DB_URL en el entorno)")
    try:
        partes = urlsplit(url.strip())
    except ValueError as exc:
        raise ErrorGuarda("URL de administracion no analizable") from exc
    if partes.scheme not in ("postgres", "postgresql"):
        raise ErrorGuarda("URL de administracion: esquema no soportado")
    host = (partes.hostname or "").lower()
    usuario = partes.username or ""
    es_pooler = host.endswith(SUFIJO_POOLER)
    hosts_directos = (f"db.{ref}.supabase.co", f"{ref}.supabase.co")
    if not es_pooler and host not in hosts_directos:
        raise ErrorGuarda("URL de administracion: el host no pertenece al proyecto permitido")
    if usuario not in ("postgres", f"postgres.{ref}"):
        raise ErrorGuarda("URL de administracion: el usuario debe ser postgres del proyecto")
    if es_pooler and usuario != f"postgres.{ref}":
        raise ErrorGuarda("URL de administracion: el usuario del pooler no corresponde al ref permitido")
    consulta = parse_qs(partes.query)
    sslmode = consulta.get("sslmode", [None])[0]
    if sslmode is not None and sslmode not in SSLMODES_TLS:
        raise ErrorGuarda("URL de administracion: TLS requerido (sslmode require, verify-ca o verify-full)")
    try:
        puerto = partes.port or 5432
    except ValueError as exc:
        raise ErrorGuarda("URL de administracion: puerto invalido") from exc
    base = (partes.path or "/postgres").lstrip("/") or "postgres"
    return ConexionAdmin(url.strip(), host, puerto, usuario, base, ref, es_pooler, sslmode)


def enmascarar_host(host: str) -> str:
    """``aws-0-us-east-2.pooler.supabase.com`` → ``aws-***.pooler.supabase.com``; solo para registros."""
    etiquetas = host.split(".")
    if len(etiquetas) < 3:
        return "***"
    return ".".join([etiquetas[0][:4] + "***", *etiquetas[1:]])


def mensaje_seguro(exc: BaseException) -> str:
    """Clase, SQLSTATE y primera línea del error sin ningún fragmento ``password=``."""
    primera = (str(exc).splitlines() or [""])[0]
    primera = re.sub(r"password=\S+", "password=***", primera)
    sqlstate = getattr(exc, "sqlstate", None)
    return f"{type(exc).__name__}{f'[{sqlstate}]' if sqlstate else ''}: {primera}"


# -----------------------------------------------------------------------------
# URL del rol y archivo de salida
# -----------------------------------------------------------------------------
def construir_url_rol(
    rol: str, contrasena: str, *, via: str, ref: str, pooler_host: str | None = None, puerto: int = 5432
) -> str:
    """URL de conexión del rol. Pooler Supavisor: usuario ``<rol>.<ref>``; directo: ``db.<ref>.supabase.co``."""
    if via == "pooler":
        if not pooler_host or not pooler_host.lower().endswith(SUFIJO_POOLER):
            raise ErrorGuarda("via pooler: falta un host *.pooler.supabase.com (--pooler-host o URL admin del pooler)")
        if puerto not in PUERTOS_POOLER:
            raise ErrorGuarda(f"via pooler: el puerto debe ser uno de {PUERTOS_POOLER}")
        usuario, host = f"{rol}.{ref}", pooler_host.lower()
    elif via == "directo":
        usuario, host = rol, f"db.{ref}.supabase.co"
    else:
        raise ErrorGuarda(f"via desconocida: {via!r}")
    return f"postgresql://{quote(usuario, safe='')}:{quote(contrasena, safe='')}@{host}:{puerto}/postgres?sslmode=require"


def huella_url(url: str) -> str:
    return hashlib.sha256(url.encode("utf-8")).hexdigest()[:8]


def raiz_repositorio(desde: Path) -> Path | None:
    """Raíz git que contiene ``desde``; None si git no está o la ruta no es un repositorio."""
    try:
        resultado = subprocess.run(
            ["git", "-C", str(desde), "rev-parse", "--show-toplevel"],
            capture_output=True, text=True, check=False, timeout=15,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if resultado.returncode != 0 or not resultado.stdout.strip():
        return None
    return Path(resultado.stdout.strip()).resolve()


def ignorado_por_git(ruta: Path, raiz: Path) -> bool:
    try:
        resultado = subprocess.run(
            ["git", "-C", str(raiz), "check-ignore", "-q", "--", str(ruta)],
            capture_output=True, text=True, check=False, timeout=15,
        )
    except (OSError, subprocess.SubprocessError):
        return False
    return resultado.returncode == 0


def validar_salida(
    ruta: Path, raiz: Path | None, *, ignorado: Callable[[Path, Path], bool] = ignorado_por_git
) -> Path:
    """Ruta absoluta del archivo de salida: fuera del repo, o un ``.env.*.local`` que git ignora."""
    ruta = ruta.expanduser().resolve()
    if ruta.exists() and ruta.is_dir():
        raise ErrorGuarda("--salida debe ser un archivo, no una carpeta")
    if not ruta.parent.is_dir():
        raise ErrorGuarda("--salida: la carpeta destino no existe")
    if raiz is not None and (ruta == raiz or raiz in ruta.parents):
        if not PATRON_ENV_LOCAL.match(ruta.name):
            raise ErrorGuarda("--salida dentro del repositorio: solo se admite un archivo .env.<nombre>.local ignorado por git")
        if not ignorado(ruta, raiz):
            raise ErrorGuarda("--salida dentro del repositorio y git no lo ignora: se detiene")
    return ruta


def restringir_permisos(ruta: Path) -> str | None:
    """0600 en POSIX; en Windows deja la ACL solo al usuario actual. Devuelve un aviso si no pudo."""
    try:
        os.chmod(ruta, stat.S_IRUSR | stat.S_IWUSR)
    except OSError as exc:
        return f"no se pudo ajustar el modo del archivo: {exc.__class__.__name__}"
    if os.name != "nt":
        return None
    usuario = os.environ.get("USERNAME")
    if not usuario:
        return "ACL de Windows no ajustada: falta USERNAME"
    dominio = os.environ.get("USERDOMAIN")
    cuenta = f"{dominio}\\{usuario}" if dominio else usuario
    try:
        concedido = subprocess.run(
            ["icacls", str(ruta), "/grant:r", f"{cuenta}:F"], capture_output=True, text=True, check=False, timeout=30
        )
        if concedido.returncode != 0:
            return "ACL de Windows no ajustada: icacls no pudo conceder el acceso al usuario actual"
        herencia = subprocess.run(
            ["icacls", str(ruta), "/inheritance:r"], capture_output=True, text=True, check=False, timeout=30
        )
        if herencia.returncode != 0:
            return "ACL de Windows parcialmente ajustada: no se pudo quitar la herencia"
    except (OSError, subprocess.SubprocessError):
        return "ACL de Windows no ajustada: icacls no disponible"
    return None


def escribir_variable(ruta: Path, variable: str, valor: str) -> str | None:
    """Fija ``VARIABLE=valor`` en un archivo .env (crea, reemplaza o añade) con escritura atómica y permisos restrictivos."""
    if not re.fullmatch(r"[A-Z][A-Z0-9_]*", variable):
        raise ErrorGuarda(f"nombre de variable invalido: {variable!r}")
    if any(c in valor for c in "\r\n"):
        raise ErrorGuarda("el valor no puede contener saltos de linea")
    lineas = ruta.read_text(encoding="utf-8").splitlines() if ruta.exists() else []
    patron = re.compile(rf"^\s*(export\s+)?{re.escape(variable)}=")
    nueva = f"{variable}={valor}"
    resultado: list[str] = []
    reemplazada = False
    for linea in lineas:
        if patron.match(linea):
            if not reemplazada:
                resultado.append(nueva)
                reemplazada = True
            continue
        resultado.append(linea)
    if not reemplazada:
        resultado.append(nueva)
    temporal = ruta.with_name(ruta.name + ".tmp")
    descriptor = os.open(temporal, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as archivo:
        archivo.write("\n".join(resultado) + "\n")
    aviso = restringir_permisos(temporal)
    os.replace(temporal, ruta)
    return aviso or restringir_permisos(ruta)


# -----------------------------------------------------------------------------
# Acceso a la base (psycopg 3; importado solo aquí)
# -----------------------------------------------------------------------------
@dataclass(frozen=True)
class EstadoRol:
    login: bool
    bypassrls: bool
    superusuario: bool
    tiene_contrasena: bool | None  # None: pg_authid no legible con la credencial de administración
    verificador_scram: bool | None


def conectar_admin(conexion: ConexionAdmin) -> Any:
    import psycopg

    extra: dict[str, Any] = {} if conexion.sslmode else {"sslmode": "require"}
    return psycopg.connect(
        conexion.url, autocommit=True, connect_timeout=TIEMPO_CONEXION_S,
        application_name=APLICACION, prepare_threshold=None, **extra,
    )


def conectar_rol(url_rol: str) -> Any:
    import psycopg

    return psycopg.connect(
        url_rol, autocommit=True, connect_timeout=TIEMPO_CONEXION_S,
        application_name=APLICACION, prepare_threshold=None,
    )


def sql_alter_role(rol: str, verificador: str) -> Any:
    """``alter role <rol> with login nobypassrls password '<verificador>'`` compuesto con Identifier/Literal.

    DDL sin parámetros vinculados: PostgreSQL reconoce el literal como verificador SCRAM y lo almacena tal cual.
    """
    from psycopg import sql

    if not PATRON_VERIFICADOR.match(verificador):
        raise ValueError("solo se aplica un verificador SCRAM-SHA-256, nunca una contrasena en claro")
    return sql.SQL("alter role {} with login nobypassrls password {}").format(
        sql.Identifier(rol), sql.Literal(verificador)
    )


def estado_rol(conn: Any, rol: str) -> EstadoRol:
    import psycopg

    fila = conn.execute(
        "select rolcanlogin, rolbypassrls, rolsuper from pg_catalog.pg_roles where rolname = %s", (rol,)
    ).fetchone()
    if fila is None:
        raise ErrorEjecucion(f"el rol {rol} no existe en el proyecto: aplicar primero las migraciones")
    tiene, es_scram = None, None
    try:
        detalle = conn.execute(
            "select rolpassword is not null, coalesce(starts_with(rolpassword, 'SCRAM-SHA-256$'), false) "
            "from pg_catalog.pg_authid where rolname = %s",
            (rol,),
        ).fetchone()
        if detalle is not None:
            tiene, es_scram = bool(detalle[0]), bool(detalle[1])
    except psycopg.errors.InsufficientPrivilege:
        pass
    return EstadoRol(bool(fila[0]), bool(fila[1]), bool(fila[2]), tiene, es_scram)


def aplicar_verificador(conn: Any, rol: str, verificador: str) -> None:
    conn.execute(sql_alter_role(rol, verificador))


@dataclass(frozen=True)
class ResultadoVerificacion:
    ok: bool
    usuario: str | None
    bypassrls: bool | None
    privilegios: dict[str, str] = field(default_factory=dict)
    error: str | None = None


def verificar_como_rol(
    url_rol: str, rol: str, comprobaciones: Iterable[tuple[str, bool]] = ()
) -> ResultadoVerificacion:
    """Conecta como el rol con la credencial nueva y comprueba identidad, ``rolbypassrls`` y privilegios."""
    import psycopg

    try:
        with conectar_rol(url_rol) as conn:
            usuario = conn.execute("select current_user").fetchone()[0]
            bypass = conn.execute(
                "select rolbypassrls from pg_catalog.pg_roles where rolname = current_user"
            ).fetchone()[0]
            privilegios: dict[str, str] = {}
            for firma, esperado in comprobaciones:
                existe = conn.execute("select to_regprocedure(%s) is not null", (firma,)).fetchone()[0]
                if not existe:
                    privilegios[firma] = "no_existe"
                    continue
                tiene = conn.execute(
                    "select has_function_privilege(current_user, %s, 'EXECUTE')", (firma,)
                ).fetchone()[0]
                privilegios[firma] = "ok" if bool(tiene) is esperado else f"execute={str(tiene).lower()}"
    except psycopg.Error as exc:
        return ResultadoVerificacion(False, None, None, {}, error=type(exc).__name__)
    ok = usuario == rol and bypass is False and all(v == "ok" for v in privilegios.values())
    return ResultadoVerificacion(ok, usuario, bool(bypass), privilegios)


# -----------------------------------------------------------------------------
# Plan y ejecución
# -----------------------------------------------------------------------------
@dataclass(frozen=True)
class Plan:
    rol: str
    variable: str
    via: str
    puerto: int
    pooler_host: str | None
    admin: ConexionAdmin
    salida: Path | None
    rotar: bool
    dry_run: bool

    @property
    def host_resultante(self) -> str:
        return self.pooler_host or f"db.{self.admin.ref}.supabase.co"

    @property
    def usuario_resultante(self) -> str:
        return f"{self.rol}.{self.admin.ref}" if self.via == "pooler" else self.rol

    def descripcion(self) -> dict[str, Any]:
        """Plan sin secretos: lo que muestra ``--dry-run``."""
        return {
            "rol": self.rol,
            "via": self.via,
            "dry_run": self.dry_run,
            "ref": self.admin.ref,
            "admin_host": enmascarar_host(self.admin.host),
            "admin_usuario": self.admin.usuario,
            "usuario_resultante": self.usuario_resultante,
            "host_resultante": enmascarar_host(self.host_resultante),
            "puerto": self.puerto,
            "variable": self.variable,
            "salida": str(self.salida) if self.salida else None,
            "rotar": self.rotar,
            "sql": f'alter role "{self.rol}" with login nobypassrls password \'<verificador SCRAM-SHA-256>\'',
            "verificador_formato": f"SCRAM-SHA-256${ITERACIONES_SCRAM}:<salt b64>$<StoredKey b64>:<ServerKey b64>",
            "comprobaciones": [
                {"funcion": firma, "execute_esperado": esperado}
                for firma, esperado in COMPROBACIONES_PRIVILEGIOS[self.rol]
            ],
        }


def construir_argumentos() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="provisionar_credencial.py",
        description="Provisiona la credencial de qtpillo_api o qtpillo_simulador en el proyecto Supabase del reto "
        "con verificador SCRAM-SHA-256 calculado en el cliente. Nunca imprime secretos.",
    )
    parser.add_argument("--rol", required=True, help="qtpillo_api o qtpillo_simulador (qtpillo_worker se rechaza)")
    parser.add_argument("--via", choices=("pooler", "directo"), default="pooler",
                        help="forma de la URL resultante: pooler Supavisor (usuario <rol>.<ref>) o db.<ref>.supabase.co")
    parser.add_argument("--puerto", type=int, default=5432, help="puerto de la URL resultante (pooler: 5432 sesion, 6543 transaccion)")
    parser.add_argument("--pooler-host", default=None,
                        help="host *.pooler.supabase.com para --via pooler; por defecto el de la URL de administracion o SUPABASE_POOLER_HOST")
    parser.add_argument("--variable", default=None, help="nombre de la variable a escribir (por defecto segun el rol)")
    parser.add_argument("--salida", default=None, help="archivo .env destino, fuera del repositorio (obligatorio salvo --dry-run)")
    parser.add_argument("--rotar", action="store_true", help="permite reemplazar una contrasena existente")
    parser.add_argument("--dry-run", action="store_true", help="muestra el plan sin conectar, sin alter role y sin escribir")
    return parser


def planificar(argv: list[str], entorno: Mapping[str, str], *, raiz: Path | None) -> Plan:
    """Valida argumentos y entorno sin abrir ninguna conexión."""
    args = construir_argumentos().parse_args(argv)
    rol = validar_rol(args.rol)
    ref = validar_ref(entorno)
    admin = validar_url_admin(entorno.get("SUPABASE_POOL") or entorno.get("SUPABASE_DB_URL"), ref)
    pooler_host: str | None = None
    if args.via == "pooler":
        pooler_host = (args.pooler_host or entorno.get("SUPABASE_POOLER_HOST") or "").strip().lower() or (
            admin.host if admin.es_pooler else None
        )
        if not pooler_host or not pooler_host.endswith(SUFIJO_POOLER):
            raise ErrorGuarda("via pooler: indicar --pooler-host <region>.pooler.supabase.com (o usar una URL admin del pooler)")
        if args.puerto not in PUERTOS_POOLER:
            raise ErrorGuarda(f"via pooler: el puerto debe ser uno de {PUERTOS_POOLER}")
    variable = args.variable or ROLES_PERMITIDOS[rol]
    if not re.fullmatch(r"[A-Z][A-Z0-9_]*", variable):
        raise ErrorGuarda(f"--variable invalida: {variable!r}")
    salida: Path | None = None
    if args.salida:
        salida = validar_salida(Path(args.salida), raiz)
    elif not args.dry_run:
        raise ErrorGuarda("--salida es obligatorio: la URL resultante nunca se imprime")
    return Plan(rol, variable, args.via, args.puerto, pooler_host, admin, salida, args.rotar, args.dry_run)


def ejecutar(plan: Plan, registrar: Callable[[str], None]) -> dict[str, Any]:
    """Aplica el verificador, verifica como el rol y escribe la URL. Devuelve el resumen de stdout."""
    contrasena = generar_contrasena()
    verificador = construir_verificador_scram(contrasena)
    registrar(f"rol={plan.rol} admin_host={enmascarar_host(plan.admin.host)} via={plan.via}")
    with conectar_admin(plan.admin) as conn:
        antes = estado_rol(conn, plan.rol)
        if antes.superusuario:
            raise ErrorEjecucion(f"{plan.rol} es superusuario en el proyecto: no se provisiona")
        if antes.tiene_contrasena is not False and not plan.rotar:
            detalle = "ya tiene contrasena" if antes.tiene_contrasena else "no se pudo comprobar si tiene contrasena"
            raise ErrorGuarda(f"{plan.rol} {detalle}: rotarla exige --rotar (qtpillo_api: preguntar antes)")
        aplicar_verificador(conn, plan.rol, verificador)
        despues = estado_rol(conn, plan.rol)
        registrar(
            f"alter role aplicado: login={despues.login} bypassrls={despues.bypassrls} "
            f"verificador_scram={despues.verificador_scram if despues.verificador_scram is not None else 'no_legible'}"
        )
    if not despues.login or despues.bypassrls or despues.verificador_scram is False or despues.tiene_contrasena is False:
        raise ErrorEjecucion("el estado del rol tras alter role no es el esperado (login, nobypassrls, SCRAM)")

    url_rol = construir_url_rol(
        plan.rol, contrasena, via=plan.via, ref=plan.admin.ref, pooler_host=plan.pooler_host, puerto=plan.puerto
    )
    assert plan.salida is not None
    aviso = escribir_variable(plan.salida, plan.variable, url_rol)
    registrar(f"{plan.variable} escrita en {plan.salida} (huella {huella_url(url_rol)})")
    if aviso:
        registrar(f"aviso: {aviso}")

    verificacion = verificar_como_rol(url_rol, plan.rol, COMPROBACIONES_PRIVILEGIOS[plan.rol])
    registrar(
        "verificacion como el rol: "
        + (f"ok usuario={verificacion.usuario} bypassrls={verificacion.bypassrls} privilegios={verificacion.privilegios}"
           if verificacion.ok else
           f"FALLO usuario={verificacion.usuario} bypassrls={verificacion.bypassrls} "
           f"privilegios={verificacion.privilegios} error={verificacion.error}")
    )
    resumen = {"rol": plan.rol, "via": plan.via, "verificado": verificacion.ok, "huella_url_sha256": huella_url(url_rol)}
    if not verificacion.ok:
        raise ErrorEjecucion("la verificacion como el rol fallo; la credencial quedo aplicada y escrita en --salida", resumen)
    return resumen


def main(
    argv: list[str] | None = None,
    entorno: Mapping[str, str] | None = None,
    stdout: IO[str] | None = None,
    stderr: IO[str] | None = None,
) -> int:
    argv = sys.argv[1:] if argv is None else argv
    entorno = os.environ if entorno is None else entorno
    stdout = stdout or sys.stdout
    stderr = stderr or sys.stderr

    def registrar(mensaje: str) -> None:
        print(f"provisionar_credencial: {mensaje}", file=stderr)

    try:
        import psycopg

        errores_bd: tuple[type[BaseException], ...] = (psycopg.Error,)
    except ImportError:  # pragma: no cover - psycopg forma parte del workspace
        errores_bd = ()

    try:
        plan = planificar(argv, entorno, raiz=raiz_repositorio(Path(__file__).resolve().parent))
        if plan.dry_run:
            registrar("dry-run: sin conexion, sin alter role y sin escritura")
            print(json.dumps(plan.descripcion(), ensure_ascii=False, indent=2), file=stdout)
            return CODIGO_OK
        resumen = ejecutar(plan, registrar)
    except SystemExit as exc:  # argparse
        return CODIGO_GUARDA if exc.code not in (0, None) else CODIGO_OK
    except ErrorGuarda as exc:
        registrar(f"guarda: {exc}")
        return CODIGO_GUARDA
    except ErrorEjecucion as exc:
        registrar(f"fallo: {exc.args[0]}")
        if len(exc.args) > 1 and isinstance(exc.args[1], dict):
            print(json.dumps(exc.args[1], ensure_ascii=False), file=stdout)
        return CODIGO_FALLO
    except errores_bd as exc:
        registrar(f"fallo de base de datos: {mensaje_seguro(exc)}")
        return CODIGO_FALLO
    print(json.dumps(resumen, ensure_ascii=False), file=stdout)
    return CODIGO_OK


if __name__ == "__main__":
    sys.exit(main())
