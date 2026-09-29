import ejemploRecaptura from '@contratos/examples/evaluacion_corrida_recaptura_shadow.v1.valido.json';
import type { EvaluacionCorridaV1 } from '@contratos/generated/ts/evaluacion_corrida.v1';

import type { ProcedenciaCorrida } from './benchmark.logica';
import type { BloqueIa, BloqueRecaptura, BloqueSplicing, SombraCargada } from './sombra.logica';

/**
 * Bloques sintéticos de los detectores en sombra para las pruebas: recaptura sale del ejemplo válido del contrato
 * (`evaluacion_corrida_recaptura_shadow.v1.valido.json`); generada por IA y splicing son sintéticos con dos candidatos y
 * cumplen `evaluacion_corrida.v1` (lo comprueba `evaluacion.service.spec.ts`). Sin datos personales.
 */

export const RECAPTURA: BloqueRecaptura = (ejemploRecaptura.value as unknown as EvaluacionCorridaV1).resultados.recaptura_shadow!;

/** Recaptura con cortes distintos entre sí y el declarado en 0,5 (para el selector de corte). */
export const RECAPTURA_VARIADA: BloqueRecaptura = {
  ...RECAPTURA,
  origen_dato: 'real',
  oficialidad: 'oficial',
  causas_no_oficialidad: [],
  cortes: [
    { corte: 0.3, tp: 9, fp: 6, fn: 1, tn: 14, abstenciones: 0, no_evaluables: 0, fallos: 0, cobertura: 1 },
    { corte: 0.5, tp: 3, fp: 1, fn: 2, tn: 24, abstenciones: 1, no_evaluables: 0, fallos: 0, cobertura: 0.9 },
    { corte: 0.7, tp: 2, fp: 0, fn: 3, tn: 25, abstenciones: 2, no_evaluables: 1, fallos: 1, cobertura: 0.8 },
  ],
  corte_reporte: 0.5,
};

const categoriasIa = (tp: number) =>
  [
    { categoria: 'autentica', muestras: 10, evaluadas: 10, tp: 0, tn: 8, fp: 2, fn: 0, abstenciones: 0, no_evaluables: 0, fallos: 0 },
    { categoria: 'ia_generada', muestras: 10, evaluadas: 10, tp, tn: 0, fp: 0, fn: 10 - tp, abstenciones: 0, no_evaluables: 0, fallos: 0 },
  ] as BloqueIa['resultados'][number]['por_categoria'];

export const IA: BloqueIa = {
  servicio: 'ia-generada-shadow',
  revision: 'ia.v1',
  modo: 'shadow',
  origen_dato: 'real',
  resultados: [
    { candidato: 'modelo-a', tipo: 'local', tp: 6, tn: 8, fp: 2, fn: 4, abstenciones: 0, no_evaluables: 0, fallos: 0, cobertura: 1, latencias_ms: { p50: 120, p95: 300 }, costo_usd: 0, volumen_bytes: 1000, por_categoria: categoriasIa(6) },
    { candidato: 'modelo-b', tipo: 'remoto', tp: 8, tn: 8, fp: 2, fn: 2, abstenciones: 1, no_evaluables: 0, fallos: 1, cobertura: 0.95, latencias_ms: { p50: 900 }, costo_usd: 0.4, volumen_bytes: 2000, por_categoria: categoriasIa(8) },
  ],
  variantes: [],
  oficialidad: 'no_oficial',
  causas_no_oficialidad: ['origen_no_real', 'causa_nueva'],
};

const categoriasSplicing = [
  { categoria: 'autentica', muestras: 5, evaluadas: 5, tp: 0, tn: 5, fp: 0, fn: 0, abstenciones: 0, no_evaluables: 0, fallos: 0 },
  { categoria: 'splicing', muestras: 5, evaluadas: 5, tp: 3, tn: 0, fp: 0, fn: 2, abstenciones: 0, no_evaluables: 0, fallos: 0 },
  { categoria: 'edicion_sitio', muestras: 0, evaluadas: 0, tp: 0, tn: 0, fp: 0, fn: 0, abstenciones: 0, no_evaluables: 0, fallos: 0 },
] as BloqueSplicing['resultados'][number]['por_categoria'];

const LOCALIZACION = { muestras_con_mapa: 4, muestras_con_zona: 5, cobertura_mapa: 0.8, iou_media: 0.42, iou_p50: 0.4 };

export const SPLICING: BloqueSplicing = {
  servicio: 'splicing-catnet',
  revision: 'catnet.v1',
  revision_pesos_sha256: 'a'.repeat(64),
  modo: 'shadow',
  origen_dato: 'real',
  corte_evaluacion: 0.5,
  resultados: [
    {
      candidato: 'catnet',
      tipo: 'local',
      corte_evaluacion: 0.5,
      tp: 3,
      tn: 5,
      fp: 0,
      fn: 2,
      abstenciones: 0,
      no_evaluables: 0,
      fallos: 0,
      cobertura: 1,
      latencias_ms: { p50: 2000, p95: 4000 },
      costo_usd: 0,
      volumen_bytes: 5000,
      por_categoria: categoriasSplicing,
      por_variante: [],
      localizacion: LOCALIZACION,
    },
  ],
  variantes: [],
  localizacion: LOCALIZACION,
  oficialidad: 'oficial',
  causas_no_oficialidad: [],
  candidatos_excluidos: [{ candidato: 'splicing-trufor', causa: 'licencia_no_aprobada' }],
};

export const PROCEDENCIA_SOMBRA: ProcedenciaCorrida = {
  corridaId: 's1',
  ejecutadaEn: '2026-09-19T12:00:00Z',
  creadoEn: '2026-09-19T12:01:00Z',
  origen: 'real',
  particion: 'test',
  datasetVersion: 'ds-2026-09-v1',
  datasetHash: 'abc',
  perfilEjecucionId: 'p1',
  herramienta: 'pixelguard-benchmark',
  herramientaVersion: '1.0.0',
  mvp: false,
  estado: 'incompleto',
};

/** Los tres detectores evaluados (real) y un excluido de la corrida. */
export const SOMBRA_COMPLETA: SombraCargada = {
  recaptura: { estado: 'ok', bloque: RECAPTURA_VARIADA, procedencia: PROCEDENCIA_SOMBRA },
  ia_generada: { estado: 'ok', bloque: IA, procedencia: PROCEDENCIA_SOMBRA },
  splicing: { estado: 'ok', bloque: SPLICING, procedencia: PROCEDENCIA_SOMBRA },
  excluidos: [
    { candidato: 'turbolens', causa: 'terminos_no_verificados' },
    { candidato: 'splicing-trufor', causa: 'licencia_no_aprobada' },
  ],
};

export const SOMBRA_VACIA: SombraCargada = {
  recaptura: { estado: 'vacio' },
  ia_generada: { estado: 'vacio' },
  splicing: { estado: 'vacio' },
  excluidos: [],
};
