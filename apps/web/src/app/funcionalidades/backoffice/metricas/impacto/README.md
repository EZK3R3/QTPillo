# Infracciones y ciudadanía (`/backoffice/metricas?vista=impacto`)

Vista de impacto del piloto para validación y administración (hereda el `canMatch` de `/backoffice`; la base vuelve a
comprobar el rol). Llega diferida la primera vez que se elige la pestaña `tab-vista-impacto` y después se conserva oculta
con su estado. Lee `public.metricas_impacto(p_origen, p_desde, p_hasta, p_ciudad_id)` (contrato `metricas_impacto.v1`) y,
para el ranking por comunas, `mapa_territorial_reportes` y `territorios_geojson` del mapa territorial.

Cifras exactas y agregadas (DA-80): personas y placas solo como cantidades; nunca una placa (ni lista, ni ranking, ni
enmascarada), un identificador, una coordenada o un texto libre, ni en el DOM, ni en los tooltips, ni en los CSV. Un solo
origen por respuesta: `simulado` va etiquetado en cada tarjeta y bloque y nunca se mezcla con `real` (DA-12); cambiar el
origen vacía lo mostrado antes de pedir. Los reportes sin score vigente van aparte (DA-67). La aprobación se calcula entre
aprobados y rechazados: un devuelto no es una decisión final.

| archivo | qué es |
|---|---|
| `impacto.component.ts` | `qx-metricas-impacto` (`panel-impacto`, `data-origen`): `qx-filtros-metricas` con prefijo `im` (origen, atajos 7/30/90/365, fechas y ciudad; 90 días al abrir), `im-aviso-simulado`, `im-sin-origen`, `im-periodo`, `error-impacto` (código `MET-*` y mensaje humano), `estado-vacio-impacto`; indicadores `kpi-im-reportes`, `kpi-im-autores`, `kpi-im-aprobacion` (Wilson), `kpi-im-infraccion`, `kpi-im-placas` (`chip-n-pequeno` con n < 30); `grafica-flujo` (Sankey Recibidos → banda de la IA → resultado; `SankeyChart` se registra aquí con `echarts.use`, importado por su ruta `echarts/lib/chart/sankey/install.js` para que viaje solo en este chunk) con `tabla-flujo`; `grafica-infracciones` (barras horizontales apiladas por código: g1 aprobados, g2 rechazados, g4 en espera, contexto otros) con `tabla-infracciones` y `im-sin-propuesta`; `matriz-vehiculos` (declarado × detectado con diagonal) e `im-vehiculos-concordancia`; `matriz-decisiones` (acción × motivo) y `tabla-vias`. Cambiar el periodo o la ciudad relee conservando el cuadro atenuado. Expone `origenActual` para el contenedor |
| `ciudadania.component.ts` | `qx-impacto-ciudadania`: `intervalos-tramos` (aprobación por reportes de cada persona con IC de Wilson) y `tabla-tramos`; `im-cuentas` (anónimas y registradas según el estado actual de la cuenta), `im-nuevos` (nuevas y recurrentes), `im-relato` (relato y tipo declarado), `tabla-avisos`; placas: `im-placas-alcance`, `tabla-reincidencia` (1, 2 y 3+ reportes por placa) e `im-a14` (pares persona–placa con dos o más reportes, solo el conteo en `data-pares`, con la advertencia de posible hostigamiento) |
| `territorio.component.ts` | `qx-impacto-territorio` (`im-territorio`): ranking de las comunas y corregimientos de Medellín (nivel 2) por `PUERTO_MAPA_TERRITORIAL` con `p_origenes` = el origen elegido; solo con Medellín o todas las ciudades (si no, `im-territorio-no-aplica`). `ranking-comunas` (barras HTML) o `ranking-comunas-vacio`, `im-territorio-cuentas`, `im-territorio-k` (la supresión por k de esa función, con `data-k`), `tabla-comunas` (CSV con la atribución), `qx-atribucion-mapa` (GeoMedellín CC BY-SA 4.0, DANE CC BY 4.0), `enlace-mapa-territorial` a `/backoffice/mapa` con el mismo periodo y origen, `error-territorio` |
| `impacto.logica.ts` (+spec) | Lógica pura (≥ 95 % por archivo): vacío, periodo, metadatos y nombre de los CSV, totales por banda y resultado, `opcionFlujo` (Sankey de 3 niveles, enlaces del color de su banda al 35 %, rótulos directos en el color del texto), `aprobacion` (sin devueltos), `kpisImpacto`, `opcionInfracciones` (≤ 24 px, esquina solo en el último tramo no nulo), ejes y valores de las matrices, `concordanciaVehiculos`, tramos con Wilson, repartos, reincidencia, `textoA14`, `alcanceLectura`, vías y `mensajeErrorImpacto` |
| `territorio.logica.ts` (+spec) | Lógica pura del bloque territorial: `aplicaTerritorio`, `argumentosTerritorio`, `construirTerritorio` (ranking, tabla con lo oculto al final, cuentas), textos de privacidad y cuentas, `metadatosTerritorio` (atribución y licencias) y `codigoErrorTerritorio` (`MAPT-*` → `MET-*`) |
| `impacto.service.ts` (+spec) | `ImpactoService.cargar(filtro)`: filtro validado antes de llamar, `FUENTE_METRICAS_IMPACTO`, validación de `metricas_impacto.v1` y del origen, periodo y ciudad pedidos (`MET-CONTRATO`, fallo cerrado); `descripciones()` del catálogo `infracciones` vigente (si falla, ninguna) |
| `fuente-impacto.ts` | Puerto `FUENTE_METRICAS_IMPACTO`: `rpc('metricas_impacto', { p_origen, p_desde, p_hasta, p_ciudad_id? })` tipado por `Database`; sin ciudad, `p_ciudad_id` no viaja |
| `impacto.fixtures.ts` | El ejemplo válido de `packages/contracts/examples/metricas_impacto.v1.valido.json` y variantes sintéticas |

## Pruebas

`impacto.logica.spec.ts`, `territorio.logica.spec.ts`, `impacto.service.spec.ts` (fuente y catálogo falsos: argumentos
exactos, contrato, origen, periodo y ciudad, errores `MET-*`), `impacto.component.spec.ts` (servicio, puerto territorial,
descarga y ECharts falsos: simulado vaciado y etiquetado, recarga que conserva el cuadro, vacío, error, CSV neutralizado,
sin placas ni uuid en el DOM) y `territorio.component.spec.ts` (con los datos sintéticos del mapa territorial).
