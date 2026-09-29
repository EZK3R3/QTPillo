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
| Un administrador podía escribir `configuraciones`, `perfiles_ejecucion`, `perfil_modelos` y `claves_firma` por PostgREST sin pasar por las RPC auditadas | Sin INSERT, UPDATE ni DELETE de `anon` y `authenticated` sobre las cuatro tablas ni políticas de escritura; la única vía son `publicar_configuracion`, `crear_borrador_perfil`, `publicar_perfil` y `registrar_clave_firma`, que escriben como owner y auditan; la negación es de privilegio (`42501`), anterior a la RLS | Lote 49, prueba 35 |
| El loader de PixelGuard rechazaba el perfil vigente (v9: dos productores para `hora_vs_sol`, `clima_coherente` y `osm_coherente`), así que el worker no podía procesar ninguna corrida; `perfil_vigente()` y `perfil_por_id()` publicaban listas de modelos distintas y la de un perfil retirado cambiaba con cada perfil nuevo | `antifraude.proyeccion_modelos_perfil()` única, compartida por las dos lecturas, con reglas por versión del pipeline del perfil; `timeout_ms` como clave del modelo e insumos solo de claves autorizadas; comprobación final de productor único por señal | Lote 73, prueba 51 y paso `cargar_perfil` del arnés |
| El simulador no podía leer el perfil de su corrida ni registrar evaluaciones | `perfil_por_id()` con `qtpillo_simulador` en la guarda y en el EXECUTE; EXECUTE de `registrar_evaluacion_corrida()` para el simulador | Lote 73, pruebas 27 y 30 |
| Los pasos internos de `registrar_evaluacion_corrida` (`_v1`, `_ca7`, `_ca8`) eran ejecutables por `authenticated`, el worker o el simulador, que así saltaban las validaciones shadow; `politica_senal_perfil` era ejecutable por `authenticated`; una cuenta ciudadana obtenía el perfil vigente con `perfil_vigente()` | Pasos internos sin EXECUTE para ningún rol; `politica_senal_perfil` y `perfil_vigente` solo para el worker | Lotes 60 y 73, pruebas 07, 22 y 24 |
| `config_pipeline_esquema` y `evaluaciones_corridas_payload_esquema` habían quedado reducidos a comprobaciones estructurales: un pipeline o una corrida con claves fuera del contrato se aceptaban | Los dos CHECK vuelven a ser copia literal de `pipeline.v1` y `evaluacion_corrida.v1` expandidos, con lint de `pg_jsonschema` limpio y las filas existentes validadas antes de aplicar; el pipeline v6 exige además su bloque `contexto_geotemporal` | Lotes 73 y 74, pruebas 27, 51 y 52 |
| Una sesión de validación podía insertar en `decisiones` por PostgREST, con lo que la decisión quedaba sin firma ni sello; `registrar_decision_api()` aceptaba un `reporte_duplicado_de` igual al propio reporte y respondía con errores de FK o CHECK (`23503`, `23514`) a una `clasificacion_ia_id` ajena | Sin INSERT de `anon` y `authenticated` sobre `decisiones` ni política de INSERT: la decisión entra solo por `registrar_decision_api()` y el INSERT directo falla con `42501` por privilegio; la función rechaza con `22023 decision_solicitud_invalida`, antes de escribir, una clasificación que no es del reporte y un reporte duplicado de sí mismo | Lote 50, prueba 36 |

Revisión independiente: SQL y contratos revisados por agentes con responsabilidades separadas; correcciones principales reproducidas con pruebas que fallaban antes y pasaban después. La revisión no prueba todas las carreras concurrentes posibles.

## Gates

| Gate | Ejecución | Resultado |
|---|---|---|
| Base compartida | `pnpm verify` (equivalente `python -m uv run --frozen python scripts/verify.py`, con `uv` en el PATH) | Documentación, TOML y fronteras; 46 esquemas y sus CHECK sin deriva, Pydantic y OpenAPI (7 rutas) sin deriva; 461 pruebas de contratos con 10 subtests; 61, 36, 57 y 75 de PixelGuard y del worker (contexto y runtime; recaptura y carga del corpus; IA generada y VLM de NeuroCNT; splicing); 676 de dominio, clasificador, API, simulador e `infra/supabase-remoto`, y 3 del lector TAP. Sin `uv` en el PATH falla `test_comando_dinov2_documentado_funciona_sin_pythonpath_manual`, que invoca `uv` directamente |
| PostgreSQL local, orden estándar | `HARNESS_PASSES=1 PGPASSWORD=<local> pnpm db:harness:test` | 84 migraciones y seed ×2 sin error; `TOTAL ok=3070 not_ok=0 archivos con fallos=0` sobre los 59 archivos pgTAP; 174 funciones, 221 políticas y 58 tablas; el loader de PixelGuard carga v3–v9 (v1 y v2 informados: su pipeline no tiene bloque `captura`). Una sola pasada: la reaplicación de la 23 tras la 70 la rechaza `trg_modelo_publicado_inmutable` ([pg-harness](../infra/pg-harness/README.md)) |
| PostgreSQL local, orden del remoto | `HARNESS_ORDEN=remoto HARNESS_REMOTO_ULTIMA=20260921144313 HARNESS_REMOTO_OMITIDAS= HARNESS_REMOTO_REPARADAS="20260914000200 20260914000301 20260914000400" HARNESS_PASSES=1 PGPASSWORD=<local> pnpm db:harness:test` | El historial remoto hasta la 74 y después 75, 76 y 77: `TOTAL ok=3070 not_ok=0 archivos con fallos=0` con los 59 archivos; huella del catálogo idéntica a la del orden estándar (856 líneas) |
| Simulador contra el arnés | `bash infra/pg-harness/run.sh --keep` y `QTPILLO_TEST_PG_URL=… pytest services/simulador/tests/test_integracion_arnes.py -m integracion` | 3 aprobadas: corrida `simulado` completada, reporte `en_revision` con número, `verificar_cadena()` íntegra, rol sin EXECUTE sobre `tomar_analisis` |
| Supabase real | `bash scripts/pgtap_remoto.sh` contra `qtpillo-development` | Los 59 archivos con PostGIS, pgvector, `pg_jsonschema`, `pg_cron` y `pg_net` reales: `REMOTO TOTAL ok=3070 not_ok=0 archivos con fallos=0` |
| Licencias | inventario del entorno `uv` | 74 distribuciones, ninguna GPL ni AGPL; LGPL solo `psycopg` ([decisiones.md](arquitectura/decisiones.md) DA-24) |
| Supabase local con Docker | `supabase start`, `supabase db reset`, `supabase test db` | No ejecutado: Docker Desktop no responde en esta máquina; el gate equivalente son las dos filas anteriores |
| CI | `.github/workflows/base.yml` | Configurado para la base, Supabase real y la web (`lint`, `check`, `test`, `build`); ejecución remota no comprobada |

El arnés valida los JSON persistidos antes de cada rollback con `jsonschema` y omite las pruebas negativas de `pg_jsonschema` y las comprobaciones que dependen de una extensión real; esas mismas aserciones sí se ejecutan contra Supabase. No confundir la validación de datos desde Python con verificar el rechazo de una escritura dentro de PostgreSQL.

## Verificación en Supabase — 2026-09-16

Las 51 migraciones están aplicadas en `qtpillo-development` (ref `tbfavkyhghnxzjtbtedt`) por seis `db push` de la persona designada, cada uno precedido de `migration list` y de un `db push --dry-run` cuya lista coincidió con la esperada. El historial local y el remoto coinciden, sin versiones desalineadas.

| paso | comando | resultado |
|---|---|---|
| Historial previo | `supabase migration list` | 31 aplicadas, última `20260910000100`; pendientes `20260909000099` y las 15 versiones de los lotes 32 a 45 |
| Ensayo del push 1 | `supabase db push --dry-run --include-all` | la lista exacta esperada: `20260909000099` y los lotes 32 a 45 |
| Push 1 | `supabase db push --include-all` | 46 migraciones locales = 46 remotas; los CHECK del lote 44 se validaron contra las filas existentes (ninguna con `detecciones`) |
| Push 2 | `supabase db push` | una sola versión, `20260915001100` (lote 46); 47 = 47, última `20260915001100` |
| Push 3 | `supabase db push` | una sola versión, `20260915001200` (lote 47); 48 = 48, última `20260915001200` |
| Ensayo del push 4 | `supabase db push --dry-run` | una sola versión, `20260916000100` (lote 48, `registrar_decision_api`) |
| Push 4 | `supabase db push` | 49 locales = 49 remotas, última `20260916000100`; el lote solo crea una función y sus grants, sin tocar filas ni CHECK |
| Ensayo del push 5 | `supabase db push --dry-run` | una sola versión, `20260916000200` (lote 49, administración solo por RPC, DA-17) |
| Push 5 | `supabase db push` | 50 locales = 50 remotas, última `20260916000200`; el lote solo revoca privilegios y retira ocho políticas, sin tocar filas, funciones ni CHECK; su comprobación final del estado pasó en el remoto |
| Ensayo del push 6 | `supabase db push --dry-run` | una sola versión, `20260916000300` (lote 50, decisiones solo por la API, DA-22) |
| Push 6 | `supabase db push` | 51 locales = 51 remotas, última `20260916000300`; el lote revoca el INSERT de las sesiones sobre `decisiones`, retira `decisiones_insert_validador` y redefine `registrar_decision_api` con la misma firma y el mismo ACL, sin tocar filas ni CHECK; su comprobación final del estado pasó en el remoto |
| Historial final | `supabase migration list` | 51 locales = 51 remotas, 0 desalineadas |
| pgTAP remoto (hasta el push 3) | `bash scripts/pgtap_remoto.sh` | `REMOTO TOTAL ok=2262 not_ok=0 archivos con fallos=0` con 34 archivos. Secuencia por push: 2.105 aprobadas y 3 fallidas en 8 archivos tras el push 1; 2.191 y 0 con 2 archivos abortados tras el push 2; 2.258 y 2 sin abortos tras el push 3; 2.262 y 0 al corregir las dos aserciones que esperaban el SQLSTATE de un trigger donde responde el CHECK de esquema (`23514`) |
| pgTAP remoto (tras el push 4) | `bash scripts/pgtap_remoto.sh` | `REMOTO TOTAL ok=2331 not_ok=0 archivos con fallos=0` con 35 archivos; `34_decisiones_canal_api.sql` 62 aprobadas y 0 fallos, con el EXECUTE de `registrar_decision_api` cerrado a todos los roles salvo `qtpillo_api` y las contraseñas SCRAM reales de los tres roles de servicio. `12_seeds_normativos.sql` comprueba que ninguna migración siembra `claves_firma`: toda clave existente (hoy, la operativa `api-custodia-2026-09`) tiene su `clave_firma.registrada` en `auditoria_log`, es decir, la registró la administración |
| pgTAP remoto (tras el push 5) | `bash scripts/pgtap_remoto.sh` | `REMOTO TOTAL ok=2392 not_ok=0 archivos con fallos=0` con 36 archivos; `35_administracion_solo_rpc.sql` 61 aprobadas y 0 fallos: INSERT, UPDATE y DELETE directos de administrador, validador, ciudadano y `anon` sobre `configuraciones`, `perfiles_ejecucion`, `perfil_modelos` y `claves_firma` rechazados con `42501 permission denied for table` (privilegio, no RLS), las cuatro RPC de administración operativas y auditadas, lecturas de backoffice, `anon` y worker intactas; `07_rls_roles.sql` cuenta 193 políticas fuera del simulador y `24_seguridad_autor_dataset_perfiles.sql` solo políticas de lectura en las tres tablas de configuración |
| pgTAP remoto (tras el push 6) | `bash scripts/pgtap_remoto.sh` | `REMOTO TOTAL ok=2457 not_ok=0 archivos con fallos=0` con 37 archivos; `36_decisiones_solo_api.sql` 65 aprobadas y 0 fallos: INSERT directo en `decisiones` de validador, administrador, ciudadano, sesión anónima, `anon` y `qtpillo_api` rechazado con `42501 permission denied for table decisiones` (privilegio, no RLS) y sin huella; `registrar_decision_api()` sigue decidiendo las cuatro acciones y rechaza con `22023 decision_solicitud_invalida` la clasificación de otro reporte o inexistente y el duplicado de sí mismo, sin huella y con su precedencia; lecturas, UPDATE y DELETE denegados y retención del motivo intactos; `07_rls_roles.sql` cuenta 192 políticas fuera del simulador y `08_decisiones.sql` decide por la función |
| Huella del catálogo | `psql -f infra/pg-harness/huella_catalogo.sql` contra el remoto (867 líneas) y `diff` contra la del arnés con las 51 migraciones (810 líneas, idéntica en los dos órdenes de aplicación) | los objetos definidos por las migraciones son idénticos: descontando lo que fija Supabase alojado, 807 líneas iguales a ambos lados y ninguna exclusiva; `decisiones` muestra solo SELECT para `authenticated` y `qtpillo_api`, ningún privilegio para `anon` y solo sus dos políticas de lectura, y `registrar_decision_api` solo EXECUTE para `qtpillo_api`; las cuatro tablas de DA-17 siguen con solo SELECT para las sesiones y los roles de conexión. Las 313 líneas del `diff` bruto provienen de lo que fija Supabase alojado y el arnés no reproduce: el ACL de `storage.objects` para `anon` y `authenticated`, y los privilegios por defecto del rol `postgres` en `public` (`pg_default_acl`), que dan a `service_role` USAGE sobre el esquema, todos los privilegios sobre tablas y vistas y EXECUTE sobre 75 de las 112 funciones `public` que no lo revocan explícitamente. No añade riesgo: `service_role` elude la RLS por diseño y solo vive en los adaptadores de Storage; la convención de revocarlo rige para las funciones nuevas. `huella_catalogo.sql` no captura restricciones CHECK: una migración que solo cambia un CHECK deja huella idéntica y se evidencia con `pg_get_constraintdef` |
| Advisors | `get_advisors` de seguridad y de rendimiento (Management API) | 0 ERROR en los seis push. Total 207 → 197 → 195 → 195 → 194 → 193: la 48 no añade hallazgos, la 49 retira uno (`auth_allow_anonymous_sign_ins` sobre `claves_firma`) y la 50 no añade ni retira ninguno de seguridad; la diferencia de uno tras el push 6 es `unused_index` (27 → 26), que depende de las estadísticas de uso de índices que mueven las corridas de pgTAP y no de la migración. `auth_allow_anonymous_sign_ins` sigue contando `decisiones`, porque `decisiones_select_backoffice` es una política de `authenticated`, y `multiple_permissive_policies` sigue en 10. Tras el push 6: seguridad 86 (84 WARN y 2 INFO: `auth_allow_anonymous_sign_ins` 56, `authenticated_security_definer_function_executable` 23, `anon_security_definer_function_executable` 3, `extension_in_public` 1, `auth_leaked_password_protection` 1, `rls_enabled_no_policy` 2 INFO) y rendimiento 107 (10 WARN `multiple_permissive_policies`; 97 INFO: `unindexed_foreign_keys` 71, `unused_index` 26). Los WARN son preexistentes (funciones `SECURITY DEFINER` ejecutables por `authenticated`, inicios de sesión anónimos habilitados, `pg_net` instalada en `public` y protección de contraseñas filtradas desactivada); `registrar_decision_api` no aparece porque solo la ejecuta `qtpillo_api` |
| Tipos | `supabase gen types typescript --linked --schema public --schema antifraude` | `packages/contracts/generated/database.types.ts` regenerado tras cada push; coincide con el remoto. Un cambio de default o de CHECK no altera el tipo, así que el diff del push 3 es vacío; el del push 4 añade `registrar_decision_api` a `Functions`; los del push 5 y el push 6 son vacíos, porque revocar privilegios, retirar políticas y redefinir una función con la misma firma no alteran los tipos |
| Humo de la API contra el remoto | API local con `.env.api.local` y sesión real del validador, sin escrituras | `GET /v1/salud` 200; `GET /v1/verificar/QTP-0000-000000` 404 `expediente_no_encontrado`; `GET /v1/evidencias/<uuid>/url?motivo=auditoria_custodia` 404 `evidencia_no_encontrada`; `POST /v1/reportes/<uuid>/decisiones` sin token 401 `token_invalido`, con validador 404 `reporte_no_encontrado` (el JWT verificado por JWKS llegó como claims a `registrar_decision_api` en el remoto) y con cuerpo inválido 422 `contrato_invalido`; todo `application/problem+json`. `test_integracion_remota.py` (5 pruebas) espera expedientes simulados. Tras el push 6: `GET /v1/salud` 200; `POST /v1/reportes/<uuid>/decisiones` con el validador 404 `reporte_no_encontrado` (la API sigue alcanzando `registrar_decision_api`), y `POST /rest/v1/decisiones` con el mismo JWT 403 `42501 permission denied for table decisiones`: PostgREST ya no admite el INSERT directo |
| Auth | `PATCH https://api.supabase.com/v1/projects/<ref>/config/auth` y `GET` posterior | HTTP 200 con `site_url = http://localhost:4200`, `uri_allow_list = http://localhost:4200,http://localhost:4200/**` y `mailer_otp_length = 6`; ninguna otra clave cambió |
| Auth: plantillas y asuntos | mismo endpoint, campos `mailer_templates_*` y `mailer_subjects_*` | HTTP 400: el plan gratuito con el proveedor de correo por defecto no admite modificarlos. Los correos remotos salen con la plantilla y el asunto por defecto, solo con el enlace |
| Deriva del reloj | `select clock_timestamp() - now()` tras recorrer el pooler | 87 ms al inicio de la transacción y 2,9–3,0 s tras 30 viajes: `now()` no sirve para fechar una columna de hecho |
| Verificación estructural | `pnpm verify` | aprobado: 421 pruebas de contratos con 10 subtests y 528 de dominio, API, simulador e `infra/supabase-remoto` |

Lo que solo acredita el arnés, porque el remoto aplica cada migración una vez y no recibe el seed: la idempotencia de las 51 migraciones en tres pasadas, la del `seed.sql` de demostración en dos, y la igualdad de la huella del catálogo entre el orden de `db reset` y el orden de `db push --include-all`. Lo demás que antes era exclusivo del arnés está acreditado en Supabase: geofence y mapa de calor con PostGIS, `vector(768)`, los rechazos de los CHECK de contrato con `pg_jsonschema`, los cuatro jobs de `pg_cron` y los permisos efectivos sobre las funciones. Las plantillas y los asuntos de correo de Auth en español no están acreditados en ninguno de los dos entornos: rigen en local por `supabase/config.toml` y en el remoto exigen un SMTP propio.

## Sincronización con PixelGuard CA3–CA9 — 2026-09-21

`qtpillo-development` pasó de 62 a 81 versiones con dos `db push` de la persona designada, sin SQL Editor ni `execute_sql`. Antes se tomó un respaldo `pg_dump -Fc` de `public`, `antifraude` y `supabase_migrations` y la huella del catálogo.

**Por qué el `repair`.** El remoto registraba `20260914000200` con el contenido del Realtime, que hoy vive en `20260914000201` (idéntico byte a byte); el contenido de `20260914000200` (CA3), `20260914000301` y `20260914000400` (CA4) había entrado como `20260916000310`, `…320` y `…330`. Ejecutar de nuevo `…301` y `…400` fallaría, porque sus precondiciones exigen libres el pipeline v4 y los pesos y umbrales v2. `supabase migration repair --status applied 20260914000201 20260914000301 20260914000400` las registra como aplicadas sin ejecutarlas; `20260914000200` ya figuraba. El arnés reproduce ese estado con `HARNESS_REMOTO_REPARADAS`.

| paso | comando | resultado |
|---|---|---|
| Historial previo | `supabase migration list --linked` | 62 aplicadas, última `20260918000100`; 18 solo locales: `…201`, `…301`, `…400`, las 14 versiones de 59 a 72 y la 73 |
| Repair | `supabase migration repair --status applied 20260914000201 20260914000301 20260914000400` | 65 = 65 en las versiones anteriores a `20260918000200`; 15 solo locales |
| Ensayo del push 1 | `supabase db push --dry-run` | la lista exacta esperada: 59 a 72 y la 73 |
| Push 1 | `supabase db push` | 15 migraciones; la 73 validó con `pg_jsonschema` las nueve filas `pipeline` contra el contrato restaurado y pasó su comprobación final de ACL y de productor único por señal; 80 = 80 |
| pgTAP remoto tras el push 1 | `bash scripts/pgtap_remoto.sh` | `REMOTO TOTAL ok=2904 not_ok=3` con 55 archivos: 12 #30 (dato operativo, abajo), 27 #40 y #64 (una corrida con una clave fuera de `evaluacion_corrida.v1` se registraba: la 63 había dejado el CHECK sin contrato) y cinco archivos que abortaban al llamar a pgTAP como `qtpillo_worker` sin USAGE sobre `extensions` |
| Ensayo del push 2 | `supabase db push --dry-run` | una sola versión, `20260921144313` (lote 74) |
| Push 2 | `supabase db push` | 81 = 81; el remoto no tenía filas en `evaluaciones_corridas`, así que el CHECK restaurado no tuvo datos que validar |
| Historial final | `supabase migration list --linked` | 81 locales = 81 remotas, 0 desalineadas |
| pgTAP remoto final | `bash scripts/pgtap_remoto.sh` | `REMOTO TOTAL ok=2967 not_ok=0 archivos con fallos=0` con los 56 archivos, tras desmarcar desde la administración la regla de pico y placa que figuraba verificada sin fuente (abajo) |
| Huella del catálogo | `huella_catalogo.sql` contra el remoto (911 líneas) y `diff` contra la del arnés en orden remoto (852) | descontando lo que fija Supabase alojado (privilegios por defecto de `service_role` en `public`, ACL de `storage.objects` y el esquema `public` para `service_role`) y la sustitución de `vector` por `text` del arnés en la firma de `fijar_embedding_ca5`, no hay líneas exclusivas de ningún lado |
| Advisors | Management API, seguridad y rendimiento | 0 ERROR; total 193 → 195 tras el push 1 → 194 tras el push 2. Seguridad 86 → 87: `rls_enabled_no_policy` 2 → 4 (INFO: `cache_ia_generada` y `dataset_proveedores_aceptacion`, tablas sin acceso de clientes) y `authenticated_security_definer_function_executable` 23 → 22. Rendimiento 107: `unindexed_foreign_keys` 71 → 72 (`cache_ia_generada_proveedor_id_fkey`), `unused_index` 26 y `multiple_permissive_policies` 10 |
| Tipos | `supabase gen types typescript --linked --schema public --schema antifraude` | `packages/contracts/generated/database.types.ts` regenerado: añade `proyeccion_modelos_perfil` y el bloque `__InternalSupabase` que emite la generación enlazada; el push 2 no lo cambia (solo toca un CHECK) |

**Reglas verificadas sin fuente.** `12_seeds_normativos.sql` #30 exige que ninguna regla de pico y placa figure verificada mientras su fuente siga `PENDIENTE:`, como las siembra la migración 21. La regla `221ff544…` (Medellín, carro, lunes) se había marcado verificada desde el backoffice sin fuente citada; se desmarcó por el mismo camino que usa el backoffice (sesión de administrador, `update` de `verificado` en `reglas_pico_placa` por PostgREST), no desde la base. Una regla solo se marca verificada cuando su `fuente_normativa` cita la norma oficial.

**Solo en el arnés.** La reaplicación de todas las migraciones está limitada a una pasada por el par 23↔70; la 73 y la 74 se reaplicaron dos veces sobre la base conservada sin error. El paso `cargar_perfil` corre sobre el arnés, cuyos perfiles son los mismos que siembran las migraciones en el remoto.

## Sincronización del corpus CNT y la identidad del VLM — 2026-09-22

`qtpillo-development` pasó de 81 a 84 versiones con un `db push` de la persona designada (lotes 75, 76 y 77), sin SQL Editor ni `execute_sql`. Antes se tomó un respaldo `pg_dump -Fc` y se corrió el arnés en los dos órdenes (fila «Gates»). Las versiones de 75 y 76 (`20260919…`) son anteriores a la última remota (`20260921144313`), por eso el push lleva `--include-all`.

| paso | comando | resultado |
|---|---|---|
| Ensayo del push | `supabase db push --dry-run --include-all` | exactamente 75, 76 y 77 |
| Push | `supabase db push --include-all` | 3 migraciones; `migration list --linked`: 84 = 84, 0 desalineadas |
| pgTAP remoto | `bash scripts/pgtap_remoto.sh` | `REMOTO TOTAL ok=3070 not_ok=0 archivos con fallos=0` con los 59 archivos; la 12 sigue en verde con la normalización del lote 75 |
| Huella del catálogo | `huella_catalogo.sql` contra el remoto (915 líneas) | frente al remoto anterior, solo lo que declaran 75 y 76: `publicar_corpus_cnt`, `corpus_cnt_huella`, `corpus_cnt_guardia` y `corpus_cnt_auditar` con sus cuatro triggers `ENABLE ALWAYS`, sin INSERT/UPDATE de `authenticated` ni INSERT/UPDATE/DELETE de `service_role` sobre `infracciones` e `infraccion_literales`, y sin las cuatro políticas de escritura del administrador. Frente al arnés en orden remoto, ninguna línea exclusiva descontando lo que fija Supabase alojado y la sustitución de `vector` en `fijar_embedding_ca5` |
| Advisors | Management API, seguridad y rendimiento | 0 ERROR; 195 (seguridad 86, rendimiento 109). `authenticated_security_definer_function_executable` 22 → 23 por `publicar_corpus_cnt`, que exige administrador dentro (42501); `unindexed_foreign_keys` 72 → 74 por `infracciones_verificado_por_fkey` e `infraccion_literales_verificado_por_fkey` |
| Tipos | `supabase gen types typescript --linked --schema public --schema antifraude` | idéntico byte a byte a `packages/contracts/generated/database.types.ts` |

**Corpus sin verificar.** Antes del push el remoto tenía un literal verificado sin procedencia (C.24 e). El lote 75 lo deja en `verificado = false`, como a toda marca sin actor, instante y huella. Quedan 0 de 5 códigos y 0 de 19 literales verificados, los 19 vigentes. NeuroCNT habilita un código solo si está `vigente AND verificado`, así que ninguno queda habilitado hasta que un administrador lo verifique desde Administración → Catálogos (RPC `publicar_corpus_cnt`).

**Cargador del corpus.** Storage responde HTTP 400 a todo error de cliente y deja el código real en `statusCode`. Se comprobó en solo lectura contra el remoto: objeto y bucket inexistentes → 400 con `404`, clave no ASCII → 400 con `InvalidKey`. `SupabaseStorage.subir_objeto` tomaba cualquier 400 como `objeto_ya_existe`. Por eso un bucket inexistente, una credencial errónea, una clave no admitida, un HEIC (el bucket `dataset` solo admite JPEG, PNG y WebP) o un archivo de más de 5 MiB quedaban como `ya_existe`, y el CLI salía con 0.
- Ahora solo un 409, en el código HTTP o en el cuerpo, es duplicado.
- El resto de los 4xx es `objeto_rechazado`: cuenta como error y el CLI sale con 1.
- 408, 429 y 5xx siguen como `storage_no_disponible`.
- La clave va codificada en la URL, y se rechazan los segmentos vacíos, `.` y `..`.

Los CLI de benchmark (`benchmark_recaptura_cli`, `benchmark_ia_generada_cli`) leían el bucket `dataset` con `descargar_origen`. Esa función solo admite rutas de evidencia (uuid/uuid/uuid), así que habría rechazado cada clave `ds-…/<categoria>/<archivo>`. Ahora usan `descargar_objeto`. Las pruebas están en `services/worker/tests/test_carga_corpus.py`, que ahora forma parte de `verify.py`.

## Canal de decisiones por MCP y modo demo de integración — 2026-09-22

Décimo `db push` registrado en este documento. `qtpillo-development` pasó de 89 a 91 versiones con los lotes 86 (`20260922132238_86_decisiones_mcp.sql`) y 87 (`20260922180351_87_integracion_demo.sql`), sin SQL Editor ni `execute_sql`.

De esas 91 versiones, 87 son las de este árbol y cuatro no están en git: `20260922000300` (79), `…000400` (80), `…000500` (81) y `…000600` (85), del trabajo en curso del compañero en `development`. `supabase migration list --linked` las muestra con la columna local vacía; ninguna versión local queda sin aplicar. Esas cuatro versiones no se reparan ni se revierten: `migration repair --status reverted` borraría su registro del historial remoto.

| paso | comando | resultado |
|---|---|---|
| Ensayo del push | `supabase db push --dry-run` | exactamente `20260922132238` y `20260922180351` |
| Push | `supabase db push` | las dos migraciones sin error; dos `NOTICE` de `if exists` al recrear una política y una restricción |
| Historial | `supabase migration list --linked` | 87 versiones locales, todas aplicadas; 91 remotas; 0 desalineadas y 4 solo remotas |
| Objetos del lote 86 | consulta de solo lectura sobre `pg_proc` | `registrar_decision_api`, `registrar_decision_canal` y `registrar_decision_mcp` existen en el remoto |
| Filas del lote 87 | consulta de solo lectura sobre `public.configuraciones` | una fila vigente de `integracion_demo` con `activo = false` |
| pgTAP remoto | `bash scripts/pgtap_remoto.sh` | Medido en el momento del push, con los 62 archivos de entonces: `REMOTO TOTAL ok=3265 not_ok=13 archivos con fallos=7`; `65_decisiones_canal_mcp.sql` 117/0 y `64_integracion_demo.sql` 30/0. Las 13 aserciones en rojo eran de inventario, por los cuatro lotes del compañero que todavía no estaban en git; la corrida posterior a su publicación está abajo |
| Advisors | Management API, seguridad y rendimiento | 0 ERROR; seguridad 87 (83 WARN, 4 INFO) y rendimiento 108 (10 WARN, 98 INFO) |
| Tipos | `pnpm db:types` | `packages/contracts/generated/database.types.ts` añade `registrar_decision_canal` y `registrar_decision_mcp` a `Functions` (33 líneas); los cuatro lotes del compañero no alteran los tipos. El archivo compila con `tsc --noEmit --strict` |
| Verificación estructural | `python -m uv run --frozen python scripts/verificar_base.py` | rc=0: 41 documentos, 87 migraciones, TOML, enlaces y fronteras de paquetes |

**Delta del remoto frente a lo que esperan las pruebas.** Medido con consultas de solo lectura sobre los catálogos del sistema. Los cuatro lotes del compañero no añaden ni un objeto de esquema: lo que aportan son dos filas y tres definiciones distintas.

| inventario | esperado por las pruebas | remoto | delta |
|---|---|---|---|
| tablas de `public` / `antifraude` | 50 / 9 | 50 / 9 | 0 |
| funciones de `public` + `antifraude` | 178 | 178 | 0 |
| vistas de `public` + `antifraude` | 10 | 10 | 0 |
| políticas fuera del simulador | 192 | 192 | 0 (225 con las del simulador) |
| filas de `public.modelos_ia` | 17 | 17 | 0 |
| filas de `antifraude.senales_catalogo` | 18 | 18 | 0 |
| filas de `public.configuraciones` | 22 | 23 | **+1**: `pipeline` v10 vigente; v9 pasa a retirada |
| filas de `antifraude.perfiles_ejecucion` | 9 | 10 | **+1**: `perfil-2026-09-v10` vigente; v9 pasa a retirado |
| versiones de migración | 87 | 91 | **+4**: 79, 80, 81 y 85 |

Las tres definiciones que difieren, todas del compañero: el modelo de la etapa `ia_generada` del perfil vigente pasa de `deepseek-v4-flash-vision-exp` (`prompt_version` `ia-generada.v1`) a `innti-dev` (`ia-generada.v2`); el literal del CHECK `evaluaciones_corridas_payload_esquema` cambia de huella; y la validación de una transferencia de IA generada sin autorización responde `22023 transferencia_ia_invalida: aceptacion_pendiente` donde antes respondía `proveedor_no_autorizado`. El pipeline v10 conserva las 16 etapas de v9 y los pesos y umbrales vigentes (`pesos_senales` v2, `umbrales_senales` v4, `umbrales_score` v1).

**Por qué esas trece aserciones estaban en rojo.** Eran de valor esperado, no de estructura: `12_seeds_normativos.sql` 6 (filas de `configuraciones`, versiones de `pipeline`, la vigente, número de perfiles, el perfil vigente y la lista de retirados), `13_metricas_vistas.sql` 1 (`perfil_clave` de `v_calibracion_vigente`), `14_antifraude_catalogo_perfiles.sql` 2 (clave e id que devuelve `perfil_vigente()`), `51_proyeccion_perfiles.sql` 1, `45_ia_generada_shadow_datos.sql` 1, `52_contrato_evaluaciones_corridas.sql` 1 y `55_neurocnt_vlm_identidad.sql` 1. Ninguna caída era de `has_table`, `has_column`, `has_function`, `policies_are`, `trigger_is` ni `col_type_is`, y ningún conteo quedaba por debajo del esperado: no hubo regresión atribuible a los lotes 86 y 87.

## Integración de los cuatro lotes del compañero — 2026-09-22

Con los lotes 79, 80, 81 y 85 y sus pruebas ya en git, el historial local iguala al remoto: **91 migraciones locales = 91 remotas**, y la suite son **66 archivos pgTAP**. Nuestra prueba del lote 87 pasó a `64_integracion_demo.sql` porque el compañero publicó una `63_volumen_bytes_y_cache_ia_generada.sql`: git no señala esa colisión, porque son archivos distintos que conviven y el arnés ejecuta los dos.

| gate | comando | resultado |
|---|---|---|
| Arnés, orden estándar | `PGPASSWORD=postgres HARNESS_PASSES=1 bash infra/pg-harness/run.sh --tests` | `TOTAL ok=3331 not_ok=0 archivos con fallos=0` sobre los 66 archivos; perfiles 10, cargan 8, fallos 0 |
| Arnés, orden remoto | el mismo con `HARNESS_ORDEN=remoto HARNESS_REMOTO_ULTIMA=20260922180351 HARNESS_REMOTO_REPARADAS="20260914000200 20260914000301 20260914000400"` | `TOTAL ok=3331 not_ok=0 archivos con fallos=0`, idéntico al orden estándar; 88 versiones aplicadas en el orden del remoto |
| pgTAP remoto | `bash scripts/pgtap_remoto.sh` | `REMOTO TOTAL ok=3329 not_ok=2 archivos con fallos=2` sobre los 66 archivos |
| Contratos | `packages/contracts/check_contracts.py --check` | rc=0: 53 esquemas, lint de `pg_jsonschema` limpio en 33 restricciones |

Por archivo, en los dos entornos: nuestras `65_decisiones_canal_mcp.sql` 117/0 y `64_integracion_demo.sql` 30/0; suyas `57_ia_generada_v2_identidad.sql` 12/0 en el arnés y 11/1 contra el remoto, `58_ia_generada_v2_contrato.sql` 6/0, `59_ia_generada_v2_perfil.sql` 17/0 y `63_volumen_bytes_y_cache_ia_generada.sql` 18/0. Las siete que estaban en rojo por desfase (`12` 85/0, `13` 118/0, `14` 74/0, `51` 28/0, `52` 11/0, `55` 28/0) cuadran ahora también contra el remoto.

**Las dos aserciones que siguen en rojo contra el remoto.** Las dos están en el área de IA generada del compañero y las dos están en verde en el arnés, así que no son regresión de ningún lote de este árbol:

- `45_ia_generada_shadow_datos.sql` aserción 21 («sin autorización no se reserva ni un byte»): el remoto responde `22023 transferencia_ia_invalida: aceptacion_pendiente` donde la prueba espera `proveedor_no_autorizado`. La prueba no se actualizó junto con el lote 79.
- `57_ia_generada_v2_identidad.sql` aserción 9 («la aceptacion v1 NO satisface la consulta v2»): es la prueba nueva del compañero, y falla contra el remoto para el que fue escrita.

Las dos dependen de `public.dataset_proveedores_aceptacion`, y el lote 79 la actualiza con un `update … where` sobre filas preexistentes. Una base construida desde cero y el remoto acumulado no tienen el mismo conjunto de filas ahí, así que cambia cuál de los dos motivos del guard salta primero. Es deriva de datos entre el remoto y una construcción limpia, no una diferencia de esquema: la tabla de inventario de arriba sigue sin delta de objetos.

## Integración de los tres lotes de consulta NeuroCNT — 2026-09-22

Con los lotes 82, 83 y 84 del compañero y sus pruebas 60, 61 y 62 en el árbol, el historial local sube a **94 migraciones** (93 numeradas, lotes 01–87 sin huecos, y el legacy `0099`) frente a **91 en `qtpillo-development`**: las tres suyas son las únicas que faltan allí y las aplica él. La suite son **69 archivos pgTAP**, numeración 01–65 sin huecos y cuatro prefijos con dos archivos (`16`, `34`, `35` y `36`).

Sus lotes llevan timestamp del 24 y los nuestros del 22, así que **en el orden de aplicación los suyos van últimos**, después del 86 y el 87; el arnés en orden remoto lo confirma. Ninguno de los tres redefine un objeto de nuestros lotes: tocan `fuentes_normativas`, `consultas_normativas`, `neurocnt_catalogo_guardia()`, `neurocnt_llamada_guardia()`, `publicar_fuente_normativa()` y `fuentes_normativas_habilitadas()`, y no mencionan `configuraciones`, `publicar_configuracion()`, `dataset_muestras` ni `registrar_decision_*`. No hace falta migración correctiva.

Dos colisiones que git no señala, porque en el índice no hay conflicto:

- Nuestra prueba del lote 86 pasó a `65_decisiones_canal_mcp.sql`: su nombre anterior chocaba con la `62_neurocnt_consulta_cierre.sql` del compañero. Son archivos distintos que conviven y el arnés ejecuta los dos, así que la colisión solo se ve al listar el directorio.
- `01_estructura.sql` **se fusionó limpio con un valor equivocado**: las dos ramas subieron el conteo de funciones de 176 a 178 por caminos distintos (nosotros por `registrar_decision_canal` y `registrar_decision_mcp` del lote 86; él por `publicar_fuente_normativa` y `fuentes_normativas_habilitadas` de los lotes 82 y 83). Coincidir en la cifra hizo que git tomara la línea como no conflictiva. El valor combinado medido es **180**.

Los dos conteos de inventario se fijaron con la base construida del modelo combinado, no con la cifra de un lado:

| aserción | nuestra rama | su rama | medido combinado |
|---|---|---|---|
| funciones de `public` + `antifraude` (`01_estructura.sql`) | 178 | 178 | **180** |
| políticas fuera del simulador (`07_rls_roles.sql`) | 192 | 189 | **190** (191 de base, +1 `dataset_muestras_select_api` del lote 86, −2 de escritura de `fuentes_normativas` que retira el lote 82) |

| gate | comando | resultado |
|---|---|---|
| Arnés, orden estándar | `PGOPTIONS='-c lc_messages=C' HARNESS_PASSES=1 PGPASSWORD=postgres bash infra/pg-harness/run.sh --tests` | 94 migraciones y seed ×2 sin error; `TOTAL ok=3395 not_ok=0 archivos con fallos=0` sobre los 69 archivos; perfiles 10, cargan 8, fallos 0 |
| Arnés, orden remoto | el mismo con `HARNESS_ORDEN=remoto HARNESS_REMOTO_ULTIMA=20260922180351 HARNESS_REMOTO_OMITIDAS= HARNESS_REMOTO_REPARADAS="20260914000200 20260914000301 20260914000400"` | `TOTAL ok=3395 not_ok=0 archivos con fallos=0`, idéntico al orden estándar; 91 versiones aplicadas, con 82, 83 y 84 al final, después del 86 y el 87 |
| pgTAP remoto | `QTPILLO_ENV_DIR=<raíz> bash scripts/pgtap_remoto.sh` | `REMOTO TOTAL ok=3240 not_ok=22 archivos con fallos=11`; `65_decisiones_canal_mcp.sql` 117/0 y `64_integracion_demo.sql` 30/0 |

`lc_messages=C` es del entorno, no del modelo: `61_neurocnt_consulta_operacion.sql` compara el texto inglés de `permission denied for function`, y este PostgreSQL local responde en español. Sin esa variable la prueba marca dos falsos rojos en el arnés.

**Los once archivos en rojo contra el remoto, y de qué son.** Ninguno es nuestro: `64_integracion_demo.sql` y `65_decisiones_canal_mcp.sql` están verdes en los dos entornos.

- **Desfase: los lotes 82, 83 y 84 aún no están aplicados en `qtpillo-development`** — `01_estructura.sql` (1: 178 frente a las 180 esperadas, faltan sus dos funciones), `07_rls_roles.sql` (1: 192 frente a 190, el remoto conserva las dos políticas de escritura de `fuentes_normativas` que retira el lote 82), `22_acl_funciones_supabase.sql` (7, todos sobre `fuentes_normativas_habilitadas` y `publicar_fuente_normativa`), `60_neurocnt_consulta_allowlist.sql` (7) y `61_neurocnt_consulta_operacion.sql` (3); y `19_neurocnt.sql`, `21_neurocnt_retencion.sql` y `62_neurocnt_consulta_cierre.sql` abortan al insertar la columna `simulada`, que el remoto todavía no tiene. Los once cuadran al aplicar esos tres lotes; los aplica el compañero.
- **Deriva de datos en el área de IA generada del compañero**, ya descrita arriba y verde en el arnés — `12_seeds_normativos.sql` (1: en el remoto `deepseek-v4-flash-vision-exp` figura inactivo desde el lote 79 y la prueba espera que solo lo esté `splicing-trufor`), `45_ia_generada_shadow_datos.sql` (1) y `57_ia_generada_v2_identidad.sql` (1).

## Límites y puesta en marcha

- NeuroCNT: el adaptador VLM visual tiene pruebas deterministas sin red, preflight atómico, doble validación, reintentos cerrados y telemetría segura; falta probar consumidores simultáneos y recuperación de lease vencido con procesos reales. La orquestación y persistencia por fases corresponden a la posición 7.
- Los stubs del arnés no demuestran geofence, vecinos, servicios de red ni autorización a través de HTTP; esas garantías se acreditan con la corrida remota. Lo que sigue sin gate propio es Storage con objetos reales, la autorización a través de PostgREST y una prueba de integración de servicios, que el despliegue requerirá.
- Los tipos TypeScript de base se generan con `supabase gen types … --linked` contra el proyecto real; no se fabrican a partir de stubs ni se editan a mano.
- La ejecución concurrente de la cola y la recuperación de un lease vencido con procesos reales necesitan el worker; hoy se prueban con transacciones dentro de un mismo clúster.
- Catálogos con fuente pendiente, plazos legales y licencias/versiones de modelos siguen marcados para validación del equipo. El perfil inicial es heurístico; no representa probabilidad de fraude calibrada.
- Para iniciar código: seguir `desarrollo.md`; primero PixelGuard con fixtures, luego worker. En NeuroCNT, cada respuesta, sus hijos y el cierre de fase se confirman juntos; los checkpoints cerrados se reutilizan al reintentar. Verificar concurrencia, posesión de la corrida e idempotencia en la implementación del worker.
- CA-neurocnt-vlm: `uv lock --check`; `uv run --frozen python -m pytest services/worker/tests/test_neurocnt_vlm.py services/worker/tests/test_neurocnt_vlm_smoke.py -m 'not integracion'`; smoke live opt-in con `NEUROCNT_VLM_SMOKE_LIVE=1 pnpm worker:neurocnt-vlm:smoke`. El smoke no mide exactitud y una salida 4 solo acredita indisponibilidad externa agotada; un rechazo semántico del núcleo sale con `neurocnt_vlm_hechos_invalidos` / `validacion_nucleo` (exit 2) y bloquea.

### Evidencia de cierre técnico CA-neurocnt-vlm — 2026-09-22

La siguiente evidencia corresponde al árbol del CA, tras promover el prompt a `neurocnt-percepcion.v2` y normalizar la región examinada completa de un hecho indeterminado sin región localizable. No incluye secretos, respuestas del proveedor ni URLs privadas.

| Gate | Comando/entorno | Resultado |
|---|---|---|
| Lock | `uv lock --check` | **PASS** |
| Suites focales sin red | `uv run --frozen python -m pytest services/worker/tests/test_neurocnt_vlm.py services/worker/tests/test_neurocnt_vlm_smoke.py -m 'not integracion' -q` | **25 passed, 1 deselected** |
| Núcleo | `uv run --frozen python -m pytest packages/clasificador -q` | **127 passed** |
| Contratos | `uv run --frozen python packages/contracts/neurocnt_contracts.py --check` | **OK: 10 schemas; 7 SQL constraints (1 frozen)** |
| Contratos generados (byte-igualdad) | `uv run --frozen python -m pytest packages/contracts/test_pg_jsonschema_contracts.py -q` | **61 passed**; test 33 sin diff en `git status` |
| Gate Python | `uv run --frozen python scripts/verify.py` | **PASS: 675 passed, 1 skipped, 8 deselected**; 3 pruebas `unittest` del arnés también pasan |
| Arnés PostgreSQL/pgTAP | `HARNESS_PASSES=1` y shim `sed → /opt/homebrew/bin/gsed`; `bash infra/pg-harness/run.sh --tests` | **PASS: 59 archivos, 3070 ok, 0 not_ok**; la prueba 55 pasa 28/28 y la 33 sigue 13/13; loader: 9 perfiles, 7 cargan, 0 fallos |
| Supabase local | `pnpm db:reset` seguido de `pnpm db:test` | **PASS: 59 archivos, 3070 tests** |
| Contratos/núcleo protegidos | `git diff --exit-code -- packages/contracts/... packages/clasificador supabase/migrations/...46... supabase/tests/33...` | **PASS; sin cambios protegidos** |

El smoke ordinario sin opt-in sigue siendo fail-closed (**exit 3**). El smoke **live** se ejecutó con las cinco variables solo en el entorno (nunca persistidas) y acreditó interoperabilidad real con `innti-dev`:

| Smoke live | Valor seguro |
|---|---|
| Timestamp | 2026-09-22 00:57 -05 |
| Exit | **0** |
| Traza segura | `5d71b6bb-f6ef-4a7c-b719-a98d208cda41` |
| Intentos | 1 |
| Hechos | 5 |
| `schema_version` | `neurocnt_hechos_visuales.v1` |

El intento anterior del smoke live exponía un hueco de contrato: el proveedor respondió 5 hechos `indeterminado=true` con `bbox=[0,0,0,0]`, que el núcleo rechazaba por `bbox_sin_area` (exit 2) y que el CLI reportaba como fallo de integración genérico. La corrección de este CA cierra el defecto en dos frentes: el prompt v2 declara que un hecho indeterminado sin región localizable usa la región examinada completa `[0,0,1,1]` y el adaptador la normaliza de forma determinista; el CLI distingue el rechazo del núcleo con `neurocnt_vlm_hechos_invalidos` / etapa `validacion_nucleo` y `motivos` que solo llevan rutas y palabras clave. La regresión de la convención vive en la prueba pgTAP 55 (manual, del propio CA); la prueba 33 generada queda byte-idéntica.

Las versiones permanecen en `0.0.0` (sin bump ni tag). El rollback consiste en desactivar la frontera por entorno (`NEUROCNT_VLM_HABILITADO=0`) y, en una base desplegada, aplicar una corrección forward-only que conserve la fila; no hay cambio de contrato ni de CHECK que revertir.

## Evidencia de cierre técnico CA-neurocnt-consulta — 2026-09-22

Consulta normativa web controlada (allowlist por RPC auditada, marca `simulada` inmutable, guardia de entorno, selección habilitada, defensa SSRF en el adaptador y cierre coherente). Migraciones 82-84, pgTAP 60-62 y las suites del worker. Sin secretos, respuestas crudas ni URLs privadas.

| Gate | Comando/entorno | Resultado |
|---|---|---|
| Lock | `uv lock --check` | **PASS** |
| Suites focales sin red | `uv run --frozen python -m pytest services/worker/tests/test_consulta_normativa.py services/worker/tests/test_consulta_normativa_smoke.py -m 'not integracion' -q` | **38 passed** |
| Núcleo | `uv run --frozen python -m pytest packages/clasificador -q` | **127 passed** |
| Contratos | `uv run --frozen python packages/contracts/neurocnt_contracts.py --check` | **OK: 10 NeuroCNT schemas; 7 SQL constraints (1 frozen)** |
| Contratos generados (byte-igualdad) | `uv run --frozen python -m pytest packages/contracts/test_pg_jsonschema_contracts.py -q` | **61 passed** |
| Gate Python | `uv run --frozen python scripts/verify.py` | **PASS: 675 passed, 1 skipped, 8 deselected**; 3 pruebas `unittest` del arnés también pasan |
| Arnés PostgreSQL/pgTAP | `HARNESS_PASSES=1` y shim `sed → /opt/homebrew/bin/gsed`; `bash infra/pg-harness/run.sh --tests` | **PASS: 67 archivos, 3241 ok, 0 not_ok**; las pruebas 60/61/62 pasan 30/15/9 y 19/21/22 siguen verdes; loader: 10 perfiles, 8 cargan, 0 fallos |
| Supabase local con Docker | `pnpm db:reset` seguido de `pnpm db:test` | **PASS: 67 archivos, 3241 tests**, con `pg_jsonschema`, PostGIS, pgvector y pg_cron reales |
| Smoke offline | `pnpm worker:neurocnt-consulta:smoke` sin y con `NEUROCNT_CONSULTA_SMOKE=1` | **exit 3** sin opt-in (fail-closed) y **exit 0** con opt-in (7 casos, 0 desviados); salida JSON con códigos y conteos, sin HTML ni secretos |
| Contratos/núcleo protegidos | `git diff --exit-code -- packages/contracts/schemas packages/contracts/congelados/lote29 packages/contracts/neurocnt_contracts.py packages/contracts/test_neurocnt_contracts.py packages/clasificador supabase/migrations/20260915001100_46_contratos_compatibles_pg_jsonschema.sql supabase/tests/20_neurocnt_contratos.sql supabase/tests/33_contratos_compatibles_pg_jsonschema.sql` | **PASS; sin cambios protegidos** |

Las versiones permanecen en `0.0.0` (sin bump ni tag). El rollback consiste en revertir el change set (sin migración aplicada no hay efectos) y, en una base desplegada, aplicar una corrección forward-only; `NEUROCNT_CONSULTA_SMOKE=0` desactiva el smoke. No se siembran fuentes ficticias ni se presentan consultas de prueba como reales: una fuente `simulada` solo se admite con `QTPILLO_ENTORNO=desarrollo`.

## Evidencia de cierre técnico CA-neurocnt-evaluador — 2026-09-23

Evaluación normativa textual: adaptador `NeuroCNTEvaluadorInntiDev` con preflight de versiones fijadas, un único POST con el snapshot completo, reintento idéntico solo ante transitorio, defensa determinista de instrucción embebida, verificación de contenido por candidata, identidad `neurocnt-evaluador-innti-dev` (lote 89, pgTAP 67) y smoke CLI de dos modos. Sin secretos, respuestas crudas ni URLs privadas.

| Gate | Comando/entorno | Resultado |
|---|---|---|
| Lock | `uv lock --check` | **PASS** |
| Suites focales sin red | `uv run --frozen python -m pytest services/worker/tests/test_neurocnt_evaluador.py services/worker/tests/test_neurocnt_evaluador_smoke.py -m 'not integracion' -q` | **59 passed, 1 deselected** |
| Núcleo | `uv run --frozen python -m pytest packages/clasificador -q` | **127 passed** |
| Contratos | `uv run --frozen python packages/contracts/neurocnt_contracts.py --check` | **OK: 10 NeuroCNT schemas; 7 SQL constraints (1 frozen)** |
| Contratos generados (byte-igualdad) | `uv run --frozen python -m pytest packages/contracts/test_pg_jsonschema_contracts.py -q` | **61 passed** |
| Gate Python | `uv run --frozen python scripts/verify.py` | **PASS (rc=0)**: bloque NeuroCNT `160 passed, 4 deselected`; bloque final `1372 passed, 1 skipped, 8 deselected`; 3 pruebas `unittest` del arnés también pasan |
| Arnés PostgreSQL/pgTAP | `PGOPTIONS='-c lc_messages=C' HARNESS_PASSES=1` y shim `sed → /opt/homebrew/bin/gsed`; `bash infra/pg-harness/run.sh --tests` | **PASS: 70 archivos, 3448 ok, 0 not_ok**; la prueba 67 pasa 29/29, la 12 pasa 85/0 con 18 modelos y la 01 pasa 342/0; loader: 10 perfiles, 8 cargan, 0 fallos |
| Supabase local con Docker | `pnpm db:reset` seguido de `pnpm db:test` | **PASS: 72 archivos, 3448 tests**, con la migración 89 aplicada en limpio; arnés y Supabase real coinciden en el total |
| Smoke offline | `pnpm worker:neurocnt-evaluador:smoke` sin y con `NEUROCNT_EVALUADOR_SMOKE=1` | **exit 3** sin opt-in (fail-closed) y **exit 0** con opt-in (8 fixtures, 0 desviados); salida JSON con códigos y conteos, sin prompt, fragmentos, respuesta cruda ni credenciales |
| Contratos/núcleo protegidos | `git diff --exit-code -- packages/contracts/schemas packages/contracts/congelados/lote29 packages/contracts/neurocnt_contracts.py packages/contracts/test_neurocnt_contracts.py packages/contracts/pg_jsonschema_contracts.py packages/clasificador supabase/migrations/20260915001100_46_contratos_compatibles_pg_jsonschema.sql supabase/tests/20_neurocnt_contratos.sql supabase/tests/33_contratos_compatibles_pg_jsonschema.sql` | **PASS; sin cambios protegidos** |

La comprobación real mínima se hizo el 2026-09-26 contra el gateway OpenAI-compatible de Quipux (LiteLLM, `https://litellm.quipux.com/v1`, modelo `innti-dev`), único destino aprobado, con la configuración local centralizada (`source scripts/entorno.sh worker`; la clave vive en `.env.remota.local` y no se imprimió) y solo fixtures sintéticos. El gateway no exige cabeceras adicionales y acepta `response_format` `json_schema` estricto y la imagen en `image_url` (base64):

| Smoke live (2026-09-26) | Percepción visual (`NEUROCNT_VLM_SMOKE_LIVE=1`) | Evaluador (`NEUROCNT_EVALUADOR_SMOKE_LIVE=1`) |
|---|---|---|
| Exit | **0** | **0** |
| Estado HTTP | 200 | 200 |
| Intentos | 1 | 1 |
| Entrada | 1 PNG sintético de 32×32 | solo texto |
| Resultado validado | 5 hechos | 1 candidata |
| `schema_version` | `neurocnt_hechos_visuales.v1` | `neurocnt_resultado_normativo.v1` |
| Traza segura | `e56f661a-2621-474f-b7ad-f23341e0a43f` | `c811479a-f4dc-4456-8c67-025a10e15fbd` |

El modo offline (`NEUROCNT_EVALUADOR_SMOKE=1`) sigue con 8 fixtures y 0 desviados, y `python -m qtpillo_worker --preflight` contra `qtpillo-development` confirma la identidad de ambas fronteras (clave activa, tipo, `prompt_version` e id igual a `NEUROCNT_*_MODELO_ID`).

Las versiones permanecen en `0.0.0` (sin bump ni tag). El rollback consiste en revertir el change set (sin migración aplicada no hay efectos) y, en una base desplegada, aplicar una corrección forward-only; los smokes quedan apagados por defecto (`NEUROCNT_EVALUADOR_HABILITADO=0`, `NEUROCNT_EVALUADOR_SMOKE=0`, `NEUROCNT_EVALUADOR_SMOKE_LIVE=0`).

## Evidencia de cierre técnico CA-neurocnt-worker — 2026-09-23

Operación durable del análisis visual y normativo: registro idempotente por
corrida (`neurocnt:{analisis_id}:v1`), posesión con token rotativo y lease, tres
fases reanudables con una transacción por apertura y cierre (red fuera), omisiones
de proceso, cierre único y completado transversal después. Sin migraciones ni
pgTAP nuevos (D1); contratos, núcleo y migraciones intactos. El adaptador de
consulta protegido se corrige en la ronda de corrección 1 con desviación
autorizada (ver abajo).

| Gate | Comando/entorno | Resultado |
|---|---|---|
| Lock | `uv lock --check` | **PASS** |
| Suites focales sin red | `uv run --frozen python -m pytest services/worker/tests/test_neurocnt_operacion.py services/worker/tests/test_neurocnt_corrida_cli.py -m 'not integracion' -q` | **53 passed** |
| Núcleo | `uv run --frozen python -m pytest packages/clasificador -q` | **127 passed** |
| Contratos | `uv run --frozen python packages/contracts/neurocnt_contracts.py --check` | **OK: 10 schemas; 7 SQL constraints (1 frozen)** |
| Contratos generados (byte-igualdad) | `uv run --frozen python -m pytest packages/contracts/test_pg_jsonschema_contracts.py -q` | **61 passed** |
| Gate Python | `uv run --frozen python scripts/verify.py` | **PASS (rc=0)**: bloque NeuroCNT `213 passed, 8 deselected`; bloque final `1372 passed, 1 skipped, 8 deselected`; 3 pruebas `unittest` del arnés también pasan |
| Arnés PostgreSQL/pgTAP | `PGOPTIONS='-c lc_messages=C' HARNESS_PASSES=1` y shim `sed → gsed`; `bash infra/pg-harness/run.sh --tests` | **PASS: ok=3448, not_ok=0, archivos con fallos=0**; loader: 10 perfiles, 8 cargan, 0 fallos |
| Supabase local con Docker | `pnpm db:reset` seguido de `pnpm db:test` | **PASS: 72 archivos, 3448 tests** |
| CLI de corrida | `pnpm worker:neurocnt:corrida` sin opt-in y con `NEUROCNT_CORRIDA_FIXTURES=1` | **exit 3** sin opt-in (fail-closed, sin cargar configuración) y **exit 0** con opt-in (6 casos, 0 desviados); JSON con códigos, estados y conteos: sin prompt, fragmentos, respuesta cruda, placa, PII ni credenciales |
| Integración real (dos ejecutores + cierre de consulta) | `QTPILLO_TEST_PG_URL=… uv run --frozen python -m pytest services/worker/tests/test_neurocnt_ejecucion_e2e.py -m integracion -q` | **PASS: 4 passed** — dos ejecutores con muerte de proceso (terminal `completada_con_omisiones`), cierre con fragmentos con huella calculada por la base, huella inconsistente rechazada y omisión explícita sin URL |
| Contratos/núcleo/migraciones protegidos | `git diff --exit-code -- packages/contracts/schemas packages/contracts/congelados/lote29 packages/contracts/neurocnt_contracts.py packages/contracts/test_neurocnt_contracts.py packages/contracts/pg_jsonschema_contracts.py packages/clasificador supabase/migrations supabase/tests` | **PASS; sin cambios protegidos** |

La prueba de dos ejecutores contra la base local (Supabase con Docker,
`postgresql://postgres:postgres@127.0.0.1:54322/postgres`) cubre la operación
completa con esquema real: el ejecutor A reclama el trabajo, confirma la
extracción visual (`valida`, cuatro hechos con soportes) y muere con SIGKILL con
la consulta registrada y abierta; `tomar_neurocnt` de B cierra la consulta del
intento perdido como `fallida/lease_expirado`, reutiliza la extracción sin
repetir la llamada, cierra la consulta con fragmentos (la huella la calcula la
base), evalúa y completa el análisis. El desenlace terminal es
`completada_con_omisiones` con la omisión de proceso
`restriccion_por_placa`/`sin_vehiculo` (el fixture no inserta fila de vehículo:
comportamiento diseñado), una sola finalización, una fila por
`(ejecucion, paso_clave, intento)` y las candidatas persistidas en
`clasificaciones` con `fuente='neurocnt'`.

### Ronda de corrección 1: cierre de consulta con fragmentos (desviación autorizada)

- **Defecto corregido (Engram #6457):** `RepositorioConsultasPostgres._cerrar_en_transaccion`
  enviaba `hash_fragmento` en el `INSERT` de `public.consulta_resultados`,
  columna generada por la base (`generated always as
  (encode(extensions.digest(fragmento_snapshot,'sha256'),'hex')) stored`,
  lote 28). PostgreSQL lo rechazaba con
  `psycopg.errors.GeneratedAlways: cannot insert a non-DEFAULT value into column "hash_fragmento"`,
  haciendo inalcanzable `completada` con fuentes reales.
- **Desviación autorizada:** el plan de este CA listaba
  `adaptadores/fuentes/consulta_normativa*.py` como PROTEGIDO. El desarrollador
  autorizó la corrección dentro de este CA con tres condiciones, y la
  invalidación de la evidencia de `CA-neurocnt-consulta` quedó registrada en
  Engram #6458: (1) corregir el archivo, (2) añadir la prueba de integración
  real que faltaba y (3) declarar la desviación. La modificación es
  mínima: se retiran la columna y el parámetro `hash_fragmento` del `INSERT`; la
  relectura y comparación de huellas (`:230-238`) se conservan intactas — la
  base calcula la huella y el adaptador la sigue contrastando.
- **Prueba real añadida (condición 2):** `test_neurocnt_ejecucion_e2e.py` suma
  dos casos contra PostgreSQL real: el cierre con fragmentos devuelve la huella
  que calcula la base y una huella local inconsistente aborta el cierre
  (`HuellaInconsistente`, consulta `fallida/huella_inconsistente`, cero
  fragmentos persistidos). Es la prueba que faltaba: las suites unitarias del
  adaptador usan cursor falso y su única aserción sobre el `INSERT` comprobaba
  una subcadena, nunca la lista de columnas (Engram #6458).
- **Alcance:** contratos, núcleo, migraciones y pgTAP permanecen intactos
  (`git diff --exit-code` vacío); la única modificación fuera del change set
  planificado es la corrección autorizada en el adaptador de consulta.

Las versiones permanecen en `0.0.0` (sin bump ni tag). El rollback consiste en
revertir el change set: sin migraciones no hay efectos de esquema; las
ejecuciones en vuelo quedan recuperables por lease y los reintentos del análisis
las cierran. Los opt-in del CLI quedan apagados por defecto
(`NEUROCNT_CORRIDA=0`, `NEUROCNT_CORRIDA_FIXTURES=0`, `NEUROCNT_CONSULTA_HABILITADA=0`,
`NEUROCNT_INCLUIR_SIMULADAS=0`).

## Evidencia de cierre técnico CA-neurocnt-e2e — 2026-09-23

Recorrido E2E aislado de NeuroCNT en local (arnés `neurocnt_e2e_cli.py` + fixture + dobles congelados), sobre Postgres y Storage de Supabase local reales, con una desviación autorizada mínima: la política RLS `clasificaciones_insert_worker` admite `neurocnt` (lote 94) y su regresión pgTAP (test 71). Sin red externa, sin credenciales y sin proveedores reales.

| Gate | Comando | Resultado |
|---|---|---|
| Migración 94 | `pnpm db:reset` | aplica `20260930000100_94_neurocnt_clasificaciones_insert.sql` tras el lote 91, sin editar lotes previos |
| Regresión de la política | `pnpm db:test` sin el lote 94 | test 71 en rojo: INSERT positivo como worker → `42501 new row violates row-level security policy for table "clasificaciones"` (tests 3, 5-6) |
| Suite pgTAP | `pnpm db:test` | **PASS: 74 archivos, 3464 aserciones**; test 71 (contenido + negativo + positivo) verde; `07_rls_roles.sql` sin cambios |
| Arnés offline | `PGOPTIONS='-c lc_messages=C' HARNESS_PASSES=1 PYTHON=.venv/bin/python bash infra/pg-harness/run.sh --tests` | **PASS: ok=3464 not_ok=0**, test 71 ok=7; perfiles 10 · cargan 8 · fallos 0 |
| Recorrido E2E | `pnpm worker:neurocnt:e2e` | **exit 0 · 4/4 escenarios conformes · 2 candidatas reconstruidas** (`{"escenarios":4,"conformes":4,"candidatas":2,"local":true}`), repetible |
| Suites focales sin red | `uv run --frozen python -m pytest services/worker/tests/test_neurocnt_e2e_cli.py services/worker/tests/test_neurocnt_operacion.py services/worker/tests/test_neurocnt_corrida_cli.py -m 'not integracion' -q` | **71 passed** |
| Gate Python | `uv run --frozen python scripts/verify.py` | **1372 passed, 1 skipped** |
| Lock | `uv lock --check` | resuelve 154 paquetes, sin cambios |
| Protegidos | `git diff --exit-code` sobre contratos, clasificador, adaptadores, orquestación y persistencia | **PASS; el change set solo suma `…_94_…` y `69_…` dentro de `supabase/`** |

El recorrido cubre los cuatro escenarios exigibles: feliz (`completada`, 1 candidata), vacío válido (`sin_coincidencias`, 0 candidatas), fuente caída (`fallida_reintentable` con `conectividad`, consulta cerrada) y muerte del proceso con reanudación (`intentos=2`, extracción reutilizada, consultas `[fallida/lease_expirado, completada]`, sin duplicados). La reconstruibilidad de cada candidata se verifica leyendo la base (ejecución → evaluación → hechos/soportes → fragmentos/fuente/fecha/hash → explicación); el informe publica identificadores, conteos y huellas, nunca fragmentos, placa ni credenciales.

**Rollback:** el lote 94 solo reemplaza una política (`drop policy if exists` + `create policy`); revertir = nueva migración correctiva que la devuelva, nunca editar la 94. Sin cambios de datos. Las versiones permanecen en `0.0.0` (sin bump ni tag); el push remoto y la aplicación al remoto son del desarrollador.

## Limpieza

Los documentos normativos describen el estado actual. La planificación técnica histórica `RoadmapReto1.md` se retiró después de conservar requisitos y decisiones vigentes en sus documentos canónicos. Se mantienen la fuente oficial `LineamientosTecnicos.pdf` y la guía de marca, porque aportan información primaria. Las versiones de JSON Schema identifican contratos, no borradores obsoletos.

Los archivos personales del asistente, entornos, caches, credenciales y pesos siguen ignorados por Git. Las migraciones correctivas se conservan: eliminarlas invalidaría el orden reproducible del modelo.

La integración NeuroCNT consolida las cuatro propuestas originales en [arquitectura/neurocnt.md](arquitectura/neurocnt.md). Se retiraron los originales tras preservar contratos, persistencia, límites de seguridad y secuencia de implementación; los README y la arquitectura general apuntan al flujo vigente.

## CA-robustez-bucle-live — recorrido local completo y diagnosable

Evidencia del CA (Engram #6561, plan #6568). Comandos y resultados:

| Verificación | Comando | Resultado |
|---|---|---|
| Snapshot congelado | `bash scripts/perfil_snapshot_remoto.sh --origen local` | `_meta.clave=perfil-2026-09-v10`, `origen=local`, `commit=e4130f9`, catálogo 18 señales |
| Verificación barata | `pnpm worker:contratos` | exit 2 con hallazgos nombrados: sin capacidad `vlm-claude-haiku-4-5`, `deteccion-objetos`, `motor-reglas-pico-placa`, `ocr-fast-alpr`, `redaccion-egoblur-gen2`; coherencia 0; formato UUID→str OK |
| Recorrido E2E | `pnpm worker:pipeline:e2e` | exit 0: análisis `completado`; 16 etapas con estado declarado; `embedding_near_dup` evaluada (valor 1.0) con candidato; `minimo_senales=6` con `senales_evaluadas_min=6`; `desvio_snapshot.iguales=true` (0 desvíos); `scores` con `score_card` (score 39.0, `descartar`); cadena íntegra; derivadas 2 (redactada + miniatura) |
| Repetibilidad | segunda corrida del comando | proyección determinista idéntica (estados, códigos, near-dup, score, cadena, derivadas, piso y desvío snapshot) |
| Diagnosabilidad | `test_outcome_incompleto_etapas.py` + `test_diagnostico_cierres.py` | outcome incompleto con etapas y código preservado; proyección detallado/minimo; `_sanear`; puerto fail-safe |
| No regresión | `pnpm worker:neurocnt:e2e`; suites `-m "not integracion"` | baseline 34 (imágenes/neuralmask) sin fallos nuevos; pixelguard 272 verde |

**Hallazgos del barrido (GAP 2) y disposición:**

- Productores declarados sin capacidad real (etapas `fallido` o `ok` sin señales):
  `motor-reglas-pico-placa`, `deteccion-objetos`, `redaccion-egoblur-gen2`,
  `ocr-fast-alpr`, `vlm-claude-haiku-4-5`. No bloquean el recorrido; **lote aparte**.
  > Nota (CA-capacidades-vlm-innti, lote 105): la fila `vlm-claude-haiku-4-5` quedó
  > retirada (`activo=false`) y el perfil `perfil-2026-09-v12` apunta `clasificacion_vlm`
  > y `deteccion` a `vlm-innti-dev`, y `ocr_placa` a `ocr-plate-recognizer`.
- Defecto bloqueante corregido en esta corrida: `evaluar_c2pa` emitía `c2pa_valida`
  como `evaluada` con `valor_bool=null` para manifiesto ausente, y el contrato de la
  base exige `valor_bool` en una booleana evaluada (rompía el cierre de cualquier
  imagen sin C2PA). Se alinea con `evaluar_exif`: `omitida` + `dato_ausente`.
- Defecto bloqueante corregido: la frontera de persistencia enviaba `valor` en señales
  `shadow`, que el contrato de la base prohíbe (`senal_no_evaluada_con_valor`); ahora
  `escribir_senales` omite `valor`/`valor_bool` en shadow (el indicador crudo queda en
  `detalle`), consistente con el trigger congelado.

**Sin cambios de esquema ni de contratos JSON**: `supabase/**` y `packages/contracts/**`
intactos; `database.types.ts` sin regenerar.

### Ronda de corrección 1 (validación #6576)

Cierre de tres bloqueantes del arnés, sin cambios de esquema ni de contratos:

- **Captura remota read-only.** `scripts/perfil_snapshot_remoto.sh` ya no emite `GRANT`
  contra el destino: el bootstrap del rol `qtpillo_worker` corre solo con `--origen local`
  sobre una base local verificada (loopback). La consulta es solo SELECT. Guardas cubiertas
  por `scripts/test_perfil_snapshot_remoto.py` (registrado en `scripts/verify.py`).
- **Resolución de URL por origen.** `--origen remoto` exige `SUPABASE_DB_URL` y
  `--origen local` exige `SUPABASE_LOCAL_DB_URL`; la ausencia de la variable del modo o un
  destino local no loopback salen 2, sin fallback ambiguo entre remoto y local.
- **Condiciones de éxito del arnés E2E.** `pipeline_e2e_cli.py` importa y llama
  `verificar_desvio_snapshot`, consulta y publica el conteo de señales evaluadas por
  evidencia, y exige `desvio_snapshot.iguales` y `senales_evaluadas_min ≥
  perfil.minimo_senales` en `recorrido_conforme`. Pruebas negativas en
  `test_pipeline_e2e_cli.py` (desvío de snapshot y piso de señales incumplido).

## Evidencia del CA-relato-ciudadano-evaluador-neurocnt

Cambio aditivo sobre el evaluador normativo: el relato del ciudadano entra como apartado
opcional de la solicitud v2, con contrato nuevo al lado de v1 (nunca reescrito), identidad
del evaluador a prompt v2 (misma clave) y aviso `2026-09-v3` con política 1.1.

| Verificación | Comando | Resultado |
|---|---|---|
| Contratos (v2 registrado, migración 108 sin deriva, test 20 regenerado) | `uv run --frozen python -m pytest packages/contracts -q` | verde |
| Núcleo (puerta, apartado, cita al relato depurada) | `uv run --frozen python -m pytest packages/clasificador -q` | verde |
| Adaptador y smoke (entrega, inyección/PII inertes, versionado) | `uv run --frozen python -m pytest services/worker/tests/test_neurocnt_evaluador*.py -m "not integracion" -q` | verde |
| Orquestación (puerta por aviso, persistencia v2, no-entrega a otros consumidores) | `uv run --frozen python -m pytest services/worker/tests/test_neurocnt_relato_orquestacion.py services/worker/tests/test_neurocnt_operacion.py -m "not integracion" -q` | verde |
| Contrato de la base (v1-o-v2) | `supabase db reset` + `supabase test db` (test 98) | verde: migraciones 108/109/110 aplican limpias y el pgTAP 98 pasa |
| Identidad v2 (idempotencia, colisión) | `supabase test db` (tests 67 y 99) | verde: 4325/4325 pgTAP, incluidos 67, 99, 77 y 12 |
| Aviso v3 y reconsentimiento | `supabase test db` (test 77 actualizado a v3) | verde: la huella de `2026-09-v3` coincide y el reconsentimiento exige v3 |
| Política 1.1 (huella y texto) | `pnpm --filter web test --watch=false --include src/app/funcionalidades/privacidad/contenido/politica-privacidad.spec.ts` | verde: 13/13 |
| Reconsentimiento web | `pnpm --filter web test --watch=false --include src/app/funcionalidades/captura/servicios/cola-offline.reconsentimiento.spec.ts` | verde: 7/7 |
| Web completa, lint y build | `pnpm --filter web test --watch=false`, `pnpm --filter web lint`, `pnpm --filter web check` | test: 85 fallas preexistentes de entorno (localStorage no disponible en este Node) idénticas a la línea base, +1 prueba nueva verde; lint y check verdes |
| E2E legal (Playwright) | `pnpm --filter web e2e` | pendiente reproducible: exige servidor y `apps/web/.env`; el aviso v3 y el reconsentimiento ya se cubren por pgTAP 77 y las specs unitarias |

Los 14 criterios del CA se mapean a los comandos de arriba. Las suites Python, las puertas de
Supabase local y las specs web focalizadas se ejecutaron y quedaron verdes; las 85 fallas web de la
corrida completa son de entorno (idénticas a la línea base sin este cambio). El E2E legal queda como
pendiente reproducible con dueño (el desarrollador) y pasos exactos, sin presentar el smoke offline
como comprobación real.
