# `compartido/graficas` — gráficas con ECharts modular

Envoltorio único de [ECharts](https://echarts.apache.org) 6.1.0 (Apache-2.0; `zrender` BSD-3-Clause) con
`ngx-echarts` 22.0.0 (MIT) para el backoffice: métricas del reto y mapa de calor (DA-15). Solo entra en
rutas lazy; `scripts/verificar-chunks.mjs` falla si `echarts` o `zrender` llegan al chunk inicial.

| archivo | qué es |
|---|---|
| `echarts-modular.ts` | `echarts.use([...])` con lo justo: `BarChart`, `HeatmapChart` (mapa día × hora de la pestaña Operación), `LineChart`, `MapChart`, `Grid`, `Tooltip`, `Legend`, `VisualMap`, `Dataset`, `Aria`, `MarkLine` y `SVGRenderer`. Las series se importan por su ruta (`echarts/lib/chart/<serie>/install.js`, tipos en `src/tipos/librerias-echarts.d.ts`) y no por el barril `echarts/charts`: con el barril, esbuild lleva a este chunk compartido cualquier serie que otra vista registre en su chunk diferido (el Sankey de «Infracciones y ciudadanía»). Exporta `echarts` y los tipos `ECharts`, `EChartsCoreOption`, `EChartsInitOpts`. Lo importa únicamente `proveedores-graficas.ts` |
| `proveedores-graficas.ts` | `proveedoresGraficas(): Provider[]` = `provideEchartsCore({ echarts })`. Va en `providers` de las rutas `metricas` y `mapa` (`metricas.routes.ts`, `mapa.routes.ts`), nunca en `app.config.ts` |
| `tema-graficas.ts` | `leerPaletaGraficas(estilo)` lee los tokens `--qx-*` del estilo calculado de `<html>`: 5 categóricos en orden fijo (`--qx-grafica-1..5`, diseno-marca §3.5; nunca colores de estado), el contexto (`--qx-grafica-contexto`), 6 secuenciales (`--qx-mapa-sec-1..6`), texto, texto secundario, borde (`--qx-border-soft`), fondo y `--qx-font`. `opcionesBase(paleta, movimientoReducido)` fija color, tipografía, `aria: { enabled, decal }`, fondo transparente, tooltip con fondo, borde y texto del tema, y `animation` apagada con movimiento reducido. `estiloEjes(paleta)`: línea, marcas y rejilla de 1 px sólidas en el borde suave, etiquetas y nombre en el texto secundario. `combinarOpciones(base, propias, ejes?)`: las propias mandan clave a clave salvo `tooltip`, `grid`, `legend`, `aria` y `textStyle`, que se combinan en profundidad (`fusionarProfundo`); con `ejes`, cada `xAxis`/`yAxis` que declare la gráfica (objeto o arreglo) se combina sobre ese estilo; la leyenda se muestra solo con dos series o más salvo `legend.show` propio (sin leyenda, `grid.top` = 16 si la gráfica no lo fija). `MARCAS`, `estiloSerieBarra(horizontal?)` (≤ 24 px, esquina de 4 px en el extremo del dato) y `estiloSerieLinea(paleta)` (2 px, marcador de 8 px con anillo de superficie de 2 px) para las series nuevas. `describirAria(opciones, resumen)`: impone `aria.label = { enabled: true, description: resumen }` conservando `enabled` y `decal` (con resumen vacío, `label.enabled: false`). Sin un solo color literal |
| `grafica.component.ts` | `qx-grafica`: inputs `opciones` (obligatorio), `titulo`, `resumen` (obligatorio; `aria-label` del `role="img"`), `alto` (280), `testid` (`grafica`). Renderizador SVG, `autoResize`, relee la paleta cuando cambian `TemaService.efectivo()` o las preferencias de accesibilidad (el alto contraste cambia los tokens; `afterRenderEffect`) y toma `animation` de `PreferenciasAccesibilidadService.movimientoReducido()`. Las opciones finales son `combinarOpciones(opcionesBase(…), opciones, estiloEjes(paleta))` y pasan por `describirAria(…, resumen)`: ECharts escribe `aria-label` en el mismo `<div>` y, sin descripción, pondría su texto automático en inglés («This is a chart with type Map…», con series internas como `__limite__`); así el `aria-label` final es siempre el resumen en español, también cuando la gráfica trae su propio `aria` (el mapa apaga el decal). Proyecta contenido dentro de la `<figure>` para la tabla asociada. Interacción: outputs `eventoClic`, `eventoDobleClic`, `eventoSobre` y `eventoFuera` con `EventoGrafica` (`nombre`, `indiceDato`, `indiceSerie`; `aEventoGrafica` descarta el resto del evento); inputs `resaltado` (marca seleccionada: `dispatchAction` select / unselect) y `enfasis` (marca enfatizada: highlight / downplay), aplicados sin tocar las opciones para no reiniciar el zoom ni el arrastre y reaplicados después de pintar (ngx-echarts aplica cada cambio de opciones sin combinar y eso borra la selección); `restablecerVista()` reaplica las opciones sin combinar (encuadre inicial) y conserva el resaltado |
| `tabla-datos.component.ts` | `qx-tabla-datos`: `caption`, `columnas { clave; etiqueta; formato?: 'porcentaje' \| 'porcentaje_100' \| 'entero' \| 'ms' \| 'texto' }[]`, `filas`, `testid` (`tabla-datos`). Botón «Ver como tabla» / «Ocultar tabla» con `aria-expanded` y `aria-controls`; celdas en es-CO (`porcentaje`: una tasa 0..1 → `83,3 %`; `porcentaje_100`: un porcentaje que la base ya entrega en 0..100, como `pct_integros` y `pct_real` → `100,0 %`; `1.240`, `1.240 ms`, «—» sin valor); sin filas muestra «Sin datos», nunca ceros. `formatearCelda(valor, formato)` exportada; con `descargable`, «Descargar CSV» (`<testid>-csv`) entrega las filas con `csvDeTabla` (metadatos: título, `metadatosCsv` y hora de generación; cabecera con la unidad de cada columna —`(0-1)`, `(%)`, `(ms)`—; valores sin formatear; BOM, CRLF y fórmulas neutralizadas con `compartido/descargas/csv.logica.ts`) por `DESCARGAR_ARCHIVO`; `nombreArchivo` (vacío = el título) se sanea con `nombreSeguroCsv` |
| `tarjeta-kpi.component.ts` | `qx-tarjeta-kpi` (stat tile, GR-04): inputs `etiqueta` y `valor` (obligatorios; la cifra ya formateada), `detalle`, `fuente`, `meta: { estado: 'cumple' \| 'no_cumple' \| 'sin_dato' \| 'sin_meta'; texto } \| null` (ícono y texto en el color de estado; `data-testid` `meta-cumple`, `meta-no-cumple`, `meta-sin-dato` o `sin-meta` con `data-estado`; `testidMetaKpi`), `origen: 'real' \| 'simulado' \| null` (con `simulado`, insignia «Simulado» `aviso-simulado`), `principal` y `testid`. `data-testid` y `data-origen` en el propio `qx-tarjeta-kpi`; dentro conserva `.tarjeta`; el valor usa cifras proporcionales; lo proyectado (chips) va bajo el detalle |
| `intervalos.logica.ts` · `intervalos.component.ts` | `qx-grafica-intervalos` (GR-05, DD-8): tabla accesible con una fila por categoría (`FilaIntervalos { clave; etiqueta; marcas: { serie: 0..4 \| 'contexto'; punto; desde?; hasta?; hueco? }[]; texto? }`), la pista decorativa con punto (≥ 8 px, anillo de superficie) y línea de 2 px del intervalo en `--qx-grafica-*`, y las cifras en texto. Inputs `caption`, `filas`, `escala` (`lineal` \| `log`), `formato` (`porcentaje` \| `ms` \| `numero`), `dominio` (extremos fijos), `series` (leyenda con dos o más), `columnaEtiqueta`, `columnaValor`, `rotuloIntervalo` (`IC 95 %`; `null` para una mancuerna p50–p95) y `testid`. Lógica: `dominioIntervalos`, `posicion`, `marcasEje` (log: `MARCAS_LOG_MS` 10 ms…10 min), `formatearMs`, `formatearValor`, `textoMarca`, `dibujarFilas`, `atributoSerie` |
| `matriz-calor.logica.ts` · `matriz-calor.component.ts` | `qx-matriz-calor` (GR-06, DD-8): tabla con cabeceras de fila y columna; celdas sombreadas por cuantiles (≤ 6 clases, solo valores > 0, `cortesCalor` y `repartirPasos`) con `--qx-mapa-sec-1..6`, el 0 en `--qx-mapa-cero`, lo oculto (`'suprimido'`) con trama y «Oculto», lo sin dato con «—»; la cifra va sobre una pastilla de `--qx-bg` con `--qx-text`. Inputs `caption`, `filas`, `columnas` (`EjeMatriz { clave; etiqueta }`), `valores` (alineados; `valoresMatriz(conteos, filas, columnas, faltante = 0)` los arma), `formato` (`entero` \| `porcentaje`), `esquina`, `resaltarDiagonal` y `testid`. Leyenda HTML con el rango de cada clase (`clasificarMatriz`) |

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

`tema-graficas.spec.ts` (tokens, base, ejes, marcas, combinación profunda, leyenda automática, `describirAria`), `tabla-datos.component.spec.ts` (formatos,
apertura, vacío, CSV) y `grafica.component.spec.ts` (ECharts falso que, como el real, escribe `aria-label` en el
contenedor: `init` en SVG, opciones combinadas, `role="img"`, `aria-label` en español tras `setOption` aun con
`aria` propio, recarga al cambiar; eventos de marca, `resaltado` y `enfasis` por `dispatchAction`, su reaplicación tras
opciones nuevas, el clic no aceptado que se deshace y `restablecerVista`; tooltip, ejes y leyenda del tema). `tarjeta-kpi`, `intervalos` y
`matriz-calor` tienen spec de componente y de lógica (`*.logica.ts` en la capa `logica_pura_nueva`, ≥ 95 % por archivo). jsdom no trae
`ResizeObserver`; el spec de `qx-grafica` lo suple.

## `data-testid`

`<testid>` de la gráfica (por defecto `grafica`); `<testid>`, `<testid>-alternar` y `<testid>-csv` de la tabla (por defecto `tabla-datos`);
`<testid>` de la tarjeta (por defecto `tarjeta-kpi`) con `aviso-simulado`, `meta-cumple`, `meta-no-cumple`, `meta-sin-dato` o `sin-meta`;
`<testid>` y `<testid>-<clave>` por fila de los intervalos (por defecto `grafica-intervalos`); `<testid>`, `<testid>-<fila>-<columna>`
y `<testid>-leyenda` de la matriz (por defecto `matriz-calor`).
