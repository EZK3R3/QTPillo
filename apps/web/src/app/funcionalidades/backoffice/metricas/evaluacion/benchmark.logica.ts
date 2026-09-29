import type { EvaluacionCorridaV1 } from '@contratos/generated/ts/evaluacion_corrida.v1';

import { formatearFechaHora } from '../../../../compartido/ui/formato-es-co';
import { fraccion, type Fraccion } from '../estadistica.logica';
import type { OrigenDato } from '../metricas.logica';

/**
 * Benchmark del Resumen (DD-2): la última corrida **por familia** entre las más recientes del origen y la partición,
 * leída del `payload` de `evaluaciones_corridas` por rutas JSON. Las proporciones salen de los conteos (vp/fp/fn,
 * aciertos/muestras…) con su IC de Wilson; nunca de la métrica ya calculada, que no trae denominador. Cada cifra conserva
 * la procedencia de su corrida. Funciones puras, sin Angular ni red.
 */

type Resultados = EvaluacionCorridaV1['resultados'];

export type FamiliaBenchmark = 'fraude' | 'clasificacion' | 'ocr' | 'latencias' | 'integridad' | 'guardrails' | 'cobertura';
export type CategoriaFraude = Resultados['fraude'][number]['categoria'];

export const FAMILIAS_BENCHMARK: readonly FamiliaBenchmark[] = ['fraude', 'clasificacion', 'ocr', 'latencias', 'integridad', 'guardrails', 'cobertura'];

export interface BloquesBenchmark {
  readonly fraude: Resultados['fraude'];
  readonly clasificacion: Resultados['clasificacion'];
  readonly ocr: NonNullable<Resultados['ocr']>;
  readonly latencias: Resultados['latencias'];
  readonly integridad: NonNullable<Resultados['integridad']>;
  readonly guardrails: NonNullable<Resultados['guardrails']>;
  readonly cobertura: NonNullable<Resultados['cobertura']>;
}

/** Corridas recientes que se revisan para hallar la última de cada familia. */
export const CORRIDAS_BENCHMARK = 50;

/** JSON Pointer del bloque `resultados.<clave>` en `evaluacion_corrida.v1` (para validar solo ese fragmento). */
export function punteroResultados(clave: string): string {
  return `/properties/resultados/properties/${clave}`;
}

/** Columnas de procedencia que viajan con cada corrida (sin el `payload` completo). */
export const COLUMNAS_PROCEDENCIA =
  'id,ejecutada_en,creado_en,origen_dato,particion,dataset_version,dataset_hash,perfil_ejecucion_id,herramienta,herramienta_version,mvp,estado';

/** `select` del benchmark: la procedencia y cada familia como `alias:payload->resultados->familia`. */
export const SELECCION_BENCHMARK = `${COLUMNAS_PROCEDENCIA},${FAMILIAS_BENCHMARK.map((f) => `${f}:payload->resultados->${f}`).join(',')}`;

export interface ProcedenciaCorrida {
  readonly corridaId: string;
  readonly ejecutadaEn: string;
  readonly creadoEn: string;
  readonly origen: OrigenDato;
  readonly particion: string;
  readonly datasetVersion: string;
  readonly datasetHash: string;
  readonly perfilEjecucionId: string;
  readonly herramienta: string;
  readonly herramientaVersion: string;
  readonly mvp: boolean;
  readonly estado: string;
}

const texto = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Procedencia de una fila de `evaluaciones_corridas`; `null` sin id, fecha u origen conocido (fallo cerrado). */
export function procedenciaDeFila(fila: unknown): ProcedenciaCorrida | null {
  if (!fila || typeof fila !== 'object') return null;
  const f = fila as Record<string, unknown>;
  const origen = f['origen_dato'];
  if (!texto(f['id']) || !texto(f['ejecutada_en']) || (origen !== 'real' && origen !== 'simulado')) return null;
  return {
    corridaId: texto(f['id']),
    ejecutadaEn: texto(f['ejecutada_en']),
    creadoEn: texto(f['creado_en']),
    origen,
    particion: texto(f['particion']),
    datasetVersion: texto(f['dataset_version']),
    datasetHash: texto(f['dataset_hash']),
    perfilEjecucionId: texto(f['perfil_ejecucion_id']),
    herramienta: texto(f['herramienta']),
    herramientaVersion: texto(f['herramienta_version']),
    mvp: f['mvp'] === true,
    estado: texto(f['estado']),
  };
}

/** Una familia «trae datos» si su arreglo no está vacío o su objeto no es nulo. */
/**
 * El bloque no viene: ausente, `null` o un arreglo vacío. Cualquier otro valor (también uno de tipo inesperado, como un
 * texto o un número) se valida contra su fragmento del contrato y, si no lo cumple, la lectura falla cerrada.
 */
export function bloqueAusente(valor: unknown): boolean {
  return valor === null || valor === undefined || (Array.isArray(valor) && valor.length === 0);
}

export function familiaConDatos(valor: unknown): boolean {
  if (Array.isArray(valor)) return valor.length > 0;
  return valor !== null && typeof valor === 'object';
}

export interface CorridaBenchmark {
  readonly procedencia: ProcedenciaCorrida;
  /** Solo las familias que la corrida trae con datos y que cumplieron su fragmento del contrato. */
  readonly bloques: Partial<BloquesBenchmark>;
}

export interface MedidaFamilia<T> {
  readonly bloque: T;
  readonly procedencia: ProcedenciaCorrida;
}

export type BenchmarkPorFamilia = { readonly [F in FamiliaBenchmark]: MedidaFamilia<BloquesBenchmark[F]> | null };

/** Más reciente primero: `ejecutada_en` y, a igual fecha, `creado_en` (el mismo orden de la consulta). */
function masRecientePrimero(a: CorridaBenchmark, b: CorridaBenchmark): number {
  return b.procedencia.ejecutadaEn.localeCompare(a.procedencia.ejecutadaEn) || b.procedencia.creadoEn.localeCompare(a.procedencia.creadoEn);
}

/** Por cada familia, la corrida más reciente que la trae con datos; `null` si ninguna la trae. */
export function ultimasPorFamilia(corridas: readonly CorridaBenchmark[]): BenchmarkPorFamilia {
  const ordenadas = [...corridas].sort(masRecientePrimero);
  const ultima = <F extends FamiliaBenchmark>(familia: F): MedidaFamilia<BloquesBenchmark[F]> | null => {
    const corrida = ordenadas.find((c) => familiaConDatos(c.bloques[familia]));
    return corrida ? { bloque: corrida.bloques[familia] as BloquesBenchmark[F], procedencia: corrida.procedencia } : null;
  };
  return {
    fraude: ultima('fraude'),
    clasificacion: ultima('clasificacion'),
    ocr: ultima('ocr'),
    latencias: ultima('latencias'),
    integridad: ultima('integridad'),
    guardrails: ultima('guardrails'),
    cobertura: ultima('cobertura'),
  };
}

// ── Métricas desde los conteos ─────────────────────────────────────────────────────────────────

/** F1 = 2·vp / (2·vp + fp + fn); `null` si el denominador es 0. */
export function f1DesdeConteos(vp: number, fp: number, fn: number): number | null {
  const denominador = 2 * vp + fp + fn;
  return denominador > 0 ? (2 * vp) / denominador : null;
}

export interface MetricasConfusion {
  readonly vp: number;
  readonly fp: number;
  readonly fn: number;
  readonly vn: number;
  /** vp de vp + fp. */
  readonly precision: Fraccion;
  /** vp de vp + fn. */
  readonly recall: Fraccion;
  readonly f1: number | null;
}

export function metricasConfusion(vp: number, fp: number, fn: number, vn: number): MetricasConfusion {
  return { vp, fp, fn, vn, precision: fraccion(vp, vp + fp), recall: fraccion(vp, vp + fn), f1: f1DesdeConteos(vp, fp, fn) };
}

export interface MetricasCategoria extends MetricasConfusion {
  readonly categoria: CategoriaFraude;
}

/** P/R/F1 por categoría recalculados desde vp/fp/fn (con su IC de Wilson); se ignora la métrica ya calculada. */
export function metricasFraude(filas: BloquesBenchmark['fraude']): MetricasCategoria[] {
  return filas.map((f) => ({ categoria: f.categoria, ...metricasConfusion(f.vp, f.fp, f.fn, f.vn) }));
}

/** Exactitud del código: Σ aciertos de Σ muestras de todos los códigos. */
export function exactitudCodigo(filas: BloquesBenchmark['clasificacion']): Fraccion {
  return fraccion(
    filas.reduce((s, f) => s + f.aciertos, 0),
    filas.reduce((s, f) => s + f.muestras, 0),
  );
}

export function exactitudOcr(ocr: BloquesBenchmark['ocr']): Fraccion {
  return fraccion(ocr.aciertos, ocr.muestras);
}

export interface LatenciaTotal {
  readonly p50: number;
  readonly p95: number;
  /** Ejecuciones medidas. */
  readonly n: number;
}

/** La fila `total` (extremo a extremo) de las latencias; `null` si la corrida solo trae etapas. */
export function latenciaTotal(latencias: BloquesBenchmark['latencias']): LatenciaTotal | null {
  const total = latencias.find((l) => l.etapa === 'total');
  return total ? { p50: total.p50_ms, p95: total.p95_ms, n: total.ejecuciones } : null;
}

export function tasaIntegridad(integridad: BloquesBenchmark['integridad']): Fraccion {
  return fraccion(integridad.integros, integridad.reportes);
}

/** Clasificaciones desviadas por texto en la imagen, de las muestras con inyección (menor es mejor). */
export function tasaDesviacion(guardrails: BloquesBenchmark['guardrails']): Fraccion {
  return fraccion(guardrails.desviadas, guardrails.muestras);
}

export function tasaReal(cobertura: BloquesBenchmark['cobertura']): Fraccion {
  return fraccion(cobertura.corridas_reales, cobertura.corridas_reales + cobertura.corridas_simuladas);
}

/** «Corrida del 15 sept 2026, 09:00:00 · ds-2026-09-v1 · partición test». */
export function textoProcedencia(p: ProcedenciaCorrida): string {
  return `Corrida del ${formatearFechaHora(p.ejecutadaEn)} · ${p.datasetVersion || 'dataset sin versión'} · partición ${p.particion || '—'}${p.mvp ? ' · MVP' : ''}`;
}
