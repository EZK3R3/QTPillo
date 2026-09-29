import { computed, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthApiError, AuthRetryableFetchError, type User } from '@supabase/supabase-js';
import { vi } from 'vitest';

import { PUERTO_CAPTCHA } from '../../compartido/captcha/puerto-captcha';
import { NavegacionBackofficeService } from '../../compartido/clientes/navegacion-backoffice.service';
import { SesionService, type RolUsuario } from '../../compartido/clientes/sesion.service';
import type { Superficie } from '../../compartido/superficie/superficie';
import { SUPERFICIE, URL_PORTAL } from '../../compartido/superficie/superficie-activa';
import { ALMACEN_COLA, type AlmacenCola } from '../captura/servicios/almacen-cola';
import { CARGADOR_CONTRASENAS_COMUNES } from './campo-contrasena.component';
import { CONTRASENAS_COMUNES } from './contrasenas-comunes';
import { MENSAJE_ENLACE_INCOMPLETO, MENSAJE_ENLACE_INVALIDO } from './credenciales.logica';
import { CONTAR_REPORTES_PROPIOS } from './paginas-credenciales';
import { RestablecerContrasenaComponent } from './restablecer-contrasena.component';

/**
 * AC-08 (E8.1), AC-07 (E7.1, E7.2), AC-01 E1.3, AC-17 E17.3, AC-04 — `/restablecer-contrasena#token_hash=…&type=recovery`;
 * cuenta abierta con «¿No es tu cuenta?» (A-09) y aviso de otra cuenta abierta (A-10).
 */

const HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c';
const CORREO = 'persona.enlace@example.com';
const NUEVA = 'Cumbre-Nevada-2027';
const ENLACE = `/restablecer-contrasena#token_hash=${HASH}&type=recovery`;

interface OpcionesMontaje {
  readonly anonima?: boolean;
  /** Otra cuenta con correo abierta al llegar (`otra.cuenta@example.com`). */
  readonly otraCuenta?: boolean;
  readonly cargando?: boolean;
  readonly rol?: RolUsuario | null;
  readonly superficie?: Superficie;
  readonly reportes?: number | null;
  readonly captcha?: boolean;
}

function sesionFalsa(opciones: OpcionesMontaje) {
  const inicial: Partial<User> | null = opciones.anonima
    ? { id: 'uid-anonimo', is_anonymous: true }
    : opciones.otraCuenta
      ? { id: 'uid-otra', is_anonymous: false, email: 'otra.cuenta@example.com' }
      : null;
  const usuario = signal<Partial<User> | null>(inicial);
  const rol = signal<RolUsuario | null>(null);
  return {
    usuario,
    rol,
    cargando: signal(opciones.cargando ?? false),
    listo: () => Promise.resolve(),
    tieneSesion: computed(() => usuario() !== null),
    esAnonimo: computed(() => usuario()?.is_anonymous ?? true),
    uid: computed(() => usuario()?.id ?? null),
    verificarEnlace: vi.fn(async (_tokenHash: string, _tipo: string, _captcha?: string | null): Promise<void> => {
      usuario.set({ id: 'uid-cuenta', email: CORREO, is_anonymous: false });
      rol.set(opciones.rol === undefined ? 'ciudadano' : opciones.rol);
    }),
    fijarContrasena: vi.fn(async (_nueva: string): Promise<void> => undefined),
    // Como auth-js 2.116: la sesión local se borra aunque el servidor falle.
    cerrarSesion: vi.fn(async (_alcance?: 'local' | 'global'): Promise<void> => {
      usuario.set(null);
      rol.set(null);
    }),
  };
}

async function asentar(fixture: ComponentFixture<unknown>): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await new Promise((resolver) => setTimeout(resolver, 0));
    fixture.detectChanges();
    await fixture.whenStable();
  }
}

async function montar(url: string, opciones: OpcionesMontaje = {}) {
  history.replaceState(null, '', url);
  const sesion = sesionFalsa(opciones);
  const contar = vi.fn(async () => (opciones.reportes === undefined ? 0 : opciones.reportes));
  const almacen = {
    listar: vi.fn(async () => []),
    obtener: vi.fn(async () => undefined),
    guardar: vi.fn(async () => undefined),
    borrar: vi.fn(async () => undefined),
  } satisfies AlmacenCola;
  const captcha = { activo: opciones.captcha ?? false, obtenerToken: vi.fn(async () => 'token-captcha'), reiniciar: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: SesionService, useValue: sesion },
      { provide: SUPERFICIE, useValue: opciones.superficie ?? 'portal' },
      { provide: URL_PORTAL, useValue: '' },
      { provide: CONTAR_REPORTES_PROPIOS, useValue: contar },
      { provide: ALMACEN_COLA, useValue: almacen },
      { provide: CARGADOR_CONTRASENAS_COMUNES, useValue: async () => new Set(CONTRASENAS_COMUNES) },
      { provide: PUERTO_CAPTCHA, useValue: captcha },
      {
        provide: NavegacionBackofficeService,
        useValue: {
          externo: signal(false).asReadonly(),
          puedeIr: computed(() => sesion.rol() === 'validador' || sesion.rol() === 'administrador'),
          irAlBackoffice: vi.fn(async () => undefined),
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(RestablecerContrasenaComponent);
  const el = fixture.nativeElement as HTMLElement;
  // El constructor ya corrió y la plantilla aún no se pintó.
  const antesDePintar = { href: location.href, hash: location.hash, boton: el.querySelector('[data-testid="btn-continuar-enlace"]') };
  fixture.detectChanges();
  await asentar(fixture);
  const $ = <T extends HTMLElement = HTMLElement>(testid: string) => el.querySelector<T>(`[data-testid="${testid}"]`);
  const paso = () => $('pantalla-restablecer-contrasena')?.getAttribute('data-paso');
  const continuar = async () => {
    $<HTMLButtonElement>('btn-continuar-enlace')!.click();
    await asentar(fixture);
  };
  const guardar = async (contrasena = NUEVA) => {
    const campo = $<HTMLInputElement>('input-contrasena-enlace')!;
    campo.value = contrasena;
    campo.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    $<HTMLFormElement>('form-contrasena-nueva')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await asentar(fixture);
  };
  return { fixture, el, $, paso, continuar, guardar, antesDePintar, sesion, contar, captcha };
}

describe('RestablecerContrasenaComponent', () => {
  afterEach(() => history.replaceState(null, '', '/'));

  it('E1.3, E17.3: lee el enlace y lo borra de la URL antes de pintar, sin llamar a Auth', async () => {
    const { $, paso, antesDePintar, sesion, el } = await montar(ENLACE);
    expect(antesDePintar.hash).toBe('');
    expect(antesDePintar.href).not.toContain(HASH);
    expect(antesDePintar.boton).toBeNull();
    expect(location.pathname).toBe('/restablecer-contrasena');
    expect(paso()).toBe('enlace');
    expect($('btn-continuar-enlace')?.textContent?.trim()).toBe('Continuar');
    expect($<HTMLButtonElement>('btn-continuar-enlace')?.disabled).toBe(false);
    expect(el.textContent).not.toContain(HASH);
    expect(sesion.verificarEnlace).not.toHaveBeenCalled();
    expect(sesion.fijarContrasena).not.toHaveBeenCalled();
  });

  it('E8.1: «Continuar» verifica el token recovery una vez y pide la contraseña con el correo de solo lectura', async () => {
    const { $, paso, continuar, sesion } = await montar(ENLACE);
    await continuar();
    expect(sesion.verificarEnlace).toHaveBeenCalledTimes(1);
    expect(sesion.verificarEnlace).toHaveBeenCalledWith(HASH, 'recovery', null);
    expect(paso()).toBe('contrasena');
    expect(document.activeElement?.tagName).toBe('H2');
    expect(document.activeElement?.textContent?.trim()).toBe('Crea tu contraseña nueva');
    const correo = $<HTMLInputElement>('input-correo-cuenta');
    expect(correo?.value).toBe(CORREO);
    expect(correo?.readOnly).toBe(true);
    expect($('input-contrasena-enlace')?.getAttribute('autocomplete')).toBe('new-password');
  });

  it('una doble pulsación de «Continuar» verifica una sola vez', async () => {
    const { $, fixture, sesion } = await montar(ENLACE);
    const boton = $<HTMLButtonElement>('btn-continuar-enlace')!;
    boton.click();
    boton.click();
    await asentar(fixture);
    expect(sesion.verificarEnlace).toHaveBeenCalledTimes(1);
  });

  it('E8.1, E8.4: guarda la contraseña sin la actual y termina con el aviso y el destino por rol', async () => {
    const { $, paso, continuar, guardar, sesion } = await montar(ENLACE);
    await continuar();
    await guardar();
    expect(sesion.fijarContrasena.mock.calls).toEqual([[NUEVA]]);
    expect(paso()).toBe('listo');
    expect($('aviso-contrasena-cambiada')?.textContent).toContain('Cerramos tu sesión en los demás dispositivos');
    expect(document.activeElement?.textContent?.trim()).toBe('Tu contraseña nueva quedó guardada');
    expect($('lnk-continuar-credenciales')?.getAttribute('href')).toBe('/mis-reportes');
  });

  it('con rol del personal en su superficie, el destino es el backoffice', async () => {
    const { $, continuar, guardar } = await montar(ENLACE, { superficie: 'backoffice', rol: 'administrador' });
    await continuar();
    await guardar();
    expect($('lnk-continuar-credenciales')?.getAttribute('href')).toBe('/backoffice');
  });

  it.each([
    ['sin fragmento', '/restablecer-contrasena'],
    ['sin token', '/restablecer-contrasena#type=recovery'],
    ['tipo ajeno', `/restablecer-contrasena#token_hash=${HASH}&type=email`],
    ['token con otra forma', '/restablecer-contrasena#token_hash=corto&type=recovery'],
    ['token en la consulta', `/restablecer-contrasena?token_hash=${HASH}&type=recovery`],
  ])('E7.1: %s → ACC-ENLACE sin llamar a Auth, con un enlace para pedir otro', async (_caso, url) => {
    const { $, paso, sesion, el } = await montar(url);
    expect(paso()).toBe('error');
    expect($('error-enlace')?.textContent).toContain('ACC-ENLACE');
    expect($('error-enlace')?.textContent).toContain(MENSAJE_ENLACE_INCOMPLETO);
    expect($('btn-continuar-enlace')).toBeNull();
    expect($('lnk-pedir-otro-enlace')?.getAttribute('href')).toBe('/recuperar-contrasena');
    expect(location.hash).toBe('');
    expect(location.search).toBe('');
    expect(el.textContent).not.toContain(HASH);
    expect(sesion.verificarEnlace).not.toHaveBeenCalled();
    // Abrir la página con un enlace roto no mueve el foco.
    expect(document.activeElement?.tagName).not.toBe('H2');
  });

  it('E7.2: vencido o usado → ACC-CODIGO con el texto del enlace y sin reintento', async () => {
    const { $, paso, continuar, sesion } = await montar(ENLACE);
    sesion.verificarEnlace.mockRejectedValueOnce(new AuthApiError('Email link is invalid or has expired', 403, 'otp_expired'));
    await continuar();
    expect(paso()).toBe('error');
    expect($('error-enlace')?.textContent).toContain('ACC-CODIGO');
    expect($('error-enlace')?.textContent).toContain(MENSAJE_ENLACE_INVALIDO);
    expect($('error-enlace')?.textContent).not.toContain('expired');
    expect($('lnk-pedir-otro-enlace')?.getAttribute('href')).toBe('/recuperar-contrasena');
    expect($('btn-continuar-enlace')).toBeNull();
    expect(document.activeElement?.textContent?.trim()).toBe('No pudimos usar este enlace');
  });

  it('sin red → ACC-RED en el mismo paso; el reintento vuelve a verificar', async () => {
    const { $, paso, continuar, sesion } = await montar(ENLACE);
    sesion.verificarEnlace.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0));
    await continuar();
    expect(paso()).toBe('enlace');
    expect($('error-enlace')?.textContent).toContain('ACC-RED');
    await continuar();
    expect(sesion.verificarEnlace).toHaveBeenCalledTimes(2);
    expect(paso()).toBe('contrasena');
  });

  it('con el CAPTCHA activo, el token verificar viaja con el enlace', async () => {
    const { continuar, sesion, captcha } = await montar(ENLACE, { captcha: true });
    await continuar();
    expect(captcha.obtenerToken).toHaveBeenCalledWith('verificar', expect.any(HTMLElement));
    expect(sesion.verificarEnlace).toHaveBeenCalledWith(HASH, 'recovery', 'token-captcha');
  });

  it('AC-04: una sesión anónima con reportes exige la casilla antes de continuar', async () => {
    const { $, fixture, continuar, sesion, contar } = await montar(ENLACE, { anonima: true, reportes: 3 });
    expect(contar).toHaveBeenCalledTimes(1);
    expect($('aviso-reemplazo-sesion')?.textContent).toContain('3 reportes');
    const boton = $<HTMLButtonElement>('btn-continuar-enlace')!;
    expect(boton.disabled).toBe(true);
    await continuar();
    expect(sesion.verificarEnlace).not.toHaveBeenCalled();
    $<HTMLInputElement>('chk-reemplazar-sesion')!.click();
    await asentar(fixture);
    expect(boton.disabled).toBe(false);
    await continuar();
    expect(sesion.verificarEnlace).toHaveBeenCalledTimes(1);
  });

  it('mientras la sesión carga, «Continuar» espera', async () => {
    const { $, fixture, sesion } = await montar(ENLACE, { cargando: true });
    const boton = $<HTMLButtonElement>('btn-continuar-enlace')!;
    expect(boton.disabled).toBe(true);
    sesion.cargando.set(false);
    await asentar(fixture);
    expect(boton.disabled).toBe(false);
  });
});

describe('RestablecerContrasenaComponent — cuenta abierta (A-09, A-10)', () => {
  afterEach(() => history.replaceState(null, '', '/'));

  it('A-10: con otra cuenta con correo abierta avisa (informativo, sin casilla) y «Continuar» sigue habilitado', async () => {
    const { $, continuar, sesion } = await montar(ENLACE, { otraCuenta: true });
    const aviso = $('aviso-otra-cuenta');
    expect(aviso?.textContent?.trim()).toBe('Tienes abierta la cuenta o***a@example.com; al continuar, se cerrará en este dispositivo.');
    expect(aviso?.getAttribute('data-tono')).toBe('info');
    expect($('aviso-reemplazo-sesion')).toBeNull();
    expect($<HTMLButtonElement>('btn-continuar-enlace')?.disabled).toBe(false);
    await continuar();
    expect(sesion.verificarEnlace).toHaveBeenCalledTimes(1);
    expect($('aviso-otra-cuenta')).toBeNull();
  });

  it('A-10: sin sesión o con la anónima no hay aviso de otra cuenta', async () => {
    expect((await montar(ENLACE)).$('aviso-otra-cuenta')).toBeNull();
    TestBed.resetTestingModule();
    expect((await montar(ENLACE, { anonima: true, reportes: 0 })).$('aviso-otra-cuenta')).toBeNull();
  });

  it('A-09: al terminar muestra el correo enmascarado de la cuenta abierta y «¿No es tu cuenta? Cerrar sesión» cierra la local', async () => {
    const { $, fixture, continuar, guardar, sesion, paso } = await montar(ENLACE);
    await continuar();
    await guardar();
    expect(paso()).toBe('listo');
    const cuenta = $('correo-cuenta-abierta');
    expect(cuenta?.textContent).toContain('p***e@example.com');
    expect(cuenta?.textContent).not.toContain(CORREO);
    expect($('btn-no-es-mi-cuenta')?.textContent?.trim()).toBe('¿No es tu cuenta? Cerrar sesión');
    $<HTMLButtonElement>('btn-no-es-mi-cuenta')!.click();
    await asentar(fixture);
    expect(sesion.cerrarSesion.mock.calls).toEqual([['local']]);
    expect(paso()).toBe('cerrada');
    expect($('aviso-sesion-cerrada')).not.toBeNull();
    expect($('lnk-entrar-tras-cierre')?.getAttribute('href')).toBe('/ingresar');
    expect($('lnk-continuar-credenciales')).toBeNull();
    expect($('correo-cuenta-abierta')).toBeNull();
    expect(document.activeElement?.textContent?.trim()).toBe('Cerramos la sesión en este dispositivo');
  });

  it('A-09: en el backoffice, tras cerrar, «Entrar al backoffice»; si la sesión sigue abierta, el error con su código y se reintenta', async () => {
    const { $, fixture, continuar, guardar, sesion, paso } = await montar(ENLACE, { superficie: 'backoffice', rol: 'validador' });
    await continuar();
    await guardar();
    sesion.cerrarSesion.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0));
    $<HTMLButtonElement>('btn-no-es-mi-cuenta')!.click();
    await asentar(fixture);
    expect(paso()).toBe('listo');
    expect($('error-no-es-mi-cuenta')?.textContent).toContain('ACC-RED');
    $<HTMLButtonElement>('btn-no-es-mi-cuenta')!.click();
    await asentar(fixture);
    expect(paso()).toBe('cerrada');
    expect($('lnk-entrar-tras-cierre')?.getAttribute('href')).toBe('/entrar');
  });
});
