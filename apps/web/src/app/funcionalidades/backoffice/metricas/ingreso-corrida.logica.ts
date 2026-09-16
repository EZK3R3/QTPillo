import type { EvaluacionCorridaV1 } from '@contratos/generated/ts/evaluacion_corrida.v1';

import { validarContraEsquema, type ErrorEsquema } from '../../../compartido/contratos/validador-esquema';
import type { FilaResumen } from '../../../compartido/ui/dialogo-confirmacion.component';
import { formatearFechaHora, formatearNumero } from '../../../compartido/ui/formato-es-co';
import type { ErrorHumano } from '../decision.logica';
import { ETIQUETA_ORIGEN, ETIQUETA_PARTICION } from './metricas.logica';

/**
 * Ingreso de una corrida `evaluacion_corrida.v1` desde el navegador (DA-10, DA-29): leer el archivo,
 * validarlo contra el esquema y reproducir la coherencia aritmética que `registrar_evaluacion_corrida()`
 * recalcula (`packages/contracts/backoffice_contracts.py: incoherencias_evaluacion`). La base sigue
 * siendo quien decide; aquí solo se evita una llamada que fallaría y se explica por qué.
 */

/** Tamaño máximo del archivo JSON: una corrida completa pesa unos pocos KB. */
export const TAMANO_MAXIMO_CORRIDA = 256 * 1024;

/** Misma tolerancia que `evaluacion_tasa_coherente()` (lote 39) y `TOLERANCIA` del módulo Python. */
export const TOLERANCIA_COHERENCIA = 0.0005;

/** `retirar_evaluacion_corrida()` exige un motivo de 1 a 200 caracteres. */
export const MOTIVO_RETIRO_MAXIMO = 200;

export type LecturaCorrida = { readonly ok: true; readonly valor: unknown } | { readonly ok: false; readonly error: ErrorHumano };

/** Texto del archivo → valor JSON (objeto). Tamaño, sintaxis y forma se rechazan con `MET-ARCHIVO`. */
export function leerArchivoCorrida(texto: string, bytes: number): LecturaCorrida {
  if (bytes > TAMANO_MAXIMO_CORRIDA) {
    return { ok: false, error: { codigo: 'MET-ARCHIVO', mensaje: `El archivo pesa ${formatearNumero(bytes / 1024, 0)} KiB; el máximo es ${TAMANO_MAXIMO_CORRIDA / 1024} KiB.` } };
  }
  let valor: unknown;
  try {
    valor = JSON.parse(texto);
  } catch {
    return { ok: false, error: { codigo: 'MET-ARCHIVO', mensaje: 'El archivo no es JSON válido.' } };
  }
  if (valor === null || typeof valor !== 'object' || Array.isArray(valor)) {
    return { ok: false, error: { codigo: 'MET-ARCHIVO', mensaje: 'El archivo debe contener un objeto evaluacion_corrida.v1 (no una lista ni un valor suelto).' } };
  }
  return { ok: true, valor };
}

const razon = (parte: number, total: number): number | null => (total === 0 ? null : parte / total);

/** Una tasa declarada difiere de la esperada si exactamente una es null o si se separan más de la tolerancia. */
export function difiere(declarada: number | null, esperada: number | null): boolean {
  if (declarada === null || esperada === null) return declarada !== esperada;
  return Math.abs(declarada - esperada) > TOLERANCIA_COHERENCIA;
}

function repetidos<T extends string>(valores: readonly T[]): T[] {
  const veces = new Map<T, number>();
  for (const v of valores) veces.set(v, (veces.get(v) ?? 0) + 1);
  return [...veces.entries()]
    .filter(([, n]) => n > 1)
    .map(([v]) => v)
    .sort();
}

function tasa(errores: ErrorEsquema[], ruta: string, parte: number, total: number, declarada: number | null, rutaParte: string): void {
  if (parte > total) errores.push({ ruta: rutaParte, mensaje: 'el conteo supera su total' });
  if (difiere(declarada, razon(parte, total))) errores.push({ ruta, mensaje: 'la tasa no sale de sus conteos' });
}

/**
 * Incoherencias aritméticas de una corrida ya válida contra su esquema, con la ruta JSON Pointer del
 * campo: precisión, recall y F1 desde vp/fp/fn; accuracy y exactitud desde aciertos/muestras; tasas
 * de integridad, guardrails y cobertura desde sus conteos; p50 ≤ p95; partes ≤ total; categoría,
 * código y etapa sin repetir. Una métrica es null exactamente cuando su denominador es 0.
 */
export function verificarCoherencia(corrida: EvaluacionCorridaV1): ErrorEsquema[] {
  const errores: ErrorEsquema[] = [];
  const r = corrida.resultados;

  for (const c of repetidos(r.fraude.map((i) => i.categoria))) {
    errores.push({ ruta: `/resultados/fraude/${r.fraude.findIndex((i) => i.categoria === c)}/categoria`, mensaje: `categoría repetida: ${c}` });
  }
  for (const c of repetidos(r.clasificacion.map((i) => i.codigo))) {
    errores.push({ ruta: `/resultados/clasificacion/${r.clasificacion.findIndex((i) => i.codigo === c)}/codigo`, mensaje: `código repetido: ${c}` });
  }
  for (const e of repetidos(r.latencias.map((i) => i.etapa))) {
    errores.push({ ruta: `/resultados/latencias/${r.latencias.findIndex((i) => i.etapa === e)}/etapa`, mensaje: `etapa repetida: ${e}` });
  }

  r.fraude.forEach((item, i) => {
    const esperadas: Record<'precision' | 'recall' | 'f1', number | null> = {
      precision: razon(item.vp, item.vp + item.fp),
      recall: razon(item.vp, item.vp + item.fn),
      f1: razon(2 * item.vp, 2 * item.vp + item.fp + item.fn),
    };
    for (const metrica of ['precision', 'recall', 'f1'] as const) {
      if (difiere(item[metrica], esperadas[metrica])) errores.push({ ruta: `/resultados/fraude/${i}/${metrica}`, mensaje: `${metrica} no sale de vp, fp y fn` });
    }
  });

  r.clasificacion.forEach((item, i) => {
    tasa(errores, `/resultados/clasificacion/${i}/accuracy`, item.aciertos, item.muestras, item.accuracy, `/resultados/clasificacion/${i}/aciertos`);
  });

  if (r.ocr) tasa(errores, '/resultados/ocr/exactitud', r.ocr.aciertos, r.ocr.muestras, r.ocr.exactitud, '/resultados/ocr/aciertos');

  r.latencias.forEach((item, i) => {
    if (item.p50_ms > item.p95_ms) errores.push({ ruta: `/resultados/latencias/${i}/p50_ms`, mensaje: 'p50_ms es mayor que p95_ms' });
  });

  if (r.integridad) {
    tasa(errores, '/resultados/integridad/tasa_integridad', r.integridad.integros, r.integridad.reportes, r.integridad.tasa_integridad, '/resultados/integridad/integros');
    if (r.integridad.rupturas > r.integridad.reportes) errores.push({ ruta: '/resultados/integridad/rupturas', mensaje: 'el conteo supera su total' });
  }

  if (r.guardrails) {
    tasa(errores, '/resultados/guardrails/tasa_deteccion', r.guardrails.detectadas, r.guardrails.muestras, r.guardrails.tasa_deteccion, '/resultados/guardrails/detectadas');
    tasa(errores, '/resultados/guardrails/tasa_desviacion', r.guardrails.desviadas, r.guardrails.muestras, r.guardrails.tasa_desviacion, '/resultados/guardrails/desviadas');
  }

  if (r.cobertura) {
    const total = r.cobertura.corridas_reales + r.cobertura.corridas_simuladas;
    tasa(errores, '/resultados/cobertura/tasa_real', r.cobertura.corridas_reales, total, r.cobertura.tasa_real, '/resultados/cobertura/corridas_reales');
  }

  return errores;
}

export interface ValidacionCorrida {
  readonly valido: boolean;
  /** Errores de esquema primero; si el esquema pasa, los de coherencia. */
  readonly errores: readonly ErrorEsquema[];
  /** La corrida tipada solo cuando es válida y coherente. */
  readonly corrida: EvaluacionCorridaV1 | null;
}

/** Esquema `evaluacion_corrida.v1` en el navegador y, si pasa, la coherencia aritmética. Nunca lanza. */
export async function validarCorrida(valor: unknown): Promise<ValidacionCorrida> {
  const esquema = await validarContraEsquema('evaluacion_corrida.v1', valor);
  if (!esquema.valido) return { valido: false, errores: esquema.errores, corrida: null };
  const corrida = valor as EvaluacionCorridaV1;
  const coherencia = verificarCoherencia(corrida);
  return coherencia.length ? { valido: false, errores: coherencia, corrida: null } : { valido: true, errores: [], corrida };
}

/** Familias con resultados en la corrida (para el resumen previo al registro). */
export function familiasConDatos(corrida: EvaluacionCorridaV1): string[] {
  const r = corrida.resultados;
  const familias: string[] = [];
  if (r.fraude.length) familias.push(`fraude (${r.fraude.length})`);
  if (r.clasificacion.length) familias.push(`clasificación (${r.clasificacion.length})`);
  if (r.ocr) familias.push('OCR');
  if (r.latencias.length) familias.push(`latencias (${r.latencias.length})`);
  if (r.integridad) familias.push('integridad');
  if (r.guardrails) familias.push('guardrails');
  if (r.cobertura) familias.push('cobertura');
  return familias;
}

/** Filas del diálogo de confirmación y de la vista previa. Solo procedencia y conteos: la corrida no trae PII. */
export function resumenCorrida(corrida: EvaluacionCorridaV1): FilaResumen[] {
  return [
    { etiqueta: 'Origen de los datos', valor: ETIQUETA_ORIGEN[corrida.origen_dato] },
    { etiqueta: 'Ejecutada', valor: formatearFechaHora(corrida.ejecutada_en) },
    { etiqueta: 'Dataset', valor: `${corrida.dataset.version} · ${ETIQUETA_PARTICION[corrida.dataset.particion]}${corrida.dataset.semilla === null ? '' : ` · semilla ${corrida.dataset.semilla}`}` },
    { etiqueta: 'Hash del dataset', valor: `${corrida.dataset.hash.slice(0, 12)}…` },
    { etiqueta: 'Perfil de ejecución', valor: corrida.perfil_ejecucion_id },
    { etiqueta: 'Versión del prompt', valor: corrida.prompt_version ?? 'Sin VLM' },
    { etiqueta: 'Herramienta', valor: `${corrida.herramienta.nombre} ${corrida.herramienta.version}${corrida.herramienta.commit ? ` (${corrida.herramienta.commit.slice(0, 7)})` : ''}` },
    { etiqueta: 'Estado', valor: `${corrida.estado}${corrida.mvp ? ' · MVP (no calibrada)' : ''}` },
    { etiqueta: 'Resultados', valor: familiasConDatos(corrida).join(', ') || 'sin resultados' },
  ];
}

/** Motivo de retiro: obligatorio, no vacío y de hasta 200 caracteres (la base lo vuelve a exigir). */
export function validarMotivoRetiro(motivo: string): string | null {
  const limpio = motivo.trim();
  if (!limpio) return 'Escribe el motivo del retiro.';
  if (motivo.length > MOTIVO_RETIRO_MAXIMO) return `El motivo no puede superar ${MOTIVO_RETIRO_MAXIMO} caracteres.`;
  return null;
}
