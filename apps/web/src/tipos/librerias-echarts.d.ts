/*
 * Rutas de las series y componentes de ECharts que se registran con `echarts.use` (DD-7, GR-08). Se importan por su ruta
 * y no por los barriles `echarts/charts` y `echarts/components`: con un barril, el bundler asigna al chunk compartido de
 * ECharts (el que cargan el mapa y las vistas de métricas) cualquier extensión viva, también las que solo registra un
 * chunk diferido: el Sankey de «Infracciones y ciudadanía» y la zona de descarte (`markArea`) de Producción. El paquete
 * no publica tipos para esas rutas; el de cada una es el mismo que declara el barril.
 */

// ── Series ──────────────────────────────────────────────────────────────────────────────────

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

// ── Componentes ─────────────────────────────────────────────────────────────────────────────

declare module 'echarts/lib/component/aria/install.js' {
  export { AriaComponent as install } from 'echarts/components';
}

declare module 'echarts/lib/component/dataset/install.js' {
  export { DatasetComponent as install } from 'echarts/components';
}

declare module 'echarts/lib/component/grid/install.js' {
  export { GridComponent as install } from 'echarts/components';
}

declare module 'echarts/lib/component/legend/install.js' {
  export { LegendComponent as install } from 'echarts/components';
}

declare module 'echarts/lib/component/marker/installMarkLine.js' {
  export { MarkLineComponent as install } from 'echarts/components';
}

declare module 'echarts/lib/component/marker/installMarkArea.js' {
  export { MarkAreaComponent as install } from 'echarts/components';
}

declare module 'echarts/lib/component/tooltip/install.js' {
  export { TooltipComponent as install } from 'echarts/components';
}

declare module 'echarts/lib/component/visualMap/install.js' {
  export { VisualMapComponent as install } from 'echarts/components';
}

// ── Funcionalidades ─────────────────────────────────────────────────────────────────────────

declare module 'echarts/lib/label/installLabelLayout.js' {
  export { LabelLayout as installLabelLayout } from 'echarts/features';
}
