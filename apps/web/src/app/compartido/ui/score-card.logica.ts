import type {
  DecisionUmbral,
  Familia,
  MotivoOmision,
  ScoreCardV3,
  Senal,
} from '@contratos/generated/ts/score_card.v3';

import { formatearNumero } from './formato-es-co';
import { hayFrenoRecaptura } from './recaptura.logica';

export type EvidenciaScore = ScoreCardV3['evidencias'][number];

/**
 * Tolerancia de `antifraude.scores_evidencia_coherente` (lote 09):
 * `abs(score_bruto − Σ contribucion) > 0.05` aborta el INSERT. La interfaz usa la MISMA cifra:
 * si la base aceptó el score, el pie cuadra; si no cuadra, el snapshot no es el que validó la base.
 */
export const TOLERANCIA_SCORE_BRUTO = 0.05;

/** El score del reporte es el MÍNIMO por evidencia (igualdad exacta en `scores_coherente`); numeric(5,2). */
const EPSILON_AGREGADO = 0.005;

const redondear = (valor: number, decimales: number) => {
  const factor = 10 ** decimales;
  return Math.round(valor * factor) / factor;
};

export interface AritmeticaEvidencia {
  readonly evidenciaId: string;
  readonly orden: number;
  /** Σ contribucion de las señales evaluadas, redondeada a 2 decimales. */
  readonly suma: number;
  readonly scoreBruto: number;
  readonly diferencia: number;
  readonly cuadra: boolean;
}

export interface ResultadoAritmetica {
  /** true solo si cuadran todas las evidencias y la agregación. */
  readonly cuadra: boolean;
  readonly evidencias: readonly AritmeticaEvidencia[];
  readonly agregado: {
    readonly minimoBruto: number | null;
    readonly minimoScore: number | null;
    readonly cuadra: boolean;
  };
}

/** Comprueba `Σ contribución = score bruto` por evidencia y `score/score_bruto = mínimo por evidencia` en el reporte. */
export function verificarAritmetica(card: ScoreCardV3): ResultadoAritmetica {
  const evidencias = card.evidencias.map<AritmeticaEvidencia>((ev) => {
    const suma = redondear(
      ev.senales.filter((s) => s.estado_evaluacion === 'evaluada').reduce((total, s) => total + s.contribucion, 0),
      2,
    );
    const diferencia = redondear(Math.abs(ev.score_bruto - suma), 4);
    return {
      evidenciaId: ev.evidencia_id,
      orden: ev.orden,
      suma,
      scoreBruto: ev.score_bruto,
      diferencia,
      cuadra: diferencia <= TOLERANCIA_SCORE_BRUTO,
    };
  });

  const minimoBruto = card.evidencias.length ? Math.min(...card.evidencias.map((e) => e.score_bruto)) : null;
  const minimoScore = card.evidencias.length ? Math.min(...card.evidencias.map((e) => e.score)) : null;
  const brutoCuadra = minimoBruto !== null && Math.abs(card.score_bruto - minimoBruto) <= EPSILON_AGREGADO;
  const scoreCuadraMinimo = minimoScore !== null && Math.abs(card.score - minimoScore) <= EPSILON_AGREGADO;
  // Freno de recaptura confirmada: el score del reporte es exactamente el tope de
  // revisión (umbral_alto - 1) y alguna foto trae recaptura confirmada. No regala
  // frenos: sin evidencia confirmada, la igualdad exacta sigue mandando.
  const scoreCuadraFreno =
    hayFrenoRecaptura(card) && Math.abs(card.score - (card.umbral_alto - 1)) <= EPSILON_AGREGADO;
  const agregadoCuadra =
    minimoBruto !== null &&
    minimoScore !== null &&
    brutoCuadra &&
    (scoreCuadraMinimo || scoreCuadraFreno);

  return {
    cuadra: agregadoCuadra && evidencias.every((e) => e.cuadra),
    evidencias,
    agregado: { minimoBruto, minimoScore, cuadra: agregadoCuadra },
  };
}

/**
 * Orden del score card (§8.2): primero lo que está mal. Evaluadas por penalización descendente
 * (desempate: menor contribución, luego clave); después omitidas y fallidas por clave.
 */
export function ordenarPorPenalizacion(senales: readonly Senal[]): Senal[] {
  const evaluadas = senales
    .filter((s) => s.estado_evaluacion === 'evaluada')
    .sort((a, b) => b.penalizacion - a.penalizacion || a.contribucion - b.contribucion || a.clave.localeCompare(b.clave));
  const resto = senales
    .filter((s) => s.estado_evaluacion !== 'evaluada')
    .sort((a, b) => a.clave.localeCompare(b.clave));
  return [...evaluadas, ...resto];
}

export type Banda = 'baja' | 'media' | 'alta';

export interface PresentacionBanda {
  readonly banda: Banda;
  readonly tono: 'danger' | 'warning' | 'success';
  /** Etiqueta corta junto al número. La alta pide revisión, nunca confirma autenticidad ni aprueba. */
  readonly etiqueta: string;
  readonly detalle: string;
}

const PRESENTACION_BANDA: Readonly<Record<Banda, PresentacionBanda>> = {
  baja: {
    banda: 'baja',
    tono: 'danger',
    etiqueta: 'Revisión baja',
    detalle: 'Por debajo del umbral bajo: el sistema la descarta sin decisión humana',
  },
  media: {
    banda: 'media',
    tono: 'warning',
    etiqueta: 'Revisión media',
    detalle: 'Requiere revisión reforzada',
  },
  alta: {
    banda: 'alta',
    tono: 'success',
    etiqueta: 'Revisión alta',
    detalle: 'La evaluación no encontró motivos para dudar de la evidencia; la decisión sigue siendo humana y este puntaje no es una probabilidad',
  },
};

/** Misma regla que `antifraude.banda_score`: `< bajo` → baja; `< alto` → media; resto → alta. Por defecto §5.2 (40/70). */
export function bandaDeScore(score: number, umbralBajo = 40, umbralAlto = 70): Banda {
  if (score < umbralBajo) return 'baja';
  if (score < umbralAlto) return 'media';
  return 'alta';
}

export function presentarBanda(score: number, umbralBajo?: number, umbralAlto?: number): PresentacionBanda {
  return PRESENTACION_BANDA[bandaDeScore(score, umbralBajo, umbralAlto)];
}

const BANDA_DE_DECISION: Readonly<Record<DecisionUmbral, Banda>> = {
  descartar: 'baja',
  revisar: 'media',
  aceptar: 'alta',
};

/** Presentación a partir de la `decision_umbral` que ya fijó la base (bandeja). */
export function presentarDecisionUmbral(decision: DecisionUmbral): PresentacionBanda {
  return PRESENTACION_BANDA[BANDA_DE_DECISION[decision]];
}

/** Las once familias en el orden de §5.3 (de mayor a menor peso visual). */
export const FAMILIAS: readonly Familia[] = [
  'ia_generada',
  'recaptura',
  'splicing',
  'duplicado',
  'gps_hora',
  'contexto',
  'hash_cliente',
  'captura',
  'metadatos',
  'procedencia',
  'calidad',
];

export const ETIQUETA_FAMILIA: Readonly<Record<Familia, string>> = {
  ia_generada: 'IA generada',
  recaptura: 'Recaptura',
  splicing: 'Edición',
  duplicado: 'Duplicado',
  gps_hora: 'GPS y hora',
  contexto: 'Contexto',
  hash_cliente: 'Huella del cliente',
  captura: 'Captura',
  metadatos: 'Metadatos',
  procedencia: 'Procedencia',
  calidad: 'Calidad',
};

export const ETIQUETA_MOTIVO_OMISION: Readonly<Record<MotivoOmision, string>> = {
  sin_sospecha_previa: 'Sin sospecha previa',
  fuente_externa_no_disponible: 'Fuente externa no disponible',
  dato_ausente: 'Dato ausente',
  no_aplica: 'No aplica',
  observacion_visual_ausente: 'Requiere observación visual (aún no evaluada)',
  desactivada_por_configuracion: 'Desactivada por configuración',
  senal_inactiva: 'Señal inactiva',
  recurso_no_accesible: 'Recurso no accesible',
  error_modelo: 'Error del modelo',
};

/**
 * Rótulo genérico para una comprobación sin nombre conocido (catálogo nuevo o clave histórica):
 * nunca se expone la clave técnica al operador (CA-evidencia-evaluacion).
 */
export const COMPROBACION_SIN_NOMBRE = 'Comprobación sin nombre disponible';

/**
 * Vocabulario `clave → nombre legible` de las comprobaciones del catálogo vigente
 * (`supabase/migrations/20260908002200_22_datos_senales_catalogo.sql` + `..._35_duplicados_phash_datos.sql`),
 * más los alias legacy que aún aparecen en fixtures y snapshots congelados. El `clave` técnico se conserva
 * solo para resolver el nombre; jamás se muestra. Costo aceptado: debe seguir el ritmo del catálogo.
 */
export const NOMBRE_COMPROBACION: Readonly<Record<string, string>> = {
  ia_generada_prob: 'Generación por IA',
  moire_fft: 'Recaptura de pantalla',
  recaptura_moire: 'Recaptura de pantalla', // alias legacy (`recaptura.logica.ts`)
  trufor_prob: 'Manipulación local (ruido)',
  splicing_prob: 'Montaje por compresión',
  splicing_trufor: 'Manipulación local (ruido)', // alias legacy visto en fixtures
  embedding_near_dup: 'Duplicado por similitud',
  sha256_dup: 'Coincidencia exacta',
  phash_dup: 'Duplicado por hash',
  hash_coincide: 'Integridad en tránsito',
  gps_en_ciudad: 'Ubicación en jurisdicción',
  hora_vs_sol: 'Coherencia hora/luz',
  exif_gps_desvio: 'Coherencia GPS',
  clima_coherente: 'Coherencia climática',
  osm_coherente: 'Coherencia con el mapa',
  captura_en_vivo: 'Captura en vivo',
  precision_gps: 'Precisión GPS',
  exif_consistente: 'Metadatos consistentes',
  c2pa_valida: 'Firma de procedencia',
  calidad_imagen: 'Calidad de imagen',
};

/** Nombre legible de una comprobación; fallback genérico que nunca expone la clave. */
export function nombreComprobacion(clave: string): string {
  return NOMBRE_COMPROBACION[clave] ?? COMPROBACION_SIN_NOMBRE;
}

/** Comprobación no evaluada lista para pintar: sin clave técnica, con nombre, motivo y estado explícito. */
export interface OmitidaVista {
  readonly nombre: string;
  readonly motivo: string;
  readonly estado: 'omitida' | 'fallida';
  readonly orden: number | null;
}

const porNombre = (a: OmitidaVista, b: OmitidaVista): number => a.nombre.localeCompare(b.nombre, 'es-CO');

/**
 * Comprobaciones no evaluadas de UNA evidencia. El `estado_evaluacion` real vive en `senales[]`
 * (el `omitidas[]` del contrato solo conserva `clave`+`motivo`): se resuelve por join por clave y,
 * si la señal falta (caso anómalo), se asume `omitida`. Orden alfabético es-CO por nombre.
 */
export function resolverOmitidasEvidencia(ev: EvidenciaScore): OmitidaVista[] {
  return ev.omitidas
    .map((o): OmitidaVista => {
      const senal = ev.senales.find((s) => s.clave === o.clave);
      return {
        nombre: nombreComprobacion(o.clave),
        motivo: ETIQUETA_MOTIVO_OMISION[o.motivo] ?? o.motivo,
        estado: senal?.estado_evaluacion === 'fallida' ? 'fallida' : 'omitida',
        orden: ev.orden,
      };
    })
    .sort(porNombre);
}

/**
 * Comprobaciones no evaluadas a nivel global. El contrato NO dice en qué evidencia se omitió o falló
 * cada clave (GAP 1): si alguna evidencia la trae como `fallida`, prevalece el estado más severo; la
 * vista por evidencia permite verificarlo. Sin evidencia asociada ⇒ `orden: null`.
 */
export function resolverOmitidasGlobal(card: ScoreCardV3): OmitidaVista[] {
  return card.omitidas
    .map((o): OmitidaVista => {
      const estados = card.evidencias.flatMap((e) =>
        e.senales.filter((s) => s.clave === o.clave).map((s) => s.estado_evaluacion),
      );
      return {
        nombre: nombreComprobacion(o.clave),
        motivo: ETIQUETA_MOTIVO_OMISION[o.motivo] ?? o.motivo,
        estado: estados.includes('fallida') ? 'fallida' : 'omitida',
        orden: null,
      };
    })
    .sort(porNombre);
}

/** Variable CSS del color de familia (tokens.css, §5.3): `--qx-familia-ia-generada`. */
export function variableFamilia(familia: Familia): string {
  return `var(--qx-familia-${familia.replaceAll('_', '-')})`;
}

export interface ResumenFamilia {
  readonly familia: Familia;
  readonly contribucion: number;
  readonly penalizacion: number;
  readonly senales: number;
}

/** Aporte y penalización por familia (solo evaluadas con peso), por penalización descendente. */
export function resumirFamilias(senales: readonly Senal[]): ResumenFamilia[] {
  const acumulado = new Map<Familia, { contribucion: number; penalizacion: number; senales: number }>();
  for (const s of senales) {
    if (s.estado_evaluacion !== 'evaluada' || s.peso <= 0) continue;
    const actual = acumulado.get(s.familia) ?? { contribucion: 0, penalizacion: 0, senales: 0 };
    actual.contribucion += s.contribucion;
    actual.penalizacion += s.penalizacion;
    actual.senales += 1;
    acumulado.set(s.familia, actual);
  }
  return [...acumulado.entries()]
    .map(([familia, v]) => ({
      familia,
      contribucion: redondear(v.contribucion, 2),
      penalizacion: redondear(v.penalizacion, 2),
      senales: v.senales,
    }))
    .sort((a, b) => b.penalizacion - a.penalizacion || FAMILIAS.indexOf(a.familia) - FAMILIAS.indexOf(b.familia));
}

/** La evidencia que fijó el mínimo (la que el validador debe mirar primero). */
export function evidenciaDeterminante(card: ScoreCardV3): EvidenciaScore | null {
  if (!card.evidencias.length) return null;
  const porId = card.evidencias.find((e) => e.evidencia_id === card.evidencia_determinante_id);
  if (porId) return porId;
  return card.evidencias.reduce((min, e) => (e.score < min.score ? e : min));
}

/**
 * Titular explicado (§13): «Evaluación de la evidencia: 52/100: <explicación de la comprobación que más penaliza
 * la evidencia determinante>». Nunca un número solo y nunca una clave técnica.
 */
export function frasePrincipal(card: ScoreCardV3): string {
  const numero = `Evaluación de la evidencia: ${formatearNumero(card.score, 0)}/100`;
  const determinante = evidenciaDeterminante(card);
  const peor = determinante
    ? ordenarPorPenalizacion(determinante.senales).find((s) => s.estado_evaluacion === 'evaluada' && s.penalizacion > 0)
    : undefined;
  if (card.score < card.score_bruto && card.vetos.length) {
    const veto = card.vetos.reduce((min, v) => (v.tope_score < min.tope_score ? v : min));
    return `${numero}: un límite aplicado al puntaje lo redujo de ${formatearNumero(card.score_bruto, 0)} a ${formatearNumero(veto.tope_score, 0)}`;
  }
  if (!peor) return `${numero}: ninguna comprobación evaluada penaliza la evidencia determinante`;
  return `${numero}: ${peor.explicacion}`;
}

/** Guarda de forma para el JSONB `antifraude.scores.score_card` antes de pintarlo. */
export function esScoreCardV3(valor: unknown): valor is ScoreCardV3 {
  if (!valor || typeof valor !== 'object') return false;
  const c = valor as Partial<Record<keyof ScoreCardV3, unknown>>;
  return (
    c.version === 3 &&
    typeof c.score === 'number' &&
    typeof c.score_bruto === 'number' &&
    typeof c.calibrado === 'boolean' &&
    Array.isArray(c.evidencias) &&
    c.evidencias.length > 0 &&
    c.evidencias.every(
      (e) =>
        !!e &&
        typeof e === 'object' &&
        Array.isArray((e as EvidenciaScore).senales) &&
        Array.isArray((e as EvidenciaScore).vetos) &&
        Array.isArray((e as EvidenciaScore).omitidas),
    ) &&
    Array.isArray(c.vetos) &&
    Array.isArray(c.omitidas) &&
    !!c.agregacion &&
    typeof c.agregacion === 'object'
  );
}
