"""Transporte HTTP de QTPillo (FastAPI) sobre los casos de uso de `qtpillo_dominio`.

Aquí viven la autenticación (JWT de Supabase verificado con JWKS, api keys de integración), los adaptadores de los
puertos del dominio (PostgREST y Storage con el JWT del usuario, psycopg como `qtpillo_api`, HMAC de recibos, Ed25519,
calendario OTS) y las siete rutas de `/v1`. Ninguna decisión de negocio se toma en este paquete.
"""

__version__ = "0.1.0"

__all__ = ["__version__"]
