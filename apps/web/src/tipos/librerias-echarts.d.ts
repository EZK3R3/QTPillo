/*
 * Rutas de las series de ECharts que se registran con `echarts.use` (DD-7, GR-08). Se importan por su ruta y no por el
 * barril `echarts/charts`: con el barril, el bundler asigna al chunk compartido de ECharts (el que cargan el mapa y las
 * vistas de métricas) cualquier serie viva, también el Sankey que solo registra el chunk diferido de «Infracciones y
 * ciudadanía». El paquete no publica tipos para esas rutas; el de cada una es el mismo que declara el barril.
 */
declare module 'echarts/lib/chart/bar/install.js' {
  export { BarChart as install } from 'echarts/charts';
}

declare module 'echarts/lib/chart/heatmap/install.js' {
  export { HeatmapChart as install } from 'echarts/charts';
}

declare module 'echarts/lib/chart/line/install.js' {
  export { LineChart as install } from 'echarts/charts';
}

declare module 'echarts/lib/chart/map/install.js' {
  export { MapChart as install } from 'echarts/charts';
}

declare module 'echarts/lib/chart/sankey/install.js' {
  export { SankeyChart as install } from 'echarts/charts';
}
