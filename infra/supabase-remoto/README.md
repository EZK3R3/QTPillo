# infra/supabase-remoto — operaciones sobre el proyecto Supabase del reto

Herramientas que actúan sobre el proyecto `tbfavkyhghnxzjtbtedt` por fuera de las migraciones. Ninguna
imprime secretos; todas se detienen (código 2) si el entorno apunta a otro proyecto.

## `provisionar_credencial.py` — credencial de un rol de servicio

Fija la contraseña de `qtpillo_api` o `qtpillo_simulador` y deja su URL de conexión en un archivo local.
Las migraciones no fijan contraseñas: el lote 25 anula las de `qtpillo_worker` y `qtpillo_api`, y el
lote 42 la de `qtpillo_simulador`, **cada vez que se aplican**. Provisionar es, por tanto, un paso posterior
a migrar (paso G.2 del change `reto1-api-custodia-conector`), y hay que repetirlo tras un `db reset` local
o si el lote 42 volviera a aplicarse en algún entorno.

### Qué garantiza

| garantía | cómo |
|---|---|
| Solo `qtpillo_api` y `qtpillo_simulador` | lista blanca; `qtpillo_worker` u otro rol → código 2 sin conectar (su credencial no se rota desde aquí) |
| Solo el proyecto del reto | `SUPABASE_PROJECT_REF` debe estar en `QTPILLO_SUPABASE_REFS_PERMITIDOS` (por defecto el ref del reto) y la URL de administración debe ser del usuario `postgres` de ese ref en `db.<ref>.supabase.co`, `<ref>.supabase.co` o `*.pooler.supabase.com` (usuario `postgres.<ref>`), con `sslmode` `require`, `verify-ca` o `verify-full` |
| La contraseña en claro nunca viaja al servidor | el cliente genera `secrets.token_urlsafe(32)`, calcula el verificador `SCRAM-SHA-256$4096:<salt>$<StoredKey>:<ServerKey>` (RFC 5802/7677, SASLprep RFC 4013) y ejecuta `alter role <rol> with login nobypassrls password '<verificador>'`; PostgreSQL lo almacena tal cual, así que ni el registro del servidor ni `pg_stat_statements` ven la clave |
| Sin secretos en pantalla ni en argumentos | la URL va al archivo de `--salida` con permisos restrictivos (0600; en Windows, ACL solo del usuario); en stdout solo `{rol, via, verificado, huella_url_sha256}`; stderr muestra rol, host enmascarado y resultado |
| El archivo de salida no entra al repositorio | `--salida` dentro de la raíz git solo se admite si se llama `.env.<nombre>.local` y `git check-ignore` confirma que está ignorado |
| No sobreescribe una credencial viva | si el rol ya tiene contraseña (o `pg_authid` no es legible), exige `--rotar`; para `qtpillo_api`, cuya URL ya está en uso, preguntar antes |
| Verificación real | conecta como el rol con la credencial nueva: `current_user`, `rolbypassrls = false` y privilegios que lo distinguen del worker (`tomar_analisis(text)` sin EXECUTE; `tomar_analisis_simulado(text)` o `firmar_evento(bigint, uuid, bytea)` con EXECUTE según el rol). Con la conexión de administración comprueba además que `pg_authid.rolpassword` empieza por `SCRAM-SHA-256$`, lo que el pgTAP 17 exige |

**Alcance de `sslmode=require`.** Con `require` las conexiones van cifradas pero el cliente **no autentica al
servidor**: protege el canal frente a escuchas pasivas, no frente a la suplantación del host. Un servidor falso que
respondiera al nombre del pooler no vería la contraseña en claro (SCRAM no la envía), pero sí obtendría el intercambio
SCRAM de la conexión de verificación —material para un ataque fuera de línea contra la contraseña recién generada— y
podría interceptar el `alter role`. La alternativa que sí autentica es `verify-full`, que comprueba la cadena de
confianza y que el certificado corresponde al host: descargar el certificado CA del proyecto desde el Dashboard
(Project Settings → Database → SSL configuration → «Download certificate»), guardarlo fuera del repositorio y poner en
la URL de administración `?sslmode=verify-full&sslrootcert=<ruta al .crt>`; la herramienta pasa esa URL a libpq tal
cual (solo exige que `sslmode`, si viene, sea `require`, `verify-ca` o `verify-full`). La URL que escribe en `--salida`
para el rol lleva `sslmode=require`, y la verificación como el rol la usa así; quien consuma esa URL
(`SUPABASE_API_DB_URL`, `QTPILLO_SIMULADOR_DB_URL`) puede sustituir `require` por `verify-full` con el mismo
`sslrootcert`. En redes de confianza, `require` es un riesgo conocido y aceptado.

### Requisitos

- Python 3.13 del workspace (`python -m uv run --frozen …`) con psycopg 3 (ya es dependencia de `services/api`
  y `services/simulador`). El cálculo SCRAM es biblioteca estándar.
- En el entorno del proceso, cargadas por quien ejecuta y nunca leídas de un archivo por la herramienta:
  `SUPABASE_PROJECT_REF`, y `SUPABASE_POOL` (o, si falta, `SUPABASE_DB_URL`) con la credencial del usuario
  `postgres` del proyecto. Opcionales: `QTPILLO_SUPABASE_REFS_PERMITIDOS`, `SUPABASE_POOLER_HOST`.
- Migraciones aplicadas en el remoto (el rol debe existir: lote 42 para `qtpillo_simulador`).

Cargar `.env.supabase-deploy.local` sin imprimirlo, desde la raíz del repo:

```bash
# Git Bash
set -a; . ./.env.supabase-deploy.local; set +a
```

```powershell
# PowerShell
Get-Content .env.supabase-deploy.local | Where-Object { $_ -match '^[A-Z_]+=' } |
  ForEach-Object { $k, $v = $_ -split '=', 2; Set-Item -Path "env:$k" -Value $v.Trim('"') }
```

### Uso (G.2: `qtpillo_simulador`)

```bash
# 1. Plan sin conexión, sin alter role y sin escritura (muestra rol, ref, hosts enmascarados, usuario resultante, SQL con marcador)
python -m uv run --frozen python infra/supabase-remoto/provisionar_credencial.py --rol qtpillo_simulador --dry-run \
  --salida "$HOME/.qtpillo/credenciales-remoto.env"

# 2. Provisionar y verificar; la URL queda en el archivo, nunca en pantalla
python -m uv run --frozen python infra/supabase-remoto/provisionar_credencial.py --rol qtpillo_simulador \
  --salida "$HOME/.qtpillo/credenciales-remoto.env"
# stdout: {"rol": "qtpillo_simulador", "via": "pooler", "verificado": true, "huella_url_sha256": "…"}

# 3. Copiar la línea QTPILLO_SIMULADOR_DB_URL=… de ese archivo a .env.supabase-runtime.local (ignorado por git)
```

| opción | valor por defecto | efecto |
|---|---|---|
| `--rol` | obligatorio | `qtpillo_api` o `qtpillo_simulador` |
| `--via` | `pooler` | forma de la URL escrita: `pooler` → `postgresql://<rol>.<ref>:<clave>@<region>.pooler.supabase.com:<puerto>/postgres?sslmode=require` (Supavisor identifica el proyecto por el sufijo del usuario, la forma que ya usa `SUPABASE_API_DB_URL`); `directo` → `postgresql://<rol>:<clave>@db.<ref>.supabase.co:5432/postgres?sslmode=require` (el host directo solo resuelve por IPv6 en el plan gratuito) |
| `--puerto` | `5432` | pooler: `5432` sesión (psycopg con `prepare_threshold=None` funciona en ambos) o `6543` transacción |
| `--pooler-host` | host de la URL de administración si es del pooler; si no, `SUPABASE_POOLER_HOST` | necesario con `--via pooler` cuando la URL de administración es directa |
| `--variable` | `QTPILLO_SIMULADOR_DB_URL` / `SUPABASE_API_DB_URL` | nombre de la línea escrita; se reemplaza si ya existe y se conservan las demás líneas |
| `--salida` | obligatorio salvo `--dry-run` | archivo `.env` destino, fuera del repositorio |
| `--rotar` | no | permite reemplazar una contraseña existente |
| `--dry-run` | no | plan sin secretos; no conecta, no altera, no escribe |

Códigos de salida: `0` provisionado y verificado · `1` fallo de ejecución o de verificación · `2` guarda o uso.
Si el `alter role` se aplicó pero la verificación como el rol falló (por ejemplo, el pooler no es alcanzable
desde esta red), la URL **sí** queda escrita en `--salida`, stdout lleva `"verificado": false` y el código
es `1`: la credencial existe y no se pierde; repetir la verificación desde otra red antes de usarla.

### Qué NO hacer

- No pasar `--rol qtpillo_worker`: se rechaza; su credencial se gestiona aparte y no se rota (DA-28).
- No rotar `qtpillo_api` sin preguntar: su URL vigente está en `.env.supabase-runtime.local` y la API la usa;
  la herramienta exige `--rotar` para reemplazarla.
- No poner la contraseña ni la URL en un argumento, en un chat, en `docs/` ni en una migración. Solo se
  documenta la fecha, el rol, el resultado de la verificación y la huella.
- No usar el SQL Editor ni `execute_sql` para esto: la herramienta es el único camino y deja verificación.

### Reversión

`alter role qtpillo_simulador password null;` como `postgres` (psql por el pooler con la credencial de
`.env.supabase-deploy.local` en el entorno) deja al rol sin poder iniciar sesión hasta la siguiente
provisión. Nunca se revierte `qtpillo_api` ni `qtpillo_worker` sin acordarlo.

### Pruebas

```bash
python -m uv run --frozen pytest infra/supabase-remoto/tests -q -p no:cacheprovider
```

Sin red: vector del RFC 7677 §3 (la prueba de cliente y la firma de servidor publicadas salen de las
claves que deriva la herramienta), derivación independiente con `hashlib`, SASLprep, lista blanca, guardas
de ref/host/TLS, `--dry-run` sin conexión ni escritura, rechazo de `--salida` dentro del repositorio, flujo
completo con conexión simulada (stdout y stderr sin la contraseña, el verificador ni la URL) y `--rotar`.
Con el PostgreSQL 17 local de `127.0.0.1:5432` (`QTPILLO_TEST_PG_ADMIN_URL` para otro destino): crea el rol
temporal `qtpillo_prueba_scram`, le aplica el verificador, comprueba que `pg_authid` lo guarda tal cual, que
la contraseña en claro abre sesión y la incorrecta no, y que libpq (`PQencryptPasswordConn`) deriva las
mismas claves sobre el mismo salt; borra el rol al terminar. Esa prueba se omite si no hay servidor local.
No usa el arnés de `infra/pg-harness`.
