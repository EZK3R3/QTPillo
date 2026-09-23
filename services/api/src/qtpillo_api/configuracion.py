"""Configuración de la API leída del entorno (§9 del anexo), con guardas de proyecto y sin secretos en su representación.

Las guardas viven en `qtpillo_adaptadores.configuracion` (compartidas con el servidor MCP); se aplican al cargar:
- `SUPABASE_URL` solo puede apuntar a `<ref>.supabase.co` con `ref` en `QTPILLO_SUPABASE_REFS_PERMITIDOS` o a loopback.
- `SUPABASE_API_DB_URL` solo puede apuntar a `db.<ref>.supabase.co`, al pooler de Supavisor con usuario `<rol>.<ref>`
  o a loopback; el rol de esa credencial es `qtpillo_api`.
- `QTPILLO_API_RECIBO_CLAVE` es base64 de al menos 32 bytes.
- `QTPILLO_API_CORS_ORIGENES` no admite `*`.
- `QTPILLO_JWT_ALGORITMOS` solo admite algoritmos asimétricos (defecto `ES256`); no existe secreto compartido (DA-25).
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path

from qtpillo_adaptadores.configuracion import (
    ALGORITMO_JWT_POR_DEFECTO,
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
    validar_algoritmos,
    validar_calendarios,
    validar_db_url,
    validar_origenes_cors,
    validar_refs,
    validar_url_supabase,
)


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
            f"jwt_algoritmos={self.jwt_algoritmos!r})"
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

        return cls(
            supabase_url=validar_url_supabase(requerido("SUPABASE_URL"), refs),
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


__all__ = [
    "ALGORITMOS_ASIMETRICOS",
    "Configuracion",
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
