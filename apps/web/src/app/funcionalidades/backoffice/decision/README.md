# Puerto de decisiones (`backoffice/decision`)

La decisión humana es el único camino a `aprobado`, `rechazado`, `devuelto` y `duplicado`. `DecisionService.registrar`
delega en `PUERTO_DECISION`, que `environment.decisionAdaptador` (`PUBLIC_DECISION_ADAPTADOR`) resuelve a uno de dos
adaptadores (DA-22). La fila de entrada es siempre la de `construirInsert` (`decision.logica.ts`): sin `validador_id`
ni `creado_en`; el front nunca hace UPDATE de `reportes.estado`.

| archivo | expone | notas |
|---|---|---|
| `puerto-decision.ts` | `PuertoDecision { via; registrar(fila): Promise<ResultadoDecision> }`, `ResultadoDecision { via, firma, sello, registrada }`, `PUERTO_DECISION` (token raíz), `elegirViaDecision(env)`, `ETIQUETA_FIRMA`, `ETIQUETA_SELLO` | `api` solo si además hay `PUBLIC_API_URL`; si no, `insert` con aviso por consola (la guarda de entorno ya avisó al generar) |
| `decision-insert.adapter.ts` | `DecisionInsertAdapter` (`via = 'insert'`) | Un INSERT directo en `decisiones` con el JWT; la base no concede INSERT ni política de INSERT a las sesiones (migración 50), así que contra una base completa responde 42501. Resultado `firma: 'sin_firma'`, `sello: 'sin_sello'`, `registrada: null`; la pantalla muestra `aviso-sin-firma`. Errores → `DEC-*` con `traducirErrorDecision`; el 42501 «permission denied for table decisiones» (INSERT revocado a las sesiones, migración 50) es `DEC-SOLO-API` y el 42501 de una política RLS sigue siendo `DEC-ROL` |
| `hoja-decision.component.ts` | `HojaDecisionComponent` (`qx-hoja-decision`), `abrirHojaDecision(dialog, injector, datos)`, `AccionHoja`, `DatosHojaDecision` | Hoja inferior de la decisión en móvil (DA-88): diálogo de la CDK anclado abajo (`createGlobalPositionStrategy`), foco atrapado y devuelto, las cuatro acciones del mismo tamaño (las bloqueadas visibles con su motivo); resuelve la acción elegida o `null` y no abre dos. No registra nada: la elección solo prepara el formulario de `qx-decision`. `data-testid`: `hoja-decision`, `btn-hoja-<aprobar|rechazar|devolver|duplicado>`, `btn-cerrar-hoja-decision` |
| `decision-api.adapter.ts` | `DecisionApiAdapter` (`via = 'api'`), `construirSolicitudDecision(fila)` | `POST /v1/reportes/{reporte_id}/decisiones` con `decision_solicitud.v1` (`@contratos/generated/ts/decision_solicitud.v1`): la fila pierde `reporte_id` (va en la ruta), `validador_id` (sale del JWT), `via`, `creado_en`, `id`. Respuesta `decision_registrada.v1` validada en forma (`esDecisionRegistradaV1`) e identidad (mismo reporte y acción); si no, `DEC-FORMA`. Códigos → `DEC-ROL`, `DEC-AUTOR`, `DEC-SIN-REPORTE`, `DEC-ESTADO`, `DEC-SCORE`, `DEC-CONTRATO`, `DEC-SESION`, `DEC-SERVIDOR`, `DEC-RED`, `DEC-SIN-API` (`traducirErrorDecisionApi` en `compartido/clientes/api-custodia.logica.ts`) |

`registrada` (la respuesta literal de la API) es solo retroalimentación inmediata: el expediente la pasa a
`qx-chain-timeline` como `inmediata` y desaparece cuando la recarga trae el evento desde `custodia_eventos`.
La base es la fuente de firma (`custodia_eventos.firma`, `clave_firma_id`) y sellos (`sellos_tiempo`).

`api` es el camino predeterminado cuando hay `PUBLIC_API_URL` (`scripts/generar-environment.mjs`, DA-22): basta con
la URL en `apps/web/.env`, regenerar el entorno (`pnpm --filter web entorno` o cualquier gate) y servir; en desarrollo la
API local entra por `src/index.desarrollo.html` (DA-30). Sin `PUBLIC_API_URL` la guarda cae en `insert` con aviso, y
con el INSERT directo de `decisiones` revocado a las sesiones (migración 50, `decisiones_solo_api`) ese camino termina en
`DEC-SOLO-API`: un entorno sin API no puede decidir.

Pruebas: `puerto-decision.spec.ts`, `decision-insert.adapter.spec.ts`, `decision-api.adapter.spec.ts`, `hoja-decision.component.spec.ts` (dobles tipados
con los tipos generados; sin red). Dobles para e2e en `apps/web/e2e/fixtures/api-custodia.ts`.
