# infra/cloudflare-r2 — bucket del dataset de entrenamiento

El dataset de entrenamiento ([decisiones.md](../../docs/arquitectura/decisiones.md) DA-92, DA-93) vive en un bucket
privado de Cloudflare R2. El worker lo llena con `python -m qtpillo_worker.exportar_dataset_cli`, una tarea programada
fuera de la cola ([services/worker/README.md](../../services/worker/README.md), «Exportación del dataset de
entrenamiento»; runbook en [infra/despliegue](../despliegue/README.md)). Esta carpeta describe el bucket y la
herramienta que reproduce y verifica su configuración. Ninguna de las dos vías imprime credenciales.

## Estado deseado

| parte | valor |
|---|---|
| Cuenta | `d5f83dc75ccae7b62e94b7f9311641fe` (la única que admite `configurar_r2.py` por defecto) |
| Bucket | `qtpillo-dataset`: ubicación `enam`, clase `Standard`, jurisdicción `default` |
| Acceso público | dominio r2.dev desactivado; sin dominios personalizados ni CORS |
| Ciclo de vida (5 reglas, el PUT reemplaza todas) | `casos-395d` (`casos/`), `fotos-395d` (`fotos/`) y `manifiestos-395d` (`manifiestos/`): borrar a los 34 128 000 s (395 días: el plazo del expediente más el margen de retiro); `comprobaciones-1d` (`comprobaciones/`): borrar a los 86 400 s; `multipart-1d` (sin prefijo): abortar las subidas multiparte incompletas a los 86 400 s. La regla por defecto de R2 (multiparte a 7 días) queda sustituida |
| Sin expiración | `control/v1/sal.json`: huella no reversible de la sal del seudónimo; si la sal cambia, la exportación se detiene |
| Endpoint S3 de los objetos | `https://<account_id>.r2.cloudflarestorage.com`, región `auto`, estilo de ruta (`/<bucket>/<clave>`) |

Contenido del bucket: `casos/v1/<seudonimo>.json` (`caso_entrenamiento.v1`, un objeto por reporte),
`fotos/v1/<seudonimo>/<orden>.jpg` (la derivada redactada de cada evidencia, solo en el nivel completo), `manifiestos/<AAAA-MM-DD>/<HHMMSS>Z.json`
(`manifiesto_entrenamiento.v1` de cada corrida) y `comprobaciones/` (objetos de prueba). Nunca originales,
coordenadas, relato, comentarios ni identificadores reales.

## Vía principal: MCP oficial de Cloudflare con OAuth

El bucket se crea y se configura con los servidores MCP oficiales, autorizados con OAuth por la persona dueña de la
cuenta (en Claude Code: `/mcp` → autenticar). Están registrados en el proyecto como:

| servidor | URL | para qué |
|---|---|---|
| `cloudflare-bindings` | `https://bindings.mcp.cloudflare.com/mcp` | `r2_buckets_list`, `r2_bucket_create`, `r2_bucket_get`, `r2_bucket_delete` (no cubre ciclo de vida ni dominios) |
| `cloudflare-api` | `https://mcp.cloudflare.com/mcp` | `search` y `execute` sobre toda la API REST de Cloudflare: ciclo de vida, dominio r2.dev, dominios personalizados y CORS |

Pasos, cada uno con la autorización expresa de la persona dueña:

1. `cloudflare-bindings` → `r2_bucket_create` con `qtpillo-dataset` (o `cloudflare-api` → `execute` con
   `POST /accounts/{account_id}/r2/buckets` y `{"name": "qtpillo-dataset", "locationHint": "enam", "storageClass":
   "Standard"}`).
2. `cloudflare-api` → `execute` con `PUT /accounts/{account_id}/r2/buckets/qtpillo-dataset/lifecycle` y las cinco
   reglas de la tabla (el cuerpo exacto es `REGLAS_DESEADAS` de `configurar_r2.py`).
3. `cloudflare-api` → `GET …/domains/managed`; si `enabled` es `true`, `PUT …/domains/managed` con `{"enabled": false}`.
4. `cloudflare-api` → `GET …/domains/custom` (lista vacía) y `GET …/cors` (404 con el código 10059: no hay CORS).
5. Comprobar con `configurar_r2.py --dry-run`: debe responder «sin cambios».

Una sesión de Claude Code no carga un MCP añadido después de arrancar: se reinicia la sesión o se usa
`claude -p "…" --allowedTools "mcp__cloudflare-api__execute"` desde el directorio del proyecto, que toma el OAuth
guardado.

## `configurar_r2.py`: reproducción verificable

Aplica el mismo estado deseado por la API REST (`https://api.cloudflare.com/client/v4`) y detecta la deriva. Sirve
para recrear el bucket en otra cuenta autorizada, para revisar que nadie lo cambió en el panel y como respaldo si el
MCP no está disponible.

| garantía | cómo |
|---|---|
| Solo la cuenta del reto | `CLOUDFLARE_ACCOUNT_ID` debe estar en `QTPILLO_CLOUDFLARE_CUENTAS_PERMITIDAS` (por defecto, solo la del reto); si no, código 2 sin red |
| Idempotente | GET de bucket, ciclo de vida, dominio r2.dev, dominios personalizados y CORS → diff → solo lo que cambia → GET de comprobación; la segunda corrida dice «sin cambios» |
| Lo destructivo no se toca | ubicación, clase o jurisdicción distintas en un bucket existente y cualquier dominio personalizado se informan como deriva y la corrida termina con 1 sin cambiarlos |
| Sin secretos | el token solo viaja en la cabecera a `api.cloudflare.com`; nunca en stdout, stderr, el respaldo, un `repr` ni un error; sin redirecciones |
| Respaldo | antes de modificar, JSON con el estado previo y sin secretos, fuera del repositorio (por defecto, el directorio temporal) |

Rutas usadas (verificadas en la [referencia de R2](https://developers.cloudflare.com/api/resources/r2/) y en la
OpenAPI de Cloudflare): `GET`/`POST /accounts/{account_id}/r2/buckets[/{bucket}]`, `GET`/`PUT …/lifecycle`,
`GET`/`PUT …/domains/managed`, `GET …/domains/custom`, `GET`/`DELETE …/cors`.

```bash
bash scripts/entorno.sh --comprobar cloudflare      # presentes y faltantes, sin valores
source scripts/entorno.sh cloudflare                # CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, R2_BUCKET
python -m uv run --frozen python infra/cloudflare-r2/configurar_r2.py --dry-run      # diff sin cambios ni respaldo
python -m uv run --frozen python infra/cloudflare-r2/configurar_r2.py                # aplica lo que falte y comprueba
python -m uv run --frozen python infra/cloudflare-r2/configurar_r2.py --comprobar-s3 # token de objetos: PUT, HEAD y DELETE
```

`--comprobar-s3` no usa la API REST ni el token de cuenta: delega en `python -m qtpillo_worker.exportar_dataset_cli
--comprobar`, que escribe, lee y borra un objeto en `comprobaciones/` con `R2_ACCESS_KEY_ID` y `R2_SECRET_ACCESS_KEY`
e informa si la sal del entorno coincide con la registrada en el bucket.

Códigos de salida: 0 aplicado, sin cambios o dry-run · 1 fallo remoto, de comprobación o deriva no corregible · 2 guarda
o uso, sin red.

## Credenciales

| credencial | dónde se crea | permiso | quién la usa |
|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` | panel de Cloudflare → API Tokens de la cuenta → Create Token (opcional: el MCP con OAuth no la necesita) | «Workers R2 Storage Write» de la cuenta | solo `configurar_r2.py`; nunca el worker |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | panel → R2 object storage → Account Details → API Tokens «Manage» → Create Account API token | «Object Read & Write», limitado al bucket `qtpillo-dataset` | el worker (exportación) |

Al crear el token de objetos el panel muestra una sola vez sus credenciales S3; si se usa un token de API ya existente,
**Access Key ID = el identificador del token** y **Secret Access Key = el SHA-256 del valor del token**
([documentación](https://developers.cloudflare.com/r2/api/tokens/)). Se guardan en `.env.cloudflare.local` y en el
entorno de la app del worker en Dokploy; nunca en el repositorio. Para rotarlo: crear el nuevo, actualizar Dokploy y el
archivo local, comprobar con `--comprobar-s3` y revocar el anterior en el panel.

### Alcance del token (paso obligatorio antes de encender la exportación)

`python -m qtpillo_worker.exportar_dataset_cli --comprobar` hace, después del PUT, HEAD y DELETE en `comprobaciones/`, un PUT a **otro** bucket y clasifica la respuesta según la [referencia de errores de R2](https://developers.cloudflare.com/r2/api/error-codes/) (`AccessDenied` = 403, permisos insuficientes; `NoSuchBucket` = 404, el bucket no existe):

| método | respuesta | alcance | código de salida |
|---|---|---|---|
| por defecto: bucket inexistente `qtpillo-alcance-<hex>` | 403 `AccessDenied` | `bucket` (limitado) | 0 |
| por defecto | 404 `NoSuchBucket` (R2 llegó a evaluar el bucket ajeno) o 2xx | `cuenta` | 2 |
| `--bucket-ajeno <bucket temporal>` | 403 `AccessDenied` | `bucket` | 0 |
| `--bucket-ajeno <bucket temporal>` | 2xx (el objeto de prueba se borra) | `cuenta` | 2 |
| cualquiera | otra respuesta | `inconcluso` | 1 |

La documentación no fija en qué orden R2 evalúa permisos y existencia para un token limitado, así que la prueba concluyente es la del bucket temporal: con el MCP (`cloudflare-bindings` → `r2_bucket_create`) se crea `qtpillo-alcance-<fecha>`, se corre `exportar_dataset_cli --comprobar --bucket-ajeno qtpillo-alcance-<fecha>` y se borra el bucket (`r2_bucket_delete`). Con `cuenta` no se enciende la exportación: se recrea el token limitado al bucket y se repite la comprobación.

`QTPILLO_DATASET_SAL` (al menos 32 bytes, p. ej. `python -c "import secrets; print(secrets.token_hex(32))"`) va en el
mismo archivo y en Dokploy. Es fija: los seudónimos y los retiros dependen de ella, y el exportador se detiene si no
coincide con la huella de `control/v1/sal.json`. Cambiarla exige vaciar el bucket.

## Pruebas

`tests/test_configurar_r2.py`, sin red (`httpx.MockTransport` con un servidor que se comporta como R2: el PUT del ciclo
de vida reemplaza todas las reglas, un bucket nuevo trae la regla por defecto y sin CORS responde 404/10059):

```bash
python -m uv run --frozen python -m pytest --import-mode=importlib infra/cloudflare-r2/tests -q
```
