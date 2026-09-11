# packages/contracts — contratos compartidos (JSON Schema + OpenAPI 3.1 + tipos generados)

## Qué es y qué no es

`packages/contracts` **no es el modelo de datos**: las tablas, columnas, triggers y políticas viven en `supabase/migrations/`
y se explican en `docs/arquitectura/modelo-datos.md`. Este paquete define la **forma** de los datos que cruzan una frontera
entre módulos: la PWA envía un reporte a la API, la API guarda un JSONB en la base, el módulo anti-fraude (PixelGuard,
`packages/pixelguard`) devuelve su resultado al worker, el worker lo persiste, y el servidor MCP se lo entrega a Innti.
Cada payload que cruza una de esas fronteras tiene **un solo archivo** JSON Schema aquí; de ese archivo se generan los tipos
TypeScript (PWA/backoffice) y los modelos Pydantic (API, worker, MCP), y Postgres lo usa tal cual en un `CHECK` con
`pg_jsonschema` para rechazar el JSONB que no cumpla. Por eso cambiar un esquema cambia a la vez la base y el código:
no hay dos definiciones que puedan desalinearse, y un dato personal que el esquema no admite no puede colarse por ningún lado.

**Estado**: `schemas/` tiene los **28 esquemas JSON** (draft 2020-12). `openapi/`, `examples/` y `generated/` contienen
README de reserva; sus artefactos se incorporarán con API/worker/MCP. El [mapa de componentes](../../docs/arquitectura/estructura-componentes.md) distingue lo existente de lo pendiente.

```
packages/contracts/
  schemas/        28 archivos JSON Schema (18 base + 10 NeuroCNT). Fuente de verdad de los payloads compartidos.
  openapi/        qtpillo-api.yaml (exportado por FastAPI y comparado en CI); qtpillo-integracion.yaml (espejo REST del MCP)
  examples/       ejemplos válidos e inválidos por esquema (se validan en CI; sirven de mocks para SSDD/Dei)
  generated/      database.types.ts (pnpm db:types), ts/ (json-schema-to-typescript), py/ (datamodel-code-generator → Pydantic v2)
  CHANGELOG.md    previsto al iniciar publicación de contratos con versión semántica
```

## Esquemas

| Esquema | Qué valida | Dónde se aplica |
|---|---|---|
| `pipeline.v1` | Orden de las 16 etapas, umbrales de duplicado, compuertas condicionales y piso de señales (`minimo_senales`, `familias_obligatorias`) | `public.configuraciones.valor` (clave `pipeline`); referenciado por `antifraude.perfiles_ejecucion.configuracion_pipeline_id` |
| `pesos_senales.v2` | Ponderación de dos niveles (familia → señal) del ensemble; los pesos de cada nivel suman 1,00 | `public.configuraciones.valor` (clave `pesos_senales`); `perfiles_ejecucion.configuracion_pesos_id` |
| `umbrales_senales.v1` | Función de normalización, parámetros, umbral operativo y regla de veto de cada señal | `public.configuraciones.valor` (clave `umbrales_senales`); `perfiles_ejecucion.configuracion_umbrales_id` |
| `umbrales_score.v1` | Las dos fronteras de banda (`umbral_bajo`, `umbral_alto`) que separan descartar / revisar / aceptar | `public.configuraciones.valor` (clave `umbrales_score`); `perfiles_ejecucion.configuracion_bandas_id` |
| `agregacion_multiimagen.v1` | Regla que convierte los scores por evidencia en el score del reporte: método `minimo_con_consenso`, `divergencia_max_puntos`, `confianza_minima_veto` | `antifraude.perfiles_ejecucion.regla_agregacion`; la lee `scores_coherente()` para exigir `revision_sugerida` |
| `limites_captura.v1` | Tamaño, lado máximo, número de fotos y MIME que la PWA acepta antes de subir | `public.configuraciones.valor` (clave `limites_captura`); la PWA lo lee vía `limites_captura()` (única puerta pública a `configuraciones`) |
| `senal_condicion.v1` | Compuerta de activación de una señal condicional (cláusulas `cualquiera` / `todas`) | `antifraude.senales_catalogo.condicion` y cada entrada de `pipeline.compuertas` |
| `senal_detalle.v1` | Contexto reproducible de una medición (hamming, similitud, elevación solar, confianza, `origen_dato`, `no_evaluable`…); lista blanca sin datos personales, máximo 4 KB | `antifraude.senales_antifraude.detalle`; dentro de `resultado_antifraude.v1` (`evidencias[].senales[].detalle`) |
| `score_card.v3` | Snapshot congelado y explicable del score de un reporte: perfil, `calibrado`, un bloque por evidencia (señales con `estado_evaluacion` y `confianza`, vetos, omitidas), `agregacion` y vetos del reporte con `evidencia_id` | `antifraude.scores.score_card`; lo consumen API, backoffice y MCP sin rehacer el join |
| `resultado_antifraude.v1` | **Salida del módulo anti-fraude**: evidencias con sus señales y score, agregación, score del reporte, etapas con métricas, embeddings (768) y artefactos derivados (redactada, miniatura, mapa forense) | Frontera PixelGuard → worker. No lo valida Postgres: lo validan el módulo al emitirlo y el worker (Pydantic) al recibirlo, y de él salen las filas de `senales_antifraude`, `scores_evidencia`, `scores`, `analisis_etapas`, `evidencia_embeddings` y `evidencias` derivadas |
| `calibracion_curva.v1` | Curvas ROC y PR resumidas (máximo 50 puntos cada una) | `antifraude.calibracion_senales.curva` |
| `modelo_parametros.v1` | Hiperparámetros de invocación y ficha de recursos de un modelo | `public.modelos_ia.parametros` |
| `detecciones.v1` | Cajas y clases del detector de objetos, `bbox` normalizada 0..1; los overlays se dibujan en el cliente | `public.evidencias.detecciones` |
| `exif_saneado.v1` | Lista blanca de 8 etiquetas EXIF; el resto se descarta al analizar (el original no se toca) | `public.evidencias.exif_saneado` |
| `vlm_salida.v1` | Salida cruda del modelo visión-lenguaje; el código y el literal se cotejan además contra `infracciones` e `infraccion_literales` | `public.clasificaciones.respuesta_cruda` |
| `motor_reglas.v1` | Resultado del motor determinístico de pico y placa, con `regla_verificada` obligatoria | `public.clasificaciones.detalle` (fuente `motor_reglas`) |
| `runt_snapshot.v1` | Lista blanca del estado del vehículo; la clave `propietario` es imposible de escribir | `public.vehiculos_reporte.runt_snapshot` |
| `custodia_payload.v1` | Las tres reglas del payload de custodia (sin claves de datos personales, sin decimales, textos ≤ 200); documento legible: la validación real la hace `custodia_payload_valido()` | `public.custodia_eventos.payload` |

## Reglas

- **Contract-first**: el esquema cambia antes que el código. Un payload nuevo sin esquema aquí es un *blocker*, no un tipo ad hoc.
- **Breaking = versión nueva** (`<nombre>.v<N+1>.json`); el nombre del archivo, `title` y `$id` van siempre a la par.
- Los payloads operativos declaran sus campos, rangos y enums. `modelo_parametros.v1` permite parámetros adicionales como contrato de metadatos de modelos; no debe usarse para datos de usuarios. La lista de propiedades no constituye por sí sola una garantía semántica contra datos personales en textos libres.
- **Sin datos personales**: ningún esquema admite placa, correo, nombre, documento ni IP. Lo que la base no puede validar
  (sumas exactas, existencia de claves en el catálogo, aritmética del score) lo hacen los triggers, no el JSON.
- Los `CHECK` inline en SQL son copia literal del JSON de este paquete; `$ref` entre archivos (`pipeline.v1` → `senal_condicion.v1`,
  `resultado_antifraude.v1` → `senal_detalle.v1`) se resuelven inlinando el esquema referido cuando se copia al SQL.
- API y MCP importan los mismos modelos Pydantic generados; la PWA y el backoffice los mismos tipos TS.
- Cuando este paquete tenga `pyproject.toml`, añadirlo a `[tool.uv.workspace] members` en la raíz.

## Verificación reproducible

```bash
python -m uv run python packages/contracts/check_contracts.py --check
python -m uv run pytest packages/contracts/test_contracts.py packages/contracts/test_neurocnt_contracts.py -q
```

El mapeo explícito en `check_contracts.py` genera 21 CHECK completos (columnas y fragmentos) del lote 26 y su prueba pgTAP. `--check` falla ante divergencias. `--write` solo sirve al preparar ese lote antes de aplicarlo; después, un cambio de contrato exige una migración correctiva nueva y conservar la versión aplicada. `--export-query` y `--validate-export` verifican los JSON persistidos por las pruebas del arnés. El payload de custodia mantiene su validador SQL específico y `resultado_antifraude.v1` se valida en la frontera del motor.

NeuroCNT añade diez schemas versionados y siete vinculaciones SQL generadas por `neurocnt_contracts.py`. La migración 26 conserva los contratos históricos; la 29 instala los nuevos. Entradas y salidas purgadas admiten SQL NULL únicamente bajo el protocolo privilegiado de retención. Ver [especificación NeuroCNT](../../docs/arquitectura/neurocnt.md).
