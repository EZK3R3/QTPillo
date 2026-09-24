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
`innti-dev` (`api.innti.dev`, en todo entorno), UUID de modelo y
`INNTI_DEV_API_KEY`; sin esa configuración falla cerrado. La respuesta se lee en
streaming con tope de 256 KiB. Envía 1–20 derivadas
en una llamada multimodal, valida la respuesta completa, reintenta solo fallos
transitorios una vez y emite telemetría sin contenido sensible. El prompt
vigente es `neurocnt-percepcion.v2`: un hecho indeterminado sin región
localizable se representa con la región examinada completa `[0,0,1,1]` (nunca
una caja de área cero). El smoke controlado es
`NEUROCNT_VLM_SMOKE_LIVE=1 pnpm worker:neurocnt-vlm:smoke` y no mide exactitud.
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
`WORKER_POLL_INTERVAL_S` vale `5`, `WORKER_HEARTBEAT_INTERVAL_S` vale `30` y
`WORKER_MAX_RUN_SECONDS` vale `540`. No se imprimen secretos al cargar la
configuración.

Arranque: `uv run --directory services/worker python -m qtpillo_worker`.
Readiness es falso hasta que Postgres, Storage, PixelGuard, NeuralMask y el
snapshot DINOv2 (manifiesto, revisión, checksums y carga offline) estén
disponibles; una cola vacía es saludable. SIGTERM/SIGINT detiene nuevas
adquisiciones y deja la corrida activa recuperable por
`recuperar_analisis_colgados`.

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

## Ciclo de una corrida

| # | llamada | efecto |
|---|---|---|
| 1 | `select * from public.tomar_analisis(:worker_id)` | Toma UNA fila `pendiente` con `for update skip locked`; la pasa a `en_proceso`; devuelve `analisis_id`, `reporte_id`, `version`, `intento`, `perfil_ejecucion_id` |
| 2 | `select * from antifraude.perfil_por_id(perfil_ejecucion_id)` | Pipeline, pesos, umbrales, bandas, regla de agregación y modelos por etapa. Se lee una vez por corrida (el perfil de la fila manda si difiere) |
| 3 | `registrar_acceso_evidencia(id, 'analisis')` y Storage con `service_role` | Registra el acceso y luego descarga los originales |
| 4 | `public.latir_analisis(:analisis_id)` | Cada pocos segundos mientras corre; sin latido 10 min, la base reencola |
| 5 | `obtener_embedding_ca5` → DINOv2 local → `fijar_embedding_ca5` | Genera solo faltantes, valida revisión/768/L2 y confirma cada checkpoint antes de consultar |
| 6 | `buscar_near_duplicates_ca5(evidencia, modelo, perfil, revision, 5)` | Búsqueda aislada por revisión y propietario; timeout de `busqueda_timeout_ms` por evidencia |
| 7 | PixelGuard | Reutiliza los embeddings confirmados y evalúa `embedding_near_dup` desde `near_duplicates` |
| 8 | Persistir por etapa | `analisis_etapas` (abrir/cerrar cada etapa con `orden`, `iniciado_en`, `finalizado_en`, `motivo_omision`, `senales_omitidas`), `contexto_reporte`, evidencias derivadas (`redactada`, `miniatura`, `mapa_forense`) en el bucket de derivadas, `antifraude.evidencia_embeddings`, `antifraude.senales_antifraude` (una fila por evidencia y señal), `antifraude.scores_evidencia`, y por último `antifraude.scores` (con `score_card.v3`) |
| 9 | `public.completar_analisis(:analisis_id)` | El cierre ocurre solo después del score PixelGuard y las fases confirmadas |
| error | `public.reintentar_analisis(id, codigo, mensaje)` | Crash o error: backoff en la base |
| fallo determinístico | `public.marcar_analisis_incompleto_definitivo(id, codigo, mensaje)` | Estado `incompleto` definitivo, sin reintento |

La generación de las huellas usa `generacion_timeout_ms` (30 s en desarrollo,
10 s en producción) mediante una fase pura con deadline; un resultado tardío se
descarta y no puede persistirse. Un timeout de acceso, persistencia o búsqueda
es transitorio y retoma desde el último checkpoint. El flujo anterior
`antifraude.buscar_near_duplicates(...)` queda únicamente para perfiles
históricos y no participa en CA5.

Sellos de tiempo: el worker consulta `sellos_tiempo` en estado `pendiente` y los confirma contra OpenTimestamps (no hay cola aparte).

## Identidad

Conexión Postgres directa como `qtpillo_worker` (sin `BYPASSRLS`; políticas explícitas). `service_role` **solo** para leer originales y escribir derivadas en Storage, y para el borrado por retención si `pg_net` no estuviera disponible. Nunca `service_role` contra tablas.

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
sonda `comprobar_neurocnt` verifica la operación cableada y las identidades de
modelo de las fronteras habilitadas; una cola vacía es saludable.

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
coincidencia exacta de `modelo_id`, `prompt_version`, `schema_salida`,
`catalogo_version` y `confianza_version`. La identidad
`neurocnt-evaluador-innti-dev` (`tipo=llm`, prompt `neurocnt-evaluacion.v1`) la
siembra el lote 89 y la configuración es fail-closed: sin
`NEUROCNT_EVALUADOR_HABILITADO=1` no se construye ni transmite solicitud. El
destino debe estar en la allowlist de hosts de `innti-dev` en todo entorno (en
producción, además, la URL exacta aprobada); el adaptador lo vuelve a comprobar
antes de enviar la API key y lee la respuesta en streaming con tope de 256 KiB.

La entrega se defiende contra instrucciones embebidas: el adaptador escanea los
`fragmento_snapshot` sin alterar lo entregado, registra en el evento el conteo y
las referencias `(consulta_id, orden)` —nunca el texto— y agrega el marcador
`instruccion_embebida_descartada` a las `incertidumbres` de cada candidata. La
respuesta se valida contra el contrato y su contenido se verifica por candidata:
razonamiento interno, placa completa, dato personal o secreto descartan solo esa
candidata con el motivo seguro `explicacion_con_contenido_no_seguro`; si no queda
ninguna, el estado pasa a `fallida`. Timeout, transporte y HTTP 408/425/429/5xx
admiten un único reintento con el mismo body y la misma traza; un rechazo
permanente no se reintenta. La observabilidad expone versiones, latencias,
intentos, conteos y usage numérico saneado, nunca contenido. La orquestación
durable (registro, lease, token y pasos) vive en la operación descrita más abajo.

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
