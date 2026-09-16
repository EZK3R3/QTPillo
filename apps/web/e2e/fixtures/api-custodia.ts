import type { DecisionRegistradaV1 } from '@contratos/generated/ts/decision_registrada.v1';
import type { DecisionSolicitudV1 } from '@contratos/generated/ts/decision_solicitud.v1';
import type { ProblemaV1 } from '@contratos/generated/ts/problema.v1';
import type { ReciboOriginalV1 } from '@contratos/generated/ts/recibo_original.v1';
import type { ReporteCreadoV1 } from '@contratos/generated/ts/reporte_creado.v1';
import type { UrlEvidenciaV1 } from '@contratos/generated/ts/url_evidencia.v1';

/**
 * Dobles tipados de la API de custodia (change 2) para los e2e de L6b/L7: cuerpos con la forma exacta de los
 * tipos generados (`url_evidencia.v1`, `decision_registrada.v1`, `recibo_original.v1`, `reporte_creado.v1`,
 * `problema.v1`) y las respuestas de PostgREST al INSERT directo en `decisiones` (42501 por RLS vs. 42501 por
 * privilegio revocado, migración 50). Cada `RespuestaSimulada` se pasa tal cual a `route.fulfill({ status, contentType,
 * headers, body })`. Solo datos sintéticos; sin PII.
 *
 * Verificado contra el remoto (2026-09-16): `POST /v1/reportes/{id}/decisiones` responde 404 `reporte_no_encontrado`
 * para un reporte inexistente, 401 `token_invalido` sin Bearer y 422 `contrato_invalido` con un cuerpo fuera del
 * contrato; los demás códigos son los del OpenAPI (`packages/contracts/openapi/qtpillo-api.yaml`).
 */

/** Base local de services/api en desarrollo (`PUBLIC_API_URL`); el índice de desarrollo la añade a la CSP. */
export const API_LOCAL = 'http://localhost:8000';

export const RUTA_API = {
  urlEvidencia: (evidenciaId: string) => `/v1/evidencias/${evidenciaId}/url`,
  decisiones: (reporteId: string) => `/v1/reportes/${reporteId}/decisiones`,
  originales: (reporteId: string) => `/v1/reportes/${reporteId}/originales`,
  reportes: '/v1/reportes',
  /** Patrón para `page.route(...)`: todo lo que vaya a la API local. */
  todo: `${API_LOCAL}/v1/**`,
  /** Patrones para `page.route(...)` de la ingesta `api` (DA-20): originales de cualquier reporte y el reporte. */
  patronOriginales: `${API_LOCAL}/v1/reportes/*/originales`,
  patronReportes: `${API_LOCAL}/v1/reportes`,
} as const;

/**
 * Cabeceras que un `route.fulfill` hacia la API local necesita para que el navegador acepte la respuesta desde
 * `http://localhost:4200` (CORS sin credenciales) y deje leer `Retry-After` (la API real también la expone).
 */
export const CORS_API_LOCAL: Readonly<Record<string, string>> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'Retry-After',
};

export interface RespuestaSimulada {
  readonly status: number;
  readonly contentType: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body: string;
}

const json = (status: number, cuerpo: unknown, headers?: Readonly<Record<string, string>>): RespuestaSimulada => ({
  status,
  contentType: status >= 400 ? 'application/problem+json' : 'application/json',
  ...(headers ? { headers } : {}),
  body: JSON.stringify(cuerpo),
});

/** `problema.v1` con el `code` estable del contrato; sin `detail` con datos internos. */
export function problema(status: number, code: string, title = code.replace(/_/g, ' ')): ProblemaV1 {
  return { type: 'about:blank', title, status, code };
}

/** `url_evidencia.v1` de un original: URL `https://` sintética y `expira_en` coherente con el ttl. */
export function urlEvidenciaOriginal(
  evidenciaId: string,
  opciones: { ttl?: 60 | 300; url?: string; ahora?: number } = {},
): UrlEvidenciaV1 {
  const ttl = opciones.ttl ?? 60;
  const ahora = opciones.ahora ?? Date.now();
  return {
    evidencia_id: evidenciaId,
    original: true,
    url: opciones.url ?? `https://storage.example.test/evidencias-originales/${evidenciaId}.jpg?token=sintetico`,
    ttl_segundos: ttl,
    expira_en: new Date(ahora + ttl * 1000).toISOString(),
  };
}

/** A1 — `GET /v1/evidencias/{id}/url?motivo=…`. */
export const RESPUESTAS_URL_EVIDENCIA = {
  ok: (evidenciaId: string, opciones?: { ttl?: 60 | 300; url?: string }) => json(200, urlEvidenciaOriginal(evidenciaId, opciones)),
  /** Forma inválida a propósito: el front debe fallar cerrado (API-FORMA) y no descargar nada. */
  formaInvalida: (evidenciaId: string) => json(200, { ...urlEvidenciaOriginal(evidenciaId), original: false }),
  tokenInvalido: json(401, problema(401, 'token_invalido')),
  accesoDenegado: json(403, problema(403, 'acceso_denegado')),
  noEncontrada: json(404, problema(404, 'evidencia_no_encontrada')),
  motivoInvalido: json(422, problema(422, 'motivo_invalido')),
  storageNoDisponible: json(502, problema(502, 'storage_no_disponible')),
} as const;

/** Cuerpo `decision_solicitud.v1` que envía el front al rechazar (sin `reporte_id` ni `validador_id`). */
export function solicitudRechazo(scoreId: string | null, motivo = 'No hay vehículo en la zona señalada por el ciudadano (sintético).'): DecisionSolicitudV1 {
  return { accion: 'rechazar', motivo, score_id: scoreId, categoria_motivo: 'no_es_infraccion' };
}

/** `decision_registrada.v1` tal como la devuelve la API tras registrar, firmar y solicitar el sello. */
export function decisionRegistrada(
  reporteId: string,
  accion: DecisionRegistradaV1['accion'],
  opciones: {
    firma?: DecisionRegistradaV1['firma']['estado'];
    sello?: DecisionRegistradaV1['sello']['estado'];
    secuencia?: number;
    estado?: DecisionRegistradaV1['estado_reporte'];
    creadoEn?: string;
  } = {},
): DecisionRegistradaV1 {
  const estadoPorAccion: Readonly<Record<DecisionRegistradaV1['accion'], DecisionRegistradaV1['estado_reporte']>> = {
    aprobar: 'aprobado',
    rechazar: 'rechazado',
    devolver: 'devuelto',
    marcar_duplicado: 'duplicado',
  };
  const firma = opciones.firma ?? 'firmada';
  const sello = opciones.sello ?? 'pendiente';
  const secuencia = opciones.secuencia ?? 9;
  return {
    decision_id: '0e2e0000-0000-4000-8000-0000000000f1',
    reporte_id: reporteId,
    accion,
    estado_reporte: opciones.estado ?? estadoPorAccion[accion],
    creado_en: opciones.creadoEn ?? '2026-09-16T01:45:00Z',
    custodia: { evento_id: 4000 + secuencia, secuencia, hash: 'e'.repeat(63) + String(secuencia % 10) },
    firma:
      firma === 'firmada'
        ? { estado: 'firmada', motivo: null, clave_firma_id: '0e2e0000-0000-4000-8000-0000000000a1', huella: 'ab'.repeat(16) }
        : { estado: 'pendiente', motivo: 'clave_no_registrada', clave_firma_id: null, huella: null },
    sello:
      sello === 'pendiente'
        ? { estado: 'pendiente', sello_id: '0e2e0000-0000-4000-8000-0000000000a2', proveedor: 'opentimestamps', enviado_a_calendario: true }
        : { estado: 'no_solicitado', sello_id: null, proveedor: null, enviado_a_calendario: false },
  };
}

/** A2 — `POST /v1/reportes/{id}/decisiones`. */
export const RESPUESTAS_DECISION = {
  creada: (reporteId: string, accion: DecisionRegistradaV1['accion'] = 'rechazar', opciones?: Parameters<typeof decisionRegistrada>[2]) =>
    json(201, decisionRegistrada(reporteId, accion, opciones)),
  /** 201 con otro reporte: el front lo trata como DEC-FORMA. */
  creadaDeOtroReporte: (otroReporteId: string) => json(201, decisionRegistrada(otroReporteId, 'rechazar')),
  tokenInvalido: json(401, problema(401, 'token_invalido')),
  noAutorizada: json(403, problema(403, 'decision_no_autorizada')),
  autoevaluacion: json(403, problema(403, 'decision_autoevaluacion')),
  sinReporte: json(404, problema(404, 'reporte_no_encontrado')),
  estadoInvalido: json(409, problema(409, 'decision_estado_invalido')),
  scoreDesactualizado: json(409, problema(409, 'score_desactualizado')),
  contratoInvalido: json(422, problema(422, 'contrato_invalido')),
  solicitudInvalida: json(422, problema(422, 'decision_solicitud_invalida')),
  /** Reporte sin score vigente: la API responde 422, no 409. */
  sinScore: json(422, problema(422, 'decisiones_score')),
  baseNoDisponible: json(502, problema(502, 'base_datos_no_disponible')),
} as const;

/** `recibo_original.v1` de un original recibido por la API: ruta `<uid>/<reporte_id>/<nombre>` y HMAC sintético vigente 7 días. */
export function reciboOriginal(opciones: {
  uid: string;
  reporteId: string;
  nombre: string;
  mime?: ReciboOriginalV1['mime'];
  tamano?: number;
  ahora?: number;
  vigenciaMs?: number;
}): ReciboOriginalV1 {
  const ahora = opciones.ahora ?? Date.now();
  return {
    ruta_storage: `${opciones.uid}/${opciones.reporteId}/${opciones.nombre}`,
    sha256_servidor: 'c'.repeat(64),
    tamano_bytes: opciones.tamano ?? 4096,
    mime: opciones.mime ?? 'image/jpeg',
    recibo: `v1.e2e-${opciones.nombre.replace(/\W/g, '')}.mac`,
    expira_en: new Date(ahora + (opciones.vigenciaMs ?? 7 * 24 * 60 * 60_000)).toISOString(),
  };
}

/** `reporte_creado.v1` tal como lo devuelve `POST /v1/reportes`. */
export function reporteCreado(reporteId: string, estado: ReporteCreadoV1['estado'] = 'recibido', recibidoEn = '2026-09-16T12:00:01Z'): ReporteCreadoV1 {
  return { reporte_id: reporteId, estado, recibido_en: recibidoEn };
}

/** DA-20 — `POST /v1/reportes/{id}/originales` (multipart `archivo` + `nombre`). */
export const RESPUESTAS_ORIGINAL = {
  /** 201: objeto nuevo con su recibo. */
  creado: (recibo: ReciboOriginalV1) => json(201, recibo, CORS_API_LOCAL),
  /** 200: el mismo contenido ya estaba en esa ruta; recibo nuevo. */
  reemitido: (recibo: ReciboOriginalV1) => json(200, recibo, CORS_API_LOCAL),
  /** Forma inválida a propósito: el front debe fallar cerrado (ING-SRV-FORMA) sin guardar el recibo. */
  formaInvalida: (recibo: ReciboOriginalV1) => json(201, { ...recibo, sha256_servidor: 'no-es-hex' }, CORS_API_LOCAL),
  yaSubido: json(409, problema(409, 'original_ya_subido'), CORS_API_LOCAL),
  rutaAjena: json(403, problema(403, 'ruta_ajena'), CORS_API_LOCAL),
  demasiadoGrande: json(413, problema(413, 'original_demasiado_grande'), CORS_API_LOCAL),
  mimeNoPermitido: json(415, problema(415, 'mime_no_permitido'), CORS_API_LOCAL),
  storageNoDisponible: json(502, problema(502, 'storage_no_disponible'), CORS_API_LOCAL),
  auditoriaNoDisponible: json(502, problema(502, 'auditoria_no_disponible'), CORS_API_LOCAL),
} as const;

/** DA-08 / DA-20 — `POST /v1/reportes` con `Qtpillo-Recibos`. */
export const RESPUESTAS_INGESTA = {
  creado: (reporteId: string, estado?: ReporteCreadoV1['estado']) => json(201, reporteCreado(reporteId, estado), CORS_API_LOCAL),
  yaRecibido: json(409, problema(409, 'reporte_ya_recibido'), CORS_API_LOCAL),
  reciboInvalido: json(422, problema(422, 'recibo_original_invalido'), CORS_API_LOCAL),
  contratoInvalido: json(422, problema(422, 'contrato_invalido'), CORS_API_LOCAL),
  cuerpoDemasiadoGrande: json(413, problema(413, 'cuerpo_demasiado_grande'), CORS_API_LOCAL),
  /** 429 con `Retry-After` en segundos: la cola espera esa hora y ningún disparador la adelanta. */
  limite: (segundos = 900) => json(429, problema(429, 'limite_ingesta'), { ...CORS_API_LOCAL, 'Retry-After': String(segundos) }),
} as const;

/** Respuestas de PostgREST al INSERT directo en `decisiones` (camino `insert`). */
export const RESPUESTAS_POSTGREST_DECISIONES = {
  /** Política RLS: la sesión no tiene rol de validación → el front dice DEC-ROL. */
  rlsDenegada: json(403, { code: '42501', message: 'new row violates row-level security policy for table "decisiones"', details: null, hint: null }),
  /** INSERT revocado a las sesiones (migración 50): privilegio de tabla → el front dice DEC-SOLO-API. */
  privilegioRevocado: json(403, { code: '42501', message: 'permission denied for table decisiones', details: null, hint: null }),
  autoevaluacion: json(400, { code: 'P0001', message: 'decision_autoevaluacion: nadie decide sobre su propio reporte', details: null, hint: null }),
  estadoInvalido: json(400, { code: 'P0001', message: 'decision_estado_invalido: aprobar exige el reporte en_revision', details: null, hint: null }),
  creada: { status: 201, contentType: 'application/json', body: '' } as RespuestaSimulada,
} as const;

/** Códigos cortos que la web muestra por cada respuesta (para afirmar en pantalla sin acoplarse al texto). */
export const CODIGO_EN_PANTALLA = {
  urlEvidencia: { accesoDenegado: 'API-ACCESO', noEncontrada: 'API-SIN-EVIDENCIA', motivoInvalido: 'API-MOTIVO', tokenInvalido: 'API-SESION', formaInvalida: 'API-FORMA', storageNoDisponible: 'API-SERVIDOR' },
  decision: {
    noAutorizada: 'DEC-ROL',
    autoevaluacion: 'DEC-AUTOR',
    sinReporte: 'DEC-SIN-REPORTE',
    estadoInvalido: 'DEC-ESTADO',
    scoreDesactualizado: 'DEC-SCORE',
    contratoInvalido: 'DEC-CONTRATO',
    solicitudInvalida: 'DEC-CONTRATO',
    sinScore: 'DEC-CONTRATO',
    tokenInvalido: 'DEC-SESION',
    baseNoDisponible: 'DEC-SERVIDOR',
    creadaDeOtroReporte: 'DEC-FORMA',
  },
  postgrest: { rlsDenegada: 'DEC-ROL', privilegioRevocado: 'DEC-SOLO-API', autoevaluacion: 'DEC-AUTOR', estadoInvalido: 'DEC-ESTADO' },
  /** Códigos de la ingesta `api` que llegan al recibo (`recibo-aviso`) y a `qx-cola-pendientes`. */
  ingesta: {
    limite: 'ING-LIM-429',
    reciboInvalido: 'ING-VAL-RECIBO',
    originalRepetido: 'ING-VAL-ORIGINAL',
    rutaAjena: 'ING-VAL-RUTA-AJENA',
    rutaDistinta: 'ING-VAL-RUTA',
    formaInvalida: 'ING-SRV-FORMA',
    storageNoDisponible: 'ING-SRV-STORAGE',
  },
} as const;
