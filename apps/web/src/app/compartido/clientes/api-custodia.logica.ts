import type { DecisionRegistradaV1 } from '@contratos/generated/ts/decision_registrada.v1';
import type { ProblemaV1 } from '@contratos/generated/ts/problema.v1';
import type { UrlEvidenciaV1 } from '@contratos/generated/ts/url_evidencia.v1';

/**
 * Lógica pura del cliente de la API de custodia (services/api): rutas, lectura de `application/problem+json`,
 * validación de forma de las respuestas contra los tipos generados (DA-26; fallo cerrado `API-FORMA`) y
 * traducción de los códigos del contrato a los códigos cortos que ve la persona (`API-*` para el original,
 * `DEC-*` para las decisiones). Sin Angular ni red: todo lo que toca la red vive en `api-custodia.cliente.ts`.
 */

/** Motivos que admite `GET /v1/evidencias/{id}/url?motivo=` para un original (DA-06). */
export const MOTIVOS_ORIGINAL = ['peritaje_judicial', 'auditoria_custodia', 'investigacion_fraude'] as const;
export type MotivoOriginal = (typeof MOTIVOS_ORIGINAL)[number];

export const ETIQUETA_MOTIVO_ORIGINAL: Readonly<Record<MotivoOriginal, string>> = {
  peritaje_judicial: 'Peritaje judicial',
  auditoria_custodia: 'Auditoría de custodia',
  investigacion_fraude: 'Investigación de fraude',
};

export function esMotivoOriginal(valor: unknown): valor is MotivoOriginal {
  return typeof valor === 'string' && (MOTIVOS_ORIGINAL as readonly string[]).includes(valor);
}

/**
 * Error de la API con el código estable del contrato (`problema.v1.code`) y el estado HTTP. Fuera de HTTP
 * se usan códigos propios: `red` (sin respuesta), `sesion_ausente` (no hay JWT), `api_no_configurada`
 * (sin `PUBLIC_API_URL`), `respuesta_invalida` (200/201 que no cumple el tipo generado) y
 * `descarga_fallida` (la URL temporal no entregó el binario). `retryAfter` en segundos cuando la API lo envía.
 */
export class ErrorApi extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly retryAfter?: number,
  ) {
    super(`api_custodia: ${code} (${status})`);
    this.name = 'ErrorApi';
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function esUuid(valor: unknown): valor is string {
  return typeof valor === 'string' && UUID.test(valor);
}

/** Base sin barras finales + ruta con una sola barra inicial + query codificada (los valores vacíos se omiten). */
export function construirUrl(base: string, ruta: string, query: Readonly<Record<string, string | null | undefined>> = {}): string {
  const baseLimpia = base.replace(/\/+$/, '');
  const rutaLimpia = `/${ruta.replace(/^\/+/, '')}`;
  const parametros = new URLSearchParams();
  for (const [clave, valor] of Object.entries(query)) {
    if (valor !== null && valor !== undefined && valor !== '') parametros.set(clave, valor);
  }
  const cadena = parametros.toString();
  return `${baseLimpia}${rutaLimpia}${cadena ? `?${cadena}` : ''}`;
}

/** A1: `GET /v1/evidencias/{evidencia_id}/url?motivo=…`. Lanza si el id no es un uuid (nunca se interpola texto libre). */
export function rutaUrlEvidencia(evidenciaId: string, motivo: MotivoOriginal): string {
  if (!esUuid(evidenciaId)) throw new ErrorApi('evidencia_id_invalido', 0);
  return `/v1/evidencias/${evidenciaId.toLowerCase()}/url?motivo=${encodeURIComponent(motivo)}`;
}

/** A2: `POST /v1/reportes/{reporte_id}/decisiones`. */
export function rutaDecisiones(reporteId: string): string {
  if (!esUuid(reporteId)) throw new ErrorApi('reporte_id_invalido', 0);
  return `/v1/reportes/${reporteId.toLowerCase()}/decisiones`;
}

/** Tope de espera que se acepta de `Retry-After` (24 h), en segundos. */
export const RETRY_AFTER_MAXIMO_S = 24 * 60 * 60;

/** `Retry-After` en segundos o fecha HTTP → segundos (0..24 h). `undefined` si falta o no se entiende. */
export function leerRetryAfter(valor: string | null | undefined, ahora: number = Date.now()): number | undefined {
  if (valor === null || valor === undefined) return undefined;
  const texto = valor.trim();
  if (!texto) return undefined;
  if (/^\d+$/.test(texto)) return Math.min(Number(texto), RETRY_AFTER_MAXIMO_S);
  const fecha = Date.parse(texto);
  if (Number.isNaN(fecha)) return undefined;
  return Math.min(Math.max(0, Math.ceil((fecha - ahora) / 1000)), RETRY_AFTER_MAXIMO_S);
}

const esObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Forma mínima de `problema.v1` (type, title, status, code obligatorios). */
export function esProblemaV1(valor: unknown): valor is ProblemaV1 {
  return (
    esObjeto(valor) &&
    typeof valor['type'] === 'string' &&
    typeof valor['title'] === 'string' &&
    typeof valor['status'] === 'number' &&
    typeof valor['code'] === 'string'
  );
}

/**
 * Convierte una respuesta no 2xx en `ErrorApi`: toma `code` del `problem+json` si lo hay (o al menos un
 * `code` textual) y, si no, deja el código vacío para traducir solo por estado. El `detail` nunca se propaga.
 */
export function leerProblema(status: number, cuerpo: unknown, retryAfter?: string | null, ahora: number = Date.now()): ErrorApi {
  let code = '';
  if (esProblemaV1(cuerpo)) code = cuerpo.code;
  else if (esObjeto(cuerpo) && typeof cuerpo['code'] === 'string') code = cuerpo['code'];
  return new ErrorApi(code, status, leerRetryAfter(retryAfter, ahora));
}

const TTL_PERMITIDOS: readonly number[] = [60, 300];

/** `url_evidencia.v1`: uuid, booleano, URL `https://`, `ttl_segundos` 60 | 300 y `expira_en` fecha ISO legible. */
export function esUrlEvidenciaV1(valor: unknown): valor is UrlEvidenciaV1 {
  if (!esObjeto(valor)) return false;
  return (
    esUuid(valor['evidencia_id']) &&
    typeof valor['original'] === 'boolean' &&
    typeof valor['url'] === 'string' &&
    /^https:\/\//i.test(valor['url']) &&
    typeof valor['ttl_segundos'] === 'number' &&
    TTL_PERMITIDOS.includes(valor['ttl_segundos']) &&
    typeof valor['expira_en'] === 'string' &&
    !Number.isNaN(Date.parse(valor['expira_en']))
  );
}

/**
 * Fallo cerrado sobre la URL del original: además de la forma, exige `original === true` y que la
 * `evidencia_id` sea exactamente la pedida. Cualquier desvío es `respuesta_invalida` (→ `API-FORMA`).
 */
export function validarUrlOriginal(cuerpo: unknown, evidenciaIdPedida: string, status = 200): UrlEvidenciaV1 {
  if (!esUrlEvidenciaV1(cuerpo)) throw new ErrorApi('respuesta_invalida', status);
  if (cuerpo.original !== true || cuerpo.evidencia_id.toLowerCase() !== evidenciaIdPedida.toLowerCase()) {
    throw new ErrorApi('respuesta_invalida', status);
  }
  return cuerpo;
}

/** Cuándo revocar el `blob:` del original, en milisegundos: `min(ttl_segundos, expira_en − ahora)`, nunca negativo. */
export function calcularRevocacionMs(respuesta: Pick<UrlEvidenciaV1, 'ttl_segundos' | 'expira_en'>, ahora: number = Date.now()): number {
  const porTtl = respuesta.ttl_segundos * 1000;
  const expira = Date.parse(respuesta.expira_en);
  const porExpiracion = Number.isNaN(expira) ? porTtl : expira - ahora;
  return Math.max(0, Math.min(porTtl, porExpiracion));
}

const ACCIONES: readonly string[] = ['aprobar', 'rechazar', 'devolver', 'marcar_duplicado'];
const ESTADOS_REPORTE: readonly string[] = [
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
const ESTADOS_FIRMA: readonly string[] = ['firmada', 'pendiente'];
const MOTIVOS_FIRMA: readonly (string | null)[] = [null, 'clave_no_configurada', 'clave_no_registrada', 'error_firma'];
const ESTADOS_SELLO: readonly string[] = ['pendiente', 'no_solicitado'];
const PROVEEDORES_SELLO: readonly (string | null)[] = [null, 'opentimestamps'];

const esCadenaONulo = (v: unknown): v is string | null => v === null || typeof v === 'string';
const esNoNegativo = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const enLista = (lista: readonly (string | null)[], v: unknown): boolean => (v === null || typeof v === 'string') && lista.includes(v);

/** `decision_registrada.v1` completo: cabecera, `custodia`, `firma` y `sello` con sus enumerados. */
export function esDecisionRegistradaV1(valor: unknown): valor is DecisionRegistradaV1 {
  if (!esObjeto(valor)) return false;
  const custodia = valor['custodia'];
  const firma = valor['firma'];
  const sello = valor['sello'];
  if (!esObjeto(custodia) || !esObjeto(firma) || !esObjeto(sello)) return false;
  return (
    esUuid(valor['decision_id']) &&
    esUuid(valor['reporte_id']) &&
    enLista(ACCIONES, valor['accion']) &&
    enLista(ESTADOS_REPORTE, valor['estado_reporte']) &&
    typeof valor['creado_en'] === 'string' &&
    !Number.isNaN(Date.parse(valor['creado_en'])) &&
    esNoNegativo(custodia['evento_id']) &&
    esNoNegativo(custodia['secuencia']) &&
    typeof custodia['hash'] === 'string' &&
    /^[0-9a-f]{64}$/i.test(custodia['hash']) &&
    enLista(ESTADOS_FIRMA, firma['estado']) &&
    enLista(MOTIVOS_FIRMA, firma['motivo']) &&
    esCadenaONulo(firma['clave_firma_id']) &&
    esCadenaONulo(firma['huella']) &&
    enLista(ESTADOS_SELLO, sello['estado']) &&
    esCadenaONulo(sello['sello_id']) &&
    enLista(PROVEEDORES_SELLO, sello['proveedor']) &&
    typeof sello['enviado_a_calendario'] === 'boolean'
  );
}

export interface ErrorTraducido {
  readonly codigo: string;
  readonly mensaje: string;
}

const ES_ERROR_API = (e: unknown): e is ErrorApi => e instanceof ErrorApi;
const RED = /failed to fetch|networkerror|network request failed|load failed|fetch failed/i;

/** Códigos `API-*` del flujo del original (E10.1): por `code` del contrato y, si falta, por estado HTTP. */
export function traducirErrorApi(error: unknown): ErrorTraducido {
  if (!ES_ERROR_API(error)) {
    if (error instanceof Error && RED.test(error.message)) {
      return { codigo: 'API-RED', mensaje: 'No pudimos conectar con la API de custodia. Revisa la conexión e inténtalo de nuevo.' };
    }
    return { codigo: 'API-DESC', mensaje: 'No pudimos completar la operación con la API de custodia. Inténtalo de nuevo; si persiste, informa el código.' };
  }
  switch (error.code) {
    case 'api_no_configurada':
      return { codigo: 'API-SIN-CONFIGURAR', mensaje: 'Este entorno no tiene configurada la API de custodia.' };
    case 'red':
      return { codigo: 'API-RED', mensaje: 'No pudimos conectar con la API de custodia. Revisa la conexión e inténtalo de nuevo.' };
    case 'sesion_ausente':
    case 'token_invalido':
      return { codigo: 'API-SESION', mensaje: 'Tu sesión no es válida para la API de custodia. Vuelve a entrar e inténtalo de nuevo.' };
    case 'respuesta_invalida':
      return { codigo: 'API-FORMA', mensaje: 'La API respondió con una forma inesperada y, por seguridad, no se mostró nada. Informa el código.' };
    case 'descarga_fallida':
      return { codigo: 'API-DESCARGA', mensaje: 'La URL temporal no entregó el original. Vuelve a pedirlo con su motivo.' };
    case 'acceso_denegado':
      return { codigo: 'API-ACCESO', mensaje: 'Solo administración con motivo puede abrir el original.' };
    case 'evidencia_no_encontrada':
      return { codigo: 'API-SIN-EVIDENCIA', mensaje: 'La evidencia ya no existe o no está disponible para tu rol.' };
    case 'motivo_invalido':
      return { codigo: 'API-MOTIVO', mensaje: 'El motivo no es uno de los admitidos para abrir un original.' };
    default:
      break;
  }
  if (error.status === 401) return { codigo: 'API-SESION', mensaje: 'Tu sesión no es válida para la API de custodia. Vuelve a entrar e inténtalo de nuevo.' };
  if (error.status === 403) return { codigo: 'API-ACCESO', mensaje: 'Solo administración con motivo puede abrir el original.' };
  if (error.status === 404) return { codigo: 'API-SIN-EVIDENCIA', mensaje: 'La evidencia ya no existe o no está disponible para tu rol.' };
  if (error.status === 422) return { codigo: 'API-MOTIVO', mensaje: 'El motivo no es uno de los admitidos para abrir un original.' };
  if (error.status === 429) {
    return { codigo: 'API-LIMITE', mensaje: 'Demasiadas solicitudes a la API de custodia. Espera un momento antes de volver a intentarlo.' };
  }
  if (error.status >= 500) {
    return { codigo: 'API-SERVIDOR', mensaje: 'La API de custodia no pudo atender la solicitud. Inténtalo de nuevo en un momento.' };
  }
  return { codigo: 'API-DESC', mensaje: 'No pudimos completar la operación con la API de custodia. Inténtalo de nuevo; si persiste, informa el código.' };
}

/**
 * Mensaje de `DEC-RED` en el canal `api`: la conexión puede cortarse después de que la API registrara, firmara y
 * sellara la decisión, así que nunca se afirma que no se registró. Repetirla sin recargar chocaría con el estado
 * (409 → `DEC-ESTADO`); recargar muestra la verdad de la base.
 */
export const MENSAJE_RED_DECISION_API = 'No sabemos si la decisión quedó registrada: recarga el expediente antes de repetirla.';

/**
 * Códigos `DEC-*` del canal de decisiones por API (A2): reutiliza los que ya existen en `decision.logica.ts`
 * (`DEC-ROL`, `DEC-AUTOR`, `DEC-ESTADO`, `DEC-SCORE`, `DEC-RED`, `DEC-DESC`) y añade `DEC-SIN-REPORTE`,
 * `DEC-CONTRATO`, `DEC-SESION`, `DEC-SERVIDOR` y `DEC-FORMA`. Primero por `code`, después por estado HTTP.
 */
export function traducirErrorDecisionApi(error: unknown): ErrorTraducido {
  if (!ES_ERROR_API(error)) {
    if (error instanceof Error && RED.test(error.message)) {
      return { codigo: 'DEC-RED', mensaje: MENSAJE_RED_DECISION_API };
    }
    return { codigo: 'DEC-DESC', mensaje: 'No pudimos registrar la decisión. Inténtalo de nuevo; si persiste, informa el código.' };
  }
  switch (error.code) {
    case 'api_no_configurada':
      return { codigo: 'DEC-SIN-API', mensaje: 'Este entorno no tiene configurada la API de custodia para registrar decisiones.' };
    case 'red':
      return { codigo: 'DEC-RED', mensaje: MENSAJE_RED_DECISION_API };
    case 'sesion_ausente':
    case 'token_invalido':
    case 'decision_sin_identidad':
      return { codigo: 'DEC-SESION', mensaje: 'Tu sesión no es válida para registrar decisiones. Vuelve a entrar e inténtalo de nuevo.' };
    case 'respuesta_invalida':
      return {
        codigo: 'DEC-FORMA',
        mensaje: 'La API respondió con una forma inesperada. Recarga el expediente para comprobar si la decisión quedó registrada.',
      };
    case 'decision_no_autorizada':
      return { codigo: 'DEC-ROL', mensaje: 'Tu cuenta no tiene rol de validación para registrar decisiones.' };
    case 'decision_autoevaluacion':
      return { codigo: 'DEC-AUTOR', mensaje: 'No puedes decidir sobre un reporte que tú mismo creaste.' };
    case 'reporte_no_encontrado':
      return { codigo: 'DEC-SIN-REPORTE', mensaje: 'El reporte ya no existe o no está disponible para tu rol. Vuelve a la bandeja.' };
    case 'decision_estado_invalido':
      return { codigo: 'DEC-ESTADO', mensaje: 'El expediente cambió de estado mientras decidías. Recárgalo y revisa de nuevo.' };
    case 'score_desactualizado':
      return { codigo: 'DEC-SCORE', mensaje: 'El score del expediente cambió. Recárgalo antes de decidir.' };
    case 'contrato_invalido':
    case 'decision_solicitud_invalida':
    case 'decisiones_score':
      return { codigo: 'DEC-CONTRATO', mensaje: 'La API no aceptó la decisión tal como se envió (motivo, categoría, código o score). Recarga el expediente e inténtalo de nuevo.' };
    default:
      break;
  }
  if (error.status === 401) return { codigo: 'DEC-SESION', mensaje: 'Tu sesión no es válida para registrar decisiones. Vuelve a entrar e inténtalo de nuevo.' };
  if (error.status === 403) return { codigo: 'DEC-ROL', mensaje: 'Tu cuenta no tiene rol de validación para registrar decisiones.' };
  if (error.status === 404) return { codigo: 'DEC-SIN-REPORTE', mensaje: 'El reporte ya no existe o no está disponible para tu rol. Vuelve a la bandeja.' };
  if (error.status === 409) return { codigo: 'DEC-ESTADO', mensaje: 'El expediente cambió de estado mientras decidías. Recárgalo y revisa de nuevo.' };
  if (error.status === 422) {
    return { codigo: 'DEC-CONTRATO', mensaje: 'La API no aceptó la decisión tal como se envió (motivo, categoría, código o score). Recarga el expediente e inténtalo de nuevo.' };
  }
  if (error.status >= 500) {
    return { codigo: 'DEC-SERVIDOR', mensaje: 'La API de custodia no pudo registrar la decisión. Inténtalo de nuevo en un momento.' };
  }
  return { codigo: 'DEC-DESC', mensaje: 'No pudimos registrar la decisión. Inténtalo de nuevo; si persiste, informa el código.' };
}
