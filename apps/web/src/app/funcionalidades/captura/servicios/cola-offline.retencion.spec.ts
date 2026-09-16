import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import { vi } from 'vitest';

import fixtureValido from '@contratos/examples/ingesta_reporte.v1.valido.json';
import { SesionService } from '../../../compartido/clientes/sesion.service';
import { PUERTO_INGESTA } from '../ingesta/puerto-ingesta';
import { ALMACEN_COLA, AlmacenColaMemoria, type EntradaCola } from './almacen-cola';
import { ColaOfflineService, EJECUTOR_EXCLUSIVO, FABRICA_CANAL_COLA, RELOJ_COLA, type EjecutorExclusivo } from './cola-offline.service';
import {
  CODIGO_OTRA_SESION,
  NOMBRE_CERROJO,
  PLAZO_RETENCION_DISPOSITIVO_DIAS,
  PLAZO_RETENCION_DISPOSITIVO_MS,
  esPurgable,
  estaBloqueada,
  purgarVencidasEn,
} from './retencion-cola';
import { SubidaEvidenciasService } from './subida-evidencias.service';

/** A-04 / L07 — descartar del dispositivo y purga por plazo con almacén en memoria y reloj simulado. */

const UID = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const OTRO = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const DIA = 24 * 60 * 60 * 1000;
const AHORA = Date.parse('2026-09-14T15:00:00Z');
const base = fixtureValido.value as IngestaReporteV1;

function entrada(id: string, parcial: Partial<EntradaCola> & { diasAtras: number }): EntradaCola {
  const { diasAtras, ...resto } = parcial;
  return {
    reporte_id: id,
    uid: UID,
    payload: { ...base, reporte_id: id },
    blobs: [{ evidencia_id: `${id}-e`, ruta_storage: `${UID}/${id}/e.jpg`, mime: 'image/jpeg', blob: new Blob([new Uint8Array(4)]), subido: false }],
    estado: 'pendiente',
    intentos: 0,
    ultimo_codigo: null,
    ultimo_tipo: null,
    ultimo_mensaje: null,
    proximo_intento_en: 0,
    creado_en: new Date(AHORA - diasAtras * DIA).toISOString(),
    ...resto,
  };
}

function configurar(op: { ejecutor?: EjecutorExclusivo; uid?: string | null } = {}) {
  const almacen = new AlmacenColaMemoria();
  const ingerir = vi.fn(async (p: IngestaReporteV1) => ({ reporte_id: p.reporte_id, estado: 'recibido' as const, recibido_en: '2026-09-14T15:00:01Z', ya_recibido: false }));
  TestBed.configureTestingModule({
    providers: [
      ColaOfflineService,
      { provide: ALMACEN_COLA, useValue: almacen },
      { provide: PUERTO_INGESTA, useValue: { ingerir } },
      { provide: SubidaEvidenciasService, useValue: { subir: vi.fn(async () => 'subido' as const) } },
      { provide: SesionService, useValue: { uid: signal(op.uid === undefined ? UID : op.uid), listo: async () => undefined } },
      { provide: FABRICA_CANAL_COLA, useValue: null },
      { provide: RELOJ_COLA, useValue: () => AHORA },
      { provide: EJECUTOR_EXCLUSIVO, useValue: op.ejecutor ?? ((async (_n, t) => (await t(), true)) as EjecutorExclusivo) },
    ],
  });
  return { cola: TestBed.inject(ColaOfflineService), almacen, ingerir };
}

describe('retencion-cola (lógica pura)', () => {
  it('el plazo es de 7 días', () => {
    expect(PLAZO_RETENCION_DISPOSITIVO_DIAS).toBe(7);
    expect(PLAZO_RETENCION_DISPOSITIVO_MS).toBe(7 * DIA);
  });

  it('bloqueada: de otra sesión o en error definitivo; nunca la pendiente vigente ni la COL-UID cuyo dueño volvió', () => {
    expect(estaBloqueada(entrada('a', { diasAtras: 0, uid: OTRO }), UID)).toBe(true);
    expect(estaBloqueada(entrada('b', { diasAtras: 0, estado: 'error', ultimo_codigo: 'ING-VAL' }), UID)).toBe(true);
    expect(estaBloqueada(entrada('c', { diasAtras: 30 }), UID)).toBe(false);
    expect(estaBloqueada(entrada('d', { diasAtras: 30, estado: 'error', ultimo_codigo: CODIGO_OTRA_SESION }), UID)).toBe(false);
    expect(estaBloqueada(entrada('e', { diasAtras: 30, uid: OTRO }), null)).toBe(false);
  });

  it('purgable solo si está bloqueada y pasó el plazo (el límite exacto aún se conserva)', () => {
    expect(esPurgable(entrada('a', { diasAtras: 7, uid: OTRO }), UID, AHORA)).toBe(false);
    expect(esPurgable(entrada('a', { diasAtras: 7.01, uid: OTRO }), UID, AHORA)).toBe(true);
    expect(esPurgable(entrada('c', { diasAtras: 400 }), UID, AHORA)).toBe(false);
    expect(esPurgable({ ...entrada('f', { diasAtras: 0, uid: OTRO }), creado_en: 'ilegible' }, UID, AHORA)).toBe(true);
  });
});

describe('ColaOfflineService — descartar y purga (A-04)', () => {
  it('descartar borra la captura del dispositivo y actualiza el contador', async () => {
    const { cola, almacen } = configurar();
    await almacen.guardar(entrada('r1', { diasAtras: 1, uid: OTRO, estado: 'error', ultimo_codigo: CODIGO_OTRA_SESION }));
    await almacen.guardar(entrada('r2', { diasAtras: 1 }));
    await cola.refrescar();
    expect(cola.pendientes()).toBe(2);

    expect(await cola.descartar('r1')).toBe('descartada');
    expect((await almacen.listar()).map((e) => e.reporte_id)).toEqual(['r2']);
    expect(cola.pendientes()).toBe(1);
    expect(await cola.descartar('no-existe')).toBe('inexistente');
  });

  it('con el cerrojo ocupado (un envío en curso) no borra nada y responde «ocupada»', async () => {
    const { cola, almacen } = configurar({ ejecutor: async () => false });
    await almacen.guardar(entrada('r1', { diasAtras: 1, estado: 'error', ultimo_codigo: 'ING-VAL' }));
    expect(await cola.descartar('r1')).toBe('ocupada');
    expect(await almacen.listar()).toHaveLength(1);
    expect(await cola.purgarVencidas()).toBe(0);
    expect(await almacen.listar()).toHaveLength(1);
  });

  it('purga por plazo: borra las bloqueadas vencidas, conserva las recientes y las pendientes vigentes del uid actual, y avisa cuántas', async () => {
    const { cola, almacen } = configurar();
    await almacen.guardar(entrada('otra-vencida', { diasAtras: 8, uid: OTRO, estado: 'error', ultimo_codigo: CODIGO_OTRA_SESION }));
    await almacen.guardar(entrada('otra-sin-marcar-vencida', { diasAtras: 9, uid: OTRO }));
    await almacen.guardar(entrada('otra-reciente', { diasAtras: 2, uid: OTRO, estado: 'error', ultimo_codigo: CODIGO_OTRA_SESION }));
    await almacen.guardar(entrada('rechazada-vencida', { diasAtras: 10, estado: 'error', ultimo_codigo: 'ING-VAL', ultimo_tipo: 'validacion' }));
    await almacen.guardar(entrada('propia-pendiente-antigua', { diasAtras: 30 }));
    await almacen.guardar(entrada('propia-volvio', { diasAtras: 30, estado: 'error', ultimo_codigo: CODIGO_OTRA_SESION }));

    expect(await cola.purgarVencidas()).toBe(3);
    expect((await almacen.listar()).map((e) => e.reporte_id).sort()).toEqual(['otra-reciente', 'propia-pendiente-antigua', 'propia-volvio']);
    expect(cola.purgadas()).toBe(3);
    expect(cola.pendientes()).toBe(3);
  });

  it('iniciar purga lo vencido ANTES del primer intento y envía la pendiente vigente', async () => {
    const { cola, almacen, ingerir } = configurar();
    await almacen.guardar(entrada('otra-vencida', { diasAtras: 8, uid: OTRO }));
    await almacen.guardar(entrada('propia', { diasAtras: 20 }));
    cola.iniciar();
    await vi.waitFor(() => expect(ingerir).toHaveBeenCalledTimes(1));
    expect(ingerir.mock.calls[0]?.[0].reporte_id).toBe('propia');
    await vi.waitFor(async () => expect(await almacen.listar()).toEqual([]));
    expect(cola.purgadas()).toBe(1);
  });

  it('sin sesión no purga capturas que aún no se marcaron', async () => {
    const { cola, almacen } = configurar({ uid: null });
    await almacen.guardar(entrada('sin-marcar', { diasAtras: 30, uid: OTRO }));
    expect(await cola.purgarVencidas()).toBe(0);
    expect(cola.purgadas()).toBe(0);
  });
});

describe('purgarVencidasEn (lógica compartida por la cola y la purga al arrancar)', () => {
  it('borra bajo el cerrojo solo las bloqueadas vencidas para el uid dado y devuelve cuántas', async () => {
    const almacen = new AlmacenColaMemoria();
    await almacen.guardar(entrada('otra-vencida', { diasAtras: 8, uid: OTRO }));
    await almacen.guardar(entrada('rechazada-vencida', { diasAtras: 10, estado: 'error', ultimo_codigo: 'ING-VAL' }));
    await almacen.guardar(entrada('propia-pendiente', { diasAtras: 30 }));
    const nombres: string[] = [];
    const ejecutor: EjecutorExclusivo = async (nombre, tarea) => {
      nombres.push(nombre);
      await tarea();
      return true;
    };
    expect(await purgarVencidasEn(almacen, UID, AHORA, ejecutor)).toBe(2);
    expect((await almacen.listar()).map((e) => e.reporte_id)).toEqual(['propia-pendiente']);
    expect(nombres).toEqual([NOMBRE_CERROJO]);
    expect(await purgarVencidasEn(almacen, UID, AHORA, ejecutor)).toBe(0);
  });

  it('con el cerrojo ocupado no borra nada y devuelve 0', async () => {
    const almacen = new AlmacenColaMemoria();
    await almacen.guardar(entrada('otra-vencida', { diasAtras: 8, uid: OTRO }));
    expect(await purgarVencidasEn(almacen, UID, AHORA, async () => false)).toBe(0);
    expect(await almacen.listar()).toHaveLength(1);
  });
});
