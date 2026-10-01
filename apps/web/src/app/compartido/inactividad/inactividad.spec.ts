import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { ASIGNAR_UBICACION } from '../clientes/navegacion-backoffice.service';
import { SesionService } from '../clientes/sesion.service';
import { SupabaseService } from '../clientes/supabase.service';
import type { Superficie } from '../superficie/superficie';
import { SUPERFICIE } from '../superficie/superficie-activa';
import { CierreInactividadService, FABRICA_CANAL_ACTIVIDAD, type CanalActividad } from './cierre-inactividad.service';
import {
  AVISO_INACTIVIDAD_MS,
  LIMITE_INACTIVIDAD_MS,
  RUTA_TRAS_INACTIVIDAD,
  aplicaCierrePorInactividad,
  esMensajeActividad,
  esperaHastaSiguienteFase,
  faseInactividad,
} from './inactividad.logica';

/** Cierre de la sesión del personal tras 30 min sin interacción, con aviso 1 min antes; reloj falso, sin red. */

const MIN = 60_000;

describe('inactividad.logica', () => {
  it('fases: activa hasta el minuto 29, aviso en el último minuto, vencida a los 30', () => {
    expect(faseInactividad(0, 0)).toBe('activa');
    expect(faseInactividad(29 * MIN - 1, 0)).toBe('activa');
    expect(faseInactividad(29 * MIN, 0)).toBe('aviso');
    expect(faseInactividad(30 * MIN - 1, 0)).toBe('aviso');
    expect(faseInactividad(30 * MIN, 0)).toBe('vencida');
    expect(LIMITE_INACTIVIDAD_MS).toBe(30 * MIN);
    expect(AVISO_INACTIVIDAD_MS).toBe(MIN);
  });

  it('espera hasta la fase siguiente', () => {
    expect(esperaHastaSiguienteFase(0, 0)).toBe(29 * MIN);
    expect(esperaHastaSiguienteFase(10 * MIN, 0)).toBe(19 * MIN);
    expect(esperaHastaSiguienteFase(29 * MIN + 1_000, 0)).toBe(MIN - 1_000);
    expect(esperaHastaSiguienteFase(31 * MIN, 0)).toBe(0);
  });

  it('aplica en el backoffice a toda cuenta; en todo, solo al personal; en el portal y a la sesión anónima, nunca', () => {
    const cuenta = { tieneSesion: true, esAnonimo: false, esBackoffice: false };
    const personal = { ...cuenta, esBackoffice: true };
    const anonima = { tieneSesion: true, esAnonimo: true, esBackoffice: false };
    const sinSesion = { tieneSesion: false, esAnonimo: true, esBackoffice: false };
    expect(aplicaCierrePorInactividad('backoffice', cuenta)).toBe(true);
    expect(aplicaCierrePorInactividad('backoffice', personal)).toBe(true);
    expect(aplicaCierrePorInactividad('backoffice', anonima)).toBe(false);
    expect(aplicaCierrePorInactividad('backoffice', sinSesion)).toBe(false);
    expect(aplicaCierrePorInactividad('todo', personal)).toBe(true);
    expect(aplicaCierrePorInactividad('todo', cuenta)).toBe(false);
    expect(aplicaCierrePorInactividad('portal', personal)).toBe(false);
  });

  it('mensajes entre pestañas: solo actividad con fecha numérica o cierre', () => {
    expect(esMensajeActividad({ tipo: 'actividad', en: 5 })).toBe(true);
    expect(esMensajeActividad({ tipo: 'cierre' })).toBe(true);
    expect(esMensajeActividad({ tipo: 'actividad', en: '5' })).toBe(false);
    expect(esMensajeActividad({ tipo: 'actividad', en: Number.NaN })).toBe(false);
    expect(esMensajeActividad({ tipo: 'otro' })).toBe(false);
    expect(esMensajeActividad(null)).toBe(false);
    expect(esMensajeActividad('cierre')).toBe(false);
  });
});

class CanalFalso implements CanalActividad {
  onmessage: ((evento: MessageEvent) => void) | null = null;
  readonly enviados: unknown[] = [];
  cerrado = false;
  postMessage(mensaje: unknown): void {
    this.enviados.push(mensaje);
  }
  close(): void {
    this.cerrado = true;
  }
  recibir(datos: unknown): void {
    this.onmessage?.(new MessageEvent('message', { data: datos }));
  }
}

function montar(op: { superficie?: Superficie; personal?: boolean; fallaCierre?: boolean } = {}) {
  const tieneSesion = signal(true);
  const canal = new CanalFalso();
  const sesion = {
    tieneSesion,
    esAnonimo: signal(false),
    esBackoffice: signal(op.personal ?? true),
    cerrarSesion: vi.fn(async (_alcance?: string) => {
      if (op.fallaCierre) throw new Error('sin red (sintético)');
      tieneSesion.set(false);
    }),
  };
  const auth = { stopAutoRefresh: vi.fn(async () => undefined) };
  const asignar = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      { provide: SesionService, useValue: sesion },
      { provide: SupabaseService, useValue: { cliente: { auth }, claveSesion: 'sb-sintetico-auth-token' } },
      { provide: SUPERFICIE, useValue: op.superficie ?? 'backoffice' },
      { provide: ASIGNAR_UBICACION, useValue: asignar },
      { provide: FABRICA_CANAL_ACTIVIDAD, useValue: () => canal },
    ],
  });
  const servicio = TestBed.inject(CierreInactividadService);
  servicio.iniciar();
  TestBed.tick();
  const aviso = () => document.querySelector<HTMLElement>('[data-testid="aviso-inactividad"]');
  const boton = (testid: string) => document.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  return { servicio, sesion, auth, asignar, canal, aviso, boton };
}

describe('CierreInactividadService', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('a los 29 min sin actividad avisa con la cuenta atrás; a los 30 cierra la sesión local y recarga en /entrar', async () => {
    const f = montar();
    await vi.advanceTimersByTimeAsync(29 * MIN - 1);
    expect(f.servicio.avisando()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    TestBed.tick();
    expect(f.servicio.avisando()).toBe(true);
    expect(f.servicio.segundos()).toBe(60);
    expect(f.aviso()).not.toBeNull();
    expect(f.aviso()?.closest('[role="alertdialog"]')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(f.servicio.segundos()).toBe(30);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(f.sesion.cerrarSesion).toHaveBeenCalledWith('local');
    expect(f.asignar).toHaveBeenCalledWith(RUTA_TRAS_INACTIVIDAD);
    expect(f.canal.enviados).toContainEqual({ tipo: 'cierre' });
    expect(f.servicio.avisando()).toBe(false);
  });

  it('la actividad (tecla, puntero, desplazamiento) reinicia el plazo', async () => {
    const f = montar();
    await vi.advanceTimersByTimeAsync(20 * MIN);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }));
    await vi.advanceTimersByTimeAsync(20 * MIN);
    expect(f.servicio.avisando()).toBe(false);
    document.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(28 * MIN);
    expect(f.servicio.avisando()).toBe(false);
    expect(f.sesion.cerrarSesion).not.toHaveBeenCalled();
  });

  it('«Seguir conectado» cierra el aviso y reinicia el plazo; con el aviso abierto otra tecla no basta', async () => {
    const f = montar();
    await vi.advanceTimersByTimeAsync(29 * MIN);
    TestBed.tick();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'x' }));
    expect(f.servicio.avisando()).toBe(true);
    f.boton('btn-seguir-conectado')?.click();
    expect(f.servicio.avisando()).toBe(false);
    expect(f.canal.enviados).toContainEqual({ tipo: 'actividad', en: expect.any(Number) });
    await vi.advanceTimersByTimeAsync(28 * MIN);
    expect(f.sesion.cerrarSesion).not.toHaveBeenCalled();
  });

  it('«Cerrar sesión» en el aviso cierra de inmediato', async () => {
    const f = montar();
    await vi.advanceTimersByTimeAsync(29 * MIN);
    TestBed.tick();
    f.boton('btn-salir-ahora')?.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.sesion.cerrarSesion).toHaveBeenCalledWith('local');
    expect(f.asignar).toHaveBeenCalledWith(RUTA_TRAS_INACTIVIDAD);
  });

  it('si Auth no responde al cerrar, borra la copia local de la sesión y recarga igual', async () => {
    localStorage.setItem('sb-sintetico-auth-token', '{"sintetico":true}');
    const f = montar({ fallaCierre: true });
    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(f.auth.stopAutoRefresh).toHaveBeenCalled();
    expect(localStorage.getItem('sb-sintetico-auth-token')).toBeNull();
    expect(f.asignar).toHaveBeenCalledWith(RUTA_TRAS_INACTIVIDAD);
  });

  it('al volver a la pestaña con el plazo vencido (equipo suspendido) cierra sin esperar al temporizador', async () => {
    const f = montar();
    vi.setSystemTime(Date.now() + 45 * MIN);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(f.sesion.cerrarSesion).toHaveBeenCalledWith('local');
  });

  it('la actividad en otra pestaña aplaza el cierre y retira el aviso; el cierre de otra pestaña recarga esta', async () => {
    const f = montar();
    await vi.advanceTimersByTimeAsync(29 * MIN);
    TestBed.tick();
    expect(f.servicio.avisando()).toBe(true);
    f.canal.recibir({ tipo: 'actividad', en: Date.now() });
    expect(f.servicio.avisando()).toBe(false);
    await vi.advanceTimersByTimeAsync(28 * MIN);
    expect(f.sesion.cerrarSesion).not.toHaveBeenCalled();
    f.canal.recibir({ tipo: 'cierre' });
    expect(f.asignar).toHaveBeenCalledWith(RUTA_TRAS_INACTIVIDAD);
    expect(f.canal.cerrado).toBe(true);
  });

  it('en el portal ciudadano no hace nada', async () => {
    const f = montar({ superficie: 'portal' });
    await vi.advanceTimersByTimeAsync(40 * MIN);
    expect(f.servicio.avisando()).toBe(false);
    expect(f.sesion.cerrarSesion).not.toHaveBeenCalled();
    expect(f.asignar).not.toHaveBeenCalled();
  });

  it('en la superficie todo no afecta a una cuenta ciudadana', async () => {
    const f = montar({ superficie: 'todo', personal: false });
    await vi.advanceTimersByTimeAsync(40 * MIN);
    expect(f.sesion.cerrarSesion).not.toHaveBeenCalled();
  });

  it('si la sesión se cierra por otra vía, deja de vigilar', async () => {
    const f = montar();
    f.sesion.tieneSesion.set(false);
    TestBed.tick();
    expect(f.canal.cerrado).toBe(true);
    await vi.advanceTimersByTimeAsync(40 * MIN);
    expect(f.sesion.cerrarSesion).not.toHaveBeenCalled();
    expect(f.asignar).not.toHaveBeenCalled();
  });
});
