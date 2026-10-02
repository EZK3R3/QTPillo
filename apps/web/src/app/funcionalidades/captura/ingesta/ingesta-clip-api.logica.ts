import type { ProblemaV1 } from '@contratos/generated/ts/problema.v1';
import type { ReciboClipOriginalV1 } from '@contratos/generated/ts/recibo_clip_original.v1';

import { ErrorApi } from '../../../compartido/clientes/api-custodia.logica';
import { ErrorIngesta, leerRetryAfter } from './puerto-ingesta';
import { clasificarProblema, desdeErrorApi } from './ingesta-api.logica';

/**
 * Lógica pura del adaptador `api` para el clip (CA-vigilancia-envio-clips, T5): rutas, forma del recibo del
 * clip contra el tipo generado (fallo cerrado), nombre estable del video y traducción de `problema.v1` a
 * `ErrorIngesta`. Espeja `ingesta-api.logica.ts` (que sigue siendo el transporte de los fotogramas) sin
 * tocarlo. Sin Angular ni red.
 */

export const RUTA_REPORTES_CLIP = '/v1/reportes';
export const CABECERA_RECIBO_CLIP = 'Qtpillo-Recibo-Clip';
export const CABECERA_RECIBOS_CLIP = 'Qtpillo-Recibos';

export function rutaClip(reporteId: string): string {
  return `${RUTA_REPORTES_CLIP}/${reporteId}/clip`;
}

export function rutaOriginalesClip(reporteId: string): string {
  return `${RUTA_REPORTES_CLIP}/${reporteId}/originales`;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PATRON_SHA256 = /^[0-9a-f]{64}$/;
const PATRON_RUTA_CLIP = new RegExp(`^${UUID}/${UUID}/${UUID}\\.(mp4|webm)$`);
const PATRON_RECIBO = /^v1\.[A-Za-z0-9_-]{20,600}\.[A-Za-z0-9_-]{43}$/;
const MIMES_CLIP: readonly string[] = ['video/mp4', 'video/webm'];
const TAMANO_MAXIMO_CLIP = 33_554_432;

const esObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Forma de `recibo_clip_original.v1`: ruta `<uid>/<reporte_id>/<clip_uuid>.<mp4|webm>`, sha256 hex, tamaño
 * 1..33.554.432, MIME de video, recibo `v1.…` y vencimiento legible. Fallo cerrado (DA-26).
 */
export function esReciboClipOriginalV1(valor: unknown): valor is ReciboClipOriginalV1 {
  if (!esObjeto(valor)) return false;
  const { ruta_storage, sha256_servidor, tamano_bytes, mime, recibo, expira_en } = valor;
  return (
    typeof ruta_storage === 'string' &&
    PATRON_RUTA_CLIP.test(ruta_storage) &&
    typeof sha256_servidor === 'string' &&
    PATRON_SHA256.test(sha256_servidor) &&
    typeof tamano_bytes === 'number' &&
    Number.isInteger(tamano_bytes) &&
    tamano_bytes >= 1 &&
    tamano_bytes <= TAMANO_MAXIMO_CLIP &&
    typeof mime === 'string' &&
    MIMES_CLIP.includes(mime) &&
    typeof recibo === 'string' &&
    PATRON_RECIBO.test(recibo) &&
    typeof expira_en === 'string' &&
    Number.isFinite(Date.parse(expira_en))
  );
}

/** Extensión del clip a partir del MIME normalizado. */
export function extensionClip(mime: string): 'mp4' | 'webm' {
  return (mime.split(';')[0] ?? '').trim().toLowerCase() === 'video/mp4' ? 'mp4' : 'webm';
}

/** Nombre estable del clip: `<uuid>.<mp4|webm>` (el que la API devuelve en la ruta del recibo). */
export function nombreClip(mime: string, actual = ''): string {
  const ext = actual.split('.').pop();
  return `${crypto.randomUUID()}.${ext === 'mp4' || ext === 'webm' ? ext : extensionClip(mime)}`;
}

/** Ruta que la API debe devolver: `<uid>/<reporte_id>/<nombre>`. */
export function rutaClipEsperada(uid: string, reporteId: string, nombre: string): string {
  return `${uid}/${reporteId}/${nombre}`;
}

/**
 * Traduce la respuesta de `POST /v1/reportes/{id}/clip`. Definitivos: 403 `ruta_ajena`, 409, 400/413/415/422
 * (`recibo_clip_invalido` con código propio). Reintentables: 502 `storage_no_disponible`/`auditoria_no_disponible`.
 * 429 `limite_ingesta` → `limite`. Lo demás sigue `clasificarProblema`.
 */
export function clasificarProblemaClip(
  status: number,
  problema: Partial<ProblemaV1> | null,
  retryAfter: string | null = null,
  ahora: number = Date.now(),
): ErrorIngesta {
  const code = problema?.code ?? '';
  if (status === 403 && code === 'ruta_ajena') return new ErrorIngesta('validacion', 'RUTA-AJENA', problema);
  if (status === 409 && code === 'clip_ya_subido') return new ErrorIngesta('validacion', 'CLIP', problema);
  if (status === 400 || status === 413 || status === 415 || status === 422) return new ErrorIngesta('validacion', String(status), problema);
  if (status === 502 && code === 'storage_no_disponible') return new ErrorIngesta('servidor', 'STORAGE', problema);
  if (status === 502 && code === 'auditoria_no_disponible') return new ErrorIngesta('servidor', 'AUDITORIA', problema);
  return clasificarProblema(status, problema, retryAfter, ahora);
}

/** `ErrorApi` del cliente → `ErrorIngesta` para el clip (mismo mapeo sintético que la ingesta de fotos). */
export function desdeErrorApiClip(error: unknown, ahora: number = Date.now()): ErrorIngesta {
  if (error instanceof ErrorIngesta) return error;
  if (!(error instanceof ErrorApi)) return desdeErrorApi(error, ahora, true);
  switch (error.code) {
    case 'red':
      return new ErrorIngesta('red', '', error);
    case 'sesion_ausente':
      return new ErrorIngesta('sesion', 'TOKEN', error);
    case 'api_no_configurada':
      return new ErrorIngesta('servidor', 'SIN-API', error);
    case 'respuesta_invalida':
      return new ErrorIngesta('servidor', 'FORMA', error);
    default:
      break;
  }
  const retryAfter = error.retryAfter === undefined ? null : String(error.retryAfter);
  return clasificarProblemaClip(error.status, { code: error.code }, retryAfter, ahora);
}

/** true para el `ErrorApi` 409 `clip_ya_subido` (la API ya tiene esos bytes con ese nombre). */
export function esClipYaSubido(error: unknown): error is ErrorApi {
  return error instanceof ErrorApi && error.status === 409 && error.code === 'clip_ya_subido';
}

/** true para el rechazo de recibos de la creación con cuerpo clip (`recibo_clip_invalido`). */
export function esReciboClipInvalido(error: unknown): boolean {
  return error instanceof ErrorIngesta && (error.codigo === 'ING-VAL-RECIBO' || error.codigo === 'ING-VAL-RECIBO-CLIP');
}

/** Recibos de fotogramas en su orden, con su nombre actual; `null` si falta alguno. */
export function recibosOrdenadosClip(recibos: readonly { readonly orden: number; readonly nombre: string; readonly recibo: string }[], nombres: readonly string[]): string[] | null {
  const lista: string[] = [];
  for (let i = 0; i < nombres.length; i++) {
    const recibo = recibos.find((r) => r.orden === i + 1 && r.nombre === nombres[i]);
    if (!recibo) return null;
    lista.push(recibo.recibo);
  }
  return lista;
}

export { leerRetryAfter };
