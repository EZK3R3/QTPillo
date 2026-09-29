import * as echarts from 'echarts/core';
// Cada serie por su ruta y no por el barril `echarts/charts`: con el barril, el bundler lleva a este chunk compartido
// cualquier serie que otra vista registre en su chunk diferido (el Sankey de «Infracciones y ciudadanía»), aunque este
// módulo no la use (DD-7, GR-08). Tipos en src/tipos/librerias-echarts.d.ts.
import { install as BarChart } from 'echarts/lib/chart/bar/install.js';
import { install as HeatmapChart } from 'echarts/lib/chart/heatmap/install.js';
import { install as LineChart } from 'echarts/lib/chart/line/install.js';
import { install as MapChart } from 'echarts/lib/chart/map/install.js';
import {
  AriaComponent,
  DatasetComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TooltipComponent,
  VisualMapComponent,
} from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';

/**
 * ECharts modular (DA-15): solo las series, componentes y el renderizador SVG que usan métricas y mapa (`HeatmapChart`
 * con `VisualMap` para el mapa día × hora de la pestaña Operación).
 * Lo importa únicamente `proveedores-graficas.ts`, que a su vez entra solo en los `providers` de las rutas
 * lazy `metricas` y `mapa`; `scripts/verificar-chunks.mjs` falla si echarts o zrender llegan al chunk inicial.
 * El mapa recibe el polígono como objeto GeoJSON (nunca como texto), así ECharts no ejecuta código y la CSP
 * sigue sin `unsafe-eval`.
 */
echarts.use([
  BarChart,
  HeatmapChart,
  LineChart,
  MapChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  VisualMapComponent,
  DatasetComponent,
  AriaComponent,
  MarkLineComponent,
  SVGRenderer,
]);

export { echarts };
export type { ECharts, EChartsCoreOption, EChartsInitOpts } from 'echarts/core';
