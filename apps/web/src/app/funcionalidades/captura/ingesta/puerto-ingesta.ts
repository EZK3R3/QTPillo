import { InjectionToken } from '@angular/core';
import type { Database } from '@contratos/generated/database.types';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';

export type EstadoReporte = Database['public']['Enums']['estado_reporte'];

/** Lo que devuelve la ingesta: la base fija estado y `recibido_en`. */
export interface ResultadoIngesta {
  readonly reporte_id: string;
  readonly estado: EstadoReporte | null;
  /** Hora del servidor; `null` cuando el reporte ya existía y se confirmó por `v_mis_reportes`. */
  readonly recibido_en: string | null;
  /** true si un reintento encontró el reporte ya recibido (idempotencia). */
  readonly ya_recibido: boolean;
}

/** Frontera PWA → ingesta. Dos adaptadores: PostgREST (`rpc`) y services/api (`api`). */
export interface PuertoIngesta {
  ingerir(payload: IngestaReporteV1): Promise<ResultadoIngesta>;
}

export const PUERTO_INGESTA = new InjectionToken<PuertoIngesta>('PuertoIngesta');

export type TipoErrorIngesta = 'red' | 'sesion' | 'consentimiento' | 'validacion' | 'servidor';

const MENSAJES: Readonly<Record<TipoErrorIngesta, string>> = {
  red: 'Guardado en tu dispositivo. Se enviará cuando haya conexión.',
  sesion: 'Tu sesión se cerró. La recuperamos y lo intentamos de nuevo.',
  consentimiento: 'El aviso de tratamiento de datos cambió. Léelo y acéptalo para enviar el reporte.',
  validacion: 'No pudimos aceptar este reporte tal como está. Toma las fotos de nuevo.',
  servidor: 'No pudimos guardar tu reporte. Lo intentamos de nuevo en un momento.',
};

const PREFIJO_CODIGO: Readonly<Record<TipoErrorIngesta, string>> = {
  red: 'RED',
  sesion: 'SES',
  consentimiento: 'CON',
  validacion: 'VAL',
  servidor: 'SRV',
};

/** Error tipado de la ingesta: mensaje humano + código corto para soporte. Nunca el texto técnico crudo. */
export class ErrorIngesta extends Error {
  readonly codigo: string;
  readonly mensajeHumano: string;

  constructor(
    readonly tipo: TipoErrorIngesta,
    detalle = '',
    /** Diagnóstico técnico (SQLSTATE, estado HTTP). Solo para el código corto; nunca se muestra. */
    readonly causa?: unknown,
  ) {
    super(`${tipo}${detalle ? `: ${detalle}` : ''}`);
    this.name = 'ErrorIngesta';
    this.codigo = `ING-${PREFIJO_CODIGO[tipo]}${detalle ? `-${detalle}` : ''}`;
    this.mensajeHumano = MENSAJES[tipo];
  }

  /** red, sesión y servidor se reintentan solos; consentimiento y validación esperan a la persona. */
  get reintentable(): boolean {
    return this.tipo === 'red' || this.tipo === 'sesion' || this.tipo === 'servidor';
  }
}

const RED = /failed to fetch|networkerror|network request failed|load failed|fetch failed|err_internet_disconnected|typeerror/i;

function sinConexion(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** Forma común de PostgrestError / errores con `code` y `message`. */
export interface ErrorConCodigo {
  readonly code?: string | null;
  readonly message?: string | null;
  readonly status?: number;
}

/** Duplicado de clave (reintento de un `reporte_id` ya ingerido). */
export function esClaveDuplicada(error: ErrorConCodigo | null | undefined): boolean {
  return error?.code === '23505';
}

/** Clasifica un error de PostgREST/crear_reporte o de la API en uno de los cinco tipos. */
export function clasificarErrorIngesta(error: unknown): ErrorIngesta {
  if (error instanceof ErrorIngesta) return error;
  const e = (error ?? {}) as ErrorConCodigo;
  const mensaje = String(e.message ?? (error instanceof Error ? error.message : ''));
  const codigo = String(e.code ?? '');

  if (sinConexion() || (!codigo && RED.test(mensaje))) return new ErrorIngesta('red', '', error);
  if (/^(consentimiento_invalido|aviso_legal_no_vigente)/.test(mensaje)) {
    return new ErrorIngesta('consentimiento', mensaje.startsWith('aviso') ? 'AVISO' : 'HASH', error);
  }
  if (/^(sesion_requerida|autor_desconocido)/.test(mensaje) || codigo === 'PGRST301' || codigo === '42501' || e.status === 401 || e.status === 403) {
    return new ErrorIngesta('sesion', codigo || String(e.status ?? ''), error);
  }
  if (/^(evidencias_invalidas|ruta_storage_invalida)/.test(mensaje) || /^(22|23)/.test(codigo) || e.status === 400 || e.status === 422) {
    return new ErrorIngesta('validacion', codigo || String(e.status ?? ''), error);
  }
  return new ErrorIngesta('servidor', codigo || String(e.status ?? ''), error);
}
