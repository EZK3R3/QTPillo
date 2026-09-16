import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { alTransitarCuenta, instanteSesion } from './transicion-cuenta';

/** E7.2 — el padre reacciona al cambio de la sesión: una llamada por transición hacia una cuenta, nunca al abrir. */

interface UsuarioFalso {
  id: string;
  is_anonymous: boolean;
}

function sesionFalsa(inicial: UsuarioFalso | null) {
  const usuario = signal<UsuarioFalso | null>(inicial);
  return {
    usuario,
    uid: computed(() => usuario()?.id ?? null),
    tieneSesion: computed(() => usuario() !== null),
    esAnonimo: computed(() => usuario()?.is_anonymous ?? true),
  };
}

function seguir(sesion: ReturnType<typeof sesionFalsa>) {
  const reaccion = vi.fn();
  const efecto = TestBed.runInInjectionContext(() => alTransitarCuenta(sesion, reaccion));
  TestBed.tick();
  return { reaccion, efecto };
}

describe('instanteSesion', () => {
  it('con cuenta solo si hay sesión y no es anónima; conserva el uid', () => {
    expect(instanteSesion(sesionFalsa(null))).toEqual({ conCuenta: false, uid: null });
    expect(instanteSesion(sesionFalsa({ id: 'u-1', is_anonymous: true }))).toEqual({ conCuenta: false, uid: 'u-1' });
    expect(instanteSesion(sesionFalsa({ id: 'u-1', is_anonymous: false }))).toEqual({ conCuenta: true, uid: 'u-1' });
  });
});

describe('alTransitarCuenta', () => {
  it('abrir con la cuenta ya creada no es una transición', () => {
    const { reaccion } = seguir(sesionFalsa({ id: 'u-1', is_anonymous: false }));
    expect(reaccion).not.toHaveBeenCalled();
  });

  it('la sesión anónima que confirma su correo avisa una sola vez «correo_confirmado»', () => {
    const sesion = sesionFalsa({ id: 'u-1', is_anonymous: true });
    const { reaccion } = seguir(sesion);
    sesion.usuario.set({ id: 'u-1', is_anonymous: false });
    TestBed.tick();
    expect(reaccion).toHaveBeenCalledTimes(1);
    expect(reaccion).toHaveBeenCalledWith('correo_confirmado');
    // Otra lectura con la misma cuenta (p. ej. un refresco del token) no repite el aviso.
    sesion.usuario.set({ id: 'u-1', is_anonymous: false });
    TestBed.tick();
    expect(reaccion).toHaveBeenCalledTimes(1);
  });

  it('entrar con una cuenta desde sin sesión o desde otra anónima es «entro_con_cuenta»', () => {
    const sesion = sesionFalsa(null);
    const { reaccion } = seguir(sesion);
    sesion.usuario.set({ id: 'u-anon', is_anonymous: true });
    TestBed.tick();
    expect(reaccion).not.toHaveBeenCalled();
    sesion.usuario.set({ id: 'u-cuenta', is_anonymous: false });
    TestBed.tick();
    expect(reaccion).toHaveBeenCalledExactlyOnceWith('entro_con_cuenta');
  });

  it('al destruir el efecto deja de reaccionar', () => {
    const sesion = sesionFalsa({ id: 'u-1', is_anonymous: true });
    const { reaccion, efecto } = seguir(sesion);
    efecto.destroy();
    sesion.usuario.set({ id: 'u-1', is_anonymous: false });
    TestBed.tick();
    expect(reaccion).not.toHaveBeenCalled();
  });
});
