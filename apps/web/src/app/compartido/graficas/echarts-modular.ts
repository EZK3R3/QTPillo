import * as echarts from 'echarts/core';
import { BarChart, HeatmapChart, LineChart, MapChart } from 'echarts/charts';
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
