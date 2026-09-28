import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { PreferenciasPrivacidadService } from '../privacidad/preferencias-privacidad.service';
import type { Superficie } from '../superficie/superficie';
import { SUPERFICIE } from '../superficie/superficie-activa';
import { CARGAR_RECOLECTOR, MAXIMO_PENDIENTES, MedicionService, type PendienteMedicion, type Recolector } from './medicion.service';
import { proveedoresMedicion } from './proveedores-medicion';
import { MEDICION_NULA, PUERTO_MEDICION } from './puerto-medicion';

/** Deja correr las promesas pendientes (then, catch y finally de la carga). */
const vaciarMicrotareas = () => new Promise<void>((resolver) => setTimeout(resolver, 0));

function recolectorFalso() {
  const recibidos: PendienteMedicion[] = [];
  const recolector = {
    iniciar: vi.fn((pendientes: readonly PendienteMedicion[]) => void recibidos.push(...pendientes)),
    registrar: vi.fn((pendiente: PendienteMedicion) => void recibidos.push(pendiente)),
    detener: vi.fn(),
  } satisfies Recolector;
  return { recolector, recibidos };
}

function montar(opciones: { superficie?: Superficie; cargar?: () => Promise<Recolector | null>; permitida?: boolean } = {}) {
  TestBed.resetTestingModule();
  const permitida = signal(opciones.permitida ?? false);
  const falso = recolectorFalso();
  let resolver: ((r: Recolector | null) => void) | null = null;
  const cargar = vi.fn(opciones.cargar ?? (() => new Promise<Recolector | null>((r) => (resolver = r))));
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: SUPERFICIE, useValue: opciones.superficie ?? 'todo' },
      { provide: PreferenciasPrivacidadService, useValue: { medicionPermitida: permitida, pendiente: signal(false), decidir: () => undefined, borrar: () => undefined } },
      { provide: CARGAR_RECOLECTOR, useValue: cargar },
    ],
  });
  const servicio = TestBed.inject(MedicionService);
  TestBed.tick();
  return {
    servicio,
    permitida,
    cargar,
    ...falso,
    /** Resuelve la carga pendiente con el recolector falso (o con otro valor). */
    llegar: async (valor: Recolector | null = falso.recolector) => {
      resolver?.(valor);
      await vaciarMicrotareas();
      TestBed.tick();
    },
    cambiar: (valor: boolean) => {
      permitida.set(valor);
      TestBed.tick();
    },
  };
}

describe('MedicionService', () => {
  it('sin permiso no carga el recolector ni guarda nada', () => {
    const { servicio, cargar } = montar();
    servicio.registrar({ tipo: 'captura', paso: 'abrir' });
    expect(servicio.activa()).toBe(false);
    expect(cargar).not.toHaveBeenCalled();
  });

  it('con permiso carga el recolector una vez y le entrega lo registrado mientras llegaba, con su instante y su ruta', async () => {
    const { servicio, cambiar, cargar, llegar, recolector, recibidos } = montar();
    cambiar(true);
    expect(cargar).toHaveBeenCalledTimes(1);
    servicio.registrar({ tipo: 'captura', paso: 'abrir' });
    await llegar();
    expect(recolector.iniciar).toHaveBeenCalledTimes(1);
    expect(recibidos).toHaveLength(1);
    expect(recibidos[0]?.evento).toEqual({ tipo: 'captura', paso: 'abrir' });
    expect(Number.isInteger(recibidos[0]?.ms)).toBe(true);
    expect(recibidos[0]?.raiz).toBe(TestBed.inject(Router).routerState.snapshot.root);

    servicio.registrar({ tipo: 'error', codigo: 'CAP-FALLO' });
    expect(recolector.registrar).toHaveBeenCalledTimes(1);
    expect(cargar).toHaveBeenCalledTimes(1);
  });

  it('al retirar el permiso detiene el recolector y descarta; al volver a darlo reanuda sin descargar otra vez', async () => {
    const { servicio, cambiar, cargar, llegar, recolector } = montar({ permitida: true });
    await llegar();
    cambiar(false);
    expect(recolector.detener).toHaveBeenCalledTimes(1);
    servicio.registrar({ tipo: 'vista' });
    expect(recolector.registrar).not.toHaveBeenCalled();
    cambiar(true);
    expect(recolector.iniciar).toHaveBeenCalledTimes(2);
    expect(recolector.iniciar).toHaveBeenLastCalledWith([]);
    expect(cargar).toHaveBeenCalledTimes(1);
  });

  it('si el permiso se retira mientras se carga, lo pendiente se descarta y no se inicia', async () => {
    const { servicio, cambiar, llegar, recolector } = montar({ permitida: true });
    servicio.registrar({ tipo: 'vista' });
    cambiar(false);
    await llegar();
    expect(recolector.iniciar).not.toHaveBeenCalled();
    cambiar(true);
    expect(recolector.iniciar).toHaveBeenCalledWith([]);
  });

  it('guarda como máximo un lote mientras llega el recolector', async () => {
    const { servicio, llegar, recibidos } = montar({ permitida: true });
    for (let i = 0; i < MAXIMO_PENDIENTES + 10; i++) servicio.registrar({ tipo: 'vista' });
    await llegar();
    expect(recibidos).toHaveLength(MAXIMO_PENDIENTES);
  });

  it('en la superficie backoffice nunca mide, aunque haya permiso', () => {
    const { servicio, cargar } = montar({ superficie: 'backoffice', permitida: true });
    servicio.registrar({ tipo: 'vista' });
    expect(servicio.activa()).toBe(false);
    expect(cargar).not.toHaveBeenCalled();
  });

  it('sin recolector posible (sin proyecto o sin randomUUID) descarta todo y no vuelve a intentar', async () => {
    const { servicio, cambiar, cargar, llegar } = montar({ permitida: true });
    servicio.registrar({ tipo: 'vista' });
    await llegar(null);
    servicio.registrar({ tipo: 'vista' });
    cambiar(false);
    cambiar(true);
    expect(cargar).toHaveBeenCalledTimes(1);
  });

  it('si la carga falla no lanza; el próximo permiso vuelve a intentar', async () => {
    let intentos = 0;
    const { cambiar, cargar } = montar({
      permitida: true,
      cargar: () => (++intentos === 1 ? Promise.reject(new Error('sin conexión')) : Promise.resolve(recolectorFalso().recolector)),
    });
    expect(cargar).toHaveBeenCalledTimes(1);
    await vaciarMicrotareas();
    cambiar(false);
    cambiar(true);
    expect(cargar).toHaveBeenCalledTimes(2);
  });

  it('registrar nunca lanza aunque el recolector falle', async () => {
    const { servicio, cambiar, llegar, recolector } = montar({ permitida: true });
    recolector.iniciar.mockImplementation(() => {
      throw new Error('iniciar');
    });
    recolector.registrar.mockImplementation(() => {
      throw new Error('registrar');
    });
    recolector.detener.mockImplementation(() => {
      throw new Error('detener');
    });
    await llegar();
    expect(() => servicio.registrar({ tipo: 'vista' })).not.toThrow();
    expect(() => cambiar(false)).not.toThrow();
  });
});

describe('proveedoresMedicion', () => {
  it('fuera del backoffice apunta PUERTO_MEDICION a MedicionService; sin proveedores el puerto es nulo', () => {
    TestBed.resetTestingModule();
    expect(TestBed.inject(PUERTO_MEDICION)).toBe(MEDICION_NULA);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: CARGAR_RECOLECTOR, useValue: () => Promise.resolve(null) },
        { provide: PreferenciasPrivacidadService, useValue: { medicionPermitida: signal(false), pendiente: signal(false) } },
        ...proveedoresMedicion(),
      ],
    });
    expect(TestBed.inject(PUERTO_MEDICION)).toBe(TestBed.inject(MedicionService));
    expect(proveedoresMedicion()).toHaveLength(2);
  });
});
