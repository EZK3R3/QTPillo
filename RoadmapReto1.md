# Documento técnico de planeación — Reto 1 "Foto-detección ciudadana potenciada con IA" (Quipux · Retos de Innovación 2026)

> Documento de trabajo para el equipo (2 personas · 28 días). Español de Colombia, tono técnico. Todas las tecnologías, precios y normas fueron verificados en septiembre de 2026; donde algo no se pudo confirmar al 100 % se indica explícitamente.

---

## 1. Resumen ejecutivo

**La recomendación central es construir un pipeline "ciudadano-sensor" de principio a fin sobre una PWA con captura en vivo (getUserMedia), backend FastAPI en Python, Postgres/Supabase y almacenamiento con Object Lock, cuyo diferenciador es un *score de autenticidad compuesto y explicable* más una *cadena de custodia criptográfica verificable públicamente*.** La clasificación de la infracción la hace un modelo visión-lenguaje (VLM) en la nube que devuelve JSON validado con el **código oficial del Manual de Infracciones (Resolución 3027 de 2010)** y la evidencia visual, con **validación humana obligatoria** en un backoffice. La integración con SSDD/Dei/Innti se entrega como **servidor MCP funcional (FastMCP) + OpenAPI 3.1** con contratos y mocks.

Cómo se ganan los tres criterios de evaluación:

- **Calidad del piloto (40 %)** → flujo real captura→score→clasificación→expediente→aprobación, con métricas medidas sobre un dataset propio.
- **Integración y viabilidad (30 %)** → un servidor MCP que Innti puede consumir de verdad (no solo "manifest documentado") + capa de integración con contratos.
- **Innovación (30 %)** → score anti-fraude multi-señal explicable, verificación geoespacial con OpenStreetMap/Mapillary, proof-of-capture en el dispositivo, verificación de integridad por QR público y consulta automática de la placa contra el RUNT (SOAT/RTM/pico y placa).

**Presupuesto objetivo: US$0–15** para todo el piloto (tiers gratuitos + unos pocos dólares de VLM).

Decisiones tecnológicas de mayor impacto (y correcciones al borrador del equipo):

1. **Reemplazar Ultralytics YOLOv8/YOLO11 (licencia AGPL-3.0) por modelos permisivos**: **EgoBlur (Apache-2.0)** para redacción de rostros/placas y **RF-DETR / D-FINE (Apache-2.0)** o **fast-alpr (MIT)** para placas. Esto elimina un riesgo de licencia serio para un producto empresarial de Quipux.
2. **No apoyar el anti-fraude en ELA ni pHash como núcleo**: usar un ensemble calibrado (embeddings SigLIP2/DINOv2 + recaptura FFT + coherencia geoespacial/temporal + C2PA/EXIF), con ELA/CAT-Net como señales secundarias.
3. **Usar los códigos oficiales de infracción, no solo el artículo**: corrección importante — *moto sin casco es **C.24 literal e)**, no D.02*; *pico y placa es **C.14***; *placa ausente/ilegible es **B.03** (categoría B, 8 SMLDV)*.
4. **Entregar un servidor MCP real** para maximizar el 30 % de integración.

---



## 2. Análisis del reto y mapeo lineamiento-por-lineamiento


| Lineamiento del PDF                                   | Solución técnica                                                                  | Cómo se demuestra                    | Esfuerzo |
| ----------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------ | -------- |
| TLS 1.2+ en captura/backoffice/APIs                   | HTTPS gestionado por proxy (Cloudflare/host) + HSTS                               | Certificado y cabeceras en vivo      | Bajo     |
| Control de acceso (ciudadano/validador/administrador) | Supabase Auth + RLS por rol; JWT                                                  | Login por cada rol en la demo        | Medio    |
| Debido proceso CNT                                    | Clasificación → código oficial + validación humana; la IA nunca sanciona          | Backoffice de aprobación/rechazo     | Medio    |
| Consentimiento                                        | Aviso legal (Ley 1581/2012) al iniciar el reporte, con registro de aceptación     | Pantalla de consentimiento + log     | Bajo     |
| Redacción de datos de terceros                        | Detección y blur de rostros y placas no-objetivo (EgoBlur, Apache-2.0)            | Antes/después en la demo             | Medio    |
| Retención / borrado automático                        | pg_cron con política de borrado al vencer el ciclo legal                          | Job programado + log de borrado      | Bajo     |
| Minimización                                          | Guardar solo campos necesarios; conservar solo la evidencia redactada de terceros | Modelo de datos                      | Bajo     |
| Inmutabilidad + huella                                | Original write-once + SHA-256                                                     | Endpoint `/verify`                   | Medio    |
| Cadena de custodia                                    | Log append-only con hash encadenado (quién/qué/cuándo)                            | Vista de auditoría                   | Medio    |
| Fecha y hora confiables                               | Timestamp del servidor + OpenTimestamps                                           | Prueba OTS verificable               | Medio    |
| Autenticidad (score anti-fraude)                      | Ensemble de señales con puntaje 0–100                                             | Score card por evidencia             | Alto     |
| Umbral                                                | Baja confianza → descarte o revisión humana                                       | Regla configurable                   | Bajo     |
| Coherencia ubicación/hora                             | GPS vs reverse-geocoding + sol (día/noche) + clima (Open-Meteo)                   | Panel de coherencia                  | Medio    |
| Clasificación + artículo CNT                          | VLM → JSON con código Res. 3027                                                   | Resultado con código y artículo      | Alto     |
| Explicabilidad                                        | Overlays de cajas (vehículo, placa, señal) + "cadena de evidencia"                | Imagen anotada                       | Medio    |
| Versión del modelo                                    | Registro de `model_id` y versión de prompt por resultado                          | Campo en expediente + Langfuse       | Bajo     |
| Baja fricción                                         | PWA en pocos pasos                                                                | Demo de captura                      | Medio    |
| Retroalimentación                                     | Estado del reporte + notificación                                                 | Pantalla "mis reportes"              | Bajo     |
| Tolerancia a fallos                                   | Cola durable + reintentos con backoff + service worker offline                    | Simular caída y reintento            | Medio    |
| Alta disponibilidad                                   | Write-first de la evidencia antes de procesar                                     | Diseño + demo write-first            | Medio    |
| Audit log (IA y persona)                              | Langfuse (trazas IA) + tabla de auditoría                                         | Traza de una decisión                | Medio    |
| Validación humana                                     | Aprobación humana obligatoria                                                     | Backoffice                           | Bajo     |
| Seguridad del modelo                                  | Imagen tratada como dato, guardrails, límites de salida, OWASP LLM Top 10         | Prueba de prompt injection en imagen | Medio    |


---



## 3. Evaluación crítica del borrador .md del equipo

**Aciertos (mantener):**

- Priorizar completitud end-to-end porque el piloto pesa 40 %. Razonamiento correcto.
- Redactar rostros/placas de terceros **antes** de enviar la imagen al VLM en la nube. Excelente por privacidad y por minimización.
- Un solo canal de captura (PWA) para acotar el alcance en 28 días.
- Cadena de custodia con SHA-256 + write-once + log append-only. Base sólida.
- Empezar por mal estacionamiento + pico y placa: verificables con una sola foto.

**Errores, cosas desactualizadas y riesgos (corregir):**

- **Licencia AGPL-3.0 de Ultralytics (YOLOv8/YOLO11/YOLO12)**: contamina un producto comercial. Sustituir por EgoBlur (Apache-2.0), RF-DETR/D-FINE (Apache-2.0) y fast-alpr (MIT).
- **ELA como detector principal**: es débil frente a imágenes generadas por difusión modernas; debe ser señal secundaria. El núcleo debe ser un detector con features CLIP/DINOv2/SigLIP2.
- **pHash no detecta re-encuadres ni re-compresión**: complementar con embeddings DINOv2/CLIP + pgvector para near-duplicates.
- **YOLOv8 ya no es estado del arte**: en 2026 el estándar abierto es **RF-DETR de Roboflow, lanzado el 20-mar-2025 bajo Apache 2.0; según blog.roboflow.com es "the first real-time model to break 60 mean average precision on the COCO benchmark" (RF-DETR-2XL: 60.1 AP₅₀:₉₅), con backbone DINOv2, aceptado en ICLR 2026.**
- **Códigos de infracción incompletos**: el borrador cita artículos pero no los códigos oficiales que usan SIMIT/RUNT. Corrección: **moto sin casco = código C.24 lit. e) de la Resolución 3027 de 2010 del Ministerio de Transporte (alcaldiabogota.gov.co, Norma i=40067): "C.24. Conducir motocicleta sin observar las siguientes normas: (…) e) Los conductores y los acompañantes cuando hubieren, deberán utilizar casco de seguridad"** — NO D.02; **pico y placa = C.14**; **placas ausentes/ilegibles/adulteradas = B.03 (categoría B, 8 SMLDV)**.
- **Falta proof-of-capture en cliente**: no explotar captura en vivo + hash/firma en el dispositivo desperdicia un gran diferenciador.
- **Falta servidor MCP real**: el 30 % de integración pide "conexión real o interfaz lista"; un MCP funcional supera al "manifest documentado".
- **Límites de Oracle Free desactualizados**: desde el 18-ago-2026 Oracle Always Free ARM bajó de 4 OCPU/24 GB a **2 OCPU/12 GB** (aplicado a cuentas Always Free; PAYG aparentemente conserva 4/24, sin confirmación pública de Oracle).
- **Precios de modelos**: **Claude Sonnet 5 quedó permanentemente en $2/$10 por MTok** — Anthropic canceló, el 10-ago-2026, la subida programada a $3/$15.

**Faltantes para cubrir el 100 % del PDF:** retención automática, consentimiento explícito, versión de modelo por resultado, seguridad del modelo (prompt injection en imagen), coherencia ubicación-hora, retroalimentación al ciudadano y tolerancia a fallos con cola durable. Todos están cubiertos en la arquitectura de la sección 5.

---



## 4. Investigación por componente



### 4.1 Anti-fraude / autenticidad (el diferenciador clave)

**(a) Detección de imagen generada por IA** — estado del arte 2025-2026 basado en backbones CLIP/DINOv2/SigLIP2:


| Modelo / repo (Hugging Face)              | Licencia     | ¿CPU?      | Notas                                                                                                                                                 |
| ----------------------------------------- | ------------ | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Bombek1/ai-image-detector-siglip-dinov2` | Ver ficha HF | Sí (lento) | Ensemble SigLIP2 + DINOv2, ~740 M params; reporta **0.9997 AUC en validación**; cubre SD 1.5–3.5, FLUX, DALL-E 3, Midjourney v5/v6, Imagen, Kandinsky |
| `boluobobo/ItsNotAI-ai-detector-v2`       | Apache-2.0   | Sí         | BEiT-Large dual-head; entrenado específicamente en FLUX y Midjourney; ~929 descargas/mes                                                              |
| `Ateeqq/ai-image-detector`                | Apache-2.0   | Sí         | Ligero                                                                                                                                                |
| `dima806/ai_vs_real_image_detection`      | Apache-2.0   | Sí         | ViT; la propia ficha advierte que fue entrenado con datos "de hace ~2 años" → débil contra generadores nuevos                                         |


**Advertencia crítica (sustentada por benchmarks):** los papers de 2025-2026 (RRDataset, GenImage, "Bridging the Gap Between Ideal and Real-world Evaluation" que evaluó 17 detectores y 10 VLMs) muestran caídas fuertes de precisión en condiciones reales y cross-generator. **No confiar en un solo detector: usarlo como una señal más del ensemble y calibrar el umbral sobre nuestro dataset propio.** APIs comerciales (Hive Moderation, Sightengine, Reality Defender, Illuminarty) existen y funcionan, pero se descartan por el objetivo de costo ~$0.

**(b) Manipulación / splicing (image forensics).** **TruFor** (CVPR 2023, fusión RGB + huella de ruido) y **CAT-Net** (`mjkwon2021/CAT-Net`, ~313 ★, actualizado jul-2025, pesos preentrenados disponibles) detectan copy-move/splicing; rinden mejor en GPU pero son viables en CPU para pocas imágenes. ELA vía Sherloq/PhotoHolmes como señal secundaria.

**(c) Recaptura de pantalla (moiré).** El repo `Trishgupta44/Real-Photo-Vs-Recapture-Photo` (actualizado jul-2026) usa **76 features FFT/moiré + gradient boosting, reporta 94.7 % en CV agrupada de 5-fold y ~0.5 s por imagen de 12 MP en CPU** — ideal porque no necesita GPU ni deep learning. Alternativa académica: SWIN Transformer para recaptured screen (arXiv 2407.17170); CMA/ChromaticityMap (CVPR 2024) para documentos.

**(d) Duplicados / reciclados.** `imagehash` (pHash/dHash) para duplicados exactos; **embeddings DINOv2/CLIP + pgvector** para near-duplicates y re-encuadres; SSCD (Meta) como alternativa.

**(e) Metadatos y procedencia.** **C2PA / Content Credentials** (spec 2.4, abril-2026; `c2pa-python`) para verificar firmas de cámara — el Pixel 10 firma por defecto vía Titan M2, y ProofMode del Guardian Project + WITNESS ya soporta C2PA para captura evidenciaria. Limitación conocida: los metadatos se pierden si la imagen se re-guarda con herramientas no-C2PA (por eso C2PA es una señal, no la única). EXIF con Pillow/exiftool. Reverse-geocoding con Nominatim/OSM. Coherencia hora-luz con `astral`/`pysolar`. Clima con **Open-Meteo** (archivo histórico desde 1940, sin API key, ~10.000 llamadas/día gratis; verificar licencia CC-BY / AGPLv3 del self-host para uso comercial). Verificación de escena con Mapillary y Overpass API (tags OSM `cycleway`, `busway`, `no_parking`).

**(f) Captura confiable en el cliente.** `getUserMedia` en la PWA (solo cámara en vivo, sin galería), Geolocation API, hash en el cliente con WebCrypto, timestamp del servidor y manifiesto C2PA. Referentes: ProofMode, Truepic, Numbers Protocol Capture.

**(g) Score compuesto explicable.** Weighted ensemble con calibración; salida como "score card" que muestra cada señal y su contribución; umbral configurable (p. ej. <40 descartar, 40–70 revisión humana, >70 aceptar). Métricas: precisión/recall/F1 por categoría de fraude.

### 4.2 Redacción/anonimización de rostros y placas


| Herramienta              | Licencia       | ¿CPU?                                     | Notas                                                                  |
| ------------------------ | -------------- | ----------------------------------------- | ---------------------------------------------------------------------- |
| **EgoBlur Gen2 (Meta)**  | **Apache-2.0** | Sí (~1.5 s/img 2 MP en CPU; 21 ms en GPU) | Rostros + placas; modelos ~400 MB / ~104 M params c/u; **recomendado** |
| RF-DETR (Roboflow)       | Apache-2.0     | Sí                                        | Detector general; fine-tune para placa/vehículo                        |
| D-FINE                   | Apache-2.0     | Sí                                        | Muy ligero (D-FINE-N: 3.8 M params, 42.7 AP)                           |
| Ultralytics YOLOv8/11/12 | **AGPL-3.0**   | Sí                                        | **Evitar por licencia**                                                |
| Deface                   | MIT            | Sí                                        | Solo rostros                                                           |


**Distinción vehículo infractor vs. terceros:** el ciudadano marca con un *tap* el vehículo objetivo en la PWA (su placa queda legible y se lee con OCR); todo lo demás (rostros y placas de terceros) se difumina automáticamente con EgoBlur. Plan B: el VLM indica cuál es el vehículo objetivo por posición/tamaño.

**OCR de placas colombianas** (autos `AAA123`, motos `AAA12A`): `fast-alpr` **(MIT, ~557 ★)** de ankandrew combina `open-image-models` (detección, ONNX) + `fast-plate-ocr` (MIT, ~588 ★, modelo `cct-xs-v2-global` con reconocimiento de región para 65+ países), corre en CPU vía ONNX Runtime. Alternativas: PaddleOCR, EasyOCR o el propio VLM.

### 4.3 Clasificación de infracción CNT con VLM y explicabilidad

**Modelos disponibles (septiembre 2026):**


| Modelo                | Precio in/out (por MTok)  | JSON/estructurado | Imagen                      | Rol sugerido                   |
| --------------------- | ------------------------- | ----------------- | --------------------------- | ------------------------------ |
| **Claude Haiku 4.5**  | **$1 / $5**               | Sí                | Sí                          | Motor por defecto (costo)      |
| **Claude Sonnet 5**   | **$2 / $10 (permanente)** | Sí                | Sí                          | Casos difíciles / desempate    |
| Gemini 3.6 Flash      | $1.50 / $7.50             | Sí                | Sí (bounding boxes nativas) | Grounding con coordenadas      |
| Gemini 3.5 Flash-Lite | $0.30 / $2.50             | Sí                | Sí                          | Alternativa barata             |
| GPT-5.6 Luna          | $0.20 / $1.20             | Sí                | Sí                          | Muy barato                     |
| Qwen3-VL (open)       | local / Ollama            | Sí                | Sí                          | Local en Mac M4, sin costo API |


Fuentes de precio: anuncio oficial de Anthropic para Haiku 4.5 ($1/$5); para Sonnet 5, **$2/$10 quedó permanente tras el 10-ago-2026** (cancelación de la subida a $3/$15); Gemini/GPT verificados en playground.roboflow.com y benchlm.ai (agosto-septiembre 2026). Ambos Claude soportan salida estructurada por JSON schema e imagen de entrada.

**Costo por imagen:** con Haiku 4.5, una imagen + prompt + JSON de salida cuesta fracciones de centavo; procesar todo el dataset de prueba cuesta pocos centavos.

**Explicabilidad:** pedir al VLM un JSON con evidencia visual (regiones/descripción) y usar un detector clásico (RF-DETR / OWLv2 / Grounding DINO) para cajas precisas; dibujar overlays sobre la imagen. Estructura "cadena de evidencia": *qué vio → qué código aplica → nivel de confianza*. Gemini y Qwen-VL entregan bounding boxes; Florence-2 / Moondream para grounding local; SAM 3 para segmentación si se requiere.

**Mapeo al Manual de Infracciones (Resolución 3027 de 2010)** — códigos oficiales verificados en el texto normativo (alcaldiabogota.gov.co, Norma i=40067; SUIN-Juriscol 30038669):


| Conducta evidenciable con una foto                                                                | Código oficial             | Categoría / SMLDV             | Cómo se verifica                                                   |
| ------------------------------------------------------------------------------------------------- | -------------------------- | ----------------------------- | ------------------------------------------------------------------ |
| Estacionar en sitio prohibido (andén, doble fila, ciclorruta, curva, carril de transporte masivo) | **C.02** (literales a–m)   | C / 15 SMLDV                  | VLM + detección de andén/señal + Overpass                          |
| Pico y placa / sitios restringidos / horas prohibidas / andenes / ciclorrutas                     | **C.14** (literales a–e)   | C / 15 SMLDV + inmovilización | Motor de reglas determinístico (placa + fecha/hora vs. calendario) |
| Moto sin casco                                                                                    | **C.24 lit. e)** (NO D.02) | C / 15 SMLDV + inmovilización | VLM detecta ausencia de casco                                      |
| Placas ausentes/ilegibles/adulteradas                                                             | **B.03**                   | B / 8 SMLDV + inmovilización  | OCR + VLM                                                          |
| Bloquear calzada/intersección                                                                     | **C.03**                   | C / 15 SMLDV                  | VLM                                                                |


**Valor monetario 2026:** **1 SMLDV = $58.363,50 COP (SMMLV 2026 de $1.750.905 ÷ 30), fijado por el Decreto 1469 de 2025 y ratificado transitoriamente por el Decreto 0159 del 19-feb-2026 tras su suspensión provisional.** Una multa categoría C (15 SMLDV) equivale a **≈$875.452 COP**; categoría D (30 SMLDV) ≈ $1.750.905 COP. **Nota práctica sobre foto-detección:** el comparendo impuesto por medios electrónicos puede tener un valor específico fijado por resolución anual — p. ej., la **Resolución 3488 de 2025 (vigencia 2026) fija el comparendo C24 por medios electrónicos en $633.200 (con descuentos de $316.600 y $474.900)**. El motor debe almacenar tanto el valor teórico en SMLDV como el valor de la resolución vigente.

**Motor de reglas pico y placa (determinístico, alto valor / bajo esfuerzo):** en Medellín, segundo semestre 2026 (rige desde el 3-ago-2026, Área Metropolitana del Valle de Aburrá): restricción lunes a viernes 5:00–20:00, carros por último dígito y motos por primer dígito; exentos eléctricos e híbridos. **Advertencia de datos:** las fuentes de prensa muestran rotaciones distintas entre el primer semestre (lun 1-7, mar 0-3, mié 4-6, jue 5-9, vie 2-8) y publicaciones del segundo semestre; el motor debe ser **configurable por ciudad y semestre** y alimentarse de la fuente oficial (decreto vigente), no de prensa. Regla: si el dígito de la placa coincide con el día y la hora está dentro de la franja en día hábil → C.14.

**RAG vs. mapeo determinístico:** dado el plazo, **preferir un mapeo determinístico código→artículo→SMLDV** (tabla en Postgres) sobre un vector store del texto del CNT; es más confiable, explicable y auditable. `instructor`/`pydantic` para validar el JSON del VLM. Evals con `promptfoo`/`DeepEval` para reportar precisión.

**Seguridad del modelo:** tratar la imagen como dato, nunca como instrucción; system prompt que ignora texto embebido en la foto; validación estricta del esquema de salida; probar adversarial/prompt-injection (texto malicioso pintado en la escena) y reportarlo (OWASP LLM Top 10; opcional Llama Guard visión).

### 4.4 Integridad de la evidencia y cadena de custodia

Recomendación priorizada por relación impacto/esfuerzo:

1. **SHA-256** del original al ingresar (write-first, antes de procesar).
2. **Object storage con Object Lock/WORM**: Supabase Storage con políticas, MinIO WORM, Cloudflare R2, Backblaze B2 Object Lock o S3 Object Lock.
3. **Hash-chain append-only en Postgres**: trigger que impide `UPDATE`/`DELETE`; cada registro incluye el hash del anterior → cadena de custodia (quién/qué/cuándo). Alternativa robusta: `immudb`.
4. **Sellado de tiempo confiable**: **OpenTimestamps** (gratis, ancla en Bitcoin, LGPL3, `python-opentimestamps`) y/o **RFC 3161** con freeTSA. *Nota de seguridad:* si se usa `rfc3161-client` de Trail of Bits, exigir **≥1.0.3** (CVE-2025-52556, verificación de firma insuficiente en versiones previas).
5. **Firma del expediente**: Ed25519 / minisign / age.
6. Opcional: manifiesto C2PA firmado del expediente.

**Marco legal colombiano (para la propuesta):** Ley 527/1999 (mensajes de datos y validez probatoria), Código General del Proceso arts. 243-247, estampado cronológico certificado (ONAC/Certicámara), ISO/IEC 27037 y NIST. Base específica de foto-detección: **Ley 769/2002, Art. 129 parágrafo 2°** — "Las ayudas tecnológicas como cámaras de vídeo y equipos electrónicos de lectura que permitan con precisión la identificación del vehículo o del conductor serán válidos como prueba de ocurrencia de una infracción de tránsito" — y Ley 1843/2017. Jurisprudencia: la **Sentencia C-038 de 2020 (MP Alejandro Linares Cantillo)** declaró inexequible el parágrafo 1° del art. 8 de la Ley 1843 de 2017 y precisó que esa inexequibilidad "no implica que este sistema de detección de infracciones sea inconstitucional y, por lo tanto, puede seguir en funcionamiento"; **reiterada por la Sentencia C-321 de 2022, que dejó "inalterada la prohibición de establecer una responsabilidad solidaria entre el propietario del vehículo y el conductor, por concepto de las contravenciones de tránsito detectadas por el sistema de ayudas tecnológicas".** De ahí la importancia de nuestro diseño: debido proceso + validación humana obligatoria + identificación precisa del vehículo.

**Demostración de integridad (diferenciador):** endpoint público `/verify/{expediente}` que recalcula el hash, reproduce la cadena y muestra la prueba OpenTimestamps; acceso mediante **QR por expediente** ("modo evaluador").

### 4.5 Arquitectura, stack y DevOps (2 personas, 28 días, ~$0)

- **Frontend / PWA**: React/Next.js o SvelteKit + `getUserMedia` + Geolocation + service worker (cola offline → tolerancia a fallos). UI: shadcn/ui.
- **Backoffice**: Refine o react-admin (panel de validación) o custom con shadcn.
- **Backend**: **FastAPI** (Python, natural para ML). Cola durable: **PGMQ/pg-boss (colas sobre Postgres)** para minimizar infraestructura; alternativa `arq`/Dramatiq. **ONNX Runtime** para inferencia en CPU ARM. Docker Compose.
- **DB / almacenamiento**: **Supabase** (Postgres + Auth + RLS + Storage; free tier 2026: **500 MB DB, 1 GB storage, 50 000 MAU, 5 GB egress, pgvector incluido**). *Riesgo:* los proyectos free se **pausan tras 7 días de inactividad** → programar un ping o usar **Neon**. pgvector para near-duplicates.
- **Auth/RBAC**: Supabase Auth con roles ciudadano/validador/administrador vía RLS.
- **Observabilidad**: **Langfuse** (trazas de LLM, versión de modelo y costo — encaja con "versión del modelo" y "audit log de IA"); OpenTelemetry; métricas de tiempo por etapa.
- **Hosting**: desarrollo local (Mac Mini M4 16 GB / Windows Ultra 7 32 GB) con Cloudflare Tunnel/Tailscale; entrega final en **Oracle Cloud Always Free ARM (ahora 2 OCPU/12 GB desde 18-ago-2026)** o **Hetzner (~€4/mes)** / Fly.io. GPU solo si el detector IA lo exige (Mac MPS).
- **Integración SSDD/Dei/Innti**: **servidor MCP con FastMCP** (spec MCP revisión 2026-07-28; SDK oficial `mcp` v2 —clase renombrada a `MCPServer`— o FastMCP standalone 3.0 GA de PrefectHQ). Herramientas expuestas: `consultar_expediente`, `listar_reportes`, `aprobar`/`rechazar`, `verificar_integridad`, `estadisticas`. Más OpenAPI 3.1 + webhooks + capa de integración con contratos y mocks. Esto convierte el 30 % de integración de "documentado" a "funcional".
- **Retención automática**: `pg_cron` para borrado al vencer el ciclo legal (Ley 1581/2012 habeas data, Decreto 1377/2013). Documentar la caducidad de la acción del comparendo.
- **Agentes de coding**: Claude Code / Cursor / Codex con spec-driven development, tests y CI en GitHub Actions para acelerar 28 días.

---



## 5. Arquitectura recomendada (flujo)

```
[PWA captura en vivo] --(TLS 1.2+)--> [FastAPI /ingest]
   |  EXIF/GPS + hash cliente (WebCrypto) + consentimiento (Ley 1581)
   v
[WRITE-FIRST: original -> Object Lock storage + SHA-256 + OpenTimestamps]
   v
[Cola durable PGMQ] --> [Worker de inferencia CPU/ONNX]
   1) EXIF/GPS + coherencia (Open-Meteo, sol/astral, Overpass OSM)
   2) pHash + DINOv2/pgvector (duplicados y near-duplicates)
   3) Recaptura de pantalla (FFT/moiré, gradient boosting)
   4) Detector IA-generada (SigLIP2/DINOv2)          -> señal
   5) Splicing (TruFor/CAT-Net)                       -> señal secundaria
   6) EgoBlur: blur de rostros/placas de terceros
   7) OCR placa objetivo (fast-alpr) -> consulta RUNT (SOAT/RTM/pico y placa)
   8) VLM (Claude Haiku 4.5) -> JSON {codigo Res.3027, articulo, confianza, evidencia}
   v
[SCORE compuesto explicable 0-100] -> umbral (descartar/revisar/aceptar)
   v
[Expediente + hash-chain append-only + audit log + Langfuse (model_id, prompt_version)]
   v
[Backoffice: validacion humana obligatoria -> aprobar/rechazar]
   v
[Servidor MCP + OpenAPI 3.1 para Innti]   [/verify publico con QR]
```

**Modelo de datos (tablas clave):** `reportes`, `evidencias` (hash, uri, ots_proof), `scores_antifraude` (señal, valor, peso), `clasificaciones` (codigo, articulo, smldv, model_id, prompt_version, confianza), `custodia` (append-only, hash_anterior, actor, accion, ts), `usuarios`/`roles`, `auditoria`.

---



## 6. Tipos de infracción a cubrir (alcance recomendado)

Empezar por **C.02 (mal estacionamiento)** y **C.14 (pico y placa)** por ser verificables con una sola foto y porque el motor determinístico de pico y placa es de bajo esfuerzo y alto impacto; añadir **C.24 lit. e) (moto sin casco)** y **B.03 (placa ilegible/ausente)** para demostrar amplitud. El motor de reglas pico y placa por ciudad (Medellín, Bogotá, Cali) con calendario 2026 real, alimentado por el decreto vigente, es un diferenciador claro.

---



## 7. Plan de innovación (30 %) — priorizado por impacto/esfuerzo

**Alto impacto / esfuerzo bajo-medio (hacer sí o sí):**

1. **Score anti-fraude multi-señal explicable** (score card con cada señal).
2. **Cadena de custodia verificable públicamente por QR** (`/verify` + OpenTimestamps).
3. **Servidor MCP para Innti** (integración IA-a-IA).
4. **Motor de reglas pico y placa por ciudad** con calendario 2026.
5. **Coherencia geoespacial** (Overpass/Mapillary: ciclorruta, `no_parking`, carril exclusivo) y **temporal** (sol día/noche + Open-Meteo).
6. **Consulta automática de placa vs. RUNT** (SOAT/RTM vencidos, pico y placa). El portal público del RUNT (`portalpublico.runt.gov.co`) permite consulta de SOAT por placa sin cédula, pero **usa CAPTCHA** → tratarlo como valor agregado *opcional* con fallback a mock, o usar una API de terceros como PlacApi (1 consulta gratis). Verificar términos legales antes de automatizar.
7. **Proof-of-capture en dispositivo** (captura en vivo + hash cliente + C2PA).
8. **Overlays visuales de explicabilidad.**

**Medio impacto (si sobra tiempo):** 9) panel de métricas en vivo; 10) heatmap de reportes (MapLibre/deck.gl — "ciudad como sensor"); 11) detección de reincidencia por placa; 12) notificaciones al ciudadano (web push/correo); 13) model card / IA responsable.

---



## 8. Fases de desarrollo — 28 días, 2 personas

- **Semana 1 (días 1-7):** modelo de datos; captura PWA (getUserMedia + geoloc + consentimiento); auth/RBAC (Supabase); write-first + SHA-256 + Object Lock. Probar empíricamente los detectores de IA-generada y de recaptura sobre un mini-dataset. *Persona A:* frontend/PWA + auth. *Persona B:* backend/ingesta/custodia.
- **Semana 2 (días 8-14):** pipeline anti-fraude (EXIF/GPS, coherencia Open-Meteo/sol/Overpass, pHash + DINOv2, recaptura FFT, detector IA, redacción EgoBlur), OCR de placa + consulta RUNT. Score compuesto v1.
- **Semana 3 (días 15-21):** clasificador VLM (Haiku 4.5) con JSON validado + mapeo Res. 3027; expediente + hash-chain + audit log + Langfuse; backoffice de validación; endpoint `/verify` + QR; motor de pico y placa.
- **Semana 4 (días 22-28):** servidor MCP + OpenAPI + mocks SSDD/Dei; integración end-to-end; dataset final y métricas; prueba de prompt injection; hardening TLS/retención; **video-pitch (3 min)** y **propuesta (10 páginas)**.

**Riesgos y mitigaciones:**

- Detector de IA-generada poco fiable en fotos reales → tratarlo como una señal más; calibrar umbral; nunca depender de él en solitario.
- Supabase free se pausa a los 7 días → ping programado o Neon.
- Capacidad ARM de Oracle Free agotada ("out of host capacity") → respaldo en Hetzner/Fly.io.
- Acceso RUNT bloqueado por CAPTCHA → dejarlo como valor agregado opcional con mock.
- Plazo ajustado → agentes de coding con specs y tests; recortar primero los ítems "medio impacto" de la sección 7.

---



## 9. Dataset de prueba y plan de métricas

**Dataset propio:** 5 categorías (auténticas de calle en Medellín; recaptura de pantalla; editadas/spliced; generadas por IA con varios generadores —FLUX, SDXL, Nano Banana, Midjourney—; recicladas/duplicadas), **~10-15 ejemplos por categoría** (más que los 3-5 del borrador, para que las métricas sean creíbles). Reutilizar datasets públicos de Roboflow Universe para pruebas de detección: *Helmet Violation Detection* (Radya AI, 901 imágenes, CC BY 4.0, modelos RF-DETR), *Bike Helmet Detection* (CC BY 4.0), *Traffic Violation* (con clases `illegal parking`, `no-helmet`, `red-light`), y datasets de placas — todos CC BY 4.0.

**Métricas a reportar:** precisión/recall/F1 de fraude por categoría; accuracy de clasificación del código CNT; exactitud de OCR de placa; latencia p50/p95 por etapa; verificación de integridad = 100 %. Herramientas: `scikit-learn`, `promptfoo`, MLflow ligero.

---



## 10. Estrategia de propuesta (10 páginas) y video-pitch (3 min)

**Propuesta:** 1 pág. de resumen + diagrama; tabla de mapeo lineamiento→solución (evidencia cobertura del 100 %); métricas reales; sección de innovación; sección de integración MCP; model card / IA responsable.

**Video-pitch:** mostrar el flujo real de principio a fin con **una evidencia real** (captura en vivo → score card explicable → clasificación con código oficial C.02/C.14 → aprobación humana → `/verify` por QR), destacando (1) el score anti-fraude explicable, (2) la cadena de custodia verificable y (3) el servidor MCP para Innti. Cerrar con la tabla de métricas.

---



## 11. Presupuesto verificado (septiembre 2026)


| Rubro               | Opción                                                              | Costo                |
| ------------------- | ------------------------------------------------------------------- | -------------------- |
| Hosting             | Oracle Always Free (2 OCPU/12 GB) / Hetzner (~€4/mes) / Fly.io free | ~$0                  |
| Base de datos       | Supabase free (500 MB) / Neon free                                  | $0                   |
| VLM                 | Claude Haiku 4.5 ($1/$5 MTok) — dataset completo                    | centavos a pocos US$ |
| Modelos open source | EgoBlur, RF-DETR/D-FINE, fast-alpr, detectores HF                   | $0                   |
| APIs                | Open-Meteo, Overpass, Nominatim, OpenTimestamps                     | $0                   |
| **Total estimado**  |                                                                     | **US$0–15**          |


---



## 12. Referencias (URLs verificadas, septiembre 2026)

**Anti-fraude / IA-generada:** `huggingface.co/Bombek1/ai-image-detector-siglip-dinov2`; `huggingface.co/boluobobo/ItsNotAI-ai-detector-v2`; `huggingface.co/Ateeqq/ai-image-detector`; `huggingface.co/dima806/ai_vs_real_image_detection`. **Forense:** `github.com/mjkwon2021/CAT-Net`; TruFor (openaccess.thecvf.com, CVPR 2023); `github.com/Trishgupta44/Real-Photo-Vs-Recapture-Photo`. **Redacción:** `github.com/facebookresearch/EgoBlur`, `projectaria.com/tools/egoblur`; `github.com/roboflow/rf-detr`; D-FINE (arXiv 2410.13842). **OCR placas:** `github.com/ankandrew/fast-alpr`, `github.com/ankandrew/fast-plate-ocr`. **Provenance:** `spec.c2pa.org` (v2.4); `proofmode.org/c2pa`; `en.wikipedia.org/wiki/OpenTimestamps`; CVE-2025-52556 (`osv.dev`). **VLM/precios:** `anthropic.com/news/claude-haiku-4-5`; `benchlm.ai/anthropic/api-pricing`; `playground.roboflow.com/models`. **MCP:** `github.com/modelcontextprotocol/python-sdk`; `pypi.org/project/fastmcp`. **Infra:** `docs.oracle.com/iaas/Content/FreeTier`; Supabase free tier 2026 (uibakery.io, metacto.com). **Datos abiertos:** Open-Meteo (`open-meteo.com`); RUNT (`portalpublico.runt.gov.co`); PlacApi (`placapi.com`). **Normativa Colombia:** Resolución 3027 de 2010 (`alcaldiabogota.gov.co` Norma i=40067; SUIN-Juriscol 30038669); Ley 769/2002 Art. 129 §2° (`consejodeestado.gov.co`, concepto fotomultas; `mintransporte.gov.co`); Sentencia C-038 de 2020 y C-321 de 2022 (`corteconstitucional.gov.co`); Ley 1843/2017; Ley 527/1999; Ley 1581/2012; SMLDV 2026 Decreto 1469 de 2025 / Decreto 0159 de 2026; pico y placa Medellín 2026 (Área Metropolitana del Valle de Aburrá).

*Nota de verificación:* los precios de modelos y los límites de tiers gratuitos cambian rápido; confirmar en la página oficial del proveedor antes de la entrega del 29-sep-2026. El calendario de pico y placa y el valor exacto del comparendo por medios electrónicos deben tomarse del decreto/resolución municipal vigente, no de prensa.