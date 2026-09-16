import { InjectionToken } from '@angular/core';

import { echarts } from '../../../compartido/graficas/echarts-modular';
import type { GeoJsonMapa } from './mapa-calor.logica';

export type RegistrarMapa = (nombre: string, geo: GeoJsonMapa) => void;

/**
 * Registro de mapas en ECharts (`echarts.registerMap`) detrás de un token: el componente no toca ECharts
 * directamente y las pruebas lo sustituyen por un doble. El GeoJSON viaja SIEMPRE como objeto (DA-15):
 * ECharts solo evalúa código cuando recibe texto, así la CSP sigue sin `unsafe-eval`. Este archivo se
 * importa únicamente desde el componente del mapa, que es lazy, así que ECharts se queda en ese chunk.
 */
export const REGISTRAR_MAPA = new InjectionToken<RegistrarMapa>('REGISTRAR_MAPA', {
  providedIn: 'root',
  factory: (): RegistrarMapa => (nombre, geo) => echarts.registerMap(nombre, geo),
});
