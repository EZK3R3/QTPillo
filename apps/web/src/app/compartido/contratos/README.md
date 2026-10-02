# `compartido/contratos` — validación de JSON Schema en el navegador

`validador-esquema.ts` valida en el cliente, con [`@cfworker/json-schema`](https://github.com/cfworker/cfworker) 4.1.1
(MIT, draft 2020-12, sin `eval` ni `new Function`; DA-29), los mismos archivos de `packages/contracts/schemas/`
(DA-26). Sirve para avisar antes de una RPC que la base rechazaría y para comprobar una respuesta de la API contra
su contrato completo; la base y la API siguen siendo quienes deciden.

| símbolo | contrato |
|---|---|
| `NombreEsquema` | treinta y cuatro esquemas: configuración y métricas (`evaluacion_corrida.v1`, `pipeline.v1`, `pesos_senales.v2`, `umbrales_senales.v1`, `umbrales_score.v1`, `limites_captura.v1`, `limites_ingesta.v1`, `mapa_calor.v1`, `metas_reto.v1`, `dataset_limites.v1`, `integracion_demo.v1`), respuestas de la API de custodia (`url_evidencia.v1`, `decision_registrada.v1`), contratos de integración (`expediente_integracion.v1`, `listado_reportes.v1`, `decision_integracion.v1`, `verificacion_expediente.v1`, `estadisticas_integracion.v1`) y salidas de las RPC de métricas, cifras públicas y mapa territorial (`metricas_operacion.v1`, `metricas_evaluacion_continua.v1`, `metricas_uso.v1`, `metricas_impacto.v1`, `estadisticas_publicas.v1`, `territorios_geojson.v1`, `mapa_territorial.v1`, `detalle_territorial.v1`, `resumen_territorial.v1`), los de la retroalimentación del expediente y los de NeuroCNT; `NOMBRES_ESQUEMA` los enumera |
| `validarContraEsquema(nombre, valor: unknown): Promise<ResultadoEsquema>` | `{ valido, errores: { ruta, mensaje }[] }`; `ruta` es el JSON Pointer de la instancia (`/metas/0/objetivo`, `/firma/estado`, `/` para la raíz). Nunca lanza por un valor inválido |
| `validadorDe(nombre)` | `Validator` memorizado por esquema (`shortCircuit = false`); `pipeline.v1` registra `senal_condicion.v1` para su `$ref` relativo. Nombre desconocido → promesa rechazada; si la carga o la construcción fallan, el siguiente intento vuelve a construir |
| `cargarEsquema(nombre): Promise<Schema>` | JSON Schema crudo, memorizado por esquema, sin armar el validador. Nombre desconocido → promesa rechazada; si la carga falla, el siguiente intento vuelve a cargar |
| `cargarEsquemaConDependencias(nombre): Promise<EsquemaConDependencias>` | `{ principal, dependencias }`: el schema crudo y los que su `$ref` relativo necesita (`pipeline.v1` → `[senal_condicion.v1]`; los demás, `[]`), sin construir el validador. Lo usa la ayuda de restricciones de administración (`cargarAyudaConfiguracion`) |
| `memorizarPorEsquema(memoria, nombre, crear)` | memoria de `cargarEsquema` y `validadorDe`: solo admite claves propias de `CARGADORES` (una heredada de `Object.prototype`, como `toString`, es desconocida y se rechaza como promesa sin llamar a `crear`); las llamadas simultáneas comparten la promesa pendiente y una creación fallida se olvida |
| `validadorDeFragmento(nombre, puntero)` · `validarFragmento(nombre, puntero, valor)` | validan solo el sub-bloque de un esquema en el JSON Pointer `puntero` (RFC 6901; p. ej. `evaluacion_corrida.v1` en `/properties/resultados/properties/recaptura_shadow`), para comprobar el fragmento que se trajo de un JSON grande. Validador memorizado por esquema y puntero; nombre desconocido o puntero sin destino → promesa rechazada, y el siguiente intento vuelve a construir. Lo usa `EvaluacionService` de las métricas: cada familia del benchmark (`/properties/resultados/properties/<familia>`), cada bloque `<detector>_shadow` y los `candidatos_excluidos` que PostgREST devuelve por ruta JSON sin el `payload` completo |
| `extraerFragmento(esquema, puntero)` | el sub-esquema listo para validar aparte: copia los `$defs` de la raíz (los propios del fragmento encima) para que sus `$ref` `#/$defs/…` resuelvan, y toma `$schema` e `$id` de la raíz para los `$ref` relativos a otro archivo. Lanza con un puntero que no empieza por `/` (salvo `''`, la raíz) o que no llega a un objeto |
| `traducirErrores(salida)` | conserva solo hojas (omite los envoltorios `properties`, `items`, `$ref`, `allOf`…), sitúa una propiedad no permitida en su propia ruta, quita el `#` inicial, elimina duplicados y corta en `MAXIMO_ERRORES` (20) |

Cada esquema se carga con `import('@contratos/schemas/<nombre>.json')`, así viaja en un chunk propio y solo
cuando una pantalla lo pide: métricas (`metas_reto.v1`, `evaluacion_corrida.v1`, `metricas_operacion.v1`,
`metricas_evaluacion_continua.v1`, `metricas_uso.v1`, `metricas_impacto.v1`), `/transparencia` (`estadisticas_publicas.v1`), administración (las diez claves de
`configuraciones`) y las comprobaciones de la API de custodia. Las guardas de forma síncronas de
`compartido/clientes/api-custodia.logica.ts` (`esUrlEvidenciaV1`, `esDecisionRegistradaV1`) bastan para el fallo
cerrado en caliente; este validador cubre el contrato completo (formatos, enumeraciones, `additionalProperties`).
Un esquema nuevo se añade a `CARGADORES` (y a `DEPENDENCIAS` si referencia otro) después de publicarlo en
`packages/contracts`.

Pruebas: `validador-esquema.spec.ts` con los ejemplos `*.valido.json` / `*.invalido.json` de
`packages/contracts/examples/` para cada esquema con pareja de ejemplos, más casos de rango, tipo, `$ref` relativo y
traducción de errores, y los fragmentos con el ejemplo `evaluacion_corrida_recaptura_shadow.v1` (válido e inválido, `$ref` a los
`$defs` de la raíz, punteros RFC 6901 y reintento tras un puntero sin destino). La memoria se prueba sobre `memorizarPorEsquema` con un `Map` propio y un `crear` simulado (fallo y
reintento, llamadas simultáneas, nombres heredados): el estado de módulo de este archivo se comparte entre specs del mismo
worker de Vitest (`isolate: false`), así que las pruebas no dependen de qué esquema dejó memorizado otro spec. Cobertura de
la capa `logica_pura_nueva` (DA-31, ≥ 95 % por archivo). `guardas-contrato.spec.ts` ata las
guardas síncronas de respuesta (`esUrlEvidenciaV1`, `esDecisionRegistradaV1`, `esReciboOriginalV1`, `esReporteCreadoV1`) a los
esquemas y ejemplos de `packages/contracts`: ejemplo válido e inválido y, sobre variantes del válido generadas desde el esquema
(requerido ausente, cada valor de cada `enum` y uno fuera, tipo, `minimum`/`maximum`, `null`), la misma respuesta que el validador.
