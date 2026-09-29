# Ejemplos contractuales

Payloads sintéticos por esquema, con el envoltorio `{ "$schema", "description", "value" }`: `<esquema>.valido.json` debe ser aceptado por `schemas/<esquema>.json` y `<esquema>.invalido.json` debe ser rechazado por al menos dos motivos, enumerados en su `description`. Los sufijos son solo `.valido` e `.invalido`, siempre en pareja. `test_contracts.py` (parte de `pnpm verify`) los valida a todos; sirven de fixtures para QA y de mocks para SSDD/Dei. Ningún ejemplo contiene datos personales.

Los ejemplos de los esquemas con CHECK los usan además las pruebas generadas `supabase/tests/32_contratos_backoffice.sql` (migración 44) y `supabase/tests/33_contratos_compatibles_pg_jsonschema.sql` (`detecciones.v1` y `neurocnt_hechos_visuales.v1`, migración 46) para comprobar en pg_jsonschema real que el válido se acepta y el inválido se rechaza; `test_pg_jsonschema_contracts.py` exige el mismo resultado con semántica draft-7, que es la que aplica pg_jsonschema en Supabase. Los ejemplos válidos de `evaluacion_corrida.v1` y `metas_reto.v1` cumplen también las reglas semánticas de `backoffice_contracts.py` (coherencia aritmética y metas sin repetir). Sus cifras son sintéticas: no son resultados ni metas del reto, salvo la meta de integridad sembrada.

| Esquema | Válido | Inválido |
|---|---|---|
| `regiones_redactadas.v1` | `regiones_redactadas.v1.valido.json` | `regiones_redactadas.v1.invalido.json` |
| `ingesta_reporte.v1` | `ingesta_reporte.v1.valido.json` | `ingesta_reporte.v1.invalido.json` |
| `metadatos_captura.v1` | `metadatos_captura.v1.valido.json` | `metadatos_captura.v1.invalido.json` |
| `detecciones.v1` | `detecciones.v1.valido.json` | `detecciones.v1.invalido.json` |
| `neurocnt_hechos_visuales.v1` | `neurocnt_hechos_visuales.v1.valido.json` | `neurocnt_hechos_visuales.v1.invalido.json` |
| `evaluacion_corrida.v1` | `evaluacion_corrida.v1.valido.json` | `evaluacion_corrida.v1.invalido.json` |
| `limites_ingesta.v1` | `limites_ingesta.v1.valido.json` | `limites_ingesta.v1.invalido.json` |
| `mapa_calor.v1` | `mapa_calor.v1.valido.json` | `mapa_calor.v1.invalido.json` |
| `metas_reto.v1` | `metas_reto.v1.valido.json` | `metas_reto.v1.invalido.json` |
| `problema.v1` | `problema.v1.valido.json` | `problema.v1.invalido.json` |
| `recibo_original.v1` | `recibo_original.v1.valido.json` | `recibo_original.v1.invalido.json` |
| `reporte_creado.v1` | `reporte_creado.v1.valido.json` | `reporte_creado.v1.invalido.json` |
| `url_evidencia.v1` | `url_evidencia.v1.valido.json` | `url_evidencia.v1.invalido.json` |
| `decision_solicitud.v1` | `decision_solicitud.v1.valido.json` | `decision_solicitud.v1.invalido.json` |
| `decision_registrada.v1` | `decision_registrada.v1.valido.json` | `decision_registrada.v1.invalido.json` |
| `verificacion_expediente.v1` | `verificacion_expediente.v1.valido.json` | `verificacion_expediente.v1.invalido.json` |
| `expediente_integracion.v1` | `expediente_integracion.v1.valido.json` | `expediente_integracion.v1.invalido.json` |
| `listado_reportes.v1` | `listado_reportes.v1.valido.json` | `listado_reportes.v1.invalido.json` |
| `estadisticas_integracion.v1` | `estadisticas_integracion.v1.valido.json` | `estadisticas_integracion.v1.invalido.json` |
| `decision_integracion.v1` | `decision_integracion.v1.valido.json` | `decision_integracion.v1.invalido.json` |
| `metricas_operacion.v1` | `metricas_operacion.v1.valido.json` | `metricas_operacion.v1.invalido.json` |
| `estadisticas_publicas.v1` | `estadisticas_publicas.v1.valido.json` | `estadisticas_publicas.v1.invalido.json` |
| `eventos_uso.v1` | `eventos_uso.v1.valido.json` | `eventos_uso.v1.invalido.json` |
| `metricas_uso.v1` | `metricas_uso.v1.valido.json` | `metricas_uso.v1.invalido.json` |
| `territorios_geojson.v1` | `territorios_geojson.v1.valido.json` | `territorios_geojson.v1.invalido.json` |
| `mapa_territorial.v1` | `mapa_territorial.v1.valido.json` | `mapa_territorial.v1.invalido.json` |
| `detalle_territorial.v1` | `detalle_territorial.v1.valido.json` | `detalle_territorial.v1.invalido.json` |
| `voz_solicitud.v1` | `voz_solicitud.v1.valido.json` | `voz_solicitud.v1.invalido.json` |
| `voz_estado.v1` | `voz_estado.v1.valido.json` | `voz_estado.v1.invalido.json` |

Los tres válidos del mapa territorial describen el mismo caso sintético con k = 5 y se cruzan entre sí (`mapa_territorial_contracts.py`): cuatro territorios de nivel 3 bajo `M05001-C14` (geometrías de 0,005 grados), el agregado con orígenes `real` y `sin_origen` (`por_origen.simulado` null), supresión primaria y complementaria en orden fijo de id entre hermanos (las suprimidas suman al menos 2k) y un cero publicado, y el detalle del único territorio publicado con reportes, con una partición suprimida entera (ceros incluidos) porque su complementaria no alcanza 2k, y de cuyas particiones salen las derivadas de su fila. Los usa la web como fixtures (`mapa-territorial.fixtures.ts`). Los inválidos muestran una cifra suprimida con `n`, orígenes repetidos, `por_origen` sin una clave, un detalle suprimido con particiones y el estado `purgado`.

Los cuatro ejemplos de métricas y medición los valida además `test_metricas_contracts.py` con semántica 2020-12 y draft-7 (la de `pg_jsonschema`). El válido de `estadisticas_publicas.v1` muestra la supresión simple y la complementaria con k = 5; el de `eventos_uso.v1` trae un evento de cada tipo y las rutas con parámetro como patrón.

Los quince ejemplos de la API HTTP (los siete de la API, los cuatro de integración, que sirven de mocks a Prism para SSDD/Dei, los dos del asistente y los dos de la voz) los valida además `test_api_contracts.py` (jsonschema) y ninguno respalda un CHECK de la base.
