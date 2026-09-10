# Arnés local de migraciones (sin Docker)

Aplica `supabase/migrations/` + `supabase/seed.sql` y corre `supabase/tests/` sobre **cualquier PostgreSQL 17** (por ejemplo el instalado en Windows), emulando lo que aporta Supabase. Existe porque `supabase start` exige Docker y hay máquinas del equipo donde no arranca. **No sustituye a `supabase db reset` + `supabase test db`**: los complementa cuando no hay Docker.

## Uso

```bash
# desde la raíz del repo, en Git Bash
PGPASSWORD=<contraseña de postgres> infra/pg-harness/run.sh            # migraciones ×3 (idempotencia) + seed ×2
PGPASSWORD=<contraseña de postgres> infra/pg-harness/run.sh --tests    # además, las pruebas pgTAP
PGPASSWORD=<contraseña de postgres> infra/pg-harness/run.sh --keep     # conserva la base qtpillo_harness para inspeccionarla
```

Variables opcionales: `PGHOST`, `PGPORT`, `PGUSER`, `HARNESS_DB`, `HARNESS_PASSES`, `PYTHON`. `--tests` necesita Python con las dependencias de `uv.lock` (`jsonschema`). Usar `PYTHON=.venv/bin/python` en Linux/macOS o la ruta absoluta de `.venv/Scripts/python.exe` en Windows. La primera ejecución con `--tests` descarga pgTAP 1.3.3 a `infra/pg-harness/.cache/` (ignorado por git) y lo carga como SQL plano en el esquema `tap`.

Solo admite `localhost`, `127.0.0.1` o `::1` y nombres `qtpillo_harness` / `qtpillo_harness_<sufijo>`. La base indicada se recrea; utilizar un clúster local dedicado. Los roles son globales: el lote 25 anula las contraseñas de `qtpillo_worker` y `qtpillo_api`; no ejecutar contra un clúster usado por servicios QTPillo en funcionamiento.

El proceso sale con error si una migración, una consulta, una aserción, el plan TAP o la validación JSON falla. Conserva las salidas por archivo en `.cache/work/`. `test_tap.py` prueba planes incompletos, duplicados, fallos SQL y aserciones fallidas.

Antes del rollback de cada prueba, exporta las columnas JSON sujetas a contratos y las valida con `jsonschema` contra los mismos contratos canónicos. Esto comprueba las fixtures persistidas, pero no sustituye el rechazo transaccional de `pg_jsonschema`: sus 21 pruebas negativas se omiten explícitamente mediante `qtpillo.harness=true`; en Supabase real se ejecutan.

## Qué emula (`stubs.sql`) y qué sustituye (`adapt.sed`)

| pieza de Supabase | en el arnés | consecuencia |
|---|---|---|
| roles `anon`, `authenticated`, `service_role` | roles reales `nologin` | la RLS por rol se ejercita de verdad (`set local role …` + `request.jwt.claims`) |
| `auth.users`, `auth.uid()`, `auth.jwt()` | tabla y funciones equivalentes | los triggers y políticas que leen la sesión funcionan |
| `storage.buckets`, `storage.objects`, `storage.foldername()` | tablas y función equivalentes | las políticas de Storage se crean y se prueban; no hay objetos binarios |
| `cron.schedule/unschedule` | tabla `cron.job` + funciones | los 4 jobs quedan registrados; **no se ejecutan solos** |
| `net.http_delete` | devuelve un `request_id` y registra `status 200` | la retención y su reconciliación cierran el ciclo sin red |
| `vault.decrypted_secrets`, `vault.create_secret` | tabla + función, con dos secretos de mentira | `vault_secreto()` funciona |
| `pgcrypto` | **real** (viene con PostgreSQL) | hashes de custodia y del aviso legal son los verdaderos |
| PostGIS | `geography`/`geometry` → `text`; `st_makepoint` devuelve `'lon lat'`; `st_contains` devuelve `true` para cualquier polígono no nulo | el geofence asigna la primera ciudad activa a cualquier punto; `latitud`/`longitud` generadas sí son correctas |
| pgvector | `vector(768)` → `text`; índice HNSW → btree; `<=>` devuelve siempre 1 | `buscar_near_duplicates` nunca encuentra vecinos |
| `pg_jsonschema` | `json_matches_schema` devuelve `true` | **los CHECK de esquema JSON no se verifican**: un JSON malformado pasa |
| `pgtap` | cargado como SQL en el esquema `tap` | `plan`, `is`, `throws_ok`, `policies_are`… disponibles |

## Qué NO queda verificado (y lo verifica `supabase db reset` + `supabase test db`)

1. La instalación real de las extensiones `with schema extensions` (es lo primero que puede fallar en Supabase).
2. La semántica de PostGIS: geofence real por polígono, índices GiST.
3. pgvector: tipo, índice HNSW, distancia coseno real.
4. `pg_jsonschema`: los casos negativos de los CHECK de esquema.
5. `pg_cron` ejecutando los jobs y `pg_net` llamando a la Storage API.
6. El comportamiento de PostgREST sobre el esquema `antifraude` expuesto.

Al reportar resultados, separar siempre «verificado en Supabase» de «verificado en el arnés».

## Trampas conocidas

- `psql` en Windows toma `client_encoding` del codepage de la consola y cambia según cómo se redirige la salida; el script exporta `PGCLIENTENCODING=UTF8` siempre.
- Una función definida en dos migraciones con firmas distintas deja dos sobrecargas tras reaplicar; el arnés lo detecta porque aplica las migraciones tres veces.
- `convert_to()` es STABLE: no sirve en columnas generadas (usar `extensions.digest(text, text)`).
- Una función `language sql` resuelve referencias al crearse; si la tabla nace en un lote posterior, usar `plpgsql`.
