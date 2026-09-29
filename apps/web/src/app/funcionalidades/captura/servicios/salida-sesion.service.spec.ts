import { Dialog } from '@angular/cdk/dialog';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import { of } from 'rxjs';
import { vi } from 'vitest';

import fixtureValido from '@contratos/examples/ingesta_reporte.v1.valido.json';
import { SesionService } from '../../../compartido/clientes/sesion.service';
import { ALMACEN_COLA, AlmacenColaMemoria, type EntradaCola } from './almacen-cola';
import { EJECUTOR_EXCLUSIVO, FABRICA_CANAL_COLA, type EjecutorExclusivo } from './cola-offline.service';
import { SalidaSesionService } from './salida-sesion.service';

/**
 * A-04 — cerrar sesión no deja capturas de ese uid sin decisión: seguir, salir y enviar después, o descartar.
 * DA-76 — el alcance (`local` por defecto, `global` a pedido) llega tal cual a `SesionService.cerrarSesion`.
 */

const UID = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const OTRO = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const base = fixtureValido.value as IngestaReporteV1;

function entrada(id: string, uid: string): EntradaCola {
  return {
    reporte_id: id,
    uid,
    payload: { ...base, reporte_id: id },
    blobs: [],
    estado: 'pendiente',
    intentos: 0,
    ultimo_codigo: null,
    ultimo_tipo: null,
    ultimo_mensaje: null,
    proximo_intento_en: 0,
    creado_en: '2026-09-14T15:00:00Z',
  };
}

async function configurar(op: { cierre?: unknown; ejecutor?: EjecutorExclusivo; entradas?: EntradaCola[] } = {}) {
  const almacen = new AlmacenColaMemoria();
  for (const e of op.entradas ?? []) await almacen.guardar(e);
  const cerrarSesion = vi.fn(async (_alcance?: 'local' | 'global') => undefined);
  const open = vi.fn(() => ({ closed: of(op.cierre) }));
  const canal = { postMessage: vi.fn(), close: vi.fn(), onmessage: null };
  TestBed.configureTestingModule({
    providers: [
      { provide: SesionService, useValue: { uid: signal(UID), cerrarSesion } },
      { provide: Dialog, useValue: { open } },
      { provide: ALMACEN_COLA, useValue: almacen },
      { provide: FABRICA_CANAL_COLA, useValue: () => canal },
      { provide: EJECUTOR_EXCLUSIVO, useValue: op.ejecutor ?? ((async (_n, t) => (await t(), true)) as EjecutorExclusivo) },
    ],
  });
  return { salida: TestBed.inject(SalidaSesionService), almacen, cerrarSesion, open, canal };
}

describe('SalidaSesionService', () => {
  it('sin capturas de esta cuenta cierra sesión sin preguntar (las de otra sesión no cuentan), local por defecto', async () => {
    const f = await configurar({ entradas: [entrada('ajena', OTRO)] });
    expect(await f.salida.cerrarSesion()).toBe('salio');
    expect(f.open).not.toHaveBeenCalled();
    expect(f.cerrarSesion.mock.calls).toStrictEqual([['local']]);
    expect(await f.almacen.listar()).toHaveLength(1);
  });

  it('transmite el alcance global a SesionService, también tras «Salir y enviar después»', async () => {
    const sinCapturas = await configurar();
    expect(await sinCapturas.salida.cerrarSesion('global')).toBe('salio');
    expect(sinCapturas.cerrarSesion.mock.calls).toStrictEqual([['global']]);
    TestBed.resetTestingModule();
    const conCapturas = await configurar({ entradas: [entrada('propia', UID)], cierre: 'alternativa' });
    expect(await conCapturas.salida.cerrarSesion('global')).toBe('salio');
    expect(conCapturas.cerrarSesion.mock.calls).toStrictEqual([['global']]);
    expect(await conCapturas.almacen.listar()).toHaveLength(1);
  });

  it('con capturas pregunta; «Seguir en la sesión» (o Escape) no cierra ni borra', async () => {
    const f = await configurar({ entradas: [entrada('propia', UID)], cierre: undefined });
    expect(await f.salida.cerrarSesion()).toBe('cancelada');
    expect(f.open).toHaveBeenCalledTimes(1);
    const datos = (f.open.mock.calls[0] as unknown as [unknown, { data: { titulo: string; textoAlternativa: string } }])[1].data;
    expect(datos.titulo).toBe('Tienes 1 captura sin enviar en este teléfono');
    expect(datos.textoAlternativa).toBe('Salir y enviar después');
    expect(f.cerrarSesion).not.toHaveBeenCalled();
    expect(await f.almacen.listar()).toHaveLength(1);
  });

  it('«Salir y enviar después» conserva las capturas y cierra sesión', async () => {
    const f = await configurar({ entradas: [entrada('propia', UID)], cierre: 'alternativa' });
    expect(await f.salida.cerrarSesion()).toBe('salio');
    expect(await f.almacen.listar()).toHaveLength(1);
    expect(f.cerrarSesion).toHaveBeenCalledTimes(1);
  });

  it('«Descartar y salir» borra solo las capturas de esta cuenta, avisa a las pestañas y cierra sesión', async () => {
    const f = await configurar({ entradas: [entrada('p1', UID), entrada('p2', UID), entrada('ajena', OTRO)], cierre: true });
    expect(await f.salida.cerrarSesion()).toBe('salio');
    expect((await f.almacen.listar()).map((e) => e.reporte_id)).toEqual(['ajena']);
    expect(f.canal.postMessage).toHaveBeenCalledWith('cambio');
    expect(f.cerrarSesion.mock.calls).toStrictEqual([['local']]);
  });

  it('si un envío tiene el cerrojo no borra ni cierra sesión', async () => {
    const f = await configurar({ entradas: [entrada('p1', UID)], cierre: true, ejecutor: async () => false });
    expect(await f.salida.cerrarSesion()).toBe('ocupada');
    expect(await f.almacen.listar()).toHaveLength(1);
    expect(f.cerrarSesion).not.toHaveBeenCalled();
  });
});
