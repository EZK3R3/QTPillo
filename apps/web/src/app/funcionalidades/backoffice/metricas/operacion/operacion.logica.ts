import type { MetricasOperacionV1, PorEstado } from '@contratos/generated/ts/metricas_operacion.v1';
import type { EChartsCoreOption } from 'echarts/core';

import { estiloSerieBarra, type PaletaGraficas } from '../../../../compartido/graficas/tema-graficas';
import type { ColumnaTabla, FilaTabla } from '../../../../compartido/graficas/tabla-datos.component';
import { formatearNumero } from '../../../../compartido/ui/formato-es-co';
import { fraccion, sufijoNPequeno, type Fraccion } from '../estadistica.logica';
import type { OrigenDato } from '../metricas.logica';
import { formatearDia, formatearDuracion, problemaRango, type ProblemaRango, type RangoFechas } from '../periodo.logica';

/**
 * Lógica pura de la pestaña Operación de `/backoffice/metricas` sobre `metricas_operacion.v1`: tarjetas, volumen por
 * día, embudo, tiempos p50/p95, cola, mapa 7×24, bandas × acción, concordancia, plataformas, integridad y custodia.
 * Un solo origen por respuesta (DA-12): `simulado` se etiqueta y los reportes sin origen van aparte (DA-67). Sin
 * Angular ni red; los tipos salen del contrato generado.
 */

export type MetricasOperacion = MetricasOperacionV1;
export type Estado = keyof PorEstado;
export type Banda = MetricasOperacionV1['bandas_decision'][number]['banda'];
export type Accion = MetricasOperacionV1['bandas_decision'][number]['accion'];
export type Plataforma = MetricasOperacionV1['plataformas'][number]['plataforma'];
export type Via = MetricasOperacionV1['plataformas'][number]['via'];

export interface FiltroOperacion {
  readonly origen: OrigenDato;
  readonly rango: RangoFechas;
  /** Código DANE; `null` = todas las ciudades. */
  readonly ciudadId: string | null;
}

/** Lo que la base rechazaría del filtro, antes de llamarla; `null` si se puede consultar. */
export function problemaFiltro(filtro: FiltroOperacion): ProblemaRango | 'ciudad' | null {
  if (filtro.ciudadId !== null && !/^[0-9]{5}$/.test(filtro.ciudadId)) return 'ciudad';
  return problemaRango(filtro.rango);
}

/** Sin reportes del origen ni reportes sin origen en el rango: la pestaña muestra un estado vacío, nunca ceros. */
export function operacionVacia(d: MetricasOperacion): boolean {
  return d.embudo.recibidos === 0 && d.sin_origen.reportes === 0;
}

const entero = (n: number): string => formatearNumero(n, 0);

// ── Tarjetas ─────────────────────────────────────────────────────────────────────────────────

export interface TarjetaOperacion {
  readonly testid: string;
  readonly titulo: string;
  readonly valor: string;
  readonly detalle: string;
}

/** «X de Y» con el reparto: sin porcentajes sueltos (cada cifra con su total). */
export function textoDeTotal(parte: number, total: number): string {
  return `${entero(parte)} de ${entero(total)}`;
}

export function tarjetasOperacion(d: MetricasOperacion): TarjetaOperacion[] {
  const e = d.embudo;
  const decididos = e.aprobados + e.rechazados + e.devueltos + e.duplicados;
  return [
    { testid: 'op-recibidos', titulo: 'Reportes recibidos', valor: entero(e.recibidos), detalle: `${entero(e.analizados)} analizados` },
    { testid: 'op-en-revision', titulo: 'Esperan una decisión', valor: entero(e.en_revision), detalle: `${entero(decididos)} ya decididos` },
    { testid: 'op-aprobados', titulo: 'Aprobados', valor: entero(e.aprobados), detalle: `${entero(e.rechazados)} rechazados · ${entero(e.devueltos)} devueltos` },
    { testid: 'op-descartados', titulo: 'No verificables', valor: entero(e.descartados), detalle: `${entero(e.duplicados)} duplicados · ${entero(e.error_analisis)} con error de análisis` },
    {
      testid: 'op-cola',
      titulo: 'Cola de análisis',
      valor: entero(d.cola.pendientes),
      detalle: `${entero(d.cola.en_proceso)} en proceso · la más antigua espera ${formatearDuracion(d.cola.mas_antigua_s)}`,
    },
    {
      testid: 'op-integridad',
      titulo: 'Expedientes íntegros',
      valor: textoDeTotal(d.integridad.integros, d.integridad.expedientes),
      detalle: 'Cadena de custodia verificada en el rango',
    },
  ];
}

// ── Volumen por día ──────────────────────────────────────────────────────────────────────────

export const ESTADOS: readonly Estado[] = [
  'recibido',
  'en_analisis',
  'error_analisis',
  'descartado',
  'en_revision',
  'aprobado',
  'rechazado',
  'devuelto',
  'duplicado',
  'purgado',
];

export const ETIQUETA_ESTADO: Readonly<Record<Estado, string>> = {
  recibido: 'Recibido',
  en_analisis: 'En análisis',
  error_analisis: 'Error de análisis',
  descartado: 'No verificable',
  en_revision: 'En revisión',
  aprobado: 'Aprobado',
  rechazado: 'Rechazado',
  devuelto: 'Devuelto',
  duplicado: 'Duplicado',
  purgado: 'Purgado',
};

export const COLUMNAS_VOLUMEN: readonly ColumnaTabla[] = [
  { clave: 'dia', etiqueta: 'Día' },
  { clave: 'total', etiqueta: 'Total', formato: 'entero' },
  ...ESTADOS.map((estado): ColumnaTabla => ({ clave: estado, etiqueta: ETIQUETA_ESTADO[estado], formato: 'entero' })),
];

export function filasVolumen(d: MetricasOperacion): FilaTabla[] {
  return d.volumen.map((v) => ({ dia: formatearDia(v.dia), total: v.total, ...v.por_estado }));
}

/** Línea de reportes recibidos por día (también los días sin reportes, como los trae la base). */
export function opcionVolumen(d: MetricasOperacion): EChartsCoreOption {
  return {
    // Serie única: la leyenda es redundante con el figcaption y se suprime (evita el solape sobre el cero).
    legend: { show: false },
    xAxis: { type: 'category', data: d.volumen.map((v) => formatearDia(v.dia)) },
    yAxis: { type: 'value', minInterval: 1 },
    tooltip: { trigger: 'axis' },
    series: [{ name: 'Reportes recibidos', type: 'line', data: d.volumen.map((v) => v.total) }],
  };
}

// ── Embudo ───────────────────────────────────────────────────────────────────────────────────

type ClavePasoEmbudo = 'recibidos' | 'analizados' | 'persona' | 'decision';

/**
 * Pasos sucesivos del recorrido (cada uno contenido en el anterior): recibidos, analizados, los que llegan a una persona
 * (en revisión, aprobados, rechazados o devueltos) y los que ya tienen decisión (aprobados, rechazados o devueltos). Los
 * duplicados no entran: esta fuente no dice si los marcó la IA o una persona.
 */
export const PASOS_EMBUDO: readonly { readonly clave: ClavePasoEmbudo; readonly etiqueta: string }[] = [
  { clave: 'recibidos', etiqueta: 'Recibidos' },
  { clave: 'analizados', etiqueta: 'Analizados' },
  { clave: 'persona', etiqueta: 'Llegan a una persona' },
  { clave: 'decision', etiqueta: 'Con decisión (sin duplicados)' },
];

export interface PasoEmbudo {
  readonly clave: ClavePasoEmbudo;
  readonly etiqueta: string;
  readonly n: number;
  /** n del paso sobre el anterior; `null` en el primero o si el anterior es 0. */
  readonly conversion: number | null;
  /** La conversión como proporción «x de n» con su IC de Wilson (DA-79); `null` en el primero. */
  readonly conversionFraccion: Fraccion | null;
  /** n del paso sobre los recibidos; `null` sin recibidos. */
  readonly sobreRecibidos: number | null;
}

export function pasosEmbudo(d: MetricasOperacion): PasoEmbudo[] {
  const e = d.embudo;
  const decision = e.aprobados + e.rechazados + e.devueltos;
  const valores: Readonly<Record<ClavePasoEmbudo, number>> = { recibidos: e.recibidos, analizados: e.analizados, persona: e.en_revision + decision, decision };
  let anterior: number | null = null;
  return PASOS_EMBUDO.map((p) => {
    const n = valores[p.clave];
    const conversion = anterior !== null && anterior > 0 ? n / anterior : null;
    const conversionFraccion = anterior === null ? null : fraccion(n, anterior);
    anterior = n;
    return { ...p, n, conversion, conversionFraccion, sobreRecibidos: e.recibidos > 0 ? n / e.recibidos : null };
  });
}

export const COLUMNAS_EMBUDO: readonly ColumnaTabla[] = [
  { clave: 'paso', etiqueta: 'Paso' },
  { clave: 'n', etiqueta: 'Reportes', formato: 'entero' },
  { clave: 'conversion', etiqueta: 'Del paso anterior', formato: 'porcentaje' },
  { clave: 'conversion_ic', etiqueta: 'Del paso anterior · x de n · IC 95 % (Wilson)' },
  { clave: 'proporcion', etiqueta: 'Sobre los recibidos', formato: 'porcentaje' },
];

/** «19 de 24 · IC 95 %: 59,5 %–90,8 % · n pequeño»; sin base, «No calculable (n = 0)»; el primer paso, `null`. */
export function textoConversion(f: Fraccion | null): string | null {
  if (!f) return null;
  if (f.valor === null || !f.ic95) return f.texto;
  return `${f.texto} · IC 95 %: ${formatearNumero(f.ic95.bajo * 100, 1)} %–${formatearNumero(f.ic95.alto * 100, 1)} %${sufijoNPequeno(f)}`;
}

/**
 * Cada paso con su n, la conversión desde el anterior (valor y, en su columna, x de n con el IC de Wilson y el chip «n
 * pequeño» en texto) y la proporción sobre los recibidos («—» si no hay base).
 */
export function filasEmbudo(d: MetricasOperacion): FilaTabla[] {
  return pasosEmbudo(d).map((p) => ({
    paso: p.etiqueta,
    n: p.n,
    conversion: p.conversion,
    conversion_ic: textoConversion(p.conversionFraccion),
    proporcion: p.sobreRecibidos,
  }));
}

/** Rótulo directo de un paso: su n y, desde el segundo, «x de n · 79,2 %» del anterior (con « · n pequeño» si aplica). */
function rotuloEmbudo(p: PasoEmbudo): string {
  const f = p.conversionFraccion;
  if (!f || f.valor === null) return entero(p.n);
  return `${f.texto} · ${formatearNumero(f.valor * 100, 1)} % del anterior${sufijoNPequeno(f)}`;
}

/** Lo que sale del recorrido antes de una persona y lo que sigue esperando, en una frase. */
export function salidasEmbudo(d: MetricasOperacion): string {
  const e = d.embudo;
  return (
    `Salen antes de una persona: ${entero(e.descartados)} no verificables, ${entero(e.duplicados)} duplicados (por la IA o por una persona: ` +
    `esta fuente no lo distingue) y ${entero(e.error_analisis)} con error de análisis. ${entero(e.en_revision)} siguen esperando una decisión.`
  );
}

/** Pasos de la rampa secuencial (`--qx-mapa-sec-6..3`, índices 5..2): todos con contraste ≥ 3:1 en claro y oscuro. */
const RAMPA_EMBUDO = [5, 4, 3, 2] as const;

/**
 * Barras horizontales en el orden del recorrido con una rampa ordinal de un tono, y la conversión desde el paso anterior
 * como etiqueta directa (el primero solo lleva su n). La etiqueta va en el color del texto, nunca en el de la barra.
 */
export function opcionEmbudo(d: MetricasOperacion, paleta: Pick<PaletaGraficas, 'secuencial' | 'texto'>): EChartsCoreOption {
  const pasos = pasosEmbudo(d);
  return {
    // Serie única: la leyenda es redundante con el figcaption y se suprime.
    legend: { show: false },
    grid: { left: 8, right: 8, top: 8, bottom: 8, containLabel: true },
    xAxis: { type: 'value', minInterval: 1, name: 'Reportes' },
    yAxis: { type: 'category', inverse: true, data: pasos.map((p) => p.etiqueta) },
    tooltip: { trigger: 'axis' },
    series: [
      {
        name: 'Reportes',
        type: 'bar',
        ...estiloSerieBarra(true),
        label: { show: true, position: 'right', color: paleta.texto },
        data: pasos.map((p, i) => ({
          value: p.n,
          itemStyle: { color: paleta.secuencial[RAMPA_EMBUDO[i]!] },
          label: { formatter: rotuloEmbudo(p) },
        })),
      },
    ],
  };
}

// ── Tiempos ──────────────────────────────────────────────────────────────────────────────────

type ClaveTiempo = keyof MetricasOperacionV1['tiempos'];

export const TRAMOS: readonly { readonly clave: ClaveTiempo; readonly etiqueta: string }[] = [
  { clave: 'captura_recepcion', etiqueta: 'De la captura a la recepción' },
  { clave: 'recepcion_analisis', etiqueta: 'De la recepción al análisis' },
  { clave: 'recepcion_decision', etiqueta: 'De la recepción a la primera decisión' },
];

export const COLUMNAS_TIEMPOS: readonly ColumnaTabla[] = [
  { clave: 'tramo', etiqueta: 'Tramo' },
  { clave: 'p50', etiqueta: 'p50' },
  { clave: 'p95', etiqueta: 'p95' },
  { clave: 'n', etiqueta: 'Pares medidos', formato: 'entero' },
];

export function filasTiempos(d: MetricasOperacion): FilaTabla[] {
  return TRAMOS.map((t) => {
    const tiempo = d.tiempos[t.clave];
    return { tramo: t.etiqueta, p50: formatearDuracion(tiempo.p50_s), p95: formatearDuracion(tiempo.p95_s), n: tiempo.n };
  });
}

// ── Mapa 7×24 ────────────────────────────────────────────────────────────────────────────────

export const DIAS_SEMANA: readonly string[] = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
export const HORAS: readonly number[] = Array.from({ length: 24 }, (_, h) => h);

/** Matriz [día 0..6][hora 0..23] con los reportes de cada celda; una celda ausente vale 0. */
export function matrizHoraria(d: MetricasOperacion): number[][] {
  const matriz = DIAS_SEMANA.map(() => HORAS.map(() => 0));
  for (const celda of d.mapa_horario) {
    const fila = matriz[celda.dia_semana - 1];
    if (fila && celda.hora >= 0 && celda.hora < 24) fila[celda.hora] = celda.n;
  }
  return matriz;
}

export const COLUMNAS_MAPA_HORARIO: readonly ColumnaTabla[] = [
  { clave: 'dia', etiqueta: 'Día' },
  ...HORAS.map((h): ColumnaTabla => ({ clave: `h${h}`, etiqueta: `${h} h`, formato: 'entero' })),
  { clave: 'total', etiqueta: 'Total', formato: 'entero' },
];

export function filasMapaHorario(d: MetricasOperacion): FilaTabla[] {
  return matrizHoraria(d).map((fila, i) => {
    const celdas: Record<string, number | string> = { dia: DIAS_SEMANA[i] ?? '' };
    for (const [h, n] of fila.entries()) celdas[`h${h}`] = n;
    celdas['total'] = fila.reduce((a, b) => a + b, 0);
    return celdas;
  });
}

/**
 * Mapa de calor día de la semana × hora (Bogotá) con `visualMap` continuo sobre la paleta secuencial de tokens. Las
 * celdas en cero van en el color más cercano al fondo. El decal de `aria` se apaga: una serie continua no gana nada con
 * un patrón encima del color.
 */
export function opcionMapaHorario(d: MetricasOperacion, paleta: Pick<PaletaGraficas, 'secuencial' | 'textoSecundario'>): EChartsCoreOption {
  const matriz = matrizHoraria(d);
  const datos = matriz.flatMap((fila, dia) => fila.map((n, hora) => [hora, dia, n]));
  const maximo = Math.max(1, ...matriz.flat());
  return {
    aria: { enabled: true, decal: { show: false } },
    grid: { left: 8, right: 8, top: 16, bottom: 56, containLabel: true },
    xAxis: { type: 'category', data: HORAS.map((h) => `${h} h`), splitArea: { show: true } },
    yAxis: { type: 'category', data: [...DIAS_SEMANA], inverse: true, splitArea: { show: true } },
    visualMap: {
      type: 'continuous',
      min: 0,
      max: maximo,
      calculable: false,
      orient: 'horizontal',
      left: 'center',
      bottom: 0,
      text: [`${entero(maximo)} reportes`, '0'],
      textStyle: { color: paleta.textoSecundario },
      inRange: { color: [...paleta.secuencial] },
    },
    tooltip: { position: 'top' },
    series: [{ name: 'Reportes', type: 'heatmap', data: datos, emphasis: { disabled: true } }],
  };
}

// ── Bandas × acción ──────────────────────────────────────────────────────────────────────────

export const BANDAS: readonly Banda[] = ['aceptar', 'revisar', 'descartar', 'sin_score'];
export const ACCIONES: readonly Accion[] = ['aprobar', 'rechazar', 'devolver', 'marcar_duplicado', 'sin_decision'];

export const ETIQUETA_BANDA: Readonly<Record<Banda, string>> = {
  aceptar: 'Banda aceptar',
  revisar: 'Banda revisar',
  descartar: 'Banda descartar',
  sin_score: 'Sin score',
};

export const ETIQUETA_ACCION: Readonly<Record<Accion, string>> = {
  aprobar: 'Aprobado',
  rechazar: 'Rechazado',
  devolver: 'Devuelto',
  marcar_duplicado: 'Duplicado',
  sin_decision: 'Sin decisión',
};

export const COLUMNAS_BANDAS: readonly ColumnaTabla[] = [
  { clave: 'banda', etiqueta: 'Banda del score' },
  ...ACCIONES.map((a): ColumnaTabla => ({ clave: a, etiqueta: ETIQUETA_ACCION[a], formato: 'entero' })),
  { clave: 'total', etiqueta: 'Total', formato: 'entero' },
];

/** Cruce banda del score vigente × acción de la última decisión humana; un par ausente vale 0. */
export function filasBandas(d: MetricasOperacion): FilaTabla[] {
  return BANDAS.map((banda) => {
    const fila: Record<string, number | string> = { banda: ETIQUETA_BANDA[banda] };
    let total = 0;
    for (const accion of ACCIONES) {
      const n = d.bandas_decision.find((b) => b.banda === banda && b.accion === accion)?.n ?? 0;
      fila[accion] = n;
      total += n;
    }
    fila['total'] = total;
    return fila;
  });
}

// ── Concordancia, plataformas, custodia ──────────────────────────────────────────────────────

export const COLUMNAS_CONCORDANCIA: readonly ColumnaTabla[] = [
  { clave: 'resultado', etiqueta: 'Código de la aprobación' },
  { clave: 'n', etiqueta: 'Aprobaciones', formato: 'entero' },
  { clave: 'proporcion', etiqueta: 'Sobre el total', formato: 'porcentaje' },
];

/** Aprobaciones según el código de la IA que la decisión tuvo a la vista frente al confirmado por la persona. */
export function filasConcordancia(d: MetricasOperacion): FilaTabla[] {
  const c = d.concordancia;
  const proporcion = (n: number) => (c.n > 0 ? n / c.n : null);
  return [
    { resultado: 'Coincide con la propuesta de la IA', n: c.coincide, proporcion: proporcion(c.coincide) },
    { resultado: 'La persona corrigió el código', n: c.corregido, proporcion: proporcion(c.corregido) },
    { resultado: 'Sin propuesta de la IA', n: c.sin_propuesta, proporcion: proporcion(c.sin_propuesta) },
    { resultado: 'Total', n: c.n, proporcion: c.n > 0 ? 1 : null },
  ];
}

export const PLATAFORMAS: readonly Plataforma[] = ['android', 'ios', 'escritorio', 'otra', 'desconocida'];
export const VIAS: readonly Via[] = ['live', 'galeria', 'desconocido'];

export const ETIQUETA_PLATAFORMA: Readonly<Record<Plataforma, string>> = {
  android: 'Android',
  ios: 'iOS',
  escritorio: 'Escritorio',
  otra: 'Otra',
  desconocida: 'Sin dato',
};

export const ETIQUETA_VIA: Readonly<Record<Via, string>> = { live: 'Cámara en vivo', galeria: 'Galería (demo)', desconocido: 'Sin dato' };

export const COLUMNAS_PLATAFORMAS: readonly ColumnaTabla[] = [
  { clave: 'plataforma', etiqueta: 'Plataforma' },
  ...VIAS.map((v): ColumnaTabla => ({ clave: v, etiqueta: ETIQUETA_VIA[v], formato: 'entero' })),
  { clave: 'total', etiqueta: 'Total', formato: 'entero' },
];

/** Reportes por plataforma del dispositivo y vía de captura; filas sin reportes se omiten. */
export function filasPlataformas(d: MetricasOperacion): FilaTabla[] {
  return PLATAFORMAS.flatMap((plataforma) => {
    const fila: Record<string, number | string> = { plataforma: ETIQUETA_PLATAFORMA[plataforma] };
    let total = 0;
    for (const via of VIAS) {
      const n = d.plataformas.find((p) => p.plataforma === plataforma && p.via === via)?.n ?? 0;
      fila[via] = n;
      total += n;
    }
    fila['total'] = total;
    return total > 0 ? [fila] : [];
  });
}

export const COLUMNAS_CUSTODIA: readonly ColumnaTabla[] = [
  { clave: 'elemento', etiqueta: 'Elemento' },
  { clave: 'estado', etiqueta: 'Estado' },
  { clave: 'n', etiqueta: 'Cantidad', formato: 'entero' },
];

export function filasCustodia(d: MetricasOperacion): FilaTabla[] {
  const { sellos, firmas } = d.custodia;
  return [
    { elemento: 'Sellos de tiempo', estado: 'Confirmados', n: sellos.confirmado },
    { elemento: 'Sellos de tiempo', estado: 'Pendientes', n: sellos.pendiente },
    { elemento: 'Sellos de tiempo', estado: 'Fallidos', n: sellos.fallido },
    { elemento: 'Firmas de decisiones', estado: 'Firmadas', n: firmas.firmadas },
    { elemento: 'Firmas de decisiones', estado: 'Pendientes de firma', n: firmas.pendientes },
  ];
}

/** Expedientes con la cadena rota: cualquier número mayor que cero es un fallo, no una estadística. */
export function expedientesAlterados(d: MetricasOperacion): number {
  return Math.max(0, d.integridad.expedientes - d.integridad.integros);
}

export const ETIQUETA_CONSUMIDOR: Readonly<Record<MetricasOperacionV1['cola']['consumidor'], string>> = {
  worker: 'worker (datos reales)',
  simulador: 'simulador (datos simulados)',
};

/** Resumen del periodo para la cabecera de la pestaña: fechas, ciudad y hora de cálculo. */
export function resumenPeriodo(d: MetricasOperacion, nombreCiudad: string | null): string {
  const ciudad = d.ciudad_id === null ? 'todas las ciudades' : (nombreCiudad ?? d.ciudad_id);
  return `Del ${formatearDia(d.desde)} al ${formatearDia(d.hasta)} · ${ciudad}`;
}
