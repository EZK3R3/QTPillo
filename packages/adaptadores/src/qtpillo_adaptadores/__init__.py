"""Adaptadores compartidos por `services/api` y `services/mcp` (DA-49): implementaciones de los puertos de `qtpillo_dominio`.

- `postgres.RepositorioPostgres`: conexión `qtpillo_api` (psycopg 3); `con_pool(dsn, LimitesConexion)` para los servicios
  (pool acotado, `connect_timeout` y `statement_timeout` por transacción); claims solo en las decisiones.
- `rechazos.RegistroRechazos`: rechazos de credenciales por dirección antes de la base y auditoría agregada.
- `traduccion`: errores de la base → `ErrorDominio` por prefijo en lista blanca y SQLSTATE.
- `jwt.VerificadorJwt` / `jwt.JwksEstatico`: JWT de Supabase Auth con JWKS (ES256), `aud`, `iss` y `exp`.
- `firma.FirmadorEd25519`, `sellos.CalendarioOts`, `reloj.RelojSistema`, `huella.HuellaSha256`.
- `configuracion`: guardas de URL de Supabase, de la base, de orígenes, calendarios y algoritmos.

No importa `qtpillo_api` ni `qtpillo_mcp`: cada servicio compone su aplicación con estas piezas. Ninguno usa la clave de servicio de Supabase: la conexión es siempre el rol `qtpillo_api`.
"""
