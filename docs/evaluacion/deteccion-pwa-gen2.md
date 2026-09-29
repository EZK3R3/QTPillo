# Evaluacion EgoBlur Gen2 sobre fotos PWA

> Estado: pendiente de campana real. Sin resultados inventados: los umbrales
> de referencia son `rostro ≥ 0.85` y `placa ≥ 0.80` (`UMBRALES_VERSION`
> `v1-provisional`); la eficacia para activar la gobierna la aprobacion
> operativa registrada en `informe.json.aprobacion`.

## Procedimiento

1. Reunir fotos reales de los telefonos de la PWA fuera del repo en
   `evaluacion/egoblur-pwa/fotos/` con las autorizaciones de uso.
2. Anotar `evaluacion/egoblur-pwa/anotaciones.json` como
   `{foto: {rostros_n, placas_n}}` (enteros ≥ 0, sin texto de placas).
3. Cubrir cuando corresponda: baja luz, reflejos, movimiento, distancias,
   multitudes, placas colombianas y oclusiones.
4. Ejecutar `evaluar_egoblur_pwa.py --dataset <dir> --out <dir>` con el par
   provisionado y homologado. El script emite `informe.json` (hashes
   completos, runtime, denominador, recalls, FN, latencias p50/p95,
   `UMBRALES_VERSION`, `apto_tecnico`, `aprobacion`) y el resumen MD.
5. Registrar la aprobacion editando `informe.json.aprobacion`
   (`umbrales_aprobados=true`, `aprobado_por`, fecha ISO). Sin ella el techo
   es APTO, nunca ACTIVO.

## Metodo

`recall_conteo = sum(min(detectadas, anotadas)) / sum(anotadas)` por clase;
`FN = sum(anotadas) - sum(min(...))`. Conteo por imagen, sin matching por
IoU; denominador explicito. Las metricas del proveedor no se contabilizan
ni se presentan como desempeno de QTPillo.

## Higiene

Fotos, anotaciones con placas e informes locales jamas se commitean
(ver `.gitignore`). Los informes no contienen texto de placas, imagenes
ni PII. Hashes completos solo en `informe.json` local; en MD van
truncados (`sha256[:16]+"…"`).

## Apendice: evaluacion del detector (CA deteccion-local)

El detector (`services/worker/src/neuralmask/deteccion.py`) solo opera
sobre el par homologado: exige pesos presentes y manifiesto APTO (gate
fail-closed) antes de inferir. Su evaluacion de extremo a extremo usa
`services/worker/scripts/evaluar_deteccion_pwa.py`:

- Dataset local `evaluacion/deteccion-pwa/` (fuera de git): fotos de
  telefonos PWA + `anotaciones.json` con conteos minimos
  `{foto: {rostros_n, placas_n}}` (sin texto de placa).
- Ejecucion: `python3 services/worker/scripts/evaluar_deteccion_pwa.py
  --dataset evaluacion/deteccion-pwa --out <dir-local>`.
- Criterio de aptitud inicial: recall rostros ≥ 0.85 y recall placas
  ≥ 0.80 sobre el conjunto PWA; si no se alcanza, el informe declara
  **NO APTO** y propone recalibracion/sustitucion en un CA posterior.

## Sin evidencia de calibracion (CA-neuralmask-recall-caras-parciales)

Los dos controles de este CA (sensibilidad de rostro versionada +
`EXPANSION_BBOX` de cobertura) viven en `deteccion.py` como fuente unica
en codigo (sin env). El umbral de rostro vigente se plomea hasta el
runtime aislado (`inferir_par(..., umbral_rostro=...)` →
`pedido["umbral_rostro"]`) para que el hijo y la banda fail-closed del
padre usen el MISMO umbral; el umbral y la expansion de **placas quedan
intactos** (congelados).

### Decision de operador: rostro `0.404496` (HF-umbral-rostro-parciales)

El umbral efectivo de rostro es hoy `0.404496`, por **decision de operador
sin evidencia de calibracion** (hotfix `HF-umbral-rostro-parciales`): el
detector no reconocia caras parciales / ocluidas (media cara, perfil,
oclusion por mano u objeto) y no las difuminaba, asi que se reduce el
umbral 40% respecto del valor previo `0.67416` para recuperarlas. **No es
un valor calibrado con fotos** y ya NO re-expresa el default del hijo
(`UMBRAL_ROSTRO_DEFAULT=0.67416`, camera-rgb, que sigue siendo el fallback
oficial del runtime aislado): el plomeo manda su propio valor. La decision
aplica solo a imagenes nuevas; no se reprocesan reportes ya procesados. La
banda fail-closed (`PISO_RUIDO 0.30 <= score < 0.404496`) queda inerte
porque el hijo filtra con el mismo umbral y no emite por debajo de el. Se
conservan `PISO_RUIDO 0.30 / EXPANSION_BBOX 0.0` y el harness sigue
emitiendo `sin evidencia de calibración` cuando no hay fotos (exit != 0, sin
`informe.json` inventado; solo `informe.md` minimo con la causa).

### Protocolo de revision humana (mandante; conteo solo apoyo)

Checklist foto-por-foto: **¿toda cara identificable a ojo humano quedo
difuminada? (si/no + foto)**. El recall por conteo es apoyo, no criterio
de aprobacion. Prioridad privacidad: se acepta over-blur antes que un
falso negativo (cara identificable expuesta). El punto elegido se fija
en codigo con comentario `# CALIBRADO CA-neuralmask-recall-caras-parciales
<fecha-ISO> informe=<sha16> n=<fotos> recall_r=<valor>`.

## Ultima ejecucion

- Conjunto: sin evidencia de calibración (dataset `evaluacion/deteccion-pwa/`
  sin fotos reales aportadas; solo plantilla `anotaciones.ejemplo.json`).
- Denominador: no aplica (sin fotos).
- Recall rostros / placas: no aplica.
- Falsos negativos: no aplica.
- Latencia p50 / p95: no aplica.
- `UMBRALES_VERSION` efectivo: `gen2` (`rostro 0.404496` — decision de
  operador sin evidencia de calibracion, HF-umbral-rostro-parciales, no el
  default del hijo; `placa 0.50`); `PISO_RUIDO 0.30`; `EXPANSION_BBOX 0.0`.
- Veredicto: **sin evidencia de calibración** — causa: sin fotos / detector
  local no disponible. El umbral de rostro `0.404496` no es un valor
  calibrado: es una decision de operador (HF-umbral-rostro-parciales) trazada
  aqui, no una relajacion silenciosa.
