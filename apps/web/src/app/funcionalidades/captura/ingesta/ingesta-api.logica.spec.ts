import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import type { ReciboOriginalV1 } from '@contratos/generated/ts/recibo_original.v1';

import fixtureValido from '@contratos/examples/ingesta_reporte.v1.valido.json';
import { ErrorApi } from '../../../compartido/clientes/api-custodia.logica';
import type { EntradaCola } from '../servicios/almacen-cola';
import {
  CABECERA_RECIBOS,
  MARGEN_RECIBO_MS,
  PATRON_NOMBRE,
  RUTA_REPORTES,
  clasificarProblema,
  clasificarProblemaOriginal,
  conRecibo,
  desdeErrorApi,
  esOriginalYaSubido,
  esReciboInvalido,
  esReciboOriginalV1,
  esReporteCreadoV1,
  extensionDe,
  nombreNuevo,
  reciboVigente,
  recibosOrdenados,
  renombrarEvidencia,
  rutaEsperada,
  rutaOriginales,
  sinRecibos,
  yaRenombrada,
} from './ingesta-api.logica';
import { ErrorIngesta, esperaTrasLimite } from './puerto-ingesta';

/** DA-20/DA-21 — lógica pura del adaptador `api`: forma de las respuestas, nombre estable, recibos y traducción de errores. */

const payload = fixtureValido.value as IngestaReporteV1;
const UID = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const AHORA = Date.parse('2026-09-16T12:00:00Z');
const DIA = 24 * 60 * 60_000;
const NOMBRES = ['7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f.jpg', '8d2f3e4a-5b6c-4d7e-9f0a-1b2c3d4e5f60.webp'];

function recibo(ruta: string, extra: Partial<ReciboOriginalV1> = {}): ReciboOriginalV1 {
  return {
    ruta_storage: ruta,
    sha256_servidor: 'e'.repeat(64),
    tamano_bytes: 734_211,
    mime: 'image/jpeg',
    recibo: 'v1.datos.mac',
    expira_en: new Date(AHORA + 7 * DIA).toISOString(),
    ...extra,
  };
}

function entrada(extra: Partial<EntradaCola> = {}): EntradaCola {
  return {
    reporte_id: payload.reporte_id,
    uid: UID,
    payload,
    blobs: payload.evidencias.map((e, i) => ({
      evidencia_id: `e${i}`,
      ruta_storage: e.ruta_storage,
      mime: e.mime,
      blob: new Blob([new Uint8Array(8)], { type: e.mime }),
      subido: false,
    })),
    nombres_objeto: NOMBRES,
    estado: 'enviando',
    intentos: 0,
    ultimo_codigo: null,
    ultimo_tipo: null,
    ultimo_mensaje: null,
    proximo_intento_en: 0,
    creado_en: '2026-09-16T11:59:00Z',
    ...extra,
  };
}

describe('rutas y constantes del contrato', () => {
  it('rutas de la API y cabecera de recibos', () => {
    expect(RUTA_REPORTES).toBe('/v1/reportes');
    expect(rutaOriginales(payload.reporte_id)).toBe(`/v1/reportes/${payload.reporte_id}/originales`);
    expect(CABECERA_RECIBOS).toBe('Qtpillo-Recibos');
    expect(rutaEsperada(UID, payload.reporte_id, NOMBRES[0] ?? '')).toBe(payload.evidencias[0]?.ruta_storage);
    expect(MARGEN_RECIBO_MS).toBe(5 * 60_000);
  });
});

describe('forma de las respuestas (DA-26)', () => {
  it('esReciboOriginalV1 exige ruta <uid>/<reporte_id>/<uuid>.<ext>, sha256, tamaño, MIME, recibo y vencimiento', () => {
    const valido = recibo(payload.evidencias[0]?.ruta_storage ?? '');
    expect(esReciboOriginalV1(valido)).toBe(true);
    expect(esReciboOriginalV1({ ...valido, mime: 'image/webp' })).toBe(true);
    expect(esReciboOriginalV1(null)).toBe(false);
    expect(esReciboOriginalV1([])).toBe(false);
    expect(esReciboOriginalV1({ ...valido, ruta_storage: 'otra/ruta.jpg' })).toBe(false);
    expect(esReciboOriginalV1({ ...valido, sha256_servidor: 'zz' })).toBe(false);
    expect(esReciboOriginalV1({ ...valido, tamano_bytes: 0 })).toBe(false);
    expect(esReciboOriginalV1({ ...valido, tamano_bytes: 1_572_865 })).toBe(false);
    expect(esReciboOriginalV1({ ...valido, tamano_bytes: 1.5 })).toBe(false);
    expect(esReciboOriginalV1({ ...valido, mime: 'image/gif' })).toBe(false);
    expect(esReciboOriginalV1({ ...valido, recibo: '' })).toBe(false);
    expect(esReciboOriginalV1({ ...valido, expira_en: 'mañana' })).toBe(false);
  });

  it('esReporteCreadoV1 exige reporte_id, uno de los diez estados y recibido_en', () => {
    const valido = { reporte_id: payload.reporte_id, estado: 'recibido', recibido_en: '2026-09-16T12:00:01Z' };
    expect(esReporteCreadoV1(valido)).toBe(true);
    expect(esReporteCreadoV1({ ...valido, estado: 'en_analisis' })).toBe(true);
    expect(esReporteCreadoV1({ ...valido, estado: 'inventado' })).toBe(false);
    expect(esReporteCreadoV1({ ...valido, recibido_en: '' })).toBe(false);
    expect(esReporteCreadoV1({ ...valido, reporte_id: 7 })).toBe(false);
    expect(esReporteCreadoV1('texto')).toBe(false);
  });
});

describe('nombre estable (DA-20)', () => {
  it('la extensión sale del MIME; si no es de los cuatro, del nombre actual; si no, jpg', () => {
    expect(extensionDe('image/jpeg')).toBe('jpg');
    expect(extensionDe('image/webp; charset=binary')).toBe('webp');
    expect(extensionDe('image/png')).toBe('png');
    expect(extensionDe('image/heic')).toBe('heic');
    expect(extensionDe('application/octet-stream', 'a.webp')).toBe('webp');
    expect(extensionDe('', 'sinextension')).toBe('jpg');
    expect(extensionDe('')).toBe('jpg');
  });

  it('nombreNuevo es un uuid del cliente con la extensión del MIME y cumple el patrón que admite la API', () => {
    const nombre = nombreNuevo('image/webp', NOMBRES[0]);
    expect(nombre).toMatch(PATRON_NOMBRE);
    expect(nombre.endsWith('.webp')).toBe(true);
    expect(nombre).not.toBe(NOMBRES[0]);
    expect(nombreNuevo('image/jpeg')).not.toBe(nombreNuevo('image/jpeg'));
    for (const n of NOMBRES) expect(n).toMatch(PATRON_NOMBRE);
    expect('foto.jpg').not.toMatch(PATRON_NOMBRE);
    expect(`${'a'.repeat(8)}-aaaa-aaaa-aaaa-${'a'.repeat(12)}.gif`).not.toMatch(PATRON_NOMBRE);
  });
});

describe('recibos en la entrada de la cola', () => {
  const ruta0 = payload.evidencias[0]?.ruta_storage ?? '';
  const ruta1 = payload.evidencias[1]?.ruta_storage ?? '';

  it('reciboVigente exige el mismo orden, el nombre actual y más de 5 min de vigencia', () => {
    const vigente = { orden: 1, nombre: NOMBRES[0] ?? '', recibo: recibo(ruta0) };
    const e = entrada({ recibos: [vigente] });
    expect(reciboVigente(e, 0, AHORA)).toBe(vigente);
    expect(reciboVigente(e, 1, AHORA)).toBeNull();
    expect(reciboVigente(entrada({ recibos: [{ ...vigente, nombre: 'otro.jpg' }] }), 0, AHORA)).toBeNull();
    const casiVencido = { ...vigente, recibo: recibo(ruta0, { expira_en: new Date(AHORA + MARGEN_RECIBO_MS).toISOString() }) };
    expect(reciboVigente(entrada({ recibos: [casiVencido] }), 0, AHORA)).toBeNull();
    const conMargen = { ...vigente, recibo: recibo(ruta0, { expira_en: new Date(AHORA + MARGEN_RECIBO_MS + 1_000).toISOString() }) };
    expect(reciboVigente(entrada({ recibos: [conMargen] }), 0, AHORA)).toBe(conMargen);
    expect(reciboVigente(entrada({ recibos: undefined }), 0, AHORA)).toBeNull();
  });

  it('conRecibo guarda el recibo del orden (reemplazando el anterior) y marca la foto como subida', () => {
    const viejo = { orden: 1, nombre: NOMBRES[0] ?? '', recibo: recibo(ruta0, { recibo: 'viejo' }) };
    const nuevo = recibo(ruta0, { recibo: 'nuevo' });
    const e = conRecibo(entrada({ recibos: [viejo] }), 0, NOMBRES[0] ?? '', nuevo);
    expect(e.recibos).toEqual([{ orden: 1, nombre: NOMBRES[0], recibo: nuevo }]);
    expect(e.blobs.map((b) => b.subido)).toEqual([true, false]);
    expect(e.nombres_objeto).toEqual(NOMBRES);
    expect(e.payload).toBe(payload);
  });

  it('sinRecibos deja la lista vacía y conserva nombres y fotos subidas (misma ruta, re-subida con el mismo nombre)', () => {
    const e = sinRecibos(conRecibo(entrada(), 0, NOMBRES[0] ?? '', recibo(ruta0)));
    expect(e.recibos).toEqual([]);
    expect(e.nombres_objeto).toEqual(NOMBRES);
    expect(e.blobs[0]?.subido).toBe(true);
    expect(e.blobs[0]?.ruta_storage).toBe(ruta0);
  });

  it('renombrarEvidencia cambia nombre, ruta del blob (subido = false) y ruta del payload, y retira su recibo', () => {
    const conAmbos = conRecibo(conRecibo(entrada(), 0, NOMBRES[0] ?? '', recibo(ruta0)), 1, NOMBRES[1] ?? '', recibo(ruta1, { mime: 'image/webp' }));
    const nombre = '11111111-2222-4333-8444-555555555555.jpg';
    const e = renombrarEvidencia(conAmbos, 0, nombre);
    const ruta = `${UID}/${payload.reporte_id}/${nombre}`;
    expect(e.nombres_objeto).toEqual([nombre, NOMBRES[1]]);
    expect(e.blobs[0]).toMatchObject({ ruta_storage: ruta, subido: false, evidencia_id: 'e0' });
    expect(e.blobs[1]).toMatchObject({ ruta_storage: ruta1, subido: true });
    expect(e.payload.evidencias[0]).toMatchObject({ ...payload.evidencias[0], ruta_storage: ruta });
    expect(e.payload.evidencias[1]).toEqual(payload.evidencias[1]);
    expect(e.recibos?.map((r) => r.orden)).toEqual([2]);
    expect(payload.evidencias[0]?.ruta_storage).toBe(ruta0); // el payload original no se muta
  });

  it('renombrarEvidencia deja la foto en renombradas (una vez, en orden) y yaRenombrada lo consulta', () => {
    const inicial = entrada();
    expect(yaRenombrada(inicial, 0)).toBe(false);
    const primera = renombrarEvidencia(inicial, 1, nombreNuevo('image/webp'));
    expect(primera.renombradas).toEqual([2]);
    expect(yaRenombrada(primera, 1)).toBe(true);
    expect(yaRenombrada(primera, 0)).toBe(false);
    const ambas = renombrarEvidencia(renombrarEvidencia(primera, 0, nombreNuevo('image/jpeg')), 1, nombreNuevo('image/webp'));
    expect(ambas.renombradas).toEqual([1, 2]);
    expect(inicial.renombradas).toBeUndefined();
  });

  it('recibosOrdenados devuelve un recibo por foto en su orden o null si falta alguno con el nombre actual', () => {
    expect(recibosOrdenados(entrada())).toBeNull();
    const uno = conRecibo(entrada(), 0, NOMBRES[0] ?? '', recibo(ruta0, { recibo: 'r1' }));
    expect(recibosOrdenados(uno)).toBeNull();
    const ambos = conRecibo(uno, 1, NOMBRES[1] ?? '', recibo(ruta1, { recibo: 'r2', mime: 'image/webp' }));
    expect(recibosOrdenados(ambos)).toEqual(['r1', 'r2']);
    expect(recibosOrdenados(renombrarEvidencia(ambos, 1, nombreNuevo('image/webp')))).toBeNull();
  });

  it('una entrada guardada sin nombres_objeto deriva los nombres de las rutas del payload', () => {
    const sinNombres = entrada({ nombres_objeto: undefined });
    expect(reciboVigente(sinNombres, 0, AHORA)).toBeNull();
    const e = conRecibo(sinNombres, 0, NOMBRES[0] ?? '', recibo(ruta0));
    expect(e.nombres_objeto).toEqual(NOMBRES);
    expect(recibosOrdenados(conRecibo(e, 1, NOMBRES[1] ?? '', recibo(ruta1, { mime: 'image/webp' })))).toHaveLength(2);
  });
});

describe('traducción de errores de la API', () => {
  it('clasificarProblema: 429 limite_ingesta → limite con Retry-After; 422 recibo_original_invalido → ING-VAL-RECIBO', () => {
    const limite = clasificarProblema(429, { code: 'limite_ingesta' }, '900', AHORA);
    expect(limite).toMatchObject({ tipo: 'limite', codigo: 'ING-LIM-429', limite: { espera_ms: 900_000 } });
    expect(esperaTrasLimite(limite, AHORA)).toBe(15 * 60_000);
    const recibos = clasificarProblema(422, { code: 'recibo_original_invalido', detail: 'motivo: vencido' });
    expect(recibos).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-RECIBO', reintentable: false });
    expect(esReciboInvalido(recibos)).toBe(true);
    expect(esReciboInvalido(new ErrorIngesta('validacion', '422'))).toBe(false);
    expect(recibos.mensajeHumano).not.toContain('vencido');
    expect(clasificarProblema(422, { code: 'consentimiento_invalido' }).tipo).toBe('consentimiento');
    expect(clasificarProblema(413, { code: 'cuerpo_demasiado_grande' })).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-413', reintentable: false });
    // El 409 lo resuelve el adaptador (confirmación en v_mis_reportes) antes de clasificar; suelto, se reintenta.
    expect(clasificarProblema(409, { code: 'reporte_ya_recibido' })).toMatchObject({ tipo: 'servidor', reintentable: true });
    expect(clasificarProblema(502, { code: 'base_datos_no_disponible' })).toMatchObject({ tipo: 'servidor', reintentable: true });
  });

  it('clasificarProblemaOriginal: definitivos 403 ruta_ajena, 409 repetido, 400/413/415/422; 502 reintentable por tipo', () => {
    expect(clasificarProblemaOriginal(403, { code: 'ruta_ajena' })).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-RUTA-AJENA', reintentable: false });
    expect(clasificarProblemaOriginal(409, { code: 'original_ya_subido' })).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-ORIGINAL' });
    expect(clasificarProblemaOriginal(400, { code: 'contrato_invalido' })).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-400' });
    expect(clasificarProblemaOriginal(413, { code: 'original_demasiado_grande' })).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-413' });
    expect(clasificarProblemaOriginal(415, { code: 'mime_no_permitido' })).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-415' });
    expect(clasificarProblemaOriginal(422, null)).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-422' });
    expect(clasificarProblemaOriginal(502, { code: 'storage_no_disponible' })).toMatchObject({ tipo: 'servidor', codigo: 'ING-SRV-STORAGE', reintentable: true });
    expect(clasificarProblemaOriginal(502, { code: 'auditoria_no_disponible' })).toMatchObject({ tipo: 'servidor', codigo: 'ING-SRV-AUDITORIA', reintentable: true });
    // Un 403 sin code de ruta ajena sigue siendo un problema de sesión (reintentable); un 429 llega a limite.
    expect(clasificarProblemaOriginal(403, { code: 'token_invalido' })).toMatchObject({ tipo: 'sesion', reintentable: true });
    expect(clasificarProblemaOriginal(401, null).tipo).toBe('sesion');
    expect(clasificarProblemaOriginal(429, { code: 'limite_ingesta' }, '60', AHORA)).toMatchObject({ tipo: 'limite', limite: { espera_ms: 60_000 } });
  });

  it('desdeErrorApi: códigos sintéticos del cliente y paso del estado, code y Retry-After al clasificador que toque', () => {
    expect(desdeErrorApi(new ErrorApi('red', 0))).toMatchObject({ tipo: 'red', reintentable: true });
    expect(desdeErrorApi(new ErrorApi('sesion_ausente', 401))).toMatchObject({ tipo: 'sesion', codigo: 'ING-SES-TOKEN' });
    expect(desdeErrorApi(new ErrorApi('api_no_configurada', 0))).toMatchObject({ tipo: 'servidor', codigo: 'ING-SRV-SIN-API' });
    expect(desdeErrorApi(new ErrorApi('respuesta_invalida', 201))).toMatchObject({ tipo: 'servidor', codigo: 'ING-SRV-FORMA' });
    expect(desdeErrorApi(new ErrorApi('limite_ingesta', 429, 900), AHORA)).toMatchObject({ tipo: 'limite', codigo: 'ING-LIM-429', limite: { espera_ms: 900_000 } });
    expect(desdeErrorApi(new ErrorApi('ruta_ajena', 403), AHORA, true).codigo).toBe('ING-VAL-RUTA-AJENA');
    expect(desdeErrorApi(new ErrorApi('ruta_ajena', 403), AHORA, false).tipo).toBe('sesion');
    expect(desdeErrorApi(new ErrorApi('storage_no_disponible', 502), AHORA, true).codigo).toBe('ING-SRV-STORAGE');
    expect(desdeErrorApi(new ErrorApi('recibo_original_invalido', 422), AHORA).codigo).toBe('ING-VAL-RECIBO');
    const propio = new ErrorIngesta('validacion', 'RUTA');
    expect(desdeErrorApi(propio)).toBe(propio);
    expect(desdeErrorApi(new TypeError('Failed to fetch')).tipo).toBe('red');
    expect(esOriginalYaSubido(new ErrorApi('original_ya_subido', 409))).toBe(true);
    expect(esOriginalYaSubido(new ErrorApi('reporte_ya_recibido', 409))).toBe(false);
    expect(esOriginalYaSubido(new ErrorIngesta('validacion', 'ORIGINAL'))).toBe(false);
  });
});
