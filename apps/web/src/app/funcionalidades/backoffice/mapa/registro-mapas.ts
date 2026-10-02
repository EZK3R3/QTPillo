import { InjectionToken } from '@angular/core';
// Por su ruta y no por el barril `echarts/features` (DD-7, GR-08); tipo en src/tipos/librerias-echarts.d.ts.
import { installLabelLayout } from 'echarts/lib/label/installLabelLayout.js';

import { echarts } from '../../../compartido/graficas/echarts-modular';
import type { GeoJsonTerritorial } from './territorial/mapa-territorial.logica';

/**
 * `labelLayout` (rótulos que se ocultan al tocarse y reaparecen al acercar el mapa) solo funciona con esta extensión.
 * Se registra aquí, en el chunk del mapa, para que las vistas de métricas no la carguen.
 */
echarts.use(installLabelLayout);

export type RegistrarMapa = (nombre: string, geo: GeoJsonTerritorial) => void;

/**
 * Registro de mapas en ECharts (`echarts.registerMap`) detrás de un token: los componentes no tocan ECharts
 * directamente y las pruebas lo sustituyen por un doble. El GeoJSON viaja SIEMPRE como objeto (DA-15):
 * ECharts solo evalúa código cuando recibe texto, así la CSP sigue sin `unsafe-eval`. Este archivo se
 * importa únicamente desde el mapa territorial, que es lazy, así que ECharts se queda en ese chunk.
 */
export const REGISTRAR_MAPA = new InjectionToken<RegistrarMapa>('REGISTRAR_MAPA', {
  providedIn: 'root',
  factory: (): RegistrarMapa => (nombre, geo) => echarts.registerMap(nombre, geo as unknown as Parameters<typeof echarts.registerMap>[1]),
});
