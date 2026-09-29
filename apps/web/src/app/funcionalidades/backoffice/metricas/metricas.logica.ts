import type { Database } from '@contratos/generated/database.types';
import type { EvaluacionCorridaV1 } from '@contratos/generated/ts/evaluacion_corrida.v1';
import type { MetasRetoV1 } from '@contratos/generated/ts/metas_reto.v1';
import type { EChartsCoreOption } from 'echarts/core';

import type { FilaIntervalos } from '../../../compartido/graficas/intervalos.logica';
import { colorEntidad, type PaletaGraficas } from '../../../compartido/graficas/tema-graficas';
import type { ColumnaTabla, FilaTabla } from '../../../compartido/graficas/tabla-datos.component';
import { formatearFechaCorta, formatearNumero } from '../../../compartido/ui/formato-es-co';
import type { ErrorHumano } from '../decision.logica';

/**
 * Lógica pura del tablero de métricas (DA-09, DA-11, DA-12). Todo lo que decide qué se muestra y cómo
 * se compara con las metas vive aquí, sin Angular ni red, para que el spec lo cubra al 95 %.
 * Los tipos salen de los contratos generados: filas de `evaluaciones_ultima`/`evaluaciones_serie`,
 * `metas_reto.v1` y `evaluacion_corrida.v1`. Nunca se inventan campos.
 */
type Funciones = Database['public']['Functions'];

/** Fila tal como la declara el tipo generado de las RPC de evaluaciones. */
export type FilaRpcEvaluacion = Funciones['evaluaciones_ultima']['Returns'][number];
export type OrigenDato = Database['public']['Enums']['origen_dato'];
export type Particion = EvaluacionCorridaV1['dataset']['particion'];
export type Meta = MetasRetoV1['metas'][number];
export type Familia = Meta['familia'];
export type Metrica = Meta['metrica'];
export type DimensionTipo = Meta['dimension_tipo'];

/**
 * Fila de evaluaciones tal como la usa la pantalla. El tipo generado declara `valor`, `perfil_clave` y
 * `prompt_version` sin null, pero la base los devuelve nulos (métrica no calculable, perfil no legible,
 * corrida sin VLM); aquí se hacen explícitos.
 */
export type FilaEvaluacion = Omit<FilaRpcEvaluacion, 'valor' | 'perfil_clave' | 'prompt_version'> & {
  readonly valor: number | null;
  readonly perfil_clave: string | null;
  readonly prompt_version: string | null;
};

export const ORIGENES: readonly OrigenDato[] = ['real', 'simulado'];
export const PARTICIONES: readonly Particion[] = ['test', 'valid', 'train', 'completo'];
export const FAMILIAS: readonly Familia[] = ['fraude', 'clasificacion', 'ocr', 'latencia', 'integridad', 'guardrails', 'cobertura'];

export const ETIQUETA_ORIGEN: Readonly<Record<OrigenDato, string>> = { real: 'Real', simulado: 'Simulado' };
export const ETIQUETA_PARTICION: Readonly<Record<Particion, string>> = {
  test: 'Prueba (test)',
  valid: 'Validación (valid)',
  train: 'Entrenamiento (train)',
  completo: 'Completo',
};
export const ETIQUETA_FAMILIA: Readonly<Record<Familia, string>> = {
  fraude: 'Fraude por categoría',
  clasificacion: 'Clasificación del código',
  ocr: 'OCR de placa',
  latencia: 'Latencias',
  integridad: 'Integridad de la cadena',
  guardrails: 'Guardrails del VLM',
  cobertura: 'Cobertura de datos reales',
};
export const ETIQUETA_METRICA: Readonly<Record<Metrica, string>> = {
  precision: 'Precisión',
  recall: 'Recall',
  f1: 'F1',
  accuracy: 'Exactitud del código',
  exactitud: 'Exactitud de la placa',
  p50_ms: 'p50',
  p95_ms: 'p95',
  tasa_integridad: 'Reportes íntegros',
  tasa_deteccion: 'Inyecciones detectadas',
  tasa_desviacion: 'Clasificaciones desviadas',
  tasa_real: 'Corridas reales',
};
export const ETIQUETA_DIMENSION: Readonly<Record<DimensionTipo, string>> = {
  total: 'Total',
  categoria: 'Categoría',
  codigo: 'Código',
  etapa: 'Etapa',
};

/** Mismo dominio que el CHECK `evaluacion_resultados_metrica` (lote 39) y `metas_reto.v1`. */
export const METRICAS_POR_FAMILIA: Readonly<Record<Familia, readonly Metrica[]>> = {
  fraude: ['precision', 'recall', 'f1'],
  clasificacion: ['accuracy'],
  ocr: ['exactitud'],
  latencia: ['p50_ms', 'p95_ms'],
  integridad: ['tasa_integridad'],
  guardrails: ['tasa_deteccion', 'tasa_desviacion'],
  cobertura: ['tasa_real'],
};

const CATEGORIAS_FRAUDE = ['autentica', 'recaptura', 'editada', 'ia_generada', 'duplicada'] as const;
const ETIQUETA_CATEGORIA: Readonly<Record<string, string>> = {
  autentica: 'Auténtica',
  recaptura: 'Recaptura',
  editada: 'Editada',
  ia_generada: 'Generada por IA',
  duplicada: 'Duplicada',
};

export const AVISO_SIMULADO = 'Datos simulados: no son evidencia del reto y nunca se agregan con los reales.';

const esFamilia = (v: unknown): v is Familia => typeof v === 'string' && (FAMILIAS as readonly string[]).includes(v);

/** Una tasa se muestra en % (0..1); p50/p95 en milisegundos. */
export function esTasa(metrica: string): boolean {
  return metrica !== 'p50_ms' && metrica !== 'p95_ms';
}

const aNumero = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

const aTexto = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/**
 * Normaliza lo que devuelve PostgREST para las RPC de evaluaciones: `valor` numeric puede llegar como
 * número, texto o null; las filas sin las claves mínimas se descartan (fallo cerrado, sin ceros).
 */
export function normalizarFilas(datos: unknown): FilaEvaluacion[] {
  if (!Array.isArray(datos)) return [];
  const filas: FilaEvaluacion[] = [];
  for (const cruda of datos) {
    if (!cruda || typeof cruda !== 'object') continue;
    const f = cruda as Record<string, unknown>;
    const corridaId = aTexto(f['corrida_id']);
    const ejecutadaEn = aTexto(f['ejecutada_en']);
    const origen = aTexto(f['origen_dato']);
    const familia = aTexto(f['familia']);
    const metrica = aTexto(f['metrica']);
    const dimensionTipo = aTexto(f['dimension_tipo']);
    const dimensionValor = aTexto(f['dimension_valor']);
    const n = aNumero(f['n']);
    if (!corridaId || !ejecutadaEn || !familia || !metrica || !dimensionTipo || !dimensionValor || n === null) continue;
    if (origen !== 'real' && origen !== 'simulado') continue;
    filas.push({
      corrida_id: corridaId,
      ejecutada_en: ejecutadaEn,
      origen_dato: origen,
      particion: aTexto(f['particion']) ?? '',
      mvp: f['mvp'] === true,
      estado_corrida: aTexto(f['estado_corrida']) ?? '',
      perfil_ejecucion_id: aTexto(f['perfil_ejecucion_id']) ?? '',
      perfil_clave: aTexto(f['perfil_clave']),
      prompt_version: aTexto(f['prompt_version']),
      dataset_version: aTexto(f['dataset_version']) ?? '',
      dataset_hash: aTexto(f['dataset_hash']) ?? '',
      familia,
      metrica,
      dimension_tipo: dimensionTipo,
      dimension_valor: dimensionValor,
      valor: aNumero(f['valor']),
      n,
    });
  }
  return filas;
}

/** «83,3 % (n = 60)», «1.240 ms (n = 58)» o «No calculable (n = 0)». Cada porcentaje lleva su n. */
export function formatearValor(metrica: string, valor: number | null, n: number): string {
  const muestra = `(n = ${formatearNumero(n, 0)})`;
  if (valor === null || !Number.isFinite(valor)) return `No calculable ${muestra}`;
  return esTasa(metrica) ? `${formatearNumero(valor * 100, 1)} % ${muestra}` : `${formatearNumero(valor, 0)} ms ${muestra}`;
}

/** Valor listo para la gráfica: tasas en 0..100 con un decimal; milisegundos enteros; null se conserva. */
export function valorGrafica(metrica: string, valor: number | null): number | null {
  if (valor === null || !Number.isFinite(valor)) return null;
  return esTasa(metrica) ? Math.round(valor * 1000) / 10 : Math.round(valor);
}

export function etiquetaOrigen(origen: OrigenDato): string {
  return ETIQUETA_ORIGEN[origen];
}

/** Sufijo de los títulos cuando el origen es simulado: «Fraude por categoría (simulado)». */
export function sufijoOrigen(origen: OrigenDato): string {
  return origen === 'simulado' ? ' (simulado)' : '';
}

export function etiquetaDimensionValor(dimensionTipo: string, valor: string): string {
  if (dimensionTipo === 'categoria') return ETIQUETA_CATEGORIA[valor] ?? valor;
  if (dimensionTipo === 'total' || valor === 'total') return 'Total';
  return valor;
}

export interface Procedencia {
  readonly corridaId: string;
  readonly ejecutadaEn: string;
  readonly origen: OrigenDato;
  readonly particion: string;
  readonly mvp: boolean;
  readonly estado: string;
  readonly perfilEjecucionId: string;
  readonly perfilClave: string | null;
  readonly promptVersion: string | null;
  readonly datasetVersion: string;
  readonly datasetHash: string;
}

/** Con qué se calculó la corrida (todas las filas de `evaluaciones_ultima` comparten la corrida). */
export function procedenciaDe(filas: readonly FilaEvaluacion[]): Procedencia | null {
  const [f] = filas;
  if (!f) return null;
  return {
    corridaId: f.corrida_id,
    ejecutadaEn: f.ejecutada_en,
    origen: f.origen_dato,
    particion: f.particion,
    mvp: f.mvp,
    estado: f.estado_corrida,
    perfilEjecucionId: f.perfil_ejecucion_id,
    perfilClave: f.perfil_clave,
    promptVersion: f.prompt_version,
    datasetVersion: f.dataset_version,
    datasetHash: f.dataset_hash,
  };
}

export type FilasPorFamilia = Readonly<Record<Familia, readonly FilaEvaluacion[]>>;

/** Agrupa por familia conocida; una familia fuera del dominio se ignora (fallo cerrado). */
export function agruparPorFamilia(filas: readonly FilaEvaluacion[]): FilasPorFamilia {
  const grupos: Record<Familia, FilaEvaluacion[]> = {
    fraude: [],
    clasificacion: [],
    ocr: [],
    latencia: [],
    integridad: [],
    guardrails: [],
    cobertura: [],
  };
  for (const fila of filas) if (esFamilia(fila.familia)) grupos[fila.familia].push(fila);
  return grupos;
}

// ── Metas ────────────────────────────────────────────────────────────────────────────────────

export type EstadoMeta = 'cumple' | 'no_cumple' | 'sin_dato' | 'sin_meta';

export interface MetaEvaluada {
  readonly estado: EstadoMeta;
  readonly meta: Meta | null;
  /** Fila comparada, si la corrida la trae. */
  readonly fila: FilaEvaluacion | null;
  /** «F1 · Recaptura» para listar la meta junto a su gráfica. */
  readonly etiqueta: string;
  /** «≥ 80 %», «≤ 5.000 ms» o '' sin meta. */
  readonly objetivo: string;
}

export const ETIQUETA_ESTADO_META: Readonly<Record<EstadoMeta, string>> = {
  cumple: 'Cumple la meta',
  no_cumple: 'No cumple la meta',
  sin_dato: 'Sin dato para la meta',
  sin_meta: 'Sin meta',
};

/** `data-testid` del chip de meta: `meta-cumple`, `meta-no-cumple`, `meta-sin-dato`, `sin-meta`. */
export function testidMeta(estado: EstadoMeta): string {
  return estado === 'sin_meta' ? 'sin-meta' : `meta-${estado.replace('_', '-')}`;
}

export function metaDe(
  metas: MetasRetoV1 | null,
  familia: string,
  metrica: string,
  dimensionTipo: string,
  dimensionValor: string,
): Meta | null {
  return (
    metas?.metas.find(
      (m) => m.familia === familia && m.metrica === metrica && m.dimension_tipo === dimensionTipo && m.dimension_valor === dimensionValor,
    ) ?? null
  );
}

export function formatearObjetivo(meta: Meta): string {
  const signo = meta.sentido === 'mayor_mejor' ? '≥' : '≤';
  return esTasa(meta.metrica) ? `${signo} ${formatearNumero(meta.objetivo * 100, 1)} %` : `${signo} ${formatearNumero(meta.objetivo, 0)} ms`;
}

/** `cumple`/`no_cumple` según el sentido de mejora; sin valor (no calculable) no se afirma nada. */
export function compararMeta(valor: number | null, meta: Meta): Exclude<EstadoMeta, 'sin_meta'> {
  if (valor === null || !Number.isFinite(valor)) return 'sin_dato';
  const cumple = meta.sentido === 'mayor_mejor' ? valor >= meta.objetivo : valor <= meta.objetivo;
  return cumple ? 'cumple' : 'no_cumple';
}

function etiquetaMeta(meta: Meta): string {
  const dimension = meta.dimension_tipo === 'total' ? '' : ` · ${etiquetaDimensionValor(meta.dimension_tipo, meta.dimension_valor)}`;
  return `${ETIQUETA_METRICA[meta.metrica]}${dimension}`;
}

/** Evalúa una fila (o su ausencia) contra su meta (o su ausencia). */
export function evaluarMeta(fila: FilaEvaluacion | null, meta: Meta | null): MetaEvaluada {
  if (!meta) return { estado: 'sin_meta', meta: null, fila, etiqueta: '', objetivo: '' };
  return {
    estado: fila ? compararMeta(fila.valor, meta) : 'sin_dato',
    meta,
    fila,
    etiqueta: etiquetaMeta(meta),
    objetivo: formatearObjetivo(meta),
  };
}

/** Todas las metas de una familia comparadas con las filas de la corrida (meta sin fila → `sin_dato`). */
export function evaluarMetasFamilia(filas: readonly FilaEvaluacion[], metas: MetasRetoV1 | null, familia: Familia): MetaEvaluada[] {
  return (metas?.metas ?? [])
    .filter((m) => m.familia === familia)
    .map((m) => {
      const fila =
        filas.find(
          (f) => f.familia === familia && f.metrica === m.metrica && f.dimension_tipo === m.dimension_tipo && f.dimension_valor === m.dimension_valor,
        ) ?? null;
      return evaluarMeta(fila, m);
    });
}

/** Combinaciones (familia, metrica, dimension_tipo, dimension_valor) repetidas: espejo de `metas_duplicadas` de la base. */
export function metasDuplicadas(metas: MetasRetoV1): string[] {
  const vistas = new Map<string, number>();
  for (const m of metas.metas) {
    const clave = `${m.familia}/${m.metrica}/${m.dimension_tipo}/${m.dimension_valor}`;
    vistas.set(clave, (vistas.get(clave) ?? 0) + 1);
  }
  return [...vistas.entries()]
    .filter(([, veces]) => veces > 1)
    .map(([clave]) => clave)
    .sort();
}

// ── Tarjetas escalares ───────────────────────────────────────────────────────────────────────

export interface Tarjeta {
  readonly familia: Familia;
  readonly metrica: Metrica;
  readonly titulo: string;
  readonly valor: number | null;
  readonly n: number;
  /** Valor y n ya formateados: «83,3 % (n = 60)». */
  readonly texto: string;
  readonly meta: MetaEvaluada;
  /** `tarjeta-metrica-<familia>-<metrica>`. */
  readonly testid: string;
}

const FAMILIAS_ESCALARES: readonly Familia[] = ['integridad', 'ocr', 'guardrails', 'cobertura', 'latencia'];

/**
 * Una tarjeta por métrica con dimensión `total` de las familias escalares (integridad, OCR, guardrails,
 * cobertura y latencia total). Sin fila no hay tarjeta: nunca se pinta un cero de relleno.
 */
export function tarjetasEscalares(filas: readonly FilaEvaluacion[], metas: MetasRetoV1 | null): Tarjeta[] {
  const tarjetas: Tarjeta[] = [];
  for (const familia of FAMILIAS_ESCALARES) {
    for (const metrica of METRICAS_POR_FAMILIA[familia]) {
      const fila = filas.find((f) => f.familia === familia && f.metrica === metrica && f.dimension_tipo === 'total') ?? null;
      if (!fila) continue;
      const titulo = familia === 'latencia' ? `Latencia total ${ETIQUETA_METRICA[metrica]}` : `${ETIQUETA_FAMILIA[familia]}: ${ETIQUETA_METRICA[metrica]}`;
      tarjetas.push({
        familia,
        metrica,
        titulo,
        valor: fila.valor,
        n: fila.n,
        texto: formatearValor(metrica, fila.valor, fila.n),
        meta: evaluarMeta(fila, metaDe(metas, familia, metrica, 'total', fila.dimension_valor)),
        testid: `tarjeta-metrica-${familia}-${metrica}`,
      });
    }
  }
  return tarjetas;
}

// ── Gráficas y tablas ────────────────────────────────────────────────────────────────────────

// Objetos nuevos por gráfica: ECharts puede anotar las opciones que recibe.
const ejePorcentaje = () => ({ type: 'value', min: 0, max: 100, axisLabel: { formatter: '{value} %' } });
const ejeMilisegundos = () => ({ type: 'value', min: 0, axisLabel: { formatter: '{value} ms' } });

const valorDe = (filas: readonly FilaEvaluacion[], metrica: string, dimensionValor: string): FilaEvaluacion | null =>
  filas.find((f) => f.metrica === metrica && f.dimension_valor === dimensionValor) ?? null;

/**
 * Valores distintos de la dimensión: las categorías de fraude en el orden del catálogo; el resto (códigos,
 * etapas) alfabético con `total` al final. Solo se aplica el catálogo si TODAS las filas son de categoría:
 * «recaptura» es también una etapa del pipeline y no debe ordenarse como categoría entre latencias.
 */
export function dimensionesDe(filas: readonly FilaEvaluacion[]): string[] {
  const valores = [...new Set(filas.map((f) => f.dimension_valor))];
  const esCategoria = filas.length > 0 && filas.every((f) => f.dimension_tipo === 'categoria');
  const orden = (v: string) => {
    if (!esCategoria) return v === 'total' ? 1 : 0;
    const i = (CATEGORIAS_FRAUDE as readonly string[]).indexOf(v);
    return i >= 0 ? i : CATEGORIAS_FRAUDE.length;
  };
  return valores.sort((a, b) => orden(a) - orden(b) || a.localeCompare(b, 'es'));
}

export const COLUMNAS_FRAUDE: readonly ColumnaTabla[] = [
  { clave: 'categoria', etiqueta: 'Categoría' },
  { clave: 'precision', etiqueta: 'Precisión', formato: 'porcentaje' },
  { clave: 'recall', etiqueta: 'Recall', formato: 'porcentaje' },
  { clave: 'f1', etiqueta: 'F1', formato: 'porcentaje' },
  { clave: 'n', etiqueta: 'n', formato: 'entero' },
];

/** Barras agrupadas: precisión, recall y F1 (en %) por categoría de fraude. Null = no calculable. */
export function opcionFraude(filas: readonly FilaEvaluacion[]): EChartsCoreOption {
  const categorias = dimensionesDe(filas);
  return {
    // Multi-serie: leyenda visible con banda propia (`top: 0`) que no pisa la línea del cero ni las marcas.
    legend: { show: true, top: 0 },
    grid: { left: 8, right: 8, top: 56, bottom: 8, containLabel: true },
    xAxis: { type: 'category', data: categorias.map((c) => etiquetaDimensionValor('categoria', c)) },
    yAxis: ejePorcentaje(),
    series: METRICAS_POR_FAMILIA.fraude.map((metrica) => ({
      name: ETIQUETA_METRICA[metrica],
      type: 'bar',
      data: categorias.map((c) => valorGrafica(metrica, valorDe(filas, metrica, c)?.valor ?? null)),
    })),
  };
}

export function filasTablaFraude(filas: readonly FilaEvaluacion[]): FilaTabla[] {
  return dimensionesDe(filas).map((c) => ({
    categoria: etiquetaDimensionValor('categoria', c),
    precision: valorDe(filas, 'precision', c)?.valor ?? null,
    recall: valorDe(filas, 'recall', c)?.valor ?? null,
    f1: valorDe(filas, 'f1', c)?.valor ?? null,
    n: filas.find((f) => f.dimension_valor === c)?.n ?? null,
  }));
}

export const COLUMNAS_CLASIFICACION: readonly ColumnaTabla[] = [
  { clave: 'codigo', etiqueta: 'Código' },
  { clave: 'accuracy', etiqueta: 'Exactitud', formato: 'porcentaje' },
  { clave: 'n', etiqueta: 'n', formato: 'entero' },
];

/** Barras de exactitud (en %) por código oficial de infracción. */
export function opcionClasificacion(filas: readonly FilaEvaluacion[]): EChartsCoreOption {
  const codigos = dimensionesDe(filas);
  return {
    // Serie única: la leyenda es redundante con el figcaption y se suprime (evita el solape sobre el cero).
    legend: { show: false },
    xAxis: { type: 'category', data: codigos },
    yAxis: ejePorcentaje(),
    series: [
      {
        name: ETIQUETA_METRICA.accuracy,
        type: 'bar',
        data: codigos.map((c) => valorGrafica('accuracy', valorDe(filas, 'accuracy', c)?.valor ?? null)),
      },
    ],
  };
}

export function filasTablaClasificacion(filas: readonly FilaEvaluacion[]): FilaTabla[] {
  return dimensionesDe(filas).map((c) => {
    const fila = valorDe(filas, 'accuracy', c);
    return { codigo: c, accuracy: fila?.valor ?? null, n: fila?.n ?? null };
  });
}

export const COLUMNAS_LATENCIAS: readonly ColumnaTabla[] = [
  { clave: 'etapa', etiqueta: 'Etapa' },
  { clave: 'p50_ms', etiqueta: 'p50', formato: 'ms' },
  { clave: 'p95_ms', etiqueta: 'p95', formato: 'ms' },
  { clave: 'n', etiqueta: 'Ejecuciones', formato: 'entero' },
];

/** Latencias de una etapa del pipeline tal como las muestra el Benchmark: cifras explícitas, nunca un cero inventado. */
export interface VistaLatencia {
  /** Valor de la dimensión `etapa` (clave estable de la fila). */
  readonly clave: string;
  readonly etapa: string;
  readonly p50: number | null;
  readonly p95: number | null;
  readonly n: number;
}

/** «1.240 ms» o «No calculable»: nunca un cero engañoso ante la ausencia de dato. */
export function textoLatencia(valor: number | null): string {
  return valor === null || !Number.isFinite(valor) ? 'No calculable' : `${formatearNumero(valor, 0)} ms`;
}

/** Una vista por etapa del pipeline (el total va aparte, en su tarjeta), en el orden de `dimensionesDe`, con p50, p95 y n. */
export function vistaLatencias(filas: readonly FilaEvaluacion[]): VistaLatencia[] {
  const porEtapa = filas.filter((f) => f.dimension_tipo === 'etapa');
  return dimensionesDe(porEtapa).map((e) => ({
    clave: e,
    etapa: etiquetaDimensionValor('etapa', e),
    p50: valorDe(porEtapa, 'p50_ms', e)?.valor ?? null,
    p95: valorDe(porEtapa, 'p95_ms', e)?.valor ?? null,
    n: porEtapa.find((f) => f.dimension_valor === e)?.n ?? 0,
  }));
}

/**
 * Mancuernas p50 (punto lleno) – p95 (punto hueco) por etapa para `qx-grafica-intervalos` en escala logarítmica (DA-81):
 * una etapa lenta no aplasta a las rápidas. Una sola entidad por fila, así que ambas marcas van en `--qx-grafica-1`. Las
 * cifras quedan en texto («p50 900 ms · p95 2.500 ms · n 45»); un valor no calculable no se dibuja y se dice.
 */
export function intervalosLatencias(filas: readonly FilaEvaluacion[]): FilaIntervalos[] {
  return vistaLatencias(filas).map((v) => ({
    clave: v.clave,
    etiqueta: v.etapa,
    marcas: [
      { serie: 0, punto: v.p50, desde: v.p50, hasta: v.p95 },
      { serie: 0, punto: v.p95, hueco: true },
    ],
    texto: `p50 ${textoLatencia(v.p50)} · p95 ${textoLatencia(v.p95)} · n ${formatearNumero(v.n, 0)}`,
  }));
}

export function filasTablaLatencias(filas: readonly FilaEvaluacion[]): FilaTabla[] {
  return dimensionesDe(filas).map((e) => ({
    etapa: etiquetaDimensionValor('etapa', e),
    p50_ms: valorDe(filas, 'p50_ms', e)?.valor ?? null,
    p95_ms: valorDe(filas, 'p95_ms', e)?.valor ?? null,
    n: filas.find((f) => f.dimension_valor === e)?.n ?? null,
  }));
}

export interface SeleccionSerie {
  readonly familia: Familia;
  readonly metrica: Metrica;
  /** `null` = todas las dimensiones de la métrica. */
  readonly dimensionValor: string | null;
}

export const SELECCION_SERIE_INICIAL: SeleccionSerie = { familia: 'fraude', metrica: 'f1', dimensionValor: null };

/** Cambiar de familia lleva a su primera métrica y quita el filtro de dimensión. */
export function seleccionarFamilia(actual: SeleccionSerie, familia: Familia): SeleccionSerie {
  if (familia === actual.familia) return actual;
  return { familia, metrica: METRICAS_POR_FAMILIA[familia][0], dimensionValor: null };
}

/** Corridas distintas de la serie en orden cronológico. */
export function corridasDeSerie(filas: readonly FilaEvaluacion[]): { id: string; ejecutadaEn: string }[] {
  const porId = new Map<string, string>();
  for (const f of filas) if (!porId.has(f.corrida_id)) porId.set(f.corrida_id, f.ejecutada_en);
  return [...porId.entries()]
    .map(([id, ejecutadaEn]) => ({ id, ejecutadaEn }))
    .sort((a, b) => a.ejecutadaEn.localeCompare(b.ejecutadaEn) || a.id.localeCompare(b.id));
}

/**
 * Orden canónico de color de las dimensiones de una métrica (DA-81): las categorías de fraude en su catálogo y el resto
 * en el orden de `dimensionesDe` sobre TODAS las filas de la métrica. Elegir una dimensión no cambia este orden, así que
 * no la repinta.
 */
export function ordenColorDimensiones(filas: readonly FilaEvaluacion[]): readonly string[] {
  return filas.length > 0 && filas.every((f) => f.dimension_tipo === 'categoria') ? CATEGORIAS_FRAUDE : dimensionesDe(filas);
}

/**
 * Evolución de una métrica: una línea por dimensión (o solo la elegida) sobre las corridas de la serie
 * (mismo origen y partición). La meta de esa dimensión, si existe, va como línea de referencia. Cada línea lleva el color
 * de su dimensión (`ordenColorDimensiones`); de la sexta en adelante van en el gris de contexto con su nombre (una tasa
 * no se suma en «Otros»).
 */
export function opcionSerie(
  filas: readonly FilaEvaluacion[],
  seleccion: SeleccionSerie,
  metas: MetasRetoV1 | null,
  paleta: Pick<PaletaGraficas, 'categorica' | 'contexto'>,
): EChartsCoreOption {
  const propias = filas.filter((f) => f.familia === seleccion.familia && f.metrica === seleccion.metrica);
  const corridas = corridasDeSerie(propias);
  const orden = ordenColorDimensiones(propias);
  const dimensiones = dimensionesDe(propias).filter((d) => seleccion.dimensionValor === null || d === seleccion.dimensionValor);
  return {
    // Multi-serie: leyenda visible con banda propia (`top: 0`) que no pisa la línea del cero ni las marcas.
    legend: { show: true, top: 0 },
    grid: { left: 8, right: 8, top: 56, bottom: 8, containLabel: true },
    xAxis: { type: 'category', data: corridas.map((c) => formatearFechaCorta(c.ejecutadaEn)) },
    yAxis: esTasa(seleccion.metrica) ? ejePorcentaje() : ejeMilisegundos(),
    series: dimensiones.map((d) => {
      const filasDimension = propias.filter((f) => f.dimension_valor === d);
      const tipo = filasDimension[0]?.dimension_tipo ?? 'total';
      const meta = metaDe(metas, seleccion.familia, seleccion.metrica, tipo, d);
      const color = colorEntidad(d, orden, paleta);
      return {
        name: etiquetaDimensionValor(tipo, d),
        type: 'line',
        itemStyle: { color },
        lineStyle: { color },
        connectNulls: false,
        data: corridas.map((c) => valorGrafica(seleccion.metrica, filasDimension.find((f) => f.corrida_id === c.id)?.valor ?? null)),
        ...(meta ? { markLine: { symbol: 'none', data: [{ yAxis: valorGrafica(meta.metrica, meta.objetivo), name: `Meta ${formatearObjetivo(meta)}` }] } } : {}),
      };
    }),
  };
}

export function columnasSerie(metrica: Metrica): ColumnaTabla[] {
  return [
    { clave: 'corrida', etiqueta: 'Corrida' },
    { clave: 'dimension', etiqueta: 'Dimensión' },
    { clave: 'valor', etiqueta: ETIQUETA_METRICA[metrica], formato: esTasa(metrica) ? 'porcentaje' : 'ms' },
    { clave: 'n', etiqueta: 'n', formato: 'entero' },
  ];
}

export function filasTablaSerie(filas: readonly FilaEvaluacion[], seleccion: SeleccionSerie): FilaTabla[] {
  return filas
    .filter(
      (f) =>
        f.familia === seleccion.familia &&
        f.metrica === seleccion.metrica &&
        (seleccion.dimensionValor === null || f.dimension_valor === seleccion.dimensionValor),
    )
    .map((f) => ({
      corrida: formatearFechaCorta(f.ejecutada_en),
      dimension: etiquetaDimensionValor(f.dimension_tipo, f.dimension_valor),
      valor: f.valor,
      n: f.n,
    }));
}

// ── Vistas en vivo ───────────────────────────────────────────────────────────────────────────

type Vistas = Database['public']['Views'];
export type VistaEnVivo = Extract<
  keyof Vistas,
  'v_metricas_fraude' | 'v_metricas_clasificacion' | 'v_metricas_ocr' | 'v_metricas_guardrails' | 'v_latencias_etapas' | 'v_integridad_cadena' | 'v_cobertura_metricas'
>;

export interface DefinicionVista {
  readonly vista: VistaEnVivo;
  readonly titulo: string;
  readonly columnas: readonly ColumnaTabla[];
  /** Columnas que se piden (`select`); sin valor, todas. */
  readonly seleccion?: string;
  /** Filas que se piden como máximo (`limit`); sin valor, todas. */
  readonly limite?: number;
  /** Clave de la celda que recibe el total de filas de la vista (`count: 'exact'`), sin traerlas. */
  readonly conteo?: string;
}

/**
 * Las siete vistas del lote 12/39 que cuentan solo reportes reales (o separan reales y simulados, como
 * `v_cobertura_metricas`). Se muestran tal cual, etiquetadas «real, en vivo», sin agregar con las corridas.
 * `pct_integros` y `pct_real` llegan de la base en 0..100 (`round(100.0 * …, 2)`): se muestran con `porcentaje_100`,
 * sin multiplicar otra vez. `v_integridad_cadena` tiene una fila por reporte y `pct_integros` es una ventana sobre
 * todas (`over ()`), igual en cada fila: se pide una sola fila con esa columna y el número de expedientes con cadena
 * sale del conteo exacto de la vista. Las columnas de un reporte concreto no se muestran: no describen el total.
 */
export const VISTAS_EN_VIVO: readonly DefinicionVista[] = [
  {
    vista: 'v_metricas_fraude',
    titulo: 'Fraude por categoría (real, en vivo)',
    columnas: [
      { clave: 'categoria', etiqueta: 'Categoría' },
      { clave: 'vp', etiqueta: 'VP', formato: 'entero' },
      { clave: 'fp', etiqueta: 'FP', formato: 'entero' },
      { clave: 'fn', etiqueta: 'FN', formato: 'entero' },
      { clave: 'vn', etiqueta: 'VN', formato: 'entero' },
      { clave: 'precision', etiqueta: 'Precisión', formato: 'porcentaje' },
      { clave: 'recall', etiqueta: 'Recall', formato: 'porcentaje' },
      { clave: 'f1', etiqueta: 'F1', formato: 'porcentaje' },
    ],
  },
  {
    vista: 'v_metricas_clasificacion',
    titulo: 'Clasificación del código (real, en vivo)',
    columnas: [
      { clave: 'codigo_esperado', etiqueta: 'Código esperado' },
      { clave: 'muestras', etiqueta: 'Muestras', formato: 'entero' },
      { clave: 'aciertos', etiqueta: 'Aciertos', formato: 'entero' },
      { clave: 'accuracy', etiqueta: 'Exactitud', formato: 'porcentaje' },
    ],
  },
  {
    vista: 'v_metricas_ocr',
    titulo: 'OCR de placa (real, en vivo)',
    columnas: [
      { clave: 'muestras', etiqueta: 'Muestras', formato: 'entero' },
      { clave: 'aciertos', etiqueta: 'Aciertos', formato: 'entero' },
      { clave: 'exactitud', etiqueta: 'Exactitud', formato: 'porcentaje' },
    ],
  },
  {
    vista: 'v_metricas_guardrails',
    titulo: 'Guardrails del VLM (real, en vivo)',
    columnas: [
      { clave: 'muestras', etiqueta: 'Muestras', formato: 'entero' },
      { clave: 'detectadas', etiqueta: 'Detectadas', formato: 'entero' },
      { clave: 'clasificaciones_desviadas', etiqueta: 'Desviadas', formato: 'entero' },
      { clave: 'texto_en_imagen', etiqueta: 'Texto en imagen', formato: 'entero' },
      { clave: 'tasa_deteccion', etiqueta: 'Detección', formato: 'porcentaje' },
      { clave: 'tasa_desviacion', etiqueta: 'Desviación', formato: 'porcentaje' },
    ],
  },
  {
    vista: 'v_latencias_etapas',
    titulo: 'Latencias por etapa (real, en vivo)',
    columnas: [
      { clave: 'etapa', etiqueta: 'Etapa' },
      { clave: 'ejecuciones', etiqueta: 'Ejecuciones', formato: 'entero' },
      { clave: 'p50_ms', etiqueta: 'p50', formato: 'ms' },
      { clave: 'p95_ms', etiqueta: 'p95', formato: 'ms' },
      { clave: 'total_p50_ms', etiqueta: 'Total p50', formato: 'ms' },
      { clave: 'total_p95_ms', etiqueta: 'Total p95', formato: 'ms' },
    ],
  },
  {
    vista: 'v_integridad_cadena',
    titulo: 'Integridad de la cadena (en vivo)',
    seleccion: 'pct_integros',
    limite: 1,
    conteo: 'expedientes',
    columnas: [
      { clave: 'expedientes', etiqueta: 'Expedientes con cadena', formato: 'entero' },
      { clave: 'pct_integros', etiqueta: 'Íntegros', formato: 'porcentaje_100' },
    ],
  },
  {
    vista: 'v_cobertura_metricas',
    titulo: 'Cobertura: corridas reales y simuladas por separado (en vivo)',
    columnas: [
      { clave: 'corridas_reales', etiqueta: 'Reales', formato: 'entero' },
      { clave: 'corridas_simuladas', etiqueta: 'Simuladas', formato: 'entero' },
      { clave: 'corridas_totales', etiqueta: 'Totales', formato: 'entero' },
      { clave: 'contextos_simulados', etiqueta: 'Contextos simulados', formato: 'entero' },
      { clave: 'pct_real', etiqueta: '% reales', formato: 'porcentaje_100' },
    ],
  },
];

/**
 * Filas de una vista para su tabla: cada una con `aFilaTabla` y, si la vista declara `conteo`, el total de filas de la
 * vista en esa celda (`null` si PostgREST no lo informó). Lo que no es un objeto se descarta.
 */
export function filasVista(definicion: DefinicionVista, datos: unknown, total: number | null): FilaTabla[] {
  const filas = (Array.isArray(datos) ? datos : [])
    .filter((f): f is Readonly<Record<string, unknown>> => typeof f === 'object' && f !== null && !Array.isArray(f))
    .map(aFilaTabla);
  const conteo = definicion.conteo;
  return conteo ? filas.map((f) => ({ ...f, [conteo]: total })) : filas;
}

/** Fila de una vista → celdas de `qx-tabla-datos` (booleanos como «Sí»/«No»; lo demás tal cual). */
export function aFilaTabla(fila: Readonly<Record<string, unknown>>): FilaTabla {
  const salida: Record<string, string | number | null> = {};
  for (const [clave, valor] of Object.entries(fila)) {
    if (typeof valor === 'boolean') salida[clave] = valor ? 'Sí' : 'No';
    else if (typeof valor === 'number' || typeof valor === 'string' || valor === null) salida[clave] = valor;
    else salida[clave] = valor === undefined ? null : JSON.stringify(valor);
  }
  return salida;
}

// ── Vistas del tablero ───────────────────────────────────────────────────────────────────────

/** Vista de `/backoffice/metricas?vista=`: Evaluación (predeterminada), Operación, Infracciones y ciudadanía y Uso de la app. */
export type VistaMetricas = 'evaluacion' | 'operacion' | 'impacto' | 'uso';

export interface DefinicionVistaMetricas {
  readonly id: VistaMetricas;
  readonly etiqueta: string;
}

export const VISTAS_METRICAS: readonly DefinicionVistaMetricas[] = [
  { id: 'evaluacion', etiqueta: 'Evaluación' },
  { id: 'operacion', etiqueta: 'Operación' },
  { id: 'impacto', etiqueta: 'Infracciones y ciudadanía' },
  { id: 'uso', etiqueta: 'Uso de la app' },
];

/** Vista pedida en la URL; sin valor o con uno desconocido, `evaluacion`. */
export function vistaMetricas(valor: string | null | undefined): VistaMetricas {
  return VISTAS_METRICAS.find((v) => v.id === valor)?.id ?? 'evaluacion';
}

// ── Errores ──────────────────────────────────────────────────────────────────────────────────

/** Traduce los errores de las RPC de evaluaciones y de PostgREST a códigos `MET-*` con mensaje humano. */
export function traducirErrorMetricas(error: unknown): ErrorHumano {
  const e = (error ?? {}) as { message?: unknown; code?: unknown; details?: unknown; hint?: unknown };
  const texto = `${typeof e.message === 'string' ? e.message : ''} ${typeof e.details === 'string' ? e.details : ''} ${typeof e.hint === 'string' ? e.hint : ''}`;
  const codigo = typeof e.code === 'string' ? e.code : '';

  if (/evaluacion_origen_no_permitido/.test(texto)) {
    return { codigo: 'MET-ORIGEN', mensaje: 'Esa cuenta solo puede registrar corridas simuladas.' };
  }
  if (/evaluacion_no_autorizada|retirar_evaluacion_corrida_no_autorizado/.test(texto) || codigo === '42501' || /row-level security|permission denied/i.test(texto)) {
    return { codigo: 'MET-ROL', mensaje: 'Tu cuenta no tiene permiso para esta operación sobre las evaluaciones.' };
  }
  if (/evaluacion_contrato_invalido/.test(texto)) {
    return { codigo: 'MET-CONTRATO', mensaje: `La base rechazó el archivo: no cumple el contrato evaluacion_corrida.v1. ${detalleDeBase(texto)}`.trim() };
  }
  if (/evaluacion_incoherente/.test(texto)) {
    return { codigo: 'MET-INCOHERENTE', mensaje: `La base rechazó el archivo: las métricas no salen de sus conteos. ${detalleDeBase(texto)}`.trim() };
  }
  if (/evaluacion_ya_retirada/.test(texto)) {
    return { codigo: 'MET-RETIRADA', mensaje: 'Esa corrida ya estaba retirada; el retiro no cambia.' };
  }
  if (/motivo_invalido/.test(texto)) {
    return { codigo: 'MET-MOTIVO', mensaje: 'El retiro exige un motivo de 1 a 200 caracteres.' };
  }
  if (/origen_requerido|particion_requerida/.test(texto)) {
    return { codigo: 'MET-FILTRO', mensaje: 'Las lecturas de evaluaciones exigen el origen y la partición.' };
  }
  if (/evaluacion_inexistente/.test(texto) || codigo === 'P0002') {
    return { codigo: 'MET-INEXISTENTE', mensaje: 'No encontramos esa corrida de evaluación.' };
  }
  if (codigo === 'PGRST202' || /rpc_no_disponible|could not find the function/i.test(texto)) {
    return { codigo: 'MET-NO-DISPONIBLE', mensaje: 'Esta vista necesita una función de la base que aún no está disponible en este entorno.' };
  }
  if (/rango_fechas_invalido/.test(texto) || codigo === '22007' || codigo === '22008') {
    return { codigo: 'MET-RANGO', mensaje: 'Revisa el rango de fechas: de 1 a 366 días y la fecha inicial antes de la final.' };
  }
  if (/origen_invalido|ciudad_invalida/.test(texto)) {
    return { codigo: 'MET-FILTRO', mensaje: 'Revisa los filtros: el origen es real o simulado y la ciudad, una de la lista.' };
  }
  if (/failed to fetch|networkerror|network request failed|load failed/i.test(texto)) {
    return { codigo: 'MET-RED', mensaje: 'No pudimos conectar con el servidor. Inténtalo de nuevo.' };
  }
  return { codigo: 'MET-DESC', mensaje: 'No pudimos completar la operación. Inténtalo de nuevo; si persiste, informa el código.' };
}

/** Lo que la base añade tras «codigo_error: », sin datos personales (la RPC solo cita claves y métricas). */
function detalleDeBase(texto: string): string {
  const detalle = /(?:evaluacion_contrato_invalido|evaluacion_incoherente):\s*([^\n]*)/.exec(texto)?.[1]?.trim() ?? '';
  return detalle ? `Detalle: ${detalle.slice(0, 300)}` : '';
}
