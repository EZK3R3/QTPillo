# Instalación y verificación del modelo de datos

Cómo aplicar las migraciones de `supabase/migrations/` y correr las pruebas, en local (con Docker), en el arnés (sin Docker) y en el proyecto remoto del reto.

## 0. Requisitos

| requisito | comprobación |
|---|---|
| Node 20 + pnpm 10 | `node -v && pnpm -v` |
| Supabase CLI | `supabase --version` (actualizar solo entre lotes) |
| Docker Desktop (solo para la vía A) | `docker ps` responde |
| PostgreSQL 17 local (solo para la vía B) | `psql --version` y el servicio `postgresql-x64-17` corriendo |
| Python 3.13 + uv (servicios) | `uv --version` |

`pnpm install --frozen-lockfile` en la raíz deja los scripts `db:*` disponibles. Para Python:

```bash
python -m pip install uv==0.12.12
python -m uv sync --frozen --all-packages --all-extras
pnpm verify
```

`uv.lock` fija el entorno. Los servicios todavía son scaffolding; `pnpm verify` valida la base, no afirma que exista una aplicación funcionando.

## 1. Vía A: Supabase local con Docker (la definitiva)

```bash
supabase start          # levanta Postgres 17, Auth, Storage, Realtime; imprime URL y claves locales
pnpm db:reset           # aplica las 30 migraciones + seed.sql desde cero
pnpm db:test            # pruebas pgTAP de supabase/tests/
pnpm db:types           # tipos TS de los esquemas public y antifraude -> packages/contracts/generated/database.types.ts
```

Esperado tras `db:reset`: 49 tablas (40 en `public`, 9 en `antifraude`), 36 enums, 10 vistas, 4 jobs en `cron.job`, un perfil de ejecución vigente (`perfil-2026-09-v1`) y un reporte de demostración. `db:test` en verde. El diff de `database.types.ts` se commitea junto con la migración que lo produjo.

## 2. Vía B: arnés sobre PostgreSQL local (sin Docker)

```bash
PGPASSWORD=<contraseña de postgres> pnpm db:harness          # migraciones ×3 (idempotencia) + seed ×2 + inventario
PGPASSWORD=<contraseña de postgres> pnpm db:harness:test     # además, las pruebas pgTAP
```

El arnés emula Auth, Storage, pg_cron, pg_net y Vault, y sustituye PostGIS, pgvector y `pg_jsonschema` por stubs. Lo que **no** verifica está en [`infra/pg-harness/README.md`](../infra/pg-harness/README.md): geofence real, índice HNSW, validación real de los JSON Schema, ejecución real de jobs. Al reportar, separar siempre «verificado en Supabase» de «verificado en el arnés».

En Windows usar Git Bash (no el `bash.exe` de WSL sin distribución configurada). Para usar el entorno creado con uv desde PowerShell:

```powershell
$env:PYTHON = "$((Get-Location).Path)/.venv/Scripts/python.exe"
# Establecer PGPASSWORD localmente sin guardarlo en el repositorio.
& 'C:/Program Files/Git/bin/bash.exe' infra/pg-harness/run.sh --tests
```

En Linux/macOS: `PYTHON=.venv/bin/python PGPASSWORD=<contraseña> bash infra/pg-harness/run.sh --tests`. Solo se aceptan hosts loopback y bases `qtpillo_harness` o `qtpillo_harness_<sufijo>`; esas bases se recrean. Usar un PostgreSQL de desarrollo dedicado: los roles son globales al clúster y las migraciones modifican los dos roles QTPillo.

## 3. Flujo de un cambio de esquema

1. `pnpm db:new <NN>_<tema>` crea `supabase/migrations/<ts>_<NN>_<tema>.sql`; cabecera de plantilla (lote, depende de, idempotente).
2. Escribir SQL idempotente. Una correctiva puede redefinir una función; su definición vigente es la última aplicada. No modificar la migración original.
3. `pnpm db:reset` (o `db:harness`) hasta verde → test pgTAP del lote en `supabase/tests/` → `pnpm db:types`.
4. Commit con migración, test y tipos juntos. Revisión de la otra persona.
5. **Nunca** editar una migración ya aplicada: un cambio es siempre una migración correctiva nueva.

## 4. Vía C: proyecto remoto de Supabase

Solo la persona designada, una a la vez, y únicamente sobre el proyecto del reto.

El proyecto `qtpillo-development` ya está instalado: consultar [verificación del 2026-09-10](VERIFICACION-SUPABASE-2026-09-10.md). No recrearlo ni volver a sembrarlo. Los siguientes comandos también sirven para futuras migraciones, comprobando primero el historial.

```bash
supabase login
supabase link --project-ref <ref>       # pide la contraseña de la BD; guardarla en el gestor del equipo
supabase migration list                 # el remoto debe salir vacío la primera vez
pnpm db:push:dry                        # leer la salida
pnpm db:push
pnpm db:list                            # local y remoto deben coincidir
supabase gen types typescript --linked --schema public --schema antifraude > packages/contracts/generated/database.types.ts
```

Después, en el Dashboard: **Settings → API → Exposed schemas**: añadir `antifraude`. Por el MCP de Supabase: `get_advisors` de seguridad (ninguna tabla sin RLS) y de rendimiento.

Pasos operativos que no viajan en migraciones:

| paso | cómo | por qué |
|---|---|---|
| Secretos en Vault | `select vault.create_secret('<service_role_key>', 'service_role_key'); select vault.create_secret('<url>', 'supabase_url');` | `ejecutar_retencion()` los lee para borrar objetos vía `pg_net`; ninguna migración contiene una credencial |
| Contraseñas de servicios | `alter role qtpillo_worker password '<nueva>';` y `alter role qtpillo_api password '<otra>';` | el lote 25 anula contraseñas preexistentes; provisionar valores distintos y seguros DESPUÉS de aplicar migraciones |
| Clave Ed25519 | generar el par fuera del repo; insertar solo la pública en `claves_firma`; la privada en `QTPILLO_FIRMA_PRIVADA_PATH` | rotar = insertar otra fila |
| Comprobar `bypassrls` | `select rolname, rolbypassrls from pg_roles where rolname in ('postgres','qtpillo_worker');` | el worker debe salir `false` |

`db push` no aplica `seed.sql`, y así debe ser: los catálogos normativos y el perfil de ejecución son migraciones de datos; el seed es solo demostración.

En Supabase alojado, `postgres` no es superusuario ni propietario de `storage.objects`: no intentar cambiar metadatos de esa tabla administrada. Las pruebas que usan roles de servicio preparan membresía y acceso a pgTAP dentro de su propia transacción y los revierten al terminar. Si falta Docker para `supabase test db --linked`, el informe de verificación describe la ejecución equivalente mediante `psql` sobre extensiones reales.

Las funciones nuevas requieren GRANT explícito: desde el lote 31 se revoca EXECUTE predeterminado global y por esquema para `PUBLIC`, `anon` y `authenticated`. Mantener ese cierre y acompañar cada RPC nuevo con su prueba de acceso permitido y denegado.

## 5. Si algo falla

| síntoma | causa | qué hacer |
|---|---|---|
| `docker ps` no conecta | Docker Desktop no está corriendo o necesita interacción (WSL) | abrirlo a mano; `wsl --update` como administrador; mientras tanto, vía B |
| `create extension … with schema extensions` falla en `db reset` | la imagen local no trae esa extensión en `extensions` | probar sin `with schema extensions` y anotarlo en `modelo-datos.md` |
| `WIN1252 … no tiene equivalente en UTF8` | `psql` en Windows toma el codepage de la consola | `export PGCLIENTENCODING=UTF8` (el arnés ya lo hace; `supabase db reset` no lo sufre) |
| Un test pgTAP falla | es información | leer la aserción: cada una dice qué garantía protege |
| `db push` reporta divergencia | alguien empujó antes | parar; reconciliar con `migration list` |
| `permission denied for function app_rol` | un `revoke all on all functions` posterior borró un grant | re-conceder en el lote de grants (patrón del lote 14) |

Prohibido siempre: editar una migración aplicada; DDL/DML por el SQL Editor sobre el remoto; `db push --include-seed`; aplicar a un proyecto que no sea el del reto; poner una credencial en una migración.
