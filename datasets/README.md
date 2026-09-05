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
- El `sha256` del manifiesto es la llave para cargar `dataset_muestras` y calcular métricas en SQL (`v_metricas_*`):
  precisión/recall/F1 por categoría de fraude, accuracy del código CNT, exactitud OCR.
- Datasets públicos reutilizables (CC BY 4.0, Roboflow Universe): Helmet Violation Detection, Bike Helmet Detection,
  Traffic Violation, datasets de placas. Registrar licencia y atribución en el manifiesto.
