# Paquete de cotejo del corpus CNT

Evidencia **fuera de la base** del cotejo de los cinco códigos del corpus CNT (`C.02`,
`C.03`, `C.14`, `C.24`, `B.03`) y sus 19 literales contra la norma oficial. Este paquete
acompaña a la migración 91 (`supabase/migrations/20260929000100_91_neurocnt_corpus_contenido.sql`),
que carga el texto cotejado **sin verificar**, y al lote de publicación preparado
(`lote-publicacion.json` / `lote-publicacion.sql`), que el desarrollador firma en un acto
humano sobre la base real.

> **La firma no ocurre en este paquete.** El agente carga el texto cotejado y prepara el lote;
> la verificación (`verificado = true` con procedencia y huella) es un acto humano ejecutado por
> `publicar_corpus_cnt()` en la base real.

## 1. Método

1. Se localizó la **fuente oficial** de la codificación (Res. 3027 de 2010, art. 1) y se
   transcribió el texto de cada código y de cada literal cotejado respetando la convención §3.
2. Se guardó un **extracto** por código en `extractos/` con identificador estable de la norma,
   versión y fecha de corte, ubicación exacta (artículo y literal) y el texto verbatim.
3. Se calculó el **SHA-256** de cada extracto y se registró en este README junto con la
   tabla de mapeo de las 24 filas (§4).
4. La migración 91 carga ese texto en `infracciones.descripcion` y en
   `infraccion_literales.descripcion`/`fuente_normativa` sin verificar; una aserción final
   falla ruidosamente si queda deuda de cotejo.
5. El lote de publicación se prepara con `esperado` = estado cargado y `nuevo` = mismo
   texto/cita con `verificado = true`, y se valida en el arnés (§6).

**Regla de todo o nada por código:** si la fuente de un código no se pudiera consultar o el
texto no coincidiera, ese código se excluiría **completo** del lote (ninguna fila suya se
firmaría), quedaría registrado como `bloqueado` aquí y se escalaría con decisión explícita.
Nunca hay firma parcial sobre texto dudoso. **Estado: los 5 códigos quedaron cotejados; ninguno
bloqueado.**

## 2. Fuentes

| fuente | identificador estable | uso | URL |
|---|---|---|---|
| Resolución 3027 de 2010, Ministerio de Transporte, art. 1 | SISJUR `i=40067` (SUIN 30038669) | **Fuente primaria**: codificación oficial de las infracciones y origen de las letras del corpus | <https://www.alcaldiabogota.gov.co/sisjur/normas/Norma1.jsp?i=40067> |
| Ley 769 de 2002 (Código Nacional de Tránsito), art. 76 — mod. Ley 1811/2016 | Función Pública `i=5557` | **Verificación cruzada** y nota de contraste (§5.iii) | <https://www.funcionpublica.gov.co/eva/gestornormativo/norma.php?i=5557> |

- **Versión / fecha de corte de la Res. 3027:** texto publicado en el **Diario Oficial 47784
  del 28-jul-2010** (fecha de entrada en vigencia); **consulta del 2026-09-23**.
- El art. 1 de la Res. 3027 es una lista no paginada por artículo en la fuente consultada; la
  ubicación se cita por artículo y literal (`art. 1 lit. C.XX(x)`).
- **Nota de disponibilidad:** la URL de Función Pública `i=5557` no respondió por red el
  2026-09-23; la verificación cruzada de la codificación se apoyó en el Anexo A del plan Engram
  #6483 (transcripción verificada del planner, 2026-09-23) contrastada contra SISJUR `i=40067`,
  que sí respondió. Ver §5.iii.

## 3. Convención de transcripción

- **Verbatim:** el texto se transcribe exactamente como aparece en la fuente, sin correcciones
  ni paráfrasis.
- Se **omite el `:` introductorio** de una lista (`Estacionar un vehículo en los siguientes
  sitios prohibidos:`) y el **`;` / `.` final** de cada elemento enumerado.
- No se normalizan tildes ni se abrevian palabras del texto oficial dentro de la descripción.
- `literal` se guarda como la letra (`a`..`m`) sin el paréntesis de la fuente (`a)`).
- Cita de cada literal en la base:
  `Res. 3027/2010 art. 1 lit. C.XX(x) (SISJUR i=40067)`.
- Las 5 infracciones **conservan su `fuente_normativa` actual** (ya cita la Res. 3027) y
  actualizan su `descripcion` a la conducta oficial.

## 4. Tabla de mapeo (24 filas)

`version/corte` común: D.O. 47784 del 28-jul-2010; consulta 2026-09-23.

| # | fila del corpus | norma | ubicación exacta | extracto | SHA-256 del extracto |
|---|---|---|---|---|---|
| 1 | `infracciones` C.02 | Res. 3027/2010 art. 1 | lit. C.02 | `extractos/C02.md` | `986cd9bf61301e2bde36278215eed4920982ead4e58bf23832af6a73a7fb42fb` |
| 2 | `infraccion_literales` C.02/a | Res. 3027/2010 art. 1 | lit. C.02(a) | `extractos/C02.md` | `986cd9bf61301e2bde36278215eed4920982ead4e58bf23832af6a73a7fb42fb` |
| 3 | `infraccion_literales` C.02/b | Res. 3027/2010 art. 1 | lit. C.02(b) | `extractos/C02.md` | `986cd9bf61301e2bde36278215eed4920982ead4e58bf23832af6a73a7fb42fb` |
| 4 | `infraccion_literales` C.02/c | Res. 3027/2010 art. 1 | lit. C.02(c) | `extractos/C02.md` | `986cd9bf61301e2bde36278215eed4920982ead4e58bf23832af6a73a7fb42fb` |
| 5 | `infraccion_literales` C.02/d | Res. 3027/2010 art. 1 | lit. C.02(d) | `extractos/C02.md` | `986cd9bf61301e2bde36278215eed4920982ead4e58bf23832af6a73a7fb42fb` |
| 6 | `infraccion_literales` C.02/e | Res. 3027/2010 art. 1 | lit. C.02(e) | `extractos/C02.md` | `986cd9bf61301e2bde36278215eed4920982ead4e58bf23832af6a73a7fb42fb` |
| 7 | `infraccion_literales` C.02/f | Res. 3027/2010 art. 1 | lit. C.02(f) | `extractos/C02.md` | `986cd9bf61301e2bde36278215eed4920982ead4e58bf23832af6a73a7fb42fb` |
| 8 | `infraccion_literales` C.02/g | Res. 3027/2010 art. 1 | lit. C.02(g) | `extractos/C02.md` | `986cd9bf61301e2bde36278215eed4920982ead4e58bf23832af6a73a7fb42fb` |
| 9 | `infraccion_literales` C.02/h | Res. 3027/2010 art. 1 | lit. C.02(h) | `extractos/C02.md` | `986cd9bf61301e2bde36278215eed4920982ead4e58bf23832af6a73a7fb42fb` |
| 10 | `infraccion_literales` C.02/i | Res. 3027/2010 art. 1 | lit. C.02(i) | `extractos/C02.md` | `986cd9bf61301e2bde36278215eed4920982ead4e58bf23832af6a73a7fb42fb` |
| 11 | `infraccion_literales` C.02/j | Res. 3027/2010 art. 1 | lit. C.02(j) | `extractos/C02.md` | `986cd9bf61301e2bde36278215eed4920982ead4e58bf23832af6a73a7fb42fb` |
| 12 | `infraccion_literales` C.02/k | Res. 3027/2010 art. 1 | lit. C.02(k) | `extractos/C02.md` | `986cd9bf61301e2bde36278215eed4920982ead4e58bf23832af6a73a7fb42fb` |
| 13 | `infraccion_literales` C.02/l | Res. 3027/2010 art. 1 | lit. C.02(l) | `extractos/C02.md` | `986cd9bf61301e2bde36278215eed4920982ead4e58bf23832af6a73a7fb42fb` |
| 14 | `infraccion_literales` C.02/m | Res. 3027/2010 art. 1 | lit. C.02(m) | `extractos/C02.md` | `986cd9bf61301e2bde36278215eed4920982ead4e58bf23832af6a73a7fb42fb` |
| 15 | `infracciones` C.03 | Res. 3027/2010 art. 1 | lit. C.03 | `extractos/C03.md` | `a76dd62f0614fa91dfd1c4597670ee44b1531863d90e7fd857a5b601f58b6496` |
| 16 | `infracciones` C.14 | Res. 3027/2010 art. 1 | lit. C.14 | `extractos/C14.md` | `b3332f32efa4f920824453f165bd2435c30bb6334431e7da57116d28841574f3` |
| 17 | `infraccion_literales` C.14/a | Res. 3027/2010 art. 1 | lit. C.14(a) | `extractos/C14.md` | `b3332f32efa4f920824453f165bd2435c30bb6334431e7da57116d28841574f3` |
| 18 | `infraccion_literales` C.14/b | Res. 3027/2010 art. 1 | lit. C.14(b) | `extractos/C14.md` | `b3332f32efa4f920824453f165bd2435c30bb6334431e7da57116d28841574f3` |
| 19 | `infraccion_literales` C.14/c | Res. 3027/2010 art. 1 | lit. C.14(c) | `extractos/C14.md` | `b3332f32efa4f920824453f165bd2435c30bb6334431e7da57116d28841574f3` |
| 20 | `infraccion_literales` C.14/d | Res. 3027/2010 art. 1 | lit. C.14(d) | `extractos/C14.md` | `b3332f32efa4f920824453f165bd2435c30bb6334431e7da57116d28841574f3` |
| 21 | `infraccion_literales` C.14/e | Res. 3027/2010 art. 1 | lit. C.14(e) | `extractos/C14.md` | `b3332f32efa4f920824453f165bd2435c30bb6334431e7da57116d28841574f3` |
| 22 | `infracciones` C.24 | Res. 3027/2010 art. 1 | lit. C.24 | `extractos/C24.md` | `4f6c4147a5ee6ce3071d17176fc4c2d4ce4058d8b0b067566a5ee2fec8937951` |
| 23 | `infraccion_literales` C.24/e | Res. 3027/2010 art. 1 | lit. C.24(e) | `extractos/C24.md` | `4f6c4147a5ee6ce3071d17176fc4c2d4ce4058d8b0b067566a5ee2fec8937951` |
| 24 | `infracciones` B.03 | Res. 3027/2010 art. 1 | lit. B.03 | `extractos/B03.md` | `6855e4e377f2209435dacc0436a1bbb2f2288a6e615b5b77b52685c1e91a47fa` |

Total: **5 infracciones + 19 literales = 24 filas**.

**Verificación de huellas** (debe coincidir con la tabla):

```bash
shasum -a 256 docs/cotejo-cnt/extractos/*.md
```

## 5. Hallazgos materiales

### (i) C.02/g — texto desplazado, corregido con la fuente como autoridad (D-1)

El seed histórico (lote 20) guardaba en `C.02/g` el texto *«En ciclorrutas o carriles
destinados a bicicletas»*. Contra la fuente oficial:

- La secuencia oficial de `C.02` es **`a)`–`m)` (13 subliterales)** y **no contiene ningún
  literal de ciclorrutas**.
- El literal oficial **`g)`** es *«A una distancia mayor de treinta (30) centímetros de la
  acera o mayor a cinco (5) metros de la intersección»*.
- El texto de ciclorrutas pertenece a **`C.14/c`** (*«Las motocicletas y los motociclos, por
  las ciclorrutas o ciclovías»*), aparece también en **`C.24/a.7`** y figura en el **art. 76
  vigente como ítem 7**.

La anotación del CA/brief «corresponde a `C.02/f`» **no se sostiene contra las fuentes**; el
literal `f)` oficial de `C.02` es *«En carriles dedicados al transporte masivo sin
autorización»*. El desarrollador confirmó en gate (2026-09-23) que **la fuente oficial manda
sobre la anotación del CA**. Consecuencia: la migración 91 carga la secuencia oficial completa
de `C.02` (`a`–`m`), el texto de ciclorrutas queda donde la fuente lo asigna (`C.14/c`, que este
mismo lote carga) y **`C.02/g` pasa a ser el texto de distancia de 30 cm**.

**Destino documentado del texto desplazado:** `C.14/c` (cargado en este lote) y `C.24/a.7`.

### (ii) C.24/e — recotejado

El seed histórico verificaba `C.24/e` contra la **Ley 769/2002 art. 94** (texto verbatim,
huella anónima). La migración 75 normalizó esa marca a no verificada. Este lote **recoteja**
el literal contra la codificación de la **Res. 3027 `C.24(e)`** (más específica) y actualiza su
cita a `Res. 3027/2010 art. 1 lit. C.24(e) (SISJUR i=40067)`. El texto cargado conserva
«casco de seguridad» y añade la regla de inmovilización del literal oficial.

### (iii) Relación de fuentes: Res. 3027 (codificación) vs art. 76 vigente

El **art. 76 vigente** de la Ley 769/2002 (mod. Ley 1811/2016, Función Pública `i=5557`) lista
la prohibición de estacionar en **13 ítems numerados**, donde el ítem **7** es *«En ciclorrutas
o carriles dedicados o con prioridad al tránsito de bicicletas»* y el ítem **8** la distancia de
30 cm. La **codificación de la Res. 3027** (fuente de las letras del corpus) **no incluye ese
ítem dentro de `C.02`**. La secuencia cargada sigue la codificación, que es la que el propio
seed cita como fuente de las letras. Queda documentado aquí el contraste para el revisor humano.

## 6. Runbook de aplicación y firma

### (a) Aplicación de la migración 91 al remoto

Verificación previa (`dry-run`) desde el worktree sobre el proyecto linkeado
(`qtpillo-development`, ref `tbfavkyhghnxzjtbtedt`); el comando es el script del repo:

```bash
pnpm db:push:dry   # supabase db push --dry-run
```

Salida observada el 2026-09-23:

```text
DRY RUN: migrations will *not* be pushed to the database.
Connecting to remote database...
Would push these migrations:
 • 20260929000100_91_neurocnt_corpus_contenido.sql
Finished supabase db push.
```

**Confirmado: el único lote pendiente en el remoto es la migración 91**; el resto del historial
(incluido el lote 90) ya está aplicado. La aplicación real es un acto humano (DA-01):

```bash
pnpm db:push
```

> Nota de entorno: `supabase db push` exige credenciales (`SUPABASE_ACCESS_TOKEN`), el ref del
> proyecto (`SUPABASE_PROJECT_ID` o `supabase/.temp/project-ref`) y una conexión IPv4
> (`supabase/.temp/pooler-url` con la cadena del pooler). El ref y el pooler viven en archivos
> locales ignorados por git. El dry-run no aplica ni firma nada.

### (b) Firma (lote de publicación)

El lote está en `lote-publicacion.json` (payload `p_cambios`, 24 elementos `actualizar`) y
`lote-publicacion.sql` (envoltorio con los claims del administrador). Su ejecución es el
**acto humano de firma** y se detalla en la cabecera de `lote-publicacion.sql`:

```bash
psql -v admin_uuid=<uuid-de-perfil-administrador> -f docs/cotejo-cnt/lote-publicacion.sql
```

- **UUID a usar:** el `id` de un perfil con rol `administrador` (lo exige
  `app_es_administrador()`).
- **Resultado esperado:** la RPC devuelve el UUID de publicación; las 24 filas quedan
  `verificado = true` con procedencia (actor, instante, huella) y las 24 auditorías comparten
  un único `publicacion_id`.
- **Fallo visible:** si el estado del corpus cambió desde la carga, la RPC aborta con
  `40001 corpus_cnt_conflicto_concurrencia` y **no aplica nada**.
- **Contingencia por código:** si un código se excluyera por fuente no cotejable, sus filas no
  estarían en el lote (todo o nada por código).

Validación local en el arnés: firma simulada sobre una base conservada con la migración 91
aplicada (24/24 filas verificadas con procedencia y huella, un único `publicacion_id`); la
reejecución del mismo lote aborta con `40001` sin cambiar nada.

## 7. Pendientes y diferidos (fuera de alcance)

- **Valores de comparendo de `C.24`** (fuera; pendiente registrado en `valores_comparendo`).
- **Versionado explícito del corpus con nombre propio** (diferido como decisión de gobierno).
- **Pico y placa y festivos** (fuera; catálogos ajenos al corpus CNT).
- **Catálogo consultable de fuentes poblado y vinculado** (fuera; esquema congelado).
- **Obtención automática de fuentes por red y lista permitida** (fuera; posición de consulta).

## 8. Archivos del paquete

| archivo | contenido |
|---|---|
| `README.md` | este documento |
| `extractos/C02.md` | extracto de cotejo del código `C.02` (13 literales a–m) |
| `extractos/C03.md` | extracto de cotejo del código `C.03` |
| `extractos/C14.md` | extracto de cotejo del código `C.14` (5 literales a–e) |
| `extractos/C24.md` | extracto de cotejo del código `C.24` (literal e) |
| `extractos/B03.md` | extracto de cotejo del código `B.03` |
| `lote-publicacion.json` | payload `p_cambios` de las 24 filas listas para firmar |
| `lote-publicacion.sql` | envoltorio `psql` con claims de administrador para la firma manual |
