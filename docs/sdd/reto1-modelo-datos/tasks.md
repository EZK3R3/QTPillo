# sdd/reto1-modelo-datos/tasks — Plan ejecutable (QTPillo · modelo de datos)

| campo | valor |
|---|---|
| change | `reto1-modelo-datos` · fase `sdd-tasks` · 2026-09-03, revisado 2026-09-04 (46 inconsistencias resueltas) · AGENT-SPEC-ANALYST |
| lee | engram `sdd/reto1-modelo-datos/spec` + `design` (detalle: `docs/sdd/reto1-modelo-datos/spec.md`, `docs/arquitectura/modelo-datos.md`) |
| status | **bloqueado** (esperando aprobación humana) |
| strict_tdd propuesto | **true** — pgTAP test-first por lote; runner `supabase test db`. Si el usuario lo rechaza, las tareas `N.0` (RED) se ejecutan después de las migraciones del lote como tests de confirmación |

Agentes (track paralelo `.claude/agents/`): `QTPILLO-SUPABASE-EXPERT` (migraciones, RLS, storage, colas, jobs), `QTPILLO-QA-EXPERT` (pgTAP), `QTPILLO-AUDITOR` (advisors, minimización). Fallback si el harness no los expone como `subagent_type`: `general-purpose` con el cuerpo de `.claude/agents/<AGENTE>.md` inyectado en el prompt. Convenciones inyectables: skills `supabase-migrations-rls`, `hash-chain-custodia`, `pgtap-testing`, `contratos-openapi-jsonschema`.

Gates globales (G): G1 `supabase start` + `supabase db reset` sin error, aplicando **todas** las migraciones presentes en `supabase/migrations/` (hoy 20 + `seed.sql`, §9.2 del design) — el gate se evalúa comparando `supabase migration list` con el contenido de la carpeta, **nunca contra un número fijo**, porque la primera migración correctiva cambia el conteo (INC-32) · G2 `supabase test db` en verde · G3 `get_advisors` (security + performance) sin críticos · G4 `supabase migration list` local = remoto · G5 `supabase gen types typescript` sin error · G6 tamaño del esquema (`pg_database_size`) < 50 MB · G7 cada escenario MUST de la spec tiene una aserción `-- @spec <id>`.

## P0 — Prerrequisitos del entorno (pendientes del track de scaffolding)

| # | tarea | responsable | artefactos | cubre |
|---|---|---|---|---|
| 0.1 | Verificar que el otro track dejó `git init`, `.gitignore`, `supabase/config.toml` (con `[storage.buckets.*]` de §6 del design), `supabase/migrations/`, `supabase/tests/`, `supabase/seed.sql` vacíos; si falta algo, crearlo sin tocar sus archivos ya existentes | QTPILLO-SUPABASE-EXPERT | `supabase/config.toml` | C17-E1 |
| 0.2 | Instalar `uv` (`pipx install uv` o instalador oficial) y comprobar `docker info`, `supabase --version` (2.84.2) | general-purpose | — | C17-E1 |
| 0.3 | `supabase start` limpio y `supabase db reset` con cero migraciones (sanidad del entorno) → **gate G1 inicial** | QTPILLO-SUPABASE-EXPERT | — | C17-E1 |
| 0.4 | [DECISIÓN PENDIENTE] Obtener `project_ref` del proyecto Supabase del reto (o PAT con permiso Migrations) — necesario solo desde P5 | usuario | — | C17-E2 |

## P1 — Núcleo del esquema (lotes 01-05)

| # | tarea | responsable | artefactos (nombres exactos del design §9) | cubre |
|---|---|---|---|---|
| 1.0 | RED: escribir `supabase/tests/01_estructura.sql`, `02_catalogos.sql`, `03_reportes_write_first.sql`, `04_evidencias_write_once.sql`, `05_maquina_estados.sql`, `06_custodia_cadena.sql`, `08_decisiones.sql` con el esqueleto y las aserciones de §10.2 (fallan por objetos inexistentes). Aserciones que fija la revisión 2026-09-04: `01` incluye `col_type_is('evidencias','purga_request_id','bigint')` (INC-03) y es el archivo dueño del gate de estructura C17-E1 (INC-43); `03` incluye el caso negativo de **C06-E4** — `ruta_storage` cuyo segundo segmento ≠ `p_reporte_id`, o primer segmento de otro uid, → `throws_ok`, y `p_reporte_id` repetido → `throws_ok` por la PK (D11/INC-02); `05` verifica el formato **`QTP-YYYY-NNNNNN`** (D13); `06` lleva el par de casos de INC-05: `lives_ok` con payload que contiene `hash_motivo` y `throws_ok` con payload que contiene `motivo` | QTPILLO-QA-EXPERT | tests 01-06, 08 | todos los C01-C12, **C06-E4**, C14-E2, C17-E1 |
| 1.1 | `20260904000100_extensiones.sql` + `20260904000200_roles_y_helpers.sql` (rol `qtpillo_worker`, `numero_expediente_seq`, `set_actualizado_en`, `abortar_mutacion`, `app_rol`, `app_es_validador`, `app_es_anonimo`, `vault_secreto`) | QTPILLO-SUPABASE-EXPERT | lote 01 | C01-E3, C17-E1 |
| 1.2 | `20260904000300_enums.sql` (24 enums, bloques `do $$` idempotentes). `etapa_analisis` se declara en el **orden de ejecución de §4.3** (`… runt → motor_reglas → clasificacion_vlm → embeddings → miniatura → score`), no en el de la v1 (INC-18); nota normativa: nunca ordenar por el enum, siempre por `analisis_etapas.orden` | QTPILLO-SUPABASE-EXPERT | lote 02 | C17-E3, C08-E1 |
| 1.3 | `20260904000400_catalogos.sql` (11 tablas de catálogo + triggers + `config_vigente`). Nombres desambiguados por INC-07: **`infracciones.cuantia_smldv`** (número de salarios diarios) y **`parametros_anuales.valor_smldv`** (pesos por día); `valores_comparendo.valor_teorico` las cruza y no puede reusar el nombre `smldv` para las dos | QTPILLO-SUPABASE-EXPERT | lote 02 | C02-E3, C03-E1, C03-E2, C05-E1..E3 |
| 1.4 | `20260904000500_identidad.sql` (`perfiles`, `trg_auth_users_perfil`, `trg_perfiles_rol`) | QTPILLO-SUPABASE-EXPERT | lote 03 | C01-E1, C01-E2 |
| 1.5 | `20260904000600_reportes_evidencias.sql` (`reportes`, `evidencias`, `sellos_tiempo`, triggers `reportes_antes_insert` — **trigger único**: la geofence PostGIS vive dentro de él y **no** se crea un `reportes_asignar_ciudad` separado (INC-16) —, `reportes_transicion_estado` + `asignar_numero_expediente`, `evidencias_write_once`, `sellos_validar_objetivo`, CHECK jsonschema `exif_saneado`/`detecciones`). Correcciones de la revisión: `reportes.id` **lo aporta el cliente** — lo inserta `crear_reporte(p_reporte_id, …)` del lote 09 y el CHECK de `evidencias.ruta_storage` exige el patrón `<uid>/<reporte_id>/<evidencia_id>.<ext>` (D11/INC-02); `asignar_numero_expediente` compone el prefijo **`QTP-`** → `QTP-YYYY-NNNNNN` (D13); `evidencias` gana **`purga_request_id bigint null`**, escrita solo por `ejecutar_retencion`/`reconciliar_retencion` y fuera de las columnas actualizables por `W` (INC-03); `decision_final_en` la fija `reportes_transicion_estado` al entrar en `descartado` (INC-14) | QTPILLO-SUPABASE-EXPERT | lote 03 | C02-E1, C04-E1, C06-E2, C06-E3, **C06-E4**, C07-E2, C13-E1, C14-E2 |
| 1.6 | `20260904000700_analisis.sql` (8 tablas de IA, FKs diferidas de `reportes`, HNSW, triggers de estado/coherencia/dimensión, CHECK jsonschema `vlm_salida.v1`, `motor_reglas.v1`, `score_card.v1`, `runt_snapshot.v1`, `buscar_near_duplicates`). CHECK de `senales_antifraude.clave` = **`^[a-z][a-z0-9_]{2,39}$`** (INC-04): el patrón anterior rechazaba `c2pa_valida`, cuyo peso 0,05 sí está en el seed, y dejaba el score 5 puntos bajo en silencio; su aserción va en **`05_maquina_estados.sql`** (`lives_ok` con `clave='c2pa_valida'`, `throws_ok` con `clave='C2PA'`), que es el test que valida el lote 04. Más `CHECK (placa_confianza between 0 and 1)` en `vehiculos_reporte` (INC-19) | QTPILLO-SUPABASE-EXPERT | lote 04 | C08-E1, C09-E1..E3, C10-E1..E3 |
| 1.7 | `20260904000800_custodia_auditoria.sql` (`claves_firma`, `custodia_eventos`, `auditoria_log`, `custodia_payload_valido`, `custodia_hash_canonico`, `custodia_encadenar`, `custodia_inmutable`, `firmar_evento`, `verificar_cadena`, emisores AFTER, `v_trazabilidad`) — algoritmo canónico EXACTO de §5.1. `custodia_payload_valido()` compara las claves prohibidas por **igualdad exacta** (`key = any(lista)`), **nunca por subcadena** (`like '%motivo%'`): con subcadena, el `hash_motivo` que emite toda decisión humana haría fallar C11-E1, C11-E3 y C12-E2 juntas (INC-05) | QTPILLO-SUPABASE-EXPERT | lote 05 | C07-E1, C12-E1, C12-E2 |
| 1.8 | `20260904000900_decisiones.sql` (`decisiones`, `decisiones_aplicar` — fija `decision_final_en` al entrar en `aprobado`, `rechazado` **y `duplicado`**, INC-14, porque es el ancla de la retención y sin ella los duplicados no se purgan nunca) + `20260904000950_operacion.sql` (`dataset_muestras`, `clientes_integracion`, `autenticar_cliente_integracion`, vistas `v_metricas_*`, `v_latencias_etapas`, `v_integridad_cadena`, `v_mis_reportes`). Contratos fijados por la revisión: **`v_mis_reportes` = 10 columnas, `security_invoker`, SIN `score`** (D12/INC-06); **`v_metricas_fraude` excluye `adversarial`** de la matriz de confusión y esas muestras se miden aparte como guardrails de L23 (INC-31); identificadores SQL de las vistas de métricas exactamente los de INC-24 (`vp`, `fp`, `fn`, `vn`, `precision`, `recall`, `f1`, `muestras`, `aciertos`, `accuracy`, `exactitud`, `p50_ms`, `p95_ms`, `pct_integros`) | QTPILLO-SUPABASE-EXPERT | lote 05 | C11-E1..E3, C14-E1, C15-E1, C16-E1, C16-E2 |
| 1.9 | Gate P1: `supabase db reset` (G1) + tests 01, 02, 04, 05, 06, 08 en verde (03 valida los lotes 03, 08 y 09 — necesita la cola y `crear_reporte`; se deja `skip` documentado hasta 3.6) | QTPILLO-SUPABASE-EXPERT | — | G1, G2 parcial |

## P2 — Verificación pgTAP del núcleo (∥ con P3)

| # | tarea | responsable | artefactos | cubre |
|---|---|---|---|---|
| 2.1 | Completar aserciones de 01-06 y 08 hasta cubrir cada escenario MUST con `-- @spec <id>`; incluir el test de manipulación (disable trigger como owner → `integra=false`), el de payload con PII/decimal y el par de INC-05 (`hash_motivo` pasa, `motivo` falla). En `05_maquina_estados.sql`, el UPDATE directo de `estado` por V **y por A** debe dar `throws_ok` (INC-15: se eliminó la política que se lo permitía a A) | QTPILLO-QA-EXPERT | tests 01-06, 08 | C06-E2, C06-E4, C11-E2, C12-E1, C12-E2, C14-E2, C17-E1 |
| 2.2 | `13_metricas_vistas.sql` con datos sintéticos (dataset + corridas), escrito contra los identificadores SQL exactos de INC-24 y comprobados con `has_column` antes de cualquier aserción de valor. Comprueba INC-31: una muestra `adversarial` **no** entra en la matriz de confusión de `v_metricas_fraude` (los recuentos `vp+fp+fn+vn` no la cuentan) y sí aparece en el recuento de guardrails de L23 | QTPILLO-QA-EXPERT | test 13 | C08-E1, C16-E1, C16-E2 |
| 2.3 | Gate P2: `supabase test db` en verde para 01-06, 08, 13 (G2) | QTPILLO-QA-EXPERT | — | G2, G7 |

## P3 — RLS, storage, colas, jobs, funciones públicas (lotes 06-09)

| # | tarea | responsable | artefactos | cubre |
|---|---|---|---|---|
| 3.0 | RED: `07_rls_roles.sql`, `09_storage_politicas.sql`, `10_colas_jobs.sql`, `11_verificar_expediente.sql`. `09` es el archivo dueño de C06-E1/E2 (INC-43) y lleva el caso negativo de **C06-E4**: subir a `<uid>/<rid_A>/…` y llamar después a `crear_reporte(p_reporte_id := <rid_B>)` con esa ruta → `throws_ok`; es la mitad del contrato que la política de Storage no puede comprobar sola, porque al subir el objeto la fila del reporte aún no existe. `07` verifica además que C obtiene 0 filas en `scores` y en `senales_antifraude` (D12) y `11` que `verificar_expediente` usa el prefijo `QTP-` (D13) | QTPILLO-QA-EXPERT | tests 07, 09-11 | C01, C06-E1, C06-E2, **C06-E4**, C12-E3, C13, C14-E1, C15 |
| 3.1 | `20260904001000_rls.sql` + `20260904001100_grants.sql`. Alcance preciso (INC-42): **`enable row level security` en las 29 tablas** pero **`force row level security` solo en `custodia_eventos`, `decisiones` y `evidencias`** — forzarla en las 29 rompería las funciones SECURITY DEFINER que escriben como owner (emisores de custodia, retención). Políticas `<tabla>_<op>_<rol>` de §3/§7 con `(select app_rol())` e `is_anonymous` explícito, con estas correcciones: **no existe** política de UPDATE directo de A sobre `reportes.estado` — la vía es `decisiones` (INC-15, coherente con C11-E2); la política INSERT de `analisis` se redacta como «`crear_reporte()` (v1, INVOKER bajo la política del ciudadano) y `decisiones_aplicar()` (v N+1, DEFINER); ningún rol inserta directamente» — `encolar_analisis` es el AFTER INSERT que encola, no el que inserta (INC-17); el INSERT de `decisiones` exige `validador_id = auth.uid()` **también para A** (INC-21); C **pierde el SELECT directo sobre `scores` y `senales_antifraude`**, cuya única superficie de lectura pasa a ser `v_mis_reportes` sin `score` (D12); `avisos_legales` concede `S` también a `W` (INC-12); `politicas_retencion` queda con `U` pleno para A y solo `configuraciones` con `U c` (INC-13); vistas de métricas con `security_invoker` + `grant select` a V, A y **W** (INC-41) | QTPILLO-SUPABASE-EXPERT | lote 06 | C01-E1..E3, C09-E3, C11-E2, C14-E1, C15-E1, C15-E2 |
| 3.2 | `20260904001200_storage.sql` (3 buckets con límites/MIME; políticas `originales_insert_propia_carpeta`, `derivadas_select_autor`, `derivadas_select_validador`; ninguna SELECT/UPDATE/DELETE en originales) + espejo en `config.toml` | QTPILLO-SUPABASE-EXPERT | lote 07 | C06-E1 (WORM), C13-E1 |
| 3.3 | `20260904001300_colas.sql` (`pgmq.create` analisis/sellos/retencion; `encolar_analisis`, `reintentar_analisis`, `cancelar_analisis`) | QTPILLO-SUPABASE-EXPERT | lote 08 | C08-E2, C08-E3 |
| 3.4 | `20260904001400_jobs.sql` (`ejecutar_retencion(p_simular)` — escribe `evidencias.purga_request_id` con el `request_id` de `net.http_delete` que `reconciliar_retencion` luego lee (INC-03) —, `reconciliar_retencion`, `encolar_sellos_pendientes`, `ping_actividad`; 4 `cron.schedule` idempotentes). Al purgar el expediente, **`decisiones.motivo` se anonimiza** (se anula dejando solo el `hash_motivo` que ya guarda la cadena): es texto libre de hasta 2000 caracteres que puede contener datos de terceros y hoy sobreviviría indefinidamente contra L07 (INC-22). La política `auditoria_ip_ua` se ejecuta como **dos reglas** (anonimizar a 90 días, borrar filas a 365), una por fila de `politicas_retencion` (INC-20) | QTPILLO-SUPABASE-EXPERT | lote 08 | C13-E1, C13-E2, C13-E3, C07-E2 |
| 3.5 | `20260904001500_funciones_publicas.sql`: **`crear_reporte(p_reporte_id uuid, …)` con el id del reporte como primer parámetro** — inserta `reportes` con ese uuid v4 generado por el cliente y **valida que cada `ruta_storage` empiece por `auth.uid()/p_reporte_id/`**, abortando la transacción entera si no (D11/INC-02); sin ese id la cola offline de la PWA no puede encolar reportes sin red y el CHECK de `ruta_storage` documentaba algo que nunca se cumplía. `registrar_acceso_evidencia`; `verificar_expediente` con la salida EXACTA de §5.6, declarada **`VOLATILE`** y no `STABLE` (INC-01): PostgreSQL prohíbe el INSERT en `auditoria_log('verify.publico')` dentro de una función no volátil, así que como `STABLE` la función no puede existir y C12-E3 falla siempre. Grants a anon/authenticated; `comment on function` con el contrato | QTPILLO-SUPABASE-EXPERT | lote 09 | C02-E1, C02-E2, C06-E1, C06-E3, **C06-E4**, C12-E3 |
| 3.6 | Gate P3: `db reset` + tests 03, 07, 09, 10, 11 en verde; `supabase/seed.sql` demo (3 usuarios, 1 reporte) aplicado en `db reset` | QTPILLO-SUPABASE-EXPERT + QTPILLO-QA-EXPERT | — | G1, G2 |

## P4 — Seeds normativos (lotes 10-13)

| # | tarea | responsable | artefactos | cubre |
|---|---|---|---|---|
| 4.0 | RED: `12_seeds_normativos.sql` (valores de §8: `parametros_anuales(2026).valor_smldv` = 58 363,50; 633 200/316 600/474 900; 466 908; 18 festivos; 10 reglas `verificado=false`; pesos = 1,00 incluidos los 0,05 de `c2pa_valida`; **6 políticas de retención** — `auditoria_ip_ua_anonimizar` (90 d) y `auditoria_ip_ua_borrar` (365 d) existen las dos, INC-20; idempotencia) | QTPILLO-QA-EXPERT | test 12 | C03-E1, C03-E3, C04-E2, C04-E3, C13-E1 |
| 4.1 | `20260904002000_datos_parametros_2026.sql` (`parametros_anuales` 2026 con la columna renombrada **`valor_smldv`** (INC-07), aviso legal v1 redactado por el equipo, **6 políticas de retención** [DEFAULT 90/365/30] tras partir `auditoria_ip_ua` en `_anonimizar` (`accion='anonimizar', dias=90`) y `_borrar` (`accion='borrar_filas', dias=365`): una sola fila no puede expresar las dos reglas y una mitad de L06 se quedaría sin ejecutar (INC-20)) | QTPILLO-SUPABASE-EXPERT | lote 10 | C03-E1, C13 |
| 4.2 | `20260904002100_datos_infracciones.sql` (C.02, C.03, C.14, C.24, B.03 + literales + valores 2026, poblando **`infracciones.cuantia_smldv`** en número de salarios diarios, INC-07); cotejar textos de literales contra Res. 3027 oficial y marcar `verificado=true` solo lo cotejado | QTPILLO-SUPABASE-EXPERT | lote 11 | C03-E1, C03-E2 |
| 4.3 | `20260904002200_datos_ciudades_pico_placa.sql` (3 ciudades, bbox Medellín, 10 reglas 2026-II con `verificado=false` y `fuente_normativa='PENDIENTE…'`, 18 festivos) | QTPILLO-SUPABASE-EXPERT | lote 12 | C04-E1..E3 |
| 4.4 | `20260904002300_datos_modelos_configuraciones.sql` (9 `modelos_ia` con versiones fijadas, 4 `configuraciones` v1) | QTPILLO-SUPABASE-EXPERT | lote 13 | C05-E1..E3, C09-E1 |
| 4.5 | Gate P4: `db reset` + `supabase test db` completo en verde (G2) + G6 (`select pg_database_size(current_database())` < 50 MB) | QTPILLO-QA-EXPERT | — | G2, G6 |

## P5 — Aplicar al remoto y espejo

| # | tarea | responsable | artefactos | cubre |
|---|---|---|---|---|
| 5.1 | `supabase link --project-ref <ref>` (de 0.4); `supabase db push` (una sola persona); `supabase migration list` → G4 | QTPILLO-SUPABASE-EXPERT | historial `supabase_migrations.schema_migrations` | C17-E2 |
| 5.2 | Operativo fuera de migraciones: `alter role qtpillo_worker password '<secreto>'`; Vault `service_role_key`, `supabase_url`; generar pareja Ed25519 e insertar `claves_firma` (pública) con `auditoria_log`; probar conexión del worker por pooler (o fallback `set role`) | QTPILLO-SUPABASE-EXPERT | Vault, `claves_firma` | C12-E1 (firma), 🟡 pooler |
| 5.3 | Verificar en remoto: `cron.job` (4 jobs), `pgmq.list_queues()`, buckets con límites, `ejecutar_retencion(p_simular:=false)` sobre un objeto de prueba → borrado real vía `pg_net` (fallback: cola `retencion` + worker) | QTPILLO-SUPABASE-EXPERT | — | C13-E1, 🟡 pg_net |
| 5.4 | `supabase gen types typescript --linked > packages/contracts/src/supabase.types.ts` (G5); exportar esquemas JSON de §11.2 a `packages/contracts/schemas/` | QTPILLO-SUPABASE-EXPERT | tipos + esquemas | C17-E2 |
| 5.5 | Si se usa el MCP `apply_migration`: espejo previo del `<ts>_<nombre>.sql` en `supabase/migrations/` y `list_migrations` después (S6) | QTPILLO-SUPABASE-EXPERT | — | C17-E3 |

## P6 — Auditoría

| # | tarea | responsable | artefactos | cubre |
|---|---|---|---|---|
| 6.1 | `get_advisors(security)` y `get_advisors(performance)` sobre el remoto: cero críticos; corregir con migraciones correctivas (nunca editando aplicadas) → G3 | QTPILLO-AUDITOR | informe en `docs/sdd/reto1-modelo-datos/auditoria.md` | G3 |
| 6.2 | Revisión RLS: recorrer la matriz §7 rol × tabla × operación contra `pg_policies`; confirmar `force row level security` en `custodia_eventos`, `decisiones`, `evidencias`; confirmar que `service_role` no aparece en flujos de cliente | QTPILLO-AUDITOR | idem | C01, C11-E2, §11.3 |
| 6.3 | Minimización (L07): comprobar que ninguna columna/JSONB admite PII fuera de la lista (EXIF, RUNT, custodia); comprobar la salida de `verificar_expediente` | QTPILLO-AUDITOR | idem | C12-E3, C13-E3 |
| 6.4 | Actualizar `docs/HANDOVER.md` (sección BD: flujo de migraciones, pausa 7 días, límites del rastro de lecturas, retención DEFAULT) — solo si el otro track ya lo creó; si no, dejar `docs/arquitectura/handover-bd.md` | QTPILLO-AUDITOR | doc | L01, 🟡 |

## Dependencias y paralelismo

`P0 → P1 → (P2 ∥ P3 → P4) → P5 → P6 → sdd-verify`. P2 y P3 tocan archivos distintos (`tests/` vs `migrations/`). P5 requiere 0.4.

## Gaps del plan

| sev. | gap | decisión |
|---|---|---|
| 🔴 | `project_ref` (0.4) | [DECISIÓN PENDIENTE] — bloquea P5, no P1-P4 |
| 🟡 | rotación pico y placa 2026-II / literales | resuelto: `verificado=false` + tarea 4.2/4.3 de cotejo |
| 🟡 | retención sin base legal | [DEFAULT: 90/365/30 días, editable por A] |
| 🟡 | pooler con `qtpillo_worker` / `pg_net` local | resuelto: fallbacks contractuales (5.2, 5.3) |

## Revisión 2026-09-04 — qué cambió en este plan

Las 46 inconsistencias de §13 del design quedaron resueltas y `spec.md` se re-ejecutó (48 escenarios, uno nuevo: **C06-E4**). Este plan se realineó sin tocar la ruta P0-P6, la numeración ni los responsables.

| tarea | qué cambió | ref |
|---|---|---|
| G1 (gates) | el gate deja de citar un número de migraciones; compara `supabase migration list` con `supabase/migrations/` (hoy 20 + `seed.sql`) | INC-32 |
| 1.0, 2.1, 3.0 | cobertura de **C06-E4** en `03_reportes_write_first.sql` y `09_storage_politicas.sql`; `01_estructura.sql` pasa a ser dueño de C17-E1; `06_custodia_cadena.sql` gana el par `hash_motivo`/`motivo`; `05_maquina_estados.sql` verifica `QTP-YYYY-NNNNNN` | D11, D13, INC-05, INC-43 |
| 1.2 | `etapa_analisis` en orden de ejecución | INC-18 |
| 1.3, 4.1, 4.2 | `infracciones.cuantia_smldv` / `parametros_anuales.valor_smldv` | INC-07 |
| 1.5 | `p_reporte_id` del cliente, prefijo `QTP-`, `purga_request_id`, sin trigger `reportes_asignar_ciudad` | D11, D13, INC-03, INC-16 |
| 1.6 | CHECK de `senales_antifraude.clave` ampliado a `^[a-z][a-z0-9_]{2,39}$` | INC-04 |
| 1.7 | claves prohibidas del payload por igualdad exacta, nunca subcadena | INC-05 |
| 1.8 | `decision_final_en` también en `duplicado`; `v_mis_reportes` 10 columnas sin `score`; `v_metricas_fraude` excluye `adversarial` | INC-14, D12, INC-31 |
| 3.1 | `enable` RLS en 29 tablas y `force` solo en 3; sin UPDATE directo de A sobre `reportes.estado`; política INSERT de `analisis` reescrita; `validador_id = auth.uid()` también para A; C pierde el SELECT sobre `scores` y `senales_antifraude` | INC-42, INC-15, INC-17, INC-21, D12 |
| 3.4 | `decisiones.motivo` se anonimiza al purgar; `auditoria_ip_ua` en dos reglas | INC-22, INC-20 |
| 3.5 | `crear_reporte(p_reporte_id uuid, …)` valida `auth.uid()/p_reporte_id/`; `verificar_expediente()` **VOLATILE** | D11, INC-01 |
| 4.0, 4.1 | el seed pasa a **6** políticas de retención | INC-20 |

**Plan listo. ¿Apruebas para implementar?**
`status: bloqueado`
