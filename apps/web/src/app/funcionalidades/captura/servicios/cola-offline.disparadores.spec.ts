import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import { vi } from 'vitest';

import fixtureValido from '@contratos/examples/ingesta_reporte.v1.valido.json';
import { SesionService } from '../../../compartido/clientes/sesion.service';
import { ALEATORIO_RED } from '../../../compartido/clientes/sondeo';
import { ErrorIngesta, PUERTO_INGESTA } from '../ingesta/puerto-ingesta';
import { ALMACEN_COLA, AlmacenColaMemoria } from './almacen-cola';
import {
  ColaOfflineService,
  EJECUTOR_EXCLUSIVO,
  FABRICA_CANAL_COLA,
  ESPERA_AL_CONECTAR_MAX_MS,
  RELOJ_COLA,
  calcularEspera,
  ejecutorPorDefecto,
  type CanalCola,
  type EjecutorExclusivo,
} from './cola-offline.service';
import { SubidaEvidenciasService } from './subida-evidencias.service';

/**
 * E6 — disparadores de la cola del dispositivo: primer intento al iniciar, reintento al recuperar la
 * conexión (sin esperar el backoff), al volver a la pestaña y por temporizador; aviso entre pestañas y
 * exclusión de envíos concurrentes. Cada reintento reusa el mismo reporte_id y las mismas rutas.
 */

const UID = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const base = fixtureValido.value as IngestaReporteV1;

function entradaNueva(reporteId = base.reporte_id) {
  const blobs = base.evidencias.map((e, i) => ({
    evidencia_id: `e${i}`,
    ruta_storage: e.ruta_storage.replace(base.reporte_id, reporteId),
    mime: e.mime,
    blob: new Blob([new Uint8Array(8)], { type: e.mime }),
    subido: false,
  }));
  return { reporte_id: reporteId, uid: UID, payload: { ...base, reporte_id: reporteId }, blobs };
}

class CanalFalso implements CanalCola {
  onmessage: ((evento: MessageEvent) => void) | null = null;
  readonly enviados: unknown[] = [];
  cerrado = false;
  postMessage(mensaje: unknown): void {
    this.enviados.push(mensaje);
  }
  close(): void {
    this.cerrado = true;
  }
}

function configurar(op: { conexion?: () => boolean; canal?: CanalFalso } = {}) {
  const almacen = new AlmacenColaMemoria();
  let reloj = 1_000_000;
  // Azar al máximo por defecto: cada espera de backoff es exactamente su techo (`calcularEspera`).
  let azar = 1;
  const conexion = op.conexion ?? (() => true);
  const rutasSubidas: string[] = [];
  const subir = vi.fn(async (ruta: string) => {
    if (!conexion()) throw new ErrorIngesta('red');
    rutasSubidas.push(ruta);
    return 'subido' as const;
  });
  const ingerir = vi.fn(async (p: IngestaReporteV1) => ({
    reporte_id: p.reporte_id,
    estado: 'recibido' as const,
    recibido_en: '2026-09-14T13:42:09Z',
    ya_recibido: false,
  }));
  const canal = op.canal;
  TestBed.configureTestingModule({
    providers: [
      ColaOfflineService,
      { provide: ALMACEN_COLA, useValue: almacen },
      { provide: PUERTO_INGESTA, useValue: { ingerir } },
      { provide: SubidaEvidenciasService, useValue: { subir } },
      { provide: SesionService, useValue: { uid: signal(UID), listo: async () => undefined } },
      { provide: FABRICA_CANAL_COLA, useValue: canal ? () => canal : null },
      { provide: RELOJ_COLA, useValue: () => reloj },
      { provide: ALEATORIO_RED, useValue: () => azar },
      { provide: EJECUTOR_EXCLUSIVO, useValue: (async (_n, tarea) => (await tarea(), true)) as EjecutorExclusivo },
    ],
  });
  return {
    cola: TestBed.inject(ColaOfflineService),
    almacen,
    subir,
    ingerir,
    rutasSubidas,
    avanzar: (ms: number) => (reloj += ms),
    fijarAzar: (valor: number) => (azar = valor),
  };
}

/** Deja correr las promesas pendientes (almacén en memoria) sin mover los temporizadores simulados. */
async function asentar(): Promise<void> {
  for (let i = 0; i < 10; i++) await vi.advanceTimersByTimeAsync(0);
}

describe('ColaOfflineService — disparadores', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('iniciar hace un primer intento con lo que quedó guardado en el dispositivo', async () => {
    const f = configurar();
    await f.cola.encolar(entradaNueva());
    expect(f.ingerir).not.toHaveBeenCalled();
    f.cola.iniciar();
    await vi.waitFor(() => expect(f.ingerir).toHaveBeenCalledTimes(1));
    await vi.waitFor(async () => expect(await f.almacen.listar()).toEqual([]));
  });

  it('al volver la conexión (evento online) reintenta sin esperar el backoff, con el mismo reporte_id y las mismas rutas', async () => {
    let enLinea = false;
    const f = configurar({ conexion: () => enLinea });
    await f.cola.encolar(entradaNueva());
    f.cola.iniciar();
    await vi.waitFor(async () => expect((await f.almacen.listar())[0]).toMatchObject({ estado: 'pendiente', intentos: 1, ultimo_tipo: 'red' }));
    expect(f.ingerir).not.toHaveBeenCalled();

    enLinea = true;
    // Sin azar el reintento sale de inmediato; el azar al conectar tiene su propia prueba.
    f.fijarAzar(0);
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(f.ingerir).toHaveBeenCalledTimes(1));
    expect(f.ingerir.mock.calls[0]?.[0].reporte_id).toBe(base.reporte_id);
    expect(f.rutasSubidas).toEqual(entradaNueva().blobs.map((b) => b.ruta_storage));
    await vi.waitFor(async () => expect(await f.almacen.listar()).toEqual([]));
  });

  it('al volver la conexión espera un azar de hasta ESPERA_AL_CONECTAR_MAX_MS; varios eventos seguidos dan un solo envío', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let enLinea = false;
    const f = configurar({ conexion: () => enLinea });
    await f.cola.encolar(entradaNueva());
    f.cola.iniciar();
    await asentar();
    expect(f.ingerir).not.toHaveBeenCalled();

    enLinea = true;
    f.fijarAzar(0.5);
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(ESPERA_AL_CONECTAR_MAX_MS / 2 - 1);
    expect(f.ingerir).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await asentar();
    expect(f.ingerir).toHaveBeenCalledTimes(1);
    expect(await f.almacen.listar()).toEqual([]);
  });

  it('volver a la pestaña reintenta respetando el backoff', async () => {
    let enLinea = false;
    const f = configurar({ conexion: () => enLinea });
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    await f.cola.encolar(entradaNueva());
    await f.cola.procesar();
    f.cola.iniciar();
    await vi.waitFor(() => expect(f.subir).toHaveBeenCalled());
    enLinea = true;

    document.dispatchEvent(new Event('visibilitychange'));
    await f.cola.procesar();
    expect(f.ingerir).not.toHaveBeenCalled();

    f.avanzar(calcularEspera(2));
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(f.ingerir).toHaveBeenCalledTimes(1));
  });

  it('el temporizador de backoff reintenta solo cuando vence la espera', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let enLinea = false;
    const f = configurar({ conexion: () => enLinea });
    await f.cola.encolar(entradaNueva());
    f.cola.iniciar();
    await asentar();
    expect(f.subir).toHaveBeenCalledTimes(1);
    expect(f.ingerir).not.toHaveBeenCalled();

    enLinea = true;
    await vi.advanceTimersByTimeAsync(calcularEspera(1) - 100);
    expect(f.ingerir).not.toHaveBeenCalled();

    f.avanzar(calcularEspera(1));
    await vi.advanceTimersByTimeAsync(100);
    await asentar();
    expect(f.ingerir).toHaveBeenCalledTimes(1);
    expect(await f.almacen.listar()).toEqual([]);
  });

  it('avisa a las otras pestañas al guardar y relee la cola cuando otra avisa; al destruirse cierra el canal', async () => {
    const canal = new CanalFalso();
    const f = configurar({ canal });
    await f.cola.encolar(entradaNueva());
    expect(canal.enviados).toContain('cambio');
    expect(f.cola.pendientes()).toBe(1);

    const [guardada] = await f.almacen.listar();
    if (!guardada) throw new Error('sin entrada');
    await f.almacen.guardar({ ...guardada, reporte_id: '9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f', creado_en: '2026-09-14T13:50:00.000Z' });
    expect(f.cola.pendientes()).toBe(1);
    canal.onmessage?.(new MessageEvent('message', { data: 'cambio' }));
    await vi.waitFor(() => expect(f.cola.pendientes()).toBe(2));

    TestBed.resetTestingModule();
    expect(canal.cerrado).toBe(true);
  });

  it('al destruirse deja de escuchar la conexión', async () => {
    const f = configurar();
    f.cola.iniciar();
    await vi.waitFor(() => expect(f.cola.procesando()).toBe(false));
    const procesar = vi.spyOn(f.cola, 'procesar');
    TestBed.resetTestingModule();
    window.dispatchEvent(new Event('online'));
    expect(procesar).not.toHaveBeenCalled();
  });
});

describe('ejecutorPorDefecto (un solo envío a la vez)', () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'locks');
  afterEach(() => {
    if (descriptor) Object.defineProperty(navigator, 'locks', descriptor);
    else delete (navigator as unknown as Record<string, unknown>)['locks'];
  });

  it('sin Web Locks usa un cerrojo de la pestaña: una segunda ejecución concurrente no corre', async () => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    let liberar: () => void = () => undefined;
    const tarea = vi.fn(() => new Promise<void>((ok) => (liberar = ok)));
    const primera = ejecutorPorDefecto('qtpillo-prueba', tarea);
    const otra = vi.fn(async () => undefined);
    expect(await ejecutorPorDefecto('qtpillo-prueba', otra)).toBe(false);
    expect(otra).not.toHaveBeenCalled();
    liberar();
    expect(await primera).toBe(true);
    expect(await ejecutorPorDefecto('qtpillo-prueba', otra)).toBe(true);
    expect(otra).toHaveBeenCalledTimes(1);
  });

  it('sin Web Locks, con esperar la tarea hace cola y corre cuando se libera el cerrojo; sin esperar se rinde', async () => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    const orden: string[] = [];
    let liberar: () => void = () => undefined;
    const primera = ejecutorPorDefecto('qtpillo-prueba', () => new Promise<void>((ok) => (liberar = () => (orden.push('primera'), ok()))));
    const segunda = ejecutorPorDefecto('qtpillo-prueba', async () => void orden.push('segunda'), { esperar: true });
    expect(await ejecutorPorDefecto('qtpillo-prueba', async () => void orden.push('rendida'))).toBe(false);
    await new Promise((ok) => setTimeout(ok, 0));
    expect(orden).toEqual([]);

    liberar();
    expect(await primera).toBe(true);
    expect(await segunda).toBe(true);
    expect(orden).toEqual(['primera', 'segunda']);
  });

  it('sin Web Locks, si la tarea que tiene el cerrojo falla, la que espera corre igual', async () => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    let fallar: (error: Error) => void = () => undefined;
    const primera = ejecutorPorDefecto('qtpillo-prueba', () => new Promise<void>((_ok, mal) => (fallar = mal)));
    const tarea = vi.fn(async () => undefined);
    const segunda = ejecutorPorDefecto('qtpillo-prueba', tarea, { esperar: true });
    fallar(new Error('IndexedDB bloqueada'));
    await expect(primera).rejects.toThrow('IndexedDB bloqueada');
    expect(await segunda).toBe(true);
    expect(tarea).toHaveBeenCalledTimes(1);
  });

  it('con Web Locks y esperar pide el cerrojo sin ifAvailable (hace cola hasta que se libera)', async () => {
    const request = vi.fn(async (_nombre: string, cb: (lock: Lock | null) => Promise<boolean>) => cb({ name: 'qtpillo-prueba', mode: 'exclusive' } as Lock));
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
    const tarea = vi.fn(async () => undefined);
    expect(await ejecutorPorDefecto('qtpillo-prueba', tarea, { esperar: true })).toBe(true);
    expect(request).toHaveBeenCalledWith('qtpillo-prueba', expect.any(Function));
    expect(tarea).toHaveBeenCalledTimes(1);
  });

  it('con Web Locks pide el cerrojo con ifAvailable y no corre si otra pestaña lo tiene', async () => {
    let disponible = false;
    const request = vi.fn(async (_nombre: string, _opciones: LockOptions, cb: (lock: Lock | null) => Promise<boolean>) =>
      cb(disponible ? ({ name: 'qtpillo-prueba', mode: 'exclusive' } as Lock) : null),
    );
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
    const tarea = vi.fn(async () => undefined);

    expect(await ejecutorPorDefecto('qtpillo-prueba', tarea)).toBe(false);
    expect(tarea).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledWith('qtpillo-prueba', { ifAvailable: true }, expect.any(Function));

    disponible = true;
    expect(await ejecutorPorDefecto('qtpillo-prueba', tarea)).toBe(true);
    expect(tarea).toHaveBeenCalledTimes(1);
  });
});
