import { use } from 'echarts/core';
import { install as instalarMarkArea } from 'echarts/lib/component/marker/installMarkArea.js';

/**
 * Registra `markArea` (la zona de descarte del histograma de Producción) en el ECharts modular. Lo carga con `import()`
 * `ProduccionComponent` la primera vez que se abre Producción: queda en un chunk diferido propio, fuera del inicial, del
 * mapa y de `echarts-modular.ts` (DD-7, GR-08). Se importa por su ruta de archivo y no desde el barril
 * `echarts/components`: desde el barril esbuild lo dejaría en el chunk compartido de ECharts (tipos en
 * `src/tipos/librerias-echarts.d.ts`).
 */
use([instalarMarkArea]);

export const ZONA_DESCARTE_REGISTRADA = true;
