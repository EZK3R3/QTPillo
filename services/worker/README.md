# services/worker — el proceso que ejecuta y persiste el análisis

**Estado**: worker PixelGuard productivo con contexto geotemporal del reporte, configuración validada, RPCs, Storage auditado, runtime recuperable, adaptadores visual/evaluador NeuroCNT `innti-dev`, operación durable NeuroCNT (cola, posesión, tres fases reanudables y cierre) y tests deterministas. Gestor `uv`.

## Propósito

El runtime está en `src/qtpillo_worker/`: composición, orquestación PixelGuard, adaptadores RPC/Postgres y Storage, y proceso de arranque. `package = false` se conserva.

La frontera `adaptadores/fuentes/integridad.py` inspecciona bytes entregados
por una dependencia inyectada usando reglas locales para formato, tamaño y
dimensiones. Devuelve hechos serializables y conserva `real`/`simulado`; no
abre Storage, red ni procesos. El mismo inspector se usa para desarrollo y
producción. Los originales ausentes o ilegibles no producen un resultado válido.

La percepción visual NeuroCNT está disponible como adaptador aislado en
`adaptadores/inferencia/neurocnt_vlm.py`. Se habilita únicamente con
`NEUROCNT_VLM_HABILITADO=1`, destino HTTPS en la allowlist de hosts de
`innti-dev` (`litellm.quipux.com`, el gateway OpenAI-compatible de Quipux, en
todo entorno), UUID de modelo y `INNTI_DEV_API_KEY`; sin esa configuración falla
cerrado. La respuesta se lee en
streaming con tope de 256 KiB. Envía 1–20 derivadas
en una llamada multimodal, valida la respuesta completa, reintenta solo fallos
transitorios una vez y emite telemetría sin contenido sensible. El adaptador
sabe enviar los prompts `neurocnt-percepcion.v2` y `neurocnt-percepcion.v3`
(texto fijado por su SHA-256) y usa el que declara la identidad
`neurocnt-vlm-innti-dev` de `modelos_ia`. En los dos, un hecho indeterminado sin
región localizable se representa con la región examinada completa `[0,0,1,1]`
(nunca una caja de área cero) y un hecho indeterminado con un valor escalar de
relleno se normaliza a valor nulo (`valores_indeterminados_anulados` en el
evento); el v3 además fija que los hechos describen solo
el vehículo objetivo, que una clave `unico` aparece una vez, que cada hecho lleva
como máximo un soporte por evidencia y que la descripción es corta y sin textos,
placas ni cifras de la imagen. Un rechazo de la salida (`neurocnt_vlm_salida_invalida`)
o del núcleo (`neurocnt_worker_extraccion_invalida`) emite en `neurocnt_evento`
hasta cinco `motivos` con ruta y palabra clave del esquema, el nombre de la guarda
de contenido o la forma del sobre, nunca valores ni texto del proveedor. El smoke controlado es
`NEUROCNT_VLM_SMOKE_LIVE=1 pnpm worker:neurocnt-vlm:smoke` y no mide exactitud; prueba el
prompt de la identidad publicada en `modelos_ia` (leída con `QTPILLO_DATABASE_URL`) o el fijado
en `NEUROCNT_VLM_SMOKE_PROMPT_VERSION`, y sin ninguno de los dos falla cerrado.
La posesión de trabajos, la persistencia por fases, la reanudación y el cierre
transversal los ejecuta la operación durable descrita más abajo
(`orquestacion/neurocnt.py`).

OCR, Plate Recognizer, NeuralMask, otros workers y proveedores jurídicos quedan
fuera de este adaptador.

Es el **adaptador entre la cola, PixelGuard, Storage y la base**. Toma un análisis pendiente, descarga las evidencias auditadas, llama a `packages/pixelguard` y persiste únicamente su resultado contractual.

## Operación productiva

Variables requeridas: `QTPILLO_WORKER_ID`, `QTPILLO_DATABASE_URL` y
`SUPABASE_URL`; `SUPABASE_SERVICE_ROLE_KEY` es obligatoria en producción y se
usa solo en Storage. `DINOV2_MODELO_DIR` es obligatoria en producción y debe
apuntar al snapshot local validado por `scripts/descargar_dinov2.py`.
`QTPILLO_ENTORNO` puede ser `desarrollo` o `produccion`; `WORKER_CONCURRENCY` vale `1` por defecto (máximo `8`),
`WORKER_POLL_INTERVAL_S` vale `5`, `WORKER_HEARTBEAT_INTERVAL_S` vale `30`,
`WORKER_MAX_RUN_SECONDS` vale `540`, `WORKER_SHUTDOWN_GRACE_S` vale `5` y
`WORKER_HEALTH_FILE` (vacío fuera del contenedor; `/tmp/qtpillo-worker.latido` en la
imagen) es el archivo que mira el HEALTHCHECK. No se imprimen secretos al cargar la
configuración.

Arranque: `uv run --directory services/worker python -m qtpillo_worker`
(`--preflight` comprueba sin tomar trabajo; `--help` describe las opciones).
Readiness es falso hasta que Postgres, Storage, PixelGuard, NeuralMask (runtime
aislado resuelto, par JIT presente y manifiesto operativo apto) y el snapshot
DINOv2 (manifiesto, revisión, checksums y carga offline) estén disponibles; una
cola vacía es saludable. Sin readiness el worker no toma corridas: sin redacción
toda corrida se reintentaría hasta `fallido` sin producir nada.

Posesión, plazo y apagado (`runtime.py`):

- **Posesión.** Cada llamada a la cola lleva `worker_id` e `intento` de la corrida
  tomada. Si `latir_analisis` devuelve `false` o un cierre responde
  `analisis_posesion_perdida`, otro worker tiene la corrida: se abandona sin
  persistir nada más ni cerrar (decisión `abandonar`).
- **Plazo.** Al superar `WORKER_MAX_RUN_SECONDS` el latido deja de renovarse y el
  próximo puerto de la corrida aborta; se cierra con `reintentar_analisis`
  (`analisis_tiempo_agotado`). Las llamadas a proveedores acotan su timeout al
  tiempo que le queda a la corrida. Si la corrida está colgada en código nativo, el
  lease vence (`recuperar_analisis_colgados`) y el archivo de latido deja de
  tocarse a los 60 s del plazo: el HEALTHCHECK reinicia el contenedor.
- **Apagado.** SIGTERM/SIGINT dejan de tomar trabajo y conceden
  `WORKER_SHUTDOWN_GRACE_S` a la corrida en curso; si no termina, se devuelve a
  `pendiente` con `liberar_analisis` (sin consumir intento). Una escritura en curso
  se espera hasta 2 s antes de liberar. Margen + 2 s + 2 s del aviso en vuelo debe quedar por debajo del
  `stop_grace_period` del servicio: el default de 5 s cabe en los 10 s por defecto de
  Swarm; con `StopGracePeriod` ≥ 45 s en Dokploy puede subirse (p. ej. 30 s).
- **Avisos salientes.** El job de avisos corre en su propio hilo, una pasada a la vez
  cada `WORKER_POLL_INTERVAL_S`: una pasada lenta (reintentos HTTP, goteo) no retrasa
  las corridas ni el archivo de latido del HEALTHCHECK. Reclama 10 avisos por pasada y
  solo publica uno si a su reclamo le queda el timeout del destino + 15 s (si no, o con el
  destino ocupado, libera el reclamo sin registrar intento); al apagar deja
  de publicar y se espera hasta 2 s a que registre el que tenía en vuelo.
- **Conexiones.** Toda conexión Postgres abre con `connect_timeout=10`; el rol
  `qtpillo_worker` tiene `statement_timeout` e `idle_in_transaction_session_timeout`
  de 60 s. Las llamadas de red nunca ocurren dentro de una transacción.

Los errores temporales se delegan a `reintentar_analisis` (backoff 60/120/240,
máximo tres intentos). Una dimensión, revisión o conflicto de embedding
inválido usa `marcar_analisis_incompleto_definitivo`, sin reencolar. Nunca se
persiste un score parcial.

Para rollback, detener el proceso, conservar la base y Storage, desactivar el
perfil v5 mediante una migración forward y arrancar con un perfil basado en v4.
Las huellas confirmadas no se borran y las fases son reutilizables; no se deben
cambiar estados directamente desde Python.

### Smoke y rollback NeuroCNT VLM

Las pruebas ordinarias no abren red: `uv run --directory services/worker pytest
tests/test_neurocnt_vlm.py tests/test_neurocnt_vlm_smoke.py -m 'not integracion'`.
El smoke live genera una imagen geométrica en memoria y solo acepta una
respuesta validada; exits `0/2/3/4` significan válido/defecto/no opt-in/
dependencia externa agotada. Un rechazo semántico del núcleo (la respuesta no se
convierte en hechos válidos) sale con `neurocnt_vlm_hechos_invalidos` y etapa
`validacion_nucleo` (exit 2), con `motivos` que solo llevan rutas y palabras
clave —nunca la respuesta cruda, descripciones ni valores—; así el transporte y
el parseo que sí ocurrieron no se confunden con un fallo de integración. Para
desactivar la frontera se fija
`NEUROCNT_VLM_HABILITADO=0`; la identidad de base se conserva y cualquier
corrección de datos es forward-only.

### Activación CA5

1. Provisionar fuera del repositorio y verificar sin red:
   `uv run --directory services/worker python scripts/descargar_dinov2.py --check-only --model-dir "$DINOV2_MODELO_DIR"`.
2. Ejecutar el smoke real con `pytest -m model` cuando el snapshot esté
   configurado; CI usa dobles sintéticos para no descargar pesos.
3. Aplicar en orden las migraciones 51/52, los fixes forward 53/54/55 y las
   guards de activación 56/57; comprobar readiness antes de activar jobs.

### Contexto geotemporal del reporte

La etapa `contexto` prepara una sola vez por reporte el instante `capturado_en`,
hora local/calendario y posición solar local con Astral 3.2. Open-Meteo histórico
y Overpass actual son fuentes independientes best-effort; en desarrollo se usan
fixtures explícitas y en producción no existe fallback simulado. La procedencia
se limita a `contexto_reporte.v1`, con radio Overpass de 75 m, body máximo de
1 MiB, dos intentos como máximo y cachés en memoria. Nominatim, Mapillary, OSM
histórico y reprocesamiento poscierre no participan. `hora_vs_sol`,
`clima_coherente` y `osm_coherente` permanecen omitidas hasta el CA futuro de
observaciones visuales.

CA5 no hace backfill: solo genera y compara originales creados después de la
activación del modelo y del perfil. Para revertir, detener el worker y publicar
un perfil forward basado en v4; no se ejecutan down migrations destructivas.

## Arranque con la configuración local centralizada

Los valores viven fuera de git en un solo directorio (`QTPILLO_ENV_DIR`; por
defecto la raíz del repositorio, o la del árbol principal desde un worktree),
repartidos por uso; la plantilla con todos los nombres es `.env.example`
([instalacion.md](../../docs/instalacion.md) §0.1). El perfil `worker` lee, en este orden,
`.env.supabase-runtime.local` (conexión como `qtpillo_worker` y Storage),
`.env.remota.local` (proveedores remotos) y `.env.worker.local` (parámetros,
rutas de modelos y runtimes). Una variable ya definida en el proceso manda sobre
el archivo.

| Comando | Qué hace |
|---|---|
| `bash scripts/entorno.sh --comprobar worker` (`pnpm entorno:comprobar worker`) | Lista las variables del perfil, su estado y su origen, sin valores |
| `bash scripts/worker_local.sh --comprobar` (`pnpm worker:local:comprobar`) | Lo mismo, desde el lanzador del worker |
| `bash scripts/worker_local.sh --preflight` | Corre una vez todas las sondas (Postgres, Storage, persistencia, NeuralMask con versiones del runtime e identidad de los JIT, PixelGuard, DINOv2, NeuroCNT) y la carga del perfil vigente en PixelGuard; imprime un JSON sin secretos y sale sin tocar la cola: 0 listo, 1 no listo. Es seguro contra el remoto |
| `bash scripts/worker_local.sh` (`pnpm worker:local`) | Arranca el bucle. Contra el remoto compite con los demás workers (`SKIP LOCKED`): arrancarlo solo con el preflight en `"listo": true` |
| `source scripts/entorno.sh worker` | Exporta el perfil en la shell actual (smokes, `pytest -m model`, scripts) |
| `source scripts/entorno.sh worker && NEUROCNT_VLM_SMOKE_LIVE=1 python -m uv run --frozen --directory services/worker python -m qtpillo_worker.neurocnt_vlm_smoke_cli` (ídem `NEUROCNT_EVALUADOR_SMOKE_LIVE=1 … qtpillo_worker.neurocnt_evaluador_smoke_cli`) | Comprobación real mínima de NeuroCNT contra el gateway con fixtures sintéticos (una imagen PNG de 32×32 o texto); exit 0 con `schema_version` validado, sin respuesta cruda ni credenciales |

Sin `uv` en el PATH, `worker_local.sh` y `runtime-egoblur/bootstrap.sh` usan
`python -m uv`. En Windows el bucle se detiene con `Stop-Process` sobre el árbol
del proceso `python` (una señal enviada desde Git Bash, como `timeout -s INT`, no
llega al proceso nativo); la corrida activa queda recuperable por
`recuperar_analisis_colgados`.

Variables del perfil `worker`:

| Variable | Obligatoria | Uso |
|---|---|---|
| `QTPILLO_WORKER_ID` | sí | Queda en `analisis.worker_id`; sin valor, `worker-local-<equipo>` |
| `QTPILLO_DATABASE_URL` | sí | Conexión como `qtpillo_worker`; sin valor se toma `SUPABASE_DB_URL` |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | sí | Storage (originales y derivadas); la clave de servicio nunca consulta tablas |
| `QTPILLO_ENTORNO` | sí | `desarrollo`: Open-Meteo y Overpass se sustituyen por fixtures (procedencia `simulada`; esas corridas no cuentan en las métricas) y DINOv2 es opcional. `produccion`: fuentes reales con destinos validados y DINOv2 obligatorio |
| `DINOV2_MODELO_DIR` | sí | Snapshot DINOv2 fuera del repositorio |
| `MODELOS_DIR`, `NEURALMASK_EGOBLUR_ROSTRO_JIT`, `NEURALMASK_EGOBLUR_PLACA_JIT` | para la redacción | Par JIT EgoBlur Gen2 fuera del repositorio (`egoblur-gen2-rostro.jit`, `egoblur-gen2-placa.jit`) |
| `NEURALMASK_EGOBLUR_MANIFIESTO` | para la redacción | `MANIFIESTO.local.json` operativo junto a los JIT; el canónico `modelos/MANIFIESTO.json` es `NO_APTO` a propósito |
| `EGOBLUR_RUNTIME_DIR` | para la redacción | Directorio con `infer.py` y `check.py`; sin valor, `scripts/entorno.sh` usa `services/worker/runtime-egoblur` del mismo checkout que arranca el worker |
| `EGOBLUR_RUNTIME_PYTHON` | si el venv está fuera de `EGOBLUR_RUNTIME_DIR` | Intérprete 3.12 del runtime aislado; por defecto `<dir>/.venv/bin/python` (`<dir>/.venv/Scripts/python.exe` en Windows) |
| `NEURALMASK_EGOBLUR_TIMEOUT_MS` | no (15000) | Espera por evidencia del runtime aislado, incluido su `check.py`; en CPU de escritorio con Windows hace falta holgura (calibrar con el smoke) |
| `INNTI_DEV_API_KEY` | no | Clave del gateway OpenAI-compatible de Quipux (LiteLLM, `https://litellm.quipux.com/v1`) para el modelo `innti-dev`; solo viaja a `litellm.quipux.com`, también cuando la autorización de la base declara otro destino. Única clave que usa el bucle: habilita las fronteras NeuroCNT (con las variables siguientes) y el productor shadow de IA generada, que además exige `DATASET_VERSION_INICIAL` (una versión existente de `dataset_versiones`, p. ej. la activa), la autorización del proveedor `innti-dev` con destino en el gateway y la aceptación de smoke vigente de la revisión del perfil. Sin ella esas capacidades se omiten con motivo y NeuroCNT cierra con omisiones. El preflight informa el estado en `ia_generada` |
| `OPENCODE_GO_API_KEY` | no | Solo el benchmark y el smoke opt-in del proveedor secundario de IA generada (`pnpm worker:ia-generada:benchmark`); el bucle no la usa |
| `NEUROCNT_VLM_HABILITADO`, `NEUROCNT_VLM_BASE_URL`, `NEUROCNT_VLM_MODELO_ID` | no (fail-closed en `0`) | Percepción visual NeuroCNT: `1`, `https://litellm.quipux.com/v1` y el UUID de `public.modelos_ia` con clave `neurocnt-vlm-innti-dev` de la base a la que apunta el worker (los UUID difieren entre bases; el preflight lo verifica) |
| `NEUROCNT_VIDEO_ORIGINAL_AUTORIZADO` | no (apagada; solo `1` la activa) | Autoriza que el motor de video envíe el clip ORIGINAL, con rostros y placas sin redactar, a un tercero (gateway innti y su backend). Exige además `NEUROCNT_VLM_HABILITADO=1` y una decisión del responsable del tratamiento. Apagada, los clips se procesan completos (fotogramas anonimizados, estados, auditoría), el clip no se descarga para el VLM y el motor responde `no_completado` (`video_vlm_no_autorizado`) sin propuesta ni reintentos; al arrancar se registra `video_vlm_desactivado` una vez |
| `NEUROCNT_EVALUADOR_HABILITADO`, `NEUROCNT_EVALUADOR_BASE_URL`, `NEUROCNT_EVALUADOR_MODELO_ID` | no (fail-closed en `0`) | Evaluación normativa NeuroCNT: igual que la visual con la clave `neurocnt-evaluador-innti-dev`; en `produccion` la URL base debe ser exactamente `https://litellm.quipux.com/v1` |
| `NEUROCNT_CONSULTA_HABILITADA`, `WORKER_CONCURRENCY`, `WORKER_LOG_LEVEL` | no | Consulta normativa institucional (fail-closed en `0`) y parámetros del bucle |

### Provisión de DINOv2

```bash
source scripts/entorno.sh worker
python -m uv run --frozen --directory services/worker python scripts/descargar_dinov2.py --provision --model-dir "$DINOV2_MODELO_DIR"
python -m uv run --frozen --directory services/worker python scripts/descargar_dinov2.py --check-only --model-dir "$DINOV2_MODELO_DIR"   # exit 0
```

La descarga (Hugging Face, `facebook/dinov2-base`, revisión fijada, Apache-2.0)
ocurre una sola vez; el worker carga el snapshot sin red.

### Provisión de EgoBlur Gen2 (redacción)

La redacción precede a PixelGuard y el worker no está listo sin ella. Los pesos
(unos 420 MB cada uno) se descargan en <https://www.projectaria.com/tools/egoblur/>
con el formulario del sitio (correo y aceptación de la licencia Apache-2.0):
`ego_blur_face_gen2.zip` y `ego_blur_lp_gen2.zip`. Nunca van a git. Con los dos zip
en la carpeta de descargas, un solo comando deja todo listo:

```bash
pnpm worker:egoblur:instalar                      # o: bash scripts/instalar_egoblur.sh [--desde <carpeta|zip> ...]
pnpm worker:local:preflight                        # "neuralmask": {"ok": true, …}
```

El instalador crea el runtime aislado si falta (en `~/.qtpillo/runtimes/egoblur-gen2`,
con Python 3.12 instalado por `uv`), toma cada JIT suelto o de su zip, lo compara en
tamaño y SHA-256 con el par homologado del proyecto (`PAR_HOMOLOGADO` de
`scripts/instalar_egoblur.py`; otro archivo se rechaza sin escribir nada), lo copia
de forma atómica a `~/.qtpillo/modelos` (o a las rutas ya configuradas), añade al
`.env.worker.local` las rutas que falten sin tocar las existentes y corre el smoke
que materializa el manifiesto operativo. Es idempotente. Sales: 0 listo, 2 falta un
archivo (indica dónde descargarlo), 3 un archivo no es el homologado, 1 error de
escritura o espacio. En CPU de escritorio cada foto tarda del orden de un minuto en
redactarse; por eso fija `NEURALMASK_EGOBLUR_TIMEOUT_MS=120000` si no estaba.

Las piezas, por si hay que hacerlo a mano; todas quedan fuera del repositorio:

1. **Runtime aislado** (Python 3.12 + `egoblur==2.0.1` + `torch==2.9.1` +
   `torchvision==0.24.1`, lock con hashes de `runtime-egoblur/requirements.lock`):

   ```bash
   python -m uv python install 3.12        # si no hay python3.12 en el PATH
   EGOBLUR_RUNTIME_VENV=<dir fuera del repo>/.venv bash services/worker/runtime-egoblur/bootstrap.sh
   # exit 0 + {"ok": true, "python": "3.12.x", "egoblur": "2.0.1", "torch": "2.9.1…", "torchvision": "0.24.1"}
   ```

   En Windows (Git Bash) el intérprete es `.venv/Scripts/python.exe` y se instala
   el mismo lock salvo `vrs` (lectura de grabaciones VRS de Aria: sin rueda para
   Windows y sin uso en `infer.py`). La rueda de torch para Windows se publica como
   `2.9.1+cpu`: la comparación de versiones sigue PEP 440 y descarta la etiqueta
   local. El venv se declara en `EGOBLUR_RUNTIME_PYTHON`. En Linux x86_64 se instala
   `runtime-egoblur/requirements.linux-cpu.lock` (mismas versiones en rueda CPU, sin
   CUDA), que es lo que usa la imagen de producción
   ([infra/contenedores](../../infra/contenedores/README.md)).

2. **Pesos Gen2** (Apache-2.0): se obtienen en
   <https://www.projectaria.com/tools/egoblur/> con el formulario del sitio
   (correo y aceptación del acuerdo de licencia del modelo); no hay URL directa.
   Del paquete Gen2 se copian `ego_blur_face_gen2.jit` a
   `$NEURALMASK_EGOBLUR_ROSTRO_JIT` y `ego_blur_lp_gen2.jit` a
   `$NEURALMASK_EGOBLUR_PLACA_JIT`. Nunca van a git.

3. **Manifiesto operativo y smoke** (sin red): con ambos JIT en `$MODELOS_DIR`, el
   smoke materializa `MANIFIESTO.local.json` midiendo tamaño y SHA-256, y homologa
   el par en el runtime aislado:

   ```bash
   source scripts/entorno.sh worker
   python -m uv run --frozen --directory services/worker python scripts/smoke_egoblur.py \
     --manifiesto "$NEURALMASK_EGOBLUR_MANIFIESTO" --modelos-dir "$MODELOS_DIR" \
     --artefacto todos --timeout-ms "$NEURALMASK_EGOBLUR_TIMEOUT_MS"
   # exit 0: una línea por artefacto con "estado": "homologado"
   # exit 3 + MODELO_NO_DISPONIBLE: falta algún JIT o el runtime
   ```

   Después, `bash scripts/worker_local.sh --preflight` debe mostrar
   `"neuralmask": {"ok": true, …}` con las versiones del runtime.

Sin alguna de las piezas, la sonda informa la fase en el log `worker_no_listo`
y en el preflight: `neuralmask_runtime_no_disponible`, `neuralmask_pesos_ausentes`,
`neuralmask_manifiesto_no_apto`, `neuralmask_runtime_incompatible`,
`neuralmask_pesos_no_verifican` o `neuralmask_timeout`. El detalle de la
provisión (atestación, rollback, tabla de fallos) está en
[docs/instalacion-egoblur.md](../../docs/instalacion-egoblur.md).

### Productores del perfil y capacidad disponible

`pnpm worker:contratos` compara, sin base ni red, lo que declara el perfil con lo
que el worker puede ejecutar. Con la configuración local sin claves remotas:

| Etapa | Productor | Estado |
|---|---|---|
| `integridad`, `exif_gps` | deterministas del worker | activos |
| `contexto` | `contexto_geotemporal_reporte` | activo (fixtures de clima y OSM en `desarrollo`) |
| `duplicados`, `embeddings` | `duplicados_hashes`, `dinov2_near_duplicates`, `dinov2_embeddings` | activos con `DINOV2_MODELO_DIR` |
| `recaptura` | `recaptura_pantalla_shadow` (FFT en CPU) | activo en shadow: peso y contribución cero |
| `ia_generada` | `ia_generada_remota_shadow` | activo en shadow con `INNTI_DEV_API_KEY`, `DATASET_VERSION_INICIAL`, autorización del proveedor con destino en `litellm.quipux.com` y aceptación de smoke vigente (`--preflight` lo resume en `ia_generada.activo`); sin alguno no reserva ni abre red. Un destino fuera de la allowlist queda `fallida` con causa `destino_no_aprobado`. Peso y contribución cero |
| `splicing` | `catnet_splicing_shadow` | desactivado sin `CATNET_*`, runtime aprobado (imagen Docker en desarrollo; `/opt/catnet/python` en la imagen de producción), pesos y atestación (ver `runtime-catnet/README.md`); solo corre si la compuerta `embedding_near_dup ≥ 0,92` se abre |
| `splicing` | `splicing_trufor_shadow` | inactivo: licencia no aprobada |
| `redaccion`, `miniatura` | NeuralMask/EgoBlur | exige la provisión anterior |
| `motor_reglas` | `motor-reglas-pico-placa` (`gps_en_ciudad`, `exif_gps_desvio`) | activo |
| `deteccion`, `clasificacion_vlm` | `vlm-innti-dev` (parametrizable a `vlm-innti-dsp` por perfil) | capacidades VLM servidas por el gateway innti (`litellm.quipux.com`, `INNTI_DEV_API_KEY`); el perfil v12 las declara; la fila vestigial `vlm-claude-haiku-4-5` quedó retirada (`activo=false`) |
| `ocr_placa` | `ocr-plate-recognizer` | lector real de la placa objetivo (Plate Recognizer Cloud); el perfil v12 re-apunta la etapa |

## Ciclo de una corrida

| # | llamada | efecto |
|---|---|---|
| 1 | `select * from public.tomar_analisis(:worker_id)` | Toma UNA fila `pendiente` con `for update skip locked`; la pasa a `en_proceso`; devuelve `analisis_id`, `reporte_id`, `version`, `intento`, `perfil_ejecucion_id` |
| 2 | `select * from antifraude.perfil_por_id(perfil_ejecucion_id)` | Pipeline, pesos, umbrales, bandas, regla de agregación y modelos por etapa. Se lee una vez por corrida (el perfil de la fila manda si difiere) |
| 3 | `registrar_acceso_evidencia(id, 'analisis')` y Storage con `service_role` | Registra el acceso y luego descarga los originales |
| 4 | `public.latir_analisis(:analisis_id, :worker_id, :intento)` | Cada `WORKER_HEARTBEAT_INTERVAL_S` mientras corre y dentro del plazo; `false` = posesión perdida (la corrida se abandona); sin latido 10 min, la base reencola |
| 5 | `obtener_embedding_ca5` → DINOv2 local → `fijar_embedding_ca5` | Genera solo faltantes, valida revisión/768/L2 y confirma cada checkpoint antes de consultar |
| 6 | `buscar_near_duplicates_ca5(evidencia, modelo, perfil, revision, 5)` | Búsqueda aislada por revisión y propietario; timeout de `busqueda_timeout_ms` por evidencia |
| 7 | PixelGuard | Reutiliza los embeddings confirmados y evalúa `embedding_near_dup` desde `near_duplicates` |
| 8 | Persistir por etapa | `analisis_etapas` (abrir/cerrar cada etapa con `orden`, `iniciado_en`, `finalizado_en`, `motivo_omision`, `senales_omitidas`), `contexto_reporte`, evidencias derivadas (`redactada`, `miniatura`, `mapa_forense`) en el bucket de derivadas, `antifraude.evidencia_embeddings`, `antifraude.senales_antifraude` (una fila por evidencia y señal), `antifraude.scores_evidencia`, y por último `antifraude.scores` (con `score_card.v3`) |
| 9 | `public.completar_analisis(:analisis_id, :worker_id, :intento)` | El cierre ocurre solo después del score PixelGuard y las fases confirmadas |
| error | `public.reintentar_analisis(id, codigo, mensaje, worker_id, intento)` | Crash, error o plazo agotado: backoff en la base |
| fallo determinístico | `public.marcar_analisis_incompleto_definitivo(id, codigo, mensaje, worker_id, intento)` | Estado `incompleto` definitivo, sin reintento |
| apagado | `public.liberar_analisis(id, worker_id, intento)` | La corrida que no terminó en el margen vuelve a `pendiente` sin consumir intento |
| posesión perdida | — | `latir` devolvió `false` o un cierre respondió `analisis_posesion_perdida`: sin escrituras ni cierre |

La generación de las huellas usa `generacion_timeout_ms` (30 s en desarrollo,
10 s en producción) mediante una fase pura con deadline; un resultado tardío se
descarta y no puede persistirse. Un timeout de acceso, persistencia o búsqueda
es transitorio y retoma desde el último checkpoint. El flujo anterior
`antifraude.buscar_near_duplicates(...)` queda únicamente para perfiles
históricos y no participa en CA5.

Sellos de tiempo: el worker consulta `sellos_tiempo` en estado `pendiente` y los confirma contra OpenTimestamps (no hay cola aparte).

## Exportación del dataset de entrenamiento

`python -m qtpillo_worker.exportar_dataset_cli` publica en Cloudflare R2 el dataset de entrenamiento (DA-92, DA-93). Es una tarea programada diaria, fuera de la cola de análisis (runbook en [infra/despliegue](../../infra/despliegue/README.md); bucket en [infra/cloudflare-r2](../../infra/cloudflare-r2/README.md)).

| pieza | archivo | qué hace |
|---|---|---|
| Firma | `adaptadores/objetos/sigv4.py` | AWS Signature V4 propia con `hmac` y `hashlib` (sin boto3); probada con los vectores oficiales de AWS |
| Cliente R2 | `adaptadores/objetos/r2.py` | PUT, HEAD, GET y DELETE sobre httpx en `https://<cuenta>.r2.cloudflarestorage.com/<bucket>/<clave>`, región `auto`; firma el SHA-256 del cuerpo y lo deja en `x-amz-meta-sha256`; sin redirecciones; tres reintentos con espera exponencial ante red, 429 o 5xx |
| Reglas y corrida | `exportacion_entrenamiento.py` | seudónimo, claves, composición, minimización, manifiesto y la orquestación sobre tres puertos (repositorio, objetos, Storage); no abre red ni base |
| Persistencia | `adaptadores/persistencia/entrenamiento.py` | las funciones del lote 144 y `registrar_acceso_evidencia`, una transacción por llamada |
| CLI | `exportar_dataset_cli.py` | entorno, guardas, `--dry-run`, `--limite`, `--solo-retiros`, `--comprobar`; códigos 0/1/2 |

Qué publica:

- `casos/v1/<seudonimo>.json`, `caso_entrenamiento.v1`, un objeto por reporte. `seudonimo` = HMAC-SHA256(`QTPILLO_DATASET_SAL`, `reporte_id`) en hexadecimal; la base nunca ve la sal. Nivel **completo** (aviso 2026-10-v4 sin exclusión): la materia que arma la base más `fotos` con las derivadas redactadas. Nivel **reducido** (aviso anterior o exclusión): sin fotos, sin placa y sin texto libre.
- `fotos/v1/<seudonimo>/<orden>.jpg`: cada redactada del nivel completo. Antes de descargarla llama a `registrar_acceso_evidencia` (actor `ia`, deja `evidencia_accedida`) y exige el bucket `evidencias-derivadas`, una ruta de redactada, JPEG por bytes mágicos y el tamaño de una derivada; si la base trae su `sha256` y la foto publicada ya lo tiene, no la vuelve a descargar. Nunca el original.
- `manifiestos/<AAAA-MM-DD>/<HHMMSS>Z.json`, `manifiesto_entrenamiento.v1` con la clave, el SHA-256 y el nivel de cada caso de la corrida y los totales; su SHA-256 queda en `cerrar_exportacion_entrenamiento`.
- `control/v1/sal.json`: la huella no reversible de la sal. La primera corrida la escribe; si después no coincide, la corrida se detiene con 2 (los retiros no encontrarían los objetos).

Una corrida: comprobar la sal → `retiros_entrenamiento_pendientes` (purga: borrar fotos y caso; exclusión posterior: borrar las fotos y también el caso completo, que lleva la placa; como las claves de las fotos son deterministas, se borran los tres órdenes aunque el caso no los liste) → `confirmar_retiros_entrenamiento` → `casos_entrenamiento_pendientes(limite)` → por caso, imágenes, composición, minimización, validación del contrato y PUT si su SHA-256 cambió (al reescribir borra las fotos que la versión nueva no lleva; en el reducido, todas) → `registrar_casos_exportados` → manifiesto → `cerrar_exportacion_entrenamiento`. Un caso que se excluye después de exportarse vuelve como pendiente reducido y se reescribe en la misma corrida o, con `--solo-retiros`, en la siguiente; entretanto no queda ningún objeto con su placa. Cada llamada a la base es su propia transacción y ninguna queda abierta durante la red.

Garantías:

- **Minimización en dos capas**: el contrato y un recorrido del caso entero que rechaza cualquier UUID, coordenadas, relato, comentarios, motivos, rutas de Storage o números de expediente y, en el reducido, una placa o fotos. El error lleva la ruta del campo, nunca el valor.
- **Idempotencia**: claves deterministas, HEAD antes de escribir (un caso igual cuenta como «sin cambios» y no se reescribe) y DELETE que tolera el objeto ausente. Si un caso falla, se borran las fotos nuevas que ese intento subió; si R2, Storage o la base fallan a mitad, se registra lo ya publicado, la exportación se cierra como `fallida` y la corrida siguiente retoma.
- **Apagada por defecto**: sin `QTPILLO_EXPORTACION_HABILITADA=1`, sale con 0 («desactivada») sin abrir la base ni la red. `--comprobar` es la excepción: PUT, HEAD y DELETE de un objeto en `comprobaciones/` con el token de objetos, e informa si la sal del entorno coincide con la del bucket.
- **`--dry-run`**: solo lee retiros y pendientes, cuenta por nivel y valida los casos que puede componer sin descargar; no abre la exportación, no registra accesos y no llama a R2.
- **Salida sin secretos**: JSON con contadores en stdout y avisos en stderr; nunca el token, la sal, placas ni seudónimos; un caso descartado se nombra por su `reporte_id` y el código del motivo. `repr` de la configuración y del cliente solo dice qué está definido.

Variables: `QTPILLO_EXPORTACION_HABILITADA`, `CLOUDFLARE_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `QTPILLO_DATASET_SAL` (de `.env.cloudflare.local`; el perfil `worker` las toma de ahí), `QTPILLO_DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` y, opcional, `QTPILLO_EXPORTACION_LIMITE` (defecto 200, máximo 5000). Sin `caso_entrenamiento.v1` y `manifiesto_entrenamiento.v1` publicados en `qtpillo_contratos`, la exportación encendida termina con 2 antes de la red.

```bash
source scripts/entorno.sh worker
python -m uv run --frozen python -m qtpillo_worker.exportar_dataset_cli --comprobar
QTPILLO_EXPORTACION_HABILITADA=1 python -m uv run --frozen python -m qtpillo_worker.exportar_dataset_cli --dry-run --limite 20
python -m uv run --frozen python -m pytest --import-mode=prepend -m "not integracion" services/worker/tests/test_sigv4_r2.py services/worker/tests/test_cliente_r2.py services/worker/tests/test_exportacion_entrenamiento.py services/worker/tests/test_exportar_dataset_cli.py -q
```

Las pruebas no usan red ni base: `tests/r2_falso.py` es un R2 sobre `httpx.MockTransport` que recalcula la firma de cada solicitud y exige el SHA-256 del cuerpo, y `tests/entrenamiento_dobles.py` trae el repositorio del lote 144, Storage y un almacén de objetos en memoria.

## Identidad

Conexión Postgres directa como `qtpillo_worker` (sin `BYPASSRLS`; políticas explícitas). `service_role` **solo** para leer originales y escribir derivadas en Storage (y descargar la redactada que exporta el dataset, tras registrar el acceso), y para el borrado por retención si `pg_net` no estuviera disponible. Nunca `service_role` contra tablas. Hacia R2, solo el token de objetos limitado al bucket del dataset; nunca el token de cuenta.

## Imágenes, procesos hijos y proveedores

- **Decodificación.** Toda apertura de bytes del ciudadano pasa por
  `neuralmask/imagen_segura.py`: solo JPEG, PNG y WebP (`Image.open(..., formats=...)`;
  un PSD o J2K declarado como JPEG se rechaza en la identificación, sin decodificar),
  techo de 4096 × 4096 píxeles (`Image.MAX_IMAGE_PIXELS`, `DecompressionBombWarning`
  como error y comprobación explícita) y `CV_IO_MAX_IMAGE_PIXELS` con el mismo valor
  para OpenCV. Los runtimes aislados comprueban la firma y el techo antes de decodificar.
- **Procesos hijos.** EgoBlur y CAT-Net reciben un entorno mínimo explícito
  (`neuralmask/entorno_subproceso.py`): PATH, HOME, temporal, idioma, hilos, las
  variables `EGOBLUR_*`/`CATNET_*` sin nombre de secreto y el techo de OpenCV; nunca
  `SUPABASE_SERVICE_ROLE_KEY`, la URL de la base ni claves de proveedores. CAT-Net
  escribe su copia efímera en un directorio que el padre crea y borra siempre.
- **IA generada.** Al proveedor viajan los píxeles sin metadatos (JPEG APP1/APP13/COM,
  MPF y lo que sigue al EOI; PNG eXIf/tEXt/iTXt/zTXt; WebP EXIF/XMP) y con el MIME
  real, sin reencodificar.
- **Guardrails del VLM.** `clasificaciones.guardrails` registra `inyeccion_sospechosa`
  y `texto_en_imagen` (según el razonamiento), `salida_truncada` (`finish_reason`) y
  `fuera_de_catalogo` (catálogo vigente, misma transacción; la propuesta queda sin
  código). El razonamiento se sanea antes de persistir.
- **Derivadas.** La ruta es determinista y `x-upsert: false`; un objeto ya presente
  (huérfano de un intento que murió antes de registrarlo) se adopta si su sha256
  coincide y se reemplaza si no. Un 4xx de Storage es definitivo; red, 408, 429 y 5xx
  son transitorios.
- **Proveedores remotos.** Reintento con `Retry-After` (hasta 30 s) o backoff
  exponencial con jitter (0,5 s a 8 s), circuito por host (se abre tras 5 fallos
  transitorios seguidos, prueba de nuevo a los 60 s) y timeouts acotados al plazo de
  la corrida (`adaptadores/inferencia/resiliencia.py`). El token de Plate Recognizer
  solo viaja a `api.platerecognizer.com`.

## Lo que el worker no hace

- Insertar en `decisiones` ni llevar un reporte a `aprobado`/`rechazado`.
- Calcular hashes de custodia (los pone el trigger) ni escribir `custodia_eventos` fuera de `emitir_custodia()`.
- Tener umbrales, pesos u orden de etapas en el código.
- Escribir `evidencias.purga_request_id` o `purgado_en` (solo la retención).
- Saltarse un trigger: si la base rechaza una fila, el resultado está mal, no el trigger.

## Marca de procedencia del dato

`analisis.origen_dato` y `contexto_reporte.origen_dato` son hechos independientes.
Una fixture marca el contexto como `simulado`; una fuente no disponible no fabrica
un valor neutral. Las vistas de métricas solo cuentan corridas reales.

## Fronteras excluidas

Este worker no registra ni espera subtrabajos de OCR, Plate Recognizer ni
NeuralMask. La operación durable NeuroCNT (posición 7) sí la ejecuta este worker:
registro, posesión, tres fases, omisiones y cierre (ver «Operación durable
NeuroCNT»). Los resultados de otros clasificadores pertenecen a otros workers/CAs.

## Operación durable NeuroCNT (posición 7)

`orquestacion/neurocnt.py` ejecuta el subtrabajo del análisis como operación
durable, con su repositorio en `adaptadores/persistencia/neurocnt.py`:

1. La corrida PixelGuard registra el subtrabajo (`neurocnt:{analisis_id}:v1`,
   `NEUROCNT_MAX_INTENTOS` intentos; el presupuesto no forma parte de la
   identidad idempotente) y reclama exactamente esa ejecución con
   `tomar_neurocnt_de(worker_id, ejecucion_id)`, validando que pertenezca a su
   análisis: nunca procesa ni recibe el desenlace de otro expediente.
   `tomar_neurocnt(worker_id)` queda para la recuperación operativa del CLI. El
   token del intento viaja en cada transacción de fase
   (`SET LOCAL qtpillo.neurocnt_token`) y se renueva con `latido_neurocnt` antes
   de vencer el lease de diez minutos.
2. Las tres fases corren en orden y en una transacción cada una: extracción
   visual (`extracciones_visuales` + hechos + soportes), consulta institucional
   (`consultas_normativas` + fragmentos) y evaluación normativa
   (`evaluaciones_normativas` + `clasificaciones`). La red vive fuera de las
   transacciones; la marca de paso es `principal` y una fase confirmada nunca se
   reescribe: al reintentar se reutiliza la fila cerrada correcta.
3. Un fallo de fase cierra la ejecución como `fallida_reintentable` (transitorio)
   o `fallida_definitiva` (contrato/contenido) y no ejecuta las siguientes. La
   pérdida de posesión (`neurocnt_posesion_invalida`) no finaliza: otro ejecutor
   recupera el trabajo por lease.
4. El cierre (`finalizar_neurocnt`) escribe el estado terminal y las capacidades
   omitidas de proceso (`completada ⇔ 0 omitidas`); recién entonces la corrida
   completa el análisis transversal. La operación no escribe estados
   administrativos del reporte.
5. NeuroCNT es una frontera opcional con estado propio: un subtrabajo
   `fallida_definitiva` (p. ej. `neurocnt_worker_candidatas_rechazadas`) queda
   registrado en `neurocnt_ejecuciones` y el análisis antifraude se completa
   igual. Mientras el subtrabajo siga vivo (reintentable, poseído por otro
   ejecutor o no tomado) la corrida reintenta el análisis, porque la base no deja
   completarlo con un subtrabajo pendiente. Solo un registro fallido de forma
   definitiva, que no deja ejecución, marca el análisis incompleto.
6. El vehículo objetivo llega sin placa: el dígito de restricción lo calcula la
   base con la posición de `reglas_pico_placa` (último o primer dígito según ciudad
   y tipo de vehículo).

Variables de la operación (fail-closed): `NEUROCNT_MAX_INTENTOS` (1..10, default
3), `NEUROCNT_CONSULTA_HABILITADA` (default 0), `NEUROCNT_INCLUIR_SIMULADAS`
(solo con `QTPILLO_ENTORNO=desarrollo`), además de
`NEUROCNT_VLM_HABILITADO` y `NEUROCNT_EVALUADOR_HABILITADO` de sus adaptadores.
Una frontera apagada no rompe el arranque: produce una omisión con motivo. La
sonda `comprobar_neurocnt` verifica la operación cableada y, por cada frontera
habilitada, la identidad en `modelos_ia` (clave activa, tipo y `prompt_version`)
y que su id coincida con `NEUROCNT_*_MODELO_ID`; una cola vacía es saludable.

Comandos controlados:

```text
NEUROCNT_CORRIDA_FIXTURES=1 pnpm worker:neurocnt:corrida   # un ciclo con fixtures (sin red)
NEUROCNT_CORRIDA=1 pnpm worker:neurocnt:corrida            # un ciclo real (config + base + Storage)
```

Sin opt-in el CLI sale 3 y no carga configuración; la precedencia es real >
fixtures. La salida es JSON con códigos, estados, conteos y omisiones: sin
prompt, fragmentos, respuesta cruda, placa, PII ni credenciales. Exits: 0 (cola
vacía o completada), 2 (defecto de integración), 3 (sin opt-in) y 4 (fallo
reintentable o dependencia externa).

Prueba de dos ejecutores con muerte de proceso (opt-in, requiere una base de
prueba desechable):

```text
QTPILLO_TEST_PG_URL=postgresql://… uv run --directory services/worker \
  pytest tests/test_neurocnt_ejecucion_e2e.py -m integracion -q
```

Sin `QTPILLO_TEST_PG_URL` la suite se omite por completo; el gate ordinario
excluye el marcador `integracion`. La suite cubre la muerte de proceso entre dos
ejecutores y el cierre de consulta con fragmentos contra la base real (la huella
la calcula PostgreSQL; una huella local inconsistente se rechaza).

## Recorrido E2E aislado (posición 9)

`neurocnt_e2e_cli.py` corre el recorrido completo como unidad aislada en local,
con su fixture (`neurocnt_e2e_fixture.py`) y sus dobles congelados
(`neurocnt_e2e_dobles.py`). Postgres y Storage de Supabase local son reales; las
dos llamadas de IA y la fuente normativa son respuestas simuladas congeladas y
deterministas: sin red externa ni costo. El arnés es el ejecutable de
verificación (no hay suite de integración nueva).

```text
pnpm worker:neurocnt:e2e   # scripts/neurocnt_e2e.sh: start + reset + arnés
```

Cubre los cuatro escenarios exigibles (feliz, vacío válido, fuente caída,
muerte+reanudación con SIGKILL real), verifica las fases persistidas y la
reconstruibilidad de cada candidata leyendo la base, y publica un informe JSON
con identificadores, conteos y huellas. El rol de conexión de la operación se
fija con `SET ROLE qtpillo_worker` por conexión; ninguna credencial del worker
viaja al repositorio. Exits: 0 conforme, 2 desvío o guarda, 3 sin opt-in
(`NEUROCNT_E2E=1`). Detalle en [docs/neurocnt-e2e.md](../../docs/neurocnt-e2e.md).

## Recorrido E2E local del pipeline completo

`pipeline_e2e_{cli,fixture,dobles}.py` corre el pipeline completo (ingreso → análisis
por etapas → puntaje → persistencia final) con la MISMA composición que producción
(`composicion.construir_dependencias_corrida`), la IA congelada por semilla del registro
y vectores deterministas, y Postgres/cola/RPC de perfil/Storage/persistencia locales
reales. La verificación barata de contratos del perfil vive en `contratos_perfil.py` y
`contratos_cli.py`.

```text
pnpm worker:pipeline:e2e   # scripts/pipeline_e2e.sh: start + reset + arnés
pnpm worker:contratos      # capacidad + coherencia + formato (sin DB ni red)
```

Exits del arnés: 0 conforme, 2 desvío o guarda, 3 sin opt-in (`PIPELINE_E2E=1`). Detalle
en [docs/pipeline-e2e.md](../../docs/pipeline-e2e.md).

## Consulta normativa web controlada (adaptador de la herramienta)

`adaptadores/fuentes/consulta_normativa.py` implementa `ProveedorConsultaNormativa`
para la posición 5 de NeuroCNT. La fuente se toma de la allowlist administrada por
RPC, se recontrasta antes de la red y la base sigue siendo la autoridad en el INSERT.
La defensa de red resuelve todas las direcciones A/AAAA y rechaza cualquier dirección
no pública (privada, loopback, link-local, multicast, reservada, unspecified o de
metadatos, con desmapeo de IPv4-mapped); conecta a la IP validada conservando `Host`
original y SNI (`extensions['sni_hostname']`), desactiva las redirecciones automáticas
y revalida cada salto manual. Los límites son fijos (10 s, 2 MB, 3 redirecciones, 10
fragmentos, 2 intentos con un solo reintento transitorio) y no varían por entorno. El
saneamiento usa `html.parser` de la biblioteca estándar y el texto saneado es el
entregable; nunca se persiste HTML crudo. El repositorio abre la consulta ANTES de la
red, la cierra con el estado real y verifica la huella SHA-256 contra la base.

Una fuente `simulada` solo se consulta con `QTPILLO_ENTORNO=desarrollo`; en cualquier
otro caso la herramienta falla `fuente_no_habilitada` sin abrir la consulta y la base
la rechaza con `neurocnt_fuente_simulada_en_produccion`. La orquestación durable
(registro, lease, token y pasos) vive en la operación descrita más abajo.

Comando controlado del smoke offline adversarial:

```text
NEUROCNT_CONSULTA_SMOKE=1 pnpm worker:neurocnt-consulta:smoke
```

Sin `NEUROCNT_CONSULTA_SMOKE=1` el CLI sale con 3 y no abre nada; el smoke nunca usa
red real (transporte simulado y resolver falso) y su salida es JSON con códigos y
conteos, sin HTML ni URLs con secretos.

## Evaluación normativa textual (adaptador del evaluador)

`adaptadores/inferencia/neurocnt_evaluador.py` implementa `ProveedorEvaluacion`
para la posición 6 de NeuroCNT. El perímetro es estrictamente textual: entrega el
snapshot completo ya validado por el núcleo (hechos, contexto, vehículo, todas
las consultas cerradas con sus fragmentos en orden y el catálogo habilitado
completo) en un único POST `chat/completions` con `response_format` json_schema
de `neurocnt_resultado_normativo.v1` y temperatura 0; sin imágenes, navegación ni
herramientas. Antes de red comprueba el contrato de la solicitud y la
coincidencia exacta de `modelo_id`, `schema_salida`, `catalogo_version` y
`confianza_version`, y que la generación de la solicitud sea legible por su
`prompt_version`. La identidad `neurocnt-evaluador-innti-dev` (`tipo=llm`,
prompt `neurocnt-evaluacion.v3`, esquema de entrada
`neurocnt_solicitud_evaluacion_normativa.v3`) es la del lote `neurocnt_casos_referencia` y decide la
versión de cada corrida: el adaptador sabe enviar v2 y v3, y una base con la
identidad v2 sigue evaluando con v2. El mensaje de sistema es fijo por versión y
su huella SHA-256 está fijada por test. La configuración es fail-closed: sin
`NEUROCNT_EVALUADOR_HABILITADO=1` no se construye ni transmite solicitud. El
destino debe estar en la allowlist de hosts de `innti-dev` en todo entorno (en
producción, además, la URL exacta aprobada); el adaptador lo vuelve a comprobar
antes de enviar la API key y lee la respuesta en streaming con tope de 256 KiB.

Con la identidad v3 la solicitud lleva, además, el apartado opcional
`casos_referencia`: los antecedentes agregados del equipo que devuelve
`public.casos_parecidos(reporte, origen de la corrida)` (`casos_parecidos.v1`:
firma estructurada, k mínimo, sin ids, placas, fechas, textos ni coordenadas),
recortados a `max_casos` resultados y con `procedencia = equipo_validacion` y
`estatus = referencia_no_evidencia`. Lo gobierna el interruptor
`neurocnt_casos_referencia` de `configuraciones` (`neurocnt_casos_referencia.v1`,
leído con `public.neurocnt_casos_referencia_vigente()` en cada evaluación),
encendido por defecto; apagado, la v3 sale sin el apartado en la corrida
siguiente, sin redespliegue. Sin configuración publicada, con la lectura fallida,
con la respuesta suprimida o sin resultados publicables la evaluación sigue sin el
apartado y el evento `casos_referencia` deja el desenlace (sin contenido). El
apartado viaja en el mensaje de usuario, nunca en el de sistema, y el núcleo
rechaza la candidata cuya explicación lo invoca como fundamento.

La entrega se defiende contra instrucciones embebidas con la lista única de
patrones de `qtpillo_clasificador.instrucciones`: el adaptador escanea los
`fragmento_snapshot`, el relato y los casos de referencia sin alterar lo
entregado, registra en el evento el conteo y las referencias `(consulta_id,
orden)` o el apartado —nunca el texto— y agrega el marcador
`instruccion_embebida_descartada` a las `incertidumbres` de cada candidata. En los
casos hay además una primera línea: el contrato cerrado rechaza el texto libre y
el núcleo descarta y cuenta el resultado que traiga una instrucción. La
respuesta se valida contra el contrato y su contenido se verifica por candidata:
razonamiento interno, placa completa, dato personal o secreto descartan solo esa
candidata con el motivo seguro `explicacion_con_contenido_no_seguro`; si no queda
ninguna, el estado pasa a `fallida`. Timeout, transporte y HTTP 408/425/429/5xx
admiten un único reintento con el mismo body y la misma traza; un rechazo
permanente no se reintenta. La observabilidad expone versiones, latencias,
intentos, conteos y usage numérico saneado, nunca contenido; la traza
(`X-Request-ID`) y los tokens de la respuesta válida se persisten en
`evaluaciones_normativas` al cerrar la evaluación. La orquestación durable
(registro, lease, token y pasos) vive en la operación descrita más abajo.

Comandos controlados del smoke:

```text
NEUROCNT_EVALUADOR_SMOKE=1 pnpm worker:neurocnt-evaluador:smoke
NEUROCNT_EVALUADOR_SMOKE_LIVE=1 pnpm worker:neurocnt-evaluador:smoke
```

Sin opt-in el CLI sale con 3 y no abre nada. El modo offline corre fixtures
adversariales con transporte simulado (nunca red real); el modo live es la
comprobación real mínima y exige `NEUROCNT_EVALUADOR_HABILITADO=1`, URL, UUID de
modelo y `INNTI_DEV_API_KEY`. La salida es JSON con códigos y conteos, sin
prompt, fragmentos, respuesta cruda ni credenciales.

## Recaptura v7 (operación shadow)

El productor `recaptura_pantalla_shadow` ejecuta únicamente el detector propio
`recaptura-qtpillo-fft-v1` (`recaptura_fft_cpu.v1`) sobre `contextos_por_evidencia.original`
en memoria. `moire_fft` conserva su causa en el detalle cerrado y siempre sale con
`motivo_omision=null`, peso y contribución cero; no entra en score, piso,
renormalización, veto, compuerta, decisión ni revisión. Los presupuestos son 500 ms
por evidencia y 1500 ms por corrida; un timeout es visible y no espera un executor
tardío. Producción nunca instala fixtures ni el histórico externo
`recaptura-fft-gb`.

El benchmark se prepara solo para una versión activa, lista, con hash válido y
muestras no retiradas de `test`; persiste únicamente el agregado convertido a
`evaluacion_corrida.v1` mediante `public.registrar_evaluacion_corrida(jsonb)`.
`oficial` exige dataset/hash/revisión/licencia/cobertura real completos y no activa
CA7: la calibración y activación pertenecen a CA10. El rollback es forward:
publicar un perfil posterior basado en v6 con recaptura desactivada.

Comando controlado:

```text
uv run --directory services/worker python -m qtpillo_worker.benchmark_recaptura_cli \
  --version ds-YYYY-MM-vN --particion test --perfil-ejecucion-id <uuid>
```
