import type { Database } from '@contratos/generated/database.types';

export type FuenteClasificacion = Database['public']['Enums']['fuente_clasificacion'];

/** Fuente vista en la ficha: el enum de la base más la propuesta de video del motor (no es un enum de `clasificaciones`). */
export type FuenteVista = FuenteClasificacion | 'motor_video';

export const ETIQUETA_FUENTE: Readonly<Record<FuenteVista, string>> = {
  vlm: 'Análisis de imagen',
  motor_reglas: 'Regla consultada',
  neurocnt: 'Análisis visual adicional',
  humano: 'Validación humana',
  motor_video: 'Propuesta para revisión humana',
};

/** Las cuatro alertas de `clasificaciones.guardrails`, en orden fijo. */
export const ETIQUETA_GUARDRAIL: Readonly<Record<string, string>> = {
  texto_en_imagen: 'Texto en la imagen',
  inyeccion_sospechosa: 'La imagen contiene texto que podría influir en el análisis',
  salida_truncada: 'Salida truncada',
  fuera_de_catalogo: 'Código fuera del catálogo',
};

export interface Guardrail {
  readonly clave: string;
  readonly etiqueta: string;
  readonly activo: boolean;
}

export interface DetalleMotor {
  readonly reglaVerificada: boolean | null;
  readonly aplica: boolean | null;
  readonly motivo: string | null;
  /** Campos de pico y placa de `motor_reglas.v1` (null si el motor no los informó). */
  readonly reglaId: string | null;
  readonly digito: number | null;
  readonly posicionDigito: 'ultimo' | 'primero' | null;
  /** ISO: lunes = 1 … domingo = 7. */
  readonly diaSemana: number | null;
  readonly horaLocal: string | null;
  readonly esDiaHabil: boolean | null;
  readonly exento: boolean | null;
}

export interface SoporteNormativo {
  readonly titulo: string | null;
  readonly referencia: string | null;
  readonly url: string | null;
  readonly fragmento: string;
}

/** Hecho temporal de video que sustenta una propuesta (nunca PII, nunca sanción). */
export interface SustentoVideoHecho {
  readonly clave: string;
  readonly descripcion: string;
  readonly indeterminado: boolean;
  readonly instanteMs: number | null;
  readonly inicioMs: number | null;
  readonly finMs: number | null;
  readonly fotogramas: readonly { readonly evidenciaId: string; readonly tMs: number }[];
}

/** Identidad del clip y del análisis que produjo la propuesta de video. */
export interface IdentidadVideo {
  readonly reporteId: string;
  readonly analisisId: string | null;
  readonly trazaId: string | null;
  readonly backend: string | null;
  readonly modeloId: string | null;
}

/** Sustento temporal de una propuesta de video: hechos + instante/intervalo + fotogramas + identidad. */
export interface SustentoVideo {
  readonly hechos: readonly SustentoVideoHecho[];
  readonly identidad: IdentidadVideo;
}

/** Candidata de clasificación tal como la pinta el backoffice. */
export interface PropuestaClasificacion {
  readonly id: string;
  readonly fuente: FuenteVista;
  readonly codigo: string | null;
  readonly literal: string | null;
  readonly confianza: number;
  readonly razonamiento: string;
  readonly esquemaValido: boolean;
  readonly guardrails: readonly Guardrail[];
  readonly motor: DetalleMotor | null;
  readonly soportes: readonly SoporteNormativo[];
  readonly creadoEn: string;
  /** Ejecución de NeuroCNT que la produjo (solo fuente neurocnt). */
  readonly neurocntEjecucionId?: string | null;
  /** Sustento temporal de una propuesta de video (solo fuente motor_video). */
  readonly sustentoVideo?: SustentoVideo | null;
}

const esObjeto = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Siempre las cuatro alertas; `activo` solo si el JSONB trae `true` explícito. */
export function leerGuardrails(valor: unknown): Guardrail[] {
  const objeto = esObjeto(valor) ? valor : {};
  return Object.entries(ETIQUETA_GUARDRAIL).map(([clave, etiqueta]) => ({ clave, etiqueta, activo: objeto[clave] === true }));
}

/** `clasificaciones.detalle` del motor de reglas (`motor_reglas.v1`). */
export function leerDetalleMotor(valor: unknown): DetalleMotor {
  const d = esObjeto(valor) ? valor : {};
  const entero = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null);
  const bool = (v: unknown) => (typeof v === 'boolean' ? v : null);
  const posicion = d['posicion_digito'];
  return {
    reglaVerificada: bool(d['regla_verificada']),
    aplica: bool(d['aplica']),
    motivo: typeof d['motivo'] === 'string' ? d['motivo'].slice(0, 200) : null,
    reglaId: typeof d['regla_id'] === 'string' ? d['regla_id'].slice(0, 64) : null,
    digito: entero(d['digito'], 0, 9),
    posicionDigito: posicion === 'ultimo' || posicion === 'primero' ? posicion : null,
    diaSemana: entero(d['dia_semana'], 1, 7),
    horaLocal: typeof d['hora_local'] === 'string' ? d['hora_local'].slice(0, 8) : null,
    esDiaHabil: bool(d['es_dia_habil']),
    exento: bool(d['exento']),
  };
}

export function codigoConLiteral(codigo: string | null, literal: string | null): string {
  if (!codigo) return 'sin código';
  return literal ? `${codigo} literal ${literal}` : codigo;
}

/** Microcopy §13: la propuesta automática sugiere, la persona confirma o corrige. */
export function fraseProppuesta(p: PropuestaClasificacion): string {
  if (p.fuente === 'humano') return `Clasificación confirmada por validación humana: ${codigoConLiteral(p.codigo, p.literal)}`;
  if (p.fuente === 'motor_video') {
    return p.codigo
      ? `Propuesta para revisión humana: ${codigoConLiteral(p.codigo, p.literal)}. Confirma o corrige: la decisión la toma una persona.`
      : 'Propuesta para revisión humana: sin código sugerido. Clasifica manualmente si corresponde.';
  }
  if (!p.codigo) return 'Propone no clasificar. Clasifica manualmente si corresponde';
  return 'Propone esta infracción. Confirma o corrige.';
}

export function hayGuardrailActivo(p: PropuestaClasificacion): boolean {
  return p.guardrails.some((g) => g.activo);
}

/**
 * «Regla sin cotejar» (§8.2): el motor de reglas declara la regla no verificada, o alguien propone
 * pico y placa (C.14) sin un motor de reglas con la regla verificada.
 */
export function reglaSinCotejar(propuestas: readonly PropuestaClasificacion[]): boolean {
  const motores = propuestas.filter((p) => p.fuente === 'motor_reglas');
  if (motores.some((m) => m.motor?.reglaVerificada === false)) return true;
  const proponeC14 = propuestas.some((p) => p.fuente !== 'humano' && p.codigo === 'C.14');
  return proponeC14 && !motores.some((m) => m.motor?.reglaVerificada === true);
}

const PRIORIDAD_FUENTE: Readonly<Record<FuenteVista, number>> = { neurocnt: 0, motor_video: 0, vlm: 1, motor_reglas: 2, humano: 3 };

/**
 * Propuesta para prellenar el formulario de aprobación: automática, con código, esquema válido y sin
 * alerta «fuera de catálogo»; la de mayor confianza (desempate NeuroCNT > VLM > motor). Solo prellena:
 * la persona confirma con la casilla.
 */
export function propuestaPreferida(propuestas: readonly PropuestaClasificacion[]): PropuestaClasificacion | null {
  const candidatas = propuestas.filter(
    (p) =>
      p.fuente !== 'humano' &&
      !!p.codigo &&
      p.esquemaValido &&
      !p.guardrails.some((g) => g.clave === 'fuera_de_catalogo' && g.activo),
  );
  return (
    [...candidatas].sort((a, b) => b.confianza - a.confianza || PRIORIDAD_FUENTE[a.fuente] - PRIORIDAD_FUENTE[b.fuente])[0] ?? null
  );
}
