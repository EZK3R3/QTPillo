# datasets — manifiestos y ground truth (los binarios NO van a git)

Dataset propio del piloto (roadmap §9): 5 categorías × 10-15 imágenes — auténticas de calle (Medellín), recaptura
de pantalla, editadas/spliced, generadas por IA (FLUX, SDXL, Nano Banana, Midjourney) y recicladas/duplicadas — más
muestras **adversariales** (texto malicioso pintado en la escena) para la prueba de prompt injection.

```
datasets/
  manifiestos/    <nombre>.csv|json: id, archivo, sha256, categoria_fraude, fuente, licencia, ciudad, fecha_captura, notas
  ground-truth/   <nombre>.csv: id, codigo_esperado (C.02|C.03|C.14|C.24|B.03|NINGUNA), literal, es_fraude, placa_esperada, observaciones
```

- Los binarios (`*.jpg`, `*.png`, `*.heic`, `*.mp4`, …) están ignorados por `.gitignore`; se guardan en un bucket privado de
  Supabase Storage (cuenta contra el mismo 1 GB: ~75 imágenes ≈ 150 MB) o en una carpeta local compartida por fuera de git.
- El `sha256` del manifiesto es la llave para cargar `dataset_muestras` (con `etiqueta_fraude`, `etiqueta_plagio`, `origen_captura`,
  `anotador_id`, `dataset_version` y `split`) y calcular métricas en SQL (`v_metricas_*`): precisión/recall/F1 por categoría de fraude,
  accuracy del código CNT, exactitud OCR, latencias p50/p95, integridad de la cadena. Solo cuentan corridas con `origen_dato = 'real'`
  (`v_cobertura_metricas` dice cuántas hay).
- El dataset inicial (45-75 imágenes) es el MVP operativo; la calibración estadística (`calibraciones` + `calibracion_senales` con
  `dataset_hash`, `semilla` y `dataset_version`) es evolución y produce una nueva versión de `umbrales_senales` y un perfil de ejecución nuevo.
- Datasets públicos reutilizables (CC BY 4.0, Roboflow Universe): Helmet Violation Detection, Bike Helmet Detection,
  Traffic Violation, datasets de placas. Registrar licencia y atribución en el manifiesto.

## Recaptura shadow v7

Las muestras de recaptura pueden declarar `etiquetas_recaptura` con metadatos
acotados (`dispositivo_captura`, `tipo_pantalla`, `resolucion`, `iluminacion`,
`artefactos` y `variante`). El benchmark de `recaptura-qtpillo-fft-v1` usa solo
la partición `test`, conserva los agregados en `evaluacion_corrida.v1` y es
`no_oficial` salvo que dataset, hash, licencia, revisión y cobertura real estén
completos. CA7 no calibra ni activa la señal; eso pertenece a CA10.

## IA generada shadow v8

Las muestras de `ia_generada` pueden declarar `variantes` (lista cerrada:
`recompresion`, `redimensionado`, `edicion_convencional`, `recaptura`). El
benchmark gobernado evalúa `innti-dev` y `deepseek-v4-flash-vision-exp` sobre la
partición `test`, mide por `clasificacion` (sin umbral local), segmenta solo las
variantes presentes y es `no_oficial` mientras falten dataset activo, hash,
smoke, autorización vigente o transferencias cerradas. No publica métricas
oficiales con fixtures, no elige ganador y no activa la señal.
