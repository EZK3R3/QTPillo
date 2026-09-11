# packages/clasificador — NeuroCNT

**Estado:** contratos definidos; implementación pendiente. Paquete Python puro `qtpillo_clasificador`, gestor `uv`. Dueño: `QTPILLO-PIPELINE-EXPERT`.

La especificación vigente es [NeuroCNT](../../docs/arquitectura/neurocnt.md). Este paquete transforma evidencia redactada en hechos visuales tipados y propone candidatas CNT sustentadas en hechos y fragmentos normativos verificables. La decisión corresponde a una persona.

## Fronteras

El esqueleto `src/qtpillo_clasificador/` reserva contratos, percepción, preparación de consultas, evaluación, validación y puertos. Los módulos contienen solo docstrings; `tests/` documenta la aceptación futura. Véase el [mapa de componentes](../../docs/arquitectura/estructura-componentes.md).

| Fase | Entrada | Salida |
|---|---|---|
| Extracción visual | Manifiesto de imágenes redactadas y catálogo versionado de hechos | Hechos observados o indeterminados, con evidencia y cajas válidas; sin códigos legales |
| Preparación normativa | Hechos, contexto mínimo y fuentes habilitadas | Solicitudes de consulta estructuradas |
| Evaluación normativa | Hechos y fragmentos exactos congelados, catálogo CNT y contexto mínimo | Cero o más candidatas, cada una con hechos y soportes explícitos |

Los contratos `neurocnt_*.v1.json` viven en `packages/contracts/schemas`. Los formatos anteriores `vlm_salida.v1` y `motor_reglas.v1` se conservan para compatibilidad histórica. La implementación nueva usa `fuente = neurocnt`.

## Reglas de implementación

- Sin SQL, conexiones, descarga de imágenes ni clientes concretos de proveedores. El worker inyecta los adaptadores y persiste las fases.
- La imagen y los fragmentos son datos no confiables, nunca instrucciones. El VLM describe hechos; la evaluación normativa no inventa fuentes ni códigos.
- No enviar originales, placas completas, coordenadas precisas, datos personales ni URLs firmadas dentro de snapshots o trazas.
- No hardcodear modelos, umbrales, reglas territoriales ni presupuestos. Fijar versiones de pipeline, modelo, prompt, esquema y catálogo en cada corrida.
- Las capacidades ausentes y los resultados vacíos tienen estados explícitos. Un error técnico no significa ausencia de infracción.
- Probar con proveedores falsos: soportes ajenos, hechos indeterminados, restricciones territoriales, fuentes vencidas, respuestas vacías e inyección de instrucciones.

Implementar por separado contratos/tipos, extracción de hechos, preparación de consultas, evaluación y validadores semánticos. Los adaptadores de red, la posesión de la cola y los checkpoints pertenecen a `services/worker`.
