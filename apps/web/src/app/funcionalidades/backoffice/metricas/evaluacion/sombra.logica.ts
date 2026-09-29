import type {
  CandidatoExcluido,
  CorteRecaptura,
  EvaluacionCorridaV1,
  LocalizacionSplicing,
  ResultadoCandidatoIa,
  ResultadoCandidatoSplicing,
  SegmentoRecaptura,
} from '@contratos/generated/ts/evaluacion_corrida.v1';
import type { EChartsCoreOption } from 'echarts/core';

import type { FilaIntervalos } from '../../../../compartido/graficas/intervalos.logica';
import { estiloSerieLinea } from '../../../../compartido/graficas/tema-graficas';
import type { EjeMatriz } from '../../../../compartido/graficas/matriz-calor.logica';
import type { ColumnaTabla, FilaTabla } from '../../../../compartido/graficas/tabla-datos.component';
import { formatearNumero } from '../../../../compartido/ui/formato-es-co';
import { fraccion, type Fraccion } from '../estadistica.logica';
import { COLUMNAS_PROCEDENCIA, metricasConfusion, type MetricasConfusion, type ProcedenciaCorrida } from './benchmark.logica';

/**
 * Detectores en sombra (EV-12, DD-3): recaptura, imagen generada por IA y splicing se evalúan sin decidir nada. Por
 * detector se lee la última corrida del origen y la partición que trae su bloque `<detector>_shadow` (solo ese
 * fragmento). Aquí se arma lo que se pinta: la curva de operación de recaptura por corte, la matriz 2×2 del corte
 * elegido, los intervalos por candidato (nunca «el mejor»), la matriz categoría × resultado, la localización de splicing,
 * los excluidos y el texto de las causas de no oficialidad. Funciones puras.
 */

type Resultados = EvaluacionCorridaV1['resultados'];
export type BloqueRecaptura = NonNullable<Resultados['recaptura_shadow']>;
export type BloqueIa = NonNullable<Resultados['ia_generada_shadow']>;
export type BloqueSplicing = NonNullable<Resultados['splicing_shadow']>;
export type Candidato = ResultadoCandidatoIa | ResultadoCandidatoSplicing;

export type DetectorSombra = 'recaptura' | 'ia_generada' | 'splicing';
export const DETECTORES_SOMBRA: readonly DetectorSombra[] = ['recaptura', 'ia_generada', 'splicing'];

export const ETIQUETA_DETECTOR: Readonly<Record<DetectorSombra, string>> = {
  recaptura: 'Recaptura de pantalla',
  ia_generada: 'Imagen generada por IA',
  splicing: 'Edición por empalme (splicing)',
};

/** `select` de un detector: la procedencia y su bloque (splicing añade los candidatos excluidos de la corrida). */
export function seleccionSombra(detector: DetectorSombra): string {
  const extra = detector === 'splicing' ? ',excluidos:payload->resultados->candidatos_excluidos' : '';
  return `${COLUMNAS_PROCEDENCIA},bloque:payload->resultados->${detector}_shadow${extra}`;
}

/** Columna del filtro «bloque no nulo»: con `->>` una clave ausente o un `null` JSON son NULL de SQL. */
export function columnaFiltroSombra(detector: DetectorSombra): string {
  return `payload->resultados->>${detector}_shadow`;
}

export type ResultadoSombra<T> =
  | { readonly estado: 'ok'; readonly bloque: T; readonly procedencia: ProcedenciaCorrida }
  | { readonly estado: 'vacio' }
  | { readonly estado: 'error'; readonly codigo: string; readonly mensaje: string };

export interface SombraCargada {
  readonly recaptura: ResultadoSombra<BloqueRecaptura>;
  readonly ia_generada: ResultadoSombra<BloqueIa>;
  readonly splicing: ResultadoSombra<BloqueSplicing>;
  /** `resultados.candidatos_excluidos` de la corrida de splicing (los del bloque se unen en `excluidosUnicos`). */
  readonly excluidos: readonly CandidatoExcluido[];
}

/** Detectores con bloque evaluado en el origen y la partición. */
export function detectoresEvaluados(s: SombraCargada): number {
  return DETECTORES_SOMBRA.filter((d) => s[d].estado === 'ok').length;
}

const CAUSA_NO_OFICIAL: Readonly<Record<string, string>> = {
  origen_no_real: 'el origen de los datos no es real',
  particion_no_test: 'la partición no es la de prueba (test)',
  dataset_no_listo: 'el dataset no está listo',
  dataset_no_activo: 'el dataset no está activo',
  hash_no_coincide: 'el hash del dataset no coincide con el registrado',
  licencia_no_aprobada: 'la licencia del modelo no está aprobada',
  revision_no_autorizada: 'la revisión del modelo no está autorizada',
  muestras_no_procesadas: 'no se procesaron todas las muestras',
  resultado_obligatorio_ausente: 'falta un resultado obligatorio',
  smoke_ausente: 'falta la prueba de humo del servicio',
  autorizacion_ausente: 'falta la autorización del proveedor',
  transferencia_no_cerrada: 'la transferencia de datos al proveedor no está cerrada',
  catalogo_no_completo: 'el catálogo de categorías está incompleto',
  candidato_excluido: 'hay candidatos excluidos',
};

/** Causa de no oficialidad en palabras; una desconocida se muestra con espacios en lugar de guiones bajos. */
export function textoCausa(causa: string): string {
  return CAUSA_NO_OFICIAL[causa] ?? causa.replace(/_/g, ' ');
}

export const ETIQUETA_EXCLUSION: Readonly<Record<CandidatoExcluido['causa'], string>> = {
  terminos_no_verificados: 'términos de uso sin verificar',
  autorizacion_ausente: 'falta la autorización',
  aceptacion_pendiente: 'aceptación pendiente',
  adaptador_no_disponible: 'adaptador no disponible',
  licencia_no_aprobada: 'licencia no aprobada',
};

/** Excluidos del bloque de splicing y de la corrida, sin repetir el par candidato–causa. */
export function excluidosUnicos(...listas: readonly (readonly CandidatoExcluido[] | undefined)[]): CandidatoExcluido[] {
  const vistos = new Map<string, CandidatoExcluido>();
  for (const e of listas.flatMap((l) => l ?? [])) vistos.set(`${e.candidato}|${e.causa}`, e);
  return [...vistos.values()];
}

// ── Recaptura: curva de operación por corte ─────────────────────────────────────────────────────

export interface PuntoCorte extends MetricasConfusion {
  readonly corte: number;
  readonly cobertura: number | null;
  readonly abstenciones: number;
  readonly noEvaluables: number;
  readonly fallos: number;
}

function aPunto(c: CorteRecaptura): PuntoCorte {
  return {
    corte: c.corte,
    ...metricasConfusion(c.tp, c.fp, c.fn, c.tn),
    cobertura: c.cobertura,
    abstenciones: c.abstenciones,
    noEvaluables: c.no_evaluables,
    fallos: c.fallos,
  };
}

/** Puntos de la curva ordenados por corte. */
export function puntosCorte(bloque: BloqueRecaptura): PuntoCorte[] {
  return bloque.cortes.map(aPunto).sort((a, b) => a.corte - b.corte);
}

/** El corte evaluado más cercano a `valor` (el declarado puede no coincidir exactamente con un corte medido). */
export function corteMasCercano(bloque: BloqueRecaptura, valor: number): number {
  return puntosCorte(bloque).reduce((mejor, p) => (Math.abs(p.corte - valor) < Math.abs(mejor - valor) ? p.corte : mejor), bloque.cortes[0]!.corte);
}

export function puntoEn(bloque: BloqueRecaptura, corte: number): PuntoCorte {
  const cercano = corteMasCercano(bloque, corte);
  return puntosCorte(bloque).find((p) => p.corte === cercano)!;
}

/** «0,5», «0,05»: el corte con coma decimal y sin ceros sobrantes. */
export function formatearCorte(corte: number): string {
  return String(Math.round(corte * 1000) / 1000).replace('.', ',');
}

const porcentaje = (v: number | null): number | null => (v === null ? null : Math.round(v * 1000) / 10);

export interface EstiloReferencias {
  /** Color de las líneas de referencia (`--qx-grafica-contexto`). */
  readonly referencia: string;
  /** Color del texto de sus etiquetas (`--qx-text-muted`). */
  readonly texto: string;
  /** Superficie (`--qx-bg`): anillo de los marcadores. */
  readonly fondo: string;
}

/**
 * Curva de operación: precisión, recall, F1 y cobertura (en %) por corte, con la línea del corte declarado
 * (`corte_reporte`, continua) y, si es otro, la del elegido (discontinua). Series en el orden fijo de la paleta.
 */
export function opcionCurvaRecaptura(bloque: BloqueRecaptura, elegido: number, estilo: EstiloReferencias): EChartsCoreOption {
  const puntos = puntosCorte(bloque);
  const etiquetas = puntos.map((p) => formatearCorte(p.corte));
  const declarado = formatearCorte(corteMasCercano(bloque, bloque.corte_reporte));
  const elegida = formatearCorte(corteMasCercano(bloque, elegido));
  const linea = (nombre: string, tipo: 'solid' | 'dashed', xAxis: string) => ({
    xAxis,
    name: nombre,
    lineStyle: { color: estilo.referencia, type: tipo, width: 1 },
    label: { formatter: nombre, color: estilo.texto },
  });
  const referencias =
    declarado === elegida ? [linea(`Corte declarado y elegido ${declarado}`, 'solid', declarado)] : [linea(`Declarado ${declarado}`, 'solid', declarado), linea(`Elegido ${elegida}`, 'dashed', elegida)];
  const serie = (nombre: string, valores: (number | null)[], i: number) => ({
    name: nombre,
    type: 'line',
    connectNulls: false,
    ...estiloSerieLinea({ fondo: estilo.fondo }),
    data: valores,
    ...(i === 0 ? { markLine: { symbol: 'none', silent: true, data: referencias } } : {}),
  });
  return {
    tooltip: { trigger: 'axis' },
    xAxis: { type: 'category', name: 'Corte', data: etiquetas },
    yAxis: { type: 'value', min: 0, max: 100, axisLabel: { formatter: '{value} %' } },
    series: [
      serie('Precisión', puntos.map((p) => porcentaje(p.precision.valor)), 0),
      serie('Recall', puntos.map((p) => porcentaje(p.recall.valor)), 1),
      serie('F1', puntos.map((p) => porcentaje(p.f1)), 2),
      serie('Cobertura', puntos.map((p) => porcentaje(p.cobertura)), 3),
    ],
  };
}

export const COLUMNAS_CURVA: readonly ColumnaTabla[] = [
  { clave: 'corte', etiqueta: 'Corte' },
  { clave: 'precision', etiqueta: 'Precisión', formato: 'porcentaje' },
  { clave: 'recall', etiqueta: 'Recall', formato: 'porcentaje' },
  { clave: 'f1', etiqueta: 'F1', formato: 'porcentaje' },
  { clave: 'cobertura', etiqueta: 'Cobertura', formato: 'porcentaje' },
  { clave: 'vp', etiqueta: 'VP', formato: 'entero' },
  { clave: 'fp', etiqueta: 'FP', formato: 'entero' },
  { clave: 'fn', etiqueta: 'FN', formato: 'entero' },
  { clave: 'vn', etiqueta: 'VN', formato: 'entero' },
];

export function filasCurva(bloque: BloqueRecaptura): FilaTabla[] {
  return puntosCorte(bloque).map((p) => ({
    corte: formatearCorte(p.corte),
    precision: p.precision.valor,
    recall: p.recall.valor,
    f1: p.f1,
    cobertura: p.cobertura,
    vp: p.vp,
    fp: p.fp,
    fn: p.fn,
    vn: p.vn,
  }));
}

export interface Matriz {
  readonly filas: readonly EjeMatriz[];
  readonly columnas: readonly EjeMatriz[];
  readonly valores: readonly (readonly number[])[];
}

/** 2×2 del corte: filas = verdad (recaptura / auténtica), columnas = lo que dijo el detector; la diagonal son aciertos. */
export function matrizConfusion(p: PuntoCorte): Matriz {
  const ejes = (prefijo: string): EjeMatriz[] => [
    { clave: 'positivo', etiqueta: `${prefijo}: recaptura` },
    { clave: 'negativo', etiqueta: `${prefijo}: auténtica` },
  ];
  return {
    filas: ejes('Real'),
    columnas: ejes('Detector'),
    valores: [
      [p.vp, p.fn],
      [p.fp, p.vn],
    ],
  };
}

/** «p50 10 ms · p95 20 ms · max 20 ms» (las claves que traiga, en milisegundos); vacío → «Sin latencias». */
export function textoLatencias(latencias: Readonly<Record<string, number | undefined>>): string {
  const partes = Object.entries(latencias)
    .filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]))
    .map(([clave, ms]) => `${clave} ${formatearNumero(ms, ms < 10 ? 1 : 0)} ms`);
  return partes.length ? partes.join(' · ') : 'Sin latencias';
}

export const COLUMNAS_SEGMENTOS: readonly ColumnaTabla[] = [
  { clave: 'eje', etiqueta: 'Eje' },
  { clave: 'valor', etiqueta: 'Valor' },
  { clave: 'muestras', etiqueta: 'Muestras', formato: 'entero' },
  { clave: 'evaluadas', etiqueta: 'Evaluadas', formato: 'entero' },
  { clave: 'cobertura', etiqueta: 'Cobertura', formato: 'porcentaje' },
];

export function filasSegmentos(segmentos: readonly SegmentoRecaptura[]): FilaTabla[] {
  return segmentos.map((s) => ({ eje: s.eje.replace(/_/g, ' '), valor: s.valor, muestras: s.muestras, evaluadas: s.evaluadas, cobertura: s.cobertura }));
}

// ── Candidatos de ia_generada y splicing ─────────────────────────────────────────────────────────

/** Una fila por candidato con precisión (serie 1) y recall (serie 2) y su IC de Wilson, en el orden del bloque. */
export function filasIntervalosCandidatos(resultados: readonly Candidato[]): FilaIntervalos[] {
  return resultados.map((r) => {
    const m = metricasConfusion(r.tp, r.fp, r.fn, r.tn);
    const marca = (serie: 0 | 1, f: Fraccion) => ({ serie, punto: f.valor, desde: f.ic95?.bajo ?? null, hasta: f.ic95?.alto ?? null });
    return {
      clave: r.candidato,
      etiqueta: r.candidato,
      marcas: [marca(0, m.precision), marca(1, m.recall)],
      texto: `Precisión ${textoFraccion(m.precision)} · Recall ${textoFraccion(m.recall)}${sufijoNPequeno(m.precision, m.recall)}`,
    };
  });
}

export const N_PEQUENO_TEXTO = 'n pequeño';

/** « · n pequeño» si alguna proporción tiene 0 < n < 30 (EV-14); vacío si no. */
export function sufijoNPequeno(...fracciones: readonly Fraccion[]): string {
  return fracciones.some((f) => f.nPequeno) ? ` · ${N_PEQUENO_TEXTO}` : '';
}

/** «75,0 % (3 de 4; IC 95 %: 30,1–95,4 %)» o «No calculable (n = 0)». */
export function textoFraccion(f: Fraccion): string {
  if (f.valor === null || !f.ic95) return f.texto;
  const pct = (v: number) => formatearNumero(v * 100, 1);
  return `${pct(f.valor)} % (${f.texto}; IC 95 %: ${pct(f.ic95.bajo)}–${pct(f.ic95.alto)} %)`;
}

export const COLUMNAS_CANDIDATOS: readonly ColumnaTabla[] = [
  { clave: 'candidato', etiqueta: 'Candidato' },
  { clave: 'tipo', etiqueta: 'Tipo' },
  { clave: 'precision', etiqueta: 'Precisión', formato: 'porcentaje' },
  { clave: 'recall', etiqueta: 'Recall', formato: 'porcentaje' },
  { clave: 'f1', etiqueta: 'F1', formato: 'porcentaje' },
  { clave: 'vp', etiqueta: 'VP', formato: 'entero' },
  { clave: 'fp', etiqueta: 'FP', formato: 'entero' },
  { clave: 'fn', etiqueta: 'FN', formato: 'entero' },
  { clave: 'vn', etiqueta: 'VN', formato: 'entero' },
  { clave: 'abstenciones', etiqueta: 'Abstenciones', formato: 'entero' },
  { clave: 'no_evaluables', etiqueta: 'No evaluables', formato: 'entero' },
  { clave: 'fallos', etiqueta: 'Fallos', formato: 'entero' },
  { clave: 'cobertura', etiqueta: 'Cobertura', formato: 'porcentaje' },
  { clave: 'latencias', etiqueta: 'Latencias' },
];

export function filasCandidatos(resultados: readonly Candidato[]): FilaTabla[] {
  return resultados.map((r) => {
    const m = metricasConfusion(r.tp, r.fp, r.fn, r.tn);
    return {
      candidato: r.candidato,
      tipo: r.tipo === 'local' ? 'Local' : 'Remoto',
      precision: m.precision.valor,
      recall: m.recall.valor,
      f1: m.f1,
      vp: r.tp,
      fp: r.fp,
      fn: r.fn,
      vn: r.tn,
      abstenciones: r.abstenciones,
      no_evaluables: r.no_evaluables,
      fallos: r.fallos,
      cobertura: r.cobertura,
      latencias: textoLatencias(r.latencias_ms),
    };
  });
}

export interface RangoCandidatos {
  readonly min: number;
  readonly max: number;
  /** Candidatos con F1 calculable. */
  readonly candidatos: number;
}

/** Rango de F1 entre candidatos (nunca se elige «el mejor»); `null` si ninguno es calculable. */
export function rangoF1(resultados: readonly Candidato[]): RangoCandidatos | null {
  const valores = resultados.map((r) => metricasConfusion(r.tp, r.fp, r.fn, r.tn).f1).filter((v): v is number => v !== null);
  return valores.length ? { min: Math.min(...valores), max: Math.max(...valores), candidatos: valores.length } : null;
}

/** Columnas de la matriz categoría × resultado. */
export const RESULTADOS_CATEGORIA: readonly EjeMatriz[] = [
  { clave: 'tp', etiqueta: 'VP' },
  { clave: 'fn', etiqueta: 'FN' },
  { clave: 'fp', etiqueta: 'FP' },
  { clave: 'tn', etiqueta: 'VN' },
  { clave: 'abstenciones', etiqueta: 'Abstenciones' },
  { clave: 'no_evaluables', etiqueta: 'No evaluables' },
  { clave: 'fallos', etiqueta: 'Fallos' },
];

const ETIQUETA_CATEGORIA: Readonly<Record<string, string>> = {
  autentica: 'Auténtica',
  recaptura: 'Recaptura',
  editada: 'Editada',
  ia_generada: 'Generada por IA',
  duplicada: 'Duplicada',
  adversarial: 'Adversarial',
  splicing: 'Empalme (splicing)',
  copy_move: 'Copia y movimiento',
  edicion_sitio: 'Edición en sitio (placa repintada)',
};

export function etiquetaCategoria(categoria: string): string {
  return ETIQUETA_CATEGORIA[categoria] ?? categoria;
}

type ClaveResultado = 'tp' | 'fn' | 'fp' | 'tn' | 'abstenciones' | 'no_evaluables' | 'fallos';

/** Matriz categoría × resultado de un candidato (las categorías en el orden del bloque, sin omitir las no medidas). */
export function matrizCategorias(candidato: Candidato): Matriz {
  const categorias = candidato.por_categoria as readonly (Record<ClaveResultado, number> & { categoria: string })[];
  return {
    filas: categorias.map((c) => ({ clave: c.categoria, etiqueta: etiquetaCategoria(c.categoria) })),
    columnas: RESULTADOS_CATEGORIA,
    valores: categorias.map((c) => RESULTADOS_CATEGORIA.map((r) => c[r.clave as ClaveResultado])),
  };
}

/** Tasa marcada por categoría: las que el detector marcó (VP + FP) de las decididas (VP + FP + FN + VN), con Wilson. */
export function filasMarcadas(candidato: Candidato): FilaIntervalos[] {
  return candidato.por_categoria.map((c) => {
    const f = fraccion(c.tp + c.fp, c.tp + c.fp + c.fn + c.tn);
    return {
      clave: c.categoria,
      etiqueta: etiquetaCategoria(c.categoria),
      marcas: [{ serie: 0, punto: f.valor, desde: f.ic95?.bajo ?? null, hasta: f.ic95?.alto ?? null }],
      texto: `${textoFraccion(f)}${sufijoNPequeno(f)}`,
    };
  });
}

export interface LocalizacionTexto {
  readonly cobertura: Fraccion;
  readonly iouMedia: number | null;
  readonly iouP50: number | null;
}

/** Cobertura del mapa (muestras con mapa de las que tienen zona marcada) e IoU media y mediana. */
export function localizacion(l: LocalizacionSplicing): LocalizacionTexto {
  return { cobertura: fraccion(l.muestras_con_mapa, l.muestras_con_zona), iouMedia: l.iou_media, iouP50: l.iou_p50 };
}

/** Muestras evaluadas de las esperadas en la corrida de recaptura. */
export function muestrasEvaluadas(bloque: BloqueRecaptura): Fraccion {
  return fraccion(bloque.muestras_evaluadas, bloque.muestras_esperadas);
}
