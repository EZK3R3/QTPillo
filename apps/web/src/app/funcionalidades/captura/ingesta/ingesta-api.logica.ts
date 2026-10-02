import type { ProblemaV1 } from '@contratos/generated/ts/problema.v1';
import type { ReciboOriginalV1 } from '@contratos/generated/ts/recibo_original.v1';
import type { ReporteCreadoV1 } from '@contratos/generated/ts/reporte_creado.v1';

import { ErrorApi } from '../../../compartido/clientes/api-custodia.logica';
import { esNumeroExpediente } from '../../../compartido/ui/numero-expediente';
import { nombresObjeto, type EntradaCola, type ReciboEnCola } from '../servicios/almacen-cola';
import { ErrorIngesta, clasificarErrorIngesta, leerRetryAfter } from './puerto-ingesta';

/**
 * Lógica pura del adaptador `api` de ingesta (DA-20, DA-21): rutas, forma de las respuestas contra los tipos
 * generados (`recibo_original.v1`, `reporte_creado.v1`; fallo cerrado, DA-26), nombre estable por foto, vigencia
 * de los recibos, transformaciones de la entrada de la cola (recibo guardado, nombre nuevo, recibos borrados) y
 * traducción de `problema.v1` / `ErrorApi` a `ErrorIngesta`. Sin Angular ni red: lo que toca la red vive en
 * `ingesta-api.adapter.ts`.
 */

export const RUTA_REPORTES = '/v1/reportes';
export const CABECERA_RECIBOS = 'Qtpillo-Recibos';
/** Un recibo se da por vigente solo si le quedan más de 5 min: no vence entre la comprobación y la ingesta. */
export const MARGEN_RECIBO_MS = 5 * 60_000;

export function rutaOriginales(reporteId: string): string {
  return `${RUTA_REPORTES}/${reporteId}/originales`;
}

export const EXTENSION_POR_MIME: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
};
const MIMES: readonly string[] = Object.keys(EXTENSION_POR_MIME);
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** `<uuid>.<jpg|jpeg|png|webp|heic>`: nombre que admite `POST /v1/reportes/{id}/originales`. */
export const PATRON_NOMBRE = new RegExp(`^${UUID}\\.(jpg|jpeg|png|webp|heic)$`);
const PATRON_RUTA = new RegExp(`^${UUID}/${UUID}/${UUID}\\.(jpg|jpeg|png|webp|heic)$`);
const PATRON_SHA256 = /^[0-9a-f]{64}$/;
const TAMANO_MAXIMO = 1_572_864;
const ESTADOS: readonly ReporteCreadoV1['estado'][] = [
  'recibido',
  'en_analisis',
  'error_analisis',
  'descartado',
  'en_revision',
  'aprobado',
  'rechazado',
  'devuelto',
  'duplicado',
  'purgado',
];

const esObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Forma de `recibo_original.v1`: ruta `<uid>/<reporte_id>/<uuid>.<ext>`, sha256 hex, tamaño 1..1 572 864, MIME admitido, recibo y vencimiento. */
export function esReciboOriginalV1(valor: unknown): valor is ReciboOriginalV1 {
  if (!esObjeto(valor)) return false;
  const { ruta_storage, sha256_servidor, tamano_bytes, mime, recibo, expira_en } = valor;
  return (
    typeof ruta_storage === 'string' &&
    PATRON_RUTA.test(ruta_storage) &&
    typeof sha256_servidor === 'string' &&
    PATRON_SHA256.test(sha256_servidor) &&
    typeof tamano_bytes === 'number' &&
    Number.isInteger(tamano_bytes) &&
    tamano_bytes >= 1 &&
    tamano_bytes <= TAMANO_MAXIMO &&
    typeof mime === 'string' &&
    MIMES.includes(mime) &&
    typeof recibo === 'string' &&
    recibo.length > 0 &&
    typeof expira_en === 'string' &&
    Number.isFinite(Date.parse(expira_en))
  );
}

/**
 * Forma de `reporte_creado.v1`: `reporte_id`, uno de los diez estados del contrato, `recibido_en` no vacío y, si vienen,
 * `numero_expediente` con el patrón `^QTP-[0-9]{4}-[0-9]{6}$` (con el lote 96 siempre viene; si faltara se omite, nunca
 * `null`) y `ya_recibido` booleano (ausente en la creación).
 */
export function esReporteCreadoV1(valor: unknown): valor is ReporteCreadoV1 {
  if (!esObjeto(valor)) return false;
  const { reporte_id, estado, recibido_en } = valor;
  return (
    typeof reporte_id === 'string' &&
    reporte_id.length > 0 &&
    typeof estado === 'string' &&
    (ESTADOS as readonly string[]).includes(estado) &&
    typeof recibido_en === 'string' &&
    recibido_en.length > 0 &&
    (!('numero_expediente' in valor) || esNumeroExpediente(valor['numero_expediente'])) &&
    (!('ya_recibido' in valor) || typeof valor['ya_recibido'] === 'boolean')
  );
}

/** Extensión del nombre estable a partir del MIME del Blob; si no es uno de los cuatro, la del nombre actual o `jpg`. */
export function extensionDe(mime: string, nombreActual = ''): string {
  const porMime = EXTENSION_POR_MIME[mime.split(';')[0]?.trim().toLowerCase() ?? ''];
  if (porMime) return porMime;
  const actual = nombreActual.split('.').pop() ?? '';
  return actual && actual !== nombreActual ? actual : 'jpg';
}

/** Nombre nuevo para la misma foto tras 409 `original_ya_subido`: uuid nuevo del cliente con la extensión del MIME. */
export function nombreNuevo(mime: string, nombreActual = ''): string {
  return `${crypto.randomUUID()}.${extensionDe(mime, nombreActual)}`;
}

/** Ruta que la API debe devolver en el recibo: `<uid>/<reporte_id>/<nombre>`. */
export function rutaEsperada(uid: string, reporteId: string, nombre: string): string {
  return `${uid}/${reporteId}/${nombre}`;
}

/** Recibo guardado para la foto `indice` con su nombre actual y más de `MARGEN_RECIBO_MS` de vigencia; `null` si hay que (re)subir. */
export function reciboVigente(entrada: EntradaCola, indice: number, ahora: number): ReciboEnCola | null {
  const nombre = nombresObjeto(entrada)[indice];
  const orden = indice + 1;
  return (
    entrada.recibos?.find((r) => r.orden === orden && r.nombre === nombre && Date.parse(r.recibo.expira_en) - MARGEN_RECIBO_MS > ahora) ??
    null
  );
}

/** La entrada con el recibo de la foto `indice` (reemplaza el anterior de ese orden) y el blob marcado como subido. */
export function conRecibo(entrada: EntradaCola, indice: number, nombre: string, recibo: ReciboOriginalV1): EntradaCola {
  const orden = indice + 1;
  return {
    ...entrada,
    nombres_objeto: [...nombresObjeto(entrada)],
    blobs: entrada.blobs.map((b, j) => (j === indice ? { ...b, subido: true } : b)),
    recibos: [...(entrada.recibos ?? []).filter((r) => r.orden !== orden), { orden, nombre, recibo }],
  };
}

/** Recibos borrados (422 `recibo_original_invalido` o vencidos): las fotos se vuelven a subir con el MISMO nombre. */
export function sinRecibos(entrada: EntradaCola): EntradaCola {
  return { ...entrada, nombres_objeto: [...nombresObjeto(entrada)], recibos: [] };
}

/** true si la foto `indice` ya cambió de nombre alguna vez en la vida de la entrada (`renombradas` persistido). */
export function yaRenombrada(entrada: Pick<EntradaCola, 'renombradas'>, indice: number): boolean {
  return (entrada.renombradas ?? []).includes(indice + 1);
}

/**
 * Nombre nuevo para la foto `indice` (409 `original_ya_subido`): se escribe en `nombres_objeto`, en la ruta del blob
 * (que vuelve a `subido = false`) y en `payload.evidencias[indice].ruta_storage`; su recibo anterior deja de valer y
 * la foto queda en `renombradas`, que el adaptador consulta antes de permitir otro cambio.
 */
export function renombrarEvidencia(entrada: EntradaCola, indice: number, nombre: string): EntradaCola {
  const orden = indice + 1;
  const ruta = rutaEsperada(entrada.uid, entrada.reporte_id, nombre);
  return {
    ...entrada,
    nombres_objeto: nombresObjeto(entrada).map((n, j) => (j === indice ? nombre : n)),
    blobs: entrada.blobs.map((b, j) => (j === indice ? { ...b, ruta_storage: ruta, subido: false } : b)),
    payload: {
      ...entrada.payload,
      evidencias: entrada.payload.evidencias.map((e, j) => (j === indice ? { ...e, ruta_storage: ruta } : e)),
    },
    recibos: (entrada.recibos ?? []).filter((r) => r.orden !== orden),
    renombradas: [...new Set([...(entrada.renombradas ?? []), orden])].sort((a, b) => a - b),
  };
}

/** Recibos de la entrada en el orden de las fotos (`orden` 1..n); `null` si a alguna le falta el suyo con el nombre actual. */
export function recibosOrdenados(entrada: EntradaCola): string[] | null {
  const nombres = nombresObjeto(entrada);
  const recibos: string[] = [];
  for (let i = 0; i < nombres.length; i++) {
    const recibo = entrada.recibos?.find((r) => r.orden === i + 1 && r.nombre === nombres[i]);
    if (!recibo) return null;
    recibos.push(recibo.recibo.recibo);
  }
  return recibos;
}

/**
 * Traduce un estado HTTP + `problema.v1` de `POST /v1/reportes` a un error tipado (sin exponer `detail`).
 * 429 con `code = limite_ingesta` (DA-08) → `limite` con la espera de `Retry-After` (segundos o fecha HTTP,
 * acotada a 24 h; ausente o ilegible → respaldo de 60 min en `esperaTrasLimite`). 422 `recibo_original_invalido` →
 * `validacion` `ING-VAL-RECIBO` (el adaptador vuelve a subir una vez con el mismo nombre antes de darlo por definitivo).
 */
export function clasificarProblema(
  status: number,
  problema: Partial<ProblemaV1> | null,
  retryAfter: string | null = null,
  ahora: number = Date.now(),
): ErrorIngesta {
  if (status === 429 && problema?.code === 'limite_ingesta') {
    return new ErrorIngesta('limite', String(status), problema, leerRetryAfter(retryAfter, ahora));
  }
  if (problema?.code === 'recibo_original_invalido') return new ErrorIngesta('validacion', 'RECIBO', problema);
  // 409 `evidencia_no_subida`: la base no encuentra un original citado; la cola lo vuelve a subir una vez.
  if (problema?.code === 'evidencia_no_subida') return new ErrorIngesta('validacion', 'EVIDENCIA', problema);
  // 422 de los metadatos de captura (lote 96): mensaje propio y sin reintento.
  if (problema?.code === 'metadatos_incoherentes') return new ErrorIngesta('validacion', 'METADATOS', problema);
  if (problema?.code === 'contrato_invalido' && (status === 400 || status === 422)) return new ErrorIngesta('validacion', 'CONTRATO', problema);
  // 413 `cuerpo_demasiado_grande`: el mismo cuerpo nunca va a caber; no se reintenta.
  if (status === 413) return new ErrorIngesta('validacion', String(status), problema);
  const clave = `${problema?.code ?? ''} ${problema?.type ?? ''}`;
  if (/consentimiento|aviso_legal/i.test(clave)) return new ErrorIngesta('consentimiento', String(status));
  return clasificarErrorIngesta({ code: '', message: '', status });
}

/**
 * Traduce las respuestas de `POST /v1/reportes/{id}/originales`. Definitivas (`validacion`, sin reintento): 403
 * `ruta_ajena` (`ING-VAL-RUTA-AJENA`), 409 `original_ya_subido` cuando la foto ya cambió de nombre una vez en la vida
 * de la entrada (`ING-VAL-ORIGINAL`), 400, 413, 415 y 422. Reintentables con backoff (`servidor`): 502
 * `storage_no_disponible` (`ING-SRV-STORAGE`) y `auditoria_no_disponible` (`ING-SRV-AUDITORIA`; el siguiente intento
 * recibe 409 y cambia el nombre si esa foto aún no lo cambió). Lo demás sigue `clasificarProblema`.
 */
export function clasificarProblemaOriginal(
  status: number,
  problema: Partial<ProblemaV1> | null,
  retryAfter: string | null = null,
  ahora: number = Date.now(),
): ErrorIngesta {
  const code = problema?.code ?? '';
  if (status === 403 && code === 'ruta_ajena') return new ErrorIngesta('validacion', 'RUTA-AJENA', problema);
  if (status === 409 && code === 'original_ya_subido') return new ErrorIngesta('validacion', 'ORIGINAL', problema);
  if (status === 400 || status === 413 || status === 415 || status === 422) return new ErrorIngesta('validacion', String(status), problema);
  if (status === 502 && code === 'storage_no_disponible') return new ErrorIngesta('servidor', 'STORAGE', problema);
  if (status === 502 && code === 'auditoria_no_disponible') return new ErrorIngesta('servidor', 'AUDITORIA', problema);
  return clasificarProblema(status, problema, retryAfter, ahora);
}

/** true para el `ErrorApi` con el que el adaptador decide el nombre nuevo (409 `original_ya_subido`). */
export function esOriginalYaSubido(error: unknown): error is ErrorApi {
  return error instanceof ErrorApi && error.status === 409 && error.code === 'original_ya_subido';
}

/** true para el rechazo de recibos de `POST /v1/reportes` (422 `recibo_original_invalido`), ya tipado. */
export function esReciboInvalido(error: unknown): error is ErrorIngesta {
  return error instanceof ErrorIngesta && error.codigo === 'ING-VAL-RECIBO';
}

/**
 * `ErrorApi` del cliente de la API → `ErrorIngesta`. Códigos sintéticos: `red` → `red`; `sesion_ausente` →
 * `sesion` (`ING-SES-TOKEN`); `api_no_configurada` → `servidor` (`ING-SRV-SIN-API`); `respuesta_invalida` (2xx
 * fuera del tipo generado, DA-26) → `servidor` (`ING-SRV-FORMA`). Los demás llevan el estado, el `code` del
 * `problema.v1` y `Retry-After` (segundos) a `clasificarProblemaOriginal` (`original = true`) o `clasificarProblema`.
 */
export function desdeErrorApi(error: unknown, ahora: number = Date.now(), original = false): ErrorIngesta {
  if (error instanceof ErrorIngesta) return error;
  if (!(error instanceof ErrorApi)) return clasificarErrorIngesta(error);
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
  const problema = { code: error.code };
  return original ? clasificarProblemaOriginal(error.status, problema, retryAfter, ahora) : clasificarProblema(error.status, problema, retryAfter, ahora);
}
