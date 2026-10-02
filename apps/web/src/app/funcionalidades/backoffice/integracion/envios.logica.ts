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

/** Resultado de una acción manual sobre un aviso (individual o dentro de un lote). */
export interface ResultadoEnvio {
  readonly avisoId: string;
  readonly ok: boolean;
  readonly httpStatus: number | null;
  readonly causaVisible: string | null;
  readonly motivo: string | null;
}

export interface ResultadoLote {
  readonly loteId: string;
  readonly resultados: ResultadoEnvio[];
}

/** Un tramo del historial de un aviso: `auto` (worker) o `manual` (actor/hora/resultado). */
export interface HistorialItem {
  readonly origen: string;
  readonly intentoN: number | null;
  readonly iniciadoEn: string | null;
  readonly ok: boolean;
  readonly httpStatus: number | null;
  readonly causaVisible: string | null;
  readonly actorSub: string | null;
  readonly actorRol: string | null;
  readonly accion: string | null;
}

export interface Desglose {
  readonly etiqueta: string;
  readonly count: number;
}

export interface EstadisticasEnvios {
  readonly pendientes: number;
  readonly enviados: number;
  readonly fallidos: number;
  readonly porDestino: Desglose[];
  readonly porCausa: Desglose[];
}

/** Texto de ayuda que deja claro que `no_enviado` es recuperable por acción humana explícita. */
export const AYUDA_NO_ENVIADO =
  'Un aviso «No enviado» falló sus tres intentos automáticos; podés reintentarlo manualmente cuando quieras.';

/** Días del período inicial de presentación (técnico y siempre cambiable; no es un período de negocio). */
export const DIAS_PERIODO_INICIAL = 30;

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

// --- vía manual (CA-avisos-envio-manual) ---------------------------------------------------------------------------

/** Un aviso `pendiente` puede enviarse por la vía manual individual. */
export function puedeEnviar(fila: FilaEnvio): boolean {
  return fila.resultado === 'pendiente';
}

/** Un aviso fallido es reintentable; un `pendiente` sólo si ya tuvo un intento previo. Un `enviado` nunca. */
export function puedeReintentar(fila: FilaEnvio): boolean {
  if (fila.resultado === 'no_enviado') return true;
  return fila.resultado === 'pendiente' && fila.intentos > 0;
}

/** Causa visible derivada del último error, sin eco de secretos (misma normalización que el backend). */
export function causaVisibleDesde(error: string | null | undefined): string {
  const texto = (error ?? '').trim().toLowerCase();
  if (!texto) return 'desconocido';
  if (texto.includes('firma')) return 'firma_no_disponible';
  if (texto.includes('timeout')) return 'timeout';
  if (texto.includes('destino_no_disponible')) return 'destino_no_disponible';
  if (/http[_ -]?5\d\d/.test(texto)) return 'http_5xx';
  if (/http[_ -]?4\d\d/.test(texto) || texto === 'contrato_invalido' || texto === 'cabeceras_incompletas') return 'http_4xx';
  if (texto.includes('red') || texto.includes('network') || texto.includes('connection')) return 'red';
  return 'desconocido';
}

const ETIQUETAS_CAUSA: Record<string, string> = {
  destino_no_disponible: 'Destino no disponible',
  timeout: 'Tiempo de espera agotado',
  firma_no_disponible: 'Firma no disponible',
  http_5xx: 'Error del destino (5xx)',
  http_4xx: 'Rechazo del destino (4xx)',
  red: 'Error de red',
  desconocido: 'Causa desconocida',
};

/** Etiqueta en español de la causa visible del fallo. */
export function etiquetaCausa(causa: string | null): string {
  if (!causa) return '—';
  return ETIQUETAS_CAUSA[causa] ?? causa;
}

function listaDesglose(valor: unknown, clave: 'destino' | 'causa'): Desglose[] {
  if (!Array.isArray(valor)) return [];
  return valor
    .map((item): Desglose | null => {
      if (typeof item !== 'object' || item === null) return null;
      const d = item as Record<string, unknown>;
      const etiqueta = typeof d[clave] === 'string' ? (d[clave] as string).slice(0, 64) : '';
      if (!etiqueta) return null;
      return { etiqueta, count: entero(d['count']) };
    })
    .filter((d): d is Desglose => d !== null);
}

/** Lee un resultado de envío individual o de lote; `null` si no tiene `aviso_id`. */
export function leerResultadoEnvio(dato: unknown): ResultadoEnvio | null {
  if (typeof dato !== 'object' || dato === null || Array.isArray(dato)) return null;
  const d = dato as Record<string, unknown>;
  const avisoId = cadena(d['aviso_id']);
  if (!avisoId) return null;
  return {
    avisoId,
    ok: d['ok'] === true,
    httpStatus: typeof d['http_status'] === 'number' ? Math.trunc(d['http_status']) : null,
    causaVisible: cadenaONulo(d['causa_visible'], 40),
    motivo: cadenaONulo(d['motivo'], 40),
  };
}

/** Lee `{lote_id, resultados}` del envío masivo. */
export function leerResultadoLote(dato: unknown): ResultadoLote {
  const d = (typeof dato === 'object' && dato !== null && !Array.isArray(dato) ? dato : {}) as Record<string, unknown>;
  const items = Array.isArray(d['resultados']) ? d['resultados'] : [];
  return {
    loteId: cadena(d['lote_id'], 64),
    resultados: items.map(leerResultadoEnvio).filter((r): r is ResultadoEnvio => r !== null),
  };
}

/** Lee `{aviso_id, items}` del historial; distingue `auto`/`manual` y conserva actor/hora/resultado. */
export function leerHistorial(dato: unknown): HistorialItem[] {
  const d = (typeof dato === 'object' && dato !== null && !Array.isArray(dato) ? dato : {}) as Record<string, unknown>;
  const items = Array.isArray(d['items']) ? d['items'] : [];
  return items
    .map((item): HistorialItem | null => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
      const i = item as Record<string, unknown>;
      const origen = cadena(i['origen'], 16);
      if (!origen) return null;
      return {
        origen,
        intentoN: typeof i['intento_n'] === 'number' ? Math.trunc(i['intento_n']) : null,
        iniciadoEn: cadenaONulo(i['iniciado_en'], 40),
        ok: i['ok'] === true,
        httpStatus: typeof i['http_status'] === 'number' ? Math.trunc(i['http_status']) : null,
        causaVisible: cadenaONulo(i['causa_visible'], 40),
        actorSub: cadenaONulo(i['actor_sub'], 64),
        actorRol: cadenaONulo(i['actor_rol'], 32),
        accion: cadenaONulo(i['accion'], 32),
      };
    })
    .filter((i): i is HistorialItem => i !== null);
}

/** Lee las estadísticas del período; desgloses por destino y causa con etiquetas ya normalizadas. */
export function leerEstadisticas(dato: unknown): EstadisticasEnvios {
  const d = (typeof dato === 'object' && dato !== null && !Array.isArray(dato) ? dato : {}) as Record<string, unknown>;
  return {
    pendientes: entero(d['pendientes']),
    enviados: entero(d['enviados']),
    fallidos: entero(d['fallidos']),
    porDestino: listaDesglose(d['por_destino'], 'destino'),
    porCausa: listaDesglose(d['por_causa'], 'causa'),
  };
}

/** Período inicial de presentación (últimos `dias`); es un valor técnico y siempre cambiable. */
export function rangoUltimosDias(dias = DIAS_PERIODO_INICIAL, ahora = new Date()): { desde: string; hasta: string } {
  return {
    desde: new Date(ahora.getTime() - dias * 24 * 60 * 60 * 1000).toISOString(),
    hasta: ahora.toISOString(),
  };
}
