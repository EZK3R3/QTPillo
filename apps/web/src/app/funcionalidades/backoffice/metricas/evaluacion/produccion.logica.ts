import type { MetricasOperacionV1 } from '@contratos/generated/ts/metricas_operacion.v1';

import { fraccion, type Fraccion } from '../estadistica.logica';
import type { OrigenDato } from '../metricas.logica';
import { metricasConfusion, type MetricasConfusion } from './benchmark.logica';

/**
 * Evidencia de producción: lo que la decisión humana dice del sistema en el periodo, normalizado para el mapa de
 * evidencia sea cual sea la fuente. Hoy la fuente es `metricas_operacion.v1` (bandas × acción y concordancia del
 * código); la evaluación continua añadirá su propio normalizador con la misma forma. Sesgo de verificación: lo que la IA
 * descarta casi nunca lo revisa una persona, así que sus falsos negativos no se miden aquí. Funciones puras.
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
  /** Reportes del periodo sin score vigente: sin origen, no cuentan en ninguna cifra (DA-67). */
  readonly sinOrigen: number;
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
    sinOrigen: d.sin_origen.reportes,
  };
}
