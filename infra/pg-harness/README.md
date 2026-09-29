# Arnés local de migraciones (sin Docker)

Aplica `supabase/migrations/` + `supabase/seed.sql` y corre `supabase/tests/` sobre **cualquier PostgreSQL 17** (por ejemplo el instalado en Windows), emulando lo que aporta Supabase. Existe porque `supabase start` exige Docker y hay máquinas del equipo donde no arranca. **No sustituye a `supabase db reset` + `supabase test db`**: los complementa cuando no hay Docker.

## Uso

```bash
# desde la raíz del repo, en Git Bash
PGPASSWORD=<contraseña de postgres> HARNESS_PASSES=1 bash infra/pg-harness/run.sh          # migraciones + seed ×2
PGPASSWORD=<contraseña de postgres> HARNESS_PASSES=1 bash infra/pg-harness/run.sh --tests  # además, pgTAP y el loader de perfiles
PGPASSWORD=<contraseña de postgres> bash infra/pg-harness/run.sh --keep     # conserva la base qtpillo_harness para inspeccionarla
PGPASSWORD=<contraseña de postgres> HARNESS_PASSES=1 HARNESS_PRUEBAS="48_* 104_*" bash infra/pg-harness/run.sh --tests  # solo esas pruebas
```

El archivo se versiona con modo `100644`: invocarlo siempre como `bash infra/pg-harness/run.sh` (es lo que hacen `pnpm db:harness` y `pnpm db:harness:test`), no por su bit de ejecución.

Variables opcionales: `PGHOST`, `PGPORT`, `PGUSER`, `HARNESS_DB`, `HARNESS_PASSES`, `HARNESS_ORDEN`, `HARNESS_HASTA`, `HARNESS_REMOTO_ULTIMA`, `HARNESS_REMOTO_OMITIDAS`, `HARNESS_REMOTO_REPARADAS`, `HARNESS_HUELLA`, `HARNESS_PRUEBAS`, `HARNESS_POSTGIS`, `PYTHON`. `HARNESS_PRUEBAS` limita `--tests` a los archivos de `supabase/tests` cuyo nombre casa con alguno de sus patrones (separados por espacio); vacía corre todos. Sirve para iterar un lote: las migraciones se aplican completas igual y la suite entera la corre el CI (`pnpm db:reset` + `supabase test db`). `--tests` necesita Python con las dependencias de `uv.lock` (`jsonschema`). Usar `PYTHON=.venv/bin/python` en Linux/macOS o la ruta absoluta de `.venv/Scripts/python.exe` en Windows. La primera ejecución con `--tests` descarga pgTAP 1.3.3 a `infra/pg-harness/.cache/` (ignorado por git) y lo carga como SQL plano en el esquema `tap`.

Solo admite `localhost`, `127.0.0.1` o `::1` y nombres `qtpillo_harness` / `qtpillo_harness_<sufijo>`. La base indicada se recrea; utilizar un clúster local dedicado. Los roles son globales: el lote 25 anula las contraseñas de `qtpillo_worker` y `qtpillo_api`, y el lote 42 la de `qtpillo_simulador`; no ejecutar contra un clúster usado por servicios QTPillo en funcionamiento.

El proceso sale con error si una migración, una consulta, una aserción, el plan TAP, la validación JSON o la carga de un perfil falla. Conserva las salidas por archivo en `.cache/work/<HARNESS_DB>/`: dos corridas con bases distintas pueden ejecutarse a la vez sin pisarse. `test_tap.py` prueba planes incompletos, duplicados, fallos SQL y aserciones fallidas.

Con `--tests`, después de pgTAP, exporta como `qtpillo_worker` la fila de `antifraude.perfil_por_id()` de cada perfil vigente o retirado y la pasa por `qtpillo_pixelguard.perfil.cargar_perfil`, el loader del worker (`cargar_perfiles.py`). Falla si el perfil vigente no carga, si otro perfil no carga o si un modelo trae metadatos dentro de `insumos`. Los perfiles v1 y v2 se informan como «no cargable, pipeline sin bloque captura» y no hacen fallar la comprobación: sus umbrales declaran señales de captura y su pipeline, inmutable, no tiene el bloque que el loader exige desde CA3.

**Pasadas.** `HARNESS_PASSES` vale 3 por defecto, pero la comprobación se ejecuta con `HARNESS_PASSES=1`: la segunda pasada se detiene en el lote 18, que vuelve a crear `crear_reporte` con su firma original junto a la que la sustituye en el lote 96 (con `p_metadatos_captura`), y su `comment on function public.crear_reporte` sin lista de argumentos falla con `function name "public.crear_reporte" is not unique`. Detrás queda otro par conocido: la migración 23 siembra `modelos_ia` con `on conflict (clave) do update` y la 70 fija la revisión de CAT-Net y el estado de TruFor; reaplicar la 23 intentaría devolver esas filas a su semilla y `trg_modelo_publicado_inmutable` lo rechaza (`modelo_publicado_inmutable`), como corresponde a un modelo que referencian perfiles vigentes y retirados. Supabase aplica cada migración una sola vez, así que el límite es exclusivo de la reaplicación. La idempotencia de un lote nuevo se prueba con `HARNESS_PASSES=1 --keep` y reaplicando ese lote sobre la base conservada, con la copia ya adaptada que el arnés deja en `.cache/work/<HARNESS_DB>/` (`psql -X -v ON_ERROR_STOP=1 -d <HARNESS_DB> -f infra/pg-harness/.cache/work/<HARNESS_DB>/<archivo>.sql`), y comprobando que no deja sobrecargas ni cambia los permisos.

Antes del rollback de cada prueba, exporta las columnas JSON sujetas a contratos y las valida con `jsonschema` contra los mismos contratos canónicos. Esto comprueba las fixtures persistidas, pero no sustituye el rechazo transaccional de `pg_jsonschema`: sus 21 pruebas negativas se omiten explícitamente mediante `qtpillo.harness=true`; en Supabase real se ejecutan.

## Orden de aplicación y huella del catálogo

Una misma lista de migraciones puede dejar catálogos distintos según el orden en que se aplica. El arnés reproduce los dos órdenes que existen:

| variable | valores | efecto |
|---|---|---|
| `HARNESS_ORDEN` | `estandar` (por defecto) | por nombre de archivo, como `supabase db reset` |
| | `remoto` | primero las versiones ya aplicadas en el proyecto remoto y después las pendientes, cada grupo por nombre: el orden que deja `supabase db push --include-all` |
| `HARNESS_REMOTO_ULTIMA` | versión de 14 dígitos; por defecto `20260910000100` | última versión aplicada en el remoto |
| `HARNESS_REMOTO_OMITIDAS` | versiones separadas por espacio; por defecto `20260909000099`; `HARNESS_REMOTO_OMITIDAS=` (vacía) significa ninguna omitida | versiones anteriores a `HARNESS_REMOTO_ULTIMA` que el remoto aún no tiene |
| `HARNESS_REMOTO_REPARADAS` | versiones separadas por espacio; vacía por defecto | versiones que el historial remoto marca como aplicadas sin haber ejecutado su archivo (`supabase migration repair --status applied`) porque su contenido entró por otra migración; en orden remoto no se aplican nunca |
| `HARNESS_HASTA` | versión de 14 dígitos | no aplica ninguna versión posterior, en cualquiera de los dos órdenes |
| `HARNESS_HUELLA` | ruta de archivo | tras las migraciones y antes del seed, escribe ahí la huella del catálogo |

`HARNESS_REMOTO_ULTIMA` y `HARNESS_REMOTO_OMITIDAS` deben reflejar `supabase migration list` del proyecto del reto; cuando el remoto tiene todo el historial, se pasa `HARNESS_REMOTO_OMITIDAS=` y ambos órdenes coinciden.

`huella_catalogo.sql` es una consulta de solo lectura (transacción `read only`, sin cuerpos de función ni datos) que imprime una línea por objeto, ordenada con collation `C`, de `public`, `antifraude` y `storage.objects`: roles `qtpillo_worker`, `qtpillo_api` y `qtpillo_simulador` (login, bypassrls, superuser, membresías), privilegios de esquema, tablas y vistas (RLS, `force_rls`, opciones), privilegios de tabla y columna, políticas (roles, `using` y `with check` con espacios normalizados), funciones (firma, tipo, SECURITY DEFINER, configuración, EXECUTE), triggers, enums y tablas publicadas. Los privilegios se listan para `PUBLIC`, `anon`, `authenticated`, `service_role` y los tres roles de conexión; los objetos de extensiones quedan fuera. La misma consulta sirve contra el proyecto Supabase:

```bash
psql -X -w -v ON_ERROR_STOP=1 -d "<conexión>" -f infra/pg-harness/huella_catalogo.sql > huella_remoto.txt
```

Comparar los dos órdenes:

```bash
HARNESS_DB=qtpillo_harness_a HARNESS_HUELLA=huella_estandar.txt PGPASSWORD=… bash infra/pg-harness/run.sh
HARNESS_DB=qtpillo_harness_b HARNESS_ORDEN=remoto HARNESS_HUELLA=huella_remoto.txt PGPASSWORD=… bash infra/pg-harness/run.sh
diff huella_estandar.txt huella_remoto.txt            # vacío: el orden no cambia el catálogo
HARNESS_ORDEN=remoto PGPASSWORD=… bash infra/pg-harness/run.sh --tests   # pgTAP sobre el catálogo en orden remoto
```

Límites de la comparación con el remoto: el arnés sustituye `vector` por `text` (`adapt.sed`) y, en modo stubs, también `geography` y `geometry` (`adapt_postgis.sed`), así que las firmas que usan esos tipos difieren; los privilegios de esquema y de `storage.objects` que Supabase concede por su cuenta no existen en los stubs. Los roles son globales del clúster: una corrida con `HARNESS_HASTA` muestra en la sección `rol` los roles que una corrida anterior creó con migraciones posteriores.

## PostGIS: stubs o real (`HARNESS_POSTGIS`)

| valor | efecto |
|---|---|
| `stubs` (por defecto) | carga `stubs_postgis.sql` después de `stubs.sql` y aplica `adapt_postgis.sed` además de `adapt.sed`: `geography`/`geometry` pasan a `text` y las funciones de PostGIS son stubs |
| `real` | no carga `stubs_postgis.sql` ni aplica `adapt_postgis.sed`; el lote 01 crea la extensión `postgis` del clúster en el esquema `extensions`. Exige PostGIS instalado en el clúster (lo comprueba al empezar) |

El modo real sirve para lo que los stubs no pueden comprobar: validez y áreas de las geometrías de `public.territorios`, la asignación de un punto a su territorio con `st_covers`, los índices GiST y el mapa de celdas (`st_hexagongrid`). Se usa con `HARNESS_PRUEBAS` para los archivos que lo necesitan; la suite completa sigue siendo la del modo stubs, porque algunas pruebas cuentan con el geofence de los stubs (toda ciudad activa «contiene» cualquier punto). pgvector, pg_jsonschema, pg_cron, pg_net y Vault siguen emulados en ambos modos.

```bash
# PostgreSQL 17 con PostGIS en el PATH (p. ej. un clúster aislado en el puerto 5439, auth trust)
PGHOST=127.0.0.1 PGPORT=5439 PGUSER=postgres HARNESS_DB=qtpillo_harness_gis HARNESS_POSTGIS=real \
  HARNESS_PASSES=1 HARNESS_PRUEBAS="111_*" bash infra/pg-harness/run.sh --tests
```

## Qué emula (`stubs.sql`, `stubs_postgis.sql`) y qué sustituye (`adapt.sed`, `adapt_postgis.sed`)

| pieza de Supabase | en el arnés | consecuencia |
|---|---|---|
| roles `anon`, `authenticated`, `service_role` | roles reales `nologin` | la RLS por rol se ejercita de verdad (`set local role …` + `request.jwt.claims`) |
| `auth.users`, `auth.uid()`, `auth.jwt()` | tabla y funciones equivalentes | los triggers y políticas que leen la sesión funcionan |
| `storage.buckets`, `storage.objects`, `storage.foldername()` | tablas y función equivalentes | las políticas de Storage se crean y se prueban; no hay objetos binarios |
| `cron.schedule/unschedule` | tabla `cron.job` + funciones | los 4 jobs quedan registrados; **no se ejecutan solos** |
| `net.http_delete` | devuelve un `request_id` y registra `status 200` | la retención y su reconciliación cierran el ciclo sin red |
| `vault.decrypted_secrets`, `vault.create_secret` | tabla + función, con dos secretos de mentira | `vault_secreto()` funciona |
| `pgcrypto` | **real** (viene con PostgreSQL) | hashes de custodia y del aviso legal son los verdaderos |
| PostGIS (`HARNESS_POSTGIS=stubs`) | `geography`/`geometry` → `text`; `st_makepoint` devuelve `'lon lat'`; `st_contains` devuelve `true` para cualquier polígono no nulo; la geometría de un territorio es su GeoJSON de origen (`st_geomfromgeojson`, `st_makevalid`, `st_collectionextract`, `st_asgeojson` y `st_geohash` son la identidad), `st_isvalid` y `st_covers` devuelven `true`; los índices GiST se omiten | el geofence asigna la primera ciudad activa a cualquier punto; `latitud`/`longitud` generadas sí son correctas; en el mapa territorial todo reporte cae en la hoja de menor id, lo que basta para probar la forma de la salida y la supresión de extremo a extremo |
| pgvector | `vector(768)` y `vector` sin dimensión → `text`; índice HNSW → btree; `<=>` devuelve siempre 1 | `buscar_near_duplicates` nunca encuentra vecinos |
| `pg_jsonschema` | `json_matches_schema` devuelve `true` | **los CHECK de esquema JSON no se verifican**: un JSON malformado pasa |
| `pgtap` | cargado como SQL en el esquema `tap` | `plan`, `is`, `throws_ok`, `policies_are`… disponibles |

## Qué NO queda verificado (y lo verifica `supabase db reset` + `supabase test db`)

1. La instalación real de las extensiones `with schema extensions` (es lo primero que puede fallar en Supabase).
2. La semántica de PostGIS: geofence real por polígono, índices GiST, geometrías y asignación del mapa territorial (salvo con `HARNESS_POSTGIS=real`, que usa el PostGIS del clúster local, cuya versión puede no ser la de Supabase).
3. pgvector: tipo, índice HNSW, distancia coseno real.
4. `pg_jsonschema`: los casos negativos de los CHECK de esquema.
5. `pg_cron` ejecutando los jobs y `pg_net` llamando a la Storage API.
6. El comportamiento de PostgREST sobre el esquema `antifraude` expuesto.

Al reportar resultados, separar siempre «verificado en Supabase» de «verificado en el arnés».

## Trampas conocidas

- `psql` en Windows toma `client_encoding` del codepage de la consola y cambia según cómo se redirige la salida; el script exporta `PGCLIENTENCODING=UTF8` siempre.
- Un PostgreSQL local en español traduce los mensajes de error y las aserciones que los comparan fallan (`61_neurocnt_consulta_operacion.sql`, «permiso denegado» frente a «permission denied»); exportar `PGOPTIONS='-c lc_messages=C'`.
- Una función definida en dos migraciones con firmas distintas deja dos sobrecargas tras reaplicar; el arnés lo detecta porque aplica las migraciones tres veces.
- `convert_to()` es STABLE: no sirve en columnas generadas (usar `extensions.digest(text, text)`).
- Una función `language sql` resuelve referencias al crearse; si la tabla nace en un lote posterior, usar `plpgsql`.
