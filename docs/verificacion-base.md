# Verificación de la base de desarrollo

Alcance: verificación de la base de datos: esquema de persistencia, contratos, permisos, arquitectura compartida y herramientas locales. La aplicación web y sus pruebas se describen en [arquitectura/web.md](arquitectura/web.md).

## Hallazgos corregidos

| Hallazgo | Protección vigente | Evidencia |
|---|---|---|
| Worker podía reescribir campos del expediente y de la cola | Grants UPDATE por columna; cierre y duplicado por funciones autorizadas | Lote 25, prueba 17 |
| Ciudadano podía proporcionar campos de control de la ingesta | INSERT limitado a columnas de entrada; defaults y hechos asignados por servidor | Lote 25, pruebas 03/07/17 |
| Perfil retirado o sus modelos podían cambiar resultados históricos | Definición de perfiles publicados y retirados, asociaciones y modelos protegidos por triggers | Lote 25, pruebas 14/17 |
| Worker leía configuración vigente distinta de la fijada al encolar | `perfil_por_id(perfil_ejecucion_id)` para ejecutar y reproducir corridas | Lote 25, prueba 17 |
| Referencias válidas podían apuntar a otro reporte | FK compuestas y validaciones de pertenencia; decisión contra score vigente | Lote 25, pruebas 08/17 |
| Motivo libre de acceso podía introducir datos personales en custodia | Códigos cerrados: consulta, revision, analisis, mcp, verificacion_integridad | Lote 25, prueba 17 |
| Puntero de clasificación podía cambiar tras decisión humana | Worker solo lo modifica durante `en_analisis`; triggers propietarios aplican decisión | Lote 25, prueba 17 |
| Credenciales de ejemplo permitían login si no se rotaban | Lote 25 anula ambas contraseñas; provisionar después del despliegue | Migración y guía de instalación |
| CHECK SQL eran subconjuntos laxos del contrato compartido | 21 CHECK generados desde contratos, verificación de divergencias y fixtures completas | Lote 26, prueba 18, pruebas Python |
| NeuroCNT podía mezclar UUID válidos con valores de otra entrada | Comparación exacta de hechos, catálogo, imágenes y fragmentos, pertenencia y soportes obligatorios | Lote 28, prueba 19 |
| Reintentos podían duplicar fases o confirmar resultados con posesión antigua | Paso estable, intento, token y lease; cierre por RPC con resultados calculados por servidor | Lote 28, prueba 19 |
| Snapshots nuevos podían sobrevivir a la purga del expediente | Anonimización privilegiada de textos/trazas preservando hashes y relaciones | Lote 30, prueba 21 |
| Arnés podía anunciar éxito con fallos o TAP incompleto | Retorno no exitoso, comprobación de plan y proceso, exportación de fixtures JSON | `test_tap.py`, `run.sh`, checker de contratos |
| La retención no podía anular el motivo de un expediente ya decidido | `decisiones_append_only()` admite una única excepción unidireccional: el owner anula `motivo` hacia null sobre un reporte elegible por una política de purga activa; el hash del motivo permanece en la cadena | Lote 45, pruebas 08 y 10 |
| Los CHECK de contrato rechazaban toda caja de detección válida | Los esquemas que llegan a un CHECK usan la forma que aplica `pg_jsonschema` (semántica draft-7): tupla como `items` de un solo esquema con `minItems`/`maxItems`, sin `prefixItems` ni `items` booleano; la validación posicional que eso no expresa la hace SQL (`neurocnt_visual_salida_bbox_positiva`) y `check_contracts` rechaza esas palabras clave | Lote 46, pruebas 32 y 33, DA-37 |
| Una columna de hecho fechada con el reloj de la transacción rechazaba recuperaciones legítimas | Las seis columnas de hecho de NeuroCNT llevan default `clock_timestamp()` y la guarda compara instantes del mismo reloj con ±1 s en los dos extremos | Lote 47, prueba 19 |

Revisión independiente: SQL y contratos revisados por agentes con responsabilidades separadas; correcciones principales reproducidas con pruebas que fallaban antes y pasaban después. La revisión no prueba todas las carreras concurrentes posibles.

## Gates

| Gate | Ejecución | Resultado |
|---|---|---|
| Base compartida | `pnpm verify` | Documentación/TOML/fronteras, 44 esquemas con sus CHECK y fixtures, Pydantic y OpenAPI (7 rutas) sin deriva, 421 pruebas de contratos con 10 subtests, 528 pruebas de dominio, API, simulador e `infra/supabase-remoto` (`--import-mode=importlib -m "not integracion"`) y 3 del lector TAP |
| PostgreSQL local, orden estándar | `PGPASSWORD=<local> pnpm db:harness:test` | 49 migraciones ×3 y seed ×2 sin error; `TOTAL ok=2331 not_ok=0 archivos con fallos=0` sobre los 35 archivos pgTAP |
| PostgreSQL local, orden del remoto | `HARNESS_ORDEN=remoto HARNESS_REMOTO_ULTIMA=20260915001200 HARNESS_REMOTO_OMITIDAS= PGPASSWORD=<local> pnpm db:harness:test` | `TOTAL ok=2331 not_ok=0`; misma huella del catálogo que el orden estándar |
| Simulador contra el arnés | `bash infra/pg-harness/run.sh --keep` y `QTPILLO_TEST_PG_URL=… pytest services/simulador/tests/test_integracion_arnes.py -m integracion` | 3 aprobadas: corrida `simulado` completada, reporte `en_revision` con número, `verificar_cadena()` íntegra, rol sin EXECUTE sobre `tomar_analisis` |
| Supabase real | `bash scripts/pgtap_remoto.sh` contra `qtpillo-development` | Los 35 archivos con PostGIS, pgvector, `pg_jsonschema`, `pg_cron` y `pg_net` reales: `REMOTO TOTAL ok=2331 not_ok=0 archivos con fallos=0`; `34_decisiones_canal_api.sql` 62 aprobadas y 0 fallos |
| Licencias | inventario del entorno `uv` | 74 distribuciones, ninguna GPL ni AGPL; LGPL solo `psycopg` ([decisiones.md](arquitectura/decisiones.md) DA-24) |
| Supabase local con Docker | `supabase start`, `supabase db reset`, `supabase test db` | No ejecutado: Docker Desktop no responde en esta máquina; el gate equivalente son las dos filas anteriores |
| CI | `.github/workflows/base.yml` | Configurado para la base, Supabase real y la web (`lint`, `check`, `test`, `build`); ejecución remota no comprobada |

El arnés valida los JSON persistidos antes de cada rollback con `jsonschema` y omite las pruebas negativas de `pg_jsonschema` y las comprobaciones que dependen de una extensión real; esas mismas aserciones sí se ejecutan contra Supabase. No confundir la validación de datos desde Python con verificar el rechazo de una escritura dentro de PostgreSQL.

## Verificación en Supabase — 2026-09-15

Las 49 migraciones están aplicadas en `qtpillo-development` (ref `tbfavkyhghnxzjtbtedt`) por cuatro `db push` de la persona designada, cada uno precedido de `migration list` y de un `db push --dry-run` cuya lista coincidió con la esperada. El historial local y el remoto coinciden, sin versiones desalineadas.

| paso | comando | resultado |
|---|---|---|
| Historial previo | `supabase migration list` | 31 aplicadas, última `20260910000100`; pendientes `20260909000099` y las 15 versiones de los lotes 32 a 45 |
| Ensayo del push 1 | `supabase db push --dry-run --include-all` | la lista exacta esperada: `20260909000099` y los lotes 32 a 45 |
| Push 1 | `supabase db push --include-all` | 46 migraciones locales = 46 remotas; los CHECK del lote 44 se validaron contra las filas existentes (ninguna con `detecciones`) |
| Push 2 | `supabase db push` | una sola versión, `20260915001100` (lote 46); 47 = 47, última `20260915001100` |
| Push 3 | `supabase db push` | una sola versión, `20260915001200` (lote 47); 48 = 48, última `20260915001200` |
| Ensayo del push 4 | `supabase db push --dry-run` | una sola versión, `20260916000100` (lote 48, `registrar_decision_api`) |
| Push 4 | `supabase db push` | 49 locales = 49 remotas, última `20260916000100`; el lote solo crea una función y sus grants, sin tocar filas ni CHECK |
| Historial final | `supabase migration list` | 49 locales = 49 remotas, 0 desalineadas |
| pgTAP remoto (hasta el push 3) | `bash scripts/pgtap_remoto.sh` | `REMOTO TOTAL ok=2262 not_ok=0 archivos con fallos=0` con 34 archivos. Secuencia por push: 2.105 aprobadas y 3 fallidas en 8 archivos tras el push 1; 2.191 y 0 con 2 archivos abortados tras el push 2; 2.258 y 2 sin abortos tras el push 3; 2.262 y 0 al corregir las dos aserciones que esperaban el SQLSTATE de un trigger donde responde el CHECK de esquema (`23514`) |
| pgTAP remoto (tras el push 4) | `bash scripts/pgtap_remoto.sh` | `REMOTO TOTAL ok=2331 not_ok=0 archivos con fallos=0` con 35 archivos; `34_decisiones_canal_api.sql` 62 aprobadas y 0 fallos, con el EXECUTE de `registrar_decision_api` cerrado a todos los roles salvo `qtpillo_api` y las contraseñas SCRAM reales de los tres roles de servicio. `12_seeds_normativos.sql` comprueba que ninguna migración siembra `claves_firma`: toda clave existente (hoy, la operativa `api-custodia-2026-09`) tiene su `clave_firma.registrada` en `auditoria_log`, es decir, la registró la administración |
| Huella del catálogo | `psql -f infra/pg-harness/huella_catalogo.sql` contra el remoto (876 líneas) y `diff` contra la del arnés con las 49 migraciones (819 líneas) | los objetos definidos por las migraciones son idénticos (`registrar_decision_api` con `acl=qtpillo_api:EXECUTE` en ambos). Las 205 líneas de diferencia provienen de lo que fija Supabase alojado y el arnés no reproduce: el ACL de `storage.objects` para `anon` y `authenticated`, y los privilegios por defecto del rol `postgres` en `public` (`pg_default_acl`), que dan a `service_role` USAGE sobre el esquema, todos los privilegios sobre tablas y vistas y EXECUTE sobre 75 de las 112 funciones `public` que no lo revocan explícitamente. No añade riesgo: `service_role` elude la RLS por diseño y solo vive en los adaptadores de Storage; la convención de revocarlo rige para las funciones nuevas. `huella_catalogo.sql` no captura restricciones CHECK: una migración que solo cambia un CHECK deja huella idéntica y se evidencia con `pg_get_constraintdef` |
| Advisors | `get_advisors` de seguridad y de rendimiento (Management API) | 0 ERROR en los cuatro push. Total 207 → 197 → 195 → 195: la 48 no añade hallazgos. Tras el push 4: seguridad 87 (85 WARN y 2 INFO: `auth_allow_anonymous_sign_ins` 57, `authenticated_security_definer_function_executable` 23, `anon_security_definer_function_executable` 3, `extension_in_public` 1, `auth_leaked_password_protection` 1, `rls_enabled_no_policy` 2 INFO) y rendimiento 108 (10 WARN `multiple_permissive_policies`; 98 INFO: `unindexed_foreign_keys` 71, `unused_index` 27). Los WARN son preexistentes (funciones `SECURITY DEFINER` ejecutables por `authenticated`, inicios de sesión anónimos habilitados, `pg_net` instalada en `public` y protección de contraseñas filtradas desactivada); `registrar_decision_api` no aparece porque solo la ejecuta `qtpillo_api` |
| Tipos | `supabase gen types typescript --linked --schema public --schema antifraude` | `packages/contracts/generated/database.types.ts` regenerado tras cada push; coincide con el remoto. Un cambio de default o de CHECK no altera el tipo, así que el diff del push 3 es vacío; el del push 4 añade `registrar_decision_api` a `Functions` |
| Humo de la API contra el remoto | API local con `.env.api.local` y sesión real del validador, sin escrituras | `GET /v1/salud` 200; `GET /v1/verificar/QTP-0000-000000` 404 `expediente_no_encontrado`; `GET /v1/evidencias/<uuid>/url?motivo=auditoria_custodia` 404 `evidencia_no_encontrada`; `POST /v1/reportes/<uuid>/decisiones` sin token 401 `token_invalido`, con validador 404 `reporte_no_encontrado` (el JWT verificado por JWKS llegó como claims a `registrar_decision_api` en el remoto) y con cuerpo inválido 422 `contrato_invalido`; todo `application/problem+json`. `test_integracion_remota.py` (5 pruebas) espera expedientes simulados |
| Auth | `PATCH https://api.supabase.com/v1/projects/<ref>/config/auth` y `GET` posterior | HTTP 200 con `site_url = http://localhost:4200`, `uri_allow_list = http://localhost:4200,http://localhost:4200/**` y `mailer_otp_length = 6`; ninguna otra clave cambió |
| Auth: plantillas y asuntos | mismo endpoint, campos `mailer_templates_*` y `mailer_subjects_*` | HTTP 400: el plan gratuito con el proveedor de correo por defecto no admite modificarlos. Los correos remotos salen con la plantilla y el asunto por defecto, solo con el enlace |
| Deriva del reloj | `select clock_timestamp() - now()` tras recorrer el pooler | 87 ms al inicio de la transacción y 2,9–3,0 s tras 30 viajes: `now()` no sirve para fechar una columna de hecho |
| Verificación estructural | `pnpm verify` | aprobado: 421 pruebas de contratos con 10 subtests y 528 de dominio, API, simulador e `infra/supabase-remoto` |

Lo que solo acredita el arnés, porque el remoto aplica cada migración una vez y no recibe el seed: la idempotencia de las 49 migraciones en tres pasadas, la del `seed.sql` de demostración en dos, y la igualdad de la huella del catálogo entre el orden de `db reset` y el orden de `db push --include-all`. Lo demás que antes era exclusivo del arnés está acreditado en Supabase: geofence y mapa de calor con PostGIS, `vector(768)`, los rechazos de los CHECK de contrato con `pg_jsonschema`, los cuatro jobs de `pg_cron` y los permisos efectivos sobre las funciones. Las plantillas y los asuntos de correo de Auth en español no están acreditados en ninguno de los dos entornos: rigen en local por `supabase/config.toml` y en el remoto exigen un SMTP propio.

## Límites y puesta en marcha

- NeuroCNT: falta probar consumidores simultáneos y recuperación de lease vencido con procesos reales; se verificaron toma única, rotación de token, reintentos finitos y rechazo de escritura sin posesión. Los adaptadores de red/inferencia y métricas nuevas corresponden al runtime pendiente.
- Los stubs del arnés no demuestran geofence, vecinos, servicios de red ni autorización a través de HTTP; esas garantías se acreditan con la corrida remota. Lo que sigue sin gate propio es Storage con objetos reales, la autorización a través de PostgREST y una prueba de integración de servicios, que el despliegue requerirá.
- Los tipos TypeScript de base se generan con `supabase gen types … --linked` contra el proyecto real; no se fabrican a partir de stubs ni se editan a mano.
- La ejecución concurrente de la cola y la recuperación de un lease vencido con procesos reales necesitan el worker; hoy se prueban con transacciones dentro de un mismo clúster.
- Catálogos con fuente pendiente, plazos legales y licencias/versiones de modelos siguen marcados para validación del equipo. El perfil inicial es heurístico; no representa probabilidad de fraude calibrada.
- Para iniciar código: seguir `desarrollo.md`; primero PixelGuard con fixtures, luego worker. En NeuroCNT, cada respuesta, sus hijos y el cierre de fase se confirman juntos; los checkpoints cerrados se reutilizan al reintentar. Verificar concurrencia, posesión de la corrida e idempotencia en la implementación del worker.

## Limpieza

Los documentos normativos describen el estado actual. La planificación técnica histórica `RoadmapReto1.md` se retiró después de conservar requisitos y decisiones vigentes en sus documentos canónicos. Se mantienen la fuente oficial `LineamientosTecnicos.pdf` y la guía de marca, porque aportan información primaria. Las versiones de JSON Schema identifican contratos, no borradores obsoletos.

Los archivos personales del asistente, entornos, caches, credenciales y pesos siguen ignorados por Git. Las migraciones correctivas se conservan: eliminarlas invalidaría el orden reproducible del modelo.

La integración NeuroCNT consolida las cuatro propuestas originales en [arquitectura/neurocnt.md](arquitectura/neurocnt.md). Se retiraron los originales tras preservar contratos, persistencia, límites de seguridad y secuencia de implementación; los README y la arquitectura general apuntan al flujo vigente.
