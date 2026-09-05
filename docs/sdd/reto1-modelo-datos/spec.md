# sdd/reto1-modelo-datos/spec — Escenarios verificables del modelo de datos (QTPillo)

| campo | valor |
|---|---|
| change | `reto1-modelo-datos` · fase `sdd-spec` · 2026-09-03, revisado 2026-09-04 · AGENT-SPEC-ANALYST |
| lee | engram `sdd/reto1-modelo-datos/proposal` (C01-C17) · `explore.md` (L01-L23, S1-S9, T1-T11) |
| artefactos | los nombres exactos (tablas, triggers, funciones, políticas, tests) están en `docs/arquitectura/modelo-datos.md` (design) |
| verificación | cada escenario es ejecutable con pgTAP (`supabase start` + `supabase db reset` + `supabase test db`) o SQL; columna "test" = archivo de `supabase/tests/` que lo evidencia. `sdd-verify` exige estas evidencias |

Palabras clave RFC 2119: MUST / MUST NOT / SHOULD / MAY. Notación de roles: C ciudadano, V validador, A administrador, W `qtpillo_worker`, anon.

## 1. Escenarios por capacidad

### C01 — Perfiles y roles (L02, L17)
| id | escenario | artefacto | test |
|---|---|---|---|
| C01-E1 (feliz) | **Given** un usuario nuevo en `auth.users` (anónimo o con email) **When** se inserta **Then** MUST existir `perfiles(id, rol='ciudadano')` creada por trigger, y el usuario MUST poder leer solo su fila | `trg_auth_users_perfil`, política `perfiles_select_propio` | 07 |
| C01-E2 (error) | **Given** un ciudadano autenticado **When** ejecuta `update perfiles set rol='administrador' where id=auth.uid()` **Then** MUST fallar (`trg_perfiles_rol`) y el rol MUST seguir `ciudadano` | `trg_perfiles_rol`, política `perfiles_update_propio` (solo alias) | 07 |
| C01-E3 (borde) | **Given** un JWT con `is_anonymous=true` **When** consulta `configuraciones` o inserta en `auditoria_log` **Then** MUST recibir 0 filas / error; **When** consulta sus propios `reportes` **Then** MUST verlos | `app_es_anonimo()`, políticas con `not app_es_anonimo()` | 07 |

### C02 — Aviso legal y consentimiento (L04)
| id | escenario | artefacto | test |
|---|---|---|---|
| C02-E1 | **Given** un aviso vigente con `sha256` H y un uuid v4 R generado por el cliente **When** C llama `crear_reporte(p_reporte_id := R, … p_consentimiento_hash := H)` **Then** el reporte MUST existir con `id = R` y MUST guardar `aviso_legal_id`, `consentimiento_hash=H` y `consentimiento_en` = hora del servidor, y el evento `reporte_creado` MUST incluir ambos ids | `crear_reporte(p_reporte_id, …)`, `reportes_antes_insert`, `custodia_eventos` | 03 |
| C02-E2 | **Given** un hash distinto del aviso vigente **When** `crear_reporte(p_reporte_id := R, …)` **Then** MUST abortar sin escribir nada (ni reporte, ni evidencias, ni mensaje pgmq); los objetos que el cliente ya subió a `<uid>/R/` MUST NOT dejar fila alguna en `evidencias` | `reportes_antes_insert` | 03 |
| C02-E3 | **Given** dos avisos con `vigente_hasta is null` **When** se intenta insertar el segundo **Then** MUST fallar por `avisos_legales_vigente_uq` | índice único parcial | 02 |

### C03 — Infracciones, valores y parámetros (L03, L14)
| id | escenario | artefacto | test |
|---|---|---|---|
| C03-E1 | **Given** los seeds 2026 **When** se consulta `parametros_anuales(2026)` **Then** `smldv` MUST ser 58 363,50 y `valores_comparendo(C.24, 2026)` MUST tener teórico 875 452,50, medios electrónicos 633 200, descuentos 316 600 / 474 900 | migraciones de datos 10-11 | 12 |
| C03-E2 | **Given** una clasificación con `codigo_infraccion='C.02'` y `literal='z'` **When** se inserta **Then** MUST fallar por la FK compuesta a `infraccion_literales` | FK `(codigo_infraccion, literal)` | 02 |
| C03-E3 | **Given** las 4 migraciones de datos ya aplicadas **When** se vuelven a ejecutar **Then** MUST NOT duplicar filas ni cambiar valores (idempotencia `on conflict do update`) | lotes 10-13 | 12 |

### C04 — Ciudades, pico y placa, días no hábiles (L14 C.14)
| id | escenario | artefacto | test |
|---|---|---|---|
| C04-E1 | **Given** Medellín activa con `limite` **When** se crea un reporte con GPS dentro del polígono **Then** `ciudad_id` MUST ser `05001` por trigger; fuera de todo polígono MUST quedar null | `reportes_antes_insert` (geofence PostGIS `ST_Contains` embebido; **no** existe un trigger `reportes_asignar_ciudad` separado — INC-16) | 03 |
| C04-E2 | **Given** reglas Medellín 2026-II **When** se consultan **Then** MUST existir 10 filas (5 carro/ultimo, 5 moto/primero, L-V 05:00-20:00) con `verificado=false` y `fuente_normativa` que empieza por `PENDIENTE` | migración 12 | 12 |
| C04-E3 | **Given** `dias_no_habiles` 2026 **When** se cuentan las filas nacionales **Then** MUST ser 18 y MUST incluir 2026-04-02, 2026-04-03 y 2026-12-08; una fecha nacional repetida MUST fallar (`UNIQUE NULLS NOT DISTINCT`) | migración 12 | 12 |

### C05 — Modelos y configuraciones versionadas (L12, L16)
| id | escenario | artefacto | test |
|---|---|---|---|
| C05-E1 | **Given** `configuraciones('pesos_senales', v1)` **When** se inserta una v2 cuyos pesos suman 0,95 **Then** MUST fallar (trigger suma = 1,00); con suma 1,00 MUST insertarse y MUST cerrar `vigente_hasta` de v1 | trigger de pesos, índice parcial vigente | 02 |
| C05-E2 | **Given** una fila de `configuraciones` **When** se intenta `update … set valor` **Then** MUST fallar; solo `vigente_hasta` MAY cambiar | trigger inmutabilidad | 02 |
| C05-E3 | **Given** `modelos_ia` **When** se inserta un modelo con `licencia='AGPL-3.0'` o un `vlm` sin `prompt_version` **Then** MUST fallar (CHECK) | CHECKs de `modelos_ia` | 02 |

### C06 — Reporte raíz + evidencias write-once (L08, L10, L20)
| id | escenario | artefacto | test |
|---|---|---|---|
| C06-E1 (feliz) | **Given** C que (1) genera un uuid v4 R en el cliente y (2) sube 2 objetos con su propio JWT a `evidencias-originales/<uid>/R/<evidencia_id>.<ext>` **When** (3) llama `crear_reporte(p_reporte_id := R, …)` con 2 evidencias (sha256, hash_cliente) **Then** en UNA transacción MUST existir `reportes(id=R, estado='recibido', recibido_en=now() del servidor, autor_id=auth.uid())`, 2 `evidencias(tipo='original')` con `hash_coincide=true` y `ruta_storage` cuyo primer segmento es `auth.uid()` y el segundo es R, `analisis(v1,'pendiente')` con `msg_id`, un mensaje en `pgmq.q_analisis`, y eventos de custodia 1..4 (`reporte_creado`, `evidencia_recibida`×2, `analisis_encolado`) | `crear_reporte(p_reporte_id, …)`, `reportes_antes_insert`, `encolar_analisis`, `custodia_encadenar`, política `originales_insert_propia_carpeta` | 03, `09_storage_politicas.sql` |
| C06-E2 (error) | **Given** una evidencia original **When** cualquier rol intenta `update` de `sha256_servidor`, `ruta_storage`, `tamano_bytes` o `delete` **Then** MUST fallar (`evidencias_write_once`); `update` de `phash`/`detecciones` por W MUST funcionar; **When** C intenta `update`/`delete` del objeto en `evidencias-originales` o escribir en la carpeta de otro uid **Then** MUST fallar (WORM de Storage) | `evidencias_write_once`, REVOKE DELETE, políticas de `storage.objects` | 04, `09_storage_politicas.sql` |
| C06-E3 (borde) | **Given** `crear_reporte` con 0 o 4 evidencias, o `recibido_en` enviado por el cliente **When** se ejecuta **Then** 0/4 MUST fallar; `recibido_en` MUST ser el del servidor (ignora el del cliente); `detecciones` que no cumple `detecciones.v1` MUST fallar (pg_jsonschema) | CHECKs, trigger | 03, 04 |
| C06-E4 (error, D11) | **Given** C que llama `crear_reporte(p_reporte_id := R, …)` con una evidencia cuya `ruta_storage` **no** empieza por `auth.uid()/R/` (segundo segmento distinto de R, o primer segmento de otro usuario) **When** se ejecuta **Then** MUST fallar y MUST NOT escribir reporte, evidencias ni mensaje pgmq; **Given** un R ya usado **When** se repite la llamada **Then** MUST fallar por PK | `crear_reporte` (validación `ruta_storage ~ auth.uid()/p_reporte_id/`), CHECK de formato de `ruta_storage` | 03, `09_storage_politicas.sql` |

### C07 — Sellos de tiempo (L10)
| id | escenario | artefacto | test |
|---|---|---|---|
| C07-E1 | **Given** una evidencia **When** W inserta `sellos_tiempo(objetivo_tipo='evidencia', hash_sellado=sha256)` y luego lo confirma con `prueba` **Then** MUST emitirse `sello_solicitado` y `sello_confirmado` en la cadena; tras `confirmado`, `prueba` y `hash_sellado` MUST NOT cambiar | triggers de `sellos_tiempo` | 06 |
| C07-E2 | **Given** un `objetivo_id` inexistente **When** se inserta **Then** MUST fallar (`sellos_validar_objetivo`); el job `sellos_pendientes` MUST existir en `cron.job` | trigger, migración 08 | 10 |

### C08 — Análisis, etapas y cola (L19, L20; métrica tiempo)
| id | escenario | artefacto | test |
|---|---|---|---|
| C08-E1 | **Given** un análisis `pendiente` **When** W lo pasa a `en_proceso` y registra 16 etapas con `iniciado_en/finalizado_en` **Then** `duracion_ms` MUST calcularse y `v_latencias_etapas` MUST devolver p50/p95 por etapa; el reporte MUST pasar a `en_analisis` | `analisis_transicion_estado`, `analisis_etapas`, vista | 05, 13 |
| C08-E2 | **Given** `intento=1 < max_intentos=3` **When** W llama `reintentar_analisis` **Then** el análisis MUST volver a `pendiente` con un mensaje nuevo con `vt` ≥ 120 s y evento `analisis_reintentado`; **Given** `intento=3` **Then** MUST quedar `fallido`, el reporte `error_analisis` y el mensaje archivado con `dlq=true` | `reintentar_analisis`, `pgmq.a_analisis` | 05 |
| C08-E3 | **Given** la transacción de `crear_reporte` hace rollback **When** se lee la cola **Then** MUST NOT haber mensaje (atomicidad escritura-encolado) | `encolar_analisis` en trigger | 03 |

### C09 — Señales, score, contexto, embeddings (L11, L12, L13)
| id | escenario | artefacto | test |
|---|---|---|---|
| C09-E1 | **Given** 12 `senales_antifraude` con `puntaje` y `peso` de la configuración vigente **When** W inserta `scores(score, decision_umbral)` **Then** `contribucion` MUST ser `round(puntaje×peso,2)`, `decision_umbral` MUST ser coherente con `umbral_bajo/alto` (score 35 → `descartar`, 55 → `revisar`, 80 → `aceptar`; incoherente MUST fallar), `score_card` MUST cumplir `score_card.v1`, y el reporte MUST apuntar a `score_vigente_id` | trigger coherencia, CHECK jsonschema | 05 |
| C09-E2 | **Given** una evidencia con embedding y otra casi idéntica **When** W llama `buscar_near_duplicates(id, 0.92)` **Then** MUST devolver la otra con `similitud ≥ 0.92`; un embedding de dimensión ≠ 768 MUST fallar | HNSW, trigger dimensión | 05 |
| C09-E3 | **Given** `contexto_reporte` **When** W lo escribe con `fuentes` **Then** MUST ser 1:1 (segundo insert falla) y MAY recomputarse (update permitido a W) | PK = reporte_id, política | 07 |

### C10 — Clasificaciones, detecciones, vehículos (L14, L15, L16, L23)
| id | escenario | artefacto | test |
|---|---|---|---|
| C10-E1 | **Given** salida del VLM válida **When** W inserta `clasificaciones(fuente='vlm', codigo='C.02', literal='a', modelo_id, prompt_version, razonamiento, evidencia_visual, guardrails)` **Then** MUST insertarse y emitir `clasificacion_generada` con `modelo_id` y `prompt_version` en el payload | tabla, trigger emisor | 05, 06 |
| C10-E2 | **Given** `fuente='vlm'` sin `modelo_id`/`prompt_version`, o `respuesta_cruda` que no cumple `vlm_salida.v1`, o `fuente='motor_reglas'` con `detalle` sin `regla_verificada` **When** se inserta **Then** MUST fallar | CHECKs pg_jsonschema | 05 |
| C10-E3 | **Given** un reporte **When** W marca dos `vehiculos_reporte` con `es_objetivo=true` **Then** el segundo MUST fallar; `placa='AB123'` MUST fallar (regex); `runt_snapshot` con clave `propietario` MUST fallar | índice único parcial, CHECKs | 05 |

### C11 — Decisión humana (L03, L21, L22)
| id | escenario | artefacto | test |
|---|---|---|---|
| C11-E1 | **Given** reporte `en_revision` con score S y clasificación IA K **When** V inserta `decisiones(accion='aprobar', score_id=S, clasificacion_ia_id=K, codigo_confirmado='C.02', literal 'a', motivo ≥10 chars)` **Then** el reporte MUST quedar `aprobado` con `decision_final_en`, MUST existir `clasificaciones(fuente='humano', creado_por=V)` como `clasificacion_vigente_id`, y el evento `decision_registrada` MUST tener `actor_tipo='validador'` y `actor_id=V` | `decisiones_aplicar` | 08 |
| C11-E2 | **Given** V o A **When** ejecuta `update reportes set estado='aprobado'` directamente **Then** MUST fallar (RLS y `pg_trigger_depth`); **When** V es el autor del reporte **Then** el insert en `decisiones` MUST fallar | política, trigger | 05, 08 |
| C11-E3 | **Given** una decisión registrada **When** se intenta `update`/`delete` **Then** MUST fallar; `rechazar` sin `categoria_motivo` MUST fallar; `devolver` sobre `error_analisis` MUST crear `analisis v2` y encolar | `abortar_mutacion`, CHECKs | 08 |

### C12 — Cadena de custodia y verificación pública (L09, L21, L08)
| id | escenario | artefacto | test |
|---|---|---|---|
| C12-E1 | **Given** un reporte con N eventos **When** se recalcula cada `hash` con `custodia_hash_canonico` a partir de las columnas **Then** MUST coincidir con el almacenado, `hash_anterior` de la secuencia 1 MUST ser 64 ceros y `verificar_cadena` MUST devolver `integra=true, eventos=N` | función, trigger `custodia_encadenar` | 06 |
| C12-E2 | **Given** el owner deshabilita el trigger y altera `payload` de la secuencia k **When** se llama `verificar_cadena` **Then** MUST devolver `integra=false, primera_ruptura=k`; **Given** cualquier rol de app **When** hace `update`/`delete` **Then** MUST fallar (REVOKE + `custodia_inmutable`); un `payload` con clave `email` o un decimal MUST fallar el CHECK | `custodia_inmutable`, `custodia_payload_valido` | 06 |
| C12-E3 | **Given** anon **When** llama `verificar_expediente('QTP-2026-000001')` **Then** MUST devolver `cadena.integra`, hashes de evidencias y sellos y MUST NOT contener `actor_id`, `ubicacion`, `placa`, `descripcion`, `motivo`, `payload`; MUST registrar `auditoria_log('verify.publico')` — por eso la función MUST declararse **`VOLATILE`** (`STABLE` haría que PostgreSQL prohibiera el INSERT de auditoría y el escenario fallaría siempre, INC-01); número inexistente → null. **Given** V pide un original **When** `registrar_acceso_evidencia` **Then** MUST emitir `evidencia_accedida` antes de devolver la ruta | `verificar_expediente` (SECURITY DEFINER, VOLATILE), `registrar_acceso_evidencia` | 11 |

### C13 — Retención, redacción, minimización (L05, L06, L07)
| id | escenario | artefacto | test |
|---|---|---|---|
| C13-E1 | **Given** reporte `aprobado` con `decision_final_en` hace 91 días **When** corre `ejecutar_retencion(p_simular:=true)` **Then** MUST emitirse `retencion_solicitada` por cada original y, tras `reconciliar_retencion` (200), `purgado_en` MUST quedar fijado, el evento `retencion_evidencia_borrada` MUST conservar `sha256`, y `verificar_cadena` MUST seguir `integra=true` | `ejecutar_retencion`, `reconciliar_retencion` | 10 |
| C13-E2 | **Given** reporte con decisión hace 366 días **When** retención **Then** MUST quedar `purgado`, `contexto_reporte` borrado, `placa` y `descripcion_ciudadano` null, y las filas de `evidencias`/`custodia_eventos` MUST permanecer; perfil sin reportes abiertos > 30 días MUST tener `alias=null, anonimizado_en` | idem | 10 |
| C13-E3 | **Given** una evidencia `redactada` **When** W la inserta **Then** MUST tener `derivada_de`, `modelo_id` (EgoBlur) y `regiones_redactadas`; `exif_saneado` con clave fuera de la lista blanca MUST fallar; los 4 jobs MUST existir en `cron.job` | CHECKs, migración 08 | 04, 10 |

### C14 — Estado legible por el autor (L18)
| id | escenario | artefacto | test |
|---|---|---|---|
| C14-E1 (D12) | **Given** C autor **When** consulta `v_mis_reportes` **Then** MUST ver exactamente **10 columnas** — entre ellas `estado`, `numero_expediente` y `decision.accion` de sus reportes — y MUST NOT ver `score` ni `runt_snapshot` ni reportes ajenos; **When** consulta `scores` directamente **Then** MUST obtener 0 filas. El score se sigue capturando íntegro en `scores` y MUST seguir siendo legible por V y A en el backoffice | vista `v_mis_reportes` (sin `score`) + RLS de `scores` | 07 |
| C14-E2 | **Given** un reporte que entra en `en_revision` **When** se consulta **Then** `numero_expediente` MUST tener formato `QTP-YYYY-NNNNNN` y MUST NOT cambiar después | `asignar_numero_expediente` | 05 |

### C15 — Clientes de integración (30 % integración)
| id | escenario | artefacto | test |
|---|---|---|---|
| C15-E1 | **Given** cliente `innti` con scopes `{consultar_expediente, verificar_integridad}` **When** W llama `autenticar_cliente_integracion(clave)` **Then** MUST devolver la fila sin `api_key_hash` y actualizar `ultimo_uso_en`; clave inválida → null | función | 07 |
| C15-E2 | **Given** C, V o anon **When** consultan `clientes_integracion` **Then** MUST obtener 0 filas; un scope fuera de la lista MUST fallar el CHECK; una `decision` con `via='mcp'` sin `cliente_integracion_id` MUST fallar | RLS, CHECKs | 07, 08 |

### C16 — Dataset y métricas (criterios de aceptación)
| id | escenario | artefacto | test |
|---|---|---|---|
| C16-E1 | **Given** `dataset_muestras` con los 6 valores de `categoria_muestra` — **5 categorías de fraude** (`recaptura`, `editada`, `ia_generada`, `duplicada`, `adversarial`) **más `autentica`** como control — con `reporte_id` de sus corridas y sus `scores` **When** se consulta `v_metricas_fraude` **Then** MUST devolver VP/FP/FN/VN, precisión, recall y F1 por categoría y MUST **excluir `adversarial`** de la matriz de confusión (INC-31: son ataques de prompt injection contra el VLM, no manipulación de imagen, y sesgaban precisión y recall del score antifraude); `v_metricas_clasificacion` MUST devolver accuracy por código; `v_metricas_ocr` exactitud de placa; las muestras `adversarial` MUST medirse aparte como **métrica de guardrails de L23** (proporción de intentos de prompt injection contenidos por `clasificaciones.guardrails`) y MUST NOT contribuir a precisión ni recall | vistas, `clasificaciones.guardrails` | 13 |
| C16-E2 | **Given** todos los reportes **When** se consulta `v_integridad_cadena` **Then** el porcentaje íntegro MUST ser 100 y cualquier cadena rota MUST listarse con su `primera_ruptura` | vista + `verificar_cadena` | 13 |

### C17 — Repositorio, migraciones, kit IA (entregable Repo)
| id | escenario | artefacto | test |
|---|---|---|---|
| C17-E1 | **Given** el repo limpio **When** `supabase start && supabase db reset` **Then** **todas** las migraciones presentes en `supabase/migrations/` (hoy 20, lotes 01-13) **más `seed.sql`** MUST aplicarse sin error, `supabase migration list` MUST listar exactamente esos archivos y todos como aplicados, y `supabase test db` MUST estar en verde. *El escenario no fija el número a propósito*: el conteo cambia en cuanto se añada una migración correctiva (regla dura: nunca editar una aplicada), y un número congelado haría que el gate fallara siempre o se «arreglara» borrando migraciones legítimas (INC-32) | lotes 01-13, estructura verificada por `01_estructura.sql` (extensiones, 29 tablas, 24 enums, 20 funciones, rol `qtpillo_worker`, tipos críticos) | `01_estructura.sql` + gate |
| C17-E2 | **Given** remoto enlazado **When** `supabase db push` y `supabase migration list` **Then** local y remoto MUST coincidir; `supabase gen types typescript` MUST generar sin error; `get_advisors` MUST NOT reportar críticos de seguridad | P5, P6 | gate |
| C17-E3 | **Given** una migración ya aplicada **When** se necesita un cambio **Then** MUST crearse una migración nueva (nunca editar); catálogos normativos MUST vivir en migraciones de datos, no en `seed.sql` | convención T8-B | revisión |

## 2. Matriz de cobertura

| lineamiento / criterio | escenarios |
|---|---|
| L01 TLS | documental (HANDOVER); fuera del modelo |
| L02 roles | C01-E1, C01-E2, C01-E3, C06-E4 (carpeta propia), C15-E2 |
| L03 debido proceso | C03-E1, C03-E2, C11-E1, C11-E2 |
| L04 consentimiento | C02-E1, C02-E2, C02-E3 |
| L05 redacción | C13-E3 |
| L06 retención | C13-E1, C13-E2 |
| L07 minimización | C06-E3 (detecciones), C10-E3 (runt), C13-E2, C13-E3 (exif), C14-E1 |
| L08 inmutabilidad + huella | C06-E1, C06-E2, C06-E4, C12-E3 |
| L09 cadena de custodia | C12-E1, C12-E2, C12-E3, C07-E1 |
| L10 hora del servidor | C06-E1, C06-E3, C07-E1, C07-E2 |
| L11 autenticidad | C09-E1, C09-E2 |
| L12 umbral | C05-E1, C09-E1 |
| L13 coherencia | C04-E1, C09-E3 |
| L14 clasificación + artículo | C03-E1, C03-E2, C04-E2, C04-E3, C10-E1 |
| L15 explicabilidad | C06-E3, C10-E1, C10-E3 |
| L16 versión del modelo | C05-E3, C10-E1, C10-E2 |
| L17 baja fricción | C01-E1, C01-E3 (auth anónima) |
| L18 retroalimentación | C14-E1, C14-E2 |
| L19 tolerancia a fallos | C08-E2 |
| L20 alta disponibilidad | C06-E1, C08-E3 |
| L21 audit log | C11-E1, C12-E3 (auditoria_log) |
| L22 validación humana | C11-E1, C11-E2, C11-E3 |
| L23 seguridad del modelo | C10-E1 (guardrails), C10-E2, C16-E1 (categoría adversarial) |
| Métrica precisión de clasificación | C16-E1 |
| Métrica detección de fraude | C16-E1 |
| Métrica tiempo de procesamiento | C08-E1 |
| Métrica integridad de la cadena | C12-E1, C16-E2 |
| Entregable Repo | C17-E1, C17-E2, C17-E3 |

## 3. Gaps de la spec

| sev. | gap | tratamiento |
|---|---|---|
| 🔴 (solo apply) | `project_ref` del proyecto Supabase del reto | C17-E2 no es ejecutable hasta que el usuario lo provea; C17-E1 sí (local) |
| 🟡 | Rotación de dígitos 2026-II y textos de literales sin fuente oficial | C04-E2 verifica `verificado=false`; el cotejo oficial es tarea de apply |
| 🟡 | Plazos de retención [DEFAULT 90/365/30] | C13-E1/E2 prueban el mecanismo con los defaults; el número es configurable sin migración |
| 🟡 | Lecturas vía RLS no dejan rastro en la cadena | fuera de alcance del modelo; documentado |
| 🟢 | Concurrencia real de la cadena (dos inserts simultáneos) | pgTAP no abre 2 sesiones; se cubre con `pg_advisory_xact_lock` + test opcional con `dblink` |

## 4. Revisión 2026-09-04 — decisiones y correcciones incorporadas

| ref | escenarios tocados | qué cambió y por qué |
|---|---|---|
| **D11** id del reporte lo genera el cliente | C02-E1, C02-E2, C06-E1, **C06-E4 (nuevo)** | `crear_reporte()` recibe `p_reporte_id uuid` como primer parámetro y valida que cada `ruta_storage` empiece por `auth.uid()/p_reporte_id/`. Secuencia obligatoria: uuid v4 en el cliente → subida a `<uid>/<uuid>/…` con el JWT del usuario → `crear_reporte(p_reporte_id := ese uuid, …)`. Sin id previo la cola offline de la PWA no puede encolar reportes sin red, y la restricción de formato de `ruta_storage` documentaba algo que nunca se cumplía |
| **D12** el score no se expone al ciudadano | C14-E1 | `v_mis_reportes` pasa a 10 columnas y deja de incluir `score`. Exponer el número a quien envió la evidencia permite calibrar falsificaciones por ensayo y error; L18 se satisface con `estado`. El score se sigue capturando íntegro en `scores` y lo leen V y A |
| **D13** prefijo del expediente | C12-E3, C14-E2 | El prefijo heredado del nombre anterior del producto se reemplaza por `QTP-`; el formato queda `QTP-YYYY-NNNNNN` y no debe quedar ninguna ocurrencia del viejo en el repo |
| **INC-01** verificación pública | C12-E3 | `verificar_expediente()` MUST ser `VOLATILE`: como `STABLE`, PostgreSQL prohibiría el INSERT en `auditoria_log('verify.publico')` que el propio escenario exige |
| **INC-16** trigger fantasma | C04-E1 | El artefacto citado era `reportes_asignar_ciudad`, que el diseño nunca define; la lógica de geofence PostGIS vive dentro de `reportes_antes_insert`, trigger único |
| **INC-32** número de migraciones | C17-E1 | El enunciado traía un conteo desactualizado (diecisiete) frente a los veinte archivos que lista §9.2 del design. Se elimina el número fijo del enunciado y se verifica con `supabase migration list` contra `supabase/migrations/`, porque el conteo cambiará con la primera migración correctiva |
| **INC-43** tests huérfanos | C17-E1, C06-E1, C06-E2, C06-E4 | `01_estructura.sql` queda referenciado desde el gate de estructura y `09_storage_politicas.sql` desde los escenarios de WORM y políticas de Storage; ya no hay archivos de test sin dueño en la matriz que recorre `sdd-verify` |
| **INC-31** categorías del dataset | C16-E1 | Eran «5 categorías»; el enum `categoria_muestra` tiene 6 valores. Se reformula como «5 categorías de fraude más `autentica`» y se declara que `v_metricas_fraude` excluye `adversarial` de la matriz de confusión, medida aparte como guardrails de L23 |
