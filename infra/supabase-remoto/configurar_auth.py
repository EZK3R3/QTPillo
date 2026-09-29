#!/usr/bin/env python3
"""Configura Auth del proyecto Supabase del reto: SMTP propio, contraseñas, límites y correos en español.

Qué garantiza
- Solo actúa sobre el proyecto del reto. ``SUPABASE_PROJECT_REF`` debe estar en ``QTPILLO_SUPABASE_REFS_PERMITIDOS``
  (por defecto, solo ``tbfavkyhghnxzjtbtedt``); si no, termina con código 2 antes de abrir ninguna conexión.
- El estado deseado es el del repositorio: ``supabase/config.toml`` (el mismo que usa ``supabase start``), los
  asuntos y las plantillas de ``supabase/templates/`` y las variables ``SMTP_*`` del entorno. Lo único que no sale
  de ``config.toml`` es lo que la CLI no expone: exigir la contraseña actual para cambiarla y los orígenes de
  producción que Auth admite como redirección.
- Idempotente: compara con el estado remoto (GET) y envía solo lo que cambia; una segunda corrida dice «sin
  cambios». ``uri_allow_list`` se amplía por unión y nunca pierde una URL del remoto.
- Orden fijo: PATCH 1 (SMTP, seguridad, límites y redirecciones) → GET de comprobación → PATCH 2 (asuntos,
  plantillas y avisos) → GET con la huella sha256 de cada plantilla. El plan gratuito rechaza las plantillas sin
  SMTP propio, así que un PATCH 1 fallido o sin comprobar detiene la corrida.
- Nunca muestra secretos: la clave SMTP aparece como «(definida)», las plantillas como sha256[:12], y ni la clave
  ni el token de acceso llegan a stdout, stderr, al respaldo, a un ``repr`` ni al mensaje de un error.
- Antes de modificar, deja un respaldo JSON sin secretos con el valor previo de cada clave del alcance, fuera
  del repositorio (por defecto en el directorio temporal del usuario).
- ``--verificar-dns`` solo lee DNS por HTTPS (Cloudflare) para comprobar que el dominio del remitente está listo
  para Resend: DKIM y, en ``send`` o ``rsend`` (directos o por CNAME), un MX y un SPF; DMARC informativo. No llama
  a Supabase ni propone registros en un nombre que ya es CNAME.

Uso
    configurar_auth.py [--dry-run] [--solo smtp|plantillas|todo] [--respaldo RUTA]
    configurar_auth.py --verificar-dns

Entorno: ``SUPABASE_PROJECT_REF``, ``SUPABASE_ACCESS_TOKEN`` y, si el alcance incluye SMTP, ``SMTP_HOST``,
``SMTP_PORT``, ``SMTP_USER``, ``SMTP_PASS``, ``SMTP_REMITENTE`` y ``SMTP_NOMBRE`` (``source scripts/entorno.sh
auth``). Opcional: ``QTPILLO_SUPABASE_REFS_PERMITIDOS``.

Códigos de salida: 0 aplicado, sin cambios o dry-run · 1 fallo remoto o de comprobación · 2 guarda o uso (sin red).
"""
from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import hashlib
import hmac
import json
import os
import re
import subprocess
import sys
import tempfile
import tomllib
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import IO, Any

import httpx

REF_POR_DEFECTO = "tbfavkyhghnxzjtbtedt"
PATRON_REF = re.compile(r"^[a-z]{20}$")
API_BASE = "https://api.supabase.com"
DOH_URL = "https://cloudflare-dns.com/dns-query"
TIEMPO_ESPERA_S = 30.0
AGENTE = "qtpillo-configurar-auth"
PUERTOS_SMTP = (465, 587, 2465, 2587)
DOMINIO_POR_DEFECTO = "qtpillo.com"

# Orígenes a los que Auth puede redirigir: la web pasa como redirección el origen desnudo y la plantilla fija la
# página. Se unen a los del remoto; nunca se quita ninguno.
ORIGENES_PERMITIDOS: tuple[str, ...] = (
    "https://app.qtpillo.com",
    "https://app.qtpillo.com/**",
    "https://backoffice.qtpillo.com",
    "https://backoffice.qtpillo.com/**",
    "http://localhost:4200",
    "http://localhost:4200/**",
)

# Solo remoto (la CLI no expone la clave): cambiar la contraseña exige la actual. GoTrue exime la cuenta que aún no
# tiene contraseña y toda sesión abierta con un código o un enlace de correo (AMR otp, magiclink o recovery).
EXIGIR_CONTRASENA_ACTUAL = True

# Tipo de plantilla en config.toml → (clave del asunto, clave del contenido) en la Management API.
PLANTILLAS: Mapping[str, tuple[str, str]] = {
    "confirmation": ("mailer_subjects_confirmation", "mailer_templates_confirmation_content"),
    "recovery": ("mailer_subjects_recovery", "mailer_templates_recovery_content"),
    "email_change": ("mailer_subjects_email_change", "mailer_templates_email_change_content"),
    "magic_link": ("mailer_subjects_magic_link", "mailer_templates_magic_link_content"),
    "invite": ("mailer_subjects_invite", "mailer_templates_invite_content"),
    "reauthentication": ("mailer_subjects_reauthentication", "mailer_templates_reauthentication_content"),
}
# Tipo de aviso en config.toml → (clave de activación, clave del asunto, clave del contenido).
AVISOS: Mapping[str, tuple[str, str, str]] = {
    "password_changed": (
        "mailer_notifications_password_changed_enabled",
        "mailer_subjects_password_changed_notification",
        "mailer_templates_password_changed_notification_content",
    ),
    "email_changed": (
        "mailer_notifications_email_changed_enabled",
        "mailer_subjects_email_changed_notification",
        "mailer_templates_email_changed_notification_content",
    ),
}
CLAVES_CONTENIDO = frozenset(
    [contenido for _, contenido in PLANTILLAS.values()] + [contenido for _, _, contenido in AVISOS.values()]
)
# `password_requirements` de config.toml → `password_required_characters` de la API. Solo se admite el valor
# vigente (sin reglas de composición, DA-76).
REQUISITOS_CONTRASENA: Mapping[str, str] = {"": ""}

PATRON_HOST = re.compile(
    r"^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$"
)
# El mismo patrón que la Management API exige a smtp_admin_email.
PATRON_CORREO = re.compile(
    r"^(?!\.)(?!.*\.\.)[A-Za-z0-9_'+.-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$"
)
PATRON_DURACION = re.compile(r"^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$")
PATRON_HEX64 = re.compile(r"^[0-9a-f]{64}$")

CODIGO_OK = 0
CODIGO_FALLO = 1
CODIGO_GUARDA = 2

TransporteHttp = httpx.BaseTransport | None


class ErrorGuarda(Exception):
    """Entorno, argumentos o archivos fuera de las guardas: código 2. Las de entorno, argumentos y archivos del
    repositorio cortan antes de la red; ninguna guarda deja un PATCH enviado."""

    codigo = CODIGO_GUARDA


class ErrorRemoto(Exception):
    """Fallo de la API, de la red o de la comprobación posterior: código 1."""

    codigo = CODIGO_FALLO


class Secreto:
    """Valor sensible que nunca se muestra: ``str``, ``repr`` y ``format`` devuelven «(definida)»."""

    __slots__ = ("_valor",)

    def __init__(self, valor: str) -> None:
        self._valor = valor

    def revelar(self) -> str:
        return self._valor

    def __str__(self) -> str:
        return "(definida)"

    def __repr__(self) -> str:
        return "Secreto('(definida)')"

    def __format__(self, especificacion: str) -> str:
        return format(str(self), especificacion)


# -----------------------------------------------------------------------------
# Entorno y guardas (sin red)
# -----------------------------------------------------------------------------
@dataclass(frozen=True)
class Smtp:
    host: str
    puerto: int
    usuario: str
    clave: Secreto
    remitente: str
    nombre: str


@dataclass(frozen=True)
class Entorno:
    ref: str
    token: Secreto
    smtp: Smtp | None


def refs_permitidos(entorno: Mapping[str, str]) -> frozenset[str]:
    crudo = (entorno.get("QTPILLO_SUPABASE_REFS_PERMITIDOS") or REF_POR_DEFECTO).strip()
    refs = frozenset(r.strip() for r in crudo.split(",") if r.strip())
    if not refs or any(not PATRON_REF.match(r) for r in refs):
        raise ErrorGuarda("QTPILLO_SUPABASE_REFS_PERMITIDOS: cada ref son 20 letras minúsculas")
    return refs


def validar_ref(entorno: Mapping[str, str]) -> str:
    ref = (entorno.get("SUPABASE_PROJECT_REF") or "").strip()
    if not PATRON_REF.match(ref):
        raise ErrorGuarda("SUPABASE_PROJECT_REF ausente o con formato inválido")
    if ref not in refs_permitidos(entorno):
        raise ErrorGuarda("SUPABASE_PROJECT_REF no está entre los refs permitidos: se detiene sin conectar")
    return ref


def _texto_de_una_linea(nombre: str, valor: str | None) -> str:
    texto = (valor or "").strip()
    if any(c in texto for c in "\r\n\x00"):
        raise ErrorGuarda(f"{nombre} no puede contener saltos de línea")
    return texto


def validar_puerto_smtp(crudo: str | None) -> int:
    texto = (crudo or "").strip()
    if not texto.isdigit() or int(texto) not in PUERTOS_SMTP:
        raise ErrorGuarda(f"SMTP_PORT debe ser uno de {', '.join(map(str, PUERTOS_SMTP))}")
    return int(texto)


def leer_entorno(entorno: Mapping[str, str], *, necesita_smtp: bool) -> Entorno:
    """Valida el ref, el token y, si hace falta, el SMTP. Nombra lo que falta, nunca un valor."""
    ref = validar_ref(entorno)
    token = _texto_de_una_linea("SUPABASE_ACCESS_TOKEN", entorno.get("SUPABASE_ACCESS_TOKEN"))
    faltan = [] if token else ["SUPABASE_ACCESS_TOKEN"]
    smtp: Smtp | None = None
    if necesita_smtp:
        nombres = ("SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_REMITENTE", "SMTP_NOMBRE")
        valores = {nombre: _texto_de_una_linea(nombre, entorno.get(nombre)) for nombre in nombres}
        faltan += [nombre for nombre in nombres if not valores[nombre]]
        if not faltan:
            if not PATRON_HOST.match(valores["SMTP_HOST"]):
                raise ErrorGuarda("SMTP_HOST debe ser un nombre de host, sin esquema ni puerto")
            if not PATRON_CORREO.match(valores["SMTP_REMITENTE"]):
                raise ErrorGuarda("SMTP_REMITENTE debe ser una dirección de correo")
            smtp = Smtp(
                host=valores["SMTP_HOST"].lower(),
                puerto=validar_puerto_smtp(valores["SMTP_PORT"]),
                usuario=valores["SMTP_USER"],
                clave=Secreto(valores["SMTP_PASS"]),
                remitente=valores["SMTP_REMITENTE"],
                nombre=valores["SMTP_NOMBRE"],
            )
    if faltan:
        raise ErrorGuarda(f"faltan variables de entorno: {' '.join(faltan)} (source scripts/entorno.sh auth)")
    return Entorno(ref=ref, token=Secreto(token), smtp=smtp)


# -----------------------------------------------------------------------------
# Estado deseado desde el repositorio (config.toml y plantillas)
# -----------------------------------------------------------------------------
@dataclass(frozen=True)
class Plantilla:
    tipo: str
    asunto: str
    ruta: Path
    contenido: str
    habilitada: bool = True


@dataclass(frozen=True)
class ConfiguracionLocal:
    ajustes: Mapping[str, Any]
    plantillas: tuple[Plantilla, ...]
    avisos: tuple[Plantilla, ...]


def raiz_del_repositorio() -> Path:
    return Path(__file__).resolve().parents[2]


def segundos_de_duracion(texto: str) -> int:
    """Duración con la sintaxis de Go que admite la CLI (``60s``, ``1m30s``, ``1h``) → segundos."""
    coincidencia = PATRON_DURACION.match(texto.strip())
    if not texto.strip() or coincidencia is None or not any(coincidencia.groups()):
        raise ErrorGuarda(f"config.toml: duración no soportada: {texto!r}")
    horas, minutos, segundos = (int(grupo or 0) for grupo in coincidencia.groups())
    return horas * 3600 + minutos * 60 + segundos


def normalizar_finales(texto: str) -> str:
    return texto.replace("\r\n", "\n").replace("\r", "\n")


def huella_plantilla(contenido: str | None) -> str:
    """sha256[:12] del contenido con finales LF y sin espacio final (lo que se compara con el remoto)."""
    return hashlib.sha256(normalizar_finales(contenido or "").rstrip().encode("utf-8")).hexdigest()[:12]


def _leer_plantilla(ruta: Path, raiz: Path, seccion: str) -> str:
    carpeta = (raiz / "supabase" / "templates").resolve()
    if carpeta not in ruta.parents:
        raise ErrorGuarda(f"config.toml: {seccion}.content_path debe estar en supabase/templates/")
    try:
        return normalizar_finales(ruta.read_bytes().decode("utf-8"))
    except FileNotFoundError as exc:
        raise ErrorGuarda(f"config.toml: {seccion}.content_path no existe: {ruta.name}") from exc
    except UnicodeDecodeError as exc:
        raise ErrorGuarda(f"{ruta.name} no es UTF-8") from exc


def _asunto(seccion: str, datos: Mapping[str, Any]) -> str:
    asunto = datos.get("subject")
    if not isinstance(asunto, str) or not asunto.strip():
        raise ErrorGuarda(f"config.toml: falta {seccion}.subject")
    if "{{" in asunto or any(c in asunto for c in "\r\n"):
        raise ErrorGuarda(f"config.toml: {seccion}.subject no admite variables ni saltos de línea")
    return asunto


def _seccion(datos: Mapping[str, Any], *ruta: str) -> Mapping[str, Any]:
    actual: Any = datos
    for parte in ruta:
        if not isinstance(actual, Mapping) or parte not in actual:
            raise ErrorGuarda(f"config.toml: falta [{'.'.join(ruta)}]")
        actual = actual[parte]
    if not isinstance(actual, Mapping):
        raise ErrorGuarda(f"config.toml: [{'.'.join(ruta)}] debe ser una tabla")
    return actual


def _valor(datos: Mapping[str, Any], seccion: str, clave: str, tipo: type) -> Any:
    valor = datos.get(clave)
    if not isinstance(valor, tipo) or (tipo is int and isinstance(valor, bool)):
        raise ErrorGuarda(f"config.toml: {seccion}.{clave} ausente o de tipo inválido")
    return valor


def leer_configuracion_local(raiz: Path) -> ConfiguracionLocal:
    """Lee ``supabase/config.toml`` con tomllib y las plantillas con la resolución de rutas de la CLI 2.84.2.

    El ``content_path`` de una plantilla es relativo a la raíz del repositorio; el de un aviso, a ``supabase/``.
    """
    archivo = raiz / "supabase" / "config.toml"
    try:
        configuracion = tomllib.loads(archivo.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise ErrorGuarda("no se encontró supabase/config.toml") from exc
    except tomllib.TOMLDecodeError as exc:
        raise ErrorGuarda(f"supabase/config.toml no es TOML válido: {exc}") from exc

    auth = _seccion(configuracion, "auth")
    correo = _seccion(configuracion, "auth", "email")
    telefono = _seccion(configuracion, "auth", "sms")
    limites = _seccion(configuracion, "auth", "rate_limit")
    requisitos = auth.get("password_requirements", "")
    if requisitos not in REQUISITOS_CONTRASENA:
        raise ErrorGuarda("config.toml: auth.password_requirements no soportado por la herramienta")
    ajustes: dict[str, Any] = {
        "external_email_enabled": _valor(correo, "auth.email", "enable_signup", bool),
        "mailer_autoconfirm": not _valor(correo, "auth.email", "enable_confirmations", bool),
        # Misma lectura que `supabase start` (GOTRUE_SMS_AUTOCONFIRM = no enable_confirmations). GoTrue combina las dos
        # autoconfirmaciones: con cualquiera activa, /signup responde 422 user_already_exists ante un correo ya
        # confirmado. `supabase config push` (CLI 2.84.2) la envía sin negar y no se usa.
        "sms_autoconfirm": not _valor(telefono, "auth.sms", "enable_confirmations", bool),
        "mailer_secure_email_change_enabled": _valor(correo, "auth.email", "double_confirm_changes", bool),
        "mailer_otp_length": _valor(correo, "auth.email", "otp_length", int),
        "mailer_otp_exp": _valor(correo, "auth.email", "otp_expiry", int),
        "smtp_max_frequency": segundos_de_duracion(_valor(correo, "auth.email", "max_frequency", str)),
        "password_min_length": _valor(auth, "auth", "minimum_password_length", int),
        "password_required_characters": REQUISITOS_CONTRASENA[requisitos],
        "rate_limit_email_sent": _valor(limites, "auth.rate_limit", "email_sent", int),
        "security_update_password_require_reauthentication": _valor(correo, "auth.email", "secure_password_change", bool),
        "security_update_password_require_current_password": EXIGIR_CONTRASENA_ACTUAL,
    }

    plantillas: list[Plantilla] = []
    for tipo in PLANTILLAS:
        seccion = f"auth.email.template.{tipo}"
        datos = _seccion(configuracion, "auth", "email", "template", tipo)
        ruta = (raiz / _valor(datos, seccion, "content_path", str)).resolve()
        plantillas.append(Plantilla(tipo, _asunto(seccion, datos), ruta, _leer_plantilla(ruta, raiz, seccion)))
    avisos: list[Plantilla] = []
    for tipo in AVISOS:
        seccion = f"auth.email.notification.{tipo}"
        datos = _seccion(configuracion, "auth", "email", "notification", tipo)
        ruta = (raiz / "supabase" / _valor(datos, seccion, "content_path", str)).resolve()
        avisos.append(Plantilla(tipo, _asunto(seccion, datos), ruta, _leer_plantilla(ruta, raiz, seccion),
                                _valor(datos, seccion, "enabled", bool)))
    return ConfiguracionLocal(ajustes, tuple(plantillas), tuple(avisos))


def lista_urls(texto: str | None) -> list[str]:
    return [url.strip() for url in (texto or "").split(",") if url.strip()]


def unir_urls(remoto: str | None, requeridas: Iterable[str] = ORIGENES_PERMITIDOS) -> str:
    """Lista del remoto en su orden, más las requeridas que falten; nunca quita ninguna."""
    actuales = lista_urls(remoto)
    return ",".join(actuales + [url for url in requeridas if url not in actuales])


def deseado_smtp(local: ConfiguracionLocal, smtp: Smtp, remoto: Mapping[str, Any]) -> dict[str, Any]:
    """Claves del PATCH 1: SMTP, seguridad, límites y redirecciones."""
    deseado: dict[str, Any] = {
        "smtp_host": smtp.host,
        "smtp_port": str(smtp.puerto),
        "smtp_user": smtp.usuario,
        "smtp_pass": smtp.clave,
        "smtp_admin_email": smtp.remitente,
        "smtp_sender_name": smtp.nombre,
    }
    deseado.update(local.ajustes)
    deseado["uri_allow_list"] = unir_urls(remoto.get("uri_allow_list"))
    return deseado


def deseado_plantillas(local: ConfiguracionLocal) -> dict[str, Any]:
    """Claves del PATCH 2: asuntos, plantillas y avisos."""
    deseado: dict[str, Any] = {}
    for plantilla in local.plantillas:
        clave_asunto, clave_contenido = PLANTILLAS[plantilla.tipo]
        deseado[clave_asunto] = plantilla.asunto
        deseado[clave_contenido] = plantilla.contenido
    for aviso in local.avisos:
        clave_activo, clave_asunto, clave_contenido = AVISOS[aviso.tipo]
        deseado[clave_activo] = aviso.habilitada
        deseado[clave_asunto] = aviso.asunto
        deseado[clave_contenido] = aviso.contenido
    return deseado


# -----------------------------------------------------------------------------
# Comparación y diff sin secretos
# -----------------------------------------------------------------------------
def huella_clave_smtp(ref: str, clave: str) -> str:
    """HMAC-SHA256 hexadecimal de la clave SMTP con el ref del proyecto como clave.

    Es la huella con la que la CLI (``config push``) compara ``smtp_pass`` con lo que devuelve el GET, que nunca
    trae la clave en claro. Si el remoto no la expone así, la clave se reenvía y se informa como no comprobable.
    """
    return hmac.new(ref.encode("utf-8"), clave.encode("utf-8"), hashlib.sha256).hexdigest()


def es_igual(clave: str, deseado: Any, remoto: Any, ref: str) -> bool:
    if clave == "smtp_pass":
        return isinstance(remoto, str) and hmac.compare_digest(remoto, huella_clave_smtp(ref, deseado.revelar()))
    if clave in CLAVES_CONTENIDO:
        return isinstance(remoto, str) and normalizar_finales(remoto).rstrip() == normalizar_finales(deseado).rstrip()
    if clave == "uri_allow_list":
        return lista_urls(remoto) == lista_urls(deseado)
    if isinstance(deseado, bool):
        return remoto is deseado
    if isinstance(deseado, int):
        return isinstance(remoto, int) and not isinstance(remoto, bool) and remoto == deseado
    if clave == "smtp_port":
        return remoto is not None and str(remoto) == deseado
    return (remoto or "") == deseado


def estado_clave_smtp(remoto: Any, ref: str, clave: Secreto) -> str:
    """Cómo está la clave SMTP en el remoto, sin mostrarla ni mostrar su huella."""
    if not remoto:
        return "(sin definir)"
    if es_igual("smtp_pass", clave, remoto, ref):
        return "(definida)"
    if isinstance(remoto, str) and PATRON_HEX64.match(remoto):
        return "(definida, distinta)"
    return "(definida, sin huella comparable)"


def mostrar(clave: str, valor: Any) -> str:
    """Representación segura de un valor para el diff y el respaldo."""
    if clave == "smtp_pass":
        return "(definida)" if valor else "(sin definir)"
    if clave in CLAVES_CONTENIDO:
        return f"sha256:{huella_plantilla(valor)}" if valor else "(vacía)"
    return json.dumps(valor, ensure_ascii=False)


@dataclass(frozen=True)
class Cambio:
    clave: str
    antes: str
    despues: str


def diferencias(deseado: Mapping[str, Any], remoto: Mapping[str, Any], ref: str) -> list[Cambio]:
    cambios: list[Cambio] = []
    for clave, valor in deseado.items():
        actual = remoto.get(clave)
        if es_igual(clave, valor, actual, ref):
            continue
        if clave == "smtp_pass":
            cambios.append(Cambio(clave, estado_clave_smtp(actual, ref, valor), "(definida)"))
        elif clave == "uri_allow_list":
            nuevas = [url for url in lista_urls(valor) if url not in lista_urls(actual)]
            cambios.append(Cambio(clave, f"{len(lista_urls(actual))} URL", "se añaden " + ", ".join(nuevas)))
        else:
            cambios.append(Cambio(clave, mostrar(clave, actual), mostrar(clave, valor)))
    return cambios


def cuerpo_patch(deseado: Mapping[str, Any], cambios: Sequence[Cambio]) -> dict[str, Any]:
    claves = {cambio.clave for cambio in cambios}
    return {clave: (valor.revelar() if isinstance(valor, Secreto) else valor)
            for clave, valor in deseado.items() if clave in claves}


def pendientes_tras_aplicar(deseado: Mapping[str, Any], remoto: Mapping[str, Any], ref: str) -> tuple[list[str], bool]:
    """Claves que el remoto aún no refleja. La clave SMTP solo se comprueba si el remoto expone su huella HMAC."""
    pendientes: list[str] = []
    clave_verificada = True
    for clave, valor in deseado.items():
        actual = remoto.get(clave)
        if clave == "smtp_pass":
            if not actual:
                pendientes.append(clave)
            elif not es_igual(clave, valor, actual, ref):
                clave_verificada = False
            continue
        if clave == "uri_allow_list":
            if not set(lista_urls(valor)) <= set(lista_urls(actual)):
                pendientes.append(clave)
            continue
        if not es_igual(clave, valor, actual, ref):
            pendientes.append(clave)
    return pendientes, clave_verificada


def huellas_remotas(remoto: Mapping[str, Any]) -> dict[str, str]:
    huellas = {tipo: huella_plantilla(remoto.get(contenido)) for tipo, (_, contenido) in PLANTILLAS.items()}
    huellas.update({tipo: huella_plantilla(remoto.get(contenido)) for tipo, (_, _, contenido) in AVISOS.items()})
    return huellas


def huellas_locales(local: ConfiguracionLocal) -> dict[str, str]:
    return {plantilla.tipo: huella_plantilla(plantilla.contenido) for plantilla in (*local.plantillas, *local.avisos)}


# -----------------------------------------------------------------------------
# Respaldo (sin secretos, fuera del repositorio)
# -----------------------------------------------------------------------------
def raiz_git(directorio: Path) -> Path | None:
    """Raíz del árbol de trabajo git que contiene ``directorio``; None si no hay git o no es un repositorio."""
    try:
        resultado = subprocess.run(
            ["git", "-C", str(directorio), "rev-parse", "--show-toplevel"],
            capture_output=True, text=True, check=False, timeout=15,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if resultado.returncode != 0 or not resultado.stdout.strip():
        return None
    return Path(resultado.stdout.strip()).resolve()


def ruta_respaldo(
    argumento: str | None, raiz: Path, ref: str, ahora: dt.datetime,
    *, repositorio: Callable[[Path], Path | None] = raiz_git,
) -> Path:
    """Archivo del respaldo: fuera del repositorio y de cualquier árbol git; nunca sobreescribe uno existente.

    Con una carpeta (o sin argumento, el directorio temporal) el nombre lleva el ref y la hora UTC. Todo se
    comprueba aquí, antes de la red; la creación exclusiva de ``escribir_respaldo`` cubre la carrera restante.
    """
    nombre = f"qtpillo-auth-respaldo-{ref}-{ahora.strftime('%Y%m%dT%H%M%SZ')}.json"
    if argumento:
        ruta = Path(argumento).expanduser().resolve()
        if ruta.is_dir():
            ruta = ruta / nombre
    else:
        ruta = Path(tempfile.gettempdir()).resolve() / nombre
    raiz = raiz.resolve()
    if ruta == raiz or raiz in ruta.parents:
        raise ErrorGuarda("--respaldo dentro del repositorio: el respaldo va fuera (por defecto, el directorio temporal)")
    if ruta.exists():
        raise ErrorGuarda("--respaldo: el archivo ya existe; elegir otro nombre o una carpeta")
    if not ruta.parent.is_dir():
        raise ErrorGuarda("--respaldo: la carpeta destino no existe")
    if repositorio(ruta.parent) is not None:
        raise ErrorGuarda("--respaldo dentro de un árbol git: elegir una carpeta fuera de cualquier repositorio")
    return ruta


def contenido_respaldo(
    remoto: Mapping[str, Any], claves: Iterable[str], ref: str, solo: str, ahora: dt.datetime
) -> dict[str, Any]:
    previos: dict[str, Any] = {}
    for clave in claves:
        valor = remoto.get(clave)
        previos[clave] = mostrar(clave, valor) if clave == "smtp_pass" else valor
    return {
        "herramienta": "infra/supabase-remoto/configurar_auth.py",
        "ref": ref,
        "creado_en": ahora.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "alcance": solo,
        "nota": "Valor previo de cada clave del alcance, para revertir con un PATCH. smtp_pass nunca se guarda.",
        "claves": previos,
    }


def escribir_respaldo(ruta: Path, datos: Mapping[str, Any]) -> None:
    """Crea el archivo (nunca lo sobreescribe) antes de cualquier PATCH."""
    try:
        descriptor = os.open(ruta, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        raise ErrorGuarda("--respaldo: el archivo ya existe; no se envió ningún PATCH") from None
    with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as archivo:
        json.dump(datos, archivo, ensure_ascii=False, indent=2)
        archivo.write("\n")


# -----------------------------------------------------------------------------
# Management API
# -----------------------------------------------------------------------------
def redactar(texto: str, secretos: Iterable[Secreto]) -> str:
    """Primera línea, sin ningún valor secreto y acotada a 300 caracteres."""
    limpio = (texto.splitlines() or [""])[0]
    for secreto in secretos:
        valor = secreto.revelar()
        if valor:
            limpio = limpio.replace(valor, "***")
    return limpio[:300]


class ClienteGestion:
    """GET y PATCH de ``/v1/projects/{ref}/config/auth``. El token solo viaja en la cabecera a api.supabase.com."""

    def __init__(self, ref: str, token: Secreto, secretos: Sequence[Secreto], transporte: TransporteHttp = None) -> None:
        self._ruta = f"/v1/projects/{ref}/config/auth"
        self._secretos = tuple(secretos)
        self._http = httpx.Client(
            base_url=API_BASE,
            transport=transporte,
            timeout=TIEMPO_ESPERA_S,
            follow_redirects=False,
            headers={"Authorization": f"Bearer {token.revelar()}", "Accept": "application/json", "User-Agent": AGENTE},
        )

    def __enter__(self) -> ClienteGestion:
        return self

    def __exit__(self, *_: object) -> None:
        self._http.close()

    def __repr__(self) -> str:
        return f"ClienteGestion(ruta={self._ruta!r})"

    def _enviar(self, operacion: str, **argumentos: Any) -> dict[str, Any]:
        try:
            respuesta = self._http.request(operacion, self._ruta, **argumentos)
        except httpx.HTTPError as exc:
            raise ErrorRemoto(f"{operacion} config/auth: {type(exc).__name__}") from None
        if respuesta.status_code >= 400:
            try:
                datos = respuesta.json()
                detalle = str(datos.get("message") or datos.get("error") or datos) if isinstance(datos, dict) else str(datos)
            except ValueError:
                detalle = respuesta.text
            raise ErrorRemoto(f"{operacion} config/auth {respuesta.status_code}: {redactar(detalle, self._secretos)}")
        try:
            datos = respuesta.json() if respuesta.content else {}
        except ValueError:
            raise ErrorRemoto(f"{operacion} config/auth: respuesta que no es JSON") from None
        if not isinstance(datos, dict):
            raise ErrorRemoto(f"{operacion} config/auth: respuesta inesperada")
        return datos

    def leer(self) -> dict[str, Any]:
        return self._enviar("GET")

    def actualizar(self, cuerpo: Mapping[str, Any]) -> dict[str, Any]:
        return self._enviar("PATCH", json=dict(cuerpo))


# -----------------------------------------------------------------------------
# DNS del remitente (DoH, solo lectura)
# -----------------------------------------------------------------------------
# Resend publica hoy, para enviar como <algo>@dominio, el DKIM en resend._domainkey y dos subdominios de envío
# (send y rsend) que el dominio suele delegar por CNAME al proveedor; el destino del CNAME publica el MX de rebotes
# y el SPF. El esquema con MX y TXT escritos directamente en el subdominio también vale. No se fija ningún valor del
# proveedor (hosts, IP ni include): basta un MX y un TXT que empiece por v=spf1.
SUBDOMINIOS_ENVIO = ("send", "rsend")
TIPOS_DNS: Mapping[str, int] = {"CNAME": 5, "MX": 15, "TXT": 16}


@dataclass(frozen=True)
class ComprobacionDns:
    nombre: str
    tipo: str
    proposito: str
    obligatoria: bool
    ok: bool
    detalle: str
    cname: tuple[str, ...] = ()


@dataclass(frozen=True)
class RespuestaDns:
    """Registros del tipo pedido al final de la cadena y la cadena de CNAME que siguió el resolutor."""

    registros: tuple[str, ...]
    cname: tuple[str, ...]


def texto_txt(dato: str) -> str:
    """Une los fragmentos entre comillas de un registro TXT (las claves DKIM llegan partidas)."""
    trozos = re.findall(r'"((?:[^"\\]|\\.)*)"', dato)
    return "".join(trozos) if trozos else dato


def _nombre_dns(nombre: str) -> str:
    return nombre.strip().rstrip(".").lower()


def consultar_doh(cliente: httpx.Client, nombre: str, tipo: str) -> RespuestaDns:
    """Consulta DoH (JSON de Cloudflare). El resolutor sigue los CNAME: la respuesta trae la cadena y, al final, los
    registros del tipo pedido. NXDOMAIN (Status 3) se trata como «sin registros», conservando el CNAME si lo hubo."""
    try:
        respuesta = cliente.get(DOH_URL, params={"name": nombre, "type": tipo}, headers={"Accept": "application/dns-json"})
    except httpx.HTTPError as exc:
        raise ErrorRemoto(f"DNS {tipo} {nombre}: {type(exc).__name__}") from None
    if respuesta.status_code != 200:
        raise ErrorRemoto(f"DNS {tipo} {nombre}: HTTP {respuesta.status_code}")
    try:
        datos = respuesta.json()
    except ValueError:
        raise ErrorRemoto(f"DNS {tipo} {nombre}: respuesta que no es JSON") from None
    estado = datos.get("Status") if isinstance(datos, dict) else None
    if estado not in (0, 3):
        raise ErrorRemoto(f"DNS {tipo} {nombre}: Status {estado}")
    respuestas = [r for r in datos.get("Answer") or [] if isinstance(r, dict)]
    cadena = tuple(_nombre_dns(str(r.get("data", ""))) for r in respuestas if r.get("type") == TIPOS_DNS["CNAME"])
    registros = tuple(str(r.get("data", "")).strip() for r in respuestas if r.get("type") == TIPOS_DNS[tipo])
    return RespuestaDns(registros, cadena)


def registros_mx(registros: Iterable[str]) -> list[str]:
    """``10 feedback.forge.rmta.net.`` → ``10 feedback.forge.rmta.net``; descarta lo que no sea «prioridad host»."""
    validos: list[str] = []
    for dato in registros:
        partes = dato.split()
        if len(partes) == 2 and partes[0].isdigit() and _nombre_dns(partes[1]):
            validos.append(f"{partes[0]} {_nombre_dns(partes[1])}")
    return validos


def _via(respuesta: RespuestaDns) -> str:
    return f"vía CNAME {' -> '.join(respuesta.cname)}: " if respuesta.cname else ""


def _falta(nombre: str, respuesta: RespuestaDns) -> str:
    """Qué hacer si falta un registro. Un nombre con CNAME no admite otros registros: lo publica el destino."""
    if respuesta.cname:
        return (f"falta: {nombre} es CNAME de {' -> '.join(respuesta.cname)}; el registro lo publica ese destino y "
                "se revisa en Resend (un nombre con CNAME no admite otros registros)")
    return "falta: revisar los registros DNS que Resend indica para el dominio"


def dominio_remitente(entorno: Mapping[str, str]) -> str:
    remitente = (entorno.get("SMTP_REMITENTE") or "").strip()
    if remitente and PATRON_CORREO.match(remitente):
        return remitente.rsplit("@", 1)[1].lower()
    return DOMINIO_POR_DEFECTO


def verificar_dns(dominio: str, transporte: TransporteHttp = None) -> list[ComprobacionDns]:
    """DKIM de Resend y, en ``send`` y ``rsend`` (directo o por CNAME), un MX y un SPF; DMARC informativo.

    Obligatorios: el DKIM y al menos un subdominio de envío con MX y SPF. Cada subdominio se informa con su
    cadena de CNAME y los valores encontrados.
    """
    with httpx.Client(transport=transporte, timeout=TIEMPO_ESPERA_S, follow_redirects=False,
                      headers={"User-Agent": AGENTE}) as cliente:
        nombre_dkim = f"resend._domainkey.{dominio}"
        dkim = consultar_doh(cliente, nombre_dkim, "TXT")
        envio = {sub: (consultar_doh(cliente, f"{sub}.{dominio}", "MX"), consultar_doh(cliente, f"{sub}.{dominio}", "TXT"))
                 for sub in SUBDOMINIOS_ENVIO}
        nombre_dmarc = f"_dmarc.{dominio}"
        dmarc = consultar_doh(cliente, nombre_dmarc, "TXT")

    comprobaciones: list[ComprobacionDns] = []
    clave_dkim = next((t for t in map(texto_txt, dkim.registros) if re.search(r"(?:^|[;\s])p=[A-Za-z0-9+/]", t)), None)
    comprobaciones.append(ComprobacionDns(
        nombre_dkim, "TXT", "DKIM de Resend", True, clave_dkim is not None,
        f"{_via(dkim)}presente" if clave_dkim else _falta(nombre_dkim, dkim), dkim.cname))

    completos: list[str] = []
    for sub, (mx, txt) in envio.items():
        nombre = f"{sub}.{dominio}"
        hosts = registros_mx(mx.registros)
        spf = next((t for t in map(texto_txt, txt.registros) if t.lower().startswith("v=spf1")), None)
        comprobaciones.append(ComprobacionDns(
            nombre, "MX", f"rebotes de {sub}", False, bool(hosts),
            f"{_via(mx)}{'; '.join(hosts)}" if hosts else _falta(nombre, mx), mx.cname))
        comprobaciones.append(ComprobacionDns(
            nombre, "TXT", f"SPF de {sub}", False, spf is not None,
            f"{_via(txt)}{spf[:200]}" if spf else _falta(nombre, txt), txt.cname))
        if hosts and spf:
            completos.append(sub)
    comprobaciones.append(ComprobacionDns(
        "{" + ",".join(SUBDOMINIOS_ENVIO) + "}." + dominio, "MX+TXT", "envío: un subdominio con MX y SPF", True,
        bool(completos), f"completos: {', '.join(completos)}" if completos else
        f"ninguno de {', '.join(SUBDOMINIOS_ENVIO)} tiene MX y SPF; revisar el dominio en Resend"))

    registro_dmarc = next((t for t in map(texto_txt, dmarc.registros) if t.upper().startswith("V=DMARC1")), None)
    comprobaciones.append(ComprobacionDns(
        nombre_dmarc, "TXT", "DMARC (informativo)", False, registro_dmarc is not None,
        f"{_via(dmarc)}{registro_dmarc}" if registro_dmarc else _falta(nombre_dmarc, dmarc), dmarc.cname))
    return comprobaciones


# -----------------------------------------------------------------------------
# Ejecución
# -----------------------------------------------------------------------------
def construir_argumentos() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="configurar_auth.py",
        description="Aplica al proyecto Supabase del reto la configuración de Auth del repositorio "
        "(SMTP propio, contraseñas, límites, redirecciones, asuntos y plantillas). Nunca imprime secretos.",
    )
    parser.add_argument("--dry-run", action="store_true", help="muestra el diff (GET) sin PATCH ni respaldo")
    parser.add_argument("--solo", choices=("smtp", "plantillas", "todo"), default="todo",
                        help="smtp = PATCH 1; plantillas = PATCH 2 (exige SMTP propio ya aplicado); todo = ambos en orden")
    parser.add_argument("--respaldo", default=None,
                        help="archivo o carpeta del respaldo previo, fuera del repositorio (por defecto, el directorio temporal)")
    parser.add_argument("--verificar-dns", action="store_true",
                        help="solo comprueba por DNS (DoH) los registros de Resend del dominio del remitente; "
                        "no llama a Supabase")
    return parser


def _escribir_diff(registrar: Callable[[str], None], titulo: str, cambios: Sequence[Cambio]) -> None:
    registrar(f"{titulo}: {len(cambios)} cambio(s)" if cambios else f"{titulo}: sin cambios")
    ancho = max((len(cambio.clave) for cambio in cambios), default=0)
    for cambio in cambios:
        registrar(f"  {cambio.clave.ljust(ancho)}  {cambio.antes} -> {cambio.despues}")


SIN_SMTP_PROPIO = "el remoto no tiene SMTP propio: las plantillas se rechazan (HTTP 400); aplicar antes --solo smtp"


def smtp_configurado(remoto: Mapping[str, Any]) -> bool:
    return bool((remoto.get("smtp_host") or "").strip())


def _comprobar(
    cliente: ClienteGestion, deseado: Mapping[str, Any], ref: str, etapa: str, registrar: Callable[[str], None]
) -> tuple[dict[str, Any], bool]:
    remoto = cliente.leer()
    pendientes, clave_verificada = pendientes_tras_aplicar(deseado, remoto, ref)
    if pendientes:
        raise ErrorRemoto(f"{etapa}: el remoto no refleja {', '.join(sorted(pendientes))}; se detiene")
    registrar(f"{etapa}: comprobado con un GET")
    return remoto, clave_verificada


def ejecutar(
    args: argparse.Namespace, entorno: Entorno, local: ConfiguracionLocal, respaldo: Path | None,
    registrar: Callable[[str], None], transporte: TransporteHttp, ahora: dt.datetime,
) -> dict[str, Any]:
    secretos = [entorno.token] + ([entorno.smtp.clave] if entorno.smtp else [])
    resumen: dict[str, Any] = {"ref": entorno.ref, "modo": "dry-run" if args.dry_run else "aplicar", "alcance": args.solo,
                               "cambios": {}, "aplicados": [], "respaldo": None}
    incluye_smtp = args.solo in ("smtp", "todo")
    incluye_plantillas = args.solo in ("plantillas", "todo")
    with ClienteGestion(entorno.ref, entorno.token, secretos, transporte) as cliente:
        remoto = cliente.leer()
        grupo_1 = deseado_smtp(local, entorno.smtp, remoto) if incluye_smtp and entorno.smtp else {}
        grupo_2 = deseado_plantillas(local) if incluye_plantillas else {}
        cambios_1 = diferencias(grupo_1, remoto, entorno.ref)
        cambios_2 = diferencias(grupo_2, remoto, entorno.ref)
        if incluye_smtp:
            _escribir_diff(registrar, "PATCH 1 (SMTP, seguridad, límites, redirecciones)", cambios_1)
            resumen["cambios"]["smtp"] = [cambio.clave for cambio in cambios_1]
        if incluye_plantillas:
            _escribir_diff(registrar, "PATCH 2 (asuntos, plantillas, avisos)", cambios_2)
            resumen["cambios"]["plantillas"] = [cambio.clave for cambio in cambios_2]
        smtp_listo = smtp_configurado(remoto) or bool(grupo_1)
        if cambios_2 and not smtp_listo:
            if args.dry_run:
                registrar(f"aviso: {SIN_SMTP_PROPIO}")
            else:
                raise ErrorRemoto(SIN_SMTP_PROPIO)
        if not cambios_1 and not cambios_2:
            registrar("sin cambios")
            resumen["huellas"] = huellas_remotas(remoto) if incluye_plantillas else {}
            return resumen
        if args.dry_run:
            registrar("dry-run: sin PATCH ni respaldo")
            resumen["huellas"] = huellas_locales(local) if incluye_plantillas else {}
            return resumen

        assert respaldo is not None
        escribir_respaldo(respaldo, contenido_respaldo(remoto, [*grupo_1, *grupo_2], entorno.ref, args.solo, ahora))
        resumen["respaldo"] = str(respaldo)
        registrar(f"respaldo sin secretos: {respaldo}")

        if cambios_1:
            cliente.actualizar(cuerpo_patch(grupo_1, cambios_1))
            registrar("PATCH 1 enviado")
            remoto, clave_verificada = _comprobar(cliente, grupo_1, entorno.ref, "PATCH 1", registrar)
            resumen["aplicados"].append("smtp")
            if not clave_verificada:
                registrar("aviso: el remoto no expone una huella comparable de smtp_pass; la clave no se pudo comprobar")
            resumen["smtp_pass"] = "comprobada" if clave_verificada else "no_comprobable"
        if grupo_2:
            cambios_2 = diferencias(grupo_2, remoto, entorno.ref)
            if cambios_2:
                if not smtp_configurado(remoto):
                    raise ErrorRemoto(SIN_SMTP_PROPIO)
                cliente.actualizar(cuerpo_patch(grupo_2, cambios_2))
                registrar("PATCH 2 enviado")
                remoto, _ = _comprobar(cliente, grupo_2, entorno.ref, "PATCH 2", registrar)
                resumen["aplicados"].append("plantillas")
            resumen["huellas"] = huellas_remotas(remoto)
            for tipo, huella in resumen["huellas"].items():
                registrar(f"  {tipo.ljust(18)} sha256:{huella}")
    resumen.setdefault("huellas", {})
    return resumen


def main(
    argv: list[str] | None = None,
    entorno: Mapping[str, str] | None = None,
    stdout: IO[str] | None = None,
    stderr: IO[str] | None = None,
    *,
    transporte: TransporteHttp = None,
    raiz: Path | None = None,
    reloj: Callable[[], dt.datetime] | None = None,
) -> int:
    argv = sys.argv[1:] if argv is None else argv
    entorno = os.environ if entorno is None else entorno
    if stdout is None or stderr is None:
        # UTF-8 como el resto de las CLI del repositorio: en Git Bash, Python escribe por una tubería con la
        # página de códigos de Windows y las tildes llegarían rotas.
        for estandar in (sys.stdout, sys.stderr):
            with contextlib.suppress(AttributeError, ValueError):
                estandar.reconfigure(encoding="utf-8", errors="backslashreplace")  # type: ignore[union-attr]
    stdout = stdout or sys.stdout
    stderr = stderr or sys.stderr
    raiz = raiz or raiz_del_repositorio()
    ahora = (reloj or (lambda: dt.datetime.now(dt.UTC)))()
    secretos: list[Secreto] = []

    def registrar(mensaje: str) -> None:
        print(f"configurar_auth: {mensaje}", file=stderr)

    try:
        try:
            args = construir_argumentos().parse_args(argv)
        except SystemExit as exc:
            return CODIGO_OK if exc.code in (0, None) else CODIGO_GUARDA

        if args.verificar_dns:
            if args.dry_run or args.solo != "todo" or args.respaldo:
                raise ErrorGuarda("--verificar-dns se usa sola")
            dominio = dominio_remitente(entorno)
            registrar(f"DNS de {dominio} por DoH (cloudflare-dns.com); no se modifica nada")
            comprobaciones = verificar_dns(dominio, transporte)
            for c in comprobaciones:
                estado = "ok   " if c.ok else ("falta" if c.obligatoria else "aviso")
                registrar(f"  {estado} {c.tipo:<6} {c.nombre}  {c.proposito}: {c.detalle}")
            listo = all(c.ok for c in comprobaciones if c.obligatoria)
            print(json.dumps({"dominio": dominio, "listo": listo,
                              "comprobaciones": [asdict(c) for c in comprobaciones]}, ensure_ascii=False, indent=2),
                  file=stdout)
            return CODIGO_OK if listo else CODIGO_FALLO

        entorno_valido = leer_entorno(entorno, necesita_smtp=args.solo in ("smtp", "todo"))
        secretos = [entorno_valido.token] + ([entorno_valido.smtp.clave] if entorno_valido.smtp else [])
        local = leer_configuracion_local(raiz)
        respaldo = None if args.dry_run else ruta_respaldo(args.respaldo, raiz, entorno_valido.ref, ahora)
        registrar(f"proyecto {entorno_valido.ref} · alcance {args.solo}{' · dry-run' if args.dry_run else ''}")
        resumen = ejecutar(args, entorno_valido, local, respaldo, registrar, transporte, ahora)
    except ErrorGuarda as exc:
        registrar(f"guarda: {redactar(str(exc), secretos)}")
        return CODIGO_GUARDA
    except ErrorRemoto as exc:
        registrar(f"fallo: {redactar(str(exc), secretos)}")
        return CODIGO_FALLO
    except Exception as exc:  # noqa: BLE001 - nunca un traceback que pueda arrastrar un valor sensible
        registrar(f"fallo inesperado: {type(exc).__name__}: {redactar(str(exc), secretos)}")
        return CODIGO_FALLO
    print(json.dumps(resumen, ensure_ascii=False, indent=2), file=stdout)
    return CODIGO_OK


if __name__ == "__main__":
    sys.exit(main())
