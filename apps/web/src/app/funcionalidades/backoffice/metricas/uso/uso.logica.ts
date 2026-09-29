import type { Metrica, MetricasUsoV1, Paso, Preferencia, Resultado, Ruta } from '@contratos/generated/ts/metricas_uso.v1';
import type { EChartsCoreOption } from 'echarts/core';

import type { ColumnaTabla, FilaTabla } from '../../../../compartido/graficas/tabla-datos.component';
import { formatearNumero } from '../../../../compartido/ui/formato-es-co';
import { formatearDia } from '../periodo.logica';

/**
 * Lógica pura de la pestaña «Uso de la app» de `/backoffice/metricas` sobre `metricas_uso.v1`: solo las visitas que
 * permitieron la medición (una visita es una carga de la app, no una persona). Visitas por día y su reparto, vistas por
 * patrón de ruta, embudo de la captura, Web Vitals p75 por ruta clasificados con los umbrales publicados, errores de la
 * interfaz, adopción de las preferencias de accesibilidad y resultados de `/verificar`. Sin Angular ni red.
 */

export type MetricasUso = MetricasUsoV1;
export type ClaseVital = 'bueno' | 'mejorable' | 'deficiente';

export const AVISO_MEDICION = 'Solo cuenta las visitas que permitieron la medición anónima. Una visita es una carga de la app, no una persona.';

export function usoVacio(d: MetricasUso): boolean {
  return d.visitas.total === 0;
}

const entero = (n: number): string => formatearNumero(n, 0);

// ── Etiquetas ────────────────────────────────────────────────────────────────────────────────

export const ETIQUETA_RUTA: Readonly<Record<Ruta, string>> = {
  '/': 'Inicio',
  '/reportar': 'Reportar',
  '/mis-reportes': 'Mis reportes',
  '/mis-reportes/:id': 'Detalle de un reporte',
  '/mis-reportes/:id/comprobante': 'Comprobante de un reporte',
  '/mi-cuenta': 'Mi cuenta',
  '/infracciones': 'Infracciones',
  '/infracciones/pico-y-placa': 'Pico y placa',
  '/infracciones/transparencia': 'Así cuidamos tu reporte',
  '/verificar': 'Verificar',
  '/verificar/:expediente': 'Verificación de un expediente',
  '/privacidad': 'Centro de privacidad',
  '/privacidad/politica': 'Política de privacidad',
  '/terminos': 'Términos y condiciones',
  '/derechos-de-autor': 'Derechos de autor',
  '/accesibilidad': 'Accesibilidad',
  '/como-funciona': 'Cómo funciona',
  '/transparencia': 'Transparencia',
  '/contacto': 'Contacto y PQRSD',
  '/mapa-del-sitio': 'Mapa del sitio',
  otra: 'Otras rutas',
};

export const PASOS: readonly Paso[] = [
  'abrir',
  'aviso_aceptado',
  'camara_concedida',
  'camara_denegada',
  'foto_tomada',
  'vehiculo_detector',
  'vehiculo_manual',
  'envio_directo',
  'envio_en_cola',
  'envio_confirmado',
];

export const ETIQUETA_PASO: Readonly<Record<Paso, string>> = {
  abrir: 'Abrió la captura',
  aviso_aceptado: 'Aceptó el aviso',
  camara_concedida: 'Permitió la cámara',
  camara_denegada: 'Bloqueó la cámara',
  foto_tomada: 'Tomó una foto',
  vehiculo_detector: 'Marcó el vehículo con el detector',
  vehiculo_manual: 'Marcó el vehículo a mano',
  envio_directo: 'Envió en línea',
  envio_en_cola: 'Quedó en cola',
  envio_confirmado: 'La base confirmó el envío',
};

export const PREFERENCIAS: readonly Preferencia[] = [
  'texto_grande',
  'texto_muy_grande',
  'texto_maximo',
  'contraste_alto',
  'espaciado_amplio',
  'enlaces_subrayados',
  'movimiento_reducido',
  'lectura_facil',
  'lector_voz',
];

export const ETIQUETA_PREFERENCIA: Readonly<Record<Preferencia, string>> = {
  texto_grande: 'Texto grande',
  texto_muy_grande: 'Texto muy grande',
  texto_maximo: 'Texto máximo',
  contraste_alto: 'Alto contraste',
  espaciado_amplio: 'Espaciado amplio',
  enlaces_subrayados: 'Enlaces subrayados',
  movimiento_reducido: 'Movimiento reducido',
  lectura_facil: 'Lectura fácil',
  lector_voz: 'Lectura en voz',
};

export const RESULTADOS: readonly Resultado[] = ['integra', 'alterada', 'no_encontrado', 'error'];

export const ETIQUETA_RESULTADO: Readonly<Record<Resultado, string>> = {
  integra: 'Cadena íntegra',
  alterada: 'Cadena alterada',
  no_encontrado: 'Expediente no encontrado',
  error: 'Error al consultar',
};

export const METRICAS: readonly Metrica[] = ['LCP', 'INP', 'CLS', 'FCP', 'TTFB'];

export const ETIQUETA_METRICA_VITAL: Readonly<Record<Metrica, string>> = {
  LCP: 'LCP (mayor elemento visible)',
  INP: 'INP (respuesta a la interacción)',
  CLS: 'CLS (estabilidad visual)',
  FCP: 'FCP (primer contenido)',
  TTFB: 'TTFB (primer byte)',
};

/** «Detalle de un reporte (/mis-reportes/:id)»: la etiqueta y el patrón que mide la app. */
export function nombreRuta(ruta: Ruta): string {
  return ruta === 'otra' ? ETIQUETA_RUTA.otra : `${ETIQUETA_RUTA[ruta]} (${ruta})`;
}

// ── Web Vitals ───────────────────────────────────────────────────────────────────────────────

/**
 * Umbrales publicados de Web Vitals sobre el percentil 75: «bueno» hasta el primero, «deficiente» por encima del
 * segundo (LCP 2,5 s y 4 s; INP 200 ms y 500 ms; CLS 0,1 y 0,25; FCP 1,8 s y 3 s; TTFB 0,8 s y 1,8 s). Fuente: web.dev
 * (artículos «lcp», «inp», «cls», «fcp» y «ttfb», consultados el 2026-09-27) y las constantes `LCPThresholds`,
 * `INPThresholds`, `CLSThresholds`, `FCPThresholds` y `TTFBThresholds` de `web-vitals` 6.2.2, la biblioteca que mide en
 * la PWA; la spec las compara.
 */
export const UMBRALES_VITALES: Readonly<Record<Metrica, readonly [number, number]>> = {
  LCP: [2500, 4000],
  INP: [200, 500],
  CLS: [0.1, 0.25],
  FCP: [1800, 3000],
  TTFB: [800, 1800],
};

export const ETIQUETA_CLASE_VITAL: Readonly<Record<ClaseVital, string>> = {
  bueno: 'Bueno',
  mejorable: 'Necesita mejorar',
  deficiente: 'Deficiente',
};

/** Clasificación de un p75 con la misma regla de `web-vitals` (`value > umbral`). */
export function clasificarVital(metrica: Metrica, p75: number): ClaseVital {
  const [bueno, deficiente] = UMBRALES_VITALES[metrica];
  if (p75 > deficiente) return 'deficiente';
  return p75 > bueno ? 'mejorable' : 'bueno';
}

/** «2.141 ms» o, para CLS (sin unidad), «0,04». */
export function formatearVital(metrica: Metrica, valor: number): string {
  return metrica === 'CLS' ? formatearNumero(valor, 2) : `${formatearNumero(valor, 0)} ms`;
}

export const COLUMNAS_VITALES: readonly ColumnaTabla[] = [
  { clave: 'ruta', etiqueta: 'Ruta' },
  { clave: 'metrica', etiqueta: 'Métrica' },
  { clave: 'p75', etiqueta: 'p75' },
  { clave: 'umbral', etiqueta: 'Bueno hasta' },
  { clave: 'clase', etiqueta: 'Resultado' },
  { clave: 'n', etiqueta: 'Mediciones', formato: 'entero' },
];

export interface FilaVital {
  readonly ruta: string;
  readonly metrica: string;
  readonly p75: string;
  readonly umbral: string;
  readonly clase: string;
  readonly n: number;
  /** Para el tono de la celda; el texto de `clase` dice lo mismo (el color nunca es la única señal). */
  readonly claseVital: ClaseVital;
}

/** Una fila por métrica y ruta, en el orden LCP, INP, CLS, FCP, TTFB y por ruta. */
export function filasVitales(d: MetricasUso): FilaVital[] {
  return [...d.vitales]
    .sort((a, b) => METRICAS.indexOf(a.metrica) - METRICAS.indexOf(b.metrica) || nombreRuta(a.ruta).localeCompare(nombreRuta(b.ruta), 'es'))
    .map((v) => {
      const clase = clasificarVital(v.metrica, v.p75);
      return {
        ruta: nombreRuta(v.ruta),
        metrica: ETIQUETA_METRICA_VITAL[v.metrica],
        p75: formatearVital(v.metrica, v.p75),
        umbral: formatearVital(v.metrica, UMBRALES_VITALES[v.metrica][0]),
        clase: ETIQUETA_CLASE_VITAL[clase],
        n: v.n,
        claseVital: clase,
      };
    });
}

// ── Visitas ──────────────────────────────────────────────────────────────────────────────────

export const COLUMNAS_VISITAS: readonly ColumnaTabla[] = [
  { clave: 'dia', etiqueta: 'Día' },
  { clave: 'visitas', etiqueta: 'Visitas', formato: 'entero' },
];

export function filasVisitas(d: MetricasUso): FilaTabla[] {
  return d.visitas.por_dia.map((v) => ({ dia: formatearDia(v.dia), visitas: v.visitas }));
}

export function opcionVisitas(d: MetricasUso): EChartsCoreOption {
  return {
    // Serie única: la leyenda es redundante con el figcaption y se suprime (evita el solape sobre el cero).
    legend: { show: false },
    xAxis: { type: 'category', data: d.visitas.por_dia.map((v) => formatearDia(v.dia)) },
    yAxis: { type: 'value', minInterval: 1 },
    tooltip: { trigger: 'axis' },
    series: [{ name: 'Visitas', type: 'line', data: d.visitas.por_dia.map((v) => v.visitas) }],
  };
}

const ETIQUETA_REPARTO = {
  plataforma: { android: 'Android', ios: 'iOS', escritorio: 'Escritorio', otra: 'Otra' },
  modo: { app: 'App instalada', navegador: 'Navegador' },
  pantalla: { movil: 'Móvil', tableta: 'Tableta', escritorio: 'Escritorio' },
} as const;

export const COLUMNAS_REPARTO: readonly ColumnaTabla[] = [
  { clave: 'dimension', etiqueta: 'Dimensión' },
  { clave: 'valor', etiqueta: 'Valor' },
  { clave: 'visitas', etiqueta: 'Visitas', formato: 'entero' },
  { clave: 'proporcion', etiqueta: 'Sobre el total', formato: 'porcentaje' },
];

/** Reparto de las visitas por plataforma, modo y pantalla, cada valor con su proporción sobre el total. */
export function filasReparto(d: MetricasUso): FilaTabla[] {
  const total = d.visitas.total;
  const fila = (dimension: string, valor: string, visitas: number): FilaTabla => ({ dimension, valor, visitas, proporcion: total > 0 ? visitas / total : null });
  const p = d.visitas.por_plataforma;
  const m = d.visitas.por_modo;
  const s = d.visitas.por_pantalla;
  return [
    fila('Plataforma', ETIQUETA_REPARTO.plataforma.android, p.android),
    fila('Plataforma', ETIQUETA_REPARTO.plataforma.ios, p.ios),
    fila('Plataforma', ETIQUETA_REPARTO.plataforma.escritorio, p.escritorio),
    fila('Plataforma', ETIQUETA_REPARTO.plataforma.otra, p.otra),
    fila('Modo', ETIQUETA_REPARTO.modo.app, m.app),
    fila('Modo', ETIQUETA_REPARTO.modo.navegador, m.navegador),
    fila('Pantalla', ETIQUETA_REPARTO.pantalla.movil, s.movil),
    fila('Pantalla', ETIQUETA_REPARTO.pantalla.tableta, s.tableta),
    fila('Pantalla', ETIQUETA_REPARTO.pantalla.escritorio, s.escritorio),
  ];
}

// ── Vistas por ruta y embudo de la captura ───────────────────────────────────────────────────

export const COLUMNAS_VISTAS: readonly ColumnaTabla[] = [
  { clave: 'ruta', etiqueta: 'Ruta' },
  { clave: 'n', etiqueta: 'Vistas', formato: 'entero' },
];

/** Vistas por patrón de ruta, de mayor a menor. */
export function filasVistas(d: MetricasUso): FilaTabla[] {
  return [...d.vistas].sort((a, b) => b.n - a.n).map((v) => ({ ruta: nombreRuta(v.ruta), n: v.n }));
}

export function opcionVistas(d: MetricasUso): EChartsCoreOption {
  const filas = [...d.vistas].sort((a, b) => a.n - b.n);
  return {
    // Serie única: la leyenda es redundante con el figcaption y se suprime (evita el solape sobre el cero).
    legend: { show: false },
    grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
    xAxis: { type: 'value', minInterval: 1 },
    yAxis: { type: 'category', data: filas.map((v) => ETIQUETA_RUTA[v.ruta]) },
    tooltip: { trigger: 'axis' },
    series: [{ name: 'Vistas', type: 'bar', data: filas.map((v) => v.n) }],
  };
}

export const COLUMNAS_EMBUDO_CAPTURA: readonly ColumnaTabla[] = [
  { clave: 'paso', etiqueta: 'Paso' },
  { clave: 'visitas', etiqueta: 'Visitas', formato: 'entero' },
];

/** Los diez pasos en su orden; un paso ausente vale 0. */
export function filasEmbudoCaptura(d: MetricasUso): FilaTabla[] {
  return PASOS.map((paso) => ({ paso: ETIQUETA_PASO[paso], visitas: d.embudo_captura.find((e) => e.paso === paso)?.visitas ?? 0 }));
}

export function opcionEmbudoCaptura(d: MetricasUso): EChartsCoreOption {
  const filas = filasEmbudoCaptura(d);
  return {
    // Serie única: la leyenda es redundante con el figcaption y se suprime (evita el solape sobre el cero).
    legend: { show: false },
    grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
    xAxis: { type: 'value', minInterval: 1 },
    yAxis: { type: 'category', inverse: true, data: filas.map((f) => f['paso']) },
    tooltip: { trigger: 'axis' },
    series: [{ name: 'Visitas', type: 'bar', data: filas.map((f) => f['visitas']) }],
  };
}

// ── Errores, accesibilidad y verificación ────────────────────────────────────────────────────

export const COLUMNAS_ERRORES: readonly ColumnaTabla[] = [
  { clave: 'codigo', etiqueta: 'Código de la interfaz' },
  { clave: 'n', etiqueta: 'Veces', formato: 'entero' },
];

export function filasErrores(d: MetricasUso): FilaTabla[] {
  return [...d.errores].sort((a, b) => b.n - a.n || a.codigo.localeCompare(b.codigo)).map((e) => ({ codigo: e.codigo, n: e.n }));
}

export const COLUMNAS_ACCESIBILIDAD: readonly ColumnaTabla[] = [
  { clave: 'preferencia', etiqueta: 'Preferencia' },
  { clave: 'visitas', etiqueta: 'Visitas', formato: 'entero' },
  { clave: 'proporcion', etiqueta: 'Sobre las visitas', formato: 'porcentaje' },
];

/** Adopción de cada preferencia (las nueve, en su orden; una ausente vale 0). */
export function filasAccesibilidad(d: MetricasUso): FilaTabla[] {
  const total = d.visitas.total;
  return PREFERENCIAS.map((preferencia) => {
    const visitas = d.accesibilidad.find((a) => a.preferencia === preferencia)?.visitas ?? 0;
    return { preferencia: ETIQUETA_PREFERENCIA[preferencia], visitas, proporcion: total > 0 ? visitas / total : null };
  });
}

export const COLUMNAS_VERIFICACION: readonly ColumnaTabla[] = [
  { clave: 'resultado', etiqueta: 'Resultado' },
  { clave: 'n', etiqueta: 'Consultas', formato: 'entero' },
];

export function filasVerificacion(d: MetricasUso): FilaTabla[] {
  return RESULTADOS.map((resultado) => ({ resultado: ETIQUETA_RESULTADO[resultado], n: d.verificacion.find((v) => v.resultado === resultado)?.n ?? 0 }));
}

/** «57 visitas del 25 sept. al 27 sept.» para la cabecera de la pestaña. */
export function resumenUso(d: MetricasUso): string {
  return `${entero(d.visitas.total)} ${d.visitas.total === 1 ? 'visita' : 'visitas'} del ${formatearDia(d.desde)} al ${formatearDia(d.hasta)}`;
}
