# services/simulador — corridas sintéticas aisladas y evaluaciones reproducibles

Ejecuta corridas del pipeline sobre **PixelGuard puro** (`packages/pixelguard`) como el rol `qtpillo_simulador`, únicamente por las funciones `*_simulado` de la cola, y registra evaluaciones `simulado`. No importa ni modifica `services/worker`, nunca toma corridas reales, nunca usa la credencial del worker y nunca usa `service_role` en SQL (`docs/arquitectura/decisiones.md` DA-27, DA-28, DA-35). Dueño: `QTPILLO-PIPELINE-EXPERT`.

## Qué hace y qué no

| hace | no hace |
|---|---|
| Reserva corridas pendientes del worker para simulación con la sesión JWT de la persona administradora (`rpc/reservar_analisis_simulacion`) | Tocar `decisiones`, `sellos_tiempo`, `clientes_integracion`, `configuraciones` ni la cadena de custodia |
| Toma corridas reservadas (`tomar_analisis_simulado`), genera mediciones sintéticas deterministas, compone el resultado con `componer_corrida` y persiste en el orden de `modelo-datos.md` §9.2, con una transacción por fase precedida de `latir_analisis_simulado` | Leer bytes de originales, URLs firmadas ni `registrar_acceso_evidencia` (DA-34): solo identificadores y orden |
| Sube redactada y miniatura sintéticas (JPEG 16×16 fijo) con `service_role` solo contra la API de Storage y solo con `--derivadas` | Calcular dinero, aprobar o rechazar, calcular hashes de custodia (los emiten los triggers) |
| Registra `evaluacion_corrida.v1` con `origen_dato = 'simulado'` por `registrar_evaluacion_corrida` | Ejecutar `evaluaciones_serie`/`evaluaciones_ultima` (sin EXECUTE) |

La configuración del scoring (etapas, pesos, umbrales, bandas, regla de agregación, modelos) sale íntegra de `antifraude.perfil_por_id(perfil_ejecucion_id)` y del catálogo `antifraude.senales_catalogo`; en el código no hay ningún número de scoring. Las zonas de cada escenario se definen como fracciones de las bandas del perfil y los valores se obtienen invirtiendo la normalización declarada (rampa/escalón).

## Arranque

```bash
python -m uv run --frozen python services/simulador/simular.py reservar (--analisis-id UUID ... | --autor-id UUID) [--max-corridas N=1] [--dry-run]
python -m uv run --frozen python services/simulador/simular.py corridas [--max-corridas N=1] [--escenario revisar|aceptar|descartar] [--derivadas] [--semilla 7] [--dry-run]
python -m uv run --frozen python services/simulador/simular.py evaluacion generar --particion test --fecha 2026-09-15T14:00:00Z --semilla 42 [--perfil-ejecucion-id UUID] [--dataset-version ds-2026-09-v1] [--corridas 45] > corrida.json
python -m uv run --frozen python services/simulador/simular.py evaluacion registrar --archivo corrida.json
```

Códigos de salida: `0` correcto · `1` error de ejecución · `2` argumentos o configuración inválidos (variables ausentes, host fuera de la guarda, `reservar` sin `--analisis-id`/`--autor-id`, o una conexión cuyo `current_user` no es `qtpillo_simulador`).

Salida de `corridas`: una línea JSON por corrida `{analisis_id, reporte_id, numero_expediente, estado, banda}`, donde `estado` es el de `analisis` tras el cierre (`completado`, `incompleto`, `pendiente` si se reintentó, `dry-run`). `numero_expediente` es `null` cuando la política `reportes_select_simulador` (solo corridas `en_proceso`) ya no deja leer el reporte tras `completar_analisis_simulado`; se avisa por stderr. Nunca se imprimen URLs, claves ni rutas.

Salida de `reservar`: una línea JSON por candidato `{analisis_id, reporte_id, reservado, motivo?, dry_run?}`; `motivo` es solo el código (`analisis_no_reservable`, `analisis_inexistente`, `reservar_analisis_simulacion_no_autorizado`).

## Configuración (variables de entorno; nunca por argumento)

| variable | subcomando | obligatoria | nota |
|---|---|---|---|
| `QTPILLO_SIMULADOR_DB_URL` | `corridas`, `evaluacion` | sí | rol `qtpillo_simulador`; otro `current_user` termina con código 2 |
| `SUPABASE_URL` | `reservar`, `corridas --derivadas` | sí | guarda de host |
| `SUPABASE_ANON_KEY` | `reservar` | sí | `apikey` de GoTrue y PostgREST |
| `QTPILLO_ADMIN_EMAIL` / `QTPILLO_ADMIN_PASSWORD` | `reservar` | sí | sesión de administración; sin eco |
| `SUPABASE_SERVICE_ROLE_KEY` | `corridas --derivadas` | solo ahí | solo cabeceras de `POST /storage/v1/object/evidencias-derivadas/...` |
| `QTPILLO_SIMULADOR_ID` | `corridas` | no | `simulador-dev`; `^[a-z0-9_-]{3,40}$`; queda en `analisis.worker_id = simulador:<id>` |
| `QTPILLO_SUPABASE_REFS_PERMITIDOS` | todos | no | `tbfavkyhghnxzjtbtedt`; lista separada por comas |

Guarda de host: `<ref>.supabase.co`, `db.<ref>.supabase.co`, `*.pooler.supabase.com` con usuario `<rol>.<ref>` [I], `localhost`, `127.0.0.1`. `repr(Configuracion)` no muestra secretos.

## Flujo de `corridas` (design-anexo §7.2)

1. `select * from public.tomar_analisis_simulado(%s)`; sin fila → código 0.
2. `select * from antifraude.perfil_por_id(%s)` + `antifraude.senales_catalogo` → `perfil.preparar_perfil` → `qtpillo_pixelguard.perfil.cargar_perfil`.
3. `select id, orden from public.evidencias where reporte_id = %s and tipo = 'original'`: solo identificadores.
4. `mediciones.generar_mediciones`: una medición `evaluada` por señal del perfil y evidencia, confianza 0,90, `modelo_id` desde el perfil cuando el catálogo lo exige; señales de ámbito `reporte` replicadas; compuertas del perfil evaluadas (etapa cerrada → señales `omitida` con `sin_sospecha_previa`).
5. `componer_corrida(perfil, mediciones, ejecutores=..., origen_dato='simulado')`; outcome incompleto → `marcar_analisis_incompleto_simulado(id, 'simulador_incompleto', ...)`.
6. `--derivadas`: `POST {SUPABASE_URL}/storage/v1/object/evidencias-derivadas/{ev}/{ev}/{ev}_{redactada|miniatura}.jpg` con `service_role`, `x-upsert: false`; conflicto → ya subida.
7. Fases, cada una `latir_analisis_simulado` + transacción: `analisis_etapas` → `contexto_reporte` (`simulado`) → derivadas en `evidencias` → `antifraude.senales_antifraude` → `scores_evidencia` → `scores` (`score_card.v3` validado con jsonschema) → `clasificaciones` (`vlm`, `C.02`, confianza 0,5, `vlm_salida.v1` validado, `prompt_version simulador-v1`) + `reportes.clasificacion_vigente_id` → `analisis.pipeline_version = 'simulador-v1'`.
8. `completar_analisis_simulado(id)`; cualquier error → `reintentar_analisis_simulado(id, 'simulador_error', mensaje saneado)` y el bucle continúa.
9. `--dry-run`: pasos 1–5 en una transacción que termina en `rollback`.

Idempotencia: todas las inserciones llevan `on conflict do nothing` y las mediciones son deterministas por `semilla:analisis_id:evidencia_id:clave`, así que reintentar la misma corrida no duplica ni contradice filas.

## Supuestos marcados en el código

| supuesto | dónde | cómo corregirlo |
|---|---|---|
| [No verificado] Password grant de GoTrue: `POST /auth/v1/token?grant_type=password` con `{email, password}` → `access_token` | `reservar.iniciar_sesion_administrador` | ajustar la función |
| [No verificado] Conflicto de Storage: HTTP 409, o 400 con `statusCode "409"`/`error "Duplicate"` | `derivadas._es_conflicto` | ajustar la función |
| [I] Embebido `reportes!inner(autor_id)` con filtro `reportes.autor_id=eq.<uuid>` en PostgREST | `reservar.listar_pendientes_por_autor` | ajustar la consulta |
| [I] Columnas de la fila `vlm` de `clasificaciones` (lote 08) y `guardrails` todos `false` | `persistencia.fila_clasificacion_vlm` | ajustar la función |
| [I] Modelo de la miniatura = modelo de `redaccion` del perfil (el perfil no declara etapa `miniatura`) | `derivadas.filas_derivadas` (llamada en `corridas`) | cambiar el `modelo_id` que se pasa |
| [I] Reparto de señales entre dos modelos de la misma etapa por token de la clave (`phash`, `embedding`, `trufor`; el resto al modelo sin señales) | `perfil._senales_por_modelo` | publicar la relación en el catálogo y leerla |
| [I] Etapas del pipeline sin modelo de IA reciben una declaración estructural `MOTOR_LOCAL` que nunca llega a la base | `perfil._productores_sin_modelo` | ajustar cuando PixelGuard deje de exigir productor |
| [I] Perfil por defecto de `evaluacion generar`: última corrida con `consumidor = 'simulador'` por `creado_en` | `evaluacion.perfil_ultima_corrida_simulada` | ajustar la consulta |
| [I] Pooler de Supavisor: host compartido, pertenencia por usuario `<rol>.<ref>` | `configuracion.host_permitido` | ajustar la función |

Hallazgos sobre el contrato con PixelGuard: `cargar_perfil` exige `familia`/`politica` por señal (no vienen en `umbrales_senales.v1`; se completan desde `senales_catalogo`) y un productor por cada etapa del pipeline con señales esperadas (el seed no declara modelo para `integridad`, `exif_gps`, `contexto`, `runt` ni `miniatura`). `perfil.preparar_perfil` resuelve ambas cosas solo con datos de la base. La base persiste `peso` con 4 decimales y recomputa `Σ round(puntaje·peso, 2)` con tolerancia 0,05; PixelGuard calcula la contribución con el peso sin redondear: desviación observada hasta 0,04 con el seed (prueba `test_precision_persistida_del_peso`).

## Pruebas

```bash
python -m uv run --frozen python -m pytest services/simulador -q -m "not integracion"   # sin red ni base
python -m uv run --frozen ruff check services/simulador
```

Unitarias: CLI (códigos 2, guardas de host y de `current_user`), `reservar` con `httpx.MockTransport` (sin eco de credenciales, `--dry-run` sin RPC, `--max-corridas`, una sesión por invocación), adaptador de perfil sobre la fila real del seed (lotes 22–24), mediciones deterministas y banda por escenario (perfil del seed y perfil de prueba de PixelGuard, 1..3 evidencias), `componer_corrida` → `resultado_antifraude.v1` y `score_card.v3` válidos, `corridas` con conexión falsa (solo funciones `*_simulado`, orden y aislamiento de fases, latido, dry-run, reintento con mensaje saneado, incompleta, derivadas con `service_role` solo en Storage y rutas por id), `evaluacion generar` coherente (0 incoherencias con `backoffice_contracts.incoherencias_evaluacion`).

Integración (`tests/test_integracion_arnes.py`, marcador `integracion`, la corre el orquestador):

```bash
PGPASSWORD=postgres bash infra/pg-harness/run.sh --keep
QTPILLO_TEST_PG_URL=postgresql://postgres:postgres@127.0.0.1:5432/qtpillo_harness \
python -m uv run --frozen python -m pytest services/simulador/tests/test_integracion_arnes.py -q -m integracion
```

Sin `QTPILLO_SIMULADOR_DB_URL`, la prueba fija una contraseña temporal a `qtpillo_simulador` en el arnés (loopback) y la anula al terminar. Comprueba `analisis` completado y `simulado`, reporte `en_revision` con `numero_expediente`, `verificar_cadena()` íntegra, `score_vigente_id` y `clasificacion_vigente_id` fijados, 17 señales, evaluación registrada e idempotente, ausencia de EXECUTE sobre `tomar_analisis` y la lista mínima de catálogos legibles.
