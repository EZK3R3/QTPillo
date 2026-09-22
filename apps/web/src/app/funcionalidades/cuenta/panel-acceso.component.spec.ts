import { computed, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { PUERTO_CAPTCHA, type PuertoCaptcha } from '../../compartido/captcha/puerto-captcha';
import { SesionService, type RolUsuario } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { ReportesService } from '../seguimiento/reportes.service';
import { MENSAJE_ACCESO_PORTADA } from './cuenta.logica';
import { PanelAccesoComponent } from './panel-acceso.component';

/**
 * S1–S4 (DA-46) — el panel de la portada deriva su estado de la sesión existente, no llama a Auth hasta enviar,
 * responde con el mensaje neutro único, lee el resumen solo con sesión y muestra «Ir al backoffice» al personal.
 */

interface UsuarioFalso {
  id: string;
  is_anonymous: boolean;
  email?: string;
  new_email?: string;
}

function sesionFalsa(usuarioInicial: UsuarioFalso | null, rolInicial: RolUsuario | null = null, cargando = false) {
  const usuario = signal<UsuarioFalso | null>(usuarioInicial);
  const rol = signal<RolUsuario | null>(rolInicial);
  return {
    usuario,
    rol,
    cargando: signal(cargando),
    uid: computed(() => usuario()?.id ?? null),
    tieneSesion: computed(() => usuario() !== null),
    esAnonimo: computed(() => usuario()?.is_anonymous ?? true),
    esBackoffice: computed(() => rol() === 'validador' || rol() === 'administrador'),
    listo: vi.fn(async () => undefined),
    asegurarSesion: vi.fn(async () => 'no-debe-llamarse'),
    entrarOCrearConCorreo: vi.fn(async (): Promise<void> => undefined),
    vincularCorreo: vi.fn(async () => undefined),
    verificarCodigo: vi.fn(async () => undefined),
  };
}

function montar(op: { sesion: ReturnType<typeof sesionFalsa>; contar?: number | null; estados?: { estado: string }[] | null; puerto?: PuertoCaptcha; configurado?: boolean }) {
  const reportes = {
    contar: vi.fn(async () => (op.contar === undefined ? 0 : op.contar)),
    estados: vi.fn(async () => (op.estados === undefined ? [] : op.estados)),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: SesionService, useValue: op.sesion },
      { provide: SupabaseService, useValue: { configurado: op.configurado ?? true } },
      { provide: ReportesService, useValue: reportes },
      ...(op.puerto ? [{ provide: PUERTO_CAPTCHA, useValue: op.puerto }] : []),
    ],
  });
  const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  const fixture = TestBed.createComponent(PanelAccesoComponent);
  fixture.detectChanges();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  return { fixture, raiz, porTestid, reportes, navegar };
}

async function esperar(fixture: ComponentFixture<PanelAccesoComponent>, condicion: () => boolean): Promise<void> {
  await vi.waitFor(async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    expect(condicion()).toBe(true);
  });
}

function escribir(campo: HTMLElement | null, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  campo?.dispatchEvent(new Event('input'));
}

function enviar(raiz: HTMLElement): void {
  raiz.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
}

describe('qx-panel-acceso', () => {
  it('sin sesión: formulario de correo y ninguna llamada a Auth ni a la base hasta enviar (S1)', async () => {
    const sesion = sesionFalsa(null);
    const { fixture, raiz, porTestid, reportes } = montar({ sesion });
    await fixture.whenStable();
    expect(raiz.getAttribute('data-estado')).toBe('sin_sesion');
    expect(porTestid('input-correo-portada')).not.toBeNull();
    expect(porTestid('btn-enviar-acceso')?.textContent).toContain('Enviarme el enlace o código');
    expect(sesion.entrarOCrearConCorreo).not.toHaveBeenCalled();
    expect(sesion.asegurarSesion).not.toHaveBeenCalled();
    expect(reportes.contar).not.toHaveBeenCalled();
    expect(reportes.estados).not.toHaveBeenCalled();
  });

  it('correo inválido se avisa sin llamar a Auth; válido pide acceso con creación y muestra el mensaje neutro y el código (S2)', async () => {
    const sesion = sesionFalsa(null);
    const { fixture, raiz, porTestid } = montar({ sesion });
    escribir(porTestid('input-correo-portada'), 'no-es-correo');
    enviar(raiz);
    await esperar(fixture, () => (porTestid('error-acceso-portada')?.textContent ?? '').includes('ACC-DATOS'));
    expect(sesion.entrarOCrearConCorreo).not.toHaveBeenCalled();

    escribir(porTestid('input-correo-portada'), ' persona@example.com ');
    enviar(raiz);
    await esperar(fixture, () => porTestid('aviso-acceso-enviado') !== null);
    expect(sesion.entrarOCrearConCorreo).toHaveBeenCalledWith('persona@example.com', `${location.origin}/mi-cuenta`, null);
    expect(porTestid('aviso-acceso-enviado')?.textContent).toContain(MENSAJE_ACCESO_PORTADA);
    expect(porTestid('form-codigo-cuenta')?.getAttribute('data-tipo')).toBe('email');

    porTestid('btn-otro-correo')?.click();
    await esperar(fixture, () => porTestid('input-correo-portada') !== null);
  });

  it('cuenta existente, nueva o límite de envío → el mismo texto; un error de red sí se dice', async () => {
    const sesion = sesionFalsa(null);
    sesion.entrarOCrearConCorreo.mockRejectedValueOnce({ message: 'Email rate limit exceeded', status: 429, code: 'over_email_send_rate_limit' });
    const { fixture, raiz, porTestid } = montar({ sesion });
    escribir(porTestid('input-correo-portada'), 'persona@example.com');
    enviar(raiz);
    await esperar(fixture, () => porTestid('aviso-acceso-enviado') !== null);
    expect(porTestid('aviso-acceso-enviado')?.textContent).toContain(MENSAJE_ACCESO_PORTADA);

    TestBed.resetTestingModule();
    const otra = sesionFalsa(null);
    otra.entrarOCrearConCorreo.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const m = montar({ sesion: otra });
    escribir(m.porTestid('input-correo-portada'), 'persona@example.com');
    enviar(m.raiz);
    await esperar(m.fixture, () => (m.porTestid('error-acceso-portada')?.textContent ?? '').trim().length > 0);
    expect(m.porTestid('aviso-acceso-enviado')).toBeNull();
  });

  it('con el CAPTCHA activo pide el token otp y lo pasa a Auth (DA-19)', async () => {
    const puerto: PuertoCaptcha = { activo: true, obtenerToken: vi.fn(async () => 'tok-otp'), reiniciar: vi.fn() };
    const sesion = sesionFalsa(null);
    const { fixture, raiz, porTestid } = montar({ sesion, puerto });
    escribir(porTestid('input-correo-portada'), 'persona@example.com');
    enviar(raiz);
    await esperar(fixture, () => sesion.entrarOCrearConCorreo.mock.calls.length === 1);
    expect(puerto.obtenerToken).toHaveBeenCalledWith('otp', expect.anything());
    expect(sesion.entrarOCrearConCorreo).toHaveBeenCalledWith('persona@example.com', `${location.origin}/mi-cuenta`, 'tok-otp');
  });

  it('al entrar con el código la sesión pasa a una cuenta y el panel sigue a /mis-reportes (S2)', async () => {
    const sesion = sesionFalsa(null);
    const { fixture, raiz, porTestid, navegar } = montar({ sesion });
    escribir(porTestid('input-correo-portada'), 'persona@example.com');
    enviar(raiz);
    await esperar(fixture, () => porTestid('aviso-acceso-enviado') !== null);
    sesion.usuario.set({ id: 'u-nueva', is_anonymous: false, email: 'persona@example.com' });
    await esperar(fixture, () => navegar.mock.calls.length === 1);
    expect(navegar).toHaveBeenCalledWith('/mis-reportes');
  });

  it('sin Supabase configurado el envío queda deshabilitado', async () => {
    const sesion = sesionFalsa(null);
    const { fixture, raiz, porTestid } = montar({ sesion, configurado: false });
    expect((porTestid('btn-enviar-acceso') as HTMLButtonElement).disabled).toBe(true);
    enviar(raiz);
    await fixture.whenStable();
    expect(sesion.entrarOCrearConCorreo).not.toHaveBeenCalled();
  });

  it('anónima: cuenta sus reportes (head) y ofrece vincular el correo conservando el uid (S3)', async () => {
    const sesion = sesionFalsa({ id: 'anon-1', is_anonymous: true });
    const { fixture, raiz, porTestid, reportes } = montar({ sesion, contar: 2 });
    await esperar(fixture, () => porTestid('resumen-portada')?.getAttribute('data-total') === '2');
    expect(raiz.getAttribute('data-estado')).toBe('anonima');
    expect(porTestid('resumen-portada')?.textContent).toContain('Tienes 2 reportes');
    expect(porTestid('vincular-correo')?.textContent).toContain('Guarda tus reportes con tu correo');
    expect(reportes.contar).toHaveBeenCalledTimes(1);
    expect(reportes.estados).not.toHaveBeenCalled();
    expect(sesion.asegurarSesion).not.toHaveBeenCalled();
    expect(porTestid('input-correo-portada')).toBeNull();
  });

  it('anónima con un solo reporte, sin reportes o sin lectura', async () => {
    for (const [contar, texto] of [
      [1, 'Tienes 1 reporte'],
      [0, 'Aún no has enviado reportes'],
      [null, 'Tus reportes quedan ligados a este teléfono'],
    ] as const) {
      TestBed.resetTestingModule();
      const { fixture, porTestid } = montar({ sesion: sesionFalsa({ id: 'anon-1', is_anonymous: true }), contar });
      await esperar(fixture, () => (porTestid('resumen-portada')?.textContent ?? '').includes(texto));
    }
  });

  it('pendiente de confirmar: código email_change del correo vinculado', async () => {
    const sesion = sesionFalsa({ id: 'anon-1', is_anonymous: true, new_email: 'persona@example.com' });
    const { fixture, raiz, porTestid } = montar({ sesion, contar: 1 });
    await fixture.whenStable();
    expect(raiz.getAttribute('data-estado')).toBe('pendiente_confirmacion');
    expect(porTestid('form-codigo-cuenta')?.getAttribute('data-tipo')).toBe('email_change');
    expect(raiz.textContent).toContain('p***a@example.com');
  });

  it('con correo: saludo enmascarado, resumen con «en revisión» y sin botón de backoffice (S4)', async () => {
    const sesion = sesionFalsa({ id: 'u-1', is_anonymous: false, email: 'persona@example.com' }, 'ciudadano');
    const estados = [{ estado: 'en_revision' }, { estado: 'devuelto' }, { estado: 'aprobado' }];
    const { fixture, raiz, porTestid, reportes } = montar({ sesion, estados });
    await esperar(fixture, () => porTestid('resumen-portada')?.getAttribute('data-total') === '3');
    expect(raiz.getAttribute('data-estado')).toBe('con_correo');
    expect(porTestid('saludo-portada')?.textContent).toContain('Hola, p***a@example.com');
    expect(porTestid('resumen-portada')?.textContent).toContain('3 reportes · 2 en revisión');
    expect(porTestid('lnk-historial-portada')?.getAttribute('href')).toBe('/mis-reportes');
    expect(porTestid('lnk-cuenta-portada')?.getAttribute('href')).toBe('/mi-cuenta');
    expect(porTestid('btn-ir-backoffice')).toBeNull();
    expect(reportes.contar).not.toHaveBeenCalled();
    expect(raiz.textContent).not.toMatch(/score|señal|confianza|validador/i);
  });

  it('con correo: un reporte sin revisión, ninguno o sin lectura', async () => {
    for (const [estados, texto] of [
      [[{ estado: 'aprobado' }], '1 reporte · ninguno en revisión'],
      [[], 'Aún no tienes reportes'],
      [null, 'Tus reportes están guardados con tu correo'],
    ] as const) {
      TestBed.resetTestingModule();
      const sesion = sesionFalsa({ id: 'u-1', is_anonymous: false, email: 'persona@example.com' }, 'ciudadano');
      const { fixture, porTestid } = montar({ sesion, estados: estados as { estado: string }[] | null });
      await esperar(fixture, () => (porTestid('resumen-portada')?.textContent ?? '').includes(texto));
    }
  });

  it('personal (validador): además «Ir al backoffice» (S4, S10)', async () => {
    const sesion = sesionFalsa({ id: 'u-val', is_anonymous: false, email: 'validador@example.com' }, 'validador');
    const { fixture, raiz, porTestid } = montar({ sesion, estados: [] });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(raiz.getAttribute('data-estado')).toBe('personal');
    expect(porTestid('btn-ir-backoffice')?.textContent).toContain('Ir al backoffice');
  });

  it('confirmar el correo vinculado (misma persona) muestra «Correo confirmado»', async () => {
    const sesion = sesionFalsa({ id: 'anon-1', is_anonymous: true }, 'ciudadano');
    const { fixture, porTestid, navegar } = montar({ sesion, contar: 1 });
    await fixture.whenStable();
    sesion.usuario.set({ id: 'anon-1', is_anonymous: false, email: 'persona@example.com' });
    await esperar(fixture, () => porTestid('aviso-correo-confirmado') !== null);
    expect(navegar).not.toHaveBeenCalled();
  });

  it('una lectura que falla deja el panel sin resumen', async () => {
    const sesion = sesionFalsa({ id: 'u-1', is_anonymous: false, email: 'persona@example.com' }, 'ciudadano');
    const { fixture, porTestid, reportes } = montar({ sesion });
    reportes.estados.mockRejectedValueOnce(new Error('red'));
    sesion.rol.set('administrador');
    sesion.rol.set('ciudadano');
    await esperar(fixture, () => (porTestid('resumen-portada')?.textContent ?? '').length > 0);
  });

  it('mientras la sesión carga muestra un esqueleto', () => {
    const { raiz, porTestid } = montar({ sesion: sesionFalsa(null, null, true) });
    expect(raiz.getAttribute('data-estado')).toBe('cargando');
    expect(porTestid('esqueleto')).not.toBeNull();
  });
});
