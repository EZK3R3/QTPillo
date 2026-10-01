import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import type { Superficie } from '../superficie/superficie';
import { SUPERFICIE } from '../superficie/superficie-activa';
import { ASIGNAR_UBICACION, NavegacionBackofficeService, URL_BACKOFFICE } from './navegacion-backoffice.service';
import { SesionService } from './sesion.service';
import { SupabaseService } from './supabase.service';
import { TRASPASO_SESION } from './traspaso-sesion';
import { ALMACEN_SESION, RELOJ_TRASPASO, TraspasoSesionService, UBICACION_TRASPASO, type AuthTraspaso } from './traspaso-sesion.service';

/** S3 / DA-40 — captura antes del router, setSession → refreshSession → refreshSession, rechazos y cierre local sin llamar a Auth. */

const AHORA = Date.UTC(2026, 8, 22, 15, 0, 0);
const AHORA_S = AHORA / 1000;
const CLAVE = 'sb-abcdefgh-auth-token';

const b64url = (valor: string) => btoa(valor).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
/** Access token sintético con `iat` y `exp`: la antigüedad del traspaso se mide con ellos (DA-40). */
const ACCESO = `${b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ sub: 'u-1', iat: AHORA_S - 600, exp: AHORA_S + 3000 }))}.firma-sintetica`;

function fragmento(extra: Record<string, string | number> = {}): string {
  const p = { access_token: ACCESO, refresh_token: 'r-portal', expires_in: 3000, expires_at: AHORA_S + 3000, token_type: 'bearer', type: 'traspaso', ...extra };
  return `#${new URLSearchParams(Object.entries(p).map(([k, v]) => [k, String(v)])).toString()}`;
}

interface Montaje {
  hash?: string;
  pathname?: string;
  search?: string;
  superficie?: Superficie;
  personal?: boolean;
  anonimo?: boolean;
  sesion?: { access_token: string; refresh_token: string; expires_at?: number } | null;
  /** Usuario de la sesión que ya tiene el navegador (`getSession().data.session.user`). */
  usuarioActual?: { id: string; email?: string } | null;
  /** Lo que Auth responde a `getUser(access_token del fragmento)`: un usuario o un error. */
  usuarioToken?: { id: string; email?: string } | 'error';
}

function montar(m: Montaje = {}) {
  const orden: string[] = [];
  const ubicacion = {
    leer: vi.fn(() => ({ hash: m.hash ?? '', pathname: m.pathname ?? '/entrar', search: m.search ?? '' })),
    reemplazar: vi.fn((url: string) => orden.push(`reemplazar ${url}`)),
  };
  const almacen = { removeItem: vi.fn((k: string) => orden.push(`removeItem ${k}`)) };
  const sesionBase = m.sesion === undefined ? { access_token: ACCESO, refresh_token: 'r-portal', expires_at: AHORA_S + 1800 } : m.sesion;
  const sesionPortal = m.usuarioActual === undefined ? sesionBase : m.usuarioActual ? { ...sesionBase, user: m.usuarioActual } : null;
  let rotaciones = 0;
  const auth = {
    getSession: vi.fn(async () => {
      orden.push('getSession');
      return { data: { session: sesionPortal }, error: null };
    }),
    getUser: vi.fn(async (_jwt?: string) => {
      orden.push('getUser');
      return m.usuarioToken === 'error' || !m.usuarioToken
        ? { data: { user: null }, error: { message: 'invalid JWT', status: 401 } }
        : { data: { user: m.usuarioToken }, error: null };
    }),
    stopAutoRefresh: vi.fn(async () => {
      orden.push('stopAutoRefresh');
    }),
    setSession: vi.fn(async () => {
      orden.push('setSession');
      return { data: { session: { access_token: 'a.b.c' }, user: {} }, error: null };
    }),
    refreshSession: vi.fn(async () => {
      orden.push('refreshSession');
      rotaciones += 1;
      return { data: { session: { access_token: `nuevo-${rotaciones}`, refresh_token: `r-rotado-${rotaciones}` }, user: {} }, error: null };
    }),
    signOut: vi.fn(async (_o?: { scope?: string }) => {
      orden.push('signOut');
      return { error: null };
    }),
  };
  const asignar = vi.fn((url: string) => orden.push(`assign ${url}`));
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: UBICACION_TRASPASO, useValue: ubicacion },
      { provide: ALMACEN_SESION, useValue: almacen },
      { provide: RELOJ_TRASPASO, useValue: () => AHORA },
      { provide: SUPERFICIE, useValue: m.superficie ?? 'backoffice' },
      { provide: URL_BACKOFFICE, useValue: 'https://backoffice.qtpillo.test' },
      { provide: ASIGNAR_UBICACION, useValue: asignar },
      { provide: TRASPASO_SESION, useExisting: TraspasoSesionService },
      {
        provide: SesionService,
        useValue: {
          listo: async () => undefined,
          esBackoffice: signal(m.personal ?? true).asReadonly(),
          esAnonimo: signal(m.anonimo ?? false).asReadonly(),
        },
      },
      { provide: SupabaseService, useValue: { cliente: { auth }, claveSesion: CLAVE, configurado: true } },
    ],
  });
  const servicio = TestBed.inject(TraspasoSesionService);
  return { servicio, ubicacion, almacen, auth: auth as typeof auth & AuthTraspaso, orden, asignar };
}

describe('TraspasoSesionService — backoffice (captura y aplicación)', () => {
  it('sin fragmento no toca el historial ni Auth', async () => {
    const { servicio, ubicacion, auth } = montar();
    expect(servicio.pendiente()).toBe(false);
    await expect(servicio.aplicar(auth)).resolves.toBe('ninguno');
    expect(ubicacion.reemplazar).not.toHaveBeenCalled();
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it('un enlace mágico (type=magiclink) queda intacto para auth-js', async () => {
    const { servicio, ubicacion, auth } = montar({ hash: '#access_token=x&refresh_token=y&type=magiclink' });
    servicio.capturar();
    expect(ubicacion.reemplazar).not.toHaveBeenCalled();
    await expect(servicio.aplicar(auth)).resolves.toBe('ninguno');
  });

  it('válido en /entrar: borra el fragmento del historial conservando ?volver= y hace setSession → refreshSession → refreshSession', async () => {
    const { servicio, ubicacion, auth, orden } = montar({ hash: fragmento(), search: '?volver=%2Fbackoffice%2Fmetricas' });
    servicio.capturar();
    servicio.capturar(); // idempotente: una sola lectura
    expect(ubicacion.leer).toHaveBeenCalledTimes(1);
    expect(ubicacion.reemplazar).toHaveBeenCalledWith('/entrar?volver=%2Fbackoffice%2Fmetricas');
    expect(servicio.pendiente()).toBe(true);
    await expect(servicio.aplicar(auth)).resolves.toBe('ok');
    expect(auth.setSession).toHaveBeenCalledWith({ access_token: ACCESO, refresh_token: 'r-portal' });
    expect(orden).toEqual(['reemplazar /entrar?volver=%2Fbackoffice%2Fmetricas', 'setSession', 'refreshSession', 'refreshSession']);
    // Sin argumento: cada refresco usa el token guardado, así el del fragmento queda como abuelo del activo.
    expect(auth.refreshSession.mock.calls).toEqual([[], []]);
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(servicio.motivoRechazo).toBeNull();
    // Los tokens se consumen: un segundo aplicar no vuelve a fijarlos.
    await expect(servicio.aplicar(auth)).resolves.toBe('ninguno');
    expect(auth.setSession).toHaveBeenCalledTimes(1);
  });

  it('en la superficie todo también se acepta (e2e de un solo origen)', async () => {
    const { servicio, auth } = montar({ hash: fragmento(), superficie: 'todo' });
    await expect(servicio.aplicar(auth)).resolves.toBe('ok');
  });

  it.each([
    ['setSession con error', 'setSession'],
    ['el primer refreshSession con error (token reutilizado)', 'refreshSession'],
  ] as const)('%s → signOut local y rechazado', async (_caso, metodo) => {
    const { servicio, auth, orden } = montar({ hash: fragmento() });
    auth[metodo].mockImplementationOnce(async () => {
      orden.push(metodo);
      return { data: { session: null, user: null }, error: { message: 'Invalid Refresh Token: Already Used', status: 400 } } as never;
    });
    await expect(servicio.aplicar(auth)).resolves.toBe('rechazado');
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(orden.at(-1)).toBe('signOut');
    expect(servicio.motivoRechazo).toBe('auth');
  });

  it('el segundo refreshSession con error (token reutilizado) → signOut local y rechazado', async () => {
    const { servicio, auth, orden } = montar({ hash: fragmento() });
    auth.refreshSession
      .mockImplementationOnce(async () => {
        orden.push('refreshSession');
        return { data: { session: { access_token: 'nuevo-1', refresh_token: 'r-rotado-1' }, user: {} }, error: null } as never;
      })
      .mockImplementationOnce(async () => {
        orden.push('refreshSession');
        return { data: { session: null, user: null }, error: { message: 'Invalid Refresh Token: Already Used', status: 400 } } as never;
      });
    await expect(servicio.aplicar(auth)).resolves.toBe('rechazado');
    expect(orden).toEqual(['reemplazar /entrar', 'setSession', 'refreshSession', 'refreshSession', 'signOut']);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(servicio.motivoRechazo).toBe('auth');
  });

  it('el segundo refreshSession sin sesión, o con el mismo refresh token que el primero → rechazado', async () => {
    const a = montar({ hash: fragmento() });
    a.auth.refreshSession
      .mockResolvedValueOnce({ data: { session: { access_token: 'n', refresh_token: 'r-1' }, user: {} }, error: null } as never)
      .mockResolvedValueOnce({ data: { session: null, user: null }, error: null } as never);
    await expect(a.servicio.aplicar(a.auth)).resolves.toBe('rechazado');
    expect(a.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    TestBed.resetTestingModule();
    const b = montar({ hash: fragmento() });
    const misma = { data: { session: { access_token: 'n', refresh_token: 'r-1' }, user: {} }, error: null } as never;
    b.auth.refreshSession.mockResolvedValueOnce(misma).mockResolvedValueOnce(misma);
    await expect(b.servicio.aplicar(b.auth)).resolves.toBe('rechazado');
    expect(b.auth.refreshSession).toHaveBeenCalledTimes(2);
    expect(b.servicio.motivoRechazo).toBe('auth');
  });

  it('refreshSession sin sesión o setSession que lanza → rechazado; un signOut que falla no lo cambia', async () => {
    const a = montar({ hash: fragmento() });
    a.auth.refreshSession.mockResolvedValueOnce({ data: { session: null, user: null }, error: null } as never);
    await expect(a.servicio.aplicar(a.auth)).resolves.toBe('rechazado');
    TestBed.resetTestingModule();
    const b = montar({ hash: fragmento() });
    b.auth.setSession.mockRejectedValueOnce(new Error('red'));
    b.auth.signOut.mockRejectedValueOnce(new Error('sin sesión'));
    await expect(b.servicio.aplicar(b.auth)).resolves.toBe('rechazado');
  });

  it.each([
    ['antiguo', fragmento({ expires_in: 3000, expires_at: AHORA_S + 3000 - 121 })],
    ['faltan_parametros', fragmento({ refresh_token: '' })],
  ] as const)('%s: se borra del historial y se rechaza sin llamar a Auth', async (motivo, hash) => {
    const { servicio, ubicacion, auth } = montar({ hash });
    expect(servicio.pendiente()).toBe(true);
    expect(ubicacion.reemplazar).toHaveBeenCalledWith('/entrar');
    await expect(servicio.aplicar(auth)).resolves.toBe('rechazado');
    expect(servicio.motivoRechazo).toBe(motivo);
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it.each([
    ['otra ruta', { pathname: '/backoffice' }],
    ['la superficie portal', { superficie: 'portal' as const }],
  ])('en %s el traspaso se ignora y se borra', async (_caso, extra) => {
    const { servicio, ubicacion, auth } = montar({ hash: fragmento(), ...extra });
    expect(servicio.pendiente()).toBe(false);
    expect(ubicacion.reemplazar).toHaveBeenCalledTimes(1);
    await expect(servicio.aplicar(auth)).resolves.toBe('ninguno');
    expect(auth.setSession).not.toHaveBeenCalled();
  });
});

describe('TraspasoSesionService — sesión ya abierta en el navegador (login CSRF)', () => {
  const PERSONA = { id: '0e2e0000-0000-4000-8000-0000000000a1', email: 'validadora@qtpillo.test' };
  const OTRA = { id: '0e2e0000-0000-4000-8000-0000000000b2', email: 'otra@qtpillo.test' };

  it('sin sesión en el navegador no pregunta a Auth: el traspaso se aplica como siempre', async () => {
    const { servicio, auth } = montar({ hash: fragmento(), usuarioActual: null, usuarioToken: PERSONA });
    await expect(servicio.comprobar(auth)).resolves.toBeNull();
    expect(auth.getUser).not.toHaveBeenCalled();
    await expect(servicio.aplicar(auth)).resolves.toBe('ok');
  });

  it('con una sesión de la misma cuenta tampoco pide confirmación', async () => {
    const { servicio, auth } = montar({ hash: fragmento(), usuarioActual: PERSONA, usuarioToken: PERSONA });
    await expect(servicio.comprobar(auth)).resolves.toBeNull();
    expect(auth.getUser).toHaveBeenCalledWith(ACCESO);
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it('con una sesión de otra cuenta devuelve las dos cuentas sin tocar la sesión; al descartar, el fragmento se olvida', async () => {
    const { servicio, auth } = montar({ hash: fragmento(), usuarioActual: PERSONA, usuarioToken: OTRA });
    await expect(servicio.comprobar(auth)).resolves.toEqual({ actual: PERSONA.email, entrante: OTRA.email });
    expect(auth.setSession).not.toHaveBeenCalled();
    expect(auth.refreshSession).not.toHaveBeenCalled();
    expect(auth.signOut).not.toHaveBeenCalled();
    servicio.descartarPendiente();
    await expect(servicio.aplicar(auth)).resolves.toBe('ninguno');
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it('con una sesión de otra cuenta y confirmación, aplicar reemplaza la sesión', async () => {
    const { servicio, auth } = montar({ hash: fragmento(), usuarioActual: PERSONA, usuarioToken: OTRA });
    expect(await servicio.comprobar(auth)).not.toBeNull();
    await expect(servicio.aplicar(auth)).resolves.toBe('ok');
    expect(auth.setSession).toHaveBeenCalledWith({ access_token: ACCESO, refresh_token: 'r-portal' });
  });

  it('un token que Auth no reconoce se rechaza sin cerrar la sesión abierta', async () => {
    const { servicio, auth } = montar({ hash: fragmento(), usuarioActual: PERSONA, usuarioToken: 'error' });
    await expect(servicio.comprobar(auth)).resolves.toBe('rechazado');
    expect(servicio.motivoRechazo).toBe('auth');
    expect(auth.signOut).not.toHaveBeenCalled();
    await expect(servicio.aplicar(auth)).resolves.toBe('rechazado');
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it('sin correo en alguna cuenta muestra «otra cuenta»', async () => {
    const { servicio, auth } = montar({ hash: fragmento(), usuarioActual: { id: PERSONA.id }, usuarioToken: { id: OTRA.id } });
    await expect(servicio.comprobar(auth)).resolves.toEqual({ actual: 'otra cuenta', entrante: 'otra cuenta' });
  });
});

describe('TraspasoSesionService — portal (preparar)', () => {
  it('con sesión del personal construye el fragmento y cierra la copia local sin llamar a Auth', async () => {
    const { servicio, auth, almacen, orden } = montar({ superficie: 'portal' });
    const hash = await servicio.preparar();
    expect(hash).not.toBeNull();
    const p = new URLSearchParams(hash!.slice(1));
    expect(p.get('access_token')).toBe(ACCESO);
    expect(p.get('refresh_token')).toBe('r-portal');
    expect(p.get('type')).toBe('traspaso');
    expect(Number(p.get('expires_at')) - Number(p.get('expires_in'))).toBe(AHORA_S);
    expect(orden).toEqual(['getSession', 'stopAutoRefresh', `removeItem ${CLAVE}`]);
    expect(almacen.removeItem).toHaveBeenCalledWith(CLAVE);
    // signOut revocaría en el servidor la sesión que se traspasa (POST /logout?scope=local).
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it.each([
    ['ciudadana', { personal: false }],
    ['anónima', { personal: true, anonimo: true }],
    ['sin sesión', { sesion: null }],
    ['sin vencimiento', { sesion: { access_token: 'a', refresh_token: 'r' } }],
  ])('con sesión %s devuelve null y no borra nada', async (_caso, extra) => {
    const { servicio, almacen, auth } = montar({ superficie: 'portal', ...extra });
    await expect(servicio.preparar()).resolves.toBeNull();
    expect(almacen.removeItem).not.toHaveBeenCalled();
    expect(auth.stopAutoRefresh).not.toHaveBeenCalled();
  });

  it('irAlBackoffice: cierra la copia local ANTES de location.assign y la URL lleva volver y el fragmento completo', async () => {
    const { orden, asignar } = montar({ superficie: 'portal' });
    await TestBed.inject(NavegacionBackofficeService).irAlBackoffice('/backoffice/expediente/QTP-2026-000001');
    expect(orden.indexOf(`removeItem ${CLAVE}`)).toBeLessThan(orden.findIndex((o) => o.startsWith('assign ')));
    const url = new URL(asignar.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe('https://backoffice.qtpillo.test/entrar');
    expect(url.searchParams.get('volver')).toBe('/backoffice/expediente/QTP-2026-000001');
    const p = new URLSearchParams(url.hash.slice(1));
    expect([...p.keys()]).toEqual(['access_token', 'refresh_token', 'expires_in', 'expires_at', 'token_type', 'type']);
  });

  it('irAlBackoffice con sesión ciudadana: sin fragmento ni cierre de sesión', async () => {
    const { asignar, almacen } = montar({ superficie: 'portal', personal: false });
    await TestBed.inject(NavegacionBackofficeService).irAlBackoffice();
    expect(asignar).toHaveBeenCalledWith('https://backoffice.qtpillo.test/entrar?volver=%2Fbackoffice');
    expect(almacen.removeItem).not.toHaveBeenCalled();
  });
});

describe('TraspasoSesionService — valores por defecto', () => {
  it('lee location y usa history.replaceState, localStorage y Date.now', () => {
    TestBed.configureTestingModule({});
    const ubicacion = TestBed.inject(UBICACION_TRASPASO);
    expect(ubicacion.leer().pathname).toBe(globalThis.location.pathname);
    const reemplazar = vi.spyOn(globalThis.history, 'replaceState');
    ubicacion.reemplazar(globalThis.location.pathname);
    expect(reemplazar).toHaveBeenCalledWith(globalThis.history.state, '', globalThis.location.pathname);
    reemplazar.mockRestore();
    expect(TestBed.inject(ALMACEN_SESION)).toBe(globalThis.localStorage);
    expect(Math.abs(TestBed.inject(RELOJ_TRASPASO)() - Date.now())).toBeLessThan(1000);
  });
});
