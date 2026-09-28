# datasets — manifiestos y ground truth (los binarios NO van a git)

Dataset propio del piloto (roadmap §9): 5 categorías × 10-15 imágenes — auténticas de calle (Medellín), recaptura
de pantalla, editadas/spliced, generadas por IA (FLUX, SDXL, Nano Banana, Midjourney) y recicladas/duplicadas — más
muestras **adversariales** (texto malicioso pintado en la escena) para la prueba de prompt injection.

```
datasets/
  manifiestos/    <nombre>.csv|json: id, nombre_archivo, categoria, etiqueta_fraude, etiqueta_plagio,
                  licencia, fuente, origen_captura, dataset_version, split, sha256, variantes, notas,
                  etiquetas_recaptura (CA7), etiquetas_splicing (CA9)
  ground-truth/   <nombre>.csv: id, codigo_esperado (C.02|C.03|C.14|C.24|B.03|NINGUNA), literal, es_fraude, placa_esperada, observaciones
```

Los manifiestos usan los nombres canónicos del contrato `DeclaracionMuestra`
(`nombre_archivo`, `categoria`, `etiqueta_fraude`); los alias heredados
`archivo` y `categoria_fraude` siguen aceptándose al leer. Las etiquetas
anidadas (`etiquetas_recaptura`, `etiquetas_splicing`) solo se expresan en el
manifiesto JSON.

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
benchmark gobernado evalúa los candidatos vigentes (modelo `activo=true` más
autorización de proveedor activa; hoy solo `innti-dev`) sobre la
partición `test`, mide por `clasificacion` (sin umbral local), segmenta solo las
variantes presentes y es `no_oficial` mientras falten dataset activo, hash,
smoke, autorización vigente o transferencias cerradas. No publica métricas
oficiales con fixtures, no elige ganador y no activa la señal.

## Splicing/copy-move shadow v9

Las muestras `editada` pueden declarar `etiquetas_splicing` con la verdad de
referencia reproducible: `tipo` (`splicing|copy_move`), `metodo`
(`splicing-controlado.v1`), `semilla`, `zona` como rectángulo normalizado
(`x`,`y`,`ancho`,`alto` en 0..1), `variante` cerrada
(`sin_variante`, `recompresion_jpeg_q85`, `redimensionado_075`,
`recorte_centrado_090`), `origen_dato` (`real|simulado`) y los SHA-256 del
objetivo y la fuente. Una muestra `autentica` no lleva zona; una `editada` con
splicing la describe completa.

**Manipulaciones reales del operador.** Las muestras manipuladas existentes se
anotan con `origen_dato: real`, `metodo: splicing-controlado.v1`, `semilla: 0`
(convención «manipulación manual real, sin generador») y la `zona` normalizada
(medida en píxeles y dividida por ancho/alto). `tipo` es `splicing` si se pegó
una región de **otra** foto y `copy_move` si se clonó una región de la **misma**
foto. El procedimiento es: anotar el manifiesto (`etiquetas_splicing` en cada
`editada`), re-ejecutar la carga documentada (`carga_dataset_cli`) y verificar
la fila; la reincorporación es idempotente y **nunca des-anota** (un
`on conflict` conserva la anotación vigente si la nueva viene vacía).

**Nota operativa PNG/JPEG.** CAT-Net es JPEG-only por contrato: una `editada`
almacenada como PNG queda `no_evaluable` con causa estable
`formato_no_soportado_catnet`, visible en los conteos y la cobertura, y **no**
bloquea la oficialidad. El benchmark no convierte formatos; re-exportar a JPEG
es decisión del operador.

**Edición en el sitio (`edicion_sitio`).** Una modificación sobre la **misma**
zona (por ejemplo, una placa repintada) sin pegar nada de otra imagen se anota
como categoría propia: `tipo: edicion_sitio`, `metodo:
edicion-sitio-manual.v1`, `semilla: 0` (manual, sin generador),
`variante: sin_variante`, `origen_dato: real` y la `zona` como rectángulo
normalizado (fracciones 0..1 de ancho y alto; medir en píxeles con
`sips -g pixelWidth -g pixelHeight` y dividir por las dimensiones). No se
re-etiqueta ni se mezcla con `splicing`/`copy_move`. La reincorporación es
idempotente y **nunca convierte** una etiqueta existente: una muestra `splicing`
o `copy_move` ya anotada conserva su tipo. El CHECK de `etiquetas_splicing`
rechaza una `edicion_sitio` con método controlado, variante, semilla distinta de
0 u origen simulado.

**Oficialidad por productor.** El benchmark de `splicing-catnet` usa el corte
técnico fijo `0.5` (nunca umbral productivo) y reporta localización (cobertura e
IoU). Que un candidato remoto quede excluido por **gobernanza** (licencia o
términos no verificables, autorización ausente) queda visible en
`candidatos_excluidos` y **no** bloquea la oficialidad del principal; la
exclusión **operativa** (`adaptador_no_disponible`) sí la bloquea. La falta de
anotación completa se declara `catalogo_no_completo` (anotación pendiente, no
fallo del productor) y una muestra sin mediciones deja la corrida incompleta
(`resultado_obligatorio_ausente`); un `no_evaluable` por muestra no la vuelve
incompleta. La ejecución productiva es `benchmark_splicing_cli run` (corpus
autorizado → CAT-Net → reporte → `evaluacion_corrida`). CA9 no calibra, no
activa peso ni veto; eso pertenece a CA10.

