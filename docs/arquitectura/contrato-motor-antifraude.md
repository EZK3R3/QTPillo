# Contrato del motor anti-fraude — cómo escribe el detector en el modelo de datos

**2026-09-04** · complementa `sistema-antifraude.md` (**qué** se detecta) y `modelo-datos.md` (**dónde** se guarda): este documento es el **cómo** — la interfaz exacta entre el código de inferencia y la base de datos

| campo | valor |
|---|---|
| qué es | La interfaz exacta entre el **código de inferencia** del detector (módulo PixelGuard, CA-001) y el **modelo de datos** de QTPillo. Quien implemente `services/worker` lo hace contra este documento. |
| principio | El detector aporta la inferencia; el modelo de datos aporta la persistencia. **Un modelo, un score, una cadena, una configuración.** Los campos que el detector declaraba usar están todos en el modelo (`modelo-datos.md` §15.15 y §15.16). |
| regla de oro | **Ningún umbral, peso ni orden de etapas va cableado en el código.** Todo se lee de `config_vigente()` y de `senales_catalogo`. Si el motor tiene una constante numérica de scoring, está mal. |

---

## 1. Qué se conserva y qué se sustituye

| capa de PixelGuard | destino |
|---|---|
| **Inferencia de las 6 señales** (detector IA, forense, recaptura, duplicados, coherencia, procedencia) | ✅ **Se conserva íntegra.** Es lo que QTPillo no tiene |
| CHECKs de coherencia del estado de evaluación | ✅ Se conservan como invariante del motor; la base los duplica con sus triggers |
| Separación plagio / fraude | ✅ **Adoptada** en QTPillo (`scores.probabilidad_plagio`) |
| `origen_dato` real / simulado | ✅ **Adoptado** (`analisis.origen_dato`, `contexto_reporte.origen_dato`) |
| `confianza` por chequeo | ✅ **Adoptada** (`senales_antifraude.detalle.confianza`) |
| Tabla `configuraciones` | ❌ → `public.config_vigente(clave)` |
| Tabla `evidencias` | ❌ → `public.reportes` + `public.evidencias` |
| Tabla `evaluaciones` | ❌ → `public.analisis` + `public.scores` + `public.evidencia_embeddings` |
| Tabla `aportes_senal` | ❌ → `public.senales_antifraude` |
| Tabla `coherencias` | ❌ → `public.contexto_reporte` + señales de familia `gps_hora` / `contexto` |
| Tabla `custodia_log` y `services/hashchain.py` | ❌ → `public.custodia_eventos`. **El motor NO calcula hashes de cadena**: los calcula un trigger de la base |

> **Por qué el motor deja de calcular el hash de la cadena.** La propuesta original del detector concatenaba sin delimitadores (colisión demostrada: ver `modelo-datos.md` §15.15.4), no llevaba secuencia (borrar el último eslabón pasa desapercibido) y se calcula en la aplicación (una escritura directa produce eslabones inválidos). En QTPillo el hash lo pone `custodia_encadenar()` en un trigger `BEFORE INSERT` con advisory lock por reporte: **es imposible insertar un evento con hash incorrecto, venga de donde venga**. El motor solo emite hechos; la cadena la sostiene la base.

---

## 2. Conexión y rol

```
postgresql://qtpillo_worker:<password>@<host>:5432/postgres
```

`qtpillo_worker` es un rol **sin `BYPASSRLS`**: tiene políticas explícitas. Lo que puede hacer está en `modelo-datos.md` §7.2, columna W. En resumen: lee todo lo que necesita, escribe en las tablas del pipeline, y **no puede** tocar `decisiones` (ninguna IA decide) ni borrar nada.

Si el pooler de Supabase (Supavisor) no admite el rol, el fallback contractual es `postgres` + `set role qtpillo_worker` — **nunca** `service_role`, que salta la RLS.

---

## 3. Leer la configuración (una sola vez por corrida)

```sql
select valor from public.config_vigente('pipeline');          -- orden, compuertas, piso
select valor from public.config_vigente('pesos_senales');     -- pesos de dos niveles
select valor from public.config_vigente('umbrales_senales');  -- normalización, umbral, veto
select valor from public.config_vigente('umbrales_score');    -- bandas 40 / 70
select * from public.senales_catalogo where activa;           -- definición de cada señal
```

**Los tres `id` de configuración se guardan en el `scores` de la corrida.** Sin ellos el score no es reproducible: recalcularlo con los parámetros de hoy daría otro número.

| lo que PixelGuard leía | lo que lee ahora |
|---|---|
| `configuraciones.peso_ia` … `peso_procedencia` | `pesos_senales.familias.<familia>.peso × .senales.<clave>` |
| `configuraciones.threshold_ai` | `umbrales_senales.senales.ia_generada_prob.umbral` |
| `configuraciones.umbral_similitud_duplicado` | `umbrales_senales.senales.embedding_near_dup.umbral` |
| `configuraciones.umbral_distancia_gps_m` | `umbrales_senales.senales.exif_gps_desvio.umbral` |
| `configuraciones.limite_descarte` / `limite_revision` | `umbrales_score.umbral_bajo` / `.umbral_alto` |
| `configuraciones.versiones_modelos` | `modelos_ia` (fila por modelo, con licencia y `parametros`) |
| `configuraciones.modo_coherencia` | `analisis.origen_dato` + `contexto_reporte.origen_dato` |

---

## 4. El mapeo de señales: de 6 a 17

Las 6 de PixelGuard **no se pierden**: se desdoblan donde ya había dos modelos distintos compartiendo una fila.

| PixelGuard | QTPillo | ámbito | qué cambia para el motor |
|---|---|---|---|
| `s_ia` | `ia_generada_prob` | evidencia | Nada. Mismo valor crudo |
| `s_forense` | `trufor_prob` **y** `splicing_prob` | evidencia | **Dos filas, no una.** TruFor mide ruido de sensor y CAT-Net doble compresión: son huellas distintas y se calibran por separado |
| `s_recaptura` | `moire_fft` | evidencia | Nada |
| `s_duplicado` | `embedding_near_dup` **y** `phash_dup` | evidencia | **Dos filas.** Similitud coseno y distancia de Hamming son unidades distintas |
| `s_coherencia` | `gps_en_ciudad`, `hora_vs_sol`, `exif_gps_desvio`, `clima_coherente`, `osm_coherente` | reporte (salvo `exif_gps_desvio`) | **Cinco filas.** Cada sub-chequeo aporta su propio sub-score, que es lo que ya decía la investigación |
| `s_procedencia` | `c2pa_valida`, `exif_consistente` | evidencia | Dos filas |
| — | `hash_coincide`, `captura_en_vivo`, `precision_gps` | — | **Nuevas.** Son el frente 7 (piso de captura), que PixelGuard declara como GAP-1 |
| — | `calidad_imagen` | evidencia | Nueva. Peso 0: informa, no puntúa |

**`origen_captura` es ahora una COLUMNA, no solo una señal.** Vive en `reportes.origen_captura` (enum `live` / `galeria` / `desconocido`, default `desconocido`) y la escribe `crear_reporte()` en la ingesta. El motor la **lee** para derivar la señal `captura_en_vivo`, junto con la presencia de geolocalización y una `cliente_version` reconocida. Antes de la v3d la señal existía en el catálogo y no había de dónde leerla. `galeria` no se rechaza: se registra y penaliza.

---

## 5. Cómo se calcula el score (y por qué el motor ya no lo decide solo)

### 5.1 Por cada señal

```
v   = valor crudo del detector
p   = N(v)  según senales_catalogo.normalizacion y umbrales_senales.senales[clave].params
w   = pesos.familias[familia].peso × pesos.familias[familia].senales[clave]   -- NOMINAL
```

Las tres funciones de normalización están en `sistema-antifraude.md` §5.2 y son **las únicas tres**:

```python
def rampa(v, v_bueno, v_malo):          # continua; funciona en ambos sentidos sin caso especial
    return 100 * clamp((v_malo - v) / (v_malo - v_bueno), 0, 1)

def escalon(b, p_verdadero, p_falso, p_nulo):   # TRES estados: ausente != falso
    return p_verdadero if b is True else (p_falso if b is False else p_nulo)

def identidad(_):
    return 100
```

> El tercer estado del escalón es lo que permite tratar `c2pa_valida` bien: **una foto sin C2PA (la mayoría) no puede castigarse igual que una con la firma rota**, que es manipulación probada.

### 5.2 Renormalización — el paso que PixelGuard no tenía

```
w'_i = w_i / Σ_j w_j      sobre las señales EFECTIVAMENTE evaluadas
```

Es obligatorio porque la etapa `splicing` es **condicional**: en la mayoría de reportes no corre. Sin renormalizar, omitirla regalaría 13 puntos a cada reporte y corrompería la calibración de forma invisible.

Se guardan los dos: `peso_nominal` (el configurado) y `peso` (el efectivo).

### 5.3 Score, vetos y banda

```
score_bruto = Σ (p_i × w'_i)
vetos       = [ i : v_i cruza umbrales_senales.senales[i].veto.valor ]
score       = min(score_bruto, min(tope_score de los vetos))     # sin vetos: score = score_bruto
banda       = descartar si score < 40 ; revisar si < 70 ; aceptar si ≥ 70
```

**El motor no puede saltarse esto**: `scores_coherente()` aborta el INSERT si `score ≠ min(score_bruto, topes)` o si la banda no corresponde al score final, y `scores_veto_baja` impide que un veto suba el score.

### 5.4 `probabilidad_plagio`

```
probabilidad_plagio = (100 - min(puntaje de la familia `duplicado`)) / 100
                    = NULL si esa familia no se evaluó
```

`scores_plagio_coherente()` lo verifica contra las señales. **No se puede escribir un plagio inventado.**

### 5.5 El piso de señales

De `config_vigente('pipeline')`:

```json
{ "minimo_senales": 6, "familias_obligatorias": ["ia_generada","recaptura","hash_cliente"] }
```

Por debajo de eso el motor **no emite score**: pone el análisis en `fallido` con `error_codigo = 'senales_insuficientes'`. Un score sobre dos señales no es un ensemble, y emitirlo con apariencia de normalidad sería el peor fallo posible del sistema.

---

## 6. Qué escribe el motor, en qué orden

Una corrida es un `analisis`. El reporte y sus evidencias **ya existen** cuando el motor los recoge de la cola (los creó `crear_reporte()` en la ingesta write-first).

```
1. pgmq.read('analisis')                    -> {analisis_id, reporte_id, version, intento}
2. update analisis set estado='en_proceso', worker_id=…, pipeline_version=…,
                       origen_dato='real'|'simulado'
   -- el trigger arrastra reportes a 'en_analisis' y emite analisis_iniciado

3. por cada etapa, en el orden de config_vigente('pipeline').etapas:
     insert analisis_etapas (analisis_id, etapa, orden, estado='pendiente', iniciado_en, modelo_id)
     … ejecutar …
     update analisis_etapas set estado='ok'|'fallido'|'omitida', finalizado_en,
                                motivo_omision (obligatorio si omitida), error, metricas

   etapa `contexto`   -> insert/update contexto_reporte (+ fuentes, calculado_en, origen_dato)
   etapa `deteccion`  -> update evidencias.detecciones + insert vehiculos_reporte
   etapa `redaccion`  -> insert evidencias (tipo='redactada')
   etapa `splicing`   -> insert evidencias (tipo='mapa_forense') si genera mapa
   etapa `embeddings` -> insert evidencia_embeddings
   cada etapa que produzca señales -> insert senales_antifraude

4. etapa `score`:
     insert scores (los 3 configuracion_*_id, score_bruto, score, umbrales,
                    decision_umbral, probabilidad_plagio, vetos_aplicados,
                    senales_omitidas, score_card)
   -- el trigger emite score_calculado y dispara la transición del reporte

5. update analisis set estado='completado', finalizado_en=now()
   -- el trigger EXIGE que exista al menos una fila en scores

6. pgmq.archive('analisis', msg_id)
```

**Todo lo del paso 3 y 4 va en una transacción por etapa o una global**, a elección del motor. Lo que **no** puede pasar es emitir el `scores` y fallar después: `analisis` quedaría en `en_proceso` con score escrito.

### 6.1 Errores

```sql
select public.reintentar_analisis(:analisis_id, :error_codigo, :error);
```

Hace el backoff exponencial (60 · 2^intento), reencola y, agotados los 3 intentos, deja el reporte en `error_analisis` esperando intervención humana. **El motor no gestiona reintentos por su cuenta.**

`error` va **sin datos personales** y con un máximo de 2000 caracteres.

### 6.2 Lo que el motor NO debe hacer

| prohibido | por qué |
|---|---|
| Escribir en `custodia_eventos` a mano fuera de `emitir_custodia()` | El hash y la secuencia los pone el trigger |
| Insertar en `decisiones` | Ninguna IA decide (L22) |
| Mover `reportes.estado` a `aprobado` / `rechazado` | Falla por `pg_trigger_depth()`; solo `decisiones_aplicar` puede |
| Usar `service_role` | Salta la RLS; el rol del motor es `qtpillo_worker` |
| Cablear un umbral, un peso o el orden de etapas | Todo se lee de `config_vigente()` |
| Calcular hashes de la cadena de custodia | Los calcula la base |
| Escribir `evidencias.purga_request_id` o `purgado_en` | Solo las funciones de retención |

---

## 7. `origen_dato`: la marca que no se puede olvidar

```sql
update public.analisis set origen_dato = 'real' where id = :analisis_id;
```

| valor | cuándo |
|---|---|
| `real` | Los modelos y **todas** las fuentes externas respondieron de verdad |
| `simulado` | Cualquier modelo o fuente fue un mock. **Es el valor por defecto** |

El default es `simulado` **a propósito**: olvidar declararlo solo puede dejar fuera de las métricas una corrida real, nunca meter dentro una simulada. El error por omisión sub-reporta, que es la única dirección de fallo aceptable en un número que se entrega como resultado del reto.

`contexto_reporte.origen_dato` se marca por separado: una corrida puede ser real y traer el clima de un mock.

**Consecuencia**: `v_metricas_fraude` y `v_latencias_etapas` filtran a `real`. Durante el desarrollo saldrán **vacías**, y eso es la respuesta correcta. `v_cobertura_metricas` dice por qué:

```sql
select * from public.v_cobertura_metricas;
-- corridas_totales | corridas_reales | corridas_simuladas | pct_real
```

---

## 8. Ejemplo completo de una corrida

Reporte con una foto. La etapa forense **no** corre porque ninguna señal previa sospecha.

```sql
-- 1. Tomar la corrida
update public.analisis
   set estado = 'en_proceso', worker_id = 'w-01',
       pipeline_version = 'v1', origen_dato = 'real'
 where id = :analisis_id;

-- 2. Una señal (las demás igual). embedding_near_dup: similitud 0,34 -> puntaje 100
insert into public.senales_antifraude
  (analisis_id, evidencia_id, familia, clave, valor, puntaje,
   peso_nominal, peso, umbral_aplicado, modelo_id, explicacion, detalle)
values
  (:analisis_id, :evidencia_id, 'duplicado', 'embedding_near_dup',
   0.3400, 100.00,
   0.0780,                       -- nominal: 0.13 x 0.60
   0.0880,                       -- efectivo: renormalizado sin la familia splicing
   0.9200,
   (select id from public.modelos_ia where clave = 'embedding-dinov2-base'),
   'La imagen no se parece a ninguna evidencia ya reportada (similitud 0,34 sobre un umbral de 0,92).',
   '{"similitud":0.34,"umbral":0.92,"confianza":0.98,"origen_dato":"real"}'::jsonb);

-- 3. La etapa condicional que no corrió
insert into public.analisis_etapas
  (analisis_id, etapa, orden, estado, motivo_omision)
values (:analisis_id, 'splicing', 7, 'omitida', 'sin_sospecha_previa');

-- 4. El score
insert into public.scores (
  analisis_id, reporte_id,
  configuracion_pesos_id, configuracion_umbrales_id, configuracion_senales_id,
  score_bruto, score, umbral_bajo, umbral_alto, decision_umbral,
  probabilidad_plagio, vetos_aplicados, senales_omitidas, score_card)
values (
  :analisis_id, :reporte_id, :cfg_pesos, :cfg_umbrales, :cfg_senales,
  84.20, 84.20, 40, 70, 'aceptar',
  0.0000,                                   -- min(puntaje de duplicado) = 100 -> plagio 0
  '[]'::jsonb,
  '[{"clave":"trufor_prob","motivo":"sin_sospecha_previa"},
    {"clave":"splicing_prob","motivo":"sin_sospecha_previa"}]'::jsonb,
  :score_card);                             -- score_card.v2

-- 5. Cerrar
update public.analisis
   set estado = 'completado', finalizado_en = now()
 where id = :analisis_id;
```

> `decision_umbral = 'aceptar'` lleva el reporte a **`en_revision`**, no a `aprobado`. «Aceptar» significa *«la IA considera la evidencia auténtica»*, no *«aprobado»*.

---

## 9. Checklist de migración desde PixelGuard

- [ ] Quitar `services/hashchain.py` del camino de escritura; la cadena la lleva la base
- [ ] Sustituir la lectura de `configuraciones` por `config_vigente()` — **y buscar constantes numéricas de scoring en el código: no debe quedar ninguna**
- [ ] Desdoblar `s_forense` en `trufor_prob` + `splicing_prob`, cada una con su `modelo_id`
- [ ] Desdoblar `s_duplicado` en `embedding_near_dup` + `phash_dup`
- [ ] Desdoblar `s_coherencia` en las cinco señales de contexto, y escribir además `contexto_reporte`
- [ ] Desdoblar `s_procedencia` en `c2pa_valida` + `exif_consistente`
- [ ] Implementar las tres señales del piso de captura: `hash_coincide`, `captura_en_vivo`, `precision_gps`
- [ ] Añadir la **renormalización** de pesos y guardar `peso_nominal` y `peso`
- [ ] Añadir las **reglas de veto** y llenar `vetos_aplicados`
- [ ] Añadir `probabilidad_plagio` derivada de la familia `duplicado`
- [ ] Añadir el **piso de señales** (mínimo 6 + tres familias obligatorias)
- [ ] Abrir y cerrar una fila de `analisis_etapas` por etapa, con `motivo_omision` cuando se omita — es la métrica de tiempo que evalúa el reto
- [ ] Declarar `origen_dato` en cada corrida y en cada contexto
- [ ] Cambiar el índice vectorial a **HNSW** (IVFFlat con `lists=100` da mal recall sobre una tabla que arranca vacía)
- [ ] Emitir `score_card.v2` con pesos nominal y efectivo, penalización, omitidas y vetos
- [ ] Usar `reintentar_analisis()` en vez de la lógica de reintento propia
- [ ] Conectar como `qtpillo_worker`, nunca con `service_role`

---

## 10. Lo que ya está resuelto y el motor hereda gratis

Adoptar el modelo de QTPillo cierra, sin trabajo adicional del motor, los seis GAPs que PixelGuard declaraba:

| GAP de PixelGuard | cómo queda resuelto |
|---|---|
| GAP-1 proof-of-capture | Señales `hash_coincide`, `captura_en_vivo`, `precision_gps` + `evidencias.hash_cliente` generado |
| GAP-2 OTS / RFC 3161 + QR `/verify` | `sellos_tiempo` + job `sellos_pendientes` + `verificar_expediente()` sin datos personales |
| GAP-3 heatmaps forenses | `tipo_evidencia = 'mapa_forense'` + `senales_antifraude.evidencia_salida_id` |
| GAP-4 C2PA | `evidencias.c2pa` + señal `c2pa_valida` con escalón de tres estados |
| GAP-5 backoffice, MCP, RUNT, pico y placa | `decisiones`, `clientes_integracion`, `vehiculos_reporte.runt_snapshot`, `reglas_pico_placa` |
| GAP-6 borrado automático | `politicas_retencion` + `ejecutar_retencion()` + `reconciliar_retencion()` + `pg_cron` |

Y añade lo que PixelGuard no tenía: **calibración persistida** (`calibraciones` + `calibracion_senales`, con hash del dataset), **latencias por etapa**, **RLS deny-by-default**, **reportes de 1-3 fotos** y **consentimiento verificable por hash del texto**.
