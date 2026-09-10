# Verificación del Supabase de desarrollo — 2026-09-10

Proyecto autorizado: **qtpillo-development**, referencia `tbfavkyhghnxzjtbtedt`, región `us-east-2`, PostgreSQL 17.6. El proyecto estaba vacío antes del despliegue. Esta evidencia corresponde al servicio alojado, con extensiones reales.

## Instalación y configuración

- Se vincularon CLI y proyecto y se comprobaron identidad, conectividad e historial antes del primer dry-run.
- Se aplicaron los lotes 01–30 y la migración correctiva **31**, mediante `supabase db push`. No se ejecutó `seed.sql`.
- Inventario: **49 tablas** (40 `public`, 9 `antifraude`), **36 enums**, **10 vistas**, **189 políticas RLS**, **4 jobs** y **3 buckets privados**.
- Extensiones reales: PostGIS 3.3.7, pgvector 0.8.2, pg_jsonschema 0.3.3, pgcrypto, pg_cron, pg_net y Vault.
- PostgREST expone `public,graphql_public,antifraude`, con límite de 1.000 filas y búsqueda adicional en `public,extensions,antifraude`.
- Vault tiene los secretos operativos `supabase_url` y `service_role_key`, provisionados fuera de migraciones.
- API y worker tienen contraseñas distintas y conexión comprobada por el pooler de sesión con TLS. Ambos mantienen `NOBYPASSRLS`, sin acceso a Vault ni ejecución de retención.
- Los tipos TypeScript proceden del esquema real: `packages/contracts/generated/database.types.ts`.

## Correcciones encontradas al desplegar

1. **Propiedad administrada de Storage.** El primer push confirmó 01–14 y revirtió 15: `COMMENT ON TABLE storage.objects` exige ser su propietario, `supabase_storage_admin`. Se eliminó únicamente esa sentencia de metadatos antes de la primera aplicación exitosa de 15; los buckets y políticas conservaron su definición. No se cambió el propietario administrado. Desde la instalación exitosa, cualquier cambio del modelo exige una migración posterior.
2. **EXECUTE heredado.** PostgreSQL concede EXECUTE a `PUBLIC` por defecto; Supabase añade concesiones a `anon` y `authenticated` por esquema. Revocar uno no cancela el otro. El lote 31 retira permisos de funciones QTPillo, repone la lista de RPC permitidos y cierra los privilegios predeterminados globales y por esquema de `postgres`. No modifica funciones de extensiones ni los esquemas administrados. La nueva regresión 22 detectó **96 fallos de 176** antes de aplicar la corrección.
3. **Pruebas portables al servicio alojado.** El test 01 comprueba identidad del tipo y modificadores sin depender del prefijo que `format_type` omite según `search_path`. Las pruebas que cambian a roles de servicio conceden membresía temporal a `postgres` y acceso al esquema de pgTAP, dentro del ROLLBACK. El helper temporal de score recibe un GRANT explícito al worker; no se reabre el DEFAULT inseguro.

## Método de prueba

Docker Desktop no está disponible; `supabase test db --linked` no pudo arrancar su contenedor pg_prove. Se ejecutaron los mismos archivos SQL con `psql` 17 contra el proyecto alojado y se validó su salida con `infra/pg-harness/tap_check.py`.

Cada archivo conserva su transacción y ROLLBACK. Inmediatamente después de `begin;`, el ejecutor añade exclusivamente:

```sql
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
set local statement_timeout = '60s';
```

`psql` se ejecuta con `-X -w -v ON_ERROR_STOP=1 -A -t`, TLS requerido y contraseña por variable de entorno; nunca en los argumentos. Se rechazan planes TAP incompletos y aserciones fallidas. No se sustituyen PostGIS, pgvector ni pg_jsonschema por stubs. Los cambios auxiliares y fixtures se revierten; las secuencias pueden avanzar aunque la transacción se revierta.

Los resultados definitivos se registran al cerrar esta verificación.

## Pruebas de acceso por conexión y HTTP

| Comprobación | Resultado |
|---|---|
| Login `qtpillo_worker` y `qtpillo_api` por pooler | Correcto; `current_user` coincide con el rol solicitado |
| `rolbypassrls` de ambos servicios | `false` |
| EXECUTE sobre retención y lector de Vault para ambos servicios | `false` |
| RPC `limites_captura`, rol `anon` | HTTP 200 |
| RPC `ejecutar_retencion(p_simular=true)`, rol `anon` | HTTP 401, SQLSTATE 42501 |
| Lectura de `antifraude.scores`, rol `anon` | HTTP 401, SQLSTATE 42501 |

## Advisors y límites

Tras el lote 31, el advisor de seguridad conserva **13 advertencias**, sin errores: 3 accesos de `anon` y 9 de `authenticated` a funciones SECURITY DEFINER expresamente autorizadas, y la ubicación de los metadatos de la extensión `pg_net` en `public`. Las funciones accesibles corresponden a verificación pública, límites de captura, identidad, perfiles y acceso auditado. No se silencian alertas ni se cambia SECURITY DEFINER para ocultarlas.

`pg_net` mantiene su instalación administrada y sus funciones en `net`; no se recrea la extensión para eliminar un aviso de ubicación de metadatos.

El advisor de rendimiento informa **64 claves foráneas sin índice de cobertura**, **38 índices sin uso** y **12 advertencias por políticas permisivas múltiples**. Se conservan para evaluar con consultas y carga representativas; una base recién creada no ofrece evidencia de uso para retirar índices. Las políticas se verifican funcionalmente mediante pgTAP. Este despliegue no acredita rendimiento de producción ni ensayos de concurrencia de un worker todavía sin implementar.

## Acceso local y siguiente desarrollo

- `.env.supabase-deploy.local`: acceso administrativo de despliegue; URI del pooler corregida y contraseña codificada para URL.
- `.env.supabase-runtime.local`: conexiones separadas de servicios y claves del proyecto. Archivo **privado, excluido de Git**. La clave de servicio solo se usa en los adaptadores Storage definidos en arquitectura; nunca en PWA ni para consultas de negocio a tablas.
- No hay claves privadas Ed25519 de expediente: se generan y custodian al implementar/desplegar la firma; su registro público se realiza mediante el procedimiento operativo.
- Los catálogos conservan sus marcadores de verificación normativa pendiente; este despliegue no certifica sus fuentes ni los plazos legales.
- La aplicación sigue siendo un esqueleto. La base permite iniciar integración y desarrollo; no implica que API, worker, MCP o PWA estén ejecutándose.

Los archivos locales de credenciales y logs no forman parte de esta evidencia versionable. Ninguna contraseña o token debe copiarse al informe, al chat ni a Git.
