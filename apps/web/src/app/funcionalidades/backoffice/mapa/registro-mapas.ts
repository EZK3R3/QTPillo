import { InjectionToken } from '@angular/core';

import { echarts } from '../../../compartido/graficas/echarts-modular';
import type { GeoJsonMapa } from './mapa-calor.logica';
import type { GeoJsonTerritorial } from './territorial/mapa-territorial.logica';

export type RegistrarMapa = (nombre: string, geo: GeoJsonMapa | GeoJsonTerritorial) => void;

/**
 * Registro de mapas en ECharts (`echarts.registerMap`) detrás de un token: los componentes no tocan ECharts
 * directamente y las pruebas lo sustituyen por un doble. El GeoJSON viaja SIEMPRE como objeto (DA-15):
 * ECharts solo evalúa código cuando recibe texto, así la CSP sigue sin `unsafe-eval`. Este archivo se
 * importa únicamente desde los componentes del mapa (celdas y territorios), que son lazy, así que ECharts se
 * queda en ese chunk.
 */
export const REGISTRAR_MAPA = new InjectionToken<RegistrarMapa>('REGISTRAR_MAPA', {
  providedIn: 'root',
  factory: (): RegistrarMapa => (nombre, geo) => echarts.registerMap(nombre, geo as Parameters<typeof echarts.registerMap>[1]),
});
