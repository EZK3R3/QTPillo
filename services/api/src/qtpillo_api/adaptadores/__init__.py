"""Adaptadores de los puertos de `qtpillo_dominio.puertos`; sin lógica de negocio.

- `postgrest.RepositorioPostgrest`: `rpc/crear_reporte` y `rpc/registrar_acceso_evidencia` con el JWT del usuario.
- `storage.AlmacenStorage` (JWT del usuario) y `storage.FirmadorUrlsStorage` (único uso de `service_role`).
- `postgres.RepositorioPostgres`: conexión `qtpillo_api` por petición (psycopg 3); claims solo en `registrar_decision`.
- `recibos.RecibosHmac`, `firma.FirmadorEd25519`, `sellos.CalendarioOts`, `reloj.RelojSistema`, `huella.HuellaSha256`.
- `auditoria.ServicioConContexto`: completa `rol='api'`, ip y user agent; nunca rompe la petición.
"""
