import type { Database } from '@contratos/generated/database.types';

import { ACCIONES, accionesPermitidas, type AccionDecision } from '../../compartido/estados/acciones-decision';
import { etiquetaPersonal } from '../../compartido/estados/estados-guia';
import type { EstadoReporte } from '../../compartido/ui/estados';

export { ACCIONES, accionesPermitidas, type AccionDecision };
export type CategoriaMotivo = Database['public']['Enums']['categoria_motivo'];
export type DecisionInsert = Database['public']['Tables']['decisiones']['Insert'];

/** `decisiones_motivo_largo`: `length(motivo) between 10 and 2000`. */
export const MOTIVO_MINIMO = 10;
export const MOTIVO_MAXIMO = 2000;

export const ETIQUETA_ACCION: Readonly<Record<AccionDecision, string>> = {
  aprobar: 'Aprobar',
  rechazar: 'Rechazar',
  devolver: 'Devolver',
  marcar_duplicado: 'Marcar duplicado',
};

export const CATEGORIAS_MOTIVO: readonly CategoriaMotivo[] = [
  'evidencia_insuficiente',
  'fraude_sospechado',
  'no_es_infraccion',
  'duplicado',
  'datos_incompletos',
  'fuera_de_jurisdiccion',
  'otro',
];

/**
 * Categorías del rechazo sin score: sin una evaluación oficial la persona solo puede decir que
 * no pudo verificar el expediente, nunca que el hecho sea falso o inexistente (la ausencia de
 * evaluación no prueba nada sobre el fondo). Cubre el reanálisis fallido y un expediente que
 * nunca fijó score vigente. Deben coincidir con las que admite la base.
 */
export const CATEGORIAS_RECHAZO_SIN_SCORE: readonly CategoriaMotivo[] = ['evidencia_insuficiente', 'otro'];

export const ETIQUETA_CATEGORIA: Readonly<Record<CategoriaMotivo, string>> = {
  evidencia_insuficiente: 'Evidencia insuficiente',
  fraude_sospechado: 'Sospecha de manipulación',
  no_es_infraccion: 'No es una infracción',
  duplicado: 'Duplicado',
  datos_incompletos: 'Datos incompletos',
  fuera_de_jurisdiccion: 'Fuera de jurisdicción',
  otro: 'Otro',
};

export interface BorradorDecision {
  readonly accion: AccionDecision | null;
  readonly codigo: string | null;
  readonly literal: string | null;
  /** El código elegido tiene literales en el catálogo: entonces el literal es obligatorio. */
  readonly literalRequerido: boolean;
  /** Casilla «Confirmo el código y el literal»: nadie aprueba la propuesta de un clic. */
  readonly confirmaCodigo: boolean;
  readonly categoria: CategoriaMotivo | null;
  readonly duplicadoDe: string | null;
  readonly motivo: string;
  readonly clasificacionIaId: string | null;
}

export const BORRADOR_VACIO: BorradorDecision = {
  accion: null,
  codigo: null,
  literal: null,
  literalRequerido: false,
  confirmaCodigo: false,
  categoria: null,
  duplicadoDe: null,
  motivo: '',
  clasificacionIaId: null,
};

export interface ContextoDecision {
  readonly reporteId: string;
  readonly estado: EstadoReporte;
  /** `reportes.score_vigente_id`: el score oficial que la persona tuvo delante. */
  readonly scoreVigenteId: string | null;
  /** La sesión es la autora del reporte (el trigger lo rechazaría). */
  readonly esPropio: boolean;
  /**
   * El reporte volvió a `error_analisis` después de una devolución cuyo reanálisis falló:
   * la única salida es el rechazo humano sin score. Por defecto `false` (primer error).
   */
  readonly errorAnalisisRecurrente?: boolean;
}

export type CampoDecision =
  | 'accion'
  | 'estado'
  | 'autor'
  | 'score'
  | 'codigo'
  | 'literal'
  | 'confirmacion'
  | 'categoria'
  | 'duplicado'
  | 'motivo';

export interface ErrorValidacion {
  readonly campo: CampoDecision;
  readonly mensaje: string;
}

/** Las mismas reglas que los CHECK y triggers de `decisiones`, antes de tocar la red. */
export function validarDecision(b: BorradorDecision, ctx: ContextoDecision): ErrorValidacion[] {
  const errores: ErrorValidacion[] = [];
  if (ctx.esPropio) {
    errores.push({ campo: 'autor', mensaje: 'No puedes decidir sobre un reporte que tú mismo creaste.' });
  }
  if (!b.accion) {
    errores.push({ campo: 'accion', mensaje: 'Elige una acción.' });
  } else {
    // El rechazo puede prescindir del score: cuando el reporte no tiene evaluación vigente, o
    // cuando el reanálisis fallido dejó una corrida sin score. Aprobar y marcar duplicado no.
    const rechazoSinScore = b.accion === 'rechazar' && (ctx.errorAnalisisRecurrente === true || !ctx.scoreVigenteId);
    if (!accionesPermitidas(ctx.estado, ctx.errorAnalisisRecurrente === true).includes(b.accion)) {
      errores.push({
        campo: 'estado',
        mensaje: `El expediente está en «${etiquetaPersonal(ctx.estado)}»: no admite «${ETIQUETA_ACCION[b.accion]}».`,
      });
    }
    if (b.accion !== 'devolver' && !ctx.scoreVigenteId && !rechazoSinScore) {
      errores.push({ campo: 'score', mensaje: 'El expediente no tiene score vigente: solo se puede devolver.' });
    }
    if (b.accion === 'aprobar') {
      if (!b.codigo) errores.push({ campo: 'codigo', mensaje: 'Elige el código de la infracción.' });
      if (b.codigo && b.literalRequerido && !b.literal) errores.push({ campo: 'literal', mensaje: 'Elige el literal del código.' });
      if (!b.confirmaCodigo) errores.push({ campo: 'confirmacion', mensaje: 'Confirma explícitamente el código y el literal.' });
    }
    if ((b.accion === 'rechazar' || b.accion === 'devolver') && !b.categoria) {
      errores.push({ campo: 'categoria', mensaje: 'Elige la categoría del motivo.' });
    } else if (rechazoSinScore && b.categoria && !CATEGORIAS_RECHAZO_SIN_SCORE.includes(b.categoria)) {
      errores.push({
        campo: 'categoria',
        mensaje: 'El reanálisis fallido no prueba que el hecho sea falso: elige «Evidencia insuficiente» u «Otro».',
      });
    }
    if (b.accion === 'marcar_duplicado') {
      if (!b.duplicadoDe) errores.push({ campo: 'duplicado', mensaje: 'Busca y elige el reporte original.' });
      else if (b.duplicadoDe === ctx.reporteId) {
        errores.push({ campo: 'duplicado', mensaje: 'Un reporte no puede ser duplicado de sí mismo.' });
      }
    }
  }
  const largo = b.motivo.trim().length;
  if (largo < MOTIVO_MINIMO) {
    errores.push({
      campo: 'motivo',
      mensaje: largo === 0 ? 'Escribe el motivo (mínimo 10 caracteres).' : `El motivo necesita al menos 10 caracteres (lleva ${largo}).`,
    });
  } else if (largo > MOTIVO_MAXIMO) {
    errores.push({ campo: 'motivo', mensaje: 'El motivo admite como máximo 2000 caracteres.' });
  }
  return errores;
}

/**
 * Fila del INSERT en `decisiones`. Nunca lleva `validador_id` (lo pone `auth.uid()` por defecto y la
 * política lo exige) ni `creado_en` (lo fija el trigger). Lanza si el borrador no es válido.
 */
export function construirInsert(b: BorradorDecision, ctx: ContextoDecision): DecisionInsert {
  const errores = validarDecision(b, ctx);
  const accion = b.accion;
  if (errores.length || !accion) {
    throw new Error(`decision_invalida: ${errores.map((e) => e.campo).join(',')}`);
  }
  const rechazoSinScore = accion === 'rechazar' && (ctx.errorAnalisisRecurrente === true || !ctx.scoreVigenteId);
  const fila: DecisionInsert = {
    reporte_id: ctx.reporteId,
    accion,
    motivo: b.motivo.trim(),
    // El rechazo sin evaluación no cita un score: no existe (o es de una corrida que no decide este cierre).
    score_id: rechazoSinScore ? null : ctx.scoreVigenteId,
  };
  if (b.clasificacionIaId) fila.clasificacion_ia_id = b.clasificacionIaId;
  switch (accion) {
    case 'aprobar':
      fila.codigo_confirmado = b.codigo;
      fila.literal_confirmado = b.literal;
      break;
    case 'rechazar':
    case 'devolver':
      fila.categoria_motivo = b.categoria;
      break;
    case 'marcar_duplicado':
      fila.reporte_duplicado_de = b.duplicadoDe;
      fila.categoria_motivo = 'duplicado';
      break;
  }
  return fila;
}

export interface ErrorHumano {
  readonly codigo: string;
  readonly mensaje: string;
}

/** Error ya traducido para la persona (código corto `DEC-*` + mensaje humano); lo lanzan los adaptadores del puerto. */
export class ErrorDecisionRegistrada extends Error {
  constructor(
    readonly codigo: string,
    mensaje: string,
  ) {
    super(mensaje);
    this.name = 'ErrorDecisionRegistrada';
  }
}

/** Mensaje que ve la persona cuando el entorno sigue en `insert` y la base tiene el INSERT directo revocado (migración 50, DA-22). */
export const MENSAJE_SOLO_API = 'Este entorno registra decisiones solo por la API de custodia. Pide a administración activar el adaptador api.';

/**
 * 42501 por privilegio de tabla («permission denied for table decisiones»): el INSERT directo está revocado a las
 * sesiones (migración 50) y la decisión solo pasa por la API. Distinto del 42501 de una política RLS («violates row-level
 * security policy»), que sigue significando «sin rol de validación».
 */
export function esPermisoDeTablaRevocado(codigo: string, texto: string): boolean {
  return codigo === '42501' && /permission denied/i.test(texto) && !/row-level security/i.test(texto);
}

/** Traduce el error de PostgREST/trigger a un mensaje humano con código corto (nunca el texto crudo). */
export function traducirErrorDecision(error: unknown): ErrorHumano {
  const e = (error ?? {}) as { message?: unknown; code?: unknown; details?: unknown };
  const texto = `${typeof e.message === 'string' ? e.message : ''} ${typeof e.details === 'string' ? e.details : ''}`;
  const codigo = typeof e.code === 'string' ? e.code : '';

  if (/decision_autoevaluacion/.test(texto)) {
    return { codigo: 'DEC-AUTOR', mensaje: 'No puedes decidir sobre un reporte que tú mismo creaste.' };
  }
  if (/decision_estado_invalido|transicion_no_permitida/.test(texto)) {
    return { codigo: 'DEC-ESTADO', mensaje: 'El expediente cambió de estado mientras decidías. Recárgalo y revisa de nuevo.' };
  }
  if (/decision_score_no_vigente/.test(texto)) {
    return { codigo: 'DEC-SCORE', mensaje: 'El score del expediente cambió. Recárgalo antes de decidir.' };
  }
  if (esPermisoDeTablaRevocado(codigo, texto)) {
    return { codigo: 'DEC-SOLO-API', mensaje: MENSAJE_SOLO_API };
  }
  if (/decision_no_autorizada/.test(texto) || codigo === '42501' || /row-level security/i.test(texto)) {
    return { codigo: 'DEC-ROL', mensaje: 'Tu cuenta no tiene rol de validación para registrar decisiones.' };
  }
  if (codigo === '23503' && /literal/.test(texto)) {
    return { codigo: 'DEC-LITERAL', mensaje: 'El literal no corresponde a ese código en el catálogo.' };
  }
  if (codigo === '23503') {
    return { codigo: 'DEC-REF', mensaje: 'Una referencia de la decisión ya no existe (código, score o reporte original).' };
  }
  if (codigo === '23514') {
    return { codigo: 'DEC-DATOS', mensaje: 'La decisión no cumple las reglas de la base (motivo, categoría o código).' };
  }
  if (/failed to fetch|networkerror|network request failed/i.test(texto)) {
    return { codigo: 'DEC-RED', mensaje: 'No pudimos conectar con el servidor. La decisión no se registró; inténtalo de nuevo.' };
  }
  return { codigo: 'DEC-DESC', mensaje: 'No pudimos registrar la decisión. Inténtalo de nuevo; si persiste, informa el código.' };
}
