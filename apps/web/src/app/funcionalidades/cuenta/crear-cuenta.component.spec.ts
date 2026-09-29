import { computed, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AuthRetryableFetchError } from '@supabase/supabase-js';
import { vi } from 'vitest';

import { PUERTO_CAPTCHA, type PuertoCaptcha } from '../../compartido/captcha/puerto-captcha';
import { SesionService, type ResultadoComprobacionContrasena, type RolUsuario } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { VERSION_POLITICA_PRIVACIDAD } from '../../compartido/privacidad/privacidad.logica';
import { SUPERFICIE } from '../../compartido/superficie/superficie-activa';
import { CARGADOR_CONTRASENAS_COMUNES } from '../credenciales/campo-contrasena.component';
import { MENSAJE_ENVIO_NEUTRO_ALTA, MENSAJE_ENVIO_NEUTRO_CONVERSION } from '../credenciales/credenciales.logica';
import { VERSION_TERMINOS } from '../legal/contenido/version-terminos';
import { ReportesService } from '../seguimiento/reportes.service';
import { CrearCuentaComponent, MENSAJE_SIN_CONFIRMAR } from './crear-cuenta.component';
import { RELOJ_REENVIO } from './reloj-reenvio';

/**
 * AC-05 / AC-06 / AC-11 / AC-12 / AC-14 — `/crear-cuenta`: alta sin sesión y conversión de la sesión anónima, pasos con
 * `data-paso` y foco al encabezado, validación sin Auth, mensaje neutro idéntico, reenvío a los 60 s, «Cambiar correo»,
 * «Ya confirmé», contraseña del paso 1 solo en memoria y fijada tras confirmar, reanudación con el correo por
 * confirmar; comprobación de la contraseña del alta confirmada (A-01) y reenvío de la conversión con
 * `convertirAnonima` (A-02). Datos sintéticos.
 */

interface UsuarioFalso {
  id: string;
  is_anonymous: boolean;
  email?: string;
  new_email?: string;
  email_change_sent_at?: string;
}

const CORREO = 'persona.alta@example.com';
const CLAVE = 'Brisa-Andina-2026';
const OTRA_CLAVE = 'Cumbre-Nevada-2027';
const CODIGO_VALIDO = '123456';
const UID_ANON = '0e2e0000-0000-4000-8000-0000000000aa';
const COMUNES: ReadonlySet<string> = new Set(['contrasena', 'qtpillo']);
const ACEPTACION = { terminos_version: VERSION_TERMINOS, politica_version: VERSION_POLITICA_PRIVACIDAD };

function sesionFalsa(inicial: UsuarioFalso | null = null) {
  const usuario = signal<UsuarioFalso | null>(inicial);
  const rol = signal<RolUsuario | null>(inicial && !inicial.is_anonymous ? 'ciudadano' : null);
  /** Lo que Auth sabe fuera de esta pestaña: la conversión confirmada por enlace en otro navegador. */
  const servidor = { confirmadoFuera: false };
  return {
    usuario,
    rol,
    servidor,
    cargando: signal(false),
    contrasenaDebil: signal(false),
    uid: computed(() => usuario()?.id ?? null),
    tieneSesion: computed(() => usuario() !== null),
    esAnonimo: computed(() => usuario()?.is_anonymous ?? true),
    esBackoffice: computed(() => rol() === 'validador' || rol() === 'administrador'),
    listo: vi.fn(async () => undefined),
    asegurarSesion: vi.fn(async () => 'nunca'),
    registrarse: vi.fn(async (_email: string, _clave: string, _redirigirA: string, _aceptacion: object, _token?: string | null): Promise<void> => undefined),
    convertirAnonima: vi.fn(async (email: string, _redirigirA: string, _aceptacion: object): Promise<void> => {
      const actual = usuario();
      if (actual) usuario.set({ ...actual, new_email: email });
    }),
    reenviarCorreo: vi.fn(async (_tipo: string, _email: string, _redirigirA: string, _token?: string | null): Promise<void> => undefined),
    verificarCodigo: vi.fn(async (email: string, codigo: string, tipo: string, _token?: string | null): Promise<void> => {
      if (codigo !== CODIGO_VALIDO) throw { name: 'AuthApiError', message: 'Token has expired or is invalid', status: 403, code: 'otp_expired' };
      const id = tipo === 'email_change' ? (usuario()?.id ?? 'u-otp') : 'u-nueva';
      usuario.set({ id, is_anonymous: false, email });
      rol.set('ciudadano');
    }),
    releerSesion: vi.fn(async (): Promise<void> => {
      const actual = usuario();
      if (actual && servidor.confirmadoFuera) {
        usuario.set({ id: actual.id, is_anonymous: false, email: actual.new_email ?? 'x@example.com' });
        rol.set('ciudadano');
      }
    }),
    fijarContrasena: vi.fn(async (_nueva: string, _actual?: string): Promise<void> => undefined),
    comprobarContrasenaPropia: vi.fn(async (_clave: string): Promise<ResultadoComprobacionContrasena> => 'propia'),
    // Como auth-js 2.116: la sesión local se borra aunque el servidor falle.
    cerrarSesion: vi.fn(async (_alcance?: 'local' | 'global'): Promise<void> => {
      usuario.set(null);
      rol.set(null);
    }),
  };
}

interface Opciones {
  sesion?: ReturnType<typeof sesionFalsa>;
  volver?: string;
  reportes?: number | null;
  puerto?: PuertoCaptcha;
  configurado?: boolean;
  /** Reloj de «Reenviar código» (epoch ms); por defecto, el real. */
  reloj?: () => number;
}

async function montar(op: Opciones = {}) {
  const sesion = op.sesion ?? sesionFalsa();
  const reportes = { contar: vi.fn(async () => (op.reportes === undefined ? 2 : op.reportes)) };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: SesionService, useValue: sesion },
      { provide: SupabaseService, useValue: { configurado: op.configurado ?? true } },
      { provide: ReportesService, useValue: reportes },
      { provide: SUPERFICIE, useValue: 'todo' },
      { provide: CARGADOR_CONTRASENAS_COMUNES, useValue: async () => COMUNES },
      ...(op.reloj ? [{ provide: RELOJ_REENVIO, useValue: op.reloj }] : []),
      ...(op.puerto ? [{ provide: PUERTO_CAPTCHA, useValue: op.puerto }] : []),
    ],
  });
  const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  const fixture = TestBed.createComponent(CrearCuentaComponent);
  if (op.volver !== undefined) fixture.componentRef.setInput('volver', op.volver);
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const paso = () => porTestid('pantalla-crear-cuenta')?.getAttribute('data-paso');
  await esperar(fixture, () => porTestid('pantalla-crear-cuenta')?.querySelector('qx-esqueleto') === null);
  const escribir = (id: string, valor: string) => {
    const campo = porTestid(id) as HTMLInputElement;
    campo.value = valor;
    campo.dispatchEvent(new Event('input'));
  };
  const marcar = (valor: boolean) => {
    const casilla = porTestid('chk-autorizacion') as HTMLInputElement;
    casilla.checked = valor;
    casilla.dispatchEvent(new Event('change'));
  };
  /** Llena los datos y envía; espera a que la pantalla deje de estar ocupada. */
  const llenarDatos = async (correo = CORREO, clave = CLAVE, autoriza = true) => {
    escribir('input-correo-crear-cuenta', correo);
    escribir('input-contrasena-crear-cuenta', clave);
    marcar(autoriza);
    porTestid('form-crear-cuenta')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await new Promise<void>((resolver) => setTimeout(resolver, 0));
    await esperar(fixture, () => porTestid('btn-crear-cuenta')?.getAttribute('aria-busy') !== 'true');
  };
  const verificar = async (codigo: string) => {
    escribir('input-codigo-cuenta', codigo);
    porTestid('form-codigo-cuenta')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await new Promise<void>((resolver) => setTimeout(resolver, 0));
    await esperar(fixture, () => porTestid('btn-verificar-codigo')?.getAttribute('aria-busy') !== 'true');
  };
  /** `aria-invalid` del campo y el texto de lo que referencia su `aria-describedby`. */
  const errorDe = (id: string) => {
    const campo = porTestid(id) as HTMLInputElement;
    const descripcion = (campo.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .map((ref) => raiz.querySelector(`#${ref}`)?.textContent ?? '')
      .join(' ');
    return { invalido: campo.getAttribute('aria-invalid'), descripcion };
  };
  return { fixture, raiz, porTestid, paso, escribir, marcar, llenarDatos, verificar, errorDe, navegar, sesion, reportes };
}

async function esperar(fixture: ComponentFixture<CrearCuentaComponent>, condicion: () => boolean, timeout = 1000): Promise<void> {
  await vi.waitFor(
    async () => {
      await new Promise<void>((resolver) => setTimeout(resolver, 0));
      fixture.detectChanges();
      await fixture.whenStable();
      expect(condicion()).toBe(true);
    },
    { timeout, interval: 50 },
  );
}

const focoEnEncabezado = () => {
  const el = document.activeElement;
  return el instanceof HTMLHeadingElement && el.tagName === 'H2' && el.getAttribute('tabindex') === '-1' ? (el.textContent ?? '').trim() : null;
};

describe('qx-crear-cuenta — alta sin sesión (AC-05)', () => {
  it('abre en `datos` sin llamar a Auth: correo `username`, contraseña `new-password` con comprobaciones, casilla y enlaces en pestaña nueva', async () => {
    const { porTestid, paso, sesion, raiz } = await montar({ volver: '/mis-reportes' });
    expect(paso()).toBe('datos');
    expect(porTestid('pantalla-crear-cuenta')?.getAttribute('data-modo')).toBe('alta');
    expect(sesion.registrarse).not.toHaveBeenCalled();
    expect(sesion.asegurarSesion).not.toHaveBeenCalled();
    expect(porTestid('input-correo-crear-cuenta')?.getAttribute('autocomplete')).toBe('username');
    expect(porTestid('input-contrasena-crear-cuenta')?.getAttribute('autocomplete')).toBe('new-password');
    expect(porTestid('comprobaciones-contrasena-crear-cuenta')).not.toBeNull();
    for (const ruta of ['/terminos', '/privacidad/politica']) {
      const enlace = raiz.querySelector(`a[href="${ruta}"]`);
      expect(enlace?.getAttribute('target'), ruta).toBe('_blank');
      expect(enlace?.getAttribute('rel'), ruta).toContain('noopener');
    }
    expect(porTestid('chk-autorizacion')?.getAttribute('aria-describedby')).toBe('detalle-autorizacion');
    expect(porTestid('lnk-ingresar-crear-cuenta')?.getAttribute('href')).toBe('/ingresar?volver=%2Fmis-reportes');
  });

  it('E5.3: sin la casilla → ACC-AUTORIZACION asociado a la casilla, sin llamar a Auth', async () => {
    const { llenarDatos, errorDe, sesion, porTestid } = await montar();
    await llenarDatos(CORREO, CLAVE, false);
    const error = errorDe('chk-autorizacion');
    expect(error.invalido).toBe('true');
    expect(error.descripcion).toContain('ACC-AUTORIZACION');
    expect(document.activeElement).toBe(porTestid('chk-autorizacion'));
    expect(sesion.registrarse).not.toHaveBeenCalled();
  });

  it('E5.3, AC-11: común, el propio correo, corta o de más de 72 bytes → su código en el campo, sin llamar a Auth', async () => {
    const casos: readonly (readonly [string, string])[] = [
      ['12345678', 'ACC-CONTRASENA-COMUN'],
      ['contraseña', 'ACC-CONTRASENA-COMUN'],
      ['qtpillo123', 'ACC-CONTRASENA-COMUN'],
      [CORREO, 'ACC-CONTRASENA-COMUN'],
      ['Qx7#pLm', 'ACC-CONTRASENA-CORTA'],
      [`${'ñ'.repeat(36)}a`, 'ACC-CONTRASENA-LARGA'],
    ];
    const { llenarDatos, errorDe, sesion } = await montar();
    for (const [clave, codigo] of casos) {
      await llenarDatos(CORREO, clave, true);
      const error = errorDe('input-contrasena-crear-cuenta');
      expect(error.invalido, clave).toBe('true');
      expect(error.descripcion, clave).toContain(codigo);
    }
    expect(sesion.registrarse).not.toHaveBeenCalled();
  });

  it('un correo mal formado → ACC-DATOS en el correo, con foco en él', async () => {
    const { llenarDatos, errorDe, sesion, porTestid } = await montar();
    await llenarDatos('persona@', CLAVE, true);
    expect(errorDe('input-correo-crear-cuenta').descripcion).toContain('ACC-DATOS');
    expect(document.activeElement).toBe(porTestid('input-correo-crear-cuenta'));
    expect(sesion.registrarse).not.toHaveBeenCalled();
  });

  it('E5.1: registrarse(correo, contraseña de 72 bytes tal cual, origen, versiones aceptadas, null) → `codigo` con el correo, aviso neutro y foco al encabezado', async () => {
    // 72 bytes en 60 caracteres (tildes, eñes y diéresis ocupan 2): sin recortes ni normalización. Una repetición como
    // 'ñ'.repeat(36) no sirve de ejemplo: la política la rechaza por fácil de adivinar (ACC-CONTRASENA-COMUN).
    const setentaYDos = 'Montaña-Ñandú-Piñón-Añejo-Cigüeña-Pingüino-Bogotá-Búho-Río-7';
    expect(new TextEncoder().encode(setentaYDos).length).toBe(72);
    const { llenarDatos, sesion, paso, porTestid, fixture } = await montar();
    await llenarDatos(CORREO, setentaYDos, true);
    expect(sesion.registrarse).toHaveBeenCalledExactlyOnceWith(CORREO, setentaYDos, location.origin, ACEPTACION, null);
    expect(paso()).toBe('codigo');
    expect(porTestid('correo-enviado-cuenta')?.textContent).toBe(CORREO);
    expect(porTestid('aviso-envio-neutro')?.textContent).toContain(MENSAJE_ENVIO_NEUTRO_ALTA);
    expect(porTestid('form-codigo-cuenta')?.getAttribute('data-tipo')).toBe('email');
    expect(porTestid('btn-ya-confirme')).toBeNull();
    await esperar(fixture, () => focoEnEncabezado() === 'Confirma tu correo');
  });

  it('E5.2, AC-12: cuenta confirmada (usuario ficticio), 429, 5xx o destinatario no autorizado → el mismo paso y el mismo texto', async () => {
    const respuestas: unknown[] = [
      null,
      { name: 'AuthApiError', message: 'email rate limit exceeded', status: 429, code: 'over_email_send_rate_limit' },
      { name: 'AuthApiError', message: 'Error sending confirmation email', status: 500, code: 'unexpected_failure' },
      { name: 'AuthApiError', message: 'cannot be used as it is not authorized', status: 400, code: 'email_address_not_authorized' },
    ];
    const fotos: string[] = [];
    for (const respuesta of respuestas) {
      const { llenarDatos, sesion, porTestid, paso, raiz } = await montar();
      if (respuesta) sesion.registrarse.mockRejectedValueOnce(respuesta);
      await llenarDatos();
      expect(paso()).toBe('codigo');
      const texto = (porTestid('pantalla-crear-cuenta')?.textContent ?? '').replace(/\d+/g, '#').replace(/\s+/g, ' ');
      expect(texto).not.toMatch(/ACC-|rate limit|sending|authorized/i);
      fotos.push(texto + [...raiz.querySelectorAll('[data-testid]')].map((el) => el.getAttribute('data-testid')).join(','));
      TestBed.resetTestingModule();
    }
    expect(new Set(fotos).size).toBe(1);
  });

  it('un error que no depende de la cuenta se dice: red → ACC-RED; contraseña rechazada por Auth → en su campo', async () => {
    const { llenarDatos, sesion, porTestid, paso, errorDe } = await montar();
    sesion.registrarse.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await llenarDatos();
    expect(paso()).toBe('datos');
    expect(porTestid('error-crear-cuenta')?.textContent).toContain('ACC-RED');
    sesion.registrarse.mockRejectedValueOnce({ name: 'AuthWeakPasswordError', message: 'weak', status: 422, code: 'weak_password', reasons: ['pwned'] });
    await llenarDatos();
    expect(errorDe('input-contrasena-crear-cuenta').descripcion).toContain('ACC-CONTRASENA-COMUN');
  });

  it('«Reenviar código» espera 60 s; reenvía `signup` al origen y reinicia la espera; un 429 deja el mismo aviso', async () => {
    let ahora = Date.parse('2026-09-29T10:00:00Z');
    const { llenarDatos, porTestid, sesion, fixture } = await montar({ reloj: () => ahora });
    await llenarDatos();
    const reenviar = () => porTestid('btn-reenviar-codigo') as HTMLButtonElement;
    expect(reenviar().disabled).toBe(true);
    expect(porTestid('espera-reenvio-cuenta')?.textContent).toContain('60 s');
    const aviso = porTestid('aviso-envio-neutro')?.textContent;
    ahora += 30_000;
    await esperar(fixture, () => (porTestid('espera-reenvio-cuenta')?.textContent ?? '').includes('30 s'), 3000);
    expect(reenviar().disabled).toBe(true);
    ahora += 31_000;
    await esperar(fixture, () => !reenviar().disabled, 3000);
    expect(porTestid('espera-reenvio-cuenta')?.textContent?.trim()).toBe('');
    sesion.reenviarCorreo.mockRejectedValueOnce({ name: 'AuthApiError', message: 'email rate limit exceeded', status: 429, code: 'over_email_send_rate_limit' });
    reenviar().click();
    await esperar(fixture, () => sesion.reenviarCorreo.mock.calls.length === 1 && reenviar().disabled);
    expect(sesion.reenviarCorreo).toHaveBeenCalledWith('signup', CORREO, location.origin, null);
    expect(porTestid('aviso-envio-neutro')?.textContent).toBe(aviso);
    expect(porTestid('pantalla-crear-cuenta')?.textContent).not.toContain('ACC-');
  });

  it('«Cambiar correo» vuelve a los datos con lo escrito, sin llamar a Auth', async () => {
    const { llenarDatos, porTestid, paso, sesion, fixture } = await montar();
    await llenarDatos();
    porTestid('btn-cambiar-correo')?.click();
    await esperar(fixture, () => paso() === 'datos');
    expect((porTestid('input-correo-crear-cuenta') as HTMLInputElement).value).toBe(CORREO);
    expect(document.activeElement).toBe(porTestid('input-correo-crear-cuenta'));
    expect(sesion.registrarse).toHaveBeenCalledTimes(1);
    expect(sesion.reenviarCorreo).not.toHaveBeenCalled();
  });

  it('E5.1: código válido → `listo` con «Tu cuenta quedó creada» y «Continuar» al destino; un código errado da ACC-CODIGO', async () => {
    const { llenarDatos, verificar, porTestid, paso, sesion, navegar, fixture } = await montar({ volver: '/infracciones' });
    await llenarDatos();
    await verificar('000000');
    expect(porTestid('error-codigo-cuenta')?.textContent).toContain('(ACC-CODIGO)');
    expect(paso()).toBe('codigo');
    await verificar(CODIGO_VALIDO);
    await esperar(fixture, () => paso() === 'listo');
    expect(sesion.verificarCodigo).toHaveBeenLastCalledWith(CORREO, CODIGO_VALIDO, 'email', null);
    expect(sesion.comprobarContrasenaPropia).toHaveBeenCalledExactlyOnceWith(CLAVE);
    expect(porTestid('aviso-cuenta-lista')?.textContent).toContain('Tu cuenta quedó creada');
    await esperar(fixture, () => focoEnEncabezado() === 'Tu cuenta está lista');
    porTestid('btn-continuar-cuenta')?.click();
    expect(navegar).toHaveBeenCalledWith('/infracciones');
    expect(sesion.fijarContrasena).not.toHaveBeenCalled();
  });

  it('confirmación por enlace en otra pestaña (la sesión de la cuenta llega por el almacenamiento) → comprueba y `listo` una sola vez', async () => {
    const { llenarDatos, sesion, paso, fixture, reportes } = await montar();
    await llenarDatos();
    sesion.usuario.set({ id: 'u-nueva', is_anonymous: false, email: CORREO.toUpperCase() });
    await esperar(fixture, () => paso() === 'listo');
    expect(sesion.comprobarContrasenaPropia).toHaveBeenCalledExactlyOnceWith(CLAVE);
    expect(reportes.contar).not.toHaveBeenCalled();
  });

  it('con la confirmación apagada (Auth devuelve la sesión) comprueba la contraseña y pasa a `listo`', async () => {
    const sesion = sesionFalsa();
    sesion.registrarse.mockImplementationOnce(async (email: string) => {
      sesion.usuario.set({ id: 'u-autoconfirmada', is_anonymous: false, email });
    });
    const { llenarDatos, paso, fixture } = await montar({ sesion });
    await llenarDatos();
    await esperar(fixture, () => paso() === 'listo');
    expect(sesion.comprobarContrasenaPropia).toHaveBeenCalledExactlyOnceWith(CLAVE);
  });

  it('CAPTCHA activo: el alta lleva el token «otp»', async () => {
    const puerto: PuertoCaptcha = { activo: true, obtenerToken: vi.fn(async (accion: string) => `token-${accion}`), reiniciar: vi.fn() };
    const { llenarDatos, sesion } = await montar({ puerto });
    await llenarDatos();
    expect(sesion.registrarse).toHaveBeenCalledWith(CORREO, CLAVE, location.origin, ACEPTACION, 'token-otp');
  });

  it('sin Supabase configurado: aviso ACC-CONFIG y «Crear cuenta» deshabilitado', async () => {
    const { porTestid } = await montar({ configurado: false });
    expect(porTestid('aviso-sin-configurar')?.textContent).toContain('ACC-CONFIG');
    expect((porTestid('btn-crear-cuenta') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('qx-crear-cuenta — conversión de la sesión anónima (AC-06)', () => {
  const anonima = (): UsuarioFalso => ({ id: UID_ANON, is_anonymous: true });

  it('E6.1: convertirAnonima(correo, origen, versiones) sin contraseña → código `email_change` → fija la contraseña del paso 1 → «Tus 2 reportes quedaron guardados con tu cuenta»', async () => {
    const sesion = sesionFalsa(anonima());
    const { llenarDatos, verificar, paso, porTestid, fixture, raiz } = await montar({ sesion, reportes: 2 });
    expect(porTestid('pantalla-crear-cuenta')?.getAttribute('data-modo')).toBe('conversion');
    expect(raiz.querySelector('h2')?.textContent).toContain('Guarda tus reportes con una cuenta');
    await llenarDatos(CORREO, CLAVE, true);
    expect(sesion.convertirAnonima).toHaveBeenCalledExactlyOnceWith(CORREO, location.origin, ACEPTACION);
    expect(sesion.registrarse).not.toHaveBeenCalled();
    expect(paso()).toBe('codigo');
    expect(porTestid('aviso-envio-neutro')?.textContent).toContain(MENSAJE_ENVIO_NEUTRO_CONVERSION);
    expect(porTestid('form-codigo-cuenta')?.getAttribute('data-tipo')).toBe('email_change');
    expect(porTestid('btn-ya-confirme')).not.toBeNull();

    await verificar(CODIGO_VALIDO);
    await esperar(fixture, () => porTestid('aviso-cuenta-lista') !== null);
    expect(sesion.verificarCodigo).toHaveBeenCalledWith(CORREO, CODIGO_VALIDO, 'email_change', null);
    expect(sesion.fijarContrasena).toHaveBeenCalledExactlyOnceWith(CLAVE);
    // La sesión anónima no tenía contraseña: en la conversión no hay nada que comprobar.
    expect(sesion.comprobarContrasenaPropia).not.toHaveBeenCalled();
    expect(porTestid('aviso-cuenta-lista')?.textContent).toContain('Tus 2 reportes quedaron guardados con tu cuenta');
    expect(sesion.uid()).toBe(UID_ANON);
  });

  it('E6.3, AC-12: el correo de otra cuenta (422 email_exists) recibe exactamente el mismo paso y texto', async () => {
    const fotos: string[] = [];
    for (const falla of [null, { name: 'AuthApiError', message: 'A user with this email address has already been registered', status: 422, code: 'email_exists' }]) {
      const sesion = sesionFalsa(anonima());
      if (falla) sesion.convertirAnonima.mockRejectedValueOnce(falla);
      const { llenarDatos, porTestid, raiz, paso } = await montar({ sesion });
      await llenarDatos();
      expect(paso()).toBe('codigo');
      fotos.push(
        (porTestid('pantalla-crear-cuenta')?.textContent ?? '').replace(/\d+/g, '#') +
          [...raiz.querySelectorAll('[data-testid]')].map((el) => el.getAttribute('data-testid')).join(','),
      );
      TestBed.resetTestingModule();
    }
    expect(fotos[0]).toBe(fotos[1]);
  });

  it('E6.2: al abrir con el correo por confirmar reanuda en el código con ese correo; al verificar pide «Crea tu contraseña» y la fija', async () => {
    const sesion = sesionFalsa({ id: UID_ANON, is_anonymous: true, new_email: CORREO, email_change_sent_at: new Date(Date.now() - 20_000).toISOString() });
    const { verificar, paso, porTestid, fixture, escribir } = await montar({ sesion, reportes: 1 });
    expect(paso()).toBe('codigo');
    expect(porTestid('correo-enviado-cuenta')?.textContent).toBe(CORREO);
    expect(porTestid('espera-reenvio-cuenta')?.textContent).toMatch(/4\d s/);
    expect(sesion.convertirAnonima).not.toHaveBeenCalled();

    await verificar(CODIGO_VALIDO);
    await esperar(fixture, () => paso() === 'contrasena');
    await esperar(fixture, () => focoEnEncabezado() === 'Crea tu contraseña');
    expect((porTestid('input-correo-contrasena-cuenta') as HTMLInputElement).readOnly).toBe(true);
    expect(porTestid('input-contrasena-fijar-cuenta')?.getAttribute('autocomplete')).toBe('new-password');
    expect(sesion.fijarContrasena).not.toHaveBeenCalled();

    escribir('input-contrasena-fijar-cuenta', 'qtpillo2026');
    porTestid('form-contrasena-cuenta')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await esperar(fixture, () => porTestid('error-contrasena-fijar-cuenta') !== null);
    expect(porTestid('error-contrasena-fijar-cuenta')?.textContent).toContain('ACC-CONTRASENA-COMUN');
    expect(sesion.fijarContrasena).not.toHaveBeenCalled();

    escribir('input-contrasena-fijar-cuenta', OTRA_CLAVE);
    porTestid('form-contrasena-cuenta')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await esperar(fixture, () => porTestid('aviso-cuenta-lista') !== null);
    expect(sesion.fijarContrasena).toHaveBeenCalledExactlyOnceWith(OTRA_CLAVE);
    expect(porTestid('aviso-cuenta-lista')?.textContent).toContain('Tu reporte quedó guardado con tu cuenta');
  });

  it('E8.3 (conversión): si fijar la contraseña falla, la pide en `contrasena` con ella escrita y reintentar no vuelve a verificar', async () => {
    const sesion = sesionFalsa(anonima());
    sesion.fijarContrasena.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { llenarDatos, verificar, paso, porTestid, fixture } = await montar({ sesion });
    await llenarDatos();
    await verificar(CODIGO_VALIDO);
    await esperar(fixture, () => paso() === 'contrasena');
    expect(porTestid('error-contrasena-cuenta')?.textContent).toContain('ACC-RED');
    expect((porTestid('input-contrasena-fijar-cuenta') as HTMLInputElement).value).toBe(CLAVE);
    porTestid('form-contrasena-cuenta')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await esperar(fixture, () => paso() === 'listo');
    expect(sesion.verificarCodigo).toHaveBeenCalledTimes(1);
    expect(sesion.fijarContrasena).toHaveBeenCalledTimes(2);
  });

  it('E6.4: «Ya confirmé» relee la sesión; sin confirmar lo dice; confirmada fuera fija la contraseña del paso 1 sin verificar', async () => {
    const sesion = sesionFalsa(anonima());
    const { llenarDatos, porTestid, fixture, paso } = await montar({ sesion });
    await llenarDatos();
    porTestid('btn-ya-confirme')?.click();
    await esperar(fixture, () => porTestid('aviso-sin-confirmar') !== null);
    expect(porTestid('aviso-sin-confirmar')?.textContent).toBe(MENSAJE_SIN_CONFIRMAR);
    expect(sesion.releerSesion).toHaveBeenCalledTimes(1);

    sesion.servidor.confirmadoFuera = true;
    porTestid('btn-ya-confirme')?.click();
    await esperar(fixture, () => paso() === 'listo');
    expect(sesion.releerSesion).toHaveBeenCalledTimes(2);
    expect(sesion.verificarCodigo).not.toHaveBeenCalled();
    expect(sesion.fijarContrasena).toHaveBeenCalledExactlyOnceWith(CLAVE);
  });

  it('«Ya confirmé» sin red lo dice con su código', async () => {
    const sesion = sesionFalsa(anonima());
    sesion.releerSesion.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { llenarDatos, porTestid, fixture } = await montar({ sesion });
    await llenarDatos();
    porTestid('btn-ya-confirme')?.click();
    await esperar(fixture, () => (porTestid('error-reenvio-cuenta')?.textContent ?? '').includes('ACC-RED'));
  });

  it('A-02: el reenvío de la conversión vuelve a pedir el cambio con convertirAnonima (resend no sirve a la sesión anónima)', async () => {
    const sesion = sesionFalsa({ id: UID_ANON, is_anonymous: true, new_email: CORREO, email_change_sent_at: '2020-01-01T00:00:00Z' });
    const puerto: PuertoCaptcha = { activo: true, obtenerToken: vi.fn(async (accion: string) => `token-${accion}`), reiniciar: vi.fn() };
    const { porTestid, fixture } = await montar({ sesion, puerto });
    const reenviar = porTestid('btn-reenviar-codigo') as HTMLButtonElement;
    expect(reenviar.disabled).toBe(false);
    const aviso = porTestid('aviso-envio-neutro')?.textContent;
    reenviar.click();
    await esperar(fixture, () => sesion.convertirAnonima.mock.calls.length === 1 && reenviar.disabled);
    expect(sesion.convertirAnonima).toHaveBeenCalledExactlyOnceWith(CORREO, location.origin, ACEPTACION);
    expect(sesion.reenviarCorreo).not.toHaveBeenCalled();
    // Sin CAPTCHA: la sesión ya existe (como el primer envío de la conversión).
    expect(puerto.obtenerToken).not.toHaveBeenCalled();
    expect(porTestid('aviso-envio-neutro')?.textContent).toBe(aviso);
    expect(porTestid('espera-reenvio-cuenta')?.textContent).toContain('60 s');
  });

  it('A-02: si volver a pedir el cambio responde 429 o email_exists, el mismo aviso neutro; sin red, ACC-RED y se puede reintentar', async () => {
    const sesion = sesionFalsa({ id: UID_ANON, is_anonymous: true, new_email: CORREO, email_change_sent_at: '2020-01-01T00:00:00Z' });
    const { porTestid, fixture } = await montar({ sesion });
    const reenviar = () => porTestid('btn-reenviar-codigo') as HTMLButtonElement;
    const aviso = porTestid('aviso-envio-neutro')?.textContent;
    sesion.convertirAnonima.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0));
    reenviar().click();
    await esperar(fixture, () => (porTestid('error-reenvio-cuenta')?.textContent ?? '').includes('ACC-RED'));
    expect(reenviar().disabled).toBe(false);
    sesion.convertirAnonima.mockRejectedValueOnce({ name: 'AuthApiError', message: 'email rate limit exceeded', status: 429, code: 'over_email_send_rate_limit' });
    reenviar().click();
    await esperar(fixture, () => sesion.convertirAnonima.mock.calls.length === 2 && reenviar().disabled);
    expect(porTestid('error-reenvio-cuenta')).toBeNull();
    expect(porTestid('aviso-envio-neutro')?.textContent).toBe(aviso);
    expect(porTestid('pantalla-crear-cuenta')?.textContent).not.toContain('ACC-');
  });
});

describe('qx-crear-cuenta — comprobar la contraseña del alta confirmada (A-01)', () => {
  it('ajena → cierra la sesión local y abre /recuperar-contrasena con el correo en el estado de navegación, nunca en la URL', async () => {
    const sesion = sesionFalsa();
    sesion.comprobarContrasenaPropia.mockResolvedValueOnce('ajena');
    const { llenarDatos, verificar, navegar, fixture } = await montar({ sesion });
    await llenarDatos();
    await verificar(CODIGO_VALIDO);
    await esperar(fixture, () => navegar.mock.calls.length === 1);
    expect(sesion.comprobarContrasenaPropia).toHaveBeenCalledExactlyOnceWith(CLAVE);
    expect(sesion.cerrarSesion.mock.calls).toEqual([['local']]);
    expect(navegar.mock.calls).toEqual([['/recuperar-contrasena', { state: { motivo: 'proteger', correo: CORREO } }]]);
    expect(String(navegar.mock.calls[0][0])).not.toContain('persona');
    expect(sesion.cerrarSesion.mock.invocationCallOrder[0]).toBeLessThan(navegar.mock.invocationCallOrder[0]);
    expect(sesion.fijarContrasena).not.toHaveBeenCalled();
  });

  it('mientras comprueba, el código, «Reenviar» y «Cambiar correo» quedan bloqueados y se anuncia', async () => {
    const sesion = sesionFalsa();
    let resolver!: (resultado: ResultadoComprobacionContrasena) => void;
    sesion.comprobarContrasenaPropia.mockImplementationOnce(() => new Promise((r) => (resolver = r)));
    let ahora = Date.parse('2026-09-29T10:00:00Z');
    const { llenarDatos, verificar, porTestid, paso, fixture } = await montar({ sesion, reloj: () => ahora });
    await llenarDatos();
    // Pasada la espera de 60 s, «Reenviar» estaría disponible: solo la comprobación lo bloquea.
    ahora += 61_000;
    await esperar(fixture, () => !(porTestid('btn-reenviar-codigo') as HTMLButtonElement).disabled, 3000);
    await verificar(CODIGO_VALIDO);
    await esperar(fixture, () => porTestid('estado-comprobar-cuenta') !== null);
    expect(paso()).toBe('codigo');
    expect((porTestid('input-codigo-cuenta') as HTMLInputElement).disabled).toBe(true);
    expect((porTestid('btn-reenviar-codigo') as HTMLButtonElement).disabled).toBe(true);
    expect((porTestid('btn-cambiar-correo') as HTMLButtonElement).disabled).toBe(true);
    resolver('propia');
    await esperar(fixture, () => paso() === 'listo');
  });

  it('sin red → paso comprobar con ACC-RED y foco al título; «Reintentar» con la misma contraseña → listo', async () => {
    const sesion = sesionFalsa();
    sesion.comprobarContrasenaPropia.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0));
    const { llenarDatos, verificar, porTestid, paso, fixture, navegar } = await montar({ sesion });
    await llenarDatos();
    await verificar(CODIGO_VALIDO);
    await esperar(fixture, () => paso() === 'comprobar');
    expect(porTestid('error-comprobar-cuenta')?.textContent).toContain('ACC-RED');
    expect(porTestid('error-comprobar-cuenta')?.getAttribute('aria-live')).toBe('polite');
    await esperar(fixture, () => focoEnEncabezado() === 'Tu correo quedó confirmado');
    expect(sesion.cerrarSesion).not.toHaveBeenCalled();
    porTestid('btn-reintentar-comprobacion')?.click();
    await esperar(fixture, () => paso() === 'listo');
    expect(sesion.comprobarContrasenaPropia.mock.calls).toEqual([[CLAVE], [CLAVE]]);
    expect(sesion.verificarCodigo).toHaveBeenCalledTimes(1);
    expect(navegar).not.toHaveBeenCalled();
  });

  it('desde el error, «Crear una contraseña nueva» → protección sin volver a comprobar', async () => {
    const sesion = sesionFalsa();
    sesion.comprobarContrasenaPropia.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0));
    const { llenarDatos, verificar, porTestid, paso, fixture, navegar } = await montar({ sesion });
    await llenarDatos();
    await verificar(CODIGO_VALIDO);
    await esperar(fixture, () => paso() === 'comprobar');
    porTestid('btn-crear-contrasena-nueva')?.click();
    await esperar(fixture, () => navegar.mock.calls.length === 1);
    expect(sesion.comprobarContrasenaPropia).toHaveBeenCalledTimes(1);
    expect(sesion.cerrarSesion.mock.calls).toEqual([['local']]);
    expect(navegar).toHaveBeenCalledWith('/recuperar-contrasena', { state: { motivo: 'proteger', correo: CORREO } });
  });

  it('otra cuenta que entra en otra pestaña (otro correo) no confirma este alta ni se comprueba con su contraseña', async () => {
    const { llenarDatos, sesion, paso, fixture } = await montar();
    await llenarDatos();
    sesion.usuario.set({ id: 'u-otra', is_anonymous: false, email: 'otra.cuenta@example.com' });
    await esperar(fixture, () => paso() === 'codigo');
    await new Promise((r) => setTimeout(r, 50));
    fixture.detectChanges();
    expect(paso()).toBe('codigo');
    expect(sesion.comprobarContrasenaPropia).not.toHaveBeenCalled();
  });
});

describe('qx-crear-cuenta — salir con el correo confirmado y la contraseña sin asegurar', () => {
  /** Deja correr las promesas pendientes sin tocar un fixture ya destruido. */
  const vaciarTareas = async () => {
    for (let i = 0; i < 4; i++) await new Promise((resolver) => setTimeout(resolver, 0));
  };

  it('salir en el paso comprobar (tras un error de red) cierra la sesión local, sin esperar a Auth', async () => {
    const sesion = sesionFalsa();
    sesion.comprobarContrasenaPropia.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0));
    const { llenarDatos, verificar, paso, fixture } = await montar({ sesion });
    await llenarDatos();
    await verificar(CODIGO_VALIDO);
    await esperar(fixture, () => paso() === 'comprobar');
    expect(sesion.cerrarSesion).not.toHaveBeenCalled();
    // Auth no responde nunca: destruir la página (lo que hace el router al salir) igual termina de inmediato.
    sesion.cerrarSesion.mockImplementationOnce(() => new Promise<void>(() => undefined));
    fixture.destroy();
    expect(sesion.cerrarSesion.mock.calls).toEqual([['local']]);
  });

  it('salir con la comprobación en curso: si la contraseña queda asegurada no cierra ni navega', async () => {
    const sesion = sesionFalsa();
    let resolver!: (resultado: ResultadoComprobacionContrasena) => void;
    sesion.comprobarContrasenaPropia.mockImplementationOnce(() => new Promise((r) => (resolver = r)));
    const { llenarDatos, verificar, porTestid, fixture, navegar } = await montar({ sesion });
    await llenarDatos();
    await verificar(CODIGO_VALIDO);
    await esperar(fixture, () => porTestid('estado-comprobar-cuenta') !== null);
    fixture.destroy();
    expect(sesion.cerrarSesion).not.toHaveBeenCalled();
    resolver('propia');
    await vaciarTareas();
    expect(sesion.cerrarSesion).not.toHaveBeenCalled();
    expect(navegar).not.toHaveBeenCalled();
    expect(sesion.tieneSesion()).toBe(true);
  });

  it.each([
    ['falla', () => Promise.reject(new AuthRetryableFetchError('Failed to fetch', 0))],
    ['responde ajena (defensa)', () => Promise.resolve<ResultadoComprobacionContrasena>('ajena')],
  ] as const)('salir con la comprobación en curso: si %s, cierra la sesión local al llegar la respuesta y no navega', async (_caso, respuesta) => {
    const sesion = sesionFalsa();
    let soltar!: () => void;
    const espera = new Promise<void>((r) => (soltar = r));
    sesion.comprobarContrasenaPropia.mockImplementationOnce(async () => {
      await espera;
      return respuesta();
    });
    const { llenarDatos, verificar, porTestid, fixture, navegar } = await montar({ sesion });
    await llenarDatos();
    await verificar(CODIGO_VALIDO);
    await esperar(fixture, () => porTestid('estado-comprobar-cuenta') !== null);
    fixture.destroy();
    expect(sesion.cerrarSesion).not.toHaveBeenCalled();
    soltar();
    await vaciarTareas();
    expect(sesion.cerrarSesion.mock.calls).toEqual([['local']]);
    expect(navegar).not.toHaveBeenCalled();
  });

  it('salir en listo, en los datos o tras «Crear una contraseña nueva» no cierra (otra vez) la sesión', async () => {
    const lista = await montar();
    await lista.llenarDatos();
    await lista.verificar(CODIGO_VALIDO);
    await esperar(lista.fixture, () => lista.paso() === 'listo');
    lista.fixture.destroy();
    await vaciarTareas();
    expect(lista.sesion.cerrarSesion).not.toHaveBeenCalled();
    TestBed.resetTestingModule();

    const datos = await montar();
    datos.fixture.destroy();
    await vaciarTareas();
    expect(datos.sesion.cerrarSesion).not.toHaveBeenCalled();
    TestBed.resetTestingModule();

    const sesion = sesionFalsa();
    sesion.comprobarContrasenaPropia.mockRejectedValueOnce(new AuthRetryableFetchError('Failed to fetch', 0));
    const nueva = await montar({ sesion });
    await nueva.llenarDatos();
    await nueva.verificar(CODIGO_VALIDO);
    await esperar(nueva.fixture, () => nueva.paso() === 'comprobar');
    nueva.porTestid('btn-crear-contrasena-nueva')?.click();
    await esperar(nueva.fixture, () => nueva.navegar.mock.calls.length === 1);
    nueva.fixture.destroy();
    await vaciarTareas();
    expect(sesion.cerrarSesion.mock.calls).toEqual([['local']]);
  });
});

describe('qx-crear-cuenta — con una cuenta abierta', () => {
  it('ya_tiene: lo dice y enlaza a Mis reportes y Mi cuenta, sin formulario', async () => {
    const sesion = sesionFalsa({ id: 'u-1', is_anonymous: false, email: 'persona@example.com' });
    const { porTestid } = await montar({ sesion });
    expect(porTestid('pantalla-crear-cuenta')?.getAttribute('data-modo')).toBe('ya_tiene');
    expect(porTestid('aviso-ya-tiene-cuenta')?.textContent).toContain('p***a@example.com');
    expect(porTestid('form-crear-cuenta')).toBeNull();
    expect(porTestid('lnk-mi-cuenta-crear-cuenta')?.getAttribute('href')).toBe('/mi-cuenta');
  });

  it('en los datos, si entra una cuenta desde otra pestaña, pasa a ya_tiene', async () => {
    const sesion = sesionFalsa();
    const { porTestid, fixture } = await montar({ sesion });
    sesion.usuario.set({ id: 'u-otra', is_anonymous: false, email: 'otra@example.com' });
    await esperar(fixture, () => porTestid('aviso-ya-tiene-cuenta') !== null);
  });
});
