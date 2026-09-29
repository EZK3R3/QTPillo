import type { Omitida, ScoreCardV3, Senal } from '@contratos/generated/ts/score_card.v3';

/**
 * Observación de recaptura (foto de pantalla) por evidencia.
 *
 * El expediente ya recibe la señal `recaptura` dentro del snapshot `score_card.v3`
 * (`antifraude.scores.score_card`); esta lógica pura la traduce a un texto en lenguaje claro
 * —estado, causa operativa y categorías generales— para las dos superficies que usa la persona
 * validadora: el detalle de la evaluación de la foto y la trazabilidad del análisis. No lee la base,
 * no ejecuta el detector y **nunca** expone el indicador numérico, umbrales ni valores internos
 * (CA-recaptura-visible-backoffice).
 */

/** Estado visible de la observación por foto. */
export type EstadoObservacion = 'evaluada' | 'no_evaluable' | 'desactivada' | 'fallo' | 'abstencion' | 'sin_registro';

export interface ObservacionRecapturaVista {
  readonly estado: EstadoObservacion;
  /** Resultado en lenguaje claro (microcopy cerrado; sin numéricos). */
  readonly texto: string;
  /** Categorías generales aprobadas, en español, cuando el chequeo las observó. */
  readonly categorias: readonly string[];
  /** Aclaración obligatoria: la observación no pesa en el puntaje ni en la decisión. */
  readonly aclaracion: string;
}

export interface LineaRecaptura {
  readonly orden: number;
  /** Texto por foto, con el prefijo «Evidencia N:» y la aclaración de no-ponderación. */
  readonly linea: string;
  /** Estado de la observación; el estado es el tono: la observación nunca acusa ni pondera. */
  readonly tono: EstadoObservacion;
}

/** Aclaración obligatoria, siempre junto al resultado, en las dos superficies. */
export const ACLARACION_NO_PESA = 'Esta observación no modifica el puntaje ni la decisión.';

/**
 * Aclaración cuando la recaptura queda confirmada: la observación ya no es inerte,
 * limita el puntaje al tope de revisión. Literal cerrado (es-CO), sin numéricos.
 */
export const ACLARACION_FRENO = 'Esta observación limita el puntaje a revisión y pide revisión humana.';

/** Texto neutro cuando la corrida no trae registrada la observación: no se fabrica estado ni causa. */
export const TEXTO_NEUTRO_SIN_REGISTRO = 'Sin registro de esta evaluación en la corrida';

/** Causa por defecto cuando el contrato no la trae (nunca se inventa una causa técnica). */
export const CAUSA_SIN_REGISTRO = 'sin causa registrada';

/** Única causa con traducción aprobada en el CA; el resto se humaniza genérico. */
const CAUSA_TIMEOUT = 'no alcanzó el tiempo disponible';

/** Categorías generales aprobadas (`senal_detalle.v1`): solo estas cuatro se muestran. */
export const CATEGORIA_LEGIBLE: Readonly<Record<string, string>> = {
  moire: 'muaré',
  cuadricula_pixeles: 'cuadrícula de píxeles',
  bandas_refresco: 'bandas de refresco',
  reflejos: 'reflejos',
};

/** Vocabulario cerrado de categorías confirmables: mismas cuatro del contrato. */
const CATEGORIAS_CONFIRMABLES: ReadonlySet<string> = new Set(Object.keys(CATEGORIA_LEGIBLE));

/** Motivos de omisión que el contrato equipara a «desactivada»; cualquier otro es falta de resultado. */
const MOTIVOS_DESACTIVADA: ReadonlySet<string> = new Set(['desactivada_por_configuracion', 'senal_inactiva']);

/**
 * Claves históricas de la familia `recaptura`. El contrato vigente usa `moire_fft`; fixtures antiguos,
 * `recaptura_moire`. La coincidencia principal es por familia; estas claves solo resuelven las
 * `omitidas[]`, que en `score_card.v3` no declaran familia.
 */
const CLAVES_RECAPTURA: ReadonlySet<string> = new Set(['moire_fft', 'recaptura_moire']);

/** Humaniza una clave técnica: `_` → espacio, recorta a 80 caracteres; vacía → «sin causa registrada». */
export function legible(valor: string | null | undefined): string {
  const texto = (valor ?? '').replaceAll('_', ' ').trim();
  return texto ? texto.slice(0, 80) : CAUSA_SIN_REGISTRO;
}

/** Causa operativa en lenguaje claro. */
export function causaLegible(causa: string | null | undefined): string {
  if (causa === 'timeout') return CAUSA_TIMEOUT;
  return legible(causa);
}

/** Señal `recaptura` de una evidencia: por familia (preferencia a `moire_fft`) o su omitida conocida. */
export function senalRecapturaDe(senales: readonly Senal[], omitidas: readonly Omitida[]): Senal | null {
  const familia = senales.filter((s) => s.familia === 'recaptura');
  if (familia.length) return familia.find((s) => s.clave === 'moire_fft') ?? familia[0] ?? null;
  const omitida = omitidas.find((o) => CLAVES_RECAPTURA.has(o.clave));
  return omitida ? senalOmitidaDe(omitida) : null;
}

function senalOmitidaDe(omitida: Omitida): Senal {
  return {
    clave: omitida.clave,
    familia: 'recaptura',
    estado_evaluacion: 'omitida',
    motivo_omision: omitida.motivo,
    valor: null,
    valor_bool: null,
    puntaje: null,
    confianza: null,
    peso_nominal: 0,
    peso: 0,
    contribucion: 0,
    penalizacion: 0,
    umbral_aplicado: null,
    modelo_id: null,
    explicacion: '',
    evidencia_salida_id: null,
  };
}

/**
 * Confirmación de recaptura por foto: misma conjunción D1–D4 que
 * `recaptura_freno.foto_confirmada` (Python). No lee el indicador numérico.
 */
export function fotoRecapturaConfirmada(senal: Senal | null | undefined): boolean {
  if (!senal) return false;
  if (senal.familia !== 'recaptura') return false;
  if (senal.estado_evaluacion !== 'shadow' && senal.estado_evaluacion !== 'evaluada') return false;
  const detalle = senal.detalle;
  if (!detalle) return false;
  if (detalle.origen_dato === 'simulado') return false;
  if (detalle.estado_detector !== 'evaluada') return false;
  if (senal.confianza === null || senal.confianza === undefined) return false;
  if (!(senal.confianza >= 0.9)) return false;
  const categorias = detalle.categorias ?? [];
  return categorias.some((c) => CATEGORIAS_CONFIRMABLES.has(c));
}

/** true si alguna foto del expediente tiene la recaptura confirmada (freno activo). */
export function hayFrenoRecaptura(card: ScoreCardV3): boolean {
  return card.evidencias.some((ev) =>
    fotoRecapturaConfirmada(senalRecapturaDe(ev.senales, ev.omitidas)),
  );
}

/**
 * Traduce la señal de recaptura (o su ausencia) a la observación visible. Precedencia:
 * ausencia → omitida (config o falta de resultado) → fallida → `detalle.estado_detector` (manda sobre
 * `evaluada`/`shadow`) → filas legacy sin detalle (techo: el `estado_evaluacion` ya declarado).
 */
export function leerObservacionRecaptura(senal: Senal | null | undefined): ObservacionRecapturaVista {
  if (!senal) return vista('sin_registro', TEXTO_NEUTRO_SIN_REGISTRO, []);
  const { estado_evaluacion, detalle } = senal;
  if (estado_evaluacion === 'omitida') {
    if (senal.motivo_omision && MOTIVOS_DESACTIVADA.has(senal.motivo_omision)) return desactivada();
    return noEvaluable(causaLegible(senal.motivo_omision));
  }
  if (estado_evaluacion === 'fallida') return fallo();
  const detector = detalle?.estado_detector;
  if (detector === 'evaluada') return evaluada(senal, detalle?.categorias ?? []);
  if (detector === 'no_evaluable') return noEvaluable(causaLegible(detalle?.causa ?? null));
  if (detector === 'desactivada') return desactivada();
  if (detector === 'fallida') return fallo();
  if (detector === 'abstencion') return vista('abstencion', 'Se abstuvo: el chequeo corrió sin un resultado concluyente.', []);
  // Filas legacy sin `detalle.estado_detector`: nunca se fabrica «se evaluó» desde un shadow sin detalle.
  if (estado_evaluacion === 'evaluada') return evaluada(senal, []);
  return noEvaluable(causaLegible(senal.motivo_omision));
}

function vista(estado: EstadoObservacion, texto: string, categorias: readonly string[], aclaracion: string = ACLARACION_NO_PESA): ObservacionRecapturaVista {
  return { estado, texto, categorias, aclaracion };
}

function evaluada(senal: Senal, categorias: readonly string[]): ObservacionRecapturaVista {
  const legibles = categorias.map((c) => CATEGORIA_LEGIBLE[c] ?? legible(c));
  const aclaracion = fotoRecapturaConfirmada(senal) ? ACLARACION_FRENO : ACLARACION_NO_PESA;
  if (!legibles.length) {
    return vista(
      'evaluada',
      'Se evaluó sin indicios compatibles con fotografía de pantalla. Esto no confirma autenticidad ni es un resultado favorable.',
      [],
      aclaracion,
    );
  }
  return vista('evaluada', `Se evaluó: indicios compatibles con fotografía de pantalla (${legibles.join(', ')}).`, legibles, aclaracion);
}

function noEvaluable(causa: string): ObservacionRecapturaVista {
  return vista('no_evaluable', `No se pudo evaluar: ${causa}.`, []);
}

function desactivada(): ObservacionRecapturaVista {
  return vista('desactivada', 'Desactivada: no se ejecuta por configuración en este análisis.', []);
}

function fallo(): ObservacionRecapturaVista {
  return vista('fallo', 'Falló: se intentó y terminó con error.', []);
}

export interface ObservacionPorEvidencia {
  readonly evidenciaId: string;
  readonly orden: number;
  readonly observacion: ObservacionRecapturaVista;
}

/** Observación de recaptura de cada evidencia del reporte, en el orden de las evidencias. */
export function observacionesPorEvidencia(card: ScoreCardV3): ObservacionPorEvidencia[] {
  return card.evidencias.map((ev) => ({
    evidenciaId: ev.evidencia_id,
    orden: ev.orden,
    observacion: leerObservacionRecaptura(senalRecapturaDe(ev.senales, ev.omitidas)),
  }));
}

/**
 * Una línea por foto para la trazabilidad. Con `card` nulo (o una foto sin registro en el snapshot)
 * emite el texto neutro sin fabricar estado; `ordenes` son las fotos conocidas del expediente
 * (`originales`). La misma observación que usa el detalle de la evaluación (§ coherencia por construcción).
 */
export function lineasRecapturaParaTraza(card: ScoreCardV3 | null, ordenes: readonly number[]): LineaRecaptura[] {
  const porOrden = card ? new Map(observacionesPorEvidencia(card).map((o) => [o.orden, o.observacion] as const)) : null;
  return ordenes.map((orden) => {
    const observacion = porOrden?.get(orden) ?? leerObservacionRecaptura(null);
    return {
      orden,
      linea: `Evidencia ${orden}: ${observacion.texto} ${observacion.aclaracion}`,
      tono: observacion.estado,
    };
  });
}
