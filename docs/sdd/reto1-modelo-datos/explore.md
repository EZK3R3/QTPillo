# sdd/reto1-modelo-datos/explore — Exploración del modelo de datos (Reto 1 Quipux)

| campo | valor |
|---|---|
| change | `reto1-modelo-datos` |
| fase | explore (AGENT-SPEC-ANALYST) |
| fecha de lectura | 2026-09-03 |
| fuentes leídas completas | `D:\Desarrollo\Proyectos\QTPillo\LineamientosTecnicos.pdf` (4 pp.; Reto 1 pp. 1-2, rúbrica p. 4) · `D:\Desarrollo\Proyectos\QTPillo\RoadmapReto1.md` (§1-§12) |
| verificaciones externas | docs oficiales Supabase (6 consultas, hrefs en §1.3) · `sdd/reto1-modelo-datos/state` (#348) |
| master | este archivo es el detalle; snapshot ≤500 palabras en engram `sdd/reto1-modelo-datos/explore` |

## 1. Hechos verificados

### 1.1 Lineamientos del PDF = criterios de aceptación que el modelo debe evidenciar

| ID | Lineamiento (resumen literal) | Pág. | Qué debe poder evidenciar el modelo de datos |
|---|---|---|---|
| L01 | TLS 1.2+ en captura, backoffice y APIs | 1 | Fuera del modelo (infra); solo se documenta en HANDOVER |
| L02 | Roles y permisos mínimos: ciudadano, validador, administrador | 1 | Rol por perfil + matriz RLS rol × tabla × operación |
| L03 | Debido proceso: clasificación respeta CNT y proceso sancionatorio | 1 | Código + artículo CNT por clasificación; ningún estado sancionatorio sin decisión humana; histórico de decisiones |
| L04 | Consentimiento: aviso legal al momento de reportar | 1 | Versión + hash del aviso aceptado por reporte, con ts del servidor |
| L05 | Redacción: ocultar rostros y placas de no involucrados | 1 | Evidencia redactada como artefacto distinto del original + registro de qué se redactó |
| L06 | Retención: borrado automático de evidencias y datos personales al cumplir ciclo legal | 1 | Políticas por tipo de dato + job programado + rastro del borrado |
| L07 | Minimización: solo datos necesarios | 1 | EXIF saneado, snapshot RUNT mínimo, sin datos del propietario, sin imagen anotada almacenada |
| L08 | Inmutabilidad: original sin poder modificarlo + huella | 1 | Original write-once (bucket insert-only + trigger) + sha256 servidor + hash cliente |
| L09 | Cadena de custodia: registro inalterable de quién accedió o cambió algo y cuándo | 1 | Eventos append-only encadenados por hash, incluyendo ACCESOS a evidencias |
| L10 | Fecha y hora confiables, desde el servidor | 1 | `recibido_en` asignado por la BD (no escribible por cliente) + sello de tiempo externo |
| L11 | Autenticidad: puntaje que detecte manipuladas, IA, pantalla, repetidas | 2 | Señales por familia (splicing, ia_generada, recaptura, duplicado…) + score 0-100 |
| L12 | Umbral: baja confianza → descarte o revisión humana | 2 | Umbrales versionados en configuración; decisión de umbral registrada junto al score |
| L13 | Coherencia ubicación/hora creíbles | 2 | Contexto (geocoding, sol, clima, OSM) + señales gps/hora |
| L14 | Clasificación: tipo de infracción + artículo CNT mostrando en qué se basó | 2 | Catálogo Res. 3027 (código → artículo → SMLDV) + razonamiento y evidencia visual por clasificación |
| L15 | Explicabilidad: mostrar vehículo, placa, señales detectadas | 2 | Detecciones con bbox normalizado por evidencia |
| L16 | Versión del modelo por resultado | 2 | Registro de modelos + FK en cada resultado (señal, clasificación, embedding, redacción) |
| L17 | Baja fricción: reportar en pocos pasos | 2 | Sin campos obligatorios superfluos; auth anónima posible |
| L18 | Retroalimentación: confirmar recepción y estado | 2 | Estado del reporte legible por su autor (RLS) + Realtime |
| L19 | Tolerancia a fallos: reintentos | 2 | Cola durable + intentos/errores por análisis |
| L20 | Alta disponibilidad: no perder evidencias en picos | 2 | Write-first transaccional: evidencia + evento + encolado en UNA transacción |
| L21 | Audit log: cada decisión (IA y persona) con quién y por qué | 2 | Eventos con `actor_tipo` sistema/ia/humano + motivo; log global |
| L22 | Validación humana: la IA nunca sanciona sola | 2 | Estado `aprobado`/`rechazado` solo alcanzable vía `decisiones` de un validador |
| L23 | Seguridad del modelo frente a datos malintencionados | 2 | Resultado de guardrails por clasificación; muestras adversariales en el dataset |

- Criterios de aceptación (p. 2): proceso completo con evidencia real + métricas de precisión de clasificación, detección de fraude, tiempo de procesamiento e integridad de la cadena → el modelo debe permitir CALCULARLAS en SQL (ground truth, latencias por etapa, verificación de cadena).
- Entregables (p. 2): Repo + diagrama + modelos/endpoints + dataset + backoffice demo + documentación API/MCP + video-pitch.
- Rúbrica (p. 4): 30 % innovación · 30 % integración SSDD/Dei + viabilidad · 40 % calidad del piloto.
- Nota (p. 1): stack libre; "el cómo (incluido el flujo) lo diseña cada equipo".

### 1.2 Decisiones del roadmap que el modelo debe soportar

| § | Decisión / dato |
|---|---|
| 4.1(g) | Umbrales <40 descartar / 40-70 revisión / >70 aceptar; score card con contribución por señal; métricas P/R/F1 por categoría de fraude |
| 4.1 | Señales: exif/gps, coherencia (Open-Meteo, sol, Overpass), pHash + embeddings DINOv2/pgvector, recaptura FFT, ia_generada, splicing (secundaria), C2PA, hash cliente |
| 4.2 | Tap del ciudadano sobre el vehículo objetivo; OCR fast-alpr; placas `AAA123` (auto) / `AAA12A` (moto) |
| 4.3 | Códigos oficiales C.02, C.14, C.24 lit. e, B.03, C.03; SMLDV 2026 = 58.363,50 COP (Dec. 1469/2025, Dec. 0159/2026); valor por medios electrónicos Res. 3488/2025 (C24 = 633.200; descuentos 316.600 / 474.900) → "almacenar valor teórico en SMLDV Y valor de la resolución vigente"; pico y placa configurable por ciudad y semestre desde fuente oficial; mapeo determinístico código → artículo → SMLDV en tabla; JSON del VLM validado; imagen tratada como dato |
| 4.4 | SHA-256 al ingresar; WORM; hash-chain con trigger anti UPDATE/DELETE; OpenTimestamps (+ RFC 3161, `rfc3161-client` ≥1.0.3); firma Ed25519; `/verify/{expediente}` + QR |
| 4.5 | Supabase free: 500 MB BD / 1 GB storage / pausa 7 días; PGMQ; Langfuse; MCP tools `consultar_expediente`, `listar_reportes`, `aprobar`/`rechazar`, `verificar_integridad`, `estadisticas`; pg_cron retención; OpenAPI 3.1 + webhooks |
| 5 | Tablas clave propuestas: reportes, evidencias, scores_antifraude, clasificaciones, custodia, usuarios/roles, auditoria (punto de partida, no diseño) |
| 6 | Alcance: C.02 + C.14 primero; luego C.24-e y B.03; ciudades Medellín, Bogotá, Cali |
| 7 | Medio impacto (recortables): panel de métricas, heatmap, reincidencia por placa, notificaciones, model card |
| 9 | Dataset 5 categorías × 10-15; métricas: P/R/F1 fraude, accuracy código CNT, exactitud OCR, latencia p50/p95 por etapa, integridad 100 % |

### 1.3 Plataforma Supabase (verificado hoy en docs oficiales)

| ID | Hecho | Evidencia |
|---|---|---|
| S1 | Acceso a Storage = RLS sobre `storage.objects`; subir requiere solo INSERT; sobrescribir (upsert) requiere SELECT + UPDATE; borrar requiere DELETE. **El service key "bypasses RLS entirely"** | supabase.com/docs/guides/storage/security/access-control |
| S2 | Las tablas `storage.*` son solo-lectura por SQL; borrar objetos SOLO vía Storage API (por SQL quedan huérfanos y se facturan) | guides/storage/schema/design · guides/storage/management/delete-objects |
| S3 | Buckets declarables en `supabase/config.toml` `[storage.buckets.*]`; políticas de storage se capturan con `db pull --schema storage` | guides/local-development/database-migrations |
| S4 | pgmq disponible desde PG 15.6.1.143 (`create extension pgmq`); cada cola = `pgmq.q_<n>` + `pgmq.a_<n>` (archivo para auditoría); NO expuesta al Data API por defecto (solo clientes Postgres); si se expone exige RLS en `q_*` + grants en `pgmq_public`; `send(queue, msg, delay)` permite reintento diferido | guides/queues/quickstart · guides/queues/pgmq |
| S5 | `supabase_migrations.schema_migrations` registra lo aplicado; `db push` aplica pendientes en orden de timestamp; `migration list` compara local/remoto; `migration repair` corrige el historial; `db pull` genera `<ts>_remote_schema.sql` ante drift; cambios directos en remoto rompen `db push`; "una sola persona hace push a la vez"; `seed.sql` corre en `start`/`db reset`; `db push --include-seed` solo dev/staging; defaults `--local` vs `--linked` difieren por comando | guides/deployment/database-migrations · guides/local-development/cli-workflows |
| S6 | MCP oficial: `apply_migration` exige permiso PAT "Migrations (Read-write)" y `list_migrations` "Migrations (Read)" → opera sobre el mismo historial de migraciones que el CLI (Management API). Confirmación empírica pendiente en apply (`list_migrations`) | guides/platform/personal-access-tokens |
| S7 | Free plan: pausa por baja actividad en ventana de 7 días; "unas pocas requests a la BD al día" bastan para evitarla; aviso por email una semana antes; restaurable 90 días | guides/platform/free-project-pausing |
| S8 | Auth anónima: usuarios anónimos usan el rol `authenticated`; distinguibles por claim `is_anonymous`; las políticas deben tratarlo explícitamente (lint 0012) | guides/database/database-advisors 0012 |
| S9 | Catálogo de extensiones PG17 (Paso 0): pgmq 1.5.1, pg_cron 1.6.4, vector 0.8.0, postgis 3.3.7, pgsodium, supabase_vault, pgcrypto, pg_net, http, pgaudit, pgtap, pg_jsonschema, pg_partman, pgjwt, citext, pg_trgm, btree_gist, moddatetime, uuid-ossp | state #348 (orquestador) |

### 1.4 Entorno (Paso 0, 2026-09-03)

- Workspace vacío salvo las dos fuentes; sin git.
- Tooling: supabase CLI 2.84.2, node 20.19, pnpm 10.29, python 3.13, docker 29.2, git 2.49, gh 2.92, psql 17.9; `uv` NO instalado.
- GAP (apply): el MCP de Supabase de la sesión no ve el proyecto del reto (solo `Engram-Electus` PG17 y un proyecto PG15 productivo ajeno). Ninguno debe usarse.

## 2. Restricciones cuantitativas del free tier

Estimación por reporte (orden de magnitud):

| Recurso | Cálculo | Capacidad |
|---|---|---|
| BD (500 MB) | reporte 1 KB + 2-3 evidencias 0,5 KB + 11 señales 0,5 KB + 2 clasificaciones 2 KB + ~15 eventos de custodia 0,5 KB + embedding vector(768) 3 KB + contexto 2 KB + análisis/etapas 1 KB ≈ 20-25 KB | ≈ 15-20 k reportes (holgado) |
| Storage (1 GB) | original 2-4 MB + redactada 1 MB + anotada 1 MB + miniatura 0,05 MB ≈ 5 MB | ≈ 200 reportes (**vinculante**) |

Palancas: (a) captura en la PWA a ≤2 MP / ≤1,5 MB (el "original" es el archivo tal como lo sube el dispositivo; la huella cubre esos bytes); (b) NO almacenar imagen anotada: guardar `detecciones` JSON y dibujar overlays en el cliente (más explicable e interactivo, ahorra ~20 %); (c) la retención purga originales tras la decisión final; (d) el dataset de prueba (~75 imágenes ≈ 150 MB) cuenta contra el mismo GB.
Pausa a 7 días: un job `pg_cron` diario (retención + ping) genera actividad de BD; no es garantía formal → HANDOVER: abrir el dashboard semanalmente hasta la entrega.

## 3. Tensiones de diseño (2-3 enfoques con trade-off; la decisión se toma en propose/design)

### T1 Raíz del agregado
| Enfoque | A favor | En contra |
|---|---|---|
| A) `reportes` raíz única; `numero_expediente` asignado por trigger al entrar en revisión; duplicados vía `duplicado_de` (self-FK) + señal near-dup | Write-first trivial; una cadena por reporte; RLS directa; 1 reporte = 1 acto probatorio (consentimiento propio) | Varios ciudadanos → varios expedientes; consolidación manual por `duplicado_de` |
| B) `expedientes` 1:N `reportes` (caso = placa + lugar + ventana temporal) | Multi-evidencia por caso; reincidencia natural | El expediente solo puede crearse tras OCR/dedup (asíncrono) → doble máquina de estados; ¿cadena por expediente con reportes huérfanos?; RLS indirecta; caro en 28 días |
| C) A hoy + `expedientes` lazy (el validador consolida N reportes; tabla puente) | Evolución aditiva (FK nullable) sin romper A | Dos anclas para `/verify` |

Inclinación: A, con C como evolución aditiva.

### T2 Custodia vs auditoría
| Enfoque | A favor | En contra |
|---|---|---|
| A) Dos tablas: `custodia_eventos` (cadena por reporte, sin PII, verificable públicamente) + `auditoria_log` (global: admin/config/API/MCP/login, con IP/UA, retención distinta) | Exposición y retención diferenciadas; `/verify` recorre solo la cadena | Eventos que son ambos (decisión) se duplican por trigger |
| B) Una tabla `eventos` con `ambito` y cadena por reporte | Un trigger, una garantía | Mezcla PII con cadena pública: borrar por retención rompe la cadena o exige que el hash excluya campos borrables |
| C) A + vista `v_trazabilidad` unificada para el backoffice | Lo mejor de A con una sola pantalla | Una vista más |

Restricción decisiva (aplica a todos): la cadena debe SOBREVIVIR al borrado por retención → el payload canónico hasheado contiene solo ids, hashes, acción, actor_id y ts; la PII vive en tablas purgables. Canonicalizar con `jsonb` (orden de claves determinista; nunca `json`), ts como epoch en microsegundos, hash con pgcrypto `digest(..., 'sha256')`, `unique(reporte_id, secuencia)`, `REVOKE UPDATE/DELETE` + trigger que aborta. Inclinación: C.

### T3 `scores` separado de `analisis`
| Enfoque | A favor | En contra |
|---|---|---|
| A) `scores` 1:N por análisis (score, decisión de umbral, `configuracion_id` de pesos/umbrales, explicación) + `reportes.score_vigente_id`; `decisiones.score_id` fija "qué vio el validador" | Recalcular con pesos nuevos sin re-inferir; trazabilidad exacta de la decisión | Una tabla más |
| B) Columnas en `analisis`; recálculo = nuevo `analisis` tipo `recalculo` que reusa señales del padre | Menos tablas | Señales con FK al análisis original; semántica confusa |
| C) Sin `analisis`: `senales` + `scores` por reporte | Mínimo | Pierde estado/intentos/latencias (L19 y métrica de tiempo) |

Inclinación: A.

### T4 Pico y placa
| Enfoque | A favor | En contra |
|---|---|---|
| A) Tabla `evaluaciones_pico_placa` | Columnas tipadas | Segunda fuente de "código propuesto" que la decisión debe reconciliar |
| B) Fila en `clasificaciones` con `fuente = motor_reglas` y `detalle` JSONB (regla_id, dígito, día, franja, festivo) validado con pg_jsonschema | Una sola abstracción "clasificación candidata" (vlm / motor_reglas / humano); `decisiones.clasificacion_confirmada_id` | `detalle` polimórfico |
| C) Ambas | Máxima tipificación | Duplicación |

Inclinación: B.

### T5 Organización de esquemas
| Enfoque | A favor | En contra |
|---|---|---|
| A) Todo en `public` + RLS deny-by-default + funciones SECURITY DEFINER (`/verify`) | Cero configuración PostgREST/tipos; advisors de Supabase cubren todo | ~26 tablas planas |
| B) `app` / `cat` / `custodia` / `ml` / `ops`; exponer solo `app`,`cat` en `[api].schemas` | Tablas internas invisibles al Data API | Config extra, `.schema()` en clientes, tipos por esquema, más fricción en 28 días |
| C) `public` + `interno` (no expuesto) para lo que solo tocan worker/API (dataset, claves, clientes de integración) | Un límite claro con costo mínimo | Dos search_path en el worker |

Inclinación: A o C; decidir en design según qué tablas necesita el backoffice vía PostgREST.

### T6 Cola de trabajo
| Enfoque | A favor | En contra |
|---|---|---|
| A) pgmq (transporte) + `analisis` (estado). Encolar en la MISMA transacción del write-first → L20 sin broker; archivo `a_*` como rastro; reintento con `send(delay)`; worker por conexión Postgres directa (pooler) | Atomicidad escritura-encolado; cero infra; archivo auditable | DLQ manual (`read_ct` > N → archivar + `analisis.estado = fallido`) |
| B) Tabla `trabajos` + `FOR UPDATE SKIP LOCKED` | Control total, visible por RLS | Código propio de visibilidad/backoff |
| C) Broker externo (Redis/arq) | Ecosistema | Infra extra; pierde atomicidad con la escritura |

Inclinación: A.

### T7 Estrategia de repositorio
| Enfoque | A favor | En contra |
|---|---|---|
| A) Monorepo (pnpm workspace + uv workspaces): `apps/web` (PWA + backoffice por route groups) o `apps/pwa` + `apps/backoffice`; `services/api`, `services/worker`, `services/mcp`; `packages/contracts` (OpenAPI 3.1 + JSON Schema → tipos TS/Pydantic generados); `supabase/` (config.toml, migrations, seed.sql, tests pgTAP); `docs/`; `datasets/` (manifiestos + ground truth CSV; binarios fuera de git); `infra/`; `.claude/` | Un contexto para agentes de IA; cambios atómicos contrato ↔ implementación; un CI con filtros por ruta; el entregable "Repo" es uno | Imágenes Docker separadas (worker pesado) → un Dockerfile por servicio; datasets pesados → LFS o Storage |
| B) Multi-repo (web / backend / supabase / mcp) | Gana con equipos y cadencias independientes, SDK público, límites de seguridad de repo o repos de GBs | Ninguna condición aplica a 2 personas / 28 días; cuadruplica CI, kit de IA y HANDOVER; rompe la atomicidad contrato ↔ implementación |
| C) Monorepo + submódulo para datasets | Binarios fuera | Submódulos = fricción para agentes |

Sub-tensión: una app web vs dos. Una: un deploy, auth y cliente compartidos, separación por RLS + rutas. Dos: URLs y frameworks independientes (p. ej. Refine). Mover un route group a otra app en pnpm es barato → empezar con una. Inclinación: A.

### T8 Migraciones e historial local ↔ Supabase
| Enfoque | A favor | En contra |
|---|---|---|
| A) Convención CLI pura: `supabase/migrations/<YYYYMMDDHHMMSS>_<nombre>.sql` (`supabase migration new`), `db push` por una sola persona, `migration list` en CI, `db reset` local desde cero, `seed.sql` solo demo | Estándar, documentado (S5) | No cubre catálogos de producción ni el uso del MCP |
| B) A + reglas: (1) nunca editar una migración aplicada → solo migraciones correctivas; (2) catálogos normativos como MIGRACIONES DE DATOS idempotentes (`insert … on conflict do update`) porque `--include-seed` no es para prod; `seed.sql` solo usuarios/reportes demo; (3) buckets en `config.toml` + políticas de `storage.objects` en migración; (4) si se usa el MCP `apply_migration`, el mismo `<ts>_<nombre>.sql` se guarda ANTES en `supabase/migrations/` (espejo obligatorio) y se corre `migration list` después; (5) pgTAP (`supabase test db`) para RLS y triggers de inmutabilidad; (6) `gen types typescript` → `packages/contracts`; (7) prohibido el SQL Editor sobre el remoto | Reproducible de cero; prod recibe catálogos; MCP y CLI no divergen | Disciplina |
| C) Esquema declarativo (`supabase/schemas/` + `db diff`) | Legible | El diff automático no captura con fiabilidad políticas/triggers complejos (cadena, WORM) |

Inclinación: B.

### T9 WORM del original
| Enfoque | A favor | En contra |
|---|---|---|
| A) Subida directa desde la PWA con JWT del usuario; bucket `evidencias-originales` con política INSERT-only (carpeta = `auth.uid()`), sin UPDATE/DELETE para ningún rol de app; API/worker leen con rol propio (JWT de servicio con claim `rol = servicio` y política SELECT); `service_role` SOLO en el path de retención | WORM real de plataforma para todo el flujo de la app (S1) | El hash servidor se calcula tras la subida (evento "recibido" ≠ "verificado") |
| B) La API sube con `service_role` | Flujo simple | WORM solo por disciplina; la garantía real recae en hash-chain + OTS |
| C) Object Lock externo (B2/R2) | WORM legal-grade | Proveedor extra; fuera del ~$0 y de la simplicidad |

Inclinación: A (+ hash-chain/OTS como garantía criptográfica en cualquier caso).

### T10 Geo
| Enfoque | A favor | En contra |
|---|---|---|
| A) PostGIS `geography(Point,4326)` + polígonos por ciudad (geofence) + `ST_DWithin` para dedup | Geofence, heatmap, dedup espacial | Extensión grande (`spatial_ref_sys` ~7 MB), curva |
| B) `lat/lng numeric` + `earthdistance` o Haversine en función SQL | Mínimo | Sin geofence por polígono (usar bbox) |

Inclinación: A si heatmap/geofence entran; B si no. Decidir en design.

### T11 Tabla vs JSONB (tres casos)
- `detecciones`: JSONB en `evidencias` validado con pg_jsonschema (no se consulta por fila) vs tabla. Inclinación: JSONB.
- `analisis_etapas`: tabla (p50/p95 con `percentile_cont` directo; métrica exigida) vs JSONB. Inclinación: tabla.
- `consentimientos`: columnas en `reportes` (aviso_id, hash, ts) + evento de custodia vs tabla. Inclinación: columnas + `avisos_legales`.

## 4. Inventario de entidades: veredicto sobre la hipótesis del orquestador

| Contexto | Entidad hipotética | Veredicto | Nota |
|---|---|---|---|
| Identidad | `perfiles` | Confirmar | 1:1 `auth.users`; rol enum; `is_anonymous` vía JWT |
| Identidad | `avisos_legales` | Confirmar | Versiones del aviso Ley 1581/2012 |
| Identidad | `consentimientos` | Fusionar en `reportes` | Columnas aviso_id + hash + ts servidor |
| Catálogos | `infracciones` | Confirmar | Código Res. 3027, literal, categoría, SMLDV, artículo CNT, inmoviliza |
| Catálogos | `valores_comparendo` | Confirmar | Por (infracción, año): valor teórico, valor medios electrónicos, descuentos, fuente |
| Catálogos | `parametros_smldv` | Fusionar | `parametros_anuales` (1 fila/año: SMMLV, SMLDV, decreto) |
| Catálogos | `ciudades` · `reglas_pico_placa` · `festivos` | Confirmar | `festivos` → `dias_no_habiles` |
| Catálogos | `modelos_ia` | Confirmar | L16 |
| Catálogos | `configuracion` | Confirmar como `configuraciones` versionada | clave, versión, valor jsonb, vigente_desde |
| Núcleo | `reportes` | Confirmar como raíz | T1 |
| Núcleo | `evidencias` | Confirmar | tipo original / redactada / miniatura; **anotada eliminada** (overlays en cliente) |
| Núcleo | `sellos_tiempo` | Confirmar | Polimórfica (evidencia / expediente), asíncrona |
| IA | `analisis` · `analisis_etapas` · `senales_antifraude` · `scores` · `clasificaciones` | Confirmar | T3, T4 |
| IA | `detecciones` | JSONB en `evidencias` | T11 |
| IA | `vehiculos_reporte` | Confirmar | + `runt_snapshot` JSONB |
| IA | `consultas_runt` | Fusionar en `vehiculos_reporte` | RUNT es opcional (CAPTCHA) |
| IA | `contexto_reporte` | Confirmar 1:1 | Derivado, recomputable |
| IA | `evaluaciones_pico_placa` | Fusionar en `clasificaciones` | T4 |
| IA | `evidencia_embeddings` | Confirmar | `phash` vive en `evidencias`; HNSW cosine |
| Decisión | `decisiones` | Confirmar | 1:N; el código confirmado puede corregir a la IA |
| Custodia | `custodia_eventos` · `auditoria_log` · `claves_firma` | Confirmar | T2 |
| Custodia | `verificaciones_publicas` | Fusionar en `auditoria_log` | actor anon, acción verify |
| Operación | cola | pgmq, no tabla | T6 |
| Operación | `notificaciones` | Eliminar en v1 | Realtime sobre `reportes.estado` |
| Operación | `politicas_retencion` | Confirmar | tipo de dato, días, base legal, acción |
| Operación | `borrados_retencion` | Fusionar en `custodia_eventos` | acción `retencion_*` + hash conservado |
| Operación | `dataset_muestras` | Confirmar | Ground truth; `evaluaciones_metricas` → vistas (snapshot opcional) |
| Operación | `clientes_integracion` | Confirmar | api_key hash + scopes (MCP Innti) |
| Operación | `webhooks` · `webhook_entregas` | Diferir | Fuera de v1 |
| Nuevo | enum `estado_reporte` + `estado_cambiado_en` | Añadir | recibido → en_analisis → (descartado / en_revision) → aprobado / rechazado / devuelto / duplicado / purgado |
| Nuevo | función pública `verificar_expediente()` SECURITY DEFINER | Añadir | Solo hashes y sellos, sin PII |
| Nuevo | jobs pg_cron `retencion` y `ping` | Añadir | L06 + S7 |

Resultado: ~26 tablas núcleo (frente a ~37 de la hipótesis) + 1 cola pgmq + 2 buckets + vistas.

## 5. Mapa lineamiento → artefacto candidato (insumo de las capacidades de propose)

| Lineamientos | Artefactos |
|---|---|
| L02, L17 | `perfiles`, enum rol, políticas RLS (con trato explícito de `is_anonymous`) |
| L04 | `avisos_legales`, columnas de consentimiento en `reportes`, evento de custodia |
| L03, L14 | `infracciones`, `valores_comparendo`, `parametros_anuales`, `clasificaciones` |
| L14 (C.14) | `ciudades`, `reglas_pico_placa`, `dias_no_habiles`, clasificación `motor_reglas` |
| L12, L16 | `modelos_ia`, `configuraciones` |
| L08, L10, L20 | `reportes` (recibido_en de BD), `evidencias` (sha256 + hash cliente), bucket insert-only, trigger write-once, encolado transaccional |
| L10 | `sellos_tiempo` |
| L19, tiempo de procesamiento | `analisis`, `analisis_etapas`, cola pgmq |
| L11, L12, L13 | `senales_antifraude`, `scores`, `contexto_reporte`, `evidencia_embeddings` |
| L15, L23 | `detecciones` JSONB (pg_jsonschema), `clasificaciones.guardrails`, `dataset_muestras` adversariales |
| L21, L22 | `decisiones`, `custodia_eventos` (actor ia/humano) |
| L09 | `custodia_eventos` hash-chain (incluye `evidencia_accedida`), `claves_firma`, `verificar_expediente()` |
| L05, L06, L07 | evidencia redactada, `politicas_retencion`, job pg_cron (borra vía Storage API + pg_net + Vault), EXIF saneado |
| L18 | RLS de lectura del autor + Realtime |
| Integración 30 % | `clientes_integracion`, `auditoria_log` de llamadas MCP/API |
| Criterios de aceptación | `dataset_muestras` + vistas `v_metricas_*`, `v_latencias` |

## 6. Gaps, preguntas y defaults

| Sev. | Gap | Tratamiento |
|---|---|---|
| 🔴 (bloquea APPLY, no la planeación) | `project_ref` del proyecto Supabase del reto no visible desde el MCP de la sesión | `supabase link --project-ref <ref>` (CLI) o PAT con permiso Migrations; sin él no hay `db push` |
| 🟡 | Storage 1 GB es el límite vinculante (≈200 reportes a 5 MB) | Palancas §2; fijar tamaño de captura en design |
| 🟡 | Las lecturas vía PostgREST/RLS no dejan rastro en la cadena; solo accesos a archivos (URL firmada por API) y acciones del backoffice se registran | Aceptable para el piloto; documentar el límite en HANDOVER y model card |
| 🟡 | Plazos de retención y base legal (caducidad del comparendo, Ley 1581) no están en las fuentes | [DEFAULT: originales 90 días tras decisión final; expediente (redactada + cadena) 365 días; PII de perfil anonimizada 30 días tras el último reporte cerrado; todo en `politicas_retencion`; base legal a confirmar por el equipo] |
| 🟡 | WORM de plataforma solo si la subida usa JWT de usuario (T9-A) | Si la API sube con `service_role`, documentar que la garantía es criptográfica (hash + OTS) |
| 🟡 | Registro de `apply_migration` (MCP) en `schema_migrations` inferido por permisos (S6) | Confirmar con `list_migrations` en el primer apply |
| 🟢 | Ciudades | [DEFAULT: Medellín con reglas 2026-II sembradas; Bogotá/Cali solo estructura] (roadmap §6) |
| 🟢 | Auth del ciudadano | [DEFAULT: anónima de Supabase con upgrade opcional a email; RLS explícita para `is_anonymous`] (L17 + S8) |
| 🟢 | Fotos por reporte | [DEFAULT: 1..3; la primera es la principal] (roadmap §6 "una sola foto") |
| 🟢 | Identificadores | [DEFAULT: español snake_case sin tildes; enums nativos; `gen_random_uuid()` (uuidv7 no es nativo en PG17) + `creado_en` para orden] |
| 🟢 | Nombre del producto | [DEFAULT: "QTPillo" (nombre de la carpeta)] |

Preguntas bloqueantes reales: 0 para spec/design; 1 para apply (`project_ref`).

## 7. Supuestos no verificados

- Supabase Storage no ofrece Object Lock nativo (no aparece en docs; asumir NO).
- Transformaciones de imagen de Storage (miniaturas) podrían ser de plan Pro → miniatura generada por el worker.
- Realtime del free tier suficiente para "mis reportes".
- `bit_count` / operadores de Hamming sobre `bit(64)` para pHash (disponible en PG ≥14; confirmar en pgTAP).
