# Paquete de cotejo — catálogo de infracciones capturables por video

Evidencia **fuera de la base** del cotejo de los diez ítems priorizados para captura por
video (`C.24/k`, `D.03`, `C.19`, `C.32`, `D.04`, `C.30`, `D.05`, `D.06`, `C.31`, `D.09`),
del inventario remoto previo y de los lotes de administración técnica preparados
(`lote-corpus-video.*` y `lote-fuente-video.*`).

> **La firma humana no ocurre en este paquete.** El agente coteja el texto contra la fuente,
> carga los ítems como **pendientes** (`vigente` según cotejo, `verificado = false`,
> `aplica = false`) y prepara el lote de firma. La habilitación (`verificado = true`,
> `aplica = true`) es un **acto humano** ejecutado por una persona con autoridad sobre
> `publicar_corpus_cnt()` en la base real, con constancia en `ACTA-FIRMA.md`.
>
> CA: `CA-catalogo-infracciones-video` · cambio de alcance · sin UI, sin DDL.

## 1. Método

1. **Inventario remoto (read-only)** del corpus y la allowlist (§4), inspeccionando
   **objetos**, no nombres de migración.
2. **Localización de la fuente primaria**: Res. 3027 de 2010, art. 1 (codificación oficial
   de las infracciones), descargada en bytes y decodificada (Windows-1252 → UTF-8) para
   transcribir sin mojibake.
3. **Transcripción verbatim** por ítem con la convención §3, un extracto por ítem en
   `extractos/`.
4. **Contraste de vigencia** contra la Ley 769/2002 (Función Pública `i=5557`) y la
   Resolución Única Compilatoria 20223040045295 de 2022 (`i=154169`).
5. **SHA-256** de cada extracto (§5) y **lotes de administración** preparados
   (`lote-corpus-video.json` / `.sql`, `lote-fuente-video.json` / `.sql`).
6. **Validación en arnés local** con las migraciones al día (costura productiva: mismo
   contrato RPC y mismo formato de fila) antes de tocar la remota.

**Regla de todo o nada por código:** si un código no es cotejable, ninguna fila suya entra
al lote firmable y queda `bloqueado` aquí. En este paquete **los 10 ítems quedaron
cotejados; ninguno bloqueado**.

## 2. Fuentes

| fuente | identificador estable | uso | URL |
|---|---|---|---|
| Resolución 3027 de 2010, Min. Transporte, art. 1 | SISJUR `i=40067` (SUIN 30038669) | **Fuente primaria**: codificación oficial de las infracciones y de las letras del corpus | <https://www.alcaldiabogota.gov.co/sisjur/normas/Norma1.jsp?i=40067> |
| Ley 769 de 2002, art. 131 (Código Nacional de Tránsito) | Función Pública `i=5557` | **Verificación cruzada**: la ley de base ostenta los mismos literales | <https://www.funcionpublica.gov.co/eva/gestornormativo/norma.php?i=5557> |
| Resolución Única Compilatoria 20223040045295 de 2022, Min. Transporte | SISJUR `i=154169`; D.O. 52.135 de 23-ago-2022 | **Contraste de vigencia**: compila y remite a la Res. 3027/2010 como codificación vigente | <https://www.alcaldiabogota.gov.co/sisjur/normas/Norma1.jsp?i=154169> |

- **Versión / fecha de corte de la Res. 3027:** texto publicado en el **Diario Oficial 47784
  del 28-jul-2010** (entrada en vigencia); **consulta del 2026-10-01**.
- La Res. 3027 art. 1 es una lista no paginada por artículo; la ubicación se cita por sección
  y literal (`art. 1 lit. C.XX` / `D.XX`).
- La Resolución Compilatoria 20223040045295 de 2022 menciona la Res. 3027/2010 diez veces y
  la describe como «la norma que la modifique, adicione o derogue», de modo que la
  codificación de 2010 sigue siendo la referencia vigente al corte.
- La Ley 769/2002 (`i=5557`) trae `C.30`, `C.31`, `C.32` con variantes menores de redacción
  frente a la codificación (`C.31`). Se carga el texto de la **codificación** (Res. 3027),
  que es la fuente de las letras del corpus (ver §6).

## 3. Convención de transcripción

- **Verbatim:** el texto se transcribe exactamente como aparece en la fuente, sin correcciones
  ni paráfrasis.
- Se **omite el `:` introductorio** de una lista y el **`;` / `.` final** de cada elemento.
- No se normalizan tildes ni se abrevian palabras del texto oficial.
- `literal` se guarda como la letra (`k`) sin el paréntesis de la fuente (`k)`).
- Cita de cada fila: `Res. 3027/2010 art. 1 lit. X.XX(x) (SISJUR i=40067; D.O. 47784
  28-jul-2010; consulta 2026-10-01)`.
- `articulo_cnt` se toma de la **convención ya establecida** por el seed del corpus
  (`supabase/migrations/20260908002000_20_datos_infracciones.sql`):
  `Ley 769/2002 art. 131 lit. <X>` (se quita el cero a la izquierda de números de un dígito,
  como `B.3` / `C.2`). La Res. 3027 declara en sus considerandos que deriva de la Ley 769/2002
  art. 131 y la Ley 1383/2010.

## 4. Inventario remoto previo (T1, solo lectura)

Proyecto remoto `qtpillo-development` (ref `tbfavkyhghnxzjtbtedt`), leído por `psql` vía
pooler y `supabase migration list --db-url`.

**Estado de los 10 ítems antes de la carga:**

| ítem | tipo | ¿existía? | vigente | verificado | aplica | `op` del lote |
|---|---|---|---|---|---|---|
| `C.24` | infracción | sí | t | f | t | (no se toca) |
| `C.24/k` | literal | **no** | — | — | — | `insertar literal` |
| `D.03` | infracción | **no** | — | — | — | `insertar infraccion` |
| `C.19` | infracción | **no** | — | — | — | `insertar infraccion` |
| `C.32` | infracción | **no** | — | — | — | `insertar infraccion` |
| `D.04` | infracción | **no** | — | — | — | `insertar infraccion` |
| `C.30` | infracción | **no** | — | — | — | `insertar infraccion` |
| `D.05` | infracción | **no** | — | — | — | `insertar infraccion` |
| `D.06` | infracción | **no** | — | — | — | `insertar infraccion` |
| `C.31` | infracción | **no** | — | — | — | `insertar infraccion` |
| `D.09` | infracción | **no** | — | — | — | `insertar infraccion` |

- La infracción `C.24` **existe** (ya en el corpus) y su literal `e` también; solo falta el
  literal `k`. Los otros 9 códigos **no existen**.
- `fuentes_normativas`: **0 filas** (allowlist vacía; toda fuente institucional debe darse de alta).

**Veredicto DDL: NO se requiere DDL.**

| objeto | evidencia | estado |
|---|---|---|
| `infracciones.aplica` / `infraccion_literales.aplica` | `information_schema.columns` | presente |
| `public.publicar_corpus_cnt(jsonb)` | `pg_proc` (`prosecdef=t`, owner `postgres`) | presente |
| `public.publicar_fuente_normativa(jsonb)` | `pg_proc` (`prosecdef=t`, owner `postgres`) | presente |
| `public.corpus_cnt_guardia()` | `pg_proc` (`prosecdef=t`, owner `postgres`) | presente |

**Historial de migraciones:** los lotes **126-131 no existían** al cotejar y no se crean en
este CA (el alcance se resuelve por RPC); el merge de `development` renumeró después las dos
migraciones de clips locales a los lotes 127/128. El `db push --dry-run` queda **bloqueado por
drift preexistente ajeno a este CA**: el remoto registra versiones que no están en el
directorio local
(`20261005000200`, `20261006000100`, `20261006000200`, `20261006000300`) y el local tiene
versiones que no están en el remoto (los clips `20261005100100`..`20261005100500` y
`20261007000100`..`20261007000200`). No se
repara, no se renumera y no se crea migración alguna en este CA.

## 5. Tabla de cotejo (10 filas)

`version/corte` común: D.O. 47784 del 28-jul-2010; consulta 2026-10-01.

| # | fila del corpus | norma | ubicación exacta | extracto | SHA-256 del extracto | vigencia |
|---|---|---|---|---|---|---|
| 1 | `infraccion_literales` C.24/k | Res. 3027/2010 art. 1 | lit. C.24(k) | `extractos/C24k.md` | `806afe1eb0dc9b9604a7c003b8b676f087b4102768c8cfd0b0052502477a6f13` | vigente |
| 2 | `infracciones` D.03 | Res. 3027/2010 art. 1 | lit. D.03 | `extractos/D03.md` | `da3137cd26ab864248ef8e09344e15a42d05756480c48a20971c1e80339d7fc9` | vigente |
| 3 | `infracciones` C.19 | Res. 3027/2010 art. 1 | lit. C.19 | `extractos/C19.md` | `02fa7e11446dc197254511b0b3f07114c26cde12150b2cbb01118d2ad4bd07d4` | vigente |
| 4 | `infracciones` C.32 | Res. 3027/2010 art. 1 | lit. C.32 | `extractos/C32.md` | `23970471790b0a8c6c07b79ca21984f452ba3bafb8b558f1220ec26dfcaa7106` | vigente |
| 5 | `infracciones` D.04 | Res. 3027/2010 art. 1 | lit. D.04 | `extractos/D04.md` | `23923330043765b2710a403826fb432eafdeb9e90749d9d6e2028feaa73bdc38` | vigente |
| 6 | `infracciones` C.30 | Res. 3027/2010 art. 1 | lit. C.30 | `extractos/C30.md` | `dbc5c432765331a2e62e91181ceffecd2a79746eb75500cfc7493c66a34437f2` | vigente |
| 7 | `infracciones` D.05 | Res. 3027/2010 art. 1 | lit. D.05 | `extractos/D05.md` | `3f304226c4394d4d029add4f34200b44282e7396dd8ee9c2abad0af88948efed` | vigente |
| 8 | `infracciones` D.06 | Res. 3027/2010 art. 1 | lit. D.06 | `extractos/D06.md` | `b4625b743d5276bcb6c86f1acd72195ea3b627b6c571da7fe37fbc03febec48a` | vigente |
| 9 | `infracciones` C.31 | Res. 3027/2010 art. 1 | lit. C.31 | `extractos/C31.md` | `bc93933bbe30b920497346d595d5898c77d9db725c9ea37419ab8b740186bc5c` | vigente |
| 10 | `infracciones` D.09 | Res. 3027/2010 art. 1 | lit. D.09 | `extractos/D09.md` | `761b123483a5540460e99bafd62381cb83bead894d864a614ae607e77bb4f06a` | vigente |

Total: **9 infracciones + 1 literal = 10 filas**.

**Verificación de huellas** (debe coincidir con la tabla):

```bash
shasum -a 256 docs/cotejo-cnt-video/extractos/*.md
```

## 6. Hallazgos materiales

### (i) D.04 — identidad separada de C.03 y C.31 (obligatorio)

`D.04` es «No detenerse ante una luz roja o amarilla de semáforo, una señal de "PARE" o un
semáforo intermitente en rojo». **No** es `C.03` (bloquear una calzada o intersección) ni
`C.31` (no acatar señales de tránsito o requerimientos de los agentes). El texto se toma de
la fuente oficial; no de la paráfrasis del brief.

### (ii) D.09 — limitación probatoria por video sin audio (obligatorio)

La conducta exige percibir la presencia del vehículo de emergencia «por medio de luces,
sirenas, campanas o cualquier señal óptica o audible». Un **video sin audio no acredita por
sí solo** sus elementos. El ítem se carga igual que los demás, con esta limitación visible en
su extracto y en `ACTA-FIRMA.md`; el catálogo no afirma capacidad probatoria que el video no
tiene. No se añade audio ni se redefine evidencia alternativa.

### (iii) C.31 — contraste de redacción con la Ley 769/2002

La Ley 769/2002 (`i=5557`) trae `C.31` como «No acatar las señales o requerimientos
impartidos por los agentes de tránsito»; la codificación de la Res. 3027/2010 dice «No acatar
las señales **de tránsito** o requerimientos impartidos por los agentes de tránsito». Se
carga el texto de la codificación, que es la fuente de las letras del corpus.

### (iv) Compuertas separadas

El alta del corpus (`publicar_corpus_cnt`) y el alta/activación de la fuente
(`publicar_fuente_normativa`) son operaciones distintas. Una fuente pública existente **no**
equivale a fuente cotejada, cargada, firmada o activada. La fuente nace
`activa = false, verificada = false`.

### (v) `articulo_cnt`

No aparece literal en la Res. 3027; se deriva de la convención ya usada por el corpus
(`Ley 769/2002 art. 131 lit. <X>`, ver §3), sustentada en los considerandos de la propia
Res. 3027 (deriva la codificación de la Ley 769/2002 art. 131 y la Ley 1383/2010). No se
inventa texto legal: es la misma regla del seed del lote 20.

## 7. Estado de vigencia por ítem

Los **10 ítems** resultan **vigentes** al corte 2026-10-01: texto de la Res. 3027/2010
(D.O. 47784) compilado por la Res. 20223040045295 de 2022 (D.O. 52.135). Ninguno quedó
`no-resuelto` ni `bloqueado`. La vigencia **no habilita por sí sola** el ítem: falta la
**firma humana** (T6) para que `aplica` pase a `true`.

## 8. Archivos del paquete

| archivo | contenido |
|---|---|
| `README.md` | este documento |
| `extractos/C24k.md` | extracto del literal `k` de `C.24` |
| `extractos/D03.md` | extracto del código `D.03` |
| `extractos/C19.md` | extracto del código `C.19` |
| `extractos/C32.md` | extracto del código `C.32` |
| `extractos/D04.md` | extracto del código `D.04` (identidad separada de C.03/C.31) |
| `extractos/C30.md` | extracto del código `C.30` |
| `extractos/D05.md` | extracto del código `D.05` |
| `extractos/D06.md` | extracto del código `D.06` |
| `extractos/C31.md` | extracto del código `C.31` |
| `extractos/D09.md` | extracto del código `D.09` (limitación probatoria) |
| `lote-corpus-video.json` | payload `p_cambios` (10 ítems pendientes: `verificado=false, aplica=false`) |
| `lote-corpus-video.sql` | envoltorio `psql` con claims de administrador para el lote corpus |
| `lote-fuente-video.json` | payloads de `publicar_fuente_normativa` (altas de fuente) |
| `lote-fuente-video.sql` | envoltorio `psql` para el lote fuente (compuerta separada) |
| `lote-fuente-activacion-video.sql` | activación/verificación de las fuentes (operación posterior separada) |
| `ACTA-FIRMA.md` | plantilla del acta de firma humana (no ejecutada por el agente) |
| `lote-firma-video.json` | payload `p_cambios` de firma (solo tras revisión y firma humana) |
| `lote-firma-video.sql` | envoltorio `psql` del lote de firma |

## 9. Ejecución técnica (T5) y estado final

**Validación en arnés local** (`qtpillo_harness_video`, migraciones al día, perfil admin
`3333…`): lote corpus → 10/10 filas pendientes + 10 auditorías con un `publicacion_id` único
(`3c276bdf-0b21-460e-9a31-1df7e3e3d066`); re-ejecución aborta sin cambios (duplicado de clave);
duplicado intencional aborta `22023 corpus_cnt_objetivo_duplicado`. Lote fuente → 3 altas
`activa=false, verificada=false, simulada=false`; activación separada efectiva; conflicto con
`esperado` desfasado aborta `40001 neurocnt_fuente_conflicto`.

**Ejecución en remoto `qtpillo-development`** (administración técnica auditada):

| operación | comando | resultado |
|---|---|---|
| alta de fuentes | `psql -v admin_uuid=a9f32064-… -f lote-fuente-video.sql` | 3 fuentes (`c182b122…`, `6fda9d9c…`, `6eba882c…`), nacen inactivas |
| activación de fuentes | `psql -v admin_uuid=a9f32064-… -f lote-fuente-activacion-video.sql` | 3 fuentes `activa=true, verificada=true`, auditadas |
| carga de corpus | `psql -v admin_uuid=a9f32064-… -f lote-corpus-video.sql` | `publicacion_id = f939d14c-b162-4076-b007-0413b4bb1a27`; 9+1 ítems pendientes |

**Estado final remoto de los 10 ítems:** `vigente = true`, `verificado = false`,
`aplica = false` (0 habilitados para NeuroCNT). La habilitación queda a la firma humana
(`lote-firma-video.sql` + `ACTA-FIRMA.md`). El segundo lote (`C.07/a`, `D.08/d`, `D.07`,
`C.24/a.7`, `C.14/c`) **no** fue agregado.
