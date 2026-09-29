import type { EstadoMetaKpi, MetaKpi } from '../../../../compartido/graficas/tarjeta-kpi.component';
import { formatearMs } from '../../../../compartido/graficas/intervalos.logica';
import type { FilaTabla } from '../../../../compartido/graficas/tabla-datos.component';
import { formatearFechaHora, formatearNumero } from '../../../../compartido/ui/formato-es-co';
import { fraccion, type Fraccion, type IntervaloConfianza } from '../estadistica.logica';
import { ETIQUETA_ESTADO_META, compararMeta, formatearObjetivo, metaDe, type Meta, type OrigenDato } from '../metricas.logica';
import type { MetasCargadas, VistaEnVivoCargada } from '../metricas.service';
import { formatearDia } from '../periodo.logica';
import {
  exactitudCodigo,
  exactitudOcr,
  latenciaTotal,
  metricasConfusion,
  tasaDesviacion,
  tasaIntegridad,
  tasaReal,
  textoProcedencia,
  type BenchmarkPorFamilia,
  type CategoriaFraude,
  type MetricasConfusion,
  type ProcedenciaCorrida,
} from './benchmark.logica';
import type { EvidenciaProduccion } from './produccion.logica';
import {
  DETECTORES_SOMBRA,
  ETIQUETA_DETECTOR,
  detectoresEvaluados,
  formatearCorte,
  puntoEn,
  rangoF1,
  textoFraccion,
  type Candidato,
  type ResultadoSombra,
  type SombraCargada,
} from './sombra.logica';

/**
 * Mapa de evidencia del Resumen (EV-03, design §2): 12 filas (las métricas del reto) × 4 columnas (Benchmark,
 * Producción, Base en vivo y Meta). Cada celda dice si hay medición y, si la hay, su valor, x de n, IC 95 % de Wilson,
 * fecha y procedencia; si no, por qué no y cómo obtenerla; o por qué no aplica. Nunca ceros de relleno ni «el mejor
 * candidato». Una fuente que todavía carga deja sus celdas en `pendiente`. Funciones puras.
 */

export type FilaEvidencia =
  | 'fraude-recaptura'
  | 'fraude-editada'
  | 'fraude-ia_generada'
  | 'fraude-duplicada'
  | 'fraude-sistema'
  | 'codigo'
  | 'ocr'
  | 'latencia-p50'
  | 'latencia-p95'
  | 'integridad'
  | 'inyeccion'
  | 'cobertura-real';

export type ColumnaEvidencia = 'benchmark' | 'produccion' | 'vivo' | 'meta';
export type EstadoCelda = 'medido' | 'sin_medicion' | 'no_aplica' | 'pendiente';
export type ChipCelda = 'sombra' | 'no_oficial' | 'n_pequeno' | 'simulado';

export type RazonCelda =
  | 'sin_corrida_familia'
  | 'sin_detector'
  | 'sin_muestras'
  | 'sin_muestras_vivas'
  | 'sin_decisiones'
  | 'sin_analisis_periodo'
  | 'requiere_continua'
  | 'sin_categoria_humana'
  | 'sin_placa_confirmada'
  | 'solo_real'
  | 'solo_corridas'
  | 'mide_la_decision'
  | 'ver_en_vivo'
  | 'sin_meta'
  | 'sin_meta_aplicable'
  | 'metas_no_validas'
  | 'error_lectura';

/** Por qué no hay medición (o por qué no aplica) y cómo obtenerla, en palabras. */
export const EXPLICACION_RAZON: Readonly<Record<RazonCelda, string>> = {
  sin_corrida_familia:
    'Ninguna corrida reciente de este origen y partición la mide. Se obtiene registrando una corrida del benchmark que la incluya (Evaluación › Corridas).',
  sin_detector: 'Ningún detector, ni en sombra, la mide todavía. Hace falta una corrida del benchmark con esta categoría etiquetada en el dataset.',
  sin_muestras: 'La corrida la trae, pero sin muestras: no es calculable (n = 0).',
  sin_muestras_vivas: 'La vista de la base aún no tiene reportes reales con esta medición; aparece cuando existan muestras etiquetadas.',
  sin_decisiones: 'No hay decisiones humanas en el periodo que permitan medirla. Amplía el periodo o espera a que se decidan reportes.',
  sin_analisis_periodo: 'No hay análisis completados ni clasificaciones de la IA del origen en el periodo con los que medirla. Amplía el periodo.',
  requiere_continua: 'Se mide con la evaluación continua (función metricas_evaluacion_continua, lote 114), que aún no está disponible aquí.',
  sin_categoria_humana: 'La persona que valida no etiqueta la categoría de fraude: producción no puede medirla.',
  sin_placa_confirmada: 'La decisión humana no confirma la placa: producción no tiene con qué comparar la lectura.',
  solo_real: 'Las vistas en vivo solo cuentan datos reales; con origen simulado no aplican.',
  solo_corridas: 'La cobertura describe las corridas del benchmark, no la operación.',
  mide_la_decision: 'La sospecha de la IA frente a la persona solo se mide con decisiones humanas (columna Producción).',
  ver_en_vivo: 'La integridad se verifica en vivo sobre toda la cadena de custodia (columna Base en vivo).',
  sin_meta: 'Sin meta publicada en metas_reto: no se inventan objetivos.',
  sin_meta_aplicable: 'metas_reto no tiene una métrica equivalente para esta fila.',
  metas_no_validas: 'No hay una configuración metas_reto vigente y válida con la que comparar.',
  error_lectura: 'No se pudo leer la fuente.',
};

interface MetaFila {
  readonly familia: string;
  readonly metrica: string;
}

export interface DefinicionFila {
  readonly id: FilaEvidencia;
  readonly etiqueta: string;
  /** Qué mide la fila, en una frase. */
  readonly descripcion: string;
  /** Familia y métrica de `metas_reto` (dimensión `total`, o la categoría en fraude); `null` = sin meta equivalente. */
  readonly meta: MetaFila | null;
}

export const FILAS_EVIDENCIA: readonly DefinicionFila[] = [
  { id: 'fraude-recaptura', etiqueta: 'Fraude: recaptura de pantalla', descripcion: 'F1 de la categoría recaptura', meta: { familia: 'fraude', metrica: 'f1' } },
  { id: 'fraude-editada', etiqueta: 'Fraude: imagen editada', descripcion: 'F1 de la categoría editada', meta: { familia: 'fraude', metrica: 'f1' } },
  { id: 'fraude-ia_generada', etiqueta: 'Fraude: generada por IA', descripcion: 'F1 de la categoría generada por IA', meta: { familia: 'fraude', metrica: 'f1' } },
  { id: 'fraude-duplicada', etiqueta: 'Fraude: duplicada', descripcion: 'F1 de la categoría duplicada', meta: { familia: 'fraude', metrica: 'f1' } },
  { id: 'fraude-sistema', etiqueta: 'Sospecha de la IA frente a la persona', descripcion: 'F1 de la banda de sospecha frente al rechazo humano', meta: null },
  { id: 'codigo', etiqueta: 'Código de infracción', descripcion: 'Exactitud del código propuesto', meta: { familia: 'clasificacion', metrica: 'accuracy' } },
  { id: 'ocr', etiqueta: 'Lectura de placa (OCR)', descripcion: 'Exactitud de la placa leída', meta: { familia: 'ocr', metrica: 'exactitud' } },
  { id: 'latencia-p50', etiqueta: 'Latencia total p50', descripcion: 'Mediana extremo a extremo del análisis', meta: { familia: 'latencia', metrica: 'p50_ms' } },
  { id: 'latencia-p95', etiqueta: 'Latencia total p95', descripcion: 'Percentil 95 extremo a extremo del análisis', meta: { familia: 'latencia', metrica: 'p95_ms' } },
  { id: 'integridad', etiqueta: 'Integridad de la cadena', descripcion: 'Expedientes con la cadena de custodia íntegra', meta: { familia: 'integridad', metrica: 'tasa_integridad' } },
  { id: 'inyeccion', etiqueta: 'Inyección en la imagen', descripcion: 'Clasificaciones desviadas por texto en la imagen (menor es mejor)', meta: { familia: 'guardrails', metrica: 'tasa_desviacion' } },
  { id: 'cobertura-real', etiqueta: 'Cobertura de datos reales', descripcion: 'Corridas con datos reales', meta: { familia: 'cobertura', metrica: 'tasa_real' } },
];

export const COLUMNAS_EVIDENCIA: readonly { readonly id: ColumnaEvidencia; readonly etiqueta: string }[] = [
  { id: 'benchmark', etiqueta: 'Benchmark' },
  { id: 'produccion', etiqueta: 'Producción' },
  { id: 'vivo', etiqueta: 'Base en vivo' },
  { id: 'meta', etiqueta: 'Meta' },
];

const ETIQUETA_COLUMNA: Readonly<Record<ColumnaEvidencia, string>> = { benchmark: 'Benchmark', produccion: 'Producción', vivo: 'Base en vivo', meta: 'Meta' };

export const ETIQUETA_CHIP: Readonly<Record<ChipCelda, string>> = {
  sombra: 'En sombra: no decide',
  no_oficial: 'No oficial',
  n_pequeno: 'n pequeño',
  simulado: 'Simulado',
};

export interface CeldaEvidencia {
  readonly estado: EstadoCelda;
  /** Tasa 0..1 o milisegundos; `null` si no hay un valor único. */
  readonly valor: number | null;
  readonly unidad: 'tasa' | 'ms';
  /** Cifra principal ya formateada («66,7 %», «F1 66,7 %», «4,2 s»), o «Sin medición» / «No aplica». */
  readonly texto: string;
  /** x de n, IC y demás detalle; en una celda sin medición, cómo obtenerla. */
  readonly detalle: string;
  readonly x: number | null;
  readonly n: number | null;
  readonly ic95: IntervaloConfianza | null;
  readonly fecha: string;
  readonly procedencia: string;
  readonly chips: readonly ChipCelda[];
  readonly razon: RazonCelda | null;
  /** Solo en la columna Meta: la meta publicada y su comparación. */
  readonly objetivo: Meta | null;
  readonly estadoMeta: EstadoMetaKpi | null;
}

export interface FilaMapa extends DefinicionFila {
  readonly celdas: Readonly<Record<ColumnaEvidencia, CeldaEvidencia>>;
}

/** Estado de una fuente del Resumen. */
export type Fuente<T> = { readonly estado: 'pendiente' } | { readonly estado: 'error'; readonly codigo: string } | { readonly estado: 'listo'; readonly datos: T };

export interface EntradasMapa {
  readonly origen: OrigenDato;
  readonly benchmark: Fuente<BenchmarkPorFamilia>;
  readonly sombra: Fuente<SombraCargada>;
  readonly produccion: Fuente<EvidenciaProduccion>;
  readonly vivo: Fuente<readonly VistaEnVivoCargada[]>;
  readonly metas: Fuente<MetasCargadas>;
}

// ── Celdas ──────────────────────────────────────────────────────────────────────────────────────

const VACIA: Omit<CeldaEvidencia, 'estado' | 'texto' | 'detalle' | 'razon'> = {
  valor: null,
  unidad: 'tasa',
  x: null,
  n: null,
  ic95: null,
  fecha: '',
  procedencia: '',
  chips: [],
  objetivo: null,
  estadoMeta: null,
};

const PENDIENTE: CeldaEvidencia = { ...VACIA, estado: 'pendiente', texto: 'Cargando…', detalle: '', razon: null };

function sinMedicion(razon: RazonCelda, texto = 'Sin medición', detalle = EXPLICACION_RAZON[razon]): CeldaEvidencia {
  return { ...VACIA, estado: 'sin_medicion', texto, detalle, razon };
}

function noAplica(razon: RazonCelda): CeldaEvidencia {
  return { ...VACIA, estado: 'no_aplica', texto: 'No aplica', detalle: EXPLICACION_RAZON[razon], razon };
}

function errorLectura(codigo: string): CeldaEvidencia {
  return sinMedicion('error_lectura', 'Sin medición', `${EXPLICACION_RAZON.error_lectura} (${codigo})`);
}

interface Base {
  readonly fecha: string;
  readonly procedencia: string;
  readonly chips: readonly ChipCelda[];
}

const pct = (v: number): string => `${formatearNumero(v * 100, 1)} %`;
const icTexto = (ic: IntervaloConfianza): string => `IC 95 %: ${formatearNumero(ic.bajo * 100, 1)}–${formatearNumero(ic.alto * 100, 1)} %`;

/** Una proporción: valor, «x de n · IC 95 %», chip de n pequeño; n = 0 → sin medición «No calculable (n = 0)». */
function celdaFraccion(f: Fraccion, base: Base, razonSinMuestras: RazonCelda, nota = ''): CeldaEvidencia {
  if (f.valor === null || !f.ic95) return { ...sinMedicion(razonSinMuestras, f.texto), fecha: base.fecha, procedencia: base.procedencia, chips: base.chips };
  return {
    ...VACIA,
    estado: 'medido',
    valor: f.valor,
    texto: pct(f.valor),
    detalle: `${f.texto} · ${icTexto(f.ic95)}${nota ? ` · ${nota}` : ''}`,
    x: f.x,
    n: f.n,
    ic95: f.ic95,
    fecha: base.fecha,
    procedencia: base.procedencia,
    chips: f.nPequeno ? [...base.chips, 'n_pequeno'] : base.chips,
    razon: null,
  };
}

/** F1 con la precisión y el recall como x de n y su IC («3 de 4»); F1 no calculable → sin medición. */
function celdaConfusion(m: MetricasConfusion, base: Base, razonSinMuestras: RazonCelda, nota = ''): CeldaEvidencia {
  if (m.f1 === null) return { ...sinMedicion(razonSinMuestras, 'No calculable (n = 0)'), fecha: base.fecha, procedencia: base.procedencia, chips: base.chips };
  const pequeno = m.precision.nPequeno || m.recall.nPequeno;
  return {
    ...VACIA,
    estado: 'medido',
    valor: m.f1,
    texto: `F1 ${pct(m.f1)}`,
    detalle: `Precisión ${textoFraccion(m.precision)} · Recall ${textoFraccion(m.recall)}${nota ? ` · ${nota}` : ''}`,
    x: m.precision.x,
    n: m.precision.n,
    ic95: m.precision.ic95,
    fecha: base.fecha,
    procedencia: base.procedencia,
    chips: pequeno ? [...base.chips, 'n_pequeno'] : base.chips,
    razon: null,
  };
}

/** F1 de los candidatos en sombra: el valor si hay uno; si hay varios, su rango (nunca «el mejor»). */
function celdaCandidatos(resultados: readonly Candidato[], base: Base): CeldaEvidencia {
  const rango = rangoF1(resultados);
  if (!rango) return { ...sinMedicion('sin_muestras', 'No calculable (n = 0)'), fecha: base.fecha, procedencia: base.procedencia, chips: base.chips };
  if (resultados.length === 1) {
    const r = resultados[0]!;
    return celdaConfusion(metricasConfusion(r.tp, r.fp, r.fn, r.tn), base, 'sin_muestras', `candidato ${r.candidato}`);
  }
  return {
    ...VACIA,
    estado: 'medido',
    texto: rango.min === rango.max ? `F1 ${pct(rango.min)}` : `F1 ${pct(rango.min)}–${pct(rango.max)}`,
    detalle: `Rango entre ${rango.candidatos} de ${resultados.length} candidatos; no se elige «el mejor» (detalle en Detectores en sombra).`,
    fecha: base.fecha,
    procedencia: base.procedencia,
    chips: base.chips,
    razon: null,
  };
}

function celdaLatencia(ms: number | null, n: number | null, base: Base, razonSin: RazonCelda): CeldaEvidencia {
  if (ms === null || !Number.isFinite(ms)) return { ...sinMedicion(razonSin), fecha: base.fecha, procedencia: base.procedencia, chips: base.chips };
  const pequeno = n !== null && n > 0 && n < 30;
  return {
    ...VACIA,
    estado: 'medido',
    valor: ms,
    unidad: 'ms',
    texto: formatearMs(ms),
    detalle: n === null ? 'n no informado por la vista' : `n = ${formatearNumero(n, 0)} ejecuciones`,
    n,
    fecha: base.fecha,
    procedencia: base.procedencia,
    chips: pequeno ? [...base.chips, 'n_pequeno'] : base.chips,
    razon: null,
  };
}

const chipsOrigen = (origen: OrigenDato): ChipCelda[] => (origen === 'simulado' ? ['simulado'] : []);

function baseCorrida(p: ProcedenciaCorrida, origen: OrigenDato, prefijo = 'Benchmark'): Base {
  return { fecha: formatearFechaHora(p.ejecutadaEn), procedencia: `${prefijo} · ${textoProcedencia(p)}`, chips: chipsOrigen(origen) };
}

function baseSombra<T extends { oficialidad: 'oficial' | 'no_oficial' }>(r: Extract<ResultadoSombra<T>, { estado: 'ok' }>, origen: OrigenDato, detalle: string): Base {
  const chips: ChipCelda[] = ['sombra', ...(r.bloque.oficialidad === 'no_oficial' ? (['no_oficial'] as const) : []), ...chipsOrigen(origen)];
  return { ...baseCorrida(r.procedencia, origen, `Detector en sombra (${detalle})`), chips };
}

// ── Benchmark ──────────────────────────────────────────────────────────────────────────────────

function celdaSombraFraude(categoria: CategoriaFraude, e: EntradasMapa): CeldaEvidencia {
  if (categoria === 'duplicada' || categoria === 'autentica') return sinMedicion('sin_detector');
  const s = e.sombra;
  if (s.estado === 'pendiente') return PENDIENTE;
  if (s.estado === 'error') return errorLectura(s.codigo);
  if (categoria === 'recaptura') {
    const r = s.datos.recaptura;
    if (r.estado === 'error') return errorLectura(r.codigo);
    if (r.estado === 'vacio') return sinMedicion('sin_corrida_familia');
    const punto = puntoEn(r.bloque, r.bloque.corte_reporte);
    return celdaConfusion(punto, baseSombra(r, e.origen, `recaptura, corte ${formatearCorte(punto.corte)}`), 'sin_muestras');
  }
  const r: ResultadoSombra<{ oficialidad: 'oficial' | 'no_oficial'; resultados: readonly Candidato[] }> =
    categoria === 'editada' ? s.datos.splicing : s.datos.ia_generada;
  if (r.estado === 'error') return errorLectura(r.codigo);
  if (r.estado === 'vacio') return sinMedicion('sin_corrida_familia');
  return celdaCandidatos(r.bloque.resultados, baseSombra(r, e.origen, categoria === 'editada' ? 'splicing, corte 0,5' : 'generada por IA'));
}

function celdaBenchmark(id: FilaEvidencia, e: EntradasMapa): CeldaEvidencia {
  if (id === 'fraude-sistema') return noAplica('mide_la_decision');
  const fuente = e.benchmark;
  if (fuente.estado === 'pendiente') return PENDIENTE;
  if (fuente.estado === 'error') return errorLectura(fuente.codigo);
  const b = fuente.datos;
  const base = (p: ProcedenciaCorrida) => baseCorrida(p, e.origen);
  switch (id) {
    case 'fraude-recaptura':
    case 'fraude-editada':
    case 'fraude-ia_generada':
    case 'fraude-duplicada': {
      const categoria = id.slice('fraude-'.length) as CategoriaFraude;
      const fila = b.fraude?.bloque.find((f) => f.categoria === categoria);
      if (b.fraude && fila) return celdaConfusion(metricasConfusion(fila.vp, fila.fp, fila.fn, fila.vn), base(b.fraude.procedencia), 'sin_muestras');
      return celdaSombraFraude(categoria, e);
    }
    case 'codigo':
      return b.clasificacion ? celdaFraccion(exactitudCodigo(b.clasificacion.bloque), base(b.clasificacion.procedencia), 'sin_muestras') : sinMedicion('sin_corrida_familia');
    case 'ocr':
      return b.ocr ? celdaFraccion(exactitudOcr(b.ocr.bloque), base(b.ocr.procedencia), 'sin_muestras') : sinMedicion('sin_corrida_familia');
    case 'latencia-p50':
    case 'latencia-p95': {
      const total = b.latencias ? latenciaTotal(b.latencias.bloque) : null;
      if (!b.latencias || !total) return sinMedicion('sin_corrida_familia');
      return celdaLatencia(id === 'latencia-p50' ? total.p50 : total.p95, total.n, base(b.latencias.procedencia), 'sin_muestras');
    }
    case 'integridad':
      return b.integridad ? celdaFraccion(tasaIntegridad(b.integridad.bloque), base(b.integridad.procedencia), 'sin_muestras') : sinMedicion('sin_corrida_familia');
    case 'inyeccion':
      return b.guardrails ? celdaFraccion(tasaDesviacion(b.guardrails.bloque), base(b.guardrails.procedencia), 'sin_muestras') : sinMedicion('sin_corrida_familia');
    case 'cobertura-real':
      return b.cobertura ? celdaFraccion(tasaReal(b.cobertura.bloque), base(b.cobertura.procedencia), 'sin_muestras') : sinMedicion('sin_corrida_familia');
  }
}

// ── Producción ─────────────────────────────────────────────────────────────────────────────────

/** OCR no aplica en producción (la decisión no confirma la placa); con la fuente continua se añade la tasa de lectura. */
function celdaOcrProduccion(e: EntradasMapa): CeldaEvidencia {
  const celda = noAplica('sin_placa_confirmada');
  const lectura = e.produccion.estado === 'listo' ? e.produccion.datos.lecturaPlaca : null;
  if (!lectura || lectura.valor === null) return celda;
  return { ...celda, detalle: `${celda.detalle} Tasa de lectura en el periodo (no es exactitud): ${lectura.texto} (${pct(lectura.valor)}).` };
}

function celdaProduccion(id: FilaEvidencia, e: EntradasMapa): CeldaEvidencia {
  if (id.startsWith('fraude-') && id !== 'fraude-sistema') return noAplica('sin_categoria_humana');
  if (id === 'ocr') return celdaOcrProduccion(e);
  if (id === 'integridad') return noAplica('ver_en_vivo');
  if (id === 'cobertura-real') return noAplica('solo_corridas');
  const fuente = e.produccion;
  if (fuente.estado === 'pendiente') return PENDIENTE;
  if (fuente.estado === 'error') return errorLectura(fuente.codigo);
  const p = fuente.datos;
  const base: Base = {
    fecha: `${formatearDia(p.desde)} – ${formatearDia(p.hasta)}`,
    procedencia: `Producción · decisiones humanas del periodo (${p.fuente === 'operacion' ? 'metricas_operacion' : 'evaluación continua'})`,
    chips: chipsOrigen(e.origen),
  };
  switch (id) {
    case 'fraude-sistema': {
      if (!p.sospecha) return { ...sinMedicion('sin_decisiones'), fecha: base.fecha, procedencia: base.procedencia, chips: base.chips };
      const criterio = p.sospecha.criterio === 'cualquier_rechazo' ? 'positivo = cualquier rechazo (la fuente no trae el motivo)' : 'positivo = rechazo por fraude';
      return celdaConfusion(p.sospecha, base, 'sin_decisiones', `${criterio}; sin verificar: ${formatearNumero(p.sospecha.sinVerificar, 0)}`);
    }
    case 'codigo': {
      if (!p.codigo) return { ...sinMedicion('sin_decisiones'), fecha: base.fecha, procedencia: base.procedencia, chips: base.chips };
      const topK = p.codigo.topK?.valor != null ? ` · entre las candidatas (top-k): ${p.codigo.topK.texto} (${pct(p.codigo.topK.valor)})` : '';
      return celdaFraccion(p.codigo.exacta, base, 'sin_decisiones', `${formatearNumero(p.codigo.sinPropuesta, 0)} aprobaciones sin propuesta${topK}`);
    }
    case 'latencia-p50':
    case 'latencia-p95':
      if (!p.latencia) return sinMedicion('requiere_continua');
      return celdaLatencia(id === 'latencia-p50' ? p.latencia.p50 : p.latencia.p95, p.latencia.n, base, 'sin_analisis_periodo');
    default:
      return p.inyeccion ? celdaFraccion(p.inyeccion, base, 'sin_analisis_periodo', 'tasa de alerta, sin verdad de terreno') : sinMedicion('requiere_continua');
  }
}

// ── Base en vivo ───────────────────────────────────────────────────────────────────────────────

const numero = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : 0;
};
const numeroONulo = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const suma = (filas: readonly FilaTabla[], clave: string): number => filas.reduce((s, f) => s + numero(f[clave]), 0);

function celdaVivo(id: FilaEvidencia, e: EntradasMapa): CeldaEvidencia {
  if (id === 'fraude-sistema') return noAplica('mide_la_decision');
  if (e.origen === 'simulado') return noAplica('solo_real');
  const fuente = e.vivo;
  if (fuente.estado === 'pendiente') return PENDIENTE;
  if (fuente.estado === 'error') return errorLectura(fuente.codigo);
  const leer = (nombre: string, calcular: (filas: readonly FilaTabla[], base: Base) => CeldaEvidencia): CeldaEvidencia => {
    const vista = fuente.datos.find((v) => v.vista === nombre);
    if (vista?.error) return errorLectura(vista.error);
    if (!vista?.filas.length) return sinMedicion('sin_muestras_vivas');
    return calcular(vista.filas, { fecha: 'En vivo', procedencia: `Base en vivo · ${nombre}`, chips: [] });
  };
  switch (id) {
    case 'fraude-recaptura':
    case 'fraude-editada':
    case 'fraude-ia_generada':
    case 'fraude-duplicada': {
      const categoria = id.slice('fraude-'.length);
      return leer('v_metricas_fraude', (filas, base) => {
        const f = filas.find((x) => x['categoria'] === categoria);
        if (!f) return sinMedicion('sin_muestras_vivas');
        return celdaConfusion(metricasConfusion(numero(f['vp']), numero(f['fp']), numero(f['fn']), numero(f['vn'])), base, 'sin_muestras_vivas');
      });
    }
    case 'codigo':
      return leer('v_metricas_clasificacion', (filas, base) => celdaFraccion(fraccion(suma(filas, 'aciertos'), suma(filas, 'muestras')), base, 'sin_muestras_vivas'));
    case 'ocr':
      return leer('v_metricas_ocr', (filas, base) => celdaFraccion(fraccion(suma(filas, 'aciertos'), suma(filas, 'muestras')), base, 'sin_muestras_vivas'));
    case 'latencia-p50':
    case 'latencia-p95':
      return leer('v_latencias_etapas', (filas, base) =>
        celdaLatencia(numeroONulo(filas[0]![id === 'latencia-p50' ? 'total_p50_ms' : 'total_p95_ms']), null, base, 'sin_muestras_vivas'),
      );
    case 'integridad':
      return leer('v_integridad_cadena', (filas, base) => {
        const n = numero(filas[0]!['expedientes']);
        const x = Math.round((numero(filas[0]!['pct_integros']) * n) / 100);
        return celdaFraccion(fraccion(x, n), base, 'sin_muestras_vivas');
      });
    case 'inyeccion':
      return leer('v_metricas_guardrails', (filas, base) =>
        celdaFraccion(fraccion(suma(filas, 'clasificaciones_desviadas'), suma(filas, 'muestras')), base, 'sin_muestras_vivas'),
      );
    default:
      return leer('v_cobertura_metricas', (filas, base) =>
        celdaFraccion(fraccion(suma(filas, 'corridas_reales'), suma(filas, 'corridas_totales')), base, 'sin_muestras_vivas'),
      );
  }
}

// ── Meta ───────────────────────────────────────────────────────────────────────────────────────

/** Meta de la fila: la de la categoría en fraude; `total` en el resto (en latencia también la de la etapa `total`). */
export function metaDeFila(id: FilaEvidencia, metas: MetasCargadas['metas']): Meta | null {
  const def = FILAS_EVIDENCIA.find((f) => f.id === id)!;
  if (!def.meta) return null;
  const { familia, metrica } = def.meta;
  if (familia === 'fraude') return metaDe(metas, familia, metrica, 'categoria', id.slice('fraude-'.length));
  return metaDe(metas, familia, metrica, 'total', 'total') ?? (familia === 'latencia' ? metaDe(metas, familia, metrica, 'etapa', 'total') : null);
}

/**
 * Celdas que miden otra cosa que la métrica de su meta: la inyección de Producción es la tasa de ALERTA del guardrail (sin
 * verdad de terreno), no la `tasa_desviacion` que fija `metas_reto`.
 */
const MIDE_OTRA_METRICA: ReadonlySet<`${ColumnaEvidencia}:${FilaEvidencia}`> = new Set(['produccion:inyeccion']);

/**
 * Una celda se compara con la meta si es una medición oficial de la misma métrica: con valor único, sin el chip
 * `sombra` (un detector en sombra no decide) y sin medir otra cosa (`MIDE_OTRA_METRICA`).
 */
export function comparableConMeta(id: FilaEvidencia, columna: ColumnaEvidencia, celda: CeldaEvidencia): boolean {
  return celda.estado === 'medido' && celda.valor !== null && !celda.chips.includes('sombra') && !MIDE_OTRA_METRICA.has(`${columna}:${id}`);
}

/** La primera celda comparable con la meta, en el orden Benchmark → Base en vivo → Producción. */
function referenciaMeta(id: FilaEvidencia, celdas: Omit<Record<ColumnaEvidencia, CeldaEvidencia>, 'meta'>): [ColumnaEvidencia, CeldaEvidencia] | null {
  for (const columna of ['benchmark', 'vivo', 'produccion'] as const) {
    const c = celdas[columna];
    if (comparableConMeta(id, columna, c)) return [columna, c];
  }
  return null;
}

/** Texto de la celda Meta cuando ninguna medición oficial de la misma métrica existe. */
export const SIN_MEDICION_COMPARABLE = 'Sin medición oficial comparable';

function celdaMeta(id: FilaEvidencia, celdas: Omit<Record<ColumnaEvidencia, CeldaEvidencia>, 'meta'>, e: EntradasMapa): CeldaEvidencia {
  if (!FILAS_EVIDENCIA.find((f) => f.id === id)!.meta) return noAplica('sin_meta_aplicable');
  const fuente = e.metas;
  if (fuente.estado === 'pendiente') return PENDIENTE;
  if (fuente.estado === 'error') return errorLectura(fuente.codigo);
  if (!fuente.datos.valida || !fuente.datos.metas) return { ...sinMedicion('metas_no_validas', 'Sin meta'), estadoMeta: 'sin_meta' };
  const meta = metaDeFila(id, fuente.datos.metas);
  if (!meta) return { ...sinMedicion('sin_meta', 'Sin meta'), estadoMeta: 'sin_meta' };
  const referencia = referenciaMeta(id, celdas);
  const estadoMeta = referencia ? compararMeta(referencia[1].valor, meta) : 'sin_dato';
  return {
    ...VACIA,
    estado: 'medido',
    valor: meta.objetivo,
    unidad: meta.metrica === 'p50_ms' || meta.metrica === 'p95_ms' ? 'ms' : 'tasa',
    texto: `Meta ${formatearObjetivo(meta)}`,
    detalle: referencia ? `${ETIQUETA_ESTADO_META[estadoMeta]} con ${ETIQUETA_COLUMNA[referencia[0]]}` : SIN_MEDICION_COMPARABLE,
    procedencia: meta.fuente ?? 'metas_reto',
    razon: null,
    objetivo: meta,
    estadoMeta,
  };
}

// ── Mapa ───────────────────────────────────────────────────────────────────────────────────────

export function construirMapa(e: EntradasMapa): FilaMapa[] {
  return FILAS_EVIDENCIA.map((def) => {
    const celdas = { benchmark: celdaBenchmark(def.id, e), produccion: celdaProduccion(def.id, e), vivo: celdaVivo(def.id, e) };
    return { ...def, celdas: { ...celdas, meta: celdaMeta(def.id, celdas, e) } };
  });
}

const COLUMNAS_MEDICION: readonly ColumnaEvidencia[] = ['benchmark', 'produccion', 'vivo'];

/** Filas con al menos una medición (Benchmark, Producción o Base en vivo). */
export function filasConEvidencia(mapa: readonly FilaMapa[]): number {
  return mapa.filter((f) => COLUMNAS_MEDICION.some((c) => f.celdas[c].estado === 'medido')).length;
}

export interface CoberturaMetas {
  readonly conMeta: number;
  /** Filas que admiten meta (todas menos la sospecha frente a la persona). */
  readonly total: number;
}

export function coberturaMetas(mapa: readonly FilaMapa[]): CoberturaMetas {
  const conDefinicion = mapa.filter((f) => f.meta);
  return { conMeta: conDefinicion.filter((f) => f.celdas.meta.objetivo).length, total: conDefinicion.length };
}

/** Alguna celda del mapa sigue cargando. */
export function mapaPendiente(mapa: readonly FilaMapa[]): boolean {
  return mapa.some((f) => COLUMNAS_EVIDENCIA.some((c) => f.celdas[c.id].estado === 'pendiente'));
}

// ── Fila de KPI ────────────────────────────────────────────────────────────────────────────────

export interface KpiResumen {
  readonly testid: string;
  readonly etiqueta: string;
  readonly valor: string;
  readonly detalle: string;
  readonly fuente: string;
  readonly meta: MetaKpi | null;
  readonly chips: readonly ChipCelda[];
  /** Alguna fuente necesaria sigue cargando: se pinta el esqueleto. */
  readonly pendiente: boolean;
}

function metaKpi(celda: CeldaEvidencia, valor: number | null): MetaKpi | null {
  if (celda.estado === 'no_aplica' || celda.estado === 'pendiente') return null;
  if (!celda.objetivo) return { estado: 'sin_meta', texto: 'Sin meta' };
  const estado = compararMeta(valor, celda.objetivo);
  return { estado, texto: `Meta ${formatearObjetivo(celda.objetivo)} · ${ETIQUETA_ESTADO_META[estado]}` };
}

/** KPI de una fila: la primera columna medida del orden dado; una pendiente antes que ella deja el KPI en espera. */
function kpiDeFila(mapa: readonly FilaMapa[], fila: FilaEvidencia, orden: readonly ColumnaEvidencia[], testid: string, etiqueta: string): KpiResumen {
  const f = mapa.find((x) => x.id === fila)!;
  for (const columna of orden) {
    const c = f.celdas[columna];
    if (c.estado === 'pendiente') return { testid, etiqueta, valor: '', detalle: '', fuente: '', meta: null, chips: [], pendiente: true };
    if (c.estado === 'medido') {
      return {
        testid,
        etiqueta,
        valor: c.texto,
        detalle: c.detalle,
        fuente: `${ETIQUETA_COLUMNA[columna]}${c.fecha ? ` · ${c.fecha}` : ''}`,
        meta: metaKpi(f.celdas.meta, c.valor),
        chips: c.chips,
        pendiente: false,
      };
    }
  }
  const primera = f.celdas[orden[0]!];
  return { testid, etiqueta, valor: 'Sin medición', detalle: primera.detalle, fuente: '', meta: metaKpi(f.celdas.meta, null), chips: [], pendiente: false };
}

const ETIQUETA_KPI_SOMBRA = 'Detectores en sombra evaluados';

/**
 * KPI de los detectores en sombra: «x de 3» solo cuenta lecturas que respondieron. Si alguna falló, el detalle nombra
 * cuáles y con qué código; si ninguna quedó evaluada y alguna falló, no se afirma un «0 de 3»: «Sin lectura».
 */
function kpiSombra(sombra: Fuente<SombraCargada>): KpiResumen {
  const base = { testid: 'kpi-sombra', etiqueta: ETIQUETA_KPI_SOMBRA, meta: null } as const;
  if (sombra.estado !== 'listo') {
    return {
      ...base,
      valor: 'Sin medición',
      detalle: sombra.estado === 'error' ? `${EXPLICACION_RAZON.error_lectura} (${sombra.codigo})` : '',
      fuente: '',
      chips: [],
      pendiente: sombra.estado === 'pendiente',
    };
  }
  const evaluados = detectoresEvaluados(sombra.datos);
  const fallidos = DETECTORES_SOMBRA.flatMap((d) => {
    const r = sombra.datos[d];
    return r.estado === 'error' ? [`${ETIQUETA_DETECTOR[d]} (${r.codigo})`] : [];
  });
  const sinLectura = fallidos.length > 0 ? `No se pudo leer: ${fallidos.join(', ')}.` : '';
  if (fallidos.length > 0 && evaluados === 0) {
    return { ...base, valor: 'Sin lectura', detalle: sinLectura, fuente: 'Detectores en sombra', chips: [], pendiente: false };
  }
  return {
    ...base,
    valor: `${evaluados} de 3`,
    detalle: ['Recaptura, generada por IA y splicing: se evalúan sin decidir nada.', sinLectura].filter(Boolean).join(' '),
    fuente: 'Detectores en sombra',
    chips: ['sombra'],
    pendiente: false,
  };
}

/** Fila KPI del Resumen (EV-04): integridad, sospecha, código, latencia p95, filas con evidencia y detectores en sombra. */
export function kpisResumen(mapa: readonly FilaMapa[], sombra: Fuente<SombraCargada>): KpiResumen[] {
  const evidencia = filasConEvidencia(mapa);
  const sombraKpi = kpiSombra(sombra);
  return [
    kpiDeFila(mapa, 'integridad', ['vivo', 'benchmark'], 'kpi-integridad', 'Integridad de la cadena'),
    kpiDeFila(mapa, 'fraude-sistema', ['produccion'], 'kpi-sospecha', 'Sospecha de la IA frente a la persona'),
    kpiDeFila(mapa, 'codigo', ['benchmark', 'produccion', 'vivo'], 'kpi-codigo', 'Exactitud del código'),
    kpiDeFila(mapa, 'latencia-p95', ['benchmark', 'produccion', 'vivo'], 'kpi-latencia', 'Latencia total p95'),
    {
      testid: 'kpi-evidencia',
      etiqueta: 'Métricas con evidencia',
      valor: `${evidencia} de ${mapa.length}`,
      detalle: 'Filas del mapa con al menos una medición en Benchmark, Producción o Base en vivo.',
      fuente: 'Mapa de evidencia',
      meta: null,
      chips: [],
      pendiente: mapaPendiente(mapa),
    },
    sombraKpi,
  ];
}
