# Instalación y verificación

Cómo aplicar las migraciones de `supabase/migrations/` y correr las pruebas, en local (con Docker), en el arnés (sin Docker) y en el proyecto remoto del reto; cómo instalar y probar la aplicación web (§6); cómo arrancar la API de custodia y el simulador en local (§7); dónde está el despliegue de producción (§10); y cómo se configura el bucket de Cloudflare R2 del dataset de entrenamiento y se enciende su exportación (§11).

## 0. Requisitos

| requisito | comprobación |
|---|---|
| Node ≥ 20.19 + pnpm 10.29 (raíz); Node `^22.22.3` para `apps/web` | `node -v && pnpm -v` |
| Supabase CLI | `supabase --version` (actualizar solo entre lotes) |
| Docker Desktop o Podman (solo para la vía A; Podman en §1.2) | `docker ps` o `podman machine list` responde |
| PostgreSQL 17 local (solo para la vía B) | `psql --version` y el servicio `postgresql-x64-17` corriendo |
| Python 3.13 + uv (servicios) | `uv --version` |

Para habilitar CA5, provisionar el snapshot local aprobado sin red en runtime:

```bash
uv run --directory services/worker --frozen python scripts/descargar_dinov2.py \
  --provision --model-dir <directorio-fuera-del-repo>
export DINOV2_MODELO_DIR=<directorio-fuera-del-repo>
export QTPILLO_ENTORNO=desarrollo   # o produccion
```

El manifiesto debe conservar `facebook/dinov2-base`, la revisión
`f9e44c814b77203eaa57a6bdbbd535f21ede1415` y licencia Apache-2.0. El worker
rechaza snapshots ausentes, alterados o con otra revisión.

`pnpm install --frozen-lockfile` en la raíz deja los scripts `db:*` disponibles. Para Python:

```bash
python -m pip install uv==0.12.12
python -m uv sync --frozen --all-packages --all-extras
pnpm verify
```

`uv.lock` fija el entorno. Worker es un paquete instalable del workspace y declara `qtpillo-pixelguard`; por eso el comando documentado no necesita `PYTHONPATH`. `pnpm verify` valida documentación, contratos y el lector TAP; no compila ni prueba `apps/web` (§6).

### 0.1 Configuración local centralizada

Los valores con secretos viven fuera de git, en un único directorio: `QTPILLO_ENV_DIR`, que por defecto es la raíz del repositorio, donde `.env.*` está ignorado. Un worktree sin archivos de configuración usa los del árbol principal, y si tampoco los hay y existe `.temp/QTPillo-env`, se usa ese. Cada archivo agrupa un uso y `.env.example` lista todos los nombres, sin valores:

| archivo | contenido | lo usan |
|---|---|---|
| `.env.supabase-deploy.local` | `SUPABASE_PROJECT_REF`, `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `SUPABASE_POOL` | CLI de Supabase, `pgtap_remoto.sh`, huella |
| `.env.supabase-runtime.local` | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, URLs de `qtpillo_worker`, `qtpillo_api` y `qtpillo_simulador` | worker, API, MCP, simulador, `perfil_snapshot_remoto.sh` |
| `.env.api.local` | `QTPILLO_API_RECIBO_CLAVE`, `QTPILLO_FIRMA_PRIVADA_PATH`, `OTS_CALENDARS` | API, MCP |
| `.env.remota.local` | secretos de proveedores remotos: `INNTI_DEV_API_KEY` (NeuroCNT VLM y evaluador, productor remoto de IA generada), `OPENCODE_GO_API_KEY` (secundario de IA generada, solo smoke y benchmark), `NEURALMASK_PLATE_RECOGNIZER_TOKEN` (OCR de placas); vacías = esos proveedores apagados. La clave sola no los enciende: NeuroCNT exige además `NEUROCNT_*_HABILITADO=1`, `*_BASE_URL` y `*_MODELO_ID`, y la IA generada, autorización y smoke aceptados en la base | worker; el perfil `api` toma de aquí solo `INNTI_DEV_API_KEY` (motor del asistente) |
| `.env.worker.local` | `QTPILLO_WORKER_ID`, `QTPILLO_ENTORNO`, `DINOV2_MODELO_DIR`, `MODELOS_DIR`, rutas de NeuralMask (EgoBlur) y CAT-Net, banderas `NEUROCNT_*`, tiempos `WORKER_*` (sin secretos) | worker |
| `.env.mcp.local` | variables `QTPILLO_MCP_*` (opcional) | MCP |
| `.env.smtp.local` | SMTP propio de Auth (Resend): `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (la API key de envío, secreto), `SMTP_REMITENTE` y `SMTP_NOMBRE` | `infra/supabase-remoto/configurar_auth.py`, con el perfil `auth` (§4.2) |
| `.env.cloudflare.local` | Cloudflare R2 del dataset: `CLOUDFLARE_API_TOKEN` (token de cuenta, secreto), `CLOUDFLARE_ACCOUNT_ID`, `R2_BUCKET`, `R2_LOCATION_HINT`, `R2_ACCESS_KEY_ID` y `R2_SECRET_ACCESS_KEY` (token de objetos del worker, secreto) y `QTPILLO_DATASET_SAL` (secreto) | `infra/cloudflare-r2/configurar_r2.py` con el perfil `cloudflare`; el perfil `worker` toma de aquí todo salvo `CLOUDFLARE_API_TOKEN` (§11) |
| `.env.web-e2e.local` | usuarios `E2E_*` de prueba | e2e de `apps/web` |

`scripts/entorno.sh` es el único cargador: no ejecuta el contenido de los archivos, tolera CRLF, comillas y `export`, respeta lo que ya define el proceso y nunca imprime valores. `${NOMBRE}` toma el valor ya definido, como en `.env.example` (`${MODELOS_DIR}/…`); entre comillas simples o sin definir queda literal.

```bash
source scripts/entorno.sh worker          # deploy | remoto | api | mcp | simulador | worker | e2e | auth | cloudflare | todo
pnpm entorno:comprobar worker             # presentes y faltantes por perfil, con el archivo de origen, sin valores
pnpm worker:egoblur:instalar              # EgoBlur Gen2 desde los zip oficiales descargados (runtime, pesos verificados y smoke)
pnpm worker:local:preflight               # comprueba todo una vez sin tocar la cola (0 listo, 1 no listo)
pnpm worker:local                         # worker con el perfil worker (bash scripts/worker_local.sh)
QTPILLO_ENV_DIR=<otro directorio> pnpm entorno:comprobar api   # con la configuración en otra carpeta
```

El perfil `worker` deriva `QTPILLO_DATABASE_URL` de `SUPABASE_DB_URL` y, sin valor explícito, usa `QTPILLO_WORKER_ID=worker-local-<equipo>`, `QTPILLO_ENTORNO=desarrollo` y `DINOV2_MODELO_DIR=~/.qtpillo/modelos/dinov2-base`; los perfiles `api` y `mcp` fijan `QTPILLO_SUPABASE_REFS_PERMITIDOS` al `SUPABASE_PROJECT_REF`. El perfil `auth` carga los seis `SMTP_*` de `.env.smtp.local` y solo `SUPABASE_PROJECT_REF` y `SUPABASE_ACCESS_TOKEN` de `.env.supabase-deploy.local`, y no deduce `QTPILLO_SUPABASE_REFS_PERMITIDOS` del ref cargado: la guarda de `configurar_auth.py` usa su lista (por defecto, solo el proyecto del reto). El perfil `cloudflare` carga `.env.cloudflare.local` entero y exige `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` y `R2_BUCKET`; el perfil `worker` toma de ese archivo solo `CLOUDFLARE_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` y `QTPILLO_DATASET_SAL`, nunca el token de cuenta. Los modelos y la clave privada de firma viven en `~/.qtpillo/` (fuera del repo). Una copia de configuración recibida de otra persona se incorpora a estos archivos y el original se guarda fuera del repositorio; `/variables/`, `/variables.zip` y `__MACOSX/` están ignorados para que nunca se suban por error.

En Windows, `pnpm verify` necesita además el ejecutable `uv.exe` en el PATH: la suite del worker (`services/worker/tests/test_runtime.py`) lanza `uv run` como proceso, y `python -m uv` no basta para eso. Si `uv --version` no responde después de `pip install`, `pip` lo dejó en la carpeta Scripts de Python del usuario (`%APPDATA%\Python\Python313\Scripts`; la imprime `python -c "import sysconfig; print(sysconfig.get_path('scripts', 'nt_user'))"`): anteponerla al PATH de la sesión, `export PATH="$APPDATA/Python/Python313/Scripts:$PATH"` en Git Bash o `$env:Path = "$env:APPDATA\Python\Python313\Scripts;$env:Path"` en PowerShell.

## 1. Vía A: Supabase local con Docker (la definitiva)

```bash
supabase start          # levanta Postgres 17, Auth, Storage, Realtime; imprime URL y claves locales
pnpm db:reset           # aplica los 105 archivos de migración + seed.sql desde cero
pnpm db:test            # pruebas pgTAP de supabase/tests/
pnpm db:types           # tipos TS de los esquemas public y antifraude -> packages/contracts/generated/database.types.ts
```

Esperado tras `db:reset`: el catálogo incluye el modelo, ownership, RPCs y perfil v5 de CA5 además de la huella base. `db:test` debe quedar en verde. El diff de `database.types.ts` se commitea junto con la migración que lo produjo.

Para verificar el recorrido E2E aislado de NeuroCNT con un solo comando (levanta el stack, rehace la base y corre los cuatro escenarios con proveedores congelados), ver [neurocnt-e2e.md](neurocnt-e2e.md).

Para el recorrido E2E local del pipeline completo (ingreso → etapas → puntaje → persistencia, con la IA congelada) y la verificación barata de contratos del perfil, ver [pipeline-e2e.md](pipeline-e2e.md): `pnpm worker:pipeline:e2e` y `pnpm worker:contratos`.

### 1.1 Auth local: redirecciones y plantillas de correo

`supabase/config.toml` fija la Auth local de la web (DA-18, DA-76):

| clave | valor | para qué |
|---|---|---|
| `[auth] site_url` | `http://localhost:4200` | base de los enlaces de los avisos y `RedirectTo` por defecto |
| `[auth] additional_redirect_urls` | `http://localhost:4200`, `http://localhost:4200/**` | orígenes admitidos como `RedirectTo` de los correos |
| `[auth] minimum_password_length`, `password_requirements` | `8`, `""` | contraseña de al menos 8 caracteres, sin reglas de composición |
| `[auth.rate_limit] email_sent` | `30` | correos de Auth por hora |
| `[auth.email] enable_confirmations`, `double_confirm_changes` | `true`, `true` | la cuenta no se activa sin confirmar el correo; un cambio de correo se confirma en la dirección anterior y en la nueva |
| `[auth.email] max_frequency`, `otp_length`, `otp_expiry` | `"60s"`, `6`, `3600` | 60 s entre correos a una misma dirección; código de 6 dígitos que vence en 1 hora |
| `[auth.email.template.<tipo>]` | asunto y `content_path` de `confirmation`, `recovery`, `email_change`, `magic_link`, `invite` y `reauthentication` (`./supabase/templates/…`) | correos en español con el código y el enlace a una página propia |
| `[auth.email.notification.password_changed]`, `[auth.email.notification.email_changed]` | `enabled = true`, asunto y `content_path` (`./templates/…`, relativo a `supabase/`) | avisos de cambio de contraseña y de correo |

Las plantillas (`confirmacion.html`, `recuperacion.html`, `cambio_correo.html`, `enlace_magico.html`, `invitacion.html`, `reautenticacion.html`, `aviso_contrasena.html` y `aviso_correo.html`) son HTML simple en español (`lang="es"`), con estilos en línea y sin imágenes, recursos externos ni seguimiento. El enlace es `{{ .RedirectTo }}/<página>#token_hash={{ .TokenHash }}&type=<tipo>` (nunca `{{ .ConfirmationURL }}`, que un analizador de enlaces del buzón consumiría) y aparece también como texto; el código de 6 dígitos va en monoespaciado, nunca en el asunto, con «vence en 1 hora y sirve una sola vez» y «nadie de QTPillo te pedirá este código». No revelan si la cuenta existe ni incluyen datos de reportes. Auth las carga al arrancar el stack: tras editar `config.toml` o una plantilla, reiniciar con `supabase stop` y `supabase start`. En local los correos llegan a Mailpit (`[inbucket]`, `http://localhost:54324`). La CLI no expone «exigir la contraseña actual al cambiarla»: solo se aplica en el proyecto (§4). El arnés no emula el correo de Auth y no las renderiza.

`db push` no lleva `config.toml` al proyecto remoto: la Auth del proyecto la aplica `infra/supabase-remoto/configurar_auth.py` desde estos mismos archivos más el SMTP de `.env.smtp.local` (§4.2).

### 1.2 Supabase local sobre Podman

Cuando Docker Desktop no arranca, el CLI de Supabase funciona sobre una máquina de Podman, que expone una API compatible con la de Docker en una tubería con nombre de Windows:

```bash
podman machine start                                          # máquina por defecto: podman-machine-default
export DOCKER_HOST=npipe:////./pipe/podman-machine-default    # PowerShell: $env:DOCKER_HOST = 'npipe:////./pipe/podman-machine-default'
supabase start -x studio,logflare,vector
```

- `DOCKER_HOST` vale para la sesión: cada terminal nueva lo necesita otra vez, también la que ejecute `supabase stop`, `pnpm db:reset`, `pnpm db:test` o `pnpm db:types`, que funcionan igual que con Docker.
- Studio se excluye porque monta la carpeta `supabase/snippets` del árbol de trabajo y ese montaje no arranca sobre la máquina de Podman. Sin Studio, la base se consulta con `psql` y la URL de `supabase status`.
- `logflare` y `vector` son la pila de Analytics. Sin ellos el CLI avisa de que Analytics no está disponible: el aviso es inofensivo, porque ni las migraciones, ni las pruebas, ni la web, ni la API usan esos registros.

## 2. Vía B: arnés sobre PostgreSQL local (sin Docker)

```bash
HARNESS_PASSES=1 PGPASSWORD=<contraseña de postgres> pnpm db:harness        # migraciones + seed ×2 + inventario
HARNESS_PASSES=1 PGPASSWORD=<contraseña de postgres> pnpm db:harness:test   # además, pgTAP y el loader de perfiles
```

`HARNESS_PASSES=1`: la reaplicación completa (por defecto, tres pasadas) se detiene en la segunda pasada en el lote 18, cuyo `comment on function public.crear_reporte` sin argumentos deja de ser único junto a la firma del lote 96, y detrás la 23 no puede reaplicarse después de la 70 porque `trg_modelo_publicado_inmutable` rechaza devolver a su semilla los modelos que la 70 fijó; la idempotencia de un lote nuevo se prueba con `HARNESS_PASSES=1 --keep` y reaplicando ese lote sobre la base conservada ([`infra/pg-harness/README.md`](../infra/pg-harness/README.md)). El arnés emula Auth, Storage, pg_cron, pg_net y Vault, y sustituye PostGIS, pgvector y `pg_jsonschema` por stubs. Lo que **no** verifica está en [`infra/pg-harness/README.md`](../infra/pg-harness/README.md): geofence real, índice HNSW, validación real de los JSON Schema, ejecución real de jobs. Al reportar, separar siempre «verificado en Supabase» de «verificado en el arnés».

En Windows usar Git Bash (no el `bash.exe` de WSL sin distribución configurada). Para usar el entorno creado con uv desde PowerShell:

```powershell
$env:PYTHON = "$((Get-Location).Path)/.venv/Scripts/python.exe"
# Establecer PGPASSWORD localmente sin guardarlo en el repositorio.
& 'C:/Program Files/Git/bin/bash.exe' infra/pg-harness/run.sh --tests
```

En Linux/macOS: `PYTHON=.venv/bin/python PGPASSWORD=<contraseña> bash infra/pg-harness/run.sh --tests`. Solo se aceptan hosts loopback y bases `qtpillo_harness` o `qtpillo_harness_<sufijo>`; esas bases se recrean. Usar un PostgreSQL de desarrollo dedicado: los roles son globales al clúster y las migraciones modifican los tres roles de conexión de QTPillo. Dos arneses pueden correr a la vez solo con `HARNESS_DB` distintos (cada base escribe en su propio `.cache/work/<HARNESS_DB>/`).

### 2.1 Orden de aplicación y huella del catálogo

Una misma lista de migraciones puede dejar catálogos distintos según el orden en que se aplica: `supabase db reset` aplica por nombre, y `supabase db push --include-all` aplica primero lo que el remoto ya tiene y después lo pendiente, aunque su marca de tiempo sea anterior. El arnés reproduce los dos órdenes; el detalle está en [`infra/pg-harness/README.md`](../infra/pg-harness/README.md).

| variable | uso |
|---|---|
| `HARNESS_ORDEN` | `estandar` (por defecto, por nombre de archivo) o `remoto` (primero lo aplicado en el remoto, después lo pendiente) |
| `HARNESS_REMOTO_ULTIMA` | última versión aplicada en el remoto (14 dígitos) |
| `HARNESS_REMOTO_OMITIDAS` | versiones anteriores a esa que el remoto aún no tiene, separadas por espacio |
| `HARNESS_REMOTO_REPARADAS` | versiones que el historial remoto marca como aplicadas sin haber ejecutado su archivo (`supabase migration repair --status applied`); en orden remoto no se aplican. Hoy: `20260914000200 20260914000301 20260914000400` |
| `HARNESS_HASTA` | última versión que se aplica, en cualquiera de los dos órdenes |
| `HARNESS_HUELLA` | archivo donde se escribe la huella del catálogo, tras las migraciones y antes del seed |

`HARNESS_REMOTO_ULTIMA` y `HARNESS_REMOTO_OMITIDAS` se toman de `supabase migration list`; si se omiten, `run.sh` usa `20260910000100` y `20260909000099`. Cuando el remoto tiene todo el historial, `HARNESS_REMOTO_OMITIDAS=` (vacía) y los dos órdenes coinciden.

La huella (`infra/pg-harness/huella_catalogo.sql`) es una consulta de solo lectura, sin cuerpos de función ni datos, que lista los roles de conexión, los privilegios de esquema, las tablas y vistas con su RLS, los privilegios de tabla y columna, las políticas, las funciones (firma, SECURITY DEFINER, configuración y EXECUTE), los triggers, los enums y las tablas publicadas. Dos órdenes que dejan la misma huella dejan el mismo catálogo:

```bash
HARNESS_DB=qtpillo_harness_a HARNESS_HUELLA=<tmp>/huella_estandar.txt PGPASSWORD=… bash infra/pg-harness/run.sh
HARNESS_DB=qtpillo_harness_b HARNESS_ORDEN=remoto HARNESS_HUELLA=<tmp>/huella_remoto.txt PGPASSWORD=… bash infra/pg-harness/run.sh
diff <tmp>/huella_estandar.txt <tmp>/huella_remoto.txt   # vacío
HARNESS_ORDEN=remoto PGPASSWORD=… bash infra/pg-harness/run.sh --tests
```

Las huellas se guardan fuera del repositorio. La misma consulta sirve contra el proyecto remoto (§4.1); las diferencias esperadas frente al arnés (firmas con `geography`, `geometry` o `vector` y privilegios que Supabase concede por su cuenta) están en el README.

## 3. Flujo de un cambio de esquema

1. `pnpm db:new <NN>_<tema>` crea `supabase/migrations/<ts>_<NN>_<tema>.sql`; cabecera de plantilla (lote, depende de, idempotente). El timestamp tiene que ser mayor que la última versión del directorio y `NN` el lote siguiente al mayor. Mientras el historial tenga versiones con fecha futura (hoy llega a `20261001000300`), el que genera el CLI con la hora actual quedaría ordenado antes que ellas y un `db reset` aplicaría el lote nuevo antes que los que redefine, divergiendo del remoto: en ese caso el archivo se crea a mano con la última versión más uno.

   ```bash
   ls supabase/migrations | tail -1            # 20261001000300_97_…
   touch supabase/migrations/20261001000400_98_<tema>.sql
   python scripts/verificar_base.py            # falla si un lote queda ordenado después de otro mayor
   ```
2. Escribir SQL idempotente. Una correctiva puede redefinir una función; su definición vigente es la última aplicada. No modificar la migración original.
3. `pnpm db:reset` (o `db:harness`) hasta verde → test pgTAP del lote en `supabase/tests/` → `pnpm db:types`.
4. Commit con migración, test y tipos juntos. Revisión de la otra persona.
5. **Nunca** editar una migración ya aplicada: un cambio es siempre una migración correctiva nueva.

## 4. Vía C: proyecto remoto de Supabase

Solo la persona designada, una a la vez, y únicamente sobre el proyecto del reto.

El proyecto `qtpillo-development` conserva el historial inicial de 51 migraciones y los lotes forward ya reconciliados. El árbol de este repositorio contiene 105 archivos de migración (104 numerados, lotes 01–97, y 1 legacy); el número de lote 86 lo llevan dos archivos, `20260922132238_86_decisiones_mcp` y `20260925000100_86_retirar_deepseek_ia_generada`, así que se citan por versión completa. El remoto tiene las 105 versiones de este árbol (2026-09-26); antes de cada push, verificar con `supabase migration list --linked` que no hay versiones solo remotas: la web que envía `metadatos_captura` exige el lote 96 aplicado (§6.5). Una versión solo remota no se repara ni se revierte: `migration repair --status reverted` borraría su registro. La instalación inicial está en [verificación del 2026-09-10](VERIFICACION-SUPABASE-2026-09-10.md) y la evidencia de los push posteriores, con sus comandos y resultados, en [verificacion-base.md](verificacion-base.md). No recrearlo ni volver a sembrarlo.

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
| Contraseñas de servicios | `qtpillo_api` y `qtpillo_simulador`: `python -m uv run --frozen python infra/supabase-remoto/provisionar_credencial.py --rol <rol> --salida <archivo .env fuera del repo>` (primero con `--dry-run`), según [`infra/supabase-remoto/README.md`](../infra/supabase-remoto/README.md): genera la contraseña en el cliente, envía solo el verificador SCRAM-SHA-256, escribe la URL en el archivo indicado, verifica la conexión como el rol y en pantalla deja solo rol, `verificado` y la huella SHA-256 de la URL. `qtpillo_worker` se provisiona aparte, con `alter role qtpillo_worker password '<nueva>';` por `psql`, y no se rota desde esa herramienta | el lote 25 anula las de `qtpillo_worker` y `qtpillo_api`, y el lote 42 la de `qtpillo_simulador` cada vez que se aplica; provisionar valores distintos y seguros DESPUÉS de aplicar migraciones (y otra vez tras un `db reset` local); la herramienta exige `--rotar` para reemplazar una contraseña viva |
| Clave Ed25519 | `services/api/src/qtpillo_api/herramientas/claves.py generar --salida <ruta fuera del repo>/firma.pem`, `publica --privada <ruta>` y `registrar --privada <ruta> --nombre <kid>` con `QTPILLO_ADMIN_EMAIL`/`QTPILLO_ADMIN_PASSWORD` en el entorno (§7.3); registra solo la pública en `claves_firma` por `registrar_clave_firma()`; la privada queda en `QTPILLO_FIRMA_PRIVADA_PATH` | rotar = registrar otra clave, que cierra la anterior; nada se borra |
| Comprobar `bypassrls` | `select rolname, rolbypassrls from pg_roles where rolname in ('postgres','qtpillo_worker','qtpillo_api','qtpillo_simulador');` | los tres roles de conexión deben salir `false` |
| Auth del proyecto | `python -m uv run --frozen python infra/supabase-remoto/configurar_auth.py` con el perfil `auth` (§4.2) | `db push` no lleva `config.toml` ni las plantillas: el SMTP propio, los límites, las redirecciones, los asuntos, las plantillas y los avisos se aplican con esa herramienta |

`db push` no aplica `seed.sql`, y así debe ser: los catálogos normativos y el perfil de ejecución son migraciones de datos; el seed es solo demostración.

En Supabase alojado, `postgres` no es superusuario ni propietario de `storage.objects`: no intentar cambiar metadatos de esa tabla administrada. Las pruebas que usan roles de servicio preparan membresía y acceso a pgTAP dentro de su propia transacción y los revierten al terminar. Si falta Docker para `supabase test db --linked`, el informe de verificación describe la ejecución equivalente mediante `psql` sobre extensiones reales.

Las funciones nuevas requieren GRANT explícito: desde el lote 31 se revoca EXECUTE predeterminado global y por esquema para `PUBLIC`, `anon` y `authenticated`. Mantener ese cierre y acompañar cada RPC nuevo con su prueba de acceso permitido y denegado.

### 4.1 Orden remoto, huella y pgTAP del proyecto

Cuando el remoto no tiene versiones anteriores a la última que aplicó, `supabase db push` exige `--include-all` y las aplica después de las que ya tiene (DA-01). Antes del push:

1. `supabase migration list` y, con su salida, `HARNESS_REMOTO_ULTIMA` y `HARNESS_REMOTO_OMITIDAS` (§2.1).
2. Arnés con pruebas en los dos órdenes y huellas iguales. Una diferencia significa que un lote de marca anterior deja un permiso u objeto que un lote posterior ya había fijado: se corrige con una migración que fije el estado en ambos órdenes y que viaja en el mismo push (DA-02).
3. `supabase db push --dry-run --include-all` y leer la lista de versiones; si no es la esperada, no empujar.

Después del push:

| comprobación | cómo |
|---|---|
| Historial | `supabase migration list`: local y remoto coinciden |
| Huella | `psql -X -w -v ON_ERROR_STOP=1 -d "<conexión>" -f infra/pg-harness/huella_catalogo.sql > <tmp>/huella_remoto.txt` y `diff` contra la huella del arnés en orden remoto; la consulta abre una transacción de solo lectura y no imprime secretos |
| pgTAP | `scripts/pgtap_remoto.sh` (tabla siguiente) |
| Advisors | seguridad y rendimiento sin errores; las advertencias por funciones SECURITY DEFINER se justifican en [verificacion-base.md](verificacion-base.md) |

`scripts/pgtap_remoto.sh` (Git Bash) corre `supabase/tests/*.sql`, o los archivos que se le pasen, contra el proyecto del reto con las extensiones reales (PostGIS, pgvector, `pg_jsonschema`), sin stubs:

| aspecto | comportamiento |
|---|---|
| Entorno | el directorio de `.env.supabase-deploy.local`/`.env.supabase-runtime.local` lo resuelve `scripts/entorno.sh --dir` (§0.1): `QTPILLO_ENV_DIR`, la raíz del repo, la del árbol principal si es un worktree, o `.temp/QTPillo-env`. Nunca se copian secretos al repo |
| Proyecto | acepta solo el ref principal y los refs explícitos de `QTPILLO_SUPABASE_REFS_PERMITIDOS` (lista cerrada separada por comas); cada ref conserva las guardas de host/usuario. Un ref arbitrario se detiene |
| Credencial | `SUPABASE_POOL` o, si falta, `SUPABASE_DB_URL`; exige usuario `postgres` del proyecto, host de Supabase y `sslmode` `require`, `verify-ca` o `verify-full`. Conserva `sslrootcert` para `verify-full`. La contraseña y el CA solo pasan al entorno de `psql`: nunca a argumentos, memoria persistente ni pantalla |
| TLS | informa por separado `tls_transport`, `tls_identity` y `ssl_enforcement`; `pg_stat_ssl` se reporta como `backend_tls` y no se usa como prueba exclusiva del TLS cliente detrás de pooler |
| `--comprobar` | valida la credencial y el ref sin conectar |
| Gates | `--preflight --gate database` valida conexión/esquema CA5; `--preflight --gate pgtap` valida pgTAP sin exigir snapshot DINOv2; `--preflight --gate activation` exige readiness remoto, `--check-only`, smoke real y snapshot local. La migración 58 exige identidad completa y JSON exacto |
| pgTAP | `strict` (por defecto) exige la extensión prehabilitada y no ejecuta DDL. `isolated-transactional` solo se habilita explícitamente con `QTPILLO_PGTAP_ALLOW_INSTALL=1`, fuera de producción, y revierte la instalación junto con cada transacción |
| Ejecución | `psql -X -w -v ON_ERROR_STOP=1 -A -t` por archivo; añade `search_path` y `statement_timeout = '60s'`; solo el modo explícito `isolated-transactional` añade `create extension if not exists pgtap`; cada archivo conserva su transacción y su `rollback` |
| Resultado | valida la salida con `infra/pg-harness/tap_check.py` (Python de `PYTHON`), imprime `ok` y `not ok` por archivo y el total, y termina con error si algún archivo falla |

### 4.2 Auth del proyecto: SMTP propio, plantillas y DNS

El proyecto envía los correos de Auth por el SMTP de Resend (Resend, Inc., Estados Unidos, región us-east-1) desde `no-reply@qtpillo.com` (DA-76). `infra/supabase-remoto/configurar_auth.py` es el único camino para cambiar esa parte de Auth: lee `supabase/config.toml` y `supabase/templates/` (§1.1) y el SMTP de `.env.smtp.local`, compara con el GET de la Management API y aplica solo la diferencia; lo que se cambie a mano en el Dashboard lo revierte la corrida siguiente. Detalle, garantías, códigos de salida y reversión en [`infra/supabase-remoto/README.md`](../infra/supabase-remoto/README.md).

**Requisitos.** `.env.supabase-deploy.local` con `SUPABASE_PROJECT_REF` y `SUPABASE_ACCESS_TOKEN`, y `.env.smtp.local` con `SMTP_HOST=smtp.resend.com`, `SMTP_PORT` (465, 587, 2465 o 2587), `SMTP_USER=resend`, `SMTP_PASS` (la API key de Resend con permiso solo de envío), `SMTP_REMITENTE=no-reply@qtpillo.com` y `SMTP_NOMBRE=QTPillo` (§0.1). En Resend, el dominio verificado con los registros de la tabla siguiente y el seguimiento de aperturas y de clics **apagado**: sin píxel ni reescritura de enlaces, y sin crear el subdominio de seguimiento.

**DNS del dominio** (esquema vigente de Resend; los valores exactos los fija el proveedor y pueden cambiar):

| nombre | registro en la zona | qué publica |
|---|---|---|
| `resend._domainkey.qtpillo.com` | TXT con la clave DKIM (`p=…`) | firma DKIM |
| `send.qtpillo.com` | CNAME a `send.forge.rmta.net.` | el destino publica el MX de rebotes y el SPF |
| `rsend.qtpillo.com` | CNAME a `rsend.forge.rmta.net.` | el destino publica el MX de rebotes y el SPF |
| `_dmarc.qtpillo.com` | TXT `v=DMARC1; p=none;` | política DMARC |

Un nombre con CNAME no admite otros registros: nunca añadir MX ni TXT en `send.qtpillo.com` ni en `rsend.qtpillo.com`; si falta algo en ellos, se revisa en Resend. El dominio raíz no tiene MX: `qtpillo.com` envía, pero no recibe correo ([HANDOVER](HANDOVER.md) §4).

**Procedimiento.** Una persona aplica; otra revisa el `--dry-run` antes de cualquier PATCH:

```bash
bash scripts/entorno.sh --comprobar auth     # presentes y faltantes, sin valores
source scripts/entorno.sh auth
python -m uv run --frozen python infra/supabase-remoto/configurar_auth.py --verificar-dns     # DKIM, MX y SPF de send o rsend (siguiendo los CNAME); DMARC como aviso; código 0
python -m uv run --frozen python infra/supabase-remoto/configurar_auth.py --dry-run           # diff sin secretos, sin PATCH
python -m uv run --frozen python infra/supabase-remoto/configurar_auth.py --solo smtp         # PATCH 1: SMTP, seguridad, límites y redirecciones
python -m uv run --frozen python infra/supabase-remoto/configurar_auth.py --solo plantillas   # PATCH 2: asuntos, plantillas y avisos
python -m uv run --frozen python infra/supabase-remoto/configurar_auth.py --dry-run           # «sin cambios»
```

El PATCH 1 fija, además del SMTP, `password_min_length = 8`, `rate_limit_email_sent = 30`, `smtp_max_frequency = 60`, `mailer_autoconfirm = false`, `mailer_otp_length = 6`, `mailer_otp_exp = 3600`, `security_update_password_require_current_password = true` (GoTrue exime a la cuenta que aún no tiene contraseña y a toda sesión abierta con un código o un enlace de correo, DA-76) y amplía `uri_allow_list` por unión con `https://app.qtpillo.com`, `https://backoffice.qtpillo.com` y `http://localhost:4200`, cada uno también con `/**`. El PATCH 2 exige el SMTP propio ya aplicado (el plan gratuito rechaza plantillas y asuntos con el proveedor por defecto: HTTP 400) y enlaza páginas de la web (`/confirmar-correo`, `/restablecer-contrasena`, `/recuperar-contrasena`, `/contacto`): se aplica cuando la web publicada ya las tiene o justo antes de publicarla. Cada corrida deja un respaldo JSON sin secretos fuera del repositorio.

**Cuentas del personal.** Nacen solo por invitación: la persona responsable del proyecto invita el correo desde el Dashboard (Authentication → Users → Invite user), el correo `invite` lleva a `/confirmar-correo`, donde la persona crea su contraseña, y después la administración asigna el rol en `/backoffice/admin/roles`. Una cuenta que alguien creó por su cuenta en `/crear-cuenta` no se promueve a validación ni a administración sin que su dueño haga antes la recuperación de la contraseña (`/recuperar-contrasena`): Auth conserva la contraseña del primer alta de un correo sin confirmar, así que esa cuenta pudo nacer con una contraseña fijada por otra persona, y la recuperación la reemplaza y revoca sus sesiones (DA-76).

**Cupo.** Auth envía como máximo 30 correos por hora en el proyecto y uno cada 60 s a una misma dirección, y el plan gratuito de Resend admite 100 correos por día: una ráfaga de altas o recuperaciones agota el cupo para todos ([HANDOVER](HANDOVER.md) §4, A-POR-01).

**Si Resend rechaza el envío.** Un alta que responde 500 «Error sending confirmation email» se diagnostica por SMTP directo con la misma clave: 550 «The qtpillo.com domain is not verified» indica que el dominio no está verificado en Resend (DNS publicado pero sin pulsar «Verify», o registros incompletos): se corrige en Resend y se repite `--verificar-dns` antes de volver a probar.

## 5. Si algo falla

| síntoma | causa | qué hacer |
|---|---|---|
| `docker ps` no conecta | Docker Desktop no está corriendo o necesita interacción (WSL) | abrirlo a mano; `wsl --update` como administrador; mientras tanto, Podman (§1.2) o vía B |
| `supabase start` sobre Podman falla al montar `supabase/snippets` | Studio monta esa carpeta del árbol de trabajo | excluirlo: `supabase start -x studio,logflare,vector` (§1.2) |
| `create extension … with schema extensions` falla en `db reset` | la imagen local no trae esa extensión en `extensions` | probar sin `with schema extensions` y anotarlo en `modelo-datos.md` |
| `WIN1252 … no tiene equivalente en UTF8` | `psql` en Windows toma el codepage de la consola | `export PGCLIENTENCODING=UTF8` (el arnés ya lo hace; `supabase db reset` no lo sufre) |
| Un test pgTAP falla | es información | leer la aserción: cada una dice qué garantía protege |
| `db push` reporta divergencia | alguien empujó antes | parar; reconciliar con `migration list` |
| `permission denied for function app_rol` | un `revoke all on all functions` posterior borró un grant | re-conceder en el lote de grants (patrón del lote 14) |
| `limite_ingesta: se alcanzo el maximo de reportes …` en una prueba | el trigger del lote 38 cuenta los reportes del autor o de la huella en la ventana de la configuración `limites_ingesta` vigente | al inicio del archivo pgTAP, como `postgres`, cerrar la versión vigente e insertar una de prueba (`ventana_minutos` 1, máximos 1000); el `rollback` la revierte. Fuera de pruebas, `publicar_configuracion('limites_ingesta', …)` |
| `diff` de huellas no vacío entre `estandar` y `remoto` | un lote de marca anterior cambia un permiso u objeto que otro posterior ya fijó | migración que fije el estado en ambos órdenes, en el mismo push (DA-02); repetir §2.1 |
| `SUPABASE_PROJECT_REF … fuera de la lista cerrada` en `pgtap_remoto.sh` | la credencial local apunta a un ref no autorizado | no forzar: corregir `SUPABASE_PROJECT_REF` o ampliar explícitamente `QTPILLO_SUPABASE_REFS_PERMITIDOS` con un ref preview/staging válido |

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
| `PUBLIC_API_URL` | vacía, `https://…` con su origen en `connect-src` de `apps/web/src/index.html`, o `http://localhost:8000` / `http://127.0.0.1:8000` para la API local; obligatoria con `PUBLIC_INGESTA_ADAPTADOR=api`. La API local solo vale en desarrollo (`ng serve`, `ng test`, `build --configuration development`): entra por el índice generado `src/index.desarrollo.html` y un build de producción (`check`, `build`) con ella termina con exit 1 |
| `PUBLIC_DECISION_ADAPTADOR` | vacío (por defecto): `api` cuando hay `PUBLIC_API_URL` y, sin ella, `insert` con aviso (tras la migración 50 ese camino solo produce `DEC-SOLO-API`); `api` explícito exige `PUBLIC_API_URL` (si falta, exit 1); `insert` explícito solo para diagnóstico |
| `PUBLIC_CAPTCHA_PROVEEDOR` | vacío (por defecto, sin CAPTCHA) o `turnstile` |
| `PUBLIC_CAPTCHA_SITE_KEY` | vacío o clave **pública** del sitio de Turnstile; va siempre junto con el proveedor |
| `PUBLIC_POLLING_MS` | sondeo de respaldo en milisegundos (≥ 1000) |
| `PUBLIC_SUPERFICIE` | `todo` (por defecto), `portal` o `backoffice` (§6.7) |
| `PUBLIC_BACKOFFICE_URL` | origen `https://` del backoffice; obligatoria con `portal`, opcional en `todo` |
| `PUBLIC_PORTAL_URL` | origen `https://` del portal ciudadano; obligatoria con `backoffice` |
| `PUBLIC_CAPTURA_GALERIA` | vacía (por defecto): la captura es solo en vivo, sin botón ni `<input type="file">` en `/reportar`; `demo`: «Subir desde galería» (foto marcada «Foto de galería») y reportes con `origen_captura = galeria`, que el análisis penaliza sin vetar ([decisiones.md](arquitectura/decisiones.md) DA-61). Solo para demostraciones, nunca en un despliegue ciudadano real; cualquier otro valor termina con exit 1 |

Las variables del proceso prevalecen sobre `apps/web/.env` (aunque estén vacías), igual en `generar-environment.mjs` y `servir-dist.mjs`. La guarda (`scripts/generar-environment.mjs`) termina con exit 1 ante nombres de secreto, `PUBLIC_SUPABASE_URL` sin `https://`, una `PUBLIC_SUPABASE_ANON_KEY` que no sea pública (el payload del JWT debe declarar `role = anon`, o la clave empezar por `sb_publishable_`; se rechazan `sb_secret_` y cualquier otro rol), una `PUBLIC_API_URL` que incumple la regla anterior (si falta el origen en `connect-src`, el mensaje indica cuál añadir), `http://` o `unsafe-eval` en `src/index.html`, proveedor y clave de CAPTCHA que no van juntos o no coinciden con la CSP, o una superficie sin su origen cruzado (`https://` sin ruta; loopback solo fuera de producción; nunca los dos iguales). Contra Supabase local, `supabase/config.toml` habilita los inicios de sesión anónimos, usa `http://localhost:4200` como URL del sitio y redirección de Auth y define las plantillas de correo (§1.1).

**Decidir desde la web local.** Ninguna sesión tiene INSERT sobre `decisiones` (lote 50): las decisiones humanas solo entran por la API de custodia. Para aprobar, rechazar, devolver o marcar un duplicado desde `ng serve` hay que arrancar la API en `:8000` (§7) y fijar `PUBLIC_API_URL=http://localhost:8000` en `apps/web/.env`, regenerar el entorno y reiniciar `ng serve`, que lee el índice de desarrollo al arrancar. Sin API, la web muestra `DEC-SOLO-API`. Antes de `check` o `build` de producción, dejar `PUBLIC_API_URL` vacía o con `https://`.

#### CAPTCHA (acción del usuario)

La web integra Cloudflare Turnstile por un puerto y, sin clave, no carga ningún script ni widget ([arquitectura/web.md](arquitectura/web.md) §10, [decisiones.md](arquitectura/decisiones.md) DA-19). Activarlo en `qtpillo-development` lo hace la persona responsable del proyecto:

1. Crear el sitio en Cloudflare Turnstile para el origen de la web y guardar la clave secreta solo en Supabase: Dashboard → Authentication → Attack Protection → CAPTCHA → Turnstile.
2. En `apps/web/.env`: `PUBLIC_CAPTCHA_PROVEEDOR=turnstile` y `PUBLIC_CAPTCHA_SITE_KEY=<clave pública del sitio>`.
3. Añadir `https://challenges.cloudflare.com` a `script-src` y `frame-src` de la meta CSP de `apps/web/src/index.html` y de las cabeceras del hosting (§6.6). Sin clave, ese origen no debe estar: la guarda lo comprueba en los dos sentidos.
4. `pnpm --filter web entorno` y comprobar `/reportar`, `/ingresar`, `/crear-cuenta`, `/recuperar-contrasena` y `/entrar`. Para probar sin tráfico real, Turnstile publica claves de prueba que siempre pasan.

Con el CAPTCHA activo, Auth exige el token también en el inicio de sesión por contraseña (*password grant*): antes de activarlo hay que adaptar los clientes que entran así sin navegador (el simulador, el simulador externo y los e2e contra el remoto; [HANDOVER.md](HANDOVER.md) §4, A-POR-01). En local, el equivalente es `[auth.captcha]` de `supabase/config.toml`, hoy comentado.

#### Correo de Auth en el proyecto remoto

`qtpillo-development` envía los correos de Auth por el SMTP propio (Resend, `no-reply@qtpillo.com`) con los asuntos y las plantillas de `supabase/templates/`, que aplica `infra/supabase-remoto/configurar_auth.py` (§4.2): cada correo trae el código de 6 dígitos y el enlace a la página de la web que lo pidió. Las plantillas se aplican cuando la web publicada tiene las páginas que enlazan. Los flujos de correo se prueban con Auth simulado en `e2e/credenciales.spec.ts` y, con correos reales, en `e2e/correo-real.spec.ts` (solo con `E2E_CORREO_REAL=1`, fuera de CI; envía unos cuatro correos a un buzón temporal y crea cuentas sintéticas en el proyecto, que se anotan en [HANDOVER.md](HANDOVER.md) §4).

### 6.3 Arranque y pruebas

```bash
pnpm --filter web start       # http://localhost:4200
pnpm --filter web lint
pnpm --filter web check       # node --test de scripts + contraste + tokens + build de producción + chunks + ngsw + tsc
pnpm --filter web test        # Vitest
pnpm --filter web build       # apps/web/dist/web/browser
pnpm --filter web e2e:produccion   # tras build: dist con cabeceras de hosting, rutas públicas sin sesión
```

Un solo proceso de compilación a la vez sobre `apps/web`: varias suites de Vitest o builds simultáneos compiten por la caché y los forks. El gate de producción no inicia sesión ni consume la cuota; necesita Chromium de Playwright (§6.1).

**Modelo del detector de vehículos.** `start`, `check` y `build` ejecutan antes `apps/web/scripts/descargar-detector.mjs` (a mano: `pnpm --filter web detector`). El script baja EfficientDet-Lite0 float16 (7 254 339 bytes) desde la URL de `apps/web/detector.manifiesto.json` a `apps/web/public/modelos/detector/`, carpeta ignorada por git: los pesos nunca entran al repositorio. Solo lo instala si su SHA-256 coincide con el del manifiesto; descarga a un temporal y renombra, así que nunca deja un modelo a medias, y no vuelve a bajar un modelo ya verificado. Siempre escribe `estado.json`, que la PWA lee antes de pedir el wasm.

- **Licencia de los pesos: Apache-2.0 por confirmar.** Ninguna fuente oficial de Google asigna licencia a estos pesos. La página del detector ([developers.google.com/edge/mediapipe/solutions/vision/object_detector](https://developers.google.com/edge/mediapipe/solutions/vision/object_detector)) los lista con su URL, pero su única declaración es «Except as otherwise noted, the content of this page is licensed under the Creative Commons Attribution 4.0 License, and code samples are licensed under the Apache 2.0 License», que cubre el texto y los ejemplos, no los modelos, y no enlaza ninguna *model card*. [google/automl](https://github.com/google/automl/tree/master/efficientdet) (código Apache-2.0) publica el checkpoint `efficientdet-lite0.tgz` sin licencia para los pesos («NOTE: this is not an official Google product.»), y nada acredita que el `.tflite` de MediaPipe derive de él. El binario trae el bloque `TFLITE_METADATA` sin licencia, autor ni copyright. Apache-2.0 es la licencia del código de MediaPipe, no una declaración sobre este archivo: se confirma con Google antes de redistribuir los pesos (hoy no se redistribuyen). La evidencia, con URL y fragmento, está en `evidencia_licencia` del manifiesto (`licencia_confirmada: false`).
- **Sin red o con otra huella**, avisa y sigue: el build sale sin modelo y la captura arranca en «Selección manual», con la marca por *tap*, sin pedir nada más a la red. Con `QX_DETECTOR_OBLIGATORIO=1` el aviso es un error (builds de demostración o de CI que exijan el detector).
- **El wasm de MediaPipe** no se descarga: `angular.json` lo copia de `node_modules/@mediapipe/tasks-vision/wasm` a `/mediapipe/wasm/`. El service worker guarda modelo y wasm en el grupo `detector`, que se carga bajo demanda (`installMode: lazy`).
- **La inferencia es local**: ni fotogramas ni detecciones salen del dispositivo, y el registrador de uso de MediaPipe queda desactivado.

### 6.4 e2e contra `qtpillo-development`

1. `apps/web/.env` con la URL y la clave anon de `qtpillo-development`.
2. `.env.web-e2e.local` en la raíz del monorepo (ignorado por git) con las credenciales de los usuarios de prueba `admin@qtpillo.dev`, `validador@qtpillo.dev` y `ciudadano@qtpillo.dev` ([HANDOVER](HANDOVER.md) §4). Nunca copiarlas a otro archivo ni imprimirlas.
3. Desde `apps/web`, con Node 22 en el PATH y pocos workers:

   ```bash
   cd apps/web
   node scripts/requerir-node.mjs
   node node_modules/@playwright/test/cli.js test --workers=2 --reporter=list
   ```

   Playwright usa por defecto la mitad de los núcleos lógicos y la suite completa puede agotar la memoria: correr por grupos pasando los archivos. Los grupos, sus workers, los inicios de sesión que consume cada uno y los specs que necesitan la API local o expedientes designados (`QX_E2E_REPORTE_EN_REVISION`) están en [`apps/web/README.md`](../apps/web/README.md) («e2e contra `qtpillo-development`»). `pnpm --filter web e2e -- --workers=N` no pasa la opción a Playwright.

Máximo 3 corridas por hora (30 inicios de sesión por hora por IP). La captura crea reportes sintéticos en el remoto. Los e2e no corren en CI; el job `web` de `.github/workflows/base.yml` ejecuta `lint`, `check`, `test`, `build` y `e2e:produccion`.

### 6.5 Si algo falla

| síntoma | causa | qué hacer |
|---|---|---|
| `apps/web necesita Node ^22.22.3 …` | el `node` del PATH es otro | activar Node 22 en la sesión (§6.1) |
| `Worker exited unexpectedly` en `ng test` | forks de Vitest que tardan más de 60 s en arrancar bajo carga | no correr suites en paralelo; no subir `maxWorkers` de `vitest-base.config.ts` |
| Estados vacíos «sin configurar» en la app | `apps/web/.env` ausente o vacío | completar las variables y `pnpm --filter web entorno` |
| `/mis-reportes` indica «Actualización periódica» | Realtime no se suscribió | comprobar que `PUBLIC_SUPABASE_URL` apunta al proyecto del reto y que `select * from pg_publication_tables where pubname = 'supabase_realtime'` lista `public.reportes`; el sondeo mantiene el estado mientras tanto |
| e2e omitidos | falta `.env.web-e2e.local` o no hay expedientes en revisión | leer el motivo del `skip` en la salida |
| Inicios de sesión rechazados en e2e | cuota de inicios de sesión | esperar una hora |
| Chromium «Target crashed» o workers que terminan con código 3221225794 en e2e | demasiados workers de Playwright para la memoria disponible | limitar `--workers` y correr por grupos (§6.4) |
| `generar-environment: …` | variable inválida | corregir `apps/web/.env` según el mensaje |
| La decisión falla con `DEC-SOLO-API` | la web no tiene API: sin `PUBLIC_API_URL` las decisiones caen en `insert` y la base no concede INSERT sobre `decisiones` a las sesiones | arrancar la API (§7), fijar `PUBLIC_API_URL`, regenerar el entorno y reiniciar `ng serve` (§6.2) |
| La captura muestra siempre «Selección manual» | el build salió sin modelo (sin red o huella distinta: `apps/web/public/modelos/detector/estado.json` con `disponible: false`) o la superficie no permite compilar WebAssembly (backoffice, o una cabecera de hosting sin `'wasm-unsafe-eval'`) | `pnpm --filter web detector` con red y reconstruir; revisar la CSP (§6.6). La marca por *tap* funciona mientras tanto |
| La ingesta falla al crear el reporte desde la web | la base a la que apunta la web no tiene el lote 96: `crear_reporte()` no recibe `p_metadatos_captura` ni devuelve `numero_expediente` | aplicar el lote 96 en esa base (§4) antes de usar la web |
| La web ve la API local como caída en un e2e headless | Chromium (Local Network Access) deniega el `fetch` a una dirección loopback | conceder el permiso `local-network-access`, como hace `e2e/api-local.spec.ts` |
| Con clave de CAPTCHA, el widget no aparece o la consola muestra una violación de CSP | falta `https://challenges.cloudflare.com` en `script-src` o `frame-src` | añadirlo en la meta y en las cabeceras del hosting (§6.2, «CAPTCHA») |
| `servir-dist: falta dist/web/browser/index.html` | `e2e:produccion` sin build previo | `pnpm --filter web build` y repetir |
| Estilos sin aplicar en producción y «Executing inline event handler violates … Content Security Policy» | el build volvió a inlinear CSS crítico | `optimization.styles.inlineCritical: false` en `angular.json` ([web.md](arquitectura/web.md) §10); nunca `'unsafe-inline'` en `script-src` |
| El alta o la recuperación muestran el mensaje neutro, pero el correo no llega | la pantalla responde igual ante el límite o un fallo del envío: cupo de Auth (30 por hora; 60 s por dirección) o de Resend (100 por día), dominio sin verificar en Resend o el correo en la carpeta de no deseados | revisar los registros de Auth del proyecto y el panel de Resend, y correr `configurar_auth.py --verificar-dns` (§4.2); pedir otro correo pasados 60 s |
| La página de un enlace de correo muestra `ACC-ENLACE` | la página se recargó (el fragmento se borra al leerlo) o el enlace llegó incompleto | pedir otro correo y abrir el enlace una sola vez |
| El enlace de un correo abre otro origen | el origen que pidió el correo no está en `uri_allow_list` y Auth usa `site_url` | comprobar `uri_allow_list` del proyecto (§4.2); en local, `additional_redirect_urls` de `config.toml` (§1.1) |

### 6.6 Despliegue: cabeceras HTTP

`dist/web/browser` es estático: sirve cualquier hosting con HTTPS y fallback SPA a `index.html`. El hosting envía las cabeceras de [web.md](arquitectura/web.md) §10 (fuente: `apps/web/scripts/cabeceras-hosting.mjs`) con el `<ref>` del proyecto. La imagen de producción (`infra/contenedores/web.Dockerfile`, §10) las escribe en su configuración de nginx con `apps/web/scripts/generar-nginx.mjs`:

```http
Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' blob: data: https://<ref>.supabase.co; connect-src 'self' https://<ref>.supabase.co wss://<ref>.supabase.co https://api.qtpillo.com https://mcp.qtpillo.com; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
Strict-Transport-Security: max-age=63072000; includeSubDomains
X-Frame-Options: DENY
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Permissions-Policy: camera=(self), geolocation=(self), microphone=(), payment=(), usb=()
```

Tras desplegar: `curl -sI https://<host>/ | grep -Ei "content-security|strict-transport|x-frame|x-content|referrer|permissions"`. Los orígenes de `PUBLIC_API_URL` y `PUBLIC_MCP_URL` entran en `connect-src` en la meta y en la cabecera (arriba, los de producción). Las fuentes (Lato y JetBrains Mono, `@fontsource`) salen del propio origen: `font-src` y `style-src` no admiten terceros y ninguna visita contacta a Google Fonts. `'wasm-unsafe-eval'` autoriza solo a compilar WebAssembly (el detector de vehículos de la captura, servido desde `/mediapipe/wasm/` del propio origen), nunca `eval`; el hosting sirve los `.wasm` como `application/wasm`. En el despliegue del backoffice (§6.7) cambian dos cabeceras: `Permissions-Policy: camera=(), geolocation=(), microphone=(), payment=(), usb=()` y `script-src 'self'` sin `'wasm-unsafe-eval'`, porque el backoffice no captura ni ejecuta el detector. La meta CSP del `index.html` de ese build tampoco lo lleva (`src/index.backoffice.html`, generado por `generar-environment.mjs`), así que el backoffice sigue protegido aunque el hosting no envíe la cabecera; `verificar-chunks.mjs` lo comprueba sobre el `dist`.

### 6.7 Portal y backoffice en dominios distintos

La misma app se despliega en uno o dos orígenes ([web.md](arquitectura/web.md) §1, [decisiones.md](arquitectura/decisiones.md) DA-54 y DA-40). Sin cookies compartidas: la sesión del personal pasa del portal al backoffice en el fragmento de la navegación y el backoffice la rota dos veces al llegar.

| despliegue | variables | build |
|---|---|---|
| Un solo origen | `PUBLIC_SUPERFICIE` vacía o `todo` | `pnpm --filter web build` |
| Portal ciudadano | `PUBLIC_SUPERFICIE=portal`, `PUBLIC_BACKOFFICE_URL=https://<backoffice>`, `PUBLIC_PORTAL_URL=https://<portal>` | `pnpm --filter web build` (añade la configuración `portal`: sin chunks del backoffice) |
| Backoffice | `PUBLIC_SUPERFICIE=backoffice`, `PUBLIC_PORTAL_URL=https://<portal>`, `PUBLIC_BACKOFFICE_URL=https://<backoffice>` | `pnpm --filter web build` (configuración `backoffice`: sin rutas ciudadanas) |

Requisitos del proyecto Supabase (acción de la persona responsable):

1. Rotación de refresh tokens activa con reuso de 10 s (Dashboard → Authentication → Sessions; en local, `enable_refresh_token_rotation = true` y `refresh_token_reuse_interval = 10` de `supabase/config.toml`). El backoffice refresca dos veces al llegar: el refresh token que viajó en la URL queda como abuelo del activo y, pasados los 10 s de reuso, reusarlo responde 400 y cierra esa sesión en el servidor sin entregar tokens (GoTrue sí acepta al padre inmediato del activo, por eso no basta un refresco).
2. Los dos orígenes en la lista de redirecciones de Auth (`uri_allow_list`, que amplía `configurar_auth.py`, §4.2): cada correo de Auth vuelve al origen que lo pidió (`/confirmar-correo`, `/restablecer-contrasena`), también el enlace mágico del personal en el backoffice; `site_url` sigue siendo el del portal y es la base de los enlaces de los avisos.
3. En el hosting del backoffice, las cabeceras de §6.6 con la `Permissions-Policy` del backoffice y fallback SPA a `index.html` (`/` lleva a `/entrar`).

Para ensayar el traspaso en local sin dos despliegues: `PUBLIC_SUPERFICIE=todo` y `PUBLIC_BACKOFFICE_URL=http://localhost:<puerto>` con el mismo puerto de `ng serve --port <puerto>` (loopback solo en desarrollo); «Ir al backoffice» sale a `/entrar#…&type=traspaso` del propio origen y la sesión se reabre rotada. Comprobar después que la barra de direcciones y el historial ya no tienen el fragmento.

## 7. API de custodia y simulador en local (`services/api`, `services/simulador`)

Normativa, rutas y variables completas en [`services/api/README.md`](../services/api/README.md) y [`services/simulador/README.md`](../services/simulador/README.md); reglas para agentes en [desarrollo.md](desarrollo.md). Los dos servicios corren con el Python del workspace (`python -m uv sync --frozen --all-packages --all-extras`, §0) y hablan con la base como roles propios, nunca con `service_role` en SQL.

### 7.1 Variables

La plantilla es `.env.example` en la raíz. Las variables de la API viven en `.env.api.local` (raíz, ignorado por git como todo `.env.*`) y las de conexión a la base de los roles de servicio en `.env.supabase-runtime.local`; se cargan en el entorno del proceso sin imprimirlas (Git Bash: `set -a; . ./.env.api.local; set +a`). Ningún valor entra en Git, en `docs/` ni en una migración.

| variable | quién la usa | valor |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | API (PostgREST, Storage y JWKS con el JWT del usuario), simulador (`reservar`, `--derivadas`) | proyecto del reto o `supabase start` |
| `SUPABASE_SERVICE_ROLE_KEY` | API solo para `POST /storage/v1/object/sign` tras `registrar_acceso_evidencia()`; simulador solo con `--derivadas` | nunca en SQL ni en la web |
| `SUPABASE_API_DB_URL` | API como `qtpillo_api` (pooler de sesión, usuario `qtpillo_api.<ref>`) | la escribe `provisionar_credencial.py` (§4) |
| `QTPILLO_SIMULADOR_DB_URL` | simulador como `qtpillo_simulador`; otro `current_user` termina con código 2 | la escribe `provisionar_credencial.py` (§4) |
| `QTPILLO_API_RECIBO_CLAVE` | HMAC de los recibos de originales | base64 de 32 bytes aleatorios; rotarla invalida los recibos vivos |
| `QTPILLO_FIRMA_PRIVADA_PATH` | clave privada Ed25519 de la API (PEM PKCS#8), fuera del repositorio | sin ella la API arranca y las decisiones quedan `firma.estado = pendiente` |
| `OTS_CALENDARS` | calendarios OpenTimestamps | vacío = sin red y `sello.estado = no_solicitado` |
| `QTPILLO_SUPABASE_REFS_PERMITIDOS` | guarda de ambos servicios | por defecto el ref del reto; `SUPABASE_URL` y las URL de base deben apuntar a un ref de la lista o a loopback |
| `QTPILLO_ADMIN_EMAIL`, `QTPILLO_ADMIN_PASSWORD` | solo `claves.py registrar` y `simular.py reservar` | sesión de una persona administradora; nunca por argumento ni impresas |
| `QTPILLO_ASISTENTE_HABILITADO` | API: motor del asistente | `1` usa Innti; vacía o `0` responde la guía sin IA ([asistente](arquitectura/asistente.md) §9) |
| `INNTI_DEV_API_KEY` | API con el asistente habilitado (es la clave del gateway que usa el worker) | vive en `.env.remota.local`; el perfil `api` la toma de ahí sin cargar los demás secretos del worker. Habilitado sin clave, la API no arranca y el error nombra la variable |
| `QTPILLO_ASISTENTE_BASE_URL`, `QTPILLO_ASISTENTE_MODELO`, `QTPILLO_ASISTENTE_RAZONAMIENTO` | API: gateway, modelo y esfuerzo de razonamiento | `https://litellm.quipux.com/v1` (solo hosts de `HOSTS_APROBADOS_INNTI`; loopback solo con Supabase local), `innti-dev`, `minimal` |
| `QTPILLO_ASISTENTE_MENSAJES_POR_VENTANA`, `QTPILLO_ASISTENTE_VENTANA_MINUTOS`, `QTPILLO_ASISTENTE_CONCURRENCIA`, `QTPILLO_ASISTENTE_GLOBAL_POR_MINUTO` | API: límites del asistente en memoria del proceso | `20`, `10`, `6`, `60` |
| `QTPILLO_VOZ_HABILITADA`, `QTPILLO_VOZ_MODELO` | API: voz de QTPillo (`/v1/voz`, DA-74) | `1`; en local `services/api/modelos/voz/es_ES-carlfm-x_low.onnx` (relativa a la raíz desde la que corre uvicorn). Sin el archivo la API arranca y la voz queda no disponible |
| `QTPILLO_VOZ_HILOS`, `QTPILLO_VOZ_CONCURRENCIA`, `QTPILLO_VOZ_EN_ESPERA`, `QTPILLO_VOZ_EN_CURSO_POR_IDENTIDAD`, `QTPILLO_VOZ_ESPERA_SEGUNDOS` | API: núcleos y cola de la voz | `2`, `1` (hilos × concurrencia ≤ 2), `4`, `2`, `8` |
| `QTPILLO_VOZ_MAX_CARACTERES`, `QTPILLO_VOZ_MAX_NORMALIZADOS`, `QTPILLO_VOZ_MAX_FRASES`, `QTPILLO_VOZ_CARACTERES_POR_VENTANA`, `QTPILLO_VOZ_VENTANA_SEGUNDOS`, `QTPILLO_VOZ_CARACTERES_POR_MINUTO` | API: topes y límites por costo de la voz | `300`, `600`, `6`, `15000`, `600`, `6000` |
| `QTPILLO_API_ORIGINALES_POR_HORA`, `QTPILLO_API_ORIGINALES_POR_HORA_IP`, `QTPILLO_API_ORIGINALES_GLOBAL_POR_MINUTO` | API: subida de originales (foto y clip) por sesión y hora, por dirección y hora y por minuto en el proceso (429 `limite_originales`, DA-83) | `30`, `120`, `300` |
| `QTPILLO_API_CLIPS_POR_HORA`, `QTPILLO_API_CLIPS_POR_HORA_IP`, `QTPILLO_API_CLIPS_GLOBAL_POR_MINUTO` | API: subida de clips de vídeo, con cupo propio porque un clip pesa hasta 32 MiB (429 `limite_clips`, DA-83); la base aplica además 6 clips por hora por carpeta de autor en Storage (DA-84) | `6`, `20`, `20` |
| `QTPILLO_API_VERIFICACION_POR_MINUTO`, `QTPILLO_API_VERIFICACION_GLOBAL_POR_MINUTO`, `QTPILLO_API_VERIFICACION_CACHE_SEGUNDOS` | API: verificación pública por dirección y por minuto en el proceso (429 `limite_verificacion`) y caché por expediente | `30`, `600`, `30` (`0` apaga la caché) |
| `QTPILLO_API_RECHAZOS_POR_VENTANA`, `QTPILLO_API_RECHAZOS_VENTANA_SEGUNDOS`, `QTPILLO_API_RECHAZOS_AUDITADOS_POR_MINUTO` | API: credenciales rechazadas en `/v1/integracion/*` por dirección antes del 429 `limite_llamadas`, su ventana y las filas de rechazo auditadas por minuto (el resto se audita agregado, DA-83) | `20`, `60`, `600` |
| `QTPILLO_API_AVISOS_MANUALES_POR_VENTANA`, `QTPILLO_API_AVISOS_MANUALES_VENTANA_SEGUNDOS`, `QTPILLO_API_AVISOS_MANUALES_GLOBAL_POR_MINUTO` | API: envíos manuales de avisos salientes (enviar, reintentar y masivo) por validador en la ventana y por minuto en el proceso; cada aviso de un lote cuenta 1 (429 `limite_llamadas`, DA-87) | `200`, `600`, `300` (rangos 1..100000, 10..86400, 1..100000) |
| `QTPILLO_WEBHOOK_HOSTS_PERMITIDOS` | API y worker (los dos publican avisos salientes): hosts exactos, separados por comas, a los que se entrega por `https://`. Vacía = cualquier host público; siempre se rechazan loopback, redes privadas, link-local, multicast y reservadas, y la conexión queda fijada a la IP validada (DA-87) | vacía en local; en producción, el host del destino real |
| `QTPILLO_DB_POOL_MINIMO`, `QTPILLO_DB_POOL_MAXIMO`, `QTPILLO_DB_POOL_EN_ESPERA`, `QTPILLO_DB_POOL_ESPERA_SEGUNDOS`, `QTPILLO_DB_CONNECT_TIMEOUT_SEGUNDOS`, `QTPILLO_DB_STATEMENT_TIMEOUT_MS` | API y MCP: pool de conexiones `qtpillo_api` (pooler de sesión: cada conexión del pool ocupa una del servidor). Sin conexión libre en el plazo, o con la espera llena, la llamada falla al instante con `base_datos_no_disponible` | `1`, `5`, `20`, `5`, `5`, `10000` (rangos 0..20, 1..50, 0..1000, 1..60, 1..60, 100..120000) |
| `FORWARDED_ALLOW_IPS` | API y MCP: proxies de los que uvicorn acepta `X-Forwarded-For` y `X-Forwarded-Proto` (IPs o redes; `*` nunca). Límites por dirección y auditoría usan la última entrada que agrega el proxy | `10.0.1.0/24` en las imágenes (red `dokploy-network` de Traefik) |

Los límites por dirección y por proceso viven en la memoria de cada proceso: con una réplica son exactos y con N réplicas el tope efectivo es N veces el configurado ([infra/despliegue](../infra/despliegue/README.md), «Escalar la API y el MCP»).

### 7.2 Arranque de la API

```bash
python -m uv run --frozen uvicorn --app-dir services/api/src qtpillo_api.composicion:crear_app_desde_entorno --factory --host 127.0.0.1 --port 8000
curl http://127.0.0.1:8000/v1/salud        # {estado, version}
```

La configuración falla al arrancar si falta una variable obligatoria o si una URL apunta fuera de la guarda; su `repr` no muestra secretos. El contrato es `packages/contracts/openapi/qtpillo-api.yaml`, exportado por FastAPI y comparado en `pnpm verify` (`exportar_openapi.py --check`). Con la web, `PUBLIC_INGESTA_ADAPTADOR=api` y `PUBLIC_API_URL=http://127.0.0.1:8000` (§6.2). Las decisiones llegan a la base por `registrar_decision_api()` como `qtpillo_api` con los claims verificados del JWT ([modelo-datos.md](arquitectura/modelo-datos.md) §7.2).

**Asistente.** Sin `QTPILLO_ASISTENTE_HABILITADO=1` la API responde la guía sin IA, sin red hacia el gateway: sirve para probar el panel y el stream sin clave. Con Innti, poner `QTPILLO_ASISTENTE_HABILITADO=1` en `.env.api.local` y cargar el perfil `api`, que toma `INNTI_DEV_API_KEY` de `.env.remota.local`; `pnpm entorno:comprobar api` confirma que está presente sin mostrarla. El log de arranque dice si el asistente usa el motor o la guía.

```bash
source scripts/entorno.sh api
python -m uv run --frozen uvicorn --app-dir services/api/src qtpillo_api.composicion:crear_app_desde_entorno --factory --host 127.0.0.1 --port 8000
curl -N -H "Content-Type: application/json" \
  -d '{"mensajes":[{"rol":"usuario","texto":"¿Cómo reporto una infracción?"}],"contexto":{"superficie":"portal","ruta":"/","herramientas":[]}}' \
  http://127.0.0.1:8000/v1/asistente/respuestas
```

La respuesta es un `text/event-stream`: líneas `data:` con eventos `texto` y un `fin` final, cuyo `motor.degradado` es `true` en modo guía y `false` con Innti. Con la web (`pnpm --filter web start`, `PUBLIC_API_URL=http://127.0.0.1:8000`), el botón del asistente aparece abajo a la derecha. Normativa, límites y diagnóstico en [asistente.md](arquitectura/asistente.md).

**Voz.** La lectura en voz alta de la web usa la voz de QTPillo que sintetiza la API (Piper `es_ES-carlfm-x_low`, DA-74). Sus pesos no están en el repositorio: `descargar_voz.py` baja una vez los dos archivos (28 MB) de la revisión fijada en `services/api/voz.manifiesto.json` a `services/api/modelos/voz/`, ignorada por git, y solo los deja si su tamaño y SHA-256 coinciden; es idempotente y usa solo la biblioteca estándar. Después, `QTPILLO_VOZ_MODELO=services/api/modelos/voz/es_ES-carlfm-x_low.onnx` en `.env.api.local` (en una worktree, ruta absoluta o descarga dentro de ella). Sin el modelo la API arranca igual, `GET /v1/voz` responde `disponible: false` y la web usa la voz del dispositivo; el log de arranque dice `voz lista` o `voz no disponible causa=…`. La carga tarda de 10 a 20 s en un hilo aparte.

```bash
python services/api/herramientas/descargar_voz.py      # --obligatoria sale con 1 si no queda verificada
curl -s http://127.0.0.1:8000/v1/voz                    # disponible: true tras la carga
curl -s -o frase.wav -H "Content-Type: application/json" \
  -d '{"version":1,"texto":"Tu reporte quedó recibido.","velocidad":1}' http://127.0.0.1:8000/v1/voz/audio
```

### 7.3 Clave de firma

El par Ed25519 se genera fuera del repositorio y solo la clave pública se registra en `claves_firma`:

```bash
python -m uv run --frozen python services/api/src/qtpillo_api/herramientas/claves.py generar --salida <ruta fuera del repo>/firma.pem
python -m uv run --frozen python services/api/src/qtpillo_api/herramientas/claves.py publica --privada <ruta>/firma.pem
python -m uv run --frozen python services/api/src/qtpillo_api/herramientas/claves.py registrar --privada <ruta>/firma.pem --nombre <kid>   # con QTPILLO_ADMIN_EMAIL/QTPILLO_ADMIN_PASSWORD en el entorno
```

`registrar` llama a `registrar_clave_firma()` con la sesión de administración y devuelve el id y la huella (SHA-256 de la clave pública), que es lo único que se documenta; luego `QTPILLO_FIRMA_PRIVADA_PATH` apunta al PEM. La API localiza la fila vigente por la huella. La clave registrada en `qtpillo-development` está en [HANDOVER.md](HANDOVER.md) §8.

### 7.4 Simulador

```bash
python -m uv run --frozen python services/simulador/simular.py reservar (--analisis-id UUID ... | --autor-id UUID) [--max-corridas N] [--dry-run]
python -m uv run --frozen python services/simulador/simular.py corridas [--max-corridas N] [--escenario revisar|aceptar|descartar] [--derivadas] [--semilla N] [--dry-run]
python -m uv run --frozen python services/simulador/simular.py evaluacion generar --particion test --fecha <ISO 8601> --semilla N > corrida.json
python -m uv run --frozen python services/simulador/simular.py evaluacion registrar --archivo corrida.json
```

`reservar` retira corridas pendientes del worker de otra persona (`tomar_analisis()` deja de verlas): filtros explícitos, `--max-corridas` y aviso previo. `numero_expediente` sale `null` en la salida de `corridas` cuando la política `reportes_select_simulador` (solo corridas `en_proceso`) ya no deja leer el reporte tras el cierre; es el comportamiento esperado. Códigos de salida `0`, `1` y `2`.

### 7.5 Pruebas

| gate | comando | qué acredita |
|---|---|---|
| Unitarias, dentro de `pnpm verify` | `python -m uv run --frozen python -m pytest --import-mode=importlib -m "not integracion" packages/dominio/tests services/api/tests services/simulador/tests infra/supabase-remoto/tests -q` | dominio, API, simulador y herramienta de credenciales sin red ni base |
| Simulador contra el arnés | `PGPASSWORD=<local> bash infra/pg-harness/run.sh --keep` y después, con `QTPILLO_TEST_PG_URL` apuntando a la base `qtpillo_harness` del PostgreSQL local (usuario `postgres`, puerto 5432, contraseña local; la forma exacta está en `services/simulador/README.md`), `python -m uv run --frozen python -m pytest services/simulador/tests/test_integracion_arnes.py -q -m integracion` | corrida `simulado` completada, reporte `en_revision` con número, `verificar_cadena()` íntegra, rol sin EXECUTE sobre `tomar_analisis` |
| Humo de la API contra el proyecto del reto | API arrancada con `.env.api.local` y `QTPILLO_API_TEST_INTEGRACION=1 python -m uv run --frozen python -m pytest services/api/tests/test_integracion_remota.py -q` | lo que las pruebas sin red no acreditan (§ Verificar en Supabase de [desarrollo.md](desarrollo.md)); necesita expedientes en revisión |

`--import-mode=importlib` es obligatorio: las suites comparten nombres de módulos de prueba y `conftest.py`, y el modo por defecto de pytest los confunde.

## 8. Servidor MCP en local (`services/mcp`)

Normativa, herramientas, errores y conexión de Innti/SSDD/Dei en [`services/mcp/README.md`](../services/mcp/README.md). El servidor usa el Python del workspace (§0) y habla con la base como `qtpillo_api` (`SUPABASE_API_DB_URL`); nunca con `service_role`.

| variable | valor |
|---|---|
| `SUPABASE_URL`, `SUPABASE_API_DB_URL`, `QTPILLO_SUPABASE_REFS_PERMITIDOS`, `QTPILLO_JWT_ALGORITMOS`, `QTPILLO_FIRMA_PRIVADA_PATH`, `OTS_CALENDARS` | las mismas de la API (§7.1) |
| `QTPILLO_MCP_TRANSPORTE` | `stdio` (defecto) o `http` |
| `QTPILLO_MCP_API_KEY` | solo stdio: api key `qtp_<64 hex>` del cliente de integración, emitida en **Administración → Clientes de integración** (se muestra una vez) |
| `QTPILLO_MCP_HOST`, `QTPILLO_MCP_PORT`, `QTPILLO_MCP_PATH` | solo http; defectos `127.0.0.1`, `8100`, `/mcp` |
| `QTPILLO_MCP_RPS`, `QTPILLO_MCP_BURST` | límite de llamadas por cliente; defectos `5` y `10` |
| `QTPILLO_MCP_ORIGENES_PERMITIDOS` | orígenes del backoffice separados por comas (`https://` salvo loopback); vacía = sin CORS. La consola de integración (`/backoffice/integracion`) llama al MCP desde el navegador: en local, `http://localhost:4200`; publicado, el origen `https://` del backoffice |
| `QTPILLO_MCP_PUBLIC_URL` | canal OpenCode (OAuth): URL base HTTPS del MCP; define el issuer y las URLs de metadata (`/.well-known/*`), `/oauth/authorize`, `/oauth/token`… Sin query ni fragment; loopback solo en desarrollo |
| `QTPILLO_MCP_BACKOFFICE_URL` | canal OpenCode: origen HTTPS del backoffice al que el navegador navega para `/autorizar-mcp` y `/confirmar-decision` |
| `QTPILLO_MCP_OAUTH_ACCESS_TTL_SEGUNDOS`, `QTPILLO_MCP_OAUTH_REFRESH_TTL_SEGUNDOS`, `QTPILLO_MCP_OAUTH_CODIGO_TTL_SEGUNDOS`, `QTPILLO_MCP_CONFIRMACION_TTL_SEGUNDOS` | TTL del canal OpenCode: `300`, `28800`, `120` y `600` (rangos 60..900, 900..86400, 30..300, 60..1800) |
| `QTPILLO_MCP_OAUTH_REDIRECTS_PERMITIDOS` | canal OpenCode: orígenes `https://` exactos a los que el registro dinámico admite redirigir, además del loopback (`127.0.0.1`, `localhost`, `[::1]`, cualquier puerto); vacía = solo loopback (DA-85) |
| `QTPILLO_MCP_OAUTH_ANONIMAS_POR_MINUTO` | `POST /oauth/register` y `GET /oauth/authorize` por dirección y minuto; defecto `30` |
| `QTPILLO_MCP_HOSTS_PERMITIDOS` | valores de `Host` admitidos en las rutas MCP (coma; `host:*` = cualquier puerto; otro → 421); vacía = el host de `QTPILLO_MCP_PUBLIC_URL` más loopback. Un despliegue HTTP sin `QTPILLO_MCP_PUBLIC_URL` fuera de loopback la necesita |
| `QTPILLO_MCP_MAX_CUERPO_BYTES` | tope del cuerpo de una petición MCP (más → 413); defecto `65536` (rango 1024..1048576) |
| `QTPILLO_MCP_RECHAZOS_POR_VENTANA`, `QTPILLO_MCP_RECHAZOS_VENTANA_SEGUNDOS`, `QTPILLO_MCP_RECHAZOS_AUDITADOS_POR_MINUTO` | credenciales rechazadas por dirección antes del 429 `limite_llamadas` en `/mcp`, `/mcp/opencode` y `POST /oauth/token`, su ventana y las filas de rechazo auditadas por minuto (DA-83); defectos `20`, `60`, `600` |
| `QTPILLO_DB_*`, `FORWARDED_ALLOW_IPS` | las mismas de la API (§7.1); `FORWARDED_ALLOW_IPS` vacía = `10.0.1.0/24` |

**OpenCode (OAuth 2.1).** Con `QTPILLO_MCP_PUBLIC_URL` y `QTPILLO_MCP_BACKOFFICE_URL` definidas, el servidor HTTP sirve además `/mcp/opencode`; sin ellas solo sirve el canal legado. Publicar siempre detrás de un proxy TLS 1.2+: el recurso y el authorization server comparten el mismo origen HTTPS, y la URL del backoffice debe estar en la allowlist CORS del MCP. Roles y scopes no cambian: la api key sigue en `X-Qtpillo-Integracion-Key` y el JWT de Supabase solo se usa al aprobar en el navegador y se descarta. Para **revocar** una conexión: `opencode mcp logout qtpillo` (o `POST /oauth/revoke`) invalida grant y tokens; **rollback** completo: retirar las dos variables (el canal desaparece) o revertir la migración 95, sin borrar decisiones ni custodia ya emitidas. Diagnóstico: `GET /salud` (solo dice si el proceso responde) y el estado en `opencode mcp list`; ante `confirmacion_requerida`, abrir `/confirmar-decision`; ante `validador_invalido`, revisar el rol vigente de la cuenta.

```bash
set -a; . ./.env.api.local; . ./.env.supabase-runtime.local; set +a
QTPILLO_MCP_TRANSPORTE=stdio QTPILLO_MCP_API_KEY=<clave> python -m uv run --frozen python -m qtpillo_mcp   # stdio
QTPILLO_MCP_TRANSPORTE=http python -m uv run --frozen python -m qtpillo_mcp                                   # http
curl http://127.0.0.1:8100/salud        # {"estado":"ok"} (sin versiones ni transporte)
```

Salida `2`: configuración inválida (el mensaje nombra la variable, nunca su valor); `3`: la api key de stdio no autentica. Pruebas: `python -m uv run --frozen python -m pytest --import-mode=importlib -m "not integracion" services/mcp/tests -q` (dentro de `pnpm verify`). Humo sin interfaz con el Inspector: `npx @modelcontextprotocol/inspector --cli <ruta a .venv/Scripts/python.exe> -m qtpillo_mcp --method tools/list` con las variables de stdio en el entorno.

## 9. Simulador externo (`services/sim-externo`)

Hace de SSDD/Dei contra la API y el MCP ya arrancados (§7 y §8, este con `QTPILLO_MCP_TRANSPORTE=http`); detalle en [`services/sim-externo/README.md`](../services/sim-externo/README.md) y normativa en [`arquitectura/integracion.md`](arquitectura/integracion.md). No se conecta a la base.

| variable | valor |
|---|---|
| `QTPILLO_SIM_EXTERNO_API_KEY` | api key `qtp_<64 hex>` de un cliente de prueba (Administración → Clientes de integración) |
| `QTPILLO_MCP_URL`, `QTPILLO_API_URL` | orígenes del MCP y de la API (`http://127.0.0.1:8100`, `http://127.0.0.1:8000` en local) |
| `QTPILLO_SIM_EXTERNO_EXPEDIENTE` | expediente designado en `en_revision`; sin él los pasos que deciden se omiten |
| `QTPILLO_SIM_EXTERNO_API_KEY_RESTRINGIDA` | opcional: cliente sin `estadisticas:leer` |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `QTPILLO_VALIDADOR_EMAIL`, `QTPILLO_VALIDADOR_PASSWORD` | sesión del validador por *password grant* (solo para decidir) |

```bash
python -m uv run --frozen python services/sim-externo/simular_externo.py todos --dry-run   # sin variables ni red
python -m uv run --frozen python services/sim-externo/simular_externo.py todos --informe informe-sim.md
python -m uv run --frozen python -m qtpillo_sim_externo.receptor --puerto 8765            # bandeja local opcional
```

Salida `0`: todo cumple; `1`: algún paso no cumple; `2`: configuración inválida (nombra la variable, nunca su valor).

## 10. Despliegue de producción

La web (portal y backoffice), la API, el MCP y el worker corren en un VPS con Dokploy, construidos desde la rama `development` con las imágenes de [`infra/contenedores`](../infra/contenedores/README.md): `https://app.qtpillo.com` (portal), `https://backoffice.qtpillo.com`, `https://api.qtpillo.com` y `https://mcp.qtpillo.com`. La base sigue en el proyecto de Supabase del reto (§4). Dominios, configuración por app, montajes, modelos del worker, Auth, operación y verificación están en [`infra/despliegue`](../infra/despliegue/README.md).

### 10.1 Variables de protección y parada por app

Los valores por defecto sirven para una réplica de cada app en el VPS de 4 vCPU; solo se ponen en Dokploy los que cambian. Recursos por app, respaldos, monitoreo, panel y protección de la rama, en [`infra/despliegue`](../infra/despliegue/README.md), «Endurecimiento y escalado».

| app | variables | producción |
|---|---|---|
| `api` | `QTPILLO_API_ORIGINALES_*`, `QTPILLO_API_VERIFICACION_*`, `QTPILLO_API_RECHAZOS_*`, `QTPILLO_API_AVISOS_MANUALES_*`, `QTPILLO_WEBHOOK_HOSTS_PERMITIDOS`, `QTPILLO_DB_*` (§7.1) | defectos, salvo `QTPILLO_WEBHOOK_HOSTS_PERMITIDOS` con el host del destino real de los avisos (el mismo valor que en el worker); `FORWARDED_ALLOW_IPS=10.0.1.0/24` viene en la imagen |
| `mcp` | `QTPILLO_MCP_HOSTS_PERMITIDOS`, `QTPILLO_MCP_MAX_CUERPO_BYTES`, `QTPILLO_MCP_OAUTH_REDIRECTS_PERMITIDOS`, `QTPILLO_MCP_OAUTH_ANONIMAS_POR_MINUTO`, `QTPILLO_MCP_RECHAZOS_*`, `QTPILLO_DB_*` (§8) | defectos: con `QTPILLO_MCP_PUBLIC_URL=https://mcp.qtpillo.com`, los `Host` admitidos son ese host y loopback, y las redirecciones de OAuth solo loopback (OpenCode). `FORWARDED_ALLOW_IPS=10.0.1.0/24` viene en la imagen |
| `worker` | `WORKER_SHUTDOWN_GRACE_S`, `WORKER_HEALTH_FILE`, `WORKER_MAX_RUN_SECONDS`, `CATNET_NUM_THREADS`, `QTPILLO_WEBHOOK_HOSTS_PERMITIDOS` | `QTPILLO_WEBHOOK_HOSTS_PERMITIDOS` con el host del destino real de los avisos, igual que en la API;  la imagen trae `WORKER_SHUTDOWN_GRACE_S=5` y `WORKER_HEALTH_FILE=/tmp/qtpillo-worker.latido` (HEALTHCHECK: archivo con más de 180 s → `unhealthy`); `CATNET_NUM_THREADS=2`. `StopGracePeriod` del servicio ≥ `WORKER_SHUTDOWN_GRACE_S` + 10 s: con el valor por defecto bastan los 10 s de Swarm; si se sube el margen, se sube también `StopGracePeriod` en la configuración de Swarm de la app |

### 10.2 Orden de despliegue: la base antes que el código

Cuando un lote cambia la firma o el contrato de una función que el código nuevo llama, el lote se aplica al remoto (§4 y §4.1: arnés en los dos órdenes, `--dry-run`, `db push`, comprobaciones posteriores y `supabase gen types … --linked`) **antes** de desplegar ese código desde `development`. Los lotes 124 a 126 siguen ese orden:

1. Push de `20261006000100_124_endurecimiento_seguridad`, `20261006000200_125_cola_posesion_y_limites` y `20261006000300_126_mcp_confirmacion_atomica` juntos (DA-02). Cada lote fija `lock_timeout` de 10 s: si un candado ocupado lo aborta, se reintenta en un momento de menos tráfico.
2. Regenerar `database.types.ts` (trae `conteos_bandeja`) y desplegar el código: worker, MCP, API y web.

Entre los dos pasos, el código anterior sigue funcionando con estas excepciones, que duran lo que tarda el despliegue: el worker anterior llama a la cola sin `p_worker_id` ni `p_intento` y conserva su comportamiento; el MCP anterior llama a `mcp_oauth_rotar_refresh` con la firma retirada, así que un refresh de OpenCode falla y la persona vuelve a autorizar, y sus decisiones con confirmación quedan bloqueadas (fallo cerrado); la consola de integración anterior filtra `auditoria_log` por `actor_id`, columna que `authenticated` ya no lee, y su listado falla hasta desplegar la web. Al revés (código nuevo sobre la base anterior), el worker llamaría a `liberar_analisis` y a la cola con parámetros que no existen y el MCP no podría rotar refresh.

El lote 132 (`20261011000700_132_avisos_salientes_endurecimiento`) es la excepción: va **después** del código. Cambia las firmas de `registrar_intento`, `marcar_resultado` y `registrar_intervencion_manual` (reciben el reclamo) y añade `reclamar_avisos`, `reclamar_aviso`, `liberar_reclamo_aviso` y `aviso_purgado` (DA-87). Primero se despliegan la API y el worker; sin las funciones de reclamo, la entrega falla cerrada: ni la API en línea ni el worker publican un aviso, que sigue pendiente. En cuanto termina el despliegue se aplica el lote 132 (§4.1) y la API y el worker empiezan a reclamar y entregar los pendientes.

## 11. Cloudflare R2: dataset de entrenamiento

El dataset de entrenamiento (DA-91, DA-92) vive en el bucket privado `qtpillo-dataset` de la cuenta de Cloudflare del reto. Estado deseado, vía principal con el MCP oficial y reproducción con `configurar_r2.py` en [`infra/cloudflare-r2`](../infra/cloudflare-r2/README.md); exportador en [`services/worker`](../services/worker/README.md) («Exportación del dataset de entrenamiento»); tarea programada en [`infra/despliegue`](../infra/despliegue/README.md).

**Bucket.** Lo crea y configura el MCP oficial con OAuth (`cloudflare-bindings` y `cloudflare-api`). Para comprobarlo, o para reproducirlo sin el MCP, con un token de cuenta «Workers R2 Storage Write» en `.env.cloudflare.local`:

```bash
bash scripts/entorno.sh --comprobar cloudflare
source scripts/entorno.sh cloudflare
python -m uv run --frozen python infra/cloudflare-r2/configurar_r2.py --dry-run   # «sin cambios» contra el bucket configurado
python -m uv run --frozen python infra/cloudflare-r2/configurar_r2.py             # solo si el dry-run propone cambios
```

**Token de objetos del worker.** En el panel (R2 object storage → API Tokens → Create Account API token) con «Object Read & Write» limitado a `qtpillo-dataset`; el panel muestra una sola vez el Access Key ID (el identificador del token) y el Secret Access Key (el SHA-256 de su valor). Van a `R2_ACCESS_KEY_ID` y `R2_SECRET_ACCESS_KEY` de `.env.cloudflare.local` y del entorno del worker en Dokploy, junto con `CLOUDFLARE_ACCOUNT_ID`, `R2_BUCKET` y una `QTPILLO_DATASET_SAL` de al menos 32 bytes (`python -c "import secrets; print(secrets.token_hex(32))"`) que no se vuelve a cambiar.

**Exportación en local.** Necesita además las variables del perfil `worker` (conexión como `qtpillo_worker` y la clave de servicio, solo para descargar la derivada redactada) y que la base tenga los lotes 118 y 119:

```bash
source scripts/entorno.sh worker
python -m uv run --frozen python -m qtpillo_worker.exportar_dataset_cli --comprobar                 # PUT, HEAD y DELETE en comprobaciones/; no exige la bandera
QTPILLO_EXPORTACION_HABILITADA=1 python -m uv run --frozen python -m qtpillo_worker.exportar_dataset_cli --dry-run   # solo lee la base
QTPILLO_EXPORTACION_HABILITADA=1 python -m uv run --frozen python -m qtpillo_worker.exportar_dataset_cli             # exporta y aplica los retiros
```

Sin `QTPILLO_EXPORTACION_HABILITADA=1` la herramienta sale con 0 («desactivada») sin tocar la base ni R2. Códigos: 0 hecho, sin trabajo, desactivada o dry-run sin hallazgos; 1 fallo remoto o casos sin exportar; 2 configuración (nombra la variable, nunca su valor).

**Pruebas sin red.**

```bash
python -m uv run --frozen python -m pytest --import-mode=prepend -m "not integracion" services/worker/tests/test_sigv4_r2.py services/worker/tests/test_cliente_r2.py services/worker/tests/test_exportacion_entrenamiento.py services/worker/tests/test_exportar_dataset_cli.py -q
python -m uv run --frozen python -m pytest --import-mode=importlib infra/cloudflare-r2/tests scripts/test_entorno.py -q
```
