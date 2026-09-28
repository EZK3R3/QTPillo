# Medición del forense de splicing y recomendación de compuerta

Este documento registra **cómo se mide** la capacidad del forense local de
splicing (CAT-Net v2, `splicing_prob` en shadow) y **cómo se decide** su
compuerta productiva a partir de esa medición. La compuerta productiva **no** se
aplica aquí: su cambio va en su propio cambio de perfil, con su propia evidencia.

## 1. Qué cambia y qué no

- **Compuerta amplia en shadow.** El perfil `perfil-2026-09-v13` ejecuta la etapa
  `splicing` de forma **incondicional** en shadow: la clave `splicing` está
  **ausente** de `pipeline.compuertas`, así que la etapa no se omite por
  `sin_sospecha_previa`. Una clave presente —aunque sea `{}`— es inválida para
  este perfil (paridad con `minProperties: 1` de `senal_condicion.v1`).
- **Pipeline v10 conservado.** v13 publica una fila nueva de pipeline con el
  mismo `version: "v10"`: cero cambios en los switches por versión y en
  `politica_senal_perfil`. Las cuatro señales shadow (`moire_fft`,
  `ia_generada_prob`, `splicing_prob`, `trufor_prob`) siguen **degradantes**.
- **Topes intactos.** `timeout_ms_por_evidencia = 150000` y
  `timeout_ms_corrida = 450000`. Ninguna configuración los relaja.
- **Shadow estricto.** Peso, contribución, veto, techo de score y decisión
  permanecen nulos; un fallo del productor no vuelve incompleta la corrida.
- **Taxonomía de medición.** El reporte desglosa por cuatro categorías:
  `autentica`, `splicing`, `copy_move` y `edicion_sitio` (edición sobre la misma
  zona, sin material de otra imagen). `edicion_sitio` es una categoría propia y
  honesta: **no** se re-etiqueta ni se mezcla con pegado/clonado. Una fila con
  `muestras = 0` y `evaluadas = 0` declara un **caso no medido** y el CLI lo
  imprime explícito (`caso no medido: <categoría> (sin material autorizado)`).

La taxonomía de la **señal** no cambia: `categorias_visibles`,
`categorias_forenses`, el indicador p99 y el corte `0.5` siguen igual.

## 2. Regla de decisión de la compuerta productiva

La medición (sección 3) alimenta una regla if-then que decide entre las dos
candidatas acordadas: **condición combinada calibrada** o **ejecución
incondicional**.

```
SI  (p95 y máximo medidos caben en los topes 150000/450000 con margen operativo)
Y   (los falsos negativos por tipo son aceptables para el caso de uso)
ENTONCES
    recomendar la EJECUCIÓN INCONDICIONAL (si el presupuesto por corrida lo
    permite) o una CONDICIÓN COMBINADA CALIBRADA cuyas señales y umbrales se
    proponen con los datos medidos;
SI NO
    mantener la compuerta amplia en shadow y registrar el GAP de la sección 5.
```

"Caben con margen operativo" significa que el máximo observado por evidencia no
se pega al tope de 150 s y que la corrida completa no se pega a los 450 s. "FN
por tipo aceptables" se juzga sobre `fn / (tp + fn)` de cada categoría: un tipo
con FN alto (la capacidad no lo ve) no mejora con la compuerta y activa el GAP.

## 3. Tabla de resultados (a completar por la operación)

La tabla se completa con la corrida real del benchmark gobernado
(`benchmark_splicing_cli run`) sobre el dataset vigente con `edicion_sitio`
anotada. Los valores de la primera fila son **`[EJEMPLO]` sintéticos** y no
describen ninguna medición: se conservan solo como plantilla de columnas.

| tipo | n | p50 (ms) | max (ms) | cobertura | FN | FP | no evaluables | fallos | FN/(TP+FN) |
|---|---|---|---|---|---|---|---|---|---|
| `autentica` | `[EJEMPLO]` 0 | `[EJEMPLO]` 0 | `[EJEMPLO]` 0 | `[EJEMPLO]` 0 | 0 | 0 | 0 | 0 | — |
| `splicing` | `[EJEMPLO]` 0 | `[EJEMPLO]` 0 | `[EJEMPLO]` 0 | `[EJEMPLO]` 0 | 0 | 0 | 0 | 0 | — |
| `copy_move` | `[EJEMPLO]` 0 | `[EJEMPLO]` 0 | `[EJEMPLO]` 0 | `[EJEMPLO]` 0 | 0 | 0 | 0 | 0 | — |
| `edicion_sitio` | `[EJEMPLO]` 0 | `[EJEMPLO]` 0 | `[EJEMPLO]` 0 | `[EJEMPLO]` 0 | 0 | 0 | 0 | 0 | — |

Fuente de los datos: la `evaluacion_corrida` persistida por el benchmark
(`resultados.splicing_shadow.resultados[0].por_categoria` para n/TP/TN/FP/FN y
`latencias_ms` para las latencias por tipo). La fila en ceros no es un resultado:
es un caso no medido declarado.

## 4. TR — tradeoff y recomendación

**Tradeoff.** Ejecutar la etapa en todas las evidencias JPEG elegibles gana datos
de capacidad real y elimina el punto ciego de activación, a cambio de consumir el
presupuesto máximo por corrida (hasta 150 s por evidencia y 450 s por corrida)
mientras dure la medición. La alternativa —mantener la compuerta por
`embedding_near_dup`— es más barata pero ciega a un objeto pegado o a una placa
repintada sin duplicado cercano.

**Recomendación (a firmar con los datos de la sección 3).** Aplicar la regla de
la sección 2 y dejar aquí la decisión explícita con su costo esperado:
`<recomendación pendiente de la medición — completar por la operación>`.

## 5. GAP si la capacidad no ve la edición en el sitio

```
SI  la medición muestra FN alto en `edicion_sitio` (la capacidad no la ve)
ENTONCES
    queda registrado que la compuerta NO es la solución para ese caso y que
    hace falta OTRA capacidad de detección;
    activar esta cláusula: [ ] sí   [ ] no   (marcar con los datos de la sección 3)
```

Presentar la compuerta amplia como solución a **toda** edición queda prohibido:
el alcance declarado es exactamente el que la medición cubre. Un caso no medido
se declara como tal, nunca se presenta como medido.

## 6. Procedimiento operativo

1. Anotar en el manifiesto las muestras reales de pintado sobre placa con
   `edicion_sitio` / `edicion-sitio-manual.v1` (ver `datasets/README.md`), sin
   convertir las etiquetas `splicing`/`copy_move` existentes.
2. Reincorporar el corpus (`carga_dataset_cli`) y correr
   `benchmark_splicing_cli run --version <ds> --particion test
   --perfil-ejecucion-id <v13>`.
3. Completar la tabla de la sección 3 con los datos reales (reemplazar
   `[EJEMPLO]`), aplicar la regla de la sección 2 y firmar la recomendación.
4. Activar o descartar la cláusula GAP con su causa.
