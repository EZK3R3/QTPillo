import { Component, computed, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthApiError, AuthRetryableFetchError, type User } from '@supabase/supabase-js';
import { vi } from 'vitest';

import { PUERTO_CAPTCHA } from '../../compartido/captcha/puerto-captcha';
import { NavegacionBackofficeService } from '../../compartido/clientes/navegacion-backoffice.service';
import { SesionService, type ResultadoComprobacionContrasena, type RolUsuario, type TipoEnlaceCorreo } from '../../compartido/clientes/sesion.service';
import type { Superficie } from '../../compartido/superficie/superficie';
import { SUPERFICIE, URL_PORTAL } from '../../compartido/superficie/superficie-activa';
import { ALMACEN_COLA, type AlmacenCola } from '../captura/servicios/almacen-cola';
import { CARGADOR_CONTRASENAS_COMUNES } from './campo-contrasena.component';
import { ConfirmarCorreoComponent, ETIQUETA_CONTRASENA_CUENTA, TEXTO_CONTRASENA_CUENTA, TEXTO_VOLVER_A_LA_APP } from './confirmar-correo.component';
import { CONTRASENAS_COMUNES } from './contrasenas-comunes';
import { MENSAJE_CONTRASENA_CORREO, MENSAJE_CONTRASENA_VACIA, MENSAJE_ENLACE_INVALIDO } from './credenciales.logica';
import { CONTAR_REPORTES_PROPIOS } from './paginas-credenciales';

/**
 * AC-07 (E7.1, E7.2, E7.4), AC-04 (E4.3), AC-01 E1.3 — `/confirmar-correo#token_hash=…&type=email|email_change|invite`;
 * alta en `portal` y `todo`: la contraseña antes de confirmar y «Confirmar y guardar» en una sola acción (verify y
 * asegurar la contraseña), estado intermedio con «Reintentar» y salida de la página; cuenta abierta con «¿No es tu
 * cuenta?» y aviso de otra cuenta abierta. Datos sintéticos.
 */

const HASH = 'f0e1d2c3b4a5968778695a4b3c2d1e0ff0e1d2c3b4a5968778695a4b';
const CORREO = 'persona.confirma@example.com';
const NUEVA = 'Cumbre-Nevada-2027';
const PROPIA = 'Brisa-Andina-2026';
const enlace = (tipo: string) => `/confirmar-correo#token_hash=${HASH}&type=${tipo}`;

interface OpcionesMontaje {
  readonly anonima?: boolean;
  /** Otra cuenta con correo abierta al llegar (`otra.cuenta@example.com`). */
  readonly otraCuenta?: boolean;
  readonly rol?: RolUsuario | null;
  readonly superficie?: Superficie;
  readonly reportes?: number | null;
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
    cargando: signal(false),
    listo: () => Promise.resolve(),
    tieneSesion: computed(() => usuario() !== null),
    esAnonimo: computed(() => usuario()?.is_anonymous ?? true),
    uid: computed(() => usuario()?.id ?? null),
    verificarEnlace: vi.fn(async (_tokenHash: string, tipo: TipoEnlaceCorreo, _captcha?: string | null): Promise<void> => {
      // `email_change` conserva el uid de la sesión anónima; `email` e `invite` abren la de la cuenta.
      usuario.set({ id: tipo === 'email_change' ? 'uid-anonimo' : 'uid-cuenta', email: CORREO, is_anonymous: false });
      rol.set(opciones.rol === undefined ? 'ciudadano' : opciones.rol);
    }),
    fijarContrasena: vi.fn(async (_nueva: string): Promise<void> => undefined),
    // Tras /verify Auth no exige la actual: responde 200 (la contraseña queda fijada) o 422 same_password; las dos, propia.
    comprobarContrasenaPropia: vi.fn(async (_clave: string): Promise<ResultadoComprobacionContrasena> => 'propia'),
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

/** Deja correr las promesas pendientes sin tocar un fixture ya destruido. */
async function vaciarTareas(): Promise<void> {
  for (let i = 0; i < 6; i++) await new Promise((resolver) => setTimeout(resolver, 0));
}

/** Una promesa que la prueba resuelve (o rechaza) cuando quiere. */
function diferida<T>() {
  let resolver!: (valor: T) => void;
  let rechazar!: (error: unknown) => void;
  const promesa = new Promise<T>((r, x) => {
    resolver = r;
    rechazar = x;
  });
  return { promesa, resolver, rechazar };
}

/** Proveedores de la página con los dobles de la sesión, el conteo, la cola, la lista de comunes y el CAPTCHA (sin router). */
function proveedores(sesion: ReturnType<typeof sesionFalsa>, contar: () => Promise<number | null>, opciones: OpcionesMontaje) {
  const almacen = {
    listar: vi.fn(async () => []),
    obtener: vi.fn(async () => undefined),
    guardar: vi.fn(async () => undefined),
    borrar: vi.fn(async () => undefined),
  } satisfies AlmacenCola;
  return [
    { provide: SesionService, useValue: sesion },
    { provide: SUPERFICIE, useValue: opciones.superficie ?? 'portal' },
    { provide: URL_PORTAL, useValue: '' },
    { provide: CONTAR_REPORTES_PROPIOS, useValue: contar },
    { provide: ALMACEN_COLA, useValue: almacen },
    { provide: CARGADOR_CONTRASENAS_COMUNES, useValue: async () => new Set(CONTRASENAS_COMUNES) },
    { provide: PUERTO_CAPTCHA, useValue: { activo: false, obtenerToken: vi.fn(async () => null), reiniciar: vi.fn() } },
    {
      provide: NavegacionBackofficeService,
      useValue: {
        externo: signal(false).asReadonly(),
        puedeIr: computed(() => sesion.rol() === 'validador' || sesion.rol() === 'administrador'),
        irAlBackoffice: vi.fn(async () => undefined),
      },
    },
  ];
}

async function montar(url: string, opciones: OpcionesMontaje = {}) {
  history.replaceState(null, '', url);
  const sesion = sesionFalsa(opciones);
  const contar = vi.fn(async () => (opciones.reportes === undefined ? 0 : opciones.reportes));
  TestBed.configureTestingModule({ providers: [provideRouter([]), ...proveedores(sesion, contar, opciones)] });
  const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  const fixture = TestBed.createComponent(ConfirmarCorreoComponent);
  const el = fixture.nativeElement as HTMLElement;
  const antesDePintar = { href: location.href, boton: el.querySelector('[data-testid="btn-continuar-enlace"]') };
  fixture.detectChanges();
  await asentar(fixture);
  const $ = <T extends HTMLElement = HTMLElement>(testid: string) => el.querySelector<T>(`[data-testid="${testid}"]`);
  const pantalla = () => $('pantalla-confirmar-correo');
  const paso = () => pantalla()?.getAttribute('data-paso');
  const escribir = (testid: string, texto: string) => {
    const campo = $<HTMLInputElement>(testid)!;
    campo.value = texto;
    campo.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  /** Pulsa el botón del paso `enlace` («Confirmar», «Aceptar la invitación» o «Confirmar y guardar»). */
  const continuar = async () => {
    $<HTMLButtonElement>('btn-continuar-enlace')!.click();
    await asentar(fixture);
  };
  /** Alta en `portal` y `todo`: escribe la contraseña de la cuenta y envía «Confirmar y guardar». */
  const confirmarYGuardar = async (contrasena = PROPIA) => {
    escribir('input-contrasena-comprobar', contrasena);
    $<HTMLFormElement>('form-comprobar-contrasena')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await asentar(fixture);
  };
  /** Estado intermedio: «Reintentar» (con la contraseña escrita, u otra). */
  const reintentar = async (contrasena?: string) => {
    if (contrasena !== undefined) escribir('input-contrasena-comprobar', contrasena);
    $<HTMLFormElement>('form-reintentar-contrasena')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await asentar(fixture);
  };
  const guardar = async (contrasena = NUEVA) => {
    escribir('input-contrasena-enlace', contrasena);
    $<HTMLFormElement>('form-contrasena-nueva')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await asentar(fixture);
  };
  const pulsar = async (testid: string) => {
    $<HTMLButtonElement>(testid)!.click();
    await asentar(fixture);
  };
  return { fixture, el, $, pantalla, paso, escribir, continuar, confirmarYGuardar, reintentar, guardar, pulsar, antesDePintar, sesion, contar, navegar };
}

describe('ConfirmarCorreoComponent', () => {
  afterEach(() => {
    history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
  });

  it('E1.3: abre el enlace de alta sin llamar a Auth y borra el token de la URL antes de pintar', async () => {
    const { $, pantalla, paso, antesDePintar, sesion } = await montar(enlace('email'));
    expect(antesDePintar.href).not.toContain(HASH);
    expect(antesDePintar.boton).toBeNull();
    expect(location.hash).toBe('');
    expect(paso()).toBe('enlace');
    expect(pantalla()?.getAttribute('data-tipo')).toBe('email');
    expect($('btn-continuar-enlace')?.textContent?.trim()).toBe('Confirmar y guardar');
    expect(sesion.verificarEnlace).not.toHaveBeenCalled();
    expect(sesion.comprobarContrasenaPropia).not.toHaveBeenCalled();
  });

  it('E7.4: abierta como app instalada no dice «Vuelve a la app»', async () => {
    vi.stubGlobal('matchMedia', (consulta: string) => ({ matches: consulta === '(display-mode: standalone)' }));
    const { $, confirmarYGuardar } = await montar(enlace('email'));
    await confirmarYGuardar();
    expect($('aviso-correo-confirmado')).not.toBeNull();
    expect($('aviso-volver-app')).toBeNull();
  });

  it('AC-06, E4.3: `email_change` con una sesión anónima con reportes no avisa; «Crea tu contraseña» y cuenta lista, sin asegurar nada', async () => {
    const { $, paso, continuar, guardar, sesion, contar } = await montar(enlace('email_change'), { anonima: true, reportes: 3 });
    expect($('aviso-reemplazo-sesion')).toBeNull();
    expect($('aviso-otra-cuenta')).toBeNull();
    expect($('form-comprobar-contrasena')).toBeNull();
    expect(contar).not.toHaveBeenCalled();
    expect($<HTMLButtonElement>('btn-continuar-enlace')?.disabled).toBe(false);
    expect($('btn-continuar-enlace')?.textContent?.trim()).toBe('Confirmar');
    await continuar();
    expect(sesion.verificarEnlace).toHaveBeenCalledWith(HASH, 'email_change', null);
    expect(paso()).toBe('contrasena');
    expect(document.activeElement?.textContent?.trim()).toBe('Crea tu contraseña');
    expect($('aviso-correo-confirmado')?.textContent).toContain('Tu correo quedó confirmado');
    expect($<HTMLInputElement>('input-correo-cuenta')?.value).toBe(CORREO);
    await guardar();
    expect(sesion.fijarContrasena.mock.calls).toEqual([[NUEVA]]);
    expect(paso()).toBe('listo');
    expect($('aviso-contrasena-cambiada')?.textContent).toContain('Cerramos tu sesión en los demás dispositivos');
    expect($('aviso-volver-app')?.textContent?.trim()).toBe(TEXTO_VOLVER_A_LA_APP);
    expect(document.activeElement?.textContent?.trim()).toBe('Tu cuenta quedó lista');
    expect(sesion.comprobarContrasenaPropia).not.toHaveBeenCalled();
  });

  it('`invite`: «Aceptar la invitación» → «Crea tu contraseña» → cuenta lista, sin «Vuelve a la app» ni asegurar', async () => {
    const { $, paso, continuar, guardar, sesion } = await montar(enlace('invite'), { superficie: 'backoffice', rol: 'validador' });
    expect($('btn-continuar-enlace')?.textContent?.trim()).toBe('Aceptar la invitación');
    await continuar();
    expect(sesion.verificarEnlace).toHaveBeenCalledWith(HASH, 'invite', null);
    expect(paso()).toBe('contrasena');
    expect($('aviso-correo-confirmado')?.textContent).toContain('Aceptaste la invitación');
    await guardar();
    expect(paso()).toBe('listo');
    expect($('aviso-contrasena-cambiada')).not.toBeNull();
    expect($('aviso-volver-app')).toBeNull();
    expect($('lnk-continuar-credenciales')?.getAttribute('href')).toBe('/backoffice');
    expect(sesion.comprobarContrasenaPropia).not.toHaveBeenCalled();
  });

  it('AC-04: `email` con una sesión anónima con reportes avisa y exige la casilla antes de confirmar', async () => {
    const { $, fixture, escribir, confirmarYGuardar, sesion, contar } = await montar(enlace('email'), { anonima: true, reportes: 2 });
    expect(contar).toHaveBeenCalledTimes(1);
    expect($('aviso-reemplazo-sesion')?.textContent).toContain('2 reportes');
    expect($('aviso-otra-cuenta')).toBeNull();
    const boton = $<HTMLButtonElement>('btn-continuar-enlace')!;
    expect(boton.disabled).toBe(true);
    escribir('input-contrasena-comprobar', PROPIA);
    await confirmarYGuardar();
    expect(sesion.verificarEnlace).not.toHaveBeenCalled();
    $<HTMLInputElement>('chk-reemplazar-sesion')!.click();
    await asentar(fixture);
    expect(boton.disabled).toBe(false);
    await confirmarYGuardar();
    expect(sesion.verificarEnlace).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['sin fragmento', '/confirmar-correo'],
    ['tipo de otra página', enlace('recovery')],
    ['tipo desconocido', enlace('magiclink')],
    ['token malformado', '/confirmar-correo#token_hash=%22%3E%3Cscript%3E&type=email'],
    ['token en la consulta', `/confirmar-correo?token_hash=${HASH}&type=email`],
  ])('E7.1: %s → ACC-ENLACE sin Auth y los caminos del portal para pedir otro', async (_caso, url) => {
    const { $, paso, pantalla, sesion } = await montar(url);
    expect(paso()).toBe('error');
    expect(pantalla()?.hasAttribute('data-tipo')).toBe(false);
    expect($('error-enlace')?.textContent).toContain('ACC-ENLACE');
    expect($('btn-continuar-enlace')).toBeNull();
    expect($('lnk-ingresar-credenciales')?.getAttribute('href')).toBe('/ingresar');
    expect($('lnk-crear-cuenta-credenciales')?.getAttribute('href')).toBe('/crear-cuenta');
    expect($('lnk-recuperar-credenciales')?.getAttribute('href')).toBe('/recuperar-contrasena');
    expect($('lnk-entrar-credenciales')).toBeNull();
    expect(location.href).not.toContain(HASH);
    expect(sesion.verificarEnlace).not.toHaveBeenCalled();
  });

  it('en el backoffice, el enlace roto lleva a «Entrar» y a crear una contraseña (no a páginas del portal)', async () => {
    const { $ } = await montar('/confirmar-correo', { superficie: 'backoffice' });
    expect($('lnk-entrar-credenciales')?.getAttribute('href')).toBe('/entrar');
    expect($('lnk-recuperar-credenciales')?.getAttribute('href')).toBe('/recuperar-contrasena');
    expect($('lnk-ingresar-credenciales')).toBeNull();
    expect($('lnk-crear-cuenta-credenciales')).toBeNull();
  });

  it('E7.2: vencido o usado → ACC-CODIGO con el texto del enlace; sin reintento ni contraseña asegurada', async () => {
    const { $, paso, confirmarYGuardar, sesion } = await montar(enlace('email'));
    sesion.verificarEnlace.mockRejectedValueOnce(new AuthApiError('Email link is invalid or has expired', 403, 'otp_expired'));
    await confirmarYGuardar();
    expect(paso()).toBe('error');
    expect($('error-enlace')?.textContent).toContain('ACC-CODIGO');
    expect($('error-enlace')?.textContent).toContain(MENSAJE_ENLACE_INVALIDO);
    expect($('btn-continuar-enlace')).toBeNull();
    expect($('lnk-ingresar-credenciales')?.getAttribute('href')).toBe('/ingresar');
    expect(sesion.comprobarContrasenaPropia).not.toHaveBeenCalled();
  });

  it('un límite al verificar se dice en el mismo paso y deja reintentar', async () => {
    const { $, paso, continuar, sesion } = await montar(enlace('invite'));
    sesion.verificarEnlace.mockRejectedValueOnce(new AuthApiError('Too many requests', 429, 'over_request_rate_limit'));
    await continuar();
    expect(paso()).toBe('enlace');
    expect($('error-enlace')?.textContent).toContain('ACC-LIMITE');
    await continuar();
    expect(paso()).toBe('contrasena');
  });

  it('una cuenta ciudadana que confirma en el backoffice ve «sin acceso» explicado', async () => {
    const { $, continuar } = await montar(enlace('email'), { superficie: 'backoffice', rol: 'ciudadano' });
    await continuar();
    expect($('aviso-correo-confirmado')).not.toBeNull();
    expect($('aviso-sin-acceso-credenciales')).not.toBeNull();
    expect($('lnk-continuar-credenciales')).toBeNull();
  });
});

describe('ConfirmarCorreoComponent — alta: la contraseña antes de confirmar, «Confirmar y guardar» en una sola acción', () => {
  afterEach(() => history.replaceState(null, '', '/'));

  it.each(['portal', 'todo'] as const)(
    '`email` en %s: el campo va en el paso del enlace (modo nueva) y escribir no llama a Auth',
    async (superficie) => {
      const { $, el, fixture, paso, escribir, sesion } = await montar(enlace('email'), { superficie });
      expect(paso()).toBe('enlace');
      const campo = $<HTMLInputElement>('input-contrasena-comprobar')!;
      expect(campo.getAttribute('autocomplete')).toBe('new-password');
      expect(el.querySelector(`label[for="${campo.id}"]`)?.textContent?.trim()).toBe(ETIQUETA_CONTRASENA_CUENTA);
      expect($('form-comprobar-contrasena')?.textContent).toContain(TEXTO_CONTRASENA_CUENTA);
      expect($('comprobaciones-contrasena-comprobar')).not.toBeNull();
      // Antes de confirmar no se conoce la cuenta: ni su correo ni «¿No es tu cuenta?».
      expect($('input-correo-comprobar')).toBeNull();
      expect($('btn-no-es-mi-cuenta')).toBeNull();
      expect($('btn-crear-contrasena-nueva')).toBeNull();
      escribir('input-contrasena-comprobar', PROPIA);
      await asentar(fixture);
      expect(sesion.verificarEnlace).not.toHaveBeenCalled();
      expect(sesion.comprobarContrasenaPropia).not.toHaveBeenCalled();
    },
  );

  it('AC-07, E7.4: «Confirmar y guardar» → un solo verify por token_hash y después asegura la contraseña → listo con el correo confirmado', async () => {
    const { $, paso, confirmarYGuardar, sesion, navegar } = await montar(enlace('email'));
    await confirmarYGuardar();
    expect(sesion.verificarEnlace.mock.calls).toEqual([[HASH, 'email', null]]);
    expect(sesion.comprobarContrasenaPropia.mock.calls).toEqual([[PROPIA]]);
    expect(sesion.verificarEnlace.mock.invocationCallOrder[0]).toBeLessThan(sesion.comprobarContrasenaPropia.mock.invocationCallOrder[0]);
    expect(paso()).toBe('listo');
    const aviso = $('aviso-correo-confirmado');
    expect(aviso?.textContent).toContain('Tu correo quedó confirmado y tu contraseña quedó guardada');
    expect($('aviso-volver-app')?.textContent?.trim()).toBe(TEXTO_VOLVER_A_LA_APP);
    expect(document.activeElement?.textContent?.trim()).toBe('Tu correo quedó confirmado');
    expect($('lnk-continuar-credenciales')?.getAttribute('href')).toBe('/mis-reportes');
    expect(sesion.fijarContrasena).not.toHaveBeenCalled();
    expect(sesion.cerrarSesion).not.toHaveBeenCalled();
    expect(navegar).not.toHaveBeenCalled();
  });

  it('el botón «Confirmar y guardar» envía el formulario; una doble pulsación hace un solo verify', async () => {
    const { $, fixture, escribir, sesion, paso } = await montar(enlace('email'));
    escribir('input-contrasena-comprobar', PROPIA);
    const boton = $<HTMLButtonElement>('btn-continuar-enlace')!;
    expect(boton.getAttribute('type')).toBe('submit');
    boton.click();
    boton.click();
    await asentar(fixture);
    expect(sesion.verificarEnlace).toHaveBeenCalledTimes(1);
    expect(sesion.comprobarContrasenaPropia).toHaveBeenCalledTimes(1);
    expect(paso()).toBe('listo');
  });

  it.each([
    ['vacía', '', 'ACC-DATOS', MENSAJE_CONTRASENA_VACIA],
    ['común', '12345678', 'ACC-CONTRASENA-COMUN', 'común'],
    ['corta', 'Qx7#pLm', 'ACC-CONTRASENA-CORTA', '8 caracteres'],
  ])('contraseña %s → el error en su campo con foco, sin verificar ni guardar nada', async (_caso, clave, codigo, texto) => {
    const { $, paso, confirmarYGuardar, sesion } = await montar(enlace('email'));
    await confirmarYGuardar(clave);
    expect(paso()).toBe('enlace');
    expect($('error-contrasena-comprobar')?.textContent).toContain(codigo);
    expect($('error-contrasena-comprobar')?.textContent).toContain(texto);
    expect(document.activeElement).toBe($('input-contrasena-comprobar'));
    expect(sesion.verificarEnlace).not.toHaveBeenCalled();
    expect(sesion.comprobarContrasenaPropia).not.toHaveBeenCalled();
  });

  it('un error de red al verificar deja el enlace sin usar: se dice en el paso y se reintenta con la misma contraseña', async () => {
    const { $, paso, confirmarYGuardar, sesion } = await montar(enlace('email'));
    sesion.verificarEnlace.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0));
    await confirmarYGuardar();
    expect(paso()).toBe('enlace');
    expect($('error-enlace')?.textContent).toContain('ACC-RED');
    expect(sesion.comprobarContrasenaPropia).not.toHaveBeenCalled();
    expect($<HTMLInputElement>('input-contrasena-comprobar')?.value).toBe(PROPIA);
    await confirmarYGuardar();
    expect(sesion.verificarEnlace).toHaveBeenCalledTimes(2);
    expect(paso()).toBe('listo');
  });

  it('red al guardar la contraseña → estado intermedio `comprobar` con ACC-RED; «Reintentar» sin volver a verificar → listo', async () => {
    const { $, paso, confirmarYGuardar, reintentar, sesion } = await montar(enlace('email'));
    sesion.comprobarContrasenaPropia.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0));
    await confirmarYGuardar();
    expect(paso()).toBe('comprobar');
    expect(document.activeElement?.textContent?.trim()).toBe('Falta guardar tu contraseña');
    expect($('error-comprobar-contrasena')?.textContent).toContain('ACC-RED');
    expect($('error-comprobar-contrasena')?.getAttribute('aria-live')).toBe('polite');
    expect($<HTMLInputElement>('input-contrasena-comprobar')?.value).toBe(PROPIA);
    expect($('correo-cuenta-abierta')?.textContent).toContain('p***a@example.com');
    expect($('btn-reintentar-comprobacion')?.textContent?.trim()).toBe('Reintentar');
    await reintentar();
    expect(sesion.verificarEnlace).toHaveBeenCalledTimes(1);
    expect(sesion.comprobarContrasenaPropia.mock.calls).toEqual([[PROPIA], [PROPIA]]);
    expect(paso()).toBe('listo');
    expect(sesion.cerrarSesion).not.toHaveBeenCalled();
  });

  it('una contraseña parecida al correo (solo se conoce al verificar) va al estado intermedio sin guardarse; con otra, listo', async () => {
    const { $, paso, confirmarYGuardar, reintentar, sesion } = await montar(enlace('email'));
    await confirmarYGuardar('persona.confirma2026');
    expect(sesion.verificarEnlace).toHaveBeenCalledTimes(1);
    expect(paso()).toBe('comprobar');
    expect($('error-contrasena-comprobar')?.textContent).toContain(MENSAJE_CONTRASENA_CORREO);
    expect(sesion.comprobarContrasenaPropia).not.toHaveBeenCalled();
    await reintentar(NUEVA);
    expect(sesion.comprobarContrasenaPropia.mock.calls).toEqual([[NUEVA]]);
    expect(paso()).toBe('listo');
  });

  it('ajena (defensa: tras /verify Auth no la da) → cierra la sesión local y lleva a crear una contraseña con el correo en el estado', async () => {
    const { confirmarYGuardar, sesion, navegar } = await montar(enlace('email'));
    sesion.comprobarContrasenaPropia.mockResolvedValueOnce('ajena');
    await confirmarYGuardar();
    expect(sesion.cerrarSesion.mock.calls).toEqual([['local']]);
    expect(navegar.mock.calls).toEqual([['/recuperar-contrasena', { state: { motivo: 'proteger', correo: CORREO } }]]);
    expect(sesion.cerrarSesion.mock.invocationCallOrder[0]).toBeLessThan(navegar.mock.invocationCallOrder[0]);
  });

  it('`email` en el backoffice es el enlace mágico del personal: «Confirmar» sin contraseña → listo', async () => {
    const { $, paso, continuar, sesion } = await montar(enlace('email'), { superficie: 'backoffice', rol: 'validador' });
    expect($('form-comprobar-contrasena')).toBeNull();
    expect($('btn-continuar-enlace')?.textContent?.trim()).toBe('Confirmar');
    await continuar();
    expect(paso()).toBe('listo');
    expect(sesion.comprobarContrasenaPropia).not.toHaveBeenCalled();
    expect($('lnk-continuar-credenciales')?.getAttribute('href')).toBe('/backoffice');
  });
});

describe('ConfirmarCorreoComponent — cuenta abierta (A-09, A-10)', () => {
  afterEach(() => history.replaceState(null, '', '/'));

  it('A-10: con otra cuenta con correo abierta avisa (informativo, sin casilla) y al verificar deja de avisar', async () => {
    const { $, paso, continuar, sesion } = await montar(enlace('invite'), { otraCuenta: true });
    const aviso = $('aviso-otra-cuenta');
    expect(aviso?.textContent?.trim()).toBe('Tienes abierta la cuenta o***a@example.com; al continuar, se cerrará en este dispositivo.');
    expect(aviso?.getAttribute('data-tono')).toBe('info');
    expect($('aviso-reemplazo-sesion')).toBeNull();
    expect($<HTMLButtonElement>('btn-continuar-enlace')?.disabled).toBe(false);
    await continuar();
    expect(sesion.verificarEnlace).toHaveBeenCalledTimes(1);
    expect(paso()).toBe('contrasena');
    expect($('aviso-otra-cuenta')).toBeNull();
  });

  it('A-10: un error al verificar deja el aviso de la misma cuenta abierta', async () => {
    const { $, confirmarYGuardar, sesion } = await montar(enlace('email'), { otraCuenta: true });
    sesion.verificarEnlace.mockRejectedValueOnce(new AuthApiError('Too many requests', 429, 'over_request_rate_limit'));
    await confirmarYGuardar();
    expect($('aviso-otra-cuenta')?.textContent).toContain('o***a@example.com');
  });

  it('A-09: en listo se ve la cuenta que quedó abierta, enmascarada, con «¿No es tu cuenta? Cerrar sesión»', async () => {
    const { $, confirmarYGuardar } = await montar(enlace('email'));
    await confirmarYGuardar();
    const cuenta = $('correo-cuenta-abierta');
    expect(cuenta?.textContent).toContain('p***a@example.com');
    expect(cuenta?.textContent).not.toContain(CORREO);
    expect($('btn-no-es-mi-cuenta')?.textContent?.trim()).toBe('¿No es tu cuenta? Cerrar sesión');
  });

  it.each([
    ['listo (invitación en el backoffice)', 'invite', 'backoffice', '/entrar'],
    ['el estado intermedio (alta en el portal)', 'email', 'portal', '/ingresar'],
  ] as const)('A-09: «¿No es tu cuenta? Cerrar sesión» desde %s cierra la sesión local y lo dice', async (_caso, tipo, superficie, entrada) => {
    const { $, paso, continuar, confirmarYGuardar, guardar, pulsar, sesion, navegar } = await montar(enlace(tipo), {
      superficie,
      rol: superficie === 'backoffice' ? 'validador' : 'ciudadano',
    });
    if (tipo === 'invite') {
      await continuar();
      await guardar();
    } else {
      sesion.comprobarContrasenaPropia.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0));
      await confirmarYGuardar();
      expect(paso()).toBe('comprobar');
    }
    await pulsar('btn-no-es-mi-cuenta');
    expect(sesion.cerrarSesion.mock.calls).toEqual([['local']]);
    expect(paso()).toBe('cerrada');
    expect($('aviso-sesion-cerrada')).not.toBeNull();
    expect($('lnk-entrar-tras-cierre')?.getAttribute('href')).toBe(entrada);
    expect(document.activeElement?.textContent?.trim()).toBe('Cerramos la sesión en este dispositivo');
    expect(navegar).not.toHaveBeenCalled();
  });

  it('A-09: si la sesión sigue abierta tras el error, lo dice con su código y se reintenta', async () => {
    const { $, paso, confirmarYGuardar, pulsar, sesion } = await montar(enlace('email'));
    await confirmarYGuardar();
    sesion.cerrarSesion.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0));
    await pulsar('btn-no-es-mi-cuenta');
    expect(paso()).toBe('listo');
    expect($('error-no-es-mi-cuenta')?.textContent).toContain('ACC-RED');
    await pulsar('btn-no-es-mi-cuenta');
    expect(paso()).toBe('cerrada');
  });
});

/** Otra ruta a la que se sale de `/confirmar-correo`. */
@Component({ template: '<p>Otra página</p>' })
class OtraPaginaComponent {}

describe('ConfirmarCorreoComponent — salir de la página', () => {
  afterEach(() => history.replaceState(null, '', '/'));

  it('salir antes de pulsar «Confirmar y guardar» (con la contraseña escrita) no verifica ni cierra nada', async () => {
    const { fixture, escribir, sesion } = await montar(enlace('email'));
    escribir('input-contrasena-comprobar', PROPIA);
    fixture.destroy();
    await vaciarTareas();
    expect(sesion.verificarEnlace).not.toHaveBeenCalled();
    expect(sesion.comprobarContrasenaPropia).not.toHaveBeenCalled();
    expect(sesion.cerrarSesion).not.toHaveBeenCalled();
  });

  it('con el router: navegar a otra ruta desde el estado intermedio cierra la sesión local de la cuenta del enlace', async () => {
    history.replaceState(null, '', enlace('email'));
    const sesion = sesionFalsa({});
    sesion.comprobarContrasenaPropia.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'confirmar-correo', component: ConfirmarCorreoComponent },
          { path: 'mis-reportes', component: OtraPaginaComponent },
        ]),
        ...proveedores(sesion, async () => 0, {}),
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/confirmar-correo', ConfirmarCorreoComponent);
    const $ = <T extends HTMLElement = HTMLElement>(testid: string) => harness.routeNativeElement?.querySelector<T>(`[data-testid="${testid}"]`) ?? null;
    const campo = $<HTMLInputElement>('input-contrasena-comprobar')!;
    campo.value = PROPIA;
    campo.dispatchEvent(new Event('input'));
    $<HTMLFormElement>('form-comprobar-contrasena')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => {
      harness.detectChanges();
      expect($('pantalla-confirmar-correo')?.getAttribute('data-paso')).toBe('comprobar');
    });
    expect(sesion.cerrarSesion).not.toHaveBeenCalled();
    await harness.navigateByUrl('/mis-reportes', OtraPaginaComponent);
    expect(sesion.cerrarSesion.mock.calls).toEqual([['local']]);
    expect(sesion.tieneSesion()).toBe(false);
  });

  it('salir del estado intermedio no espera a Auth y, si el cierre falla, no queda un rechazo sin atender', async () => {
    const primero = await montar(enlace('email'));
    primero.sesion.comprobarContrasenaPropia.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0));
    await primero.confirmarYGuardar();
    primero.sesion.cerrarSesion.mockImplementationOnce(() => new Promise<void>(() => undefined));
    primero.fixture.destroy();
    expect(primero.sesion.cerrarSesion.mock.calls).toEqual([['local']]);
    TestBed.resetTestingModule();

    const segundo = await montar(enlace('email'));
    segundo.sesion.comprobarContrasenaPropia.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0));
    await segundo.confirmarYGuardar();
    segundo.sesion.cerrarSesion.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0));
    segundo.fixture.destroy();
    await vaciarTareas();
    expect(segundo.sesion.cerrarSesion).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['listo (contraseña asegurada)', enlace('email'), 'portal'],
    ['el enlace mágico del personal en el backoffice (listo)', enlace('email'), 'backoffice'],
    ['la invitación, al crear la contraseña (contrasena)', enlace('invite'), 'backoffice'],
  ] as const)('%s: salir no cierra la sesión', async (_caso, url, superficie) => {
    const { fixture, continuar, confirmarYGuardar, sesion } = await montar(url, { superficie, rol: 'validador' });
    if (superficie === 'portal') await confirmarYGuardar();
    else await continuar();
    fixture.destroy();
    await vaciarTareas();
    expect(sesion.cerrarSesion).not.toHaveBeenCalled();
  });

  it('tras «¿No es tu cuenta?» en el estado intermedio, salir no vuelve a cerrar', async () => {
    const { fixture, confirmarYGuardar, pulsar, paso, sesion } = await montar(enlace('email'));
    sesion.comprobarContrasenaPropia.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0));
    await confirmarYGuardar();
    await pulsar('btn-no-es-mi-cuenta');
    expect(paso()).toBe('cerrada');
    fixture.destroy();
    await vaciarTareas();
    expect(sesion.cerrarSesion).toHaveBeenCalledTimes(1);
  });

  it('salir mientras se verifica: la acción termina y, con la contraseña asegurada, no cierra ni navega', async () => {
    const { $, fixture, escribir, sesion, navegar } = await montar(enlace('email'));
    const verificacion = diferida<void>();
    const verificar = sesion.verificarEnlace.getMockImplementation()!;
    sesion.verificarEnlace.mockImplementationOnce(async (tokenHash, tipo, captcha) => {
      await verificacion.promesa;
      return verificar(tokenHash, tipo, captcha);
    });
    escribir('input-contrasena-comprobar', PROPIA);
    $<HTMLFormElement>('form-comprobar-contrasena')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await vaciarTareas();
    fixture.destroy();
    verificacion.resolver();
    await vaciarTareas();
    expect(sesion.comprobarContrasenaPropia.mock.calls).toEqual([[PROPIA]]);
    expect(sesion.cerrarSesion).not.toHaveBeenCalled();
    expect(navegar).not.toHaveBeenCalled();
    expect(sesion.tieneSesion()).toBe(true);
  });

  it.each([
    ['falla', () => Promise.reject(new AuthRetryableFetchError('Failed to fetch', 0))],
    ['responde ajena (defensa)', () => Promise.resolve<ResultadoComprobacionContrasena>('ajena')],
  ] as const)('salir mientras se guarda la contraseña: si %s, cierra la sesión local al llegar la respuesta y no navega', async (_caso, respuesta) => {
    const { $, fixture, escribir, sesion, navegar } = await montar(enlace('email'));
    const guardado = diferida<void>();
    sesion.comprobarContrasenaPropia.mockImplementationOnce(async () => {
      await guardado.promesa;
      return respuesta();
    });
    escribir('input-contrasena-comprobar', PROPIA);
    $<HTMLFormElement>('form-comprobar-contrasena')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(sesion.comprobarContrasenaPropia).toHaveBeenCalledTimes(1));
    fixture.destroy();
    expect(sesion.cerrarSesion).not.toHaveBeenCalled();
    guardado.resolver();
    await vaciarTareas();
    expect(sesion.cerrarSesion.mock.calls).toEqual([['local']]);
    expect(navegar).not.toHaveBeenCalled();
  });

  it('salir mientras se verifica un enlace que ya no sirve: no hay sesión que cerrar', async () => {
    const { $, fixture, escribir, sesion } = await montar(enlace('email'));
    const verificacion = diferida<void>();
    sesion.verificarEnlace.mockImplementationOnce(() => verificacion.promesa);
    escribir('input-contrasena-comprobar', PROPIA);
    $<HTMLFormElement>('form-comprobar-contrasena')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await vaciarTareas();
    fixture.destroy();
    verificacion.rechazar(new AuthApiError('Email link is invalid or has expired', 403, 'otp_expired'));
    await vaciarTareas();
    expect(sesion.comprobarContrasenaPropia).not.toHaveBeenCalled();
    expect(sesion.cerrarSesion).not.toHaveBeenCalled();
  });
});
