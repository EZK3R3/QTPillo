import { TestBed } from '@angular/core/testing';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import { vi } from 'vitest';

import fixtureValido from '@contratos/examples/ingesta_reporte.v1.valido.json';
import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { clasificarErrorStorage, esObjetoExistente } from '../servicios/subida-evidencias.service';
import { clasificarProblema } from './ingesta-api.adapter';
import { IngestaRpcAdapter, aArgumentosCrearReporte } from './ingesta-rpc.adapter';
import {
  ESPERA_LIMITE_MAX_MS,
  ESPERA_LIMITE_MIN_MS,
  ESPERA_LIMITE_RESPALDO_MS,
  CODIGO_EVIDENCIA_NO_SUBIDA,
  ErrorIngesta,
  clasificarErrorIngesta,
  esEvidenciaNoSubida,
  esperaTrasLimite,
  leerRetryAfter,
  leerVentanaMinutos,
  mensajeErrorIngesta,
} from './puerto-ingesta';

const payload = fixtureValido.value as IngestaReporteV1;

describe('aArgumentosCrearReporte (ingesta_reporte.v1 → p_*)', () => {
  it('cada clave del fixture válido pasa a p_<clave> y sha256_servidor = hash_cliente', () => {
    const args = aArgumentosCrearReporte(payload);
    const claves = Object.keys(payload).map((k) => `p_${k}`).sort();
    expect(Object.keys(args).sort()).toEqual(claves);
    expect(args.p_reporte_id).toBe(payload.reporte_id);
    expect(args.p_ubicacion).toEqual(payload.ubicacion);
    expect(args.p_tap).toEqual(payload.tap);
    expect(args.p_origen_captura).toBe('live');
    const evidencias = args.p_evidencias as Record<string, unknown>[];
    expect(evidencias).toHaveLength(payload.evidencias.length);
    payload.evidencias.forEach((e, i) => {
      expect(evidencias[i]).toEqual({ ...e, sha256_servidor: e.hash_cliente });
    });
  });

  it('omite las claves opcionales ausentes para que apliquen los default', () => {
    const minimo: IngestaReporteV1 = {
      reporte_id: payload.reporte_id,
      ubicacion: payload.ubicacion,
      aviso_legal_id: payload.aviso_legal_id,
      consentimiento_hash: payload.consentimiento_hash,
      origen_captura: 'live',
      evidencias: payload.evidencias.slice(0, 1),
    };
    const args = aArgumentosCrearReporte(minimo);
    expect(Object.keys(args).sort()).toEqual(
      ['p_aviso_legal_id', 'p_consentimiento_hash', 'p_evidencias', 'p_origen_captura', 'p_reporte_id', 'p_ubicacion'].sort(),
    );
  });

  it('la exclusión del entrenamiento pasa a p_excluir_fotos_entrenamiento solo cuando es true (false no viaja: default)', () => {
    expect(aArgumentosCrearReporte({ ...payload, excluir_fotos_entrenamiento: true }).p_excluir_fotos_entrenamiento).toBe(true);
    expect('p_excluir_fotos_entrenamiento' in aArgumentosCrearReporte({ ...payload, excluir_fotos_entrenamiento: false })).toBe(false);
    expect('excluir_fotos_entrenamiento' in payload).toBe(false);
    expect('p_excluir_fotos_entrenamiento' in aArgumentosCrearReporte(payload)).toBe(false);
  });
});

function clienteRpc(rpc: ReturnType<typeof vi.fn>, filaVista: { reporte_id: string; estado: string } | null) {
  const maybeSingle = vi.fn(async () => ({ data: filaVista, error: null }));
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return { cliente: { rpc, from }, mocks: { from, select, eq, maybeSingle } };
}

function adaptador(cliente: unknown): IngestaRpcAdapter {
  TestBed.configureTestingModule({
    providers: [IngestaRpcAdapter, { provide: SupabaseService, useValue: { cliente, configurado: true } }],
  });
  return TestBed.inject(IngestaRpcAdapter);
}

describe('IngestaRpcAdapter', () => {
  it('devuelve estado y recibido_en que fija la base', async () => {
    const rpc = vi.fn(async () => ({
      data: [{ reporte_id: payload.reporte_id, estado: 'recibido', recibido_en: '2026-09-14T13:42:09Z' }],
      error: null,
    }));
    const r = await adaptador(clienteRpc(rpc, null).cliente).ingerir(payload);
    expect(rpc).toHaveBeenCalledWith('crear_reporte', aArgumentosCrearReporte(payload));
    expect(r).toEqual({ reporte_id: payload.reporte_id, estado: 'recibido', recibido_en: '2026-09-14T13:42:09Z', ya_recibido: false });
  });

  it('T09 — devuelve el numero_expediente que asigna crear_reporte y pasa los metadatos como p_metadatos_captura', async () => {
    const rpc = vi.fn(async () => ({
      data: [{ reporte_id: payload.reporte_id, estado: 'recibido', recibido_en: '2026-09-14T13:42:09Z', numero_expediente: 'QTP-2026-000123' }],
      error: null,
    }));
    const metadatos = {
      version: 1,
      via: 'camara',
      dispositivo: {},
      camara: { ancho_px: 10, alto_px: 10 },
      exif_escrito: { gps: true },
      campos: { capturado_en: 'camara', ubicacion: 'gps_dispositivo' },
      campos_completados: [],
    } as unknown as NonNullable<IngestaReporteV1['metadatos_captura']>;
    const conMetadatos: IngestaReporteV1 = { ...payload, origen_captura: 'live', metadatos_captura: metadatos };
    const r = await adaptador(clienteRpc(rpc, null).cliente).ingerir(conMetadatos);
    expect(r.numero_expediente).toBe('QTP-2026-000123');
    const args = (rpc.mock.calls[0] as unknown[])[1] as Record<string, unknown>;
    expect(args['p_metadatos_captura']).toEqual(metadatos);
    const { metadatos_captura: _m, ...sinMetadatos } = conMetadatos;
    expect('p_metadatos_captura' in aArgumentosCrearReporte(sinMetadatos)).toBe(false);
  });

  it('23505 (reporte_id repetido) es idempotente: se confirma en v_mis_reportes', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "reportes_pkey"' } }));
    const falso = clienteRpc(rpc, { reporte_id: payload.reporte_id, estado: 'en_analisis' });
    const r = await adaptador(falso.cliente).ingerir(payload);
    expect(falso.mocks.from).toHaveBeenCalledWith('v_mis_reportes');
    expect(falso.mocks.eq).toHaveBeenCalledWith('reporte_id', payload.reporte_id);
    expect(r).toEqual({ reporte_id: payload.reporte_id, estado: 'en_analisis', recibido_en: null, ya_recibido: true });
  });

  it('23505 sin fila visible no se da por recibido', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: '23505', message: 'duplicate' } }));
    await expect(adaptador(clienteRpc(rpc, null).cliente).ingerir(payload)).rejects.toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-DUP' });
  });

  it('el rechazo del trigger de consentimiento es un error tipado, no reintentable', async () => {
    const rpc = vi.fn(async () => ({
      data: null,
      error: { code: 'P0001', message: 'consentimiento_invalido: el hash enviado no corresponde al aviso vigente' },
    }));
    const error = await adaptador(clienteRpc(rpc, null).cliente).ingerir(payload).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorIngesta);
    expect(error).toMatchObject({ tipo: 'consentimiento', codigo: 'ING-CON-HASH', reintentable: false });
    expect((error as ErrorIngesta).mensajeHumano).not.toMatch(/hash|error|[!¡]/i);
  });
});

describe('clasificación de errores', () => {
  it('red, sesión, validación y servidor', () => {
    expect(clasificarErrorIngesta({ code: '', message: 'TypeError: Failed to fetch' }).tipo).toBe('red');
    expect(clasificarErrorIngesta({ code: 'P0001', message: 'sesion_requerida: crear_reporte exige una sesion' }).tipo).toBe('sesion');
    expect(clasificarErrorIngesta({ code: 'PGRST301', message: 'JWT expired' }).tipo).toBe('sesion');
    expect(clasificarErrorIngesta({ code: 'P0001', message: 'evidencias_invalidas: se esperan entre 1 y 3' }).tipo).toBe('validacion');
    expect(clasificarErrorIngesta({ code: '23514', message: 'violates check constraint' }).tipo).toBe('validacion');
    expect(clasificarErrorIngesta({ code: 'XX000', message: 'internal' })).toMatchObject({ tipo: 'servidor', codigo: 'ING-SRV-XX000' });
    expect(new ErrorIngesta('red').mensajeHumano).toBe('Guardado en tu dispositivo. Se enviará cuando haya conexión.');
  });

  it('T10 — metadatos_incoherentes (P0001) y el CHECK del esquema de metadatos (23514) son validación con mensaje propio', () => {
    const incoherentes = clasificarErrorIngesta({ code: 'P0001', message: 'metadatos_incoherentes: via camara no corresponde a origen_captura galeria' });
    expect(incoherentes).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-METADATOS', reintentable: false });
    expect(incoherentes.mensajeHumano).not.toMatch(/via|origen_captura|metadatos_/);
    const esquema = clasificarErrorIngesta({ code: '23514', message: 'new row for relation "reportes" violates check constraint "reportes_metadatos_captura_esquema"' });
    expect(esquema).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-CONTRATO' });
    expect(clasificarErrorIngesta({ code: 'P0001', message: 'aviso_legal_no_vigente: x' }).tipo).toBe('consentimiento');
  });

  it('problem+json de la API', () => {
    expect(clasificarProblema(422, { type: 'https://qtpillo.quipux.com/problemas/consentimiento-invalido' }).tipo).toBe('consentimiento');
    expect(clasificarProblema(401, null).tipo).toBe('sesion');
    expect(clasificarProblema(422, { code: 'evidencias_invalidas' }).tipo).toBe('validacion');
    expect(clasificarProblema(503, null).tipo).toBe('servidor');
  });

  it('el mensaje humano de cada tipo no lleva datos técnicos ni PII; el de límite no menciona eje, máximo ni ventana', () => {
    expect(mensajeErrorIngesta('limite')).toBe(
      'Enviaste muchos reportes en poco tiempo. Tu reporte está guardado en este teléfono y lo enviaremos automáticamente más tarde.',
    );
    expect(new ErrorIngesta('limite').mensajeHumano).toBe(mensajeErrorIngesta('limite'));
    for (const tipo of ['red', 'sesion', 'consentimiento', 'validacion', 'servidor', 'limite'] as const) {
      expect(mensajeErrorIngesta(tipo)).not.toMatch(/\beje\b|por autor|por dispositivo|máximo|maximo|ventana|minutos|P0001|429|error/i);
    }
  });

  it('evidencia_no_subida (P0001 de crear_reporte o 409 de la API) se tipa aparte, sin reintento por backoff', () => {
    const rpc = clasificarErrorIngesta({ code: 'P0001', message: 'evidencia_no_subida: u/r/e.jpg no esta en Storage' });
    expect(rpc).toMatchObject({ tipo: 'validacion', codigo: CODIGO_EVIDENCIA_NO_SUBIDA });
    expect(rpc.reintentable).toBe(false);
    expect(rpc.mensajeHumano).toContain('toma las fotos de nuevo');
    expect(esEvidenciaNoSubida(rpc)).toBe(true);
    expect(esEvidenciaNoSubida(clasificarProblema(409, { code: 'evidencia_no_subida' }))).toBe(true);
    expect(esEvidenciaNoSubida(clasificarErrorIngesta({ code: 'P0001', message: 'metadatos_incoherentes: x' }))).toBe(false);
    expect(esEvidenciaNoSubida(new Error('evidencia_no_subida'))).toBe(false);
  });

  it('Storage: 409/Duplicate al reintentar la misma ruta es éxito; lo demás se tipa', () => {
    expect(esObjetoExistente({ status: 400, statusCode: '409', message: 'The resource already exists' })).toBe(true);
    expect(esObjetoExistente({ status: 409, message: 'Duplicate' })).toBe(true);
    expect(esObjetoExistente({ status: 403, message: 'new row violates row-level security policy' })).toBe(false);
    // El cupo de originales por hora llega como 403 de la RLS del bucket: límite con la ventana, no sesión ni backoff corto.
    const cupo = clasificarErrorStorage({ status: 403, message: 'new row violates row-level security policy' });
    expect(cupo).toMatchObject({ tipo: 'limite', codigo: 'ING-LIM-STO403', limite: { ventana_minutos: 60 } });
    expect(cupo.reintentable).toBe(false);
    expect(esperaTrasLimite(cupo, 0)).toBe(60 * 60_000);
    expect(clasificarErrorStorage({ statusCode: '403', message: 'new row violates row-level security policy' }).tipo).toBe('limite');
    expect(clasificarErrorStorage({ status: 401, message: 'Unauthorized' }).tipo).toBe('sesion');
    expect(clasificarErrorStorage({ status: 400, message: 'jwt expired' }).tipo).toBe('sesion');
    expect(clasificarErrorStorage({ status: 413, message: 'Payload too large' }).tipo).toBe('validacion');
    expect(clasificarErrorStorage({ message: 'Failed to fetch' }).tipo).toBe('red');
    expect(clasificarErrorStorage({ status: 500, message: 'boom' }).tipo).toBe('servidor');
  });
});

/** DA-08 / E9.5 — límite de ingesta: P0001 `limite_ingesta:` (rpc) y 429 `limite_ingesta` (api) → `limite`. */
describe('límite de ingesta (DA-08)', () => {
  const AHORA = Date.parse('2026-09-15T12:00:00Z');
  const MIN = 60_000;

  it('P0001 con prefijo limite_ingesta y details JSON → limite con ventana_minutos, no reintentable por backoff', () => {
    const error = clasificarErrorIngesta({
      code: 'P0001',
      message: 'limite_ingesta: se alcanzo el maximo de reportes por autor en la ventana',
      details: '{"eje": "autor", "ventana_minutos": 60, "maximo": 10}',
    });
    expect(error).toBeInstanceOf(ErrorIngesta);
    expect(error).toMatchObject({ tipo: 'limite', codigo: 'ING-LIM-P0001', reintentable: false, limite: { ventana_minutos: 60 } });
    expect(error.mensajeHumano).toBe(mensajeErrorIngesta('limite'));
    expect(error.mensajeHumano).not.toMatch(/autor|60|ventana|maximo/i);
    expect(esperaTrasLimite(error, AHORA)).toBe(60 * MIN);
  });

  it('P0001 de límite con details ilegibles o sin ventana cae al respaldo de 60 min', () => {
    expect(esperaTrasLimite(clasificarErrorIngesta({ code: 'P0001', message: 'limite_ingesta: x', details: 'no es json' }), AHORA)).toBe(ESPERA_LIMITE_RESPALDO_MS);
    expect(esperaTrasLimite(clasificarErrorIngesta({ code: 'P0001', message: 'limite_ingesta: x', details: '{"eje":"dispositivo"}' }), AHORA)).toBe(ESPERA_LIMITE_RESPALDO_MS);
    expect(esperaTrasLimite(clasificarErrorIngesta({ code: 'P0001', message: 'limite_ingesta: x' }), AHORA)).toBe(ESPERA_LIMITE_RESPALDO_MS);
    expect(leerVentanaMinutos({ ventana_minutos: '30' })).toEqual({ ventana_minutos: 30 });
    expect(leerVentanaMinutos({ ventana_minutos: 0 })).toEqual({});
    expect(leerVentanaMinutos(null)).toEqual({});
  });

  it('esperaTrasLimite se acota a 5 min..24 h para ventana, segundos y fecha', () => {
    const conLimite = (limite: ErrorIngesta['limite']) => new ErrorIngesta('limite', '', undefined, limite);
    expect(esperaTrasLimite(conLimite({ ventana_minutos: 1 }), AHORA)).toBe(ESPERA_LIMITE_MIN_MS);
    expect(esperaTrasLimite(conLimite({ ventana_minutos: 100_000 }), AHORA)).toBe(ESPERA_LIMITE_MAX_MS);
    expect(esperaTrasLimite(conLimite({ espera_ms: 2 * MIN }), AHORA)).toBe(5 * MIN);
    expect(esperaTrasLimite(conLimite({ espera_ms: 15 * MIN }), AHORA)).toBe(15 * MIN);
    expect(esperaTrasLimite(conLimite({ hasta: AHORA + 2 * 60 * MIN }), AHORA)).toBe(120 * MIN);
    expect(esperaTrasLimite(conLimite({ hasta: AHORA - 10 * MIN }), AHORA)).toBe(ESPERA_LIMITE_MIN_MS);
    expect(esperaTrasLimite(conLimite({}), AHORA)).toBe(ESPERA_LIMITE_RESPALDO_MS);
    expect(esperaTrasLimite(new ErrorIngesta('red'), AHORA)).toBe(ESPERA_LIMITE_RESPALDO_MS);
  });

  it('Retry-After en segundos o fecha HTTP; acotada a 24 h; ausente o ilegible → respaldo', () => {
    expect(leerRetryAfter('900', AHORA)).toEqual({ espera_ms: 900_000 });
    expect(leerRetryAfter(' 120 ', AHORA)).toEqual({ espera_ms: 120_000 });
    expect(leerRetryAfter('999999999', AHORA)).toEqual({ espera_ms: ESPERA_LIMITE_MAX_MS });
    expect(leerRetryAfter('Tue, 15 Sep 2026 13:30:00 GMT', AHORA)).toEqual({ hasta: Date.parse('2026-09-15T13:30:00Z') });
    expect(leerRetryAfter('Fri, 15 Sep 2028 13:30:00 GMT', AHORA)).toEqual({ hasta: AHORA + ESPERA_LIMITE_MAX_MS });
    expect(leerRetryAfter(null, AHORA)).toEqual({});
    expect(leerRetryAfter('', AHORA)).toEqual({});
    expect(leerRetryAfter('pronto', AHORA)).toEqual({});
  });

  it('429 problem+json con code limite_ingesta → limite con la espera de Retry-After; sin cabecera, 60 min', () => {
    const conSegundos = clasificarProblema(429, { code: 'limite_ingesta', title: 'Demasiados reportes', detail: 'autor 10/60' }, '900', AHORA);
    expect(conSegundos).toMatchObject({ tipo: 'limite', codigo: 'ING-LIM-429', reintentable: false, limite: { espera_ms: 900_000 } });
    expect(esperaTrasLimite(conSegundos, AHORA)).toBe(15 * MIN);
    expect(conSegundos.mensajeHumano).not.toContain('autor');

    const conFecha = clasificarProblema(429, { code: 'limite_ingesta' }, 'Tue, 15 Sep 2026 12:45:00 GMT', AHORA);
    expect(esperaTrasLimite(conFecha, AHORA)).toBe(45 * MIN);

    const sinCabecera = clasificarProblema(429, { code: 'limite_ingesta' });
    expect(sinCabecera.tipo).toBe('limite');
    expect(esperaTrasLimite(sinCabecera, AHORA)).toBe(ESPERA_LIMITE_RESPALDO_MS);
    expect(esperaTrasLimite(clasificarProblema(429, { code: 'limite_ingesta' }, 'mañana', AHORA), AHORA)).toBe(ESPERA_LIMITE_RESPALDO_MS);
  });

  it('un 429 sin code limite_ingesta o un 503 con ese code no son límite: siguen el camino de servidor', () => {
    expect(clasificarProblema(429, null).tipo).toBe('servidor');
    expect(clasificarProblema(429, { code: 'otro' }, '60').tipo).toBe('servidor');
    expect(clasificarProblema(503, { code: 'limite_ingesta' }, '60').tipo).toBe('servidor');
    expect(clasificarProblema(429, null).reintentable).toBe(true);
  });
});
