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

Cargar la configuración sin imprimirla, desde la raíz del repo, con el cargador único (resuelve el directorio
de los `.env.*.local`, también desde un worktree):

```bash
# Git Bash
source scripts/entorno.sh deploy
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

## `configurar_auth.py` — Auth del proyecto: SMTP propio, contraseñas y correos

Aplica al proyecto la configuración de Auth que vive en el repositorio: `supabase/config.toml` y
`supabase/templates/` (los mismos archivos que usa `supabase start`) más el SMTP de `.env.smtp.local`. Es el
único camino para cambiar esa parte de Auth en el remoto (DA-76): lo que se edite a mano en el Dashboard lo
revierte la siguiente corrida.

### Qué garantiza

| garantía | cómo |
|---|---|
| Solo el proyecto del reto | `SUPABASE_PROJECT_REF` debe estar en `QTPILLO_SUPABASE_REFS_PERMITIDOS` (por defecto, solo `tbfavkyhghnxzjtbtedt`); si no, código 2 sin abrir ninguna conexión. El perfil `auth` de `scripts/entorno.sh` no deduce esa lista del ref cargado |
| Estado deseado reproducible | `config.toml` leído con `tomllib`, asuntos y plantillas de los mismos archivos, y `SMTP_*` del entorno. Las rutas se resuelven como la CLI 2.84.2: el `content_path` de una plantilla es relativo a la raíz del repositorio y el de un aviso, a `supabase/` |
| Idempotencia | GET → diff → PATCH solo de lo que cambia; una segunda corrida dice «sin cambios». `uri_allow_list` se amplía por unión y nunca pierde una URL del remoto |
| Orden | PATCH 1 (SMTP, seguridad, límites, redirecciones) → GET de comprobación → PATCH 2 (asuntos, plantillas, avisos) → GET con la huella sha256 de cada plantilla. El plan gratuito rechaza las plantillas sin SMTP propio (HTTP 400): un PATCH 1 fallido o que el GET no refleje detiene la corrida |
| Sin secretos | la clave SMTP aparece como «(definida)» y las plantillas como `sha256:<12 hex>`. Ni la clave ni el token de acceso llegan a stdout, stderr, al respaldo, a un `repr` ni al texto de un error (se sustituyen por `***`) |
| Clave SMTP comparable sin mostrarla | el GET no devuelve la clave: se compara su HMAC-SHA256 con el ref como clave, la misma huella con la que la CLI (`config push`) decide si la clave cambió |
| Respaldo antes de modificar | JSON con el valor previo de cada clave del alcance (plantillas completas incluidas, `smtp_pass` solo como estado), fuera del repositorio y de cualquier árbol git; por defecto en el directorio temporal del usuario (`qtpillo-auth-respaldo-<ref>-<UTC>.json`); nunca sobreescribe |
| DNS del remitente | `--verificar-dns` solo lee DNS por HTTPS (`cloudflare-dns.com`), sin el token, sigue los CNAME y no llama a Supabase; nunca propone registros en un nombre que ya es CNAME (ver «DNS del dominio») |

### Qué configura

PATCH 1 — SMTP, seguridad, límites y redirecciones:

| clave de la Management API | valor | origen |
|---|---|---|
| `smtp_host`, `smtp_port` (texto), `smtp_user`, `smtp_pass`, `smtp_admin_email`, `smtp_sender_name` | `SMTP_HOST`, `SMTP_PORT` (465, 587, 2465 o 2587), `SMTP_USER`, `SMTP_PASS`, `SMTP_REMITENTE`, `SMTP_NOMBRE` | `.env.smtp.local` |
| `smtp_max_frequency` | 60 | `[auth.email] max_frequency = "60s"` |
| `external_email_enabled` | `true` | `[auth.email] enable_signup` |
| `mailer_autoconfirm` | `false` | `[auth.email] enable_confirmations = true` |
| `sms_autoconfirm` | `false` | `[auth.sms] enable_confirmations = true`, con la misma lectura que `supabase start` (GoTrue combina las dos autoconfirmaciones: con cualquiera activa, `/signup` responde `422 user_already_exists` ante un correo ya confirmado). El alta por teléfono sigue deshabilitada. `supabase config push` no se usa: la CLI 2.84.2 envía esta clave sin negar |
| `mailer_secure_email_change_enabled` | `true` | `[auth.email] double_confirm_changes` |
| `mailer_otp_length`, `mailer_otp_exp` | 6, 3600 | `[auth.email] otp_length`, `otp_expiry` |
| `password_min_length`, `password_required_characters` | 8, `""` | `[auth] minimum_password_length`, `password_requirements` |
| `rate_limit_email_sent` | 30 | `[auth.rate_limit] email_sent` |
| `security_update_password_require_reauthentication` | `false` | `[auth.email] secure_password_change` |
| `security_update_password_require_current_password` | `true` | solo remoto: la CLI no expone la clave. GoTrue exime la cuenta que aún no tiene contraseña y toda sesión abierta con un código o un enlace de correo (AMR `otp`, `magiclink` o `recovery`: alta, enlace mágico, invitación, cambio de correo y recuperación), no solo la recuperación: tras un `/verify`, la contraseña se fija sin pedir la actual |
| `uri_allow_list` | unión con `https://app.qtpillo.com`, `https://backoffice.qtpillo.com` y `http://localhost:4200`, cada uno también con `/**` | constante de la herramienta |

PATCH 2 — asuntos, plantillas y avisos (los asuntos, de `config.toml`; el contenido, del archivo):

| tipo | claves | archivo |
|---|---|---|
| `confirmation` | `mailer_subjects_confirmation`, `mailer_templates_confirmation_content` | `confirmacion.html` |
| `recovery` | `mailer_subjects_recovery`, `mailer_templates_recovery_content` | `recuperacion.html` |
| `email_change` | `mailer_subjects_email_change`, `mailer_templates_email_change_content` | `cambio_correo.html` |
| `magic_link` | `mailer_subjects_magic_link`, `mailer_templates_magic_link_content` | `enlace_magico.html` |
| `invite` | `mailer_subjects_invite`, `mailer_templates_invite_content` | `invitacion.html` |
| `reauthentication` | `mailer_subjects_reauthentication`, `mailer_templates_reauthentication_content` | `reautenticacion.html` |
| aviso `password_changed` | `mailer_notifications_password_changed_enabled`, `mailer_subjects_password_changed_notification`, `mailer_templates_password_changed_notification_content` | `aviso_contrasena.html` («Se creó o se cambió…»: GoTrue lo envía cada vez que una cuenta con correo recibe una contraseña, también la primera de una cuenta que venía de una sesión anónima y la que reemplaza la de un alta previa sin confirmar) |
| aviso `email_changed` | `mailer_notifications_email_changed_enabled`, `mailer_subjects_email_changed_notification`, `mailer_templates_email_changed_notification_content` | `aviso_correo.html` |

Fuera de su alcance: `site_url` (`https://app.qtpillo.com`, base de los enlaces de los avisos), la
protección con CAPTCHA y `password_hibp_enabled` (plan Pro). En local no hay SMTP propio: los correos van a
Mailpit (`[inbucket]`) y `site_url` y las redirecciones son de `localhost:4200`.

### Requisitos

- Python 3.13 del workspace (`python -m uv run --frozen …`) con `httpx` (dependencia de `services/api` y
  otros miembros del workspace).
- `.env.supabase-deploy.local` con `SUPABASE_PROJECT_REF` y `SUPABASE_ACCESS_TOKEN` (token personal de
  supabase.com con acceso al proyecto) y `.env.smtp.local` con los seis `SMTP_*` (nombres en `.env.example`).
  El perfil `auth` toma del primero solo esas dos variables.
- En Resend: dominio verificado con los registros de la sección «DNS del dominio», sin seguimiento de aperturas
  ni de clics y una API key con permiso solo de envío.
- Las plantillas enlazan páginas de la web (`/confirmar-correo`, `/restablecer-contrasena`,
  `/recuperar-contrasena`, `/contacto`): el PATCH 2 se aplica cuando la web publicada ya las tiene o justo
  antes de publicarla.

### DNS del dominio (esquema vigente de Resend)

Resend delega el envío en subdominios que el dominio apunta al proveedor por CNAME; el destino del CNAME
publica el MX de rebotes y el SPF. Para `qtpillo.com`:

| nombre | registro en la zona | qué publica el destino |
|---|---|---|
| `resend._domainkey.qtpillo.com` | TXT con la clave DKIM (`p=…`) | — |
| `send.qtpillo.com` | CNAME `send.forge.rmta.net.` | MX `10 feedback.forge.rmta.net` y TXT `v=spf1 ip4:… ~all` |
| `rsend.qtpillo.com` | CNAME `rsend.forge.rmta.net.` | MX `10 feedback-smtp.us-east-1.amazonses.com` y TXT `v=spf1 include:amazonses.com ~all` |
| `_dmarc.qtpillo.com` | TXT `v=DMARC1; p=none;` | — |

Un nombre con CNAME no admite otros registros: el MX y el SPF de `send` y `rsend` se cambian en Resend (o en
el destino), nunca añadiendo MX o TXT en `send.qtpillo.com` ni en `rsend.qtpillo.com`. Los valores concretos
(hosts, IP, `include`) los fija el proveedor y pueden cambiar.

`--verificar-dns` consulta por DoH, que sigue la cadena de CNAME, y termina con código 0 cuando existe el TXT
DKIM con clave y al menos uno de `send` o `rsend` resuelve, directo o por CNAME, a un MX y a un TXT que empieza
por `v=spf1`; no exige ningún host, IP ni `include` concretos, así que el esquema con MX y TXT escritos en el
propio subdominio también vale. Informa cada nombre con su cadena de CNAME y los valores encontrados, y el
DMARC como aviso. Cuando falta algo en un nombre con CNAME, indica que lo publica el destino y que se revisa
en Resend.

### Procedimiento

Una persona aplica; otra revisa el `--dry-run` antes de cualquier PATCH.

```bash
bash scripts/entorno.sh --comprobar auth     # presentes y faltantes, sin valores
source scripts/entorno.sh auth
python -m uv run --frozen python infra/supabase-remoto/configurar_auth.py --verificar-dns     # 1. DNS listo: código 0
python -m uv run --frozen python infra/supabase-remoto/configurar_auth.py --dry-run           # 2. diff revisado por otra persona
python -m uv run --frozen python infra/supabase-remoto/configurar_auth.py --solo smtp         # 3. PATCH 1 y comprobación
python -m uv run --frozen python infra/supabase-remoto/configurar_auth.py --solo plantillas   # 4. PATCH 2 y huellas
python -m uv run --frozen python infra/supabase-remoto/configurar_auth.py --dry-run           # 5. «sin cambios»
```

Sin `--solo`, la herramienta hace los pasos 3 y 4 seguidos. En stderr va el diff (`clave  antes -> después`)
y el avance; en stdout, un JSON sin secretos:

```json
{"ref": "…", "modo": "aplicar", "alcance": "todo",
 "cambios": {"smtp": ["smtp_host", "…"], "plantillas": ["mailer_subjects_confirmation", "…"]},
 "aplicados": ["smtp", "plantillas"], "respaldo": "…/qtpillo-auth-respaldo-<ref>-<UTC>.json",
 "smtp_pass": "comprobada", "huellas": {"confirmation": "<sha256[:12]>", "…": "…"}}
```

Tras aplicar se comprueba: la segunda corrida dice «sin cambios»; las `huellas` coinciden con las de los
archivos del repositorio; `smtp_pass` es `comprobada`. Si fuera `no_comprobable`, el remoto no expone la
huella de la clave: la herramienta la reenvía en cada corrida (sin efecto) y la comprobación de la clave es
el envío real de un correo.

| opción | efecto |
|---|---|
| (sin opciones) | PATCH 1 y PATCH 2 en orden, con respaldo previo |
| `--dry-run` | solo GET y diff; ni PATCH ni respaldo |
| `--solo smtp` · `plantillas` · `todo` | PATCH 1, PATCH 2 (exige SMTP propio ya aplicado) o ambos (por defecto) |
| `--respaldo RUTA` | archivo nuevo o carpeta, fuera del repositorio y de cualquier árbol git |
| `--verificar-dns` | solo DNS del dominio de `SMTP_REMITENTE` (o `qtpillo.com`): DKIM y MX y SPF en `send` o `rsend`, siguiendo los CNAME; DMARC como aviso; se usa sola |

Códigos de salida: `0` aplicado, sin cambios o dry-run · `1` fallo de la API, de la red o de la comprobación
posterior (o DNS incompleto) · `2` guarda o uso (ref ajeno, variable ausente, puerto fuera de la lista,
`config.toml` o plantilla inválidos, respaldo dentro del repositorio), sin ningún PATCH.

### Reversión

El respaldo guarda, en `claves`, el valor previo de cada clave que la corrida podía tocar. Revertir es un
PATCH a `/v1/projects/<ref>/config/auth` con esas claves (salvo `smtp_pass`, que nunca se guarda) desde un
entorno cargado con `source scripts/entorno.sh auth`; la herramienta no tiene modo de reversión propio.

### Qué NO hacer

- No cambiar en el Dashboard lo que gestiona la herramienta: se edita en el repositorio y se aplica.
- No pasar la clave SMTP ni el token por argumento, ni pegarlos en un chat, en `docs/` o en el respaldo.
- No aplicar el PATCH 2 antes de que la web publicada tenga las páginas que enlazan las plantillas.

### Pruebas

```bash
python -m uv run --frozen python -m pytest --import-mode=importlib infra/supabase-remoto/tests scripts/test_entorno.py -q
```

Sin red (`httpx.MockTransport`): `test_configurar_auth.py` cubre el estado deseado desde `config.toml`, las
guardas con código 2 sin red (ref ajeno, lista de refs, puerto, variables, remitente, respaldo dentro del
repositorio o de otro árbol git, `config.toml` roto), el `--dry-run` sin PATCH, el orden PATCH 1 → GET →
PATCH 2 → GET, la unión de `uri_allow_list`, la idempotencia, la parada ante un PATCH 1 fallido o no
reflejado, la clave sin huella comparable, que ningún secreto aparece en stdout, stderr ni el respaldo, y el
`--verificar-dns` contra un DoH simulado que sigue cadenas de CNAME (esquema vigente de Resend, MX y TXT
directos de cualquier proveedor, destino sin registros o inexistente, un solo subdominio completo, DKIM sin
clave, DMARC ausente, error del resolutor) y nunca propone registros en un nombre con CNAME.
`test_plantillas_auth.py` fija el contrato de las plantillas: asunto
y archivo por tipo, HTML UTF-8 `lang="es"` sin recursos externos ni `{{ .ConfirmationURL }}`, enlace a página
propia con `token_hash` en el fragmento y el `type` correcto (también como texto), código solo donde
corresponde, solo variables que GoTrue entrega a cada tipo, colores de la marca con contraste AA y la misma
lectura que hace la herramienta. Ambas corren en `pnpm verify`.
