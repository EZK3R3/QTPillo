import type { MetricasEvaluacionContinuaV1 } from '@contratos/generated/ts/metricas_evaluacion_continua.v1';
import type { MetricasOperacionV1 } from '@contratos/generated/ts/metricas_operacion.v1';

import { N_PEQUENO, aucMannWhitney, fraccion, hanleyMcNeil, type AucConIntervalo, type Fraccion } from '../estadistica.logica';
import type { OrigenDato } from '../metricas.logica';
import { metricasConfusion, type MetricasConfusion } from './benchmark.logica';

/**
 * Evidencia de producción: lo que la decisión humana dice del sistema en el periodo, normalizado para el mapa de
 * evidencia sea cual sea la fuente: `metricas_evaluacion_continua.v1` (bins de score × resultado, pares propuesta–
 * confirmación, latencias, guardrails y lectura de placa) o, si esa función no está disponible, `metricas_operacion.v1`
 * (bandas × acción y concordancia del código). Sesgo de verificación: lo que la IA descarta casi nunca lo revisa una
 * persona, así que sus falsos negativos no se miden aquí. Funciones puras.
 */

/** De dónde sale la evidencia: `operacion` (bandas y concordancia) o `continua` (bins de score y pares). */
export type FuenteProduccion = 'operacion' | 'continua';

/**
 * Qué cuenta como positivo de la persona: con `operacion` cualquier rechazo (la fuente no trae el motivo); con
 * `continua`, solo el rechazo por fraude sospechado.
 */
export type CriterioRechazo = 'cualquier_rechazo' | 'rechazo_por_fraude';

export interface SospechaProduccion extends MetricasConfusion {
  readonly criterio: CriterioRechazo;
  /** Reportes con score y una decisión que aprueba o rechaza. */
  readonly verificados: number;
  /** Reportes con score y sin decisión humana (la mayoría de los descartados por la IA). */
  readonly sinVerificar: number;
}

export interface CodigoProduccion {
  /** Aprobaciones cuyo código confirmado coincide con el propuesto, de las que tuvieron propuesta. */
  readonly exacta: Fraccion;
  /** Top-k (la confirmada estaba entre las candidatas); solo con la fuente continua. */
  readonly topK: Fraccion | null;
  readonly aprobaciones: number;
  readonly sinPropuesta: number;
}

export interface LatenciaProduccion {
  readonly p50: number | null;
  readonly p95: number | null;
  readonly n: number;
}

export interface EvidenciaProduccion {
  readonly fuente: FuenteProduccion;
  readonly origen: OrigenDato;
  readonly desde: string;
  readonly hasta: string;
  readonly ciudadId: string | null;
  /** `null` = ningún reporte con score fue aprobado ni rechazado en el periodo. */
  readonly sospecha: SospechaProduccion | null;
  /** `null` = sin aprobaciones con propuesta de código. */
  readonly codigo: CodigoProduccion | null;
  /** Latencia total de las corridas del periodo; `null` = la fuente no la trae. */
  readonly latencia: LatenciaProduccion | null;
  /** Alertas de inyección de las clasificaciones; `null` = la fuente no las trae. */
  readonly inyeccion: Fraccion | null;
  /** Lecturas de placa obtenidas de las intentadas; `null` = la fuente no la trae o no hubo intentos. */
  readonly lecturaPlaca: Fraccion | null;
  /** Reportes del periodo sin score vigente: sin origen, no cuentan en ninguna cifra (DA-67). */
  readonly sinOrigen: number;
  /** Respuesta completa de la evaluación continua (la pinta la subpestaña Producción); `null` con la fuente `operacion`. */
  readonly continua: MetricasEvaluacionContinuaV1 | null;
}

/**
 * Sospecha de la IA (banda distinta de «aceptar») frente a la persona (rechazo) entre los reportes con score y una
 * decisión que aprueba o rechaza. Devolver y marcar duplicado no dicen si había fraude: no cuentan.
 */
export function sospechaDesdeBandas(bandas: MetricasOperacionV1['bandas_decision']): SospechaProduccion | null {
  let vp = 0;
  let fp = 0;
  let fn = 0;
  let vn = 0;
  let sinVerificar = 0;
  for (const b of bandas) {
    if (b.banda === 'sin_score') continue;
    const sospecha = b.banda !== 'aceptar';
    if (b.accion === 'rechazar') {
      if (sospecha) vp += b.n;
      else fn += b.n;
    } else if (b.accion === 'aprobar') {
      if (sospecha) fp += b.n;
      else vn += b.n;
    } else if (b.accion === 'sin_decision') {
      sinVerificar += b.n;
    }
  }
  const verificados = vp + fp + fn + vn;
  if (verificados === 0) return null;
  return { ...metricasConfusion(vp, fp, fn, vn), criterio: 'cualquier_rechazo', verificados, sinVerificar };
}

/** Exactitud del código entre las aprobaciones con propuesta (coincide de coincide + corregido). */
export function codigoDesdeConcordancia(c: MetricasOperacionV1['concordancia']): CodigoProduccion | null {
  const conPropuesta = c.coincide + c.corregido;
  if (conPropuesta === 0) return null;
  return { exacta: fraccion(c.coincide, conPropuesta), topK: null, aprobaciones: c.n, sinPropuesta: c.sin_propuesta };
}

/** Normaliza la respuesta de `metricas_operacion` (fuente `operacion`). */
export function produccionDesdeOperacion(d: MetricasOperacionV1): EvidenciaProduccion {
  return {
    fuente: 'operacion',
    origen: d.origen,
    desde: d.desde,
    hasta: d.hasta,
    ciudadId: d.ciudad_id,
    sospecha: sospechaDesdeBandas(d.bandas_decision),
    codigo: codigoDesdeConcordancia(d.concordancia),
    latencia: null,
    inyeccion: null,
    lecturaPlaca: null,
    sinOrigen: d.sin_origen.reportes,
    continua: null,
  };
}

// ── Evaluación continua ────────────────────────────────────────────────────────────────────

type BinTriage = MetricasEvaluacionContinuaV1['triage'][number];

/** Aprobado o rechazado por una persona: los únicos resultados que dicen si había fraude (devolver o marcar duplicado no). */
const esVerificado = (b: BinTriage): boolean => b.resultado === 'aprobado' || b.resultado === 'rechazado';

/** Positivo de la persona: rechazo por sospecha de manipulación. */
export const esRechazoPorFraude = (b: Pick<BinTriage, 'resultado' | 'motivo'>): boolean => b.resultado === 'rechazado' && b.motivo === 'fraude_sospechado';

/** Sin decisión humana: descarte o duplicado automático, en espera o aún en proceso. */
const RESULTADOS_SIN_VERIFICAR: ReadonlySet<BinTriage['resultado']> = new Set(['descartado_ia', 'duplicado_ia', 'en_espera', 'en_proceso']);

/**
 * Sospecha de la IA (banda distinta de «aceptar») frente al rechazo por sospecha de manipulación, entre los reportes que
 * una persona aprobó o rechazó (un rechazo por otro motivo es un negativo). `null` sin verificados.
 */
export function sospechaDesdeTriage(triage: readonly BinTriage[]): SospechaProduccion | null {
  let vp = 0;
  let fp = 0;
  let fn = 0;
  let vn = 0;
  let sinVerificar = 0;
  for (const b of triage) {
    if (RESULTADOS_SIN_VERIFICAR.has(b.resultado)) sinVerificar += b.n;
    if (!esVerificado(b)) continue;
    const sospecha = b.banda !== 'aceptar';
    if (esRechazoPorFraude(b)) {
      if (sospecha) vp += b.n;
      else fn += b.n;
    } else if (sospecha) fp += b.n;
    else vn += b.n;
  }
  const verificados = vp + fp + fn + vn;
  if (verificados === 0) return null;
  return { ...metricasConfusion(vp, fp, fn, vn), criterio: 'rechazo_por_fraude', verificados, sinVerificar };
}

export interface AucProduccion extends AucConIntervalo {
  /** Rechazos por sospecha de manipulación. */
  readonly positivos: number;
  /** Aprobados y rechazos por otro motivo. */
  readonly negativos: number;
  /** Algún grupo tiene menos de `N_PEQUENO` reportes. */
  readonly nPequeno: boolean;
}

/**
 * AUC del score para separar los rechazos por fraude de los demás verificados (Mann-Whitney sobre los bins, con empates
 * a ½) con su IC 95 % de Hanley y McNeil. Un score bajo es más sospechoso: se ordena por −score, así el AUC es la
 * probabilidad de que un rechazo por fraude tenga menos score que un reporte legítimo. `null` sin los dos grupos.
 */
export function aucDesdeTriage(triage: readonly BinTriage[]): AucProduccion | null {
  const bins = triage
    .filter(esVerificado)
    .map((b) => (esRechazoPorFraude(b) ? { valor: -b.score, positivos: b.n, negativos: 0 } : { valor: -b.score, positivos: 0, negativos: b.n }));
  const resultado = aucMannWhitney(bins);
  if (!resultado) return null;
  const intervalo = hanleyMcNeil(resultado.auc, resultado.positivos, resultado.negativos)!;
  return {
    ...intervalo,
    positivos: resultado.positivos,
    negativos: resultado.negativos,
    nPequeno: resultado.positivos < N_PEQUENO || resultado.negativos < N_PEQUENO,
  };
}

/**
 * Código confirmado frente al propuesto entre las aprobaciones con código: exacta (propuesto = confirmado, de las que
 * tuvieron propuesta) y top-k (el confirmado estaba entre las clasificaciones de la IA del análisis vigente, de todas).
 * `null` sin aprobaciones con código.
 */
export function codigoDesdePares(c: MetricasEvaluacionContinuaV1['clasificacion']): CodigoProduccion | null {
  let total = 0;
  let conPropuesta = 0;
  let exactas = 0;
  let enCandidatas = 0;
  for (const p of c.pares) {
    total += p.n;
    if (p.propuesto !== null) conPropuesta += p.n;
    if (p.propuesto === p.confirmado) exactas += p.n;
    if (p.en_candidatas) enCandidatas += p.n;
  }
  if (total === 0) return null;
  return { exacta: fraccion(exactas, conPropuesta), topK: fraccion(enCandidatas, total), aprobaciones: c.aprobaciones, sinPropuesta: total - conPropuesta };
}

/** Clasificaciones con alerta de inyección de todas las fuentes (tasa de alerta, sin verdad de terreno). */
export function inyeccionDesdeGuardrails(g: MetricasEvaluacionContinuaV1['guardrails']): Fraccion {
  return fraccion(
    g.reduce((s, f) => s + f.inyeccion_sospechosa, 0),
    g.reduce((s, f) => s + f.clasificaciones, 0),
  );
}

/** Normaliza la respuesta de `metricas_evaluacion_continua` (fuente `continua`). */
export function produccionDesdeContinua(d: MetricasEvaluacionContinuaV1): EvidenciaProduccion {
  return {
    fuente: 'continua',
    origen: d.origen,
    desde: d.desde,
    hasta: d.hasta,
    ciudadId: d.ciudad_id,
    sospecha: sospechaDesdeTriage(d.triage),
    codigo: codigoDesdePares(d.clasificacion),
    latencia: { p50: d.total.p50_ms, p95: d.total.p95_ms, n: d.total.corridas },
    inyeccion: inyeccionDesdeGuardrails(d.guardrails),
    lecturaPlaca: d.placa.intentadas > 0 ? fraccion(d.placa.obtenidas, d.placa.intentadas) : null,
    sinOrigen: d.universo.sin_origen,
    continua: d,
  };
}
