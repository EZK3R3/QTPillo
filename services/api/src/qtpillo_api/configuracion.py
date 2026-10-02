"""Configuración de la API leída del entorno (§9 del anexo), con guardas de proyecto y sin secretos en su representación.

Las guardas viven en `qtpillo_adaptadores.configuracion` (compartidas con el servidor MCP); se aplican al cargar:
- `SUPABASE_URL` solo puede apuntar a `<ref>.supabase.co` con `ref` en `QTPILLO_SUPABASE_REFS_PERMITIDOS` o a loopback.
- `SUPABASE_API_DB_URL` solo puede apuntar a `db.<ref>.supabase.co`, al pooler de Supavisor con usuario `<rol>.<ref>`
  o a loopback; el rol de esa credencial es `qtpillo_api`.
- `QTPILLO_API_RECIBO_CLAVE` es base64 de al menos 32 bytes.
- `QTPILLO_API_CORS_ORIGENES` no admite `*`.
- `QTPILLO_JWT_ALGORITMOS` solo admite algoritmos asimétricos (defecto `ES256`); no existe secreto compartido (DA-25).
- Asistente: `QTPILLO_ASISTENTE_HABILITADO` (defecto 0: responde la guía sin IA); habilitado exige `INNTI_DEV_API_KEY`.
  `QTPILLO_ASISTENTE_BASE_URL` (defecto `https://litellm.quipux.com/v1`) solo admite hosts de `HOSTS_APROBADOS_INNTI`
  por HTTPS; loopback solo cuando `SUPABASE_URL` también es loopback (entorno local). Modelo, razonamiento y límites
  tienen valores por defecto y rangos acotados.
- Voz (DA-74): `QTPILLO_VOZ_HABILITADA` (defecto 1) y `QTPILLO_VOZ_MODELO` (defecto
  `/app/modelos/voz/es_ES-carlfm-x_low.onnx`; la configuración de Piper es `<modelo>.json`), un archivo `.onnx` cuyo
  nombre es el de la voz (letras, dígitos, punto, guion y guion bajo, hasta 64). Hilos (2) × concurrencia (1) no pasan
  de `MAX_NUCLEOS_VOZ`; cola, espera, topes y límites de costo tienen valores por defecto y rangos acotados;
  `QTPILLO_VOZ_MAX_CARACTERES` no pasa de 300, el `maxLength` de `voz_solicitud.v1`, y `QTPILLO_VOZ_MAX_NORMALIZADOS`
  no pasa de 600. Que el modelo exista no se comprueba aquí: sin él la API arranca y `GET /v1/voz` dice
  `disponible: false`.
- Protección (`LimitesProteccion`): originales por sesión y por dirección por hora, verificaciones por dirección por
  minuto con su caché, y rechazos de api key por dirección y ventana, cada uno con defecto y rango acotado.
- Ficha integrada (DA-96): `QTPILLO_REGISTROS_PROVEEDOR` (defecto y único valor admitido hoy `simulado`; cualquier otro
  aborta el arranque) y `QTPILLO_REGISTROS_SEMILLA` (entero 0..2147483647, defecto 3027) del proveedor simulado.
- Conexiones a la base (`qtpillo_adaptadores.postgres.LimitesConexion`): `QTPILLO_DB_POOL_*`,
  `QTPILLO_DB_CONNECT_TIMEOUT_SEGUNDOS` y `QTPILLO_DB_STATEMENT_TIMEOUT_MS`, compartidas con el servidor MCP.
"""

from __future__ import annotations

import os
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

from qtpillo_adaptadores.configuracion import (
    ALGORITMO_JWT_POR_DEFECTO,
    URL_INNTI_POR_DEFECTO,
    ALGORITMOS_ASIMETRICOS,
    HOST_POR_DEFECTO,
    HOSTS_LOOPBACK,
    LONGITUD_MINIMA_CLAVE_RECIBO,
    NIVEL_LOG_POR_DEFECTO,
    NIVELES_LOG,
    ORIGEN_POR_DEFECTO,
    PUERTO_POR_DEFECTO,
    REF_POR_DEFECTO,
    ErrorConfiguracion,
    decodificar_clave_recibo,
    es_loopback,
    validar_algoritmos,
    validar_calendarios,
    validar_db_url,
    validar_origenes_cors,
    validar_refs,
    validar_url_innti,
    validar_url_supabase,
)
from qtpillo_adaptadores.innti import MODELO_POR_DEFECTO, RAZONAMIENTO_POR_DEFECTO, RAZONAMIENTOS
from qtpillo_adaptadores.postgres import LimitesConexion
from qtpillo_adaptadores.registros_simulados import (
    NOMBRE_PROVEEDOR as PROVEEDOR_REGISTROS_POR_DEFECTO,
    PROVEEDORES_REGISTROS,
    SEMILLA_MAXIMA,
    SEMILLA_POR_DEFECTO,
)

PATRON_MODELO_ASISTENTE = re.compile(r"^[A-Za-z0-9._:/-]{1,60}$")
PATRON_NOMBRE_VOZ = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
MODELO_VOZ_POR_DEFECTO = "/app/modelos/voz/es_ES-carlfm-x_low.onnx"
# La voz nunca ocupa todos los núcleos del VPS (4 vCPU compartidos con el worker): hilos × concurrencia ≤ 2.
MAX_NUCLEOS_VOZ = 2
VERDADEROS = frozenset({"1", "true", "si", "sí", "yes", "on"})
FALSOS = frozenset({"", "0", "false", "no", "off"})
# variable → (defecto, mínimo, máximo)
LIMITES_ASISTENTE = {
    "QTPILLO_ASISTENTE_MENSAJES_POR_VENTANA": (20, 1, 1000),
    "QTPILLO_ASISTENTE_VENTANA_MINUTOS": (10, 1, 1440),
    "QTPILLO_ASISTENTE_CONCURRENCIA": (6, 1, 200),
    "QTPILLO_ASISTENTE_GLOBAL_POR_MINUTO": (60, 1, 10000),
    "QTPILLO_ASISTENTE_DIARIO": (1500, 1, 1_000_000),
}
# variable → (defecto, mínimo, máximo), en el orden de los campos de `ConfiguracionVoz` tras `habilitada` y `modelo`
LIMITES_VOZ = {
    "QTPILLO_VOZ_HILOS": (2, 1, 2),
    "QTPILLO_VOZ_CONCURRENCIA": (1, 1, 2),
    "QTPILLO_VOZ_EN_ESPERA": (4, 0, 16),
    "QTPILLO_VOZ_EN_CURSO_POR_IDENTIDAD": (2, 1, 4),
    "QTPILLO_VOZ_ESPERA_SEGUNDOS": (8, 1, 30),
    "QTPILLO_VOZ_MAX_CARACTERES": (300, 1, 300),
    "QTPILLO_VOZ_MAX_NORMALIZADOS": (600, 50, 600),
    "QTPILLO_VOZ_MAX_FRASES": (6, 1, 8),
    "QTPILLO_VOZ_CARACTERES_POR_VENTANA": (15_000, 1_000, 1_000_000),
    "QTPILLO_VOZ_VENTANA_SEGUNDOS": (600, 10, 86_400),
    "QTPILLO_VOZ_CARACTERES_POR_MINUTO": (6_000, 1_000, 1_000_000),
}
# variable → (defecto, mínimo, máximo), en el orden de los campos de `LimitesProteccion`
LIMITES_PROTECCION = {
    "QTPILLO_API_ORIGINALES_POR_HORA": (30, 1, 10_000),
    "QTPILLO_API_ORIGINALES_POR_HORA_IP": (120, 1, 100_000),
    "QTPILLO_API_ORIGINALES_GLOBAL_POR_MINUTO": (300, 1, 100_000),
    "QTPILLO_API_CLIPS_POR_HORA": (6, 1, 1_000),
    "QTPILLO_API_CLIPS_POR_HORA_IP": (20, 1, 10_000),
    "QTPILLO_API_CLIPS_GLOBAL_POR_MINUTO": (20, 1, 10_000),
    "QTPILLO_API_VERIFICACION_POR_MINUTO": (30, 1, 10_000),
    "QTPILLO_API_VERIFICACION_GLOBAL_POR_MINUTO": (600, 1, 100_000),
    "QTPILLO_API_VERIFICACION_CACHE_SEGUNDOS": (30, 0, 300),
    "QTPILLO_API_RECHAZOS_POR_VENTANA": (20, 1, 10_000),
    "QTPILLO_API_RECHAZOS_VENTANA_SEGUNDOS": (60, 10, 3_600),
    "QTPILLO_API_RECHAZOS_AUDITADOS_POR_MINUTO": (600, 1, 100_000),
    "QTPILLO_API_AVISOS_MANUALES_POR_VENTANA": (200, 1, 100_000),
    "QTPILLO_API_AVISOS_MANUALES_VENTANA_SEGUNDOS": (600, 10, 86_400),
    "QTPILLO_API_AVISOS_MANUALES_GLOBAL_POR_MINUTO": (300, 1, 100_000),
}


@dataclass(frozen=True)
class LimitesAsistente:
    """Límites del asistente en memoria del proceso: por identidad, concurrencia, presupuesto global por minuto y
    respuestas con IA por día (hora de Bogotá; al agotarse responde la guía sin IA)."""

    mensajes_por_ventana: int = 20
    ventana_minutos: int = 10
    concurrencia: int = 6
    global_por_minuto: int = 60
    diario: int = 1500


@dataclass(frozen=True)
class ConfiguracionVoz:
    """Voz de QTPillo (DA-74): modelo Piper en ONNX; hilos de ONNX Runtime y síntesis simultáneas (su producto no pasa
    de `MAX_NUCLEOS_VOZ`); cola acotada, espera máxima para empezar y peticiones en curso por identidad; topes de lo
    recibido y de lo que se lee (caracteres normalizados y frases); y límites de costo por identidad y del proceso."""

    habilitada: bool = True
    modelo: Path = Path(MODELO_VOZ_POR_DEFECTO)
    hilos: int = 2
    concurrencia: int = 1
    en_espera: int = 4
    en_curso_por_identidad: int = 2
    espera_segundos: int = 8
    max_caracteres: int = 300
    max_normalizados: int = 600
    max_frases: int = 6
    caracteres_por_ventana: int = 15_000
    ventana_segundos: int = 600
    caracteres_por_minuto: int = 6_000

    @property
    def ruta_configuracion(self) -> Path:
        """`<modelo>.json`, la configuración de Piper que acompaña al modelo."""
        return self.modelo.with_name(f"{self.modelo.name}.json")

    @property
    def nombre(self) -> str:
        """Nombre de la voz: el del archivo sin `.onnx` (`es_ES-carlfm-x_low`); nunca la ruta."""
        return self.modelo.stem


@dataclass(frozen=True)
class LimitesProteccion:
    """Límites en memoria del proceso de las rutas que tocan Storage o la base sin otra cuota previa.

    Originales: `originales_por_hora` por `sub` del JWT (también anónimo), `originales_por_hora_ip` por dirección y
    `originales_global_por_minuto` en el proceso (429 `limite_originales`). Clips de vídeo, con cupo propio:
    `clips_por_hora`, `clips_por_hora_ip` y `clips_global_por_minuto` (429 `limite_clips`). Verificación pública:
    `verificacion_por_minuto` por dirección y `verificacion_global_por_minuto` en el proceso (429
    `limite_verificacion`), con una caché de `verificacion_cache_segundos` (0 la apaga) por número de expediente.
    Rechazos de api key en `/v1/integracion/*` (`RegistroRechazos`): `rechazos_por_ventana` por dirección en
    `rechazos_ventana_segundos` antes del 429 `limite_llamadas` y `rechazos_auditados_por_minuto` filas con dirección
    por minuto en `auditoria_log` (el exceso va a una fila agregada sin dirección). Avisos salientes:
    `avisos_manuales_por_ventana` envíos manuales por validador en `avisos_manuales_ventana_segundos` y
    `avisos_manuales_global_por_minuto` en el proceso (429 `limite_llamadas`)."""

    originales_por_hora: int = 30
    originales_por_hora_ip: int = 120
    originales_global_por_minuto: int = 300
    clips_por_hora: int = 6
    clips_por_hora_ip: int = 20
    clips_global_por_minuto: int = 20
    verificacion_por_minuto: int = 30
    verificacion_global_por_minuto: int = 600
    verificacion_cache_segundos: int = 30
    rechazos_por_ventana: int = 20
    rechazos_ventana_segundos: int = 60
    rechazos_auditados_por_minuto: int = 600
    avisos_manuales_por_ventana: int = 200
    avisos_manuales_ventana_segundos: int = 600
    avisos_manuales_global_por_minuto: int = 300


@dataclass(frozen=True, repr=False)
class Configuracion:
    """Valores ya validados. Los secretos (`anon_key`, `service_role_key`, `db_url`, `recibo_clave`) no aparecen en `repr`."""

    supabase_url: str
    supabase_anon_key: str = field(repr=False)
    supabase_service_role_key: str = field(repr=False)
    supabase_api_db_url: str = field(repr=False)
    recibo_clave: bytes = field(repr=False)
    firma_privada_path: Path | None = None
    ots_calendars: tuple[str, ...] = ()
    cors_origenes: tuple[str, ...] = (ORIGEN_POR_DEFECTO,)
    host: str = HOST_POR_DEFECTO
    port: int = PUERTO_POR_DEFECTO
    log_level: str = NIVEL_LOG_POR_DEFECTO
    refs_permitidos: frozenset[str] = frozenset({REF_POR_DEFECTO})
    jwt_algoritmos: tuple[str, ...] = (ALGORITMO_JWT_POR_DEFECTO,)
    asistente_habilitado: bool = False
    asistente_base_url: str = URL_INNTI_POR_DEFECTO
    asistente_modelo: str = MODELO_POR_DEFECTO
    asistente_razonamiento: str = RAZONAMIENTO_POR_DEFECTO
    innti_api_key: str = field(default="", repr=False)
    asistente_limites: LimitesAsistente = LimitesAsistente()
    voz: ConfiguracionVoz = ConfiguracionVoz()
    proteccion: LimitesProteccion = LimitesProteccion()
    postgres: LimitesConexion = LimitesConexion()
    registros_proveedor: str = PROVEEDOR_REGISTROS_POR_DEFECTO
    registros_semilla: int = SEMILLA_POR_DEFECTO

    @property
    def asistente_configurado(self) -> bool:
        """El motor Innti se crea solo si el asistente está habilitado y hay clave."""
        return self.asistente_habilitado and bool(self.innti_api_key)

    @property
    def asistente_permite_loopback(self) -> bool:
        """El gateway puede ser loopback solo en un entorno local (Supabase también en loopback)."""
        return es_loopback(urlsplit(self.supabase_url).hostname)

    @property
    def jwks_url(self) -> str:
        return f"{self.supabase_url}/auth/v1/.well-known/jwks.json"

    @property
    def jwt_issuer(self) -> str:
        return f"{self.supabase_url}/auth/v1"

    def __repr__(self) -> str:
        return (
            f"Configuracion(supabase_url={self.supabase_url!r}, firma_privada_path={self.firma_privada_path!r}, "
            f"ots_calendars={self.ots_calendars!r}, cors_origenes={self.cors_origenes!r}, host={self.host!r}, "
            f"port={self.port}, log_level={self.log_level!r}, refs_permitidos={sorted(self.refs_permitidos)!r}, "
            f"jwt_algoritmos={self.jwt_algoritmos!r}, asistente_configurado={self.asistente_configurado}, "
            f"asistente_modelo={self.asistente_modelo!r}, voz_habilitada={self.voz.habilitada}, "
            f"voz={self.voz.nombre!r}, proteccion={self.proteccion!r}, postgres={self.postgres!r}, "
            f"registros_proveedor={self.registros_proveedor!r})"
        )

    __str__ = __repr__

    @classmethod
    def desde_entorno(cls, entorno: Mapping[str, str] | None = None) -> Configuracion:
        env = os.environ if entorno is None else entorno

        def requerido(nombre: str) -> str:
            valor = (env.get(nombre) or "").strip()
            if not valor:
                raise ErrorConfiguracion(f"{nombre}: obligatoria")
            return valor

        refs = validar_refs(env.get("QTPILLO_SUPABASE_REFS_PERMITIDOS"))
        ruta_firma = (env.get("QTPILLO_FIRMA_PRIVADA_PATH") or "").strip()
        try:
            puerto = int((env.get("QTPILLO_API_PORT") or str(PUERTO_POR_DEFECTO)).strip())
        except ValueError as exc:
            raise ErrorConfiguracion("QTPILLO_API_PORT: entero entre 1 y 65535") from exc
        if not 1 <= puerto <= 65535:
            raise ErrorConfiguracion("QTPILLO_API_PORT: entero entre 1 y 65535")
        nivel = (env.get("QTPILLO_API_LOG_LEVEL") or NIVEL_LOG_POR_DEFECTO).strip().upper()
        if nivel not in NIVELES_LOG:
            raise ErrorConfiguracion("QTPILLO_API_LOG_LEVEL: DEBUG, INFO, WARNING o ERROR")
        host = (env.get("QTPILLO_API_HOST") or HOST_POR_DEFECTO).strip()
        if not host or any(caracter.isspace() for caracter in host):
            raise ErrorConfiguracion("QTPILLO_API_HOST: nombre de host o direccion")

        supabase_url = validar_url_supabase(requerido("SUPABASE_URL"), refs)
        habilitado = _booleano(env, "QTPILLO_ASISTENTE_HABILITADO")
        clave_innti = (env.get("INNTI_DEV_API_KEY") or "").strip()
        if habilitado and not clave_innti:
            raise ErrorConfiguracion("INNTI_DEV_API_KEY: obligatoria con QTPILLO_ASISTENTE_HABILITADO=1")
        modelo = (env.get("QTPILLO_ASISTENTE_MODELO") or MODELO_POR_DEFECTO).strip()
        if not PATRON_MODELO_ASISTENTE.fullmatch(modelo):
            raise ErrorConfiguracion("QTPILLO_ASISTENTE_MODELO: identificador de modelo de 1 a 60 caracteres")
        razonamiento = (env.get("QTPILLO_ASISTENTE_RAZONAMIENTO") or RAZONAMIENTO_POR_DEFECTO).strip().lower()
        if razonamiento not in RAZONAMIENTOS:
            raise ErrorConfiguracion("QTPILLO_ASISTENTE_RAZONAMIENTO: minimal, low, medium o high")
        base_url = validar_url_innti(
            env.get("QTPILLO_ASISTENTE_BASE_URL") or URL_INNTI_POR_DEFECTO,
            permitir_loopback=es_loopback(urlsplit(supabase_url).hostname),
        )
        limites = LimitesAsistente(*(_entero(env, nombre, *rango) for nombre, rango in LIMITES_ASISTENTE.items()))
        voz = ConfiguracionVoz(
            _booleano(env, "QTPILLO_VOZ_HABILITADA", defecto=True),
            _modelo_voz(env.get("QTPILLO_VOZ_MODELO")),
            *(_entero(env, nombre, *rango) for nombre, rango in LIMITES_VOZ.items()),
        )
        if voz.hilos * voz.concurrencia > MAX_NUCLEOS_VOZ:
            raise ErrorConfiguracion(
                f"QTPILLO_VOZ_HILOS x QTPILLO_VOZ_CONCURRENCIA: como mucho {MAX_NUCLEOS_VOZ} nucleos para la voz"
            )
        if voz.max_normalizados < voz.max_caracteres:
            raise ErrorConfiguracion("QTPILLO_VOZ_MAX_NORMALIZADOS: no menor que QTPILLO_VOZ_MAX_CARACTERES")
        proteccion = LimitesProteccion(*(_entero(env, nombre, *rango) for nombre, rango in LIMITES_PROTECCION.items()))
        proveedor_registros = (env.get("QTPILLO_REGISTROS_PROVEEDOR") or PROVEEDOR_REGISTROS_POR_DEFECTO).strip().lower()
        if proveedor_registros not in PROVEEDORES_REGISTROS:
            raise ErrorConfiguracion("QTPILLO_REGISTROS_PROVEEDOR: " + " o ".join(sorted(PROVEEDORES_REGISTROS)))
        semilla_registros = _entero(env, "QTPILLO_REGISTROS_SEMILLA", SEMILLA_POR_DEFECTO, 0, SEMILLA_MAXIMA)

        return cls(
            supabase_url=supabase_url,
            supabase_anon_key=requerido("SUPABASE_ANON_KEY"),
            supabase_service_role_key=requerido("SUPABASE_SERVICE_ROLE_KEY"),
            supabase_api_db_url=validar_db_url(requerido("SUPABASE_API_DB_URL"), refs),
            recibo_clave=decodificar_clave_recibo(requerido("QTPILLO_API_RECIBO_CLAVE")),
            firma_privada_path=Path(ruta_firma) if ruta_firma else None,
            ots_calendars=validar_calendarios(env.get("OTS_CALENDARS")),
            cors_origenes=validar_origenes_cors(env.get("QTPILLO_API_CORS_ORIGENES")),
            host=host,
            port=puerto,
            log_level=nivel,
            refs_permitidos=refs,
            jwt_algoritmos=validar_algoritmos(env.get("QTPILLO_JWT_ALGORITMOS")),
            asistente_habilitado=habilitado,
            asistente_base_url=base_url,
            asistente_modelo=modelo,
            asistente_razonamiento=razonamiento,
            innti_api_key=clave_innti,
            asistente_limites=limites,
            voz=voz,
            proteccion=proteccion,
            postgres=LimitesConexion.desde_entorno(env),
            registros_proveedor=proveedor_registros,
            registros_semilla=semilla_registros,
        )

    @classmethod
    def para_documentacion(cls) -> Configuracion:
        """Valores ficticios de forma valida (loopback) para exportar OpenAPI sin entorno ni red."""
        return cls(
            supabase_url="http://127.0.0.1:54321",
            supabase_anon_key="anon-documentacion",
            supabase_service_role_key="service-role-documentacion",
            supabase_api_db_url="postgresql://qtpillo_api:documentacion@127.0.0.1:54322/postgres",
            recibo_clave=b"\x00" * LONGITUD_MINIMA_CLAVE_RECIBO,
        )


def _booleano(env: Mapping[str, str], nombre: str, *, defecto: bool = False) -> bool:
    valor = (env.get(nombre) or "").strip().lower()
    if not valor:
        return defecto
    if valor in VERDADEROS:
        return True
    if valor in FALSOS:
        return False
    raise ErrorConfiguracion(f"{nombre}: 1 o 0")


def _modelo_voz(valor: str | None) -> Path:
    """Ruta del `.onnx` de la voz; el nombre del archivo es el de la voz. El mensaje de error no repite la ruta."""
    texto = (valor or "").strip() or MODELO_VOZ_POR_DEFECTO
    ruta = Path(texto)
    if "\x00" in texto or ruta.suffix.lower() != ".onnx" or not PATRON_NOMBRE_VOZ.fullmatch(ruta.stem):
        raise ErrorConfiguracion(
            "QTPILLO_VOZ_MODELO: ruta a un archivo .onnx cuyo nombre tenga solo letras, digitos, punto, guion o guion "
            "bajo (hasta 64)"
        )
    return ruta


def _entero(env: Mapping[str, str], nombre: str, defecto: int, minimo: int, maximo: int) -> int:
    texto = (env.get(nombre) or "").strip()
    if not texto:
        return defecto
    try:
        valor = int(texto)
    except ValueError:
        raise ErrorConfiguracion(f"{nombre}: entero entre {minimo} y {maximo}") from None
    if not minimo <= valor <= maximo:
        raise ErrorConfiguracion(f"{nombre}: entero entre {minimo} y {maximo}")
    return valor


__all__ = [
    "ALGORITMOS_ASIMETRICOS",
    "LIMITES_ASISTENTE",
    "LIMITES_PROTECCION",
    "LIMITES_VOZ",
    "MAX_NUCLEOS_VOZ",
    "MODELO_VOZ_POR_DEFECTO",
    "LimitesAsistente",
    "LimitesProteccion",
    "Configuracion",
    "ConfiguracionVoz",
    "ErrorConfiguracion",
    "HOSTS_LOOPBACK",
    "LONGITUD_MINIMA_CLAVE_RECIBO",
    "ORIGEN_POR_DEFECTO",
    "REF_POR_DEFECTO",
    "decodificar_clave_recibo",
    "validar_algoritmos",
    "validar_calendarios",
    "validar_db_url",
    "validar_origenes_cors",
    "validar_refs",
    "validar_url_supabase",
]
