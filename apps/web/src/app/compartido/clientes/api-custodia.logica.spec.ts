import type { DecisionRegistradaV1 } from '@contratos/generated/ts/decision_registrada.v1';
import type { UrlEvidenciaV1 } from '@contratos/generated/ts/url_evidencia.v1';

import {
  ErrorApi,
  ETIQUETA_MOTIVO_ORIGINAL,
  MENSAJE_RED_DECISION_API,
  MOTIVOS_ORIGINAL,
  RETRY_AFTER_MAXIMO_S,
  calcularRevocacionMs,
  construirUrl,
  esDecisionRegistradaV1,
  esMotivoOriginal,
  esProblemaV1,
  esUrlEvidenciaV1,
  esUuid,
  leerProblema,
  leerRetryAfter,
  rutaDecisiones,
  rutaUrlEvidencia,
  traducirErrorApi,
  traducirErrorDecisionApi,
  validarUrlOriginal,
} from './api-custodia.logica';

/**
 * E10.1/E10.2 — lógica pura del cliente de la API de custodia con dobles tipados (`url_evidencia.v1`,
 * `decision_registrada.v1`, `problema.v1`): rutas, `Retry-After`, fallo cerrado de forma y traducción de
 * códigos del contrato a `API-*` y `DEC-*`. Sin red; datos sintéticos.
 */

const EVIDENCIA = '11111111-1111-4111-8111-111111111111';
const REPORTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const AHORA = Date.parse('2026-09-15T10:00:00Z');

function urlEvidencia(parcial: Partial<UrlEvidenciaV1> = {}): UrlEvidenciaV1 {
  return {
    evidencia_id: EVIDENCIA,
    original: true,
    url: 'https://storage.example.test/originales/firmada?token=sintetico',
    ttl_segundos: 60,
    expira_en: new Date(AHORA + 60_000).toISOString(),
    ...parcial,
  };
}

function decisionRegistrada(parcial: Partial<DecisionRegistradaV1> = {}): DecisionRegistradaV1 {
  return {
    decision_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    reporte_id: REPORTE,
    accion: 'rechazar',
    estado_reporte: 'rechazado',
    creado_en: '2026-09-15T10:00:01Z',
    custodia: { evento_id: 41, secuencia: 7, hash: 'f'.repeat(64) },
    firma: { estado: 'firmada', motivo: null, clave_firma_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', huella: 'ab'.repeat(16) },
    sello: { estado: 'pendiente', sello_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', proveedor: 'opentimestamps', enviado_a_calendario: true },
    ...parcial,
  };
}

describe('motivos del original', () => {
  it('son exactamente los tres del contrato y cada uno tiene etiqueta', () => {
    expect([...MOTIVOS_ORIGINAL]).toEqual(['peritaje_judicial', 'auditoria_custodia', 'investigacion_fraude']);
    for (const m of MOTIVOS_ORIGINAL) expect(ETIQUETA_MOTIVO_ORIGINAL[m].length).toBeGreaterThan(3);
    expect(esMotivoOriginal('auditoria_custodia')).toBe(true);
    expect(esMotivoOriginal('consulta')).toBe(false);
    expect(esMotivoOriginal(null)).toBe(false);
  });
});

describe('rutas y URL', () => {
  it('construirUrl normaliza barras y codifica la query omitiendo vacíos', () => {
    expect(construirUrl('https://api.example.test///', '///v1/salud')).toBe('https://api.example.test/v1/salud');
    expect(construirUrl('https://api.example.test', 'v1/x', { a: 'b c', vacio: '', nulo: null, indefinido: undefined })).toBe(
      'https://api.example.test/v1/x?a=b+c',
    );
  });

  it('rutaUrlEvidencia y rutaDecisiones exigen uuid y no interpolan texto libre', () => {
    expect(rutaUrlEvidencia(EVIDENCIA.toUpperCase(), 'peritaje_judicial')).toBe(`/v1/evidencias/${EVIDENCIA}/url?motivo=peritaje_judicial`);
    expect(rutaDecisiones(REPORTE)).toBe(`/v1/reportes/${REPORTE}/decisiones`);
    expect(() => rutaUrlEvidencia('../admin', 'peritaje_judicial')).toThrow(ErrorApi);
    expect(() => rutaDecisiones('1 or 1=1')).toThrow(ErrorApi);
    expect(esUuid(EVIDENCIA)).toBe(true);
    expect(esUuid(42)).toBe(false);
  });
});

describe('Retry-After y problem+json', () => {
  it('lee segundos, fechas HTTP y acota a 24 h; ignora lo ilegible', () => {
    expect(leerRetryAfter('120')).toBe(120);
    expect(leerRetryAfter(String(RETRY_AFTER_MAXIMO_S * 3))).toBe(RETRY_AFTER_MAXIMO_S);
    expect(leerRetryAfter(new Date(AHORA + 90_000).toUTCString(), AHORA)).toBe(90);
    expect(leerRetryAfter(new Date(AHORA - 90_000).toUTCString(), AHORA)).toBe(0);
    expect(leerRetryAfter('mañana', AHORA)).toBeUndefined();
    expect(leerRetryAfter('   ')).toBeUndefined();
    expect(leerRetryAfter(null)).toBeUndefined();
    expect(leerRetryAfter(undefined)).toBeUndefined();
  });

  it('esProblemaV1 exige type, title, status y code', () => {
    expect(esProblemaV1({ type: 'about:blank', title: 'Prohibido', status: 403, code: 'acceso_denegado' })).toBe(true);
    expect(esProblemaV1({ title: 'Prohibido', status: 403, code: 'acceso_denegado' })).toBe(false);
    expect(esProblemaV1('texto')).toBe(false);
    expect(esProblemaV1([1])).toBe(false);
  });

  it('leerProblema toma el code del contrato, acepta un code suelto y deja vacío lo demás; nunca propaga detail', () => {
    const completo = leerProblema(403, { type: 'about:blank', title: 'Prohibido', status: 403, code: 'acceso_denegado', detail: 'uid 1234' }, null);
    expect(completo).toBeInstanceOf(ErrorApi);
    expect(completo.code).toBe('acceso_denegado');
    expect(completo.status).toBe(403);
    expect(completo.retryAfter).toBeUndefined();
    expect(completo.message).not.toContain('1234');

    const suelto = leerProblema(429, { code: 'limite_ingesta' }, '30');
    expect(suelto.code).toBe('limite_ingesta');
    expect(suelto.retryAfter).toBe(30);

    expect(leerProblema(500, '<html>', undefined).code).toBe('');
    expect(leerProblema(502, null).code).toBe('');
  });
});

describe('url_evidencia.v1: forma, fallo cerrado y revocación', () => {
  it('acepta la forma del tipo generado y rechaza cada desvío', () => {
    expect(esUrlEvidenciaV1(urlEvidencia())).toBe(true);
    expect(esUrlEvidenciaV1(urlEvidencia({ ttl_segundos: 300 }))).toBe(true);
    expect(esUrlEvidenciaV1(null)).toBe(false);
    expect(esUrlEvidenciaV1({ ...urlEvidencia(), evidencia_id: 'no-uuid' })).toBe(false);
    expect(esUrlEvidenciaV1({ ...urlEvidencia(), original: 'true' })).toBe(false);
    expect(esUrlEvidenciaV1({ ...urlEvidencia(), url: 'http' + '://inseguro.example/x' })).toBe(false);
    expect(esUrlEvidenciaV1({ ...urlEvidencia(), ttl_segundos: 45 })).toBe(false);
    expect(esUrlEvidenciaV1({ ...urlEvidencia(), expira_en: 'luego' })).toBe(false);
  });

  it('validarUrlOriginal exige original === true y la misma evidencia (API-FORMA si no)', () => {
    expect(validarUrlOriginal(urlEvidencia(), EVIDENCIA.toUpperCase())).toEqual(urlEvidencia());
    const forma = (cuerpo: unknown) => {
      try {
        validarUrlOriginal(cuerpo, EVIDENCIA);
        return null;
      } catch (e) {
        return e as ErrorApi;
      }
    };
    expect(forma(urlEvidencia({ original: false }))?.code).toBe('respuesta_invalida');
    expect(forma(urlEvidencia({ evidencia_id: '22222222-2222-4222-8222-222222222222' }))?.code).toBe('respuesta_invalida');
    expect(forma({ url: 'https://x' })?.code).toBe('respuesta_invalida');
    expect(forma({ url: 'https://x' })?.status).toBe(200);
  });

  it('calcularRevocacionMs = min(ttl_segundos, expira_en − ahora), nunca negativo', () => {
    expect(calcularRevocacionMs(urlEvidencia(), AHORA)).toBe(60_000);
    expect(calcularRevocacionMs(urlEvidencia({ expira_en: new Date(AHORA + 20_000).toISOString() }), AHORA)).toBe(20_000);
    expect(calcularRevocacionMs(urlEvidencia({ ttl_segundos: 300, expira_en: new Date(AHORA + 600_000).toISOString() }), AHORA)).toBe(300_000);
    expect(calcularRevocacionMs(urlEvidencia({ expira_en: new Date(AHORA - 1_000).toISOString() }), AHORA)).toBe(0);
    expect(calcularRevocacionMs({ ttl_segundos: 60, expira_en: 'ilegible' }, AHORA)).toBe(60_000);
  });
});

describe('decision_registrada.v1: forma', () => {
  it('acepta la respuesta completa con firma pendiente y sello no solicitado', () => {
    expect(esDecisionRegistradaV1(decisionRegistrada())).toBe(true);
    expect(
      esDecisionRegistradaV1(
        decisionRegistrada({
          firma: { estado: 'pendiente', motivo: 'clave_no_registrada', clave_firma_id: null, huella: null },
          sello: { estado: 'no_solicitado', sello_id: null, proveedor: null, enviado_a_calendario: false },
        }),
      ),
    ).toBe(true);
  });

  it('rechaza cada desvío de la forma', () => {
    const base = decisionRegistrada();
    const casos: unknown[] = [
      null,
      { ...base, custodia: null },
      { ...base, firma: 'firmada' },
      { ...base, sello: [] },
      { ...base, decision_id: 'x' },
      { ...base, reporte_id: 'x' },
      { ...base, accion: 'aprobar_todo' },
      { ...base, estado_reporte: 'listo' },
      { ...base, creado_en: 'ayer' },
      { ...base, custodia: { ...base.custodia, evento_id: '41' } },
      { ...base, custodia: { ...base.custodia, secuencia: 7.5 } },
      { ...base, custodia: { ...base.custodia, hash: 'corto' } },
      { ...base, firma: { ...base.firma, estado: 'firmado' } },
      { ...base, firma: { ...base.firma, motivo: 'otro' } },
      { ...base, firma: { ...base.firma, clave_firma_id: 7 } },
      { ...base, firma: { ...base.firma, huella: {} } },
      { ...base, sello: { ...base.sello, estado: 'confirmado' } },
      { ...base, sello: { ...base.sello, sello_id: 1 } },
      { ...base, sello: { ...base.sello, proveedor: 'otro' } },
      { ...base, sello: { ...base.sello, enviado_a_calendario: 'si' } },
    ];
    for (const caso of casos) expect(esDecisionRegistradaV1(caso)).toBe(false);
  });
});

describe('traducirErrorApi (original con motivo)', () => {
  const codigo = (e: unknown) => traducirErrorApi(e).codigo;

  it('traduce por code del contrato', () => {
    expect(codigo(new ErrorApi('acceso_denegado', 403))).toBe('API-ACCESO');
    expect(codigo(new ErrorApi('evidencia_no_encontrada', 404))).toBe('API-SIN-EVIDENCIA');
    expect(codigo(new ErrorApi('motivo_invalido', 422))).toBe('API-MOTIVO');
    expect(codigo(new ErrorApi('token_invalido', 401))).toBe('API-SESION');
    expect(codigo(new ErrorApi('sesion_ausente', 401))).toBe('API-SESION');
    expect(codigo(new ErrorApi('respuesta_invalida', 200))).toBe('API-FORMA');
    expect(codigo(new ErrorApi('descarga_fallida', 403))).toBe('API-DESCARGA');
    expect(codigo(new ErrorApi('red', 0))).toBe('API-RED');
    expect(codigo(new ErrorApi('api_no_configurada', 0))).toBe('API-SIN-CONFIGURAR');
  });

  it('sin code conocido traduce por estado HTTP', () => {
    expect(codigo(new ErrorApi('', 401))).toBe('API-SESION');
    expect(codigo(new ErrorApi('', 403))).toBe('API-ACCESO');
    expect(codigo(new ErrorApi('', 404))).toBe('API-SIN-EVIDENCIA');
    expect(codigo(new ErrorApi('', 422))).toBe('API-MOTIVO');
    expect(codigo(new ErrorApi('', 429, 30))).toBe('API-LIMITE');
    expect(codigo(new ErrorApi('', 502))).toBe('API-SERVIDOR');
    expect(codigo(new ErrorApi('', 418))).toBe('API-DESC');
  });

  it('errores ajenos: fallo de red → API-RED; el resto → API-DESC, sin exponer el texto crudo', () => {
    expect(codigo(new TypeError('Failed to fetch'))).toBe('API-RED');
    expect(codigo(new Error('boom interno'))).toBe('API-DESC');
    expect(traducirErrorApi(new Error('boom interno')).mensaje).not.toContain('boom');
    expect(codigo(undefined)).toBe('API-DESC');
  });
});

describe('traducirErrorDecisionApi (decisión por API)', () => {
  const codigo = (e: unknown) => traducirErrorDecisionApi(e).codigo;

  it('traduce por code del contrato reutilizando los DEC-* existentes', () => {
    expect(codigo(new ErrorApi('decision_no_autorizada', 403))).toBe('DEC-ROL');
    expect(codigo(new ErrorApi('decision_autoevaluacion', 403))).toBe('DEC-AUTOR');
    expect(codigo(new ErrorApi('reporte_no_encontrado', 404))).toBe('DEC-SIN-REPORTE');
    expect(codigo(new ErrorApi('decision_estado_invalido', 409))).toBe('DEC-ESTADO');
    expect(codigo(new ErrorApi('score_desactualizado', 409))).toBe('DEC-SCORE');
    expect(codigo(new ErrorApi('contrato_invalido', 422))).toBe('DEC-CONTRATO');
    expect(codigo(new ErrorApi('decision_solicitud_invalida', 422))).toBe('DEC-CONTRATO');
    expect(codigo(new ErrorApi('decisiones_score', 422))).toBe('DEC-CONTRATO');
    expect(codigo(new ErrorApi('token_invalido', 401))).toBe('DEC-SESION');
    expect(codigo(new ErrorApi('decision_sin_identidad', 401))).toBe('DEC-SESION');
    expect(codigo(new ErrorApi('sesion_ausente', 401))).toBe('DEC-SESION');
    expect(codigo(new ErrorApi('respuesta_invalida', 201))).toBe('DEC-FORMA');
    expect(codigo(new ErrorApi('red', 0))).toBe('DEC-RED');
    expect(codigo(new ErrorApi('api_no_configurada', 0))).toBe('DEC-SIN-API');
  });

  it('sin code conocido traduce por estado HTTP', () => {
    expect(codigo(new ErrorApi('', 401))).toBe('DEC-SESION');
    expect(codigo(new ErrorApi('', 403))).toBe('DEC-ROL');
    expect(codigo(new ErrorApi('', 404))).toBe('DEC-SIN-REPORTE');
    expect(codigo(new ErrorApi('', 409))).toBe('DEC-ESTADO');
    expect(codigo(new ErrorApi('', 422))).toBe('DEC-CONTRATO');
    expect(codigo(new ErrorApi('', 502))).toBe('DEC-SERVIDOR');
    expect(codigo(new ErrorApi('', 418))).toBe('DEC-DESC');
  });

  it('DEC-RED en el canal api no afirma que la decisión no se registró: pide recargar antes de repetir', () => {
    for (const error of [new ErrorApi('red', 0), new TypeError('Failed to fetch')]) {
      const t = traducirErrorDecisionApi(error);
      expect(t).toEqual({ codigo: 'DEC-RED', mensaje: MENSAJE_RED_DECISION_API });
      expect(t.mensaje).toMatch(/No sabemos si la decisión quedó registrada/);
      expect(t.mensaje).toMatch(/recarga el expediente antes de repetirla/);
      expect(t.mensaje).not.toMatch(/no se registró|inténtalo de nuevo/i);
    }
  });

  it('errores ajenos: red → DEC-RED; el resto → DEC-DESC', () => {
    expect(codigo(new TypeError('NetworkError when attempting to fetch resource.'))).toBe('DEC-RED');
    expect(codigo(new Error('otra cosa'))).toBe('DEC-DESC');
    expect(codigo(null)).toBe('DEC-DESC');
  });

  it('ningún mensaje expone códigos internos ni texto técnico', () => {
    const mensajes = [
      ...['acceso_denegado', 'evidencia_no_encontrada', 'motivo_invalido', 'respuesta_invalida', 'red', ''].map((c) => traducirErrorApi(new ErrorApi(c, 500)).mensaje),
      ...['decision_no_autorizada', 'reporte_no_encontrado', 'score_desactualizado', 'contrato_invalido', 'respuesta_invalida', ''].map(
        (c) => traducirErrorDecisionApi(new ErrorApi(c, 500)).mensaje,
      ),
    ];
    for (const m of mensajes) expect(m).not.toMatch(/_|problem\+json|4\d\d|5\d\d|null|undefined/);
  });
});
