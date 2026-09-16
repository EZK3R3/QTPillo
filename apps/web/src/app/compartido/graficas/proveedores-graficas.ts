import type { Provider } from '@angular/core';
import { provideEchartsCore } from 'ngx-echarts';

import { echarts } from './echarts-modular';

/**
 * Proveedores de `ngx-echarts` con el ECharts modular. Van SOLO en `providers` de las rutas lazy `metricas`
 * y `mapa` (nunca en `app.config.ts`): así echarts y zrender viajan en esos chunks y no en el inicial (DA-15).
 */
export function proveedoresGraficas(): Provider[] {
  return [provideEchartsCore({ echarts })];
}
