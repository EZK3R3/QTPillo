# Modelo de datos de QTPillo

Este es el **único documento canónico del modelo de datos**. Describe la base Supabase (PostgreSQL 17) del piloto tal como la definen los 152 archivos de migración actuales de `supabase/migrations/` (151 numerados con los lotes 01–132 y 140–145 —tres con cada uno de los números 34, 35 y 36 y dos con cada uno de los números 86, 99, 100, 102, 108, 116 y 118— y 1 legacy sin numerar; el baseline histórico de 51 se conserva en HANDOVER): qué tablas existen, qué significa cada columna, qué garantiza cada trigger, quién puede leer y escribir qué, cómo se encola y se ejecuta el análisis, cómo se encadena la custodia, cómo se retiene y se borra, y qué contratos ofrece la base a cada módulo. Dice **qué es** el modelo y **por qué** es así.

**Para quién.** Para quien construya cualquier módulo que hable con la base: el worker de inferencia, la API, el backoffice, la PWA, el servidor MCP o las pruebas. Este documento orienta la implementación; consultar las firmas y restricciones exactas en las migraciones y pruebas antes de escribir un adaptador. Si algo aquí contradice una migración, manda la migración y este documento tiene un error que hay que corregir.

**Cómo leerlo.** Las secciones 1 a 4 fijan principios, esquemas, extensiones y el mapa entidad-relación. La sección 5 describe las tablas del expediente, del motor, de la operación, de las métricas del reto, de la medición de uso, de las cifras públicas y de las divisiones territoriales del mapa del backoffice; la sección «Extensión NeuroCNT» enlaza sus 14 tablas y sus contratos. Las secciones 6 y 7 son la referencia de enums, máquinas de estado, funciones y triggers. Las secciones 8 a 12 explican los mecanismos transversales (cola, motor anti-fraude, Storage, RLS, retención). Las secciones 13 a 17 cubren los catálogos sembrados, los contratos por módulo, las migraciones y pruebas, las decisiones de diseño y los límites conocidos. Los documentos hermanos son [`arquitectura.md`](arquitectura.md) (módulos, fronteras, flujo extremo a extremo) y [`sistema-antifraude.md`](sistema-antifraude.md) (las 17 señales, la normalización y la fórmula del score); la trazabilidad con los lineamientos L01-L23 está en [`../requisitos.md`](../requisitos.md).

**Leyenda de roles.** Se usan estas siglas en todo el documento:

| letra | rol | identidad en la base |
|---|---|---|
| **C** | ciudadano | JWT de Supabase Auth con `perfiles.rol = 'ciudadano'`, incluida la sesión anónima (`is_anonymous = true`). Rol de PostgreSQL `authenticated` |
| **V** | validador | JWT con `perfiles.rol = 'validador'`. Rol `authenticated` |
| **A** | administrador | JWT con `perfiles.rol = 'administrador'`. Superconjunto de V. Rol `authenticated` |
| **W** | worker | rol de PostgreSQL `qtpillo_worker` (LOGIN, sin `BYPASSRLS`), usado por `services/worker` |
| **I** | integración | rol de PostgreSQL `qtpillo_api` (LOGIN, sin `BYPASSRLS`), usado por `services/api` y `services/mcp` para lo que no tiene usuario detrás: autenticar clientes por api key, firmar eventos, servir expedientes y listados a un cliente de integración, verificar la cadena, y registrar la decisión de la persona identificada por los claims verificados del JWT que el servicio reenvía: `registrar_decision_api()` para la API (DA-36) y `registrar_decision_mcp()` para un cliente de integración (DA-42). Solo lectura del expediente y escritura en `auditoria_log`; nunca escribe el expediente ni decide por sí mismo |
| **Sim** | simulador | rol de PostgreSQL `qtpillo_simulador` (LOGIN, sin `BYPASSRLS`, sin membresía en `qtpillo_worker`), usado por `services/simulador`. Lee y escribe resultados solo de las corridas que la administración reserva para simulación, siempre con `origen_dato = 'simulado'` (DA-27, DA-28; §8.1) |
| **S** | sistema | `postgres` como owner de las funciones `SECURITY DEFINER`, los triggers, `pg_cron` y `service_role` en Storage. Nunca es un rol de aplicación |

Además, **P** designa al público sin sesión (rol `anon`): solo lee catálogos y verifica expedientes.

**Leyenda de marcadores.** Una fila de catálogo con `verificado = false` o una `fuente_normativa` que empieza por `PENDIENTE:` es un valor de arranque que nadie ha cotejado contra el texto oficial; un `[DEFAULT]` en `base_legal` o en la descripción de una configuración marca un valor elegido por el equipo sin respaldo jurídico o empírico todavía. Estos marcadores son consultables por SQL y forman parte del contrato: el motor y el backoffice los muestran, nunca los ocultan.

---

## Extensión NeuroCNT

Los lotes 27–30 integran NeuroCNT sobre el expediente existente. La especificación única de esta capacidad es [neurocnt.md](neurocnt.md): flujo, contratos, sus 14 tablas, invariantes, permisos, retención y secuencia de implementación.

`neurocnt_ejecuciones` pertenece a una corrida y reporte mediante FK compuesta, fija perfil/pipeline y controla intentos con token y latido (lease de 10 minutos). El job `neurocnt_recuperar_colgados` cierra cada 5 minutos las ejecuciones con el lease vencido y los subtrabajos vivos de un análisis que ya no puede retomarlos (§12.2); el cierre del intento perdido deja las filas que exige el cierre diferido ([neurocnt.md](neurocnt.md)). Sus extracciones, hechos, consultas y evaluaciones registran el conjunto exacto entregado a cada proveedor, incluso cuando la salida está vacía. Las candidatas `clasificaciones.fuente = neurocnt` requieren ejecución, evaluación, método, hechos y fragmentos normativos del mismo trabajo. Las clasificaciones humanas y los formatos históricos conservan su contrato.

Los catálogos `hechos_catalogo` y `fuentes_normativas` son administrables; las definiciones utilizadas son inmutables y una fuente debe estar activa y verificada para consultarla. La allowlist normativa solo se escribe por la RPC auditada `publicar_fuente_normativa()` y cada fuente lleva una marca `simulada` inmutable: una fuente simulada solo origina consultas con `qtpillo.entorno='desarrollo'` (lote 82–84, DA-39). El cierre de cada fase valida sus hijos en la misma transacción. La retención anonimiza snapshots y textos del caso preservando hashes, IDs y custodia; los fragmentos institucionales públicos se conservan.

## 1. Principios

Siete principios gobiernan el modelo. Cada uno tiene una consecuencia concreta en el esquema y una prueba pgTAP que lo verifica.

| # | principio | qué implica en el modelo | dónde se verifica |
|---|---|---|---|
| 1 | **Minimización** | Solo se guarda lo que hace falta para probar el hecho y decidir. EXIF a lista blanca de 8 etiquetas; RUNT sin propietario (`additionalProperties: false`); dirección a nivel de vía; alias de 40 caracteres en lugar de nombre; IP y user agent anonimizados a 90 días; sin imagen anotada; el score no se muestra al autor, que ve su expediente solo por `mis_reportes()`; la salida pública de `verificar_expediente()` redondea horas y prohíbe payloads, ubicación y placas | `11_verificar_expediente`, `07_rls_roles`, `04_evidencias_write_once` |
| 2 | **Write-first** | La evidencia se guarda antes de analizarse. El binario sube a Storage con el JWT del usuario; luego `crear_reporte()` inserta en **una sola transacción** el reporte, sus 1..3 evidencias y la corrida `analisis` versión 1, y los triggers añaden en esa misma transacción los eventos de custodia. Si algo falla, no queda nada a medias; el objeto huérfano lo limpia la retención | `03_reportes_write_first`, `10_cola_jobs` |
| 3 | **Sin datos personales en la cadena** | `custodia_eventos` no admite claves de datos personales en el payload (`custodia_payload_valido()`), no tiene FK a `auth.users` y nunca se borra. Así la cadena sobrevive intacta a la purga por retención | `06_custodia_cadena`, `10_cola_jobs` |
| 4 | **Todo verificable** | Cada hecho del expediente deja un evento encadenado por hash SHA-256 con secuencia y hora de servidor; `verificar_cadena()` recomputa la cadena; los sellos de tiempo y la firma Ed25519 anclan la cabeza; la base recomputa el score a partir de las señales que lo sustentan y rechaza el que no cuadre | `06_custodia_cadena`, `15_antifraude_scores` |
| 5 | **La IA nunca sanciona** | `aprobado`, `rechazado` y `devuelto` solo son alcanzables desde el trigger `decisiones_aplicar`, que exige una persona con rol de validación distinta del autor. La fila de `decisiones` solo entra por las puertas por canal `registrar_decision_api()` y `registrar_decision_mcp()`, sobre el cuerpo común `registrar_decision_canal()`: ni el worker ni ninguna sesión tienen INSERT sobre la tabla. La banda `aceptar` del score significa «la IA considera auténtica la evidencia», nunca «aprobado» | `05_maquina_estados`, `08_decisiones` |
| 6 | **Frugal en el free tier** | Original de hasta 1,5 MB y 2048 px de lado; sin imagen anotada (los overlays se dibujan desde `evidencias.detecciones`); la cola es una tabla, no un broker; los originales se purgan a los 90 días de la decisión; un job `ping_actividad` mitiga la pausa por inactividad | `09_storage_politicas`, `10_cola_jobs` |
| 7 | **Deny-by-default** | RLS habilitada en las 58 tablas de `public` y `antifraude`; una celda vacía de la matriz rol × tabla × operación es una denegación; `revoke all` seguido de grants mínimos; funciones con `set search_path = ''`; el rol vive en `perfiles`, no en el JWT; `is_anonymous` se trata de forma explícita; los tres roles de conexión (`qtpillo_worker`, `qtpillo_api`, `qtpillo_simulador`) no tienen `BYPASSRLS` | `07_rls_roles`, `01_estructura` |

---

## 2. Esquemas y frontera

La base tiene dos esquemas propios, y la línea entre ellos es una decisión de diseño, no de organización:

> **PixelGuard decide cómo se mide el fraude; QTPillo decide cómo ese resultado se identifica, persiste, protege, audita, retiene y conecta con el expediente.**

PixelGuard es el módulo anti-fraude (`packages/pixelguard`): un paquete puro que recibe imágenes, metadatos y el perfil de ejecución vigente, y devuelve señales, scores y agregación. No conoce la base. El esquema `antifraude` es el lugar donde ese resultado se guarda con la forma que el motor le da; el esquema `public` es todo lo demás.

| aspecto | `public` | `antifraude` |
|---|---|---|
| qué contiene | identidad, catálogos normativos, configuración, núcleo probatorio (reportes, evidencias, sellos), corrida del análisis y sus resultados no anti-fraude (etapas, clasificaciones, vehículos, contexto), decisión humana, custodia, auditoría, dataset, clientes de integración, vistas de métricas, medición de uso y cifras públicas | catálogo de señales, calibraciones, perfiles de ejecución, señales medidas, scores por evidencia, scores por reporte, embeddings |
| tablas | 57: 26 del expediente, el motor y la operación; 6 del gobierno del dataset; 2 del productor remoto de IA generada (aceptación y caché); 2 de métricas del reto; 14 de NeuroCNT; 5 del broker OAuth del MCP; 2 de la medición de uso y las cifras públicas | 9 |
| quién escribe | la API a través de funciones (`crear_reporte` con el JWT del usuario; `registrar_decision_api` y `registrar_decision_mcp` como `qtpillo_api` con los claims verificados de la persona que decide; `registrar_acceso_evidencia`, `firmar_evento`, `solicitar_sello_expediente` como `qtpillo_api`), el worker en las tablas del pipeline, el simulador solo en las corridas reservadas, el backoffice en catálogos (A) y, a través de la API, en `decisiones`; para configuración, perfiles de ejecución, claves de firma y clientes de integración, solo por las RPC de administración auditadas, los triggers en la custodia; `qtpillo_api` solo escribe directamente en `auditoria_log` | el worker (`qtpillo_worker`) con el resultado de PixelGuard y el simulador en sus corridas reservadas; el administrador en el catálogo, las calibraciones y los perfiles |
| quién lee | según la matriz RLS (§11); `qtpillo_api` lee el expediente completo para servirlo a la integración | el backoffice (V, A), el worker, `qtpillo_api` (scores, scores por evidencia y señales, para el MCP), las vistas de métricas; el catálogo de señales es público; el autor del reporte **no** lee sus señales ni su score |
| expuesto por PostgREST | sí | sí: `[api].schemas = ["public", "graphql_public", "antifraude"]` en `supabase/config.toml`; en el proyecto remoto se añade en *Exposed schemas* |
| enums | los 38 viven en `public`, también los que solo usa `antifraude`, porque un tipo compartido por dos esquemas tiene que vivir en uno solo | ninguno |

Un tercer esquema, `extensions`, aloja pgcrypto, PostGIS, pgvector y pg_jsonschema. Todas las funciones del modelo corren con `set search_path = ''`, así que cada referencia a una extensión va calificada: `extensions.digest()`, `extensions.st_contains()`, `net.http_delete()`, `cron.schedule()`, `vault.decrypted_secrets`.

---

## 3. Extensiones

| extensión | esquema | uso en el modelo | sin ella se pierde |
|---|---|---|---|
| `pgcrypto` | `extensions` | `digest(…, 'sha256')` para el hash del aviso legal, la cadena de custodia, el hash del motivo de una decisión, la api key de integración (`gen_random_bytes`) y su hash, y el SHA-256 del payload de una evaluación de métricas | la cadena de custodia y el consentimiento verificable |
| `postgis` | `extensions` | `geography(Point, 4326)` en `reportes.ubicacion` y `ciudades.centro`; `geometry(MultiPolygon, 4326)` en `ciudades.limite`; `st_contains` para el geofence en cada inserción; `st_makepoint`/`st_setsrid` para redondear la ubicación al purgar; `st_hexagongrid`, `st_transform` y `st_asgeojson` para el mapa de calor por celdas (§7.2); `geometry(MultiPolygon, 4326)` en `territorios.geom` con `st_covers` para asignar cada reporte a su territorio y `st_geomfromgeojson`, `st_makevalid`, `st_isvalid` y `st_asgeojson` para cargar y servir sus polígonos (§5.11) | el geofence de ciudad, la señal `gps_en_ciudad`, la deduplicación espacial y el mapa de calor |
| `vector` | `extensions` | `vector(768)` en `antifraude.evidencia_embeddings` con índice HNSW y operador coseno `<=>` | la señal `embedding_near_dup` (near-duplicates por embedding) |
| `pg_jsonschema` | `extensions` | `json_matches_schema()` en los `CHECK` de todo JSONB contractual (32 CHECK generados desde `packages/contracts/schemas/`, que contiene 61 esquemas, más el de `regiones_redactadas` del lote 0099); el lote 99 la usa además en el CHECK de `estadisticas_publicas_instantaneas` y en `registrar_eventos_uso()`, que valida cada lote de medición contra `eventos_uso.v1` | la validación de forma de los payloads en la base; la lista blanca del RUNT y del EXIF dejaría de ser una garantía |
| `pg_cron` | `cron` | los diez jobs de §12.2: retención diaria, reconciliación del borrado, recuperación de análisis y de ejecuciones NeuroCNT colgados, ping de actividad, refresco de las cifras públicas, retención de la medición de uso y purgas de huérfanos de Storage, del broker OAuth y de los rechazos agregados | la retención automática (L06), la recuperación de workers muertos y las cifras públicas por instantánea |
| `pg_net` | `net` | `http_delete` contra la Storage API desde `ejecutar_retencion()`; `_http_response` para reconciliar | el borrado de objetos de Storage desde la base |
| `supabase_vault` | `vault` | `vault_secreto('supabase_url')` y `vault_secreto('service_role_key')` leídos solo por `postgres` | la retención tendría que llevar un secreto en una migración, lo que está prohibido |

`pg_jsonschema` evalúa con semántica draft-7 (DA-37): un esquema que llega a un `CHECK` expresa las tuplas de longitud fija con `items` de un solo esquema más `minItems` y `maxItems`, y no usa `prefixItems` ni `items` booleano, que la extensión ignora o interpreta como «array vacío». La validación posicional que el esquema deja de expresar la hace SQL: `neurocnt_visual_salida_bbox_positiva` exige, con `jsonb_path_exists`, que el ancho y el alto de cada `bbox` de `extracciones_visuales.respuesta_canonica` sean mayores que cero. `packages/contracts/check_contracts.py` rechaza esas palabras clave en los esquemas destinados a la base.

No hay extensión de colas: la cola de análisis es la propia tabla `public.analisis` con `FOR UPDATE SKIP LOCKED` (§8). La exclusión «un solo perfil vigente» usa los operadores de rango nativos de gist sobre `tstzrange`, sin `btree_gist`.

---

## 4. Diagrama entidad-relación

```mermaid
erDiagram
    auth_users ||--|| perfiles : "1:1 por trigger"
    auth_users ||--o{ reportes : "autor_id"
    perfiles ||--o{ decisiones : "validador_id"

    avisos_legales ||--o{ reportes : "aviso_legal_id"
    ciudades ||--o{ reportes : "ciudad_id (geofence)"
    ciudades ||--o{ reglas_pico_placa : "ciudad_id"
    ciudades ||--o{ dias_no_habiles : "ciudad_id (null = nacional)"
    infracciones ||--o{ infraccion_literales : "codigo_infraccion"
    infracciones ||--o{ valores_comparendo : "codigo_infraccion"
    parametros_anuales ||--o{ valores_comparendo : "anio"
    infraccion_literales ||--o{ clasificaciones : "(codigo, literal)"
    infraccion_literales ||--o{ decisiones : "(codigo, literal)"
    infraccion_literales ||--o{ dataset_muestras : "(codigo, literal)"

    reportes ||--o{ evidencias : "1..3 originales + derivadas"
    reportes ||--o{ analisis : "(reporte_id, version)"
    reportes ||--o| contexto_reporte : "1:1"
    reportes ||--o{ vehiculos_reporte : "un objetivo"
    reportes ||--o{ clasificaciones : "propuestas"
    reportes ||--o{ decisiones : "append-only"
    reportes ||--o{ custodia_eventos : "cadena por reporte"
    reportes ||--o{ auditoria_log : "reporte_id opcional"
    reportes o|--o| reportes : "duplicado_de"
    reportes o|--o| scores : "score_vigente_id"
    reportes o|--o| clasificaciones : "clasificacion_vigente_id"
    reportes ||--o| dataset_muestras : "reporte_id unique"
    reportes ||--o{ sellos_tiempo : "objetivo expediente (sin FK)"

    evidencias ||--o{ evidencias : "derivada_de"
    evidencias ||--o{ vehiculos_reporte : "evidencia_id"
    evidencias ||--o{ evidencia_embeddings : "(evidencia, modelo)"
    evidencias ||--o{ senales_antifraude : "evidencia_id"
    evidencias ||--o{ scores_evidencia : "evidencia_id"
    evidencias ||--o{ sellos_tiempo : "objetivo evidencia (sin FK)"
    evidencias ||--o| dataset_muestras : "evidencia_id"

    analisis ||--o{ analisis_etapas : "(analisis, etapa)"
    analisis ||--o{ clasificaciones : "analisis_id"
    analisis ||--o{ senales_antifraude : "analisis_id"
    analisis ||--o{ scores_evidencia : "analisis_id"
    analisis ||--|| scores : "una fila por corrida"
    perfiles_ejecucion ||--o{ analisis : "perfil_ejecucion_id"
    perfiles_ejecucion ||--o{ scores : "perfil_ejecucion_id"
    perfiles_ejecucion ||--o{ perfil_modelos : "perfil_id"
    perfiles_ejecucion }o--|| configuraciones : "pipeline, pesos, umbrales, bandas"
    perfiles_ejecucion }o--o| calibraciones : "calibracion_id"
    calibraciones ||--o{ calibracion_senales : "calibracion_id"
    calibraciones }o--o| configuraciones : "umbrales y pesos producidos"
    senales_catalogo ||--o{ calibracion_senales : "clave"
    senales_catalogo ||--o{ senales_antifraude : "clave"
    scores ||--o{ decisiones : "score_id"
    scores_evidencia }o--|| scores : "agregacion minimo_con_consenso"

    modelos_ia ||--o{ perfil_modelos : "modelo_id"
    modelos_ia ||--o{ evidencias : "modelo_id (derivadas)"
    modelos_ia ||--o{ analisis_etapas : "modelo_id"
    modelos_ia ||--o{ clasificaciones : "modelo_id"
    modelos_ia ||--o{ vehiculos_reporte : "modelo_ocr_id"
    modelos_ia ||--o{ senales_antifraude : "modelo_id"
    modelos_ia ||--o{ evidencia_embeddings : "modelo_id"
    modelos_ia ||--o{ calibracion_senales : "modelo_id"

    claves_firma ||--o{ custodia_eventos : "clave_firma_id"
    clientes_integracion ||--o{ decisiones : "cliente_integracion_id"
    clientes_integracion ||--o{ auditoria_log : "cliente_integracion_id"
    politicas_retencion ||--o{ custodia_eventos : "citada en payload retencion_*"
    configuraciones ||--o{ configuraciones : "versiones por clave"
    perfiles_ejecucion ||--o{ evaluaciones_corridas : "perfil_ejecucion_id"
    dataset_versiones o|--o{ evaluaciones_corridas : "dataset_version_id"
    evaluaciones_corridas ||--o{ evaluacion_resultados : "corrida_id"
```

Las 76 tablas se distribuyen en 67 de `public` y 9 de `antifraude` (las que exige `01_estructura.sql`). Además de las que se nombran abajo, `public` tiene `retroalimentaciones` (la opinión del equipo sobre las sugerencias del sistema, §5.7), las dos de la exportación del dataset de entrenamiento (§5.9), las dos de los avisos salientes del webhook (`avisos_salientes`, `avisos_intentos`, lote 116), las dos de las divisiones territoriales (`territorios`, `fuentes_geograficas`, §5.11), `dataset_proveedores_aceptacion` y `cache_ia_generada` (gobierno del productor remoto de IA generada, §17), las cinco del broker OAuth del MCP (lote 95, §15.1) y las dos de la medición de uso y las cifras públicas (`eventos_uso`, `estadisticas_publicas_instantaneas`, §5.9). Las 26 tablas base de `public` son (`perfiles`, `avisos_legales`, `infracciones`, `infraccion_literales`, `parametros_anuales`, `valores_comparendo`, `ciudades`, `reglas_pico_placa`, `dias_no_habiles`, `modelos_ia`, `configuraciones`, `politicas_retencion`, `reportes`, `evidencias`, `sellos_tiempo`, `analisis`, `analisis_etapas`, `clasificaciones`, `vehiculos_reporte`, `contexto_reporte`, `decisiones`, `custodia_eventos`, `auditoria_log`, `claves_firma`, `dataset_muestras`, `clientes_integracion`) y 9 en `antifraude` (`senales_catalogo`, `calibraciones`, `calibracion_senales`, `perfiles_ejecucion`, `perfil_modelos`, `senales_antifraude`, `scores_evidencia`, `scores`, `evidencia_embeddings`). Las 6 tablas del gobierno del dataset (`dataset_versiones`, `dataset_distribucion`, `dataset_proveedores_remotos`, `dataset_transferencias`, `dataset_retiros`, `dataset_retiros_version`) se describen en §5.9, igual que las 2 de métricas del reto (`evaluaciones_corridas`, `evaluacion_resultados`); las 14 de NeuroCNT, en [neurocnt.md](neurocnt.md).

### 4.1 Relaciones en palabras

| relación | cardinalidad | regla de negocio |
|---|---|---|
| `auth.users` → `perfiles` | 1:1 | La fila de `perfiles` nace por trigger en el alta de Auth (también para sesiones anónimas) con rol `ciudadano`. No existe política INSERT: la aplicación nunca la crea. Se borra solo por `on delete cascade` desde `auth.users` |
| `auth.users` → `reportes` | 1:N | `autor_id` lo fija el trigger con `auth.uid()`: nadie reporta en nombre de otro |
| `reportes` → `evidencias` | 1:N (1..3 originales) | Entre 1 y 3 originales por reporte (`orden` 1..3, único por tipo); las derivadas (`redactada`, `miniatura`, `mapa_forense`) cuelgan de un original por `derivada_de`. Un original puede tener dos mapas forenses (uno por modelo) |
| `reportes` → `analisis` | 1:N | Una fila por corrida, `unique (reporte_id, version)`. Reintentar no crea filas; devolver un reporte crea la versión N+1 |
| `analisis` → `antifraude.scores` | 1:1 | `unique (analisis_id)`: un solo score oficial por corrida. `reportes.score_vigente_id` apunta al último, y lo fija un trigger |
| `analisis` → `antifraude.scores_evidencia` | 1:N (una por evidencia) | El score del reporte es el mínimo de los scores por evidencia; `evidencia_determinante_id` registra cuál fijó el mínimo |
| `analisis` × `evidencias` × `senales_catalogo` → `senales_antifraude` | 1 fila por terna | Toda señal se guarda por evidencia, también las de ámbito reporte (se replican). Así cada foto tiene su propio conjunto completo y su propia renormalización |
| `reportes` → `contexto_reporte` | 1:0..1 | Clave primaria = `reporte_id`. Es derivado y recomputable: la única tabla del pipeline con UPDATE normal para el worker |
| `reportes` → `vehiculos_reporte` | 1:N, un objetivo | Índice único parcial `where es_objetivo`: un solo vehículo objetivo por reporte |
| `reportes` → `clasificaciones` | 1:N | Propuestas del VLM (`vlm`), del motor de reglas (`motor_reglas`) y la confirmada por la persona (`humano`, creada solo por `decisiones_aplicar` al aprobar). `clasificacion_vigente_id` apunta a la humana cuando existe |
| `reportes` → `decisiones` | 1:N | Append-only. Corregir es registrar otra decisión; ambas quedan en la cadena |
| `reportes` → `custodia_eventos` | 1:N | Una cadena **por reporte**, `unique (reporte_id, secuencia)`. No hay cadena global |
| `reportes` → `reportes` (`duplicado_de`) | 0..1 | Un reporte marcado `duplicado` apunta al original; `duplicado_de <> id` |
| `infracciones` → `infraccion_literales` → (`clasificaciones`, `decisiones`, `dataset_muestras`) | FK compuesta `(codigo, literal)` | Un literal solo tiene sentido dentro de su código: el par `(C.02, z)` falla por FK, no por validación de aplicación |
| `configuraciones` → `perfiles_ejecucion` | 4 FK obligatorias | El perfil fija por id qué versión de `pipeline`, `pesos_senales`, `umbrales_senales` y `umbrales_score` corren juntas. El worker no lee configuraciones por clave: lee el perfil |
| `perfiles_ejecucion` → `perfil_modelos` → `modelos_ia` | 1:N:1 | Qué versión exacta de modelo usa cada etapa. Un perfil vigente debe declarar modelo para `ia_generada`, `recaptura`, `duplicados` y `embeddings` (constraint trigger diferido) |
| `perfiles_ejecucion` → `analisis` y → `scores` | 1:N | La corrida se estampa con el perfil vigente al encolarse; el score debe citar el mismo perfil que la corrida |
| `calibraciones` → `calibracion_senales` | 1:N, `on delete cascade` | Una corrida de calibración produce un resultado por señal; el perfil que la cite debe usar los umbrales que ella produjo |
| `modelos_ia` → 8 tablas | 1:N | Todo resultado automático (derivada, etapa, clasificación, OCR, señal, embedding, calibración, modelo de perfil) referencia el modelo que lo produjo. Un modelo retirado se marca `activo = false`, jamás se borra |
| `sellos_tiempo` → (`evidencias` \| `reportes`) | polimórfica sin FK | `objetivo_tipo` discrimina; un trigger sustituye a la FK que no se puede declarar |
| `claves_firma` → `custodia_eventos` | 1:N | Un evento firmado cita la clave pública con la que se verifica. Rotar es cerrar `vigente_hasta` e insertar otra; borrar invalidaría firmas históricas |
| `clientes_integracion` → (`decisiones`, `auditoria_log`) | 1:N | Una decisión `via = 'mcp'` exige cliente; cada llamada de integración deja fila de auditoría con su cliente |
| `dataset_muestras` → `reportes`, `evidencias` | 1:0..1 | `reporte_id` es único: cada muestra se inyecta una vez y su resultado es el score oficial de ese reporte |
| `evaluaciones_corridas` → `evaluacion_resultados` | 1:N | Una fila por métrica y dimensión de la corrida, `unique (corrida_id, familia, metrica, dimension_tipo, dimension_valor)`; las dos tablas son append-only |
| `perfiles_ejecucion`, `dataset_versiones` → `evaluaciones_corridas` | 1:N | La corrida cita siempre el perfil evaluado y, cuando la clave del dataset existe, su `dataset_version_id` |

---

## 5. Catálogo de tablas

Convenciones comunes a todas las tablas: identificadores en snake_case español sin tildes; `id uuid primary key default gen_random_uuid()` salvo donde la clave natural es mejor (`infracciones.codigo`, `ciudades.codigo_dane`, `parametros_anuales.anio`, `senales_catalogo.clave`) o donde una secuencia `bigint identity` es más barata (`custodia_eventos`, `auditoria_log`); `creado_en`/`actualizado_en` de tipo `timestamptz`; `actualizado_en` lo fija el trigger `set_actualizado_en` e ignora lo que envíe el cliente; las columnas de hecho (`recibido_en`, `secuencia`, `hash`, `ocurrido_en`, `tomado_en`, `latido_en`, `finalizado_en`, `intento`, `recuperado_en`) las asigna la base —en un trigger, o en un default cuando no hay trigger— y el cliente no las manda. Toda columna de hecho se fecha con `clock_timestamp()`, nunca con `now()`: `now()` se congela al inicio de la transacción, así que en una transacción larga o a través del pooler fecharía el hecho antes de que ocurra y haría que dos instantes del mismo flujo dejaran de ser comparables. En las tablas de columnas, «W/L» abrevia «quién escribe / quién lee» con la leyenda de roles del encabezado. El rol de integración **I** (`qtpillo_api`) tiene SELECT total sobre las 14 tablas del expediente (`reportes`, `evidencias`, `sellos_tiempo`, `analisis`, `analisis_etapas`, `clasificaciones`, `vehiculos_reporte`, `contexto_reporte`, `decisiones`, `custodia_eventos`, `perfiles`, `antifraude.scores`, `antifraude.scores_evidencia`, `antifraude.senales_antifraude`), sobre los catálogos públicos y sobre `auditoria_log` (donde además inserta); se lista en la matriz de §11 y solo se repite en las fichas donde importa. El simulador (Sim) lee y escribe solo filas de corridas reservadas para simulación: sus políticas `<tabla>_<op>_simulador` están en §11 y el mecanismo en §8.1.

### 5.1 Identidad y consentimiento

#### `public.perfiles`

Una fila es la identidad de aplicación de una cuenta de Supabase Auth, y es el **único lugar del modelo donde vive el rol**. El rol está en tabla y no en los claims del JWT para que un token no pueda auto-otorgarse `validador`.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK, FK `auth.users(id) on delete cascade` | Mismo id que la cuenta de Auth | 1:1 estricto; borrar la cuenta borra el perfil |
| `rol` | `rol_usuario` | not null, default `ciudadano` | `ciudadano`, `validador`, `administrador` | La autorización de toda la matriz RLS depende de esta columna |
| `alias` | `text` | null, ≤ 40 caracteres | Apodo opcional | Minimización: no se pide el nombre legal; nada es obligatorio al registrarse |
| `activo` | `boolean` | not null, default true | Cuenta habilitada | Desactivar sin borrar (los reportes conservan `autor_id`) |
| `anonimizado_en` | `timestamptz` | null | Cuándo la retención anuló el alias | La fila nunca se borra por retención; esta marca deja constancia de la anonimización |
| `creado_en`, `actualizado_en` | `timestamptz` | not null, default `now()` | Auditoría técnica | `actualizado_en` lo fija el trigger |

Restricciones e índices: `perfiles_alias_largo` (alias ≤ 40); índice `perfiles_rol_idx (rol)`.

Triggers: `trg_auth_users_perfil` (AFTER INSERT en `auth.users` → inserta el perfil con rol `ciudadano`, `on conflict do nothing`); `trg_perfiles_rol` (BEFORE UPDATE → si cambia `rol` y hay `auth.uid()` en sesión, el llamante debe ser `administrador`; sin JWT es el owner en SQL directo, que ya está fuera de la RLS); `trg_perfiles_actualizado` (BEFORE UPDATE → `actualizado_en = now()`).

W/L: escribe S (trigger de alta), C (solo su propia fila: el alias), A (cualquier fila, incluido el rol). `authenticated` tiene UPDATE solo por columna sobre `alias` y `rol`: `activo`, `anonimizado_en` y las marcas de tiempo no las cambia ningún cliente (las fija la retención o el owner). Lee C (la propia), V y A (todas). Sin INSERT ni DELETE para ningún rol de aplicación.

#### `public.avisos_legales`

Una fila es una versión publicada del aviso de tratamiento de datos (Ley 1581/2012). Es la prueba documental del consentimiento y **no se purga nunca**.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | Identificador que la PWA devuelve en `crear_reporte()` | |
| `version` | `text` | not null, unique | Etiqueta legible (`2026-09-v1`) | Clave natural para la migración de datos |
| `titulo` | `text` | not null | Título mostrado | |
| `contenido_md` | `text` | not null | Texto completo en Markdown | Lo que el ciudadano leyó |
| `sha256` | `text` | generada siempre, stored | `encode(digest(contenido_md, 'sha256'), 'hex')` | La PWA calcula el mismo hash con WebCrypto sobre el texto en UTF-8 y lo devuelve como `consentimiento_hash`; el trigger de `reportes` aborta si no coincide con el aviso vigente. Se usa la sobrecarga `digest(text, text)` porque `convert_to()` es `STABLE` y PostgreSQL rechaza expresiones de generación no inmutables |
| `vigente_desde` | `timestamptz` | not null, default `now()` | | |
| `vigente_hasta` | `timestamptz` | null | Cierre de vigencia | Única columna actualizable |

Restricciones e índices: `avisos_legales_sha256_hex` (64 hex); índice único parcial `avisos_legales_vigente_uq on ((true)) where vigente_hasta is null` → **un único aviso vigente**.

Triggers: `trg_avisos_legales_inmutable` (BEFORE UPDATE → solo `vigente_hasta` puede cambiar; publicar otra versión es un INSERT).

W/L: escribe A (INSERT, UPDATE de `vigente_hasta`). Lee P, C, V, A, W (lectura pública). Sin DELETE.

Avisos publicados: `2026-09-v1` (lote 19), cerrado por `vigente_hasta`; `2026-09-v2` (lote 100), cerrado por el lote 110; `2026-09-v3` (lote 110), cerrado por el lote 143; y `2026-10-v4` (lote 143), el único vigente, con la huella `8fae2211db6d6cc3fe2a285dbd0ce9b6a0cf983c7a9130d1abc8d0560c34f505`. v4 añade a v3 la finalidad de entrenar y mejorar el sistema con las fotos difuminadas, la placa leída, los datos del reporte y las correcciones del personal (con seudónimo, sin la original, la ubicación exacta, la descripción ni los datos de contacto), la sección «Excluir tus fotos del entrenamiento» (al reportar o después, irreversible), a Cloudflare R2 como encargado de esa copia y su retiro cuando se borra el expediente. v3 tenía el título «Autorización de tratamiento de datos personales — QTPillo» y la huella `3d6557f1b280be8c1bf93124edf7e28662a49705c215e43093af90ed7cf1d24b`; la migración aborta si la base calcula otra. El texto de v3 cumple el art. 12 de la Ley 1581 de 2012 y el art. 15 del Decreto 1377 de 2013, cita la Ley 1581 de 2012 y tiene siete secciones: quién trata los datos, qué datos, para qué, proveedores y envío fuera de Colombia, cuánto tiempo se guardan, derechos y más información. v3 declara que la descripción que escribe la persona puede analizarla la inteligencia artificial para proponer el código y que el proveedor de IA la recibe, sin acotar la IA solo a las fotos. Cada reporte conserva el `aviso_legal_id` y el hash que aceptó; un consentimiento con un aviso cerrado falla en `reportes_antes_insert` con `aviso_legal_no_vigente` y uno con el aviso vigente y otro hash con `consentimiento_invalido`, así que cada persona acepta el aviso vigente antes de su siguiente reporte (DA-68). El aviso describe plazos y proveedores: cambiar `politicas_retencion` o el modo de retención de un proveedor de IA exige publicar una versión nueva.

### 5.2 Catálogos normativos

Todas las filas de estos catálogos llevan `fuente_normativa` (o `decreto`) y `verificado`; ninguna se borra por aplicación porque los expedientes históricos las referencian por FK. Lectura pública (P incluido) porque la explicabilidad (L14, L15) y el debido proceso (L03) llegan hasta el ciudadano y el verificador anónimo. Escritura: solo A.

El corpus CNT (`infracciones` e `infraccion_literales`) recibe además gobierno propio en el lote 75: `verificado` deja de ser un booleano anónimo y exige actor, instante y huella SHA-256 del texto+cita calculada por la base; el retiro es `vigente = false` (nunca borrado); toda escritura pasa por la única RPC humana `publicar_corpus_cnt()`, y una carga o migración reaplicada no revierte verificaciones ni retiros (prueba 53). El **lote 91** carga el texto oficial cotejado de los 5 códigos y sus 19 literales **sin verificar**: el corpus CNT ya no nace con deuda de transcripción (ni el marcador `PENDIENTE:` ni el placeholder textual), pero tampoco nace firmado — la firma es un acto humano por `publicar_corpus_cnt()` y este documento no la presume. La evidencia del cotejo vive fuera de la base en `docs/cotejo-cnt/`. Los catálogos restantes conservan su `verificado` simple.

#### `public.infracciones`

Una fila es un código oficial de la Res. 3027/2010 con su cuantía en salarios mínimos diarios.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `codigo` | `text` | PK, `^[A-H]\.[0-9]{2}$` | Código oficial (`C.02`, `C.14`, `B.03`) | Clave natural: es el identificador legal |
| `descripcion` | `text` | not null | Conducta | |
| `categoria` | `categoria_infraccion` | not null | Letra A-F | Agrupa por gravedad |
| `cuantia_smldv` | `numeric(6,2)` | not null, > 0 | **Número** de salarios mínimos diarios (adimensional) | El prefijo `cuantia_` lo distingue de `parametros_anuales.valor_smldv`, que son pesos |
| `articulo_cnt` | `text` | not null | Artículo del Código Nacional de Tránsito | La base legal que muestra el backoffice y `verificar_expediente()` |
| `inmoviliza` | `boolean` | not null, default false | Si la infracción conlleva inmovilización | |
| `fuente_normativa` | `text` | not null | Cita del texto oficial | Trazabilidad normativa |
| `verificado` | `boolean` | not null, default false | Cotejado contra el texto oficial | Marcador de deuda de cotejo |
| `verificado_por` | `uuid` | FK `perfiles(id)`, null | Quién verificó el texto y la cita | Procedencia del acto (lote 75); no se hereda |
| `verificado_en` | `timestamptz` | null | Instante de la verificación (reloj de la base) | Junto con actor y huella forma la procedencia completa |
| `verificacion_huella` | `text` | null, 64 hex | SHA-256 de `descripcion`+`fuente_normativa` al verificar | La calcula `corpus_cnt_huella()`; un cliente jamás la envía |
| `vigente` | `boolean` | not null, default true | | Retirar sin borrar |
| `creado_en` | `timestamptz` | not null | | |

Restricciones: `infracciones_codigo_formato`, `infracciones_cuantia_pos`, `infracciones_verificacion_coherente` (`verificado` ⇔ actor+fecha+huella no nulos), `infracciones_huella_hex` y `infracciones_huella_coherente` (la huella registrada es la del texto y la cita vigentes). Trigger `trg_corpus_cnt_guardia` (BEFORE INSERT/UPDATE/DELETE, `ENABLE ALWAYS`): clave natural y `creado_en` inmutables, DELETE prohibido incluso para el owner, y fuera de `publicar_corpus_cnt()` una carga no verifica, no reactiva un retiro ni reescribe una fila verificada. Trigger `trg_corpus_cnt_auditar` (AFTER INSERT/UPDATE, `ENABLE ALWAYS`): cada cambio efectivo queda en `auditoria_log`, también bajo `session_replication_role='replica'`. W/L: escribe A solo por `publicar_corpus_cnt()` (SECURITY DEFINER, `app_es_administrador()`); `authenticated` no tiene INSERT/UPDATE/DELETE ni política de escritura; lee todos.

#### `public.infraccion_literales`

Una fila es un literal (`a`..`z`) dentro de un código. Es el destino de la **FK compuesta** desde `clasificaciones`, `decisiones` y `dataset_muestras`.

| columna | tipo | nulabilidad / default | descripción |
|---|---|---|---|
| `codigo_infraccion` | `text` | PK compuesta, FK `infracciones` | |
| `literal` | `text` | PK compuesta, `^[a-z]$` | |
| `descripcion` | `text` | not null | Texto del literal (verbatim de la Res. 3027/2010 art. 1; lote 91) |
| `fuente_normativa` | `text` | not null | Cita del literal: `Res. 3027/2010 art. 1 lit. C.XX(x) (SISJUR i=40067)` (lote 91) |
| `verificado` | `boolean` | not null, default false | Cotejado; exige procedencia completa |
| `vigente` | `boolean` | not null, default true | Retiro explícito sin borrado (lote 75) |
| `verificado_por` | `uuid` | FK `perfiles(id)`, null | Actor de la verificación |
| `verificado_en` | `timestamptz` | null | Instante de la verificación |
| `verificacion_huella` | `text` | null, 64 hex | SHA-256 de `descripcion`+`fuente_normativa` |
| `creado_en` | `timestamptz` | not null | |

Restricciones: `infraccion_literales_letra`, `infraccion_literales_verificacion_coherente`, `infraccion_literales_huella_hex` y `infraccion_literales_huella_coherente`. Mismos triggers de gobierno y auditoría que `infracciones`. W/L: escribe A solo por `publicar_corpus_cnt()`; `authenticated` sin escritura directa; lee todos. Es el destino de la FK compuesta desde `clasificaciones`, `decisiones` y `dataset_muestras`: retirar un literal no invalida esas referencias.

#### `public.parametros_anuales`

Una fila es el salario mínimo de un año y el decreto que lo fija.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `anio` | `smallint` | PK, 2020..2100 | | Clave natural |
| `smmlv` | `numeric(12,2)` | not null | Salario mínimo mensual en pesos | |
| `valor_smldv` | `numeric(12,2)` | generada: `round(smmlv / 30, 2)` | Salario mínimo **diario** en pesos | Columna generada: nadie puede introducir un diario incoherente con el mensual |
| `decreto` | `text` | not null | | |
| `fuente_url` | `text` | null | | |
| `vigente_desde` | `date` | not null | | |
| `creado_en` | `timestamptz` | not null | | |

W/L: escribe A; lee todos.

#### `public.valores_comparendo`

Una fila es el valor en pesos de un código para un año: el teórico (calculado desde la norma) y los publicados (medios electrónicos, descuentos).

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | | |
| `codigo_infraccion` | `text` | not null, FK `infracciones` | | |
| `anio` | `smallint` | not null, FK `parametros_anuales` | | |
| `valor_teorico` | `numeric(12,2)` | not null (lo calcula el trigger si llega null) | `cuantia_smldv × valor_smldv` | El cálculo no está cableado a una constante: sale de las dos tablas normativas |
| `valor_medios_electronicos` | `numeric(12,2)` | null | Valor publicado para comparendos por medios electrónicos | |
| `valor_descuento_50`, `valor_descuento_25` | `numeric(12,2)` | null | Descuentos por pronto pago | |
| `fuente_normativa` | `text` | not null | | |
| `verificado` | `boolean` | not null, default false | | |
| `creado_en` | `timestamptz` | not null | | |

Restricciones: `valores_comparendo_uq unique (codigo_infraccion, anio)`. Triggers: `trg_valores_comparendo_teorico` (BEFORE INSERT → si `valor_teorico` es null lo calcula; aborta con `valor_teorico_indeterminable` si falta la infracción o el parámetro del año). W/L: escribe A; lee todos.

#### `public.ciudades`

Una fila es una ciudad del piloto con su centro, su polígono de geofence y su zona horaria.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `codigo_dane` | `text` | PK, `^[0-9]{5}$` | Código DANE | Clave natural |
| `nombre`, `departamento` | `text` | not null | | |
| `timezone` | `text` | not null, default `America/Bogota` | Debe existir en `pg_timezone_names` | La hora local de pico y placa depende de ella |
| `centro` | `geography(Point, 4326)` | not null | | Referencia para distancias |
| `limite` | `geometry(MultiPolygon, 4326)` | null | Polígono del geofence | `reportes_antes_insert` asigna `ciudad_id` con `st_contains` |
| `limite_aproximado` | `boolean` | not null, default true | Si el polígono es una caja envolvente y no la frontera catastral | Hace honesto el geofence |
| `activa` | `boolean` | not null, default false | Solo las activas participan en el geofence | Bogotá y Cali existen sin polígono ni actividad |
| `creado_en` | `timestamptz` | not null | | |

Índices: `ciudades_limite_gix` (gist sobre `limite`), porque el geofence corre en **cada** inserción de reporte. Triggers: `trg_ciudades_timezone` (BEFORE INSERT/UPDATE de `timezone` → aborta con `timezone_invalida`). W/L: escribe A; lee todos.

#### `public.reglas_pico_placa`

Una fila es una franja de restricción de pico y placa para una ciudad, un tipo de vehículo y un día de la semana.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | | |
| `ciudad_id` | `text` | not null, FK `ciudades` | | |
| `tipo_vehiculo` | `tipo_vehiculo` | not null | `carro`, `moto`, … | Medellín restringe carros y motos con criterios distintos |
| `vigente_desde`, `vigente_hasta` | `date` | desde not null; hasta null | Vigencia del decreto | Las rotaciones cambian por semestre |
| `dia_semana` | `smallint` | not null, 1..7 | Lunes = 1 | |
| `posicion_digito` | `posicion_digito` | not null | `ultimo` (carros) o `primero` (motos) | La diferencia de criterio entre carros y motos es la razón de que exista la columna |
| `digitos` | `smallint[]` | not null, ⊆ {0..9} | Dígitos restringidos ese día | |
| `hora_inicio`, `hora_fin` | `time` | not null, `hora_fin > hora_inicio` | Franja en hora local de la ciudad | |
| `aplica_dias_no_habiles` | `boolean` | not null, default false | Si rige en festivos | |
| `exenciones` | `text[]` | not null, default `{}` | `electrico`, `hibrido`, … | El motor de reglas las consulta |
| `fuente_normativa` | `text` | not null | Decreto | `PENDIENTE:` mientras no se coteje |
| `verificado` | `boolean` | not null, default false | | Con `false` el motor escribe `regla_verificada = false` y el backoffice muestra la advertencia |
| `creado_en` | `timestamptz` | not null | | |

Restricciones: `reglas_pp_dia`, `reglas_pp_horas`, `reglas_pp_vigencia`, `reglas_pp_digitos`, `reglas_pp_digitos_no_vacio` (una regla verificada no puede tener dígitos vacíos), `reglas_pp_uq unique (ciudad_id, tipo_vehiculo, dia_semana, vigente_desde)`. Índice `reglas_pp_vigencia_idx (ciudad_id, vigente_desde, vigente_hasta)`. W/L: escribe A; lee todos.

#### `public.dias_no_habiles`

Una fila es un festivo nacional (`ciudad_id` null) o local.

| columna | tipo | nulabilidad / default | descripción |
|---|---|---|---|
| `id` | `uuid` | PK | |
| `fecha` | `date` | not null | |
| `ciudad_id` | `text` | null, FK `ciudades` | null = nacional |
| `descripcion`, `fuente_normativa` | `text` | not null | |
| `verificado` | `boolean` | not null, default false | Los de cálculo litúrgico van con `PENDIENTE:` |
| `creado_en` | `timestamptz` | not null | |

Restricciones: `dias_no_habiles_uq unique nulls not distinct (fecha, ciudad_id)`: sin `nulls not distinct`, dos festivos nacionales con la misma fecha pasarían el UNIQUE porque dos nulls son distintos por defecto. W/L: escribe A; lee todos.

#### `public.modelos_ia`

Una fila es una pieza que produce un resultado automático, con su versión exacta y su licencia; incluye el motor determinístico de reglas para que toda clasificación tenga `modelo_id`.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | | |
| `clave` | `text` | not null, unique | Clave estable (`embedding-dinov2-base`) | La usan los seeds y el worker |
| `nombre`, `proveedor` | `text` | not null | | |
| `tipo` | `tipo_modelo` | not null | `vlm`, `redaccion`, `ocr`, `detector_ia`, `recaptura`, `embedding`, `hash_perceptual`, `splicing`, `deteccion_objetos`, `motor_reglas` | |
| `version` | `text` | not null | Revisión exacta (commit, versión pip, id de API) | L16: versión del modelo por resultado |
| `prompt_version` | `text` | null; obligatorio si `tipo = 'vlm'` | Versión del prompt | Un VLM sin versión de prompt produce salidas irreproducibles |
| `dimension_embedding` | `smallint` | null; obligatorio si `tipo = 'embedding'` | 768 | Un embedding sin dimensión no se coteja contra `vector(768)` |
| `licencia` | `text` | not null, `<> 'AGPL-3.0'` | | El veto a AGPL del reto, convertido en aserto ejecutable |
| `parametros` | `jsonb` | not null, default `{}` | Hiperparámetros y ficha de recursos (`modelo_parametros.v1`) | |
| `activo` | `boolean` | not null, default true | | Un modelo retirado se marca, jamás se borra: 8 tablas lo referencian |
| `creado_en` | `timestamptz` | not null | | |

Restricciones: `modelos_ia_licencia_no_agpl`, `modelos_ia_prompt_vlm`, `modelos_ia_dim_embedding`, `modelos_ia_terna_uq unique nulls not distinct (nombre, version, prompt_version)`. W/L: escribe A; lee todos (P incluido, por L16).

### 5.3 Configuración

#### `public.configuraciones`

Una fila es una **versión inmutable** de un bloque de configuración identificado por clave. Publicar cambios es insertar otra versión y cerrar la anterior con `vigente_hasta`.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | Lo referencian `perfiles_ejecucion` y `calibraciones` por id | |
| `clave` | `text` | not null, ∈ {`umbrales_score`, `pesos_senales`, `umbrales_senales`, `limites_captura`, `pipeline`, `limites_ingesta`, `mapa_calor`, `metas_reto`, `dataset_limites`, `integracion_demo`, `webhook_saliente`, `neurocnt_casos_referencia`} | | Dominio cerrado |
| `version` | `integer` | not null | | `unique (clave, version)` |
| `valor` | `jsonb` | not null | El bloque, con la forma de su esquema en `packages/contracts` | |
| `descripcion` | `text` | null | | Lleva `[DEFAULT]` cuando el valor es de arranque |
| `vigente_desde` | `timestamptz` | not null, default `now()` | | |
| `vigente_hasta` | `timestamptz` | null | Única columna actualizable | |
| `creado_por` | `uuid` | null, FK `auth.users` | | |

Restricciones e índices: `configuraciones_clave_dominio`, `configuraciones_clave_version_uq`, un CHECK de esquema por clave con contrato (`config_<clave>_esquema`, generados desde `packages/contracts`; los de `limites_ingesta`, `mapa_calor` y `metas_reto` están en el lote 44 y el de `integracion_demo` en el 79); índice único parcial `configuraciones_vigente_uq (clave) where vigente_hasta is null` → una sola versión vigente por clave, lo que hace determinista a `config_vigente()`.

Triggers: `trg_configuraciones_inmutable` (BEFORE UPDATE → solo `vigente_hasta`); `trg_configuraciones_1_pesos_suman` (BEFORE INSERT/UPDATE, clave `pesos_senales` → exige `familias`, cada familia del enum, cada familia con ≥ 1 señal cuya suma sea exactamente 1,00, y familias que sumen exactamente 1,00, todo en `numeric`); `trg_configuraciones_2_pesos_catalogo` (misma clave → cada señal existe en `antifraude.senales_catalogo`, está activa, pertenece a la familia declarada, y si es `informativa` su peso efectivo familia × señal es 0); `trg_configuraciones_3_umbrales_catalogo` (clave `umbrales_senales` → exige `senales`, cada señal existe; un veto exige `tope_score`; una señal `informativa` no puede vetar; un veto `degradante` no puede tener `tope_score < umbral_bajo`; un veto `bloqueante` debe tener `tope_score < umbral_bajo`; `umbral_bajo` se lee de `umbrales_score` vigente y, si aún no existe, esa comprobación se omite).

Los tres van numerados a propósito: PostgreSQL dispara los triggers de un mismo evento **por orden alfabético de nombre**, y el número fija la secuencia de validación —primero la estructura y las sumas, después que cada clave exista en el catálogo, y por último la coherencia de los umbrales con la política de cada señal—. Así, quien publica una configuración recibe el error que describe el problema real y no un fallo colateral de una comprobación posterior.

W/L: escribe A solo con `publicar_configuracion()` (§7.2), que cierra la versión vigente, inserta la siguiente y deja `configuracion.publicada` en `auditoria_log`; `authenticated` no tiene INSERT, UPDATE ni DELETE sobre la tabla ni existe política de escritura, de modo que la RPC es la única puerta (DA-17, lote 49). Lee V y A (`configuraciones_select_backoffice`, `app_es_validador()`) y W (`configuraciones_select_worker`): los pesos, los umbrales y los límites son información sensible frente al fraude (L23), y una cuenta ciudadana, anónima o con correo vinculado, no los ve. El worker lee las configuraciones del motor juntas mediante `antifraude.perfil_por_id(perfil_ejecucion_id)`. La PWA solo obtiene `limites_captura` por la función `limites_captura()`.

Cuándo rige cada clave: `limites_captura`, `limites_ingesta`, `mapa_calor`, `metas_reto`, `dataset_limites` e `integracion_demo`, al publicarse; `pipeline`, `pesos_senales`, `umbrales_senales` y `umbrales_score`, al publicar un perfil que las cite (§6.4). Las claves propias del backoffice, del dataset y de la consola de integración no son campos de las existentes: `limites_captura` es pública por `limites_captura()` y es el contrato entre la PWA y el bucket, y las cuatro del motor pertenecen al perfil (DA-08, DA-11, DA-13, DA-38).

| clave | contrato | quién la lee | versión 1 |
|---|---|---|---|
| `limites_ingesta` | `limites_ingesta.v1`: `ventana_minutos` 1..1440; `max_por_autor` y `max_por_dispositivo` 1..1000 | `trg_reportes_zz_limite_ingesta` (§5.4) | 60 minutos, 10 por autor y 20 por huella de dispositivo: valores iniciales sin datos de uso (lote 37) |
| `mapa_calor` | `mapa_calor.v1`: `k_minimo` 1..100 | `mapa_calor_reportes()`, que aplica `greatest(5, k_minimo)` | `k_minimo = 5` (lote 37) |
| `metas_reto` | `metas_reto.v1`: 1..64 metas con `familia`, `metrica`, `dimension_tipo`, `dimension_valor`, `objetivo`, `sentido` (`mayor_mejor`, `menor_mejor`) y `fuente`; la métrica pertenece a su familia y el objetivo de una tasa no supera 1 | el tablero del backoffice, frente a `evaluaciones_ultima()` | la única meta verificable: familia `integridad`, métrica `tasa_integridad`, objetivo 1 (lote 37) |
| `dataset_limites` | `dataset_limites.v1`: `limite_bytes` 1 048 576..67 108 864 | el CLI de subida del corpus y el incorporador del worker | 16 MiB por muestra (lote 78) |
| `integracion_demo` | `integracion_demo.v1`: `version` 1; `activo`; `cliente_demo` (nombre del cliente de integración, nunca su clave) y `expediente_demo` (`^QTP-[0-9]{4}-[0-9]{6}$`) opcionales; `ocultar`, hasta cuatro opciones distintas de `rotar_clave`, `desactivar_cliente`, `rechazar` y `playground_libre` | la consola de integración del backoffice (V y A) | modo demo apagado: `{version: 1, activo: false, ocultar: []}` (lote 87) |
| `neurocnt_casos_referencia` | `neurocnt_casos_referencia.v1`: `schema_version`, `habilitado` y `max_casos` 1..10 | el worker con `neurocnt_casos_referencia_vigente()`; rige en la corrida siguiente | encendido con 3 casos (lote 145, DA-95) |

JSON Schema no expresa que la combinación `familia`, `metrica`, `dimension_tipo`, `dimension_valor` no se repita: la comprueba `publicar_configuracion()` (`22023 metas_reto_duplicadas`), que es la única vía de escritura.

#### `public.politicas_retencion`

Una fila es un plazo de conservación con su ancla temporal, su acción y su base legal.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | Citada en el payload de los eventos `retencion_*` | |
| `clave` | `text` | not null, unique | `evidencia_original`, `expediente`, `pii_perfil`, `auditoria_ip_ua_anonimizar`, `auditoria_ip_ua_borrar`, `reporte_descartado` | `ejecutar_retencion()` despacha por clave y acción |
| `tipo_dato` | `text` | not null | Qué dato afecta | |
| `dias` | `integer` | not null, ≥ 30 | Plazo | Piso legal: ninguna política, ni editada por la administración, conserva menos de 30 días |
| `desde_evento` | `text` | not null, ∈ {`decision_final`, `ultimo_reporte_cerrado`, `creado`, `estado_cambiado`} | Ancla temporal | Sin ella «90 días» es ambiguo; la diferencia son meses de conservación indebida o borrado prematuro |
| `accion` | `accion_retencion` | not null | `borrar_objeto`, `anonimizar`, `purgar_reporte`, `borrar_filas` | |
| `base_legal` | `text` | not null | Cita; lleva `[DEFAULT]` mientras no la confirme el equipo jurídico | |
| `activa` | `boolean` | not null, default true | | Desactivar sin borrar |
| `creado_en`, `actualizado_en` | `timestamptz` | not null | | |

Restricciones: `politicas_retencion_dias`, `politicas_retencion_dias_minimo` (`dias >= 30`), `politicas_retencion_ancla`. Triggers: `trg_politicas_retencion_actualizado`; `trg_zz_auditoria_administracion` (toda escritura deja `politicas_retencion.creada|cambiada|borrada` en `auditoria_log`, §5.8). W/L: escribe A (INSERT y UPDATE pleno, sin restricción de columnas: ajustar un plazo no puede exigir un despliegue). Lee cuenta real (C, V, A) y W; no anon.

### 5.4 Núcleo probatorio

#### `public.reportes`

Una fila es la **raíz única del expediente**: un hecho reportado por un ciudadano en un lugar y una hora. No existe DELETE para ningún rol: «borrar» es `purgado_en` + estado `purgado`. El `id` lo genera el **cliente** antes de subir los binarios.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | Generado por la PWA | Una sola llamada de ingesta; la ruta de Storage `<uid>/<reporte_id>/` se puede construir antes de que exista la fila; la cola offline puede nombrar el reporte |
| `autor_id` | `uuid` | not null, default `auth.uid()`, FK `auth.users` | Quien reporta | El trigger lo sobrescribe con `auth.uid()`: nadie reporta en nombre de otro |
| `numero_expediente` | `text` | null, unique, `^QTP-[0-9]{4}-[0-9]{6,}$` | `QTP-YYYY-NNNNNN`: el contador se rellena a seis dígitos como mínimo y usa más cuando la secuencia los necesita, nunca se trunca | Lo asigna el trigger `trg_reportes_zz_numero_expediente` al crear el reporte, una sola vez (DA-62); `crear_reporte()` lo devuelve y es lo que se verifica por QR. Solo un reporte purgado puede no tenerlo |
| `estado` | `estado_reporte` | not null, default `recibido` | Máquina de estados (§6.2) | |
| `estado_cambiado_en` | `timestamptz` | not null | Lo fija el trigger de transición | Ancla de la política `reporte_descartado` |
| `recibido_en` | `timestamptz` | not null | **Hora probatoria**, fijada por el servidor | L10: el cliente no manda hechos |
| `capturado_en` | `timestamptz` | null | Hora declarada por el dispositivo | Informativa, nunca probatoria; entrada de `hora_vs_sol` |
| `ubicacion` | `geography(Point, 4326)` | not null | GPS del navegador | Geofence y señales de coherencia |
| `precision_gps_m` | `numeric(7,1)` | null, ≥ 0 | Precisión declarada | Entrada de `precision_gps` |
| `latitud`, `longitud` | `double precision` | generadas desde `ubicacion` | | Lectura sin PostGIS en el cliente |
| `ciudad_id` | `text` | null, FK `ciudades` | Asignada por geofence en el INSERT | Null si cae fuera de toda ciudad activa: la ciudad no es obligatoria |
| `tap_x`, `tap_y` | `numeric(5,4)` | null, 0..1 | Punto donde el ciudadano tocó el vehículo objetivo, normalizado | Desambigua el objetivo entre varios vehículos |
| `tipo_vehiculo_declarado` | `tipo_vehiculo` | null | Lo que declara el ciudadano | Se contrasta con el detector |
| `descripcion_ciudadano` | `text` | null, ≤ 500 | Texto libre | Se anula al purgar |
| `origen_captura` | `origen_captura` | not null, default `desconocido` | `live`, `galeria`, `desconocido` | Entrada de `captura_en_vivo`. Es una etiqueta del cliente, no una prueba: por eso alimenta una señal y no una restricción. `galeria` no se rechaza; se registra y penaliza, porque bloquearla empujaría el fraude a fotografiar la pantalla |
| `fingerprint_dispositivo` | `text` | null, `^[0-9a-f]{16,64}$` | Huella no identificativa del dispositivo | Agrupa envíos del mismo aparato para una señal de ráfaga; no identifica a la persona |
| `reporte_externo_id` | `text` | null, 1..80 | Id en el sistema origen (SSDD, Dei, Innti) | No es UNIQUE: dos sistemas pueden usar el mismo identificador |
| `aviso_legal_id` | `uuid` | not null, FK `avisos_legales` | Aviso aceptado | L04 |
| `consentimiento_hash` | `text` | not null, 64 hex | Hash del aviso calculado por la PWA | El trigger exige que sea el del aviso vigente |
| `consentimiento_en` | `timestamptz` | not null | Fijado por el servidor | |
| `cliente_version` | `text` | null, ≤ 40 | Versión de la PWA (`qtpillo-pwa/<versión>`) | Entrada de `captura_en_vivo`, que reconoce el cliente por ese prefijo |
| `metadatos_captura` | `jsonb` | null | `metadatos_captura.v1`: vía (`camara` o `galeria`), plataforma del dispositivo, ajustes de la cámara o formato del archivo de origen, espejo del EXIF de lista blanca que la PWA escribió en el JPEG y procedencia de cada dato (`camara`, `exif_archivo`, `gps_dispositivo`, `generado`, `manual`) | Deja constancia de cómo se obtuvo cada dato de la captura (DA-61). CHECK `reportes_metadatos_captura_esquema` con copia literal del contrato y CHECK `reportes_metadatos_origen_coherente` (vía `camara` con `origen_captura = 'live'`, vía `galeria` con `galeria`, para cualquier rol); **inmutable** después del INSERT (`metadatos_inmutables`) salvo la anonimización de la retención; sin coordenadas: la ubicación solo vive en `ubicacion`. `dispositivo.modelo` y `exif_escrito.make`/`model` identifican el teléfono del autor: la purga los quita (`metadatos_captura_anonimizados()`, §12.1) |
| `entrenamiento_fotos_excluidas` | `boolean` | not null, default false | La persona excluyó las fotos de este reporte del entrenamiento (DA-94) | Solo pasa de false a true (`trg_reportes_exclusion_entrenamiento`, P0001 `exclusion_entrenamiento_irreversible`); con true el caso se exporta en el nivel reducido |
| `entrenamiento_excluido_en` | `timestamptz` | null; obligatorio con la exclusión | Cuándo se excluyeron | Lo fija el trigger |
| `entrenamiento_exclusion_via` | `text` | null, ∈ {`captura`, `mis_reportes`}; obligatorio con la exclusión | Al reportar (`crear_reporte`) o después (`excluir_reporte_entrenamiento`) | `reportes_entrenamiento_exclusion_coherente` |
| `duplicado_de` | `uuid` | null, FK `reportes`, `<> id` | Original del que es duplicado | Obligatorio al pasar a `duplicado` |
| `score_vigente_id` | `uuid` | null, FK `antifraude.scores` | Score oficial | Lo fija el trigger `scores_fijar_vigente`; el worker no lo escribe |
| `clasificacion_vigente_id` | `uuid` | null, FK `clasificaciones` | Clasificación confirmada | La fija `decisiones_aplicar` al aprobar |
| `decision_final_en` | `timestamptz` | null | **Ancla de retención** | La fijan exactamente tres caminos: la transición a `descartado`, la transición a `duplicado` y `decisiones_aplicar` en aprobar/rechazar/duplicado. `devuelto` no la fija: el caso sigue vivo |
| `purgado_en` | `timestamptz` | null | Cuándo se purgó | |
| `creado_en`, `actualizado_en` | `timestamptz` | not null | | |

Restricciones: `reportes_expediente_formato`, `reportes_metadatos_captura_esquema`, `reportes_metadatos_origen_coherente`, `reportes_precision_gps`, `reportes_tap_x`, `reportes_tap_y`, `reportes_descripcion`, `reportes_cliente_version`, `reportes_no_autoduplicado`, `reportes_consentimiento_hex`, `reportes_fingerprint_formato`, `reportes_externo_largo`, FK `reportes_clasificacion_vigente_fk`, FK `reportes_score_vigente_fk`. Índices: `reportes_ubicacion_gix` (gist), `reportes_autor_idx (autor_id, creado_en desc)`, `reportes_ciudad_idx (ciudad_id, recibido_en desc)`, `reportes_ciudad_recibido_idx (ciudad_id, recibido_en)` (universo del mapa de calor y de las series), `reportes_autor_recibido_idx (autor_id, recibido_en desc)` (eje autor del límite de ingesta y autores recurrentes de `metricas_impacto()`), `reportes_recibido_idx (recibido_en)` (rango de recepción sin filtro de ciudad de `metricas_universo()`), `reportes_estado_abierto_idx (estado) where estado in (recibido, en_analisis, en_revision, error_analisis)`, `reportes_duplicado_idx`, `reportes_fingerprint_idx (fingerprint_dispositivo, recibido_en desc)` (la consulta que necesita una señal de ráfaga: cuántos envíos del mismo aparato en la última ventana), `reportes_externo_idx`.

Triggers:

| trigger | cuándo | qué garantiza |
|---|---|---|
| `trg_reportes_antes_insert` | BEFORE INSERT | `recibido_en`, `consentimiento_en`, `estado = recibido` y `estado_cambiado_en` los pone el servidor; `autor_id = auth.uid()` (aborta `autor_desconocido` sin sesión); el `consentimiento_hash` es el del aviso vigente (`aviso_legal_no_vigente`, `consentimiento_invalido`); asigna `ciudad_id` por `st_contains` sobre las ciudades activas con polígono |
| `trg_reportes_zz_limite_ingesta` | BEFORE INSERT | Límite de ingesta (DA-08). Lee la configuración `limites_ingesta` vigente y cuenta los reportes con el mismo `autor_id` y, si viene, con la misma `fingerprint_dispositivo`, cuyo `recibido_en >= now() − ventana_minutos`; al alcanzar `max_por_autor` o `max_por_dispositivo` aborta con SQLSTATE `P0001`, mensaje con prefijo `limite_ingesta:` y `detail` JSON `{eje: autor \| dispositivo, ventana_minutos, maximo}`, sin uuid, huella ni ubicación. Serializa las inserciones concurrentes del mismo autor o huella con un advisory lock de transacción. Sin configuración vigente no limita: la ingesta write-first no falla por configuración. El prefijo `zz` lo ordena tras `trg_reportes_antes_insert`, que fija autor y hora; aplica a todo camino de ingesta, también a `postgres` |
| `trg_reportes_zz_numero_expediente` | BEFORE INSERT | Asigna `numero_expediente` con `asignar_numero_expediente()` (función `reportes_asignar_numero()`, SECURITY DEFINER sin EXECUTE para ningún rol de aplicación). El prefijo `zz_n` lo ordena tras `trg_reportes_antes_insert` y `trg_reportes_zz_limite_ingesta`: un reporte que el límite rechaza no llega a pedir número (DA-62) |
| inmutabilidad de `metadatos_captura` | BEFORE UPDATE OF `metadatos_captura` | Aborta cualquier cambio con `metadatos_inmutables`: los metadatos son un hecho declarado en la ingesta. Única excepción, la purga de la retención: lo ejecuta el owner de la tabla, el reporte pasa a `purgado` en la misma sentencia y el valor nuevo es exactamente `metadatos_captura_anonimizados(valor anterior)`. Es invoker porque compara `current_user` |
| `trg_reportes_emitir_creado` | AFTER INSERT | Emite `reporte_creado` (actor `ciudadano`, `autor_id`) con `aviso_legal_id`, `ciudad_id` y `origen_captura`, y a continuación `expediente_asignado` (actor `sistema`) con `numero_expediente`, de modo que el número queda en la secuencia 2 de la cadena. El nacimiento del expediente lo escribe la base y no la función de ingesta: el ciudadano no tiene EXECUTE sobre `emitir_custodia` —si lo tuviera podría forjar eventos—, y con el trigger ningún camino de ingesta (la API, una migración, SQL directo) puede saltarse la cadena |
| `trg_reportes_transicion` | BEFORE UPDATE OF `estado` | Solo las transiciones de §6.2 (`transicion_no_permitida`); `aprobado`/`rechazado`/`devuelto` exigen `pg_trigger_depth() > 1`, es decir, venir de `decisiones_aplicar`; fija `estado_cambiado_en`; asigna `numero_expediente` al entrar en `en_revision` si el reporte no lo tiene, rama que no se activa porque todo reporte no purgado lo recibe al crearse; fija `decision_final_en` en `descartado` y en `duplicado` marcado por el worker; `duplicado` exige `duplicado_de` (`duplicado_sin_origen`) |
| `trg_reportes_emitir_custodia` | AFTER UPDATE OF `estado` | Emite `estado_cambiado` (`{de, a}`), `expediente_asignado` si el número nace en un cambio de estado, `duplicado_marcado` y `reporte_purgado`. Va en AFTER y en trigger aparte para no mezclar la validación (que puede abortar) con el registro (que observa un hecho consumado) |
| `trg_reportes_clasificacion_worker` | BEFORE UPDATE OF `clasificacion_vigente_id` | `qtpillo_worker` y `qtpillo_simulador` no sustituyen la clasificación vigente de un reporte que ya no está `en_analisis` (`clasificacion_fuera_de_analisis`). SECURITY INVOKER para comparar `current_user` |
| `trg_reportes_actualizado` | BEFORE UPDATE | `actualizado_en = now()` |

W/L: INSERT C (solo con `autor_id = auth.uid()`, y en la práctica solo dentro de `crear_reporte()`); UPDATE W solo de `clasificacion_vigente_id` (grant por columna); el estado y `duplicado_de` cambian por las funciones de la cola, `completar_analisis()`, `marcar_reporte_duplicado()` y los triggers (`decisiones_aplicar`, `scores_fijar_vigente`, `ejecutar_retencion`). Sim: SELECT y UPDATE de `clasificacion_vigente_id` en reportes con una corrida reservada en proceso. Lee C (propios), V, A, W, I. El administrador **no** tiene UPDATE: devolver es insertar en `decisiones`. Sin DELETE.

#### `public.evidencias`

Una fila es un archivo de imagen en Storage: el **original** que subió el ciudadano (WORM) o una **derivada** que produjo el worker (`redactada`, `miniatura`, `mapa_forense`).

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | Tercer segmento de `ruta_storage` | |
| `reporte_id` | `uuid` | not null, FK `reportes` | | |
| `tipo` | `tipo_evidencia` | not null | `original`, `redactada`, `miniatura`, `mapa_forense` | |
| `orden` | `smallint` | not null, default 1, 1..3 | Posición de la foto | |
| `es_principal` | `boolean` | generada: `orden = 1` | | La foto que el backoffice abre primero |
| `bucket` | `text` | not null, ∈ {`evidencias-originales`, `evidencias-derivadas`} | | El original vive en el bucket WORM; toda derivada en el de derivadas (`evidencias_bucket_tipo`) |
| `ruta_storage` | `text` | not null, unique | `<autor_uid>/<reporte_id>/<evidencia_id>[_sufijo].<ext>` | Acopla ruta e identidad; la política de Storage comprueba carpeta y profundidad y `crear_reporte()` cierra la igualdad con el reporte |
| `mime` | `text` | not null; original ∈ {jpeg, png, webp, heic}; redactada y miniatura ∈ {jpeg, webp}; mapa forense = png | | Coincide con los MIME admitidos por cada bucket (§10). El mapa forense es la salida medida del modelo y se guarda sin pérdida |
| `tamano_bytes` | `integer` | not null | Original ≤ 1 572 864; derivada ≤ 2 097 152 | El original está acotado por el límite del bucket; la derivada puede crecer al reencodar |
| `ancho_px`, `alto_px` | `integer` | null, ≤ 4096 | | |
| `sha256_servidor` | `text` | not null, 64 hex | Huella calculada por la API sobre el objeto ya subido | L08; es lo que sobrevive a la purga y lo que se verifica por QR |
| `hash_cliente` | `text` | null, 64 hex | Huella calculada por la PWA con WebCrypto | Entrada de `hash_coincide` |
| `hash_coincide` | `boolean` | generada: `hash_cliente = sha256_servidor` | | Null si el cliente no envió hash |
| `integridad_verificada_en` | `timestamptz` | null | Cuándo el worker verificó el objeto | Una vez fijada no se mueve |
| `phash` | `bit(64)` | null | Hash perceptual | Señal `phash_dup`; índice parcial |
| `exif_saneado` | `jsonb` | null, esquema `exif_saneado.v1` | Lista blanca de 8 etiquetas (`make`, `model`, `datetime_original`, `gps_lat`, `gps_lon`, `gps_alt`, `orientation`, `software`) | Minimización: el resto del EXIF no se guarda; el original no se toca |
| `c2pa` | `jsonb` | null | Manifiesto C2PA y su veredicto | Señal `c2pa_valida` |
| `derivada_de` | `uuid` | null, FK `evidencias` | Original del que deriva | `(tipo = original) = (derivada_de is null)` |
| `modelo_id` | `uuid` | null, FK `modelos_ia` | Modelo que produjo la derivada | L16 |
| `regiones_redactadas` | `jsonb` | null; array de `regiones_redactadas.v1` o null (`evidencias_regiones_esquema`) | Zonas difuminadas | Explicabilidad de la redacción. Obligatoria en la redactada y la miniatura (`evidencias_derivada_guards`); null en el original y en el mapa forense |
| `detecciones` | `jsonb` | null, esquema `detecciones.v1` (≤ 64 cajas; `bbox = [x, y, ancho, alto]` desde la esquina superior izquierda, normalizado en [0, 1], DA-33; la tupla se expresa con `items` de un solo esquema más `minItems`/`maxItems` 4, DA-37) | Cajas del detector | Sin imagen anotada: los overlays se dibujan en el cliente |
| `purga_request_id` | `bigint` | null | `request_id` de `net.http_delete` | Solo lo escriben `ejecutar_retencion()` y `reconciliar_retencion()` |
| `purgado_en` | `timestamptz` | null | Cuándo se confirmó el borrado del objeto | La fila y su `sha256_servidor` permanecen |
| `creado_en` | `timestamptz` | not null | | |

Restricciones: `evidencias_orden`, `evidencias_bucket`, `evidencias_bucket_tipo`, `evidencias_mime`, `evidencias_tamano`, `evidencias_ancho`, `evidencias_alto`, `evidencias_sha_hex`, `evidencias_hash_cli_hex`, `evidencias_ruta_formato` (regex `^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}(_(redactada|miniatura|mapa_[a-z0-9_]{3,40}))?\.(jpg|jpeg|png|webp|heic)$`), `evidencias_derivada`, `evidencias_exif_esquema`, `evidencias_detecciones_esquema`. Índices: `evidencias_reporte_idx`, `evidencias_sha_idx`, `evidencias_phash_idx where phash is not null`; único parcial `evidencias_reporte_tipo_orden_uq (reporte_id, tipo, orden) where tipo <> 'mapa_forense'` (un original puede tener dos mapas forenses con el mismo orden); único parcial `evidencias_mapa_forense_uq (derivada_de, modelo_id) where tipo = 'mapa_forense'` (la identidad de un mapa forense es «de qué original y con qué modelo»).

Triggers: `trg_aa_simulador_guardia` (BEFORE INSERT, §8.1); `trg_evidencias_write_once` (BEFORE UPDATE/DELETE → DELETE siempre aborta; no cambian `reporte_id`, `tipo`, `orden`, `bucket`, `ruta_storage`, `mime`, `tamano_bytes`, `sha256_servidor`, `hash_cliente`, `derivada_de`, `creado_en`; `integridad_verificada_en` no se mueve una vez fijada); `trg_evidencias_verificada` (AFTER UPDATE OF `integridad_verificada_en` → cuando pasa de null a valor emite `evidencia_verificada`, actor `ia`, con `sha256` y `hash_cliente_coincide`: la verificación del objeto por el worker es un hecho del expediente); `trg_evidencias_custodia` (AFTER INSERT → para `tipo = 'original'` emite `evidencia_recibida`, actor `ciudadano` —el autor del reporte—, con `orden`, `sha256`, `tamano_bytes` y `hash_cliente_presente`; para las derivadas emite `evidencia_derivada_creada`, actor `ia`, con `tipo`, `sha256`, `modelo_id` y `derivada_de`. Los dos hechos los escribe la base: quien inserta la evidencia no necesita —ni tiene— derecho a escribir en la cadena).

El write-once del original lo garantizan tres capas independientes: la ausencia de política UPDATE/DELETE en `storage.objects`, la ausencia de grant DELETE, y este trigger.

W/L: INSERT C (solo `tipo = original` de su propio reporte, dentro de `crear_reporte()`), W (solo derivadas), Sim (`redactada` y `miniatura` de reportes con una corrida reservada en proceso); UPDATE W (acotado por el trigger: `phash`, `exif_saneado`, `c2pa`, `detecciones`, `regiones_redactadas`, `ancho_px`, `alto_px`, `modelo_id`, `integridad_verificada_en`); S (`purga_request_id`, `purgado_en`). Lee C (las de sus reportes salvo `mapa_forense`: política `evidencias_select_propio`, DA-04), V, A, W, I y Sim (reportes en simulación). Sin DELETE.

#### Duplicados exactos y vecinos pHash (CA4)

El Worker fija `evidencias.phash` una sola vez mediante `public.fijar_phash(uuid,text)`;
repetir el mismo hexadecimal es idempotente y cambiarlo falla. La consulta
`antifraude.buscar_vecinos_estructurado(uuid, integer, integer)` solo devuelve originales
estrictamente anteriores del mismo `reportes.autor_id`, en una ventana máxima de 365 días y
hasta 500 candidatos (los límites del perfil pueden ser menores). Excluye el reporte actual,
derivadas, otros autores y candidatos futuros; ordena SHA exacto primero, luego Hamming,
fecha descendente e UUID.

`sha256_dup` calcula SHA-256 sobre los bytes originales recibidos y es una señal booleana
bloqueante: una coincidencia exacta puede llevar el score a descarte y producir
`probabilidad_plagio = 1`. `phash_dup` conserva la distancia mínima y los IDs de referencia
en el detalle seguro, pero en el perfil CA4 es **informativa** (peso 0, sin veto): no prueba
por sí sola falsificación ni sustituye la decisión humana. No hay comparación cross-client,
backfill histórico ni búsqueda visual amplia; el fallback legacy sin hashes queda no evaluable,
nunca como un negativo fabricado.

#### `public.sellos_tiempo`

Una fila es una solicitud de sello de tiempo externo (OpenTimestamps o RFC 3161) sobre el hash de una evidencia o de la cabeza de un expediente.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | | |
| `objetivo_tipo` | `objetivo_sello` | not null | `evidencia` o `expediente` | Discriminante de la referencia polimórfica |
| `objetivo_id` | `uuid` | not null, **sin FK** | Id de la evidencia o del reporte | El trigger valida la existencia |
| `hash_sellado` | `text` | not null, 64 hex | Lo que se sella | |
| `proveedor` | `proveedor_sello` | not null | `opentimestamps`, `rfc3161` | |
| `estado` | `estado_sello` | not null, default `pendiente` | `pendiente`, `confirmado`, `fallido` | |
| `prueba` | `bytea` | null | Prueba devuelta por el proveedor | Congelada al confirmar |
| `detalle` | `jsonb` | not null, default `{}` | | |
| `solicitado_en` | `timestamptz` | not null | | |
| `confirmado_en` | `timestamptz` | null | Lo fija el trigger al pasar a `confirmado` | |

Restricciones: `sellos_hash_hex`, `sellos_uq unique (objetivo_tipo, objetivo_id, proveedor, hash_sellado)`. Índice `sellos_pendientes_idx (estado, solicitado_en) where estado = 'pendiente'`: el worker consulta los pendientes directamente; no hay cola de sellos.

Triggers: `trg_sellos_validar` (BEFORE INSERT/UPDATE → el objetivo existe (`sello_objetivo_inexistente`); tras `confirmado`, `prueba` y `hash_sellado` no cambian (`sello_inmutable`); fija `confirmado_en`); `trg_sellos_custodia` (AFTER INSERT/UPDATE OF `estado` → emite `sello_solicitado` al insertar y `sello_confirmado` al confirmar, con `sello_id`, `proveedor`, `hash_sellado`).

W/L: INSERT y UPDATE W; I solicita el sello del expediente con `solicitar_sello_expediente()` (§7.2, DA-23), sin grant sobre la tabla. Lee C (los de sus reportes, con join polimórfico explícito), V, A, W, I.

### 5.5 Análisis y cola

#### `public.analisis`

Una fila es una **corrida del motor** sobre un reporte, y a la vez es **la cola del worker**: una fila `pendiente` con `disponible_en <= now()` es un trabajo tomable. `(reporte_id, version)` es la clave de idempotencia.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | | |
| `reporte_id` | `uuid` | not null, FK `reportes` | | |
| `version` | `smallint` | not null, default 1 | 1 en la ingesta; N+1 al devolver | Reintentar reabre la misma fila; devolver crea otra |
| `estado` | `estado_analisis` | not null, default `pendiente` | Máquina de estados (§6.3) | |
| `perfil_ejecucion_id` | `uuid` | null, FK `antifraude.perfiles_ejecucion` | Perfil con el que corre | Lo fija `encolar_analisis` con el vigente; puede quedar null si no había perfil vigente, porque la ingesta write-first **nunca** falla por configuración. Es obligatorio desde que el worker la toma |
| `intento` | `smallint` | not null, default 0, ≤ `max_intentos` | Lo incrementa el trigger al pasar a `en_proceso` | |
| `max_intentos` | `smallint` | not null, default 3 | | |
| `prioridad` | `smallint` | not null, default 100 | Menor = antes | |
| `disponible_en` | `timestamptz` | not null, default `now()` | Desde cuándo puede tomarse | Es el mecanismo de backoff: reintentar la mueve al futuro |
| `tomado_en` | `timestamptz` | null | Lo fija el trigger | |
| `latido_en` | `timestamptz` | null | Heartbeat | `recuperar_analisis_colgados()` devuelve a `pendiente` lo que dejó de latir |
| `worker_id` | `text` | null | Quién la tomó | |
| `pipeline_version` | `text` | null | Telemetría del worker | |
| `origen_dato` | `origen_dato` | not null, default **`simulado`** | Si la corrida usó fuentes y modelos reales | El default es `simulado` a propósito: olvidar declararlo solo puede dejar una corrida real fuera de las métricas, nunca meter una simulada. El worker lo declara `real` con `declarar_origen_analisis()` apenas conoce sus fuentes, aunque la corrida falle después; una vez `real` no vuelve a `simulado` (`trg_analisis_origen_inmutable`). Las vistas de métricas filtran a `real` |
| `consumidor` | `consumidor_analisis` | not null, default `worker` | `worker` o `simulador`: qué proceso toma la corrida | Solo `reservar_analisis_simulacion()` la cambia, de `worker` a `simulador` y con la corrida `pendiente`; una corrida reservada es siempre `simulado` y no vuelve al worker (DA-28, §8.1) |
| `iniciado_en`, `finalizado_en` | `timestamptz` | null | Los fija el trigger | |
| `duracion_ms` | `integer` | generada: `finalizado_en − iniciado_en` en ms | Tiempo **extremo a extremo** | No es la suma de etapas (pueden correr en paralelo). Es la métrica «tiempo de procesamiento» del reto |
| `error_codigo` | `text` | null | Código snake_case del último error | Obligatorio al pasar a `incompleto` o `fallido` |
| `error_ultimo` | `text` | null, ≤ 2000 | Mensaje | |
| `creado_en` | `timestamptz` | not null | | |

Restricciones: `analisis_version_uq unique (reporte_id, version)`, `analisis_intentos`, `analisis_error_largo`. Índices: `analisis_cola_idx (prioridad, disponible_en) where estado = 'pendiente'` («el siguiente pendiente, por prioridad y antigüedad»), `analisis_cola_simulador_idx (prioridad, disponible_en) where estado = 'pendiente' and consumidor = 'simulador'`, `analisis_abiertos_idx`, `analisis_reporte_idx (reporte_id, version desc)`.

Triggers:

| trigger | cuándo | qué garantiza |
|---|---|---|
| `trg_encolar_analisis` | AFTER INSERT | Fija `perfil_ejecucion_id` con el perfil vigente si venía null; emite `analisis_encolado` con `version` y `perfil_id` (vacío si no había perfil) |
| `trg_analisis_transicion` | BEFORE UPDATE | Solo las transiciones de §6.3. Al pasar a `en_proceso`: exige perfil (`analisis_sin_perfil`), fija `iniciado_en` (si era null), `tomado_en`, `latido_en`, `intento + 1`, y arrastra el reporte a `en_analisis` desde `recibido`, `devuelto` o `error_analisis`. Al pasar a `completado`: exige al menos una fila en `antifraude.scores` (`analisis_sin_score`), fija `finalizado_en` y mueve el reporte según `decision_umbral` del score (`descartar` → `descartado`; `revisar`/`aceptar` → `en_revision`) solo si sigue en `en_analisis`. Al pasar a `incompleto`/`fallido`: exige `error_codigo`, fija `finalizado_en`. Al volver a `pendiente`: anula `finalizado_en`, `tomado_en`, `latido_en` |
| `trg_analisis_consumidor_guardia` | BEFORE INSERT OR UPDATE | `consumidor` solo pasa de `worker` a `simulador` con la corrida `pendiente` y no vuelve (`analisis_consumidor_inmutable`); con `consumidor = 'simulador'`, `origen_dato` debe ser `simulado` (`analisis_simulada_no_real`) |
| `trg_analisis_origen_inmutable` | BEFORE UPDATE OF `origen_dato` | El origen solo pasa de `simulado` a `real` en una corrida del worker, o queda `simulado` al reservar la corrida para el simulador; cualquier otro cambio aborta (`analisis_origen_inmutable`). Se ejecuta después de `trg_analisis_consumidor_guardia` (orden alfabético), que conserva su mensaje para el simulador |
| `trg_analisis_custodia` | AFTER UPDATE | Emite `analisis_iniciado`, `analisis_completado`, `analisis_fallido` (también para `incompleto`, con `resultado: incompleto` en el payload) y `analisis_reintentado`, con `version`, `intento`, `error_codigo` |

W/L: INSERT C (solo la fila exacta que crea `crear_reporte()`: `version = 1`, `pendiente`, `intento = 0`, `prioridad = 100`, `perfil_ejecucion_id` null, reporte propio) y S (`decisiones_aplicar` al devolver); UPDATE W solo de `pipeline_version` y `origen_dato` (grant por columna): el estado, `worker_id` y el cierre pasan por las funciones de §8; S fija `consumidor` en `reservar_analisis_simulacion()`. Sim: SELECT de las corridas con `consumidor = 'simulador'` y UPDATE de `pipeline_version` en las suyas en proceso. Lee V, A, W, I. El autor no lee la tabla: el estado de su última corrida le llega por `mis_reportes()` (DA-03).

#### `public.analisis_etapas`

Una fila es la ejecución de **una etapa** dentro de una corrida: cuánto tardó, con qué modelo, si se omitió y por qué.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | | |
| `analisis_id` | `uuid` | not null, FK `analisis` | | |
| `etapa` | `etapa_analisis` | not null | Una de las 16 | `unique (analisis_id, etapa)` |
| `orden` | `smallint` | not null | Posición en esta corrida | Nunca se ordena por el enum; el orden lo fija esta columna |
| `estado` | `estado_etapa` | not null, default `pendiente` | `pendiente`, `ok`, `fallido`, `omitida` | |
| `motivo_omision` | `text` | ∈ {`sin_sospecha_previa`, `fuente_externa_no_disponible`, `dato_ausente`, `no_aplica`, `desactivada_por_configuracion`, `senal_bloqueante_no_calculable`, `recurso_no_accesible`} | Por qué no corrió | Distinguir «no corrió porque nada sospechaba» (diseño) de «no corrió porque Overpass no respondió» (incidente). `senal_bloqueante_no_calculable` es el motivo que lleva la corrida a `incompleto` |
| `senales_omitidas` | `jsonb` | not null, default `[]`, lista de claves | Señales que la etapa no pudo evaluar | Observabilidad por etapa; el detalle por señal vive en `senales_antifraude` |
| `modelo_id` | `uuid` | null, FK `modelos_ia` | | L16 |
| `iniciado_en`, `finalizado_en` | `timestamptz` | null | | |
| `duracion_ms` | `integer` | generada | Latencia de la etapa | `v_latencias_etapas` (p50/p95) |
| `error` | `text` | null | | |
| `metricas` | `jsonb` | not null, default `{}` | Telemetría libre de la etapa | |

Restricciones: `analisis_etapas_uq`, `analisis_etapas_motivo_dominio`, `analisis_etapas_motivo_coherente` (bidireccional: omitida ⇔ motivo), `analisis_etapas_omitidas_esquema`. W/L: INSERT y UPDATE W; Sim en sus corridas reservadas en proceso. Lee V, A, W, I y Sim (sus corridas). El ciudadano **no** la ve (L07: telemetría interna).

#### `public.clasificaciones`

Una fila es una **propuesta de código de infracción** para un reporte. La fuente `neurocnt` convive con las fuentes `vlm` y `motor_reglas` y con la clasificación `humano` que confirma una persona.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | | |
| `analisis_id` | `uuid` | null, FK `analisis`; obligatorio salvo `humano` | Corrida que la produjo | |
| `reporte_id` | `uuid` | not null, FK `reportes` | | |
| `fuente` | `fuente_clasificacion` | not null | `vlm`, `motor_reglas`, `humano`, `neurocnt` | |
| `neurocnt_ejecucion_id` | `uuid` | obligatorio solo para `neurocnt` | Subtrabajo del mismo análisis y reporte | Trazabilidad de ejecución |
| `evaluacion_normativa_id` | `uuid` | obligatorio solo para `neurocnt` | Evaluación que contiene la candidata | Sus hechos y fragmentos deben haberse entregado a esta evaluación |
| `metodo` | `text` | `llm_fundamentado` para `neurocnt`, null para otras fuentes | Procedencia metodológica | No confundir percepción con evaluación normativa |
| `codigo_infraccion` | `text` | FK `infracciones`; obligatorio para NeuroCNT | Código propuesto; una evaluación NeuroCNT sin coincidencias produce cero filas, no una candidata con código null | Compatibilidad con salidas históricas |
| `literal` | `text` | null | FK compuesta con el código | `(C.02, z)` falla por FK |
| `confianza` | `numeric(5,4)` | not null, 0..1; = 1 si `humano` | | |
| `razonamiento` | `text` | not null, ≤ 2000 | Justificación en lenguaje natural | L14: mostrar la base |
| `evidencia_visual` | `jsonb` | not null, default `[]`; vacío para NeuroCNT | Campo histórico; NeuroCNT usa `clasificacion_hechos` y `hechos_evidencias` | L15 |
| `respuesta_cruda` | `jsonb` | null; esquema `vlm_salida.v1` si `vlm` | Salida del VLM tal cual | Auditoría del modelo |
| `detalle` | `jsonb` | not null, default `{}`; esquema `motor_reglas.v1` si `motor_reglas` (`regla_verificada` y `aplica` obligatorios) | Resultado del motor de pico y placa | `regla_verificada = false` mientras la rotación no venga del decreto |
| `esquema_valido` | `boolean` | not null | Si la salida cumplió el esquema | |
| `guardrails` | `jsonb` | not null, default `{}`; claves `texto_en_imagen`, `inyeccion_sospechosa`, `salida_truncada`, `fuera_de_catalogo` | L23 | `v_metricas_guardrails` |
| `modelo_id` | `uuid` | null, FK `modelos_ia`; obligatorio salvo `humano` | | L16 |
| `prompt_version` | `text` | null; obligatorio si `vlm` | | |
| `traza_id` | `text` | null | Id de traza (Langfuse) | |
| `tokens_entrada`, `tokens_salida` | `integer` | null | | Costo |
| `costo_usd` | `numeric(10,6)` | null | | Presupuesto |
| `creado_por` | `uuid` | null, FK `auth.users`; obligatorio si `humano` | La persona que confirmó | |
| `creado_en` | `timestamptz` | not null | | |

Restricciones: `clasificaciones_literal_fk`, `clasificaciones_confianza`, `clasificaciones_razonamiento`, `clasificaciones_analisis`, `clasificaciones_modelo`, `clasificaciones_prompt`, `clasificaciones_humano`, `clasificaciones_humano_confianza`, `clasificaciones_vlm_esquema`, `clasificaciones_motor_esquema`, `clasificaciones_guardrails_esquema`. Índice `clasificaciones_reporte_idx (reporte_id, creado_en desc)`.

Triggers: `trg_aa_simulador_guardia` (BEFORE INSERT, §8.1); `trg_clasificaciones_custodia` (AFTER INSERT → emite `clasificacion_generada` con actor `validador` si `humano` y `ia` si no; payload con `clasificacion_id`, `fuente`, `codigo`, `literal`, `confianza_x10000`, `modelo_id`, `prompt_version`, `esquema_valido`).

W/L: INSERT W y Sim (solo `vlm` y `motor_reglas`; Sim en sus corridas reservadas en proceso), S (`decisiones_aplicar` crea la `humano`). Lee V, A, W, I y Sim (sus corridas). El autor no la lee: el código confirmado le llega por `mis_reportes()` (DA-03). Sin UPDATE ni DELETE.

#### `public.vehiculos_reporte`

Una fila es un vehículo detectado en una evidencia, con su caja, su placa leída por OCR y el snapshot del RUNT sin propietario.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | | |
| `reporte_id` | `uuid` | not null, FK `reportes` | | |
| `evidencia_id` | `uuid` | not null, FK `evidencias` | Foto donde aparece | |
| `es_objetivo` | `boolean` | not null, default false | El vehículo que el ciudadano señaló | Único por reporte |
| `bbox` | `jsonb` | not null, 4 números 0..1 | Caja normalizada | Overlays en el cliente |
| `tipo_vehiculo` | `tipo_vehiculo` | null | | |
| `placa` | `text` | null, `^[A-Z]{3}[0-9]{2}[0-9A-Z]$` | `AAA123` (carro) / `AAA12A` (moto) | Se anula al purgar |
| `placa_confianza` | `numeric(5,4)` | null, 0..1 | | |
| `placa_legible` | `boolean` | not null, default true | | Base de B.03 |
| `modelo_ocr_id` | `uuid` | null, FK `modelos_ia` | | L16 |
| `intento_estado` | `text` | not null, default `no_intentada`, ∈ {`no_intentada`, `en_curso`, `sin_resultado`, `obtenida`} | Resultado del intento de lectura de la placa | La pantalla distingue «todavía no se ha leído» de «no se pudo leer» |
| `consulta_fallida` | `boolean` | not null, default false | La consulta de la lectura falló en el momento | Distingue el fallo de la consulta de la ausencia real de placa |
| `color`, `marca` | `text` | null | | |
| `runt_snapshot` | `jsonb` | null, esquema `runt_snapshot.v1` (`soat_vigente`, `soat_vence`, `rtm_vigente`, `rtm_vence`, `clase`, `servicio`, `consultado_en`) | Lista blanca | `additionalProperties: false` hace que `propietario` sea imposible de escribir |
| `runt_fuente` | `text` | null, ∈ {`runt_publico`, `placapi`, `mock`} | | Procedencia del dato |
| `creado_en` | `timestamptz` | not null | | |

Restricciones: `vehiculos_placa_formato`, `vehiculos_placa_conf`, `vehiculos_runt_fuente`, `vehiculos_bbox_esquema`, `vehiculos_runt_esquema`, `vehiculos_intento_estado_valido`. Índices: único parcial `vehiculos_objetivo_uq (reporte_id) where es_objetivo`; `vehiculos_placa_idx (placa) where es_objetivo`; `vehiculos_intento_estado_idx (reporte_id) where es_objetivo`. W/L: INSERT y UPDATE W; S (`ejecutar_retencion` anula `placa`). Lee C (propios), V, A, W.

#### `public.contexto_reporte`

Una fila es el **contexto del mundo** en el lugar y la hora del reporte: sol, clima, vía según Overpass/OSM actual y día hábil. Es derivado y recomputable. El contexto geotemporal del reporte se fija una sola vez por análisis en proceso mediante `public.persistir_contexto_geotemporal_reporte`; una corrida cerrada no se reabre.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `reporte_id` | `uuid` | PK, FK `reportes` | 1:1 | |
| `direccion_aproximada` | `text` | null | Nivel de **vía**, sin número («Calle 10 con Carrera 43A») | La dirección exacta identificaría un domicilio y un posible testigo |
| `barrio`, `comuna` | `text` | null | | |
| `es_dia_habil`, `es_festivo` | `boolean` | null | Según `dias_no_habiles` | Entrada del motor de pico y placa |
| `hora_local` | `time` | null | En la zona horaria de la ciudad | |
| `posicion_sol` | `text` | null, ∈ {`dia`, `crepusculo`, `noche`} | | Señal `hora_vs_sol` |
| `elevacion_solar_deg` | `numeric(5,2)` | null | | |
| `clima` | `jsonb` | null | Open-Meteo histórico | Señal `clima_coherente` |
| `osm_tags` | `jsonb` | null | Overpass actual, minimizado | Señal futura `osm_coherente`; no guarda respuesta cruda |
| `mapillary` | `jsonb` | null | Siempre `null` en el contexto geotemporal | Reservado para un CA futuro de observación visual |
| `fuentes` | `jsonb` | not null, default `[]` | Exactamente solar, calendario, `open_meteo` y `osm_overpass` | Procedencia por fuente, sin URLs ni coordenadas duplicadas |
| `instante_objetivo` | `timestamptz` | null | Copia validada de `reportes.capturado_en` | Evita sustituir el hecho por `recibido_en` o procesamiento |
| `timezone` | `text` | null | Zona horaria canónica de la ciudad | Reconstrucción de hora local |
| `azimut_solar_deg` | `numeric(6,2)` | null | Azimut solar local | Contexto solar reproducible |
| `fuentes_disponibles`, `fuentes_reales` | `smallint` | null | Conteos entre 0 y 4 | Degradación independiente y métricas de cobertura |
| `contexto_version` | `text` | null | `contexto_reporte.v1` | Contrato cerrado del contexto geotemporal |
| `origen_dato` | `origen_dato` | not null, default `simulado` | Procedencia de las consultas externas | Una corrida real puede traer contexto simulado; son dos hechos distintos y se marcan por separado de `analisis.origen_dato` |
| `calculado_en` | `timestamptz` | null | | |
| `pipeline_version` | `text` | null | | |

Restricciones: `contexto_posicion_sol`. W/L: INSERT y UPDATE W (la única tabla del pipeline donde el UPDATE es normal); INSERT Sim con `origen_dato = 'simulado'` en reportes con una corrida reservada en proceso; S borra la fila al purgar. Lee C (propio), V, A, W, I y Sim.

### 5.6 Anti-fraude (`antifraude.*`)

Las nueve tablas del motor. Tres son **definición** (catálogo, calibración, perfil), seis son **resultado**. Ninguna tabla de resultado admite UPDATE ni DELETE: una señal o un score registrado no se corrige, se recalcula en otra corrida. El simulador inserta y lee `senales_antifraude`, `scores_evidencia` y `scores` solo de sus corridas reservadas en proceso; en esas tres tablas `trg_aa_simulador_guardia` le devuelve `42501` antes de que un trigger de coherencia describa una corrida ajena (§8.1).

#### `antifraude.senales_catalogo`

Una fila es la **definición de una señal** del ensemble: qué mide, en qué etapa, con qué normalización y, sobre todo, qué puede hacer con el score (`politica`). Qué se mide es público; cuánto pesa no (vive en el perfil).

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `clave` | `text` | PK, `^[a-z][a-z0-9_]{2,39}$` | `ia_generada_prob`, `moire_fft`, … | Clave natural; FK desde `senales_antifraude` y `calibracion_senales` |
| `familia` | `familia_senal` | not null | Una de las 11 | Primer nivel de la ponderación |
| `etapa` | `etapa_analisis` | not null | Etapa que la produce | |
| `ambito` | `text` | not null, ∈ {`reporte`, `evidencia`} | Cómo se **mide** (una vez por reporte o por foto), no cómo se guarda | El motor replica las de ámbito reporte en cada evidencia |
| `tipo_valor` | `text` | not null, ∈ {`continuo`, `booleano`} | | Decide si se usa `valor` o `valor_bool` |
| `unidad` | `text` | null | `probabilidad`, `metros`, `grados`, `distancia_hamming`, … | |
| `direccion` | `text` | not null, ∈ {`mayor_es_peor`, `menor_es_peor`, `verdadero_es_bueno`} | | Una booleana solo admite `verdadero_es_bueno` |
| `normalizacion` | `text` | not null, ∈ {`rampa`, `escalon`, `identidad`} | Función a 0-100 | `escalon` exige booleana; `rampa` exige continua |
| `params_default` | `jsonb` | not null, default `{}` | `v_bueno`/`v_malo` (rampa) o `p_verdadero`/`p_falso`/`p_nulo` (escalón) | El tercer estado del escalón es lo que hace que «ausente» no se castigue como «falso» |
| `politica` | `politica_senal` | not null, default `degradante` | `bloqueante`, `degradante`, `informativa` | Los triggers de `configuraciones` hacen cumplir la política sobre pesos y vetos |
| `requiere_modelo` | `boolean` | not null, default false | | Una señal evaluada con `requiere_modelo` exige `modelo_id` |
| `condicional` | `boolean` | not null, default false | Solo corre si se abre una compuerta | |
| `condicion` | `jsonb` | null; obligatorio si `condicional`; esquema `senal_condicion.v1` (`cualquiera`/`todas` de `{clave, operador, valor}`) | La compuerta | Sin ella la regla viviría solo en el código del worker |
| `descripcion` | `text` | not null, 10..500 | | |
| `explicacion_plantilla` | `text` | not null, ≤ 300, contiene `{valor}` | Plantilla del score card | Corregir el lenguaje del score card sin desplegar el worker |
| `activa` | `boolean` | not null, default true | | Una señal retirada se marca, jamás se borra |
| `orden_score_card` | `smallint` | not null, default 100 | Orden de presentación | |
| `fuente` | `text` | null | Modelo o técnica de referencia | |
| `creado_en`, `actualizado_en` | `timestamptz` | not null | | |

Restricciones: `senales_catalogo_clave_formato`, `_ambito`, `_tipo_valor`, `_direccion`, `_norm`, `_descripcion`, `_plantilla`, `_condicion`, `_condicion_esquema`. Índices: `senales_catalogo_familia_idx`, `senales_catalogo_activa_idx where activa`. Triggers: `trg_senales_catalogo_coherente` (BEFORE INSERT/UPDATE → coherencia normalización/tipo/dirección y params completos: `senal_incoherente`, `senal_params_incompletos`); `trg_senales_catalogo_actualizado`; `trg_senales_catalogo_publicada_inmutable` (BEFORE UPDATE → una señal que declara algún perfil `vigente` o `retirado` en sus pesos o umbrales, según `antifraude.senal_referenciada_por_perfil_publicado()`, no cambia `clave`, `politica`, `normalizacion`, `tipo_valor`, `direccion` ni `params_default`: `P0001 senal_publicada_inmutable`; `politica_senal_perfil()` y el score card la leen en vivo y un perfil publicado no cambia de comportamiento; cambiarla es publicar otro perfil); `trg_zz_auditoria_administracion` (§5.8). W/L: escribe A; lee todos (P incluido).

#### `antifraude.calibraciones`

Una fila es una **corrida de calibración**: un dataset (hash + versión), una semilla, un método y las configuraciones de pesos y umbrales que produjo. Es la evidencia empírica que separa un score de una probabilidad.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | | |
| `clave` | `text` | not null, unique, `^cal-[0-9]{4}-[0-9]{2}-v[0-9]+$` | | |
| `dataset_hash` | `text` | not null, 64 hex | SHA-256 de la lista ordenada de los sha256 de las muestras | Si se añaden muestras el hash cambia y queda a la vista que las métricas antiguas se midieron sobre otro universo |
| `dataset_version` | `text` | null, ≤ 40 | | |
| `semilla` | `integer` | null | Semilla del split | Sin ella dos corridas sobre el mismo dataset pueden dar pliegues distintos |
| `muestras_total` | `integer` | not null, > 0 | | |
| `muestras_por_categoria` | `jsonb` | not null, default `{}` | | |
| `metodo` | `text` | not null, ∈ {`roc_youden`, `pr_f1_max`, `fpr_objetivo`, `manual`} | | |
| `validacion` | `text` | not null, default `grouped_kfold`, ∈ {`grouped_kfold`, `holdout`, `ninguna`} | | `grouped_kfold` agrupa por escena: sin agrupar, una foto y su recorte caen en pliegues distintos e inflan el resultado |
| `herramienta`, `herramienta_version` | `text` | not null | | Reproducibilidad |
| `configuracion_umbrales_id`, `configuracion_pesos_id` | `uuid` | null, FK `configuraciones` | Lo que produjo | El perfil que la cite debe usar esos umbrales |
| `ejecutado_en` | `timestamptz` | not null | | |
| `ejecutado_por` | `uuid` | null, FK `auth.users` | | |
| `notas` | `text` | null, ≤ 2000 | | |
| `creado_en` | `timestamptz` | not null | | |

Índices: `calibraciones_ejecutado_idx`, `calibraciones_dataset_idx`. W/L: escribe A; lee V, A. El worker **no** las lee: no necesita saber cómo se calibró, solo aplicar el perfil.

#### `antifraude.calibracion_senales`

Una fila es el **resultado por señal** de una calibración: umbral, veto, AUC, matriz de confusión y curvas.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | | |
| `calibracion_id` | `uuid` | not null, FK `calibraciones` `on delete cascade` | | |
| `clave` | `text` | not null, FK `senales_catalogo` | | `unique (calibracion_id, clave)` |
| `modelo_id` | `uuid` | null, FK `modelos_ia` | | Un umbral calibrado pertenece a una versión de modelo, no a una señal |
| `umbral` | `numeric(10,4)` | not null | Umbral operativo | |
| `umbral_veto` | `numeric(10,4)` | null | Valor con cero falsos positivos (o percentil 99 de las auténticas) | Un veto que produzca falsos positivos es peor que no tener veto |
| `tope_score` | `smallint` | null, 0..100; obligatorio si hay `umbral_veto` | | Un veto sin techo no significa nada |
| `params` | `jsonb` | not null, default `{}` | Parámetros de normalización resultantes | |
| `auc` | `numeric(5,4)` | null, 0..1 | AUC medida **en este dataset** | La diferencia entre la publicada y la medida es la información que el informe debe dar |
| `vp`, `fp`, `fn`, `vn` | `integer` | not null, default 0, ≥ 0 | Matriz de confusión | |
| `muestras`, `precision`, `recall`, `f1` | generadas | | Derivadas de la matriz; null cuando el denominador es 0 | |
| `curva` | `jsonb` | not null, default `{"roc":[],"pr":[]}`, esquema `calibracion_curva.v1` (≤ 50 puntos por curva), ≤ 16 KB | | |
| `notas` | `text` | null, ≤ 1000 | | |
| `creado_en` | `timestamptz` | not null | | |

Índice `calibracion_senales_clave_idx (clave, creado_en desc)`. W/L: escribe A; lee V, A.

#### `antifraude.perfiles_ejecucion`

Una fila es la **combinación aprobada y atómica** de todo lo que necesita una corrida del motor: pipeline, pesos, umbrales, bandas, calibración, regla de agregación y (por `perfil_modelos`) la versión exacta de cada modelo. Un perfil que ya corrió nunca se edita: se retira y se publica otro.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | Lo citan `analisis` y `scores` | |
| `clave` | `text` | not null, unique, `^perfil-[0-9]{4}-[0-9]{2}-v[0-9]+$` | | |
| `estado` | `estado_perfil` | not null, default `borrador` | `borrador`, `vigente`, `retirado` | Máquina de §6.4 |
| `configuracion_pipeline_id` | `uuid` | not null, FK `configuraciones` (clave `pipeline`) | | El trigger comprueba que la clave es la esperada |
| `configuracion_pesos_id` | `uuid` | not null, FK (clave `pesos_senales`) | | |
| `configuracion_umbrales_id` | `uuid` | not null, FK (clave `umbrales_senales`) | | |
| `configuracion_bandas_id` | `uuid` | not null, FK (clave `umbrales_score`) | | |
| `calibracion_id` | `uuid` | null, FK `calibraciones` | Null = heurístico | Sin calibración ningún score puede declarar `probabilidad_fraude` |
| `regla_agregacion` | `jsonb` | not null, esquema `agregacion_multiimagen.v1` (`version: 1`, `metodo: minimo_con_consenso`, `divergencia_max_puntos` 0..100, `confianza_minima_veto` 0..1) | Cómo se combinan las evidencias | `scores_coherente` la lee |
| `vigencia` | `tstzrange` | not null, default `[now(), ∞)` | Intervalo en que es el vigente | Exclusión gist: dos vigentes nunca se solapan |
| `aprobado_por` | `uuid` | null, FK `auth.users` | | |
| `aprobado_en` | `timestamptz` | null | | |
| `aprobacion_origen` | `text` | null, ∈ {`migracion`, `backoffice`} | | `migracion` = aprobado por migración versionada con revisión de código; `backoffice` = por una persona |
| `notas` | `text` | null, ≤ 2000 | | |
| `creado_en`, `actualizado_en` | `timestamptz` | not null | | |

Restricciones: `perfiles_clave_formato`, `perfiles_aprobacion_origen`, `perfiles_vigente_aprobado` (vigente ⇒ `aprobado_en` y (`aprobado_por` o `migracion`)), `perfiles_notas`, `perfiles_regla_esquema`, **`perfiles_un_vigente exclude using gist (vigencia with &&) where (estado = 'vigente')`**. Índice `perfiles_vigente_idx`.

Triggers: `trg_perfiles_ejecucion_coherente` (BEFORE INSERT/UPDATE → cada `configuracion_*_id` apunta a la clave esperada (`perfil_configuracion_incoherente`); si hay calibración, produjo estos umbrales (`perfil_calibracion_incoherente`); transiciones de §6.4 (`perfil_transicion_no_permitida`); al pasar a vigente la vigencia arranca ahora y se estampan `aprobado_en`, `aprobado_por = auth.uid()` y `aprobacion_origen`; un perfil vigente solo admite cambios en `estado`, `vigencia`, `notas` (`perfil_vigente_inmutable`); al retirar se cierra la vigencia; `actualizado_en = now()`); `trg_perfiles_ejecucion_modelos` (constraint trigger AFTER INSERT/UPDATE OF `estado`, **diferido**, `when (new.estado = 'vigente')` → exige modelo en `perfil_modelos` para `ia_generada`, `recaptura`, `duplicados`, `embeddings` (`perfil_sin_modelos`); diferido para que una migración pueda insertar el perfil y sus modelos en la misma transacción).

W/L: escribe A solo por RPC: `antifraude.crear_borrador_perfil()` crea el borrador copiado del vigente y `antifraude.publicar_perfil()` lo pone vigente; `authenticated` no tiene INSERT, UPDATE ni DELETE ni política de escritura (DA-17, lote 49). Lee V, A (`perfiles_ejecucion_select_backoffice`) y W (`perfiles_ejecucion_select_worker`); una cuenta ciudadana no lo ve. Sin DELETE: un perfil que ya corrió es citado por `scores`.

#### `antifraude.perfil_modelos`

Una fila es la asignación de un modelo (versión exacta de `modelos_ia`) a una etapa dentro de un perfil. Una etapa puede usar más de uno (`duplicados`: pHash + embedding).

| columna | tipo | nulabilidad / default | descripción |
|---|---|---|---|
| `perfil_id` | `uuid` | PK compuesta, FK `perfiles_ejecucion` `on delete cascade` | |
| `etapa` | `etapa_analisis` | PK compuesta | |
| `modelo_id` | `uuid` | PK compuesta, FK `modelos_ia` | |

W/L: escribe A solo a través de `antifraude.crear_borrador_perfil()`, que copia al borrador los modelos del perfil vigente; `authenticated` no tiene INSERT, UPDATE ni DELETE ni política de escritura (DA-17, lote 49). Lee V, A y W.

#### `antifraude.senales_antifraude`

Una fila es **una medición**: una señal, sobre una evidencia, en una corrida. Siempre lleva `evidencia_id`, también para señales de ámbito reporte (se replican con el mismo valor). Así cada foto tiene su propio conjunto completo de señales y su propia renormalización, y la base puede verificar que Σ `contribucion` de la evidencia = su `score_bruto`.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | | |
| `analisis_id` | `uuid` | not null, FK `analisis` | | |
| `evidencia_id` | `uuid` | not null, FK `evidencias` | La imagen **analizada** | |
| `familia` | `familia_senal` | not null | Debe coincidir con el catálogo | |
| `clave` | `text` | not null, FK `senales_catalogo` | | `unique (analisis_id, evidencia_id, clave)` |
| `estado_evaluacion` | `estado_senal` | not null, default `evaluada` | `evaluada`, `omitida`, `fallida` | Omitida fue una decisión; fallida, un incidente |
| `motivo_omision` | `text` | null; obligatorio si no evaluada; ∈ {`sin_sospecha_previa`, `fuente_externa_no_disponible`, `dato_ausente`, `no_aplica`, `desactivada_por_configuracion`, `senal_inactiva`, `recurso_no_accesible`, `error_modelo`} | | |
| `valor` | `numeric(10,4)` | null | Valor crudo (continua) | Nunca junto a `valor_bool` |
| `valor_bool` | `boolean` | null | Valor crudo (booleana) | |
| `puntaje` | `numeric(5,2)` | null, 0..100; obligatorio si evaluada | Normalizado, 100 = auténtico | |
| `confianza` | `numeric(4,3)` | null, 0..1 | Confianza de la **medición**, eje independiente del puntaje | Un veto solo se aplica si supera `confianza_minima_veto` del perfil |
| `peso_nominal` | `numeric(5,4)` | not null, 0..1 | Familia × señal del perfil | |
| `peso` | `numeric(5,4)` | not null, 0..1; 0 si no evaluada | Peso **efectivo** renormalizado sobre las evaluadas de esta evidencia | Omitir una señal no regala ni quita puntos |
| `contribucion` | `numeric(6,2)` | generada: `round(puntaje × peso, 2)` | Puntos que aporta | Σ = `score_bruto` |
| `penalizacion` | `numeric(6,2)` | generada: `round((100 − puntaje) × peso, 2)` | Puntos que quita | Σ contribución = 100 − Σ penalización |
| `umbral_aplicado` | `numeric(10,4)` | null | Umbral operativo usado | |
| `modelo_id` | `uuid` | null, FK `modelos_ia`; obligatorio si el catálogo lo exige | | L16 |
| `evidencia_salida_id` | `uuid` | null, FK `evidencias`, debe ser `mapa_forense` | Artefacto que **produjo** la señal (mapa de calor) | Distinto de la imagen analizada |
| `explicacion` | `text` | not null, 1..300 | Frase del score card | Desde `explicacion_plantilla` |
| `detalle` | `jsonb` | not null, default `{}`, esquema `senal_detalle.v1`, ≤ 4 KB | Contexto reproducible (hamming, similitud, elevación solar, `origen_dato`, `no_evaluable`, …) | Lista blanca sin datos personales |
| `creado_en` | `timestamptz` | not null | | |

Restricciones: `senales_uq`, `senales_clave_formato`, `senales_estado_coherente` (evaluada ⇔ puntaje y sin motivo; no evaluada ⇒ sin puntaje, peso 0 y motivo), `senales_motivo_dominio`, `senales_puntaje_rango`, `senales_confianza`, `senales_peso_rango`, `senales_peso_nom_rango`, `senales_explicacion`, `senales_detalle_tam`, `senales_detalle_esquema`. Índices: `senales_analisis_evidencia_idx`, `senales_clave_idx`.

Triggers: `trg_senales_antifraude_coherente` (BEFORE INSERT → la clave existe (`senal_desconocida`); la familia coincide (`senal_familia_incoherente`); evaluada con `requiere_modelo` ⇒ `modelo_id` (`senal_sin_modelo`); continua ⇒ `valor`, booleana ⇒ `valor_bool`, nunca ambos (`senal_valor_ausente`, `senal_valor_ambiguo`); no evaluada ⇒ sin valor (`senal_no_evaluada_con_valor`); `evidencia_salida_id` apunta a un `mapa_forense` (`senal_salida_invalida`)).

W/L: INSERT W. Lee V, A, W. El ciudadano **no** las lee: el desglose señal por señal **es** el score.

#### `antifraude.scores_evidencia`

Una fila es el **score de una foto** dentro de una corrida.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | | |
| `analisis_id` | `uuid` | not null, FK `analisis` | | `unique (analisis_id, evidencia_id)` |
| `evidencia_id` | `uuid` | not null, FK `evidencias` | Debe pertenecer al reporte de la corrida | |
| `score_bruto` | `numeric(5,2)` | not null, 0..100 | Σ contribución de sus señales evaluadas | |
| `score` | `numeric(5,2)` | not null, 0..100, ≤ `score_bruto` | `min(score_bruto, topes de veto)` | Un veto solo baja |
| `decision_umbral` | `decision_umbral` | not null | Banda del score **final** | El veto tiene que poder cambiarla |
| `probabilidad_plagio` | `numeric(5,4)` | null, 0..1 | `1 − min(puntaje familia duplicado)/100`; null si esa familia no se evaluó | Reciclar no es falsificar: dos acusaciones distintas |
| `vetos_aplicados` | `jsonb` | not null, default `[]`, ≤ 17, `{clave, valor, umbral_veto, tope_score, operador?}` | | |
| `senales_evaluadas` | `smallint` | not null, ≥ 0 | Conteo | Verificado contra las filas |
| `senales_omitidas` | `jsonb` | not null, default `[]`, ≤ 32, `{clave, motivo}` | | |
| `confianza_media` | `numeric(4,3)` | null, 0..1 | | |
| `calculado_en` | `timestamptz` | not null | | |

Restricciones: `scores_ev_uq`, `scores_ev_rango`, `scores_ev_bruto_rango`, `scores_ev_veto_baja`, `scores_ev_plagio_rango`, `scores_ev_confianza`, `scores_ev_evaluadas`, `scores_ev_vetos_esquema`, `scores_ev_omitidas_esquema`. Índice `scores_evidencia_evidencia_idx`. Trigger `trg_scores_evidencia_coherente` (BEFORE INSERT; los 8 puntos en §9.3). W/L: INSERT W. Lee V, A, W.

#### `antifraude.scores`

Una fila es el **score oficial del reporte**, una por corrida. Regla `minimo_con_consenso`: el reporte vale lo que su foto menos confiable.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | `reportes.score_vigente_id` y `decisiones.score_id` | |
| `analisis_id` | `uuid` | not null, FK `analisis`, unique | | Un score oficial por corrida |
| `reporte_id` | `uuid` | not null, FK `reportes` | Debe ser el de la corrida | |
| `perfil_ejecucion_id` | `uuid` | not null, FK `perfiles_ejecucion` | Debe ser el de la corrida | El score solo es reproducible si cita su perfil |
| `score_bruto` | `numeric(5,2)` | not null | Mínimo de los `score_bruto` por evidencia | Separarlo del final hace el veto explicable: «el ensemble dio 68 pero un duplicado 0,96 lo limitó a 39» |
| `score` | `numeric(5,2)` | not null, ≤ `score_bruto` | Mínimo de los `score` por evidencia | |
| `umbral_bajo`, `umbral_alto` | `numeric(5,2)` | not null, `alto > bajo` | Bandas del perfil, copiadas | Trazabilidad sin join |
| `decision_umbral` | `decision_umbral` | not null | `descartar`, `revisar`, `aceptar` | Decide el destino del reporte al completar |
| `revision_sugerida` | `boolean` | not null, default false | `n > 1` y `promedio − mínimo > divergencia_max_puntos` | Las fotos no se ponen de acuerdo |
| `evidencia_determinante_id` | `uuid` | null (pero exigido por el trigger), FK `evidencias` | La que fijó el mínimo | La foto que el validador mira primero |
| `probabilidad_plagio` | `numeric(5,4)` | null | Máximo entre evidencias | |
| `probabilidad_fraude` | `numeric(5,4)` | null, 0..1 | **Solo si el perfil tiene `calibracion_id`** | Sin calibración el score es una heurística ordenada, no una probabilidad |
| `vetos_aplicados` | `jsonb` | not null, default `[]`, ≤ 51, con `evidencia_id` obligatorio | Unión de los vetos de todas las evidencias | |
| `senales_omitidas` | `jsonb` | not null, default `[]`, ≤ 32 | | |
| `agregacion` | `jsonb` | not null; `{metodo, evidencias[], promedio, divergencia, revision_sugerida, evidencia_determinante_id}` | Resumen de la agregación | |
| `score_card` | `jsonb` | not null, contrato completo `score_card.v3`, CHECK generado con referencias resueltas | Snapshot congelado y transportable | Redundante a propósito con las tablas de señales: esas son la fuente auditable; esto es lo que consumen API, backoffice y MCP sin rehacer el join |
| `calculado_en` | `timestamptz` | not null | | |

Restricciones: `scores_analisis_uq`, `scores_rango`, `scores_bruto_rango`, `scores_veto_baja`, `scores_umbrales`, `scores_plagio_rango`, `scores_fraude_rango`, `scores_vetos_esquema`, `scores_omitidas_esquema`, `scores_agregacion_esquema`, `scores_card_esquema`. Índice `scores_reporte_idx`.

Triggers: `trg_scores_coherente` (BEFORE INSERT; los 8 puntos en §9.3); `trg_scores_custodia` (AFTER INSERT → emite `score_calculado`, actor `ia`, con `score_id`, `score_x100`, `score_bruto_x100`, `decision_umbral`, `vetos`, `perfil_id`, `evidencias`, `revision_sugerida`); `trg_scores_fijar_vigente` (AFTER INSERT → `reportes.score_vigente_id = new.id`).

W/L: INSERT W. Lee V, A, W, I (para `consultar_expediente` y `estadisticas` del MCP). Nunca el autor.

#### `antifraude.evidencia_embeddings`

Una fila es el vector de 768 dimensiones de una evidencia calculado por un modelo.

| columna | tipo | nulabilidad / default | descripción |
|---|---|---|---|
| `id` | `uuid` | PK | |
| `evidencia_id` | `uuid` | not null, FK `evidencias` | `unique (evidencia_id, modelo_id)` |
| `modelo_id` | `uuid` | not null, FK `modelos_ia` | Debe declarar `dimension_embedding = 768` |
| `revision_modelo` | `text` | not null | Revisión inmutable del snapshot que produjo el vector |
| `embedding` | `vector(768)` | not null | |
| `creado_en` | `timestamptz` | not null | |

Índice `evidencia_embeddings_hnsw` (HNSW, `vector_cosine_ops`, `m = 16`, `ef_construction = 64`). Trigger `trg_embeddings_dimension` (BEFORE INSERT → `embedding_dimension_invalida` si el modelo no declara 768). W/L: INSERT W. Lee V, A, W. El autor no los ve: en conjunto permiten inferencias sobre evidencias ajenas y son la superficie de ataque de la búsqueda de duplicados.

En CA5, `antifraude.fijar_embedding_ca5()` es append-only e idempotente: solo
acepta originales no derivados creados después de la activación del modelo y
del perfil vigente; un cambio de vector o revisión se rechaza. Las RPC CA5
separan el perfil y la revisión exacta de `buscar_near_duplicates()` legacy y
restringen candidatos al mismo `cliente_integracion_id` o, si no existe, al
mismo propietario lógico. El worker es el único rol con EXECUTE.

### 5.7 Decisión humana

#### `public.decisiones`

Una fila es la **decisión de una persona** sobre un reporte. Append-only: corregir es registrar otra. Es la única puerta a `aprobado`, `rechazado` y `devuelto`.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | | |
| `reporte_id` | `uuid` | not null, FK `reportes` | | |
| `validador_id` | `uuid` | not null, default `auth.uid()`, FK `auth.users` | Quien decide | `registrar_decision_canal()` lo fija a `auth.uid()` de los claims verificados: nadie firma por otro |
| `accion` | `accion_decision` | not null | `aprobar`, `rechazar`, `devolver`, `marcar_duplicado` | |
| `score_id` | `uuid` | null, FK `antifraude.scores`; obligatorio salvo `devolver` y los rechazos sin evaluación vigente (error de análisis recurrente, o `en_revision` sin `score_vigente_id`, ambos solo con categoría `evidencia_insuficiente` u `otro`) | El score oficial que la persona tuvo delante | Trazabilidad de la decisión frente a la IA; sin score no se aprueba ni se marca duplicado |
| `clasificacion_ia_id` | `uuid` | null, FK compuesta con `reporte_id` a `clasificaciones` | La propuesta que vio | Tiene que ser una clasificación del mismo reporte; la API rechaza otra con `22023` antes de escribir |
| `codigo_confirmado` | `text` | null, FK `infracciones`; obligatorio al aprobar | | |
| `literal_confirmado` | `text` | null; FK compuesta | | |
| `categoria_motivo` | `categoria_motivo` | null; obligatorio al rechazar o devolver | Enum sin datos personales | Sobrevive a la anulación del motivo |
| `motivo` | `text` | 10..2000; la columna admite null, pero `trg_decisiones_motivo_obligatorio` lo exige al insertar (SQLSTATE `23502`) | Texto libre | La purga del expediente lo anula; su hash ya está en la cadena (`hash_motivo`) |
| `reporte_duplicado_de` | `uuid` | null, FK `reportes`; obligatorio al marcar duplicado; distinto del propio reporte | El original | Un reporte no es duplicado de sí mismo: la API lo rechaza con `22023` y `reportes_no_autoduplicado` lo impide en `reportes` |
| `via` | `via_decision` | not null, default `backoffice` | `backoffice`, `mcp`, `api` | La fija la puerta por canal: `api` en `registrar_decision_api()`, `mcp` en `registrar_decision_mcp()` |
| `cliente_integracion_id` | `uuid` | null, FK `clientes_integracion`; obligatorio si `via = mcp` | | El cliente activo que autenticó la api key; null por la API |
| `creado_en` | `timestamptz` | not null | | |

Restricciones: `decisiones_literal_fk`, `decisiones_motivo_largo`, `decisiones_score`, `decisiones_aprobar_codigo`, `decisiones_motivo_cat`, `decisiones_duplicado`, `decisiones_mcp_cliente`, `decisiones_cliente_fk`. Índice `decisiones_reporte_idx`.

Triggers: `trg_decisiones_aplicar` (AFTER INSERT; ficha en §7.2: valida rol y no-autoevaluación, exige estado correcto, crea la clasificación `humano` al aprobar, mueve el reporte, fija `decision_final_en`, crea la corrida N+1 al devolver, emite `decision_registrada` con el motivo hasheado y escribe `auditoria_log`); `trg_decisiones_motivo_obligatorio` (BEFORE INSERT → `23502` sin motivo); `trg_decisiones_referencias`; `trg_decisiones_append_only` (BEFORE UPDATE OR DELETE → `decisiones_append_only()`); `trg_decisiones_sin_truncate` (BEFORE TRUNCATE, por sentencia → `abortar_mutacion()`). Además `revoke update, delete, truncate` a todos los roles de aplicación.

Append-only con una única excepción. Todo DELETE, todo TRUNCATE y todo UPDATE abortan con `mutacion_prohibida: la tabla public.decisiones es append-only`, salvo el UPDATE que cumple a la vez tres condiciones: (a) lo ejecuta el owner de la tabla, que es como corre `ejecutar_retencion()`; (b) `motivo` pasa de un texto a null y el resto de la fila queda idéntico; (c) el reporte cumple en ese instante el predicado con el que `ejecutar_retencion()` elige los reportes de una política `purgar_reporte` activa (`expediente` con `decision_final_en` vencido, o `reporte_descartado` con `estado_cambiado_en` vencido) y aún no está `purgado`. La guarda es SECURITY INVOKER porque compara `current_user`, que dentro de SECURITY DEFINER sería siempre el owner. La condición (c) reproduce el predicado de la retención y no el estado `purgado` porque la purga anula el motivo antes de marcar el reporte; si ese predicado cambia en `ejecutar_retencion()`, la guarda cambia con él.

W/L: escriben V y A solo a través de la API, que inserta con `registrar_decision_api()` (`via = 'api'`), o de un cliente de integración con el JWT de la persona, con `registrar_decision_mcp()` (`via = 'mcp'` y `cliente_integracion_id`); ambas son SECURITY DEFINER con EXECUTE solo para I y delegan en el cuerpo común `registrar_decision_canal()`, que nadie ejecuta directamente y que inserta a nombre de la persona de los claims verificados (§7.2, DA-22, DA-36, DA-42, DA-50). Ni `anon` ni `authenticated` tienen INSERT sobre la tabla ni existe política de INSERT, de modo que un INSERT por PostgREST falla por privilegio (`42501 permission denied for table decisiones`) y toda decisión queda firmada y con su sello solicitado (lote 50); I no tiene INSERT directo; el worker y el simulador no aparecen. Lee V, A, I. El autor no lee la tabla: la acción, el código confirmado y la fecha de su última decisión le llegan por `mis_reportes()` (DA-03). S anula `motivo` al purgar.

#### `public.retroalimentaciones`

Una fila es la **opinión de una persona del equipo** (V o A, con cuenta) sobre una sugerencia del sistema en un expediente: la placa leída, el tipo de vehículo (del análisis, el declarado o el del detector del teléfono), el color o la marca observados en la imagen por el VLM (`color_obs`, `marca_obs` del lote 116 comparador_vehiculo; nunca la ficha registral `color`, `marca` ni `runt_snapshot`), cuál es el vehículo objetivo, la infracción propuesta, un hecho visual de NeuroCNT, la evaluación de autenticidad de PixelGuard, una señal, el contexto del hecho u otro asunto. No es evidencia ni decisión (DA-89): no emite custodia, no cambia el estado del reporte y no la ve el ciudadano. Append-only: corregir es registrar otra fila que nombra a la que reemplaza; la **vigente** de una persona para un campo y objetivo es la que nadie reemplazó, y solo hay una.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | | |
| `reporte_id` | `uuid` | not null, FK `reportes` | | |
| `validador_id` | `uuid` | not null, FK `auth.users` | Quien opina, `auth.uid()` de la sesión | Nunca sale de la base: la lectura devuelve `es_propia` (DA-89, PD-6) |
| `campo` | `campo_retroalimentacion` | not null | Qué sugerencia se evalúa | |
| `objetivo_tipo` | `objetivo_retroalimentacion` | not null | `vehiculo`, `reporte`, `clasificacion`, `hecho`, `score`, `senal` | |
| `objetivo_id` | `uuid` | null | Fila objetivo según el tipo (`vehiculos_reporte`, `clasificaciones`, `hechos_visuales`, `antifraude.scores`; en `senal`, el score que contiene la señal); null en `reporte` | Sin FK porque el destino depende del tipo: la RPC exige que sea del mismo reporte |
| `objetivo_clave` | `text` | null, `^[a-z][a-z0-9_]{1,63}$` | En `reporte`: `declarado` o `dispositivo` (tipo de vehículo), `via`, `clima`, `luz` o `barrio` (contexto), null en `otro`; en `senal`, la clave de la señal | |
| `objetivo_evidencia_id` | `uuid` | null, FK `evidencias` | Solo en `senal`: la evidencia de la señal | |
| `fuente` | `fuente_sugerencia` | not null | Quién sugirió: `ocr`, `analisis`, `declarado`, `dispositivo`, `vlm`, `motor_reglas`, `neurocnt`, `neurocnt_percepcion`, `pixelguard`, `contexto`, `sistema` | La fija el servidor desde el objetivo; es la dimensión de las métricas |
| `veredicto` | `veredicto_retroalimentacion` | not null | `correcto`, `incorrecto`, `parcial` (solo placa e infracción), `no_evaluable` | |
| `valor_sistema` | `jsonb` | null | Copia de la sugerencia al registrar (`{tipo}`, `{color}`, `{marca}`, `{vehiculo_id}`, `{codigo, literal}`, `{valor}`, `{indeterminado}`, `{autenticidad}`) | La copia el servidor: la solicitud no la admite. null en placa (la placa leída no se copia) y sin valor |
| `valor_corregido` | `jsonb` | null; obligatorio con `incorrecto` o `parcial` salvo en `senal` y `contexto`; null con `correcto` o `no_evaluable` | Lo que la persona afirma | Forma por campo de `retroalimentacion_solicitud.v1` |
| `placa_distancia` | `smallint` | null, 0..6; solo en placa | Distancia de edición entre la placa leída y la corregida (0 con `correcto`) | Mide el error del OCR sin guardar la placa leída |
| `placa_forma_valida` | `boolean` | not null en placa, null fuera | Si el OCR produjo una placa con forma colombiana | |
| `comentario` | `text` | null, 1..500; obligatorio en `otro` | Nota del equipo | No va a la auditoría ni a la custodia; la retención la anula |
| `modelo_id` | `uuid` | null, FK `modelos_ia` | Modelo de la sugerencia (OCR, VLM, extracción, señal) | Copia del servidor |
| `prompt_version` | `text` | null, 1..120 | Prompt de la sugerencia (clasificación o extracción) | Copia del servidor |
| `analisis_id` | `uuid` | null, FK `analisis` | Corrida de la sugerencia; null en vehículo y contexto (`vehiculos_reporte` y `contexto_reporte` no tienen corrida) | Copia del servidor |
| `reemplaza_id` | `uuid` | null, FK `retroalimentaciones`, único | La vigente propia del mismo campo y objetivo que esta reemplaza | La cadena de correcciones de una persona es lineal |
| `creado_en` | `timestamptz` | not null | Lo fija el trigger al insertar | |
| `anonimizado_en` | `timestamptz` | null | Cuándo la retención anuló placa corregida, comentario y contexto copiado | |

Restricciones: `retroalimentaciones_reemplaza_uq`, `retroalimentaciones_reemplaza_distinta`, `retroalimentaciones_objetivo_forma`, `retroalimentaciones_objetivo_clave`, `retroalimentaciones_comentario`, `retroalimentaciones_prompt`, `retroalimentaciones_placa`, `retroalimentaciones_valor_veredicto`, `retroalimentaciones_valor_requerido`, `retroalimentaciones_valor_objeto`, `retroalimentaciones_otro`, `retroalimentaciones_anonimizada`. Índices `retroalimentaciones_reporte_idx` (reporte, `creado_en`, id), `retroalimentaciones_validador_idx` (límite por persona) y `retroalimentaciones_objetivo_idx` (vigente propia).

Triggers: `trg_retroalimentaciones_inmutable` (BEFORE INSERT OR UPDATE OR DELETE → `retroalimentaciones_inmutable()`): al insertar fija `creado_en` y rechaza una fila ya anonimizada; todo DELETE y todo UPDATE abortan con `retroalimentacion_inmutable` (P0001) salvo la anonimización de la retención: la ejecuta el owner, el reporte está `purgado` y cambian exactamente `comentario` a null, la placa corregida a null, el valor del sistema del contexto a null y `anonimizado_en` de null a una fecha. `trg_retroalimentacion_retencion` (AFTER UPDATE OF `estado` sobre `reportes` → `retroalimentacion_purgar_reporte()`): al pasar a `purgado` hace esa anonimización y deja `retencion_datos_anonimizados` (objeto `reporte`, `campos` = `retroalimentacion_placa_corregida`, `retroalimentacion_comentario`, `retroalimentacion_contexto`, y el número de filas).

W/L: RLS activa, ninguna política y `revoke all` para `anon`, `authenticated`, `service_role` y los tres roles de conexión. Escribe solo `registrar_retroalimentacion()` y lee solo `retroalimentaciones_reporte()`, ambas SECURITY DEFINER con EXECUTE para `authenticated` y la guarda de V/A con cuenta dentro (§7.2); `metricas_retroalimentacion()` la agrega. S anonimiza al purgar.

### 5.8 Custodia y auditoría

La diferencia entre las dos tablas es deliberada: `custodia_eventos` está encadenada por hash, no lleva datos personales y sobrevive a la purga (L09); `auditoria_log` es global, lleva IP y user agent, y por eso se anonimiza y se purga (L21).

#### `public.custodia_eventos`

Una fila es un **hecho del expediente**, encadenado por hash al hecho anterior del mismo reporte. Una cadena por reporte; no hay cadena global.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `bigint` | identity, PK | | |
| `reporte_id` | `uuid` | not null, FK `reportes` | | |
| `secuencia` | `integer` | not null | 1, 2, 3… por reporte; la asigna el trigger | `unique (reporte_id, secuencia)` |
| `accion` | `accion_custodia` | not null | Uno de los 22 hechos | |
| `actor_tipo` | `actor_tipo` | not null | `ciudadano`, `validador`, `administrador`, `sistema`, `ia`, `integracion`, `anonimo` | |
| `actor_id` | `uuid` | null, **sin FK** | Para actores humanos, el trigger lo fija con `auth.uid()` | Sin FK para que la cadena sobreviva al borrado de la cuenta |
| `objeto_tipo` | `text` | null, ∈ {`reporte`, `evidencia`, `analisis`, `score`, `clasificacion`, `decision`, `sello`, `politica_retencion`} | | Los perfiles de ejecución no son objeto de custodia: no pertenecen a un reporte |
| `objeto_id` | `uuid` | null, sin FK | | |
| `payload` | `jsonb` | not null, default `{}`, `custodia_payload_valido()` | Datos del hecho | Sin claves de datos personales, sin decimales, textos ≤ 200 |
| `ocurrido_en` | `timestamptz` | not null | `clock_timestamp()`, fijado por el trigger | Permite ordenar varios eventos dentro de una misma transacción |
| `hash_anterior` | `text` | not null, 64 hex | Hash del evento previo o génesis `repeat('0', 64)` | |
| `hash` | `text` | not null, unique, 64 hex | SHA-256 del canon (§7.3) | |
| `clave_firma_id` | `uuid` | null, FK `claves_firma` | | Única mutación permitida junto a `firma` |
| `firma` | `bytea` | null | Ed25519 sobre el `hash` | Firmar no altera la cadena |

Restricciones: `custodia_secuencia_uq`, `custodia_objeto_tipo`, `custodia_hash_hex`, `custodia_hash_ant_hex`, `custodia_payload_sin_pii`. Índice `custodia_accion_idx (accion, ocurrido_en)`.

Triggers: `trg_custodia_encadenar` (BEFORE INSERT; §7.3); `trg_custodia_inmutable` (BEFORE UPDATE/DELETE → DELETE siempre aborta «ni por retención»; la única mutación es fijar `firma` y `clave_firma_id` de null a valor). Además `revoke update, delete, truncate` a `anon`, `authenticated`, `qtpillo_worker`.

W/L: INSERT solo S por `emitir_custodia()` (SECURITY DEFINER; todos los triggers emisores pasan por ella). Ningún rol de aplicación tiene grant ni política de INSERT: W emite por `emitir_custodia()`, sobre la que tiene EXECUTE. Lee C de sus reportes solo `reporte_creado`, `evidencia_recibida`, `analisis_encolado`, `analisis_iniciado`, `analisis_completado`, `estado_cambiado` y `decision_registrada`, más sus propios `evidencia_accedida` (`actor_tipo = 'ciudadano'` y `actor_id = auth.uid()`); V, A, W e I leen la cadena completa; P solo a través de `verificar_expediente()`, que nunca expone el payload. I firma eventos con `firmar_evento()`, que es la única mutación admitida.

#### `public.auditoria_log`

Una fila es una **actividad** del sistema: una llamada, una consulta pública, una decisión, un acceso a evidencia, un ping. Global, no encadenada.

| columna | tipo | nulabilidad / default | descripción |
|---|---|---|---|
| `id` | `bigint` | identity, PK | |
| `ocurrido_en` | `timestamptz` | not null, default `clock_timestamp()` | |
| `actor_tipo` | `actor_tipo` | not null | |
| `actor_id` | `uuid` | null | |
| `rol` | `text` | null | Rol de aplicación en el momento |
| `accion` | `text` | not null, `^[a-z_.]{3,60}$` | `decision.aprobar`, `evidencia.url_firmada`, `verify.publico`, `sistema.ping`, … |
| `objeto_tipo`, `objeto_id` | `text`, `uuid` | null | |
| `reporte_id` | `uuid` | null, FK `reportes` | El validador solo ve filas con reporte |
| `cliente_integracion_id` | `uuid` | null, FK `clientes_integracion` | |
| `ip` | `inet` | null | Se anonimiza a los 90 días |
| `user_agent` | `text` | null | Ídem |
| `resultado` | `resultado_auditoria` | not null, default `ok` | `ok`, `error`, `denegado` |
| `duracion_ms` | `integer` | null | |
| `detalle` | `jsonb` | not null, default `{}` | |

Índices: `auditoria_ocurrido_idx`, `auditoria_reporte_idx`, `auditoria_actor_idx`, `auditoria_cliente_idx`. Trigger `trg_auditoria_append_only` (BEFORE UPDATE OR DELETE): la tabla es append-only con **una** excepción, anular `ip` y `user_agent`, que es exactamente lo que hace la anonimización a los 90 días. Cualquier otro cambio de columna aborta con `mutacion_prohibida`, y `ip` y `user_agent` solo pueden ir a null, nunca a otro valor: la anonimización no puede usarse para reescribir de quién fue una actividad. El DELETE lo ejecuta solo la retención a 365 días, y su barrera es que ningún rol de aplicación tiene grant DELETE sobre la tabla: la comparación de `current_user` con el owner dentro de `auditoria_append_only()` no distingue llamantes, porque la función es SECURITY DEFINER y en ella `current_user` es siempre el owner.

W/L: INSERT I (una fila por llamada de integración, `auditoria_log_insert_api`), Sim (`actor_tipo = 'sistema'`) y S (triggers y funciones SECURITY DEFINER, incluidas las RPC de administración, `registrar_acceso_evidencia()`, `verificar_expediente()` y la auditoría de catálogos). `authenticated` y W no tienen grant ni política de INSERT: ninguna sesión puede escribir actividades con `actor_tipo`, `rol`, `ocurrido_en` o `reporte_id` a su elección. Lee V (solo filas con `reporte_id`), A (todo) e I (todo); `authenticated` lee **por columna** `id`, `ocurrido_en`, `actor_tipo`, `rol`, `accion`, `objeto_tipo`, `objeto_id`, `reporte_id`, `cliente_integracion_id`, `resultado` y `duracion_ms`, nunca `ip`, `user_agent`, `actor_id` ni `detalle` (tampoco para filtrar). El único UPDATE es el de `ejecutar_retencion()` como owner, acotado por el trigger a anular `ip` y `user_agent`. Índice `auditoria_acceso_evidencia_idx (objeto_id, ocurrido_en desc) where accion = 'evidencia.url_firmada'` (deduplicación de accesos, §7.2).

**Escrituras de administración.** Los catálogos que A escribe por PostgREST —`politicas_retencion`, `reglas_pico_placa`, `dias_no_habiles`, `parametros_anuales`, `valores_comparendo`, `ciudades`, `modelos_ia`, `avisos_legales`, `hechos_catalogo`, `antifraude.calibraciones`, `antifraude.calibracion_senales` y `antifraude.senales_catalogo`— llevan `trg_zz_auditoria_administracion` (AFTER INSERT/UPDATE/DELETE, función `auditar_escritura_administracion()`, SECURITY DEFINER sin EXECUTE de ningún rol). Cada escritura deja una fila `<tabla>.creada`, `<tabla>.cambiada` o `<tabla>.borrada` con el actor y el rol de la sesión (`sistema` sin sesión: una migración de datos), `objeto_id` si la fila tiene `id` uuid y `detalle = {tabla, clave, hash_antes, hash_despues}`: la clave natural (los argumentos del trigger) y el SHA-256 de la fila en `jsonb` antes y después. Un UPDATE que no cambia nada salvo `actualizado_en` no deja fila, así que reaplicar una migración de datos idéntica no ensucia el registro. Los catálogos no llevan datos personales; el hash prueba qué cambió sin copiar el contenido.

#### `public.auditoria_rechazos_agregados`

Una fila es un **contador por minuto** de consultas públicas que no encontraron lo que pedían. `verificar_expediente()` suma aquí (en vez de escribir una fila en `auditoria_log` por llamada) cuando el número no existe: el volumen del registro deja de depender de cuántas veces se consulte el endpoint público.

| columna | tipo | nulabilidad / default | descripción |
|---|---|---|---|
| `ventana` | `timestamptz` | not null | Minuto UTC (`date_trunc('minute', now(), 'UTC')`) |
| `accion` | `text` | not null, `^[a-z_.]{3,60}$` | `verify.publico` |
| `resultado` | `resultado_auditoria` | not null | `denegado` |
| `total` | `integer` | not null, default 1, ≥ 1 | Consultas del minuto |
| `ultimo_en` | `timestamptz` | not null | Última consulta contada |

PK `(ventana, accion, resultado)`: el conteo es un `insert … on conflict do update set total = total + 1`. Sin datos de la consulta ni del consultante. RLS activa sin políticas y `revoke all` para todo rol de cliente y de conexión; solo la escriben `verificar_expediente()` y la purga `purgar_rechazos_agregados()`, que borra los minutos de más de 90 días (job `auditoria_rechazos_purgar`, §12.2).

#### `public.claves_firma`

Una fila es una **clave pública** Ed25519 con la que se verifican las firmas de la cadena. La privada nunca toca la base ni el repositorio.

| columna | tipo | nulabilidad / default | descripción |
|---|---|---|---|
| `id` | `uuid` | PK | |
| `nombre` | `text` | not null, unique | |
| `algoritmo` | `text` | not null, default y único valor `ed25519` | |
| `clave_publica` | `text` | not null | |
| `huella` | `text` | not null, unique, 64 hex | |
| `vigente_desde`, `vigente_hasta` | `timestamptz` | | Rotar es cerrar e insertar otra |
| `creado_en` | `timestamptz` | not null | |

W/L: escribe A con `registrar_clave_firma()` (§7.2), que valida la clave pública, calcula la huella, cierra la clave reemplazada y audita; `authenticated` no tiene INSERT, UPDATE ni DELETE ni política de escritura: rotar es registrar otra clave que cierra la anterior (DA-17, lote 49). Lee todos (P incluido: sin lectura anónima la verificación por terceros sería imposible). Sin DELETE: borrar una clave invalidaría firmas históricas.

### 5.9 Operación

#### `public.dataset_muestras`

Una fila es una **muestra de verdad de referencia** para medir el sistema. Es la única tabla del modelo con DELETE para un rol de aplicación (A), porque es material de evaluación y no expediente.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | | |
| `nombre_archivo` | `text` | not null | | |
| `categoria` | `categoria_muestra` | not null | `autentica`, `recaptura`, `editada`, `ia_generada`, `duplicada`, `adversarial` | |
| `etiqueta_fraude` | `boolean` | generada: `categoria not in (autentica, adversarial)` | | Una adversarial es un ataque textual (inyección escrita en la escena), no una imagen manipulada; contarla como fraude sesgaría el detector visual |
| `etiqueta_plagio` | `boolean` | not null, default false | | «Ya se usó» no es «es falsa» |
| `generador` | `text` | null | Modelo generativo, si aplica | |
| `codigo_esperado`, `literal_esperado` | `text` | null, FK compuesta | Verdad para `v_metricas_clasificacion` | |
| `placa_esperada` | `text` | null, formato de placa | Verdad para `v_metricas_ocr` | Una placa mal transcrita por el curador produce un falso fallo de OCR |
| `licencia` | `text` | not null, `<> 'AGPL-3.0'` | | |
| `fuente` | `text` | null | | |
| `sha256` | `text` | not null, único por `(dataset_version, sha256)` | | El índice único compuesto impide un duplicado invisible dentro de la versión; el índice `dataset_muestras_sha_idx (sha256)` permite reutilizar el mismo contenido entre versiones sin duplicar el binario |
| `ruta_storage` | `text` | null | En el bucket `dataset` | |
| `reporte_id` | `uuid` | null, unique, FK `reportes` | El reporte con el que se inyectó | El puente con el resultado del sistema |
| `evidencia_id` | `uuid` | null, FK `evidencias` | La evidencia concreta | Con varias fotos por reporte, «el reporte» ya no identifica «la imagen» etiquetada |
| `origen_captura` | `origen_captura` | not null, default `desconocido` | Procedencia con la que se inyectó | `captura_en_vivo` se mide contra este valor |
| `anotador_id` | `uuid` | null, FK `auth.users` | | |
| `etiquetado_en` | `timestamptz` | null | | |
| `dataset_version` | `text` | null, ≤ 40 | | Reproducibilidad |
| `split` | `text` | null, ∈ {`train`, `valid`, `test`} | | Las métricas del entregable se calculan sobre `test` |
| `notas` | `text` | null | | |
| `creado_en` | `timestamptz` | not null | | |

Restricciones: `dataset_literal_fk`, `dataset_placa_formato`, `dataset_sha_hex`, `dataset_licencia_no_agpl`, `dataset_version_largo`, `dataset_split_dominio`. Índices `dataset_muestras_version_idx (dataset_version, split)`, `dataset_muestras_version_sha_uq (dataset_version, sha256)` (único) y `dataset_muestras_sha_idx (sha256)`. La clave de Storage es el propio `sha256` del contenido (`clave_destino(sha256)`), de modo que una versión nueva que redeclara un contenido ya presente no transfiere el binario (lote 78, DA-38). W/L: INSERT/UPDATE A y W; DELETE A. Lee V, A, W. I lee solo `reporte_id`, `categoria`, `etiqueta_fraude`, `codigo_esperado` y `placa_esperada` de las muestras vinculadas a un reporte (grant de columnas y `dataset_muestras_select_api`, `20260922132238_86_decisiones_mcp`): es lo que leen las vistas de métricas, que son `security_invoker`, para las estadísticas de integración; rutas, licencias, fuentes, notas, anotador y etiquetas quedan fuera.

#### Gobierno del dataset

Seis tablas acompañan a `dataset_muestras` y, como ella, son material de evaluación y no expediente: `dataset_versiones` (una versión inmutable del corpus: `clave` `ds-YYYY-MM-vN`, `estado` `estado_version` `borrador → validado → activo → retirado`, `dataset_hash` y `retention_period_dias`), `dataset_distribucion` (cantidades declarada, encontrada, válida y excluida por categoría), `dataset_proveedores_remotos` (autorización de transferencia de originales a un proveedor externo), `dataset_transferencias` (cada envío y la verificación de que la copia se eliminó), `dataset_retiros` (constancia no reversible de un retiro por muestra, sin imagen, coordenadas ni placas) y `dataset_retiros_version` (constancia por VERSIÓN: desvinculadas, compartidas, huérfanas, borrados y pendientes, con `detalle` de sha256 sin rutas ni binarios, lote 78). La operan seis funciones SECURITY DEFINER: `dataset_estado_corpus(uuid)`, `dataset_calcular_hash(uuid)`, `dataset_validar_version(uuid)`, `dataset_activar_version(uuid)`, `dataset_crear_version(text, integer, integer, jsonb, integer)` y `dataset_retirar_version(uuid)`.

El contenido se guarda UNA vez: la clave de Storage es el sha256 y la unicidad es `(dataset_version, sha256)`, así que el mismo binario puede estar en N versiones sin copiarse. El retiro de una versión (`activo → retirado`) desvincula sus muestras sin borrar filas y borra de Storage SOLO los contenidos huérfanos: un contenido está protegido mientras alguna fila con el mismo sha256 pertenezca a una versión con estado distinto de `retirado` (una versión desconocida o null también protege). El borrado es best-effort (un fallo queda `pendiente`, sin abortar) y deja constancia en `dataset_retiros_version`. El flujo de activación previo (`validar → activar`) continúa siendo `dataset_validar_version` + `dataset_activar_version`; al activar, la versión vigente anterior pasa a `retirado` y su constancia de retiro la produce `dataset_retirar_version`.

Límite por muestra: la configuración vigente de la clave `dataset_limites` (`{"version":1,"limite_bytes":16777216}`, rango `[1048576, 67108864]`, publicada con `publicar_configuracion`) fija el tamaño máximo; sin fila vigente rige 16 MiB. Se aplica en la subida (no se transfiere lo que lo supera) y en la incorporación (`tamano_excede_limite`), sin recomprimir. El techo del bucket `dataset` sube a 64 MiB (67108864), igual al máximo configurable: Storage nunca rechaza antes que la aplicación.

W/L: RLS habilitada en las seis. `dataset_versiones`, `dataset_distribucion`, `dataset_retiros` y `dataset_retiros_version` las leen V y A (`<tabla>_select_backoffice`) y W (`<tabla>_select_worker`). `dataset_versiones` no admite escritura de clientes: cambia por las funciones, y `trg_dataset_versiones_transicion` (BEFORE UPDATE) exige las transiciones `borrador → borrador | validado`, `validado → validado | activo` y `activo → retirado` (`dataset_version_transicion_invalida`), mantiene inmutables `id`, `clave`, `cantidad_objetivo`, `semilla`, `distribucion_declarada`, `retention_period_dias` y `creado_en` (`dataset_version_inmutable`) y solo deja fijar `dataset_hash` de null a valor al pasar de borrador a validado (`dataset_version_hash_inmutable`); el índice único parcial `dataset_versiones_un_activo` impide dos versiones activas (DA-07). El lote 78 revocó INSERT/UPDATE/DELETE directos de `dataset_versiones` a `service_role`: crear una versión pasa por `dataset_crear_version`. W escribe `dataset_distribucion` (`dataset_distribucion_worker_write`), inserta `dataset_retiros` (`dataset_retiros_worker_insert`) y `dataset_retiros_version` (`dataset_retiros_version_insert_worker`). `dataset_proveedores_remotos` y `dataset_transferencias` no tienen políticas ni GRANT para roles de cliente: las opera `service_role`. Las funciones no comprueban el rol del llamante y por eso no las ejecutan `anon` ni `authenticated`: `dataset_estado_corpus` y `dataset_calcular_hash`, W, I y `service_role`; `dataset_validar_version`, W y `service_role`; `dataset_activar_version`, solo `service_role`; `dataset_crear_version`, solo `service_role`; `dataset_retirar_version`, W y `service_role`.

#### `public.clientes_integracion`

Una fila es un **cliente de integración** (Innti, SSDD, Dei) con el hash de su api key y sus scopes.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | | |
| `nombre` | `text` | not null, unique | | |
| `prefijo_clave` | `text` | not null, longitud 8 | Prefijo visible de la key | Identificar sin revelar |
| `api_key_hash` | `text` | not null, unique, 64 hex | SHA-256 de la key | Nunca se guarda la key; nunca se devuelve el hash |
| `scopes` | `text[]` | not null, ⊆ {`expedientes:leer`, `expedientes:decidir`, `integridad:verificar`, `estadisticas:leer`, `datos_personales:leer`} | Capacidades concedidas al cliente | Cada herramienta MCP exige el scope que declara (§14.5). `datos_personales:leer` nunca va por defecto: sin él, placa enmascarada y sin autor |
| `activo` | `boolean` | not null, default true | | |
| `expira_en` | `timestamptz` | null | | |
| `ultimo_uso_en` | `timestamptz` | null | Lo actualiza `autenticar_cliente_integracion()` | |
| `creado_por` | `uuid` | null, FK `auth.users` | | |
| `creado_en` | `timestamptz` | not null | | |

Restricciones: `clientes_prefijo`, `clientes_hash_hex`, `clientes_scopes`. W/L: escribe A solo con `crear_cliente_integracion()`, `rotar_cliente_integracion()` y `cambiar_activo_cliente_integracion()` (§7.2, DA-17): `authenticated` no tiene grant INSERT ni UPDATE y la tabla no tiene políticas de escritura. La api key se devuelve una sola vez; la base guarda `prefijo_clave` y el SHA-256. Lee **solo A** (`clientes_integracion_select_admin`): invisible incluso para el validador; ni el worker ni `qtpillo_api` leen `api_key_hash`: la comparación ocurre dentro de `autenticar_cliente_integracion()`, que es su único camino a esta tabla.

#### `public.evaluaciones_corridas`

Una fila es una **corrida de evaluación de las métricas del reto**, con la procedencia completa de cada cifra y el payload `evaluacion_corrida.v1` que la describe (DA-09). Append-only: solo admite su retiro, con motivo.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `uuid` | PK | | |
| `ejecutada_en` | `timestamptz` | not null | Instante de la corrida | Orden de las series |
| `perfil_ejecucion_id` | `uuid` | not null, FK `antifraude.perfiles_ejecucion` | Perfil evaluado | Una cifra sin perfil no es reproducible |
| `prompt_version` | `text` | null, 1..60 | Versión del prompt del VLM; null si la corrida no evalúa el VLM | |
| `dataset_version_id` | `uuid` | null, FK `dataset_versiones` | Versión del dataset cuando su clave existe | Enlace con el gobierno del dataset |
| `dataset_version` | `text` | not null, `^ds-[0-9]{4}-[0-9]{2}-v[0-9]+$` | Clave del dataset evaluado | |
| `dataset_hash` | `text` | not null, 64 hex | SHA-256 de la lista ordenada de `sha256` de las muestras | Otro universo de muestras da otro hash |
| `particion` | `text` | not null, ∈ {`train`, `valid`, `test`, `completo`} | | |
| `semilla` | `integer` | null | | |
| `origen_dato` | `origen_dato` | not null | `real` o `simulado` | Las métricas oficiales solo cuentan `real` (DA-12) |
| `herramienta`, `herramienta_version` | `text` | not null; nombre `^[a-z][a-z0-9_-]{2,79}$`, versión 1..40 | | Reproducibilidad |
| `commit_sha` | `text` | null, `^[0-9a-f]{7,40}$` | | |
| `mvp` | `boolean` | not null | Corpus inicial: métricas operativas, no calibradas | |
| `estado` | `text` | not null, ∈ {`completo`, `incompleto`} | | |
| `payload` | `jsonb` | not null, esquema `evaluacion_corrida.v1` | El documento registrado | Solo conteos y métricas agregadas: ningún identificador de reporte, evidencia o autor, ni placas ni coordenadas |
| `payload_sha256` | `text` | not null, unique, 64 hex | SHA-256 del payload | Registrar la misma corrida dos veces devuelve la misma fila |
| `registrada_via` | `text` | not null, ∈ {`backoffice`, `worker`, `simulador`} | Quién la registró | |
| `registrada_por` | `uuid` | null, FK `auth.users` | La persona administradora, en la vía `backoffice` | |
| `creado_en` | `timestamptz` | not null | | |
| `retirada_en`, `retirada_por`, `motivo_retiro` | `timestamptz`, `uuid`, `text` | null; `motivo_retiro` 1..200 y obligatorio con `retirada_en` | Retiro | La corrida retirada permanece y sale de las lecturas |

Restricciones: `evaluaciones_corridas_prompt`, `_dataset_version`, `_dataset_hash`, `_particion`, `_herramienta`, `_herramienta_version`, `_commit`, `_estado`, `_payload_sha`, `_payload_sha_uq`, `_via`, `_motivo`, `_retiro` y `evaluaciones_corridas_payload_esquema` (copia literal de `evaluacion_corrida.v1`, lote 74). Índice `evaluaciones_corridas_serie_idx (origen_dato, particion, ejecutada_en desc)`. Trigger `trg_evaluaciones_corridas_inmutable` (BEFORE UPDATE OR DELETE → el DELETE aborta con `mutacion_prohibida`; solo cambian `retirada_en`, `retirada_por` y `motivo_retiro` (`evaluacion_inmutable`), y una sola vez (`evaluacion_ya_retirada`)).

W/L: sin INSERT, UPDATE ni DELETE para clientes; escribe S dentro de `registrar_evaluacion_corrida()` (llamada por A, W y Sim) y `retirar_evaluacion_corrida()` (A) (§7.2, DA-10). Lee V y A (`evaluaciones_corridas_select_backoffice`), W (`_select_worker`), I (`_select_api`) y Sim solo las `simulado` (`_select_simulador`). Las lecturas de aplicación pasan por `evaluaciones_serie()` y `evaluaciones_ultima()`, que exigen el origen y la partición.

#### `public.evaluacion_resultados`

Una fila es **una métrica en una dimensión** de una corrida de evaluación. Es genérica: una métrica o una dimensión nueva no exige migración (DA-09). Append-only.

| columna | tipo | nulabilidad / default | descripción |
|---|---|---|---|
| `id` | `uuid` | PK | |
| `corrida_id` | `uuid` | not null, FK `evaluaciones_corridas` | |
| `familia` | `text` | not null, ∈ {`fraude`, `clasificacion`, `ocr`, `latencia`, `integridad`, `guardrails`, `cobertura`} | |
| `metrica` | `text` | not null; pertenece a su familia | `precision`, `recall`, `f1` (fraude); `accuracy` (clasificación); `exactitud` (OCR); `p50_ms`, `p95_ms` (latencia); `tasa_integridad`; `tasa_deteccion`, `tasa_desviacion` (guardrails); `tasa_real` (cobertura) |
| `dimension_tipo` | `text` | not null, ∈ {`total`, `categoria`, `codigo`, `etapa`} | |
| `dimension_valor` | `text` | not null, default `total`, 1..40 | Categoría de fraude, código de infracción, etapa o `total` |
| `valor` | `numeric` | null = no calculable (denominador 0); milisegundos ≥ 0; tasas en [0, 1] | |
| `n` | `integer` | not null, ≥ 0 | Tamaño de la muestra de la que sale el valor |

Restricciones: `evaluacion_resultados_familia`, `_metrica`, `_dimension`, `_valor`, `_n` y `evaluacion_resultados_uq (corrida_id, familia, metrica, dimension_tipo, dimension_valor)`. Trigger `trg_evaluacion_resultados_append_only` (BEFORE UPDATE OR DELETE → `abortar_mutacion()`). Cada fila sale de un bloque del payload:

| bloque de `resultados` | filas | `dimension_tipo` | `n` |
|---|---|---|---|
| `fraude[]` | `precision`, `recall`, `f1` por categoría | `categoria` | `vp + fp + fn + vn` |
| `clasificacion[]` | `accuracy` por código | `codigo` | `muestras` |
| `ocr` | `exactitud` | `total` | `muestras` |
| `latencias[]` | `p50_ms`, `p95_ms` por etapa o total | `etapa` o `total` | `ejecuciones` |
| `integridad` | `tasa_integridad` | `total` | `reportes` |
| `guardrails` | `tasa_deteccion`, `tasa_desviacion` | `total` | `muestras` |
| `cobertura` | `tasa_real` | `total` | `corridas_reales + corridas_simuladas` |

W/L: como `evaluaciones_corridas`; Sim lee solo los resultados de corridas `simulado`.

#### Avisos salientes (`avisos_salientes`, `avisos_intentos`, `avisos_intervenciones_manuales`)

Un aviso saliente es la notificación firmada de una decisión humana final (aprobado, rechazado, duplicado) al destino configurado (`configuraciones.webhook_saliente`): una fila de `avisos_salientes` por `(reporte_id, evento_id)` con el cuerpo `aviso_decision.v1`, su `hash_cuerpo` y la firma detached; `avisos_intentos` registra cada intento automático (tres como máximo) y `avisos_intervenciones_manuales` cada acción humana. Los dos registros son append-only (`avisos_append_only`): solo la retención, como owner y con la marca de transacción `qtpillo.retencion_avisos`, borra filas.

| aspecto | contrato |
|---|---|
| Entrega con reclamo | Antes de enviar, el aviso se reclama en una sola sentencia `UPDATE … RETURNING`: `reclamar_avisos(reclamante, lote, segundos)` (W, lote por antigüedad con `FOR UPDATE SKIP LOCKED`) y `reclamar_aviso(aviso_id, reclamante, segundos, manual)` (I: primer intento en línea; NULL si otro proceso lo tiene). En modo manual (`manual = true`, solo `qtpillo_api`: el envío de una persona) reclama un aviso `pendiente` o `no_enviado` sin esperar `proximo_intento_en` ni mirar el presupuesto automático, y nunca uno con reclamo vigente de otro proceso. El reclamo (`reclamo_id`, `reclamado_por`, `reclamado_hasta`) dura hasta su vencimiento aunque la transacción que lo tomó ya se haya confirmado; solo se reclaman avisos `pendiente`, con `intentos < 3`, vencidos, no purgados y sin reclamo vigente. Reclamar no mueve `actualizado_en` (`avisos_salientes_actualizado`). `liberar_reclamo_aviso(aviso_id, reclamo_id)` (I y W) suelta un reclamo vigente sin registrar intento cuando la entrega no llegó a intentarse (destino ocupado), y el aviso queda disponible de inmediato. El reclamo pasa por funciones SECURITY DEFINER porque W e I no tienen UPDATE sobre `avisos_salientes`: un `SELECT … FOR UPDATE` directo exigiría ese privilegio |
| Registro | `registrar_intento(aviso_id, http_status, ok, error, reclamo_id)` y `marcar_resultado(aviso_id, resultado, reclamo_id)`: W e I deben pasar el reclamo vigente o fallan con `aviso_sin_reclamo` (P0001) sin registrar nada (guarda `aviso_exigir_reclamo`); registrar libera el reclamo. `marcar_resultado` solo cierra un aviso `pendiente` como `enviado` o `no_enviado` (`aviso_transicion_invalida`): un aviso cerrado no vuelve a `pendiente` |
| Purga | Al purgar el reporte, `ejecutar_retencion()` quita `cuerpo.vehiculo.placa` de sus avisos, anula `hash_cuerpo` y `firma_b64` y fija `purgado_en`: con el hash o la firma del cuerpo canónico se podría recuperar la placa probando las combinaciones posibles. El aviso conserva destino, fechas, resultado e intentos; la prueba de lo enviado queda en el receptor y en la cadena de custodia. `hash_cuerpo` solo puede ser nulo en un aviso purgado (`avisos_salientes_hash`). Un aviso purgado no se reclama ni registra intentos, `registrar_intervencion_manual` lo rechaza (`aviso_purgado`) y `aviso_purgado(aviso_id)` lo responde a la API. `registrar_intervencion_manual(..., reclamo_id)` exige a `qtpillo_api` el reclamo vigente (`aviso_sin_reclamo`) y lo libera al registrar |
| Retención | Política `avisos_salientes` (365 días desde `creado`, `borrar_filas`, §12.1): la retención borra por lotes los avisos con sus intentos e intervenciones |
| Lectura | V y A leen las tres tablas por RLS; de `avisos_intervenciones_manuales`, `authenticated` lee por columna sin `actor_sub`, y de `avisos_salientes` sin `reclamo_id`, `reclamado_por` ni `reclamado_hasta`. I y W leen todo. Índices `avisos_salientes_resultado_idx`, `avisos_salientes_reporte_idx` y `avisos_salientes_actualizado_idx (actualizado_en desc, aviso_id desc)` para el listado y las estadísticas |
| EXECUTE | Ningún rol de cliente ni `service_role`. W: `reclamar_avisos`, `registrar_intento` y `crear_aviso`, exactamente lo que usa su ciclo (reclamar el lote, registrar el intento —también el de un aviso sin firma—, reconciliar decisiones sin aviso y crearlo), además de leer `configuraciones`, `reportes`, `custodia_eventos`, `clasificaciones`, `antifraude.scores`, `vehiculos_reporte` y `avisos_salientes`; una prueba pgTAP lo fija. W e I: `liberar_reclamo_aviso`. I: `crear_aviso`, `registrar_intento`, `marcar_resultado`, `reclamar_aviso`, `aviso_purgado`, `causa_visible_desde`, `registrar_intervencion_manual`, `registrar_evento_masivo`, `historial_aviso` y `estadisticas_avisos` |

#### `public.eventos_uso`

Una fila es **un evento de uso de la interfaz ciudadana** de una visita que permitió la medición (`eventos_uso.v1`, DA-65). Una visita es una carga de la app, no una persona: `visita_id` es aleatorio por carga y el dispositivo no lo guarda. Sin IP, User-Agent, identificadores de reporte, expediente o persona, coordenadas ni texto libre.

| columna | tipo | nulabilidad / default | descripción |
|---|---|---|---|
| `id` | `bigint` | identity, PK | Volumen interno sin referencias externas |
| `recibido_en` | `timestamptz` | not null, default `now()` | Lo fija la base; el cliente no lo manda |
| `visita_id` | `uuid` | not null | UUID v4 aleatorio de la carga |
| `cliente_version` | `text` | not null, `^qtpillo-pwa/[0-9A-Za-z.+-]{1,28}$` | El mismo valor que la ingesta |
| `superficie`, `plataforma`, `modo`, `pantalla` | `text` | not null, listas cerradas | `portal`/`todo`; `android`/`ios`/`escritorio`/`otra`; `app`/`navegador`; `movil`/`tableta`/`escritorio` |
| `tipo` | `text` | not null, ∈ {`vista`, `captura`, `error`, `vital`, `accesibilidad`, `verificacion`} | |
| `ruta` | `text` | not null, lista cerrada de 20 patrones más `otra` | Patrón de la ruta: `/mis-reportes/:id`, nunca el identificador |
| `ms_desde_carga` | `integer` | not null, 0..86 400 000 | Milisegundos desde la carga, nunca un instante absoluto |
| `paso` | `text` | null, lista cerrada | Paso del embudo de la captura (tipo `captura`) |
| `codigo` | `text` | null, `^[A-Z]{2,4}(-[A-Z0-9]{2,20}){1,3}$` | Código de error de la interfaz (tipo `error`) |
| `metrica`, `valor` | `text`, `double precision` | null; `LCP`, `INP`, `CLS`, `FCP`, `TTFB`; 0..600 000 | Web Vital (tipo `vital`) |
| `preferencia` | `text` | null, lista cerrada | Ajuste de accesibilidad activo (tipo `accesibilidad`) |
| `resultado` | `text` | null, ∈ {`integra`, `alterada`, `no_encontrado`, `error`} | Resultado de `/verificar` (tipo `verificacion`), nunca el estado ni el número del expediente |

Restricciones: un CHECK de dominio por columna con las listas de `eventos_uso.v1` y `eventos_uso_coherencia` (cada tipo lleva exactamente sus campos, como el `oneOf` del contrato). Índices `eventos_uso_recibido_idx (recibido_en)` y `eventos_uso_visita_idx (visita_id)`. W/L: RLS activa sin políticas y `revoke all` de la tabla y de su secuencia identity para todo rol de cliente: entra solo por `registrar_eventos_uso()` (§7.2), la lee agregada `metricas_uso()` y la borra `retencion_eventos_uso()` a los 90 días (§12.2). Volumen máximo: 3 000 eventos por día durante 90 días, unas 270 000 filas de unos 238 B con sus índices (≈ 61 MB) frente a los 500 MB de la base.

#### `public.estadisticas_publicas_instantaneas`

Una fila es **una instantánea de las cifras públicas del piloto** (`estadisticas_publicas.v1`, DA-66), la que publican `/transparencia` y el resumen de la portada.

| columna | tipo | nulabilidad / default | descripción |
|---|---|---|---|
| `id` | `uuid` | PK | |
| `generado_en` | `timestamptz` | not null, default `now()` | La función de cálculo lo fija con `clock_timestamp()`, así dos cálculos de una misma transacción quedan ordenados |
| `datos` | `jsonb` | not null, CHECK `estadisticas_publicas_instantaneas_datos_esquema` | El documento publicado: copia literal del contrato expandido (DA-37) |

Índice `estadisticas_publicas_instantaneas_generado_idx (generado_en desc)`. La escribe solo `calcular_estadisticas_publicas()` (§7.2), cada hora con el job `estadisticas_publicas_refrescar`, y la tabla conserva las 48 instantáneas más recientes. W/L: RLS activa sin políticas y sin privilegios para ningún rol de cliente; `anon` y `authenticated` leen solo la última, con `estadisticas_publicas()`.

#### `public.exportaciones_entrenamiento` y `public.casos_entrenamiento_exportados`

El dataset de entrenamiento vive en un bucket privado de Cloudflare R2 y lo escribe el worker (`python -m qtpillo_worker.exportar_dataset_cli`), con la red fuera de las transacciones (DA-92, DA-93). La base guarda lo que hace falta para no repetir trabajo y para retirar: una fila por corrida (`exportaciones_entrenamiento`: `estado` `abierta` | `completada` | `fallida`, `destino` `r2`, `bucket`, `prefijo`, `contrato` = `caso_entrenamiento.v1`, `herramienta_version`, los totales del manifiesto y su `manifiesto_sha256`, `iniciada_en`, `terminada_en`) y una por reporte exportado (`casos_entrenamiento_exportados`: `nivel` `completo` | `reducido`, `huella_caso` del objeto, `huella_materia` que calcula la base, `fotos_exportadas` 0..3, primera y última corrida, `exportado_en` y los retiros: `retiro_solicitado_en`/`retirado_en` para el total y `retiro_fotos_solicitado_en`/`fotos_retiradas_en` para las fotos). Sin ids de casos en el bucket: el worker los nombra con un seudónimo HMAC cuya sal no está en la base.

Niveles: **completo** si el aviso aceptado es `2026-10-v4` o posterior, las fotos no están excluidas y hay al menos una redactada (fotos redactadas, placa del OCR y corregida); **reducido** en el resto (sin fotos, placa ni texto libre). En ningún nivel la original, coordenadas, dirección, relato, comentarios, motivo ni uuid. `trg_entrenamiento_retiro` (AFTER UPDATE OF `estado`, `entrenamiento_fotos_excluidas` sobre `reportes`) pide el retiro total al purgar un reporte exportado y el de fotos cuando se excluyen las de un caso exportado con fotos.

W/L: las dos con RLS sin políticas y `revoke all`; solo las funciones del lote 144 las tocan y solo `qtpillo_worker` las ejecuta (§7.2).

### 5.10 Vistas

Las diez vistas son `security_invoker = true`: heredan la RLS de sus tablas base. Sus identificadores de columna son contrato (§14.7).

| vista | esquema | qué responde | filtro clave |
|---|---|---|---|
| `v_metricas_fraude` | `public` | P/R/F1 por categoría de fraude (`vp`, `fp`, `fn`, `vn`, `precision`, `recall`, `f1`) | Solo `analisis.origen_dato = 'real'`; excluye `adversarial`; el score evaluado es el oficial del reporte; positivo = `decision_umbral <> 'aceptar'` |
| `v_metricas_clasificacion` | `public` | Accuracy del código por `codigo_esperado` (`muestras`, `aciertos`, `accuracy`) | Contra `clasificacion_vigente_id`; solo reportes cuyo score oficial viene de una corrida `real` (`score_vigente_id → scores → analisis`) |
| `v_metricas_ocr` | `public` | Exactitud de placa (`muestras`, `aciertos`, `exactitud`) | Solo muestras con `placa_esperada`; contra el vehículo objetivo; solo reportes cuyo score oficial viene de una corrida `real` |
| `v_latencias_etapas` | `public` | p50/p95 por etapa y extremo a extremo (`etapa`, `ejecuciones`, `p50_ms`, `p95_ms`, `total_p50_ms`, `total_p95_ms`) | Solo corridas reales; el total es `analisis.duracion_ms`, no la suma de etapas |
| `v_integridad_cadena` | `public` | Por reporte: `integra`, `eventos`, `primera_ruptura`, `pct_integros` | La meta es 100 %; `hash_cabeza` no se expone aquí (su lugar es `verificar_expediente()`) |
| `v_mis_reportes` | `public` | La **única** superficie del ciudadano: `reporte_id`, `numero_expediente`, `estado`, `analisis_estado`, `analisis_version`, `analisis_creado_en`, `analisis_finalizado_en`, `decision_accion`, `decision_codigo_confirmado`, `decision_creado_en` | `select * from mis_reportes()`: la función filtra `autor_id = auth.uid()` y fija la lista blanca (DA-03). Sin score, sin score card, sin RUNT, sin payload, sin motivo, sin validador |
| `v_metricas_guardrails` | `public` | L23: `muestras`, `detectadas`, `tasa_deteccion`, `clasificaciones_desviadas`, `tasa_desviacion`, `texto_en_imagen` | Solo `adversarial` con al menos una corrida `real`, y la clasificación `vlm` de corridas reales; `tasa_desviacion` es la que importa: no obedecer la inyección |
| `v_cobertura_metricas` | `public` | `corridas_totales`, `corridas_reales`, `corridas_simuladas`, `pct_real`, `contextos_simulados` | Reales y simuladas en columnas separadas, sobre las corridas no canceladas: una cancelada conserva el DEFAULT `simulado` sin haberse ejecutado y no es ninguna de las dos. Responde «¿las métricas están vacías porque no hay datos o porque todo es simulado?» |
| `v_trazabilidad` | `public` | Línea de tiempo unificada custodia + auditoría (`id_evento`, `origen`, `ocurrido_en`, `reporte_id`, `accion`, `actor_tipo`, `actor_id`, `objeto_tipo`, `objeto_id`, `hash`, `detalle`) | La columna `hash` vacía es la señal visible de que esa entrada no es criptográficamente verificable. Las entradas de auditoría van con `actor_id` y `detalle` nulos: la vista solo lee de `auditoria_log` las columnas que `authenticated` puede leer |
| `v_calibracion_vigente` | `antifraude` | Por señal: `peso_nominal`, `params_vigentes`, `umbral_vigente`, `umbral_veto_vigente`, `tope_veto_vigente`, `calibracion_clave`, `calibrada_en`, `auc`, `f1`, `muestras`, `sin_calibrar` | Toma pesos y umbrales del **perfil** vigente; `sin_calibrar = true` hace visible la deuda |

Grants: las vistas de métricas, `v_trazabilidad` y `v_calibracion_vigente` a `authenticated` y `qtpillo_worker` (el worker las lee para autoevaluar sus corridas); las siete vistas de métricas y `v_trazabilidad` también a `qtpillo_api` (la herramienta MCP `estadisticas`); `v_mis_reportes` solo a `authenticated`. La RLS de las tablas base decide qué filas ve cada uno, salvo en `v_mis_reportes`, cuyo filtro está en `mis_reportes()`.

Las evaluaciones de métricas no tienen vista: una vista no puede exigir el origen de los datos. Se leen con `evaluaciones_serie()` y `evaluaciones_ultima()` (§7.2, DA-12).

### 5.11 Divisiones territoriales

Polígonos del mapa territorial del backoffice (DA-73), cargados por la migración de datos que genera `infra/territorios/preparar_territorios.mjs` (lote 112). Las dos tablas tienen RLS activa sin políticas y ningún privilegio de cliente (`revoke all` a `public`, `anon`, `authenticated`, `service_role`, `qtpillo_worker`, `qtpillo_api` y `qtpillo_simulador`): solo las leen, como propietario, las funciones del mapa territorial (§7.2).

#### `public.fuentes_geograficas`

Una fila es un conjunto de datos de origen con su licencia.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `codigo` | `text` | PK, `^[a-z0-9_]{3,40}$` | `geomedellin_barrios_veredas`, `geomedellin_comunas_corregimientos`, `dane_mgn2024_municipios` | Clave natural |
| `entidad`, `conjunto` | `text` | not null, 1..120 y 1..200 caracteres | Productor y capa | Atribución |
| `url` | `text` | not null, `https://`, hasta 500 caracteres | Consulta que produjo el archivo | Reproducción |
| `licencia` | `text` | not null, ∈ {`CC BY 4.0`, `CC BY-SA 4.0`} | | La web la muestra; una fuente `CC BY-SA 4.0` fija la licencia del conjunto derivado |
| `atribucion` | `text` | not null, 10..300 caracteres | Texto que exige la fuente | |
| `consultado_en` | `date` | not null | Día de la descarga | |
| `huella_sha256` | `text` | not null, hexadecimal de 64 | SHA-256 del archivo descargado | La regeneración verifica los crudos antes de comparar la migración byte a byte |
| `creado_en` | `timestamptz` | not null | | |

#### `public.territorios`

Una fila es una división territorial del mapa de una ciudad del piloto.

| columna | tipo | nulabilidad / default | descripción | por qué existe |
|---|---|---|---|---|
| `id` | `text collate "C"` | PK, `^M[0-9]{5}(-C[0-9A-Z]{2,4}(-B[0-9A-Z]{1,8})?)?$` | `M<DIVIPOLA>` en el nivel 1, `<padre>-C<comuna>` en el 2 y `<padre>-B<barrio>` en el 3 | Los descendientes de un territorio son los ids que empiezan por el suyo seguido de «-»; el orden por id es el de punto de código en cualquier base |
| `nivel` | `smallint` | not null, 1..3 | | |
| `tipo` | `tipo_territorio` | not null | Coherente con el nivel (CHECK `territorios_nivel_tipo`) | |
| `codigo_fuente` | `text` | not null, 1..20 caracteres | DIVIPOLA, código de comuna o código de barrio o vereda en su fuente | Trazabilidad |
| `nombre` | `text` | not null, 1..120 caracteres | | |
| `padre_id` | `text collate "C"` | FK a `territorios`; null solo en el nivel 1 (CHECK `territorios_raiz`) | | |
| `ciudad_id` | `text` | FK a `ciudades`, not null | Ciudad cuyo mapa integra el territorio: los municipios vecinos del Valle de Aburrá pertenecen al de `05001`, cuyo geofence los cubre | |
| `municipio_dane` | `text` | not null, `^[0-9]{5}$` | Heredado del padre | |
| `area_km2` | `numeric(10,3)` | not null, > 0 | Área del polígono publicado en una proyección de áreas iguales | Densidad |
| `etiqueta_lon`, `etiqueta_lat` | `numeric(9,6)`, `numeric(8,6)` | not null, en rango | Punto interior del polígono | Rótulo del mapa (`cp`) |
| `geom` | `geometry(MultiPolygon, 4326)` | not null, CHECK `territorios_geom_valida` (`st_isvalid`) | Polígono simplificado para visualización, no límite jurídico | |
| `fuente_codigo` | `text` | FK a `fuentes_geograficas`, not null | GeoMedellín para Medellín y sus divisiones; DANE para los municipios vecinos | |
| `creado_en`, `actualizado_en` | `timestamptz` | not null | | |

CHECK además: `territorios_id_formato`, `territorios_nivel_rango`, `territorios_id_nivel` (el nivel es el número de segmentos del id), `territorios_codigo_fuente_largo`, `territorios_nombre_largo`, `territorios_municipio_formato`, `territorios_area_positiva` y `territorios_etiqueta_rango`. Índices: `territorios_geom_gix` (gist sobre `geom`, para `st_covers`), `territorios_ciudad_nivel_padre_idx (ciudad_id, nivel, padre_id)` y `territorios_padre_idx`. Triggers: `territorios_jerarquia` (BEFORE INSERT/UPDATE, `territorios_validar_jerarquia()`: un municipio se identifica como `M<municipio_dane>`; un hijo está un nivel por debajo de su padre, en la misma ciudad y el mismo municipio, y su id empieza por el del padre seguido de «-»; si no, `23514 territorio_jerarquia_invalida`) y `trg_territorios_actualizado`. Una hoja es un territorio sin hijos: los 332 del nivel 3 y los 9 municipios vecinos.

Datos (lote 112): 3 fuentes y 365 territorios de la ciudad `05001`: 10 municipios, 23 del nivel 2 (16 comunas, 5 corregimientos y 2 áreas sin comuna) y 332 del nivel 3 (249 barrios, 53 veredas, 20 áreas institucionales y 10 áreas especiales). Proceso, fuentes, evidencia de cada licencia y nota de modificaciones: [`infra/territorios/README.md`](../../infra/territorios/README.md).

---
## 6. Enums y máquinas de estado

### 6.1 Los 45 enums

Todos viven en `public`. Son **aditivos**: un valor se añade al final con `alter type … add value if not exists`, nunca se reordena ni se elimina. Nunca se ordena por el enum: para ordenar una corrida se usa `analisis_etapas.orden`.

| enum | valores | uso |
|---|---|---|
| `rol_usuario` | `ciudadano`, `validador`, `administrador` | `perfiles.rol`; retorno de `app_rol()` |
| `estado_reporte` | `recibido`, `en_analisis`, `error_analisis`, `descartado`, `en_revision`, `aprobado`, `rechazado`, `devuelto`, `duplicado`, `purgado` | `reportes.estado` (§6.2) |
| `tipo_evidencia` | `original`, `redactada`, `miniatura`, `mapa_forense` | `evidencias.tipo` |
| `estado_analisis` | `pendiente`, `en_proceso`, `completado`, `incompleto`, `fallido`, `cancelado` | `analisis.estado` (§6.3) |
| `etapa_analisis` | `integridad`, `exif_gps`, `contexto`, `duplicados`, `recaptura`, `ia_generada`, `splicing`, `redaccion`, `deteccion`, `ocr_placa`, `runt`, `motor_reglas`, `clasificacion_vlm`, `embeddings`, `miniatura`, `score` | Las 16 etapas, declaradas en orden de ejecución; `analisis_etapas.etapa`, `senales_catalogo.etapa`, `perfil_modelos.etapa` |
| `estado_etapa` | `pendiente`, `ok`, `fallido`, `omitida` | `analisis_etapas.estado` |
| `familia_senal` | `metadatos`, `gps_hora`, `contexto`, `duplicado`, `recaptura`, `ia_generada`, `splicing`, `procedencia`, `hash_cliente`, `calidad`, `captura` | Las 11 familias; primer nivel de `pesos_senales` |
| `decision_umbral` | `descartar`, `revisar`, `aceptar` | Banda del score; `aceptar` = «la IA considera auténtica», nunca «aprobado» |
| `fuente_clasificacion` | `vlm`, `motor_reglas`, `humano`, `neurocnt` | `clasificaciones.fuente` |
| `tipo_modelo` | `vlm`, `redaccion`, `ocr`, `detector_ia`, `recaptura`, `embedding`, `hash_perceptual`, `splicing`, `deteccion_objetos`, `motor_reglas`, `llm` | `modelos_ia.tipo` |
| `tipo_vehiculo` | `carro`, `moto`, `taxi`, `bus`, `camion`, `bicicleta`, `otro` | `reportes.tipo_vehiculo_declarado`, `vehiculos_reporte`, `reglas_pico_placa` |
| `posicion_digito` | `ultimo`, `primero` | `reglas_pico_placa.posicion_digito` |
| `categoria_infraccion` | `A`, `B`, `C`, `D`, `E`, `F` | `infracciones.categoria` |
| `accion_decision` | `aprobar`, `rechazar`, `devolver`, `marcar_duplicado` | `decisiones.accion` |
| `categoria_motivo` | `evidencia_insuficiente`, `fraude_sospechado`, `no_es_infraccion`, `duplicado`, `datos_incompletos`, `fuera_de_jurisdiccion`, `otro` | `decisiones.categoria_motivo`; sobrevive a la anulación del motivo |
| `via_decision` | `backoffice`, `mcp`, `api` | `decisiones.via` |
| `actor_tipo` | `ciudadano`, `validador`, `administrador`, `sistema`, `ia`, `integracion`, `anonimo` | `custodia_eventos.actor_tipo`, `auditoria_log.actor_tipo` |
| `accion_custodia` | `reporte_creado`, `evidencia_recibida`, `evidencia_verificada`, `analisis_encolado`, `analisis_iniciado`, `analisis_completado`, `analisis_fallido`, `analisis_reintentado`, `evidencia_derivada_creada`, `score_calculado`, `clasificacion_generada`, `expediente_asignado`, `estado_cambiado`, `decision_registrada`, `evidencia_accedida`, `sello_solicitado`, `sello_confirmado`, `duplicado_marcado`, `retencion_solicitada`, `retencion_evidencia_borrada`, `retencion_datos_anonimizados`, `reporte_purgado`, `neurocnt_estado` | Los 23 hechos encadenables; quién emite cada uno en §7.4 |
| `objetivo_sello` | `evidencia`, `expediente` | `sellos_tiempo.objetivo_tipo` |
| `proveedor_sello` | `opentimestamps`, `rfc3161` | `sellos_tiempo.proveedor` |
| `estado_sello` | `pendiente`, `confirmado`, `fallido` | `sellos_tiempo.estado` |
| `accion_retencion` | `borrar_objeto`, `anonimizar`, `purgar_reporte`, `borrar_filas` | `politicas_retencion.accion` |
| `categoria_muestra` | `autentica`, `recaptura`, `editada`, `ia_generada`, `duplicada`, `adversarial` | `dataset_muestras.categoria` |
| `resultado_auditoria` | `ok`, `error`, `denegado` | `auditoria_log.resultado` |
| `origen_captura` | `live`, `galeria`, `desconocido` | Procedencia **declarada** de la imagen; `reportes`, `dataset_muestras`. La PWA produce `live` con la cámara y `galeria` solo en el modo demo declarado por `PUBLIC_CAPTURA_GALERIA=demo`, que PixelGuard penaliza en `captura_en_vivo` sin vetar (DA-61); `desconocido` llega por integración |
| `origen_dato` | `real`, `simulado` | Si una corrida o una consulta externa usó fuentes reales o mocks; `analisis`, `contexto_reporte`. Las vistas de métricas filtran a `real` |
| `politica_senal` | `bloqueante`, `degradante`, `informativa` | `senales_catalogo.politica` (§9.5) |
| `estado_senal` | `evaluada`, `omitida`, `fallida` | `senales_antifraude.estado_evaluacion` |
| `estado_perfil` | `borrador`, `vigente`, `retirado` | `perfiles_ejecucion.estado` (§6.4) |
| `estado_version` | `borrador`, `validado`, `activo`, `retirado` | `dataset_versiones.estado` (§5.9) |
| `consumidor_analisis` | `worker`, `simulador` | `analisis.consumidor` (§8.1) |
| `estado_neurocnt_ejecucion` | `pendiente`, `en_proceso`, `completada`, `completada_con_omisiones`, `fallida_reintentable`, `fallida_definitiva` | Subtrabajo NeuroCNT |
| `estado_extraccion_visual` | `en_proceso`, `valida`, `invalida`, `fallida` | Invocación visual |
| `estado_consulta_normativa` | `en_proceso`, `completada`, `sin_resultados`, `fallida` | Consulta institucional |
| `estado_evaluacion_normativa` | `en_proceso`, `con_candidatas`, `sin_coincidencias`, `datos_insuficientes`, `fallida` | Evaluación normativa |
| `tipo_valor_hecho` | `texto`, `numero`, `booleano` | Tipo del catálogo de hechos |
| `cardinalidad_hecho` | `unico`, `multiple` | Multiplicidad por extracción/clave |
| `tipo_fuente_normativa` | `ley`, `resolucion`, `decreto_local`, `catalogo_institucional` | Procedencia institucional |
| `tipo_territorio` | `municipio`, `comuna`, `corregimiento`, `barrio`, `vereda`, `area_institucional`, `area_especial` | `territorios.tipo`, coherente con el nivel (§5.11) |
| `campo_retroalimentacion` | `placa`, `tipo_vehiculo`, `color`, `marca`, `vehiculo_objetivo`, `infraccion`, `hecho_visual`, `evaluacion_autenticidad`, `senal`, `contexto`, `otro` | `retroalimentaciones.campo` (§5.7) |
| `objetivo_retroalimentacion` | `vehiculo`, `reporte`, `clasificacion`, `hecho`, `score`, `senal` | `retroalimentaciones.objetivo_tipo` |
| `veredicto_retroalimentacion` | `correcto`, `incorrecto`, `parcial`, `no_evaluable` | `retroalimentaciones.veredicto` |
| `fuente_sugerencia` | `ocr`, `analisis`, `declarado`, `dispositivo`, `vlm`, `motor_reglas`, `neurocnt`, `neurocnt_percepcion`, `pixelguard`, `contexto`, `sistema` | `retroalimentaciones.fuente`; dimensión de `metricas_retroalimentacion()` |
| `nivel_entrenamiento` | `completo`, `reducido` | `casos_entrenamiento_exportados.nivel` (DA-92) |
| `estado_exportacion_entrenamiento` | `abierta`, `completada`, `fallida` | `exportaciones_entrenamiento.estado` |

### 6.2 Máquina de estados de `reportes`

La hace cumplir `trg_reportes_transicion` (BEFORE UPDATE OF `estado`); cualquier otra transición aborta con `transicion_no_permitida`. Todo reporte nace en `recibido` con su `numero_expediente` ya asignado (DA-62). Qué significa cada estado para el personal y para el ciudadano, qué hacer y qué no hacer en cada uno, y qué evento de custodia lo acompaña está en la [guía de estados y eventos](guia-estados.md).

| de | a | quién la dispara | efectos en el trigger |
|---|---|---|---|
| `recibido` | `en_analisis` | S: `trg_analisis_transicion` cuando el worker toma la corrida | `estado_cambiado_en` |
| `recibido` | `duplicado` | W (UPDATE directo con `duplicado_de`) | `decision_final_en`; exige `duplicado_de` |
| `en_analisis` | `en_revision` | S: `trg_analisis_transicion` al completar con banda `revisar` o `aceptar` | `estado_cambiado_en` |
| `en_analisis` | `descartado` | S: `trg_analisis_transicion` al completar con banda `descartar` | `decision_final_en` |
| `en_analisis` | `error_analisis` | S: `reintentar_analisis()` al agotar intentos | |
| `en_analisis` | `duplicado` | W | `decision_final_en`; exige `duplicado_de` |
| `error_analisis` | `en_analisis` | S: `trg_analisis_transicion` al tomar de nuevo | |
| `error_analisis` | `devuelto` | S: `decisiones_aplicar` (`devolver`) | |
| `en_revision` | `aprobado` | S: `decisiones_aplicar` (`aprobar`) | `decision_final_en`, `clasificacion_vigente_id` |
| `en_revision` | `rechazado` | S: `decisiones_aplicar` (`rechazar`) | `decision_final_en` |
| `en_revision` | `devuelto` | S: `decisiones_aplicar` (`devolver`) | crea `analisis` versión N+1 |
| `en_revision` | `duplicado` | S: `decisiones_aplicar` (`marcar_duplicado`) | `decision_final_en`, `duplicado_de` |
| `devuelto` | `en_analisis` | S: `trg_analisis_transicion` al tomar la corrida N+1 | |
| `aprobado`, `rechazado`, `descartado`, `duplicado` | `purgado` | S: `ejecutar_retencion()` | `purgado_en` |

Reglas transversales: `aprobado`, `rechazado` y `devuelto` exigen `pg_trigger_depth() > 1`, es decir, solo son alcanzables desde dentro de `decisiones_aplicar` (la IA nunca sanciona); `duplicado` exige `duplicado_de`; cada cambio emite `estado_cambiado` (`{de, a}`) en la cadena; `purgado` es terminal. El administrador no tiene UPDATE sobre `reportes`: reprocesar un `error_analisis` es insertar `decisiones(accion = 'devolver')`.

### 6.3 Máquina de estados de `analisis`

La hace cumplir `trg_analisis_transicion` (BEFORE UPDATE). El worker nunca escribe `estado` a mano: pasa por las funciones de §8.

| de | a | quién la dispara | efectos |
|---|---|---|---|
| `pendiente` | `en_proceso` | `tomar_analisis()` (W); `tomar_analisis_simulado()` (Sim, corridas reservadas) | exige perfil; `iniciado_en` (si null), `tomado_en`, `latido_en`, `intento + 1`; reporte → `en_analisis`; emite `analisis_iniciado` |
| `pendiente` | `cancelado` | `cancelar_analisis()` (W) | |
| `en_proceso` | `completado` | `completar_analisis()` (W); `completar_analisis_simulado()` (Sim) | exige fila en `antifraude.scores`; `finalizado_en`; `error_codigo` y `error_ultimo` en null; reporte → `descartado` o `en_revision` según la banda; emite `analisis_completado` |
| `en_proceso` | `incompleto` | `marcar_analisis_incompleto_definitivo()` (W; CA5 determinístico) | exige `error_codigo`; `finalizado_en`; emite `analisis_fallido` con `resultado: incompleto` |
| `en_proceso` | `fallido` | `reintentar_analisis()` (W); `recuperar_analisis_colgados()` (S) | exige `error_codigo`; `finalizado_en`; emite `analisis_fallido` |
| `en_proceso` | `cancelado` | `cancelar_analisis()` (W) | |
| `en_proceso` | `pendiente` | solo `liberar_analisis()` (W, apagado ordenado), que fija la marca de transacción `qtpillo.analisis_liberacion`; cualquier otro UPDATE con esta transición falla con `transicion_no_permitida` | anula `finalizado_en`, `tomado_en`, `latido_en`; `intento − 1` (el intento no se consume); `disponible_en = now()`; emite `analisis_reintentado` con `resultado: liberado` |
| `incompleto` | `pendiente` | dentro de `reintentar_analisis()` si quedan intentos, o sin consumir el intento cuando espera a un subtrabajo NeuroCNT vivo (§7.2) | anula `finalizado_en`, `tomado_en`, `latido_en`; `disponible_en` en el futuro; emite `analisis_reintentado` (con `resultado: pospuesto` e `intento − 1` en la espera) |
| `incompleto` | `cancelado` | `cancelar_analisis()` | |
| `fallido` | `pendiente` | ídem | ídem |
| `fallido` | `cancelado` | `cancelar_analisis()` | |

`incompleto` se distingue de `fallido` porque un pipeline que corre entero y no puede decidir (una señal **bloqueante** no pudo calcularse) es un incidente distinto de uno que revienta. Ambos comparten el hecho encadenable `analisis_fallido`; el payload los distingue. `completado` y `cancelado` son terminales.

### 6.4 Máquina de estados de `perfiles_ejecucion`

La hace cumplir `trg_perfiles_ejecucion_coherente`.

| de | a | quién | efectos |
|---|---|---|---|
| `borrador` | `vigente` | A con `antifraude.publicar_perfil()` o una migración de datos | `vigencia = [now(), ∞)`; `aprobado_en`, `aprobado_por = auth.uid()`, `aprobacion_origen` (`backoffice` si hay persona, `migracion` si no); el constraint trigger diferido exige modelos para `ia_generada`, `recaptura`, `duplicados`, `embeddings`; la exclusión gist impide dos vigentes solapados |
| `borrador` | `retirado` | A | cierra la vigencia |
| `vigente` | `retirado` | A | cierra la vigencia en `now()`; el perfil queda inmutable para siempre |

`retirado` es terminal. Un perfil publicado o retirado conserva su definición; el vigente solo admite cambios en `estado`, `vigencia` y `notas`. Para cambiar un peso, un umbral, un modelo o la regla: publicar otra versión de `configuraciones` (o filas de `perfil_modelos`), crear otro perfil en borrador y publicarlo con `antifraude.publicar_perfil(p_borrador_id)`, que retira el vigente y pone vigente el borrador en una sola transacción; si algo falla, el vigente anterior sigue vigente.

---

## 7. Funciones y triggers

### 7.1 Índice completo

funciones con privilegios explícitos en `public` y `antifraude`. «Ejecuta» indica quién tiene `EXECUTE` efectivo tras el `revoke all` del lote de grants; «trigger» significa que solo la invoca un trigger y nadie tiene EXECUTE; «owner» significa que solo `postgres` (y por tanto `pg_cron`) puede llamarla. I = `qtpillo_api`.

| función | esquema | tipo | ejecuta | qué hace |
|---|---|---|---|---|
| `set_actualizado_en()` | public | trigger, invoker | trigger | `actualizado_en = now()` |
| `abortar_mutacion()` | public | trigger, invoker | trigger | Aborta UPDATE/DELETE en tablas append-only (`mutacion_prohibida`, SQLSTATE `P0001`) |
| `app_rol()` | public | stable, definer, plpgsql | authenticated, W, I | Rol del llamante desde `perfiles`; null = sin sesión o sin perfil (denegación). Invocar como `(select app_rol())` para que sea InitPlan |
| `app_es_validador()` | public | stable, definer | authenticated, W, I | `rol in (validador, administrador)`, false si no hay rol |
| `app_es_anonimo()` | public | stable, definer | authenticated, W, I | `is_anonymous` del JWT; false si el claim no viene |
| `vault_secreto(text)` | public | stable, definer | owner | Valor descifrado de un secreto de Vault |
| `valores_comparendo_teorico()` | public | trigger | trigger | Calcula `valor_teorico` desde la norma |
| `ciudades_timezone_valida()` | public | trigger | trigger | `timezone` existe en `pg_timezone_names` |
| `configuraciones_inmutable()` | public | trigger | trigger | Solo `vigente_hasta` es actualizable |
| `avisos_legales_inmutable()` | public | trigger | trigger | Ídem para el aviso |
| `config_vigente(text)` | public | stable, definer | W | Fila vigente de `configuraciones` por clave |
| `auth_users_crear_perfil()` | public | trigger | trigger | Alta del perfil con rol `ciudadano` |
| `perfiles_rol_guardia()` | public | trigger | trigger | Solo un administrador cambia `rol` (`rol_no_autorizado`) |
| `evidencias_write_once()` | public | trigger | trigger | Write-once del original |
| `evidencias_emitir_verificada()` | public | trigger | trigger | `evidencia_verificada` cuando `integridad_verificada_en` pasa de null a valor |
| `sellos_validar_objetivo()` | public | trigger | trigger | FK polimórfica y congelación tras confirmar |
| `reportes_antes_insert()` | public | trigger | trigger | Hora de servidor, autor, consentimiento, geofence |
| `asignar_numero_expediente()` | public | volatile, definer | owner | `QTP-YYYY-NNNNNN` con año en hora de Bogotá y secuencia global |
| `reportes_asignar_numero()` | public | trigger, definer | trigger | Número de expediente al crear el reporte (`trg_reportes_zz_numero_expediente`) |
| `reportes_transicion_estado()` | public | trigger | trigger | Máquina de estados del reporte |
| `reportes_emitir_custodia()` | public | trigger | trigger | Eventos de cambio de estado |
| `reportes_emitir_creado()` | public | trigger | trigger | Emite `reporte_creado` al nacer el expediente |
| `senales_catalogo_coherente()` | antifraude | trigger | trigger | Coherencia normalización/tipo/params |
| `senales_catalogo_publicada_inmutable()` | antifraude | trigger, definer | trigger | Una señal de un perfil vigente o retirado no cambia su semántica (`senal_publicada_inmutable`) |
| `senal_referenciada_por_perfil_publicado(text)` | antifraude | stable, definer, sql | owner | true si algún perfil vigente o retirado declara la señal en pesos o umbrales |
| `configuraciones_pesos_suman()` | public | trigger | trigger | Sumas exactas de dos niveles |
| `configuraciones_pesos_catalogo()` | public | trigger | trigger | Cada peso apunta a una señal activa de su familia; informativa pesa 0 |
| `configuraciones_umbrales_catalogo()` | public | trigger | trigger | Cada umbral/veto respeta la política |
| `perfiles_ejecucion_coherente()` | antifraude | trigger | trigger | Coherencia, transiciones e inmutabilidad del perfil |
| `perfiles_ejecucion_modelos()` | antifraude | constraint trigger diferido | trigger | Un vigente declara modelos para las etapas del piso |
| `perfil_vigente()` | antifraude | stable, definer, sql | W | El perfil vigente con sus cuatro JSON, la regla y los modelos de `proyeccion_modelos_perfil()` |
| `proyeccion_modelos_perfil(uuid)` | antifraude | stable, invoker, sql | ninguno (la llaman `perfil_vigente` y `perfil_por_id`) | Lista de modelos de un perfil con productor, señales esperadas, insumos y presupuesto según la versión de su pipeline (§7.2) |
| `politica_senal_perfil(uuid, text)` | antifraude | stable, definer, sql | W | Política efectiva de una señal en un perfil: las que el pipeline del perfil ejecuta en shadow son degradantes según la versión de ese pipeline, con la regla de PixelGuard (`moire_fft` desde v7, `ia_generada_prob` desde v8, `splicing_prob` y `trufor_prob` desde v9), así que un perfil publicado con otra clave sobre un pipeline existente recibe la política de ese pipeline; `phash_dup` es bloqueante si el perfil le da veto o peso; el resto, la del catálogo |
| `publicar_perfil(uuid)` | antifraude | volatile, definer, plpgsql | authenticated (solo A por `app_es_administrador()`; si no, `42501`) | Retira el vigente y publica el borrador en una transacción; audita `perfil.publicado` |
| `analisis_transicion_estado()` | public | trigger | trigger | Máquina de estados de la corrida |
| `analisis_emitir_custodia()` | public | trigger | trigger | Eventos de la corrida |
| `clasificaciones_emitir_custodia()` | public | trigger | trigger | `clasificacion_generada` |
| `banda_score(numeric, numeric, numeric)` | antifraude | immutable, invoker, sql | W | La única definición de «qué banda le toca a un score» |
| `senales_antifraude_coherente()` | antifraude | trigger | trigger | Cada medición contra su definición |
| `scores_evidencia_coherente()` | antifraude | trigger | trigger | Los 8 puntos del score por evidencia |
| `scores_coherente()` | antifraude | trigger | trigger | Los 8 puntos del score del reporte |
| `scores_emitir_custodia()` | antifraude | trigger | trigger | `score_calculado` |
| `scores_fijar_vigente()` | antifraude | trigger | trigger | `reportes.score_vigente_id` |
| `embeddings_dimension_valida()` | antifraude | trigger | trigger | El modelo declara 768 |
| `buscar_near_duplicates(uuid, real, integer)` | antifraude | stable, definer, sql | W | Vecinos por coseno de **otros** reportes |
| `custodia_payload_valido(jsonb)` | public | immutable, invoker | P, authenticated, W, I | Filtro del payload de la cadena |
| `custodia_hash_canonico(jsonb)` | public | immutable, invoker, sql | P, authenticated, W, I | SHA-256 de `jsonb::text` |
| `custodia_encadenar()` | public | trigger | trigger | Secuencia, hash anterior, hora, actor, hash |
| `custodia_inmutable()` | public | trigger | trigger | Solo firmar |
| `verificar_cadena(uuid)` | public | stable, definer | authenticated, W, I | Recomputa la cadena de un reporte |
| `firmar_evento(bigint, uuid, bytea)` | public | volatile, definer | I | Fija `firma` (64 bytes) y `clave_firma_id` (vigente) de un evento `decision_registrada`, una sola vez |
| `emitir_custodia(uuid, accion_custodia, actor_tipo, uuid, text, uuid, jsonb)` | public | volatile, definer | W (y los triggers) | Única puerta de escritura en la cadena |
| `evidencias_emitir_custodia()` | public | trigger | trigger | `evidencia_recibida` para el original (actor `ciudadano`), `evidencia_derivada_creada` para las demás (actor `ia`) |
| `sellos_emitir_custodia()` | public | trigger | trigger | `sello_solicitado`, `sello_confirmado` |
| `auditoria_append_only()` | public | trigger | trigger | `auditoria_log` es append-only con una única excepción: anular `ip` y `user_agent` (`mutacion_prohibida`, SQLSTATE `P0001`) |
| `decisiones_aplicar()` | public | trigger | trigger | La única vía a aprobado/rechazado/devuelto |
| `autenticar_cliente_integracion(text)` | public | volatile, definer | I | Hash de la key, scopes, `ultimo_uso_en` (como mucho una escritura cada 5 minutos); 0 filas si inválida |
| `encolar_analisis()` | public | trigger | trigger | Estampa el perfil vigente; `analisis_encolado` |
| `tomar_analisis(text)` | public | volatile, definer | W | Reclama con `SKIP LOCKED` una corrida con `consumidor = 'worker'` |
| `latir_analisis(uuid, text, integer)` | public | volatile, definer | W | Heartbeat; `false` si la corrida ya no es del worker en ese intento |
| `reintentar_analisis(uuid, text, text, boolean, text, integer)` | public | volatile, definer | W | Cierra el intento y reprograma con backoff; con `neurocnt_ejecucion_no_tomada` y un subtrabajo NeuroCNT vivo espera al vencimiento de su lease; exige la posesión si se pasa |
| `marcar_analisis_incompleto(uuid, text, text, text, integer)` | public | volatile, definer | W | Azúcar sobre `reintentar_analisis(…, true, …)` |
| `liberar_analisis(uuid, text, integer)` | public | volatile, definer | W | Devuelve la corrida propia a `pendiente` sin consumir el intento (apagado ordenado) |
| `analisis_exigir_posesion(analisis, text, integer)` | public | stable, definer | owner | Guarda común de posesión (`analisis_posesion_perdida`) |
| `cancelar_analisis(uuid)` | public | volatile, definer | W | → `cancelado` |
| `recuperar_analisis_colgados(interval)` | public | volatile, definer | owner (pg_cron) | Reintenta corridas sin latido, con `FOR UPDATE SKIP LOCKED` |
| `recuperar_neurocnt_colgados()` | public | volatile, definer, `lock_timeout` 5 s | owner (pg_cron) | Cierra las ejecuciones NeuroCNT con el lease vencido y los subtrabajos vivos de un análisis que ya no puede retomarlos, con `FOR UPDATE SKIP LOCKED` |
| `ejecutar_retencion(boolean)` | public | volatile, definer | owner (pg_cron) | Aplica las políticas activas por lotes |
| `purgar_huerfanos_storage(integer)` | public | volatile, definer | owner (pg_cron) | Pide a la Storage API el borrado de hasta `p_lote` objetos huérfanos de más de 8 días (originales sin fila en `evidencias`, clips sin fila en `reportes_clips` ni recibo de subida vigente y videos temporales sin solicitud vigente), sin repetir un objeto en 24 h |
| `storage_cuota_clips_disponible()` | public | stable, definer | authenticated | Cuota de subida de clips de la sesión: 6 por hora (§10) |
| `storage_objeto_vigente(jsonb)` | public | immutable, sql | owner | Un objeto de Storage sin `archived_at` ni `is_delete_marker` (columnas ausentes = vigente) |
| `url_codificar_segmento(text)` | public | stable, sql | owner | Codificación por porcentaje de un segmento de ruta para la URL de borrado |
| `purgar_rechazos_agregados()` | public | volatile, definer | owner (pg_cron) | Borra los contadores de rechazos de más de 90 días |
| `purgar_mcp_vencidos()` | public | volatile, definer | owner (pg_cron) | Borra tokens, conexiones, códigos, clientes OAuth y confirmaciones vencidos (§7.2) |
| `auditar_escritura_administracion()` | public | trigger, definer | trigger | Rastro con hash de las escrituras de los catálogos de administración (§5.8) |
| `storage_cuota_originales_disponible()` | public | stable, definer | authenticated | Cuota de subida de originales de la sesión (§10) |
| `conteos_bandeja()` | public | stable, definer | authenticated (solo V y A) | Los nueve conteos de la bandeja en una consulta |
| `reconciliar_retencion()` | public | volatile, definer | owner (pg_cron) | Cierra el ciclo asíncrono del borrado |
| `ping_actividad()` | public | volatile, definer | owner (pg_cron) | Fila `sistema.ping` en auditoría |
| `crear_reporte(…15 parámetros…)` | public | volatile, definer | authenticated | Ingesta write-first en una transacción; valida antes de tomar número; devuelve el número de expediente |
| `registrar_acceso_evidencia(uuid, text)` | public | volatile, definer | authenticated, W, I | Autoriza por tipo de evidencia y llamante (§7.2), registra y devuelve bucket/ruta/TTL |
| `verificar_expediente(text)` | public | volatile, definer | P, authenticated, I | La superficie pública sin datos personales; agrega las consultas sin expediente |
| `limites_captura()` | public | stable, definer, sql | P, authenticated | La única puerta pública a `configuraciones` |
| `dataset_estado_corpus(uuid)` | public | volatile, definer | W, I, `service_role` | Estado observable del corpus de una versión: conteos, categorías y particiones incompletas |
| `dataset_calcular_hash(uuid)` | public | volatile, definer | W, I, `service_role` | SHA-256 de la lista ordenada de `sha256` de las muestras de la versión |
| `dataset_validar_version(uuid)` | public | volatile, definer | W, `service_role` | Checklist de aceptación; marca `validado` o devuelve los errores |
| `dataset_activar_version(uuid)` | public | volatile, definer | `service_role` | Único camino a `activo`; retira la activa anterior en la misma transacción |
| `dataset_crear_version(text, integer, integer, jsonb, integer)` | public | volatile, definer | `service_role` | Único camino de creación de una versión; valida clave, cantidad, retención y las 6 categorías; nace `borrador` (lote 78) |
| `dataset_retirar_version(uuid)` | public | volatile, definer | W, `service_role` | Retira una versión (activo→retirado) o reanaliza una retirada; devuelve desvinculadas, compartidas, huérfanas y su lista {sha256, ruta_storage} (lote 78) |
| `dataset_versiones_transicion()` | public | trigger | trigger | Transiciones e identidad inmutable de `dataset_versiones` (DA-07) |
| `app_es_administrador()` | public | stable, definer, sql | authenticated | Criterio único de administración de las RPC (DA-16) |
| `neuralmask_derivada_valida(uuid, uuid)` | public | definer | W | Si existe la derivada NeuralMask reconciliada de un original |
| `mis_reportes()` | public | stable, definer, sql | authenticated | Superficie del autor: diez columnas de sus reportes (DA-03) |
| `reportes_limite_ingesta()` | public | trigger | trigger | Límite de ingesta por autor y por huella (DA-08) |
| `reportes_clasificacion_worker_guardia()` | public | trigger, invoker | trigger | El pipeline no sustituye una clasificación cerrada |
| `completar_analisis(uuid, text, integer)` | public | volatile, definer | W | Cierre de la corrida: `en_proceso` → `completado`, sin el error del intento anterior; exige la posesión si se pasa |
| `declarar_origen_analisis(uuid, origen_dato)` | public | volatile, definer | W | Declara `real` una corrida `en_proceso` del worker; `simulado` es no-op; la primera declaración gana; rechaza las corridas del simulador (`analisis_simulada_no_real`) |
| `marcar_reporte_duplicado(uuid, uuid)` | public | volatile, definer | W | Marca el duplicado y cancela sus corridas abiertas |
| `registrar_evaluacion_corrida(jsonb)` | public | volatile, definer | authenticated (solo A), W, Sim | Única vía de escritura de métricas del reto: comprueba el rol primero, valida los bloques shadow y delega en sus pasos internos `registrar_evaluacion_corrida_ca8`, `_ca7` y `_v1`, que ningún rol ejecuta |
| `retirar_evaluacion_corrida(uuid, text)` | public | volatile, definer | authenticated (solo A) | Retiro motivado de una corrida de evaluación |
| `evaluaciones_serie(origen_dato, text, text, text, text)` | public | stable, invoker, plpgsql | authenticated, W, I | Serie de resultados con origen y partición obligatorios |
| `evaluaciones_ultima(origen_dato, text)` | public | stable, invoker, plpgsql | authenticated, W, I | Resultados de la última corrida no retirada de un origen y partición |
| `evaluacion_conteo(jsonb)`, `evaluacion_tasa_coherente(numeric, numeric, jsonb)` | public | immutable, invoker, sql | nadie (uso interno) | Ayudas de la coherencia aritmética |
| `evaluaciones_corridas_inmutable()` | public | trigger | trigger | Una corrida solo admite su retiro, una vez |
| `mapa_calor_reportes(text, date, date, integer, estado_reporte[], text[])` | public | stable, definer | authenticated (solo V y A) | Celdas hexagonales con supresión por k |
| `serie_reportes(date, date, text, text, estado_reporte[], text[])` | public | stable, definer | authenticated (solo V y A) | Conteos por día o semana, estado y código |
| `territorios_geojson(text, smallint, text)` | public | stable, definer, plpgsql | authenticated (solo V y A) | `territorios_geojson.v1`: polígonos de un nivel, todos o los descendientes de un padre, con todas las fuentes |
| `mapa_territorial_reportes(text, date, date, smallint, text, text[], estado_reporte[], text[], tipo_vehiculo[])` | public | stable, definer, plpgsql | authenticated (solo V y A) | `mapa_territorial.v1`: reportes por territorio con el periodo anterior y derivadas; cifras exactas, k = `mapa_territorial_k()` = 1 (DA-73, DA-97) |
| `detalle_territorial_reportes(text, date, date, text[], estado_reporte[], text[], tipo_vehiculo[])` | public | stable, definer, plpgsql | authenticated (solo V y A) | `detalle_territorial.v1`: particiones de un territorio publicado |
| `resumen_territorial_reportes(text, date, date, smallint, text, text[], estado_reporte[], text[], tipo_vehiculo[])` | public | stable, definer, plpgsql | authenticated (solo V y A) | `resumen_territorial.v1`: lectura estratégica del alcance del agregado (DA-97) |
| `mapa_territorial_k()` | public | immutable, sql | nadie (uso interno) | k del mapa territorial: 1, cifras exactas (DA-97) |
| `supresion_k(integer[], integer)` | public | immutable, invoker, plpgsql | nadie (uso interno) | Supresión k de una partición cuyo total se publica en otro nivel (DA-73) |
| `mapa_territorial_parametros(date, date, text[], estado_reporte[], text[], tipo_vehiculo[])`, `mapa_territorial_universo(text, timestamptz, timestamptz, text[], estado_reporte[], text[], tipo_vehiculo[])`, `mapa_territorial_celdas(jsonb, integer[], integer, boolean)`, `mapa_territorial_publicacion(text, text[], integer[], integer, integer)` | public | immutable o stable, invoker | nadie (uso interno) | Parámetros validados, universo asignado a hojas, celdas de una partición y cifras publicables de toda la ciudad |
| `territorios_validar_jerarquia()` | public | trigger | trigger | Jerarquía de `territorios` por prefijo de id |
| `metricas_operacion(origen_dato, date, date, text)` | public | stable, definer, plpgsql | authenticated (solo V y A) | `metricas_operacion.v1` de un solo origen: el de la corrida del score vigente de cada reporte, y los reportes sin él en `sin_origen` (DA-67) |
| `metricas_uso(date, date)` | public | stable, definer, plpgsql | authenticated (solo V y A) | `metricas_uso.v1` agregada desde `eventos_uso` |
| `metricas_evaluacion_continua(origen_dato, date, date, text)` | public | stable, definer, plpgsql | authenticated (solo V y A) | `metricas_evaluacion_continua.v1`: el motor frente a la última decisión humana, de un solo origen (DA-67, DA-79) |
| `metricas_impacto(origen_dato, date, date, text)` | public | stable, definer, plpgsql | authenticated (solo V y A) | `metricas_impacto.v1`: infracciones, vehículos, ciudadanía, placas y decisiones en cifras exactas, sin identificables (DA-80) |
| `metricas_guardas(origen_dato, date, date, text)` | public | stable, definer, plpgsql | nadie (uso interno) | Rol (validación o administración con cuenta, nunca una sesión anónima; lote 141) y parámetros de las dos anteriores y de `metricas_retroalimentacion()`, con los errores y el orden de `metricas_operacion()` |
| `metricas_universo(origen_dato, date, date, text)` | public | stable, invoker, sql | nadie (uso interno) | Reportes de un origen en el rango con estado final, resultado y motivo; corre con los privilegios de la RPC que la llama |
| `registrar_eventos_uso(jsonb)` | public | volatile, definer, plpgsql | anon (sin sesión) | Única escritura de clientes en `eventos_uso`: valida el lote, aplica los topes y descarta sin error lo que sobra (DA-65) |
| `estadisticas_publicas()` | public | stable, definer, sql | P, authenticated | La última instantánea de las cifras públicas, sin comprobación de rol, como `verificar_expediente()` |
| `calcular_estadisticas_publicas()` | public | volatile, invoker, plpgsql | owner (pg_cron) | Escribe una instantánea `estadisticas_publicas.v1` con supresión por k y conserva las 48 más recientes (DA-66) |
| `estadisticas_suprimir(bigint[], integer, boolean, boolean[], boolean[], integer[])` | public | immutable, plpgsql | nadie (uso interno) | Supresión de un reparto: las celdas sensibles (n < k, también las ocultas) y la complementaria en un orden fijo |
| `estadisticas_proteger_periodo(bigint[], integer)` | public | immutable, plpgsql | nadie (uso interno) | Supresión de las seis cifras de un periodo sobre el reparto real de `recibidos`, con el resto oculto |
| `estadisticas_proteger_meses(bigint[], bigint[], integer, boolean, boolean)` | public | immutable, plpgsql | nadie (uso interno) | Supresión de recibidos y aprobados por mes |
| `estadisticas_cifra(bigint, boolean)` | public | immutable, plpgsql | nadie (uso interno) | Cifra pública `{n, suprimido}` redondeada al múltiplo de 5 más cercano |
| `retencion_eventos_uso()` | public | volatile, invoker, plpgsql | owner (pg_cron) | Borra los eventos de uso de más de 90 días |
| `crear_cliente_integracion(text, text[], timestamptz)`, `rotar_cliente_integracion(uuid)`, `cambiar_activo_cliente_integracion(uuid, boolean)` | public | volatile, definer | authenticated (solo A) | Clientes de integración auditados |
| `crear_borrador_perfil(text, uuid, uuid, uuid, uuid, jsonb, text)` | antifraude | volatile, definer | authenticated (solo A) | Borrador copiado del perfil vigente |
| `publicar_configuracion(text, jsonb, text)` | public | volatile, definer | authenticated (solo A) | Versión siguiente de una clave de configuración |
| `corpus_cnt_huella(text, text)` | public | immutable, invoker, sql | nadie (uso interno) | SHA-256 hex de descripción+cita del corpus CNT; la usan los CHECK y `publicar_corpus_cnt()` |
| `corpus_cnt_guardia()` | public | trigger, definer | trigger | Inmutabilidad de clave/`creado_en`, no borrado y reaplicación inocua del corpus CNT (`ENABLE ALWAYS`) |
| `corpus_cnt_auditar()` | public | trigger, definer | trigger | Audita cada INSERT/UPDATE efectivo del corpus CNT con publicación, clave y columnas cambiadas |
| `publicar_corpus_cnt(jsonb)` | public | volatile, definer | authenticated (solo A) | Única vía humana del corpus CNT: lote atómico con advisory lock, validación en dos fases y esperado optimista |
| `publicar_fuente_normativa(jsonb)` | public | volatile, definer | authenticated (solo A) | Única vía humana de la allowlist normativa: alta (`activa=false`, `verificada=false`) y actualización optimista con `esperado`/`nuevo`, atómicas y auditadas; `simulada` solo se fija al crear |
| `fuentes_normativas_habilitadas(text, date, boolean)` | public | stable, definer, sql | qtpillo_worker | Fuentes consultables: `activa AND verificada`, jurisdicción y vigencia compatibles, simuladas fuera salvo petición explícita; `order by id` |
| `registrar_clave_firma(text, text, uuid)` | public | volatile, definer | authenticated (solo A) | Clave pública Ed25519 con huella |
| `reservar_analisis_simulacion(uuid)` | public | volatile, definer | authenticated (solo A) | Reserva una corrida pendiente para el simulador |
| `analisis_consumidor_guardia()` | public | trigger | trigger | `consumidor` solo pasa de `worker` a `simulador`, y la reservada es simulada |
| `tomar_analisis_simulado(text)` | public | volatile, definer | Sim | Reclama con `SKIP LOCKED` una corrida reservada |
| `latir_analisis_simulado(uuid)`, `completar_analisis_simulado(uuid)`, `reintentar_analisis_simulado(uuid, text, text, boolean)`, `marcar_analisis_incompleto_simulado(uuid, text, text)` | public | volatile, definer | Sim | Envoltorios que exigen `consumidor = 'simulador'` y delegan en la función base |
| `app_analisis_simulado(uuid)`, `app_reporte_en_simulacion(uuid)` | public | stable, definer, sql | Sim | Predicados de las políticas del simulador |
| `simulador_escritura_guardia()` | public | trigger, invoker | trigger | `42501` al simulador fuera de sus corridas reservadas |
| `perfil_por_id(uuid)` | antifraude | stable, definer, sql | authenticated (V y A), W, Sim | Perfil fijado en la corrida, vigente o retirado, con los modelos proyectados como se publicó |
| `solicitar_sello_expediente(uuid, text, bytea, jsonb)` | public | volatile, definer | I | Sello OpenTimestamps pendiente del expediente (DA-23) |
| `registrar_decision_canal(uuid, jsonb, via_decision, uuid)` | public | volatile, definer | nadie (lo llaman las puertas como owner) | Cuerpo común de la decisión humana por canal: valida identidad, rol, solicitud, canal, reporte y score, inserta con la via y el cliente del canal y, por mcp, devuelve sin escribir la decisión cuya solicitud normalizada coincide entera con la última del reporte (DA-50) |
| `registrar_decision_api(uuid, jsonb)` | public | volatile, definer | I | Puerta del canal api: la decisión de la persona identificada por los claims verificados que la API fija en la transacción; devuelve decisión, estado del reporte y evento `decision_registrada` (DA-22, DA-36) |
| `registrar_decision_mcp(uuid, jsonb, uuid)` | public | volatile, definer | I | Puerta del canal mcp: la decisión del validador humano que presenta un cliente de integración activo; las mismas columnas que la API más `repetida` (DA-42, DA-50) |
| `es_error_analisis_recurrente(uuid)` | public | stable, definer, sql | nadie (uso interno) | Si el error de análisis de un reporte llega después de una devolución; lo consultan `decisiones_referencias`, `decisiones_aplicar` y `registrar_decision_canal` (lote 98) |
| `decisiones_motivo_obligatorio()` | public | trigger, invoker | trigger | `23502` en una decisión sin motivo |
| `decisiones_append_only()` | public | trigger, invoker | trigger | Append-only con la única excepción de la retención del motivo |
| `distancia_edicion(text, text)` | public | immutable, invoker, strict | nadie (uso interno) | Distancia de edición (Levenshtein) por carácter; `placa_distancia` |
| `retroalimentaciones_inmutable()` | public | trigger, definer | trigger | Append-only de `retroalimentaciones` salvo la anonimización de la retención; fija `creado_en` |
| `retroalimentacion_purgar_reporte()` | public | trigger, definer | trigger | Al purgar un reporte anula placa corregida, comentario y contexto copiado y deja `retencion_datos_anonimizados` |
| `retroalimentacion_solicitud_valida(jsonb)` | public | immutable, invoker | nadie (uso interno) | Réplica en SQL de `retroalimentacion_solicitud.v1`, para que el contrato decida igual sin `pg_jsonschema` |
| `retroalimentacion_item(retroalimentaciones, uuid)` | public | stable, invoker, sql | nadie (uso interno) | Una fila como item de `retroalimentacion_expediente.v1`, con `es_propia` en lugar del id de la persona |
| `registrar_retroalimentacion(jsonb)` | public | volatile, definer | authenticated (solo V y A con cuenta) | Única escritura de `retroalimentaciones`, con las guardas de §7.2 y auditoría `retroalimentacion.registrada` |
| `retroalimentaciones_reporte(uuid)` | public | stable, definer | authenticated (solo V y A con cuenta) | `retroalimentacion_expediente.v1` de un reporte, sin ids de personas |
| `metricas_retroalimentacion(origen_dato, date, date, text)` | public | stable, definer | authenticated (solo V y A con cuenta) | `metricas_retroalimentacion.v1`: acierto por campo y fuente, cobertura, descartes y acuerdo |
| `casos_parecidos_firma(uuid)` | public | stable, invoker | nadie (uso interno) | Firma estructurada de la propuesta del sistema en un reporte |
| `casos_parecidos(uuid, origen_dato)` | public | stable, definer | authenticated (solo V y A con cuenta), W | `casos_parecidos.v1`: casos ya decididos con la misma firma, por niveles y con k >= 5 |
| `reportes_exclusion_entrenamiento()` | public | trigger, definer | trigger | La exclusión de las fotos solo pasa de false a true; fija la fecha |
| `preferencia_entrenamiento(uuid)` | public | stable, definer | authenticated (solo el autor, también anónimo) | `preferencia_entrenamiento.v1` |
| `excluir_reporte_entrenamiento(uuid)` | public | volatile, definer | authenticated (solo el autor, también anónimo) | Exclusión posterior, idempotente y auditada |
| `exportacion_guarda()` | public | stable, definer | nadie (uso interno) | 42501 `exportacion_no_autorizada` salvo para el rol de conexión `qtpillo_worker` |
| `caso_entrenamiento_nivel(uuid)`, `caso_entrenamiento_materia(uuid, nivel_entrenamiento)` | public | stable, invoker | nadie (uso interno) | Nivel y materia de un caso |
| `entrenamiento_retiro()` | public | trigger, definer | trigger | Retiro total al purgar y de fotos al excluir |
| `abrir_exportacion_entrenamiento(text, text, text, text)`, `registrar_casos_exportados(uuid, jsonb)`, `confirmar_retiros_entrenamiento(uuid, jsonb)`, `cerrar_exportacion_entrenamiento(uuid, text, jsonb)` | public | volatile, definer | W | Corrida del exportador (§7.2) |
| `casos_entrenamiento_pendientes(integer)`, `retiros_entrenamiento_pendientes()` | public | stable, definer | W | Casos por exportar y retiros por hacer (§7.2) |
| `neurocnt_casos_referencia_vigente()` | public | stable, definer | W | Valor vigente de `neurocnt_casos_referencia` |
| `metricas_concordancia_evaluador(origen_dato, date, date, text)` | public | stable, definer | authenticated (solo V y A con cuenta) | `metricas_concordancia_evaluador.v1` por `prompt_version` |

La huella del catálogo cuenta 274 funciones (243 en `public`, 31 en `antifraude`) y 116 triggers (96 en `public`, 20 en `antifraude`) en los dos esquemas, incluidos los de NeuroCNT y los del gobierno del corpus CNT (lotes 75 y 76), los del dataset reutilizable (lote 78), el canal común de las decisiones (`20260922132238_86_decisiones_mcp`), las fuentes normativas (lotes 82 y 83), la preparación del benchmark de splicing (lote 88) la toma de NeuroCNT por ejecución (`tomar_neurocnt_de`, lote 92), las quince puertas del broker OAuth del MCP (lote 95), el expediente al crear, la inmutabilidad y la anonimización de los metadatos de captura (lote 96), el hecho del bucle del error de análisis (`es_error_analisis_recurrente`, lote 98) las diez funciones de métricas, cifras públicas y medición de uso (lote 99), las del mapa territorial (lote 111), la reconciliación de señales y score (lote 113) las cuatro de evaluación continua e impacto (lote 114), las siete de la retroalimentación del equipo (lote 140), sus métricas (lote 141) las dos de casos parecidos (lote 142), las tres de la exclusión de las fotos (lote 143), las diez de la exportación del dataset (lote 144) y las dos de NeuroCNT con casos de referencia (lote 145), descritos en [neurocnt.md](neurocnt.md) y §5.9. Es la cifra que exige `01_estructura.sql` sobre los 136 archivos de migración, con 226 políticas en los dos esquemas; en `qtpillo-development` se comprueba con `infra/pg-harness/huella_catalogo.sql` después de aplicar cada lote. Todas las funciones tienen `set search_path = ''`. Los triggers son `SECURITY DEFINER` salvo los dos genéricos (`set_actualizado_en`, `abortar_mutacion`) y `reportes_clasificacion_worker_guardia`, `reportes_metadatos_inmutables`, `simulador_escritura_guardia`, `decisiones_motivo_obligatorio`, `decisiones_append_only` y `antifraude.perfil_retirado_inmutable`, que son invoker porque comparan `current_user`, que dentro de SECURITY DEFINER sería siempre el owner.

### 7.2 Fichas de las funciones contractuales

#### `crear_reporte`

```sql
public.crear_reporte(
  p_reporte_id              uuid,                                  -- generado por el cliente
  p_ubicacion               jsonb,                                 -- {"lat": …, "lon": …}
  p_precision_gps_m         numeric               default null,
  p_capturado_en            timestamptz           default null,
  p_tap                     jsonb                 default null,    -- {"x": 0..1, "y": 0..1}
  p_tipo_vehiculo           public.tipo_vehiculo  default null,
  p_descripcion             text                  default null,
  p_aviso_legal_id          uuid                  default null,
  p_consentimiento_hash     text                  default null,
  p_cliente_version         text                  default null,
  p_evidencias              jsonb                 default '[]',    -- [{ruta_storage, mime, tamano_bytes, sha256_servidor, hash_cliente?, orden?, ancho_px?, alto_px?}]
  p_origen_captura          public.origen_captura default 'desconocido',
  p_fingerprint_dispositivo text                  default null,
  p_reporte_externo_id      text                  default null,
  p_metadatos_captura       jsonb                 default null,    -- metadatos_captura.v1
  p_excluir_fotos_entrenamiento boolean          default false)   -- excluir las fotos del entrenamiento
returns table (reporte_id uuid, estado public.estado_reporte, recibido_en timestamptz,
               numero_expediente text)
language plpgsql security definer
```

Quién: `authenticated` (la API la invoca con el JWT del usuario reenviado). Es **SECURITY DEFINER** porque es la única puerta de ingesta de una sesión de Auth: `authenticated` y `anon` no tienen INSERT (ni de tabla ni por columna) sobre `reportes`, `evidencias` ni `analisis`, y esas tablas no tienen política de INSERT para sesiones, así que un INSERT directo por PostgREST falla con `42501` y un GRANT futuro seguiría denegado por la RLS. La función conserva lo que esas políticas garantizaban: el autor es siempre `auth.uid()` (`trg_reportes_antes_insert`, con sesión obligatoria), las evidencias son originales del reporte que la misma llamada crea y cuelgan de `<uid>/<id>/`, y la corrida v1 nace con los valores por defecto. Sin esa puerta única, un INSERT directo dejaría un expediente numerado sin evidencias, sin corrida y visible como `recibido` en la verificación pública.

Qué hace, en una sola transacción: (1) exige sesión (`sesion_requerida`); (2) valida cada evidencia antes de insertar nada, con los límites de los CHECK de `evidencias`: entre 1 y 3, cada una un objeto con ruta bajo `<auth.uid()>/<p_reporte_id>/` y nombre de original (`ruta_storage_invalida`), `orden` 1..3 sin repetir, ruta sin repetir, mime admitido, `tamano_bytes` 1..1 572 864, dimensiones ≤ 4096, `sha256_servidor` y `hash_cliente` hexadecimales (`evidencias_invalidas`, `P0001`); (3) valida la captura con SQLSTATE `22023`: `lat` ∈ [−90, 90] y `lon` ∈ [−180, 180], finitas (`ubicacion_invalida`: PostGIS ajustaría en silencio una coordenada fuera de rango), `precision_gps_m` ∈ [0, 999 999,9], finita, el límite de `ingesta_reporte.v1` (`precision_gps_invalida`), `capturado_en` no imposible: anterior a 2000-01-01 o más de un año en el futuro (`capturado_en_invalido`; la hora del dispositivo es informativa y su desfase no se rechaza: una foto de galería puede tener semanas), tap en [0, 1] (`tap_invalido`) y los formatos de `descripcion`, `cliente_version`, `fingerprint_dispositivo` y `reporte_externo_id` (`descripcion_invalida`, `cliente_version_invalida`, `fingerprint_invalido`, `reporte_externo_invalido`); (4) comprueba la coherencia de `p_metadatos_captura` con el origen: vía `galeria` si y solo si `p_origen_captura = 'galeria'` (`metadatos_incoherentes`); (5) rechaza con `23505` (`reporte_ya_recibido`) un `p_reporte_id` o una ruta ya registrados; (6) exige que cada original esté en `storage.objects` (bucket `evidencias-originales`, mismo nombre, vigente según `storage_objeto_vigente()` —sin `archived_at` ni `is_delete_marker`—, dueño la sesión o ninguno —subida de un proceso con `service_role`—) con `metadata.size` igual al `tamano_bytes` declarado (`evidencia_no_subida`, `P0001`; tamaño distinto, `evidencias_invalidas`); (7) inserta el reporte con sus metadatos, cuyos triggers BEFORE fijan hora, autor, consentimiento, geofence y número de expediente y cuyos CHECK validan el contrato y la correspondencia vía/origen; (8) inserta cada original; (9) inserta `analisis` versión 1; (10) devuelve el reporte con su `numero_expediente`. Todo lo que puede rechazarse se comprueba antes del INSERT de `reportes`, cuyo trigger toma número de la secuencia: un rechazo no gasta número. El CHECK de `metadatos_captura.v1` (`pg_jsonschema`) sigue evaluándose en el INSERT. Solo inserta: **no escribe en la cadena de custodia**. Los tres hechos del acto de ingesta los emiten triggers AFTER INSERT —`trg_reportes_emitir_creado` (`reporte_creado` y `expediente_asignado`), `trg_evidencias_custodia` (`evidencia_recibida`) y `trg_encolar_analisis`, que además estampa el perfil vigente (`analisis_encolado`)—. Si `crear_reporte()` emitiera los eventos, la cadena dependería de que cada camino de ingesta los emita; con los triggers, la cadena la escribe la base y ningún camino de ingesta puede saltársela. Si cualquier paso falla, no queda nada: el objeto ya subido a Storage lo recoge la purga horaria de huérfanos cuando cumple 24 h (§10).

Una sola firma (lote 143): sobre el cuerpo endurecido del lote 124 (validaciones con 22023, duplicado con 23505 antes de tomar número y original en Storage con su dueño y tamaño, `evidencia_no_subida`), la de 15 parámetros se eliminó al añadir `p_excluir_fotos_entrenamiento`, porque dos sobrecargas dejarían ambigua la llamada por nombre; EXECUTE sigue siendo solo de `authenticated`. Con `true` el reporte nace con `entrenamiento_fotos_excluidas` y la vía `captura`; ausente equivale a `false`. La ingesta de un clip, `crear_reporte_clip()` (lotes 121 y 143; SECURITY DEFINER, EXECUTE de `authenticated` y `qtpillo_api`), valida el clip y sus 1–3 fotogramas, delega el reporte, las evidencias y la corrida en `crear_reporte()` y lleva el mismo `p_excluir_fotos_entrenamiento boolean default false` al final de su única firma de 17 parámetros, que pasa tal cual: un clip con `true` nace con las fotos excluidas por la vía `captura`.

Por qué el id lo genera el cliente: una sola llamada (sin viaje previo para reservar un id); la restricción de formato de `ruta_storage` se vuelve cierta (el segundo segmento **es** el reporte y el servidor lo comprueba); la cola offline de la PWA puede encolar el reporte completo con nombre.

#### `tomar_analisis`

```sql
public.tomar_analisis(p_worker_id text)
returns table (analisis_id uuid, reporte_id uuid, version smallint, intento smallint, perfil_ejecucion_id uuid)
```

Quién: W. Toma la corrida `pendiente` con `consumidor = 'worker'` más prioritaria y más antigua con `disponible_en <= now()` (una corrida reservada para el simulador no se entrega, §8.1), con `for update skip locked limit 1`; si nació sin perfil, le asigna el vigente ahora o falla con `sin_perfil_vigente` (la corrida queda pendiente); pone `en_proceso` y `worker_id`. El trigger de transición fija `tomado_en`, `latido_en`, `iniciado_en` e incrementa `intento` (el valor devuelto ya es el incrementado) y arrastra el reporte a `en_analisis`. Devuelve 0 filas si la cola está vacía, sin error. Exige `p_worker_id` no vacío (`worker_id_requerido`).

#### Posesión de la corrida

Una corrida `en_proceso` pertenece al worker que la tomó en ese intento: `worker_id` e `intento` de la fila, que fija `tomar_analisis()` y devuelve en `intento`. Las funciones que actúan sobre una corrida tomada reciben `p_worker_id text default null` y `p_intento integer default null`; con alguno de los dos, la fila (bloqueada con `for update`) debe seguir `en_proceso` con ese `worker_id` y ese `intento`, o la función falla con `P0001 analisis_posesion_perdida` sin cambiar nada (`latir_analisis` devuelve `false`). Con los dos en null se comportan sin comprobación de dueño, como las llama un worker que no los pasa. Así un worker que perdió el lease (un job recuperó la corrida, otro worker la tomó) no cierra el intento de otro. La guarda común es `analisis_exigir_posesion()`, sin EXECUTE para ningún rol.

#### `latir_analisis`

```sql
public.latir_analisis(p_analisis_id uuid, p_worker_id text default null, p_intento integer default null)
returns boolean
```

Quién: W, periódicamente mientras procesa. `latido_en = now()` solo si la corrida está `en_proceso` y, cuando se pasan, con ese `worker_id` e `intento`. Devuelve `true` si latió y `false` si no, sin error: con `false` el worker sabe que la corrida ya no es suya y deja de procesarla.

#### `reintentar_analisis`

```sql
public.reintentar_analisis(p_analisis_id uuid, p_error_codigo text, p_error text,
                           p_incompleto boolean default false,
                           p_worker_id text default null, p_intento integer default null) returns void
```

Quién: W (y `recuperar_analisis_colgados()` por dentro, sin identidad). `p_error_codigo` debe ser snake_case `^[a-z][a-z0-9_]{2,60}$` (`error_codigo_invalido`); con identidad, la posesión (`analisis_posesion_perdida`); la corrida debe estar `en_proceso` (`analisis_no_en_proceso`). Cierra el intento como `fallido` (o `incompleto` si `p_incompleto`), con `error_codigo` y `error_ultimo` (≤ 2000). Si `intento < max_intentos`, vuelve a `pendiente` con `disponible_en = now() + 60 · 2^intento` segundos: con `max_intentos = 3`, la espera es de 120 s tras el primer intento fallido y de 240 s tras el segundo; tras el tercero no hay reintento y el reporte pasa a `error_analisis`. La corrida agotada se queda en la tabla con su `error_codigo` como cola de mensajes muertos para el backoffice; reprocesarla es insertar `decisiones(accion = 'devolver')`.

Con `p_error_codigo = 'neurocnt_ejecucion_no_tomada'` (la corrida no pudo tomar su subtrabajo NeuroCNT) y un subtrabajo vivo de la corrida (`pendiente`, `en_proceso` o `fallida_reintentable`), la corrida espera a que venza el lease: `disponible_en = máx(latido_en del subtrabajo en_proceso + 10 min, now()) + 30 s`. El primero de una racha no consume el intento: tras registrar el fallo vuelve a `pendiente` con `intento − 1` y la cadena lo registra como `analisis_reintentado` con `resultado: pospuesto`. Uno seguido del mismo código (el `error_codigo` del intento anterior) sí consume el intento, con la misma espera, así que una posesión que nunca vence agota la corrida como cualquier fallo. Sin subtrabajo vivo, el código sigue el backoff normal.

#### `marcar_analisis_incompleto`

```sql
public.marcar_analisis_incompleto(p_analisis_id uuid, p_error_codigo text, p_error text,
                                  p_worker_id text default null, p_intento integer default null) returns void
```

Quién: W. Equivale a `reintentar_analisis(…, true, p_worker_id, p_intento)`. Existe con nombre propio para que en el código del worker se lea la intención: la corrida terminó, pero una señal **bloqueante** no pudo calcularse (modelo caído, recurso inaccesible) y no se emite score.

#### `liberar_analisis`

```sql
public.liberar_analisis(p_analisis_id uuid, p_worker_id text, p_intento integer) returns boolean
```

Quién: W, en el apagado ordenado (SIGTERM). Si la corrida está `en_proceso` con ese `worker_id` en ese `intento`, la devuelve a `pendiente` disponible de inmediato y **sin consumir el intento** (`intento − 1`; al volver a tomarla cuenta el mismo número) y devuelve `true`; si ya no es suya, `false`. Exige los dos argumentos (`22023 worker_id_requerido`). Es la única vía de la transición `en_proceso` → `pendiente` (§6.3); la cadena la registra como `analisis_reintentado` con `resultado: liberado`.

#### `cancelar_analisis`

```sql
public.cancelar_analisis(p_analisis_id uuid) returns void
```

Quién: W. Pone `cancelado`; el trigger decide desde qué estados se puede (todos menos `completado` y `cancelado`). Una corrida cancelada ya no es `pendiente`: ningún worker la volverá a tomar.

#### `recuperar_analisis_colgados`

```sql
public.recuperar_analisis_colgados(p_max_silencio interval default '10 minutes') returns integer
```

Quién: solo `pg_cron` como `postgres`, cada 5 minutos. Selecciona con `FOR UPDATE SKIP LOCKED` las corridas `en_proceso` cuyo último signo de vida (`latido_en`, o `tomado_en`, o `iniciado_en`) es anterior a `now() − p_max_silencio`: una corrida que su worker está latiendo o cerrando en ese instante se salta, y el silencio se reevalúa sobre la versión bloqueada de la fila. Para cada una llama a `reintentar_analisis(id, 'worker_sin_latido', …)`, que aplica el backoff normal o deja el reporte en `error_analisis`. Una corrida que no se deja recuperar no bloquea a las demás (`raise warning`). Devuelve cuántas recuperó.

#### `recuperar_neurocnt_colgados`

```sql
public.recuperar_neurocnt_colgados() returns integer
```

Quién: solo `pg_cron` como `postgres`, cada 5 minutos (job `neurocnt_recuperar_colgados`). Selecciona con `FOR UPDATE SKIP LOCKED` las ejecuciones NeuroCNT `en_proceso` con `latido_en` anterior a 10 minutos (el lease de `neurocnt_exigir_posesion`) y las `pendiente` o `fallida_reintentable` cuyo análisis ya no puede retomarlas: el análisis no está `pendiente` ni `en_proceso`, o está reservado para el simulador, que no ejecuta NeuroCNT. Bloquea el análisis con `FOR SHARE SKIP LOCKED` y salta el que está ocupado hasta la pasada siguiente. Una ejecución con el lease vencido cierra sus llamadas abiertas con `neurocnt_cerrar_llamadas_abiertas()` (como la toma, [neurocnt.md](neurocnt.md)) y pasa a `fallida_reintentable` con `error_codigo = 'neurocnt_lease_expirado'` si le quedan intentos y su análisis puede retomarla, o a `fallida_definitiva` con el mismo código si no; las otras pasan a `fallida_definitiva` con `neurocnt_analisis_cerrado`. El cierre de las llamadas se valida dentro del bloque de cada ejecución: una que no se deja cerrar queda como estaba, con un `raise warning`, y no detiene a las demás. Cada cambio de estado lo registra `neurocnt_emitir_custodia` (`neurocnt_estado`). Devuelve cuántas cerró.

#### `antifraude.perfil_vigente`

```sql
antifraude.perfil_vigente()
returns table (perfil_id uuid, clave text, calibrado boolean, pipeline jsonb, pesos jsonb, umbrales jsonb, bandas jsonb, regla_agregacion jsonb, modelos jsonb)
language sql stable security definer
```

Quién: solo W tiene EXECUTE (y el owner). El backoffice no la usa: lee `perfiles_ejecucion`, `perfil_modelos` y `configuraciones` por sus tablas y el perfil de una corrida con `perfil_por_id()`; cualquier otra sesión recibe `42501` por privilegio. Devuelve el perfil `vigente` cuya `vigencia @> now()`, con los cuatro JSON de `configuraciones` (`pipeline`, `pesos_senales`, `umbrales_senales` con `familia` y `politica` efectiva por señal, `umbrales_score`), la regla de agregación y `modelos`. Una corrida nunca mezcla versiones porque las recibe juntas y por id.

`modelos` sale de `antifraude.proyeccion_modelos_perfil(perfil_id)`, compartida por `perfil_vigente()` y `perfil_por_id()`: cada elemento declara `etapa`, `modelo_id`, `clave`, `version`, `productor_id`, `senales_esperadas` (array explícito), `insumos` (solo `original`, `metadatos`, `vecinos`, `resultados_previos`, `near_duplicates`, `contexto`) y, si el productor tiene presupuesto, `timeout_ms` como clave del objeto. Las reglas dependen de la versión del pipeline del perfil, de modo que un perfil retirado se sigue leyendo como se publicó y cada señal de inferencia tiene un único productor, la condición con la que el loader de PixelGuard acepta el perfil:

| modelo | productor y señales | insumos | presupuesto |
|---|---|---|---|
| `hash-phash-imagehash` | `duplicados_hashes` con `sha256_dup` y `phash_dup` desde el pipeline v4; antes, su clave y solo `phash_dup` | `original`, `vecinos` | 1000 ms desde v4 |
| `embedding-dinov2-base-f9e44c8` | `dinov2_near_duplicates` con `embedding_near_dup` en `duplicados`; `dinov2_embeddings` sin señales en `embeddings` | `near_duplicates` / `original` | — (lo fija `pipeline.embeddings`) |
| `embedding-dinov2-base` | su clave; `embedding_near_dup` solo en `duplicados` | `original`, `vecinos` / `original` | — |
| `motor-reglas-pico-placa` | su clave con `gps_en_ciudad` y `exif_gps_desvio` si el perfil tiene `contexto-geotemporal-reporte`; si no, además `hora_vs_sol`, `clima_coherente` y `osm_coherente` | `metadatos`, `resultados_previos` | — |
| `contexto-geotemporal-reporte` | `contexto_geotemporal_reporte` con `hora_vs_sol`, `clima_coherente`, `osm_coherente` | `contexto` | — |
| `recaptura-qtpillo-fft-v1` / `recaptura-fft-gb` | `recaptura_pantalla_shadow` / su clave, con `moire_fft` | `original` | 1500 ms / — |
| `innti-dev` / `detector-ia-siglip-dinov2` | `ia_generada_remota_shadow` / su clave, con `ia_generada_prob` | `original` | 30000 ms / — |
| `splicing-catnet` | `catnet_splicing_shadow` desde el pipeline v9; antes, su clave; `splicing_prob` | `original` | 450000 ms desde v9 |
| `splicing-trufor` | `splicing_trufor_shadow` desde el pipeline v9; antes, su clave; `trufor_prob` | `original` | — |
| `deteccion-objetos` | su clave con `calidad_imagen` | `original` | — |
| VLM, OCR, redacción | su clave, sin señales | `original` | — |

#### Lectura reproducible y operaciones del worker

`antifraude.perfil_por_id(p_perfil_id uuid)` devuelve el mismo conjunto de columnas que `perfil_vigente()`, pero busca el perfil fijado en `analisis.perfil_ejecucion_id`, vigente o retirado. EXECUTE para `authenticated`, `qtpillo_worker` y `qtpillo_simulador`; la guarda está en la consulta, porque la función es SECURITY DEFINER: rol efectivo de la conexión (`qtpillo_worker`, `qtpillo_simulador`) o `app_es_validador()` (V y A). Una cuenta ciudadana, con correo o anónima, recibe cero filas. Publicar otro perfil nunca cambia una corrida encolada. Los perfiles v1 y v2 tienen un pipeline sin bloque `captura` y umbrales con señales de captura: el loader actual de PixelGuard no los acepta, y como la configuración publicada es inmutable, una corrida fijada a ellos solo se reproduce con un loader que los trate como anteriores a esas señales.

`public.completar_analisis(p_analisis_id uuid, p_worker_id text default null, p_intento integer default null)` es la única transición directa de cierre para el worker: exige `en_proceso` (y la posesión si se pasa identidad, `analisis_posesion_perdida`) y el trigger exige score; en la misma sentencia deja `error_codigo` y `error_ultimo` en null, y el historial del fallo queda en los eventos `analisis_fallido` y `analisis_reintentado` de la custodia. `public.marcar_reporte_duplicado(p_reporte_id uuid, p_original_id uuid)` es la operación controlada de duplicado; no concede UPDATE general sobre el expediente. El worker solo actualiza `reportes.clasificacion_vigente_id` y `analisis.pipeline_version/origen_dato` mediante grants por columna, y declara el origen con `declarar_origen_analisis()`.

Los perfiles publicados y retirados conservan su definición y asociaciones `perfil_modelos`. Una versión nueva requiere otro perfil. Las referencias compuestas vinculan decisiones, scores, clasificaciones, vehículos y evidencias derivadas al reporte correspondiente; no basta con que el UUID exista.

#### `antifraude.publicar_perfil`

```sql
antifraude.publicar_perfil(p_borrador_id uuid) returns uuid
language plpgsql volatile security definer
```

Quién: `authenticated` con `app_es_administrador()`; cualquier otro llamante recibe `42501` `publicar_perfil_no_autorizado`. Bloquea con `for update`, en orden de id, el borrador y el perfil vigente; exige que el perfil exista (`perfil_inexistente`, `P0002`) y esté en `borrador` (`perfil_no_borrador`); retira el vigente y pone vigente el borrador. Valida con los mecanismos de la tabla: `trg_perfiles_ejecucion_coherente` (transición, coherencia de configuraciones, `aprobado_por = auth.uid()`, `aprobacion_origen = 'backoffice'`), `trg_zz_perfil_retirado_inmutable`, la exclusión `perfiles_un_vigente` y `trg_perfiles_ejecucion_modelos` (`perfil_sin_modelos`), que es diferido y la función evalúa en el momento con `set constraints … immediate` antes de devolverlo a diferido. Todo ocurre en la transacción de la llamada: si falla, el perfil vigente anterior sigue vigente. Las vigencias del retirado y del publicado quedan contiguas. Deja `perfil.publicado` en `auditoria_log` y devuelve `p_borrador_id`.

#### `antifraude.buscar_near_duplicates`

```sql
antifraude.buscar_near_duplicates(p_evidencia_id uuid, p_umbral real default 0.92, p_limite integer default 5)
returns table (evidencia_id uuid, reporte_id uuid, similitud real)
```

Quién: W. Evidencias de **otros** reportes con similitud coseno `1 − (embedding <=> origen) >= p_umbral`, ordenadas por distancia, hasta `p_limite`. Excluye el propio reporte: dos fotos del mismo expediente no son un duplicado. Requiere que la evidencia origen ya tenga su vector en `evidencia_embeddings`.

#### `registrar_acceso_evidencia`

```sql
public.registrar_acceso_evidencia(p_evidencia_id uuid, p_motivo text default null)
returns table (bucket text, ruta_storage text, ttl_segundos integer)
```

Quién: `authenticated`, W e I. Autoriza según el tipo de la evidencia y quién llama (DA-04, DA-06, DA-34); los rechazos usan SQLSTATE `P0001`:

| tipo | llamante | actor en la cadena | resultado |
|---|---|---|---|
| `original` | `qtpillo_worker` | `ia` | TTL 60 s, sin motivo |
| `original` | A con `p_motivo` ∈ {`peritaje_judicial`, `auditoria_custodia`, `investigacion_fraude`} | `administrador` | TTL 60 s; `motivo_codigo` en la cadena y en `auditoria_log.detalle` |
| `original` | A sin motivo codificado | — | `motivo_no_codificado` |
| `original` | cualquier otro: autor, V, I, Sim | — | `acceso_denegado` |
| `redactada`, `miniatura` | autor del reporte | `ciudadano` | TTL 300 s |
| cualquier derivada, incluido `mapa_forense` | V o A | `validador` o `administrador` | TTL 300 s |
| cualquier derivada | `qtpillo_worker` | `ia` | TTL 300 s |
| cualquier derivada | `qtpillo_api` | `integracion`, sin `actor_id` | TTL 300 s |
| `mapa_forense` pedido por su autor, o cualquier derivada pedida por otro llamante | — | — | `acceso_denegado` |

En las derivadas `p_motivo` se ignora y el payload no lleva `motivo_codigo`. Los roles de servicio se reconocen por el **rol efectivo de la conexión** (`coalesce(nullif(current_setting('role', true), 'none'), session_user)`), no por `current_user`, que dentro de SECURITY DEFINER es el owner. El mapa forense no llega al autor por ninguna de sus tres barreras: esta función, la fila (`evidencias_select_propio`) y la política de Storage (`derivadas_select_autor`). Emite `evidencia_accedida` (`evidencia_id`, `tipo` y, en su caso, `motivo_codigo`; el motivo en texto no entra a la cadena porque `motivo` es clave prohibida), escribe `auditoria_log` (`evidencia.url_firmada`) y devuelve bucket, ruta y TTL. Un actor identificado (`actor_id` no nulo: autor, validador, administrador) que repite el acceso a la misma evidencia con el mismo motivo en menos de 60 s —el TTL más corto— recibe el mismo bucket, ruta y TTL sin emitir otro evento ni otra fila: la cadena inmutable no crece con cada recarga del visor, y ninguna URL se sirve más allá de dos ventanas sin registro. Las llamadas simultáneas del mismo actor se serializan con un candado consultivo de transacción. Un actor sin identidad —el worker como `ia`, `qtpillo_api` como `integracion`, que no lleva cliente en la llamada— registra cada acceso: sus llamadas no se pueden atribuir a una misma persona o cliente. El evento **existe antes que el binario**: la API firma la URL del original con `service_role` después de la llamada, y el backoffice descarga la derivada con su JWT después de registrarla.

#### `verificar_expediente`

```sql
public.verificar_expediente(p_numero_expediente text) returns jsonb
language plpgsql volatile security definer
```

Quién: P, `authenticated` e I (la herramienta MCP `verificar_integridad`). Es VOLATILE porque registra cada consulta: la que encuentra el expediente deja una fila `verify.publico` (actor `anonimo`, resultado `ok`) en `auditoria_log`; la que no lo encuentra suma 1 al contador del minuto en `auditoria_rechazos_agregados` (`verify.publico`, `denegado`, §5.8), sin fila por llamada. Devuelve `null` si el expediente no existe (no distingue «no existe» de «sin permiso»: el endpoint no puede ser un oráculo de enumeración). Salida:

```json
{
  "numero_expediente": "QTP-2026-000001",
  "estado": "aprobado",
  "ciudad": "Medellín",
  "recibido_en": "2026-09-08T14:32Z",            // al minuto
  "decision_final_en": "2026-09-09",             // fecha en America/Bogota
  "codigo_infraccion": "C.02",                   // solo si aprobado
  "articulo_cnt": "Ley 769/2002 art. 131 …",     // solo si aprobado
  "evidencias": [{"id","tipo","orden","sha256","tamano_bytes","hash_cliente_coincide","purgada"}],
  "cadena": {"integra": true, "eventos": 12, "hash_genesis": "000…0", "hash_cabeza": "…",
             "primer_evento_en": "…", "ultimo_evento_en": "…",
             "eventos_detalle": [{"secuencia","accion","actor_tipo","ocurrido_en","hash"}]},
  "sellos": [{"proveedor","estado","hash_sellado","confirmado_en"}],
  "firma": {"clave_firma_id","huella","eventos_firmados"},
  "verificado_en": "2026-09-10T10:00:00Z"
}
```

Prohibido en la salida: `actor_id`, ubicación, placa, descripción, motivos, alias y el **payload** de los eventos. Un expediente purgado sigue verificándose: los sha256 permanecen y `cadena.integra` sigue siendo true. `recibido_en` y las horas de la cadena van en UTC al minuto con sufijo `Z`; `decision_final_en` es la fecha en `America/Bogota`, de modo que una decisión registrada de noche en Colombia no aparece con el día siguiente.

#### `verificar_cadena`

```sql
public.verificar_cadena(p_reporte_id uuid)
returns table (integra boolean, eventos integer, primera_ruptura integer, hash_cabeza text)
```

Quién: `authenticated`, W, I. `anon` no la ejecuta: la verificación pública es `verificar_expediente()`. Recorre los eventos del reporte por `secuencia` y comprueba (a) secuencia consecutiva desde 1, (b) `hash_anterior` = hash del evento previo (génesis para el primero), (c) y (d) el hash recomputado con el canon de §7.3 coincide con el almacenado. `primera_ruptura` es la secuencia del primer fallo. Debe seguir devolviendo `integra = true` **después** de la purga por retención.

#### `firmar_evento`

```sql
public.firmar_evento(p_id bigint, p_clave_firma_id uuid, p_firma bytea) returns void
```

Quién: I (la API firma con `qtpillo_api` después de registrar la decisión). El worker no la ejecuta: firmar es un acto de la API, que custodia la clave privada. Fija `firma` y `clave_firma_id` de un evento `decision_registrada`, el único que el modelo firma. Rechaza con `P0001`, en este orden y sin escribir nada: `evento_inexistente` (no hay evento con ese id), `firma_evento_no_firmable` (el evento no es `decision_registrada`), `firma_longitud_invalida` (la firma no mide 64 bytes, el tamaño de una firma Ed25519) y `clave_firma_no_vigente` (la clave no existe, no es `ed25519` o no está vigente en el instante de la firma: `vigente_desde <= now()` y `vigente_hasta` nula o posterior). Un evento ya firmado lo rechaza `custodia_inmutable` si llega otra firma u otra clave; repetir exactamente la misma firma con la misma clave no cambia nada. La firma es Ed25519 sobre el `hash` (los 64 hex tal como están almacenados), no sobre el canon: firmar no altera la cadena ni invalida los hashes posteriores. La base no verifica la firma criptográficamente: la verifica quien lee (el backoffice en el navegador, un verificador externo) con `claves_firma.clave_publica`. Es la única mutación que `custodia_inmutable` deja pasar.

#### `emitir_custodia`

```sql
public.emitir_custodia(p_reporte_id uuid, p_accion public.accion_custodia, p_actor_tipo public.actor_tipo,
                       p_actor_id uuid, p_objeto_tipo text, p_objeto_id uuid, p_payload jsonb default '{}')
returns bigint
```

Quién: W y todos los triggers emisores (SECURITY DEFINER, owner `postgres`: quien la invoca no necesita política INSERT sobre `custodia_eventos`). Inserta el evento; `custodia_encadenar` hace el resto. Devuelve el `id`.

#### `limites_captura`

```sql
public.limites_captura() returns jsonb
```

Quién: P y `authenticated`. Devuelve el `valor` vigente de `configuraciones('limites_captura')`: `{"max_bytes": 1572864, "max_px_lado": 2048, "max_fotos": 3, "mime": [...]}`. Es la única puerta pública a `configuraciones`; el resto de claves se consulta con `perfil_por_id(perfil_ejecucion_id)` al ejecutar una corrida.

#### `config_vigente`

```sql
public.config_vigente(p_clave text) returns public.configuraciones
```

Quién: W. Fila vigente para una clave. No se concede a `authenticated`: los pesos y umbrales son información sensible frente al fraude.

#### `autenticar_cliente_integracion`

```sql
public.autenticar_cliente_integracion(p_api_key text) returns table (id uuid, nombre text, scopes text[])
```

Quién: I (la API y el MCP, conectados como `qtpillo_api`). Calcula el SHA-256 de la key, busca un cliente activo y no expirado con ese hash, actualiza `ultimo_uso_en` solo si es null o tiene más de 5 minutos (una escritura por cliente cada 5 minutos como máximo, no una por llamada) y devuelve `id`, `nombre`, `scopes`. Clave inválida = 0 filas, nunca un error hablador. Jamás devuelve `api_key_hash`.

#### `ejecutar_retencion`

```sql
public.ejecutar_retencion(p_simular boolean default false) returns jsonb
```

Quién: solo `pg_cron` como `postgres`, a diario. Recorre `politicas_retencion` activas (§12) por lotes —como máximo 500 filas por política de borrado de binarios, de purga de expedientes y de anonimización de perfiles, y 20 000 por política de auditoría en cada corrida; la siguiente continúa— y devuelve `{clave: n, …, huerfanos_storage: n, simulado, ejecutado_en}`, con los huérfanos de `purgar_huerfanos_storage(1000)`. Con `p_simular = true` no llama a `pg_net` ni a Vault, lo que la hace testeable sin red. Ninguna acción toca `custodia_eventos`.

#### `reconciliar_retencion`

```sql
public.reconciliar_retencion() returns jsonb
```

Quién: solo `pg_cron`, cada 10 minutos. Para cada evidencia con `purga_request_id` y sin `purgado_en`, lee `net._http_response`: con status 200 (borrado) o 404 (ya no estaba) fija `purgado_en` y emite `retencion_evidencia_borrada` con `evidencia_id`, `sha256` (el hash sobrevive al archivo) y `status`. Otros status se dejan pendientes para el día siguiente. Devuelve `{reconciliadas, ejecutado_en}`.

#### `mis_reportes`

```sql
public.mis_reportes()
returns table (reporte_id uuid, numero_expediente text, estado public.estado_reporte,
               analisis_estado public.estado_analisis, analisis_version smallint,
               analisis_creado_en timestamptz, analisis_finalizado_en timestamptz,
               decision_accion public.accion_decision, decision_codigo_confirmado text,
               decision_creado_en timestamptz)
language sql stable security definer
```

Quién: `authenticated`. Devuelve los reportes con `autor_id = auth.uid()`, el estado de su corrida de mayor versión y la acción, el código confirmado y la fecha de su última decisión. Es la lista blanca de lo que ve el autor: sin score, clasificación propuesta, motivo, validador, modelo ni prompt. La RLS filtra filas y no columnas; por eso el autor no tiene políticas de lectura sobre `analisis`, `clasificaciones` ni `decisiones`, y su superficie es esta función, expuesta como `v_mis_reportes` (`security_invoker`) (DA-03).

#### `registrar_evaluacion_corrida`

```sql
public.registrar_evaluacion_corrida(p_corrida jsonb) returns uuid
language plpgsql volatile security definer
```

Quién: `qtpillo_worker` (vía `worker`, actor `ia`), `qtpillo_simulador` (vía `simulador`, actor `sistema`, solo con `origen_dato = 'simulado'`) y `authenticated` con `app_es_administrador()` (vía `backoffice`, `registrada_por = auth.uid()`). Nadie más, tampoco `service_role` (DA-10). Es la única vía de escritura de `evaluaciones_corridas` y `evaluacion_resultados`. Es una cadena: comprueba el rol antes de leer nada (`42501 evaluacion_no_autorizada`, la misma guarda de `_v1`), valida `splicing_shadow` y delega en `registrar_evaluacion_corrida_ca8` (IA generada), esta en `_ca7` (recaptura) y esta en `_v1`, que hace los pasos de abajo; ningún rol tiene EXECUTE sobre los tres pasos internos, que solo ejecuta su owner.

Qué hace, en este orden: (1) identifica al llamante por el rol efectivo de la conexión o por el helper (`42501 evaluacion_no_autorizada`; el simulador con otro origen, `42501 evaluacion_origen_no_permitido`); (2) calcula `payload_sha256` y, si la corrida ya existe, devuelve su id sin auditar de nuevo; (3) comprueba la estructura mínima del contrato, que el perfil exista y que categoría, código y etapa no se repitan (`22023 evaluacion_contrato_invalido`); (4) recalcula la coherencia con tolerancia 0,0005 (`22023 evaluacion_incoherente`); (5) inserta la corrida, con `dataset_version_id` resuelto por la clave del dataset, y sus resultados (§5.9); (6) deja `evaluacion.registrada` en `auditoria_log` con vía, origen y partición, sin el payload. El contrato completo lo valida además `evaluaciones_corridas_payload_esquema`.

| bloque | coherencia exigida |
|---|---|
| `fraude` | `precision = vp/(vp+fp)`, `recall = vp/(vp+fn)`, `f1 = 2vp/(2vp+fp+fn)` |
| `clasificacion`, `ocr` | `accuracy` y `exactitud` = `aciertos/muestras`, con `aciertos <= muestras` |
| `latencias` | `p50_ms <= p95_ms` |
| `integridad` | `tasa_integridad = integros/reportes`; `integros` y `rupturas` no superan `reportes` |
| `guardrails` | `tasa_deteccion = detectadas/muestras`, `tasa_desviacion = desviadas/muestras` |
| `cobertura` | `tasa_real = corridas_reales/(corridas_reales+corridas_simuladas)` |

Una tasa es null exactamente cuando su denominador es 0.

#### `retirar_evaluacion_corrida`

```sql
public.retirar_evaluacion_corrida(p_corrida_id uuid, p_motivo text) returns void
```

Quién: `authenticated` con `app_es_administrador()`. Errores, en este orden: `42501 retirar_evaluacion_corrida_no_autorizado`, `P0002 evaluacion_inexistente`, `22023 evaluacion_ya_retirada`, `22023 motivo_invalido` (1..200 caracteres). Fija `retirada_en`, `retirada_por` y `motivo_retiro`; la corrida y sus resultados permanecen. Audita `evaluacion.retirada`.

#### `evaluaciones_serie` y `evaluaciones_ultima`

```sql
public.evaluaciones_serie(p_origen public.origen_dato, p_particion text, p_familia text default null,
                          p_metrica text default null, p_dimension_tipo text default null)
public.evaluaciones_ultima(p_origen public.origen_dato, p_particion text)
returns table (corrida_id uuid, ejecutada_en timestamptz, origen_dato public.origen_dato, particion text,
               mvp boolean, estado_corrida text, perfil_ejecucion_id uuid, perfil_clave text,
               prompt_version text, dataset_version text, dataset_hash text, familia text, metrica text,
               dimension_tipo text, dimension_valor text, valor numeric, n integer)
language plpgsql stable security invoker
```

Quién: `authenticated`, W e I. Son SECURITY INVOKER: la RLS decide, y una cuenta ciudadana recibe cero filas. Origen y partición son obligatorios (`22023 origen_requerido`, `22023 particion_requerida`): ninguna lectura mezcla `real` con `simulado` (DA-12). Solo cuentan corridas no retiradas. `evaluaciones_serie` ordena por `ejecutada_en, familia, metrica, dimension_valor`; `evaluaciones_ultima` devuelve los resultados de la corrida más reciente de ese origen y partición. `perfil_clave` es null para quien no lee `perfiles_ejecucion` (`qtpillo_api`).

#### `mapa_calor_reportes`

```sql
public.mapa_calor_reportes(p_ciudad_id text, p_desde date, p_hasta date, p_tamano_celda_m integer default 500,
                           p_estados public.estado_reporte[] default null, p_codigos text[] default null)
returns jsonb
language plpgsql stable security definer
```

Quién: V y A (DA-14). Errores, en este orden: `42501 mapa_calor_no_autorizado`; `22023 rango_fechas_invalido` (fechas nulas, `p_hasta < p_desde` o más de 366 días); `22023 tamano_celda_no_permitido` (fuera de 250, 500, 1000 y 2000 m); `P0002 ciudad_inexistente`; `22023 ciudad_sin_limite` (ciudad sin polígono).

Universo: reportes de la ciudad con `recibido_en` en los días `[p_desde, p_hasta]` de `America/Bogota`, sin `purgado`, filtrados por estado y por el código de `clasificacion_vigente_id`. Celdas: `st_hexagongrid` en EPSG:3857 (metros) sobre la extensión de los reportes filtrados; cada reporte cuenta en una sola celda. Se publica la celda con `n >= k`, donde `k = greatest(5, k_minimo)` de la configuración `mapa_calor` vigente: el piso de 5 lo impone la base (DA-13). Salida:

```json
{
  "type": "FeatureCollection",
  "features": [{"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [[…]]},
                "properties": {"celda": "i:j", "n": 7}}],
  "meta": {"ciudad_id": "05001", "desde": "…", "hasta": "…", "tamano_celda_m": 500, "k_minimo": 5,
           "reportes_filtrados": 40, "reportes_en_celdas_publicadas": 31, "celdas_suprimidas": 3}
}
```

La geometría va en EPSG:4326 con 6 decimales. Nunca salen puntos, identificadores, placas ni autores. El cálculo de celdas depende de PostGIS: las guardas están verificadas en el arnés y el camino válido se verifica en Supabase.

#### `serie_reportes`

```sql
public.serie_reportes(p_desde date, p_hasta date, p_granularidad text default 'dia', p_ciudad_id text default null,
                      p_estados public.estado_reporte[] default null, p_codigos text[] default null)
returns table (periodo date, estado public.estado_reporte, codigo_infraccion text, n integer)
language plpgsql stable security definer
```

Quién: V y A. Errores: `42501 serie_no_autorizada`; `22023 rango_fechas_invalido`; `22023 granularidad_no_permitida` (distinta de `dia` y `semana`). `periodo` es el día o el inicio de la semana en `America/Bogota`; `codigo_infraccion` es el de la clasificación vigente, o null; excluye `purgado`. Es un agregado temporal sin ubicación y no aplica supresión por k (DA-13).

#### `territorios_geojson`, `mapa_territorial_reportes`, `detalle_territorial_reportes` y `resumen_territorial_reportes`

```sql
public.territorios_geojson(p_ciudad_id text, p_nivel smallint, p_padre_id text default null) returns jsonb
public.mapa_territorial_reportes(p_ciudad_id text, p_desde date, p_hasta date, p_nivel smallint,
                                 p_padre_id text default null, p_origenes text[] default array['real'],
                                 p_estados public.estado_reporte[] default null, p_codigos text[] default null,
                                 p_tipos_vehiculo public.tipo_vehiculo[] default null) returns jsonb
public.detalle_territorial_reportes(p_territorio_id text, p_desde date, p_hasta date,
                                    p_origenes text[] default array['real'],
                                    p_estados public.estado_reporte[] default null, p_codigos text[] default null,
                                    p_tipos_vehiculo public.tipo_vehiculo[] default null) returns jsonb
public.resumen_territorial_reportes(p_ciudad_id text, p_desde date, p_hasta date, p_nivel smallint,
                                    p_padre_id text default null, p_origenes text[] default array['real'],
                                    p_estados public.estado_reporte[] default null, p_codigos text[] default null,
                                    p_tipos_vehiculo public.tipo_vehiculo[] default null) returns jsonb
language plpgsql stable security definer
```

Quién: V y A (DA-14); EXECUTE solo `authenticated`. Salidas: `territorios_geojson.v1`, `mapa_territorial.v1`, `detalle_territorial.v1` y `resumen_territorial.v1` (§14.7), sin identificadores, coordenadas, autores, placas ni textos de reportes. Errores, en este orden: `42501 mapa_territorial_no_autorizado`; en el GeoJSON, el agregado y el resumen, `P0002 ciudad_inexistente`, `22023 nivel_invalido` (fuera de 1..3), `P0002 territorio_inexistente` (el padre) y `22023 padre_no_corresponde` (de otra ciudad o no por encima del nivel pedido); en el detalle, `P0002 territorio_inexistente`; en las tres de reportes, además, `22023 rango_fechas_invalido` (fechas nulas, `p_hasta < p_desde` o más de 366 días), `22023 origen_invalido` (nulo, vacío, con nulos, con un valor ajeno o repetido), `22023 codigo_invalido` (distinto de `X.00` y de `sin_clasificar`, o más de 200), `22023 estado_invalido` (más de 10) y `22023 tipo_vehiculo_invalido` (más de 7).

Universo: reportes de la ciudad con `recibido_en` en los días `[p_desde, p_hasta]` de `America/Bogota`, sin `purgado`, filtrados por estado, tipo de vehículo declarado y código de la clasificación vigente (`sin_clasificar` = sin clasificación vigente), y con origen en `p_origenes`: el `origen_dato` del análisis del score vigente, o `sin_origen` sin score vigente (DA-67). Por defecto solo `real`; pedir más de un origen es la excepción acotada a DA-12 que describe DA-73, y la salida lo declara en `meta.origenes` y `por_origen`. Cada reporte cuenta en la hoja de menor id cuyo polígono cubre su ubicación (`st_covers`), o fuera del área mapeada si ninguna la cubre, y un territorio suma sus hojas. El agregado trae una fila por territorio del alcance (también los de 0) y el periodo inmediatamente anterior de igual número de días; el detalle, las particiones por origen, código (C.02, C.03, C.14, C.24, B.03, otros, sin_clasificar), estado (sin `purgado`), tipo de vehículo (con `no_declarado`), día ISO × franja de seis horas de Bogotá sobre `recibido_en` y semana ISO, las cifras de la ciudad (`ciudad_n`, `ciudad_por_codigo`) y la mediana de horas entre recepción y decisión (null con menos de k decididos). El resumen cuenta los reportes de las hojas del alcance del agregado (`alcance_id`: el padre, el municipio de la ciudad en los niveles 2 y 3 sin padre, o todas las hojas en el nivel 1 sin padre), así que su `n` es `reportes_alcance`; trae el periodo anterior, los códigos de la clasificación vigente (y `sin_clasificar`) con su cuenta en el periodo anterior, ordenados por n, los nueve estados, los ocho tipos de vehículo, las 168 celdas de día ISO × hora de Bogotá y los decididos (`decision_final_en`) con aprobados, rechazados, mediana y percentil 90 continuo de horas a la decisión (null sin decididos). No lleva supresión (DA-97).

Supresión (DA-73) con k = `mapa_territorial_k()`, que vale 1 (DA-97): las cifras son exactas y ninguna sale suprimida. Las reglas, sin redondeo y para cualquier k, son estas; una cifra suprimida sale como `{"n": null, "suprimido": true}`:

- primaria: 0 < n < k;
- partición raíz (los municipios de la ciudad y los reportes fuera del área mapeada): solo primaria; `reportes_dentro` —y con él el alcance del nivel 1 sin padre, `ciudad_n` y el reparto por origen de ese alcance— se oculta si lo está algún municipio, y `reportes_filtrados` si lo está cualquier celda;
- toda otra partición, cuyo total se publica en otro nivel (los hijos de un territorio publicado, las categorías del detalle y los orígenes de un territorio), pasa por `supresion_k`: complementaria en orden fijo (hermanos por id, categorías en el orden del contrato, orígenes `real`, `simulado`, `sin_origen`; nunca por valor, como en DA-66) hasta que lo suprimido sume al menos 2k e incluya una celda no primaria; si no se alcanza, la partición entera, ceros incluidos;
- jerarquía: los descendientes de un territorio suprimido se suprimen, en cada periodo por separado (`mapa_territorial_publicacion`); el detalle de un territorio suprimido solo trae `{version, territorio, suprimido: true, meta}`, y un reparto (por origen, `ciudad_por_codigo`) cuyo total está suprimido sale suprimido entero;
- derivadas (densidad, variación, tasas de aprobación y de descarte, código principal y su participación): solo con la cifra del territorio publicada y mayor que 0 y con celdas publicadas.

Con unas mismas fechas, filtros y orígenes, ninguna cifra suprimida se despeja sumando o restando lo que publican las tres funciones en cualquier nivel y alcance, salvo lo que sigue. No se protegen las restas entre tablas enlazadas (las categorías o los orígenes de un territorio frente a los de sus hermanos, su padre o la ciudad), entre consultas con fechas, filtros u orígenes distintos, ni contra `serie_reportes` y `mapa_calor_reportes`, que publican el total exacto de la ciudad con los mismos filtros y, restado de las cifras publicadas de la raíz, despejan una celda suprimida: riesgo aceptado en DA-73, porque V y A ya leen cada reporte.

Ayudas internas, sin EXECUTE de clientes: `supresion_k(p_valores integer[], p_k integer, out publicados integer[], out total_publicable boolean)` (`22023 supresion_argumentos_invalidos`), `mapa_territorial_parametros` (valida fechas, orígenes y filtros y devuelve los orígenes en orden canónico y el eco normalizado de los filtros), `mapa_territorial_universo` (reportes filtrados con su hoja, recorridos en orden de geohash para reutilizar la geometría preparada), `mapa_territorial_celdas` y `mapa_territorial_publicacion` (n y cifra publicable de todos los territorios de la ciudad en un periodo, con una fila de `id` nulo para los reportes fuera).

#### `metricas_operacion` y `metricas_uso`

```sql
public.metricas_operacion(p_origen public.origen_dato, p_desde date, p_hasta date, p_ciudad_id text default null)
public.metricas_uso(p_desde date, p_hasta date)
returns jsonb
language plpgsql stable security definer
```

Quién: V y A, desde las vistas Operación y Uso de la app de `/backoffice/metricas`. Errores, en este orden: `42501 metricas_no_autorizadas` (antes de mirar cualquier parámetro); en `metricas_operacion`, `P0001 origen_invalido` (origen nulo); `P0001 rango_fechas_invalido` (fechas nulas, `p_hasta < p_desde` o más de 366 días); en `metricas_operacion`, `P0001 ciudad_invalida` (un código que no es DANE de 5 dígitos).

`metricas_operacion` devuelve `metricas_operacion.v1` sobre los reportes con `recibido_en` en los días `[p_desde, p_hasta]` de `America/Bogota`, de la ciudad si se pide y de un solo origen: el `origen_dato` del análisis del score vigente (`reportes.score_vigente_id` → `antifraude.scores.analisis_id` → `analisis.origen_dato`); los reportes sin score vigente solo cuentan en `sin_origen` (DA-12, DA-67). Trae el volumen por día (un elemento por día del rango) y por estado, el embudo, los tiempos p50/p95 (captura → recepción, recepción → fin del análisis, recepción → primera decisión), la cola por consumidor, las bandas × acción, la concordancia del código propuesto con el confirmado, el mapa día de la semana × hora, las plataformas del dispositivo, la integridad (`verificar_cadena()` de cada reporte del rango) y los sellos y firmas. Los resultados sobreviven a la retención: el de un reporte purgado se lee del `estado_cambiado` que lo llevó a `purgado`, y los tiempos, la concordancia y las acciones, de `decisiones`.

`metricas_uso` devuelve `metricas_uso.v1` sobre `eventos_uso` del rango: visitas (cargas, no personas) por día, plataforma, modo y pantalla; vistas por ruta; el embudo de la captura; Web Vitals p75 con su `n` por ruta (`percentile_cont(0.75)`); errores por código; la adopción de las preferencias de accesibilidad y los resultados de la verificación.

#### `metricas_evaluacion_continua` y `metricas_impacto`

```sql
public.metricas_evaluacion_continua(p_origen public.origen_dato, p_desde date, p_hasta date, p_ciudad_id text default null)
public.metricas_impacto(p_origen public.origen_dato, p_desde date, p_hasta date, p_ciudad_id text default null)
returns jsonb
language plpgsql stable security definer

public.metricas_guardas(p_origen public.origen_dato, p_desde date, p_hasta date, p_ciudad_id text) returns void
  -- plpgsql stable security definer
public.metricas_universo(p_origen public.origen_dato, p_desde date, p_hasta date, p_ciudad_id text)
  returns table (reporte_id uuid, autor_id uuid, estado_final estado_reporte, tipo_vehiculo_declarado tipo_vehiculo,
                 aviso_legal_id uuid, con_relato boolean, analisis_id uuid, score_id uuid, perfil_ejecucion_id uuid,
                 score numeric, banda decision_umbral, umbral_bajo numeric, umbral_alto numeric,
                 revision_sugerida boolean, vetado boolean, resultado text, motivo categoria_motivo)
  -- sql stable security invoker
```

Quién: V y A, desde la subpestaña Producción de Evaluación y la vista Infracciones y ciudadanía de `/backoffice/metricas`. EXECUTE solo para `authenticated`; `metricas_guardas()` y `metricas_universo()` no las ejecuta ningún rol de cliente ni de conexión. Las dos RPC llaman primero a `metricas_guardas()`, con los errores y el orden de `metricas_operacion()`: `42501 metricas_no_autorizadas` (sin rol de validación o administración, o con sesión anónima aunque el perfil tenga ese rol; antes de mirar cualquier parámetro), `P0001 origen_invalido`, `P0001 rango_fechas_invalido` (fechas nulas, `p_hasta < p_desde` o más de 366 días) y `P0001 ciudad_invalida`.

Universo (`metricas_universo()`, que corre con los privilegios de la RPC que la llama): los reportes con `recibido_en` en los días `[p_desde, p_hasta]` de `America/Bogota`, de la ciudad si se pide, cuyo score vigente sale de un análisis con `origen_dato = p_origen` (DA-67). Los del rango y la ciudad sin score vigente solo cuentan en `universo.sin_origen`, la misma cifra para los dos orígenes. El estado final de un reporte purgado es el `de` del último `estado_cambiado` que lo llevó a `purgado`. Resultado y motivo:

| estado final | `resultado` |
|---|---|
| `aprobado`, `rechazado`, `devuelto` | el mismo |
| `duplicado` | `duplicado_humano` si la última decisión (`creado_en desc, id desc`) es `marcar_duplicado`; si no, `duplicado_ia` |
| `descartado` | `descartado_ia` |
| `en_revision` | `en_espera` |
| `recibido`, `en_analisis`, `error_analisis` | `en_proceso` |

`motivo` es la `categoria_motivo` de la última decisión solo cuando el resultado es `rechazado` o `devuelto`.

`metricas_evaluacion_continua` (DA-79) devuelve `metricas_evaluacion_continua.v1`:

| bloque | contenido |
|---|---|
| `universo` | reportes, `con_decision` (al menos una decisión) y `sin_origen` |
| `triage` | bins `least(100, floor(score))` × banda × resultado × motivo con n; el bin entero es exacto para umbrales enteros (`score < t` equivale a `floor(score) < t`) |
| `umbrales` | clave de perfil y par de umbrales de los scores vigentes, con reportes y último cálculo; hasta 50, los más recientes |
| `clasificacion` | `aprobaciones`: reportes cuya última decisión es aprobar; `pares`: código propuesto por la clasificación que la decisión tuvo a la vista (`clasificacion_ia_id`; una humana cuenta como sin propuesta) × fuente × código confirmado × `en_candidatas` (el confirmado aparece en alguna clasificación no humana del análisis vigente) |
| `guardrails` | clasificaciones no humanas de los análisis vigentes por fuente: esquema válido y las cuatro alertas de `clasificaciones.guardrails` |
| `costo` | corridas: los análisis de los reportes del universo con `origen_dato = p_origen`, vigentes o no; componentes `clasificacion_vlm`, `neurocnt_extraccion` y `neurocnt_evaluacion` con llamadas, llamadas con costo, tokens y `costo_usd` (null si ninguna registra costo). Una corrida que ningún consumidor tomó conserva `origen_dato = simulado` (DA-67) y no cuenta como `real` |
| `etapas`, `total` | `analisis_etapas` de los análisis vigentes: orden típico (`percentile_disc(0.5)` de `orden`), corridas, ok, omitidas, fallidas, p50/p95 de duración de las `ok` y omisiones por motivo; `total`, duración de los análisis vigentes completados |
| `senales` | mediciones de los análisis vigentes por señal (incluidas las `shadow`); `politica` es `antifraude.politica_senal_perfil()` del perfil del score vigente más reciente del universo (`calculado_en desc, id desc`), la efectiva y no la del catálogo; `vetos` cuenta las entradas de `scores.vetos_aplicados` de los scores vigentes con esa clave, una por evidencia vetada; `puntaje_p50` de las evaluadas; `aprobados` y `rechazados_fraude`, mediana del puntaje mínimo por reporte |
| `placa` | vehículo objetivo de cada reporte: intentadas, obtenidas, sin resultado, en curso, con placa, `legibles` (placa presente y `placa_legible`), consulta fallida y mediana de `placa_confianza` |

`metricas_impacto` (DA-80) devuelve `metricas_impacto.v1` en conteos exactos:

| bloque | contenido |
|---|---|
| `universo` | reportes, `decididos` (al menos una decisión humana, también los devueltos) y `sin_origen` |
| `flujo` | banda × resultado |
| `infracciones` | propuesta principal: la clasificación no humana del análisis vigente con código, por `confianza desc, creado_en desc, id`; `sin_propuesta`; por código, propuestos y entre ellos aprobados, rechazados y en espera, y `confirmados`: reportes cuya última decisión es aprobar con ese `codigo_confirmado` |
| `vehiculos` | tipo declarado (`no_declarado` si falta) × tipo del vehículo objetivo (`no_detectado` si falta) |
| `ciudadania` | autores; `recurrentes`: con algún reporte recibido antes de `p_desde`, de cualquier origen y ciudad (excepción acotada a DA-12: describe a la persona, no al motor), y `nuevos`; `anonimas` y `registradas` por `auth.users.is_anonymous`; los cuatro tramos `1`, `2-3`, `4-9`, `10+` de reportes por autor con autores, reportes, aprobados y rechazados; reportes con relato no vacío y con tipo declarado; reportes por versión del aviso aceptado |
| `placas` | vehículos objetivo, con placa, placas distintas, reincidencia `1`, `2`, `3+` en número de placas y `pares_autor_placa_repetidos` (pares de autor y placa con dos o más reportes: el indicador agregado de A14 del estudio de impacto) |
| `decisiones` | todas las decisiones de los reportes del universo por acción × `categoria_motivo` × vía |

Ninguna de las dos devuelve uuid, placa, coordenada, número de expediente, texto libre ni identificador de autor o validador, ni listas o rankings por placa, autor o reporte, ni recalcula `verificar_cadena()`. Los datos por corrida (señales, etapas, clasificaciones y costo) son de corridas del mismo origen; la lectura de placa y el tipo detectado son los del reporte (`vehiculos_reporte` no tiene `analisis_id`) y pueden venir de una corrida anterior a la del score vigente. Las búsquedas por reporte en `clasificaciones` filtran también por `reporte_id` para usar `clasificaciones_reporte_idx`.

#### `registrar_retroalimentacion` y `retroalimentaciones_reporte`

```sql
public.registrar_retroalimentacion(p_solicitud jsonb) returns jsonb   -- plpgsql volatile security definer
public.retroalimentaciones_reporte(p_reporte_id uuid) returns jsonb   -- plpgsql stable security definer
```

Quién: V y A con cuenta, desde el expediente del backoffice (DA-89). EXECUTE solo para `authenticated`; la tabla no concede nada a nadie. `registrar_retroalimentacion` recibe `retroalimentacion_solicitud.v1` y devuelve la fila creada como item de `retroalimentacion_expediente.v1`. Rechaza en este orden:

| # | condición | error |
|---|---|---|
| 1 | sin sesión, sesión anónima o rol distinto de validador y administrador | `42501 retroalimentacion_no_autorizada` |
| 2 | la solicitud no cumple el contrato: `json_matches_schema` con la copia literal (vigilada por `packages/contracts/retroalimentacion_contracts.py`) y `retroalimentacion_solicitud_valida()`, su réplica en SQL, que decide igual donde `pg_jsonschema` no existe. Incluye propiedades exactas (ni `valor_sistema`, ni `fuente`, ni modelo, prompt o análisis), la forma de cada valor (placa `^[A-Z]{3}[0-9]{2}[0-9A-Z]$`, color y tipo de vocabulario cerrado, marca de 2 a 30) y las combinaciones por campo, objetivo y veredicto | `22023 retroalimentacion_contrato_invalido` |
| 3 | el reporte no existe | `P0001 retroalimentacion_objetivo_invalido` |
| 4 | el reporte está `recibido`, `en_analisis` o `purgado` | `P0001 retroalimentacion_estado_invalido` |
| 5 | quien opina es el autor del reporte | `P0001 retroalimentacion_autoevaluacion` |
| 6 | el objetivo no existe, es de otro reporte o no tiene la sugerencia: vehículo del reporte (con `color_obs` o `marca_obs` si se evalúa el color o la marca: un observado null es objetivo inválido aunque exista la ficha registral; el objetivo si se evalúa `vehiculo_objetivo`), clasificación no humana, hecho de una extracción de una ejecución del reporte, score del reporte, señal del análisis de ese score en una evidencia del reporte, contexto calculado | `P0001 retroalimentacion_objetivo_invalido` |
| 7 | el valor corregido no está en el catálogo vigente o no es del reporte: código vigente y literal del código (sin literal solo si el código no tiene; no exige `aplica`, porque la corrección registra la verdad aunque hoy no se opere ese código), otro vehículo del mismo reporte, valor del hecho con el tipo y los valores permitidos de su clave en `hechos_catalogo` | `22023 retroalimentacion_valor_invalido` |
| 8 | `reemplaza_id` no es la vigente propia del mismo campo y objetivo (o falta cuando la hay) | `P0001 retroalimentacion_desactualizada` |
| 9 | la persona ya registró 120 en los últimos 60 minutos | `P0001 retroalimentacion_limite` |

Entre 7 y 8 toma `pg_advisory_xact_lock` por persona, de modo que el límite y la vigente se cuentan sin carreras, y lee el reporte `for share`, de modo que una purga concurrente espera y anonimiza la fila nueva. El servidor copia del objetivo la fuente, el valor del sistema, el modelo, el prompt y el análisis; en placa calcula `placa_distancia` y `placa_forma_valida` y nunca copia la placa leída. Inserta y escribe `auditoria_log` (`retroalimentacion.registrada`, actor `validador` o `administrador`, `detalle` = `{campo, veredicto, fuente}`): ni placa, ni comentario, ni evento de custodia.

`retroalimentaciones_reporte` exige la misma guarda (42501) y devuelve `{version: 1, reporte_id, generado_en, items}` con hasta 2000 filas de todo el equipo, vigentes y reemplazadas, por `creado_en, id`: cada item lleva `es_propia` y `vigente`, nunca el id de la persona.

#### `metricas_retroalimentacion`

```sql
public.metricas_retroalimentacion(p_origen public.origen_dato, p_desde date, p_hasta date, p_ciudad_id text default null)
returns jsonb   -- plpgsql stable security definer
```

Quién: V y A con cuenta (DA-90). Mismas guardas, en el mismo orden, que `metricas_evaluacion_continua` (`metricas_guardas()`), y el mismo universo (`metricas_universo()`; sin score vigente solo en `universo.sin_origen`). Cuenta solo las retroalimentaciones vigentes de los reportes del universo y devuelve `metricas_retroalimentacion.v1`:

| bloque | contenido |
|---|---|
| `universo` | reportes, con decisión humana, con retroalimentación vigente y `sin_origen` |
| `por_campo` | campo × fuente con n, correctos, incorrectos, parciales y no evaluables, en el orden de los enums |
| `cobertura` | reportes revisados (con decisión), cuántos con retroalimentación y, por campo, cuántos revisados tienen alguna |
| `descartados` | reportes descartados por la IA, cuántos con retroalimentación y los veredictos sobre su evaluación de autenticidad: la auditoría por muestreo de los descartes |
| `acuerdo` | por campo, objetivos con vigentes de dos o más personas, pares de personas y pares con el mismo veredicto |

Mide lo que el equipo revisó (sesgo de verificación, DA-79) y no repite la concordancia del código propuesto con el confirmado. Solo conteos y enums; los intervalos de Wilson los calcula la web.

#### `casos_parecidos`

```sql
public.casos_parecidos(p_reporte_id uuid, p_origen public.origen_dato default 'real') returns jsonb
  -- plpgsql stable security definer
public.casos_parecidos_firma(p_reporte_id uuid) returns jsonb   -- plpgsql stable security invoker
```

Quién: V y A con cuenta y el rol de conexión `qtpillo_worker` (DA-91); el resto, `42501 casos_parecidos_no_autorizado`. `P0001 origen_invalido` con `p_origen` nulo y `P0001 casos_parecidos_reporte_inexistente` sin reporte. La firma de un reporte es la de la propuesta del sistema: la clasificación vigente si no es humana (aprobar fija como vigente una humana), si no la que la última decisión tuvo delante (`clasificacion_ia_id`), si no la última no humana con código; con código, literal, fuente, tipo de vehículo (el del objetivo o, sin él, el declarado) y los hechos clave de la última extracción visual válida (clave y valor, sin indeterminados, por clave). El universo son los otros reportes cuyo score vigente sale de un análisis del mismo origen (DA-67) y cuya última decisión es aprobar o rechazar. Compara por niveles —1: código, literal, fuente, tipo y hechos; 2: código, literal y tipo; 3: código— y responde `casos_parecidos.v1` con el primer nivel que reúne k casos, k = greatest(5, `k_minimo` de `mapa_calor`): los grupos por última decisión (aprobar con el código y literal confirmados; rechazar con la categoría del motivo) de al menos k casos, de mayor a menor, y el resto en `otros`. Sin propuesta con código, o sin k casos en ningún nivel, sale suprimida (`sin_propuesta` | `casos_insuficientes`). Ni ids, ni placas, ni fechas, ni textos, ni coordenadas: es una referencia del equipo, nunca evidencia del caso. La firma, no la foto: el parecido de escena de DINOv2 no mide conducta.

#### `excluir_reporte_entrenamiento` y `preferencia_entrenamiento`

```sql
public.excluir_reporte_entrenamiento(p_reporte_id uuid) returns jsonb   -- plpgsql volatile security definer
public.preferencia_entrenamiento(p_reporte_id uuid) returns jsonb       -- plpgsql stable security definer
```

Quién: el autor del reporte, también con su sesión anónima (DA-94); cualquier otro, o un reporte inexistente, recibe `42501 exclusion_no_autorizada` (no revela qué reportes existen). Las dos devuelven `preferencia_entrenamiento.v1`: `fotos_excluidas`, `excluidas_en`, `via`, `fotos_en_entrenamiento` (aviso v4 o posterior, sin exclusión ni purga) y `retiro_fotos` (`no_aplica` | `pendiente` | `completado`, del registro de exportación). La exclusión es idempotente: la primera llamada fija la exclusión por la vía `mis_reportes`, deja `entrenamiento.exclusion` en `auditoria_log` (actor `ciudadano` o `anonimo`, detalle `{via}`) y, si el caso ya estaba exportado con fotos, `trg_entrenamiento_retiro` pide su retiro; las siguientes devuelven la preferencia sin cambiar nada. No hay vuelta atrás.

#### Exportación del dataset de entrenamiento

```sql
public.abrir_exportacion_entrenamiento(p_bucket text, p_prefijo text, p_contrato text, p_herramienta_version text) returns uuid
public.casos_entrenamiento_pendientes(p_limite integer default 100)
  returns table (reporte_id uuid, nivel text, materia jsonb, redactadas jsonb, huella_materia text)
public.registrar_casos_exportados(p_exportacion_id uuid, p_casos jsonb) returns integer
public.retiros_entrenamiento_pendientes() returns table (reporte_id uuid, tipo text)
public.confirmar_retiros_entrenamiento(p_exportacion_id uuid, p_retiros jsonb) returns integer
public.cerrar_exportacion_entrenamiento(p_exportacion_id uuid, p_estado text, p_resumen jsonb) returns void
```

Quién: solo el rol de conexión `qtpillo_worker` (42501 `exportacion_no_autorizada`), con argumentos por nombre. Una sola corrida abierta a la vez (`P0001 exportacion_en_curso`; una abierta hace más de 6 h se da por fallida); `P0001 exportacion_contrato_invalido` si el contrato no es `caso_entrenamiento.v1`; `22023 exportacion_parametros_invalidos`. `casos_entrenamiento_pendientes` devuelve hasta `p_limite` (1..500) reportes de origen real, no purgados, de una ciudad, con decisión o retroalimentación, sin retiro pendiente y con `huella_materia` (SHA-256 del nivel, la materia y los sha256 de las redactadas) distinta de la exportada: la materia es `caso_entrenamiento.v1` sin `schema_version`, `seudonimo`, `nivel` ni `fotos` y sin ningún uuid (señales booleanas como 1 o 0; color y marca observados, la marca solo en el nivel completo; nunca la ficha registral), y `redactadas` (`[{evidencia_id, orden, ruta, sha256}]`) solo llega en el nivel completo. `registrar_casos_exportados` guarda `[{reporte_id, nivel, huella_caso, fotos_exportadas, huella_materia}]` en una corrida abierta y, si el reporte se purgó o se excluyeron sus fotos mientras se subía, pide el retiro en ese momento (lee el reporte FOR SHARE) (`P0001 exportacion_no_abierta`, `22023 exportacion_caso_invalido`). `retiros_entrenamiento_pendientes` lista los retiros `total` (purga) y `fotos` (exclusión posterior) por confirmar y `confirmar_retiros_entrenamiento` los cierra (`22023 exportacion_retiro_invalido`); retiradas las fotos, el caso vuelve a estar pendiente en el nivel reducido. `cerrar_exportacion_entrenamiento` fija `completada` o `fallida` (`P0001 exportacion_estado_invalido`), los totales y el `manifiesto_sha256` (`22023 exportacion_resumen_invalido`) y deja `entrenamiento.exportacion` en `auditoria_log` sin ids de casos. Antes de descargar cada redactada, el worker llama a `registrar_acceso_evidencia()` (actor `ia`, deja `evidencia_accedida`).

#### `neurocnt_casos_referencia_vigente` y `metricas_concordancia_evaluador`

```sql
public.neurocnt_casos_referencia_vigente() returns jsonb   -- plpgsql stable security definer
public.metricas_concordancia_evaluador(p_origen public.origen_dato, p_desde date, p_hasta date, p_ciudad_id text default null)
returns jsonb                                              -- plpgsql stable security definer
```

`neurocnt_casos_referencia_vigente` es la lectura del worker (solo `qtpillo_worker`) del interruptor `neurocnt_casos_referencia` (DA-95): con `habilitado`, la solicitud `neurocnt_solicitud_evaluacion_normativa.v3` lleva hasta `max_casos` resultados de `casos_parecidos()` como dato no confiable. Desde el lote 145, `neurocnt-evaluador-innti-dev` declara el prompt `neurocnt-evaluacion.v3` y el CHECK `neurocnt_evaluacion_entrada_esquema` admite las generaciones v1, v2 y v3. `metricas_concordancia_evaluador` (V y A con cuenta, guardas de `metricas_guardas()`, universo de `metricas_universo()`) devuelve `metricas_concordancia_evaluador.v1`: por `prompt_version` de la última evaluación cerrada del análisis vigente de cada reporte aprobado, `n`, `coincide` (la candidata de más confianza propone el código confirmado), `en_candidatas` y `sin_candidatas`.

#### `estadisticas_publicas` y `calcular_estadisticas_publicas`

```sql
public.estadisticas_publicas()           returns jsonb  -- sql, stable, security definer
public.calcular_estadisticas_publicas()  returns jsonb  -- plpgsql, volatile, security invoker
```

`estadisticas_publicas()` la ejecutan `anon` y `authenticated` sin comprobación de rol, como `verificar_expediente()`: devuelve la instantánea más reciente de `estadisticas_publicas_instantaneas`, o null si todavía no hay ninguna; su salida es pública por diseño, cerrada por el contrato y sin datos personales. `calcular_estadisticas_publicas()` solo la ejecutan el owner y el job `estadisticas_publicas_refrescar`, y escribe la instantánea con estas reglas (DA-66):

- **Universo**: los reportes de origen `real` (DA-67); los simulados y los que aún no tienen score vigente no se publican.
- **k** = greatest(5, `k_minimo` de la configuración `mapa_calor` vigente), redondeado hacia arriba a un múltiplo de 5.
- **Supresión**: una cifra con n < k sale `{n: null, suprimido: true}`. La supresión complementaria opera sobre el reparto real de cada desagregación, con las celdas que nunca se publican (el resto de un periodo, los no aprobados de un mes) contadas como sensibles si tienen menos de k: si queda una sola celda sensible, si las sensibles suman 0 o si el total está suprimido sin ninguna celda suprimida, se suprime también la primera celda publicable en un orden fijo, nunca elegida por su valor. Así ninguna celda suprimida se despeja restando cifras publicadas.
- **Periodos** (`totales` y `ultimos_30_dias`): `recibidos` se reparte en `en_proceso`, `aprobados`, `rechazados`, `no_verificables` (`descartado`) y un resto oculto (duplicados). `decididos_por_persona` sale suprimida si lo está `aprobados` o `rechazados`, o si los duplicados marcados por una persona son menos de k.
- **Redondeo**: toda cifra publicada va redondeada al múltiplo de 5 más cercano, nunca menor que 5; eso cubre también las restas entre desagregaciones y entre dos instantáneas horarias, que así no fechan un cambio individual.
- **Desagregaciones**: `por_codigo` (aprobados por código confirmado: C.02, C.03, C.14, C.24, B.03 y `otros`) aplica la misma supresión, y en `por_mes` (hasta seis meses de Bogotá, recibidos y aprobados) cada columna la aplica y, en cada mes, `aprobados` se suprime si los no aprobados son menos de k; `integridad` publica los expedientes verificados y los íntegros, y `mediana_horas_decision_90d` es null con menos de k decisiones humanas en 90 días.
- **Nunca**: score, banda, umbral, motivo, geografía, hora del día ni identificadores; el único instante es `generado_en`.

La supresión la hacen `estadisticas_suprimir()` (un reparto), `estadisticas_proteger_periodo()` (las seis cifras de un periodo) y `estadisticas_proteger_meses()` (recibidos y aprobados por mes), y `estadisticas_cifra()` arma cada cifra `{n, suprimido}` con su redondeo; ningún rol las ejecuta. El primer cálculo lo hace la propia migración.

#### `registrar_eventos_uso`

```sql
public.registrar_eventos_uso(p_lote jsonb)
returns jsonb
language plpgsql volatile security definer
```

Quién: solo `anon` sin sesión. Con una sesión, anónima o de cuenta, falla con `42501 medicion_con_sesion`: la medición nunca se une a una persona (DA-65). Valida de lo barato a lo caro, para que una ráfaga cueste poco: un lote que no sea un objeto de como máximo 16 384 bytes, o que no cumpla en plpgsql la forma, las listas cerradas, la coherencia por tipo y de 1 a 50 eventos, falla con `P0001 eventos_uso_invalido`; después, `json_matches_schema` con el literal de `eventos_uso.v1`, para que el resultado no dependa solo de la extensión.

Topes: 3 000 eventos por día de `America/Bogota` y 300 por visita. Nunca espera por un candado: con el día o la visita ya llenos descarta el lote sin tomarlo y sin evaluar el esquema; si no, intenta el candado de transacción que serializa el conteo (`pg_try_advisory_xact_lock`) y, si otra llamada lo tiene, descarta el lote con `motivo` `tope_diario`, de modo que una ráfaga no retiene conexiones del pool de PostgREST. Lo que excede un tope se descarta sin error: devuelve `{aceptados, descartados, motivo}`, con `motivo` null, `tope_diario` o `tope_visita`, y el cliente no reintenta lo descartado. Inserta con el `recibido_en` de la base, sin IP ni identificadores persistentes.

#### RPC de administración

Todas son SECURITY DEFINER, las ejecuta `authenticated` y su primera sentencia exige `app_es_administrador()` (`42501 <función>_no_autorizado`). Validan sus invariantes en la transacción y dejan una fila en `auditoria_log` (`actor_tipo = 'administrador'`) sin secretos (DA-16, DA-17). A lee toda la auditoría con `auditoria_log_select_admin`.

| función | qué hace | errores propios | auditoría |
|---|---|---|---|
| `crear_cliente_integracion(p_nombre text, p_scopes text[], p_expira_en timestamptz default null)` → `(cliente_id, prefijo_clave, api_key)` | Genera `api_key = 'qtp_' + 64 hex`, guarda `prefijo_clave = left(api_key, 8)` y el SHA-256 (el que compara `autenticar_cliente_integracion()`) y devuelve la clave una sola vez | `22023 cliente_integracion_nombre_invalido` (3..80), `cliente_integracion_scopes_invalidos`, `cliente_integracion_expiracion_invalida`; `23505` nombre repetido | `cliente_integracion.creado`, con scopes y prefijo |
| `rotar_cliente_integracion(p_cliente_id uuid)` → `(prefijo_clave, api_key)` | Sustituye la clave; la anterior deja de autenticar | `P0002 cliente_integracion_inexistente` | `cliente_integracion.rotado` |
| `cambiar_activo_cliente_integracion(p_cliente_id uuid, p_activo boolean)` | Activa o desactiva el cliente | `22023 activo_requerido`, `P0002 cliente_integracion_inexistente` | `cliente_integracion.activo_cambiado` |
| `publicar_corpus_cnt(p_cambios jsonb)` → `uuid` | Aplica en una transacción el lote completo de altas/actualizaciones del corpus CNT (`descripcion`, `fuente_normativa`, `vigente`, `verificado`, `aplica`), calcula actor/instante/huella de cada verificación, agrupa la auditoría por `publicacion_id` y serializa con advisory lock global. Un elemento inválido revierte todo el lote | `42501 publicar_corpus_cnt_no_autorizado`; `22023 corpus_cnt_cambios_invalidos`, `corpus_cnt_sin_cambios`, `corpus_cnt_clave_desconocida`, `corpus_cnt_campo_faltante`, `corpus_cnt_objetivo_duplicado`, `corpus_cnt_operacion_invalida`, `corpus_cnt_objeto_invalido`; `P0002 corpus_cnt_objetivo_inexistente`; `23503 corpus_cnt_codigo_inexistente`; `40001 corpus_cnt_conflicto_concurrencia` | `corpus_cnt.infraccion_insertada`, `corpus_cnt.infraccion_actualizada`, `corpus_cnt.literal_insertado`, `corpus_cnt.literal_actualizado`, con `detalle.publicacion_id` compartido |
| `publicar_fuente_normativa(p_cambio jsonb)` → `uuid` | Única vía humana de la allowlist normativa. `insertar` exige `{op, fuente}` con `tipo,titulo,dominio,url_base,referencia_oficial` obligatorios y `jurisdiccion,vigente_desde,vigente_hasta,simulada` opcionales; el alta nace `activa=false, verificada=false`. `actualizar` exige `{op, fuente_id, esperado, nuevo}` con las nueve columnas administrables; `simulada` no se acepta y es inmutable. Cada acto deja una entrada en `auditoria_log` en la misma transacción | `42501 fuente_no_autorizada`; `22023 fuente_cambio_invalido`, `fuente_cambio_vacio`; `P0002 fuente_inexistente`; `40001 neurocnt_fuente_conflicto`; `P0001 neurocnt_fuente_simulada_inmutable`, `neurocnt_fuente_usada` | `neurocnt.fuente_insertada`, `neurocnt.fuente_actualizada`, con `detalle.clave`, `detalle.columnas` y `detalle.sesion_id` |
| `antifraude.crear_borrador_perfil(p_clave text, p_configuracion_pipeline_id uuid, p_configuracion_pesos_id uuid, p_configuracion_umbrales_id uuid, p_configuracion_bandas_id uuid, p_regla_agregacion jsonb, p_notas text)` → `uuid`, todos con default null salvo `p_clave` | Copia el perfil vigente con las sustituciones no nulas y sus modelos por etapa, en `borrador`; conserva la calibración solo si los umbrales no cambian | `P0002 perfil_vigente_inexistente`, `22023 perfil_clave_invalida`, `23505` clave repetida y los de `trg_perfiles_ejecucion_coherente` | `perfil.borrador_creado` |
| `antifraude.publicar_perfil(p_borrador_id uuid)` | Ficha propia en esta sección | | `perfil.publicado` |
| `publicar_configuracion(p_clave text, p_valor jsonb, p_descripcion text default null)` → `uuid` | Bloquea la clave, cierra la versión vigente e inserta `version = max + 1` con `creado_por = auth.uid()`; el contrato lo valida `config_<clave>_esquema` | `23514` clave nula o fuera del dominio, `22023 configuracion_valor_invalido`, `22023 metas_reto_duplicadas` | `configuracion.publicada`, con clave y versión |
| `registrar_clave_firma(p_nombre text, p_clave_publica text, p_reemplaza_id uuid default null)` → `uuid` | Registra una clave pública Ed25519 (32 bytes en base64) con `huella` = SHA-256 de sus bytes y, si se indica, cierra la reemplazada | `22023 clave_firma_nombre_invalido`, `clave_publica_invalida`, `clave_ya_cerrada`; `P0002 clave_firma_inexistente`; `23505` repetida | `clave_firma.registrada`, con la huella |
| `retirar_evaluacion_corrida`, `reservar_analisis_simulacion` | Fichas en esta sección y en §8.1 | | `evaluacion.retirada`, `analisis.reservado_simulacion` |

#### `conteos_bandeja`

```sql
public.conteos_bandeja() returns table (estado public.estado_reporte, total bigint)
language plpgsql stable security definer
```

Quién: `authenticated` con `app_es_validador()` (V y A); cualquier otra sesión recibe `42501 bandeja_no_autorizada`. Devuelve nueve filas, en el orden de la bandeja del backoffice —`en_revision`, `error_analisis`, `devuelto`, `en_analisis`, `recibido`, `aprobado`, `rechazado`, `duplicado`, `descartado`— con el número de reportes en cada estado (0 si no hay), sobre el mismo universo que la bandeja: la validación ve todos los reportes (`reportes_select_backoffice`). Una consulta con `group by` sustituye a un conteo por estado.

#### `purgar_mcp_vencidos`

```sql
public.purgar_mcp_vencidos() returns jsonb
```

Quién: solo `pg_cron` (job `mcp_oauth_purgar`, cada hora). Borra lo que ya no autentica ni confirma nada desde hace al menos un día: access tokens y conexiones (`mcp_oauth_grants`) vencidos o revocados, códigos y transacciones OAuth vencidos, clientes OAuth sin conexiones ni códigos con 30 días sin autorizar, y confirmaciones de decisión vencidas que no se aplicaron; las aplicadas se conservan. Devuelve `{tokens, grants, codigos, clientes, confirmaciones}`. Índices `mcp_oauth_codigos_client_idx` y `mcp_oauth_grants_client_idx` para las comprobaciones de clientes.

#### `solicitar_sello_expediente`

```sql
public.solicitar_sello_expediente(p_reporte_id uuid, p_hash_sellado text, p_prueba bytea default null,
                                  p_detalle jsonb default '{}') returns uuid
language plpgsql volatile security definer
```

Quién: solo `qtpillo_api`; el EXECUTE es la guarda y ningún otro rol lo tiene (DA-23). Errores `22023`, en este orden: `sello_hash_invalido` (no es SHA-256 hexadecimal en minúsculas), `sello_hash_ajeno` (el hash no es el de un evento de la cadena de ese reporte), `sello_detalle_invalido` (no es objeto, lleva claves distintas de `calendario`, `http_status` y `error`, o supera 1024 bytes) y `sello_prueba_invalida` (más de 8192 bytes). Inserta un sello `expediente`, `opentimestamps`, `pendiente`; repetir la solicitud devuelve el mismo id (`sellos_uq`). `trg_sellos_custodia` emite `sello_solicitado`.

#### `registrar_decision_canal`

```sql
public.registrar_decision_canal(p_reporte_id uuid, p_solicitud jsonb,
                                p_via public.via_decision, p_cliente_integracion_id uuid)
returns table (decision_id uuid, creado_en timestamptz, estado_reporte public.estado_reporte,
               evento_id bigint, secuencia integer, hash text, repetida boolean)
language plpgsql volatile security definer
```

Quién: nadie la ejecuta directamente; PUBLIC, `anon`, `authenticated`, `service_role`, `qtpillo_api`, `qtpillo_worker` y `qtpillo_simulador` no tienen EXECUTE. La llaman como owner las dos puertas por canal, `registrar_decision_api` y `registrar_decision_mcp`, de modo que el canal lo fija el EXECUTE y no el llamante (DA-50). Es el único cuerpo que escribe en `decisiones`: ninguna sesión tiene INSERT sobre la tabla (DA-22, lote 50). La identidad humana la aportan los claims verificados del JWT que el servicio fija con `set_config('request.jwt.claims', …, true)` en la misma transacción, de modo que `auth.uid()`, `app_es_validador()` y `app_es_anonimo()` los leen igual que en una sesión de Supabase Auth. `p_solicitud` es un objeto `decision_solicitud.v1` (`accion`, `motivo`, `categoria_motivo`, `codigo_confirmado`, `literal_confirmado`, `reporte_duplicado_de`, `clasificacion_ia_id`, `score_id`).

Rechazos, en este orden, todos previos a cualquier escritura: `42501 decision_sin_identidad` (sin `sub` en los claims), `42501 decision_no_autorizada` (sesión anónima o sin rol de validación), `22023 decision_solicitud_invalida` (no es un objeto, trae claves fuera del contrato, cita en `clasificacion_ia_id` una clasificación que no es de `p_reporte_id` —de otro reporte o inexistente— o cita en `reporte_duplicado_de` el propio reporte; la forma y la pertenencia de la solicitud se juzgan antes de buscar el reporte), `22023 decision_solicitud_invalida` por el canal (`api` con cliente; `mcp` sin cliente o con un cliente inexistente, inactivo o vencido, la misma condición de `autenticar_cliente_integracion()`; cualquier otra via), `P0002 reporte_no_encontrado`, `P0001 score_desactualizado` (la solicitud cita un `score_id` distinto de `reportes.score_vigente_id`; sin `score_id`, o con `score_id` null, la decisión cita el vigente). Después inserta en `decisiones` con `via = p_via`, `cliente_integracion_id = p_cliente_integracion_id` y `validador_id = auth.uid()`, y siguen actuando los triggers y CHECK de la tabla: `decisiones_motivo_obligatorio` (`23502`), `decisiones_aplicar` (`P0001 decision_no_autorizada` por `perfiles`, `decision_autoevaluacion`, `decision_estado_invalido`; cambio de estado, corrida N+1, clasificación `humano`, evento `decision_registrada` con `via` en el payload y auditoría con el cliente) y los CHECK (`23514`, por ejemplo `decisiones_score` o `decisiones_mcp_cliente`). Ningún rechazo deja huella: ni fila en `decisiones`, ni evento, ni auditoría. Devuelve la decisión (`id`, `creado_en`), el estado en que quedó el reporte, el evento `decision_registrada` (`id`, `secuencia`, `hash`) tal como quedaron en `custodia_eventos` y `repetida`. La cadena la emite `decisiones_aplicar`; la función no la escribe. Firma Ed25519 (`firmar_evento()`) y sello (`solicitar_sello_expediente()`) van en transacciones posteriores sin claims y nunca deshacen la decisión (DA-23).

Idempotencia del canal mcp: una integración reintenta por red. Si la última decisión del reporte es de la misma persona, por `mcp` y el mismo cliente, y la solicitud normalizada coincide **entera** con lo que esa decisión dejó escrito —`accion`, `motivo`, `codigo_confirmado`, `literal_confirmado`, `categoria_motivo`, `clasificacion_ia_id`, `reporte_duplicado_de` y el score, que sin `score_id` es el vigente del reporte—, la función la devuelve con `repetida = true` después de validar identidad, rol, solicitud, canal y reporte, sin insertar fila, evento, auditoría ni firma. La clave abarca todos los campos que el INSERT escribiría porque un reintento que difiera en uno solo —el literal de la infracción, la propuesta citada, el duplicado— dejaría el expediente del integrador distinto del de QTPillo: basta esa diferencia para que no sea un reintento. Cualquier otra decisión sobre un reporte ya decidido, incluida la misma por la API, sigue siendo `P0001 decision_estado_invalido`. El canal api no repite: una segunda decisión idéntica por la API se rechaza igual.

#### `registrar_decision_api`

```sql
public.registrar_decision_api(p_reporte_id uuid, p_solicitud jsonb)
returns table (decision_id uuid, creado_en timestamptz, estado_reporte public.estado_reporte,
               evento_id bigint, secuencia integer, hash text)
language plpgsql volatile security definer
```

Quién: solo `qtpillo_api`; `anon`, `authenticated`, `service_role`, `qtpillo_worker` y `qtpillo_simulador` no tienen EXECUTE (DA-36). Es la puerta del canal api: llama a `registrar_decision_canal(p_reporte_id, p_solicitud, 'api', null)` y devuelve sus seis primeras columnas, sin `repetida`. El EXECUTE es la guarda del llamante; la identidad humana la aportan los claims verificados del JWT que la API fija en la misma transacción.

Rechazos y efectos: los de `registrar_decision_canal`, con `via = 'api'` y sin `cliente_integracion_id`. Devuelve lo que la API necesita para firmar y sellar sin releer con otro rol: la decisión (`id`, `creado_en`), el estado en que quedó el reporte y el evento `decision_registrada` (`id`, `secuencia`, `hash`). Firma y sello van en transacciones posteriores sin claims (DA-23).

#### `registrar_decision_mcp`

```sql
public.registrar_decision_mcp(p_reporte_id uuid, p_solicitud jsonb, p_cliente_integracion_id uuid)
returns table (decision_id uuid, creado_en timestamptz, estado_reporte public.estado_reporte,
               evento_id bigint, secuencia integer, hash text, repetida boolean)
language plpgsql volatile security definer
```

Quién: solo `qtpillo_api`; PUBLIC, `anon`, `authenticated`, `service_role`, `qtpillo_worker` y `qtpillo_simulador` no tienen EXECUTE. Es la puerta del canal mcp, que usan el servidor MCP y el espejo REST de integración: `services/mcp` o la API verifican con JWKS el JWT del validador humano que presenta el cliente, fijan sus claims en la transacción como `qtpillo_api` y pasan el id del cliente que devolvió `autenticar_cliente_integracion()` (DA-42). Llama a `registrar_decision_canal(p_reporte_id, p_solicitud, 'mcp', p_cliente_integracion_id)` y devuelve sus siete columnas: con `repetida = true` el servicio no vuelve a firmar ni a sellar. Rechazos y efectos: los del cuerpo común, con `via = 'mcp'` y el cliente en la decisión, en el evento y en la auditoría.

### 7.3 El algoritmo canónico del hash de custodia

Lo ejecuta `custodia_encadenar` (BEFORE INSERT en `custodia_eventos`) y lo recomputa `verificar_cadena`. Cualquier verificador externo puede reproducirlo con los datos de `verificar_expediente()` más el payload (que solo tienen V, A, W y el autor).

1. **Serialización por cadena.** `pg_advisory_xact_lock(hashtextextended(reporte_id::text, 0))`: las inserciones concurrentes sobre la misma cadena se serializan; las de reportes distintos siguen siendo paralelas.
2. **Secuencia.** `secuencia = max(secuencia del reporte) + 1`, empezando en 1.
3. **Enlace.** `hash_anterior = hash del evento de secuencia máxima del reporte`, o el **génesis** `repeat('0', 64)` si es el primero.
4. **Hora.** `ocurrido_en = clock_timestamp()` (no `now()`, para poder ordenar varios eventos dentro de una misma transacción). Lo que envíe el cliente se ignora.
5. **Actor.** Si `actor_tipo in (ciudadano, validador, administrador)`, `actor_id = coalesce(auth.uid(), actor_id)`: nadie atribuye un acto a otra persona.
6. **Canon.** Un `jsonb` con exactamente estas 11 claves:

```json
{
  "v": 1,
  "reporte_id": "<uuid como texto>",
  "secuencia": <entero>,
  "accion": "<accion_custodia>",
  "actor_tipo": "<actor_tipo>",
  "actor_id": "<uuid o cadena vacía>",
  "objeto_tipo": "<texto o cadena vacía>",
  "objeto_id": "<uuid o cadena vacía>",
  "payload": <el payload tal cual>,
  "ts_us": <extract(epoch from ocurrido_en) * 1000000, como bigint>,
  "hash_anterior": "<64 hex>"
}
```

7. **Hash.** `hash = encode(digest(convert_to(canon::text, 'UTF8'), 'sha256'), 'hex')`. La serialización `jsonb::text` es determinista: las claves se ordenan por longitud y luego byte a byte, sin espacios superfluos. 64 hex en minúscula.

Reglas del payload (`custodia_payload_valido`, recursiva): ninguna clave con nombre **exactamente igual** a `email`, `correo`, `nombre`, `apellido`, `telefono`, `celular`, `documento`, `cedula`, `ip`, `user_agent`, `direccion`, `placa`, `descripcion`, `motivo`; ningún número no entero (los decimales viajan escalados: `score_x100`, `confianza_x10000`); ningún texto de más de 200 caracteres. La comparación es por igualdad exacta y no por subcadena para que `hash_motivo` y `motivo_codigo` pasen; con una comparación por subcadena toda decisión humana quedaría bloqueada al emitir su evento.

Verificación: recorrer los eventos por `secuencia`; comprobar que la secuencia es consecutiva desde 1, que `hash_anterior` enlaza con el hash previo (génesis para el primero) y que el hash recomputado del canon coincide con el almacenado. La primera discrepancia es `primera_ruptura`. El `hash_cabeza` (último hash) es lo que se sella con OpenTimestamps y lo que firma Ed25519.

### 7.4 Quién emite cada hecho de custodia

| acción | emisor | actor_tipo | objeto | payload |
|---|---|---|---|---|
| `reporte_creado` | `trg_reportes_emitir_creado` | ciudadano | reporte | `aviso_legal_id`, `ciudad_id`, `origen_captura` |
| `expediente_asignado` (al crear) | `trg_reportes_emitir_creado`, justo después de `reporte_creado` | sistema | reporte | `numero_expediente` |
| `evidencia_recibida` | `trg_evidencias_custodia` (`tipo = 'original'`) | ciudadano | evidencia | `orden`, `sha256`, `tamano_bytes`, `hash_cliente_presente` |
| `evidencia_verificada` | `trg_evidencias_verificada` (cuando `integridad_verificada_en` pasa de null a valor) | ia | evidencia | `sha256`, `hash_cliente_coincide` |
| `analisis_encolado` | `trg_encolar_analisis` | sistema | analisis | `version`, `perfil_id` |
| `analisis_iniciado` | `trg_analisis_custodia` | sistema | analisis | `version`, `intento`, `error_codigo` |
| `analisis_completado` | `trg_analisis_custodia` | sistema | analisis | ídem |
| `analisis_fallido` | `trg_analisis_custodia` (fallido e incompleto) | sistema | analisis | ídem + `resultado: incompleto` |
| `analisis_reintentado` | `trg_analisis_custodia` (vuelta a pendiente) | sistema | analisis | ídem |
| `evidencia_derivada_creada` | `trg_evidencias_custodia` (`tipo <> 'original'`) | ia | evidencia | `tipo`, `sha256`, `modelo_id`, `derivada_de` |
| `score_calculado` | `trg_scores_custodia` | ia | score | `score_id`, `score_x100`, `score_bruto_x100`, `decision_umbral`, `vetos`, `perfil_id`, `evidencias`, `revision_sugerida` |
| `clasificacion_generada` | `trg_clasificaciones_custodia` | ia / validador | clasificacion | `clasificacion_id`, `fuente`, `codigo`, `literal`, `confianza_x10000`, `modelo_id`, `prompt_version`, `esquema_valido` |
| `expediente_asignado` (en un cambio de estado) | `trg_reportes_emitir_custodia`, si el reporte no tenía número | sistema | reporte | `numero_expediente` |
| `estado_cambiado` | `trg_reportes_emitir_custodia` | sistema | reporte | `de`, `a` |
| `decision_registrada` | `decisiones_aplicar` | validador / administrador | decision | `decision_id`, `accion`, `codigo_confirmado`, `literal_confirmado`, `categoria`, `score_id`, `via`, `hash_motivo` |
| `evidencia_accedida` | `registrar_acceso_evidencia()` | ciudadano / validador / administrador / ia / integracion | evidencia | `evidencia_id`, `tipo`, `motivo_codigo` |
| `sello_solicitado` | `trg_sellos_custodia` (también para los sellos de `solicitar_sello_expediente()`) | sistema | sello | `sello_id`, `proveedor`, `hash_sellado` |
| `sello_confirmado` | `trg_sellos_custodia` | sistema | sello | ídem |
| `duplicado_marcado` | `trg_reportes_emitir_custodia` | sistema | reporte | `duplicado_de` |
| `retencion_solicitada` | `ejecutar_retencion()` | sistema | evidencia | `politica_id`, `politica`, `dias`, `sha256` |
| `retencion_evidencia_borrada` | `reconciliar_retencion()` | sistema | evidencia | `evidencia_id`, `sha256`, `status` |
| `retencion_datos_anonimizados` | `ejecutar_retencion()` (políticas `expediente` y `reporte_descartado`, antes de purgar el reporte) | sistema | politica_retencion | `politica`, `dias`, `campos` (`descripcion_ciudadano`, `ubicacion`, `contexto_reporte`, `placa`, `motivo`) |
| `reporte_purgado` | `trg_reportes_emitir_custodia` | sistema | reporte | `{}` |

Los hechos de la ingesta (`reporte_creado`, `expediente_asignado`, `evidencia_recibida`, `analisis_encolado`) los emiten triggers AFTER INSERT, no la función que inserta. Es la única forma de que el ciudadano no necesite EXECUTE sobre `emitir_custodia`: con ese permiso podría escribir eventos arbitrarios en su propia cadena. Como consecuencia, cualquier INSERT en `reportes`, `evidencias` o `analisis` —venga de la API, de una migración o de una sesión de `psql`— queda registrado; ningún camino de ingesta puede saltarse la cadena.

---

## 8. La cola de análisis

La cola es la propia tabla `public.analisis`. No hay broker ni extensión de mensajería: una corrida `pendiente` cuyo `disponible_en` ya pasó **es** un mensaje, y tomarla es un `select … for update skip locked limit 1`.

| propiedad | cómo se cumple |
|---|---|
| **Atomicidad con el write-first** | La corrida nace en la misma transacción que `reportes` y `evidencias` dentro de `crear_reporte()`. Si la ingesta hace rollback, no hay trabajo fantasma en ninguna parte. El mensaje y el trabajo son la misma fila: no pueden desincronizarse |
| **Un trabajo, un worker** | `tomar_analisis()` bloquea el candidato con `FOR UPDATE SKIP LOCKED` y lo actualiza en la misma transacción; dos workers nunca reciben la misma fila. Solo entrega corridas con `consumidor = 'worker'` (§8.1) |
| **Posesión** | La corrida tomada es del par (`worker_id`, `intento`). Latir, completar, reintentar y marcar incompleta reciben ese par y, si la fila ya no es suya, latir devuelve `false` y las demás fallan con `analisis_posesion_perdida` sin cambios (§7.2): varios workers pueden operar a la vez sin que uno cierre el intento de otro |
| **Apagado ordenado** | `liberar_analisis(id, worker_id, intento)` devuelve la corrida propia a `pendiente`, disponible ya y sin consumir el intento; es la única vía de `en_proceso` → `pendiente` |
| **Orden** | `order by prioridad, disponible_en` sobre el índice parcial `analisis_cola_idx where estado = 'pendiente'` |
| **Idempotencia** | `unique (reporte_id, version)`: reintentar reabre la misma fila con `intento + 1`; solo devolver un reporte crea la versión N+1 |
| **Backoff** | `reintentar_analisis()` deja la fila `pendiente` con `disponible_en = now() + 60 · 2^intento` s (120 s, 240 s); es una columna, no un reencolado. Al agotar `max_intentos` (3), el reporte pasa a `error_analisis` y la corrida se queda como cola de mensajes muertos con su `error_codigo`. Con `neurocnt_ejecucion_no_tomada` y el subtrabajo NeuroCNT vivo, la espera llega al vencimiento de su lease y la primera de una racha no consume el intento (§7.2) |
| **Incompleto vs fallido** | `marcar_analisis_incompleto_definitivo()` para fallos determinísticos de CA5; `reintentar_analisis()` para fallos transitorios. `fallido` es una excepción del worker. Ambos emiten `analisis_fallido`; el payload los distingue |
| **Latido** | `latir_analisis()` cada pocos segundos; el job `analisis_recuperar_colgados` (cada 5 min) reintenta lo que lleva 10 min sin latido con `error_codigo = worker_sin_latido`, tomando las filas con `FOR UPDATE SKIP LOCKED`. El subtrabajo NeuroCNT tiene su propio lease de 10 min y su job, `neurocnt_recuperar_colgados` |
| **Límites por rol** | `statement_timeout` de 15 s para `qtpillo_api` y de 60 s para `qtpillo_worker` y `qtpillo_simulador`; `idle_in_transaction_session_timeout` de 60 s para los tres (`alter role … set`, aplicado al iniciar sesión). Una transacción puede fijar el suyo con `set local` / `set_config(…, true)` |
| **Perfil estampado al encolar** | `trg_encolar_analisis` fija `perfil_ejecucion_id` con el vigente en ese instante; la corrida usa **ese** perfil aunque después se publique otro. Si no había vigente, queda null y `tomar_analisis()` lo resuelve o falla con `sin_perfil_vigente`: la ingesta nunca falla por configuración, el worker sí |
| **El worker no toca `estado`** | No tiene INSERT; su UPDATE directo se limita a `pipeline_version` y `origen_dato` (grant por columna; el origen solo puede pasar a `real`), y declara el origen con `declarar_origen_analisis()`. Tomar, latir, reintentar, cancelar y cerrar pasan por funciones SECURITY DEFINER; el cierre, `completar_analisis()`, exige `en_proceso` y el trigger exige score |
| **Trazabilidad** | `analisis_encolado`, `analisis_iniciado`, `analisis_completado`, `analisis_fallido`, `analisis_reintentado` en la cadena; `analisis_etapas` con latencias y motivos de omisión |
| **Cancelación** | `cancelar_analisis()` desde cualquier estado no terminal |

Secuencia típica del worker: `tomar_analisis('w-1')` → descargar y validar originales → generar y fijar los embeddings CA5 faltantes con `fijar_embedding_ca5` → consultar `buscar_near_duplicates_ca5` → bucle de etapas con `latir_analisis(id, 'w-1', intento)` (con `false`, abandonar la corrida) → persistir y completar con `completar_analisis(id, 'w-1', intento)` (§9.2). Ante excepción transitoria: `reintentar_analisis(id, 'codigo', mensaje, false, 'w-1', intento)`. Ante revisión, dimensión o conflicto determinístico: `marcar_analisis_incompleto_definitivo(id, 'codigo', mensaje, 'w-1', intento)`. Al recibir SIGTERM: `liberar_analisis(id, 'w-1', intento)`.

### 8.1 Corridas reservadas para el simulador

El simulador (`services/simulador`) ejerce los mismos triggers que el worker sin consumir trabajo real ni usar su credencial (DA-27, DA-28). La cola distingue quién toma cada corrida con `analisis.consumidor`:

| pieza | garantía |
|---|---|
| Reserva | `reservar_analisis_simulacion(p_analisis_id)`: solo A (`42501 reservar_analisis_simulacion_no_autorizado`); la corrida debe existir (`P0002 analisis_inexistente`) y estar `pendiente` con `consumidor = 'worker'` (`22023 analisis_no_reservable`). Fija `consumidor = 'simulador'` y `origen_dato = 'simulado'` y audita `analisis.reservado_simulacion` |
| Guarda de la columna | `trg_analisis_consumidor_guardia`: `consumidor` solo pasa de `worker` a `simulador` con la corrida `pendiente` y no vuelve (`analisis_consumidor_inmutable`); una corrida reservada es siempre `simulado` (`analisis_simulada_no_real`) |
| Toma | `tomar_analisis()` ignora las reservadas. `tomar_analisis_simulado(p_simulador_id)` solo toma reservadas, con la misma lógica (`SKIP LOCKED`, perfil, `sin_perfil_vigente`); exige `p_simulador_id ~ '^[a-z0-9_-]{3,40}$'` (`22023 simulador_id_invalido`) y fija `worker_id = 'simulador:<id>'`. Índice `analisis_cola_simulador_idx` |
| Resto del ciclo | `latir_analisis_simulado`, `completar_analisis_simulado`, `reintentar_analisis_simulado` y `marcar_analisis_incompleto_simulado` exigen `consumidor = 'simulador'` (`42501 analisis_no_simulado`) y delegan en la función base. El simulador no tiene EXECUTE sobre las funciones base de la cola |
| Escritura | Políticas `<tabla>_<op>_simulador` con los predicados `app_analisis_simulado(analisis_id)` (corrida reservada `en_proceso`) y `app_reporte_en_simulacion(reporte_id)`: etapas, clasificaciones `vlm` y `motor_reglas`, contexto `simulado`, derivadas `redactada` y `miniatura`, señales, scores por evidencia y score; UPDATE de `analisis.pipeline_version` y de `reportes.clasificacion_vigente_id`; `auditoria_log` con `actor_tipo = 'sistema'` |
| Primera barrera | `trg_aa_simulador_guardia` (BEFORE INSERT en `analisis_etapas`, `clasificaciones`, `contexto_reporte`, `evidencias`, `senales_antifraude`, `scores_evidencia` y `scores`; SECURITY INVOKER) devuelve `42501 simulador_fuera_de_reserva`. Los triggers de coherencia son SECURITY DEFINER y corren antes que el `WITH CHECK` de la RLS: sin esta guarda, su mensaje describiría una corrida ajena. El prefijo `aa` la ordena primera |
| Lectura | Los 11 catálogos que lee el worker (`<catalogo>_select_simulador`), `antifraude.perfil_por_id()`, sus corridas y los resultados de ellas, y las evaluaciones `simulado`. Registra métricas con `registrar_evaluacion_corrida()` solo con `origen_dato = 'simulado'` y no ejecuta `evaluaciones_serie()` ni `evaluaciones_ultima()` |
| Fuera de su alcance | `decisiones`, `sellos_tiempo`, `clientes_integracion`, `configuraciones`, la cadena de custodia, los originales (sin EXECUTE de `registrar_acceso_evidencia()`) y las políticas de Storage. Sube las derivadas sintéticas con `service_role` solo contra la API de Storage (DA-35) |

Una corrida reservada que se devuelve con una decisión crea la versión N+1 con el `consumidor` por defecto, `worker` (§17).

---

## 9. El motor y la base

### 9.1 Qué lee el worker

| lectura | función o tabla | para qué |
|---|---|---|
| El perfil fijado en la corrida | `antifraude.perfil_por_id(perfil_ejecucion_id)` | Pipeline (orden de etapas, compuertas, `near_dup_umbral`, `phash_hamming_max`, `minimo_senales`, `familias_obligatorias`), pesos de dos niveles, umbrales y vetos por señal, bandas, regla de agregación, modelos por etapa. **Única** lectura de configuración; la corrida usa el `perfil_ejecucion_id` que devolvió `tomar_analisis()` |
| El catálogo de señales | `antifraude.senales_catalogo` | Familia, ámbito, tipo de valor, dirección, normalización, `params_default`, política, `explicacion_plantilla`, condición |
| El reporte y sus evidencias | `reportes`, `evidencias` (SELECT total para W) | Metadatos (`origen_captura`, GPS, precisión, `capturado_en`, `cliente_version`, `fingerprint_dispositivo`), rutas de Storage, hashes |
| Los originales | Storage con `service_role` (única lectura de Storage sin política) | Las imágenes |
| Vecinos de duplicados CA5 | `antifraude.buscar_near_duplicates_ca5(evidencia_id, modelo, perfil, revision, limite)` después de confirmar el checkpoint | Señal `embedding_near_dup`; `buscar_near_duplicates` sin sufijo permanece para perfiles históricos |
| Catálogos | `ciudades`, `reglas_pico_placa`, `dias_no_habiles`, `infracciones`, `infraccion_literales`, `modelos_ia` | Motor de reglas y validación del VLM |
| Sellos pendientes | `sellos_tiempo where estado = 'pendiente'` | Confirmar sellos |

### 9.2 Qué escribe y en qué orden

El orden importa porque los triggers de coherencia verifican cada fila contra las que ya existen.

| # | escritura | tabla | garantía del trigger |
|---|---|---|---|
| 1 | Una fila por etapa, con `orden`, `estado`, `modelo_id`, tiempos, `motivo_omision`, `senales_omitidas` | `analisis_etapas` | omitida ⇔ motivo |
| 2 | Contexto del mundo | `contexto_reporte` (INSERT o UPDATE) | |
| 3 | Derivadas: redactada, miniatura, mapas forenses (objeto en `evidencias-derivadas` con `service_role` y fila) | `evidencias` | bucket/tipo coherentes; emite `evidencia_derivada_creada` |
| 4 | Datos del original: `phash`, `exif_saneado`, `c2pa`, `detecciones`, `regiones_redactadas`, `integridad_verificada_en` | `evidencias` (UPDATE) | write-once de las columnas probatorias |
| 5 | Vector, mediante `fijar_embedding_ca5` append-only | `antifraude.evidencia_embeddings` | dimensión 768, revisión exacta y una fila por evidencia/modelo |
| 6 | Vehículos detectados, placa, RUNT | `vehiculos_reporte` | un objetivo; lista blanca RUNT |
| 7 | **Todas** las señales, por evidencia (las de ámbito reporte replicadas), con `peso_nominal`, `peso` renormalizado, `puntaje`, `confianza`, `explicacion`, `detalle` | `antifraude.senales_antifraude` | `senales_antifraude_coherente` |
| 8 | Un score por evidencia | `antifraude.scores_evidencia` | los 8 puntos de `scores_evidencia_coherente` |
| 9 | El score del reporte | `antifraude.scores` | los 8 puntos de `scores_coherente`; emite `score_calculado`; fija `score_vigente_id` |
| 10 | Clasificaciones `motor_reglas` y `vlm` | `clasificaciones` | esquemas `motor_reglas.v1` y `vlm_salida.v1`; emite `clasificacion_generada` |
| 11 | Cierre | `analisis`: `declarar_origen_analisis(id, 'real')` apenas la corrida conoce sus fuentes, UPDATE de `pipeline_version` y `completar_analisis(id)` | exige `en_proceso` y score; limpia el error del intento anterior; mueve el reporte |

Todo lo que el worker escribe en `antifraude.*` y en las tablas del pipeline lo lee, además del backoffice, el rol de integración `qtpillo_api` (solo SELECT) para servir `consultar_expediente`, `listar_reportes` y `estadisticas`; la minimización hacia el cliente externo (placa enmascarada, sin autor) la aplica `packages/dominio` sobre lo que esas políticas dejan ver.

### 9.3 Lo que verifica cada trigger de `antifraude`

**`scores_evidencia_coherente`** (BEFORE INSERT en `scores_evidencia`), en este orden:

| # | comprobación | excepción |
|---|---|---|
| 0 | La corrida existe, tiene perfil, y la evidencia pertenece a su reporte | `analisis_inexistente`, `analisis_sin_perfil`, `scores_ev_evidencia_ajena` |
| 1 | `score <= score_bruto` (comprobado antes que el CHECK para que el mensaje sea el correcto) | `score_mayor_que_bruto` |
| 2 | `decision_umbral = banda_score(score, umbral_bajo, umbral_alto)` con las bandas del perfil de la corrida; la banda es la del score **final** | `score_banda_incoherente` |
| 3 | Sin vetos, `score = score_bruto`; con vetos, `score = min(score_bruto, min(tope_score))` | `score_sin_veto_distinto`, `score_veto_incoherente` |
| 4 | `senales_evaluadas` = número de filas `evaluada` de esta evidencia en esta corrida | `senales_evaluadas_incoherente` |
| 5 | `abs(score_bruto − Σ contribucion) <= 0.05` | `score_bruto_incoherente` |
| 6 | `abs(Σ peso − 1) <= 0.001` sobre las evaluadas | `pesos_no_renormalizados` |
| 7 | Piso de señales: `n >= pipeline.minimo_senales` y cada `familias_obligatorias` tiene al menos una evaluada | `senales_insuficientes` |
| 8 | Plagio: si hay señales `duplicado` evaluadas, `probabilidad_plagio = round((100 − min(puntaje)) / 100, 4)` (tolerancia 0,0001); si no, debe ser null | `plagio_sin_senales`, `plagio_ausente`, `plagio_incoherente` |

**`scores_coherente`** (BEFORE INSERT en `scores`):

| # | comprobación | excepción |
|---|---|---|
| 0 | La corrida existe y `reporte_id` es el suyo | `analisis_inexistente`, `score_reporte_incoherente` |
| 1 | `perfil_ejecucion_id` = el de la corrida | `score_perfil_incoherente` |
| 2 | `umbral_bajo`/`umbral_alto` = los del perfil | `score_bandas_incoherente` |
| 3 | Hay al menos un `scores_evidencia`; `score = min(score)` y `score_bruto = min(score_bruto)` por evidencia | `score_sin_evidencias`, `score_agregacion_incoherente` |
| 4 | `decision_umbral = banda_score(score, umbral_bajo, umbral_alto)` | `score_banda_incoherente` |
| 5 | `evidencia_determinante_id` no es null y su score es el mínimo | `evidencia_determinante_incoherente` |
| 6 | `probabilidad_plagio = max(probabilidad_plagio)` por evidencia (null si todas null) | `plagio_agregacion_incoherente` |
| 7 | `probabilidad_fraude` solo si el perfil tiene `calibracion_id` | `probabilidad_sin_calibracion` |
| 8 | `revision_sugerida = (n > 1 and avg(score) − min(score) > regla_agregacion.divergencia_max_puntos)` | `revision_sugerida_incoherente` |

### 9.4 Regla de agregación «mínimo con consenso»

`score_reporte = min(score_evidencia)`: el reporte vale lo que su foto menos confiable. `score_bruto_reporte = min(score_bruto_evidencia)`. Si hay más de una evidencia y `promedio − mínimo > divergencia_max_puntos` (25 en el perfil de arranque), `revision_sugerida = true`: las fotos no se ponen de acuerdo y una persona debe mirar. Un veto en cualquier evidencia veta el reporte (porque baja su mínimo). `evidencia_determinante_id` es la que fijó el mínimo. `probabilidad_plagio` del reporte es el máximo entre evidencias. La regla está en `perfiles_ejecucion.regla_agregacion` (`agregacion_multiimagen.v1`) y es la única admitida (`metodo: minimo_con_consenso`).

### 9.5 Política de señales y su efecto

| política | qué puede hacer con el score | restricciones que la base impone |
|---|---|---|
| `bloqueante` | Pesa y puede **vetar** llevando el score por debajo de `umbral_bajo` (descartar) | Su veto en `umbrales_senales` debe tener `tope_score < umbral_bajo` (`veto_bloqueante_tope_alto`). Si no puede calcularse, la corrida termina `incompleta` y se reintenta |
| `degradante` | Pesa y como mucho **fuerza revisión** | Su veto debe tener `tope_score >= umbral_bajo` (`veto_degradante_tope_bajo`). Si no puede calcularse, se omite con motivo, se renormaliza y se traza |
| `informativa` | Se mide y se muestra al validador; **pesa 0 y nunca veta** | Su peso efectivo familia × señal debe ser 0 (`pesos_senal_informativa`); no admite veto (`veto_senal_informativa`) |

En el catálogo de arranque son bloqueantes `ia_generada_prob`, `moire_fft`, `trufor_prob`, `embedding_near_dup`, `phash_dup`, `hash_coincide` (la evidencia, por sí sola, prueba que la imagen no es una captura real de la escena); degradantes las de coherencia y procedencia (una sola incoherencia admite explicaciones inocentes); informativa `calidad_imagen`. Un veto solo se aplica si la `confianza` de la medición supera `regla_agregacion.confianza_minima_veto` (0,80 en el perfil de arranque); esa regla la aplica el motor y la base la recibe ya aplicada en `vetos_aplicados`.

### 9.6 Piso de señales, renormalización e identidades

- **Piso.** En perfiles históricos aplica `pipeline.minimo_senales` y sus familias obligatorias. En v7, `recaptura` se retira de `familias_obligatorias` y `moire_fft` de las compuertas: el shadow no puede bloquear, alterar el score ni impedir el cierre. El motor conserva la fila de trazabilidad con peso/contribución cero.
- **Renormalización.** `peso_nominal = peso_familia × peso_señal` del perfil. `peso = peso_nominal / Σ peso_nominal de las evaluadas de esta evidencia`, de modo que Σ `peso` = 1. Una señal omitida o fallida tiene `peso = 0`. Omitir no regala ni quita puntos.
- **Identidades por evidencia.** `score_bruto = Σ contribucion = Σ puntaje × peso`; `Σ contribucion = 100 − Σ penalizacion` porque los pesos efectivos suman 1. Las columnas `contribucion` y `penalizacion` son generadas.
- **Bandas.** `banda_score(score, umbral_bajo, umbral_alto)`: `< bajo` → `descartar`; `< alto` → `revisar`; si no, `aceptar`. Arranque 40/70. Los topes de veto (39 y 69) quedan por debajo de las bandas para que un empate nunca invierta la semántica.
- **`probabilidad_fraude`** solo con `calibracion_id` en el perfil; con el perfil heurístico de arranque queda null y el score 0-100 es un índice ordenado, no una probabilidad.

La fórmula de normalización de cada señal (rampa, escalón, identidad) y las 17 señales están en [`sistema-antifraude.md`](sistema-antifraude.md) §4 y §5; no se repiten aquí.

### 9.7 Ejemplo completo de una corrida

Este script pasa contra la base con el seed local (un reporte demo con una evidencia original) ejecutado con psql; los dos rechazos son errores esperados, por eso fija `ON_ERROR_STOP` en off. Caso: bruto 72, `embedding_near_dup` 0,96 ≥ 0,95 dispara un veto con tope 39, banda `descartar`.

```sql
\set ON_ERROR_STOP off
begin;
set local role qtpillo_worker;

select analisis_id from public.tomar_analisis('w-humo') \gset
select id as ev   from public.evidencias where tipo = 'original' limit 1 \gset
select id as m_ia  from public.modelos_ia where clave = 'detector-ia-siglip-dinov2' \gset
-- Histórico excluido de v7; el perfil vigente usa recaptura-qtpillo-fft-v1.
select id as m_rec from public.modelos_ia where clave = 'recaptura-fft-gb' \gset
select id as m_emb from public.modelos_ia where clave = 'embedding-dinov2-base' \gset
select id as m_ph  from public.modelos_ia where clave = 'hash-phash-imagehash' \gset
select perfil_id   from antifraude.perfil_vigente() \gset
select clave as perfil_clave from antifraude.perfiles_ejecucion where id = :'perfil_id' \gset

-- 7 señales: 6 evaluadas (pesos efectivos suman 1,00) y 1 omitida (peso 0, con motivo)
insert into antifraude.senales_antifraude
  (analisis_id, evidencia_id, familia, clave, valor, valor_bool, puntaje, confianza,
   peso_nominal, peso, umbral_aplicado, modelo_id, explicacion, detalle, estado_evaluacion, motivo_omision)
values
  (:'analisis_id', :'ev', 'ia_generada',  'ia_generada_prob',   0.40, null, 80,  0.9,  0.22,   0.25, 0.65, :'m_ia',  'ia',    '{"confianza":0.9}',  'evaluada', null),
  (:'analisis_id', :'ev', 'recaptura',    'moire_fft',          0.25, null, 90,  0.9,  0.18,   0.20, 0.55, :'m_rec', 'moire', '{}',                 'evaluada', null),
  (:'analisis_id', :'ev', 'hash_cliente', 'hash_coincide',      null, true, 100, 1.0,  0.06,   0.10, null, null,     'hash',  '{}',                 'evaluada', null),
  (:'analisis_id', :'ev', 'duplicado',    'embedding_near_dup', 0.96, null, 0,   0.98, 0.078,  0.15, 0.92, :'m_emb', 'dup',   '{"similitud":0.96}', 'evaluada', null),
  (:'analisis_id', :'ev', 'duplicado',    'phash_dup',          8,    null, 40,  0.9,  0.052,  0.10, 6,    :'m_ph',  'phash', '{"hamming":8}',      'evaluada', null),
  (:'analisis_id', :'ev', 'gps_hora',     'gps_en_ciudad',      null, true, 100, 1.0,  0.0385, 0.20, null, null,     'gps',   '{}',                 'evaluada', null),
  (:'analisis_id', :'ev', 'contexto',     'clima_coherente',    null, null, null, null, 0.035, 0,    null, null,     'clima no disponible', '{}',   'omitida',  'fuente_externa_no_disponible');

-- score de la evidencia: bruto = 80·0,25 + 90·0,20 + 100·0,10 + 0·0,15 + 40·0,10 + 100·0,20 = 72
-- veto: embedding_near_dup 0,96 >= 0,95 -> tope 39 -> score 39 -> descartar
-- plagio: 1 - min(0, 40)/100 = 1,0000
insert into antifraude.scores_evidencia
  (analisis_id, evidencia_id, score_bruto, score, decision_umbral, probabilidad_plagio,
   vetos_aplicados, senales_evaluadas, senales_omitidas, confianza_media)
values (:'analisis_id', :'ev', 72.00, 39.00, 'descartar', 1.0000,
        '[{"clave":"embedding_near_dup","valor":0.96,"umbral_veto":0.95,"tope_score":39,"operador":"gte"}]',
        6, '[{"clave":"clima_coherente","motivo":"fuente_externa_no_disponible"}]', 0.95);

-- rechazo 1: probabilidad_fraude con un perfil sin calibración -> probabilidad_sin_calibracion
savepoint sp1;
insert into antifraude.scores (analisis_id, reporte_id, perfil_ejecucion_id, score_bruto, score,
  umbral_bajo, umbral_alto, decision_umbral, revision_sugerida, evidencia_determinante_id,
  probabilidad_plagio, probabilidad_fraude, vetos_aplicados, senales_omitidas, agregacion, score_card)
select :'analisis_id', r.id, :'perfil_id', 72, 39, 40, 70, 'descartar', false, :'ev', 1.0, 0.61,
       format('[{"clave":"embedding_near_dup","evidencia_id":"%s","valor":0.96,"umbral_veto":0.95,"tope_score":39,"operador":"gte"}]', :'ev')::jsonb,
       '[]', format('{"metodo":"minimo_con_consenso","promedio":39,"divergencia":0,"revision_sugerida":false,"evidencia_determinante_id":"%s"}', :'ev')::jsonb, '{"version":3}'
  from public.reportes r;
rollback to sp1;

-- rechazo 2: score 45 que no es el mínimo por evidencia -> score_agregacion_incoherente
savepoint sp2;
insert into antifraude.scores (analisis_id, reporte_id, perfil_ejecucion_id, score_bruto, score,
  umbral_bajo, umbral_alto, decision_umbral, revision_sugerida, evidencia_determinante_id,
  probabilidad_plagio, vetos_aplicados, senales_omitidas, agregacion, score_card)
select :'analisis_id', r.id, :'perfil_id', 72, 45, 40, 70, 'revisar', false, :'ev', 1.0,
       '[]', '[]', format('{"metodo":"minimo_con_consenso","promedio":45,"divergencia":0,"revision_sugerida":false,"evidencia_determinante_id":"%s"}', :'ev')::jsonb, '{"version":3}'
  from public.reportes r;
rollback to sp2;

-- el score oficial correcto, con el score_card completo que exige score_card.v3
insert into antifraude.scores (analisis_id, reporte_id, perfil_ejecucion_id, score_bruto, score,
  umbral_bajo, umbral_alto, decision_umbral, revision_sugerida, evidencia_determinante_id,
  probabilidad_plagio, probabilidad_fraude, vetos_aplicados, senales_omitidas, agregacion, score_card)
select :'analisis_id', r.id, :'perfil_id', 72, 39, 40, 70, 'descartar', false, :'ev', 1.0, null,
       format('[{"clave":"embedding_near_dup","evidencia_id":"%s","valor":0.96,"umbral_veto":0.95,"tope_score":39,"operador":"gte"}]', :'ev')::jsonb,
       '[{"clave":"clima_coherente","motivo":"fuente_externa_no_disponible"}]',
       format('{"metodo":"minimo_con_consenso","promedio":39,"divergencia":0,"revision_sugerida":false,"evidencia_determinante_id":"%s"}', :'ev')::jsonb,
       format($j${"version":3,"score":39,"score_bruto":72,"decision_umbral":"descartar","umbral_bajo":40,"umbral_alto":70,
         "perfil_id":"%1$s","perfil_clave":"%3$s","calibrado":false,"probabilidad_plagio":1.0,"probabilidad_fraude":null,
         "revision_sugerida":false,"evidencia_determinante_id":"%2$s","senales_evaluadas":6,"senales_catalogo":17,
         "evidencias":[{"evidencia_id":"%2$s","orden":1,"score":39,"score_bruto":72,"decision_umbral":"descartar",
           "probabilidad_plagio":1.0,"senales_evaluadas":6,"confianza_media":0.95,
           "senales":[
             {"clave":"ia_generada_prob","familia":"ia_generada","estado_evaluacion":"evaluada","motivo_omision":null,"valor":0.40,"valor_bool":null,"puntaje":80,"confianza":0.9,"peso_nominal":0.22,"peso":0.25,"contribucion":20,"penalizacion":5,"umbral_aplicado":0.65,"modelo_id":"%4$s","explicacion":"ia","evidencia_salida_id":null},
             {"clave":"moire_fft","familia":"recaptura","estado_evaluacion":"evaluada","motivo_omision":null,"valor":0.25,"valor_bool":null,"puntaje":90,"confianza":0.9,"peso_nominal":0.18,"peso":0.20,"contribucion":18,"penalizacion":2,"umbral_aplicado":0.55,"modelo_id":"%5$s","explicacion":"moire","evidencia_salida_id":null},
             {"clave":"hash_coincide","familia":"hash_cliente","estado_evaluacion":"evaluada","motivo_omision":null,"valor":null,"valor_bool":true,"puntaje":100,"confianza":1.0,"peso_nominal":0.06,"peso":0.10,"contribucion":10,"penalizacion":0,"umbral_aplicado":null,"modelo_id":null,"explicacion":"hash","evidencia_salida_id":null},
             {"clave":"embedding_near_dup","familia":"duplicado","estado_evaluacion":"evaluada","motivo_omision":null,"valor":0.96,"valor_bool":null,"puntaje":0,"confianza":0.98,"peso_nominal":0.078,"peso":0.15,"contribucion":0,"penalizacion":15,"umbral_aplicado":0.92,"modelo_id":"%6$s","explicacion":"dup","evidencia_salida_id":null},
             {"clave":"phash_dup","familia":"duplicado","estado_evaluacion":"evaluada","motivo_omision":null,"valor":8,"valor_bool":null,"puntaje":40,"confianza":0.9,"peso_nominal":0.052,"peso":0.10,"contribucion":4,"penalizacion":6,"umbral_aplicado":6,"modelo_id":"%7$s","explicacion":"phash","evidencia_salida_id":null},
             {"clave":"gps_en_ciudad","familia":"gps_hora","estado_evaluacion":"evaluada","motivo_omision":null,"valor":null,"valor_bool":true,"puntaje":100,"confianza":1.0,"peso_nominal":0.0385,"peso":0.20,"contribucion":20,"penalizacion":0,"umbral_aplicado":null,"modelo_id":null,"explicacion":"gps","evidencia_salida_id":null},
             {"clave":"clima_coherente","familia":"contexto","estado_evaluacion":"omitida","motivo_omision":"fuente_externa_no_disponible","valor":null,"valor_bool":null,"puntaje":null,"confianza":null,"peso_nominal":0.035,"peso":0,"contribucion":0,"penalizacion":0,"umbral_aplicado":null,"modelo_id":null,"explicacion":"clima no disponible","evidencia_salida_id":null}],
           "vetos":[{"clave":"embedding_near_dup","valor":0.96,"umbral_veto":0.95,"tope_score":39,"operador":"gte"}],
           "omitidas":[{"clave":"clima_coherente","motivo":"fuente_externa_no_disponible"}]}],
         "agregacion":{"metodo":"minimo_con_consenso","promedio":39,"divergencia":0,"revision_sugerida":false,"evidencia_determinante_id":"%2$s"},
         "vetos":[{"clave":"embedding_near_dup","evidencia_id":"%2$s","valor":0.96,"umbral_veto":0.95,"tope_score":39,"operador":"gte"}],
         "omitidas":[{"clave":"clima_coherente","motivo":"fuente_externa_no_disponible"}]}$j$,
         :'perfil_id', :'ev', :'perfil_clave', :'m_ia', :'m_rec', :'m_emb', :'m_ph')::jsonb
  from public.reportes r;

-- cierre: telemetría por grant de columna; completar_analisis exige en_proceso y el trigger
-- exige el score, fija finalizado_en y mueve el reporte a descartado
select public.declarar_origen_analisis(:'analisis_id', 'real');
select public.completar_analisis(:'analisis_id');
reset role;

select a.estado, r.estado as reporte, r.score_vigente_id is not null as score_vigente,
       r.decision_final_en is not null as ancla
  from public.analisis a join public.reportes r on r.id = a.reporte_id;
-- completado | descartado | t | t
select secuencia, accion, actor_tipo from public.custodia_eventos order by secuencia;
-- 1 reporte_creado · 2 evidencia_recibida · 3 analisis_encolado · 4 estado_cambiado (recibido -> en_analisis)
-- 5 analisis_iniciado · 6 score_calculado (ia) · 7 estado_cambiado (en_analisis -> descartado) · 8 analisis_completado
-- (el cambio de estado del reporte ocurre dentro del trigger BEFORE de analisis, por eso precede al evento AFTER de la corrida)
select integra, eventos from public.verificar_cadena((select id from public.reportes));
-- t | 8
rollback;
```

### 9.8 Lo que el worker tiene prohibido

- Insertar en `decisiones` o llevar un reporte a `aprobado`, `rechazado` o `devuelto` (sin política, sin grant, y el trigger de transición lo rechaza).
- Escribir `estado` de `analisis` fuera de las funciones de §8: también el cierre pasa por `completar_analisis()`.
- Tomar corridas reservadas para el simulador: `tomar_analisis()` no las entrega.
- Escribir `reportes.score_vigente_id`, `numero_expediente`, `recibido_en`, `decision_final_en` (los fijan triggers).
- Calcular hashes de custodia o insertar eventos con hash propio (`custodia_encadenar` sobrescribe secuencia, hora, hash anterior y hash).
- Modificar columnas probatorias de `evidencias` o borrar filas (write-once).
- Insertar `probabilidad_fraude` con un perfil sin calibración.
- Insertar un score que no cuadre con sus señales (bruto, pesos, banda, veto, piso, plagio, agregación).
- Leer `configuraciones` por clave para componer la corrida pieza a pieza (lee el perfil).
- Leer `calibraciones`, `clientes_integracion.api_key_hash`, o cualquier tabla sin política SELECT para `qtpillo_worker`.
- Usar `service_role` fuera de Storage (leer originales, escribir derivadas) y del path de retención.
- Tener constantes de scoring (pesos, umbrales, bandas, orden de etapas) cableadas en el código.

---
## 10. Storage

Tres buckets privados, definidos por migración (`storage.buckets`, `on conflict do update`) y con políticas sobre `storage.objects`. El WORM del original no depende de que la aplicación se porte bien: depende de que **no existan** políticas de SELECT, UPDATE ni DELETE sobre `evidencias-originales` para ningún rol de cliente. Sin política, la RLS deniega; la ausencia es la garantía.

| bucket | `file_size_limit` | MIME | políticas | quién hace qué |
|---|---|---|---|---|
| `evidencias-originales` | 1 572 864 (1,5 MB) | jpeg, png, webp, heic | **Solo** `originales_insert_propia_carpeta` (INSERT, `authenticated`): `bucket_id = 'evidencias-originales'`, primer segmento de la carpeta = `auth.uid()`, exactamente dos niveles de carpeta, nombre de original `<uid>/<uuid>/<uuid>.(jpg|jpeg|png|webp|heic)` (el que generan la PWA y la API y exige `crear_reporte()`) y cuota disponible (`storage_cuota_originales_disponible()`) | C sube con su JWT (PWA). Nadie lee por política: la API emite una URL firmada con `service_role` **después** de `registrar_acceso_evidencia()`. W lee con `service_role`. Solo `ejecutar_retencion()` borra (Storage API vía `pg_net`) |
| `evidencias-derivadas` | 2 097 152 (2 MB) | jpeg, png, webp (png solo para el mapa forense, `evidencias_mime`) | `derivadas_select_autor` (SELECT por pertenencia: el objeto se une con su fila de `evidencias` `redactada` o `miniatura`, no purgada, de un reporte del autor; DA-05), `derivadas_select_validador` (SELECT, `app_es_validador()`) | W escribe y puede sobrescribir con `service_role` (son recomputables, no WORM); el simulador sube las sintéticas de sus corridas reservadas con `service_role` solo contra la API de Storage (DA-35). C lee la redactada y la miniatura de sus reportes, nunca el mapa forense (DA-04); V y A todas. El backoffice registra cada acceso con `registrar_acceso_evidencia()` antes de descargar con su JWT |
| `dataset` | 67 108 864 (64 MB) | jpeg, png, webp | **ninguna** | Invisible para cualquier cliente. Solo W y los scripts de evaluación con `service_role`. Techo igual al máximo configurable del límite por muestra (DA-38); la clave de cada objeto es el sha256 del contenido |

Ruta canónica: `<autor_uid>/<reporte_id>/<evidencia_id>[_sufijo].<ext>`, con sufijos `_redactada`, `_miniatura`, `_mapa_<modelo>` para las derivadas. La política de Storage comprueba carpeta y profundidad (cuando se sube, la fila del reporte todavía no existe); `crear_reporte()` cierra la igualdad exigiendo que toda `ruta_storage` cuelgue de `<auth.uid()>/<p_reporte_id>/`; el CHECK `evidencias_ruta_formato` acopla ruta e identidad. La lectura del autor sobre derivadas no depende de la ruta: se apoya en la fila de `evidencias`, así que sirve también la ruta con la que escribe el worker.

**Cuota de originales.** `storage_cuota_originales_disponible()` (SECURITY DEFINER, EXECUTE solo `authenticated`) cuenta los objetos vigentes (`storage_objeto_vigente()`) de la carpeta `<uid>/` del bucket creados en la ventana de `limites_ingesta` y admite otra subida mientras sean menos que `max_por_autor × max_fotos` (`limites_ingesta` × `limites_captura`): con la configuración sembrada, 10 × 3 = 30 originales por hora; sin configuración, 30 por 60 minutos. Sin sesión, false. La cuenta compara el nombre en collation `"C"` contra el intervalo `[<uid>/, <uid>0)`, que es exactamente la carpeta y lo sirve el índice `(bucket_id, name COLLATE "C")` de `storage.objects` (comprobado con EXPLAIN en el arnés con ese índice), y se corta en la cuota. Superada la cuota, Storage rechaza la subida como cualquier violación de política (403). Así una sesión no puede subir objetos sin crear reportes más deprisa de lo que crea reportes.

**Clips.** El bucket `evidencias-clips-originales` (32 MiB, `video/mp4` y `video/webm`) tiene una sola política, `clips_insert_propia_carpeta`: carpeta propia de dos niveles, nombre de clip `<uid>/<uuid>/<uuid>.(mp4|webm)` (el que genera la API) y cuota `storage_cuota_clips_disponible()`, 6 clips por hora por carpeta, el mismo cupo por sesión que el limitador de clips de la API (un clip pesa hasta veinte veces una foto). Sin SELECT, UPDATE ni DELETE, como los originales.

**Huérfanos.** `purgar_huerfanos_storage(p_lote default 1000)` pide a la Storage API (`pg_net`, `service_role_key` de Vault) el borrado de los objetos vigentes de más de **8 días** sin fila que los cite —originales sin fila en `evidencias`, clips sin fila en `reportes_clips` ni recibo de subida `api.clip_recibido` de los últimos 7 días y videos temporales sin solicitud vigente en `clips_videos_temporales`—, por antigüedad y hasta `p_lote` por llamada (`22023 lote_invalido` fuera de 1..10 000). Ocho días porque la API entrega un recibo de subida que vale 7 (`VIGENCIA_RECIBO`) y una cola offline con recibo vigente crea el reporte sin volver a subir: borrar antes haría fallar ese `crear_reporte()` con `evidencia_no_subida`; el día de margen cubre el reloj del cliente y el reintento. La URL lleva cada segmento de la ruta codificado (`url_codificar_segmento()`). Cada solicitud queda en `public.storage_purgas_huerfanos` (`bucket_id`, `nombre`, `solicitado_en`, `intentos`, `request_id`; RLS sin políticas ni grants de cliente; `nombre` empieza por el uid del autor, un identificador seudónimo, y la fila se borra a los 30 días en la misma función), y un objeto ya solicitado no se vuelve a pedir en 24 h: uno que la Storage API no borra no ocupa el lote de las corridas siguientes, y un fallo al pedir un objeto no detiene a los demás. La ejecuta el job horario `storage_huerfanos_purgar` y también `ejecutar_retencion()`.

Sin política UPDATE no hay upsert: una segunda subida al mismo nombre falla en lugar de reemplazar el original. Sin política SELECT, todo acceso al original queda registrado (`evidencia_accedida` + `auditoria_log`) antes de que exista el enlace, y el enlace vive 60 segundos. Las derivadas sí tienen SELECT por política, y en el backoffice su acceso queda registrado igual: `registrar_acceso_evidencia()` se llama antes de pedir el binario.

---

## 11. Matriz RLS

RLS está habilitada en las 76 tablas (67 en `public` —incluidas `retroalimentaciones` (lote 140), `exportaciones_entrenamiento` y `casos_entrenamiento_exportados` (lote 144), `avisos_salientes` y `avisos_intentos` del aviso saliente, lote 116, y `avisos_intervenciones_manuales`, lote 118— y 9 en `antifraude`, verificado en el arnés); esta matriz cubre las tablas de este documento y la de las 14 tablas de NeuroCNT está en [neurocnt.md](neurocnt.md). **Celda vacía = denegado**: no existe política, y sin política la RLS deniega. Las columnas son roles de PostgreSQL y de aplicación: `anon` (P), `authenticated` con rol C, V, A (según `perfiles.rol`), `qtpillo_worker` (W), `qtpillo_api` (I) y `qtpillo_simulador` (Sim). `S` (postgres, SECURITY DEFINER, pg_cron) no aparece porque no está sujeto a RLS. Notación en las celdas: `S` = SELECT, `I` = INSERT, `U` = UPDATE, `D` = DELETE; un sufijo aclara el alcance.

| tabla | P (anon) | C (ciudadano) | V (validador) | A (administrador) | W (worker) | I (`qtpillo_api`) | Sim (`qtpillo_simulador`) |
|---|---|---|---|---|---|---|---|
| `perfiles` | | S propio · U propio (alias) | S todos | S todos · U todos (rol); UPDATE solo de `alias` y `rol` | | S | |
| `avisos_legales` | S | S | S | S · I · U | S | S | S |
| `infracciones` | S | S | S | S; escribe solo por `publicar_corpus_cnt()` | S | S | S |
| `infraccion_literales` | S | S | S | S; escribe solo por `publicar_corpus_cnt()` | S | S | S |
| `parametros_anuales` | S | S | S | S · I · U | S | S | S |
| `valores_comparendo` | S | S | S | S · I · U | S | S | S |
| `ciudades` | S | S | S | S · I · U | S | S | S |
| `reglas_pico_placa` | S | S | S | S · I · U | S | S | S |
| `dias_no_habiles` | S | S | S | S · I · U | S | S | S |
| `modelos_ia` | S | S | S | S · I · U | S | S | S |
| `configuraciones` | | | S | S; escribe solo por `publicar_configuracion()` | S | | |
| `politicas_retencion` | | S (no anónimo) | S | S · I · U | S | | |
| `reportes` | | S propios; inserta solo por `crear_reporte()` | S | S | S · U solo `clasificacion_vigente_id` | S | S · U `clasificacion_vigente_id` (en simulación) |
| `evidencias` | | S propias salvo `mapa_forense`; los originales entran solo por `crear_reporte()` | S | S | S · I derivadas · U | S | S · I `redactada`, `miniatura` (en simulación) |
| `sellos_tiempo` | | S de sus reportes | S | S | S · I · U | S; inserta por `solicitar_sello_expediente()` | |
| `analisis` | | la corrida v1 la crea `crear_reporte()` | S | S | S · U solo `pipeline_version`, `origen_dato` | S | S reservadas · U `pipeline_version` |
| `analisis_etapas` | | | S | S | S · I · U | S | S · I · U (reservadas en proceso) |
| `clasificaciones` | | | S | S | S · I (vlm, motor_reglas) | S | S · I (vlm, motor_reglas; reservadas en proceso) |
| `vehiculos_reporte` | | S propios | S | S | S · I · U | S | |
| `contexto_reporte` | | S propio | S | S | S · I · U | S | S · I (`simulado`, en simulación) |
| `decisiones` | | | S; escribe solo por la API | S; escribe solo por la API | | S; inserta solo por `registrar_decision_api()` | |
| `retroalimentaciones` | | | escribe por `registrar_retroalimentacion()` y lee por `retroalimentaciones_reporte()` | ídem | | | |
| `exportaciones_entrenamiento`, `casos_entrenamiento_exportados` | | | | | escribe y lee solo por las funciones de exportación | | |
| `custodia_eventos` | | S de sus reportes: 7 acciones sin análisis y sus propios accesos | S | S | S; emite por `emitir_custodia()` | S | |
| `auditoria_log` | | | S con `reporte_id` (por columna, sin `ip`, `user_agent`, `actor_id`, `detalle`) | S todo (por columna, ídem) | | S · I | I (`actor_tipo = 'sistema'`) |
| `auditoria_rechazos_agregados` | escribe solo por `verificar_expediente()` | | | | | | |
| `claves_firma` | S | S | S | S; escribe solo por `registrar_clave_firma()` | S | S | S |
| `dataset_muestras` | | | S | S · I · U · **D** | S · I · U | S (5 columnas, muestras con reporte) | |
| `dataset_versiones` | | | S | S; cambia por funciones | S | | |
| `dataset_distribucion` | | | S | S | S · I · U | | |
| `dataset_proveedores_remotos` | | | | sin política ni GRANT (solo `service_role`) | | | |
| `dataset_transferencias` | | | | sin política ni GRANT (solo `service_role`) | | | |
| `dataset_retiros` | | | S | S | S · I | | |
| `dataset_retiros_version` | | | S | S | S · I | | |
| `clientes_integracion` | | | | S; escribe por RPC | | | |
| `evaluaciones_corridas` | | | S | S; escribe por RPC | S | S | S (`simulado`) |
| `evaluacion_resultados` | | | S | S; escribe por RPC | S | S | S (`simulado`) |
| `eventos_uso` | escribe solo por `registrar_eventos_uso()` | | lee agregado por `metricas_uso()` | lee agregado por `metricas_uso()` | | | |
| `estadisticas_publicas_instantaneas` | lee la última por `estadisticas_publicas()` | lee la última por `estadisticas_publicas()` | ídem | ídem | | | |
| `territorios`, `fuentes_geograficas` | | | lee por las funciones del mapa territorial | lee por las funciones del mapa territorial | | | |
| `antifraude.senales_catalogo` | S | S | S | S · I · U | S | S | S |
| `antifraude.calibraciones` | | | S | S · I · U | | | |
| `antifraude.calibracion_senales` | | | S | S · I · U | | | |
| `antifraude.perfiles_ejecucion` | | | S | S; escribe solo por `crear_borrador_perfil()` y `publicar_perfil()` | S | | |
| `antifraude.perfil_modelos` | | | S | S; escribe solo por `crear_borrador_perfil()` | S | | |
| `antifraude.senales_antifraude` | | | S | S | S · I | S | S · I (reservadas en proceso) |
| `antifraude.scores_evidencia` | | | S | S | S · I | S | S · I (reservadas en proceso) |
| `antifraude.scores` | | | S | S | S · I | S | S · I (reservadas en proceso) |
| `antifraude.evidencia_embeddings` | | | S | S | S · I | | |

Nombres de las 226 políticas de `public` y `antifraude` (incluidas las seis de lectura de `avisos_salientes` y `avisos_intentos` y las tres de `avisos_intervenciones_manuales`) (verificado en el arnés y en `qtpillo-development`; incluye las de NeuroCNT; `storage.objects` suma tres más): `<tabla>_<operacion>_<alcance>` con alcance `publico`, `cuenta`, `propio`, `backoffice`, `validador`, `admin`, `worker`, `api`, `simulador`. Ejemplos: `reportes_select_propio`, `reportes_select_backoffice`, `reportes_select_worker`, `reportes_select_api`, `reportes_update_worker`, `decisiones_select_backoffice`, `auditoria_log_select_validador`, `auditoria_log_insert_api`, `dataset_muestras_delete_admin`, `senales_antifraude_insert_worker`, `perfiles_ejecucion_select_backoffice`. Diez de las 11 tablas de lectura pública comparten el patrón `<tabla>_select_publico`, `<tabla>_insert_admin`, `<tabla>_update_admin`; `claves_firma` solo tiene `claves_firma_select_publico` y `claves_firma_select_simulador`, porque se escribe únicamente por `registrar_clave_firma()`, y `configuraciones`, `perfiles_ejecucion` y `perfil_modelos` solo tienen `<tabla>_select_backoffice` y `<tabla>_select_worker` (DA-17); `decisiones` solo tiene `decisiones_select_backoffice` y `decisiones_select_api`, porque se escribe únicamente por `registrar_decision_api()` y `registrar_decision_mcp()` (DA-22, DA-50). Las 14 tablas del expediente comparten `<tabla>_select_api`: el rol de integración es de solo lectura y su única escritura es `auditoria_log_insert_api`; `dataset_muestras_select_api` le abre las muestras vinculadas a un reporte, solo en las cinco columnas que leen las vistas de métricas; no toca `clientes_integracion` (solo pasa por `autenticar_cliente_integracion()`), ni la configuración sensible, ni los embeddings. Las 33 del simulador son 22 sobre el pipeline y las evaluaciones y 11 `<catalogo>_select_simulador`. Tres escrituras del worker usan otro orden de nombre: `dataset_distribucion_worker_write`, `dataset_retiros_worker_insert` y `dataset_retiros_version_insert_worker`.

### 11.1 Objetos que no son tablas

| objeto | quién |
|---|---|
| `storage.objects` | 3 políticas (§10) |
| Vistas | `security_invoker`: heredan la RLS. Grants en §5.10 |
| Funciones | EXECUTE por función en §7.1. `revoke all on all functions … from anon, authenticated` y re-concesión explícita del mínimo; `alter default privileges … revoke all on functions from public` para objetos futuros. Las diez del lote 99 revocan además a `service_role` y a los tres roles de conexión, y el bloque final de la migración comprueba el EXECUTE rol por rol |
| Tablas sin políticas | `eventos_uso`, `estadisticas_publicas_instantaneas`, `territorios`, `fuentes_geograficas`, `auditoria_rechazos_agregados`, `storage_purgas_huerfanos`, `retroalimentaciones`, `exportaciones_entrenamiento` y `casos_entrenamiento_exportados`: RLS activa, ninguna política y `revoke all` para todo rol de cliente (también la secuencia identity de `eventos_uso`); solo se alcanzan por sus funciones SECURITY DEFINER |
| Secuencias | `numero_expediente_seq` USAGE solo para `qtpillo_worker` (y el owner); las columnas identity no necesitan USAGE |
| Esquemas | USAGE sobre `public` y `antifraude` para `anon`, `authenticated`, `qtpillo_worker`, `qtpillo_api`, `qtpillo_simulador`; USAGE sobre `extensions` para `qtpillo_worker` (`20260928000100_90_grant_extensions_worker`), la misma superficie que Supabase da a `anon` y `authenticated`: sin ella el cast cliente `::extensions.vector` de `antifraude.fijar_embedding_ca5` falla con `42501` bajo su rol. `pg_net` vive en `net`, fuera de ese esquema |
| `qtpillo_api` | GRANT SELECT sobre las 14 tablas del expediente, `auditoria_log`, `evaluaciones_corridas` y `evaluacion_resultados`; INSERT sobre `auditoria_log`; SELECT sobre las siete vistas de métricas y `v_trazabilidad`, y sobre las columnas `reporte_id`, `categoria`, `etiqueta_fraude`, `codigo_esperado` y `placa_esperada` de `dataset_muestras`, que esas vistas leen como `security_invoker`; EXECUTE sobre `app_rol`, `app_es_validador`, `app_es_anonimo`, `autenticar_cliente_integracion` (solo este rol), `custodia_hash_canonico`, `custodia_payload_valido`, `dataset_calcular_hash`, `dataset_estado_corpus`, `evaluaciones_serie`, `evaluaciones_ultima`, `firmar_evento`, `neurocnt_url_permitida`, `registrar_acceso_evidencia`, `registrar_decision_api`, `registrar_decision_mcp`, `solicitar_sello_expediente`, `verificar_cadena`, `verificar_expediente` |
| `qtpillo_simulador` | SELECT sobre los 11 catálogos del worker, `reportes`, `evidencias`, `analisis`, `analisis_etapas`, `clasificaciones`, `contexto_reporte`, `evaluaciones_corridas`, `evaluacion_resultados` y las tres tablas de resultados de `antifraude`; INSERT sobre `evidencias`, `analisis_etapas`, `clasificaciones`, `contexto_reporte`, `auditoria_log` y las tres de resultados; UPDATE sobre `analisis_etapas`, `analisis (pipeline_version)` y `reportes (clasificacion_vigente_id)`; EXECUTE sobre `tomar_analisis_simulado`, los cuatro envoltorios `*_simulado`, `app_analisis_simulado`, `app_reporte_en_simulacion`, `antifraude.perfil_por_id` y `registrar_evaluacion_corrida`. Sin membresía en otros roles ni políticas de Storage |

### 11.2 Principios transversales

- **Grants y políticas son dos capas.** Una política permisiva sin GRANT no concede nada, y un GRANT sin política tampoco. El lote de grants empieza con `revoke all` sobre tablas, secuencias y funciones de los dos esquemas y concede el mínimo; la política decide qué filas.
- **El rol vive en `perfiles`.** `app_rol()` es SECURITY DEFINER para leer `perfiles` sin quedar atrapada en su propia RLS; las políticas la invocan como `(select app_rol())` para que PostgreSQL la evalúe una vez por sentencia (InitPlan). Null = denegación.
- **`is_anonymous` explícito.** `app_es_anonimo()` distingue la sesión anónima de la cuenta real; `politicas_retencion` exige cuenta real y ninguna sesión escribe en `auditoria_log`. `configuraciones`, `perfiles_ejecucion`, `perfil_modelos` y `perfil_por_id()` no dependen de `is_anonymous` sino del rol (V, A, W y, para `perfil_por_id()`, Sim; `perfil_vigente()` es solo de W), porque una sesión anónima que vincula un correo deja de ser anónima sin dejar de ser ciudadana.
- **Sin `force row level security`.** FORCE sometería al owner (`postgres`) a la RLS. Todas las funciones emisoras (`emitir_custodia`, `decisiones_aplicar`, `ejecutar_retencion`, `reconciliar_retencion`, `tomar_analisis`) son SECURITY DEFINER con owner `postgres`: si `postgres` no tuviera `BYPASSRLS`, FORCE rompería la cadena de custodia; si lo tiene (el caso en Supabase), FORCE es decorativo porque `BYPASSRLS` gana. La protección real la dan los triggers `custodia_inmutable`, `abortar_mutacion`, `auditoria_append_only` y `evidencias_write_once`, que se disparan para **todo** rol, incluido el owner y un rol con `BYPASSRLS`, que es precisamente lo que FORCE no consigue.
- **`qtpillo_worker`, `qtpillo_api` y `qtpillo_simulador` sin `BYPASSRLS`.** Cada acceso de los tres roles de conexión está en la matriz. Verificación: `select rolname, rolbypassrls from pg_roles where rolname in ('postgres', 'qtpillo_worker', 'qtpillo_api', 'qtpillo_simulador')`: `postgres` con `t` y los tres roles de conexión con `f`.
- **Tres roles de conexión, tres responsabilidades.** `qtpillo_worker` escribe el pipeline y nunca decide, ni escribe la cadena o la auditoría directamente; `qtpillo_api` lee el expediente para la integración, solicita sellos y solo escribe auditoría; `qtpillo_simulador` escribe resultados simulados solo en las corridas reservadas. Lo que tiene usuario detrás (ingesta, decisión, consulta del propio reporte) viaja con el JWT del usuario, no con ninguno de los dos.
- **El administrador no es omnipotente.** No tiene UPDATE sobre `reportes`, ni INSERT/UPDATE en las tablas de resultados, ni acceso a `custodia_eventos` distinto del SELECT. Devolver un reporte es una decisión registrada. Las operaciones sensibles (clientes de integración, perfiles, configuraciones, claves de firma, evaluaciones y reservas del simulador) pasan por RPC que exigen `app_es_administrador()` y auditan (DA-16, DA-17). Para `configuraciones`, `perfiles_ejecucion`, `perfil_modelos`, `claves_firma` y `clientes_integracion` esa RPC es la única vía: `authenticated` no tiene INSERT, UPDATE ni DELETE sobre ellas ni existe política de escritura, y la negación es de privilegio (`42501`), anterior a la RLS.
- **El ciudadano nunca ve el score ni el análisis.** Ni `scores`, ni `scores_evidencia`, ni `senales_antifraude`, ni `evidencia_embeddings`, ni `analisis_etapas`, ni `analisis`, `clasificaciones` o `decisiones`: su superficie es `mis_reportes()` (DA-03). El desglose señal por señal es el score: darle SELECT por PostgREST anularía la decisión. Tampoco a través de la cadena: `custodia_eventos_select_propio` limita al autor a `reporte_creado`, `evidencia_recibida`, `analisis_encolado`, `analisis_iniciado`, `analisis_completado`, `estado_cambiado` y `decision_registrada`, más sus propios `evidencia_accedida`; `score_calculado` y `clasificacion_generada` solo los leen V, A, W e I.

### 11.3 La ingesta de una sesión entra solo por `crear_reporte()`

`authenticated` y `anon` no tienen INSERT sobre `reportes`, `evidencias` ni `analisis`, ni de tabla ni por columna, y esas tablas no tienen política de INSERT para sesiones. `crear_reporte()` (SECURITY DEFINER, §7.2) es la única puerta: exige sesión, fija el autor desde `auth.uid()`, valida entre 1 y 3 originales bajo `<uid>/<id>/`, comprueba la vía de los metadatos contra el origen e inserta la corrida v1 con los valores por defecto, en una sola transacción. Así un ciudadano no puede, por PostgREST, crear un expediente sin evidencias ni corrida, añadir originales a un reporte ya creado, ni reencolar, adelantar o reconfigurar una corrida. Las corridas N+1 (al devolver) las crea `decisiones_aplicar` (SECURITY DEFINER), y el perfil lo estampa el trigger AFTER INSERT de `analisis`, también como owner.

---

## 12. Retención y jobs

### 12.1 Políticas de retención

Las siete filas de `politicas_retencion`. La tabla tiene una columna `dias` y una `accion` por fila, así que una regla del tipo «anonimizar a los 90 días y borrar a los 365» se parte en dos filas.

| clave | tipo de dato | días | desde | acción | qué hace `ejecutar_retencion()` | base legal |
|---|---|---|---|---|---|---|
| `evidencia_original` | objeto Storage original | 90 | `decision_final` | `borrar_objeto` | Por cada original sin `purgado_en` ni `purga_request_id` cuyo reporte tenga `decision_final_en` vencido: emite `retencion_solicitada` (con `politica_id`, `politica`, `dias`, `sha256`), lanza `net.http_delete` a `/storage/v1/object/<bucket>/<ruta>` con el `service_role_key` de Vault y guarda `purga_request_id`. `reconciliar_retencion()` cierra el ciclo | Ley 1581/2012 art. 4 lit. g `[DEFAULT]` |
| `expediente` | reporte + derivados + contexto + placa + motivo | 365 | `decision_final` | `purgar_reporte` | Borra `contexto_reporte`, anula `vehiculos_reporte.placa`, anula `decisiones.motivo` (su hash ya está en la cadena; es la única mutación que admite `trg_decisiones_append_only`, §5.7), emite `retencion_datos_anonimizados` (objeto `politica_retencion`, payload `politica`, `dias`, `campos`), anula `descripcion_ciudadano`, redondea `ubicacion` a 3 decimales (~100 m: sigue situando el hecho, deja de señalar un punto), quita de `metadatos_captura` la marca y el modelo del teléfono (`metadatos_captura_anonimizados()`: `dispositivo.modelo`, `exif_escrito.make`/`model`, `campos.make`/`model` y su mención en `campos_completados`; el resto sigue cumpliendo el contrato), fija `purgado_en` y estado `purgado` (que emite `reporte_purgado`); `campos` del evento incluye `metadatos_captura`. El paso a `purgado` dispara además `trg_retroalimentacion_retencion`, que anula la placa corregida, el comentario y el contexto copiado de las retroalimentaciones con su propio `retencion_datos_anonimizados` (§5.7), y `trg_entrenamiento_retiro`, que pide el retiro total del caso del dataset de entrenamiento (§5.9) | Ley 1581/2012 art. 4 lit. g + caducidad del comparendo (Ley 769/2002 art. 161) `[DEFAULT]` |
| `pii_perfil` | alias del perfil | 30 | `ultimo_reporte_cerrado` | `anonimizar` | Para perfiles con alias, sin reportes abiertos y cuyo último `decision_final_en` (o `creado_en`) venció: `alias = null`, `anonimizado_en = now()`. La fila, el rol y la autoría permanecen | Ley 1581/2012 `[DEFAULT]` |
| `auditoria_ip_ua_anonimizar` | ip / user_agent de `auditoria_log` | 90 | `creado` | `anonimizar` | `ip = null`, `user_agent = null` en filas anteriores al plazo. Es la **única** mutación que `trg_auditoria_append_only` deja pasar sobre la tabla, y solo en el sentido de anular: el resto de columnas y el DELETE abortan | Ley 1581/2012 `[DEFAULT]` |
| `auditoria_ip_ua_borrar` | filas de `auditoria_log` | 365 | `creado` | `borrar_filas` | `delete` de filas anteriores al plazo (único DELETE sobre la tabla; ningún rol de aplicación tiene grant DELETE) | Ley 1581/2012 `[DEFAULT]` |
| `reporte_descartado` | reportes en estado `descartado` | 30 | `estado_cambiado` | `purgar_reporte` | Misma purga que `expediente` (con su `retencion_datos_anonimizados`), anclada en `estado_cambiado_en` | principio de minimización, L07 `[DEFAULT]` |
| `avisos_salientes` | avisos salientes, sus intentos e intervenciones manuales | 365 | `creado` | `borrar_filas` | Borra por lotes los avisos de más de 365 días con sus intentos y sus intervenciones (los dos registros append-only lo admiten solo a la retención). Al purgar un expediente, sus avisos ya pierden la placa, el hash y la firma del cuerpo (`expediente` y `reporte_descartado`) | Ley 1581/2012 art. 4 lit. g; mismo plazo que el expediente que notifican `[DEFAULT]` |

Las ramas `pii_perfil`, `auditoria_ip_ua_anonimizar` y `auditoria_ip_ua_borrar` no dejan evento de custodia: la cadena es por reporte y esas acciones no pertenecen a ninguno.

Cada corrida procesa por lotes: hasta 500 filas por política de borrado de binarios, purga de expedientes y anonimización de perfiles, y hasta 20 000 por política de auditoría; lo pendiente lo continúa la corrida siguiente. Además, en cada corrida no simulada, `ejecutar_retencion()` pide el borrado de hasta 1000 **huérfanos de Storage** con `purgar_huerfanos_storage()`: objetos de `evidencias-originales` de más de 8 días (vigencia del recibo de subida más un día) sin fila en `evidencias` (lo que deja un `crear_reporte()` abortado después de subir el binario), clips de `evidencias-clips-originales` con la misma antigüedad sin fila en `reportes_clips` ni recibo de subida vigente y videos temporales sin solicitud vigente. El job horario `storage_huerfanos_purgar` hace lo mismo cada hora.

### 12.2 Los diez jobs

| job (`cron.job.jobname`) | horario | sentencia | qué hace | qué borra |
|---|---|---|---|---|
| `retencion_diaria` | `15 3 * * *` (03:15 UTC diario) | `select public.ejecutar_retencion();` | Aplica las siete políticas activas y limpia huérfanos | Objetos originales (vía Storage API), campos identificables del expediente, alias, IP/UA, filas viejas de auditoría |
| `retencion_reconciliar` | `*/10 * * * *` | `select public.reconciliar_retencion();` | Lee `net._http_response` de cada `purga_request_id`; con 200/404 fija `purgado_en` y emite `retencion_evidencia_borrada` con el `sha256` | Nada: confirma |
| `analisis_recuperar_colgados` | `*/5 * * * *` | `select public.recuperar_analisis_colgados();` | Reintenta las corridas `en_proceso` sin latido en 10 min | Nada |
| `neurocnt_recuperar_colgados` | `*/5 * * * *` | `select public.recuperar_neurocnt_colgados();` | Cierra las ejecuciones NeuroCNT con el lease de 10 min vencido (`fallida_reintentable` o `fallida_definitiva`, `neurocnt_lease_expirado`) y los subtrabajos vivos de un análisis que ya no puede retomarlos (`neurocnt_analisis_cerrado`) (§7.2) | Nada: cierra llamadas y ejecuciones |
| `ping_actividad` | `0 */6 * * *` | `select public.ping_actividad();` | Inserta `sistema.ping` en `auditoria_log` para mitigar la pausa por inactividad del free tier | Nada. No es garantía formal: la actividad de pg_cron puede no contar como uso para el proveedor; el equipo visita el dashboard semanalmente |
| `estadisticas_publicas_refrescar` | `7 * * * *` (cada hora, al minuto 7) | `select public.calcular_estadisticas_publicas();` | Escribe la instantánea de las cifras públicas (§7.2, DA-66); solo lee el expediente y escribe en su propia tabla | Las instantáneas más antiguas que las 48 más recientes |
| `retencion_eventos_uso` | `45 3 * * *` (03:45 UTC diario) | `select public.retencion_eventos_uso();` | Aplica los 90 días de la medición de uso (DA-65); solo toca `eventos_uso` | Los eventos de uso de más de 90 días |
| `storage_huerfanos_purgar` | `35 * * * *` (cada hora, al minuto 35) | `select public.purgar_huerfanos_storage();` | Pide a la Storage API el borrado de hasta 1000 objetos huérfanos de más de 8 días, sin repetir un objeto en 24 h | Objetos de `evidencias-originales` sin fila en `evidencias`, de `evidencias-clips-originales` sin fila en `reportes_clips` y de `evidencias-videos-temporales` sin solicitud vigente |
| `mcp_oauth_purgar` | `23 * * * *` (cada hora, al minuto 23) | `select public.purgar_mcp_vencidos();` | Purga del broker OAuth del MCP y de las confirmaciones (§7.2) | Tokens, conexiones, códigos y clientes OAuth vencidos; confirmaciones vencidas no aplicadas |
| `auditoria_rechazos_purgar` | `55 3 * * *` (03:55 UTC diario) | `select public.purgar_rechazos_agregados();` | Retención de los contadores de consultas públicas sin resultado | Los minutos de `auditoria_rechazos_agregados` de más de 90 días |

Los diez corren como `postgres`; ningún rol de aplicación tiene EXECUTE sobre sus funciones. Los sellos de tiempo no tienen job: el worker consulta `sellos_tiempo` con `estado = 'pendiente'` directamente. Los jobs se registran con `cron.unschedule` previo a `cron.schedule`, así que reaplicar la migración no los duplica. Los 90 días de la medición de uso están fijados en `retencion_eventos_uso()`, no en `politicas_retencion`: cambiarlos exige una migración y una versión nueva de la política de privacidad, que los declara.

### 12.3 Qué sobrevive

`custodia_eventos` **nunca** se toca: ni `ejecutar_retencion()` ni `reconciliar_retencion()` la escriben salvo para añadir eventos (`retencion_solicitada`, `retencion_datos_anonimizados`, `retencion_evidencia_borrada`, `reporte_purgado`), y `custodia_inmutable` aborta cualquier DELETE «ni por retención». Tras purgar: `verificar_cadena()` sigue devolviendo `integra = true`; `evidencias.sha256_servidor` permanece (solo desaparece el binario y se fija `purgado_en`); `verificar_expediente()` sigue funcionando y marca `purgada = true` en cada evidencia; `avisos_legales` no se purga nunca; `perfiles` conserva la fila sin alias; `decisiones` conserva `accion`, `categoria_motivo` y el `hash_motivo` en la cadena. Lo que se pierde: el binario del original, la placa (también la corregida por el equipo), la descripción, el motivo en texto, los comentarios de la retroalimentación, el contexto (también el copiado en la retroalimentación), la ubicación precisa de `reportes.ubicacion` (queda redondeada a unos 100 m), la marca y el modelo de `metadatos_captura`, el alias, la IP y el user agent. La purga no alcanza, y por tanto conserva: `evidencias.exif_saneado` (GPS exacto, altitud, marca y modelo), `reportes.fingerprint_dispositivo`, `reportes.autor_id`, los resultados del análisis, las derivadas de `evidencias-derivadas` (la redactada muestra la placa del vehículo reportado) y `custodia_eventos.actor_id`, que forma parte del hash. Un expediente purgado sigue vinculado a una cuenta: no es anónimo. La Política de tratamiento de datos lo declara y la corrección pendiente está en [HANDOVER](../HANDOVER.md) §4 (SI-01).

---

## 13. Catálogos sembrados

Las migraciones de datos (19 a 24, la siembra del lote 37 y los territorios del lote 112) son idempotentes (`insert … on conflict do update`, o `do nothing` donde la fila es inmutable) con claves naturales explícitas. Regla de los seeds normativos: toda fila lleva fuente y estado de verificación; `verificado = true` solo tras cotejar el texto **oficial** (no prensa, no roadmap). `supabase/seed.sql` es solo demo local.

| migración | tabla | filas | contenido | marcadores |
|---|---|---|---|---|
| 19 | `parametros_anuales` | 1 | 2026: `smmlv = 1 750 905,00` (Decreto 1469/2025; Decreto 0159 del 19-feb-2026); `valor_smldv` generado = 58 363,50 | |
| 19 | `avisos_legales` | 1 | `2026-09-v1`: autorización de tratamiento de datos (Ley 1581/2012, Decreto 1377/2013) con qué se recoge, para qué, plazos, redacción de terceros, derechos y verificación pública | |
| 19 | `politicas_retencion` | 6 | §12.1 | `base_legal` con `[DEFAULT]` en las seis |
| 20 | `infracciones` | 5 | `C.02` mal estacionado (15 SMLDV), `C.03` bloquear calzada (15), `C.14` pico y placa (15, inmoviliza), `C.24` normas de motocicleta (15, inmoviliza), `B.03` placas ilegibles (8, inmoviliza); fuente Res. 3027/2010 | `verificado = false` en las cinco; el texto oficial de las descripciones lo carga el lote 91 |
| 20 | `infraccion_literales` | 19 | 13 de `C.02` (a-m), 5 de `C.14` (a-e), 1 de `C.24` (e) | el texto oficial y la cita por literal los carga el lote 91: 0 `PENDIENTE:`, 0 placeholders, 0 verificadas |
| 20 | `valores_comparendo` | 5 | Año 2026; `valor_teorico` null para que lo calcule el trigger (`cuantia_smldv × 58 363,50`); `C.24` con valores publicados (633 200 / 316 600 / 474 900, Resolución 3488 de 2025) | `C.24` con `verificado = false`; los cuatro aritméticos con `true` |
| 21 | `ciudades` | 3 | Medellín `05001` activa con caja envolvente del Valle de Aburrá (`limite_aproximado = true`); Bogotá `11001` y Cali `76001` sin polígono ni actividad | |
| 21 | `reglas_pico_placa` | 10 | Medellín 2026-II (03-ago a 31-dic), 05:00-20:00, lunes a viernes; carros por **último** dígito (1-7, 0-3, 4-6, 5-9, 2-8), motos por **primer** dígito con la misma rotación; exentos `electrico`, `hibrido` | `verificado = false` en las 10: la rotación es un marcador hasta cotejar el decreto; el motor escribe `regla_verificada = false` y nunca se sanciona automáticamente con una regla sin cotejar |
| 21 | `dias_no_habiles` | 18 | Festivos nacionales 2026 (`ciudad_id` null) | 5 de cálculo litúrgico con `PENDIENTE:` y `verificado = false`; 13 con Ley 51/1983 |
| 22 | `antifraude.senales_catalogo` | 17 | Las 17 señales con familia, etapa, ámbito, normalización, `params_default`, política, condición y plantilla: 6 bloqueantes (`ia_generada_prob`, `moire_fft`, `trufor_prob`, `embedding_near_dup`, `phash_dup`, `hash_coincide`), 10 degradantes, 1 informativa (`calidad_imagen`); `trufor_prob` y `splicing_prob` condicionales a la compuerta de splicing | `params_default` son valores de arranque; `v_calibracion_vigente.sin_calibrar = true` para las 17 |
| 23/63/66/77/89/146 | `modelos_ia` | 18 | Catálogo base de 11 modelos más `contexto-geotemporal-reporte`, `embedding-dinov2-base-f9e44c8`, `recaptura-qtpillo-fft-v1`, `innti-dev`, `deepseek-v4-flash-vision-exp`, la identidad separada `neurocnt-vlm-innti-dev` y la identidad del evaluador `neurocnt-evaluador-innti-dev`; el VLM visual declara `tipo=vlm` (prompt `neurocnt-percepcion.v3`) y el evaluador `tipo=llm` (prompt `neurocnt-evaluacion.v3`), ambos con prompt/revisión y parámetros cerrados, mientras `innti-dev` permanece `detector_ia` shadow | La identidad persistible es el UUID; la clave solo resuelve catálogo/benchmark. `20260925000100_86_retirar_deepseek_ia_generada` deja `deepseek-v4-flash-vision-exp` con `activo = false` y su proveedor con `autorizado = false`, sin borrar ninguna de las dos filas |
| 23 | `configuraciones` | 5 | Versión 1 de `umbrales_score` (40/70), `pesos_senales` (dos niveles, familias suman 1,00), `umbrales_senales` (normalización, umbral y veto por señal; topes 39 para bloqueantes, 69 para degradantes; `calibracion_id` null), `limites_captura` (1,5 MB, 2048 px, 3 fotos, 4 MIME), `pipeline` (16 etapas, `near_dup_umbral` 0,92, `phash_hamming_max` 6, compuerta de splicing, `minimo_senales` 6, `familias_obligatorias`) | `[DEFAULT]` en la descripción; `on conflict do nothing` (versión inmutable) |
| 24 | `antifraude.perfiles_ejecucion` + `perfil_modelos` | 1 + 12 | `perfil-2026-09-v1`: las cuatro configuraciones versión 1, sin calibración, regla `minimo_con_consenso` (divergencia 25, confianza mínima de veto 0,80), aprobado por `migracion`; 12 asignaciones de modelo por etapa (dos para `splicing`, dos para `duplicados`). Se crea en `borrador`, se asignan los modelos y solo entonces pasa a `vigente` en la misma transacción | Si el perfil ya existe no se toca (inmutable) |
| 37 | `configuraciones` | 3 | Versión 1 de `limites_ingesta` (60 minutos, 10 por autor, 20 por huella), `mapa_calor` (`k_minimo` 5) y `metas_reto` (integridad 100 %) | `insert … where not exists` por clave y versión; los límites de ingesta son valores iniciales sin datos de uso |
| 87 | `configuraciones` | 1 | Versión 1 de `integracion_demo`: modo demo de la consola de integración apagado, sin opciones ocultas | `insert … where not exists` por clave y versión; encenderlo es publicar otra versión con `publicar_configuracion()`. La reaplicación solo es inocua mientras nadie haya publicado: la comprobación final de `20260922180351_87_integracion_demo` exige una sola versión y la 1 vigente con el modo demo apagado, así que sobre una base con publicaciones aborta con `integracion_demo: se esperaba una sola version sembrada` sin cambiar nada. En Supabase cada migración se aplica una vez; el límite afecta a una reaplicación manual o al arnés sobre una base conservada |
| 145 | `configuraciones` | 1 | Versión 1 de `neurocnt_casos_referencia`: encendido con `max_casos` 3 (DA-95) | `insert … where not exists` por clave y versión; se cambia con `publicar_configuracion()` |
| 91 | `infracciones` + `infraccion_literales` | 5 + 19 | Texto oficial cotejado de los 5 códigos y sus 19 literales (Res. 3027/2010 art. 1; SISJUR i=40067), con la corrección de `C.02/g` (secuencia oficial a-m) y el recotejo de `C.24/e`; la evidencia vive en `docs/cotejo-cnt/` | **Sin verificar**: 0 `PENDIENTE:`, 0 placeholders, 0 verificadas. La firma es un acto humano por `publicar_corpus_cnt()` con el lote de `docs/cotejo-cnt/lote-publicacion.sql` |
| 112 | `fuentes_geograficas` + `territorios` | 3 + 365 | Barrios y veredas de GeoMedellín simplificados a 10 m; comunas, corregimientos y Medellín por disolución; municipios vecinos del MGN 2024 del DANE simplificados a 20 m y recortados por Medellín; geometrías reparadas en la base. Generado y verificable byte a byte con `infra/territorios/preparar_territorios.mjs` | `insert … on conflict … do update` solo si la fila cambió; la licencia de barrios y veredas está por confirmar ([`infra/territorios/README.md`](../../infra/territorios/README.md)) |

Sin seed: `claves_firma` (la pareja Ed25519 se genera en el despliegue y solo la pública se registra, con `registrar_clave_firma()` o SQL operativo), `clientes_integracion`, `calibraciones`, `evaluaciones_corridas`. Las migraciones dejan sin contraseña a `qtpillo_worker`, `qtpillo_api` y `qtpillo_simulador`; las contraseñas se provisionan después de aplicarlas y se guardan en el gestor del equipo.

---

## 14. Contratos hacia los módulos

### 14.1 PWA ciudadana (`apps/web`)

| aspecto | contrato |
|---|---|
| identidad | JWT de Supabase Auth (cuenta o sesión anónima) → `authenticated`, rol C; la medición de uso viaja sin JWT, como P |
| lee | `estadisticas_publicas()` (P o C) para `/transparencia` y el resumen de la portada; `limites_captura()` (P o C); `avisos_legales` vigente (`sha256`, `contenido_md`); `v_mis_reportes`; `custodia_eventos` del reporte propio (`reporte_creado`, `evidencia_recibida`, `analisis_encolado`, `analisis_iniciado`, `analisis_completado`, `estado_cambiado` y `decision_registrada`, más sus propios `evidencia_accedida`) la redactada y la miniatura de sus reportes (fila de `evidencias` y objeto en `evidencias-derivadas`; nunca el mapa forense); catálogos públicos (`infracciones`, `infraccion_literales`, `parametros_anuales`, `valores_comparendo`, `ciudades`, `reglas_pico_placa`, `dias_no_habiles`); `verificar_expediente(numero)` para el QR |
| escribe | Storage `evidencias-originales/<uid>/<reporte_id>/<evidencia_id>.<ext>` con su JWT; luego `crear_reporte()` con ese mismo JWT, directamente por PostgREST (adaptador `rpc`, con `sha256_servidor = hash_cliente`) o a través de la API, que recalcula el SHA-256 (adaptador `api`). Puede cambiar su `alias` en `perfiles`. La base rechaza con `limite_ingesta` (`P0001`) el reporte que supera el límite por autor o por huella de la ventana vigente (DA-08). Solo con el permiso expreso de la persona, lotes `eventos_uso.v1` con `registrar_eventos_uso()`, con la clave `anon` y sin el JWT de la sesión (DA-65) |
| prohibido | `service_role`; leer el score, las señales, los embeddings, las etapas, `analisis`, `clasificaciones` o `decisiones` (su superficie es `v_mis_reportes`); insertar en tablas fuera de `crear_reporte()`; leer `configuraciones`, `perfiles_ejecucion` o `perfil_vigente()`, con cuenta o en sesión anónima; medir sin permiso o con la sesión de la persona |
| retroalimentación | `estado` del reporte por `v_mis_reportes` o Realtime sobre `reportes` (solo filas propias; requiere `public.reportes` en `supabase_realtime`, lote 34); sin canal suscrito, sondeo periódico de `v_mis_reportes` |

### 14.2 API (`services/api`)

| aspecto | contrato |
|---|---|
| identidad con usuario | JWT del usuario reenviado (anon key + JWT) para todo lo que tiene una persona detrás: ingesta, decisiones, consulta del propio reporte; `service_role` **solo** para firmar URLs tras `registrar_acceso_evidencia()` |
| identidad de servicio | rol `qtpillo_api` (I) para lo que no tiene usuario: `autenticar_cliente_integracion(key)`, `firmar_evento(id, clave, firma)`, `verificar_cadena(reporte_id)`, `verificar_expediente(numero)`, `registrar_acceso_evidencia()` con actor `integracion` (solo derivadas), `solicitar_sello_expediente()`, `evaluaciones_serie()` y `evaluaciones_ultima()`, lectura del expediente para el espejo REST de integración, `auditoria_log`; y, con los claims verificados del JWT del validador fijados en la transacción, `registrar_decision_api(reporte_id, solicitud)` (DA-36) y, en el espejo REST de integración, `registrar_decision_mcp(reporte_id, solicitud, cliente_id)` (DA-42) |
| funciones | `crear_reporte(…)` (recalcula el SHA-256 del objeto ya subido y lo pasa como `sha256_servidor`), `registrar_acceso_evidencia(evidencia_id, motivo)` → firma URL con el TTL devuelto, `registrar_decision_api(reporte_id, solicitud)` → firma el hash del evento devuelto y solicita el sello, `verificar_expediente(numero)`, `verificar_cadena(reporte_id)`, `limites_captura()`, `firmar_evento(…)`, `autenticar_cliente_integracion(key)`. Traduce el rechazo `limite_ingesta` a HTTP 429 `problema.v1` con `code` `limite_ingesta`; los rechazos de `registrar_decision_api()` por su prefijo (`decision_sin_identidad` 401, `decision_no_autorizada` y `decision_autoevaluacion` 403, `reporte_no_encontrado` 404, `decision_estado_invalido` y `score_desactualizado` 409, `decision_solicitud_invalida` 422) y los CHECK `23514` a 422 `contrato_invalido`. De `crear_reporte()`: `evidencias_invalidas` y `ruta_storage_invalida` por su prefijo, `evidencia_no_subida` 409 (el original citado no está en Storage) y `22023` (coordenada, precisión, hora de captura, tap o formato fuera de rango) a 422 `contrato_invalido`; un `23505` es el reporte ya recibido |
| escribe | `decisiones` solo por `registrar_decision_api()` como `qtpillo_api` con los claims verificados del validador (`via = 'api'`, `validador_id = auth.uid()`) y, en el espejo REST de integración, por `registrar_decision_mcp()` (`via = 'mcp'`); ambas puertas delegan en `registrar_decision_canal()`, único camino de escritura de la tabla (DA-22, DA-50); `auditoria_log` con `actor_id = auth.uid()` (JWT) o `actor_tipo = 'integracion'` (`qtpillo_api`) |
| prohibido | subir o borrar originales con `service_role`; `UPDATE reportes.estado`; INSERT directo en `decisiones`; conectar a la base con el token del usuario; comparar api keys fuera de `autenticar_cliente_integracion()`; exponer el payload de custodia al público; escribir el expediente o decidir como `qtpillo_api` sin los claims verificados de una persona |

### 14.3 Worker (`services/worker`)

| aspecto | contrato |
|---|---|
| identidad | rol `qtpillo_worker` (LOGIN, sin `BYPASSRLS`) por la cadena de conexión; `service_role` solo para leer originales y escribir derivadas en Storage |
| cola | `tomar_analisis(worker_id)` → `{analisis_id, reporte_id, version, intento, perfil_ejecucion_id}`; con ese `worker_id` e `intento` como identidad de posesión: `latir_analisis(id, worker_id, intento)` → boolean; `reintentar_analisis(id, codigo, mensaje, incompleto, worker_id, intento)`; `marcar_analisis_incompleto_definitivo(id, codigo, mensaje, worker_id, intento)`; `completar_analisis(id, worker_id, intento)`; `liberar_analisis(id, worker_id, intento)` → boolean en el apagado ordenado; `cancelar_analisis(id)`; `marcar_reporte_duplicado(id, original)`. `analisis_posesion_perdida` significa abandonar la corrida sin reintentar. `tomar_analisis()` no entrega corridas reservadas para el simulador. Sesión con `statement_timeout` 60 s e `idle_in_transaction_session_timeout` 60 s |
| configuración | `antifraude.perfil_por_id(perfil_ejecucion_id)` (lectura por corrida); `config_vigente('limites_captura')` si necesita el límite |
| lee | §9.1 |
| escribe | §9.2, en ese orden; además `sellos_tiempo` (INSERT y UPDATE a `confirmado`), `dataset_muestras` (INSERT/UPDATE para enlazar muestras con reportes), `evidencia_verificada` y otros eventos vía `emitir_custodia()` (sin INSERT directo en `custodia_eventos` ni en `auditoria_log`), `firmar_evento()`; métricas con `registrar_evaluacion_corrida(jsonb)` (vía `worker`) |
| prohibido | §9.8 |
| telemetría obligatoria | `analisis.origen_dato = 'real'`, declarado con `declarar_origen_analisis()` cuando la corrida usa fuentes y modelos reales (el default es `simulado` y las métricas filtran a `real`); `contexto_reporte.origen_dato`; `pipeline_version`; `worker_id` |

### 14.4 Backoffice (`apps/web`, V y A)

| aspecto | contrato |
|---|---|
| identidad | JWT con rol V o A |
| lee | todo `public` menos `clientes_integracion` (solo A) y el log administrativo (V solo con `reporte_id`); todo `antifraude` (V y A leen scores, señales, calibraciones, perfiles); `configuraciones` y el perfil de una corrida con `perfil_por_id()`; `v_trazabilidad`, vistas de métricas, `v_calibracion_vigente`; `evaluaciones_serie()` y `evaluaciones_ultima()` con origen y partición explícitos (lo simulado se etiqueta y nunca se agrega con lo real, DA-12); `metricas_operacion()` con origen explícito y `metricas_uso()` (DA-65, DA-67); `metricas_evaluacion_continua()` y `metricas_impacto()` con origen explícito (DA-79, DA-80); `mapa_calor_reportes()` y `serie_reportes()`; los conteos de la bandeja con `conteos_bandeja()`; `territorios_geojson()`, `mapa_territorial_reportes()` y `detalle_territorial_reportes()` (DA-73). Evidencias: el backoffice registra cada acceso a una evidencia —original o derivada— con `registrar_acceso_evidencia()` antes de obtener el binario; las derivadas se descargan después con el JWT (política `derivadas_select_validador`) y los originales solo con URL firmada de la API (el original, solo A con motivo codificado) |
| escribe | `decisiones` solo a través de `POST /v1/reportes/{id}/decisiones` de la API, que la registra con `registrar_decision_api()`, la firma y solicita su sello (`decision_solicitud.v1`: `score_id` vigente o ausente, obligatorio en la fila salvo al devolver; `codigo_confirmado` al aprobar; `categoria_motivo` al rechazar o devolver; `reporte_duplicado_de`, distinto del propio reporte, al marcar duplicado; `clasificacion_ia_id`, si viene, del mismo reporte); `authenticated` no tiene INSERT sobre `decisiones` ni política de INSERT (DA-22, DA-36, lote 50); A además, por RPC auditadas (§7.2, DA-17): `publicar_configuracion()`, `antifraude.crear_borrador_perfil()` y `antifraude.publicar_perfil()`, `crear_cliente_integracion()`, `rotar_cliente_integracion()` y `cambiar_activo_cliente_integracion()` (única vía para clientes de integración), `registrar_clave_firma()`, `registrar_evaluacion_corrida()` con el archivo validado en el navegador, `retirar_evaluacion_corrida()` y `reservar_analisis_simulacion()`; y por política: catálogos, `politicas_retencion`, `calibraciones`, `calibracion_senales`, `dataset_muestras` (incluido DELETE) y `perfiles.rol`; `configuraciones`, `perfiles_ejecucion`, `perfil_modelos` y `claves_firma` solo por esas RPC, sin INSERT, UPDATE ni DELETE para `authenticated` (lote 49) |
| prohibido | `UPDATE reportes.estado` (devolver es una decisión); insertar en `decisiones` por PostgREST; escribir `clientes_integracion`, `configuraciones`, `perfiles_ejecucion`, `perfil_modelos`, `claves_firma` o `dataset_versiones` directamente; obtener una evidencia, original o derivada, sin registrar antes el acceso con `registrar_acceso_evidencia()`; decidir sobre un reporte propio; editar un perfil vigente (retirar y crear otro); editar una versión de configuración |
| score card | `antifraude.scores.score_card` (`score_card.v3`) es el snapshot para pintar; `senales_antifraude` y `scores_evidencia` son la fuente auditable; overlays desde `evidencias.detecciones` y `vehiculos_reporte.bbox`. Del `detalle` de cada señal, la score card lleva solo las claves que declara `score_card.v3`: `servicio`, `prompt_version` y `categorias_ia` de IA generada quedan en `senales_antifraude.detalle` |

### 14.5 Servidor MCP (`services/mcp`)

| aspecto | contrato |
|---|---|
| identidad | rol `qtpillo_api` (I) como conexión del servicio; api key del cliente → `autenticar_cliente_integracion(key)` → `{id, nombre, scopes}`; JWT de un validador humano para `aprobar`/`rechazar` |
| herramientas y scopes | Cada herramienta exige el scope que declara, y la base solo admite los cinco del CHECK `clientes_scopes`: `consultar_expediente` y `listar_reportes` → `expedientes:leer`; `aprobar` y `rechazar` → `expedientes:decidir` **más** el JWT del validador humano; `verificar_integridad` → `integridad:verificar`; `estadisticas` → `estadisticas:leer`. `datos_personales:leer` es adicional y nunca se concede por defecto: sin él, toda respuesta lleva la placa enmascarada y omite el autor |
| escribe | `auditoria_log` una fila por llamada con `cliente_integracion_id`, `actor_tipo = 'integracion'` (política `auditoria_log_insert_api`); `decisiones` solo por `registrar_decision_mcp(reporte_id, solicitud, cliente_id)` como `qtpillo_api`, con los claims verificados del JWT del validador humano fijados en la transacción: `via = 'mcp'`, `cliente_integracion_id` del cliente autenticado (CHECK `decisiones_mcp_cliente`) y `validador_id = auth.uid()`; una repetición idéntica devuelve la decisión existente con `repetida = true` y no se vuelve a firmar (§7.2, DA-42, DA-50) |
| lee | como `qtpillo_api`: las 14 tablas del expediente (`reportes`, `evidencias`, `clasificaciones`, `decisiones`, `custodia_eventos`, `antifraude.scores`, …) para `consultar_expediente` y `listar_reportes`; `verificar_expediente()`/`verificar_cadena()` para `verificar_integridad`; `v_metricas_*`, `v_cobertura_metricas`, `v_integridad_cadena` para `estadisticas` (las vistas son `security_invoker`: las de fraude, clasificación, OCR y guardrails leen, además, cinco columnas de `dataset_muestras` por `dataset_muestras_select_api`). Las políticas `_select_api` dejan ver la fila completa; la minimización hacia el cliente (placa enmascarada, sin autor salvo `datos_personales:leer`) la aplica `packages/dominio` según los scopes devueltos por `autenticar_cliente_integracion()` |
| prohibido | decidir sin validador humano; devolver datos personales sin `datos_personales:leer`; ejecutar una herramienta sin su scope; leer `api_key_hash`; escribir el expediente |

### 14.6 pg_cron

Corre como `postgres`. Los diez jobs de §12.2. Secretos por nombre desde Vault (`supabase_url`, `service_role_key`) a través de `vault_secreto()`, que nadie más puede ejecutar. Ninguna migración contiene un secreto.

### 14.7 Esquemas JSON de `packages/contracts` con columna o frontera

`packages/contracts/schemas/` contiene 65 esquemas (draft 2020-12). Los CHECK canónicos se generan desde JSON Schema mediante `packages/contracts/check_contracts.py`, y los del backoffice mediante `packages/contracts/backoffice_contracts.py` (lote 44); todas las referencias se resuelven al generar. Los dos esquemas con tuplas de longitud fija, `detecciones.v1` y `neurocnt_hechos_visuales.v1`, llevan el literal que aplica `pg_jsonschema` y lo genera `packages/contracts/pg_jsonschema_contracts.py` (lote 46, DA-37). El gate compara el resultado con el SQL versionado y pgTAP compara el catálogo aplicado.

| esquema | columna o frontera | validado por |
|---|---|---|
| `pipeline.v1` | `configuraciones.valor` (clave `pipeline`) | trigger de perfil (clave) + motor |
| `pesos_senales.v2` | `configuraciones.valor` (clave `pesos_senales`) | `configuraciones_pesos_suman`, `configuraciones_pesos_catalogo` |
| `umbrales_senales.v1` | `configuraciones.valor` (clave `umbrales_senales`) | `configuraciones_umbrales_catalogo` |
| `umbrales_score.v1` | `configuraciones.valor` (clave `umbrales_score`) | leído por `scores_evidencia_coherente` y `scores_coherente` |
| `agregacion_multiimagen.v1` | `antifraude.perfiles_ejecucion.regla_agregacion` | CHECK `perfiles_regla_esquema` |
| `limites_captura.v1` | `configuraciones.valor` (clave `limites_captura`) | consumido por `limites_captura()` |
| `limites_ingesta.v1` | `configuraciones.valor` (clave `limites_ingesta`) | CHECK `config_limites_ingesta_esquema` (lote 44); consumido por `trg_reportes_zz_limite_ingesta` |
| `mapa_calor.v1` | `configuraciones.valor` (clave `mapa_calor`) | CHECK `config_mapa_calor_esquema` (lote 44); consumido por `mapa_calor_reportes()` |
| `metas_reto.v1` | `configuraciones.valor` (clave `metas_reto`) | CHECK `config_metas_reto_esquema` (lote 44); unicidad de la combinación en `publicar_configuracion()` |
| `integracion_demo.v1` | `configuraciones.valor` (clave `integracion_demo`) | CHECK `config_integracion_demo_esquema` (copia literal del contrato, lote 87); consumido por la consola de integración del backoffice |
| `evaluacion_corrida.v1` | `evaluaciones_corridas.payload`; argumento de `registrar_evaluacion_corrida()` | CHECK `evaluaciones_corridas_payload_esquema` (copia literal del contrato con los bloques shadow, lote 74), coherencia aritmética en la función y validaciones semánticas de cada bloque shadow |
| `senal_condicion.v1` | `antifraude.senales_catalogo.condicion`; cada entrada de `pipeline.compuertas` | CHECK `senales_catalogo_condicion_esquema` |
| `senal_detalle.v1` | `antifraude.senales_antifraude.detalle` | CHECK `senales_detalle_esquema` (≤ 4 KB) |
| `score_card.v3` | `antifraude.scores.score_card` | CHECK `scores_card_esquema` (contrato completo, generado desde JSON Schema) |
| `resultado_antifraude.v1` | frontera PixelGuard → worker | Pydantic en ambos lados; no lo valida Postgres. De él salen `senales_antifraude`, `scores_evidencia`, `scores`, `analisis_etapas`, `evidencia_embeddings` y las derivadas |
| `calibracion_curva.v1` | `antifraude.calibracion_senales.curva` | CHECK `calibracion_curva_esquema` |
| `modelo_parametros.v1` | `modelos_ia.parametros` | sin CHECK en la base (lo valida el paquete) |
| `detecciones.v1` | `evidencias.detecciones`; overlays del backoffice | CHECK `evidencias_detecciones_esquema` (literal vigente en el lote 46): `bbox = [x, y, ancho, alto]` desde la esquina superior izquierda, normalizado en [0, 1] (DA-33), como `items` de un solo esquema con `minItems`/`maxItems` 4 (DA-37) |
| `exif_saneado.v1` | `evidencias.exif_saneado` | CHECK `evidencias_exif_esquema` |
| `vlm_salida.v1` | `clasificaciones.respuesta_cruda` (fuente `vlm`) | CHECK `clasificaciones_vlm_esquema` |
| `motor_reglas.v1` | `clasificaciones.detalle` (fuente `motor_reglas`) | CHECK `clasificaciones_motor_esquema` |
| `runt_snapshot.v1` | `vehiculos_reporte.runt_snapshot` | CHECK `vehiculos_runt_esquema` |
| `custodia_payload.v1` | `custodia_eventos.payload` | `custodia_payload_valido()` (la validación real; el esquema es el documento legible) |
| `ingesta_reporte.v1` | frontera PWA → `crear_reporte()`/API | validado por Pydantic/TS en los bordes; sin CHECK |
| `metadatos_captura.v1` | `reportes.metadatos_captura` | CHECK `reportes_metadatos_captura_esquema` (copia literal del contrato, lote 96) |
| `neurocnt_solicitud_visual.v1` | `extracciones_visuales.entrada_canonica` | CHECK generado (lote 29) |
| `neurocnt_hechos_visuales.v1` | `extracciones_visuales.respuesta_canonica` | CHECK `neurocnt_visual_salida_esquema` (literal vigente en el lote 46, con `bbox` como `items` de un solo esquema y `minItems`/`maxItems` 4) más el CHECK posicional `neurocnt_visual_salida_bbox_positiva` (ancho y alto mayores que cero, DA-37) |
| `neurocnt_solicitud_consulta_normativa.v1` | `consultas_normativas.entrada_canonica` | CHECK generado (lote 29) |
| `neurocnt_solicitud_evaluacion_normativa.v1` | `evaluaciones_normativas.entrada_canonica` | CHECK generado (lote 29) |
| `neurocnt_resultado_normativo.v1` | `evaluaciones_normativas.respuesta_canonica` | CHECK generado (lote 29) |
| `neurocnt_completado.v1` | `neurocnt_ejecuciones.resultado_canonico` y su fragmento `capacidades_omitidas` | dos CHECK generados (lote 29) |
| `regiones_redactadas.v1` | `evidencias.regiones_redactadas` de las derivadas de NeuralMask; overlays del cliente | `json_matches_schema` en el lote 0099 |
| `estadisticas_publicas.v1` | `estadisticas_publicas_instantaneas.datos`; salida de `estadisticas_publicas()` | CHECK `estadisticas_publicas_instantaneas_datos_esquema` (copia literal del contrato expandido, lote 99; `metricas_contracts.py` la compara con el contrato); la web la valida otra vez en el navegador |
| `eventos_uso.v1` | argumento de `registrar_eventos_uso()`; filas de `eventos_uso` | `json_matches_schema` con el literal del contrato dentro de la función, la misma forma repetida en plpgsql y los CHECK de dominio y de coherencia de `eventos_uso` (lote 99) |
| `metricas_operacion.v1` | salida de `metricas_operacion()` | construida por la función; sin CHECK; la web la valida en el navegador antes de pintarla |
| `metricas_uso.v1` | salida de `metricas_uso()` | construida por la función; sin CHECK; la web la valida en el navegador antes de pintarla |
| `metricas_evaluacion_continua.v1` | salida de `metricas_evaluacion_continua()` | construida por la función; sin CHECK; `metricas_contracts.py` y el pgTAP del lote 114 la validan, y la web la valida en el navegador antes de pintarla |
| `metricas_impacto.v1` | salida de `metricas_impacto()` | ídem |
| `territorios_geojson.v1` | salida de `territorios_geojson()` | construida por la función; sin CHECK; `mapa_territorial_contracts.py` comprueba además orden, jerarquía y coherencia, y la web la valida en el navegador |
| `mapa_territorial.v1` | salida de `mapa_territorial_reportes()` | ídem |
| `detalle_territorial.v1` | salida de `detalle_territorial_reportes()` | ídem |
| `resumen_territorial.v1` | salida de `resumen_territorial_reportes()` | ídem |

Sin columna vinculada en la base: `dataset_version.v1`, `benchmark_reporte.v1` y `proveedor_remoto_autorizacion.v1`, contratos del dataset privado a los que se alinea `packages/pixelguard/src/qtpillo_pixelguard/dataset.py`; y `neurocnt_trabajo.v1`, `neurocnt_caso_clasificacion.v1`, `neurocnt_error.v1` y `neurocnt_resultado_consulta_normativa.v1`, sin CHECK ni columna.

Otros JSONB con CHECK inline sin archivo propio: `clasificaciones.guardrails` (cuatro booleanos), `vehiculos_reporte.bbox`, `analisis_etapas.senales_omitidas`, `scores_evidencia.vetos_aplicados` y `senales_omitidas`, `scores.vetos_aplicados`, `senales_omitidas` y `agregacion`.

### 14.8 Identificadores de las vistas como contrato

Los nombres de columna de las diez vistas (§5.10) los consumen el informe del entregable y la herramienta MCP `estadisticas`. Cambiarlos es un cambio de contrato, no una refactorización. En particular: `v_metricas_fraude(categoria, vp, fp, fn, vn, precision, recall, f1)`, `v_metricas_clasificacion(codigo_esperado, muestras, aciertos, accuracy)`, `v_metricas_ocr(muestras, aciertos, exactitud)`, `v_latencias_etapas(etapa, ejecuciones, p50_ms, p95_ms, total_p50_ms, total_p95_ms)`, `v_integridad_cadena(reporte_id, integra, eventos, primera_ruptura, pct_integros)`, `v_metricas_guardrails(muestras, detectadas, tasa_deteccion, clasificaciones_desviadas, tasa_desviacion, texto_en_imagen)`, `v_cobertura_metricas(corridas_totales, corridas_reales, corridas_simuladas, pct_real, contextos_simulados)`.

### 14.9 Simulador (`services/simulador`)

| aspecto | contrato |
|---|---|
| identidad | rol `qtpillo_simulador` (LOGIN, sin `BYPASSRLS`) con su propia credencial, nunca la de `qtpillo_worker`; `service_role` solo contra la API de Storage para las derivadas sintéticas (DA-35) |
| cola | `tomar_analisis_simulado(simulador_id)`, `latir_analisis_simulado`, `completar_analisis_simulado`, `reintentar_analisis_simulado` y `marcar_analisis_incompleto_simulado`, sobre corridas que A reservó con `reservar_analisis_simulacion()` (§8.1) |
| configuración | `antifraude.perfil_por_id(perfil_ejecucion_id)` |
| escribe | los resultados de §9.2 en sus corridas reservadas en proceso, por las mismas tablas y triggers que el worker; `registrar_evaluacion_corrida()` solo con `origen_dato = 'simulado'`; `auditoria_log` con `actor_tipo = 'sistema'` |
| prohibido | tomar o escribir corridas del worker; `decisiones`, `sellos_tiempo`, `clientes_integracion`, `configuraciones`, la cadena de custodia y los originales; usar `service_role` en consultas SQL |

---

## 15. Migraciones y pruebas

### 15.1 Los 152 archivos de migración

Archivos en `supabase/migrations/`, ordenados por su timestamp. Cada uno lleva cabecera con fuente, dependencias e idempotencia. Todos se aplican una vez en orden. La reaplicación completa se detiene en la segunda pasada: el lote 18 vuelve a crear `crear_reporte` con su firma original junto a la que la sustituye en el lote 96 (con `p_metadatos_captura`), y su `comment on function public.crear_reporte` sin lista de argumentos falla (`function name "public.crear_reporte" is not unique`). Detrás queda otro par conocido: la 23 siembra `modelos_ia` con `on conflict (clave) do update` y la 70 fija la revisión de CAT-Net y el estado de TruFor; reaplicar la 23 después de la 70 intentaría devolver esas filas a la semilla y `trg_modelo_publicado_inmutable` lo rechaza, como debe, porque perfiles vigentes y retirados las referencian. En Supabase cada migración se ejecuta una vez: el arnés corre con `HARNESS_PASSES=1` y la idempotencia de un lote nuevo se prueba reaplicándolo sobre la base conservada con `--keep` ([`infra/pg-harness/README.md`](../../infra/pg-harness/README.md)).

| # | archivo | contenido | depende de |
|---|---|---|---|
| 01 | `01_extensiones.sql` | Esquemas `extensions` y `antifraude`; pgcrypto, postgis, vector, pg_jsonschema, pg_cron, pg_net, supabase_vault | — |
| 02 | `02_enums.sql` | Los 36 enums (bloque `do` idempotente y aditivo) | 01 |
| 03 | `03_roles_helpers.sql` | Roles `qtpillo_worker` y `qtpillo_api`; `numero_expediente_seq`; `set_actualizado_en`, `abortar_mutacion`, `app_rol`, `app_es_validador`, `app_es_anonimo`, `vault_secreto` | 01, 02 |
| 04 | `04_catalogos.sql` | `avisos_legales`, `infracciones`, `infraccion_literales`, `parametros_anuales`, `valores_comparendo`, `ciudades`, `reglas_pico_placa`, `dias_no_habiles`, `modelos_ia`, `configuraciones`, `politicas_retencion`; inmutabilidad; `config_vigente` | 02, 03, postgis |
| 05 | `05_identidad.sql` | `perfiles`, alta automática, guardia del rol | 02, 03 |
| 06 | `06_reportes_evidencias.sql` | `reportes`, `evidencias`, `sellos_tiempo`; write-once; `evidencias_emitir_verificada`; `reportes_antes_insert`; `asignar_numero_expediente`; máquina de estados; emisión de custodia del nacimiento del expediente (`reportes_emitir_creado`) y de los cambios de estado | 04, 05, postgis, pg_jsonschema |
| 07 | `07_antifraude_catalogo.sql` | `senales_catalogo`, `calibraciones`, `calibracion_senales`, `perfiles_ejecucion`, `perfil_modelos`; los tres triggers de `configuraciones` contra el catálogo; `perfil_vigente`; `v_calibracion_vigente` | 04, 02, 01 |
| 08 | `08_analisis.sql` | `analisis`, `analisis_etapas`, `clasificaciones`, `vehiculos_reporte`, `contexto_reporte`; FK `reportes_clasificacion_vigente_fk`; máquina de estados de la corrida; emisores | 06, 04, 07, pg_jsonschema |
| 09 | `09_antifraude_resultados.sql` | `banda_score`; `senales_antifraude`, `scores_evidencia`, `scores`, `evidencia_embeddings`; triggers de coherencia; `scores_fijar_vigente`; `buscar_near_duplicates`; FK `reportes_score_vigente_fk` | 07, 08, 06, vector |
| 10 | `10_custodia_auditoria.sql` | `claves_firma`, `custodia_payload_valido`, `custodia_hash_canonico`, `custodia_eventos`, `custodia_encadenar`, `custodia_inmutable`, `verificar_cadena`, `firmar_evento`, `emitir_custodia`, emisores de evidencias y sellos, `auditoria_log` con `auditoria_append_only`, `v_trazabilidad`, REVOKEs | 06, 08, 04, 03, pgcrypto |
| 11 | `11_decisiones.sql` | `decisiones`, `decisiones_aplicar`, append-only | 10, 09, 08, 06, 05 |
| 12 | `12_operacion.sql` | `dataset_muestras`, `clientes_integracion`, FK diferidas, `autenticar_cliente_integracion`, las 8 vistas de métricas y `v_mis_reportes` | 11, 10, 09, 08, 06, 04 |
| 13 | `13_rls.sql` | RLS en las 35 tablas base; las 143 políticas iniciales (incluidas las 14 `_select_api` y las 2 de auditoría para `qtpillo_api`) | 04-12, 03 |
| 14 | `14_grants.sql` | `revoke all` y grants mínimos sobre tablas, secuencias, vistas y funciones para `anon`, `authenticated`, `qtpillo_worker` y `qtpillo_api`; default privileges | 13, 03, 01 |
| 15 | `15_storage.sql` | Los 3 buckets y las 3 políticas de `storage.objects` | esquema `storage`, 03 |
| 16 | `16_cola_analisis.sql` | `encolar_analisis`, `tomar_analisis`, `latir_analisis`, `reintentar_analisis`, `marcar_analisis_incompleto`, `cancelar_analisis`, `recuperar_analisis_colgados` | 08, 07, 10 |
| 17 | `17_jobs.sql` | `ejecutar_retencion`, `reconciliar_retencion`, `ping_actividad`; los 4 jobs de `cron.schedule` | 16, 10, 12, 04, 03, pg_cron, pg_net, Vault |
| 18 | `18_funciones_publicas.sql` | `crear_reporte`, `registrar_acceso_evidencia`, `verificar_expediente`, `limites_captura` | 16, 10, 06, 15, 02 |
| 19 | `19_datos_parametros_2026.sql` | `parametros_anuales` 2026, aviso legal `2026-09-v1`, 6 políticas de retención | 04 |
| 20 | `20_datos_infracciones.sql` | 5 infracciones, 19 literales, 5 valores 2026 | 04, 19 |
| 21 | `21_datos_ciudades_pico_placa.sql` | 3 ciudades, 10 reglas de Medellín, 18 festivos | 04, 01 |
| 22 | `22_datos_senales_catalogo.sql` | Las 17 señales | 07 |
| 23 | `23_datos_modelos_configuraciones.sql` | 11 modelos, 5 configuraciones versión 1 | 04, 07, 22 |
| 24 | `24_datos_perfil_ejecucion.sql` | `perfil-2026-09-v1` y sus 12 modelos | 07, 23 |

Reglas:

1. **Nunca se edita una migración aplicada.** Un error se corrige con una migración correctiva posterior.
2. **Una función pública se define una sola vez, con su firma definitiva.** Dos sobrecargas conviviendo volverían ambigua una llamada con argumentos por defecto.
3. **Idempotencia.** `create … if not exists`, `create or replace`, `drop policy/trigger if exists` antes de crear, `on conflict`, `cron.unschedule` antes de `cron.schedule`, bloques `do` que comprueban el catálogo. `supabase db reset` aplicado tres veces debe dar el mismo resultado.
4. **Referencias adelantadas solo en PL/pgSQL.** Los triggers de los lotes 06, 08 y 09 invocan `emitir_custodia()` (lote 10) porque PL/pgSQL resuelve las referencias en ejecución; una función `language sql` las resuelve al crearse y no puede hacerlo.
5. **El orden de los datos importa.** 22 va antes que 23 porque los triggers de `configuraciones` exigen que las señales existan; dentro de 23, `umbrales_score` va antes que `umbrales_senales` porque el trigger de vetos compara contra `umbral_bajo` vigente.
6. **Sin secretos.** `grep -RIl "eyJ" supabase/migrations` no devuelve nada; `service_role` aparece solo como nombre de rol en `grant` y `revoke` y como nombre del secreto de Vault, que se referencia por nombre.
7. **Remoto.** `db push` lo hace una sola persona; MCP `apply_migration` siempre espejado en un archivo local y verificado con `migration list`; nunca SQL Editor ni `execute_sql` con DDL/DML sobre el remoto.

| lote | archivo | responsabilidad | depende de |
|---|---|---|---|
| 0099 | `20260909000099_neuralmask_contrato_persistencia.sql` | `registrar_acceso_evidencia` ramificada por tipo (su definición vigente es la del lote 36), guardas y unicidad de derivadas NeuralMask (`derivada_de`, `modelo_id`, `regiones`; `neuralmask_derivada_valida()`), conciliación Storage↔fila y defaults de retención; se aplica entre 24 y 25 por su timestamp | 01-24 |
| 25 | `25_integridad_permisos.sql` | Grants por columna, perfiles históricos, RPC de cierre y duplicado, referencias compuestas y motivos de acceso cerrados; contraseñas de servicio sin valor por defecto | 01-24 |
| 26 | `26_contratos.sql` | CHECK completos generados desde 18 JSON Schema; 21 vinculaciones entre contratos y columnas/fragmentos | 25 |
| 27 | `27_neurocnt_tipos.sql` | Tipos de ejecución, extracción, consulta, evaluación, hechos y fuente NeuroCNT | 26 |
| 28 | `28_neurocnt.sql` | 14 tablas, candidatas enlazadas, posesión y cierre, RLS, catálogos y custodia | 27 |
| 29 | `29_neurocnt_contratos.sql` | 7 CHECK generados desde contratos NeuroCNT; se conservan contratos anteriores | 28 |
| 30 | `30_neurocnt_retencion.sql` | Anonimización al purgar expediente conservando hashes y pertenencia | 29 |
| 31 | `31_acl_funciones_supabase.sql` | EXECUTE explícito para RPC permitidos; cierre de ACL heredadas y DEFAULT global/por esquema en Supabase alojado | 30 |
| 32 | `32_perfil_e2e_integridad.sql` | Configuración `pipeline` versión 2 (piso mínimo para la ruta integridad-only) y perfil `perfil-2026-09-v2` con los 12 modelos heredados, creado en borrador y dejado `retirado` (contrato E2E no productivo, fuera de la cola); no toca perfiles previos | 23, 24 |
| 33 | `33_dataset_gobierno.sql` | `estado_version`, `dataset_versiones` y gobierno del dataset privado con hash reproducible y las 6 categorías obligatorias | 02, 03, 12, 13, 15 |
| 34 | `20260914000200_34_pixelguard_senales_deterministicas.sql` | Señales determinísticas de integridad, captura, EXIF y C2PA: CHECK `evidencias_c2pa_esquema` para `c2pa.v1.json` y CHECK de `pipeline.v1.json` con la propiedad `captura` (clientes compatibles y bandas de precisión GPS) | 26 |
| 34 | `20260914000201_34_realtime_reportes.sql` | `public.reportes` en la publicación `supabase_realtime` (INSERT/UPDATE con la RLS de la tabla aplicada al suscriptor); identidad de réplica por PK; crea la publicación solo si no existe | 06, 13, 14 |
| 34 | `20260916000310_34_ca3_reconciliacion.sql` | Reconciliación forward de CA3: reinstala los CHECK de `c2pa.v1.json` y `pipeline.v1.json` con `captura`, reproyecta `antifraude.perfil_por_id()` con familia/política y ownership explícito y publica la configuración `pipeline` v3 con `perfil-2026-09-v3` | 26, 42 |
| 35 | `20260914000300_35_seguridad_autor_dataset_perfiles.sql` | El autor lee de su cadena solo las siete acciones sin análisis y sus propios accesos; `configuraciones`, perfiles y `perfil_vigente()` solo para V, A y W; RLS habilitada y lectura restringida en las cinco tablas `dataset_*` y EXECUTE de sus funciones fuera de `anon`/`authenticated`; `antifraude.publicar_perfil()` atómica; `verificar_expediente()` con la fecha de decisión en `America/Bogota` | 07, 10, 13, 18, 25, 31, 33 |
| 35 | `20260914000301_35_duplicados_phash_datos.sql` | Duplicados exactos y pHash CA4 (datos): amplía `senales_catalogo_direccion`, exige coherencia del catálogo de señales y siembra `sha256_dup` y `phash_dup` con su normalización y política | 07, 34 |
| 35 | `20260916000320_35_ca4_datos_reconciliacion.sql` | Reconciliación forward de CA4 (datos): reinstala la coherencia del catálogo de señales y la siembra de `sha256_dup`/`phash_dup` sobre el estado vigente | 34, 35 |
| 36 | `20260914000400_36_duplicados_phash_perfil.sql` | Configuración y perfil CA4: reemplaza el CHECK de `pipeline.v1.json` con `captura` más ventana y límite de vecinos, ajusta los tres triggers de coherencia de `configuraciones` y publica `pipeline` v4, `pesos_senales` v2, `umbrales_senales` v2 y el perfil CA4 | 34, 35 |
| 36 | `20260915000100_36_seguridad_autor_acceso_dataset.sql` | `app_es_administrador()`; `neuralmask_derivada_valida()` solo para W; `registrar_acceso_evidencia()` por tipo y llamante (§7.2); `evidencias_select_propio` sin mapa forense; `derivadas_select_autor` por pertenencia; `mis_reportes()` y `v_mis_reportes` sobre ella, sin políticas de lectura del autor en `analisis`, `clasificaciones` ni `decisiones`; `dataset_versiones` por funciones con `trg_dataset_versiones_transicion` y `dataset_versiones_un_activo` | 0099, 12, 13, 15, 31, 33, 35 |
| 36 | `20260916000330_36_ca4_perfil_reconciliacion.sql` | Reconciliación forward de CA4 (perfil): reinstala el CHECK de `pipeline.v1.json`, cierra vigencias históricas de `configuraciones` y publica `pipeline` v4, `pesos_senales` v2, `umbrales_senales` v2 y el perfil CA4 | 34, 35 |
| 37 | `37_configuraciones_backoffice.sql` | Dominio de 8 claves y versión 1 de `limites_ingesta`, `mapa_calor` y `metas_reto` | 04 |
| 38 | `38_limite_ingesta.sql` | `reportes_limite_ingesta()`, `trg_reportes_zz_limite_ingesta` y `reportes_autor_recibido_idx` | 06, 37 |
| 39 | `39_evaluaciones_metricas.sql` | `evaluaciones_corridas`, `evaluacion_resultados`, `registrar_evaluacion_corrida`, `retirar_evaluacion_corrida`, `evaluaciones_serie`, `evaluaciones_ultima`; `v_metricas_clasificacion`, `v_metricas_ocr` y `v_metricas_guardrails` solo sobre corridas reales | 02, 03, 07, 10, 12, 14, 33, 36 |
| 40 | `40_mapa_calor_series.sql` | `mapa_calor_reportes`, `serie_reportes` y `reportes_ciudad_recibido_idx` | 01, 04, 06, 08, 37 |
| 41 | `41_administracion.sql` | RPC de clientes de integración, `crear_borrador_perfil`, `publicar_perfil` con `app_es_administrador()` y auditoría, `publicar_configuracion`, `registrar_clave_firma`; sin INSERT ni UPDATE directos en `clientes_integracion` | 04, 07, 10, 12, 13, 35, 36, 37 |
| 42 | `42_simulador.sql` | Rol `qtpillo_simulador`, `consumidor_analisis` y `analisis.consumidor`, reserva, `tomar_analisis` limitado al worker, toma y envoltorios simulados, `trg_aa_simulador_guardia`, 33 políticas `_simulador`, `perfil_por_id` y guarda de clasificación con el simulador | 08, 09, 13, 14, 16, 25, 36, 39 |
| 43 | `43_solicitar_sello_expediente.sql` | `solicitar_sello_expediente()` solo para `qtpillo_api` | 06, 10 |
| 44 | `44_contratos_backoffice.sql` | 5 CHECK generados por `backoffice_contracts.py`: `evaluaciones_corridas_payload_esquema`, `config_limites_ingesta_esquema`, `config_mapa_calor_esquema`, `config_metas_reto_esquema` y `evidencias_detecciones_esquema` | 26, 37, 39 |
| 45 | `45_decisiones_retencion_motivo.sql` | `decisiones.motivo` obligatorio por trigger; `decisiones_append_only()` con la única excepción de la retención; `trg_decisiones_sin_truncate` | 03, 04, 06, 11, 17 |
| 46 | `46_contratos_compatibles_pg_jsonschema.sql` | Literales de `evidencias_detecciones_esquema` y `neurocnt_visual_salida_esquema` en la forma que aplica `pg_jsonschema` (tuplas como `items` de un solo esquema con `minItems`/`maxItems`), y el CHECK posicional `neurocnt_visual_salida_bbox_positiva` (`jsonb_path_exists`: ancho y alto mayores que cero), que es la parte del contrato que esa forma de esquema no expresa (DA-37) | 29, 44 |
| 47 | `47_neurocnt_reloj_recuperacion.sql` | Default `clock_timestamp()` en las seis columnas de hecho de NeuroCNT (`neurocnt_ejecuciones.creado_en`, `extracciones_visuales.creado_en`, `hechos_visuales.creado_en`, `consultas_normativas.creado_en`, `evaluaciones_normativas.creado_en`, `consulta_resultados.recuperado_en`) y guarda `neurocnt_hijo_guardia()` con tolerancia de ±1 s en los dos extremos, de modo que compare instantes del mismo reloj | 28 |
| 48 | `48_decisiones_canal_api.sql` | `registrar_decision_api(uuid, jsonb)` (§7.2): SECURITY DEFINER con EXECUTE solo para `qtpillo_api`, identidad por los claims verificados de la transacción, rechazos ordenados sin huella, INSERT en `decisiones` con `via = 'api'` y devolución de la decisión, el estado del reporte y el evento `decision_registrada` (DA-22, DA-36) | 03, 06, 10, 11, 45 |
| 49 | `49_administracion_solo_rpc.sql` | Sin INSERT, UPDATE ni DELETE de `anon` y `authenticated` sobre `configuraciones`, `antifraude.perfiles_ejecucion`, `antifraude.perfil_modelos` y `claves_firma`, y sin sus políticas `_insert_admin` y `_update_admin`: la administración escribe solo por `publicar_configuracion`, `crear_borrador_perfil`, `publicar_perfil` y `registrar_clave_firma`; la lectura y los privilegios de los roles de conexión no cambian; comprobación final del estado que falla si alguna sesión conserva escritura (DA-17) | 04, 07, 10, 13, 14, 35, 41, 42 |
| 50 | `50_decisiones_solo_api.sql` | Sin INSERT de `anon` y `authenticated` sobre `decisiones` y sin `decisiones_insert_validador`: la decisión humana entra solo por `registrar_decision_api()`; la lectura, la retención del motivo y los privilegios de los roles de conexión no cambian. `registrar_decision_api()` rechaza además con `22023 decision_solicitud_invalida`, antes de escribir, una `clasificacion_ia_id` que no es del reporte y un `reporte_duplicado_de` igual al reporte; firma y ACL sin cambios; comprobación final del estado que falla si alguna sesión conserva escritura (DA-22) | 03, 06, 08, 11, 13, 14, 45, 48 |
| 51 | `20260916000400_51_embeddings_near_duplicates_datos.sql` | Embeddings durables CA5: `reportes.cliente_integracion_id` con índice, `evidencia_embeddings.revision_modelo` not null y no vacío, el modelo `embedding-dinov2-base-f9e44c8` exacto, las RPC `fijar_embedding_ca5`, `obtener_embedding_ca5` y `buscar_near_duplicates_ca5` (worker, con ownership aislado por cliente/autor) y `marcar_analisis_incompleto_definitivo`; la búsqueda legacy permanece intacta | 04, 06, 07, 08, 09, 12 |
| 52 | `20260916000500_52_embeddings_near_duplicates_perfil.sql` | Activación append-only del perfil CA5 v5: cierra el pipeline v4 e inserta el v5 con los presupuestos de embeddings, publica `perfil-2026-09-v5` con sus 12 modelos (DINOv2 en `duplicados` y `embeddings`) y reproyecta `perfil_vigente()` y `perfil_por_id()`; el estado completo es no-op y el parcial aborta | 04, 07, 51 |
| 53 | `20260917000100_53_ca5_fix_fijar_embedding_ambiguidad.sql` | Corrección forward de `fijar_embedding_ca5`: califica las columnas ambiguas respecto de los nombres de salida de `RETURNS TABLE`; no reescribe ni elimina checkpoints | 51 |
| 54 | `20260917000200_54_ca5_fix_busqueda_ambiguedad.sql` | Corrección forward de `buscar_near_duplicates_ca5`: califica los timestamps que colisionan con las columnas de salida; no reescribe ni elimina checkpoints | 51 |
| 55 | `20260917000300_55_ca5_fix_cierre_definitivo.sql` | Corrección forward de `marcar_analisis_incompleto_definitivo`: conserva `disponible_en` para no reencolar el análisis al marcarlo incompleto | 08, 51 |
| 56 | `20260917000400_56_ca5_guard_activacion.sql` | Guardia de activación CA5 ya publicada: `validar_activacion_ca5()` comprueba la identidad nominal de v5 (modelo, pipeline y perfil vigentes) e impide que un estado parcial sobreviva a un push posterior, sin reabrir ni reescribir perfiles | 51, 52 |
| 57 | `20260917000500_57_ca5_guard_activacion_funcion.sql` | Guardia consultable y rollback verificable: `validar_activacion_ca5()` expone el contrato nominal que una reaplicación debe ver y falla `guardia_ca5_activacion_inconsistente` ante una v5 cerrada | 56 |
| 58 | `20260918000100_58_ca5_identidad_modelo_guard.sql` | Identidad exacta y guard de activación CA5: índice único de la clave del modelo DINOv2 y `validar_activacion_ca5()` con los parámetros completos; solo valida lo publicado por 51/52/56/57 y añade invariantes forward | 51, 52, 56, 57 |
| 59 | `20260918000200_59_contexto_geotemporal_datos.sql` | Contexto geotemporal CA6: columnas `instante_objetivo`, `timezone`, `azimut_solar_deg`, `fuentes_disponibles`, `fuentes_reales` y `contexto_version`; helpers de contrato/coherencia y las RPC `preparar_contexto_ca6` y `fijar_contexto_ca6` solo para el worker (sin INSERT/UPDATE directo) | 04, 06, 08 |
| 60 | `20260918000300_60_contexto_geotemporal_perfil.sql` | Activación forward-only del perfil CA6 v6: pipeline v6 con bloque `contexto`, modelo `contexto-geotemporal-reporte` y `perfil-2026-09-v6`; reemplaza el CHECK de `pipeline` y reproyecta `perfil_vigente()`/`perfil_por_id()` | 04, 07, 59 |
| 61 | `20260918000400_61_renombrar_contexto_geotemporal_reporte.sql` | Nombres funcionales del contexto geotemporal: renombra `preparar_contexto_ca6`/`fijar_contexto_ca6` a `obtener_contexto_geotemporal_reporte`/`persistir_contexto_geotemporal_reporte` y actualiza la proyección del perfil, sin tocar contratos, datos ni permisos | 59, 60 |
| 62 | `20260919000100_62_recap_shadow_enum.sql` | Estado shadow (forward-only): añade el valor `shadow` al enum `public.estado_senal` | 02 |
| 63 | `20260919000200_63_recap_shadow_datos.sql` | Contratos y datos observables de recaptura: `senales_antifraude` admite `shadow` (puntaje y pesos nulos), `dataset_muestras.etiquetas_recaptura` con CHECK cerrado, modelo de recaptura, `validar_recaptura_shadow`, `preparar_benchmark_recaptura` y el envoltorio de `registrar_evaluacion_corrida` (worker), conservando su implementación histórica | 02, 04, 09, 12, 33, 39, 62 |
| 64 | `20260919000300_64_recap_shadow_perfil.sql` | Perfil v7 append-only para recaptura shadow: pipeline v7 y `perfil-2026-09-v7`; asocia el modelo propio y no el histórico, y reproyecta `politica_senal_perfil`, `perfil_vigente()` y `perfil_por_id()` | 04, 07, 63 |
| 65 | `20260919000400_65_recap_shadow_contrato.sql` | Contrato vigente de recaptura shadow: reemplaza los CHECK `senales_detalle_esquema` y `scores_card_esquema` por la forma compatible con `pg_jsonschema` de `senal_detalle.v1` y `score_card.v3`; forward-only sobre 09/26 y 62–64 | 09, 26, 62, 63 |
| 66 | `20260919000500_66_ia_generada_shadow_datos.sql` | Datos y gobierno del productor remoto de IA generada: destino HTTPS y retención en `dataset_proveedores_remotos`, `dataset_transferencias` ampliada, tablas `dataset_proveedores_aceptacion` y `cache_ia_generada`, `etiquetas_ia_generada`, modelo remoto y RPC de autorización/aceptación/reserva/cierre/caché/benchmark solo worker; forward-only sobre 09/26/62–65 | 04, 12, 33 |
| 67 | `20260919000600_67_ia_generada_shadow_perfil.sql` | Perfil v8 append-only para indicios IA remotos en shadow: pipeline v8 con servicio cerrado `innti-dev`, modelo remoto asociado y `ia_generada` fuera de compuertas y familias obligatorias con veto anulado; reproyecta `perfil_vigente()`/`perfil_por_id()` | 04, 07, 66 |
| 68 | `20260919000700_68_ia_generada_shadow_contrato.sql` | Contrato vigente de IA generada shadow: CHECK de `senal_detalle.v1`/`score_card.v3` con los campos CA8 y `validar_ia_generada_shadow()` envolviendo el escritor de corrida CA7; forward-only sobre 09/26 y 62–65 | 09, 26, 39, 63, 65, 66 |
| 69 | `20260919000800_69_ia_generada_smoke_bootstrap.sql` | Bootstrap de smoke, aceptación y cierres de IA generada: exime `contexto='smoke'` de la aceptación previa en la reserva, expone la aceptación vigente por combinación y las transferencias abiertas por versión; forward-only sobre 09/26/62–68 | 66, 68 |
| 70 | `20260919000900_70_splicing_shadow_datos.sql` | Datos y gobierno del productor local CAT-Net de splicing: fija de forma auditada la revisión marcador de `splicing-catnet` (deshabilita y restaura el trigger de inmutabilidad en la transacción), deja `splicing-trufor` inactivo por licencia, añade `etiquetas_splicing` con CHECK cerrado y las RPC de autorización/aceptación/reserva/cierre/transferencias abiertas solo worker; forward-only sobre 09/23/62–69 | 04, 23, 33, 66, 68 |
| 71 | `20260919001000_71_splicing_shadow_perfil.sql` | Perfil v9 append-only para splicing/copy-move en shadow: pipeline v9 con revisión CAT exacta, pesos `CAT_full_v2`, corte de localización, mapa 1024 y agregación `percentil_99`; compuerta con una cláusula `embedding_near_dup`; conserva recaptura e IA generada; asocia CAT-Net y TruFor con vetos anulados | 04, 07, 70 |
| 72 | `20260919001100_72_splicing_shadow_contrato.sql` | Contrato vigente de splicing shadow: CHECK de `senal_detalle.v1`/`score_card.v3` con los campos CA9 (el de `score_card.v3` sin los campos CA8 `servicio`, `prompt_version` y `categorias_ia`) y `validar_splicing_shadow()` envolviendo el escritor de corrida CA8; forward-only sobre 09/26 y 62–69 | 09, 26, 68, 70 |
| 75 | `20260919001200_75_neurocnt_corpus_mecanismo.sql` | Gobierno atómico y auditable del corpus CNT: procedencia de la verificación (`verificado_por`, `verificado_en`, `verificacion_huella`), vigencia del literal (`infraccion_literales.vigente`), guardia `trg_corpus_cnt_guardia` (clave y `creado_en` inmutables, DELETE prohibido incluso para el owner, carga reaplicada inocua), auditoría universal `trg_corpus_cnt_auditar`, RPC `publicar_corpus_cnt(jsonb)` como única vía humana y ACL de solo lectura directa; redefine `neurocnt_hijo_guardia()` con la vigencia del literal | 04, 10, 13, 14, 20, 36, 41, 47, 49 |
| 76 | `20260919001300_76_neurocnt_corpus_auditoria_always.sql` | Habilita `ENABLE ALWAYS` los triggers de auditoría del corpus en ambas tablas, de modo que ninguna escritura efectiva quede sin auditar tampoco bajo `session_replication_role='replica'`; no cambia columnas ni firmas (forward-only sobre el lote 75) | 75 |
| 77 | `20260922000100_77_neurocnt_vlm_identidad.sql` | Identidad VLM NeuroCNT separada de `innti-dev`: clave, revisión, prompt, parámetros visuales y aserción idempotente exacta; no modifica tablas ni perfiles de orquestación | 04 |
| 78 | `20260922000200_78_dataset_reutilizacion_contenido.sql` | Dataset reutilizable (DA-38): unicidad `(dataset_version, sha256)` con índice por sha256 y clave de Storage = sha256; techo del bucket `dataset` a 64 MiB; tabla `dataset_retiros_version` con balance `borrados + pendientes = huérfanos` y `detalle` de sha256; RPC `dataset_crear_version` (solo `service_role`), `dataset_retirar_version` (W y `service_role`) con protección por referencias, corrección de `dataset_estado_corpus` (suma las excluidas) y clave `dataset_limites` con su contrato; revoca INSERT/UPDATE/DELETE de `dataset_versiones` a `service_role` | 04, 12, 15, 33, 36 |
| 79 | `20260922000300_79_ia_generada_v2_identidad.sql` | CA10: identidad v2 del principal de IA generada y baja explícita de la revisión v1 (revoca su aceptación y purga su caché); forward-only sobre 09/26/62–78 | 66, 68 |
| 80 | `20260922000400_80_ia_generada_v2_contrato.sql` | CA10: `validar_ia_generada_shadow()` pasa a `ia-generada.v2` y refresca el CHECK del pipeline; forward-only sobre 09/26/62–69 | 09, 26, 68, 79 |
| 81 | `20260922000500_81_ia_generada_v2_perfil.sql` | CA10: perfil v10 append-only con la revisión `ia-generada.v2`, reutilizando los umbrales de v9; no reescribe v1–v9 | 04, 07, 79, 80 |
| 82 | `20260924000100_82_neurocnt_consulta_allowlist.sql` | Allowlist normativa (DA-39): columna `simulada` inmutable, guardia de catálogo extendida (`neurocnt_fuente_simulada_inmutable`), RPC auditada `publicar_fuente_normativa(jsonb)` como única vía humana y ACL de solo lectura directa; aserción final de superficie cerrada | 10, 27, 28, 36 |
| 83 | `20260924000200_83_neurocnt_consulta_operacion.sql` | Selección de la allowlist `fuentes_normativas_habilitadas(text, date, boolean)` (solo worker) y guardia de llamada redefinida con el predicado de simulación (`neurocnt_fuente_simulada_en_produccion`, fail-closed); forward-only sobre 28 | 28, 82 |
| 84 | `20260924000300_84_neurocnt_consulta_cierre.sql` | Integridad de cierre de consulta: `neurocnt_consulta_error_formato` (`^[a-z][a-z0-9_]{2,99}$`) y `neurocnt_consulta_error_estado` (`fallida ⇔ error_codigo`); conserva el diferido `completada ⇔ fragmentos>0` | 28, 47 |
| 86 | `20260922132238_86_decisiones_mcp.sql` | Canal común de las decisiones (§7.2): `registrar_decision_canal(uuid, jsonb, via_decision, uuid)` SECURITY DEFINER sin EXECUTE para ningún rol, con las validaciones de la API, el canal coherente (`api` sin cliente, `mcp` con cliente activo) y la idempotencia del canal mcp (`repetida`) con la solicitud normalizada entera como clave; `registrar_decision_api(uuid, jsonb)` como su puerta api con firma, columnas y ACL sin cambios; `registrar_decision_mcp(uuid, jsonb, uuid)` con EXECUTE solo para `qtpillo_api`; comprobación final de ACL, SECURITY DEFINER, escritura de las sesiones sobre `decisiones` y SELECT de `qtpillo_api` sobre las vistas de métricas; SELECT de `qtpillo_api` sobre cinco columnas de `dataset_muestras` con la política `dataset_muestras_select_api` (muestras con reporte), para que las vistas `security_invoker` de fraude, clasificación, OCR y guardrails le respondan (DA-42, DA-50) | 02, 03, 06, 08, 10, 11, 12, 13, 14, 39, 42, 45, 50 |
| 86 | `20260925000100_86_retirar_deepseek_ia_generada.sql` | Retiro por estado del candidato secundario de IA generada: `deepseek-v4-flash-vision-exp` con `activo = false` (`modelo_publicado_inmutable` excluye `activo` de su comparación) y su proveedor remoto con `autorizado = false`, sin borrar filas ni tocar el validador ni los snapshots 09/26/62–78; comparte número de lote con `20260922132238_86_decisiones_mcp` y se cita siempre por versión completa | 04, 25, 33, 66 |
| 87 | `20260922180351_87_integracion_demo.sql` | Modo demo de la consola de integración (DA-53): `integracion_demo` en `configuraciones_clave_dominio` junto a `dataset_limites` y las ocho anteriores, `config_integracion_demo_esquema` como copia literal de `integracion_demo.v1` y versión 1 vigente con el modo demo apagado; publicar sigue siendo `publicar_configuracion()` y la lectura, la de V, A y W | 04, 35, 37, 41, 44, 49, 78 |
| 88 | `20260926000100_88_splicing_oficialidad_por_productor.sql` | Oficialidad por productor del benchmark de splicing: `validar_splicing_shadow()` deja de bloquear al principal por exclusiones de gobernanza (siguen visibles en `candidatos_excluidos`; solo `adaptador_no_disponible` la bloquea) y añade la RPC `preparar_benchmark_splicing` (solo worker) con `etiquetas_splicing`; sin columnas nuevas, forward-only sobre 72 | 72, 78 |
| 89 | `20260927000100_89_neurocnt_evaluador_identidad.sql` | Identidad del evaluador normativo (DA-55): `neurocnt-evaluador-innti-dev` (`tipo=llm`, revisión `innti-dev+prompt:neurocnt-evaluacion.v1`, prompt `neurocnt-evaluacion.v1`, parámetros cerrados de perímetro textual) con aserción idempotente exacta `P0001 neurocnt_evaluador_identidad_incompatible`; no modifica tablas ni identidades existentes | 04, 27 |
| 90 | `20260928000100_90_grant_extensions_worker.sql` | USAGE del esquema `extensions` para `qtpillo_worker` (§11.1): el cast cliente `::extensions.vector` de `antifraude.fijar_embedding_ca5` se resuelve bajo su rol; no concede EXECUTE ni cambia políticas | 01, 51 |
| 91 | `20260929000100_91_neurocnt_corpus_contenido.sql` | Contenido cotejado del corpus CNT: carga la descripción oficial de las 5 infracciones y el texto + la cita por literal de los 19 literales (Res. 3027/2010 art. 1; SISJUR i=40067), **sin verificar**; corrige `C.02/g` a la secuencia oficial (a-m) y recoteja `C.24/e`; aserción final `corpus_contenido_incompleto`; evidencia en `docs/cotejo-cnt/` | 20, 75 |
| 92 | `20260929000200_92_neurocnt_toma_por_ejecucion.sql` | NeuroCNT: `tomar_neurocnt_de(text, uuid)` (solo worker) toma exactamente la ejecución que registró la corrida, con la semántica de lease de `tomar_neurocnt`; `registrar_neurocnt` identifica el trabajo sin `max_intentos`, que es presupuesto y no identidad; el análisis se completa con su subtrabajo en estado terminal, incluido `fallida_definitiva` ([neurocnt.md](neurocnt.md)) | 27, 28 |
| 93 | `20260929000300_93_cobertura_sin_canceladas.sql` | `v_cobertura_metricas` cuenta solo las corridas no canceladas: una cancelada conserva el DEFAULT `simulado` de `origen_dato` sin haberse ejecutado y no es real ni simulada; misma forma, `security_invoker` y grants, con comprobación final | 08, 12, 14, `20260922132238_86_decisiones_mcp` |
| 94 | `20260930000100_94_neurocnt_clasificaciones_insert.sql` | La política `clasificaciones_insert_worker` admite las tres fuentes que el pipeline produce (`vlm`, `motor_reglas` y `neurocnt`); mismo rol, comando y nombre | 13, 27 |
| 95 | `20261001000100_95_mcp_oauth_opencode.sql` | Broker OAuth 2.1 del canal OpenCode del MCP: cinco tablas privadas al broker (`mcp_oauth_clientes`, `mcp_oauth_grants`, `mcp_oauth_codigos`, `mcp_oauth_tokens`, `mcp_confirmaciones_decision`), con RLS y sin privilegio para ninguna sesión, que guardan solo hashes SHA-256 y metadatos; quince puertas SECURITY DEFINER con EXECUTE exclusivo de `qtpillo_api` (registro de cliente, transacción de autorización, canje de código de uso único, resolución, rotación y revocación de tokens, y confirmaciones de decisión ligadas a uid, cliente, expediente, acción y hash del cuerpo); no escribe `decisiones` ni custodia | 03, 05, 10, 11, 12, 86 |
| 96 | `20261001000200_96_expediente_captura.sql` | Número de expediente al crear (DA-62): `reportes_asignar_numero()` y `trg_reportes_zz_numero_expediente` (BEFORE INSERT); `reportes_emitir_creado()` emite `expediente_asignado` tras `reporte_creado`; asignación retroactiva a los reportes no purgados sin número, por `recibido_en`, con su evento y aserción final. Metadatos de la captura (DA-61): columna `reportes.metadatos_captura` con CHECK `reportes_metadatos_captura_esquema` (copia literal de `metadatos_captura.v1`), CHECK `reportes_metadatos_origen_coherente` e inmutabilidad (`metadatos_inmutables`, con la única excepción de la purga); `crear_reporte()` SECURITY DEFINER con `p_metadatos_captura`, coherencia vía/origen (`metadatos_incoherentes`) y retorno de `numero_expediente`, como única puerta de ingesta: sin INSERT de `authenticated`/`anon` sobre `reportes`, `evidencias` y `analisis` y sin sus políticas de INSERT. Retención: `metadatos_captura_anonimizados()` y `ejecutar_retencion()` que la aplica al purgar. `firmar_evento()` solo sobre `decision_registrada`, con firma de 64 bytes y clave `ed25519` vigente (`firma_evento_no_firmable`, `firma_longitud_invalida`, `clave_firma_no_vigente`), y `revoke execute` a `qtpillo_worker` | 06, 10, 13, 14, 17, 18, 25, 45 |
| 97 | `20261001000300_97_politica_shadow_por_pipeline.sql` | `politica_senal_perfil()` decide la política de las señales shadow por la versión del pipeline del perfil, con la regla de PixelGuard (`moire_fft` desde v7, `ia_generada_prob` desde v8, `splicing_prob` y `trufor_prob` desde v9): un perfil publicado con otra clave sobre un pipeline existente carga en el worker y v1–v10 conservan su política; misma firma y EXECUTE solo para `qtpillo_worker` | 07, 35, 73, 81 |
| 98 | `20261001000400_98_devolver_bucle_error_analisis.sql` | Cierre del bucle del error de análisis tras una devolución: `es_error_analisis_recurrente()` distingue el primer error del recurrente; en `error_analisis` el primero solo admite `devolver` y el recurrente solo `rechazar`, sin score y con categoría `evidencia_insuficiente` u `otro`, en `decisiones_referencias` y `decisiones_aplicar`; `error_analisis` → `rechazado` solo desde el trigger de la decisión; `registrar_decision_canal()` normaliza esa fila a `score_id` nulo por la API y el MCP | 02, 06, 08, 11, 25, 55, 86 |
| 99 | `20261001000500_99_metricas_y_medicion.sql` | Métricas de operación, cifras públicas y medición de uso (DA-65 a DA-67): tablas `estadisticas_publicas_instantaneas` (CHECK con la copia literal de `estadisticas_publicas.v1`) y `eventos_uso` (CHECK de dominio y de coherencia de `eventos_uso.v1`), ambas con RLS sin políticas ni privilegios de cliente; `metricas_operacion()` y `metricas_uso()` para V y A; `estadisticas_publicas()` para `anon` y `authenticated`; `registrar_eventos_uso()` solo para `anon` sin sesión, con los topes de 3 000 eventos por día y 300 por visita; `calcular_estadisticas_publicas()`, `retencion_eventos_uso()` y las ayudas de la supresión (`estadisticas_suprimir()`, `estadisticas_proteger_periodo()`, `estadisticas_proteger_meses()`, `estadisticas_cifra()`) sin EXECUTE de clientes; jobs `estadisticas_publicas_refrescar` y `retencion_eventos_uso`; el bloque final comprueba RLS y EXECUTE rol por rol y calcula la primera instantánea | 02, 03, 06, 08, 09, 10, 11, 14, 17, 31, 37, 40, 42, 96 |
| 99 | `20261001000600_99_ocr_plate_recognizer_identidad.sql` | Identidad del OCR de placas con Plate Recognizer Cloud: una única fila de catálogo `ocr-plate-recognizer` en `modelos_ia` (tipo `ocr`, versión `cloud-1`, licencia `comercial`) que la lectura de la placa objetivo referencia como `modelo_ocr_id`; idempotente, aborta con `ocr_plate_recognizer_identidad_incompatible` si la clave existe con otra identidad. Sin cambios de esquema | 04, 08, 14 |
| 100 | `20261001000700_100_aviso_legal_v2.sql` | Aviso de tratamiento de datos `2026-09-v2` (DA-68): cierra el vigente solo por `vigente_hasta` e inserta el texto revisado byte a byte; aborta si la huella calculada no es la esperada; un consentimiento con el aviso `2026-09-v1` falla con `aviso_legal_no_vigente` (§5.1). Sin cambios de esquema | 04, 06, 19 |
| 100 | `20261001000800_100_rechazo_sin_evaluacion.sql` | Cierre de un expediente sin evaluación vigente: un reporte sin `score_vigente_id` no se aprueba ni se marca duplicado; en `en_revision` sin score el rechazo es válido con `score_id` nulo y categoría `evidencia_insuficiente` u `otro`, como el rechazo del reanálisis fallido del lote 98. Reemplaza entera la guarda `decisiones_referencias` y cambia solo el contexto del score y de la categoría | 02, 06, 11, 25, 98 |
| 101 | `20261001000900_101_completar_limpia_error_obsoleto.sql` | `completar_analisis()` deja `error_codigo` y `error_ultimo` en null en la misma sentencia que cierra la corrida, con la misma firma, definer y grants; backfill de las corridas ya completadas con un error del intento anterior, sin cambiar su estado ni emitir eventos | 08, 16, 25 |
| 102 | `20261001001000_102_declarar_origen_corrida.sql` | `declarar_origen_analisis(uuid, origen_dato)`, solo para el worker: declara `real` una corrida `en_proceso` apenas conoce sus fuentes (declare-once; `simulado` es no-op; rechaza las corridas del simulador), y `trg_analisis_origen_inmutable`, que impide reetiquetar el origen salvo `simulado` → `real` del worker o la reserva para el simulador. Sin backfill | 02, 08, 16, 25, 42 |
| 102 | `20261002000100_102_placa_intento_estado.sql` | `vehiculos_reporte.intento_estado` (`no_intentada` por defecto, `en_curso`, `sin_resultado`, `obtenida`) y `consulta_fallida`, con su CHECK y el índice de la fila objetivo por reporte; backfill neutro | 08, 96 |
| 103 | `20261002000200_103_mapa_forense_png.sql` | El mapa forense es un PNG sin pérdida: el bucket `evidencias-derivadas` admite `image/png` y `evidencias_mime` fija `image/png` para `mapa_forense`, `image/jpeg` o `image/webp` para la redactada y la miniatura y los cuatro MIME del original. Sin tablas ni funciones nuevas | 02, 06, 15 |
| 104 | `20261002000300_104_registro_catnet.sql` | Registro de CAT-Net v2: la ficha `splicing-catnet` declara código Apache-2.0 y pesos CC-BY-4.0, el SHA-256 de `CAT_full_v2`, la evidencia de licencia (README de la revisión fijada) y `autorizacion_operativa` para operar en shadow; la identidad del modelo no cambia. Desactiva `trg_modelo_publicado_inmutable` solo durante su sentencia y aborta si la ficha o el trigger no quedan como se espera | 04, 28, 70 |
| 105 | `20261002000400_105_vlm_innti_capacidades.sql` | Capacidades VLM del proveedor innti: alta de `vlm-innti-dev` (por defecto) y `vlm-innti-dsp` en `modelos_ia`, retiro por estado (`activo = false`) de `vlm-claude-haiku-4-5` y perfil `perfil-2026-09-v12` sobre el pipeline v10 con `ocr_placa` → `ocr-plate-recognizer` y `clasificacion_vlm` y `deteccion` → `vlm-innti-dev` | 04, 07, 23, 24, 81, 99 |
| 106 | `20261002000500_106_splicing_compuerta_amplia_shadow.sql` | Compuerta amplia en shadow: clona el perfil vigente en `perfil-2026-09-v13` con una fila de pipeline nueva que conserva `version: "v10"` y **sin** la clave `splicing` en `compuertas` (etapa incondicional), con los topes 150 000/450 000 y las asociaciones de CAT-Net y TruFor; retira la vigente por `estado` (nunca por clave) y publica v13 en la misma transacción. Extiende el CHECK `dataset_etiquetas_splicing_esquema` con la categoría `edicion_sitio` y el método `edicion-sitio-manual.v1` y su regla cruzada (real, sin variante, semilla 0). No reescribe snapshots ≤ 104 ni `politica_senal_perfil` | 04, 07, 70, 81, 88, 97 |
| 107 | `20261002000600_107_retirar_catalogo_vestigial.sql` | Retiro por estado (`activo = false`, sin borrar) de `embedding-dinov2-base`, `recaptura-fft-gb` y `detector-ia-siglip-dinov2`, superadas en el catálogo; `modelo_publicado_inmutable` no compara `activo` | 04, 25, 105 |
| 108 | `20261002000700_108_recaptura_revision_freno.sql` | Freno de recaptura confirmada en la coherencia de scores: `antifraude.recaptura_confirmada()` relee `senales_antifraude` con la conjunción del freno; `scores_evidencia_coherente` admite una evidencia confirmada acotada por debajo de `umbral_alto` y `scores_coherente` marca `revision_sugerida` por divergencia o por recaptura confirmada; no reescribe corridas previas | 09, 35, 63, 97 |
| 108 | `20261003000100_108_neurocnt_evaluacion_relato.sql` | Contrato de entrada de la evaluación (DA-72): reemplaza el CHECK `neurocnt_evaluacion_entrada_esquema` por la unión exacta de las generaciones `neurocnt_solicitud_evaluacion_normativa.v1` y `.v2` (con el apartado opcional `relato_ciudadano`); valida las filas existentes y admite las nuevas. Generado por `packages/contracts/evaluacion_relato_contracts.py` (test 98) | 29, 100 |
| 109 | `20261003000200_109_neurocnt_evaluador_identidad_v2.sql` | Identidad del evaluador a prompt v2 (DA-72): misma clave `neurocnt-evaluador-innti-dev`, revisión `innti-dev+prompt:neurocnt-evaluacion.v2`, prompt `neurocnt-evaluacion.v2` y `parametros.schema_entrada = neurocnt_solicitud_evaluacion_normativa.v2`, con el trigger de inmutabilidad deshabilitado solo para esa sentencia y aserción idempotente `P0001 neurocnt_evaluador_identidad_incompatible` | 89, 108 |
| 110 | `20261003000300_110_aviso_legal_v3.sql` | Aviso de tratamiento de datos `2026-09-v3` (DA-68/DA-72): cierra `2026-09-v2` solo por `vigente_hasta` e inserta el texto revisado byte a byte que declara el análisis de la descripción por la IA y la entrega al proveedor; aborta si la huella calculada no es la esperada; un consentimiento con `2026-09-v2` falla con `aviso_legal_no_vigente` (§5.1). Sin cambios de esquema | 06, 100 |
| 111 | `20261003001000_111_mapa_territorial.sql` | Mapa territorial (DA-73): enum `tipo_territorio`, tablas `fuentes_geograficas` y `territorios` con RLS sin políticas ni privilegios de cliente, trigger `territorios_jerarquia`, índice GiST de `geom`; `territorios_geojson()`, `mapa_territorial_reportes()` y `detalle_territorial_reportes()` para V y A; `supresion_k()` y las ayudas `mapa_territorial_*` sin EXECUTE de clientes | 01, 02, 03, 04, 06, 08, 09, 37 |
| 112 | `20261003001100_112_datos_territorios_valle_aburra.sql` | Datos: 3 fuentes y 365 territorios del Valle de Aburrá (§5.11, §13), generados por `infra/territorios/preparar_territorios.mjs`; el bloque final aborta con `23514 territorios_conteo_inesperado` si los conteos no son los esperados | 21, 111 |
| 113 | `20261003001200_113_reconciliar_senales_score.sql` | Reconciliación por par de señales y score: `antifraude.reconciliar_senales_score(uuid, uuid, jsonb, jsonb)`, SECURITY DEFINER con EXECUTE solo para `qtpillo_worker`, reconcilia en una invocación las señales de una evidencia (borra las claves ausentes y actualiza las presentes) y su score, sin ampliar los grants de tabla del worker, de modo que el reintento de una corrida no compara el recálculo contra las señales del intento previo | 02, 09, 14, 62 |
| 114 | `20261003001300_114_metricas_evaluacion_impacto.sql` | Métricas de evaluación continua e impacto (DA-79, DA-80): índice `reportes_recibido_idx`; `metricas_guardas()` (definer) y `metricas_universo()` (invoker) sin EXECUTE de clientes; `metricas_evaluacion_continua()` y `metricas_impacto()` (definer) solo para `authenticated`, con la guarda de rol dentro; bloque final que comprueba seguridad, volatilidad, `search_path` y EXECUTE por rol | 02, 03, 04, 06, 07, 08, 09, 10, 11, 28, 62, 97, 99, 102 |
| 115 | `20261004000100_115_neurocnt_corpus_aplicabilidad.sql` | Corpus CNT: columna `aplica` (default true) en `infracciones` e `infraccion_literales`, gobernada solo por `publicar_corpus_cnt()` como `vigente` y `verificado`, e independiente de ellas; la habilitación de NeuroCNT exige además código y literal aplicables | 04, 75 |
| 116 | `20261004000200_116_webhook_saliente.sql` | Avisos salientes del webhook hacia SSDD (CA-webhook-saliente-ssdd): tablas `avisos_salientes` y `avisos_intentos`, clave de configuración `webhook_saliente` en el dominio | 03, 10, 11 |
| 116 | `20261004000300_116_comparador_vehiculo.sql` | Comparador del vehículo objetivo: `vehiculos_reporte.color_obs`, `marca_obs` y `clase_obs` (observado en la imagen) con sus confianzas y `comparacion_vehiculo`, sin tocar `color` y `marca` (registrales); etapa `comparador_vehiculo` | 08, 26, 105 |
| 117 | `20261005000000_117_runt_activacion_produccion.sql` | Activación productiva del mock RUNT (`runt-mock-v1`) en un perfil nuevo | 105 |
| 118 | `20261005000100_118_pico_placa_aplicabilidad.sql` | Reglas de pico y placa: decisión operativa de aplicabilidad (CA-pico-placa-aplicabilidad) | — |
| 118 | `20261005000200_118_avisos_envio_manual.sql` | Envío manual de avisos salientes (CA-avisos-envio-manual): `avisos_intervenciones_manuales` | 116 |
| 124 | `20261006000100_124_endurecimiento_seguridad.sql` | Endurecimiento (DA-84): `auditoria_log` sin INSERT de `authenticated` ni de W y con lectura por columna; `v_trazabilidad` sin `actor_id` ni `detalle` de auditoría; W sin INSERT en la cadena ni `autenticar_cliente_integracion`; `registrar_acceso_evidencia()` con un registro por actor identificado, evidencia y motivo cada 60 s; `auditoria_rechazos_agregados` y `verificar_expediente()` que agrega las consultas sin expediente; nombre de original y cuota en `originales_insert_propia_carpeta`, `storage_purgas_huerfanos` y `purgar_huerfanos_storage()` a los 8 días con URL codificada; `trg_senales_catalogo_publicada_inmutable`; `trg_zz_auditoria_administracion` en doce catálogos y `dias >= 30`; UPDATE de `perfiles` solo en `alias` y `rol`; `crear_reporte()` que valida antes de tomar número y comprueba Storage; número de expediente sin truncar; `verificar_cadena` sin `anon`; guarda de rol en `registrar_evaluacion_corrida()`; `purgar_mcp_vencidos()`; `ultimo_uso_en` cada 5 minutos; `conteos_bandeja()`; jobs `storage_huerfanos_purgar`, `mcp_oauth_purgar` y `auditoria_rechazos_purgar` | 02, 03, 06, 07, 10, 12, 13, 14, 15, 17, 35, 36, 38, 73, 95, 96 |
| 125 | `20261006000200_125_cola_posesion_y_limites.sql` | Cola con posesión (DA-82): `latir_analisis`, `completar_analisis`, `reintentar_analisis`, `marcar_analisis_incompleto` y `marcar_analisis_incompleto_definitivo` con `p_worker_id` y `p_intento` opcionales (`analisis_posesion_perdida`), `liberar_analisis()` y la transición `en_proceso` → `pendiente` solo por ella (`analisis_transicion_estado`, `analisis_emitir_custodia` con `resultado: liberado`); `recuperar_analisis_colgados()` con `FOR UPDATE SKIP LOCKED`; `statement_timeout` e `idle_in_transaction_session_timeout` por rol de conexión; `ejecutar_retencion()` por lotes; índices de claves foráneas | 08, 16, 25, 42, 55, 96, 101, 115 |
| 126 | `20261006000300_126_mcp_confirmacion_atomica.sql` | MCP: confirmación consumida con la decisión y refresh OAuth ligado | 95, 124 |
| 132 | `20261011000700_132_avisos_salientes_endurecimiento.sql` | Avisos salientes: reclamo de la entrega (`reclamar_avisos`, `reclamar_aviso`, columnas `reclamo_id`, `reclamado_por`, `reclamado_hasta`), `registrar_intento` y `marcar_resultado` con el reclamo vigente y cierre solo desde `pendiente`; `purgado_en`, placa, `hash_cuerpo` y firma fuera del aviso al purgar y `aviso_purgado()`; modo manual de `reclamar_aviso` solo para `qtpillo_api` e intervención manual con reclamo; política `avisos_salientes` y borrado por lotes en `ejecutar_retencion()` (sobre la del 131, que conserva el ciclo de vida del vídeo) con `avisos_append_only`; índice por `actualizado_en`; intervenciones sin `actor_sub` para `authenticated`; EXECUTE sin `service_role`; cuota y nombre de clip en `clips_insert_propia_carpeta` (`storage_cuota_clips_disponible`) | 03, 06, 116, 118, 119, 120, 124, 125, 131 |
| 140 | `20261020000100_140_retroalimentacion_validador.sql` | Retroalimentación del equipo (DA-89): enums `campo_retroalimentacion`, `objetivo_retroalimentacion`, `veredicto_retroalimentacion` y `fuente_sugerencia`; tabla `retroalimentaciones` con RLS sin políticas ni privilegios, append-only (`trg_retroalimentaciones_inmutable`) salvo la anonimización de la retención (`trg_retroalimentacion_retencion` sobre `reportes`); `distancia_edicion()`; `retroalimentacion_solicitud_valida()`, réplica en SQL de la copia literal de `retroalimentacion_solicitud.v1` (vigilada por `packages/contracts/retroalimentacion_contracts.py`); `registrar_retroalimentacion()` con sus nueve rechazos en orden, candado por persona, copia del servidor y auditoría sin placa ni comentario; `retroalimentaciones_reporte()` sin ids de personas (§5.7, §7.2) | 03, 08, 09, 10, 11, 28, 96, 116 |
| 141 | `20261020000200_141_metricas_retroalimentacion.sql` | `metricas_guardas()` exige cuenta no anónima (también para las métricas del lote 114); `metricas_retroalimentacion()` (DA-90): acierto por campo y fuente de las vigentes, cobertura sobre lo revisado, auditoría de los descartes y acuerdo entre personas, con las guardas y el universo de `metricas_guardas()`/`metricas_universo()` (§7.2) | 114, 140 |
| 142 | `20261020000300_142_casos_parecidos.sql` | `casos_parecidos()` y `casos_parecidos_firma()` (DA-91): casos ya decididos del mismo origen con la misma firma de propuesta, por niveles 1–3, con k = greatest(5, `k_minimo`) y supresión; EXECUTE para V/A con cuenta y `qtpillo_worker` (§7.2) | 11, 28, 37 |
| 143 | `20261020000400_143_aviso_v4_exclusion_entrenamiento.sql` | Aviso `2026-10-v4` (DA-68, DA-94; cierra v3 por `vigente_hasta`, huella comprobada); `reportes.entrenamiento_fotos_excluidas`, `entrenamiento_excluido_en` y `entrenamiento_exclusion_via` con `trg_reportes_exclusion_entrenamiento` (irreversible); `crear_reporte` con una sola firma de 16 parámetros (`p_excluir_fotos_entrenamiento`) y los grants del lote 124; `crear_reporte_clip` con una sola firma de 17 parámetros (el mismo parámetro, que pasa a `crear_reporte`) y los grants del lote 122; `excluir_reporte_entrenamiento()` y `preferencia_entrenamiento()` del autor | 04, 06, 10, 96, 110, 120, 121, 122, 124 |
| 144 | `20261020000500_144_exportacion_entrenamiento.sql` | Exportación del dataset (DA-92, DA-93): enums `nivel_entrenamiento` y `estado_exportacion_entrenamiento`; tablas `exportaciones_entrenamiento` y `casos_entrenamiento_exportados` sin políticas ni privilegios; nivel, materia sin uuid y huella; seis funciones solo para `qtpillo_worker`; `trg_entrenamiento_retiro` (retiro total al purgar y de fotos al excluir); color y marca observados (`color_obs`, `marca_obs`) | 08, 09, 11, 28, 116, 140, 143 |
| 145 | `20261020000600_145_neurocnt_casos_referencia.sql` | NeuroCNT v3 con casos de referencia (DA-95): CHECK `neurocnt_evaluacion_entrada_esquema` = unión exacta v1-v2-v3 (vigilada por `packages/contracts/neurocnt_v3_contracts.py`); `neurocnt-evaluador-innti-dev` a `neurocnt-evaluacion.v3` (mismo id); clave `neurocnt_casos_referencia` con su CHECK y la versión 1 encendida; `neurocnt_casos_referencia_vigente()` solo W; `metricas_concordancia_evaluador()` | 41, 87, 108, 109, 116, 141, 142 |
| 146 | `20261020000700_146_neurocnt_vlm_prompt_v3.sql` | Percepción visual NeuroCNT a prompt v3: misma clave `neurocnt-vlm-innti-dev` (mismo id), revisión `innti-dev+prompt:neurocnt-percepcion.v3` y prompt `neurocnt-percepcion.v3` (texto fijado en el worker por su SHA-256: solo el vehículo objetivo, una clave `unico` una vez aunque haya varios vehículos, a lo sumo un soporte por evidencia, descripción corta sin textos ni placas); parámetros sin cambios; fila actualizada con `trg_modelo_publicado_inmutable` deshabilitado solo para esa sentencia y guardia final `neurocnt_vlm_identidad_incompatible`. Abrir una extracción exige desde entonces el prompt v3 (`neurocnt_modelo_invalido`); las extracciones v2 conservan su `prompt_version` | 04, 28, 77 |
| 147 | `20261020000800_147_neurocnt_recuperacion.sql` | Recuperación de NeuroCNT (DA-56, DA-82): `neurocnt_cerrar_llamadas_abiertas()` (sin EXECUTE) cierra las llamadas de un intento perdido con las filas que su cierre exige (`extraccion_evidencias`; `evaluacion_hechos` y `evaluacion_consultas`) y la usan `tomar_neurocnt` y `tomar_neurocnt_de`; `recuperar_neurocnt_colgados()` y el job `neurocnt_recuperar_colgados` (cada 5 min) cierran los leases vencidos (`neurocnt_lease_expirado`) y los subtrabajos vivos de un análisis cerrado o reservado al simulador (`neurocnt_analisis_cerrado`); `reintentar_analisis` espera al lease con `neurocnt_ejecucion_no_tomada` y no consume el primer intento de la racha; `analisis_emitir_custodia` marca esa espera con `resultado: pospuesto` | 08, 17, 28, 42, 84, 92, 125 |
| 151 | `20261021001700_151_mapa_territorial_estrategico.sql` | Mapa territorial estratégico (DA-97): `mapa_territorial_k()` (1, sin EXECUTE de clientes) del que toman k `mapa_territorial_reportes` y `detalle_territorial_reportes` (redefinidas desde el lote 111 cambiando solo k y su comentario: cifras exactas); `resumen_territorial_reportes()` (definer, EXECUTE de `authenticated`, solo V y A) | 111 |

Las migraciones de PixelGuard (CA3 a CA9) y las correctivas 73 y 74, por timestamp. En el historial remoto la versión `20260914000200` ejecutó el contenido del Realtime (hoy `20260914000201`), y el de `20260914000200`, `20260914000301` y `20260914000400` entró como `20260916000310`, `…320` y `…330`; por eso esas cuatro versiones figuran como aplicadas sin volver a ejecutarse (`supabase migration repair --status applied`, [verificacion-base.md](../verificacion-base.md)).

| # | archivo | contenido |
|---|---|---|
| 34 | `20260914000200_34_pixelguard_senales_deterministicas.sql` · `20260916000310_34_ca3_reconciliacion.sql` | CA3: CHECK `c2pa.v1` en `evidencias.c2pa`; bloque `captura` del pipeline; pipeline v3 y perfil `perfil-2026-09-v3` |
| 34 | `20260914000201_34_realtime_reportes.sql` | `public.reportes` en la publicación `supabase_realtime` |
| 35 | `20260914000301_35_duplicados_phash_datos.sql` · `20260916000320_35_ca4_datos_reconciliacion.sql` | CA4: señal `sha256_dup`; `phash_dup` informativa en el catálogo; `fijar_phash`, `buscar_vecinos_estructurado`, `politica_senal_perfil` |
| 36 | `20260914000400_36_duplicados_phash_perfil.sql` · `20260916000330_36_ca4_perfil_reconciliacion.sql` | CA4: pipeline v4 (ventana y límite de candidatos), pesos v2, umbrales v2 y perfil v4 |
| 51–58 | `51_embeddings_near_duplicates_datos.sql` a `58_ca5_identidad_modelo_guard.sql` | CA5: modelo DINOv2 `f9e44c8`, `fijar_embedding_ca5`, `buscar_near_duplicates_ca5`, cierre determinístico, pipeline v5 y perfil v5 con su guardia de activación |
| 59–61 | `59_contexto_geotemporal_datos.sql` a `61_renombrar_contexto_geotemporal_reporte.sql` | CA6: contexto geotemporal del reporte (`persistir_contexto_geotemporal_reporte`, `obtener_contexto_geotemporal_reporte`), pipeline v6 y perfil v6 |
| 62–65 | `62_recap_shadow_enum.sql` a `65_recap_shadow_contrato.sql` | CA7: estado `shadow`, recaptura FFT en shadow, pipeline v7 y perfil v7, contratos `senal_detalle.v1` y `score_card.v3` |
| 66–69 | `66_ia_generada_shadow_datos.sql` a `69_ia_generada_smoke_bootstrap.sql` | CA8: productor remoto de IA generada en shadow y su gobierno (§17), umbrales v3, pipeline v8 y perfil v8 |
| 70–72 | `70_splicing_shadow_datos.sql` a `72_splicing_shadow_contrato.sql` | CA9: CAT-Net local en shadow y su gobierno (§18), umbrales v4, pipeline v9 y perfil v9 vigente |
| 73 | `73_acl_simulador_y_cadena_evaluaciones.sql` | `proyeccion_modelos_perfil()` compartida por `perfil_vigente()` y `perfil_por_id()` con las reglas por versión de pipeline (§7.2); `perfil_por_id()` para W, Sim, V y A y `perfil_vigente()` solo para W; `registrar_evaluacion_corrida()` para A, W y Sim con sus pasos internos sin EXECUTE; `politica_senal_perfil()` solo para W; `config_pipeline_esquema` copia literal de `pipeline.v1` más el bloque `contexto_geotemporal` exigido en v6; comprobación final de ACL y de productor único por señal |
| 74 | `74_contrato_evaluaciones_corridas.sql` | `evaluaciones_corridas_payload_esquema` copia literal de `evaluacion_corrida.v1` expandido (claves cerradas en la corrida y en `resultados`, bloques `recaptura_shadow`, `ia_generada_shadow`, `splicing_shadow` y `candidatos_excluidos`) junto a la comprobación estructural de `version` y `resultados` |
| 85 | `20260922000600_85_volumen_bytes_y_cache_ia_generada.sql` | `evaluaciones_corridas_payload_esquema` pasa a copia literal de `evaluacion_corrida.v1` con `$defs/bytes` (`integer`, mínimo 0, sin tope): `volumen_bytes` de IA generada y splicing deja de heredar el cap de conteo (1e8); corrige `fijar_cache_ia_generada` (referencia ambigua de `id` frente a su parámetro OUT) que dejaba la caché de IA generada sin escribir; no toca snapshots ni los casts `::integer` de los validadores; depende de 74 |

### 15.2 Las 107 pruebas pgTAP actuales (baseline histórico de 37 conservado)

En `supabase/tests/`, ejecutados con `supabase test db`. Cada archivo cubre un lote o un mecanismo transversal. La numeración llega a 77 sin huecos y sigue con archivos que llevan su número (95, 97, 98, 99, 101, 102, 104 a 107, 111, 114, 116, 118, 124 a 126, 131, 132 y 140 a 145), y cinco prefijos (`16`, `34`, `35`, `36` y `64`) tienen dos archivos; los dos `64` se citan por nombre completo.

| archivo | qué cubre |
|---|---|
| `01_estructura.sql` | Existen los 2 esquemas, las 76 tablas (67 en `public` y 9 en `antifraude`), los 45 enums, las 10 vistas, las 7 extensiones, las 274 funciones de `public` y `antifraude`, los roles `qtpillo_worker`, `qtpillo_api` y `qtpillo_simulador` sin `BYPASSRLS`; RLS habilitada en las 76; funciones con `search_path` vacío |
| `02_catalogos.sql` | Restricciones de catálogo: formato de código, cuantía positiva, `valor_smldv` generado, `valor_teorico` calculado por trigger, `nulls not distinct` en festivos, licencia AGPL rechazada, terna de modelo única, timezone inválida rechazada; inmutabilidad de `configuraciones` y `avisos_legales`; un solo aviso y una sola versión vigente por clave |
| `03_reportes_write_first.sql` | `crear_reporte()`: exige sesión, 1..3 evidencias, rutas bajo `<uid>/<reporte_id>/`, consentimiento contra el aviso vigente, `recibido_en` de servidor, autor = `auth.uid()`, geofence, corrida v1 pendiente con perfil estampado, eventos `reporte_creado`/`evidencia_recibida`/`analisis_encolado`; rollback total ante fallo |
| `04_evidencias_write_once.sql` | Trigger write-once (columnas probatorias, DELETE, `integridad_verificada_en`), bucket/tipo coherentes, MIME por tipo (el mapa forense solo en PNG), formato de ruta, lista blanca EXIF, esquema de detecciones, unicidad parcial de mapas forenses, `hash_coincide` generado |
| `05_maquina_estados.sql` | Transiciones permitidas y prohibidas de `reportes` y de `analisis`; `aprobado`/`rechazado`/`devuelto` solo desde `decisiones_aplicar`; `numero_expediente` una vez; `decision_final_en` por los tres caminos; `duplicado` exige `duplicado_de`; `completado` exige score; `incompleto`/`fallido` exigen `error_codigo` |
| `06_custodia_cadena.sql` | Génesis, secuencia consecutiva, `hash_anterior`, hash recomputado igual al almacenado, `clock_timestamp`, actor desde `auth.uid()`, payload sin claves prohibidas ni decimales ni textos largos, inmutabilidad (solo firmar), REVOKE, `verificar_cadena` detecta manipulación, `firmar_evento`, `evidencia_verificada` al fijar `integridad_verificada_en` |
| `07_rls_roles.sql` | La matriz de §11 simulando JWT (`set local role` + `request.jwt.claims`, incluido `is_anonymous`) y los roles `qtpillo_worker` y `qtpillo_api`: cada celda vacía deniega, cada celda llena permite; el autor no ve scores ni señales; el validador no ve el log administrativo; `qtpillo_api` lee el expediente y solo escribe auditoría; `decisiones` solo tiene políticas de lectura; `reportes`, `evidencias` y `analisis` no tienen política de INSERT para sesiones (la ingesta entra por `crear_reporte()`) |
| `08_decisiones.sql` | Las decisiones entran por `registrar_decision_api()` como `qtpillo_api` con los claims del validador; el INSERT directo de validador y ciudadano falla con `42501`; rol de validación, no-autoevaluación, estado requerido, `score_id` obligatorio salvo devolver, clasificación `humano` al aprobar, `decision_final_en`, corrida N+1 al devolver, `hash_motivo` en la cadena, fila de auditoría, append-only |
| `09_storage_politicas.sql` | Los 3 buckets con sus límites y MIME; INSERT solo en la propia carpeta con dos niveles; sin SELECT/UPDATE/DELETE en originales; SELECT de derivadas por autor y validador; `dataset` invisible |
| `10_cola_jobs.sql` | `tomar_analisis` con SKIP LOCKED (dos sesiones no toman la misma), `sin_perfil_vigente`, latido, `reintentar_analisis` con backoff (120 s, 240 s) y `error_analisis` al agotar, `marcar_analisis_incompleto`, `cancelar_analisis`, `recuperar_analisis_colgados`; los 6 jobs registrados en `cron.job`, con el horario y la sentencia de `estadisticas_publicas_refrescar` y `retencion_eventos_uso`; `ejecutar_retencion(true)` por política con `retencion_solicitada` y `retencion_datos_anonimizados`, y `reconciliar_retencion`; la cadena íntegra tras purgar |
| `11_verificar_expediente.sql` | Salida sin datos personales (sin `actor_id`, ubicación, placa, descripción, motivo, alias, payload); horas redondeadas; `null` para inexistente con fila `denegado` en auditoría; expediente purgado sigue verificándose; `limites_captura()` público |
| `12_seeds_normativos.sql` | Idempotencia en tres pasadas; 2026 con `valor_smldv = 58 363,50`; 5 infracciones, 19 literales, 5 valores; 3 ciudades y solo Medellín activa; 10 reglas sin verificar; 18 festivos; toda fila normativa con `fuente_normativa` no nula; el corpus CNT llega **cotejado** por `20260929000100_91_neurocnt_corpus_contenido` (0 `PENDIENTE:`, 0 placeholders; ninguna fila verificada sin procedencia —persona, instante y huella del texto vigente— ni huella sin persona, lo que sigue siendo cierto después de la firma; `C.02` con la secuencia a-m y `C.02/g` = distancia de 30 cm, `C.14/c` = ciclorrutas, `C.24/e` = casco de la Res. 3027) y los catálogos ajenos conservan su conteo de `PENDIENTE:`/`verificado = false`; ninguna migración siembra `claves_firma` (toda clave existente tiene su `clave_firma.registrada` en `auditoria_log`); las configuraciones se cuentan sobre las filas sembradas (`creado_por` null: 10 claves y 23 filas, y los valores de la última versión sembrada) y la vigencia como invariante (una versión vigente por clave), de modo que la prueba vale también con publicaciones de la administración; dos avisos legales, `2026-09-v1` cerrado y `2026-09-v2` vigente, que cita la Ley 1581 de 2012; seis jobs sin duplicados tras reaplicar |
| `13_metricas_vistas.sql` | Las 10 vistas con sus columnas exactas (contrato); `security_invoker`; filtro a `origen_dato = 'real'`; `v_mis_reportes` sin score; `v_integridad_cadena` sin `hash_cabeza`; `v_cobertura_metricas`; las vistas en vivo solo sobre corridas reales |
| `14_antifraude_catalogo_perfiles.sql` | Las 18 señales (6 bloqueantes, 10 degradantes, 2 informativas, 2 condicionales, 11 familias); coherencia del catálogo; pesos de dos niveles que suman 1,00; señal informativa con peso 0; vetos según política; `perfil_vigente()`; un solo vigente (exclusión gist); perfil vigente inmutable; constraint trigger de modelos; `v_calibracion_vigente.sin_calibrar` |
| `15_antifraude_scores.sql` | Los 8 puntos de `scores_evidencia_coherente` y los 8 de `scores_coherente` con una inserción válida y una rechazada por punto; `senales_antifraude_coherente`; renormalización e identidad Σ contribución = 100 − Σ penalización; `probabilidad_fraude` rechazada sin calibración; `score_vigente_id` fijado por trigger; `score_calculado` en la cadena; dimensión 768; `buscar_near_duplicates` excluye el propio reporte |
| `16_neuralmask_contrato.sql` | Contrato NeuralMask del lote 0099: acceso ramificado de `registrar_acceso_evidencia`, guardas y unicidad de derivadas, idempotencia, conciliación con Storage y retención |
| `16_origen_dato_cobertura.sql` | `origen_dato` default `simulado` y not null en `analisis` y `contexto_reporte`; las vistas de métricas excluyen simuladas; `v_cobertura_metricas` cuenta reales y simuladas de las corridas no canceladas; `probabilidad_plagio` separada del score y derivada de la familia `duplicado` |

| archivo | qué cubre |
|---|---|
| `17_integridad_permisos.sql` | Regresiones de privilegios mínimos, inmutabilidad, referencias entre expedientes y minimización de acceso |
| `18_contratos_canonicos.sql` | Equivalencia de 20 CHECK del lote 26 con sus contratos y sus negativos reales de pg_jsonschema (omitidos explícitamente en el arnés); `evidencias_detecciones_esquema` se prueba en `32_contratos_backoffice.sql` |

| archivo | qué cubre |
|---|---|
| `19_neurocnt.sql` | Pertenencia, snapshots exactos, cierres, token/reintentos, catálogos, soportes y permisos NeuroCNT; el default de las seis columnas de hecho es `clock_timestamp()` y la guarda de `recuperado_en` acepta ±1 s y rechaza 5 s de atraso o 2 s de adelanto (lote 47) |
| `20_neurocnt_contratos.sql` | Paridad de siete CHECK y negativos contra pg_jsonschema real |
| `21_neurocnt_retencion.sql` | Purga de snapshots/textos, autorización y conservación de hashes/custodia |
| `22_acl_funciones_supabase.sql` | Permisos efectivos y DEFAULT de futuras funciones, conservando RPC públicos y servicios; la lista blanca de `anon` y `authenticated` con `estadisticas_publicas()` para los dos, `registrar_eventos_uso()` solo para `anon` y `metricas_operacion()` y `metricas_uso()` solo para `authenticated` |
| `23_realtime_reportes.sql` | `supabase_realtime` existe, publica INSERT/UPDATE y contiene `public.reportes` una sola vez; identidad de réplica por PK; el bloque del lote 34 se reaplica dos veces sin error; `reportes_select_propio` sigue filtrando (B no ve el reporte de A, A sí) |
| `24_seguridad_autor_dataset_perfiles.sql` | Lista blanca de custodia para el autor con cuenta y en sesión anónima (nunca `score_calculado`, `clasificacion_generada`, accesos ajenos ni `motivo_codigo`), lectura completa de V, W e I y cadena íntegra en `verificar_cadena`/`verificar_expediente`; configuración y perfiles solo para V, A y W con `limites_captura()` abierta; RLS, políticas y EXECUTE del gobierno del dataset; `publicar_perfil()` solo de A, atómica (un fallo conserva el vigente) y con vigencias contiguas; `decision_final_en` en fecha de Bogotá con las 12 claves de salida |
| `25_seguridad_autor_acceso_dataset.sql` | Mapa forense en sus tres barreras; redactada y miniatura legibles por el autor con la ruta del worker; `v_mis_reportes` con diez columnas, `security_invoker` y solo lo propio; el autor sin filas en `analisis`, `clasificaciones` y `decisiones`; ACL de `neuralmask_derivada_valida`; `qtpillo_api` abre derivadas como `integracion` y, como el validador, no abre originales; escritura de `dataset_versiones` denegada, transiciones e índice de la versión activa; `app_es_administrador()` (lote 36) |
| `26_configuraciones_limite_ingesta.sql` | Dominio que admite `limites_ingesta`, `mapa_calor` y `metas_reto` y rechaza otra clave, y sus versiones 1; `publicar_configuracion` solo de A (validador, ciudadano y `anon` rechazados), versión siguiente auditada y vigente al instante; valor fuera de esquema rechazado (omitido en el arnés); límite por autor y por huella, ventana deslizante y mensaje sin datos personales, también en `crear_reporte` y sin límite si no hay configuración vigente (lotes 37, 38 y 41) |
| `27_evaluaciones_metricas.sql` | Registro por administración, worker y simulador (solo simulado); rechazo de validador, ciudadano, `anon` y `service_role`; idempotencia; incoherencias; retiro solo de administración; append-only y auditoría sin payload; `evaluaciones_serie` y `evaluaciones_ultima` exigen origen y partición, no mezclan orígenes y la RLS decide por rol; el simulador sin EXECUTE en las lecturas (lotes 39 y 42) |
| `28_mapa_calor_series.sql` | Guardas de `serie_reportes` y `mapa_calor_reportes` (rol, rango de hasta 366 días, celda permitida, ciudad con límite); series por día y semana de Bogotá sin purgados, con filtros por estado, código y ciudad; celdas, supresión k y piso `k_minimo` 5 verificados en Supabase (omitidos en el arnés) (lotes 40 y 41) |
| `29_administracion.sql` | Toda RPC de administración rechaza al validador; api key mostrada una vez y hash compatible; rotación y desactivación; escritura directa de clientes denegada; borrador y publicación de perfiles; `publicar_configuracion` con versión siguiente; `registrar_clave_firma`; auditoría de cada RPC (lotes 36, 39, 41 y 42) |
| `30_simulador.sql` | Rol sin `BYPASSRLS`; sin EXECUTE de las funciones base de la cola; `tomar_analisis` ignora reservas y `tomar_analisis_simulado` solo las toma; envoltorios que rechazan corridas del worker; escritura fuera de reserva denegada; corrida reservada siempre simulada; reserva solo de administración; `perfil_por_id` legible (lotes 42 y 73) |
| `31_solicitar_sello_expediente.sql` | `qtpillo_api` inserta el sello pendiente; idempotencia; hash ajeno o no hexadecimal, detalle con otras claves y prueba grande rechazados; sin EXECUTE para los demás roles; `sello_solicitado`; cadena íntegra y sello visible en `verificar_expediente` (lote 43) |
| `32_contratos_backoffice.sql` | Paridad exacta de los CHECK del lote 44 con sus contratos; con `pg_jsonschema` real, aceptación del ejemplo válido y rechazo de los inválidos (omitido en el arnés) |
| `33_contratos_compatibles_pg_jsonschema.sql` | Los dos CHECK del lote 46 coinciden literalmente con su esquema y no contienen `prefixItems` ni `items` booleano; el CHECK posicional `neurocnt_visual_salida_bbox_positiva` rechaza ancho o alto no positivos en cualquier soporte y acepta la caja válida (las cinco aserciones de `jsonpath` son PostgreSQL nativo; las de `pg_jsonschema` se omiten en el arnés) |
| `34_decisiones_canal_api.sql` | `registrar_decision_api()` existe, es DEFINER y devuelve las seis columnas del contrato; EXECUTE solo para `qtpillo_api` (`anon`, `authenticated`, `service_role`, `qtpillo_worker` y `qtpillo_simulador` rechazados); aprobar, rechazar, devolver y marcar duplicado por la API con `via = 'api'`, `validador_id` igual al `sub` de los claims, `score_id` vigente cuando falta o es null, estado del reporte y evento `decision_registrada` devueltos tal como quedan en `decisiones` y `custodia_eventos`; los cinco rechazos propios en el orden de la función (`decision_sin_identidad`, `decision_no_autorizada`, `decision_solicitud_invalida`, `reporte_no_encontrado`, `score_desactualizado`) y su precedencia; `decisiones_aplicar` sigue juzgando autoría y estado dentro del DEFINER, y el motivo obligatorio y los CHECK siguen siendo la barrera; ningún rechazo deja fila, evento ni auditoría y las cadenas quedan íntegras (lote 48) |
| `34_pixelguard_senales_deterministicas.sql` | Contratos forward-only de señales determinísticas CA3: CHECK `evidencias.c2pa_esquema`, pipeline v3 con cliente compatible explícito y bandas GPS que rechazan claves extra, etapas públicas canónicas, perfil v3 vigente con 12 modelos, ownership/familia/política expuestos por `perfil_por_id()` y permiso de columna del worker limitado a `exif_saneado`/`c2pa`/`integridad_verificada_en` |
| `35_administracion_solo_rpc.sql` | Ni `anon` ni `authenticated` tienen INSERT, UPDATE ni DELETE sobre las cuatro tablas y solo quedan políticas de lectura; administrador, validador, ciudadano y `anon` reciben `42501` por privilegio (mensaje de permiso denegado, no de RLS) en cada operación; las cuatro RPC siguen escribiendo como owner y auditando (versión siguiente, borrador con sus modelos, publicación, clave con huella); lecturas intactas de administración, validación, ciudadano (cero filas por RLS), `anon` (`claves_firma`) y worker (`perfil_vigente()`); privilegios de `qtpillo_worker`, `qtpillo_api` y `qtpillo_simulador` sin cambios (lote 49) |
| `35_duplicados_phash_datos.sql` | Datos CA4: pHash write-once y vecinos estructurados; `fijar_phash`, `buscar_vecinos_estructurado`, `politica_senal_perfil`, `perfil_vigente()`/`perfil_por_id()` con timeout contractual; pHash informativo/identidad y SHA bloqueante; worker exclusivo y búsqueda aislada al mismo autor, a originales históricos y a la ventana, con orden determinista |
| `36_decisiones_solo_api.sql` | `anon`, `authenticated`, `qtpillo_api`, `qtpillo_worker` y `qtpillo_simulador` sin INSERT sobre `decisiones` y solo políticas de lectura; validador, administrador, ciudadano, sesión anónima y `anon` reciben `42501` por privilegio (mensaje de permiso denegado, no de RLS) al insertar, incluso a nombre de otro, sin dejar fila, evento ni auditoría; `registrar_decision_api()` sigue aprobando, rechazando, devolviendo y marcando duplicado con `via = 'api'`; rechaza con `22023 decision_solicitud_invalida` una clasificación de otro reporte o inexistente y un `reporte_duplicado_de` igual al reporte, sin huella y con la precedencia de la función (identidad y rol antes; reporte y score después); lectura de backoffice, `qtpillo_api` y autor (por `v_mis_reportes`) intacta; UPDATE y DELETE siguen denegados y la retención del motivo por el owner sigue funcionando; firma, columnas y ACL de la función sin cambios; cadenas íntegras (lote 50) |
| `36_duplicados_phash_perfil.sql` | Perfil CA4 y fronteras contractuales: v3 preservado como histórico y v4 único vigente; pipeline v4 (ventana 365 días, 500 candidatos), pesos v2 (SHA 0.40, pHash 0) y umbrales v2; 12 modelos; `timeout_ms=1000` solo en `duplicados_hashes`; payloads y vigencias históricas intactos y triggers de pesos/umbrales que validan solo `valor` |
| `37_embeddings_near_duplicates_datos.sql` | Datos CA5: `reportes.cliente_integracion_id` y `evidencia_embeddings.revision_modelo` presentes, modelo DINOv2 exacto (Apache-2.0, 768) y perfil v5 vigente; `fijar_embedding_ca5` inmutable y solo worker, búsqueda aislada por cliente/autor y RPC legacy disponible |
| `38_embeddings_near_duplicates_perfil.sql` | Pipeline v5 único vigente con presupuestos de generación (30000/10000 ms) y búsqueda (1000 ms) y umbral near-duplicate conservado; perfil v5 vigente, v4 retirado con vigencia cerrada y su snapshot histórico sin el bloque de embeddings |
| `39_embeddings_near_duplicates_activacion.sql` | `validar_activacion_ca5()`: satisface la activación publicada, es no-op al reaplicar, rechaza el drift de identidad/parámetros del modelo y falla `guardia_ca5_activacion_inconsistente` con v5 cerrada; el rollback restaura la precondición sin mutación persistente |
| `40_contexto_geotemporal_datos.sql` | Contrato, RPC, ACL e idempotencia del contexto geotemporal: seis columnas de `contexto_reporte`, RPC `obtener`/`persistir_contexto_geotemporal_reporte` únicas, worker con SELECT y sin INSERT/UPDATE directo, coherencia de fuentes/completitud/estados y contrato `contexto_reporte.v1` (pg_jsonschema real) |
| `41_contexto_geotemporal_perfil.sql` | Proyección conductual del perfil v6 y snapshot v5: pipeline v6 y `perfil-2026-09-v6` únicos vigentes, modelo `contexto-geotemporal-reporte` con `hora_vs_sol`/`clima_coherente`/`osm_coherente` sin activar Nominatim ni Mapillary, y `gps_en_ciudad` todavía en el motor de pico |
| `42_recap_shadow_datos.sql` | Persistencia forward-only de recaptura shadow: enum `estado_senal='shadow'`, `dataset_muestras.etiquetas_recaptura`, `preparar_benchmark_recaptura` solo worker, `validar_recaptura_shadow` no público y `registrar_evaluacion_corrida` (con su implementación histórica) preservadas |
| `43_recap_shadow_perfil.sql` | Perfil v7 append-only: pipeline y perfil v7 publicados, modelo propio `recaptura-qtpillo-fft-v1` asociado y el histórico `recaptura-fft-gb` excluido; perfiles v5/v6 preservados; `moire_fft` no es compuerta de splicing y queda como señal degradante |
| `44_recap_shadow_contrato.sql` | Contrato vigente de recaptura (lote 65): el CHECK `senal_detalle_esquema` coincide con `senal_detalle.v1`, se conserva `senales_detalle_tam` (4 KB) y se rechazan identidades/estados redundantes; la validación `pg_jsonschema` se omite en el arnés |
| `45_ia_generada_shadow_datos.sql` | Datos y gobierno del productor remoto de IA generada: destino HTTPS y retención, `dataset_proveedores_aceptacion`, `cache_ia_generada` y `etiquetas_ia_generada`; RPC de autorización/reserva/cierre/aceptación/caché/transferencias abiertas solo worker; rechaza proveedor no autorizado y reserva sin aceptación, eximiendo el smoke; autocontenida: proveedor, combinación y versión de dataset propios de la prueba, y la aceptación vinculada a la transferencia de smoke que la propia prueba reservó |
| `46_ia_generada_shadow_perfil.sql` | Perfil v8 append-only: pipeline v8 en shadow con servicio cerrado `innti-dev`, `ia_generada` fuera de compuertas y familias obligatorias, modelo `innti-dev` asociado y el histórico excluido; perfiles v5–v7 preservados y vetos anulados |
| `47_ia_generada_shadow_contrato.sql` | Contrato vigente de IA generada (lote 68): CHECK coincide con `senal_detalle.v1`, conserva el límite de tamaño y el validador CA8, y los wrappers CA7/CA8 conviven sin saltarse la validación de recaptura; `pg_jsonschema` omitido en el arnés |
| `48_splicing_shadow_datos.sql` | Datos y gobierno del productor local de splicing: `etiquetas_splicing` con CHECK cerrado, CAT-Net con revisión y pesos fijos y autorizado a operar en shadow (lote 104), TruFor inactivo por licencia, RPC de autorización/aceptación/reserva/cierre solo worker, Turbolens no autorizado y reserva sin aceptación rechazada |
| `49_splicing_shadow_perfil.sql` | Perfil v9 append-only: pipeline v9 en shadow con revisión CAT exacta, pesos `CAT_full_v2`, corte de localización 0.5, mapa 1024 y agregación `percentil_99`; compuerta splicing con una cláusula `embedding_near_dup` = `near_dup_umbral`; recaptura e IA conservadas; CAT-Net y TruFor asociados con vetos anulados |
| `50_splicing_shadow_contrato.sql` | Contrato vigente de splicing (lote 72): CHECK coincide con `senal_detalle.v1`, conserva el límite de tamaño y los wrappers CA8/CA9 conviven sin saltarse la validación de IA generada; `pg_jsonschema` omitido en el arnés |
| `51_proyeccion_perfiles.sql` | Todos los perfiles vigentes y retirados salen de `perfil_por_id()` con cada señal en un solo productor, insumos autorizados y `timeout_ms` como clave del modelo; v3, v4 y v5 se leen como se publicaron (hash con su clave antes de v4, un solo presupuesto en v4, DINOv2 separado en v5, splicing sin presupuesto antes de v9); en v9 el motor de pico y placa cede las señales geotemporales; `perfil_vigente()` y `perfil_por_id()` coinciden; simulador y validador leen, ciudadanía no; `config_pipeline_esquema` con el contrato completo y el bloque v6 exigido (lote 73) |
| `52_contrato_evaluaciones_corridas.sql` | `evaluaciones_corridas_payload_esquema` es la copia expandida de `evaluacion_corrida.v1` (huella md5 del jsonb del literal), con `$id`, claves cerradas y los bloques shadow; con `pg_jsonschema` real acepta los ejemplos válidos del contrato y rechaza null, los inválidos y una clave fuera de `resultados` (omitido en el arnés) (lote 74) |
| `53_neurocnt_corpus_mecanismo.sql` | Gobierno atómico y auditable del corpus CNT (lote 75): retiro sin borrado, procedencia actor+instante+huella SHA-256 calculada por la base, equivalencia `verificado`⇔procedencia, auditoría universal de cada cambio efectivo con `publicacion_id` compartido, RPC `publicar_corpus_cnt()` atómica, negación directa 42501, conflicto 40001 y reaplicación de cargas inocua |
| `54_neurocnt_corpus_auditoria_always.sql` | Los cuatro triggers del corpus en `ENABLE ALWAYS` y auditoría efectiva bajo `session_replication_role='replica'`, sin dejar `verificado=true` (lote 76) |
| `55_neurocnt_vlm_identidad.sql` | Identidad VLM separada de `innti-dev` con el prompt `neurocnt-percepcion.v3`: parámetros visuales exactos, compatibilidad OpenAI, temperatura cero, derivadas minimizadas, reaplicación idempotente de la guardia del lote 146 y colisión divergente revertida con `neurocnt_vlm_identidad_incompatible`; una extracción con el prompt v2 se rechaza (`neurocnt_modelo_invalido`) y con v3 se admite; comprueba además el CHECK posicional de la bbox (acepta la región examinada completa `[0,0,1,1]` del hecho indeterminado y rechaza la caja sin área) (lotes 77 y 146) |
| `56_dataset_reutilizacion_contenido.sql` | Unicidad compuesta `(dataset_version, sha256)`, bucket a 64 MiB, dominio y siembra de `dataset_limites` con paridad de esquema, `dataset_crear_version`/`dataset_retirar_version` con sus ACL y validaciones, retiro con 1 compartido + 1 huérfano y balance de la constancia, y `dataset_estado_corpus` que suma las excluidas (lote 78) |
| `57_ia_generada_v2_identidad.sql` | Identidad v2 del productor de IA generada y baja explícita de la v1: `innti-dev` declara revisión y `prompt_version` `ia-generada.v2` en una sola fila, el candidato secundario no se toca, la aceptación y la caché v1 quedan dadas de baja, una aceptación o una caché v1 no satisface una consulta v2 (aislamiento por clave, con la precondición fijada en la transacción: revoca antes cualquier aceptación v2 vigente del principal) y el validador sigue presente tras la baja (lote 79) |
| `58_ia_generada_v2_contrato.sql` | Contrato vigente de IA generada v2 (lote 80): el CHECK `config_pipeline_esquema` es copia expandida de `pipeline.v1` con el enum de revisión y prompt `v1`/`v2` y la cláusula de `v10`; `validar_ia_generada_shadow()` acepta `v2` y rechaza revisiones desconocidas, y el wrapper `registrar_evaluacion_corrida()` sigue presente |
| `59_ia_generada_v2_perfil.sql` | Perfil v10 append-only (lote 81): `perfil-2026-09-v10` y pipeline v10 publicados con la revisión y el prompt `ia-generada.v2`, conservando la etapa `splicing` y reutilizando los umbrales de v9; v9 queda retirado con su vigencia cerrada y legible por `perfil_por_id()`; las cuatro señales shadow siguen siendo degradantes, `perfil_vigente()` devuelve v10 y un pipeline v10 con una revisión desconocida lo rechaza el CHECK |
| `60_neurocnt_consulta_allowlist.sql` | Allowlist normativa (lote 82): estructura de `simulada`, solo la administración entra por `publicar_fuente_normativa()`, el alta nace inactiva/sin verificar, activación y verificación auditadas con sesión, `simulada` no se acepta en `actualizar` y es inmutable incluso para el owner, escritura directa 42501 (authenticated/anon y `service_role` sin privilegio), conflicto 40001, cambio vacío 22023, ningún rechazo auditado y congelamiento tras uso (`neurocnt_fuente_usada`) con `activa` aún modificable y DELETE siempre bloqueado |
| `61_neurocnt_consulta_operacion.sql` | Selección y guardia de simulación (lote 83): `fuentes_normativas_habilitadas()` filtra activa+verificada, jurisdicción, vigencia y simuladas (fuera por defecto), orden estable por id y ACL solo del worker; una simulada sin `qtpillo.entorno=desarrollo` falla `neurocnt_fuente_simulada_en_produccion` (GUC ausente o distinto), una real no depende del entorno |
| `62_neurocnt_consulta_cierre.sql` | Integridad de cierre (lote 84): `fallida` sin motivo y con formato inválido rechazadas con 23514, `fallida` con `lease_expirado` aceptada, un estado distinto de `fallida` no lleva motivo, `completada` sin fragmentos y `sin_resultados` con fragmentos fallan el diferido existente, y `tomar_neurocnt` sigue cerrando el lease vencido con `lease_expirado` |
| `63_volumen_bytes_y_cache_ia_generada.sql` | `evaluaciones_corridas_payload_esquema` es la copia expandida de `evaluacion_corrida.v1` con `volumen_bytes` sin máximo y `conteo` acotado: persiste un volumen de 103 955 362 (mayor que el cap de conteo) y rechaza un conteo fuera del cap y un volumen negativo (23514); `fijar_cache_ia_generada` escribe, relee y reescribe la caché v2 y rechaza estados no cacheables (lote 85) |
| `64_integracion_demo.sql` | Dominio con `integracion_demo` sin perder las nueve claves anteriores; `config_integracion_demo_esquema` copia exacta del contrato y, con `pg_jsonschema` real, rechazo del ejemplo inválido, de una clave ajena, de una opción fuera del catálogo o repetida, de la falta de `ocultar` y de un expediente mal formado; una sola versión sembrada (la 1, modo demo apagado, sin autor) y una sola vigente; lectura de V y A (el valor vigente, sea cual sea) y ninguna del ciudadano ni de anon; ni INSERT ni UPDATE directos; solo A publica, y la publicación crea la versión siguiente a la última existente, cierra las anteriores y deja `configuracion.publicada` con clave y versión; versiones y auditoría se miden relativas al estado de partida, así que la prueba vale también sobre una base con publicaciones (`20260922180351_87_integracion_demo`) |
| `64_retirar_deepseek_ia_generada.sql` | Retiro por estado de `deepseek-v4-flash-vision-exp` (`20260925000100_86_retirar_deepseek_ia_generada`): `activo = false` sin borrar la fila ni cambiar su definición, proveedor sin autorización vigente, `innti-dev` activo; el validador SQL sigue aceptando payloads históricos con ambos candidatos y rechazando uno fuera del conjunto cerrado; `modelo_publicado_inmutable` admite cambiar `activo` en un modelo publicado |
| `65_decisiones_canal_mcp.sql` | `registrar_decision_canal()` DEFINER sin EXECUTE para ningún rol ni PUBLIC; `registrar_decision_mcp()` con siete columnas y EXECUTE solo para `qtpillo_api`; `registrar_decision_api()` con sus seis columnas y su ACL; aprobar y rechazar por mcp con `via = 'mcp'`, cliente y `validador_id` igual al `sub`, evento y auditoría con el cliente; repetición idéntica con `repetida = true` sin fila ni evento nuevos y sin tocar la firma Ed25519 que `firmar_evento()` ya puso sobre el evento de la decisión; otro motivo, literal, clasificación citada, `reporte_duplicado_de`, persona, cliente, acción o la API frente a una decisión mcp: `decision_estado_invalido`; rechazos de identidad, rol, solicitud, cliente nulo, inactivo o inexistente, reporte, score, autoevaluación, estado y motivo corto sin huella; CHECK `decisiones_mcp_cliente`; cadenas íntegras (`20260922132238_86_decisiones_mcp`) |
| `66_splicing_oficialidad_por_productor.sql` | Oficialidad por productor (lote 88): la exclusión de gobernanza no bloquea al productor principal y la operativa (`adaptador_no_disponible`) sí; RPC `preparar_benchmark_splicing` presente y ejecutable solo por el worker, sobre un corpus sintético listo con una `editada` anotada; el validador CA9 sigue presente tras la corrección |
| `67_neurocnt_evaluador_identidad.sql` | Identidad del evaluador separada de `innti-dev` y de la VLM: tipo `llm`, proveedor, revisión y prompt exactos, licencia comercial, parámetros cerrados (uso, esquema de salida, catálogo, confianza, temperatura, máximo de candidatas, transporte de texto preparado sin imágenes y sin navegación libre) y UUID distinto de ambas identidades; unicidad de `modelos_ia.clave` que sostiene el `on conflict` de la migración, una sola identidad activa para la evaluación normativa, lectura por clave como `qtpillo_worker` con el mismo UUID, FK desde `evaluaciones_normativas` y `trg_modelo_publicado_inmutable` cubriendo esas referencias (`20260927000100_89_neurocnt_evaluador_identidad`) |
| `68_grant_extensions_worker.sql` | USAGE de `extensions` para `qtpillo_worker` medido antes de cualquier grant de la prueba, cast `::extensions.vector` resuelto bajo su rol y EXECUTE de `antifraude.fijar_embedding_ca5` intacto (`20260928000100_90_grant_extensions_worker`) |
| `69_neurocnt_toma_por_ejecucion.sql` | Toma de NeuroCNT por ejecución, registro idempotente sin `max_intentos` y cierre del análisis con el subtrabajo terminal (`20260929000200_92_neurocnt_toma_por_ejecucion`) |
| `70_cobertura_sin_canceladas.sql` | `v_cobertura_metricas` sin corridas canceladas: la pendiente cuenta como simulada por su DEFAULT, al cancelarla sale de `corridas_totales` y `corridas_simuladas` sin mover `pct_real`, la real cuenta como real, reales + simuladas = totales, `security_invoker` y grants intactos; cifras relativas al estado de partida (`20260929000300_93_cobertura_sin_canceladas`) |
| `71_neurocnt_clasificaciones_insert.sql` | Contenido de la política `clasificaciones_insert_worker` (rol, comando y fuentes `vlm`, `motor_reglas`, `neurocnt`, no `humano`) y una candidata `neurocnt` con posesión vigente que persiste bajo `qtpillo_worker` (`20260930000100_94_neurocnt_clasificaciones_insert`) |
| `72_numero_expediente_al_crear.sql` | Número asignado al crear, con formato y año de Bogotá, y devuelto por `crear_reporte()`; `reporte_creado` y `expediente_asignado` en las secuencias 1 y 2; sin reasignación en ningún cambio de estado; asignación retroactiva con fixture y su evento; cadena íntegra (`20261001000200_96_expediente_captura`) |
| `73_metadatos_captura.sql` | CHECK `reportes_metadatos_captura_esquema` (copia literal del contrato; válido, sin coordenadas, clave extra) y `reportes_metadatos_origen_coherente` (vía/origen incoherentes o sin vía rechazados incluso en un INSERT o UPDATE de postgres); `crear_reporte()` como única puerta de ingesta (INSERT directo de una sesión en `reportes`, `evidencias` o `analisis`: `42501`; sin privilegio de tabla ni de columna ni política de INSERT para sesiones); inmutabilidad (`metadatos_inmutables`), firma única y retorno de `crear_reporte()`, coherencia vía/origen (`metadatos_incoherentes`); matriz de lectura para ciudadano propio y ajeno (0 filas de metadatos ajenos), sesión anónima que crea y lee solo lo suyo, anon, validador, administrador, API y worker; retención: `metadatos_captura_anonimizados()` y purga por `ejecutar_retencion()` sin marca ni modelo del teléfono, vía/origen coherentes, evento con `metadatos_captura` y cadena íntegra, mientras que un UPDATE normal, el del worker o una purga del owner con otro valor siguen rechazados (`20261001000200_96_expediente_captura`) |
| `74_firmar_evento_endurecido.sql` | `firmar_evento()` DEFINER con EXECUTE solo para `qtpillo_api`; rechazos `P0001` sin escritura: firma de 1, 65 o 0 bytes (`firma_longitud_invalida`), evento que no es `decision_registrada` (`firma_evento_no_firmable`), evento inexistente o nulo (`evento_inexistente`), clave vencida, futura, cerrada en el mismo instante, inexistente o nula (`clave_firma_no_vigente`); firma de 64 bytes con clave vigente desde el instante de la firma, guardada tal cual y con la cadena íntegra; segunda firma u otra clave rechazadas por `custodia_inmutable`, repetición idéntica sin efecto; `qtpillo_worker` y `authenticated` sin permiso (`20261001000200_96_expediente_captura`) |
| `75_politica_shadow_por_pipeline.sql` | Política de las señales shadow por versión de pipeline en todos los perfiles (degradante desde v7, v8 y v9; antes, la del catálogo), v1–v10 sobre el pipeline de su misma versión, un clon de v10 con otra clave con las cuatro señales degradantes y proyectadas por `perfil_por_id()`, `phash_dup` y las señales fuera de shadow sin cambios, y EXECUTE solo para `qtpillo_worker` (`20261001000300_97_politica_shadow_por_pipeline`) |
| `76_metricas_y_medicion.sql` | Lote 99: `metricas_operacion()` y `metricas_uso()` solo para V y A (`42501` para el ciudadano, sin EXECUTE para `anon` ni los roles de conexión) con sus rechazos `P0001`; origen del reporte por su score vigente y `sin_origen` aparte; volumen, embudo, tiempos, cola, bandas, concordancia, mapa horario, plataformas, integridad y custodia en días y horas de Bogotá, con el estado que tenía un purgado; cifras públicas solo de reportes reales con score vigente, con supresión simple y complementaria; la instantánea la escribe solo el owner, se conservan 48 y la leen `anon` y `authenticated`; `registrar_eventos_uso()` solo de `anon` sin sesión, con contrato, coherencia por tipo, `recibido_en` de la base y topes; tablas sin políticas ni privilegios de cliente; retención de 90 días y los dos jobs. En el arnés `pg_jsonschema` es un stub: el rechazo del CHECK y la validación de las salidas con la extensión real se omiten allí y corren en Supabase. Modifica filas dentro de una transacción que revierte: no se corre contra una base que sirva producción (HANDOVER §4) |
| `77_aviso_legal_v2.sql` | Lote 100: `2026-09-v2` único vigente y `2026-09-v1` cerrado sin borrarse; título, texto byte a byte con la huella de referencia, cita de la Ley 1581 de 2012 y siete secciones; `anon` lo lee; ningún aviso cambia de texto ni se reabre un segundo vigente; reconsentimiento: `crear_reporte()` con el aviso `2026-09-v1` falla con `aviso_legal_no_vigente`, con el aviso vigente y el hash de `2026-09-v1` con `consentimiento_invalido`, y con el aviso vigente completo crea el reporte |
| `95_mcp_oauth_opencode.sql` | Broker OAuth del canal OpenCode: solo hashes en las cinco tablas; código PKCE S256 de un solo uso con redirect exacto y verifier correcto; refresh que rota sin extender el grant y no vuelve a funcionar; revocar el grant corta access y rotación; confirmación ligada a uid, cliente, expediente, acción y hash, que solo habilita la escritura tras confirmar exacto y no toca decisiones ni custodia; las tablas sin privilegio para ninguna sesión y PUBLIC sin EXECUTE sobre las puertas (`20261001000100_95_mcp_oauth_opencode`) |
| `97_retencion_placa_ocr.sql` | `20261001000600`: la placa que la lectura OCR escribe en la ficha del vehículo objetivo (`vehiculos_reporte.placa`) se anula cuando la retención purga el expediente; la ficha y la cadena de custodia siguen existiendo |
| `98_neurocnt_evaluacion_relato.sql` | Lote 108 (`20261003000100`): el CHECK de `evaluaciones_normativas.entrada_canonica` es la unión exacta de las generaciones v1 y v2 de la solicitud; con `pg_jsonschema` real acepta ambas y rechaza null y un relato de 501 caracteres (omitido en el arnés) |
| `99_neurocnt_evaluador_identidad_v2.sql` | Lote 109 (`20261003000200`): la fila `neurocnt-evaluador-innti-dev` declara la revisión y el prompt v2 con el esquema de entrada v2; reaplicar la guardia es no-op y una definición divergente la hace abortar con `P0001 neurocnt_evaluador_identidad_incompatible` |
| `101_completar_limpia_error_obsoleto.sql` | Lote 101: al completar, `error_codigo` y `error_ultimo` quedan en null en la misma sentencia; el historial del fallo sigue en la custodia (`analisis_fallido`, `analisis_reintentado`) y el backfill no emite eventos |
| `102_declarar_origen_corrida.sql` | `20261001001000`: `declarar_origen_analisis()` solo `real`, declare-once y sin reetiquetar; una corrida reservada para el simulador sigue simulada; el reintento conserva el origen declarado; las métricas oficiales siguen contando solo corridas reales y ninguna corrida histórica cambia |
| `104_registro_catnet.sql` | `20261002000300`: licencias, SHA-256 de los pesos, evidencia de licencia y autorización para shadow en `splicing-catnet`; identidad sin cambios y referenciada por el perfil vigente; `modelo_publicado_inmutable` activo y la ficha sigue inmutable; TruFor inactivo por licencia |
| `105_vlm_innti_capacidades.sql` | Lote 105: `vlm-innti-dev` y `vlm-innti-dsp` en el catálogo y `vlm-claude-haiku-4-5` retirado por estado; `perfil-2026-09-v12` sobre un pipeline v10, con sus 13 asignaciones y las señales shadow degradantes, vigente o retirado por un perfil posterior |
| `106_splicing_compuerta_amplia_shadow.sql` | `20261002000500`: `perfil-2026-09-v13` es el único vigente sobre pipeline v10 con la clave `splicing` ausente de `compuertas` (etapa incondicional en shadow) y los topes 150 000/450 000; las cuatro señales shadow siguen degradantes; CAT-Net y TruFor asociados con TruFor inactivo; el perfil reemplazado queda retirado con su compuerta legacy; el CHECK `dataset_etiquetas_splicing_esquema` admite `edicion_sitio` con `edicion-sitio-manual.v1` y rechaza tipo o método inválidos (validación `pg_jsonschema` omitida en el arnés) |
| `107_retirar_catalogo_vestigial.sql` | Lote 107: las tres claves superadas quedan inactivas sin borrarse ni cambiar su definición, el perfil vigente no las usa y las claves en uso siguen activas |
| `111_mapa_territorial.sql` | Lotes 111 y 112: estructura, RLS sin políticas y privilegios; `supresion_k`; autorización y errores de las tres funciones; datos (10/23/332, jerarquía, fuentes); forma de las salidas, supresión con k = 5 y k = 8 (`mapa_territorial_k()` redefinida dentro de la transacción), orígenes, filtros, días de Bogotá y periodo anterior de extremo a extremo; con PostGIS real (`HARNESS_POSTGIS=real` o Supabase), validez de las geometrías, áreas de hijos frente al padre, etiquetas y asignación de puntos conocidos (dentro de un barrio, en un borde compartido y fuera del Valle) |
| `114_metricas_evaluacion_impacto.sql` | Lote 114: seguridad, volatilidad y EXECUTE por rol de las cuatro funciones; errores en orden; universo por origen del score vigente y `sin_origen`; bordes de los días de Bogotá; triage con resultado y motivo, purgado incluido; umbrales, clasificación y `en_candidatas`, guardrails, costo con nulos, etapas, señales con política efectiva y vetos, placa; impacto con flujo, infracciones, vehículos, ciudadanía con tramos, placas con reincidencia y pares, y decisiones; ausencia de uuid, placas, correos y textos; contratos por copia literal (`skip` en el arnés) |
| `116_webhook_saliente.sql` | Lote 116 webhook_saliente: avisos salientes hacia SSDD |
| `124_endurecimiento_seguridad.sql` | Lote 124: `auditoria_log` sin INSERT de `authenticated` ni de W y lectura por columna; W sin INSERT en la cadena ni autenticación de integraciones; un registro de acceso por actor, evidencia y motivo dentro del TTL; contador por minuto de `verificar_expediente()` sin expediente y su purga; cuota de originales por carpeta y purga de huérfanos; señal publicada inmutable; auditoría con hash de los catálogos y piso de 30 días; UPDATE de `perfiles` por columna; rechazos de `crear_reporte()` (evidencias, coordenadas, precisión, hora, Storage, duplicado) sin gastar número y número de siete dígitos; `verificar_cadena` sin `anon`; guarda de rol de `registrar_evaluacion_corrida()`; purga del broker MCP; `ultimo_uso_en` cada 5 minutos; `conteos_bandeja()`; los tres jobs |
| `125_cola_posesion_y_limites.sql` | Lote 125: una firma por función de la cola y EXECUTE solo de W; latir `false` y `analisis_posesion_perdida` ante otro worker o intento sin cambios; liberación sin consumir intento con `resultado: liberado` en la cadena íntegra; la transición `en_proceso` → `pendiente` fuera de `liberar_analisis()` se rechaza; recuperación con `SKIP LOCKED`; `statement_timeout` e `idle_in_transaction_session_timeout` por rol; retención por lotes con su salida; índices de claves foráneas |
| `132_avisos_salientes_endurecimiento.sql` | Lote 132: reclamo en una sentencia sin doble entrega; registro y cierre solo con el reclamo vigente (`aviso_sin_reclamo`), que se libera; `actualizado_en` quieto al reclamar; `marcar_resultado` no reabre; purga con placa, `hash_cuerpo` y firma fuera del aviso, metadatos conservados y sin reclamo ni reenvío manual; modo manual e intervención con reclamo; privilegios exactos del ciclo del worker; retención de avisos, intentos e intervenciones y append-only fuera de ella; `actor_sub` fuera del alcance de `authenticated`; EXECUTE por rol e índice; retención de avisos junto a la de los videos temporales vencidos; nombre de clip y cuota de 6 por hora en `clips_insert_propia_carpeta` |
| `140_retroalimentacion_validador.sql` | Lote 140: tabla sin privilegios ni políticas; los nueve rechazos de `registrar_retroalimentacion` en orden; copia del servidor (placa sin copiar, distancia y forma; color y marca observados con fuente `vlm`); vigente y reemplazo; límite; auditoría sin placa ni comentario y sin custodia; lectura sin ids; inmutabilidad y retención |
| `141_metricas_retroalimentacion.sql` | Lote 141: guardas (también la sesión anónima, que cubre las métricas del lote 114), universo por origen y bloques `por_campo`, `cobertura`, `descartados` y `acuerdo` |
| `142_casos_parecidos.sql` | Lote 142: roles (V/A con cuenta y `qtpillo_worker`), firma de la propuesta, niveles 1–3, k y supresión, sin ids |
| `143_aviso_v4_exclusion_entrenamiento.sql` | Lote 143: aviso v4 único vigente y reconsentimiento, una sola firma de `crear_reporte` y de `crear_reporte_clip` con sus grants y la elección también por clip, exclusión irreversible, `excluir_reporte_entrenamiento` y `preferencia_entrenamiento` del autor (también anónimo) |
| `144_exportacion_entrenamiento.sql` | Lote 144: tablas sin privilegios, funciones solo del worker, niveles, materia sin uuid ni datos registrales, huella, retiros total y de fotos y cierre auditado |
| `145_neurocnt_casos_referencia.sql` | Lote 145: CHECK v1-v2-v3, identidad v3 del evaluador, clave `neurocnt_casos_referencia` encendida, lector del worker y `metricas_concordancia_evaluador` |
| `147_neurocnt_recuperacion.sql` | Lote 147: firmas, `SECURITY DEFINER`/`INVOKER`, `search_path` y `lock_timeout`; sin EXECUTE para ningún rol; job cada 5 min; cerrar una extracción abierta sin sus `extraccion_evidencias` lo rechaza el cierre diferido (`neurocnt_snapshot_evidencias`); leases vivos y análisis abiertos intactos; lease vencido → `fallida_reintentable` o `fallida_definitiva` (`neurocnt_lease_expirado`) según intentos, análisis cerrado o reservado al simulador; reintentable de un análisis cerrado → `neurocnt_analisis_cerrado`; una ejecución que no se deja cerrar no detiene a las demás; custodia; `tomar_neurocnt_de` cierra igual el intento perdido; `reintentar_analisis` con `neurocnt_ejecucion_no_tomada`: espera al lease, primer intento sin consumir (`pospuesto`), racha que agota y backoff sin subtrabajo |
| `151_mapa_territorial_estrategico.sql` | Lote 151: `mapa_territorial_k()` vale 1, inmutable y sin EXECUTE de clientes; agregado y detalle con cifras exactas (un barrio con un reporte se publica); resumen: seguridad y EXECUTE por rol, claves y meta exactas, conteos por código con su periodo anterior, estados, vehículos, día × hora de Bogotá, decididos con mediana y p90, filtros y orígenes, cruce con `reportes_alcance` en los tres niveles, autorización y errores en orden |

### 15.3 Estado de verificación

La instalación real del proyecto de desarrollo se documenta en [VERIFICACION-SUPABASE-2026-09-10.md](../VERIFICACION-SUPABASE-2026-09-10.md). La evidencia histórica del arnés, los hallazgos corregidos y sus limitaciones se mantienen en [`../verificacion-base.md`](../verificacion-base.md). El inventario estructural lo comprueba `01_estructura.sql`; los comandos de instalación están en [`../instalacion.md`](../instalacion.md). La validación local de contratos desde Python y las pruebas con pg_jsonschema real son comprobaciones complementarias.

Los 152 archivos de migración se aplican en el arnés en orden estándar (`HARNESS_ORDEN=estandar`); el orden remoto (`HARNESS_ORDEN=remoto`, con las cuatro versiones reparadas) reproduce el historial de `qtpillo-development`, donde están aplicadas todas las versiones del árbol hasta `20261011000700` (lote 132, endurecimiento de los avisos salientes), incluidos los lotes 119 a 131 de los clips de vídeo; los lotes 140 a 145, posteriores, se verifican en el arnés en los dos órdenes y se aplican después; los lotes 111 y 112 se verifican además con PostGIS real en el arnés (`HARNESS_POSTGIS=real`); el arnés comprueba además que cada perfil carga con `cargar_perfil` de PixelGuard. El baseline histórico de 51 migraciones y 37 pruebas conserva su evidencia de los dos órdenes de aplicación y los forwards posteriores, hasta el 78, mantienen el criterio forward-only —CA7 añadió 62–65 sin reescribir 09/26 ni los propios 62–64— y se aplican en limpio con `pnpm db:reset`; cifras y comandos en [`../verificacion-base.md`](../verificacion-base.md). Con PostGIS, `pg_jsonschema` y `pg_cron` reales quedan acreditados el camino válido de `mapa_calor_reportes()` y los rechazos de los CHECK de contrato, que el arnés omite. Lo que no se puede acreditar en ninguno de los dos entornos son las plantillas y los asuntos de correo de Auth en el remoto: el plan gratuito con el proveedor por defecto los rechaza y exigen un SMTP propio ([`../instalacion.md`](../instalacion.md) §1.1).

---

## 16. Decisiones de diseño con su alternativa descartada

Esta tabla recoge las decisiones implementadas en las migraciones. Las que cruzan módulos, y las aprobadas que aún no tienen migración, están en [decisiones.md](decisiones.md).

| decisión | elegida | descartada | por qué |
|---|---|---|---|
| Raíz del expediente | `reportes` es la raíz única; todo cuelga de `reporte_id` | Tabla `expedientes` 1:N `reportes` desde el inicio | Un reporte es un expediente en el piloto; la consolidación 1:N se puede añadir de forma aditiva (`duplicado_de` ya enlaza) sin tocar la cadena |
| Custodia y auditoría | Dos tablas: `custodia_eventos` (encadenada, sin datos personales, inmortal) y `auditoria_log` (global, con IP/UA, purgable) | Una sola tabla de eventos | Una cadena que lleve IP no puede purgarse sin romperse; un log que no lleve IP no sirve para auditar accesos. Separarlas cumple L06 y L09 a la vez |
| Scores | Un score por evidencia (`scores_evidencia`) agregado al reporte con «mínimo con consenso» | Un solo score por reporte calculado sobre todas las fotos juntas | Con tres fotos, una manipulada y dos auténticas, el promedio la esconde; el mínimo la expone y `revision_sugerida` señala el desacuerdo. La base puede verificar cada foto por separado |
| Configuración del motor | Perfil de ejecución (`perfiles_ejecucion`) que fija por id las cuatro configuraciones, la calibración, la regla y los modelos | Leer cada clave vigente de `configuraciones` en el momento de correr | Dos corridas podrían mezclar versiones de pesos y umbrales; un score dejaría de ser reproducible. Con el perfil, cada score cita exactamente con qué se calculó, y el perfil es inmutable |
| Cola | La tabla `analisis` con `FOR UPDATE SKIP LOCKED`, backoff en `disponible_en`, latido y recuperación | Broker externo o extensión de colas | El mensaje y el trabajo son la misma fila: atomicidad con el write-first sin infraestructura extra, un solo estado de verdad, reintento como UPDATE. El contrato `reporte_id + perfil → analisis + scores` no cambiaría si algún día la toma leyera de otra fuente |
| Esquemas | Dos: `public` y `antifraude` | Uno solo | La frontera «cómo se mide el fraude» vs «cómo se identifica, persiste, protege, audita, retiene y conecta» queda visible en el nombre; la RLS y los grants se razonan por esquema; el motor se puede extraer sin arrastrar el expediente |
| Geografía | PostGIS (`geography`, `st_contains`, índice gist) | Latitud/longitud en columnas numéricas y comprobación en código | El geofence corre en cada inserción y debe ser una garantía de la base; las señales de coherencia y la deduplicación espacial necesitan operadores geográficos |
| Rol | Helper `app_rol()` sobre `perfiles.rol`, invocado como `(select app_rol())` | Rol en los claims del JWT | Un token no puede auto-otorgarse validador; cambiar el rol es un UPDATE auditado por un administrador; el InitPlan evita evaluar la función por fila |
| Identidades de servicio | Tres roles de PostgreSQL sin `BYPASSRLS`: `qtpillo_worker` (escribe el pipeline), `qtpillo_api` (lee el expediente para la integración, firma, solicita sellos, autentica clientes, audita) y `qtpillo_simulador` (resultados simulados en corridas reservadas, DA-28) | Un solo rol de servicio, o `service_role` para la API y el MCP | `service_role` salta la RLS y no deja rastro de quién hizo qué; un solo rol de servicio mezclaría el derecho de escribir señales con el de servir expedientes a terceros. Con un rol por responsabilidad cada acceso está en la matriz, la API nunca puede escribir el expediente sin un JWT humano y el simulador no consume trabajo real |
| Embeddings | `vector(768)` + HNSW coseno (`m = 16`, `ef_construction = 64`) | IVFFlat, o solo pHash | DINOv2-base produce 768; HNSW no necesita entrenamiento previo ni reindexar al crecer; pHash solo no atrapa recorte ni recompresión |
| Id del reporte | Lo genera el cliente y es el primer parámetro de `crear_reporte()` | Lo genera la base y se devuelve | Una sola llamada, ruta de Storage verificable contra el reporte, cola offline con nombre |
| Score y autor | El score es invisible para el autor (`v_mis_reportes` solo estado) | Mostrar el score como retroalimentación | Un marcador numérico permite calibrar falsificaciones por ensayo y error hasta cruzar el umbral, que es el ataque exacto que el ensemble frena |
| Número de expediente | `QTP-YYYY-NNNNNN`, año en hora de Bogotá, secuencia global sin reinicio anual, asignado al crear el reporte (DA-62) | Secuencia por año, o el uuid; asignarlo al entrar en `en_revision` | El año es informativo y la unicidad la garantiza el contador; todo reporte, también el descartado, el duplicado o el que queda en error de análisis, tiene comprobante y verificación pública desde su creación |
| Señales | Siempre por evidencia, replicando las de ámbito reporte | Señales de ámbito reporte guardadas una vez | Cada foto tiene su conjunto completo y su renormalización, y la base puede comprobar Σ contribución = score bruto por foto |
| Procedencia de datos | `analisis.origen_dato` default `simulado`; las vistas filtran a `real` | Default `real`, o sin columna | Olvidar declararlo solo puede sub-reportar, nunca inflar una métrica que se entrega como resultado |
| Probabilidad | `probabilidad_fraude` solo con `calibracion_id` en el perfil | Convertir siempre el score en probabilidad | Sin evidencia empírica el score es un índice ordenado; presentarlo como probabilidad sería una afirmación sin respaldo |
| Política de señales | En `senales_catalogo.politica`, con triggers que la hacen cumplir sobre pesos y vetos | En el código del worker | Qué puede hacer una señal con el score es auditable y consultable por SQL; una configuración incoherente con la política falla al publicarse |
| Imagen anotada | No se guarda; `detecciones` en JSON y overlays en el cliente | Guardar la imagen con cajas dibujadas | Duplicaría el almacenamiento en 1 GB y sería menos útil que overlays interactivos |
| `force row level security` | No se aplica | Aplicarlo en `custodia_eventos`, `decisiones`, `evidencias` | Con `postgres` sin `BYPASSRLS` rompería las funciones emisoras; con `BYPASSRLS` es decorativo. Los triggers de inmutabilidad protegen a todo rol, owner incluido |
| Lista negra del payload | Igualdad exacta de nombre de clave | Subcadena | Con subcadena, `motivo` atraparía `hash_motivo` y `motivo_codigo`, y ninguna decisión ni acceso podría emitir su evento |
| `SECURITY DEFINER` en `crear_reporte` | Definer, sin INSERT de sesiones sobre `reportes`, `evidencias` ni `analisis` | Invoker con políticas de INSERT del ciudadano | Con invoker, el mismo GRANT que usa la función deja a la sesión insertar directo por PostgREST: un expediente numerado sin evidencias ni corrida, originales añadidos a un reporte ya creado. Con definer, el privilegio no existe fuera de la función y sus validaciones (autor desde `auth.uid()`, 1 a 3 originales bajo `<uid>/<id>/`, vía/origen, corrida v1 por defecto) son las únicas; una marca de sesión que un trigger comprobara dependería de que ningún cliente pudiera fijarla |
| Quién emite la custodia de la ingesta | Triggers AFTER INSERT en `reportes`, `evidencias` y `analisis` | Emitirla desde `crear_reporte()` | Emitir desde la función obligaría a dar EXECUTE sobre `emitir_custodia` al ciudadano, que entonces podría forjar eventos en su propia cadena. Con triggers, la cadena la escribe la base y ningún camino de ingesta —la API, una migración, SQL directo— puede saltársela |
| Append-only de `auditoria_log` | Trigger propio `auditoria_append_only`, con una excepción unidireccional | El trigger genérico `abortar_mutacion` | La anonimización de `ip` y `user_agent` a los 90 días es obligatoria por ley y el trigger genérico la bloquearía. La excepción es mínima: solo esas dos columnas, y solo hacia null |
| Referencia polimórfica en sellos | `objetivo_tipo` + `objetivo_id` sin FK + trigger | Dos columnas FK nullable | Un sello apunta a una evidencia o a un expediente; el trigger valida la existencia y las políticas hacen el join explícito |
| Append-only de `decisiones` | Guarda propia `decisiones_append_only()`, SECURITY INVOKER, con una única excepción: anular el motivo durante la purga del expediente | El trigger genérico `abortar_mutacion`; conservar el motivo en texto | La retención exige anular el texto del motivo y el trigger genérico la bloquearía. La excepción es mínima: solo el owner, solo el motivo hacia null con el resto de la fila idéntico y solo sobre un reporte elegible por una política `purgar_reporte` activa; el hash del motivo sigue en la cadena |

Las decisiones de la base que cruzan módulos están en [decisiones.md](decisiones.md); este documento describe su implementación sin repetir la justificación:

| aspecto del modelo | dónde se describe | decisión |
|---|---|---|
| Superficie del autor: `mis_reportes()` y `v_mis_reportes` | §5.10, §7.2 | DA-03 |
| Mapa forense excluido para el autor en fila, Storage y función | §5.4, §7.2, §10 | DA-04 |
| Lectura de derivadas por pertenencia | §10 | DA-05 |
| Acceso a evidencias por llamante y TTL | §7.2 | DA-06, DA-34 |
| Gobierno de `dataset_versiones` | §5.9 | DA-07 |
| Límite de ingesta | §5.3, §5.4 | DA-08 |
| Evaluaciones de métricas, vía única de escritura y origen explícito | §5.9, §5.10, §7.2 | DA-09, DA-10, DA-12 |
| Metas del reto | §5.3 | DA-11 |
| Mapa de calor, series y su audiencia | §7.2 | DA-13, DA-14 |
| Helper de administración y RPC auditadas | §7.2, §11 | DA-16, DA-17 |
| Simulador aislado y sus derivadas sintéticas | §8.1, §10, §14.9 | DA-27, DA-28, DA-35 |
| Sellos solicitados por la API | §7.2 | DA-23 |
| Canal de decisiones de la API con claims verificados y EXECUTE solo para `qtpillo_api`; sin INSERT de las sesiones sobre `decisiones` | §5.7, §7.2, §11.1, §14.2 | DA-22, DA-36 |
| Convención de `bbox` en `detecciones.v1` | §5.4, §14.7 | DA-33 |
| Forma de los esquemas JSON que llegan a un CHECK y validación posicional en SQL | §3, §14.7, §15.1 | DA-37 |
| Medición de uso sin sesión, con topes y 90 días | §5.9, §7.2, §12.2 | DA-65 |
| Cifras públicas por instantánea horaria con supresión | §5.9, §7.2, §12.2 | DA-66 |
| Origen de un reporte en las métricas de operación y en las cifras públicas | §7.2 | DA-67 |
| Aviso de tratamiento versionado, cierre por `vigente_hasta` y reconsentimiento | §5.1, §15.1 | DA-68 |
| Mapa territorial: divisiones, supresión jerárquica y orígenes múltiples | §5.11, §7.2 | DA-73 |
| Aplicación al remoto y exposición entre lotes | [instalacion.md](../instalacion.md) §4.1 | DA-01, DA-02 |

---

## 17. Límites conocidos y evolución

| límite | consecuencia | dónde se ve |
|---|---|---|
| Las lecturas por PostgREST no dejan rastro en la cadena | Un SELECT directo de un validador sobre `reportes` o `clasificaciones` no genera evento; solo los accesos a evidencias (por `registrar_acceso_evidencia()`), las verificaciones públicas y las decisiones se registran | `custodia_eventos`, `auditoria_log` |
| Plazos de retención con base legal por confirmar | Los seis `base_legal` llevan `[DEFAULT]`; el administrador puede ajustar `dias` sin despliegue, lo que exige publicar una versión nueva del aviso de tratamiento, que los describe (§5.1) | `politicas_retencion.base_legal` |
| Purga que no alcanza todo lo identificable | `ejecutar_retencion()` conserva `evidencias.exif_saneado` (GPS exacto, altitud, marca y modelo), la huella del dispositivo, `autor_id`, los resultados del análisis, las derivadas y `custodia_eventos.actor_id` (§12.3); la corrección es SI-01 de [HANDOVER](../HANDOVER.md) §4 | `evidencias.exif_saneado`, `reportes.fingerprint_dispositivo`, bucket `evidencias-derivadas` |
| Medición de uso abierta a `anon` | Sin sesión no hay a quién limitar: cualquiera con la clave pública puede agotar el tope diario de 3 000 eventos o inyectar eventos fabricados en `metricas_uso`; no afecta al expediente ni a datos personales. `codigo` admite cualquier cadena con la forma de un código de la interfaz | `eventos_uso`, `registrar_eventos_uso()` |
| Integridad recalculada en las métricas | `metricas_operacion()` y `calcular_estadisticas_publicas()` llaman a `verificar_cadena()` por reporte: sin problema a la escala del piloto; revisar antes de unos 5 000 reportes (verificación incremental o solo de los reportes con eventos nuevos) | `metricas_operacion()`, job `estadisticas_publicas_refrescar` |
| Política de las señales en la evaluación continua | `metricas_evaluacion_continua()` publica la política efectiva del perfil del score vigente más reciente del universo; si el rango mezcla perfiles con pipelines distintos, las mediciones de perfiles anteriores se muestran con esa política | `metricas_evaluacion_continua()`, `antifraude.politica_senal_perfil()` |
| Lectura de placa por reporte | `vehiculos_reporte` no guarda la corrida: en las métricas del lote 114, la placa y el tipo detectado de un reporte pueden venir de una corrida anterior a la del score vigente | `vehiculos_reporte`, `metricas_evaluacion_continua()`, `metricas_impacto()` |
| Pendientes del dataset recalculados en cada corrida | `casos_entrenamiento_pendientes()` vuelve a componer la materia y su huella de cada candidato (origen real, no purgado, con decisión o retroalimentación) para saber si cambió; con miles de casos la corrida diaria pagará ese costo aunque nada haya cambiado. La evolución es un filtro por fecha de último cambio del caso (decisión, retroalimentación, exclusión, contexto), que exige marcar esa fecha en cada origen | lote 144, §7.2 |
| Rotación de pico y placa sin cotejar | Las 10 reglas de Medellín tienen `verificado = false` y `fuente_normativa` con `PENDIENTE:`; el motor escribe `regla_verificada = false` y el backoffice lo muestra | `reglas_pico_placa`, `clasificaciones.detalle` |
| Corpus CNT cotejado, sin firmar en limpio | Las 24 filas (`C.02`, `C.03`, `C.14`, `C.24`, `B.03` y sus 19 literales) llevan el texto oficial de la Res. 3027/2010 (lote 91) y **ninguna está verificada**: la firma es un acto humano por `publicar_corpus_cnt()`. La evidencia del cotejo vive fuera de la base, en `docs/cotejo-cnt/` | `infracciones`, `infraccion_literales` |
| Corpus CNT: pendientes diferidos | Fuera del cotejo actual quedan los valores de comparendo de `C.24`, el versionado explícito del corpus con nombre propio, el catálogo consultable de fuentes vinculado y la obtención automática de fuentes por red | `docs/cotejo-cnt/README.md` |
| Licencias y versiones de modelos con marcador | 7 filas de `modelos_ia` con `[…-A-FIJAR-EN-APPLY]` o `[LICENCIA-…-A-CONFIRMAR]` | `modelos_ia.version`, `modelos_ia.licencia` |
| Umbrales y pesos sin calibración | `calibracion_id` null en el perfil de arranque; `v_calibracion_vigente.sin_calibrar = true` en las 17; ningún score declara `probabilidad_fraude` | `antifraude.v_calibracion_vigente` |
| Retención sin rastro en la cadena para lo que no es un reporte | Las ramas `pii_perfil`, `auditoria_ip_ua_anonimizar` y `auditoria_ip_ua_borrar` de `ejecutar_retencion()` no emiten evento de custodia: la cadena es por reporte y esas acciones no pertenecen a ninguno. Quedan en el resultado JSON del job | `ejecutar_retencion()`, §12.1 |
| `banda_score` solo es ejecutable por `qtpillo_worker` | El backoffice recomputa la banda a partir de `umbral_bajo`/`umbral_alto` copiados en `scores`, o lee `decision_umbral` | grants |
| Tres roles de PostgreSQL propios a través del pooler | `qtpillo_worker`, `qtpillo_api` y `qtpillo_simulador` requieren la cadena de conexión del pooler de Supabase con ese usuario y una contraseña provisionada después de aplicar las migraciones, que las dejan sin contraseña; `service_role` solo cubre Storage | [instalacion.md](../instalacion.md) §4 |
| Mapa de calor: el cálculo de celdas solo se acredita con PostGIS real | El arnés sustituye PostGIS y solo prueba las guardas de `mapa_calor_reportes()`; las celdas, la supresión k y el piso `k_minimo` se verifican en Supabase. La malla se genera sobre la extensión de los reportes filtrados, de modo que el conjunto de reportes consultado determina la malla | `mapa_calor_reportes()`, prueba `28_mapa_calor_series` |
| La tolerancia de la guarda de NeuroCNT mide deriva de relojes, no latencia | `neurocnt_hijo_guardia()` admite ±1 s entre `consulta_resultados.recuperado_en` y la consulta que lo origina. Con los dos extremos en `clock_timestamp()` ese margen solo cubre la diferencia entre el reloj de quien entregue `recuperado_en` explícito y el de la base; la deriva medida contra el pooler remoto llega a 3 s, así que un `recuperado_en` fechado por un reloj no sincronizado se rechaza. Dejar que el default lo estampe evita el problema | `neurocnt_hijo_guardia()`, §15.1 lote 47 |
| Límites de ingesta sin datos de uso | 10 reportes por autor y 20 por huella por hora son valores iniciales; se ajustan con `publicar_configuracion()` sin migración | `configuraciones` (`limites_ingesta`) |
| Reproceso de una corrida reservada | `decisiones_aplicar` crea la versión N+1 con el `consumidor` por defecto (`worker`): devolver un expediente simulado lo entrega al worker | `analisis.consumidor` |
| Predicado de retención duplicado | `decisiones_append_only()` reproduce el predicado con el que `ejecutar_retencion()` elige los reportes a purgar; si uno cambia, el otro debe cambiar en la misma migración | `decisiones_append_only()`, `ejecutar_retencion()` |
| Borrado de `auditoria_log` protegido por grants | La comparación con el owner dentro de `auditoria_append_only()` no filtra, porque la función es SECURITY DEFINER; la barrera del DELETE es que ningún rol de aplicación tiene grant DELETE | `auditoria_append_only()` |
| Ping de actividad sin garantía | La actividad de pg_cron puede no contar como uso para el proveedor; la rutina manual semanal es la garantía | `ping_actividad()` |
| Geofence aproximado | Medellín es una caja envolvente (`limite_aproximado = true`); Bogotá y Cali sin polígono | `ciudades` |
| Mapa territorial: la hoja se asigna en cada consulta | `mapa_territorial_universo()` asigna la hoja de cada reporte con `st_covers` en cada llamada, sobre el periodo pedido y el anterior. Con 12 000 reportes dentro del geofence en 734 días, el nivel 3 tarda p50 1,28 s y p95 1,77 s (1,20 s de p95 con los mismos reportes repartidos en una caja mayor, la mitad fuera del área mapeada). El siguiente paso de escala es persistir la hoja de cada reporte | `mapa_territorial_reportes()`, `detalle_territorial_reportes()` |
| Mapa territorial: restas entre tablas enlazadas y entre consultas | La supresión protege cada respuesta y las de todos los niveles con unas mismas fechas, filtros y orígenes; no las restas entre tablas enlazadas (categorías u orígenes de un territorio frente a sus hermanos, su padre o la ciudad) ni entre consultas distintas, incluidas `serie_reportes` y `mapa_calor_reportes`, que publican el total exacto de la ciudad. Riesgo aceptado (DA-73). `mapa_calor_reportes` publica además `reportes_filtrados`, `reportes_en_celdas_publicadas` y `celdas_suprimidas` exactos, que despejan la celda suprimida cuando es una sola: corrección pendiente del lote 40 | `mapa_territorial_reportes()`, `detalle_territorial_reportes()`, `serie_reportes()`, `mapa_calor_reportes()` |
| Mapa territorial: geometrías y licencias | Los polígonos son simplificados, no límites jurídicos; el catastro de Medellín y el MGN del DANE no coinciden en los bordes (prevalece Medellín) y lo que ningún territorio cubre cuenta como fuera del área mapeada. Por confirmar con GeoMedellín: la licencia de barrios y veredas (su registro de catálogo no se pudo leer) y la cláusula «no puede ser comercializada o transferida» del registro de comunas ([`infra/territorios/README.md`](../../infra/territorios/README.md)) | `territorios`, `fuentes_geograficas` |
| Evolución posible sin cambiar contratos | Broker de colas (si el `SKIP LOCKED` quedara corto: `tomar_analisis()` leería de otra fuente), webhooks hacia SSDD/Dei (un cambio propio; hoy basta el espejo REST + MCP), `expedientes` 1:N `reportes` (aditivo), calibración estadística completa (el modelo ya guarda todo lo que necesita), aprobación dual de perfiles (la tabla ya guarda quién y cuándo), extracción de PixelGuard a su propio repositorio (ya está desacoplado) | [`arquitectura.md`](arquitectura.md) §11 |

## 17. Gobierno del productor remoto de IA generada (CA8)

| Decisión | Detalle | Objeto |
|---|---|---|
| Autorización enriquecida | `dataset_proveedores_remotos` suma `destino_base_url` (HTTPS exacto), `retencion_modo` (`api`/`zdr_contrato`), `retencion_dias` y `retencion_vigencia`; `imagen_original` exige todos ellos | migración 66 |
| Destino acotado por el worker | `destino_base_url` no basta para enviar la clave: el worker exige que su host esté en la allowlist del proveedor dueño de la clave (`litellm.quipux.com` para `innti-dev`, `opencode.ai` para el secundario). Fuera de ella no consulta la aceptación, no reserva transferencia ni envía request; la señal queda `fallida` con causa `destino_no_aprobado` | `services/worker` (sin objeto de base) |
| Reserva y cierre únicos | `dataset_transferencias` tipa `contexto` (`corrida`/`benchmark`/`smoke`), admite `iniciada`, guarda `autorizacion_snapshot` y cierra una sola vez | `reservar_transferencia_ia_generada`, `cerrar_transferencia_ia_generada` |
| Aceptación de smoke | Una fila por combinación proveedor/servicio/modelo/revisión/prompt, con imagen explícita y sha | `dataset_proveedores_aceptacion` |
| Caché reproducible | Clave `sha256_original + servicio + modelo + revision + prompt`; solo `evaluada`/abstención válida; nunca guarda respuesta ni prompt | `cache_ia_generada` |
| Perfil v8 | Clona v7, sustituye el modelo IA por `innti-dev`, retira `ia_generada` de familias obligatorias y `ia_generada_prob` de compuertas, y anula los vetos de las señales shadow | `configuraciones`, `perfiles_ejecucion` |
| Señales shadow con valor raw | `escribir_senales` persiste `valor`, `valor_bool` y `confianza` de shadow; score/pesos siguen en cero | `antifraude.senales_antifraude` |
| Escritor de corridas envuelto | `registrar_evaluacion_corrida` valida `ia_generada_shadow` y delega en el wrapper CA7, que sigue validando recaptura | migración 68 |
| Versión de la transferencia | La reserva usa `DATASET_VERSION_INICIAL` expuesta por `ConfiguracionWorker`; sin ella no hay reserva (fail-closed). Resolver por `dataset_version_activa()` es evolución futura | `dataset_transferencias.version_id` |
| Revisión por candidato | Cada candidato emite `{servicio}+prompt:ia-generada.v2`; la aceptación y la caché se registran y consultan con esa revisión | `dataset_proveedores_aceptacion`, `cache_ia_generada` |
| Baja explícita de v1 | La migración 79 pasa la identidad `innti-dev` a `ia-generada.v2` (deshabilitando el trigger `modelo_publicado_inmutable` solo para esa sentencia, igual que la 70), revoca las aceptaciones v1 vigentes del principal y purga su caché v1. La migración 80 publica el validador v2 y el CHECK del pipeline; la 81 clona el perfil v9 en `perfil-2026-09-v10` con la revisión v2 reutilizando sus umbrales | migraciones 79, 80, 81 |

## 18. Gobierno del productor local de splicing/copy-move (CA9)

| Decisión | Detalle | Objeto |
|---|---|---|
| Catálogo CAT-Net registrado | `splicing-catnet` queda con la revisión `331b8059c3f55efec1d9075de79dd153413f2061`, `pesos_clave=CAT_full_v2`, `salida_mapa=true`, CPU, licencias aprobadas (código Apache-2.0; pesos CC-BY-4.0, con atribución a Kwon et al.), `pesos_sha256` de `CAT_full_v2`, `evidencia_licencia` (el README de la revisión fijada) y `autorizacion_operativa=true`, que autoriza a operar en shadow: llevar la señal al score es un cambio de perfil y calibración. `splicing-trufor` queda inactivo con `licencia_no_aprobada`. El catálogo es inmutable una vez referenciado (`modelo_publicado_inmutable`): la migración 70 fija la revisión marcador `[COMMIT-A-FIJAR-EN-APPLY]` sembrada en la migración 23 y la 104 completa el registro, cada una deshabilitando el trigger solo durante su sentencia y dentro de la misma transacción, sin cambiar la identidad del modelo | migraciones 70 y 104, `modelos_ia` |
| Etiquetas de manipulación | `dataset_muestras.etiquetas_splicing jsonb` es un bloque cerrado con `tipo` (`splicing`/`copy_move`/`edicion_sitio`), `metodo` (`splicing-controlado.v1` para pegado/clonado; `edicion-sitio-manual.v1` para la edición en el sitio), `semilla`, `zona` normalizada (`x`,`y`,`ancho`,`alto`), `variante` cerrada, `origen_dato` y los SHA-256 de objetivo y fuente. Una `autentica` no lleva zona; una `editada` con splicing la describe completa. La edición en el sitio es siempre `real`, sin variante y sin generador (`semilla = 0`): es una categoría propia que no se re-etiqueta como pegado ni clonado | `dataset_muestras.etiquetas_splicing`, `DeclaracionMuestra` |
| Gobierno remoto de TurboLens | Reutiliza `dataset_proveedores_remotos`, `dataset_transferencias` y `dataset_proveedores_aceptacion` con RPCs propias: `autorizar_proveedor_splicing`, `registrar_aceptacion_proveedor_splicing`, `consultar_aceptacion_proveedor_splicing`, `reservar_transferencia_splicing`, `cerrar_transferencia_splicing` y `transferencias_splicing_abiertas`. Solo `turbolens`, solo contextos `benchmark|smoke` (nunca `corrida`), HTTPS, retención/DPA vigentes, cierre único y cero ACL para roles de cliente | migración 70, RPCs `*_splicing` |
| Perfil v9 append-only | Clona v8, añade el bloque `splicing` (shadow, revisión y presupuestos exactos, `percentil_99`, corte `0.5`, mapa ≤1024 px), asocia `splicing-catnet` y `splicing-trufor` una sola vez, deja splicing fuera de `familias_obligatorias` y anula los vetos de ambas señales shadow. La compuerta queda con una única cláusula `embedding_near_dup gte near_dup_umbral` | migración 71, `configuraciones`, `perfiles_ejecucion` |
| Escritor de corridas envuelto | `registrar_evaluacion_corrida` valida `splicing_shadow` (candidato cerrado, corte `0.5`, oficialidad respaldada por metadata) y delega en `registrar_evaluacion_corrida_ca8`, que conserva IA generada y recaptura | migración 72 |
| Señales y mapa en shadow | `splicing_prob` lleva peso, contribución y veto en cero; su indicador queda en `scores.score_card` y la fila de `senales_antifraude` lo guarda sin `valor` (`senales_antifraude_coherente` no admite valor en una señal no evaluada). El mapa `mapa_forense` se registra como evidencia derivada y su UUID se enlaza en `evidencia_salida_id`/`detalle.mapa_evidencia_id`; hay uno por original y modelo (`evidencias_mapa_forense_uq`), así que el reintento de una corrida reutiliza el ya registrado cuando la inferencia repetida da los mismos bytes (SHA-256) y, si difieren, la señal queda `fallida` con `mapa_registrado_distinto` sin tocar el mapa. `trufor_prob` queda omitida con `licencia_no_aprobada` | `antifraude.senales_antifraude`, `evidencias` |
| Oficialidad por productor | La exclusión de gobernanza (licencia o términos no verificables, autorización ausente) queda visible en `candidatos_excluidos` y **no** bloquea la oficialidad del principal; la operativa (`adaptador_no_disponible`) sí la bloquea con causa `candidato_excluido`. `transferencia_no_cerrada` y `resultado_obligatorio_ausente` (sin ninguna medición) son las causas honestas | migración 88, `benchmark_splicing.py` |
| RPC de preparación | `preparar_benchmark_splicing(text,text)` espejo de `preparar_benchmark_recaptura`, con `etiquetas_splicing` en el retorno y EXECUTE solo `qtpillo_worker`; devuelve el corpus autorizado de la partición `test` | migración 88 |
| Reincorporación conserva la anotación | El INSERT idempotente de `dataset_muestras` incluye `etiquetas_splicing` y, en conflicto, aplica `coalesce(excluded, existente)`: ninguna muestra pasa de anotada a no anotada por el solo hecho de registrarse | `dataset.py`, `adaptadores/persistencia/postgres.py`, migración 88 |
| Ejecución productiva | `benchmark_splicing_cli run` compone corpus → CAT-Net → reporte → `evaluacion_corrida`; deriva el origen (real solo si todas las anotaciones son real), exige anotación completa (`catalogo_no_completo` = anotación pendiente) y deja las PNG `no_evaluable` sin bloquear la oficialidad | `benchmark_splicing_ejecucion.py`, `benchmark_splicing_cli.py` |
| Tipos generados | `database.types.ts` se regenera con `pnpm db:types:local` tras aplicar 70–72; incluye `etiquetas_splicing`, las RPCs `*_splicing`, `validar_splicing_shadow`, `registrar_evaluacion_corrida_ca8` y las dos RPCs CA8 que faltaban (`consultar_aceptacion_proveedor_ia_generada`, `transferencias_ia_generadas_abiertas`) | `packages/contracts/generated/database.types.ts` |
| Runtime contenerizado y verificable | CAT-Net corre por el envoltorio Docker versionado `runtime_python_docker.py` sobre la imagen `qtpillo-catnet-py36-full` (linux/amd64; tag en dev, digest inmutable en producción): montajes de solo lectura de pesos/checkout/runtime, sin red, `/tmp` efímero, `timeout` interno con liberación del contenedor y causa estable `contenedor_no_disponible` (medición `recurso_no_accesible`). Sin Python 3.6 ni venv nativo en el host; la atestación local la materializa `atestar_catnet.py` | `services/worker/runtime-catnet/runtime_python_docker.py`, `services/worker/scripts/atestar_catnet.py`, `services/worker/scripts/smoke_catnet.py`, `.env.example` |
| Medición por pedazos deterministas | Por encima de 1024 px de lado mayor el shim mide por pedazos fijos de 1024 px (sin solape, orden fila-mayor, pegado simple) recortando el tensor upstream sin reencodar; el mapa emitido conserva la resolución del upstream (1/4 de la entrada) y la memoria queda acotada por pedazo. El tope duro por evidencia es 150 s; el fallo por tiempo o memoria reporta causa estable más tamaño intentado y memoria disponible (`detalle`) y no bloquea la oficialidad (D-3). Pedazo, umbral, orden y pegado son fijos y re-atestados: el cambio del shim exige re-atestación antes de medir | `services/worker/runtime-catnet/catnet_shim.py`, `services/worker/runtime-catnet/infer.py`, `services/worker/runtime-catnet/runtime_python_docker.py`, `benchmark_splicing_ejecucion.py` |
