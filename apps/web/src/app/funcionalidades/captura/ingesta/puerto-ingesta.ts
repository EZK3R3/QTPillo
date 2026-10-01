import { InjectionToken } from '@angular/core';
import type { Database } from '@contratos/generated/database.types';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';

import type { EntradaCola } from '../servicios/almacen-cola';

export type EstadoReporte = Database['public']['Enums']['estado_reporte'];

/** Lo que devuelve la ingesta: la base fija estado y `recibido_en`. */
export interface ResultadoIngesta {
  readonly reporte_id: string;
  readonly estado: EstadoReporte | null;
  /** Hora del servidor; `null` cuando el reporte ya existía y se confirmó por `v_mis_reportes`. */
  readonly recibido_en: string | null;
  /** true si un reintento encontró el reporte ya recibido (idempotencia). */
  readonly ya_recibido: boolean;
  /**
   * `QTP-AAAA-NNNNNN` que la base asignó al crear el reporte (guia-estados.md §5). Ausente solo si la respuesta no lo
   * trajo (una API anterior al lote 96 o una fila vieja; nunca `null`): el recibo lo dice sin inventarlo.
   */
  readonly numero_expediente?: string;
}

/** Guarda en el dispositivo la entrada tal como va quedando; la cola se la entrega al adaptador que transporta originales. */
export type PersistirEntrada = (entrada: EntradaCola) => Promise<void>;

/** Frontera PWA → ingesta. Dos adaptadores: PostgREST (`rpc`) y services/api (`api`). */
export interface PuertoIngesta {
  /** Entrega el reporte cuando los originales ya están en Storage (`rpc`: la cola los subió con `SubidaEvidenciasService`). */
  ingerir(payload: IngestaReporteV1): Promise<ResultadoIngesta>;
  /**
   * Solo cuando el adaptador también transporta los originales (`api`, DA-20/DA-21): sube cada foto sin recibo
   * vigente con su nombre estable, guarda cada avance con `persistir` (nombre, recibo, `subido`) ANTES del siguiente
   * paso de red y después ingiere con los recibos. Si no existe, la cola sube directo a Storage y llama a `ingerir`.
   */
  enviar?(entrada: EntradaCola, persistir: PersistirEntrada): Promise<ResultadoIngesta>;
}

export const PUERTO_INGESTA = new InjectionToken<PuertoIngesta>('PuertoIngesta');

/**
 * `limite`: la base (P0001 `limite_ingesta:`) o la API (429 `limite_ingesta`) rechazaron el reporte por
 * volumen en la ventana (DA-08). No es un fallo del dispositivo: la entrada espera en la cola hasta
 * `esperaTrasLimite` y ningún disparador la adelanta.
 */
export type TipoErrorIngesta = 'red' | 'sesion' | 'consentimiento' | 'validacion' | 'servidor' | 'limite';

const MENSAJES: Readonly<Record<TipoErrorIngesta, string>> = {
  red: 'Guardado en tu dispositivo. Se enviará cuando haya conexión.',
  sesion: 'Tu sesión se cerró. La recuperamos y lo intentamos de nuevo.',
  consentimiento: 'El aviso de tratamiento de datos cambió. Léelo y acéptalo para enviar el reporte.',
  validacion: 'No pudimos aceptar este reporte tal como está. Toma las fotos de nuevo.',
  servidor: 'No pudimos guardar tu reporte. Lo intentamos de nuevo en un momento.',
  limite: 'Enviaste muchos reportes en poco tiempo. Tu reporte está guardado en este teléfono y lo enviaremos automáticamente más tarde.',
};

/**
 * Rechazos de validación con un texto propio (422 de la API o P0001/23514 de la RPC): la persona sabe qué hacer sin
 * ver el detalle técnico. `METADATOS` = `metadatos_incoherentes` (la vía de la captura no corresponde al origen);
 * `CONTRATO` = `contrato_invalido` o el CHECK del esquema de metadatos (la app envió un formato que ya no se acepta).
 */
const MENSAJES_DETALLE: Readonly<Record<string, string>> = {
  METADATOS: 'Los datos de la cámara no coinciden con la forma en que se tomó la foto. Toma las fotos de nuevo con la cámara de la app.',
  CONTRATO: 'Tu app envió el reporte en un formato que ya no aceptamos. Recarga la página para actualizarla y toma las fotos de nuevo.',
  EVIDENCIA: 'Una de las fotos no llegó completa al servidor y no pudimos volver a enviarla. Descarta esta captura y toma las fotos de nuevo.',
};

/** Código de `evidencia_no_subida`: la base no encuentra en Storage una foto citada por el reporte. */
export const CODIGO_EVIDENCIA_NO_SUBIDA = 'ING-VAL-EVIDENCIA';

/**
 * true si la ingesta se rechazó porque una evidencia citada no está en Storage (`evidencia_no_subida`: P0001 de
 * `crear_reporte` o 409 de `POST /v1/reportes`). La cola vuelve a subir las fotos una vez antes de darlo por error.
 */
export function esEvidenciaNoSubida(error: unknown): boolean {
  return error instanceof ErrorIngesta && error.codigo === CODIGO_EVIDENCIA_NO_SUBIDA;
}

const PREFIJO_CODIGO: Readonly<Record<TipoErrorIngesta, string>> = {
  red: 'RED',
  sesion: 'SES',
  consentimiento: 'CON',
  validacion: 'VAL',
  servidor: 'SRV',
  limite: 'LIM',
};

/** Texto que ve la persona por cada tipo (recibo y `qx-cola-pendientes`). Sin eje, máximo ni ventana. */
export function mensajeErrorIngesta(tipo: TipoErrorIngesta): string {
  return MENSAJES[tipo];
}

/**
 * Cuánto esperar tras un `limite`. Solo uno de los campos viene informado: `espera_ms` (Retry-After en
 * segundos), `hasta` (Retry-After como fecha HTTP, epoch ms) o `ventana_minutos` (details del P0001).
 */
export interface DetalleLimite {
  readonly espera_ms?: number;
  readonly hasta?: number;
  readonly ventana_minutos?: number;
}

/** Sin dato legible se espera una hora; nunca menos de 5 min ni más de 24 h. */
export const ESPERA_LIMITE_RESPALDO_MS = 60 * 60_000;
export const ESPERA_LIMITE_MIN_MS = 5 * 60_000;
export const ESPERA_LIMITE_MAX_MS = 24 * 60 * 60_000;

/** Error tipado de la ingesta: mensaje humano + código corto para soporte. Nunca el texto técnico crudo. */
export class ErrorIngesta extends Error {
  readonly codigo: string;
  readonly mensajeHumano: string;

  constructor(
    readonly tipo: TipoErrorIngesta,
    detalle = '',
    /** Diagnóstico técnico (SQLSTATE, estado HTTP). Solo para el código corto; nunca se muestra. */
    readonly causa?: unknown,
    /** Solo con `tipo = 'limite'`: de dónde sale la espera. */
    readonly limite: DetalleLimite = {},
  ) {
    super(`${tipo}${detalle ? `: ${detalle}` : ''}`);
    this.name = 'ErrorIngesta';
    this.codigo = `ING-${PREFIJO_CODIGO[tipo]}${detalle ? `-${detalle}` : ''}`;
    this.mensajeHumano = (tipo === 'validacion' && MENSAJES_DETALLE[detalle]) || MENSAJES[tipo];
  }

  /**
   * red, sesión y servidor se reintentan solos con backoff; consentimiento y validación esperan a la
   * persona; `limite` no es reintentable por backoff: la cola lo reprograma con `esperaTrasLimite`.
   */
  get reintentable(): boolean {
    return this.tipo === 'red' || this.tipo === 'sesion' || this.tipo === 'servidor';
  }
}

const acotar = (ms: number) => Math.min(ESPERA_LIMITE_MAX_MS, Math.max(ESPERA_LIMITE_MIN_MS, ms));

/**
 * Espera en ms desde `ahora` tras un `limite`: `Retry-After` (adaptador `api`) o `ventana_minutos`
 * (adaptador `rpc`); respaldo 60 min; acotada a 5 min..24 h. Para otros tipos devuelve el respaldo.
 */
export function esperaTrasLimite(error: Pick<ErrorIngesta, 'limite'>, ahora: number): number {
  const { espera_ms, hasta, ventana_minutos } = error.limite;
  if (Number.isFinite(espera_ms)) return acotar(espera_ms as number);
  if (Number.isFinite(hasta)) return acotar((hasta as number) - ahora);
  if (Number.isFinite(ventana_minutos)) return acotar((ventana_minutos as number) * 60_000);
  return ESPERA_LIMITE_RESPALDO_MS;
}

/**
 * Cabecera `Retry-After` (RFC 9110 §10.2.3): segundos no negativos o fecha HTTP. Ilegible o ausente →
 * `{}` (respaldo de `esperaTrasLimite`). Los segundos se acotan a 24 h; la fecha se guarda como epoch.
 */
export function leerRetryAfter(valor: string | null | undefined, ahora: number): DetalleLimite {
  const texto = (valor ?? '').trim();
  if (!texto) return {};
  if (/^\d+$/.test(texto)) return { espera_ms: Math.min(ESPERA_LIMITE_MAX_MS, Number(texto) * 1000) };
  const fecha = Date.parse(texto);
  if (!Number.isFinite(fecha)) return {};
  return { hasta: Math.min(ahora + ESPERA_LIMITE_MAX_MS, fecha) };
}

/** `ventana_minutos` del `details` JSON que envía `reportes_limite_ingesta()`; ausente si no se lee. */
export function leerVentanaMinutos(details: unknown): DetalleLimite {
  let objeto: unknown = details;
  if (typeof details === 'string') {
    try {
      objeto = JSON.parse(details);
    } catch {
      return {};
    }
  }
  const ventana = (objeto as { ventana_minutos?: unknown } | null)?.ventana_minutos;
  const n = typeof ventana === 'string' ? Number(ventana) : ventana;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? { ventana_minutos: n } : {};
}

/** Fallas de transporte, incluida la petición que venció su límite (`TimeoutError`/`AbortError` de `fetchConLimite`). */
const RED = /failed to fetch|networkerror|network request failed|load failed|fetch failed|err_internet_disconnected|typeerror|timeouterror|aborterror|timed out|aborted/i;

function sinConexion(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/** Forma común de PostgrestError / errores con `code`, `message` y `details`. */
export interface ErrorConCodigo {
  readonly code?: string | null;
  readonly message?: string | null;
  readonly details?: string | null;
  readonly status?: number;
}

/** Duplicado de clave (reintento de un `reporte_id` ya ingerido). */
export function esClaveDuplicada(error: ErrorConCodigo | null | undefined): boolean {
  return error?.code === '23505';
}

/** Clasifica un error de PostgREST/crear_reporte o de la API en uno de los seis tipos. */
export function clasificarErrorIngesta(error: unknown): ErrorIngesta {
  if (error instanceof ErrorIngesta) return error;
  const e = (error ?? {}) as ErrorConCodigo;
  const mensaje = String(e.message ?? (error instanceof Error ? error.message : ''));
  const codigo = String(e.code ?? '');

  if (sinConexion() || (!codigo && RED.test(mensaje))) return new ErrorIngesta('red', '', error);
  if (/^limite_ingesta\b/.test(mensaje)) return new ErrorIngesta('limite', codigo || 'RPC', error, leerVentanaMinutos(e.details));
  if (/^(consentimiento_invalido|aviso_legal_no_vigente)/.test(mensaje)) {
    return new ErrorIngesta('consentimiento', mensaje.startsWith('aviso') ? 'AVISO' : 'HASH', error);
  }
  if (/^metadatos_incoherentes\b/.test(mensaje)) return new ErrorIngesta('validacion', 'METADATOS', error);
  if (/^evidencia_no_subida\b/.test(mensaje)) return new ErrorIngesta('validacion', 'EVIDENCIA', error);
  if (codigo === '23514' && /metadatos_captura/.test(`${mensaje} ${e.details ?? ''}`)) return new ErrorIngesta('validacion', 'CONTRATO', error);
  if (/^(sesion_requerida|autor_desconocido)/.test(mensaje) || codigo === 'PGRST301' || codigo === '42501' || e.status === 401 || e.status === 403) {
    return new ErrorIngesta('sesion', codigo || String(e.status ?? ''), error);
  }
  if (/^(evidencias_invalidas|ruta_storage_invalida)/.test(mensaje) || /^(22|23)/.test(codigo) || e.status === 400 || e.status === 422) {
    return new ErrorIngesta('validacion', codigo || String(e.status ?? ''), error);
  }
  return new ErrorIngesta('servidor', codigo || String(e.status ?? ''), error);
}
