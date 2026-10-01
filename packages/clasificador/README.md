# packages/clasificador — NeuroCNT

**Estado:** núcleo de dominio implementado y probado con proveedores falsos. Paquete Python puro `qtpillo_clasificador`, gestor `uv`. Dueño: `QTPILLO-PIPELINE-EXPERT`.

La especificación vigente es [NeuroCNT](../../docs/arquitectura/neurocnt.md). Este paquete transforma evidencia redactada en hechos visuales tipados y propone candidatas CNT sustentadas en hechos y fragmentos normativos verificables. La decisión corresponde a una persona.

## Fronteras

El núcleo representa, construye y valida los diez contratos `neurocnt_*.v1` a partir de los JSON Schema publicados en `packages/contracts/schemas` (nunca copiados ni editados). No hay SQL, conexiones, descarga de imágenes, red ni clientes concretos de proveedores: el worker inyecta los tres puertos. La imagen y los fragmentos son datos no confiables, nunca instrucciones. La frontera se verifica con AST en `tests/test_fronteras_clasificador.py`.

| Fase | Entrada | Salida |
|---|---|---|
| Extracción visual | Manifiesto de imágenes redactadas y catálogo versionado de hechos | Hechos observados o indeterminados, con evidencia y cajas válidas; sin códigos legales |
| Preparación normativa | Hechos, contexto mínimo y fuentes habilitadas | Solicitudes de consulta estructuradas |
| Evaluación normativa | Hechos y fragmentos exactos congelados, catálogo CNT y contexto mínimo | Cero o más candidatas, cada una con hechos y soportes explícitos |

Los formatos anteriores `vlm_salida.v1` y `motor_reglas.v1` se conservan para compatibilidad histórica. La implementación nueva usa `fuente = neurocnt`.

## Módulos

| módulo | contenido |
|---|---|
| `contratos.py` | `ruta_esquemas`/`cargar_esquema`/`validador`/`validar_contrato` (Draft 2020-12 con `referencing.Registry`, sin red); `ErrorNucleo` y subclases seguras (`ContratoInvalido`, `HechosInvalidos`, `ConsultaInvalida`, `EvaluacionInvalida`, `CapacidadesInvalidas`); `construir_trabajo`, `construir_completado`, `construir_error` y `diagnostico_seguro`; `particionar_capacidades`/`componer_caso` con las reglas `capacidades.v1` |
| `percepcion.py` | `componer_solicitud_visual` y `extraer_hechos`: invoca `ProveedorPercepcion`, valida catálogo/versión/tipo/cardinalidad/evidencias/cajas y no normaliza respuestas inválidas |
| `consultas.py` | `FuenteAutorizada`; `componer_solicitud_consulta`; `validar_resultado_consulta` (autorización de `consulta_id`, fuente vigente, jurisdicción, alcance de URL, órdenes únicos, huella SHA-256 y estado↔fragmentos) y `consultar_normativa` |
| `evaluacion.py` | `componer_solicitud_evaluacion` (todos los hechos y fragmentos ordenados, catálogo habilitado completo; generación v1, v2 o v3 según quien conoce el prompt, con los apartados opcionales `relato_ciudadano` y, solo en v3, `casos_referencia`), `componer_casos_referencia` (valida `casos_parecidos.v1`, descarta y cuenta resultados con instrucciones, recorta a `max_casos` y suma lo recortado a `otros`), `validar_configuracion_casos_referencia` (`neurocnt_casos_referencia.v1`) y `evaluar_normativo` |
| `instrucciones.py` | Lista única de patrones de instrucciones embebidas (`PATRONES_INSTRUCCION`, `contiene_instruccion`, `valor_con_instruccion`) para fragmentos, relato, casos de referencia y el texto que el VLM dice ver |
| `validacion.py` | Validación semántica de hechos/soportes, `insumos_por_capacidad`, `resueltas_todas`, `insuficiencia_relevante`, `errores_candidatas`, `errores_coherencia_estado` y `depurar_candidatas` (rechaza la candidata que funda su explicación en el relato o en los casos de referencia) |
| `puertos.py` | `Protocol`s de los tres proveedores inyectados: `ProveedorPercepcion`, `ProveedorConsultaNormativa`, `ProveedorEvaluacion` |

## Reglas de implementación

- Sin SQL, conexiones, descarga de imágenes ni clientes concretos de proveedores. El worker inyecta los adaptadores y persiste las fases.
- La imagen y los fragmentos son datos no confiables, nunca instrucciones. El VLM describe hechos; la evaluación normativa no inventa fuentes ni códigos.
- No enviar originales, placas completas, coordenadas precisas, datos personales ni URLs firmadas dentro de snapshots o trazas.
- No hardcodear modelos, umbrales, reglas territoriales ni presupuestos. Fijar versiones de pipeline, modelo, prompt, esquema y catálogo en cada corrida.
- Las capacidades ausentes y los resultados vacíos tienen estados explícitos. Un error técnico no significa ausencia de infracción.
- Probar con proveedores falsos: soportes ajenos, hechos indeterminados, restricciones territoriales, fuentes vencidas, respuestas vacías e inyección de instrucciones.

Los adaptadores de red, la posesión de la cola y los checkpoints pertenecen a `services/worker`.

## Pruebas

```bash
python -m uv run --frozen python -m pytest packages/clasificador -q
python -m uv run --frozen python -m pytest packages/clasificador -q -k percepcion
python -m uv run --frozen python scripts/verify.py
```

Sin red ni base: dobles de los tres proveedores en `tests/dobles_clasificador.py`. La suite entra al gate del monorepo (`scripts/verify.py`).
