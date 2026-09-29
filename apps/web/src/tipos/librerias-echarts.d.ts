/*
 * Rutas profundas de ECharts que registran una extensión en el módulo de su vista diferida (DD-7, GR-08). Importarlas
 * desde el barril (`echarts/components`, `echarts/charts`) las deja en el chunk compartido de ECharts, el que también
 * carga el mapa, porque `echarts-modular.ts` importa ese barril; por su ruta de archivo quedan solo en el chunk que las
 * usa. `lib/` no publica tipos: se declara cada instalador con el tipo que ECharts ya exporta en su barril.
 */
declare module 'echarts/lib/component/marker/installMarkArea.js' {
  import type { MarkAreaComponent } from 'echarts/components';

  export const install: typeof MarkAreaComponent;
}
