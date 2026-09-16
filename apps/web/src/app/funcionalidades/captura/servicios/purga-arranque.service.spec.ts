import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import { vi } from 'vitest';

import fixtureValido from '@contratos/examples/ingesta_reporte.v1.valido.json';
import { SesionService } from '../../../compartido/clientes/sesion.service';
import { ALMACEN_COLA, AlmacenColaMemoria, type EntradaCola } from './almacen-cola';
import { EJECUTOR_EXCLUSIVO, FABRICA_CANAL_COLA, RELOJ_COLA, type EjecutorExclusivo } from './cola-offline.service';
import { PurgaColaArranqueService } from './purga-arranque.service';
import { CODIGO_OTRA_SESION } from './retencion-cola';

/**
 * N-05 / DA-32 (E9.2) — la purga al arrancar corre sin abrir la pantalla de captura y sin crear sesión:
 * espera `listo()`, nunca llama a `asegurarSesion()`, borra solo lo bloqueado y vencido, avisa a las
 * demás pestañas y no hace nada sin IndexedDB.
 */

const UID = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const OTRO = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const DIA = 24 * 60 * 60 * 1000;
const AHORA = Date.parse('2026-09-15T12:00:00Z');
const base = fixtureValido.value as IngestaReporteV1;

function entrada(id: string, parcial: Partial<EntradaCola> & { diasAtras: number }): EntradaCola {
  const { diasAtras, ...resto } = parcial;
  return {
    reporte_id: id,
    uid: UID,
    payload: { ...base, reporte_id: id },
    blobs: [],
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

interface Opciones {
  uid?: string | null;
  conAlmacen?: boolean;
  ejecutor?: EjecutorExclusivo;
  canal?: boolean;
}

function configurar(op: Opciones = {}) {
  const almacen = new AlmacenColaMemoria();
  const orden: string[] = [];
  const listo = vi.fn(async () => {
    orden.push('listo');
  });
  const asegurarSesion = vi.fn(async () => {
    orden.push('asegurarSesion');
    return UID;
  });
  const canal = { postMessage: vi.fn(), close: vi.fn(), onmessage: null };
  TestBed.configureTestingModule({
    providers: [
      { provide: SesionService, useValue: { uid: signal(op.uid === undefined ? UID : op.uid), listo, asegurarSesion } },
      ...(op.conAlmacen === false ? [] : [{ provide: ALMACEN_COLA, useValue: almacen }]),
      { provide: FABRICA_CANAL_COLA, useValue: op.canal === false ? null : () => canal },
      { provide: RELOJ_COLA, useValue: () => AHORA },
      { provide: EJECUTOR_EXCLUSIVO, useValue: op.ejecutor ?? ((async (_n, t) => (await t(), true)) as EjecutorExclusivo) },
    ],
  });
  return { servicio: TestBed.inject(PurgaColaArranqueService), almacen, listo, asegurarSesion, canal, orden };
}

describe('PurgaColaArranqueService (N-05)', () => {
  it('espera la sesión persistida, nunca crea una, y borra solo las bloqueadas vencidas', async () => {
    const f = configurar();
    await f.almacen.guardar(entrada('otra-vencida', { diasAtras: 8, uid: OTRO }));
    await f.almacen.guardar(entrada('rechazada-vencida', { diasAtras: 9, estado: 'error', ultimo_codigo: 'ING-VAL', ultimo_tipo: 'validacion' }));
    await f.almacen.guardar(entrada('otra-reciente', { diasAtras: 3, uid: OTRO, estado: 'error', ultimo_codigo: CODIGO_OTRA_SESION }));
    await f.almacen.guardar(entrada('propia-pendiente', { diasAtras: 40 }));
    await f.almacen.guardar(entrada('propia-limite', { diasAtras: 40, ultimo_tipo: 'limite', ultimo_codigo: 'ING-LIM-429', proximo_intento_en: AHORA + 60_000 }));

    expect(await f.servicio.ejecutar()).toBe(2);
    expect((await f.almacen.listar()).map((e) => e.reporte_id).sort()).toEqual(['otra-reciente', 'propia-limite', 'propia-pendiente']);
    expect(f.servicio.purgadas()).toBe(2);
    expect(f.listo).toHaveBeenCalledTimes(1);
    expect(f.asegurarSesion).not.toHaveBeenCalled();
    expect(f.orden).toEqual(['listo']);
    expect(f.canal.postMessage).toHaveBeenCalledWith('cambio');
    expect(f.canal.close).toHaveBeenCalledTimes(1);
  });

  it('sin sesión persistida (uid null) purga solo lo que ya quedó en error y no avisa si no borró nada', async () => {
    const f = configurar({ uid: null });
    await f.almacen.guardar(entrada('otra-sin-marcar', { diasAtras: 30, uid: OTRO }));
    await f.almacen.guardar(entrada('propia-antigua', { diasAtras: 30 }));
    expect(await f.servicio.ejecutar()).toBe(0);
    expect(await f.almacen.listar()).toHaveLength(2);
    expect(f.servicio.purgadas()).toBe(0);
    expect(f.asegurarSesion).not.toHaveBeenCalled();
    expect(f.canal.postMessage).not.toHaveBeenCalled();

    await f.almacen.guardar(entrada('error-vencida', { diasAtras: 30, uid: OTRO, estado: 'error', ultimo_codigo: 'ING-VAL' }));
    expect(await f.servicio.ejecutar()).toBe(1);
    expect(f.servicio.purgadas()).toBe(1);
  });

  it('sin IndexedDB ni almacén inyectado no hace nada: ni lee la sesión ni toca nada', async () => {
    expect(typeof indexedDB).toBe('undefined');
    const f = configurar({ conAlmacen: false });
    expect(await f.servicio.ejecutar()).toBe(0);
    expect(f.listo).not.toHaveBeenCalled();
    expect(f.asegurarSesion).not.toHaveBeenCalled();
    expect(f.servicio.purgadas()).toBe(0);
  });

  it('con el cerrojo ocupado (un envío en curso en otra pestaña) no borra nada', async () => {
    const f = configurar({ ejecutor: async () => false, canal: false });
    await f.almacen.guardar(entrada('otra-vencida', { diasAtras: 8, uid: OTRO }));
    expect(await f.servicio.ejecutar()).toBe(0);
    expect(await f.almacen.listar()).toHaveLength(1);
    expect(f.servicio.purgadas()).toBe(0);
  });

  it('sin BroadcastChannel purga igual y no falla al avisar', async () => {
    const f = configurar({ canal: false });
    await f.almacen.guardar(entrada('otra-vencida', { diasAtras: 8, uid: OTRO }));
    expect(await f.servicio.ejecutar()).toBe(1);
    expect(f.servicio.purgadas()).toBe(1);
  });
});
