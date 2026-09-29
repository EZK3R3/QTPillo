import { computed, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError, type User } from '@supabase/supabase-js';
import { vi } from 'vitest';

import { PUERTO_CAPTCHA } from '../../compartido/captcha/puerto-captcha';
import { NavegacionBackofficeService } from '../../compartido/clientes/navegacion-backoffice.service';
import { SesionService, type RolUsuario } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import type { Superficie } from '../../compartido/superficie/superficie';
import { SUPERFICIE, URL_PORTAL } from '../../compartido/superficie/superficie-activa';
import { ALMACEN_COLA, type AlmacenCola, type EntradaCola } from '../captura/servicios/almacen-cola';
import { CARGADOR_CONTRASENAS_COMUNES } from './campo-contrasena.component';
import { CONTRASENAS_COMUNES } from './contrasenas-comunes';
import { MENSAJES_ERROR, MENSAJE_CODIGO_INVALIDO, MENSAJE_ENVIO_NEUTRO_RECUPERACION, MENSAJE_PROTEGER_CUENTA } from './credenciales.logica';
import { CONTAR_REPORTES_PROPIOS, ESTADO_NAVEGACION } from './paginas-credenciales';
import { ANUNCIO_OTRO_CORREO, ANUNCIO_PUEDE_PEDIR_OTRO, ERROR_CORREO_RECUPERAR, RecuperarContrasenaComponent } from './recuperar-contrasena.component';

/**
 * AC-08 (E8.1–E8.5), AC-04, AC-12, AC-14 — `/recuperar-contrasena`: respuesta neutra, código + contraseña nueva y destino;
 * estado `proteger` de una cuenta recién confirmada (A-01) y aviso de otra cuenta abierta (A-10).
 */

const CORREO = 'persona.recupera@example.com';
const NUEVA = 'Cumbre-Nevada-2027';
const CODIGO = '123456';

type EstadoSesion = 'sin_sesion' | 'anonima' | 'cuenta';

interface OpcionesMontaje {
  /** Sesión al abrir; `cuenta` es otra cuenta con correo (`otra.cuenta@example.com`). */
  readonly estado?: EstadoSesion;
  /** Estado de navegación con que se abre la página (`ESTADO_NAVEGACION`). */
  readonly estadoNavegacion?: unknown;
  /** Rol que lee la sesión de recuperación tras verificar (por defecto, ciudadano). */
  readonly rol?: RolUsuario | null;
  readonly superficie?: Superficie;
  readonly configurado?: boolean;
  readonly captcha?: boolean;
  readonly reportes?: number | null;
  readonly pendientes?: readonly EntradaCola[];
  readonly portal?: string;
}

/** Doble de `SesionService` con lo que usan la página, el aviso de reemplazo y el puente. */
function sesionFalsa(opciones: OpcionesMontaje) {
  const inicial: Partial<User> | null =
    opciones.estado === 'anonima'
      ? { id: 'uid-anonimo', is_anonymous: true }
      : opciones.estado === 'cuenta'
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
    pedirRecuperacion: vi.fn(async (_email: string, _redirigirA: string, _captcha?: string | null): Promise<void> => undefined),
    verificarCodigo: vi.fn(async (email: string, _codigo: string, _tipo: string, _captcha?: string | null): Promise<void> => {
      usuario.set({ id: 'uid-cuenta', email, is_anonymous: false });
      rol.set(opciones.rol === undefined ? 'ciudadano' : opciones.rol);
    }),
    fijarContrasena: vi.fn(async (_nueva: string): Promise<void> => undefined),
  };
}

async function asentar(fixture: ComponentFixture<unknown>): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await new Promise((resolver) => setTimeout(resolver, 0));
    fixture.detectChanges();
    await fixture.whenStable();
  }
}

async function montar(opciones: OpcionesMontaje = {}) {
  const sesion = sesionFalsa(opciones);
  const contar = vi.fn(async () => (opciones.reportes === undefined ? 0 : opciones.reportes));
  const almacen = {
    listar: vi.fn(async () => [...(opciones.pendientes ?? [])]),
    obtener: vi.fn(async () => undefined),
    guardar: vi.fn(async () => undefined),
    borrar: vi.fn(async () => undefined),
  } satisfies AlmacenCola;
  const captcha = { activo: opciones.captcha ?? false, obtenerToken: vi.fn(async () => 'token-captcha'), reiniciar: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: SesionService, useValue: sesion },
      { provide: SupabaseService, useValue: { configurado: opciones.configurado ?? true } },
      { provide: SUPERFICIE, useValue: opciones.superficie ?? 'portal' },
      { provide: URL_PORTAL, useValue: opciones.portal ?? '' },
      { provide: CONTAR_REPORTES_PROPIOS, useValue: contar },
      { provide: ESTADO_NAVEGACION, useValue: () => opciones.estadoNavegacion ?? null },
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
  const fixture = TestBed.createComponent(RecuperarContrasenaComponent);
  fixture.detectChanges();
  await asentar(fixture);
  const el = fixture.nativeElement as HTMLElement;
  const $ = <T extends HTMLElement = HTMLElement>(testid: string) => el.querySelector<T>(`[data-testid="${testid}"]`);
  const escribir = (testid: string, texto: string) => {
    const campo = $<HTMLInputElement>(testid)!;
    campo.value = texto;
    campo.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const enviarFormulario = async (testid: string) => {
    $<HTMLFormElement>(testid)!.dispatchEvent(new Event('submit', { cancelable: true }));
    await asentar(fixture);
  };
  const pedir = async (correo = CORREO) => {
    escribir('input-correo-recuperar', correo);
    await enviarFormulario('form-recuperar');
  };
  const cambiar = async (codigo = CODIGO, contrasena = NUEVA) => {
    if ($('input-codigo-recuperar')) escribir('input-codigo-recuperar', codigo);
    escribir('input-contrasena-recuperar', contrasena);
    await enviarFormulario('form-codigo-recuperar');
  };
  const paso = () => $('pantalla-recuperar-contrasena')?.getAttribute('data-paso');
  const boton = (testid: string) => $<HTMLButtonElement>(testid)!;
  return { fixture, el, $, escribir, enviarFormulario, pedir, cambiar, paso, boton, sesion, contar, captcha, almacen };
}

describe('RecuperarContrasenaComponent — pedir el correo (E8.2, AC-12)', () => {
  it('paso correo: título, correo con autocomplete=username y nada de Auth al abrir', async () => {
    const { $, paso, sesion, contar, el } = await montar();
    expect(paso()).toBe('correo');
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Recuperar la contraseña');
    const correo = $('input-correo-recuperar');
    expect(correo?.getAttribute('autocomplete')).toBe('username');
    expect(correo?.getAttribute('type')).toBe('email');
    expect(sesion.pedirRecuperacion).not.toHaveBeenCalled();
    expect(contar).not.toHaveBeenCalled();
    expect(document.activeElement?.tagName).not.toBe('H2');
  });

  it('correo mal escrito → ACC-DATOS en el campo, con foco y sin llamar a Auth', async () => {
    const { $, pedir, paso, sesion } = await montar();
    await pedir('persona@sin-dominio');
    const campo = $('input-correo-recuperar');
    expect(paso()).toBe('correo');
    expect(campo?.getAttribute('aria-invalid')).toBe('true');
    expect(campo?.getAttribute('aria-describedby')).toBe('error-correo-recuperar');
    expect($('error-correo-recuperar')?.textContent).toContain(ERROR_CORREO_RECUPERAR.mensaje);
    expect($('error-correo-recuperar')?.textContent).toContain('ACC-DATOS');
    expect(document.activeElement).toBe(campo);
    expect(sesion.pedirRecuperacion).not.toHaveBeenCalled();
  });

  it('sin Supabase configurado → ACC-CONFIG sin llamar a Auth', async () => {
    const { $, pedir, paso, sesion } = await montar({ configurado: false });
    await pedir();
    expect(paso()).toBe('correo');
    expect($('error-recuperar')?.textContent).toContain('ACC-CONFIG');
    expect(sesion.pedirRecuperacion).not.toHaveBeenCalled();
  });

  it('envía con el origen desnudo como RedirectTo y pasa al código con el aviso neutro y el foco en el título', async () => {
    const { $, pedir, paso, sesion } = await montar();
    await pedir(`  ${CORREO} `);
    expect(sesion.pedirRecuperacion).toHaveBeenCalledTimes(1);
    expect(sesion.pedirRecuperacion).toHaveBeenCalledWith(CORREO, location.origin, null);
    expect(paso()).toBe('codigo');
    expect($('aviso-recuperacion-neutro')?.textContent?.trim()).toBe(MENSAJE_ENVIO_NEUTRO_RECUPERACION);
    expect(document.activeElement?.tagName).toBe('H2');
    expect(document.activeElement?.textContent?.trim()).toBe('Revisa tu correo');
    const cuenta = $<HTMLInputElement>('input-correo-cuenta-recuperar');
    expect(cuenta?.value).toBe(CORREO);
    expect(cuenta?.readOnly).toBe(true);
    expect(cuenta?.getAttribute('autocomplete')).toBe('username');
    expect($('input-codigo-recuperar')?.getAttribute('autocomplete')).toBe('one-time-code');
    expect($('input-codigo-recuperar')?.getAttribute('inputmode')).toBe('numeric');
    expect($('input-contrasena-recuperar')?.getAttribute('autocomplete')).toBe('new-password');
  });

  it.each([
    ['cuenta inexistente (200 sin envío)', null],
    ['límite de envío (429)', new AuthApiError('Email rate limit exceeded', 429, 'over_email_send_rate_limit')],
    ['fallo del servidor (5xx)', new AuthApiError('Error sending recovery email', 500, 'unexpected_failure')],
    ['remitente sin autorización', new AuthApiError('Email address not authorized', 400, 'email_address_not_authorized')],
  ])('E8.2: %s → el mismo paso y el mismo texto que un envío correcto', async (_caso, error) => {
    // Los números se normalizan: la cuenta regresiva de «Pedir otro correo» avanza cada segundo.
    const texto = (el: HTMLElement | null) => (el?.textContent ?? '').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
    const referencia = await montar();
    await referencia.pedir();
    const base = { paso: referencia.paso(), texto: texto(referencia.$('pantalla-recuperar-contrasena')) };
    TestBed.resetTestingModule();

    const caso = await montar();
    if (error) caso.sesion.pedirRecuperacion.mockRejectedValueOnce(error);
    await caso.pedir();
    expect(caso.paso()).toBe(base.paso);
    expect(texto(caso.$('pantalla-recuperar-contrasena'))).toBe(base.texto);
    expect(caso.$('error-recuperar')?.textContent?.trim()).toBe('');
    expect(texto(caso.$('pantalla-recuperar-contrasena'))).not.toMatch(/rate limit|error sending|not authorized/i);
  });

  it('sin red → ACC-RED en el paso del correo (no depende de la cuenta)', async () => {
    const { $, pedir, paso, sesion } = await montar();
    sesion.pedirRecuperacion.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0));
    await pedir();
    expect(paso()).toBe('correo');
    expect($('error-recuperar')?.textContent).toContain('ACC-RED');
    expect($('error-recuperar')?.getAttribute('aria-live')).toBe('polite');
  });

  it('con el CAPTCHA activo pide el token otp para el correo y verificar para el código', async () => {
    const { pedir, cambiar, sesion, captcha } = await montar({ captcha: true });
    await pedir();
    expect(captcha.obtenerToken).toHaveBeenCalledWith('otp', expect.any(HTMLElement));
    expect(sesion.pedirRecuperacion).toHaveBeenCalledWith(CORREO, location.origin, 'token-captcha');
    await cambiar();
    expect(captcha.obtenerToken).toHaveBeenLastCalledWith('verificar', expect.any(HTMLElement));
    expect(sesion.verificarCodigo).toHaveBeenCalledWith(CORREO, CODIGO, 'recovery', 'token-captcha');
  });
});

describe('RecuperarContrasenaComponent — código y contraseña nueva (E8.1, E8.3, E8.5)', () => {
  it('E7.3: código con letras → ACC-CODIGO-FORMATO en su campo, sin verificar', async () => {
    const { $, pedir, cambiar, sesion } = await montar();
    await pedir();
    await cambiar('12ab');
    const campo = $('input-codigo-recuperar');
    expect($('error-codigo-recuperar')?.textContent).toContain('ACC-CODIGO-FORMATO');
    expect(campo?.getAttribute('aria-invalid')).toBe('true');
    expect(campo?.getAttribute('aria-describedby')).toBe('ayuda-codigo-recuperar error-codigo-recuperar');
    expect(document.activeElement).toBe(campo);
    expect(sesion.verificarCodigo).not.toHaveBeenCalled();
  });

  it('AC-11: contraseña común → error en su campo, sin gastar el código', async () => {
    const { $, pedir, cambiar, sesion } = await montar();
    await pedir();
    await cambiar(CODIGO, '12345678');
    expect($('error-contrasena-recuperar')?.textContent).toContain('ACC-CONTRASENA-COMUN');
    expect(document.activeElement).toBe($('input-contrasena-recuperar'));
    expect(sesion.verificarCodigo).not.toHaveBeenCalled();
  });

  it('E8.1: verifica el código recovery, fija la contraseña sin la actual y termina con el aviso y el destino', async () => {
    const { $, pedir, cambiar, paso, sesion } = await montar();
    await pedir();
    await cambiar(' 123-456 ');
    expect(sesion.verificarCodigo).toHaveBeenCalledTimes(1);
    expect(sesion.verificarCodigo).toHaveBeenCalledWith(CORREO, CODIGO, 'recovery', null);
    expect(sesion.fijarContrasena).toHaveBeenCalledTimes(1);
    expect(sesion.fijarContrasena.mock.calls[0]).toEqual([NUEVA]);
    expect(paso()).toBe('listo');
    const aviso = $('aviso-contrasena-cambiada');
    expect(aviso?.textContent).toContain('Cerramos tu sesión en los demás dispositivos');
    expect(aviso?.textContent).toContain('te enviamos un aviso por correo');
    expect(aviso?.getAttribute('role')).toBe('status');
    expect(document.activeElement?.textContent?.trim()).toBe('Tu contraseña nueva quedó guardada');
    expect($('lnk-continuar-credenciales')?.getAttribute('href')).toBe('/mis-reportes');
  });

  it('código vencido o de otra cuenta → ACC-CODIGO en su campo, sin fijar la contraseña', async () => {
    const { $, pedir, cambiar, paso, sesion } = await montar();
    await pedir();
    sesion.verificarCodigo.mockRejectedValueOnce(new AuthApiError('Token has expired or is invalid', 403, 'otp_expired'));
    await cambiar();
    expect(paso()).toBe('codigo');
    expect($('error-codigo-recuperar')?.textContent).toContain(MENSAJE_CODIGO_INVALIDO);
    expect($('error-codigo-recuperar')?.textContent).not.toContain('expired');
    expect(sesion.fijarContrasena).not.toHaveBeenCalled();
  });

  it('un límite al verificar va al mensaje general y deja reintentar', async () => {
    const { $, pedir, cambiar, sesion } = await montar();
    await pedir();
    sesion.verificarCodigo.mockRejectedValueOnce(new AuthApiError('Too many requests', 429, 'over_request_rate_limit'));
    await cambiar();
    expect($('error-recuperar')?.textContent).toContain('ACC-LIMITE');
    expect($('input-codigo-recuperar')).not.toBeNull();
    await cambiar();
    expect(sesion.verificarCodigo).toHaveBeenCalledTimes(2);
    expect(sesion.fijarContrasena).toHaveBeenCalledTimes(1);
  });

  it('E8.3: si guardar falla, el reintento no vuelve a verificar el código', async () => {
    const { $, pedir, cambiar, enviarFormulario, paso, sesion } = await montar();
    await pedir();
    sesion.fijarContrasena.mockRejectedValueOnce(new AuthApiError('Database error updating user', 500, 'unexpected_failure'));
    await cambiar();
    expect(paso()).toBe('codigo');
    expect($('error-recuperar')?.textContent).toContain('ACC-DESC');
    expect($('codigo-verificado-recuperar')).not.toBeNull();
    expect($('input-codigo-recuperar')).toBeNull();
    expect($('btn-reenviar-recuperacion')).toBeNull();
    await enviarFormulario('form-codigo-recuperar');
    expect(sesion.verificarCodigo).toHaveBeenCalledTimes(1);
    expect(sesion.fijarContrasena).toHaveBeenCalledTimes(2);
    expect(paso()).toBe('listo');
  });

  it('E8.5: igual a la anterior → ACC-CONTRASENA-IGUAL en su campo y sin aviso de cambio', async () => {
    const { $, pedir, cambiar, paso, sesion } = await montar();
    await pedir();
    sesion.fijarContrasena.mockRejectedValueOnce(new AuthApiError('New password should be different from the old password.', 422, 'same_password'));
    await cambiar();
    expect(paso()).toBe('codigo');
    expect($('error-contrasena-recuperar')?.textContent).toContain('ACC-CONTRASENA-IGUAL');
    expect($('aviso-contrasena-cambiada')).toBeNull();
    expect(document.activeElement).toBe($('input-contrasena-recuperar'));
  });

  it('sin la sesión de recuperación al guardar → ACC-SESION y el código se vuelve a pedir', async () => {
    const { $, pedir, cambiar, sesion } = await montar();
    await pedir();
    sesion.fijarContrasena.mockRejectedValueOnce(new AuthSessionMissingError());
    await cambiar();
    expect($('error-recuperar')?.textContent).toContain(MENSAJES_ERROR['ACC-SESION']);
    expect($('input-codigo-recuperar')).not.toBeNull();
    expect($('btn-reenviar-recuperacion')).not.toBeNull();
  });

  it('«Cambiar correo» vuelve al primer paso con el correo escrito y el foco en su título', async () => {
    const { $, fixture, pedir, boton, paso } = await montar();
    await pedir();
    boton('btn-cambiar-correo-recuperar').click();
    await asentar(fixture);
    expect(paso()).toBe('correo');
    expect($<HTMLInputElement>('input-correo-recuperar')?.value).toBe(CORREO);
    expect(document.activeElement?.textContent?.trim()).toBe('¿Cuál es el correo de tu cuenta?');
  });
});

describe('RecuperarContrasenaComponent — pedir otro correo', () => {
  afterEach(() => vi.useRealTimers());

  it('espera 60 s con una cuenta regresiva que solo se anuncia al terminar; después pide el mismo correo', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const { $, fixture, pedir, boton, sesion } = await montar();
    await pedir();
    const anuncio = () => $('pantalla-recuperar-contrasena')?.querySelector('.reenvio [aria-live="polite"]')?.textContent?.trim();
    expect(boton('btn-reenviar-recuperacion').disabled).toBe(true);
    expect($('espera-reenvio-recuperacion')?.getAttribute('role')).toBe('timer');
    expect($('espera-reenvio-recuperacion')?.textContent).toContain('60 s');
    expect(anuncio()).toBe('');

    vi.advanceTimersByTime(30_000);
    fixture.detectChanges();
    expect($('espera-reenvio-recuperacion')?.textContent).toContain('30 s');
    expect(anuncio()).toBe('');

    vi.advanceTimersByTime(31_000);
    fixture.detectChanges();
    expect(boton('btn-reenviar-recuperacion').disabled).toBe(false);
    expect($('espera-reenvio-recuperacion')).toBeNull();
    expect(anuncio()).toBe(ANUNCIO_PUEDE_PEDIR_OTRO);

    boton('btn-reenviar-recuperacion').click();
    await asentar(fixture);
    expect(sesion.pedirRecuperacion).toHaveBeenCalledTimes(2);
    expect(sesion.pedirRecuperacion).toHaveBeenLastCalledWith(CORREO, location.origin, null);
    expect(boton('btn-reenviar-recuperacion').disabled).toBe(true);
    expect(anuncio()).toBe(ANUNCIO_OTRO_CORREO);
  });

  it('un reenvío sin red lo dice y no reinicia la espera', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const { $, fixture, pedir, boton, sesion } = await montar();
    await pedir();
    vi.advanceTimersByTime(61_000);
    fixture.detectChanges();
    sesion.pedirRecuperacion.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0));
    boton('btn-reenviar-recuperacion').click();
    await asentar(fixture);
    expect($('error-recuperar')?.textContent).toContain('ACC-RED');
    expect(boton('btn-reenviar-recuperacion').disabled).toBe(false);
  });
});

describe('RecuperarContrasenaComponent — sesión anónima y destino (AC-04, AC-03)', () => {
  it('AC-04: con una sesión anónima con reportes y envíos pendientes, avisa con los conteos y exige la casilla antes de verificar', async () => {
    const pendiente = { uid: 'uid-anonimo', reporte_id: 'r-1' } as unknown as EntradaCola;
    const { $, fixture, pedir, cambiar, boton, contar, sesion } = await montar({ estado: 'anonima', reportes: 3, pendientes: [pendiente] });
    expect(contar).toHaveBeenCalledTimes(1);
    await pedir();
    expect($('aviso-reemplazo-sesion')?.textContent).toContain('3 reportes y 1 pendiente de envío');
    expect(boton('btn-cambiar-contrasena-codigo').disabled).toBe(true);
    expect($('btn-cambiar-contrasena-codigo-motivo')?.textContent).toContain('Faltan campos obligatorios');
    await cambiar();
    expect(sesion.verificarCodigo).not.toHaveBeenCalled();

    $<HTMLInputElement>('chk-reemplazar-sesion')!.click();
    await asentar(fixture);
    expect(boton('btn-cambiar-contrasena-codigo').disabled).toBe(false);
    await cambiar();
    expect(sesion.verificarCodigo).toHaveBeenCalledTimes(1);
    expect(sesion.fijarContrasena).toHaveBeenCalledTimes(1);
  });

  it('sin nada que perder en la sesión anónima no hay aviso ni bloqueo', async () => {
    const { $, pedir, boton } = await montar({ estado: 'anonima', reportes: 0 });
    await pedir();
    expect($('aviso-reemplazo-sesion')).toBeNull();
    expect(boton('btn-cambiar-contrasena-codigo').disabled).toBe(false);
  });

  it.each([
    ['portal', 'validador', 'puente'],
    ['todo', 'administrador', 'puente'],
    ['backoffice', 'validador', 'navegar /backoffice'],
    ['backoffice', 'ciudadano', 'sin_acceso'],
    ['portal', null, 'navegar /mis-reportes'],
  ] as const)('superficie %s con rol %s → %s', async (superficie, rol, esperado) => {
    const { $, pedir, cambiar } = await montar({ superficie, rol, portal: 'https://portal.qtpillo.test' });
    await pedir();
    await cambiar();
    expect($('aviso-contrasena-cambiada')).not.toBeNull();
    if (esperado === 'puente') {
      expect($('tarjeta-puente')).not.toBeNull();
      expect($('lnk-continuar-credenciales')).toBeNull();
    } else if (esperado === 'sin_acceso') {
      expect($('aviso-sin-acceso-credenciales')).not.toBeNull();
      expect($('lnk-portal-credenciales')?.getAttribute('href')).toBe('https://portal.qtpillo.test/ingresar');
    } else {
      expect($('lnk-continuar-credenciales')?.getAttribute('href')).toBe(esperado.replace('navegar ', ''));
    }
  });
});

describe('RecuperarContrasenaComponent — proteger una cuenta recién confirmada (A-01)', () => {
  const PROTEGER = { motivo: 'proteger', correo: CORREO };

  it('con el estado proteger: correo prellenado de solo lectura, aviso neutro, foco al título y «Enviar código» con ese correo', async () => {
    const { $, fixture, paso, sesion, enviarFormulario } = await montar({ estadoNavegacion: PROTEGER });
    const campo = $<HTMLInputElement>('input-correo-recuperar')!;
    expect(paso()).toBe('correo');
    expect(campo.value).toBe(CORREO);
    expect(campo.readOnly).toBe(true);
    expect($('aviso-proteger-cuenta')?.textContent?.trim()).toBe(MENSAJE_PROTEGER_CUENTA);
    expect($('btn-editar-correo-recuperar')?.textContent?.trim()).toBe('Cambiar correo');
    await asentar(fixture);
    expect(document.activeElement?.textContent?.trim()).toBe('¿Cuál es el correo de tu cuenta?');
    expect(sesion.pedirRecuperacion).not.toHaveBeenCalled();
    await enviarFormulario('form-recuperar');
    expect(sesion.pedirRecuperacion).toHaveBeenCalledExactlyOnceWith(CORREO, location.origin, null);
    expect(paso()).toBe('codigo');
    expect($<HTMLInputElement>('input-correo-cuenta-recuperar')?.value).toBe(CORREO);
  });

  it('«Cambiar correo» deja el campo editable y le lleva el foco; se envía el correo escrito', async () => {
    const { $, fixture, escribir, enviarFormulario, sesion } = await montar({ estadoNavegacion: PROTEGER });
    $<HTMLButtonElement>('btn-editar-correo-recuperar')!.click();
    await asentar(fixture);
    const campo = $<HTMLInputElement>('input-correo-recuperar')!;
    expect(campo.readOnly).toBe(false);
    expect(document.activeElement).toBe(campo);
    expect($('btn-editar-correo-recuperar')).toBeNull();
    escribir('input-correo-recuperar', 'otro.correo@example.com');
    await enviarFormulario('form-recuperar');
    expect(sesion.pedirRecuperacion).toHaveBeenCalledWith('otro.correo@example.com', location.origin, null);
  });

  it.each([
    ['sin estado', null],
    ['otro motivo', { motivo: 'otro', correo: CORREO }],
    ['correo mal formado', { motivo: 'proteger', correo: 'persona@' }],
  ])('%s → abre como siempre: sin aviso, sin correo y editable', async (_caso, estadoNavegacion) => {
    const { $ } = await montar({ estadoNavegacion });
    expect($('aviso-proteger-cuenta')).toBeNull();
    expect($<HTMLInputElement>('input-correo-recuperar')?.value).toBe('');
    expect($<HTMLInputElement>('input-correo-recuperar')?.readOnly).toBe(false);
    expect($('btn-editar-correo-recuperar')).toBeNull();
    expect(document.activeElement?.tagName).not.toBe('H2');
  });
});

describe('RecuperarContrasenaComponent — otra cuenta abierta (A-10)', () => {
  it('con otra cuenta con correo abierta: aviso informativo con el correo enmascarado en el correo y en el código, sin bloquear', async () => {
    const { $, pedir, boton } = await montar({ estado: 'cuenta' });
    const aviso = $('aviso-otra-cuenta');
    expect(aviso?.textContent?.trim()).toBe('Tienes abierta la cuenta o***a@example.com; al continuar, se cerrará en este dispositivo.');
    expect(aviso?.getAttribute('data-tono')).toBe('info');
    expect(aviso?.textContent).not.toContain('otra.cuenta@example.com');
    expect($('aviso-reemplazo-sesion')).toBeNull();
    await pedir();
    expect($('aviso-otra-cuenta')?.textContent).toContain('o***a@example.com');
    expect(boton('btn-cambiar-contrasena-codigo').disabled).toBe(false);
  });

  it('tras verificar el código ya no avisa: la sesión es la de la cuenta que se recupera', async () => {
    const { $, pedir, cambiar, sesion, paso } = await montar({ estado: 'cuenta' });
    await pedir();
    sesion.fijarContrasena.mockRejectedValueOnce(new AuthApiError('Database error updating user', 500, 'unexpected_failure'));
    await cambiar();
    expect(sesion.verificarCodigo).toHaveBeenCalledTimes(1);
    expect(paso()).toBe('codigo');
    expect($('codigo-verificado-recuperar')).not.toBeNull();
    expect($('aviso-otra-cuenta')).toBeNull();
  });

  it('sin sesión o con la anónima no hay aviso de otra cuenta', async () => {
    for (const estado of ['sin_sesion', 'anonima'] as const) {
      const { $ } = await montar({ estado });
      expect($('aviso-otra-cuenta'), estado).toBeNull();
      TestBed.resetTestingModule();
    }
  });

  it('el ícono de «Código verificado» es un trazado local (sin @ng-icons/lucide), 20 px y oculto al lector', async () => {
    const { $, pedir, cambiar, sesion } = await montar();
    await pedir();
    sesion.fijarContrasena.mockRejectedValueOnce(new AuthApiError('Database error updating user', 500, 'unexpected_failure'));
    await cambiar();
    const icono = $('codigo-verificado-recuperar')?.querySelector('ng-icon');
    expect(icono?.getAttribute('aria-hidden')).toBe('true');
    expect(icono?.querySelector('svg circle')).not.toBeNull();
  });
});
