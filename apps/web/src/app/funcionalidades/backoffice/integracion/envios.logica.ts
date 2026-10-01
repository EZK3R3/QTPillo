/**
 * Lógica pura de la pestaña **Envíos** (CA-webhook-saliente-ssdd): lectores tolerantes de la respuesta del espejo REST
 * de avisos salientes, etiquetas en español y paginado de presentación de exactamente ocho filas.
 *
 * Todo lo que llega del servidor es DATO: cada campo se lee con su tipo y se descarta lo que no encaje. La pestaña no
 * expone claves privadas; `kid`/`huella` son identificadores de la clave pública y el hash del cuerpo.
 */

/** Filas por página de la vista Envíos (presentación; el backend pagina genérico con `limite`/`cursor`). */
export const TAMANO_PAGINA_ENVIOS = 8;

export const RESULTADOS_AVISOS = ['enviado', 'no_enviado', 'pendiente'] as const;
export type ResultadoAviso = (typeof RESULTADOS_AVISOS)[number];

export const DESTINOS_AVISOS = ['mock', 'real'] as const;
export type DestinoAviso = (typeof DESTINOS_AVISOS)[number];

export interface FilaEnvio {
  readonly avisoId: string;
  readonly numeroExpediente: string;
  readonly estadoNotificado: string;
  readonly accion: string;
  readonly destino: string;
  readonly resultado: string;
  readonly intentos: number;
  readonly hashCuerpo: string;
  readonly kid: string | null;
  readonly huella: string | null;
  readonly proximoIntentoEn: string | null;
  readonly actualizadoEn: string | null;
  readonly ultimoError: string | null;
}

export interface ConteosEnvios {
  readonly enviados: number;
  readonly noEnviados: number;
  readonly pendientes: number;
}

export interface PaginaEnvios {
  readonly filas: FilaEnvio[];
  readonly siguienteCursor: string | null;
}

const TEXTO_MAX = 64;

function cadena(valor: unknown, max = TEXTO_MAX): string {
  return typeof valor === 'string' ? valor.slice(0, max) : '';
}

function cadenaONulo(valor: unknown, max = 200): string | null {
  return typeof valor === 'string' && valor ? valor.slice(0, max) : null;
}

function entero(valor: unknown): number {
  return typeof valor === 'number' && Number.isFinite(valor) ? Math.max(0, Math.trunc(valor)) : 0;
}

/** Lee un aviso de la respuesta; `null` si no tiene la forma mínima (aviso_id + número de expediente). */
export function leerFilaEnvio(dato: unknown): FilaEnvio | null {
  if (typeof dato !== 'object' || dato === null || Array.isArray(dato)) return null;
  const d = dato as Record<string, unknown>;
  const avisoId = cadena(d['aviso_id']);
  const numeroExpediente = cadena(d['numero_expediente']);
  if (!avisoId || !numeroExpediente) return null;
  return {
    avisoId,
    numeroExpediente,
    estadoNotificado: cadena(d['estado_notificado']),
    accion: cadena(d['accion']),
    destino: cadena(d['destino']),
    resultado: cadena(d['resultado']),
    intentos: entero(d['intentos']),
    hashCuerpo: cadena(d['hash_cuerpo'], 64),
    kid: cadenaONulo(d['kid']),
    huella: cadenaONulo(d['huella'], 64),
    proximoIntentoEn: cadenaONulo(d['proximo_intento_en'], 40),
    actualizadoEn: cadenaONulo(d['actualizado_en'], 40),
    ultimoError: cadenaONulo(d['ultimo_error']),
  };
}

/** Conteos `{enviados, no_enviados, pendientes}`; cualquier valor raro cae a cero. */
export function leerConteos(dato: unknown): ConteosEnvios {
  const d = (typeof dato === 'object' && dato !== null && !Array.isArray(dato) ? dato : {}) as Record<string, unknown>;
  return { enviados: entero(d['enviados']), noEnviados: entero(d['no_enviados']), pendientes: entero(d['pendientes']) };
}

/** Página del listado: filas válidas + cursor opaco para la siguiente. */
export function leerPagina(dato: unknown): PaginaEnvios {
  const d = (typeof dato === 'object' && dato !== null && !Array.isArray(dato) ? dato : {}) as Record<string, unknown>;
  const items = Array.isArray(d['items']) ? d['items'] : [];
  const filas = items.map(leerFilaEnvio).filter((f): f is FilaEnvio => f !== null);
  return { filas, siguienteCursor: cadenaONulo(d['siguiente_cursor'], 160) };
}

/** Etiqueta en español del resultado de entrega. */
export function etiquetaResultado(resultado: string): string {
  return { enviado: 'Enviado', no_enviado: 'No enviado', pendiente: 'Pendiente' }[resultado] ?? resultado;
}

/**
 * Nombre visible del destino. El mock se muestra por su nombre («Simulado») y **sin** etiqueta de «prueba»
 * (decisión acordada del CA); el destino real se nombra por su acuerdo externo.
 */
export function etiquetaDestino(destino: string): string {
  return { mock: 'Simulado', real: 'SSDD/Dei' }[destino] ?? destino;
}

/** Etiqueta en español del estado notificado. */
export function etiquetaEstadoNotificado(estado: string): string {
  return { aprobado: 'Aprobado', rechazado: 'Rechazado', duplicado: 'Duplicado' }[estado] ?? estado;
}

/** Acorta un hash o huella para la tabla; el detalle muestra el valor completo. */
export function corto(valor: string | null, largo = 10): string {
  if (!valor) return '—';
  return valor.length <= largo ? valor : `${valor.slice(0, largo)}…`;
}

/** Parámetros de consulta del listado, en el orden y con los nombres que espera el backend. */
export function parametrosListado(opciones: {
  readonly resultado?: string | null;
  readonly destino?: string | null;
  readonly cursor?: string | null;
}): URLSearchParams {
  const parametros = new URLSearchParams();
  parametros.set('limite', String(TAMANO_PAGINA_ENVIOS));
  if (opciones.resultado) parametros.set('resultado', opciones.resultado);
  if (opciones.destino) parametros.set('destino', opciones.destino);
  if (opciones.cursor) parametros.set('cursor', opciones.cursor);
  return parametros;
}