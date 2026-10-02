# Despliegue en Dokploy

Producción del piloto: un VPS de Hostinger (KVM 4: 4 vCPU AMD EPYC, 16 GB, 200 GB NVMe, Ubuntu 24.04, EE. UU.) con [Dokploy](https://docs.dokploy.com), que construye las imágenes de [`infra/contenedores`](../contenedores/README.md) desde la rama `development` y las ejecuta en Docker Swarm detrás de Traefik con certificados de Let's Encrypt. La base de datos, Auth, Storage y Realtime siguen en Supabase (`qtpillo-development`, AWS us-east-2): el VPS no aloja ninguna base, y por eso está en la costa este de EE. UU., cerca del pooler que usan el worker, la API y el MCP.

## Superficies y dominios

| App de Dokploy | Dominio | Imagen | Puerto | Qué sirve |
|---|---|---|---|---|
| `portal` | `app.qtpillo.com` | `web.Dockerfile` con `PUBLIC_SUPERFICIE=portal` | 8080 | PWA ciudadana: captura en vivo, seguimiento, cuenta con correo y contraseña (`/ingresar`, `/crear-cuenta`, `/mi-cuenta`), páginas de credenciales, infracciones, verificación pública |
| `backoffice` | `backoffice.qtpillo.com` | `web.Dockerfile` con `PUBLIC_SUPERFICIE=backoffice` | 8080 | Acceso del personal (`/entrar` y páginas de credenciales), validación, expediente, métricas, administración y consola de integración |
| `api` | `api.qtpillo.com` | `api.Dockerfile` | 8000 | API de custodia (`/v1`), espejo REST de integración y asistente (`/v1/asistente/respuestas`) |
| `mcp` | `mcp.qtpillo.com` | `mcp.Dockerfile` | 8100 | Servidor MCP HTTP (`/mcp`, `/mcp/opencode`, `/salud`, metadata OAuth) |
| `worker` | sin dominio | `worker.Dockerfile` | — | Cola `analisis`: PixelGuard, redacción EgoBlur, DINOv2 y NeuroCNT |

El panel de Dokploy está en `https://panel.qtpillo.com`; el puerto 3000 del host no se publica. El DNS del dominio tiene un registro A por subdominio (`app`, `backoffice`, `api`, `mcp`, `panel`) hacia la IP del VPS y ningún AAAA, y los registros del correo de Auth que envía Resend: DKIM en `resend._domainkey`, CNAME `send` y `rsend` hacia `forge.rmta.net` y DMARC en `_dmarc` ([instalacion.md](../../docs/instalacion.md) §4.2). El dominio no tiene MX: envía correo, pero no lo recibe. Portal y backoffice son orígenes distintos ([decisiones.md](../../docs/arquitectura/decisiones.md) DA-54): la sesión del personal pasa del uno al otro por el fragmento de la navegación, nunca por cookies.

## Construcción

Cada app usa el proveedor GitHub de Dokploy (GitHub App `dokploy-deploy-qtpillo` sobre `EZK3R3/QTPillo`), rama `development`, tipo de build `Dockerfile` con contexto en la raíz del monorepo. Un push a `development` redespliega solo las apps cuyas rutas vigiladas cambian:

| App | Rutas vigiladas |
|---|---|
| `portal`, `backoffice` | `apps/web/**`, `packages/contracts/**`, `package.json`, `pnpm-lock.yaml`, `infra/contenedores/web.Dockerfile` |
| `api` | `services/api/**`, `packages/**`, `pyproject.toml`, `uv.lock`, `infra/contenedores/api.Dockerfile` |
| `mcp` | `services/mcp/**`, `packages/**`, `pyproject.toml`, `uv.lock`, `infra/contenedores/mcp.Dockerfile` |
| `worker` | `services/worker/**`, `packages/**`, `modelos/*.json`, `pyproject.toml`, `uv.lock`, `infra/contenedores/worker.Dockerfile` |

Dokploy compila en el propio VPS, una construcción a la vez. La del worker es la más larga: la primera tarda unos minutos y deja una imagen de unos 13 GB, porque `uv.lock` resuelve torch con los paquetes de CUDA en Linux; con la caché de capas, un cambio de código solo reconstruye las capas finales.

## Configuración

Los valores viven en el entorno de cada app en Dokploy y salen de los mismos archivos locales que usa el desarrollo ([instalacion.md](../../docs/instalacion.md) §0.1). Ninguno está en el repositorio ni en las imágenes.

**Web: argumentos de build** (valores públicos; la guarda de `generar-environment.mjs` rechaza secretos):

| Variable | `portal` | `backoffice` |
|---|---|---|
| `PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_ANON_KEY` | del proyecto | del proyecto |
| `PUBLIC_SUPERFICIE` | `portal` | `backoffice` |
| `PUBLIC_API_URL` | `https://api.qtpillo.com` | `https://api.qtpillo.com` |
| `PUBLIC_MCP_URL` | vacía | `https://mcp.qtpillo.com` |
| `PUBLIC_PORTAL_URL`, `PUBLIC_BACKOFFICE_URL` | los dos orígenes | los dos orígenes |
| `PUBLIC_INGESTA_ADAPTADOR` | `rpc` | `rpc` |
| `PUBLIC_POLLING_MS` | `30000` | `30000` |
| `PUBLIC_CAPTURA_GALERIA` | `demo`: «Subir desde galería» (foto marcada «Foto de galería»), reportes con `origen_captura = galeria` que el análisis penaliza sin vetar (DA-61); vacía deja solo la captura en vivo | vacía |
| `QX_DETECTOR_OBLIGATORIO` | `1` | `1` |

Los orígenes de la API y del MCP están en `connect-src` de la meta CSP de `apps/web/src/index.html`, como exige la guarda. Las cabeceras HTTP (CSP con el host exacto de Supabase, HSTS, `Permissions-Policy` por superficie) las genera `apps/web/scripts/generar-nginx.mjs` desde `cabeceras-hosting.mjs` al construir la imagen.

**API** (`api`): `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` y `SUPABASE_API_DB_URL` de `.env.supabase-runtime.local`; `QTPILLO_API_RECIBO_CLAVE` y `OTS_CALENDARS` de `.env.api.local`; `QTPILLO_FIRMA_PRIVADA_PATH=/secretos/firma.pem`; `QTPILLO_SUPABASE_REFS_PERMITIDOS=tbfavkyhghnxzjtbtedt`; `QTPILLO_API_CORS_ORIGENES=https://app.qtpillo.com,https://backoffice.qtpillo.com`; `QTPILLO_API_LOG_LEVEL=INFO`. Asistente ([asistente.md](../../docs/arquitectura/asistente.md) §9): `QTPILLO_ASISTENTE_HABILITADO=1` solo si la decisión de activar el motor en producción está registrada en [HANDOVER](../../docs/HANDOVER.md) §4 (proveedor final, país y retención de la pasarela, EIP A22); mientras no lo esté, `QTPILLO_ASISTENTE_HABILITADO=0`. Con `1`, `INNTI_DEV_API_KEY` de `.env.remota.local` (la misma clave del gateway que usa el worker). `QTPILLO_ASISTENTE_BASE_URL`, `QTPILLO_ASISTENTE_MODELO`, `QTPILLO_ASISTENTE_RAZONAMIENTO` y los límites `QTPILLO_ASISTENTE_*` (entre ellos `QTPILLO_ASISTENTE_DIARIO`, 1 500 respuestas con IA por día) quedan en sus valores por defecto. Sin la bandera, o con `0`, el asistente responde la guía sin IA; habilitado sin clave, la API no arranca. La web no necesita variables propias del asistente: usa `PUBLIC_API_URL`, que su CSP admite.

Voz de QTPillo ([services/api/README.md](../../services/api/README.md) «Voz», DA-74): el modelo Piper `es_ES-carlfm-x_low` (28 MB; pesos MIT, entrenada desde cero con un dataset de dominio público) va dentro de la imagen de la API, en `/app/modelos/voz`, descargado al construir desde la revisión fijada en `services/api/voz.manifiesto.json` y verificado por tamaño y SHA-256 (argumento de build `QTPILLO_VOZ_OBLIGATORIA`, defecto `1`: sin la voz verificada la construcción falla; con `0` la imagen sale sin voz). No hay montaje ni variable obligatoria: `QTPILLO_VOZ_HABILITADA=1`, `QTPILLO_VOZ_MODELO=/app/modelos/voz/es_ES-carlfm-x_low.onnx`, `QTPILLO_VOZ_HILOS=2`, `QTPILLO_VOZ_CONCURRENCIA=1`, `QTPILLO_VOZ_EN_ESPERA=4`, `QTPILLO_VOZ_EN_CURSO_POR_IDENTIDAD=2`, `QTPILLO_VOZ_ESPERA_SEGUNDOS=8`, los topes `QTPILLO_VOZ_MAX_CARACTERES=300`, `QTPILLO_VOZ_MAX_NORMALIZADOS=600` y `QTPILLO_VOZ_MAX_FRASES=6`, y los límites por costo `QTPILLO_VOZ_CARACTERES_POR_VENTANA=15000`, `QTPILLO_VOZ_VENTANA_SEGUNDOS=600` y `QTPILLO_VOZ_CARACTERES_POR_MINUTO=6000` quedan en sus valores por defecto. La voz nunca ocupa más de dos de los cuatro vCPU (la configuración rechaza hilos × concurrencia > 2), corre en su propio ejecutor sin tocar el threadpool de las demás rutas y, medido en el portátil de desarrollo, sube la memoria unos 95 MB al cargar y unos 200 MB tras lecturas largas. La API arranca y responde salud mientras el modelo carga, de 10 a 20 s; `QTPILLO_VOZ_HABILITADA=0` la apaga sin redesplegar la web, que vuelve a la voz del dispositivo.

**MCP** (`mcp`): `SUPABASE_URL` y `SUPABASE_API_DB_URL`; `QTPILLO_SUPABASE_REFS_PERMITIDOS`, `QTPILLO_FIRMA_PRIVADA_PATH` y `OTS_CALENDARS` como la API; `QTPILLO_MCP_TRANSPORTE=http`, `QTPILLO_MCP_HOST=0.0.0.0`, `QTPILLO_MCP_PORT=8100`, `QTPILLO_MCP_PATH=/mcp`; `QTPILLO_MCP_ORIGENES_PERMITIDOS=https://backoffice.qtpillo.com`; `QTPILLO_MCP_PUBLIC_URL=https://mcp.qtpillo.com` y `QTPILLO_MCP_BACKOFFICE_URL=https://backoffice.qtpillo.com` (canal OpenCode con OAuth).

**Worker** (`worker`): `QTPILLO_DATABASE_URL` (la URL de `qtpillo_worker`, `SUPABASE_DB_URL` de `.env.supabase-runtime.local`), `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` (solo Storage); `QTPILLO_WORKER_ID=worker-vps-qtpillo`; `QTPILLO_ENTORNO=produccion` (Open-Meteo y Overpass reales, DINOv2 obligatorio); rutas de modelos bajo `/modelos` (`DINOV2_MODELO_DIR`, `MODELOS_DIR`, `NEURALMASK_EGOBLUR_ROSTRO_JIT`, `NEURALMASK_EGOBLUR_PLACA_JIT`, `NEURALMASK_EGOBLUR_MANIFIESTO`); `NEURALMASK_EGOBLUR_TIMEOUT_MS=120000`; `INNTI_DEV_API_KEY` de `.env.remota.local` y las banderas y UUID `NEUROCNT_*` y `DATASET_VERSION_INICIAL` de `.env.worker.local`; lectura de la placa objetivo con Plate Recognizer: `NEURALMASK_OCR_HABILITADO=1`, `NEURALMASK_PLATE_RECOGNIZER_URL=https://api.platerecognizer.com/v1/plate-reader/` (de `.env.worker.local`) y `NEURALMASK_PLATE_RECOGNIZER_TOKEN` (de `.env.remota.local`); un fallo del proveedor no detiene la corrida, la lectura queda como no utilizable; `WORKER_CONCURRENCY=1`. CAT-Net: `CATNET_SOURCE_DIR=/opt/qtpillo/catnet/CAT-Net`, `CATNET_PESOS=/opt/qtpillo/catnet/CAT_full_v2.pth.tar`, `CATNET_MANIFIESTO=/opt/qtpillo/catnet/CATNET_MANIFIESTO.local.json`, `CATNET_NUM_THREADS=2` (ver [Recursos por servicio](#recursos-por-servicio)) y `CATNET_TIMEOUT_MS=450000`. `EGOBLUR_RUNTIME_DIR`, `EGOBLUR_RUNTIME_PYTHON`, `CATNET_RUNTIME_DIR` y `CATNET_RUNTIME_PYTHON` vienen fijadas en la imagen. Exportación del dataset a Cloudflare R2 (tarea programada, abajo): `CLOUDFLARE_ACCOUNT_ID`, `R2_BUCKET=qtpillo-dataset`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` (requisito para encender el exportador: token de objetos limitado al bucket, comprobado con un 403 en un bucket ajeno; el emitido tiene alcance de cuenta y se está recreando [pendiente]) y `QTPILLO_DATASET_SAL` de `.env.cloudflare.local`; `QTPILLO_EXPORTACION_HABILITADA=1` para encenderla (ausente o `0`, la tarea sale con 0 sin tocar nada) y, opcional, `QTPILLO_EXPORTACION_LIMITE` (defecto 200). El token de cuenta `CLOUDFLARE_API_TOKEN` nunca va al worker.

**Montajes** (bind, solo lectura):

| Ruta del host | Ruta en el contenedor | Apps |
|---|---|---|
| `/opt/qtpillo/secretos/firma.pem` | `/secretos/firma.pem` | `api`, `mcp` |
| `/opt/qtpillo/modelos` | `/modelos` | `worker` |
| `/opt/qtpillo/catnet` | `/opt/qtpillo/catnet` (misma ruta, la que atesta el manifiesto) | `worker` |

Los archivos montados pertenecen a root y son legibles (0444 la clave, 0644 y 0755 el resto): el usuario de los contenedores (uid 10001) los lee pero no puede modificarlos, aunque Dokploy los monte en lectura y escritura.

## Modelos del worker

Se provisionan una vez en el host, fuera de las imágenes:

1. **DINOv2** (Apache-2.0, revisión fijada): `docker run --rm --user 10001 -v /opt/qtpillo/modelos:/modelos <imagen del worker> python scripts/descargar_dinov2.py --provision --model-dir /modelos/dinov2-base`, y `--check-only` con `--network none` debe salir 0.
2. **EgoBlur Gen2** (Apache-2.0): el par JIT se obtiene con el formulario de Project Aria ([instalacion-egoblur.md](../../docs/instalacion-egoblur.md)), así que se copia desde el equipo de la persona operadora a `/opt/qtpillo/modelos` y se comprueba su SHA-256 contra el manifiesto operativo.
3. **Manifiesto operativo**: `smoke_egoblur.py` corre en el contenedor, homologa el par en el runtime aislado y escribe `/opt/qtpillo/modelos/MANIFIESTO.local.json` con rutas del contenedor. Después, `python -m qtpillo_worker --preflight` debe responder `"listo": true`. El preflight incluye la sonda `ffmpeg`/`ffprobe` (la imagen los instala en su etapa final) y la de NeuralMask/EgoBlur: sin binarios, pesos o manifiesto, el worker no toma trabajo (clips ni video temporal).

4. **CAT-Net v2** (etapa `splicing` en sombra; código Apache-2.0, pesos CC-BY-4.0): en `/opt/qtpillo/catnet` viven el tarball del commit autorizado (`CAT-Net.tar.gz`), su checkout (`CAT-Net/`), los pesos `CAT_full_v2.pth.tar` y el manifiesto `CATNET_MANIFIESTO.local.json`. El manifiesto lo escribe `atestar_catnet.py` dentro de un contenedor de la imagen del worker: `--runtime-python /opt/catnet/python`, rutas bajo `/opt/qtpillo/catnet` y `--aprobador` de la persona responsable. El runtime aprobado (Python 3.6, torch 1.1.0, torchvision 0.3.0) viaja en la imagen del worker y no usa Docker ([runtime-catnet](../../services/worker/runtime-catnet/README.md)). Solo corre cuando la compuerta `embedding_near_dup ≥ 0,92` se abre, y cada inferencia tarda del orden de 10 a 15 s por evidencia en esta CPU. El mapa de manipulación se publica como PNG en `evidencias-derivadas` y se registra como `mapa_forense`; la base lo admite desde el lote 103 (`20261002000200_103_mapa_forense_png`), sin el cual la señal `splicing_prob` queda `fallida` con `error_modelo`.

## Tarea programada: exportación del dataset

`python -m qtpillo_worker.exportar_dataset_cli` corre una vez al día dentro del contenedor del worker, fuera de la cola de análisis ([services/worker/README.md](../../services/worker/README.md), «Exportación del dataset de entrenamiento»; bucket en [infra/cloudflare-r2](../cloudflare-r2/README.md)). Usa las variables del worker de la sección anterior y no tiene app ni imagen propias.

1. Variables en la app `worker` (panel → `worker` → Environment) y redespliegue. Con `QTPILLO_EXPORTACION_HABILITADA` todavía ausente, comprobar el token de objetos desde el contenedor (en el VPS; `<app>` es el *appName* de la app `worker` en Dokploy): `docker exec $(docker ps -q -f name=<app> | head -n1) python -m qtpillo_worker.exportar_dataset_cli --comprobar` (PUT, HEAD y DELETE en `comprobaciones/`; `"comprobacion": "ok"` y, la primera vez, `"sal": "sin_registro"`). **Paso obligatorio antes de encender:** la misma orden mide el alcance del token con un PUT a otro bucket y debe devolver `"alcance": {"alcance": "bucket", …}` con código 0. Con `"cuenta"` sale con 2: el token puede operar fuera de `qtpillo-dataset` y la exportación no se enciende hasta recrearlo «Object Read & Write» limitado al bucket, actualizar `R2_ACCESS_KEY_ID` y `R2_SECRET_ACCESS_KEY` y revocar el anterior. Con «inconcluso» (código 1), repetir con `--bucket-ajeno <bucket temporal>` ([infra/cloudflare-r2](../cloudflare-r2/README.md), «Alcance del token»).
2. Revisión sin escrituras: `docker exec $(docker ps -q -f name=<app> | head -n1) env QTPILLO_EXPORTACION_HABILITADA=1 python -m qtpillo_worker.exportar_dataset_cli --dry-run --limite 20` (cuenta retiros y pendientes por nivel y valida los casos; no abre la exportación ni llama a R2).
3. `QTPILLO_EXPORTACION_HABILITADA=1` en la app y redespliegue; primera corrida a mano con el mismo `docker exec` sin `--dry-run`: registra la huella de la sal en `control/v1/sal.json` y deja el primer manifiesto.
4. Schedule Job de Dokploy (panel → `worker` → Schedules; [guía](https://docs.dokploy.com/docs/core/schedule-jobs)): tipo *Application Job* sobre la app `worker`, nombre `exportar-dataset`, cron `30 3 * * *`, zona horaria `America/Bogota`, shell `sh`, comando `python -m qtpillo_worker.exportar_dataset_cli`, habilitado. Dokploy lo ejecuta con `docker exec` en el contenedor en marcha y guarda la salida de cada ejecución. La API equivalente es `POST /schedule.create` con `name`, `cronExpression`, `command`, `scheduleType: application`, `applicationId`, `shellType`, `timezone` y `enabled` (cabecera `x-api-key`; [referencia](https://docs.dokploy.com/docs/api/schedule)).
5. Confirmar la primera ejecución automática en el registro del Schedule Job (hay reportes de programaciones de apps que corren a mano pero no se disparan solas). Si no se dispara, respaldo con el cron del host del VPS: `30 8 * * * docker exec $(docker ps -q -f name=<app> | head -n1) python -m qtpillo_worker.exportar_dataset_cli >> /var/log/qtpillo-exportar-dataset.log 2>&1` (08:30 UTC = 03:30 en Bogotá).

Salida: JSON con los contadores en stdout y avisos en stderr, sin secretos, placas, seudónimos ni identificadores salvo el `reporte_id` de un caso descartado. Códigos: 0 hecho, sin trabajo o desactivada; 1 fallo remoto (R2, Storage o la base) o casos sin exportar, que la corrida siguiente reintenta; 2 configuración. Apagarla: `QTPILLO_EXPORTACION_HABILITADA=0` (o deshabilitar el Schedule Job); los retiros pendientes esperan a la próxima corrida encendida.

## Supabase

Auth del proyecto: `site_url = https://app.qtpillo.com`; `uri_allow_list` con los dos orígenes (`https://app.qtpillo.com`, `https://backoffice.qtpillo.com`, cada uno también con `/**`) además de `http://localhost:4200` para la web local; rotación de refresh tokens con reuso de 10 s, que exige el traspaso al backoffice ([instalacion.md](../../docs/instalacion.md) §6.7). Los correos salen por el SMTP propio de Resend desde `no-reply@qtpillo.com`, con los asuntos, las plantillas en español y los avisos de cambio de contraseña y de correo del repositorio; contraseña mínima de 8, contraseña actual obligatoria para cambiarla (salvo en una sesión abierta con un código o un enlace de correo, que Auth exime), confirmación del correo obligatoria, 30 correos por hora y 60 s entre correos a una misma dirección. Todo eso lo aplica `infra/supabase-remoto/configurar_auth.py` con el perfil `auth` de `scripts/entorno.sh` ([instalacion.md](../../docs/instalacion.md) §4.2); nada se cambia a mano en el Dashboard. Sin CAPTCHA. La web no necesita variables nuevas para el acceso con correo y contraseña: el enlace de cada correo vuelve al origen que lo pidió.

## Operación

| Tarea | Cómo |
|---|---|
| Redesplegar | push a `development` (según las rutas vigiladas) o «Deploy» de la app en el panel |
| Registros | panel → app → Logs, o `docker service logs -f <appName>` en el VPS |
| Detener el worker | «Stop» en el panel: SIGTERM deja la corrida activa recuperable por `recuperar_analisis_colgados` |
| Revertir | revertir el commit en `development` y redesplegar; las migraciones siguen su propio flujo forward ([instalacion.md](../../docs/instalacion.md) §4) |
| Rotar un secreto | cambiarlo en el entorno de la app y redesplegar; la clave de firma se rota registrando una nueva ([instalacion.md](../../docs/instalacion.md) §7.3); la clave SMTP de Resend se cambia en `.env.smtp.local` y se aplica con `configurar_auth.py --solo smtp`; el token de objetos de R2 se crea nuevo, se comprueba con `exportar_dataset_cli --comprobar` y después se revoca el anterior ([infra/cloudflare-r2](../cloudflare-r2/README.md)). `QTPILLO_DATASET_SAL` no se rota |
| Exportar el dataset a mano | `docker exec $(docker ps -q -f name=<app> \| head -n1) python -m qtpillo_worker.exportar_dataset_cli [--dry-run] [--solo-retiros] [--limite N]` (`<app>`: *appName* del worker) |
| Cambiar la Auth del proyecto | editar `supabase/config.toml` o `supabase/templates/` y aplicar con `configurar_auth.py`: `--dry-run` revisado por otra persona, después `--solo smtp` o `--solo plantillas` y un `--dry-run` final «sin cambios» ([instalacion.md](../../docs/instalacion.md) §4.2). Las plantillas enlazan páginas de la web: se aplican cuando el portal y el backoffice publicados las tienen |

## Servidor

SSH solo con llave (`/etc/ssh/sshd_config.d/00-qtpillo.conf`), fail2ban en `sshd`, 4 GiB de swap, actualizaciones de seguridad automáticas y rotación de logs de Docker (10 MB × 3). El cortafuegos de Hostinger acepta solo 22, 80 y 443: filtra antes de Docker, que publica puertos sin pasar por UFW.

## Verificación tras cada despliegue

```bash
curl -s https://api.qtpillo.com/v1/salud                 # {"estado":"ok",...}
curl -sN -H "Content-Type: application/json" -d '{"mensajes":[{"rol":"usuario","texto":"¿Cómo reporto?"}],"contexto":{"superficie":"portal","ruta":"/","herramientas":[]}}' \
  https://api.qtpillo.com/v1/asistente/respuestas        # eventos data: …; el fin trae "degradado":false con Innti
curl -s https://api.qtpillo.com/v1/voz                   # {"version":1,"disponible":true,"voz":"es_ES-carlfm-x_low","idioma":"es-ES",...} tras la carga
curl -s -o /tmp/voz.wav -w "%{http_code} %{content_type}\n" -H "Content-Type: application/json" \
  -d '{"version":1,"texto":"Prueba de la voz de QTPillo.","velocidad":1}' https://api.qtpillo.com/v1/voz/audio   # 200 audio/wav
curl -s https://mcp.qtpillo.com/salud                    # {"estado":"ok","transporte":"http",...}
curl -sI https://app.qtpillo.com/ | grep -Ei "content-security|strict-transport|x-content|referrer|permissions"
curl -sI https://backoffice.qtpillo.com/ | grep -Ei "content-security|permissions"   # sin wasm-unsafe-eval ni cámara
```

Las cabeceras se comparan con [web.md](../../docs/arquitectura/web.md) §10. El worker se comprueba con `python -m qtpillo_worker --preflight` dentro de su contenedor, que no toma trabajo de la cola.

## Endurecimiento y escalado

### Recursos por servicio

Límites (`resources.limits`) y reservas (`resources.reservations`) de Swarm por app, en la configuración avanzada de recursos de cada app en Dokploy, para el VPS de 4 vCPU y 16 GB. La suma de reservas deja margen para Traefik, el panel de Dokploy y las construcciones, que corren en el mismo host; los límites de CPU pueden sumar más de 4 porque solo se disputan bajo carga simultánea.

| App | CPU límite | CPU reserva | Memoria límite | Memoria reserva | Por qué |
|---|---|---|---|---|---|
| `worker` | 2,5 | 1,5 | 8 GB | 4 GB | torch, DINOv2 y EgoBlur en proceso; CAT-Net en subproceso con `CATNET_NUM_THREADS=2` (los 2 hilos caben en el límite junto al proceso principal); `WORKER_CONCURRENCY=1` |
| `api` | 1,5 | 0,5 | 1,5 GB | 512 MB | la voz usa como máximo 2 hilos (hilos × concurrencia ≤ 2) y sube la memoria hasta ~200 MB tras lecturas largas |
| `mcp` | 0,5 | 0,25 | 512 MB | 256 MB | sin modelos; consultas a la base y firma |
| `portal`, `backoffice` | 0,25 cada una | 0,1 cada una | 128 MB cada una | 64 MB cada una | nginx sirviendo archivos estáticos |

Con estos límites el worker se configura con `CATNET_NUM_THREADS=2`: con 4 hilos, CAT-Net competiría con el proceso principal dentro de 2,5 CPU y alargaría cada inferencia sin ganar paralelismo. Si una construcción del worker agota la memoria del host, se construye con la app detenida.

### Parada del worker

`stop_grace_period` del worker (en Swarm, `StopGracePeriod` del servicio; se fija en la configuración avanzada de Swarm de la app en Dokploy) ≥ margen de liberación del worker + 10 s: el SIGTERM pide al worker terminar o liberar la corrida activa, y Swarm envía SIGKILL al vencer ese plazo. Con un plazo menor, la corrida queda tomada hasta que `recuperar_analisis_colgados` la devuelva a la cola.

### Proxies de confianza

`FORWARDED_ALLOW_IPS=10.0.1.0/24` en `api` y `mcp`: es la red overlay `dokploy-network` en la que Traefik habla con los contenedores. uvicorn solo acepta `X-Forwarded-For` y `X-Forwarded-Proto` de un par TCP en esa red, de modo que la IP del cliente que usan los límites por IP y la auditoría es la que agrega Traefik, no una que escriba el cliente. La imagen de la API ya trae ese valor; el MCP lo toma de la misma variable. Si Dokploy recrea la red con otra subred, el valor se corrige en las dos apps (`docker network inspect dokploy-network --format '{{(index .IPAM.Config 0).Subnet}}'`); nunca `*`.

### Respaldos

| Qué | Cómo | Frecuencia | Retención |
|---|---|---|---|
| Base de datos | `pg_dump --format=custom` con la URL directa del proyecto (no el pooler), cifrado con `age` hacia una clave pública cuya privada vive fuera del VPS, y copia a un almacenamiento externo (otro proveedor o cuenta) | diaria | 30 días + uno mensual por 12 meses |
| Buckets de Storage | descarga de los tres buckets privados con la API de Storage (`service_role`, solo en el job de respaldo), empaquetado y cifrado igual que la base | diaria | igual que la base |
| Clave de firma y manifiestos de modelos | `/opt/qtpillo/secretos` y los manifiestos locales de `/opt/qtpillo/modelos` y `/opt/qtpillo/catnet`, cifrados | en cada cambio | todas las versiones |

La prueba de restauración es parte del respaldo: una vez al mes, el último respaldo se restaura en una base desechable (`supabase start` local o el arnés), se corre `verificar_cadena()` sobre una muestra de reportes y se comprueba que los objetos de Storage de esos reportes existen y coinciden con su `sha256` registrado. Un respaldo que no se ha restaurado no cuenta como respaldo. Los pesos de los modelos no se respaldan: se vuelven a provisionar desde su fuente fijada por hash ([Modelos del worker](#modelos-del-worker)).

### Monitoreo y alertas

- **Salud externa**: un monitor fuera del VPS (por ejemplo, Uptime Kuma en otro host o un servicio de uptime) consulta cada minuto `https://api.qtpillo.com/v1/salud` y `https://mcp.qtpillo.com/salud`, y `https://app.qtpillo.com/` y `https://backoffice.qtpillo.com/`, con alerta tras dos fallos seguidos y aviso de vencimiento del certificado a 14 días.
- **Cola atascada**: alerta si hay filas de `analisis` en `pendiente` con más de 15 minutos de antigüedad, o en `en_proceso` sin latido (`latir_analisis`) por encima del umbral de `recuperar_analisis_colgados`. La consulta corre con un rol de solo lectura en una transacción `read only` y el monitor solo recibe el conteo, nunca filas.
- **Host**: uso de disco por encima del 80 % (las imágenes del worker pesan ~13 GB por versión; `docker image prune` tras cada despliegue exitoso) y memoria disponible por debajo de 1 GB.

### Panel y rama de despliegue

- **Panel de Dokploy**: doble factor (TOTP) activado para cada cuenta del panel y acceso a `panel.qtpillo.com` restringido a una lista de IPs permitidas (middleware `ipAllowList` de Traefik en el router del panel, o el cortafuegos de Hostinger si el panel se publica en un puerto propio). Las cuentas son personales; ninguna se comparte.
- **Rama `development`**: es la rama que despliega, así que su protección es la del autodeploy. Protección de rama con PR obligatorio, sin push directo ni force-push, y los checks obligatorios `contratos-y-documentacion`, `worker`, `supabase-real`, `contenedores (api)`, `contenedores (mcp)`, `web`, `web-superficies (portal)`, `web-superficies (backoffice)` y `seguridad-dependencias` en verde antes del merge. En Dokploy, el autodeploy de cada app sigue escuchando `development`: sin la protección, un push directo despliega sin checks.

### Escalar el worker

El worker escala horizontalmente con varias réplicas de la app (`Replicas` en Dokploy) o subiendo `WORKER_CONCURRENCY`. La cola lo admite: `tomar_analisis()` toma filas con `for update skip locked`, y cada corrida queda poseída por el par `worker_id` + `intento`, así que una réplica no puede cerrar ni liberar una corrida que otra tomó, ni una corrida reintentada puede ser cerrada por la toma anterior. Requisitos:

- `QTPILLO_WORKER_ID` distinto por réplica, porque la posesión y los registros se atribuyen por ese identificador. En Swarm, la plantilla `worker-vps-qtpillo-{{.Task.Slot}}` da uno por réplica; comprobar en el contenedor (`printenv QTPILLO_WORKER_ID`) que Dokploy la entrega expandida, o crear una app por réplica con su identificador.
- Memoria: cada réplica carga sus propios modelos; con 16 GB caben dos réplicas con los límites de arriba solo si la API y el MCP se quedan en una. Más réplicas exigen un segundo host en el Swarm (con sus propios montajes de `/opt/qtpillo/modelos` y `/opt/qtpillo/catnet`).
- CAT-Net multiplica su costo por réplica: con dos réplicas, `CATNET_NUM_THREADS=1` en cada una.
- Proveedores externos con cuota (Innti, Plate Recognizer, Open-Meteo, Overpass) reciben el tráfico sumado de todas las réplicas.

### Escalar la API y el MCP

Varias réplicas de `api` o `mcp` funcionan detrás de Traefik sin estado de sesión compartido, pero los límites que cada proceso lleva en memoria dejan de ser exactos: cada réplica cuenta por su lado, y con N réplicas el tope efectivo llega a N veces el configurado.

| Límite en memoria | Qué deja de ser exacto con N réplicas |
|---|---|
| Asistente: mensajes por identidad y ventana, concurrencia, presupuesto global por minuto y `QTPILLO_ASISTENTE_DIARIO` | el presupuesto diario de respuestas con IA y el gasto en el gateway pueden llegar a N × 1 500 |
| Voz: caracteres por identidad y ventana, caracteres por minuto del proceso, peticiones en curso por identidad | el costo de CPU por identidad se multiplica por N |
| Descargas de originales por identidad y por IP, verificaciones públicas por minuto, rechazos por ventana | un cliente que reparte peticiones entre réplicas obtiene hasta N veces su cupo |
| MCP: límite por cliente e IP | igual: N veces el cupo por cliente |

Mientras haya una sola réplica, esos límites son exactos. Para escalar sin perder la exactitud, los contadores se mueven a un almacén compartido (la base, con una tabla de cupos y ventanas, o un Redis en la red interna) antes de subir réplicas, o los topes se dividen entre N al configurarlas. Con la voz activada, cada réplica de la API carga su propio modelo (~95 MB) y respeta por separado el máximo de 2 hilos, así que dos réplicas pueden ocupar los 4 vCPU.
