import { computed, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { SesionService, type ConflictoTraspaso, type EstadoTraspaso, type RolUsuario } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import type { Superficie } from '../../compartido/superficie/superficie';
import { SUPERFICIE, URL_PORTAL } from '../../compartido/superficie/superficie-activa';
import { ALMACEN_COLA } from '../captura/servicios/almacen-cola';
import { MENSAJES_ERROR, MENSAJE_CONTRASENA_VACIA, errorCredenciales } from '../credenciales/credenciales.logica';
import { MENSAJE_ENLACE_ENVIADO } from './acceso.logica';
import { EntrarComponent, MENSAJE_CORREO_ENTRAR, enlacePortalEntrar, errorEnlaceEntrar, errorEntradaPersonal } from './entrar.component';

/** S3 / DA-40 — `/entrar` con traspaso: «Abriendo el backoffice…», destino seguro y ACC-TRASPASO. */

async function montar(opciones: { traspaso: EstadoTraspaso; volver?: string; superficie?: Superficie; portalUrl?: string }) {
  const traspaso = signal<EstadoTraspaso>(opciones.traspaso);
  const conflictoTraspaso = signal<ConflictoTraspaso | null>(
    opciones.traspaso === 'confirmar' ? { actual: 'validadora@qtpillo.test', entrante: 'otra@qtpillo.test' } : null,
  );
  const confirmarTraspaso = vi.fn(async () => {
    conflictoTraspaso.set(null);
    traspaso.set('ok');
  });
  const rechazarTraspaso = vi.fn(() => {
    conflictoTraspaso.set(null);
    traspaso.set('ninguno');
  });
  let liberar: () => void = () => undefined;
  const listo = new Promise<void>((r) => (liberar = r));
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: SesionService,
        useValue: {
          traspaso,
          conflictoTraspaso,
          confirmarTraspaso,
          rechazarTraspaso,
          listo: () => listo,
          tieneSesion: signal(opciones.traspaso === 'ok'),
          esAnonimo: signal(false),
          esBackoffice: signal(opciones.traspaso === 'ok'),
        },
      },
      { provide: SupabaseService, useValue: { configurado: true } },
      { provide: SUPERFICIE, useValue: opciones.superficie ?? 'backoffice' },
      { provide: URL_PORTAL, useValue: opciones.portalUrl ?? '' },
      { provide: ALMACEN_COLA, useValue: { listar: async () => [] } },
    ],
  });
  const router = TestBed.inject(Router);
  const navegar = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
  const fixture = TestBed.createComponent(EntrarComponent);
  if (opciones.volver) fixture.componentRef.setInput('volver', opciones.volver);
  fixture.detectChanges();
  const $ = (testid: string) => (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  const terminar = async () => {
    liberar();
    await new Promise((r) => setTimeout(r));
    await fixture.whenStable();
    fixture.detectChanges();
  };
  return { fixture, traspaso, navegar, $, terminar, confirmarTraspaso, rechazarTraspaso };
}

describe('EntrarComponent — traspaso de sesión', () => {
  it('aplicando: «Abriendo el backoffice…» con role=status y aria-live, sin formulario', async () => {
    const { $ } = await montar({ traspaso: 'aplicando' });
    const estado = $('estado-traspaso');
    expect(estado?.getAttribute('role')).toBe('status');
    expect(estado?.getAttribute('aria-live')).toBe('polite');
    expect(estado?.getAttribute('data-estado')).toBe('aplicando');
    expect(estado?.textContent).toContain('Abriendo el backoffice…');
    expect($('form-entrar')).toBeNull();
    expect($('pantalla-entrar')?.getAttribute('data-traspaso')).toBe('aplicando');
  });

  it('ok: sigue a volver validado y deja de mostrar la pantalla de espera', async () => {
    const { navegar, $, terminar } = await montar({ traspaso: 'ok', volver: '/backoffice/metricas' });
    expect($('estado-traspaso')?.getAttribute('data-estado')).toBe('ok');
    await terminar();
    expect(navegar).toHaveBeenCalledWith('/backoffice/metricas');
    expect($('estado-traspaso')).toBeNull();
  });

  it('ok con volver ajeno: va al destino por defecto (sin redirección abierta)', async () => {
    const { navegar, terminar } = await montar({ traspaso: 'ok', volver: 'https://ajeno.test/robar' });
    await terminar();
    expect(navegar).toHaveBeenCalledWith('/backoffice');
  });

  it('rechazado: ACC-TRASPASO, «Entrar de nuevo» enfoca el correo y «Volver al portal» lleva al origen del portal', async () => {
    const { fixture, navegar, $, terminar } = await montar({ traspaso: 'rechazado', portalUrl: 'https://portal.qtpillo.test' });
    await terminar();
    expect(navegar).not.toHaveBeenCalled();
    const aviso = $('aviso-traspaso-rechazado');
    expect(aviso?.textContent).toContain('ACC-TRASPASO');
    expect($('lnk-volver-portal')?.getAttribute('href')).toBe('https://portal.qtpillo.test');
    expect($('form-entrar')).not.toBeNull();
    $('btn-entrar-de-nuevo')?.click();
    fixture.detectChanges();
    await new Promise<void>((r) => queueMicrotask(r));
    expect($('aviso-traspaso-rechazado')).toBeNull();
    expect(document.activeElement?.getAttribute('data-testid')).toBe('input-correo');
  });

  it('rechazado en todo sin portalUrl: «Volver al portal» es la portada de la misma app', async () => {
    const { $, terminar } = await montar({ traspaso: 'rechazado', superficie: 'todo' });
    await terminar();
    expect($('lnk-volver-portal')?.getAttribute('href')).toBe('/');
  });

  it('rechazado en backoffice sin portalUrl: no hay enlace a una portada inexistente', async () => {
    const { $, terminar } = await montar({ traspaso: 'rechazado', superficie: 'backoffice' });
    await terminar();
    expect($('aviso-traspaso-rechazado')).not.toBeNull();
    expect($('lnk-volver-portal')).toBeNull();
  });

  it('confirmar: «Vas a cambiar de cuenta» con las dos cuentas; «Entrar como …» aplica y sigue a volver', async () => {
    const { fixture, navegar, $, terminar, confirmarTraspaso } = await montar({ traspaso: 'confirmar', volver: '/backoffice/metricas' });
    await terminar();
    expect(navegar).not.toHaveBeenCalled();
    expect($('traspaso-cuenta-entrante')?.textContent).toBe('otra@qtpillo.test');
    expect($('traspaso-cuenta-actual')?.textContent).toBe('validadora@qtpillo.test');
    expect($('btn-confirmar-traspaso')?.textContent).toContain('Entrar como otra@qtpillo.test');
    expect($('btn-rechazar-traspaso')?.textContent).toContain('Seguir como validadora@qtpillo.test');
    $('btn-confirmar-traspaso')?.click();
    await vi.waitFor(() => expect(navegar).toHaveBeenCalledWith('/backoffice/metricas'));
    expect(confirmarTraspaso).toHaveBeenCalledTimes(1);
    fixture.detectChanges();
    expect($('aviso-traspaso-confirmar')).toBeNull();
  });

  it('confirmar: «Seguir como …» descarta el traspaso sin navegar', async () => {
    const { fixture, navegar, $, terminar, rechazarTraspaso } = await montar({ traspaso: 'confirmar' });
    await terminar();
    $('btn-rechazar-traspaso')?.click();
    fixture.detectChanges();
    expect(rechazarTraspaso).toHaveBeenCalledTimes(1);
    expect($('aviso-traspaso-confirmar')).toBeNull();
    expect(navegar).not.toHaveBeenCalled();
  });

  it('ninguno: el formulario de siempre, sin aviso de traspaso', async () => {
    const { navegar, $, terminar } = await montar({ traspaso: 'ninguno' });
    await terminar();
    expect($('form-entrar')).not.toBeNull();
    expect($('aviso-traspaso-rechazado')).toBeNull();
    expect(navegar).not.toHaveBeenCalled();
  });
});

/** DA-76 — `/entrar` con la cuenta de correo y contraseña: campo accesible, recuperación, vuelta al portal y enlace mágico. */

const CORREO = 'validador.sintetico@example.com';
const CLAVE = 'Brisa-Andina-2026';
const AUTH_CREDENCIALES = { name: 'AuthApiError', message: 'Invalid login credentials', status: 400, code: 'invalid_credentials' };

function sesionFormulario(inicial: { id: string; is_anonymous: boolean } | null = null) {
  const usuario = signal<{ id: string; is_anonymous: boolean } | null>(inicial);
  const rol = signal<RolUsuario | null>(null);
  return {
    usuario,
    rol,
    traspaso: signal<EstadoTraspaso>('ninguno'),
    listo: vi.fn(async () => undefined),
    tieneSesion: computed(() => usuario() !== null),
    esAnonimo: computed(() => usuario()?.is_anonymous ?? true),
    esBackoffice: computed(() => rol() === 'validador' || rol() === 'administrador'),
    entrarConContrasena: vi.fn(async (_email: string, _clave: string, _token?: string | null): Promise<RolUsuario | null> => 'validador'),
    entrarConEnlace: vi.fn(async (_email: string, _redirigirA: string, _token?: string | null): Promise<void> => undefined),
  };
}

async function esperar(fixture: ComponentFixture<EntrarComponent>, condicion: () => boolean): Promise<void> {
  await vi.waitFor(async () => {
    await new Promise<void>((resolver) => setTimeout(resolver, 0));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(condicion()).toBe(true);
  });
}

interface OpcionesFormulario {
  superficie?: Superficie;
  portalUrl?: string;
  volver?: string;
  /** Sesión ya abierta en el dispositivo (p. ej. la anónima de reporte). */
  usuario?: { id: string; is_anonymous: boolean };
  /** Envíos en la cola del dispositivo; `'error'` si no se pueden leer. */
  pendientes?: number | 'error';
  configurado?: boolean;
}

async function montarFormulario(op: OpcionesFormulario = {}) {
  const sesion = sesionFormulario(op.usuario ?? null);
  const pendientes = op.pendientes ?? 0;
  const almacen = {
    listar: async () => {
      if (pendientes === 'error') throw new Error('IndexedDB no disponible');
      return Array.from({ length: pendientes }, (_, i) => ({ reporte_id: `r-${i}` }));
    },
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: SesionService, useValue: sesion },
      { provide: SupabaseService, useValue: { configurado: op.configurado ?? true } },
      { provide: SUPERFICIE, useValue: op.superficie ?? 'backoffice' },
      { provide: URL_PORTAL, useValue: op.portalUrl ?? '' },
      { provide: ALMACEN_COLA, useValue: almacen },
    ],
  });
  const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  const fixture = TestBed.createComponent(EntrarComponent);
  if (op.volver) fixture.componentRef.setInput('volver', op.volver);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const raiz = fixture.nativeElement as HTMLElement;
  const $ = (testid: string) => raiz.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  /** Escribe como la persona: el navegador pinta (detección de cambios) antes del siguiente gesto. */
  const escribir = (testid: string, valor: string) => {
    const campo = $(testid) as HTMLInputElement;
    campo.value = valor;
    campo.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const enviar = () => $('form-entrar')?.dispatchEvent(new Event('submit', { cancelable: true }));
  /** Escribe, envía y espera a que Auth responda y el botón deje de estar ocupado. */
  const entrar = async (correo = CORREO, clave = CLAVE) => {
    const antes = sesion.entrarConContrasena.mock.calls.length;
    escribir('input-correo', correo);
    escribir('input-contrasena-entrar', clave);
    enviar();
    await esperar(fixture, () => sesion.entrarConContrasena.mock.calls.length > antes);
    await esperar(fixture, () => $('btn-entrar')?.getAttribute('aria-busy') !== 'true');
  };
  return { fixture, raiz, $, escribir, enviar, entrar, navegar, sesion };
}

describe('EntrarComponent — correo y contraseña (DA-76)', () => {
  it('la contraseña es qx-campo-contrasena (id entrar, current-password, «Mostrar», Bloq Mayús); enlaces a recuperar y al portal', async () => {
    const { $, raiz } = await montarFormulario({ portalUrl: 'https://portal.qtpillo.test' });
    const contrasena = $('input-contrasena-entrar') as HTMLInputElement;
    expect(contrasena.id).toBe('contrasena-entrar');
    expect(contrasena.type).toBe('password');
    expect(contrasena.getAttribute('autocomplete')).toBe('current-password');
    expect(raiz.querySelector('label[for="contrasena-entrar"]')?.textContent?.trim()).toBe('Contraseña');
    expect($('btn-mostrar-contrasena-entrar')?.getAttribute('aria-pressed')).toBe('false');
    expect(raiz.querySelector('[data-testid="input-contrasena"]')).toBeNull();
    expect($('comprobaciones-contrasena-entrar')).toBeNull();
    expect($('input-correo')?.getAttribute('autocomplete')).toBe('username');

    const recuperar = $('lnk-recuperar-entrar');
    expect(recuperar?.getAttribute('href')).toBe('/recuperar-contrasena');
    expect(recuperar?.textContent?.trim()).toBe('¿Olvidaste tu contraseña?');
    const portal = $('lnk-portal-entrar');
    expect(portal?.getAttribute('href')).toBe('https://portal.qtpillo.test/ingresar');
    expect(portal?.textContent?.trim()).toBe('Ir al portal');
    expect(portal?.closest('p')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('¿Eres ciudadano? Ir al portal');
    expect(raiz.querySelector('nav[aria-label="Otras opciones de acceso"]')?.contains(recuperar!)).toBe(true);
  });

  it('en la superficie backoffice sin PUBLIC_PORTAL_URL no hay «Ir al portal»; en todo va al /ingresar de la misma app', async () => {
    const sinPortal = await montarFormulario({ superficie: 'backoffice' });
    expect(sinPortal.$('lnk-portal-entrar')).toBeNull();
    expect(sinPortal.$('lnk-recuperar-entrar')?.getAttribute('href')).toBe('/recuperar-contrasena');
    TestBed.resetTestingModule();
    const todo = await montarFormulario({ superficie: 'todo', portalUrl: 'https://portal.qtpillo.test' });
    expect(todo.$('lnk-portal-entrar')?.getAttribute('href')).toBe('/ingresar');
  });

  it('entra con la contraseña: entrarConContrasena(correo, contraseña, null), vacía el campo y sigue a `volver` seguro', async () => {
    const { entrar, sesion, navegar, $ } = await montarFormulario({ volver: '/backoffice/metricas' });
    await entrar();
    expect(sesion.entrarConContrasena).toHaveBeenCalledExactlyOnceWith(CORREO, CLAVE, null);
    expect(navegar).toHaveBeenCalledWith('/backoffice/metricas');
    expect(($('input-contrasena-entrar') as HTMLInputElement).value).toBe('');
    expect($('error-acceso')?.textContent?.trim()).toBe('');
  });

  it('AC-12: credenciales erróneas, correo sin confirmar, inexistente o baneado → el mismo ACC-CREDENCIALES neutro; foco a la contraseña', async () => {
    const errores = [
      AUTH_CREDENCIALES,
      { name: 'AuthApiError', message: 'Email not confirmed', status: 400, code: 'email_not_confirmed' },
      { name: 'AuthApiError', message: 'User not found', status: 404, code: 'user_not_found' },
      { name: 'AuthApiError', message: 'User is banned', status: 400, code: 'user_banned' },
    ];
    const { entrar, sesion, $, raiz, navegar } = await montarFormulario();
    const textos = new Set<string>();
    for (const error of errores) {
      sesion.entrarConContrasena.mockRejectedValueOnce(error);
      await entrar();
      const texto = $('error-acceso')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
      expect(texto).toBe(`${MENSAJES_ERROR['ACC-CREDENCIALES']} (ACC-CREDENCIALES)`);
      textos.add(texto);
      expect(raiz.textContent).not.toMatch(/Invalid login|not confirmed|not found|banned|ACC-CONFIRMAR/i);
    }
    expect(textos.size).toBe(1);
    expect($('error-acceso')?.getAttribute('aria-live')).toBe('polite');
    expect(document.activeElement).toBe($('input-contrasena-entrar'));
    expect(navegar).not.toHaveBeenCalled();
  });

  it('ACC-DATOS en su campo y sin llamar a Auth: correo mal formado (aria-invalid y aria-describedby) y contraseña vacía', async () => {
    const { $, escribir, enviar, fixture, sesion } = await montarFormulario();
    escribir('input-correo', 'no-es-correo');
    escribir('input-contrasena-entrar', CLAVE);
    enviar();
    await esperar(fixture, () => $('error-correo-entrar') !== null);
    const correo = $('input-correo') as HTMLInputElement;
    expect(correo.getAttribute('aria-invalid')).toBe('true');
    expect(correo.getAttribute('aria-describedby')).toBe('error-correo-entrar');
    expect($('error-correo-entrar')?.textContent).toContain(MENSAJE_CORREO_ENTRAR);
    expect($('error-correo-entrar')?.textContent).toContain('ACC-DATOS');
    expect(document.activeElement).toBe(correo);

    escribir('input-correo', CORREO);
    escribir('input-contrasena-entrar', '');
    enviar();
    await esperar(fixture, () => $('error-contrasena-entrar') !== null);
    expect($('error-correo-entrar')).toBeNull();
    expect(correo.getAttribute('aria-invalid')).toBeNull();
    expect($('error-contrasena-entrar')?.textContent).toContain(MENSAJE_CONTRASENA_VACIA);
    expect($('input-contrasena-entrar')?.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe($('input-contrasena-entrar'));
    expect(sesion.entrarConContrasena).not.toHaveBeenCalled();
  });

  it('enlace mágico: RedirectTo es el origen desnudo (redireccionCorreo(location.origin)), sin ruta ni `volver`; cuenta inexistente → el mismo aviso', async () => {
    const { $, escribir, fixture, sesion } = await montarFormulario({ volver: '/backoffice/metricas' });
    escribir('input-correo', CORREO);
    $('btn-enlace')?.click();
    await esperar(fixture, () => $('aviso-enlace-enviado') !== null);
    expect(sesion.entrarConEnlace).toHaveBeenCalledExactlyOnceWith(CORREO, location.origin, null);
    expect(sesion.entrarConEnlace.mock.calls[0]?.[1]).not.toMatch(/\/backoffice|volver/);
    expect($('aviso-enlace-enviado')?.textContent).toContain(MENSAJE_ENLACE_ENVIADO);

    TestBed.resetTestingModule();
    const otra = await montarFormulario();
    otra.sesion.entrarConEnlace.mockRejectedValueOnce({ name: 'AuthApiError', message: 'Signups not allowed for otp', status: 422, code: 'otp_disabled' });
    otra.escribir('input-correo', 'nadie@example.com');
    otra.$('btn-enlace')?.click();
    await esperar(otra.fixture, () => otra.$('aviso-enlace-enviado') !== null);
    expect(otra.$('error-acceso')?.textContent?.trim()).toBe('');
  });

  it.each([
    ['cuenta inexistente (422)', { name: 'AuthApiError', message: 'Signups not allowed for otp', status: 422, code: 'otp_disabled' }],
    [
      'límite de 60 s por correo (429)',
      { name: 'AuthApiError', message: 'For security purposes, you can only request this after 42 seconds.', status: 429, code: 'over_email_send_rate_limit' },
    ],
    ['límite de correos de Auth (429)', { name: 'AuthApiError', message: 'Email rate limit exceeded', status: 429, code: 'over_email_send_rate_limit' }],
    ['límite de peticiones (429)', { name: 'AuthApiError', message: 'Request rate limit reached', status: 429, code: 'over_request_rate_limit' }],
    ['fallo del envío (500)', { name: 'AuthApiError', message: 'Error sending magic link email', status: 500, code: 'unexpected_failure' }],
    ['envío que no termina y la pasarela corta (504)', { name: 'AuthRetryableFetchError', message: 'Gateway Timeout', status: 504 }],
  ])('A-07: enlace mágico con %s → el mismo aviso neutro de «enviado», sin código ni pista de la cuenta', async (_caso, error) => {
    const { $, escribir, fixture, sesion, raiz } = await montarFormulario();
    sesion.entrarConEnlace.mockRejectedValueOnce(error);
    escribir('input-correo', CORREO);
    $('btn-enlace')?.click();
    await esperar(fixture, () => $('aviso-enlace-enviado') !== null);
    expect(sesion.entrarConEnlace).toHaveBeenCalledOnce();
    expect($('aviso-enlace-enviado')?.textContent?.trim()).toBe(MENSAJE_ENLACE_ENVIADO);
    expect($('error-acceso')?.textContent?.trim()).toBe('');
    expect(raiz.textContent).not.toMatch(/ACC-LIMITE|ACC-DESC|ACC-CREDENCIALES|Demasiados intentos|rate limit|sending/i);
  });

  it.each([
    ['sin conexión', { name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 }, 'ACC-RED'],
    ['CAPTCHA rechazado por Auth', { name: 'AuthApiError', message: 'captcha protection: request disallowed', status: 400, code: 'captcha_failed' }, 'CAP-RECHAZADO'],
  ])('enlace mágico: un error que no depende de la cuenta (%s) se dice con su código y no como «enviado»', async (_caso, error, codigo) => {
    const { $, escribir, fixture, sesion } = await montarFormulario();
    sesion.entrarConEnlace.mockRejectedValueOnce(error);
    escribir('input-correo', CORREO);
    $('btn-enlace')?.click();
    await esperar(fixture, () => ($('error-acceso')?.textContent ?? '').includes(`(${codigo})`));
    expect($('aviso-enlace-enviado')).toBeNull();
  });

  it('sesión anónima con envíos pendientes: aviso con el conteo y «Entrar» y el enlace bloqueados hasta marcar la casilla', async () => {
    const { $, fixture } = await montarFormulario({ usuario: { id: 'u-anon', is_anonymous: true }, pendientes: 2 });
    await esperar(fixture, () => ($('aviso-sesion-anonima')?.textContent ?? '').includes('2 reportes pendientes'));
    expect(($('btn-entrar') as HTMLButtonElement).disabled).toBe(true);
    expect(($('btn-enlace') as HTMLButtonElement).disabled).toBe(true);
    const casilla = $('chk-reemplazar-anonima') as HTMLInputElement;
    casilla.checked = true;
    casilla.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(($('btn-entrar') as HTMLButtonElement).disabled).toBe(false);
    expect(($('btn-enlace') as HTMLButtonElement).disabled).toBe(false);
  });

  it('sesión anónima sin poder leer la cola: el aviso sale sin cifra', async () => {
    const { $, fixture } = await montarFormulario({ usuario: { id: 'u-anon', is_anonymous: true }, pendientes: 'error' });
    await esperar(fixture, () => $('aviso-sesion-anonima') !== null);
    expect($('aviso-sesion-anonima')?.textContent).not.toMatch(/Tiene \d/);
    expect($('aviso-sesion-anonima')?.textContent).toContain('los envíos pendientes de esa sesión no podrán completarse');
  });

  it('sin Supabase configurado: aviso ACC-CONFIG y el formulario bloqueado, sin llamar a Auth', async () => {
    const { $, sesion } = await montarFormulario({ configurado: false });
    expect($('aviso-sin-configurar')?.textContent).toContain('ACC-CONFIG');
    expect(($('btn-entrar') as HTMLButtonElement).disabled).toBe(true);
    expect(($('btn-enlace') as HTMLButtonElement).disabled).toBe(true);
    expect(sesion.entrarConContrasena).not.toHaveBeenCalled();
  });

  it('enlace mágico con el correo mal formado: ACC-DATOS bajo el correo, sin llamar a Auth', async () => {
    const { $, escribir, fixture, sesion } = await montarFormulario();
    escribir('input-correo', 'sin-arroba');
    $('btn-enlace')?.click();
    await esperar(fixture, () => $('error-correo-entrar') !== null);
    expect($('error-correo-entrar')?.textContent).toContain('ACC-DATOS');
    expect(sesion.entrarConEnlace).not.toHaveBeenCalled();
    expect($('aviso-enlace-enviado')).toBeNull();
  });
});

describe('errorEntradaPersonal', () => {
  it('usa el mapa de traducirErrorEntrada salvo ACC-CONFIRMAR, que en /entrar es ACC-CREDENCIALES (sin confirmación por código)', () => {
    expect(errorEntradaPersonal({ name: 'AuthApiError', status: 400, code: 'email_not_confirmed', message: 'Email not confirmed' })).toEqual({
      codigo: 'ACC-CREDENCIALES',
      mensaje: MENSAJES_ERROR['ACC-CREDENCIALES'],
    });
    expect(errorEntradaPersonal(AUTH_CREDENCIALES).codigo).toBe('ACC-CREDENCIALES');
    expect(errorEntradaPersonal({ name: 'AuthApiError', status: 429, code: 'over_request_rate_limit', message: 'Too many' }).codigo).toBe('ACC-LIMITE');
    expect(errorEntradaPersonal({ name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' }).codigo).toBe('ACC-RED');
    expect(errorEntradaPersonal(new Error('inesperado')).codigo).toBe('ACC-DESC');
  });
});

describe('errorEnlaceEntrar (A-07)', () => {
  it('null (el aviso neutro) ante toda respuesta de Auth que depende de la cuenta: 4xx, 429 y 5xx', () => {
    for (const error of [
      { name: 'AuthApiError', status: 422, code: 'otp_disabled', message: 'Signups not allowed for otp' },
      { name: 'AuthApiError', status: 400, code: 'user_banned', message: 'User is banned' },
      { name: 'AuthApiError', status: 429, code: 'over_email_send_rate_limit', message: 'Email rate limit exceeded' },
      { name: 'AuthApiError', status: 429, code: 'over_request_rate_limit', message: 'Request rate limit reached' },
      { name: 'AuthApiError', status: 500, code: 'unexpected_failure', message: 'Error sending magic link email' },
      { name: 'AuthRetryableFetchError', status: 504, message: 'Gateway Timeout' },
      { name: 'AuthUnknownError', status: 0, message: 'Unexpected token < in JSON' },
    ]) {
      expect(errorEnlaceEntrar(error)).toBeNull();
    }
  });

  it('dice los errores que no dependen de la cuenta: sin conexión, CAPTCHA y uno inesperado del navegador', () => {
    expect(errorEnlaceEntrar({ name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' })).toEqual(errorCredenciales('ACC-RED'));
    expect(errorEnlaceEntrar({ name: 'AuthApiError', status: 400, code: 'captcha_failed', message: 'captcha protection' })?.codigo).toBe('CAP-RECHAZADO');
    expect(errorEnlaceEntrar(new Error('inesperado'))).toEqual(errorCredenciales('ACC-DESC'));
  });
});

describe('enlacePortalEntrar', () => {
  it('backoffice: el /ingresar de PUBLIC_PORTAL_URL o nada; todo (o portal): la ruta /ingresar de la misma app', () => {
    expect(enlacePortalEntrar('backoffice', 'https://portal.qtpillo.test')).toEqual({ externo: true, url: 'https://portal.qtpillo.test/ingresar' });
    expect(enlacePortalEntrar('backoffice', '')).toBeNull();
    expect(enlacePortalEntrar('todo', '')).toEqual({ externo: false, url: '/ingresar' });
    expect(enlacePortalEntrar('todo', 'https://portal.qtpillo.test')).toEqual({ externo: false, url: '/ingresar' });
    expect(enlacePortalEntrar('portal', '')).toEqual({ externo: false, url: '/ingresar' });
  });
});
