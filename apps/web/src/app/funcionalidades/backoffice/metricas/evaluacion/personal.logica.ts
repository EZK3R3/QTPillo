import type { MetricasConcordanciaEvaluadorV1 } from '@contratos/generated/ts/metricas_concordancia_evaluador.v1';
import type { Fuente as FuenteSugerencia, MetricasRetroalimentacionV1 } from '@contratos/generated/ts/metricas_retroalimentacion.v1';

import type { ColumnaTabla, FilaTabla } from '../../../../compartido/graficas/tabla-datos.component';
import { formatearNumero } from '../../../../compartido/ui/formato-es-co';
import { ETIQUETA_CAMPO } from '../../expediente/retroalimentacion.logica';
import { fraccion, sufijoNPequeno, textoFraccion, type Fraccion } from '../estadistica.logica';

/**
 * Métricas según el personal (DA-84, RB-16, RE-04): la base entrega conteos (`metricas_retroalimentacion.v1` y
 * `metricas_concordancia_evaluador.v1`) y aquí se calculan las proporciones con su IC de Wilson al 95 % y el chip
 * «n pequeño» (n < 30). La precisión según el personal es correctos / (correctos + incorrectos + parciales): un parcial
 * no cuenta como acierto y lo no evaluable queda fuera del denominador. Mide solo lo que el equipo revisó y quiso opinar
 * (sesgo de verificación): no es la exactitud global del sistema.
 */

export const SESGO_RETRO =
  'Mide solo lo que el equipo revisó y quiso opinar: los casos con retroalimentación no son una muestra al azar, así que estas cifras no son la exactitud global del sistema. Un «parcialmente correcto» no cuenta como acierto y lo que no se pudo evaluar queda fuera del cálculo.';

export const SESGO_CONCORDANCIA =
  'Solo cuenta los reportes aprobados con evaluación normativa cerrada: compara la candidata principal con el código que confirmó la persona; lo rechazado o sin revisión no entra.';

export const ETIQUETA_FUENTE_SUGERENCIA: Readonly<Record<FuenteSugerencia, string>> = {
  ocr: 'Lectura de placa',
  analisis: 'Análisis del vehículo',
  declarado: 'Declarado por el ciudadano',
  dispositivo: 'Detector del teléfono',
  vlm: 'Análisis de imagen',
  motor_reglas: 'Regla consultada',
  neurocnt: 'Análisis visual adicional',
  neurocnt_percepcion: 'Percepción visual',
  pixelguard: 'Evaluación de autenticidad',
  contexto: 'Contexto del hecho',
  sistema: 'Sistema',
};

const entero = (n: number) => formatearNumero(n, 0);
const conChip = (f: Fraccion) => `${textoFraccion(f)}${sufijoNPequeno(f)}`;

export const COLUMNAS_PRECISION: readonly ColumnaTabla[] = [
  { clave: 'campo', etiqueta: 'Dato' },
  { clave: 'fuente', etiqueta: 'Fuente de la sugerencia' },
  { clave: 'n', etiqueta: 'Opiniones', formato: 'entero' },
  { clave: 'precision', etiqueta: 'Precisión según el personal (IC 95 %)' },
  { clave: 'parciales', etiqueta: 'Parciales', formato: 'entero' },
  { clave: 'no_evaluables', etiqueta: 'No evaluables', formato: 'entero' },
];

export const COLUMNAS_ACUERDO: readonly ColumnaTabla[] = [
  { clave: 'campo', etiqueta: 'Dato' },
  { clave: 'objetivos', etiqueta: 'Datos con dos o más opiniones', formato: 'entero' },
  { clave: 'acuerdo', etiqueta: 'Pares que coinciden (IC 95 %)' },
];

export const COLUMNAS_COBERTURA: readonly ColumnaTabla[] = [
  { clave: 'campo', etiqueta: 'Dato' },
  { clave: 'reportes', etiqueta: 'Reportes revisados con opinión', formato: 'entero' },
];

export const COLUMNAS_CONCORDANCIA: readonly ColumnaTabla[] = [
  { clave: 'prompt', etiqueta: 'Versión del prompt' },
  { clave: 'n', etiqueta: 'Aprobados evaluados', formato: 'entero' },
  { clave: 'coincide', etiqueta: 'Candidata principal = código confirmado (IC 95 %)' },
  { clave: 'en_candidatas', etiqueta: 'Código confirmado entre las candidatas (IC 95 %)' },
  { clave: 'sin_candidatas', etiqueta: 'Sin candidatas', formato: 'entero' },
];

export interface FilaPrecision {
  readonly campo: string;
  readonly fuente: string;
  readonly n: number;
  readonly precision: Fraccion;
  readonly parciales: number;
  readonly noEvaluables: number;
}

export interface VistaRetro {
  readonly vacia: boolean;
  readonly universo: string;
  readonly cobertura: Fraccion;
  readonly precision: readonly FilaPrecision[];
  readonly filasPrecision: readonly FilaTabla[];
  readonly filasCobertura: readonly FilaTabla[];
  readonly descartes: { readonly reportes: number; readonly conRetro: Fraccion; readonly confirmados: Fraccion; readonly noEvaluables: number };
  readonly filasAcuerdo: readonly FilaTabla[];
  /** Alguna cifra lleva el chip «n pequeño». */
  readonly nPequeno: boolean;
}

/** Presentación de `metricas_retroalimentacion.v1` (orden: campo y fuente según llegan, los de más opiniones primero). */
export function presentarRetro(m: MetricasRetroalimentacionV1): VistaRetro {
  const precision = [...m.por_campo]
    .sort((a, b) => b.n - a.n)
    .map<FilaPrecision>((f) => ({
      campo: ETIQUETA_CAMPO[f.campo],
      fuente: ETIQUETA_FUENTE_SUGERENCIA[f.fuente],
      n: f.n,
      precision: fraccion(f.correctos, f.correctos + f.incorrectos + f.parciales),
      parciales: f.parciales,
      noEvaluables: f.no_evaluables,
    }));
  const cobertura = fraccion(m.cobertura.con_retroalimentacion, m.cobertura.revisados);
  const d = m.descartados;
  const descartes = {
    reportes: d.reportes,
    conRetro: fraccion(d.con_retroalimentacion, d.reportes),
    confirmados: fraccion(d.correctos, d.correctos + d.incorrectos),
    noEvaluables: d.no_evaluables,
  };
  const acuerdo = m.acuerdo.map((a) => ({ campo: ETIQUETA_CAMPO[a.campo], objetivos: a.objetivos, acuerdo: fraccion(a.coinciden, a.pares) }));
  return {
    vacia: m.por_campo.length === 0,
    universo: `${entero(m.universo.reportes)} reportes del periodo · ${entero(m.universo.con_decision)} con decisión · ${entero(m.universo.con_retroalimentacion)} con retroalimentación${
      m.universo.sin_origen ? ` · ${entero(m.universo.sin_origen)} sin origen` : ''
    }`,
    cobertura,
    precision,
    filasPrecision: precision.map((f) => ({ campo: f.campo, fuente: f.fuente, n: f.n, precision: conChip(f.precision), parciales: f.parciales, no_evaluables: f.noEvaluables })),
    filasCobertura: m.cobertura.por_campo.map((c) => ({ campo: ETIQUETA_CAMPO[c.campo], reportes: c.reportes })),
    descartes,
    filasAcuerdo: acuerdo.map((a) => ({ campo: a.campo, objetivos: a.objetivos, acuerdo: conChip(a.acuerdo) })),
    nPequeno: [cobertura, descartes.confirmados, ...precision.map((f) => f.precision), ...acuerdo.map((a) => a.acuerdo)].some((f) => f.nPequeno),
  };
}

export interface VistaConcordancia {
  readonly vacia: boolean;
  readonly universo: string;
  readonly cobertura: Fraccion;
  readonly filas: readonly FilaTabla[];
  readonly nPequeno: boolean;
}

/** Presentación de `metricas_concordancia_evaluador.v1`, una fila por versión del prompt (orden alfabético). */
export function presentarConcordancia(m: MetricasConcordanciaEvaluadorV1): VistaConcordancia {
  const filas = [...m.por_prompt]
    .sort((a, b) => a.prompt_version.localeCompare(b.prompt_version))
    .map((p) => ({ p, coincide: fraccion(p.coincide, p.n), enCandidatas: fraccion(p.en_candidatas, p.n) }));
  const cobertura = fraccion(m.universo.con_evaluacion, m.universo.aprobados);
  return {
    vacia: m.por_prompt.length === 0,
    universo: `${entero(m.universo.aprobados)} aprobados del periodo · ${entero(m.universo.con_evaluacion)} con evaluación normativa${
      m.universo.sin_origen ? ` · ${entero(m.universo.sin_origen)} sin origen` : ''
    }`,
    cobertura,
    filas: filas.map(({ p, coincide, enCandidatas }) => ({
      prompt: p.prompt_version,
      n: p.n,
      coincide: conChip(coincide),
      en_candidatas: conChip(enCandidatas),
      sin_candidatas: p.sin_candidatas,
    })),
    nPequeno: filas.some((f) => f.coincide.nPequeno || f.enCandidatas.nPequeno),
  };
}
