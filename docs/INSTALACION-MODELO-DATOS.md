# Instalación del modelo de datos de QTPillo — paso a paso

**Versión 1** · 2026-09-04 · aplica a `supabase/migrations/` (**25** archivos) + `supabase/seed.sql` + `supabase/tests/` (**15** archivos)

| campo | valor |
|---|---|
| qué instala | Las **32 tablas**, 10 vistas, 26 enums, ~40 funciones y triggers, ~90 políticas RLS, 3 buckets, 3 colas y 4 jobs del modelo de datos v3 (`docs/arquitectura/modelo-datos.md`), incluido el sistema anti-fraude calibrado (`docs/arquitectura/sistema-antifraude.md`). |
| cuánto tarda | ~15 min en local la primera vez (la descarga de las imágenes de Docker es lo lento). ~2 min el remoto. |
| quién lo hace | Local: cualquiera del equipo. **Remoto: SOLO la persona designada** (por defecto Persona B), y una a la vez. |
| estado de verificación | Las 25 migraciones se aplicaron **en orden y sin errores**, son **idempotentes en tres pasadas**, el `seed.sql` corre y es idempotente, y las pruebas funcionales de ingesta, cadena de custodia, RLS, vetos y retención pasan — todo sobre un arnés PostgreSQL 17 con stubs (§6). **Falta la pasada real sobre el stack de Supabase**, que es el paso 3 de esta guía. |

---

## 0. Antes de empezar: qué necesitas

| requisito | cómo comprobarlo | si falta |
|---|---|---|
| **Docker Desktop corriendo** | `docker ps` responde sin error | Ábrelo desde el menú Inicio y espera al icono verde. Ver §7 si no arranca |
| Espacio en disco | ~8 GB libres para las imágenes de Supabase | `supabase start` falla con `ENOSPC` si no |
| Supabase CLI | `supabase --version` (hay 2.84.2; existe 2.116) | Actualiza **entre lotes**, nunca a mitad de un apply |
| Node 20 + pnpm 10 | `node -v && pnpm -v` | |
| Nada en marcha | `supabase stop` si venías de otra sesión | |

> **No hace falta el `project_ref` para los pasos 1 a 4.** Todo lo local funciona sin cuenta de Supabase. El `project_ref` solo se necesita en el paso 5.

---

## 1. Levantar el stack local

```bash
cd D:/Desarrollo/Proyectos/QTPillo
supabase start
```

La primera vez descarga ~5 GB de imágenes. Al terminar imprime algo así:

```
API URL: http://127.0.0.1:54321
DB URL: postgresql://postgres:postgres@127.0.0.1:54322/postgres
Studio URL: http://127.0.0.1:54323
anon key: eyJhb...
service_role key: eyJhb...
```

**Copia esas claves a tu `.env`** (usa `.env.example` como plantilla). El `.env` está en `.gitignore`: nunca se commitea.

---

## 2. Aplicar las 25 migraciones

```bash
pnpm db:reset      # = supabase db reset
```

Reconstruye la base **desde cero**: aplica las 25 migraciones en orden y después `seed.sql`. Es la prueba de que el orden de `modelo-datos.md` §9.2 funciona.

**Orden real de aplicación** (el nombre del archivo lo determina; el «lote» es la agrupación lógica del documento):

| # | archivo | lote | qué crea |
|---|---|---|---|
| 1 | `20260904000100_extensiones.sql` | 01 | pgcrypto, postgis, vector, pg_jsonschema, pgmq, pg_cron, pg_net, vault |
| 2 | `20260904000150_enums.sql` | 02 | los 24 enums |
| 3 | `20260904000200_roles_y_helpers.sql` | 01 | rol `qtpillo_worker`, secuencia de expediente, `app_rol` y helpers |
| 4 | `20260904000400_catalogos.sql` | 02 | los 11 catálogos + `config_vigente` + inmutabilidad |
| 5 | `20260904000500_identidad.sql` | 03 | `perfiles` + alta automática + guardia de rol |
| 6 | `20260904000600_reportes_evidencias.sql` | 03 | núcleo probatorio + write-once + máquina de estados |
| 7 | `20260904000650_captura_declarada.sql` | 03b | **`origen_captura`, `fingerprint_dispositivo`, `reporte_externo_id`** (§15.16) |
| 8 | `20260904000700_analisis.sql` | 04 | las 8 tablas de análisis + coherencia de score |
| 9 | `20260904000750_antifraude_calibracion.sql` | 04b | **catálogo de señales, calibración, triggers de pesos, `v_calibracion_vigente`** |
| 10 | `20260904000760_antifraude_plagio_origen.sql` | 04c | **`origen_dato`, `probabilidad_plagio` y `confianza`** (§15.15) |
| 11 | `20260904000800_custodia_auditoria.sql` | 05 | cadena de custodia + auditoría + `v_trazabilidad` |
| 12 | `20260904000900_decisiones.sql` | 05 | decisión humana |
| 13 | `20260904000950_operacion.sql` | 05 | dataset, clientes de integración y las 7 vistas de métricas |
| 14 | `20260904000960_metricas_origen_dato.sql` | 05b | las vistas de métricas **filtran a `origen_dato = 'real'`** + `v_cobertura_metricas` |
| 15 | `20260904001000_rls.sql` | 06 | RLS en las 32 tablas + ~90 políticas |
| 16 | `20260904001100_grants.sql` | 06 | deny-by-default + grants mínimos |
| 17 | `20260904001200_storage.sql` | 07 | 3 buckets + 3 políticas |
| 18 | `20260904001300_colas.sql` | 08 | 3 colas pgmq + encolado transaccional |
| 19 | `20260904001400_jobs.sql` | 08 | retención + los 4 jobs de `pg_cron` |
| 20 | `20260904001500_funciones_publicas.sql` | 09 | `crear_reporte`, `registrar_acceso_evidencia`, `verificar_expediente` |
| 21 | `20260904002000_datos_parametros_2026.sql` | 10 | SMMLV 2026, aviso legal, 6 políticas de retención |
| 22 | `20260904002100_datos_infracciones.sql` | 11 | 5 infracciones, 19 literales, tarifas 2026 |
| 23 | `20260904002200_datos_ciudades_pico_placa.sql` | 12 | 3 ciudades, 10 reglas, 18 festivos |
| 24 | `20260904002250_datos_senales_catalogo.sql` | 13a | **las 17 señales del ensemble** |
| 25 | `20260904002300_datos_modelos_configuraciones.sql` | 13 | 11 modelos, 5 claves de configuración |

> **Por qué 13a va antes que 13**: el trigger que valida `pesos_senales` exige que toda clave del JSON exista y esté activa en `senales_catalogo`. Si el catálogo no está sembrado, la configuración de pesos no se puede publicar.

---

## 3. Comprobar que quedó bien

### 3.1 Los conteos

```bash
# PGCLIENTENCODING es OBLIGATORIO en Windows: ver §7
PGCLIENTENCODING=UTF8 \n  psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -c "
select 'tablas' q, count(*) from information_schema.tables
 where table_schema='public' and table_type='BASE TABLE'
union all select 'vistas',           count(*) from information_schema.views where table_schema='public'
union all select 'senales_catalogo', count(*) from public.senales_catalogo
union all select 'modelos_ia',       count(*) from public.modelos_ia
union all select 'configuraciones',  count(*) from public.configuraciones
union all select 'infracciones',     count(*) from public.infracciones
union all select 'politicas_ret',    count(*) from public.politicas_retencion
union all select 'jobs_cron',        count(*) from cron.job;"
```

| lo que debe salir | valor |
|---|---|
| tablas | **32** |
| vistas | **10** |
| senales_catalogo | **17** |
| modelos_ia | **11** |
| configuraciones | **5** |
| infracciones | **5** |
| politicas_ret | **6** |
| jobs_cron | **4** |

### 3.2 Las tres comprobaciones que más importan

```sql
-- (a) La aritmética normativa NO está cableada: B.03 son 8 SMLDV, no 15.
select codigo_infraccion, valor_teorico from public.valores_comparendo order by 1;
--   B.03 -> 466908.00   |   C.02, C.03, C.14, C.24 -> 875452.50

-- (b) Los pesos del ensemble suman 1,00 en los dos niveles.
select sum((v->>'peso')::numeric) as familias
  from public.configuraciones c, lateral jsonb_each(c.valor->'familias') t(k,v)
 where c.clave='pesos_senales' and c.vigente_hasta is null;   -- -> 1.00

-- (c) Las 17 señales están SIN CALIBRAR, y eso debe verse.
select count(*) filter (where sin_calibrar) as sin_calibrar,
       count(*)                             as total
  from public.v_calibracion_vigente;                          -- -> 17 | 17
```

> Que las 17 salgan `sin_calibrar = true` **es lo correcto al arrancar**. Los umbrales sembrados son `[Inferencia]`: dejan de serlo cuando la primera corrida de `calibraciones` publique una versión de `umbrales_senales` (ver `sistema-antifraude.md` §6).

### 3.3 Las pruebas pgTAP

```bash
pnpm db:test       # = supabase test db
```

Ejecuta los 15 archivos de `supabase/tests/`. **Todos deben salir en verde antes de commitear.**

| archivo | qué prueba |
|---|---|
| `01_estructura.sql` | 32 tablas, 24 enums, 9 vistas, ~35 funciones, tipos críticos, `qtpillo_worker` sin `bypassrls` |
| `02_catalogos.sql` | aritmética normativa, FK compuesta de literales, inmutabilidad de configuración, veto a AGPL |
| `03_reportes_write_first.sql` | ingesta atómica, geofence, consentimiento, encolado en la misma transacción |
| `04_evidencias_write_once.sql` | WORM del original, lista blanca de EXIF, dos mapas forenses por original |
| `05_maquina_estados.sql` | transiciones permitidas y prohibidas, la IA nunca aprueba, ancla de retención |
| `06_custodia_cadena.sql` | génesis, encadenado, hash reproducible, inmutabilidad, detección de manipulación |
| `07_rls_roles.sql` | aislamiento entre ciudadanos, score invisible al autor, sesión anónima, sin DELETE |
| `08_decisiones.sql` | aprobar/rechazar/devolver, nadie decide sobre lo suyo, append-only |
| `09_storage_politicas.sql` | buckets, límites y **la ausencia de políticas que hace el WORM** |
| `10_colas_jobs.sql` | colas, 4 jobs, retención simulada y **la cadena intacta tras purgar** |
| `11_verificar_expediente.sql` | verificación pública sin datos personales, sin oráculo de enumeración |
| `12_seeds_normativos.sql` | los 5 catálogos normativos con sus fuentes y su deuda marcada |
| `13_metricas_vistas.sql` | las 6 vistas de métricas con sus identificadores exactos (contrato) |
| `14_antifraude_calibracion.sql` | **catálogo de señales, pesos de dos niveles, vetos, calibración, caso B** |
| `15_plagio_origen_dato.sql` | **plagio separado del fraude, `origen_dato` por defecto simulado, confianza, cobertura de métricas** |

### 3.4 Generar los tipos

```bash
pnpm db:types      # -> packages/contracts/generated/database.types.ts
```

Commitea el diff junto con la migración que lo produjo.

---

## 4. Commitear

Una migración, su test y los tipos **van en el mismo commit**. Después, revisión de la otra persona.

```bash
git add supabase/ packages/contracts/ docs/
git commit -m "feat(db): modelo de datos v3 con anti-fraude calibrado"
```

---

## 5. Aplicar al proyecto remoto de Supabase

> ⚠️ **Solo la persona designada, y una a la vez.** Dos personas empujando a la vez cruzan los timestamps y dejan el historial inconsistente.
>
> ⚠️ **Nunca** al proyecto equivocado. `Engram-Electus` y `electusia@gmail.com's Project` están **vetados**: no son de QTPillo.

### 5.1 Conseguir el `project_ref` (GAP abierto)

1. Dashboard de Supabase → proyecto del reto → **Project Settings → General → Reference ID**.
2. Anótalo en el gestor de contraseñas del equipo y en `SUPABASE_PROJECT_REF` de tu `.env`.

### 5.2 Enlazar

```bash
supabase login
supabase link --project-ref <ref>     # pide la contraseña de la BD
supabase migration list               # el remoto debe salir VACÍO
```

Si `migration list` muestra migraciones en el remoto, **para**: alguien ya aplicó algo y hay que reconciliar antes de seguir.

### 5.3 Empujar

```bash
pnpm db:push:dry     # = supabase db push --dry-run   <- LEE la salida antes de seguir
pnpm db:push         # = supabase db push
pnpm db:list         # local y remoto deben coincidir EXACTAMENTE
```

> `db push` **no** aplica `seed.sql`, y así debe ser: el seed es de demo. Los catálogos normativos sí viajan, porque son migraciones de datos.

### 5.4 Verificar en el remoto

```bash
supabase gen types typescript --linked > packages/contracts/generated/database.types.ts
```

Y por el MCP de Supabase (o el dashboard):

```
get_advisors(type: "security")     -> no debe reportar ninguna tabla sin RLS
get_advisors(type: "performance")  -> revisar los avisos de índices
```

### 5.5 Los dos pasos operativos que faltan (fase P5)

| paso | qué hacer | por qué |
|---|---|---|
| **Secretos en Vault** | `select vault.create_secret('<service_role_key>', 'service_role_key');` y lo mismo con `supabase_url` | `ejecutar_retencion()` los lee para borrar objetos de Storage vía `pg_net`. **Ninguna migración contiene una credencial**: referencian el nombre del secreto, nunca su valor |
| **Clave de firma Ed25519** | Generar el par **fuera del repo**, insertar solo la pública en `claves_firma`, guardar la privada en `QTPILLO_FIRMA_PRIVADA_PATH` | Una migración es texto versionado y compartido: la clave privada no puede vivir ahí. Rotar = insertar otra fila, nunca reescribir |
| **Contraseña del worker** | `alter role qtpillo_worker password '<nueva>';` y guardarla en el gestor del equipo | La migración la crea con el marcador `cambiar_en_p5` |
| **Comprobar `bypassrls`** | `select rolname, rolbypassrls from pg_roles where rolname in ('postgres','qtpillo_worker');` | `qtpillo_worker` **debe** salir `false`. Lo de `postgres` decide si `force row level security` tendría algún efecto (ver `modelo-datos.md` §15, INC-52) |

---

## 6. Alcance de lo ya verificado

Esta sección existe para que nadie asuma más garantías de las que hay.

### 6.1 Qué se verificó, y cómo

Como Docker Desktop no arrancaba en la máquina de desarrollo, las migraciones se validaron sobre el **PostgreSQL 17 local** con un arnés que emula lo que aporta Supabase (esquemas `auth`, `storage`, `pgmq`, `cron`, `net`, `vault` y stubs de PostGIS, pgvector y pg_jsonschema).

| verificado | resultado |
|---|---|
| Las 25 migraciones se aplican en orden | ✅ **0 errores** |
| Idempotencia | ✅ **3 pasadas seguidas, 0 errores** |
| `seed.sql` | ✅ corre e **es idempotente** (3 usuarios, 1 reporte, cadena íntegra) |
| Ingesta `crear_reporte` de punta a punta | ✅ reporte + evidencia + análisis + mensaje en cola, todo en una transacción |
| Cadena de custodia | ✅ génesis de 64 ceros, secuencias 1..N sin huecos, `integra = true`, hash reproducible desde las columnas |
| Consentimiento inválido | ✅ rechazado, sin dejar filas |
| Ruta de Storage de otro reporte | ✅ rechazada (D11 / INC-02) |
| `update reportes set estado='aprobado'` | ✅ rechazado (`transicion_no_permitida`) |
| Inmutabilidad de la cadena | ✅ UPDATE y DELETE rechazados |
| Payload sin datos personales ni decimales | ✅ los 5 casos correctos, incluido el recorrido recursivo |
| RLS del ciudadano | ✅ ve 1 reporte propio, **0 scores, 0 señales**, 10 columnas en `v_mis_reportes` |
| RLS de la sesión anónima | ✅ 0 configuraciones, sus propios reportes sí |
| RLS de `anon` | ✅ denegado en las 6 tablas internas, catálogos públicos sí |
| Pesos de dos niveles | ✅ 1,00 en familias y 1,00 en cada una de las 11 |
| Los dos triggers de pesos | ✅ rechazan sumas malas, claves inexistentes y familias equivocadas |
| Vetos y **caso B** del aprendizaje | ✅ bruto 68 + duplicado 0,96 → score 39, banda `descartar` |
| Identidad `Σ contribución = 100 − Σ penalización` | ✅ exacta |
| `verificar_expediente` | ✅ estructura correcta, sin `payload`, sin `actor_id`, hora truncada al minuto |
| Retención simulada | ✅ corre y **la cadena sigue íntegra después** |

### 6.2 Qué NO se verificó, y hay que verificar en el paso 3

| no verificado | por qué | qué lo verifica |
|---|---|---|
| PostGIS de verdad: `geography`, índice GiST, `ST_Contains` | el arnés los sustituye por texto y un stub que devuelve `true` | `db reset` + test `03` (geofence a Medellín) |
| pgvector: tipo `vector(768)`, índice **HNSW**, operador `<=>` | el arnés los sustituye por `text` y `btree` | `db reset` + test `01` (`col_type_is`) |
| `pg_jsonschema`: validación real de los CHECK | el stub acepta cualquier JSON parseable | tests `04` y `14` (casos negativos de esquema) |
| pgmq, pg_cron y pg_net reales | stubs | tests `03` y `10` |
| La instalación de las extensiones con `with schema extensions` | el arnés las salta | **es lo primero que puede fallar en `db reset`**; ver §7 |
| pgTAP | no está instalado en el Postgres local | `pnpm db:test` |

---

## 7. Si algo falla

| síntoma | causa probable | qué hacer |
|---|---|---|
| `docker ps` da `cannot connect` y Docker Desktop se cierra solo | Docker Desktop necesita interacción (aceptar términos, actualizar WSL) o está mal instalado | Ábrelo **a mano** desde el menú Inicio y mira su ventana. Si pide actualizar WSL: `wsl --update` en PowerShell como administrador. Si sigue: reinstalar Docker Desktop |
| `supabase start` falla con `ENOSPC` | disco lleno | Libera espacio o mueve el disco de Docker a `D:` desde *Settings → Resources → Advanced* |
| `create extension postgis` falla en `db reset` | la versión de la imagen local no lo trae en `extensions` | Prueba sin `with schema extensions` para esa extensión y **anótalo**: hay que reflejarlo en `modelo-datos.md` §1.2 |
| `carácter con secuencia de bytes 0x?? en codificación «WIN1252» no tiene equivalente en «UTF8»` | **psql en Windows**, no las migraciones. psql toma `client_encoding` del codepage de la consola, y el valor **cambia según cómo esté redirigida la salida**: el mismo comando pasa escribiendo a un fichero y falla escribiendo a `/dev/null`. Los 24 archivos SON UTF-8 válidos. | `export PGCLIENTENCODING=UTF8` antes de cualquier `psql -f`. Con `supabase db reset` no ocurre: la CLI usa su propio driver, no psql |
| `no existe la función public.app_rol` | la migración de grants revocó y no volvió a conceder | Ya corregido (INC-55). Si reaparece, revisa el bloque 11 de `20260904001100_grants.sql` |
| `la expresión de generación no es inmutable` | alguien volvió a meter `convert_to()` en una columna generada | Usar la sobrecarga `digest(text, text)` (INC-53) |
| Un test pgTAP falla | **es información, no un estorbo** | Lee la aserción: cada una lleva escrito qué garantía protege |
| `db push` dice que hay divergencia | alguien más empujó | **Para.** Reconcilia con `migration list` antes de tocar nada |

**Lo que NUNCA se hace**, pase lo que pase:

1. Editar una migración ya aplicada. Un cambio es siempre una migración correctiva nueva.
2. SQL Editor o `execute_sql` con DDL/DML sobre el remoto. Queda fuera del historial y rompe la equivalencia local = remoto.
3. `db push --include-seed`. El seed es de demo.
4. Aplicar nada a un proyecto Supabase que no sea el del reto.
5. Poner una credencial en una migración.

---

## 8. Qué viene después

Con el modelo instalado, el orden de construcción es:

| # | qué | dónde | lee |
|---|---|---|---|
| 1 | **Dataset de 50-75 muestras** y primera calibración | `datasets/`, `calibraciones` | `sistema-antifraude.md` §6 |
| 2 | Worker de inferencia: las 16 etapas | `services/worker` | `sistema-antifraude.md` §3 y §7 |
| 3 | API de ingesta y custodia | `services/api` | `modelo-datos.md` §11.2 |
| 4 | PWA de captura y backoffice | `apps/web` | `diseno-marca.md` §8 |
| 5 | Servidor MCP para Innti | `services/mcp` | `modelo-datos.md` §11.5 |

**El contrato entre la base y el worker está cerrado**: el worker lee `senales_catalogo` para saber cómo normalizar cada señal, `config_vigente('umbrales_senales')` para los parámetros, `config_vigente('pesos_senales')` para los pesos y `config_vigente('pipeline')` para el orden y las compuertas. **No hay ningún umbral cableado en el código.**
