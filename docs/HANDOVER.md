# HANDOVER — QTPillo (Reto 1 Quipux · Foto-detección ciudadana potenciada con IA)

Documento VIVO de traspaso entre personas y entre sesiones de IA. **Sí se commitea.**

## 0. Cómo usar este documento

- Secciones 1-10: estado vigente; se editan en sitio cuando algo cambia (fecha en la sección).
- Sección 11 (bitácora): **append-only**; una entrada por sesión de trabajo (fecha, quién, qué se hizo, qué quedó pendiente).
- Se actualiza **al cerrar cada sesión** (humana o con IA). Si retomas y la bitácora no tiene tu última sesión, algo se perdió: revisa `git log` y engram.
- Tablas antes que prosa. Lo no verificado se marca "verificar".

## 1. Qué es QTPillo y cómo se evalúa

| Ítem | Valor |
|---|---|
| Reto | Reto 1 Quipux — Retos de Innovación 2026: "Foto-detección ciudadana potenciada con IA" |
| Fecha límite | **29 de septiembre de 2026** |
| Rúbrica | 40 % calidad del piloto (flujo real captura → score → clasificación → expediente → aprobación, con métricas) · 30 % integración SSDD/Dei/Innti + viabilidad (MCP funcional + OpenAPI) · 30 % innovación (score anti-fraude explicable, custodia verificable por QR, motor pico y placa, coherencia geoespacial) |
| Entregables | Repo + diagrama + modelos/endpoints + dataset + backoffice demo + documentación API/MCP + video-pitch 3 min + propuesta 10 páginas |
| Fuentes | `RoadmapReto1.md` (planeación técnica verificada sept-2026), `LineamientosTecnicos.pdf` (L01-L23 en `docs/sdd/reto1-modelo-datos/explore.md`) |
| Presupuesto | US$0-15 (tiers gratuitos + centavos de VLM) |

## 2. Estado actual (2026-09-04)

| Ítem | Estado |
|---|---|
| Ciclo SDD | Change `reto1-modelo-datos`: **apply del modelo de datos completado y verificado** (falta la pasada real con Supabase, §4). El diseño quedó en **v3d**. Siguiente change: el worker de inferencia. |
| Documento maestro | `docs/arquitectura/modelo-datos.md` **v3d** (~4.190 líneas). §15 es el delta normativo de la v3; §15.15 el de la v3c (`probabilidad_plagio`, `origen_dato`, `confianza`); §15.16 el de la v3d (`origen_captura`, `fingerprint_dispositivo`, `reporte_externo_id`, `probabilidad_fraude`). **32 tablas, 10 vistas, 26 enums, 25 migraciones, 15 tests.** |
| Detector (PixelGuard, CA-001) | Sus 58 campos cotejados contra el modelo: 47 ya tenían sitio, **4 se añadieron** (§15.16), 6 se modelan distinto con motivo escrito (§15.15.4). Interfaz motor ↔ base en `docs/arquitectura/contrato-motor-antifraude.md`. |
| Documento del anti-fraude | `docs/arquitectura/sistema-antifraude.md` (**nuevo**, 620 líneas): unifica los dos documentos de investigación y es el **único** desde el que se construye la detección. 7 frentes, 17 señales, ponderación de dos niveles, reglas de veto, calibración y contratos JSON. |
| Documento de marca | `docs/arquitectura/diseno-marca.md` (**nuevo**): traduce el manual de marca Quipux a tokens ejecutables, con **auditoría de contraste** (tres colores de marca no sirven para texto) y las tres superficies del producto. |
| Migraciones | **25 archivos escritos y verificados**: se aplican en orden sin errores, **idempotentes en 3 pasadas bajo la invocación estricta**, `seed.sql` correcto e idempotente. Verificado sobre un arnés PostgreSQL 17 con stubs; **falta la pasada real con `supabase db reset`** (Docker, §4). |
| Tests | **15 archivos pgTAP escritos**; pendientes de ejecutar con `supabase test db`. |
| Contratos | 16 esquemas JSON en `packages/contracts/schemas/`, todos con sintaxis válida. |
| Bugs encontrados | **13 inconsistencias nuevas (INC-50 a INC-62)**, todas corregidas o documentadas. INC-62: una función partida en dos migraciones rompía la idempotencia (dos sobrecargas). INC-60: el orden de los archivos lo dictan las dependencias reales, no el lote lógico. INC-61: `PGCLIENTENCODING=UTF8` es obligatorio para `psql -f` en Windows. Nueve de ellas eran invisibles a la lectura del documento: solo aparecen al ejecutar el SQL. Ver `modelo-datos.md` §15.14. |
| Cómo instalarlo | `docs/INSTALACION-MODELO-DATOS.md` — paso a paso, qué comprobar, qué falta por verificar y qué hacer si falla. |
| Supabase remoto | **Sigue sin linkear**: falta el `project_ref` (GAP 🔴, §4). No bloquea nada local. |
| Repositorio | **Limpio y con su primer commit** (2026-09-04): fuera los dos documentos de investigación, el de campos del detector, el análisis puntual y ~7.000 líneas de borradores en `docs/sdd/.../versiones/`. Todo lo que dicen sigue vivo en los documentos de `docs/arquitectura/`. **Remoto: `https://github.com/EZK3R3/QTPillo` (privado, cuenta EZK3R3, creado 2026-09-05; `main` local = `origin/main`).** Compañero aún sin invitar. |

## 2-bis. Estado anterior (2026-09-03, se conserva como rastro)

| Ítem | Estado |
|---|---|
| Ciclo SDD | change `reto1-modelo-datos` con **planeación completa**: `explore`, `propose`, `spec`, `design` (v2) y `tasks` cerrados (engram #349/#350/#355/#356/#357; handoffs 0.5a #352, scaffolding #354, 0.5b #359, 0.5c #360); **⏸ checkpoint humano pendiente**: el apply (P0-P6) no arranca hasta aprobación explícita. Plan: `docs/sdd/reto1-modelo-datos/tasks.md` (36 tareas, `strict_tdd` propuesto = true) |
| Documento maestro | `docs/arquitectura/modelo-datos.md` **v2** (3.503 líneas): tabla de contenido, leyenda de roles, índice de las 29 tablas e inventario; ficha uniforme por tabla con columnas **descripción** y **justificación** (nivel MUST/SHOULD/MAY) en 449 filas de campo; 24 enums; 31 fichas de función con el algoritmo del hash; matriz RLS de 29 filas; §13 con 46 inconsistencias de la v1; §14 guía para decidir recortes. La v1 queda en `docs/sdd/reto1-modelo-datos/versiones/` |
| Bloqueantes de diseño | **6 inconsistencias 🔴** (INC-01 a INC-06 de §13) detectadas al reorganizar el documento: hay que decidir si se corrigen dentro del apply o re-ejecutando `sdd-design`. Ninguna fue corregida sin aprobación |
| Repositorio | Monorepo inicializado (git `main`, sin commits); estructura, kit de IA, `supabase init`, `.gitignore`, `.env.example`, este HANDOVER |
| Base de datos | Sin migraciones aún (llegan en el apply tras aprobación). `supabase/config.toml` con `project_id = "QTPillo"`, `major_version = 17` |
| Supabase remoto | **No linkeado**: falta el `project_ref` del proyecto del reto (GAP 🔴, §4) |
| Código de aplicación | Ninguno (apps/services son carpetas reservadas con README de contrato) |
| Herramientas | supabase 2.84.2 (hay 2.116 disponible), node 20.19, pnpm 10.29, python 3.13, docker 29.2, git 2.49, gh 2.92, psql 17.9; **uv NO instalado** |

## 3. Decisiones tomadas (proposal #350 + explore)

| Decisión | Alternativa descartada | Por qué |
|---|---|---|
| Monorepo (pnpm workspace + uv workspaces) | Multi-repo por servicio | Un contexto para agentes de IA, atomicidad contrato ↔ implementación, un CI; el entregable "Repo" es uno |
| `reportes` como raíz única + `duplicado_de` (self-FK); `expedientes` 1:N solo como evolución aditiva | `expedientes` 1:N `reportes` desde el inicio | Write-first trivial, una cadena por reporte, RLS directa; el expediente exigiría OCR/dedup previos (asíncrono) |
| `custodia_eventos` (hash-chain sin PII) separado de `auditoria_log` (global con IP/UA) + vista `v_trazabilidad` | Una sola tabla `eventos` | La cadena debe sobrevivir al borrado por retención; exposición y retención diferenciadas |
| `scores` tabla propia 1:N por `analisis` con `configuracion_id`; `reportes.score_vigente_id`; `decisiones.score_id` | Columnas en `analisis` | Recalcular con pesos nuevos sin re-inferir; trazabilidad exacta de lo que vio el validador |
| Pico y placa como fila de `clasificaciones` con `fuente = motor_reglas` y `detalle` JSONB validado (pg_jsonschema) | Tabla `evaluaciones_pico_placa` | Una sola abstracción "clasificación candidata" (vlm / motor_reglas / humano) |
| Cola `pgmq` + tabla `analisis`; encolar en la MISMA transacción del write-first; reintento `send(delay)`; DLQ manual | Tabla `trabajos` con `SKIP LOCKED`; broker externo | Atomicidad sin infraestructura extra; archivo `a_*` auditable |
| Bucket de originales INSERT-only; subida directa desde la PWA con JWT de usuario; `service_role` solo en retención | La API sube con `service_role` | WORM real de plataforma (el service key salta RLS) |
| Evidencias `original` / `redactada` / `miniatura`; **sin imagen anotada** (`detecciones` JSONB + overlays en cliente) | Guardar imagen anotada | −20 % de Storage; más explicable e interactivo |
| Catálogos normativos como migraciones de datos idempotentes; `seed.sql` solo demo | Todo en `seed.sql` | `--include-seed` no es para producción |
| Retención DEFAULT: originales 90 días tras decisión final; expediente (redactada + cadena) 365; PII de perfil 30 días tras último reporte cerrado; todo en `politicas_retencion` | — | Las fuentes no fijan plazos; base legal a confirmar por el equipo |
| Ciudad sembrada: Medellín 2026-II; Bogotá/Cali solo estructura | Las tres completas | Alcance de 28 días |
| Identificadores snake_case español sin tildes; `gen_random_uuid()` + `creado_en` | uuidv7 | uuidv7 no es nativo en PG17 |
| Diferido a design | — | esquemas `public` vs `public+interno`; PostGIS vs Haversine; una app web vs dos; rol en helper RLS vs claims hook; dimensión del embedding |

## 4. GAPs y riesgos abiertos

| Sev. | GAP / riesgo | Tratamiento | Estado |
|---|---|---|---|
| 🔴 | **`project_ref` del proyecto Supabase del reto no visible**. El MCP de la sesión de IA solo ve `Engram-Electus` (PG17) y `electusia@gmail.com's Project` (PG15): **ninguno es de QTPillo y no se debe aplicar nada ahí**. | Procedimiento: (1) Dashboard de Supabase → proyecto del reto → *Project Settings → General → Reference ID*; (2) en la raíz: `supabase login` y `supabase link --project-ref <ref>` (pide la contraseña de la BD; guardarla en el gestor de contraseñas del equipo, no en git); (3) `supabase migration list` debe mostrar remoto vacío; (4) opcional para el MCP: crear un PAT en la organización del reto con permisos *Migrations (Read-write)* y reconectar el MCP con ese PAT; (5) anotar el `ref` en `SUPABASE_PROJECT_REF` del `.env` y aquí en §8. Bloquea el paso P5 (remoto) del apply, no la planeación. | Abierto |
| 🟡 | Storage free = 1 GB (≈200 reportes a 5 MB) | Captura ≤ 1,5 MB / ≤ 2 MP en la PWA; sin imagen anotada; purga de originales por retención; dataset (~150 MB) cuenta contra el mismo GB | Mitigado por diseño |
| 🟡 | Lecturas vía PostgREST/RLS no dejan rastro en la cadena | Solo accesos a archivos (URL firmada por la API → `evidencia_accedida`) y acciones del backoffice se registran. Documentar en model card y propuesta | Aceptado para el piloto |
| 🟡 | Plazos de retención sin base legal en las fuentes | DEFAULT 90/365/30 configurable en `politicas_retencion`; el equipo confirma base legal (Ley 1581/2012, Decreto 1377/2013, caducidad del comparendo) | Pendiente equipo |
| 🟡 | WORM condicionado: solo es de plataforma si la subida usa el JWT del usuario | Si la API terminara subiendo con `service_role`, la garantía pasa a ser criptográfica (hash-chain + OTS) y se documenta aquí | Diseño lo evita |
| 🟡 | Pausa del free tier a los 7 días de inactividad (aviso por correo una semana antes; restaurable 90 días) | **Rutina anti-pausa semanal**: cada lunes una persona abre el dashboard del proyecto y ejecuta una consulta (o `supabase migration list` linkeado); además job `pg_cron` diario (`ping_antipausa`) cuando exista la BD. No es garantía formal. | Rutina desde que exista el proyecto |
| 🟡 | Registro de `apply_migration` (MCP) en `schema_migrations` inferido de permisos | Confirmar con `list_migrations`/`migration list` en el primer apply remoto | Pendiente apply |
| 🟡 | `uv` no instalado | Instalar antes del apply de servicios (§6) | Pendiente |
| 🔴 | **Docker Desktop no arranca en la máquina de Persona B (2026-09-04)**: se lanza y el proceso se cierra solo, sin dejar el daemon en pie. Sin él no hay `supabase start`, y por tanto no hay `db reset` ni `db test` reales. | Abrir Docker Desktop **a mano** desde el menú Inicio y leer lo que dice su ventana (suele ser aceptar términos o actualizar WSL: `wsl --update` en PowerShell como administrador). Si persiste, reinstalar. **Mientras tanto, las migraciones se validaron sobre el PostgreSQL 17 local con un arnés de stubs**: ver `docs/INSTALACION-MODELO-DATOS.md` §6 para el alcance exacto de lo verificado y lo pendiente. | Abierto |
| ⚪ | ~~Disco `C:` casi lleno~~ **DATO OBSOLETO**: el 2026-09-04 hay **29 GB libres en C:** y 24 GB en D:. | Ninguno. Se deja anotado para que nadie vuelva a tomar la nota vieja como cierta. | Cerrado |
| 🟡 | `postgres` con o sin `BYPASSRLS` en el proyecto del reto | Determina si `force row level security` tendría algún efecto. La v3 **no** lo aplica y explica por qué (INC-52). Comprobar en el primer apply: `select rolname, rolbypassrls from pg_roles where rolname in ('postgres','qtpillo_worker');` | Pendiente apply |
| 🟡 | Licencias exactas de Bombek, TruFor, CAT-Net, Real-vs-Recapture y del detector de objetos | Sembradas con marcadores `[LICENCIA-...-A-CONFIRMAR]` y versiones `[A-FIJAR-EN-APPLY]`. El CHECK ya impide AGPL-3.0, pero la nota de terceros del entregable exige la cita exacta | Pendiente |
| 🟢 | supabase CLI 2.84.2 vs 2.116 disponible | Actualizar solo entre lotes (no a mitad de un apply); verificar que `config.toml` siga válido | Opcional |
| 🟢 | Firma exacta de APIs de plataforma marcadas "verificar" en las skills (`vault.create_secret`, `net.http_delete`, flags de `datamodel-codegen`, API de FastMCP 3.0, columnas de `auth.users`) | Verificar en docs en el momento de implementar; no inventar | Al implementar |

## 5. Cómo retomar con IA

| Paso | Acción |
|---|---|
| 1 | Abrir Claude Code en `D:\Desarrollo\Proyectos\QTPillo` (el `CLAUDE.md` personal y `.claude/` deben existir; ver abajo) |
| 2 | `/sdd continuar` → QITS-ORCHESTRATOR lee `sdd/reto1-modelo-datos/state` en engram (`quipux`) y retoma la fase pendiente |
| 3 | Claves engram: `sdd/reto1-modelo-datos/{explore,proposal,spec,design,tasks,state,handoff/*}`; gotchas `qtpillo/plataforma/supabase-gotchas`; kit `qtpillo/kit-ia/estructura` |
| 4 | Checkpoint humano (tras `tasks`): responder **"aprobado"**, "continuar", "implementa" u "ok" para pasar al apply; cualquier otra cosa se trata como cambio al plan |
| 5 | Al cerrar: bitácora (§11) + `mem_session_summary` lo hace el orquestador |

**El kit `.claude/` (agentes, skills, INDEX) y `CLAUDE.md` son personales y NO están en git** (regla del equipo). Cada persona los copia
desde la carpeta compartida del equipo (ruta a definir: p. ej. carpeta compartida o un zip en el chat del equipo) a la raíz del clon.
Si el equipo decide commitearlos, hay que quitar las líneas correspondientes de `.gitignore` y dejarlo escrito aquí.

## 6. Cómo correr en local

| Paso | Comando | Nota |
|---|---|---|
| Requisitos | Docker Desktop corriendo; node 20 + pnpm 10; python 3.13 | |
| Instalar uv | `powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 \| iex"` (o `pip install uv`, o `winget install astral-sh.uv`) | Verificar comando vigente en docs de uv |
| Dependencias JS | `pnpm install` | Workspace `apps/*`, `packages/*` |
| Dependencias Python | `uv sync` | Solo cuando `services/*` tengan `pyproject.toml` (changes posteriores) |
| Supabase local | `pnpm db:start` (= `supabase start`) → imprime API URL, anon key, service_role key y DB URL locales | Copiar a `.env` como `SUPABASE_LOCAL_*` |
| Reconstruir BD | `pnpm db:reset` | Aplica migraciones + `seed.sql` demo |
| Tests de BD | `pnpm db:test` | pgTAP |
| Tipos | `pnpm db:types` | Commitear el diff |
| Parar | `supabase stop` | |
| Servicios | Ver README de cada `services/*` cuando exista código | |

## 7. Flujo de migraciones y regla de una sola persona

1. `pnpm db:new <NN>_<tema>` → editar el SQL con la cabecera de plantilla (skill `supabase-migrations-rls`).
2. `pnpm db:reset` hasta verde → test pgTAP del lote → `pnpm db:types` → commit (migración + test + tipos juntos).
3. PR/revisión (2 personas: la otra revisa).
4. **Solo la persona designada** (por defecto Persona B, §9) hace `pnpm db:push:dry` → `pnpm db:push` → `pnpm db:list` (sin divergencia) → advisors por MCP.
5. Nunca: editar una migración aplicada; SQL Editor sobre el remoto; `db push --include-seed`; aplicar a otro proyecto.
6. Si se usa el MCP `apply_migration`: mismo SQL guardado antes en `supabase/migrations/` y `migration list` después.

## 8. Secretos y credenciales

| Secreto | Dónde vive | Quién lo usa | Nunca |
|---|---|---|---|
| `project_ref` + contraseña de la BD | Gestor de contraseñas del equipo; `SUPABASE_PROJECT_REF` en `.env` | Persona que hace `db push` | En git ni en chats |
| Anon/publishable key | `.env`; el cliente web la embebe (es pública; RLS protege) | PWA, backoffice | Tratarla como secreto (no lo es) pero tampoco commitearla en `.env` |
| `service_role` | `.env` del worker/jobs; **Vault de Supabase** (`vault.create_secret`) para que `pg_net` la use desde el job de retención | Worker (retención), pg_cron | En PWA, API, MCP, migraciones, git |
| JWT/rol de servicio de API y worker | `.env` (se define en el change de auth) | API, worker, MCP | En el cliente |
| `ANTHROPIC_API_KEY`, `LANGFUSE_*` | `.env` del worker/API | Worker (VLM), API | En git |
| Clave privada Ed25519 del expediente | Archivo fuera del repo (`QTPILLO_FIRMA_PRIVADA_PATH`); pública en `claves_firma` | API | En git; rotación = nueva fila `claves_firma` |
| Api keys de clientes de integración | Solo hash + pepper en BD (`clientes_integracion`); la clave se muestra una vez | MCP/REST de integración | Guardarlas en claro |
| PAT de Supabase para el MCP | Configuración local del MCP (personal) | Sesión de IA | Compartirlo; usarlo contra proyectos ajenos |

`.env.example` lista todas las variables con comentarios y sin valores. `.gitignore` bloquea `.env*`, claves y pesos.

## 9. Roles del equipo y semana en curso (roadmap §8)

| Persona | Foco | Semana 1 (días 1-7) | Después |
|---|---|---|---|
| Persona A | Frontend/PWA + auth | Captura (`getUserMedia` + geoloc + consentimiento), Supabase Auth/RBAC, pantallas de estado | Backoffice (sem. 3), `/verify` + QR, video-pitch |
| Persona B | Backend/ingesta/custodia | Modelo de datos (este change), write-first + SHA-256 + bucket write-once, `db push` | Pipeline anti-fraude (sem. 2), VLM + custodia + Langfuse (sem. 3), MCP + OpenAPI (sem. 4) |
| Ambos | — | Probar detectores de IA-generada y recaptura sobre un mini-dataset | Dataset final, métricas, hardening, propuesta |

Semana en curso: **Semana 1** (arranque 2026-09-03; el roadmap prevé 28 días → entrega 29-sep). Persona designada para `db push`: Persona B.

## 10. Próximos pasos

> **Actualizado el 2026-09-04.** El orden cambió: las migraciones ya están escritas y verificadas sobre un arnés, así que lo primero es la pasada real con Supabase.

| # | Paso | Responsable | Depende de |
|---|---|---|---|
| **0a** | **Arrancar Docker Desktop** (a mano; ver GAP 🔴 de §4) | Persona B | — |
| **0b** | **`supabase start` → `pnpm db:reset` → `pnpm db:test` → `pnpm db:types`**, siguiendo `docs/INSTALACION-MODELO-DATOS.md` pasos 1-3. Es lo que convierte «verificado sobre un arnés» en «verificado» | Persona B | 0a |
| ~~**0c**~~ | ~~Primer commit del repo~~ **Hecho el 2026-09-04** (25 migraciones, 15 tests, 16 esquemas, 6 documentos), antes de 0b porque Docker sigue caído; la pasada real será el segundo commit | Persona B | — |
| 1 | Obtener `project_ref`, `supabase link`, anotar en §8 | Persona B | Acceso al dashboard |
| 2 | Cerrar `spec` + `design` + `tasks` y aprobar el checkpoint | AGENT-SPEC-ANALYST → usuario | — |
| 3 | Apply P1-P4 (migraciones 01-09 + pgTAP + seeds) en local | QTPILLO-SUPABASE-EXPERT / QTPILLO-QA-EXPERT | Aprobación |
| 4 | P5 `db push` al remoto + advisors; P6 auditoría | Persona B / QTPILLO-AUDITOR | Paso 1 |
| 5 | Instalar `uv`; iniciar changes `reto1-pwa-captura` y `reto1-api-ingesta` | Persona A / Persona B | Modelo de datos aplicado |
| 6 | Compartir el kit `.claude/` con la otra persona (fuera de git) | Persona B | — |
| ~~7~~ | ~~Añadir el remoto y hacer push~~ **Hecho el 2026-09-05**: `https://github.com/EZK3R3/QTPillo` (privado). Queda invitar al compañero como colaborador (`gh api -X PUT repos/EZK3R3/QTPillo/collaborators/<usuario> -f permission=push`) | Persona B | — |

## 11. Bitácora (append-only)

### 2026-09-03 — sesión de planeación y scaffolding (IA: QITS-ORCHESTRATOR + AGENT-SPEC-ANALYST + agente de scaffolding)
- Leídos `LineamientosTecnicos.pdf` y `RoadmapReto1.md`; verificadas 8 gotchas de Supabase en docs oficiales (`qtpillo/plataforma/supabase-gotchas`).
- `sdd-explore` (docs/sdd/reto1-modelo-datos/explore.md; 11 tensiones, mapa L01-L23 → artefactos) y `sdd-propose` (17 capacidades, 6 decisiones) cerrados.
- Scaffolding: estructura monorepo (`apps/web`, `services/{api,worker,mcp}`, `packages/contracts`, `supabase/`, `docs/`, `datasets/`, `infra/`), `supabase init` (PG17), `git init -b main` (sin commit), `.gitignore` (kit de IA y secretos fuera), `.env.example`, `pnpm-workspace.yaml`, `package.json` con scripts `db:*`, `pyproject.toml` (workspace uv), READMEs de contrato por servicio, `seed.sql` (cabecera demo).
- Kit de IA personal: 7 agentes `QTPILLO-*`, 6 skills, `INDEX.md` con compact_rules/ruta P1-P6/routing, `CLAUDE.md` del proyecto.
- `sdd-spec` (47 escenarios Given/When/Then, cobertura L02-L23 + 4 métricas; `docs/sdd/reto1-modelo-datos/spec.md`), `sdd-design` (documento maestro `docs/arquitectura/modelo-datos.md`: 29 tablas, 24 enums, 20 funciones/triggers, ~70 políticas RLS, 3 buckets, 3 colas pgmq, 4 jobs pg_cron, 17 migraciones, 13 tests pgTAP; decisiones D7 `public` único + RLS, D8 PostGIS, D9 helper `app_rol()`, D10 `vector(768)`) y `sdd-tasks` (36 tareas P0-P6, gates G1-G7) cerrados por AGENT-SPEC-ANALYST.
- Estado del ciclo: **checkpoint humano pendiente** (`sdd/reto1-modelo-datos/state`, `aprobacion_humana: pendiente`). Decisiones que debe tomar el usuario: aprobar el plan, confirmar `strict_tdd` (propuesto true), entregar el `project_ref` o hacer `supabase link`, liberar espacio en `C:` (≈1 GB libre; hubo `ENOSPC` y un `SQLITE_FULL` de engram durante la sesión; `supabase start` con Docker necesita varios GB) o mover Docker a `D:`.
- Pendiente: `project_ref` (🔴), disco `C:` (🔴), `uv`, aprobación del checkpoint, compartir el kit con la otra persona, primer commit.

### 2026-09-03 (tarde) — reorganización del documento maestro a v2 (IA: QITS-ORCHESTRATOR + 7 agentes en paralelo + AGENT-SPEC-ANALYST)
- Petición del usuario en el checkpoint: todas las tablas en formato de tabla, columna de descripción campo por campo, y reorganizar el documento para poder evaluar si cada campo vale la pena.
- Un primer intento se cortó por agotamiento de créditos del modelo sin escribir nada; la v1 quedó intacta y se respaldó en `docs/sdd/reto1-modelo-datos/versiones/modelo-datos-v1-2026-09-03.md`. Se cambió de modelo y se repartió el trabajo en 7 bloques paralelos (parciales en `versiones/v2-parciales/`) para que un fallo no arrastrara todo.
- Resultado: `docs/arquitectura/modelo-datos.md` pasó de 860 a 3.503 líneas (12.509 → 88.203 palabras). **Sin cambios de diseño**: mismas tablas, columnas, tipos, constraints, índices, RLS, enums, funciones, buckets, colas, jobs, seeds y plan de migraciones.
- Hallazgo relevante: al documentar campo por campo aparecieron **46 inconsistencias de la v1** (6 🔴, 26 🟡, 14 🟢), catalogadas en §13 con evidencia y corrección propuesta, ninguna aplicada. Entre las rojas: una función declarada `STABLE` que debe escribir en la auditoría, `crear_reporte()` sin el identificador que la ruta de Storage exige, una columna usada por la retención que no existe en el catálogo, un `CHECK` que rechaza la clave de la señal C2PA pese a tener peso en el score, la lista negra del payload de custodia frente a la clave que escribe una decisión, y una vista referenciada en cuatro sitios pero nunca definida. También se detectó que la spec dice 17 migraciones y el plan lista 20.
- §14 añade una guía de recortes: 13 bloques candidatos con lo que se pierde al quitarlos y un orden de poda en 6 pasos.

### 2026-09-04 — modelo de datos v3 (anti-fraude calibrado) y escritura de las migraciones (IA: sesión directa, sin subagentes)

**Petición del usuario**: adaptar el modelo de datos a las decisiones de la investigación anti-fraude, unificar los dos documentos de investigación en uno solo, documentar la marca Quipux para el desarrollo, y dejar el modelo listo para instalar con un paso a paso.

**Qué se produjo**

- `docs/arquitectura/sistema-antifraude.md` (nuevo, ~620 líneas): unifica `sistema-antifraude-definicion.md` y `anti-fraude-foto-deteccion-aprendizaje.md`. Es el documento **único** de construcción de la detección. Los dos originales se conservan en `docs/` como fuentes históricas.
- `docs/arquitectura/diseno-marca.md` (nuevo): sistema de diseño derivado de `Guia_Marca_Quipux.md`, con tokens CSS/JSON, las tres superficies del producto y componentes de dominio.
- `docs/arquitectura/modelo-datos.md` pasa a **v3** (3.597 → 4.074 líneas). §15 es el delta normativo completo; §15.14 registra los bugs encontrados al ejecutar.
- **22 migraciones** en `supabase/migrations/`, **14 tests pgTAP** en `supabase/tests/`, `seed.sql` de demo y **16 esquemas JSON** en `packages/contracts/schemas/`.
- `docs/INSTALACION-MODELO-DATOS.md`: el paso a paso, con el alcance exacto de lo verificado (§6) y qué hacer si falla (§7).

**Ocho decisiones de diseño que añade la v3** (todas nacen de la investigación y ninguna estaba representable en la v2): la calibración como dato de primera clase (`calibraciones` + `calibracion_senales` + `umbrales_senales`), el catálogo de señales como tabla consultable con clave foránea, la ponderación de **dos niveles** (familia × señal), las **reglas de veto** con dos techos (39 fuerza descartar, 69 fuerza revisar), la **renormalización** de pesos cuando una señal no se evalúa, las señales forenses **condicionales** con compuerta versionada, TruFor como señal propia con su mapa de calor como evidencia derivada, y el **piso de señales** (mínimo 6, tres familias obligatorias) que impide emitir un score que parecería normal sin serlo.

**Verificación**: Docker Desktop no arrancó en la máquina (GAP 🔴 nuevo en §4), así que se montó un arnés sobre el **PostgreSQL 17 local** con stubs de los esquemas y extensiones de Supabase. Resultado: **las 22 migraciones se aplican en orden sin un solo error, son idempotentes en tres pasadas**, el seed corre y es idempotente, y pasan las pruebas funcionales de ingesta write-first, cadena de custodia (génesis, encadenado, hash reproducible, detección de manipulación), RLS por rol, vetos y retención. Lo que el arnés **no** cubre —PostGIS, pgvector, pg_jsonschema, pgmq, pg_cron y pgTAP reales— está enumerado en `INSTALACION-MODELO-DATOS.md` §6.2.

**Diez bugs encontrados y corregidos (INC-50 a INC-59)**, nueve de ellos invisibles a cualquier revisión documental: un orden de lotes imposible de aplicar (`app_rol` necesitaba un enum del lote siguiente), una columna generada rechazada por usar `convert_to()`, que es STABLE; una función `language sql` que resolvía una tabla inexistente en tiempo de creación; un guardia de rol que bloqueaba al propio seed; un `revoke` en bloque que dejaba las políticas RLS sin poder invocar sus helpers; un `case` sin cast a enum que rompía la verificación pública en el primer llamado; y una expresión regular mal escapada que habría aceptado códigos de infracción inválidos **en silencio**.

**Pendiente inmediato**: arrancar Docker Desktop y correr `supabase db reset` + `supabase test db` (pasos 2 y 3 de la guía). Después: `project_ref`, `db push`, secretos en Vault y clave Ed25519.

### 2026-09-04 (tarde) — PixelGuard (CA-001) evaluado; modelo a v3c

**Petición del usuario**: verificar si `docs/modelo-datos-pixelguard.md` está alineado con lo construido y si sirve para implementar el modelo de datos y el sistema de fraude.

**Veredicto** (completo en `docs/arquitectura/analisis-pixelguard.md`): **buen motor de scoring, mal modelo de datos para el reto — y lo dice él mismo**. Sus 6 GAPs declarados son, una a una, capacidades que la rúbrica puntúa. La alineación conceptual es alta (mapeo casi 1:1, bandas 40/70 idénticas), pero no puede coexistir con el modelo v3: colisionan `configuraciones` y `evidencias` con formas incompatibles.

**Decisión del usuario: opción B** — PixelGuard aporta el motor de inferencia, QTPillo la persistencia. Contrato de integración en `docs/arquitectura/contrato-motor-antifraude.md`, con el mapeo de 6 señales a 17, qué escribe en cada tabla y en qué orden, y un checklist de migración de 16 puntos.

**Tres ideas adoptadas** (migraciones aditivas 04c y 05b; no tocan ninguna de las 22 anteriores):
1. `scores.probabilidad_plagio` separada del score de fraude — reciclar no es falsificar, y son dos acusaciones con consecuencias distintas. Un trigger la recomputa desde las señales: no se puede registrar un plagio inventado.
2. `origen_dato` (real/simulado) en `analisis` y `contexto_reporte`, con **default `simulado`** a propósito: olvidarlo solo puede dejar fuera de las métricas una corrida real, nunca meter dentro una simulada. Las vistas de métricas filtran a `real` y la vista nueva `v_cobertura_metricas` responde «¿están vacías porque no hay datos o porque todos son simulados?».
3. `confianza` por medición en `senal_detalle.v1` — eje independiente del puntaje.

**Seis defectos de PixelGuard documentados, dos demostrados con una calculadora**: (a) `hash_sha256 UNIQUE` hace que el reenvío exacto —el fraude más simple— produzca una violación de restricción en vez de un score de plagio, sin dejar expediente; (b) su hash-chain concatena sin delimitadores y **colisiona** (un evento de evidencia y uno de evaluación con el mismo uuid dan el mismo hash), y sin `secuencia` **borrar el último eslabón deja la cadena verificando**; además no tiene RLS, el consentimiento va por versión de texto en vez de por hash, el índice IVFFlat con `lists=100` está mal dimensionado para una tabla que arranca vacía, y `TipoSenal` como enum cierra el ensemble.

**Hallazgo de entorno (INC-61)**: psql en Windows toma `client_encoding` del codepage de la consola y **el valor cambia según cómo esté redirigida la salida** — el mismo comando pasa escribiendo a un fichero y falla escribiendo a `/dev/null` con «WIN1252 no tiene equivalente en UTF8». Los 24 archivos son UTF-8 válidos; hace falta `PGCLIENTENCODING=UTF8` antes de cualquier `psql -f`. Documentado en `INSTALACION-MODELO-DATOS.md` §7. Con `supabase db reset` no ocurre: la CLI usa su propio driver.

**Estado**: 24 migraciones aplican en orden con 0 errores e **idempotentes en 3 pasadas bajo la invocación estricta**; seed idempotente; los tres smoke sin errores. Inventario: 32 tablas, 10 vistas, 25 enums, 17 señales. Sigue pendiente la pasada real con `supabase db reset` (Docker, GAP §4).

### 2026-09-04 (noche) — corrección de enfoque sobre PixelGuard, modelo a v3d, limpieza del repo y primer commit

**Corrección del usuario**: `modelo-datos-pixelguard.md` no era un sistema alternativo a evaluar, sino **la lista de campos que va a usar el detector**; la tarea era adaptar el modelo para que todos tuvieran sitio. El análisis anterior (opciones A/B/C, «doble cadena de custodia») partía de una premisa equivocada y se retiró.

**Cotejo campo por campo (58 campos)**: 47 ya tenían columna o clave JSON equivalente; **4 no tenían dónde caer y se añadieron** en la migración `000650_captura_declarada` y en `000760`: `reportes.origen_captura` (enum `camara_directa | galeria | desconocido`, único insumo de la señal `captura_en_vivo`, que hasta entonces no tenía columna de entrada), `reportes.fingerprint_dispositivo` (hash 16-64 hex, para el frente de duplicados por dispositivo), `reportes.reporte_externo_id` (correlación con Innti) y `scores.probabilidad_fraude` (columna generada `(100 − score)/100`, la forma 0-1 que consume el detector sin romper el score 0-100 del expediente). 6 campos se modelan **distinto a propósito** y el motivo quedó escrito en `modelo-datos.md` §15.15.4 (PII en la cadena, hash sin secuencia, `UNIQUE` sobre el hash de la imagen, enum cerrado de señales, IVFFlat, consentimiento por versión). 1 se renombró. Cobertura final: 58/58. El modelo pasa a **v3d** (§15.16); `origen_captura` entra en el payload canónico de custodia.

**INC-62** (encontrado al re-verificar idempotencia): `crear_reporte` había quedado definida en dos migraciones con firmas distintas (11 y 14 parámetros); al re-aplicar, PostgreSQL conservaba las dos sobrecargas y la llamada era ambigua. Corrección: una sola definición final en `001500`, precedida de `drop function if exists` con la firma vieja, y las columnas nuevas en `000650`, antes de la función. Regla derivada: **una función pública se define una sola vez, en la última migración que la toca**.

**Limpieza del repositorio** (petición del usuario: «documentación innecesaria bórrala o unifícala»):
- Borrados `docs/sistema-antifraude-definicion.md` y `docs/anti-fraude-foto-deteccion-aprendizaje.md`: su contenido está íntegro en `docs/arquitectura/sistema-antifraude.md`.
- Borrado `docs/modelo-datos-pixelguard.md`: sus 58 campos están cubiertos en el modelo (§15.15-§15.16) y su interfaz de escritura en `contrato-motor-antifraude.md`.
- Borrado `docs/arquitectura/analisis-pixelguard.md`: era un análisis puntual con el enfoque descartado; lo que sigue vigente (defectos demostrados, motivos de no adopción) vive en `modelo-datos.md` §15.15.4.
- Borrada `docs/sdd/reto1-modelo-datos/versiones/` (v1, parciales de la v2, ~7.000 líneas): borradores superados por el documento maestro; el rastro de la reorganización está en esta bitácora (entrada del 2026-09-03 tarde).
- Retirados dos `.gitkeep` de carpetas que ya tienen contenido. `README.md` reescrito como punto de entrada (estado, mapa de documentos, reglas). `packages/contracts/README.md` actualizado (16 esquemas).
- Quedan en `docs/`: `HANDOVER.md`, `INSTALACION-MODELO-DATOS.md`, `Guia_Marca_Quipux.md` (fuente normativa de marca), `arquitectura/` (4 documentos) y `sdd/reto1-modelo-datos/` (explore, spec, tasks).

**Verificación final antes del commit** (arnés PG17 local, invocación estricta con `PGCLIENTENCODING=UTF8`): 25 migraciones en orden con 0 errores, idempotentes en 3 pasadas, seed idempotente, smoke 1/2/3 sin errores, `crear_reporte` con una sola firma. Inventario: 32 tablas, 10 vistas, 26 enums, 17 señales.

**Primer commit** en `main` (`50e5767`, 87 archivos, 18.459 líneas) con todo lo anterior; un segundo commit añade `.gitattributes` (LF uniforme). Comprobado que el índice **no** incluye `.claude/`, `CLAUDE.md`, `.env`, `supabase/.temp/` ni pesos de modelos. Sin remoto todavía: añadirlo es el paso 7 de §10.

**Pendiente inmediato**: Docker Desktop → `supabase start && pnpm db:reset && pnpm db:test && pnpm db:types` (convierte «verificado sobre un arnés» en «verificado») → segundo commit con `database.types.ts`. Después `project_ref` y `db push`.

### 2026-09-05 — repositorio publicado en GitHub

- Repo remoto creado por el usuario con la cuenta **EZK3R3**: `https://github.com/EZK3R3/QTPillo`, **privado**, rama por defecto `main`. `gh` quedó con dos cuentas (EZK3R3 activa, ElectusIA inactiva); los push a github.com usan la activa (`gh auth switch --user ...` para cambiar).
- Verificado tras el push: `main` local y `origin/main` en el mismo commit (`649812c`), árbol de trabajo limpio, 88 archivos publicados, y en el árbol remoto **no** aparecen `.claude/`, `CLAUDE.md`, `.env`, `supabase/.temp/` ni claves.
- Nota: los dos commits llevan como autor `hector.medina@quipux.com`, correo **no vinculado** a la cuenta EZK3R3, así que GitHub los muestra sin perfil. Se arregla añadiendo ese correo a la cuenta (Settings → Emails) o, si se prefiere otro correo, con `git config user.email` para los commits futuros. No hace falta reescribir historia.
- Pendiente: invitar al compañero como colaborador; después, el paso 0a-0b de §10 (Docker y la pasada real con Supabase).
