import type { Cifra, CifrasPeriodo, FilaCodigo } from '@contratos/generated/ts/estadisticas_publicas.v1';

import { esSuprimida, textoCifra, valorSolo, type EstadisticasPublicas } from '../../compartido/cifras/cifras.logica';
import { formatearNumero } from '../../compartido/ui/formato-es-co';

/**
 * Lógica pura de «QTPillo en cifras» (`/transparencia`) sobre `estadisticas_publicas.v1`: tarjetas del piloto con el dato
 * de los últimos 30 días, mediana hasta la primera decisión, barras por código y por mes y los datos abiertos en JSON y en
 * CSV (RFC 4180) generados en el navegador con la fuente, la fecha y las condiciones de reutilización de la política de
 * derechos de autor. La supresión, el redondeo y el resumen son comunes (`compartido/cifras/cifras.logica.ts`). Sin
 * Angular ni red.
 */

export type CodigoPublico = FilaCodigo['codigo'];

/** Cómo citar los datos (política de derechos de autor, «Qué puedes reutilizar»). */
export const FUENTE_DATOS = 'QTPillo, piloto operado por Quipux';
export const CITA_DATOS = `Fuente: ${FUENTE_DATOS}`;
export const RUTA_DERECHOS_AUTOR = '/derechos-de-autor';
export const CONDICIONES_REUTILIZACION =
  `Puedes copiar y compartir estos datos sin cambiar su sentido si citas la fuente así: «${CITA_DATOS}», con la fecha en que los consultaste. ` +
  'No contienen datos personales. Condiciones completas en la Política de derechos de autor.';

/** Cómo leer los datos abiertos (ficha «Cómo leerlas» y documento JSON). */
export const NOTA_DATOS_ABIERTOS =
  'Cada cifra publicada está redondeada al múltiplo de 5 más cercano, así que las partes pueden no sumar su total. ' +
  'Las cifras ocultas por privacidad llevan n vacío (null en JSON) y suprimido = true.';

// ── Tarjetas ─────────────────────────────────────────────────────────────────────────────────

export interface TarjetaCifra {
  readonly testid: string;
  readonly titulo: string;
  readonly valor: string;
  readonly detalle: string;
  readonly suprimida: boolean;
}

const CIFRAS_PERIODO: readonly { readonly clave: keyof CifrasPeriodo; readonly titulo: string; readonly detalle: string }[] = [
  { clave: 'recibidos', titulo: 'Reportes recibidos', detalle: 'Todos los reportes reales del piloto.' },
  { clave: 'decididos_por_persona', titulo: 'Decididos por una persona', detalle: 'Cerrados con la decisión de una persona que revisó la foto.' },
  { clave: 'aprobados', titulo: 'Aprobados', detalle: 'Una persona aprobó el reporte.' },
  { clave: 'rechazados', titulo: 'Rechazados', detalle: 'Una persona revisó el reporte y decidió que no sigue adelante.' },
  { clave: 'no_verificables', titulo: 'No verificables', detalle: 'El análisis automático no pudo verificarlos y se cerraron.' },
  { clave: 'en_proceso', titulo: 'En proceso', detalle: 'Todavía no tienen un resultado.' },
];

/** Tarjetas del piloto completo con el dato de los últimos 30 días; las suprimidas dicen «Oculta por privacidad». */
export function tarjetasCifras(d: EstadisticasPublicas): TarjetaCifra[] {
  return CIFRAS_PERIODO.map((c) => ({
    testid: `cifra-${c.clave.replace(/_/g, '-')}`,
    titulo: c.titulo,
    valor: valorSolo(textoCifra(d.totales[c.clave])),
    detalle: `${c.detalle} Últimos 30 días: ${textoCifra(d.ultimos_30_dias[c.clave])}.`,
    suprimida: esSuprimida(d.totales[c.clave]),
  }));
}

/** «18,5 horas» o, con menos de k decisiones en 90 días, una frase honesta. */
export function textoMedianaDecision(d: EstadisticasPublicas): string {
  const horas = d.mediana_horas_decision_90d;
  if (horas === null) return 'Aún no hay suficientes decisiones en los últimos 90 días para publicarlo.';
  return `${formatearNumero(horas, 1)} ${horas === 1 ? 'hora' : 'horas'}`;
}

// ── Barras ───────────────────────────────────────────────────────────────────────────────────

/** Descripción oficial del código en el catálogo de infracciones (Res. 3027 de 2010). */
export const ETIQUETA_CODIGO: Readonly<Record<CodigoPublico, string>> = {
  'C.02': 'Estacionar un vehículo en sitios prohibidos',
  'C.03': 'Bloquear una calzada o intersección con un vehículo, salvo accidente',
  'C.14': 'Transitar por sitios restringidos o en horas prohibidas por la autoridad competente',
  'C.24': 'Conducir motocicleta sin observar las normas de los arts. 94 y 96',
  'B.03': 'Transitar sin placas, o con placas ilegibles o adulteradas',
  otros: 'Otros códigos',
};

export interface BarraCifra {
  readonly testid: string;
  readonly etiqueta: string;
  readonly texto: string;
  /** 0..1 respecto a la mayor cifra publicada del grupo; `null` si está suprimida (sin barra). */
  readonly proporcion: number | null;
  readonly suprimida: boolean;
}

function barras(filas: readonly { readonly testid: string; readonly etiqueta: string; readonly cifra: Cifra }[]): BarraCifra[] {
  const maximo = Math.max(0, ...filas.map((f) => (esSuprimida(f.cifra) ? 0 : (f.cifra.n ?? 0))));
  return filas.map((f) => {
    const suprimida = esSuprimida(f.cifra);
    return {
      testid: f.testid,
      etiqueta: f.etiqueta,
      texto: textoCifra(f.cifra),
      proporcion: suprimida || maximo === 0 ? null : (f.cifra.n ?? 0) / maximo,
      suprimida,
    };
  });
}

/** Aprobados por código de infracción confirmado, en el orden del contrato. */
export function barrasPorCodigo(d: EstadisticasPublicas): BarraCifra[] {
  return barras(
    d.por_codigo.map((fila) => ({
      testid: `codigo-${fila.codigo.replace('.', '').toLowerCase()}`,
      etiqueta: fila.codigo === 'otros' ? ETIQUETA_CODIGO.otros : `${fila.codigo} · ${ETIQUETA_CODIGO[fila.codigo]}`,
      cifra: fila as Cifra,
    })),
  );
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** «julio de 2026» para `2026-07`; otro texto se devuelve tal cual. */
export function mesLegible(mes: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(mes);
  const nombre = m ? MESES[Number(m[2]) - 1] : undefined;
  return m && nombre ? `${nombre} de ${m[1]}` : mes;
}

export interface MesCifras {
  readonly mes: string;
  readonly etiqueta: string;
  readonly recibidos: BarraCifra;
  readonly aprobados: BarraCifra;
}

/** Hasta seis meses de Bogotá: recibidos y aprobados, con barras comparables entre meses. */
export function mesesCifras(d: EstadisticasPublicas): MesCifras[] {
  const recibidos = barras(d.por_mes.map((m) => ({ testid: `mes-${m.mes}-recibidos`, etiqueta: 'Recibidos', cifra: m.recibidos })));
  const aprobados = barras(d.por_mes.map((m) => ({ testid: `mes-${m.mes}-aprobados`, etiqueta: 'Aprobados', cifra: m.aprobados })));
  return d.por_mes.map((m, i) => ({
    mes: m.mes,
    etiqueta: mesLegible(m.mes),
    recibidos: recibidos[i] as BarraCifra,
    aprobados: aprobados[i] as BarraCifra,
  }));
}

// ── Datos abiertos ───────────────────────────────────────────────────────────────────────────

export const COLUMNAS_CSV = ['seccion', 'periodo', 'categoria', 'n', 'suprimido', 'generado_en', 'fuente'] as const;

/** Un campo CSV según RFC 4180: entre comillas si lleva coma, comillas o salto de línea; las comillas se duplican. */
export function campoCsv(valor: string | number | boolean | null): string {
  const texto = valor === null ? '' : String(valor);
  return /[",\r\n]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

interface FilaCsv {
  readonly seccion: string;
  readonly periodo: string;
  readonly categoria: string;
  readonly cifra: Cifra;
}

/** Categorías de un periodo en el orden del contrato. */
const CATEGORIAS_PERIODO: readonly (keyof CifrasPeriodo)[] = ['recibidos', 'en_proceso', 'decididos_por_persona', 'aprobados', 'rechazados', 'no_verificables'];

function filasCsv(d: EstadisticasPublicas): FilaCsv[] {
  const periodo = (seccion: 'totales' | 'ultimos_30_dias', nombre: string): FilaCsv[] =>
    CATEGORIAS_PERIODO.map((categoria) => ({ seccion, periodo: nombre, categoria, cifra: d[seccion][categoria] }));
  const mediana: Cifra =
    d.mediana_horas_decision_90d === null ? { n: null, suprimido: true } : { n: d.mediana_horas_decision_90d, suprimido: false };
  return [
    ...periodo('totales', 'piloto'),
    ...periodo('ultimos_30_dias', 'ultimos_30_dias'),
    { seccion: 'integridad', periodo: 'piloto', categoria: 'expedientes', cifra: d.integridad.expedientes },
    { seccion: 'integridad', periodo: 'piloto', categoria: 'integros', cifra: d.integridad.integros },
    { seccion: 'mediana_horas_decision', periodo: 'ultimos_90_dias', categoria: 'horas', cifra: mediana },
    ...d.por_codigo.map((f) => ({ seccion: 'aprobados_por_codigo', periodo: 'piloto', categoria: f.codigo, cifra: f as Cifra })),
    ...d.por_mes.flatMap((m) => [
      { seccion: 'por_mes', periodo: m.mes, categoria: 'recibidos', cifra: m.recibidos },
      { seccion: 'por_mes', periodo: m.mes, categoria: 'aprobados', cifra: m.aprobados },
    ]),
  ];
}

/**
 * CSV (RFC 4180: separador coma, fin de registro CRLF, cabecera) en formato largo: una fila por cifra (redondeada como
 * la publica la base), con `n` vacío y `suprimido = true` cuando la cifra no se publica, y la fecha de cálculo y la
 * fuente en cada fila.
 */
export function csvCifras(d: EstadisticasPublicas): string {
  const registros = [COLUMNAS_CSV.join(',')];
  for (const f of filasCsv(d)) {
    const suprimida = esSuprimida(f.cifra);
    registros.push([f.seccion, f.periodo, f.categoria, suprimida ? null : f.cifra.n, suprimida, d.generado_en, FUENTE_DATOS].map(campoCsv).join(','));
  }
  return `${registros.join('\r\n')}\r\n`;
}

/**
 * JSON con la cita, las condiciones, la nota de lectura (redondeo y cifras ocultas), la fecha de cálculo, la de consulta
 * y la instantánea tal cual (contrato público).
 */
export function jsonCifras(d: EstadisticasPublicas, consultadoEn: Date): string {
  const documento = {
    fuente: FUENTE_DATOS,
    cita: CITA_DATOS,
    condiciones: CONDICIONES_REUTILIZACION,
    nota: NOTA_DATOS_ABIERTOS,
    politica: RUTA_DERECHOS_AUTOR,
    contrato: 'estadisticas_publicas.v1',
    generado_en: d.generado_en,
    consultado_en: consultadoEn.toISOString(),
    cifras: d,
  };
  return `${JSON.stringify(documento, null, 2)}\n`;
}

/**
 * `cifras-publicas-qtpillo-2026-09-27.csv`: la fecha de cálculo de la instantánea. Es el nombre del archivo que se
 * descarga, nunca una clave de almacenamiento (las cifras públicas no se guardan en el dispositivo).
 */
export function nombreArchivo(d: EstadisticasPublicas, extension: 'csv' | 'json'): string {
  const dia = /^\d{4}-\d{2}-\d{2}/.exec(d.generado_en)?.[0] ?? 'sin-fecha';
  return `cifras-publicas-qtpillo-${dia}.${extension}`;
}
