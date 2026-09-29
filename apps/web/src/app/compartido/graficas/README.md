# `compartido/graficas` — gráficas con ECharts modular

Envoltorio único de [ECharts](https://echarts.apache.org) 6.1.0 (Apache-2.0; `zrender` BSD-3-Clause) con
`ngx-echarts` 22.0.0 (MIT) para el backoffice: métricas del reto y mapa de calor (DA-15). Solo entra en
rutas lazy; `scripts/verificar-chunks.mjs` falla si `echarts` o `zrender` llegan al chunk inicial.

| archivo | qué es |
|---|---|
| `echarts-modular.ts` | `echarts.use([...])` con lo justo: `BarChart`, `HeatmapChart` (mapa día × hora de la pestaña Operación), `LineChart`, `MapChart`, `Grid`, `Tooltip`, `Legend`, `VisualMap`, `Dataset`, `Aria`, `MarkLine` y `SVGRenderer`. Exporta `echarts` y los tipos `ECharts`, `EChartsCoreOption`, `EChartsInitOpts`. Lo importa únicamente `proveedores-graficas.ts` |
| `proveedores-graficas.ts` | `proveedoresGraficas(): Provider[]` = `provideEchartsCore({ echarts })`. Va en `providers` de las rutas `metricas` y `mapa` (`metricas.routes.ts`, `mapa.routes.ts`), nunca en `app.config.ts` |
| `tema-graficas.ts` | `leerPaletaGraficas(estilo)` lee los tokens `--qx-*` del estilo calculado de `<html>` (6 categóricos: `--qx-text-link`, `--qx-info`, `--qx-success`, `--qx-warning`, `--qx-danger`, `--qx-neutral`; 3 secuenciales: `--qx-info-bg`, `--qx-cyan`, `--qx-info`; texto, texto secundario, borde, fondo y `--qx-font`). `opcionesBase(paleta, movimientoReducido)` fija color, tipografía, `aria: { enabled, decal }`, fondo transparente y `animation` apagada con movimiento reducido (del dispositivo o de los ajustes de accesibilidad). `combinarOpciones(base, propias)`: las propias mandan clave a clave. `describirAria(opciones, resumen)`: impone `aria.label = { enabled: true, description: resumen }` conservando `enabled` y `decal` (con resumen vacío, `label.enabled: false`). Sin un solo color literal |
| `grafica.component.ts` | `qx-grafica`: inputs `opciones` (obligatorio), `titulo`, `resumen` (obligatorio; `aria-label` del `role="img"`), `alto` (280), `testid` (`grafica`). Renderizador SVG, `autoResize`, relee la paleta cuando cambian `TemaService.efectivo()` o las preferencias de accesibilidad (el alto contraste cambia los tokens; `afterRenderEffect`) y toma `animation` de `PreferenciasAccesibilidadService.movimientoReducido()`. Las opciones finales pasan por `describirAria(…, resumen)`: ECharts escribe `aria-label` en el mismo `<div>` y, sin descripción, pondría su texto automático en inglés («This is a chart with type Map…», con series internas como `__limite__`); así el `aria-label` final es siempre el resumen en español, también cuando la gráfica trae su propio `aria` (el mapa apaga el decal). Proyecta contenido dentro de la `<figure>` para la tabla asociada. Interacción: outputs `eventoClic`, `eventoDobleClic`, `eventoSobre` y `eventoFuera` con `EventoGrafica` (`nombre`, `indiceDato`, `indiceSerie`; `aEventoGrafica` descarta el resto del evento); inputs `resaltado` (marca seleccionada: `dispatchAction` select / unselect) y `enfasis` (marca enfatizada: highlight / downplay), aplicados sin tocar las opciones para no reiniciar el zoom ni el arrastre y reaplicados después de pintar (ngx-echarts aplica cada cambio de opciones sin combinar y eso borra la selección); `restablecerVista()` reaplica las opciones sin combinar (encuadre inicial) y conserva el resaltado |
| `tabla-datos.component.ts` | `qx-tabla-datos`: `caption`, `columnas { clave; etiqueta; formato?: 'porcentaje' \| 'porcentaje_100' \| 'entero' \| 'ms' \| 'texto' }[]`, `filas`, `testid` (`tabla-datos`). Botón «Ver como tabla» / «Ocultar tabla» con `aria-expanded` y `aria-controls`; celdas en es-CO (`porcentaje`: una tasa 0..1 → `83,3 %`; `porcentaje_100`: un porcentaje que la base ya entrega en 0..100, como `pct_integros` y `pct_real` → `100,0 %`; `1.240`, `1.240 ms`, «—» sin valor); sin filas muestra «Sin datos», nunca ceros. `formatearCelda(valor, formato)` exportada |

## Uso

```ts
// metricas.routes.ts
{ path: '', providers: proveedoresGraficas(), component: MetricasComponent }

// plantilla
<qx-grafica [opciones]="opcionFraude()" titulo="Fraude por categoría" resumen="F1 por categoría de fraude" testid="grafica-fraude">
  <qx-tabla-datos caption="Fraude por categoría" [columnas]="columnasFraude" [filas]="filasFraude()" testid="tabla-fraude" />
</qx-grafica>
```

Las opciones de cada gráfica traen solo series, ejes, `visualMap` o `markLine`; la base pone lo demás. Un
GeoJSON para `MapChart` se entrega como objeto (`registerMap(nombre, objeto)`), nunca como texto: así
ECharts no ejecuta código y la CSP sigue sin `unsafe-eval`.

## Pruebas

`tema-graficas.spec.ts` (tokens, base, combinación, `describirAria`), `tabla-datos.component.spec.ts` (formatos,
apertura, vacío) y `grafica.component.spec.ts` (ECharts falso que, como el real, escribe `aria-label` en el
contenedor: `init` en SVG, opciones combinadas, `role="img"`, `aria-label` en español tras `setOption` aun con
`aria` propio, recarga al cambiar; eventos de marca, `resaltado` y `enfasis` por `dispatchAction`, su reaplicación tras
opciones nuevas, el clic no aceptado que se deshace y `restablecerVista`). jsdom no trae `ResizeObserver`; el spec lo suple.

## `data-testid`

`<testid>` de la gráfica (por defecto `grafica`), `<testid>` y `<testid>-alternar` de la tabla (por defecto `tabla-datos`).
