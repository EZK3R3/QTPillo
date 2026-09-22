import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { PUERTO_CAPTCHA, type PuertoCaptcha } from '../../compartido/captcha/puerto-captcha';
import { SesionService, type RolUsuario } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { ALMACEN_COLA, AlmacenColaMemoria, type EntradaCola } from '../captura/servicios/almacen-cola';
import { MENSAJE_SALIDA_OCUPADA, SalidaSesionService, type ResultadoSalida } from '../captura/servicios/salida-sesion.service';
import { MENSAJE_ACCESO_CIUDADANO, MENSAJE_CODIGO_INVALIDO, MENSAJE_ENLACE_INVALIDO, TEXTO_ENLACE_O_CODIGO } from './cuenta.logica';
import { MiCuentaComponent } from './mi-cuenta.component';

/**
 * DA-18 / E7 — `/mi-cuenta`: nunca crea sesión; entrar con enlace y código (mensajes neutros, E7.3); sesión anónima
 * con vincular correo, aviso de pendientes y casilla; confirmación pendiente; cuenta con correo y personal; CAPTCHA
 * `otp` y `verificar` (E8.2). Servicios simulados; datos sintéticos.
 */

interface UsuarioFalso {
  id: string;
  is_anonymous: boolean;
  email?: string;
  new_email?: string;
}

const CODIGO_VALIDO = '123456';
const UID_ANON = '0e2e0000-0000-4000-8000-0000000000aa';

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

function sesionFalsa(op: { usuario: UsuarioFalso | null; rol?: RolUsuario | null; cargando?: boolean }) {
  const usuario = signal<UsuarioFalso | null>(op.usuario);
  const rol = signal<RolUsuario | null>(op.rol ?? null);
  return {
    usuario,
    rol,
    cargando: signal(op.cargando ?? false),
    uid: computed(() => usuario()?.id ?? null),
    tieneSesion: computed(() => usuario() !== null),
    esAnonimo: computed(() => usuario()?.is_anonymous ?? true),
    esBackoffice: computed(() => rol() === 'validador' || rol() === 'administrador'),
    listo: vi.fn(async () => undefined),
    asegurarSesion: vi.fn(async () => 'nunca'),
    entrarConEnlace: vi.fn(async () => undefined),
    vincularCorreo: vi.fn(async () => undefined),
    verificarCodigo: vi.fn(async (email: string, codigo: string) => {
      if (codigo !== CODIGO_VALIDO) throw { message: 'Token has expired or is invalid', status: 403, code: 'otp_expired' };
      usuario.set({ id: usuario()?.id ?? 'u-otp', is_anonymous: false, email });
    }),
  };
}

interface Opciones {
  sesion: ReturnType<typeof sesionFalsa>;
  configurado?: boolean;
  entradas?: EntradaCola[];
  puerto?: PuertoCaptcha;
  salida?: ResultadoSalida;
}

async function montar(op: Opciones) {
  const almacen = new AlmacenColaMemoria();
  for (const e of op.entradas ?? []) await almacen.guardar(e);
  const salida = { cerrarSesion: vi.fn(async () => op.salida ?? ('salio' as ResultadoSalida)) };
  TestBed.configureTestingModule({
    imports: [MiCuentaComponent],
    providers: [
      provideRouter([]),
      { provide: SesionService, useValue: op.sesion },
      { provide: SupabaseService, useValue: { configurado: op.configurado ?? true } },
      { provide: SalidaSesionService, useValue: salida },
      { provide: ALMACEN_COLA, useValue: almacen },
      ...(op.puerto ? [{ provide: PUERTO_CAPTCHA, useValue: op.puerto }] : []),
    ],
  });
  const router = TestBed.inject(Router);
  const navegar = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
  const fixture = TestBed.createComponent(MiCuentaComponent);
  // Vacía la cola de microtareas (token del CAPTCHA, Auth simulado, cola) antes de pintar.
  const refrescar = async () => {
    await new Promise<void>((resolver) => setTimeout(resolver, 0));
    fixture.detectChanges();
    await fixture.whenStable();
  };
  await refrescar();
  await refrescar();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const escribir = (id: string, valor: string) => {
    const campo = porTestid(id) as HTMLInputElement;
    campo.value = valor;
    campo.dispatchEvent(new Event('input'));
  };
  const enviarFormulario = async (id: string) => {
    porTestid(id)?.dispatchEvent(new Event('submit', { cancelable: true }));
    await refrescar();
    await refrescar();
  };
  return { fixture, raiz, porTestid, escribir, enviarFormulario, refrescar, navegar, salida };
}

/** Avisos de consola que delatan una emisión sobre un componente destruido (NG0953). */
function avisosDeDestruido(avisos: { mock: { calls: unknown[][] } }): string[] {
  return avisos.mock.calls.flat().map(String).filter((a) => /NG0953|destroyed/i.test(a));
}

/**
 * Como `SesionService.verificarCodigo` real: fija el usuario de la cuenta y deja la promesa viva (relectura del rol
 * por red) hasta que la prueba la termina. En esa ventana la detección de cambios retira el formulario de código.
 */
function demorarVerificacion(sesion: ReturnType<typeof sesionFalsa>, usuario: (email: string) => UsuarioFalso): () => void {
  let terminar!: () => void;
  sesion.verificarCodigo.mockImplementationOnce(async (email: string) => {
    sesion.usuario.set(usuario(email));
    await new Promise<void>((resolver) => (terminar = resolver));
  });
  return () => terminar();
}

describe('qx-mi-cuenta', () => {
  afterEach(() => {
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
    vi.restoreAllMocks();
  });

  describe('sin sesión', () => {
    it('nunca crea una sesión, describe el estado y ofrece entrar con correo (sin formulario de código todavía)', async () => {
      const sesion = sesionFalsa({ usuario: null });
      const { porTestid } = await montar({ sesion });
      expect(porTestid('pantalla-mi-cuenta')).not.toBeNull();
      expect(sesion.asegurarSesion).not.toHaveBeenCalled();
      expect(porTestid('estado-cuenta')?.getAttribute('data-estado')).toBe('sin_sesion');
      expect(porTestid('estado-cuenta')?.textContent).toMatch(/nunca al abrir esta pantalla/);
      expect(porTestid('form-entrar-cuenta')).not.toBeNull();
      expect(porTestid('form-codigo-cuenta')).toBeNull();
      expect(porTestid('vincular-correo')).toBeNull();
      expect(porTestid('lnk-mis-reportes-cuenta')?.getAttribute('href')).toBe('/mis-reportes');
      expect(porTestid('lnk-inicio-cuenta')?.getAttribute('href')).toBe('/');
    });

    it('un correo inválido no llama a Auth (ACC-DATOS)', async () => {
      const sesion = sesionFalsa({ usuario: null });
      const { porTestid, escribir, enviarFormulario } = await montar({ sesion });
      escribir('input-correo-cuenta', 'sin-arroba');
      await enviarFormulario('form-entrar-cuenta');
      expect(sesion.entrarConEnlace).not.toHaveBeenCalled();
      expect(porTestid('error-acceso-cuenta')?.textContent).toContain('ACC-DATOS');
    });

    it('enviar el acceso pide enlace y código a /mi-cuenta, muestra el mensaje neutro y el formulario de código con foco', async () => {
      const sesion = sesionFalsa({ usuario: null });
      const { porTestid, escribir, enviarFormulario } = await montar({ sesion });
      escribir('input-correo-cuenta', ' persona@example.com ');
      await enviarFormulario('form-entrar-cuenta');
      expect(sesion.entrarConEnlace).toHaveBeenCalledWith('persona@example.com', `${location.origin}/mi-cuenta`, null);
      expect(porTestid('aviso-acceso-enviado')?.textContent).toContain(MENSAJE_ACCESO_CIUDADANO);
      expect(porTestid('form-codigo-cuenta')?.getAttribute('data-tipo')).toBe('email');
      expect(porTestid('form-codigo-cuenta')?.textContent).toContain(TEXTO_ENLACE_O_CODIGO);
      expect(document.activeElement).toBe(porTestid('input-codigo-cuenta'));
    });

    it('una cuenta inexistente (422) recibe exactamente el mismo mensaje y el mismo formulario (E7.3)', async () => {
      const sesion = sesionFalsa({ usuario: null });
      sesion.entrarConEnlace.mockRejectedValueOnce({ message: 'Signups not allowed for otp', status: 422, code: 'otp_disabled' });
      const { porTestid, escribir, enviarFormulario } = await montar({ sesion });
      escribir('input-correo-cuenta', 'nadie@example.com');
      await enviarFormulario('form-entrar-cuenta');
      expect(porTestid('aviso-acceso-enviado')?.textContent).toContain(MENSAJE_ACCESO_CIUDADANO);
      expect(porTestid('aviso-acceso-enviado')?.textContent).not.toMatch(/existe|registrad|signup/i);
      expect(porTestid('form-codigo-cuenta')).not.toBeNull();
      expect(porTestid('error-acceso-cuenta')?.textContent?.trim()).toBe('');
    });

    it('el límite de envío de correos (429) recibe exactamente el mismo aviso y el mismo formulario que una cuenta inexistente (E7.3)', async () => {
      const pantalla = async (error: unknown) => {
        TestBed.resetTestingModule();
        const sesion = sesionFalsa({ usuario: null });
        sesion.entrarConEnlace.mockRejectedValueOnce(error);
        const { porTestid, escribir, enviarFormulario } = await montar({ sesion });
        escribir('input-correo-cuenta', 'persona@example.com');
        await enviarFormulario('form-entrar-cuenta');
        return {
          aviso: porTestid('aviso-acceso-enviado')?.textContent?.trim(),
          error: porTestid('error-acceso-cuenta')?.textContent?.trim(),
          codigo: porTestid('form-codigo-cuenta')?.getAttribute('data-tipo'),
        };
      };
      const limite = await pantalla({ message: 'Email rate limit exceeded', status: 429, code: 'over_email_send_rate_limit' });
      const sinCuenta = await pantalla({ message: 'Signups not allowed for otp', status: 422, code: 'otp_disabled' });
      expect(limite).toEqual(sinCuenta);
      expect(limite.aviso).toContain(MENSAJE_ACCESO_CIUDADANO);
      expect(limite.error).toBe('');
      expect(limite.codigo).toBe('email');
    });

    it('código inválido: mensaje neutro; código válido: sesión creada y navega a /mis-reportes', async () => {
      const sesion = sesionFalsa({ usuario: null });
      const { porTestid, escribir, enviarFormulario, navegar } = await montar({ sesion });
      escribir('input-correo-cuenta', 'persona@example.com');
      await enviarFormulario('form-entrar-cuenta');

      escribir('input-codigo-cuenta', '000000');
      await enviarFormulario('form-codigo-cuenta');
      expect(sesion.verificarCodigo).toHaveBeenCalledWith('persona@example.com', '000000', 'email', null);
      expect(porTestid('error-codigo-cuenta')?.textContent).toContain(MENSAJE_CODIGO_INVALIDO);
      expect(navegar).not.toHaveBeenCalled();

      escribir('input-codigo-cuenta', CODIGO_VALIDO);
      await enviarFormulario('form-codigo-cuenta');
      expect(sesion.verificarCodigo).toHaveBeenLastCalledWith('persona@example.com', CODIGO_VALIDO, 'email', null);
      expect(navegar).toHaveBeenCalledTimes(1);
      expect(navegar).toHaveBeenCalledWith('/mis-reportes');
    });

    it('código válido con la sesión cambiando antes de que Auth resuelva: el formulario se retira, no hay NG0953 y navega una vez a /mis-reportes (E7.2)', async () => {
      const sesion = sesionFalsa({ usuario: null });
      const terminarAuth = demorarVerificacion(sesion, (email) => ({ id: 'u-cuenta', is_anonymous: false, email }));
      const avisos = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { porTestid, escribir, enviarFormulario, refrescar, navegar } = await montar({ sesion });
      escribir('input-correo-cuenta', 'persona@example.com');
      await enviarFormulario('form-entrar-cuenta');

      escribir('input-codigo-cuenta', CODIGO_VALIDO);
      porTestid('form-codigo-cuenta')?.dispatchEvent(new Event('submit', { cancelable: true }));
      await refrescar();
      // La sesión ya es de la cuenta: el estado cambió y el formulario de código dejó de existir.
      expect(sesion.verificarCodigo).toHaveBeenCalledTimes(1);
      expect(porTestid('estado-cuenta')?.getAttribute('data-estado')).toBe('con_correo');
      expect(porTestid('form-codigo-cuenta')).toBeNull();
      expect(navegar).toHaveBeenCalledWith('/mis-reportes');

      terminarAuth();
      await refrescar();
      await refrescar();
      // El rol llega después (con_correo → personal) y no provoca otra navegación.
      sesion.rol.set('validador');
      await refrescar();
      expect(navegar).toHaveBeenCalledTimes(1);
      expect(avisosDeDestruido(avisos)).toEqual([]);
    });

    it('sin Supabase configurado avisa y bloquea el envío', async () => {
      const sesion = sesionFalsa({ usuario: null });
      const { porTestid } = await montar({ sesion, configurado: false });
      expect(porTestid('aviso-sin-configurar')).not.toBeNull();
      expect((porTestid('btn-enviar-acceso-cuenta') as HTMLButtonElement).disabled).toBe(true);
    });

    it('con el CAPTCHA activo envía el token otp al pedir el acceso y verificar al comprobar el código (E8.2)', async () => {
      const puerto: PuertoCaptcha = { activo: true, obtenerToken: vi.fn(async (accion: string) => `token-${accion}`), reiniciar: vi.fn() };
      const sesion = sesionFalsa({ usuario: null });
      const { porTestid, escribir, enviarFormulario } = await montar({ sesion, puerto });
      expect(porTestid('captcha')?.getAttribute('data-activo')).toBe('true');
      escribir('input-correo-cuenta', 'persona@example.com');
      await enviarFormulario('form-entrar-cuenta');
      expect(sesion.entrarConEnlace).toHaveBeenCalledWith('persona@example.com', `${location.origin}/mi-cuenta`, 'token-otp');
      escribir('input-codigo-cuenta', CODIGO_VALIDO);
      await enviarFormulario('form-codigo-cuenta');
      expect(sesion.verificarCodigo).toHaveBeenCalledWith('persona@example.com', CODIGO_VALIDO, 'email', 'token-verificar');
    });
  });

  describe('sesión anónima', () => {
    it('ofrece vincular correo y el enlace para entrar con un correo que ya guarda reportes', async () => {
      const sesion = sesionFalsa({ usuario: { id: UID_ANON, is_anonymous: true }, rol: 'ciudadano' });
      const { porTestid, refrescar } = await montar({ sesion });
      expect(porTestid('estado-cuenta')?.getAttribute('data-estado')).toBe('anonima');
      expect(porTestid('vincular-correo')).not.toBeNull();
      expect(porTestid('form-entrar-cuenta')).toBeNull();
      expect(porTestid('aviso-pendientes-cuenta')).toBeNull();
      porTestid('lnk-entrar-con-correo')?.click();
      await refrescar();
      expect(porTestid('form-entrar-cuenta')).not.toBeNull();
      expect(porTestid('lnk-entrar-con-correo')).toBeNull();
      expect((porTestid('btn-enviar-acceso-cuenta') as HTMLButtonElement).disabled).toBe(false);
    });

    it('con envíos pendientes de este uid avisa y exige la casilla antes de poder entrar con otro correo', async () => {
      const sesion = sesionFalsa({ usuario: { id: UID_ANON, is_anonymous: true }, rol: 'ciudadano' });
      const entradas = [entrada(UID_ANON, 'r-1'), entrada(UID_ANON, 'r-2'), entrada('otro-uid', 'r-3')];
      const { porTestid, refrescar, escribir, enviarFormulario } = await montar({ sesion, entradas });
      expect(porTestid('aviso-pendientes-cuenta')?.textContent).toContain('2 reportes pendientes');
      porTestid('lnk-entrar-con-correo')?.click();
      await refrescar();
      const boton = porTestid('btn-enviar-acceso-cuenta') as HTMLButtonElement;
      expect(boton.disabled).toBe(true);
      escribir('input-correo-cuenta', 'persona@example.com');
      await enviarFormulario('form-entrar-cuenta');
      expect(sesion.entrarConEnlace).not.toHaveBeenCalled();

      const casilla = porTestid('chk-pendientes-cuenta') as HTMLInputElement;
      casilla.checked = true;
      casilla.dispatchEvent(new Event('change'));
      await refrescar();
      expect(boton.disabled).toBe(false);
      await enviarFormulario('form-entrar-cuenta');
      expect(sesion.entrarConEnlace).toHaveBeenCalledTimes(1);
    });
  });

  it('con un correo pendiente de confirmar muestra el correo enmascarado y el código en modo email_change; al confirmar pasa a con_correo', async () => {
    const sesion = sesionFalsa({ usuario: { id: UID_ANON, is_anonymous: true, new_email: 'persona@example.com' }, rol: 'ciudadano' });
    const { porTestid, escribir, enviarFormulario } = await montar({ sesion });
    expect(porTestid('estado-cuenta')?.getAttribute('data-estado')).toBe('pendiente_confirmacion');
    expect(porTestid('correo-pendiente-cuenta')?.textContent).toContain('p***a@example.com');
    expect(porTestid('correo-pendiente-cuenta')?.textContent).not.toContain('persona@example.com');
    expect(porTestid('form-codigo-cuenta')?.getAttribute('data-tipo')).toBe('email_change');
    expect(porTestid('vincular-correo')).toBeNull();
    escribir('input-codigo-cuenta', CODIGO_VALIDO);
    await enviarFormulario('form-codigo-cuenta');
    expect(sesion.verificarCodigo).toHaveBeenCalledWith('persona@example.com', CODIGO_VALIDO, 'email_change', null);
    expect(porTestid('estado-cuenta')?.getAttribute('data-estado')).toBe('con_correo');
    expect(porTestid('aviso-correo-confirmado')).not.toBeNull();
    expect(sesion.uid()).toBe(UID_ANON);
  });

  it('confirmación pendiente con la sesión cambiando antes de que Auth resuelva: muestra «Correo confirmado» sin NG0953 ni navegar (E7.2)', async () => {
    const sesion = sesionFalsa({ usuario: { id: UID_ANON, is_anonymous: true, new_email: 'persona@example.com' }, rol: 'ciudadano' });
    const terminarAuth = demorarVerificacion(sesion, (email) => ({ id: UID_ANON, is_anonymous: false, email }));
    const avisos = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { porTestid, escribir, refrescar, navegar } = await montar({ sesion });
    escribir('input-codigo-cuenta', CODIGO_VALIDO);
    porTestid('form-codigo-cuenta')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await refrescar();
    expect(porTestid('form-codigo-cuenta')).toBeNull();
    expect(porTestid('estado-cuenta')?.getAttribute('data-estado')).toBe('con_correo');
    expect(porTestid('aviso-correo-confirmado')).not.toBeNull();

    terminarAuth();
    await refrescar();
    await refrescar();
    expect(navegar).not.toHaveBeenCalled();
    expect(avisosDeDestruido(avisos)).toEqual([]);
  });

  it('si la sesión anónima confirma su correo desde «vincular» (mismo uid), muestra «Correo confirmado» sin navegar', async () => {
    const sesion = sesionFalsa({ usuario: { id: UID_ANON, is_anonymous: true }, rol: 'ciudadano' });
    const { porTestid, refrescar, navegar } = await montar({ sesion });
    expect(porTestid('aviso-correo-confirmado')).toBeNull();
    sesion.usuario.set({ id: UID_ANON, is_anonymous: false, email: 'persona@example.com' });
    await refrescar();
    expect(porTestid('estado-cuenta')?.getAttribute('data-estado')).toBe('con_correo');
    expect(porTestid('aviso-correo-confirmado')).not.toBeNull();
    expect(porTestid('vincular-correo')).toBeNull();
    expect(navegar).not.toHaveBeenCalled();
  });

  it('con correo confirmado lo enmascara y cierra sesión por SalidaSesionService; «ocupada» se avisa', async () => {
    const sesion = sesionFalsa({ usuario: { id: 'u-1', is_anonymous: false, email: 'persona@example.com' }, rol: 'ciudadano' });
    const { porTestid, refrescar, salida, navegar } = await montar({ sesion, salida: 'ocupada' });
    expect(porTestid('estado-cuenta')?.getAttribute('data-estado')).toBe('con_correo');
    expect(porTestid('correo-cuenta')?.textContent).toBe('p***a@example.com');
    expect(porTestid('btn-ir-backoffice')).toBeNull();
    // Abrir ya con cuenta no es una transición: ni aviso de confirmación ni navegación.
    expect(porTestid('aviso-correo-confirmado')).toBeNull();
    expect(navegar).not.toHaveBeenCalled();
    porTestid('btn-cerrar-sesion-cuenta')?.click();
    await refrescar();
    await refrescar();
    expect(salida.cerrarSesion).toHaveBeenCalledTimes(1);
    expect(porTestid('aviso-salida-cuenta')?.textContent).toContain(MENSAJE_SALIDA_OCUPADA);
  });

  it('el personal ve «Ir al backoffice» y lleva a /backoffice (S10)', async () => {
    const sesion = sesionFalsa({ usuario: { id: 'u-val', is_anonymous: false, email: 'validador@example.com' }, rol: 'validador' });
    const { porTestid, navegar, refrescar } = await montar({ sesion });
    expect(porTestid('estado-cuenta')?.getAttribute('data-estado')).toBe('personal');
    porTestid('btn-ir-backoffice')?.click();
    await refrescar();
    expect(navegar).toHaveBeenCalledWith('/backoffice');
    expect(porTestid('btn-cerrar-sesion-cuenta')).not.toBeNull();
    expect(porTestid('form-entrar-cuenta')).toBeNull();
  });

  it('mientras la sesión carga muestra un esqueleto', async () => {
    const sesion = sesionFalsa({ usuario: null, cargando: true });
    const { porTestid, raiz } = await montar({ sesion });
    expect(porTestid('estado-cuenta')).toBeNull();
    expect(raiz.querySelector('qx-esqueleto')).not.toBeNull();
  });

  it('al volver de un enlace vencido explica el error sin revelar la cuenta y limpia el fragmento', async () => {
    window.location.hash = '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired';
    const sesion = sesionFalsa({ usuario: null });
    const { porTestid } = await montar({ sesion });
    expect(porTestid('aviso-enlace-cuenta')?.textContent).toContain(MENSAJE_ENLACE_INVALIDO);
    expect(porTestid('aviso-enlace-cuenta')?.textContent).not.toMatch(/existe|registrad/i);
    expect(window.location.hash).toBe('');
    expect(porTestid('form-entrar-cuenta')).not.toBeNull();
  });

  it('al volver del enlace con la sesión ya creada sigue a /mis-reportes reemplazando la URL', async () => {
    window.location.hash = '#access_token=abc&expires_in=3600&refresh_token=def&token_type=bearer&type=magiclink';
    const sesion = sesionFalsa({ usuario: { id: 'u-1', is_anonymous: false, email: 'persona@example.com' }, rol: 'ciudadano' });
    const { navegar } = await montar({ sesion });
    expect(navegar).toHaveBeenCalledWith('/mis-reportes', { replaceUrl: true });
    expect(window.location.hash).toBe('');
  });

  it('no muestra score, señales ni payload de custodia en ningún estado', async () => {
    for (const usuario of [null, { id: 'a', is_anonymous: true }, { id: 'b', is_anonymous: false, email: 'x@example.com' }]) {
      TestBed.resetTestingModule();
      const { raiz } = await montar({ sesion: sesionFalsa({ usuario }) });
      expect(raiz.textContent).not.toMatch(/score|señal|payload|umbral|peso/i);
    }
  });
});
