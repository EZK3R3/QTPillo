# Instalación y verificación

Cómo aplicar las migraciones de `supabase/migrations/` y correr las pruebas, en local (con Docker), en el arnés (sin Docker) y en el proyecto remoto del reto, y cómo instalar y probar la aplicación web (§6).

## 0. Requisitos

| requisito | comprobación |
|---|---|
| Node ≥ 20.19 + pnpm 10.29 (raíz); Node `^22.22.3` para `apps/web` | `node -v && pnpm -v` |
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

`uv.lock` fija el entorno. `pnpm verify` valida documentación, contratos y el lector TAP; no compila ni prueba `apps/web` (§6).

## 1. Vía A: Supabase local con Docker (la definitiva)

```bash
supabase start          # levanta Postgres 17, Auth, Storage, Realtime; imprime URL y claves locales
pnpm db:reset           # aplica las 36 migraciones + seed.sql desde cero
pnpm db:test            # pruebas pgTAP de supabase/tests/
pnpm db:types           # tipos TS de los esquemas public y antifraude -> packages/contracts/generated/database.types.ts
```

Esperado tras `db:reset`, según el inventario del arnés con las 36 migraciones (no contado con un `db:reset` real): 54 tablas (45 en `public`, 9 en `antifraude`) y 0 sin RLS, 37 enums, 97 funciones, 206 políticas, 10 vistas, 4 jobs en `cron.job`, un perfil de ejecución vigente (`perfil-2026-09-v1`) y un reporte de demostración. `db:test` en verde. El diff de `database.types.ts` se commitea junto con la migración que lo produjo.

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

## 6. Aplicación web (`apps/web`)

Normativa en [`arquitectura/web.md`](arquitectura/web.md); tabla completa de comandos en [`apps/web/README.md`](../apps/web/README.md).

### 6.1 Requisitos

| requisito | comprobación |
|---|---|
| Node `^22.22.3 \|\| ^24.15.0 \|\| >=26` | `node -v`. En Windows con Node 20 por defecto, anteponer `%LOCALAPPDATA%\nvm\v22.23.2` al PATH de la sesión o `nvm use 22.23.2`; no cambiar el Node por defecto |
| pnpm 10.29.3 | `pnpm -v`; el shim puede imprimir «Unsupported engine» si corre con Node 20: es inofensivo |
| Chromium de Playwright (solo e2e) | `pnpm --filter web exec playwright install chromium` |

### 6.2 Entorno

```bash
pnpm install                                  # raíz; el postinstall de web genera src/environments/environment*.ts
cp apps/web/.env.example apps/web/.env        # completar solo valores públicos
pnpm --filter web entorno                     # regenera los environments tras editar .env
```

| variable | valor |
|---|---|
| `PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co`; vacío = la app arranca sin datos |
| `PUBLIC_SUPABASE_ANON_KEY` | clave anon/publishable del mismo proyecto |
| `PUBLIC_INGESTA_ADAPTADOR` | `rpc` (por defecto) o `api` |
| `PUBLIC_API_URL` | con `PUBLIC_INGESTA_ADAPTADOR=api`: obligatoria, `https://` (o `http://localhost` / `http://127.0.0.1` en desarrollo) y su origen en `connect-src` de `apps/web/src/index.html`; con `rpc`: opcional y, si se define, `https://` |
| `PUBLIC_POLLING_MS` | sondeo de respaldo en milisegundos (≥ 1000) |

La guarda (`scripts/generar-environment.mjs`) termina con exit 1 ante nombres de secreto, `PUBLIC_SUPABASE_URL` sin `https://`, claves con aspecto de `service_role` o una `PUBLIC_API_URL` que incumple la regla anterior; si falta el origen en `connect-src`, el mensaje indica cuál añadir. Contra Supabase local, `supabase/config.toml` habilita los inicios de sesión anónimos y admite `http://localhost:4200` como redirección de Auth.

### 6.3 Arranque y pruebas

```bash
pnpm --filter web start       # http://localhost:4200
pnpm --filter web lint
pnpm --filter web check       # node --test de scripts + contraste + build de producción + tsc
pnpm --filter web test        # Vitest
pnpm --filter web build       # apps/web/dist/web/browser
pnpm --filter web e2e:produccion   # tras build: dist con cabeceras de hosting, rutas públicas sin sesión
```

Un solo proceso de compilación a la vez sobre `apps/web`: varias suites de Vitest o builds simultáneos compiten por la caché y los forks. El gate de producción no inicia sesión ni consume la cuota; necesita Chromium de Playwright (§6.1).

### 6.4 e2e contra `qtpillo-development`

1. `apps/web/.env` con la URL y la clave anon de `qtpillo-development`.
2. `.env.web-e2e.local` en la raíz del monorepo (ignorado por git) con las credenciales de los usuarios de prueba `admin@qtpillo.dev`, `validador@qtpillo.dev` y `ciudadano@qtpillo.dev` ([HANDOVER](HANDOVER.md) §4). Nunca copiarlas a otro archivo ni imprimirlas.
3. Desde `apps/web`, con Node 22 en el PATH y pocos workers:

   ```bash
   cd apps/web
   node scripts/requerir-node.mjs
   node node_modules/@playwright/test/cli.js test --workers=2 --reporter=list
   ```

   Playwright usa por defecto la mitad de los núcleos lógicos y la suite completa puede agotar la memoria. Si hace falta, correr por grupos pasando los archivos: `inicio`, `infracciones`, `fundamentos` y `verificacion` con `--workers=2`; `acceso`, `backoffice`, `expediente`, `seguimiento` y `sesion-anonima` con `--workers=2`; `captura` con `--workers=1`. `pnpm --filter web e2e -- --workers=N` no pasa la opción a Playwright.

Máximo 3 corridas por hora (30 inicios de sesión por hora por IP). La captura crea reportes sintéticos en el remoto. Los e2e no corren en CI; el job `web` de `.github/workflows/base.yml` ejecuta `lint`, `check`, `test`, `build` y `e2e:produccion`.

### 6.5 Si algo falla

| síntoma | causa | qué hacer |
|---|---|---|
| `apps/web necesita Node ^22.22.3 …` | el `node` del PATH es otro | activar Node 22 en la sesión (§6.1) |
| `Worker exited unexpectedly` en `ng test` | forks de Vitest que tardan más de 60 s en arrancar bajo carga | no correr suites en paralelo; no subir `maxWorkers` de `vitest-base.config.ts` |
| Estados vacíos «sin configurar» en la app | `apps/web/.env` ausente o vacío | completar las variables y `pnpm --filter web entorno` |
| `/mis-reportes` indica «Actualización periódica» | Realtime no se suscribió (el remoto no tiene la migración 34) | esperado hasta el `db push`; el sondeo mantiene el estado |
| e2e omitidos | falta `.env.web-e2e.local` o no hay expedientes en revisión | leer el motivo del `skip` en la salida |
| Inicios de sesión rechazados en e2e | cuota de inicios de sesión | esperar una hora |
| Chromium «Target crashed» o workers que terminan con código 3221225794 en e2e | demasiados workers de Playwright para la memoria disponible | limitar `--workers` y correr por grupos (§6.4) |
| `generar-environment: …` | variable inválida | corregir `apps/web/.env` según el mensaje |
| `servir-dist: falta dist/web/browser/index.html` | `e2e:produccion` sin build previo | `pnpm --filter web build` y repetir |
| Estilos sin aplicar en producción y «Executing inline event handler violates … Content Security Policy» | el build volvió a inlinear CSS crítico | `optimization.styles.inlineCritical: false` en `angular.json` ([web.md](arquitectura/web.md) §10); nunca `'unsafe-inline'` en `script-src` |

### 6.6 Despliegue: cabeceras HTTP

`dist/web/browser` es estático: sirve cualquier hosting con HTTPS y fallback SPA a `index.html`. El hosting envía las cabeceras de [web.md](arquitectura/web.md) §10 (fuente: `apps/web/scripts/cabeceras-hosting.mjs`) con el `<ref>` del proyecto:

```http
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' blob: data: https://<ref>.supabase.co; connect-src 'self' https://<ref>.supabase.co wss://<ref>.supabase.co; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
Strict-Transport-Security: max-age=63072000; includeSubDomains
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Permissions-Policy: camera=(self), geolocation=(self), microphone=(), payment=(), usb=()
```

Tras desplegar: `curl -sI https://<host>/ | grep -Ei "content-security|strict-transport|x-content|referrer|permissions"`. Con el adaptador `api`, el origen de `PUBLIC_API_URL` se añade a `connect-src` en la meta y en la cabecera.
