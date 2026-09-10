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

## Ultima ejecucion

- Conjunto: pendiente.
- Denominador: pendiente (n fotos, n rostros, n placas).
- Recall rostros / placas: pendiente.
- Falsos negativos: pendiente.
- Latencia p50 / p95: pendiente.
- Veredicto: pendiente.
