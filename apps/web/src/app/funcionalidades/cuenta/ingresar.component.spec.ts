import { computed, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { PUERTO_CAPTCHA, type PuertoCaptcha } from '../../compartido/captcha/puerto-captcha';
import { URL_BACKOFFICE } from '../../compartido/clientes/navegacion-backoffice.service';
import { SesionService, type RolUsuario } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import type { Superficie } from '../../compartido/superficie/superficie';
import { SUPERFICIE } from '../../compartido/superficie/superficie-activa';
import { ALMACEN_COLA, AlmacenColaMemoria, type EntradaCola } from '../captura/servicios/almacen-cola';
import { MENSAJES_ERROR } from '../credenciales/credenciales.logica';
import { ReportesService } from '../seguimiento/reportes.service';
import { IngresarComponent } from './ingresar.component';

/**
 * AC-02 / AC-03 / AC-04 — `/ingresar`: abrir no llama a Auth; correo y contraseña → sesión y destino por rol; el mismo
 * ACC-CREDENCIALES para todo fallo de credenciales; ACC-CONFIRMAR reenvía y pide el código `email` aquí; contraseña
 * débil sin bloquear; puente opcional del personal; aviso de reemplazo de la sesión anónima. Datos sintéticos.
 */

interface UsuarioFalso {
  id: string;
  is_anonymous: boolean;
  email?: string;
}

const CORREO = 'persona@example.com';
const CLAVE = 'Brisa-Andina-2026';
const CODIGO_VALIDO = '123456';
const UID_ANON = '0e2e0000-0000-4000-8000-0000000000aa';
const AUTH_CREDENCIALES = { name: 'AuthApiError', message: 'Invalid login credentials', status: 400, code: 'invalid_credentials' };

function entrada(uid: string, reporteId: string): EntradaCola {
  return {
    reporte_id: reporteId,
    uid,
    payload: {} as EntradaCola['payload'],
    blobs: [],
    estado: 'pendiente',
    intentos: 0,
    ultimo_codigo: null,
    ultimo_tipo: null,
    ultimo_mensaje: null,
    proximo_intento_en: 0,
    creado_en: '2026-09-15T10:00:00Z',
  };
}

function sesionFalsa(op: { usuario?: UsuarioFalso | null; rolAlEntrar?: RolUsuario | null; debil?: boolean } = {}) {
  const usuario = signal<UsuarioFalso | null>(op.usuario ?? null);
  const rol = signal<RolUsuario | null>(null);
  const contrasenaDebil = signal(false);
  const rolAlEntrar = op.rolAlEntrar === undefined ? 'ciudadano' : op.rolAlEntrar;
  return {
    usuario,
    rol,
    contrasenaDebil,
    cargando: signal(false),
    uid: computed(() => usuario()?.id ?? null),
    tieneSesion: computed(() => usuario() !== null),
    esAnonimo: computed(() => usuario()?.is_anonymous ?? true),
    esBackoffice: computed(() => rol() === 'validador' || rol() === 'administrador'),
    listo: vi.fn(async () => undefined),
    asegurarSesion: vi.fn(async () => 'nunca'),
    entrarConContrasena: vi.fn(async (email: string, _clave: string, _token?: string | null): Promise<RolUsuario | null> => {
      usuario.set({ id: 'u-cuenta', is_anonymous: false, email });
      rol.set(rolAlEntrar);
      contrasenaDebil.set(op.debil ?? false);
      return rolAlEntrar;
    }),
    reenviarCorreo: vi.fn(async (_tipo: string, _email: string, _redirigirA: string, _token?: string | null): Promise<void> => undefined),
    verificarCodigo: vi.fn(async (email: string, codigo: string, _tipo: string, _token?: string | null): Promise<void> => {
      if (codigo !== CODIGO_VALIDO) throw { name: 'AuthApiError', message: 'Token has expired or is invalid', status: 403, code: 'otp_expired' };
      usuario.set({ id: 'u-confirmada', is_anonymous: false, email });
      rol.set('ciudadano');
    }),
    refrescarRol: vi.fn(async () => rol()),
  };
}

interface Opciones {
  sesion?: ReturnType<typeof sesionFalsa>;
  volver?: string;
  superficie?: Superficie;
  backofficeUrl?: string;
  entradas?: EntradaCola[];
  reportes?: number | null;
  puerto?: PuertoCaptcha;
  configurado?: boolean;
}

async function montar(op: Opciones = {}) {
  const sesion = op.sesion ?? sesionFalsa();
  const almacen = new AlmacenColaMemoria();
  for (const e of op.entradas ?? []) await almacen.guardar(e);
  const reportes = { contar: vi.fn(async () => (op.reportes === undefined ? 0 : op.reportes)) };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: SesionService, useValue: sesion },
      { provide: SupabaseService, useValue: { configurado: op.configurado ?? true } },
      { provide: ReportesService, useValue: reportes },
      { provide: ALMACEN_COLA, useValue: almacen },
      { provide: SUPERFICIE, useValue: op.superficie ?? 'todo' },
      { provide: URL_BACKOFFICE, useValue: op.backofficeUrl ?? '' },
      ...(op.puerto ? [{ provide: PUERTO_CAPTCHA, useValue: op.puerto }] : []),
    ],
  });
  const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  const fixture = TestBed.createComponent(IngresarComponent);
  if (op.volver !== undefined) fixture.componentRef.setInput('volver', op.volver);
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const refrescar = async () => {
    await new Promise<void>((resolver) => setTimeout(resolver, 0));
    fixture.detectChanges();
    await fixture.whenStable();
  };
  await refrescar();
  await refrescar();
  const escribir = (id: string, valor: string) => {
    const campo = porTestid(id) as HTMLInputElement;
    campo.value = valor;
    campo.dispatchEvent(new Event('input'));
  };
  /** Escribe y envía; espera a que Auth responda y la pantalla deje de estar ocupada. */
  const entrar = async (correo = CORREO, clave = CLAVE) => {
    const antes = sesion.entrarConContrasena.mock.calls.length;
    escribir('input-correo-ingresar', correo);
    escribir('input-contrasena-ingresar', clave);
    porTestid('form-ingresar')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await esperar(fixture, () => sesion.entrarConContrasena.mock.calls.length > antes);
    await esperar(fixture, () => porTestid('btn-ingresar')?.getAttribute('aria-busy') !== 'true');
  };
  return { fixture, raiz, porTestid, escribir, entrar, refrescar, navegar, sesion, reportes };
}

async function esperar(fixture: ComponentFixture<IngresarComponent>, condicion: () => boolean): Promise<void> {
  await vi.waitFor(async () => {
    await new Promise<void>((resolver) => setTimeout(resolver, 0));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(condicion()).toBe(true);
  });
}

describe('qx-ingresar', () => {
  it('abrir no llama a Auth; correo `username` y contraseña `current-password`; enlaces a recuperar, crear cuenta y el backoffice', async () => {
    const { porTestid, sesion } = await montar();
    expect(porTestid('pantalla-ingresar')?.getAttribute('data-paso')).toBe('formulario');
    expect(sesion.entrarConContrasena).not.toHaveBeenCalled();
    expect(sesion.asegurarSesion).not.toHaveBeenCalled();
    expect(porTestid('input-correo-ingresar')?.getAttribute('autocomplete')).toBe('username');
    expect(porTestid('input-contrasena-ingresar')?.getAttribute('autocomplete')).toBe('current-password');
    expect(porTestid('lnk-recuperar')?.getAttribute('href')).toBe('/recuperar-contrasena');
    expect(porTestid('lnk-recuperar')?.textContent?.trim()).toBe('¿Olvidaste tu contraseña?');
    expect(porTestid('lnk-crear-cuenta')?.getAttribute('href')).toBe('/crear-cuenta');
    expect(porTestid('lnk-entrar-personal')?.getAttribute('href')).toBe('/entrar');
    expect(porTestid('pantalla-ingresar')?.textContent).toContain('¿Eres del equipo de validación?');
    expect(porTestid('lnk-entrar-personal')?.textContent).toContain('Entra directo al backoffice');
    expect(porTestid('aviso-reemplazo-sesion')).toBeNull();
    expect(porTestid('aviso-ya-dentro')).toBeNull();
    expect((porTestid('btn-ingresar') as HTMLButtonElement).disabled).toBe(false);
  });

  it('E3.3: con el backoffice en otro dominio el enlace del personal va a su /entrar; `volver` viaja a crear cuenta', async () => {
    const { porTestid } = await montar({ backofficeUrl: 'https://backoffice.qtpillo.test/', volver: '/infracciones' });
    expect(porTestid('lnk-entrar-personal')?.getAttribute('href')).toBe('https://backoffice.qtpillo.test/entrar');
    expect(porTestid('lnk-crear-cuenta')?.getAttribute('href')).toBe('/crear-cuenta?volver=%2Finfracciones');
  });

  it('E2.1: ciudadano → entrarConContrasena(correo, contraseña, null) y /mis-reportes; un `volver` interno se respeta', async () => {
    const { entrar, sesion, navegar } = await montar();
    await entrar();
    expect(sesion.entrarConContrasena).toHaveBeenCalledExactlyOnceWith(CORREO, CLAVE, null);
    expect(navegar).toHaveBeenCalledWith('/mis-reportes');
    TestBed.resetTestingModule();
    const conVolver = await montar({ volver: '/infracciones/pico-y-placa' });
    await conVolver.entrar();
    expect(conVolver.navegar).toHaveBeenCalledWith('/infracciones/pico-y-placa');
  });

  it('E2.4: un `volver` a otro origen o a una página de credenciales lleva a /mis-reportes', async () => {
    for (const volver of ['//evil.com', 'https://x.example', '/entrar', '/ingresar', '/crear-cuenta']) {
      const { entrar, navegar } = await montar({ volver });
      await entrar();
      expect(navegar, volver).toHaveBeenCalledWith('/mis-reportes');
      TestBed.resetTestingModule();
    }
  });

  it('E3.4: rol nulo tras los reintentos → navega como ciudadano, sin tarjeta', async () => {
    const { entrar, navegar, porTestid } = await montar({ sesion: sesionFalsa({ rolAlEntrar: null }) });
    await entrar();
    expect(navegar).toHaveBeenCalledWith('/mis-reportes');
    expect(porTestid('tarjeta-puente')).toBeNull();
  });

  it('E2.2, AC-12: contraseña errónea, correo inexistente, cuenta sin contraseña o baneada → el mismo ACC-CREDENCIALES, sin texto de Auth', async () => {
    const errores = [
      AUTH_CREDENCIALES,
      { name: 'AuthApiError', message: 'Invalid login credentials', status: 400, code: 'invalid_credentials' },
      { name: 'AuthApiError', message: 'User is banned', status: 400, code: 'user_banned' },
      { name: 'AuthApiError', message: 'User not found', status: 404, code: 'user_not_found' },
    ];
    const { entrar, sesion, porTestid, navegar, raiz } = await montar();
    const textos = new Set<string>();
    for (const error of errores) {
      sesion.entrarConContrasena.mockRejectedValueOnce(error);
      await entrar();
      const texto = porTestid('error-ingresar')?.textContent?.trim() ?? '';
      expect(texto).toContain('ACC-CREDENCIALES');
      textos.add(texto);
      expect(raiz.textContent).not.toMatch(/Invalid login|banned|not found/i);
    }
    expect(textos.size).toBe(1);
    expect(porTestid('error-ingresar')?.getAttribute('aria-live')).toBe('polite');
    expect(document.activeElement).toBe(porTestid('input-contrasena-ingresar'));
    expect(porTestid('lnk-recuperar')).not.toBeNull();
    expect(navegar).not.toHaveBeenCalled();
  });

  it('correo mal formado o contraseña vacía → ACC-DATOS en su campo, sin llamar a Auth', async () => {
    const { porTestid, escribir, sesion, fixture } = await montar();
    escribir('input-correo-ingresar', 'no-es-correo');
    escribir('input-contrasena-ingresar', CLAVE);
    porTestid('form-ingresar')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await esperar(fixture, () => porTestid('error-correo-ingresar') !== null);
    const correo = porTestid('input-correo-ingresar') as HTMLInputElement;
    expect(correo.getAttribute('aria-invalid')).toBe('true');
    expect(correo.getAttribute('aria-describedby')).toBe('error-correo-ingresar');
    expect(porTestid('error-correo-ingresar')?.textContent).toContain('ACC-DATOS');
    expect(document.activeElement).toBe(correo);

    escribir('input-correo-ingresar', CORREO);
    escribir('input-contrasena-ingresar', '');
    porTestid('form-ingresar')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await esperar(fixture, () => porTestid('error-contrasena-ingresar') !== null);
    expect(porTestid('error-contrasena-ingresar')?.textContent).toContain('ACC-DATOS');
    expect(porTestid('input-contrasena-ingresar')?.getAttribute('aria-invalid')).toBe('true');
    expect(sesion.entrarConContrasena).not.toHaveBeenCalled();
  });

  it('E2.3: correo sin confirmar → ACC-CONFIRMAR, un reenvío `signup` al origen y el código `email` aquí; al verificar, destino', async () => {
    const { entrar, sesion, porTestid, fixture, escribir, navegar } = await montar();
    sesion.entrarConContrasena.mockRejectedValueOnce({ name: 'AuthApiError', message: 'Email not confirmed', status: 400, code: 'email_not_confirmed' });
    await entrar();
    await esperar(fixture, () => porTestid('pantalla-ingresar')?.getAttribute('data-paso') === 'confirmar');
    expect(sesion.reenviarCorreo).toHaveBeenCalledExactlyOnceWith('signup', CORREO, location.origin, null);
    expect(porTestid('error-ingresar')?.textContent).toContain('ACC-CONFIRMAR');
    expect(porTestid('error-ingresar')?.textContent).toContain(MENSAJES_ERROR['ACC-CONFIRMAR']);
    expect(porTestid('correo-confirmar-ingresar')?.textContent).toBe(CORREO);
    expect(porTestid('form-codigo-cuenta')?.getAttribute('data-tipo')).toBe('email');
    expect((porTestid('btn-reenviar-confirmacion') as HTMLButtonElement).disabled).toBe(true);
    expect(porTestid('espera-reenvio-ingresar')?.textContent).toContain('60 s');
    expect(document.activeElement?.tagName).toBe('H2');
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1');

    escribir('input-codigo-cuenta', CODIGO_VALIDO);
    porTestid('form-codigo-cuenta')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await esperar(fixture, () => navegar.mock.calls.length > 0);
    expect(sesion.verificarCodigo).toHaveBeenCalledWith(CORREO, CODIGO_VALIDO, 'email', null);
    expect(navegar).toHaveBeenCalledTimes(1);
    expect(navegar).toHaveBeenCalledWith('/mis-reportes');
  });

  it('E2.3: un reenvío que falla por red se dice y deja reenviar ya; «Volver» regresa al formulario', async () => {
    const { entrar, sesion, porTestid, fixture } = await montar();
    sesion.entrarConContrasena.mockRejectedValueOnce({ name: 'AuthApiError', message: 'Email not confirmed', status: 400, code: 'email_not_confirmed' });
    sesion.reenviarCorreo.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await entrar();
    await esperar(fixture, () => porTestid('pantalla-ingresar')?.getAttribute('data-paso') === 'confirmar');
    expect(porTestid('error-reenvio-ingresar')?.textContent).toContain('ACC-RED');
    expect((porTestid('btn-reenviar-confirmacion') as HTMLButtonElement).disabled).toBe(false);
    porTestid('btn-reenviar-confirmacion')?.click();
    await esperar(fixture, () => sesion.reenviarCorreo.mock.calls.length === 2);
    await esperar(fixture, () => porTestid('error-reenvio-ingresar')?.textContent?.trim() === '');
    porTestid('btn-volver-ingresar')?.click();
    await esperar(fixture, () => porTestid('form-ingresar') !== null);
  });

  it('E2.3: si la cuenta se confirma por enlace en otra pestaña mientras espera el código, sigue al destino', async () => {
    const { entrar, sesion, porTestid, fixture, navegar } = await montar();
    sesion.entrarConContrasena.mockRejectedValueOnce({ name: 'AuthApiError', message: 'Email not confirmed', status: 400, code: 'email_not_confirmed' });
    await entrar();
    await esperar(fixture, () => porTestid('pantalla-ingresar')?.getAttribute('data-paso') === 'confirmar');
    sesion.usuario.set({ id: 'u-otra-pestana', is_anonymous: false, email: CORREO });
    await esperar(fixture, () => navegar.mock.calls.length > 0);
    expect(sesion.refrescarRol).toHaveBeenCalled();
    expect(navegar).toHaveBeenCalledWith('/mis-reportes');
  });

  it('E2.5: contraseña débil → la sesión queda creada, aviso con enlace a Mi cuenta y «Continuar» al destino', async () => {
    const { entrar, porTestid, navegar, fixture } = await montar({ sesion: sesionFalsa({ debil: true }) });
    await entrar();
    await esperar(fixture, () => porTestid('aviso-contrasena-debil') !== null);
    expect(porTestid('aviso-contrasena-debil')?.querySelector('a')?.getAttribute('href')).toBe('/mi-cuenta');
    expect(navegar).not.toHaveBeenCalled();
    porTestid('btn-continuar-ingresar')?.click();
    expect(navegar).toHaveBeenCalledWith('/mis-reportes');
  });

  it('AC-03 E3.1: validador en el portal → tarjeta puente con «Ir al backoffice» y «Seguir en el portal»; nunca sale solo', async () => {
    const { entrar, porTestid, navegar, fixture } = await montar({ sesion: sesionFalsa({ rolAlEntrar: 'validador' }), superficie: 'portal' });
    await entrar();
    await esperar(fixture, () => porTestid('tarjeta-puente') !== null);
    expect(porTestid('btn-ir-backoffice')).not.toBeNull();
    expect(navegar).not.toHaveBeenCalled();
    porTestid('btn-seguir-portal')?.click();
    expect(navegar).toHaveBeenCalledWith('/mis-reportes');
  });

  it('AC-03 E3.2: un ciudadano nunca ve la tarjeta ni el botón del backoffice', async () => {
    const { entrar, porTestid } = await montar({ superficie: 'portal' });
    await entrar();
    expect(porTestid('tarjeta-puente')).toBeNull();
    expect(porTestid('btn-ir-backoffice')).toBeNull();
  });

  it('AC-04 E4.1: sesión anónima con reportes y un envío pendiente → aviso con conteos, «Iniciar sesión» bloqueado hasta la casilla y «Crear cuenta con estos reportes»', async () => {
    const sesion = sesionFalsa({ usuario: { id: UID_ANON, is_anonymous: true } });
    const { porTestid, fixture, entrar } = await montar({ sesion, reportes: 3, entradas: [entrada(UID_ANON, 'r-1'), entrada('otra', 'r-2')], volver: '/mis-reportes' });
    await esperar(fixture, () => porTestid('aviso-reemplazo-sesion') !== null);
    expect(porTestid('aviso-reemplazo-sesion')?.textContent).toContain('3 reportes');
    expect(porTestid('aviso-reemplazo-sesion')?.textContent).toContain('1 pendiente');
    expect(porTestid('lnk-crear-cuenta-conversion')?.getAttribute('href')).toBe('/crear-cuenta?volver=%2Fmis-reportes');
    expect(porTestid('lnk-crear-cuenta-conversion')?.textContent).toContain('Crear cuenta con estos reportes');
    expect((porTestid('btn-ingresar') as HTMLButtonElement).disabled).toBe(true);
    const casilla = porTestid('chk-reemplazar-sesion') as HTMLInputElement;
    casilla.checked = true;
    casilla.dispatchEvent(new Event('change'));
    await esperar(fixture, () => !(porTestid('btn-ingresar') as HTMLButtonElement).disabled);
    await entrar();
    expect(sesion.entrarConContrasena).toHaveBeenCalledTimes(1);
  });

  it('AC-04: sesión anónima sin reportes ni pendientes → sin aviso ni alternativa; «Iniciar sesión» habilitado', async () => {
    const sesion = sesionFalsa({ usuario: { id: UID_ANON, is_anonymous: true } });
    const { porTestid, fixture } = await montar({ sesion, reportes: 0 });
    await esperar(fixture, () => !(porTestid('btn-ingresar') as HTMLButtonElement).disabled);
    expect(porTestid('aviso-reemplazo-sesion')).toBeNull();
    expect(porTestid('lnk-crear-cuenta-conversion')).toBeNull();
  });

  it('AC-04 E4.2: con otra cuenta abierta → aviso informativo sin casilla y «Iniciar sesión» habilitado', async () => {
    const sesion = sesionFalsa({ usuario: { id: 'u-otra', is_anonymous: false, email: 'otra.cuenta@example.com' } });
    const { porTestid } = await montar({ sesion });
    expect(porTestid('aviso-ya-dentro')?.textContent).toContain('o***a@example.com');
    expect(porTestid('chk-reemplazar-sesion')).toBeNull();
    expect((porTestid('btn-ingresar') as HTMLButtonElement).disabled).toBe(false);
  });

  it('CAPTCHA activo: pide el token «contrasena» y lo pasa a entrarConContrasena', async () => {
    const puerto: PuertoCaptcha = { activo: true, obtenerToken: vi.fn(async (accion: string) => `token-${accion}`), reiniciar: vi.fn() };
    const { entrar, sesion } = await montar({ puerto });
    await entrar();
    expect(puerto.obtenerToken).toHaveBeenCalledWith('contrasena', expect.any(HTMLElement));
    expect(sesion.entrarConContrasena).toHaveBeenCalledWith(CORREO, CLAVE, 'token-contrasena');
  });

  it('sin Supabase configurado: aviso ACC-CONFIG y el envío deshabilitado', async () => {
    const { porTestid } = await montar({ configurado: false });
    expect(porTestid('aviso-sin-configurar')?.textContent).toContain('ACC-CONFIG');
    expect((porTestid('btn-ingresar') as HTMLButtonElement).disabled).toBe(true);
  });
});
