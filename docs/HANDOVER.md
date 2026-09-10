# HANDOVER — QTPillo

Documento vivo para personas y agentes. El estado se actualiza en sitio; la bitácora conserva sesiones. La arquitectura normativa no narra versiones anteriores.

## 1. Entrada al proyecto

Leer [desarrollo.md](desarrollo.md) para reglas, fuentes de verdad y secuencia de implementación; [requisitos.md](requisitos.md) para aceptación del reto. Entrega prevista: 29 de septiembre de 2026; equipo de dos personas.

## 2. Estado actual — 2026-09-10

| Pieza | Estado |
|---|---|
| Persistencia | **31 migraciones** en `supabase/migrations/`: 49 tablas, 36 enums, 10 vistas, 91 funciones, 189 políticas RLS y 4 jobs. El lote 31 corrige el ACL heredado por Supabase alojado (EXECUTE predeterminado a `PUBLIC`/`anon`/`authenticated`) y fija una lista explícita de RPC permitidos. Evidencia y comandos en [VERIFICACION-SUPABASE-2026-09-10.md](VERIFICACION-SUPABASE-2026-09-10.md). |
| Contratos | 28 JSON Schema, 28 CHECK canónicos generados (21 base +7 NeuroCNT); checker de divergencias y fixtures completas. |
| Pruebas | **22 archivos pgTAP**: **1.209 aserciones ejecutadas aprobadas +42 omitidas explícitamente** (sin fallos) sobre el arnés local con 30 migraciones ×3 y seed ×2; el archivo 22 añade regresión contra el ACL real. Las pruebas se ejecutan también con `psql` sobre el proyecto `qtpillo-development` (PostgreSQL 17.6, PostGIS 3.3.7, pgvector 0.8.2, pg_jsonschema 0.3.3, pgcrypto, pg_cron, pg_net). Historial de hallazgos en [verificacion-base.md](verificacion-base.md); informe del gate real en [VERIFICACION-SUPABASE-2026-09-10.md](VERIFICACION-SUPABASE-2026-09-10.md). 20 pruebas Python de contratos y 3 del lector TAP aprobadas. |
| Python | `uv` instalado, seis miembros de workspace instalables; `uv.lock` fija dependencias. `python -m uv sync --frozen --all-packages --all-extras` reproduce el entorno. |
| Tipos | `packages/contracts/generated/database.types.ts` generado desde el proyecto `qtpillo-development` por `supabase gen types`. No se reconstruyó manualmente ni desde stubs. El resto del directorio (`schemas/`, `examples/`, `openapi/`) sigue con sus reservas; la publicación de `OpenAPI`/`Pydantic` corresponde a los changes de API, worker y MCP. |
| Aplicación | Esqueleto físico de API, worker, MCP, web y paquetes de negocio, con módulos de reserva y carpetas de pruebas; [mapa de componentes](arquitectura/estructura-componentes.md). Sin lógica, frameworks nuevos ni servicios arrancables. El código funcional empieza por PixelGuard. |
| Automatización | `pnpm verify` valida la base. Workflow de GitHub para verificación estática y Supabase real creado; su ejecución remota no fue comprobada en esta sesión (`gh run list` devolvió HTTP 404 con la identidad CLI disponible). |
| Documentación para agentes | `docs/desarrollo.md` es compartida y versionada; no hace falta un kit personal para conocer estándares y fronteras. |
| Git | Base canónica integrada y publicada en `origin/development`, rama principal de integración y base de nuevos desarrollos. Merge `ead3a20`, retrospectiva `24d86f1`; aporte del compañero en `b5569f6` conservado como histórico y evaluado en [REVISION-DEVELOPMENT-2026-09-10.md](REVISION-DEVELOPMENT-2026-09-10.md). `main` sigue en la base anterior. El siguiente cierre se construye sobre esta misma `development`, ya con el gate real y el lote 31. |

## 3. Decisiones operativas

- `development` concentra la integración del equipo. Las nuevas tareas parten de su versión actualizada y registran el SHA; diagnósticos históricos no cambian el contrato canónico.

- Monorepo pnpm + uv; `packages/*` no depende de `services/*`. PixelGuard mide; el worker persiste. API/MCP comparten casos de uso en dominio.
- Dos esquemas: `public` (expediente, custodia, catálogos y cola), `antifraude` (perfiles, señales y resultados).
- Cola en `analisis`, con `SKIP LOCKED`, backoff y latido. Cierre por `completar_analisis(id)`; duplicado por `marcar_reporte_duplicado(id, original_id)`. Sin UPDATE general del worker.
- La corrida carga `perfil_por_id(perfil_ejecucion_id)`, incluso retirado. `perfil_vigente()` consulta el publicado actualmente; no sustituye el perfil fijado.
- Perfiles publicados, asociaciones y definición del modelo referenciado son inmutables. Nuevas versiones requieren nuevas filas/perfil.
- Score por evidencia y agregación mínimo con consenso; score distinto de probabilidad sin calibración. La IA no aprueba: decide una persona.
- Referencias entre resultados y decisiones deben pertenecer al mismo reporte; el ciudadano no controla hechos del servidor ni recibe score interno.
- NeuroCNT reemplaza el diseño de clasificación directa por VLM: hechos visuales tipados → fuentes institucionales verificadas → candidatas sustentadas. Los formatos históricos siguen compatibles.
- Los subtrabajos NeuroCNT tienen token y lease, pasos estables y cierre por fase. La retención borra snapshots y textos manteniendo hashes, relaciones y custodia.

## 4. Pendientes externos y límites

| Pendiente | Consecuencia / acción |
|---|---|
| Docker Desktop no responde | `supabase start`, `supabase db reset` y `supabase test db` siguen sin correr Localmente; los gates con extensiones reales se ejecutan con `psql` contra `qtpillo-development` mientras Docker esté ausente. |
| Proyecto remoto | `qtpillo-development` (ref `tbfavkyhghnxzjtbtedt`, región `us-east-2`, PostgreSQL 17.6) queda instalado con los lotes 01–31 según [VERIFICACION-SUPABASE-2026-09-10.md](VERIFICACION-SUPABASE-2026-09-10.md). Los siguientes cambios se aplican con `supabase db push` desde la persona designada; ningún otro proyecto está autorizado. |
| Tipos DB generados | `packages/contracts/generated/database.types.ts` proviene del proyecto real. No se regenera desde stubs ni se reescribe a mano; volver a `supabase gen types` cuando cambien las migraciones. |
| Catálogos normativos y retención | Mantener marcadores de fuente pendiente/verificado=false hasta confirmar decretos, textos legales y plazos con el equipo. |
| Modelos de inferencia | Resolver marcadores de versión/licencia y probar recursos antes de integrar detectores. No instalar pesos ni asumir calibración a partir del perfil heurístico. |
| Pruebas del worker | Probar concurrencia real, posesión del intento, persistencia atómica, caída/reintento e idempotencia al implementar el servicio. |
| Colaborador GitHub | Invitación pendiente del usuario del compañero; no se envió ninguna invitación. |

## 5. Cómo retomar

1. Leer `desarrollo.md`, arquitectura y README de PixelGuard.
2. Ejecutar `python -m uv sync --frozen --all-packages --all-extras` y `pnpm verify`.
3. Implementar PixelGuard con fixtures de señales, vetos, omisiones y multiimagen; validar `resultado_antifraude.v1`.
4. Implementar worker con el perfil fijado y los RPC de cola. En NeuroCNT, el manifiesto se confirma antes de red y cada respuesta, hijos y cierre viajan juntos. Los checkpoints cerrados sobreviven al reintento; el worker reutiliza paso_clave e ID, mantiene token y latido.
5. Continuar API/dominio, NeuroCNT, PWA y MCP según el orden de arquitectura y [neurocnt.md](arquitectura/neurocnt.md). El gate real de Supabase precede a la integración/despliegue.

Memoria: el proyecto se autodetecta como `qtpillo`; las referencias históricas del traspaso a `quipux` no devolvieron contexto en esta sesión. Los documentos versionados son suficientes para recuperar decisiones.

## 6. Instalación y verificación

[instalacion.md](instalacion.md) explica Docker, arnés y remoto. `pnpm verify` comprueba la base; `db:harness:test` requiere Python con `jsonschema`. El arnés solo acepta bases locales desechables, pero modifica roles globales del clúster: usar PostgreSQL de desarrollo dedicado.

## 7. Cambios de base

Crear migración correctiva nueva; acompañarla con pruebas y documentación. Nunca editar una aplicada. Los catálogos son migraciones de datos; seed es demo. Una persona ejecuta `db:push:dry`, revisa el historial y luego `db:push` sobre el proyecto del reto. Sin SQL Editor ni DDL/DML remoto ad hoc.

## 8. Credenciales

El lote 25 anula contraseñas anteriores de `qtpillo_worker` y `qtpillo_api`: provisionar credenciales distintas y seguras después de migrar. JWT del usuario para acciones propias; roles limitados para servicios. `service_role` solo en adaptadores Storage: descarga/derivadas del worker, firma de URLs auditadas en API y retención. Nunca usarlo para consultas a tablas ni enviarlo a PWA/MCP. Vault, `.env` y claves privadas quedan fuera de Git.

## 9. Distribución sugerida

Persona A: captura, auth y backoffice. Persona B: motor, worker, API, custodia e integración. Ambos: dataset, aceptación, licencias, fuentes normativas y entrega. Las tareas de agentes deben indicar archivos, contrato y prueba de aceptación; no requieren conservar conversaciones anteriores.

## 10. Bitácora (append-only)

### 2026-09-03 a 2026-09-05 — planeación, primer modelo y publicación (resumen)

- Ciclo SDD `reto1-modelo-datos`: exploración de `LineamientosTecnicos.pdf` y `RoadmapReto1.md`, verificación de la plataforma Supabase, propuesta, especificación, diseño y plan; scaffolding del monorepo y del kit de agentes `QTPILLO-*`.
- Primer modelo de datos escrito en 25 migraciones y 15 pruebas pgTAP, verificado sobre un arnés PostgreSQL 17 local porque Docker Desktop no arranca; 13 defectos encontrados solo al ejecutar el SQL (lección: SQL no ejecutado no está listo).
- Integración de la investigación anti-fraude (7 frentes, 17 señales, pesos de dos niveles, vetos, calibración) y del sistema de diseño de marca.
- Primer commit y publicación en `https://github.com/EZK3R3/QTPillo` (privado).

### 2026-09-08 — modelo de datos canónico, arquitectura de módulos e integración del motor anti-fraude (IA: sesión directa + 7 subagentes)

**Petición del usuario**: decidir la estrategia de repositorio (monorepo vs submodules), integrar la definición cruzada PixelGuard–QTPillo (cola, perfiles, señales, scores, política de señales, esquemas), y dejar **un único artefacto** del modelo de datos, sin historial de versiones ni de decisiones, con el repositorio limpio para que los agentes arranquen desarrollo.

**Qué se hizo**

- **Arquitectura** (`docs/arquitectura/arquitectura.md`): monorepo con módulos como paquetes del workspace, sin submodule ni subtree (razonado con alternativas); paquetes nuevos `packages/pixelguard` (motor puro), `packages/clasificador`, `packages/dominio`; frontera «PixelGuard mide, QTPillo persiste»; contratos entre módulos; flujo extremo a extremo; identidades por módulo; orden de construcción con agente dueño.
- **Modelo de datos canónico**: 24 migraciones nuevas que reemplazan a las 25 anteriores (borradas). Esquema `antifraude` con `senales_catalogo.politica`, `perfiles_ejecucion` + `perfil_modelos` + `perfil_vigente()`, `senales_antifraude` por evidencia con `estado_evaluacion` y `confianza`, `scores_evidencia`, `scores` con agregación «mínimo con consenso» y `probabilidad_fraude` solo calibrada. Cola en la tabla `analisis` (sin pgmq) con `SKIP LOCKED`, latido, backoff y estado `incompleto`; al completar, la base mueve el reporte. Rol `qtpillo_api` para API/MCP. `dataset_muestras` ampliada para calibración. Perfil de arranque `perfil-2026-09-v1` sembrado.
- **Defecto real del modelo anterior** encontrado al reescribir: `crear_reporte` (SECURITY INVOKER) insertaba en `analisis` sin política ni grant para `authenticated`; la ingesta habría fallado en producción. Ahora existe `analisis_insert_propio`.
- **Contratos**: `resultado_antifraude.v1` (salida del motor), `score_card.v3` (reemplaza v2), `agregacion_multiimagen.v1`; README de contratos explica qué es y qué no es el paquete.
- **Arnés** `infra/pg-harness/` (stubs de plataforma, pgTAP como SQL plano): 24 migraciones en orden, 0 errores, idempotentes en 3 pasadas, seed idempotente; prueba de humo de la cola y del score (caso B: bruto 72 + duplicado 0,96 → 39 descartar; rechazos de `probabilidad_fraude` sin calibración y de agregación incoherente; cadena íntegra con 8 eventos).
- **Documentos**: `modelo-datos.md` reescrito desde las migraciones (sin historial); `sistema-antifraude.md` alineado (agregación multiimagen, política de señales, perfil, cola); nuevos `requisitos.md`, `instalacion.md`; README raíz y de cada módulo; kit `.claude/` actualizado.
- **Borrados**: 25 migraciones anteriores, 15 pruebas anteriores, `INSTALACION-MODELO-DATOS.md`, `contrato-motor-antifraude.md`, `integracion-pixelguard-qtpillo.md`, `docs/sdd/`, `score_card.v2.json`.
- **Pruebas pgTAP**: 16 archivos reescritos para el modelo canónico. Resultado final: **1.066 aserciones, 0 fallos, 0 errores**; las 24 migraciones idempotentes en 3 pasadas y el seed idempotente.
- **Cuatro defectos reales encontrados al ejecutar las pruebas** (ninguno era visible leyendo el SQL), todos corregidos:
  1. `crear_reporte()` es SECURITY INVOKER y llamaba a `emitir_custodia()`, que el ciudadano no puede ejecutar (y no debe: podría forjar eventos). **La ingesta fallaba entera.** Ahora los eventos `reporte_creado` y `evidencia_recibida` los emiten triggers AFTER INSERT, con lo que ningún camino de ingesta puede saltarse la cadena.
  2. `ejecutar_retencion()` no podía anonimizar `auditoria_log` porque el trigger genérico append-only bloquea todo UPDATE: la anonimización obligatoria por ley era imposible. Ahora `auditoria_append_only()` permite solo anular `ip` y `user_agent`.
  3. `registrar_acceso_evidencia()` comparaba `current_user`, que dentro de una función SECURITY DEFINER es el owner: ningún rol de servicio pasaba el filtro y el worker no podía leer una evidencia. Ahora usa el rol efectivo de la conexión.
  4. Los triggers de `configuraciones` se disparaban en orden alfabético, de modo que un JSON de pesos con sumas mal formadas reportaba un error sobre las claves. Se numeraron para fijar el orden de validación.

**Pendiente inmediato**: Docker → pasada real con `supabase db reset` y `supabase test db`; `project_ref`; `uv`; change `reto1-pixelguard`.

### 2026-09-09 — cierre de integridad y base para agentes

- Recuperado el traspaso del 08; conservada la arquitectura aprobada. Correcciones en lotes 25/26, sin alterar las 24 migraciones ya ejecutadas.
- Auditoría de SQL con pruebas de regresión: permisos por columna, perfil por ID e inmutabilidad histórica, FK compuestas, decisión contra score vigente, protección de clasificación humana y motivos de acceso cerrados. Los cinco defectos previos del traspaso permanecen cubiertos; la retención de auditoría incluye su DELETE autorizado.
- Contratos SQL completos, fixtures alineadas y checker determinista; arnés falla ante TAP/SQL incompleto y valida JSON antes del rollback. Pruebas negativas de extensión se identifican como omitidas cuando corre sobre stubs.
- Workspace Python instalado y bloqueado; verificación automática y workflow de Supabase real preparados.
- Publicada guía compartida `desarrollo.md`; documentación alineada a RPC y permisos. Roadmap histórico retirado; contenido relevante absorbido en requisitos/arquitectura. El snapshot de traspaso y el plan de cierre se retiran al consolidarse esta entrada.
- Verificación final: 26 migraciones ×3, seed ×2; 18 archivos pgTAP con 1.108 aserciones ejecutadas aprobadas +28 omisiones explícitas; 558 valores JSON exportados válidos; `pnpm verify` aprobado (13 pruebas de contratos +3 TAP); `git diff --check` sin errores. Límites en `verificacion-base.md`. Docker y proyecto remoto siguen pendientes; no se hizo commit, push ni despliegue.

### Integración NeuroCNT — 2026-09-09

- Analizadas las cuatro propuestas; consolidadas en [arquitectura/neurocnt.md](arquitectura/neurocnt.md) y retirados los documentos sustituidos. README, arquitectura, modelo de datos, contratos y reglas para agentes quedan alineados.
- Lotes 27–30: 14 tablas, catálogos versionados, percepción separada de normativa, snapshots exactos, fuentes habilitadas, candidatas con soportes, posesión/reintentos y retención conservando hashes/custodia. Compatibilidad con clasificaciones humanas e históricas.
- Revisión independiente cerró comparaciones de hechos/catalogálogos/imágenes, identidad de pasos y omisiones explícitas. Las consultas web también contrastan pertenencia y valor de cada hecho.
- Verificado: `pnpm verify`; 21 archivos pgTAP, 1.209 aprobadas +42 omisiones; 629 JSON válidos; migraciones ×3 y seed ×2. Lotes finales 28–30 repetidos ×3 y pruebas 19/21 nuevamente 48/25 aprobadas. `git diff --check` sin errores.
- Pendiente: Supabase real, dos consumidores simultáneos y recuperación de lease vencido con procesos reales, adaptadores de red/inferencia y métricas NeuroCNT. No hay worker implementado ni fuentes/modelo LLM de producción habilitados por este cambio. Sin commit, push o despliegue.

### Publicación Git — 2026-09-09

Autorización del responsable: «commit y push documentado».

- Repositorio: `https://github.com/EZK3R3/QTPillo`; rama de entrega y seguimiento: `chore/cierre-base-canonica` → `origin/chore/cierre-base-canonica`.
- Commit principal: [`0b584c5f8907c8c788e41b0d3935990bd200e783`](https://github.com/EZK3R3/QTPillo/commit/0b584c5f8907c8c788e41b0d3935990bd200e783), `feat: consolidar base canonica e integrar NeuroCNT`. Incluye 134 archivos cambiados: base canónica, NeuroCNT, limpieza, scaffolding y verificación.
- Push ejecutado: `git push -u origin chore/cierre-base-canonica`. `git ls-remote --heads origin chore/cierre-base-canonica` confirmó el mismo hash que `git rev-parse HEAD`.
- Verificación previa: `pnpm verify` nuevamente aprobado y `git diff --cached --check` sin errores. Los resultados SQL completos están en [verificacion-base.md](verificacion-base.md). Se excluyeron entornos, caches y archivos personales del asistente; no se detectaron patrones de credenciales privadas en los archivos preparados.
- Este registro se conserva en un commit documental posterior al principal. Para obtener el cierre exacto: `git log -2 --oneline`; para comprobar sincronización: `git status --short --branch` y `git rev-list --left-right --count HEAD...@{upstream}` (esperado `0 0`).
- GitHub Actions: el workflow se publicó; su resultado remoto no pudo consultarse con `gh run list` (HTTP 404 con la identidad CLI disponible). No se declara CI remoto aprobado.
- Sin merge a `main`, PR ni despliegue de Supabase. Para iniciar desarrollo desde esta entrega: `git fetch origin`, `git switch chore/cierre-base-canonica` y `pnpm verify`; crear las siguientes ramas desde esta base.

### Integración de development — 2026-09-10

- Solicitud: leer la retrospectiva, evaluar el aporte del compañero y hacer commit/merge de la base canónica hacia `development`, elegida como base principal de desarrollo.
- `24d86f1` versiona la retrospectiva. Integración local con dos padres: `b5569f6` (development del compañero) y `24d86f1` (cierre canónico). Publicación de esta integración pendiente; las instrucciones de rama de la entrada anterior son históricas.
- Revisados íntegramente nueve archivos del aporte del compañero. Diagnóstico parcial sobre v3d; no añadió aplicación ni SQL. Dos hashes incorrectos, conteos desconocidos como cero y totales no reconciliados; evidencia y plan en [REVISION-DEVELOPMENT-2026-09-10.md](REVISION-DEVELOPMENT-2026-09-10.md). Una revisión independiente confirmó el dictamen de integración documental con archivo histórico.
- Siete archivos trasladados a `docs/historico/diagnostico-supabase-v3d/`, verificados byte a byte contra `b5569f6`, con advertencia separada. `.gitignore` conserva ambas listas sin duplicar `.opencode/`; retirado el atributo Graphify sin configuración compartida. Corregida la celda del worker que decía perfil vigente por el perfil fijado en la corrida.
- Resultado combinado: `pnpm verify` aprobado (27 documentos, 30 migraciones; 28 schemas/28 CHECK; 20 pruebas +10 subtests; tres pruebas del lector TAP). SQL, contratos, servicios, infraestructura, CI y dependencias idénticos a la rama canónica. Sin nuevo gate SQL, consulta remota, resultado CI remoto ni despliegue.

### Publicación de development — 2026-09-10

- Autorización del responsable: «Aplica todos los cambios y subelos al git para empezar desarrollo».
- Tras `git fetch origin`, `development` tenía cuatro commits por publicar y ninguno remoto pendiente de integrar. `pnpm verify` volvió a aprobar documentación, contratos, 20 pruebas con diez subtests y tres pruebas del lector TAP; `git diff --check` sin errores.
- `git push origin development` publicó el merge `ead3a204767ac5c083af798bd37e74dc0182901e`, avanzando el remoto desde `b5569f6`. Incluye base canónica, retrospectiva, correcciones de integración y diagnóstico histórico con su evaluación.
- Este registro documental acompaña la publicación en un commit posterior. Para retomar: `git fetch origin`, `git switch development`, `git pull --ff-only origin development`, `pnpm verify`; crear la rama de la siguiente tarea desde esta base. Comprobar sincronización con `git rev-list --left-right --count development...origin/development` (esperado `0 0`).
- Sigue pendiente el gate de Supabase real y la implementación de servicios. Publicar Git no constituye un despliegue ni acredita CI remoto aprobado.

### Esqueleto de componentes — 2026-09-10

- Solicitud: crear únicamente las ubicaciones de desarrollo, sin implementar lógica. Trabajo local en `chore/esqueleto-componentes`, desde `development` publicado (`122c4cd`); sin commit/push de esta entrega.
- Creados 37 módulos Python de reserva para PixelGuard, NeuroCNT, dominio, API, worker y MCP. Web con áreas funcionales, UI/clientes y pruebas; contratos con reservas de OpenAPI/ejemplos/generados; infraestructura con reservas de contenedores/despliegue. El [mapa de componentes](arquitectura/estructura-componentes.md) explica los destinos y fronteras.
- Los servicios mantienen `package = false` y no tienen entrada ejecutable. Frontend sin framework elegido, sin endpoints registrados, tipos inventados ni fixtures que aparenten pruebas aprobadas.
- Verificación: AST de los 37 Python con solo docstrings, SQL/schemas/manifiestos/locks/CI/scripts sin cambios, `pnpm verify` aprobado (20 pruebas +10 subtests, tres pruebas del lector TAP), documentación y diff sin errores. Revisión independiente sin defectos concretos. No se ejecutó SQL ni se desplegó nada.

### Cierre del gate real y esqueleto — 2026-09-10

- Solicitud: cerrar el ciclo del modelo de datos a Supabase (`qtpillo-development`), dejar lista la conexión operativa con `engram`, terminar el commit/push a `development` y limpiar archivos temporales del árbol.
- Verificación del proyecto real: `qtpillo-development` (`tbfavkyhghnxzjtbtedt`, `us-east-2`, PostgreSQL 17.6) con 49 tablas / 36 enums / 10 vistas / 189 políticas RLS / 4 jobs / 3 buckets privados; extensiones reales PostGIS 3.3.7, pgvector 0.8.2, pg_jsonschema 0.3.3, pgcrypto, pg_cron, pg_net, Vault; `supabase gen types` produjo `database.types.ts`. Evidencia completa en [VERIFICACION-SUPABASE-2026-09-10.md](VERIFICACION-SUPABASE-2026-09-10.md).
- Migración 31 cierra el ACL heredado por Supabase hospedado (EXECUTE predeterminado a `PUBLIC`/`anon`/`authenticated`); migración 15_storage deja documentada en SQL la limitación de COMMENT ON TABLE sobre `storage.objects`; las pruebas 01 y 06–11/15/17/19/21 usan membresía temporal a `postgres` y acceso a `pgTAP` dentro de cada transacción; test 22 cubre nuevas funciones.
- Limpieza: bitácora personal `docs/superpowers/plans/2026-09-10-esqueleto-componentes.md` borrada, `.gitignore` la marca como personal (Regla #3), y `packages/contracts/generated/.gitkeep` eliminado (directorio ya contiene tipos reales). Numeración 30→31 (migraciones) y 21→22 (pgTAP) sincronizada en README, modelo-datos, instalación y HANDOVER §2/§4.
- Verificación previa al push: `pnpm verify` aprobó 32 documentos, 31 migraciones, 28 schemas / 28 CHECK, 20 pruebas de contratos (10 subtests) y 3 pruebas del lector TAP; `git diff --check` sin errores. Sin secretos ni patrones sensibles en el árbol preparado.
- Memoria: el repositorio se autodetecta como `quipux` para `engram`; la conexión operativa es responsabilidad del kit `.claude/` del asistente (no se versiona, Regla #3). El proyecto `qtpillo` cubre lo mismo y los documentos canónicos sostienen la reanudación si la memoria no responde.
- Autorización del responsable: «commit y push documentado». Publicación en dos pasos según el patrón del historial:
  - Commit principal [`87005e6`](https://github.com/EZK3R3/QTPillo/commit/87005e6dd1fbba6e556dc108a1a6dc484e73d852), `feat: cerrar gate real del modelo y crear esqueleto de componentes`. Fast-forward `122c4cd → 87005e6`. Incluye 89 archivos: gate real, lote 31, ACL, esqueleto de 37 módulos, mapa de componentes, tipos generados y limpieza.
  - `git push origin development` publicó el SHA completo `87005e6dd1fbba6e556dc108a1a6dc484e73d852`; verificado con `git rev-list --left-right --count development...origin/development` (esperado `0 0`) y `git ls-remote --heads origin development` igual al `git rev-parse HEAD`. Este registro documental va en un commit posterior.
- Para retomar: `git fetch origin`, `git switch development`, `git pull --ff-only origin development`, `pnpm verify`; crear la siguiente rama de tarea desde esta base. La rama local `chore/esqueleto-componentes` queda disponible como histórico; el SHA publicado es el de `development`. GH Actions preparado en `.github/workflows/base.yml`; sin CI remoto comprobado en esta sesión (`gh run list` HTTP 404 con la identidad CLI disponible).
