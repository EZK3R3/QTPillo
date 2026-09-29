import usoValido from '@contratos/examples/metricas_uso.v1.valido.json';
import type { MetricasUsoV1 } from '@contratos/generated/ts/metricas_uso.v1';
import { CLSThresholds, FCPThresholds, INPThresholds, LCPThresholds, TTFBThresholds } from 'web-vitals';

import { formatearCelda } from '../../../../compartido/graficas/tabla-datos.component';
import {
  AVISO_MEDICION,
  ETIQUETA_CLASE_VITAL,
  ETIQUETA_PASO,
  ETIQUETA_PREFERENCIA,
  ETIQUETA_RESULTADO,
  PASOS,
  PREFERENCIAS,
  RESULTADOS,
  UMBRALES_VITALES,
  clasificarVital,
  filasAccesibilidad,
  filasEmbudoCaptura,
  filasErrores,
  filasReparto,
  filasVerificacion,
  filasVisitas,
  filasVistas,
  filasVitales,
  formatearVital,
  nombreRuta,
  opcionEmbudoCaptura,
  opcionVisitas,
  opcionVistas,
  resumenUso,
  usoVacio,
} from './uso.logica';

/** Formato real de la base: el ejemplo válido del contrato (tres días, 57 visitas que permitieron la medición). */
const D = usoValido.value as MetricasUsoV1;
const con = (cambios: Partial<MetricasUsoV1>): MetricasUsoV1 => ({ ...D, ...cambios });
type Opcion = Record<string, unknown> & { series: { data: unknown[] }[]; yAxis: { data: unknown[] } };

describe('uso de la app', () => {
  it('aviso de medición opcional y estado vacío sin visitas', () => {
    expect(AVISO_MEDICION).toMatch(/solo cuenta las visitas que permitieron la medición/i);
    expect(usoVacio(D)).toBe(false);
    expect(usoVacio(con({ visitas: { ...D.visitas, total: 0 } }))).toBe(true);
  });

  it('los umbrales publicados son los mismos de la biblioteca web-vitals que mide en la PWA', () => {
    expect(UMBRALES_VITALES).toEqual({ LCP: LCPThresholds, INP: INPThresholds, CLS: CLSThresholds, FCP: FCPThresholds, TTFB: TTFBThresholds });
    expect(UMBRALES_VITALES).toEqual({ LCP: [2500, 4000], INP: [200, 500], CLS: [0.1, 0.25], FCP: [1800, 3000], TTFB: [800, 1800] });
  });

  it('clasifica cada p75 con la regla de web-vitals: bueno hasta el primer umbral, deficiente por encima del segundo', () => {
    expect(clasificarVital('LCP', 2500)).toBe('bueno');
    expect(clasificarVital('LCP', 2501)).toBe('mejorable');
    expect(clasificarVital('LCP', 4000)).toBe('mejorable');
    expect(clasificarVital('LCP', 4001)).toBe('deficiente');
    expect(clasificarVital('CLS', 0.04)).toBe('bueno');
    expect(clasificarVital('CLS', 0.3)).toBe('deficiente');
    expect(clasificarVital('INP', 168)).toBe('bueno');
    expect(formatearVital('LCP', 2140.5)).toBe('2.141 ms');
    expect(formatearVital('CLS', 0.04)).toBe('0,04');
    expect(Object.values(ETIQUETA_CLASE_VITAL)).toEqual(['Bueno', 'Necesita mejorar', 'Deficiente']);
  });

  it('una fila de vitales por métrica y ruta con su umbral y la clasificación en texto', () => {
    const filas = filasVitales(D);
    expect(filas.map((f) => f.metrica.slice(0, 4).trim())).toEqual(['LCP', 'INP', 'CLS', 'FCP', 'TTFB']);
    expect(filas[0]).toEqual({ ruta: 'Inicio (/)', metrica: 'LCP (mayor elemento visible)', p75: '2.141 ms', umbral: '2.500 ms', clase: 'Bueno', n: 48, claseVital: 'bueno' });
    expect(filas[1]).toMatchObject({ ruta: 'Reportar (/reportar)', p75: '168 ms', clase: 'Bueno' });
    const lento = filasVitales(con({ vitales: [{ metrica: 'TTFB', ruta: 'otra', p75: 2000, n: 3 }] }));
    expect(lento[0]).toMatchObject({ ruta: 'Otras rutas', clase: 'Deficiente', claseVital: 'deficiente' });
  });

  it('visitas por día con su línea y reparto por plataforma, modo y pantalla', () => {
    expect(filasVisitas(D).map((f) => f['visitas'])).toEqual([18, 22, 17]);
    const opcionDia = opcionVisitas(D) as Opcion;
    expect(opcionDia['legend']).toEqual({ show: false });
    expect(opcionDia.series[0]?.data).toEqual([18, 22, 17]);
    const reparto = filasReparto(D);
    expect(reparto).toHaveLength(9);
    expect(reparto[0]).toMatchObject({ dimension: 'Plataforma', valor: 'Android', visitas: 38 });
    expect(formatearCelda(reparto[0]?.['proporcion'], 'porcentaje')).toBe('66,7 %');
    expect(reparto.filter((f) => f['dimension'] === 'Modo').map((f) => f['visitas'])).toEqual([21, 36]);
    expect(filasReparto(con({ visitas: { ...D.visitas, total: 0 } })).every((f) => f['proporcion'] === null)).toBe(true);
  });

  it('vistas por ruta de mayor a menor (la gráfica horizontal de menor a mayor), con el patrón, nunca un identificador', () => {
    const filas = filasVistas(D);
    expect(filas[0]).toEqual({ ruta: 'Inicio (/)', n: 61 });
    expect(filas.at(-1)).toEqual({ ruta: 'Otras rutas', n: 2 });
    expect(filas.some((f) => String(f['ruta']).includes('/mis-reportes/:id'))).toBe(true);
    const opcion = opcionVistas(D) as Opcion;
    expect(opcion['legend']).toEqual({ show: false });
    expect(opcion.yAxis.data.at(-1)).toBe('Inicio');
    expect(opcion.series[0]?.data.at(-1)).toBe(61);
    expect(nombreRuta('/mis-reportes/:id')).toBe('Detalle de un reporte (/mis-reportes/:id)');
  });

  it('embudo de la captura con los diez pasos en su orden; un paso ausente vale 0', () => {
    const filas = filasEmbudoCaptura(D);
    expect(filas.map((f) => f['paso'])).toEqual(PASOS.map((p) => ETIQUETA_PASO[p]));
    expect(filas.map((f) => f['visitas'])).toEqual([30, 27, 24, 2, 22, 14, 7, 17, 4, 20]);
    expect(filasEmbudoCaptura(con({ embudo_captura: [{ paso: 'abrir', visitas: 3 }] })).map((f) => f['visitas'])).toEqual([3, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const opcion = opcionEmbudoCaptura(D) as Opcion;
    expect(opcion['legend']).toEqual({ show: false });
    expect(opcion.series[0]?.data).toEqual([30, 27, 24, 2, 22, 14, 7, 17, 4, 20]);
  });

  it('errores por código de mayor a menor, adopción de accesibilidad (las nueve) y resultados de verificación (los cuatro)', () => {
    expect(filasErrores(D)).toEqual([
      { codigo: 'CAP-FALLO', n: 3 },
      { codigo: 'API-RED', n: 2 },
      { codigo: 'CON-RED', n: 1 },
    ]);
    expect(filasErrores(con({ errores: [{ codigo: 'VER-RED', n: 1 }, { codigo: 'ING-VAL', n: 1 }] })).map((f) => f['codigo'])).toEqual(['ING-VAL', 'VER-RED']);
    const accesibilidad = filasAccesibilidad(D);
    expect(accesibilidad.map((f) => f['preferencia'])).toEqual(PREFERENCIAS.map((p) => ETIQUETA_PREFERENCIA[p]));
    expect(accesibilidad[0]).toMatchObject({ visitas: 6 });
    expect(accesibilidad.at(-1)).toMatchObject({ preferencia: 'Lectura en voz', visitas: 0 });
    expect(filasAccesibilidad(con({ visitas: { ...D.visitas, total: 0 } }))[0]?.['proporcion']).toBeNull();
    expect(filasVerificacion(D)).toEqual(RESULTADOS.map((r) => ({ resultado: ETIQUETA_RESULTADO[r], n: { integra: 8, alterada: 0, no_encontrado: 1, error: 0 }[r] })));
  });

  it('resumen del periodo con el número de visitas', () => {
    expect(resumenUso(D)).toMatch(/^57 visitas del 25 (de )?sept?\.? al 27 (de )?sept?\.?$/);
    expect(resumenUso(con({ visitas: { ...D.visitas, total: 1 } }))).toMatch(/^1 visita del/);
  });
});
