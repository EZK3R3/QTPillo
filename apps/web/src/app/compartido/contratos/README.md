# `compartido/contratos` — validación de JSON Schema en el navegador

`validador-esquema.ts` valida en el cliente, con [`@cfworker/json-schema`](https://github.com/cfworker/cfworker) 4.1.1
(MIT, draft 2020-12, sin `eval` ni `new Function`; DA-29), los mismos archivos de `packages/contracts/schemas/`
(DA-26). Sirve para avisar antes de una RPC que la base rechazaría y para comprobar una respuesta de la API contra
su contrato completo; la base y la API siguen siendo quienes deciden.

| símbolo | contrato |
|---|---|
| `NombreEsquema` | dieciocho esquemas: configuración y métricas (`evaluacion_corrida.v1`, `pipeline.v1`, `pesos_senales.v2`, `umbrales_senales.v1`, `umbrales_score.v1`, `limites_captura.v1`, `limites_ingesta.v1`, `mapa_calor.v1`, `metas_reto.v1`, `dataset_limites.v1`, `integracion_demo.v1`), respuestas de la API de custodia (`url_evidencia.v1`, `decision_registrada.v1`) y contratos de integración (`expediente_integracion.v1`, `listado_reportes.v1`, `decision_integracion.v1`, `verificacion_expediente.v1`, `estadisticas_integracion.v1`); `NOMBRES_ESQUEMA` los enumera |
| `validarContraEsquema(nombre, valor: unknown): Promise<ResultadoEsquema>` | `{ valido, errores: { ruta, mensaje }[] }`; `ruta` es el JSON Pointer de la instancia (`/metas/0/objetivo`, `/firma/estado`, `/` para la raíz). Nunca lanza por un valor inválido |
| `validadorDe(nombre)` | `Validator` memorizado por esquema (`shortCircuit = false`); `pipeline.v1` registra `senal_condicion.v1` para su `$ref` relativo. Nombre desconocido → promesa rechazada |
| `traducirErrores(salida)` | conserva solo hojas (omite los envoltorios `properties`, `items`, `$ref`, `allOf`…), sitúa una propiedad no permitida en su propia ruta, quita el `#` inicial, elimina duplicados y corta en `MAXIMO_ERRORES` (20) |

Cada esquema se carga con `import('@contratos/schemas/<nombre>.json')`, así viaja en un chunk propio y solo
cuando una pantalla lo pide: métricas (`metas_reto.v1`, `evaluacion_corrida.v1`), administración (las diez claves de
`configuraciones`) y las comprobaciones de la API de custodia. Las guardas de forma síncronas de
`compartido/clientes/api-custodia.logica.ts` (`esUrlEvidenciaV1`, `esDecisionRegistradaV1`) bastan para el fallo
cerrado en caliente; este validador cubre el contrato completo (formatos, enumeraciones, `additionalProperties`).
Un esquema nuevo se añade a `CARGADORES` (y a `DEPENDENCIAS` si referencia otro) después de publicarlo en
`packages/contracts`.

Pruebas: `validador-esquema.spec.ts` con los ejemplos `*.valido.json` / `*.invalido.json` de
`packages/contracts/examples/` para cada esquema con pareja de ejemplos, más casos de rango, tipo, `$ref` relativo y
traducción de errores. Cobertura de la capa `logica_pura_nueva` (DA-31, ≥ 95 % por archivo). `guardas-contrato.spec.ts` ata las
guardas síncronas de respuesta (`esUrlEvidenciaV1`, `esDecisionRegistradaV1`, `esReciboOriginalV1`, `esReporteCreadoV1`) a los
esquemas y ejemplos de `packages/contracts`: ejemplo válido e inválido y, sobre variantes del válido generadas desde el esquema
(requerido ausente, cada valor de cada `enum` y uno fuera, tipo, `minimum`/`maximum`, `null`), la misma respuesta que el validador.
