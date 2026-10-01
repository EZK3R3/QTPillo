import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import { vi } from 'vitest';

import fixtureValido from '@contratos/examples/ingesta_reporte.v1.valido.json';
import { SesionService } from '../../../compartido/clientes/sesion.service';
import { ErrorIngesta, PUERTO_INGESTA, mensajeErrorIngesta, type PuertoIngesta } from '../ingesta/puerto-ingesta';
import { ALMACEN_COLA, AlmacenColaMemoria, nombresObjetoDe, type EntradaCola } from './almacen-cola';
import {
  CODIGO_OTRA_SESION,
  ColaOfflineService,
  EJECUTOR_EXCLUSIVO,
  FABRICA_CANAL_COLA,
  RELOJ_COLA,
  ejecutorPorDefecto,
  esperaPorLimite,
  reestampar,
} from './cola-offline.service';
import { SubidaEvidenciasService } from './subida-evidencias.service';

/**
 * P-01 — reconsentimiento. Al aceptar el aviso vigente, o al abrir la captura con él ya aceptado, cada entrada de la
 * sesión actual que lleve otro aviso se reestampa con él: la rechazada por consentimiento vuelve a `pendiente` sin
 * espera y las demás solo cambian el payload. Nunca las de otra sesión (el consentimiento es personal), ni la que se
 * está enviando, ni la que ya lleva el par aceptado. La reestampa usa el ejecutor real (en jsdom no hay Web Locks: el
 * cerrojo del módulo) y espera a que se libere, así que ni pisa un envío ni un envío la pisa. Datos sintéticos.
 */

const UID = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const OTRO = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const base = fixtureValido.value as IngestaReporteV1;
/** El par del ejemplo del contrato hace de aviso anterior. */
const ANTERIOR = { aviso_legal_id: base.aviso_legal_id, consentimiento_hash: base.consentimiento_hash };
const VIGENTE = { aviso_legal_id: '0e2e0000-0000-4000-8000-0000000000a2', consentimiento_hash: 'c'.repeat(64) };
const AHORA = 1_000_000;
const MIN = 60_000;

let creadas = 0;

/** Entrada como la deja `encolar` (con `nombres_objeto`, que el almacén completa al leer). */
function entrada(id: string, parcial: Partial<EntradaCola> = {}): EntradaCola {
  creadas++;
  return {
    reporte_id: id,
    uid: UID,
    payload: { ...base, reporte_id: id },
    nombres_objeto: nombresObjetoDe(base),
    blobs: [{ evidencia_id: `${id}-e`, ruta_storage: `${UID}/${id}/e.jpg`, mime: 'image/jpeg', blob: new Blob([new Uint8Array(4)]), subido: true }],
    estado: 'pendiente',
    intentos: 0,
    ultimo_codigo: null,
    ultimo_tipo: null,
    ultimo_mensaje: null,
    proximo_intento_en: 0,
    creado_en: new Date(Date.UTC(2026, 8, 27, 12, 0, creadas)).toISOString(),
    ...parcial,
  };
}

const rechazadaPorConsentimiento = (id: string, parcial: Partial<EntradaCola> = {}) =>
  entrada(id, {
    estado: 'error',
    intentos: 1,
    ultimo_codigo: 'ING-CON-AVISO',
    ultimo_tipo: 'consentimiento',
    ultimo_mensaje: mensajeErrorIngesta('consentimiento'),
    proximo_intento_en: AHORA + 2_000,
    ...parcial,
  });

const conPar = (par: typeof VIGENTE) => ({ payload: { ...base, ...par } });

function configurar(op: { ingerir?: PuertoIngesta['ingerir']; uid?: string | null } = {}) {
  const almacen = new AlmacenColaMemoria();
  const uid = signal<string | null>(op.uid === undefined ? UID : op.uid);
  const ingerir = vi.fn(
    op.ingerir ??
      (async (p: IngestaReporteV1) => ({ reporte_id: p.reporte_id, estado: 'recibido' as const, recibido_en: '2026-09-27T12:00:01Z', ya_recibido: false })),
  );
  TestBed.configureTestingModule({
    providers: [
      ColaOfflineService,
      { provide: ALMACEN_COLA, useValue: almacen },
      { provide: PUERTO_INGESTA, useValue: { ingerir } },
      { provide: SubidaEvidenciasService, useValue: { subir: vi.fn(async () => 'subido' as const) } },
      { provide: SesionService, useValue: { uid, listo: async () => undefined } },
      { provide: FABRICA_CANAL_COLA, useValue: null },
      { provide: RELOJ_COLA, useValue: () => AHORA },
      { provide: EJECUTOR_EXCLUSIVO, useValue: ejecutorPorDefecto },
    ],
  });
  return { cola: TestBed.inject(ColaOfflineService), almacen, ingerir, uid };
}

describe('reestampar (lógica pura)', () => {
  it('rechazada por consentimiento con otro aviso: vuelve a pendiente sin espera, con el aviso aceptado y sus intentos', () => {
    const r = reestampar(rechazadaPorConsentimiento('a'), UID, VIGENTE.aviso_legal_id, VIGENTE.consentimiento_hash);
    expect(r).toMatchObject({ estado: 'pendiente', intentos: 1, ultimo_codigo: null, ultimo_tipo: null, ultimo_mensaje: null, proximo_intento_en: 0 });
    expect(r?.payload).toEqual({ ...base, reporte_id: 'a', ...VIGENTE });
  });

  it('pendiente por red, en espera por límite o rechazada por otro motivo: solo cambia el payload', () => {
    for (const original of [
      entrada('red', { intentos: 2, ultimo_codigo: 'ING-RED', ultimo_tipo: 'red', ultimo_mensaje: mensajeErrorIngesta('red'), proximo_intento_en: AHORA + 4_000 }),
      entrada('limite', { intentos: 1, ultimo_codigo: 'ING-LIM-429', ultimo_tipo: 'limite', ultimo_mensaje: mensajeErrorIngesta('limite'), proximo_intento_en: AHORA + 15 * MIN }),
      entrada('validacion', { estado: 'error', intentos: 1, ultimo_codigo: 'ING-VAL-RUTA', ultimo_tipo: 'validacion', ultimo_mensaje: 'x' }),
    ]) {
      const r = reestampar(original, UID, VIGENTE.aviso_legal_id, VIGENTE.consentimiento_hash);
      expect(r, original.reporte_id).toEqual({ ...original, payload: { ...original.payload, ...VIGENTE } });
    }
    const limite = entrada('limite', { ultimo_tipo: 'limite', proximo_intento_en: AHORA + 15 * MIN });
    const reestampada = reestampar(limite, UID, VIGENTE.aviso_legal_id, VIGENTE.consentimiento_hash);
    expect(reestampada && esperaPorLimite(reestampada)).toBe(true);
  });

  it('RD-02: una entrada sin elección toma «excluir» del aviso que se acepta; la que ya la lleva la conserva', () => {
    const { aviso_legal_id: id, consentimiento_hash: hash } = VIGENTE;
    expect(reestampar(entrada('sin-eleccion'), UID, id, hash, true)?.payload.excluir_fotos_entrenamiento).toBe(true);
    expect(reestampar(entrada('sin-eleccion'), UID, id, hash, false)?.payload).not.toHaveProperty('excluir_fotos_entrenamiento');
    const conEleccion = entrada('con-eleccion');
    const incluida = { ...conEleccion, payload: { ...conEleccion.payload, excluir_fotos_entrenamiento: false } };
    expect(reestampar(incluida, UID, id, hash, true)?.payload.excluir_fotos_entrenamiento).toBe(false);
  });

  it('no cambia la de otra sesión, la que se está enviando ni la que ya lleva el par aceptado (aunque esté rechazada)', () => {
    const { aviso_legal_id: id, consentimiento_hash: hash } = VIGENTE;
    expect(reestampar(entrada('otra', { uid: OTRO }), UID, id, hash)).toBeNull();
    expect(reestampar(entrada('marcada', { uid: OTRO, estado: 'error', ultimo_codigo: CODIGO_OTRA_SESION }), UID, id, hash)).toBeNull();
    expect(reestampar(entrada('enviando', { estado: 'enviando' }), UID, id, hash)).toBeNull();
    expect(reestampar(entrada('igual', conPar(VIGENTE)), UID, id, hash)).toBeNull();
    expect(reestampar(rechazadaPorConsentimiento('igual-rechazada', conPar(VIGENTE)), UID, id, hash)).toBeNull();
    // Basta con que cambie una de las dos mitades del par.
    expect(reestampar(entrada('mismo-aviso', conPar({ ...VIGENTE, consentimiento_hash: 'd'.repeat(64) })), UID, id, hash)).not.toBeNull();
  });
});

describe('ColaOfflineService.reconsentir (P-01)', () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'locks');
  beforeEach(() => Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined }));
  afterEach(() => {
    if (descriptor) Object.defineProperty(navigator, 'locks', descriptor);
    else delete (navigator as unknown as Record<string, unknown>)['locks'];
    vi.restoreAllMocks();
  });

  it('reestampa toda entrada de la sesión que lleve otro aviso, deja intactas las demás y devuelve cuántas cambió', async () => {
    const f = configurar();
    const red = entrada('red', { intentos: 2, ultimo_codigo: 'ING-RED', ultimo_tipo: 'red', ultimo_mensaje: mensajeErrorIngesta('red'), proximo_intento_en: AHORA + 4_000 });
    const limite = entrada('limite', { intentos: 1, ultimo_codigo: 'ING-LIM-429', ultimo_tipo: 'limite', ultimo_mensaje: mensajeErrorIngesta('limite'), proximo_intento_en: AHORA + 15 * MIN });
    const intactas = [
      entrada('otra-sesion', { uid: OTRO }),
      rechazadaPorConsentimiento('mismo-par', conPar(VIGENTE)),
      entrada('enviando', { estado: 'enviando' }),
    ];
    for (const e of [rechazadaPorConsentimiento('bloqueada'), red, limite, ...intactas]) await f.almacen.guardar(e);

    expect(await f.cola.reconsentir(VIGENTE.aviso_legal_id, VIGENTE.consentimiento_hash)).toBe(3);

    expect(await f.almacen.obtener('bloqueada')).toMatchObject({ estado: 'pendiente', ultimo_tipo: null, proximo_intento_en: 0, payload: expect.objectContaining(VIGENTE) });
    expect(await f.almacen.obtener('red')).toEqual({ ...red, payload: { ...red.payload, ...VIGENTE } });
    expect(await f.almacen.obtener('limite')).toEqual({ ...limite, payload: { ...limite.payload, ...VIGENTE } });
    for (const e of intactas) expect(await f.almacen.obtener(e.reporte_id), e.reporte_id).toEqual(e);
    expect(f.cola.pendientes()).toBe(6);
    expect(f.cola.enEsperaPorLimite().map((e) => e.reporte_id)).toEqual(['limite']);
    expect(f.ingerir).not.toHaveBeenCalled();

    // Aplicarla de nuevo no cambia nada.
    expect(await f.cola.reconsentir(VIGENTE.aviso_legal_id, VIGENTE.consentimiento_hash)).toBe(0);
  });

  it('sin sesión no reestampa nada', async () => {
    const f = configurar({ uid: null });
    const bloqueada = rechazadaPorConsentimiento('bloqueada');
    await f.almacen.guardar(bloqueada);
    expect(await f.cola.reconsentir(VIGENTE.aviso_legal_id, VIGENTE.consentimiento_hash)).toBe(0);
    expect(await f.almacen.obtener('bloqueada')).toEqual(bloqueada);
  });

  it('espera al envío en curso: la entrada que se envía queda intacta y, si la base rechaza su consentimiento, se reestampa al terminar', async () => {
    let soltar: () => void = () => undefined;
    const retenido = new Promise<void>((ok) => (soltar = ok));
    const f = configurar({
      ingerir: async (p) => {
        if (p.consentimiento_hash !== VIGENTE.consentimiento_hash) {
          await retenido;
          throw new ErrorIngesta('consentimiento', 'AVISO');
        }
        return { reporte_id: p.reporte_id, estado: 'recibido', recibido_en: '2026-09-27T12:00:02Z', ya_recibido: false };
      },
    });
    await f.almacen.guardar(entrada('r1'));

    const envio = f.cola.procesar();
    await vi.waitFor(async () => expect((await f.almacen.obtener('r1'))?.estado).toBe('enviando'));
    const reestampa = f.cola.reconsentir(VIGENTE.aviso_legal_id, VIGENTE.consentimiento_hash);
    await new Promise((ok) => setTimeout(ok, 20));
    expect(await f.almacen.obtener('r1')).toMatchObject({ estado: 'enviando', payload: expect.objectContaining(ANTERIOR) });

    soltar();
    expect((await envio).errores.map((e) => e.error.codigo)).toEqual(['ING-CON-AVISO']);
    expect(await reestampa).toBe(1);
    expect(await f.almacen.obtener('r1')).toMatchObject({ estado: 'pendiente', intentos: 1, ultimo_tipo: null, proximo_intento_en: 0, payload: expect.objectContaining(VIGENTE) });

    const segundo = await f.cola.procesar({ ignorarEspera: true });
    expect(segundo.enviados.map((r) => r.reporte_id)).toEqual(['r1']);
    expect(f.ingerir.mock.calls.map(([p]) => p.consentimiento_hash)).toEqual([ANTERIOR.consentimiento_hash, VIGENTE.consentimiento_hash]);
    expect(await f.almacen.listar()).toEqual([]);
  });

  it('un envío que llega mientras se reestampa no corre (cerrojo tomado); el siguiente sale con el aviso vigente', async () => {
    const f = configurar();
    await f.almacen.guardar(rechazadaPorConsentimiento('r1'));
    let soltar: () => void = () => undefined;
    const retenido = new Promise<void>((ok) => (soltar = ok));
    const guardar = f.almacen.guardar.bind(f.almacen);
    const espia = vi.spyOn(f.almacen, 'guardar').mockImplementationOnce(async (e) => {
      await retenido;
      await guardar(e);
    });

    const reestampa = f.cola.reconsentir(VIGENTE.aviso_legal_id, VIGENTE.consentimiento_hash);
    await vi.waitFor(() => expect(espia).toHaveBeenCalledTimes(1));
    const durante = await f.cola.procesar({ ignorarEspera: true });
    expect(durante).toMatchObject({ ejecutado: false, enviados: [], errores: [] });
    expect(f.ingerir).not.toHaveBeenCalled();

    soltar();
    expect(await reestampa).toBe(1);
    const despues = await f.cola.procesar({ ignorarEspera: true });
    expect(despues.enviados.map((r) => r.reporte_id)).toEqual(['r1']);
    expect(f.ingerir).toHaveBeenCalledWith(expect.objectContaining(VIGENTE));
    expect(await f.almacen.listar()).toEqual([]);
  });
});
