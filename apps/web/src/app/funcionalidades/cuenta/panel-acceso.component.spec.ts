import { computed, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { SesionService, type RolUsuario } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { qxCorreo, qxCrearCuenta, qxIniciarSesion, qxPersona, qxTelefono } from '../../compartido/ui/iconos-credenciales';
import { ReportesService } from '../seguimiento/reportes.service';
import { MENSAJE_CORREO_CONFIRMADO } from './cuenta.logica';
import { PanelAccesoComponent } from './panel-acceso.component';

/** Hijos del `<svg>` que pinta un `ng-icon`, para compararlos con los del trazado local registrado. */
function trazadoPintado(icono: Element | null | undefined): string {
  return icono?.querySelector('svg')?.innerHTML ?? '';
}

function trazadoDe(svg: string): string {
  const plantilla = document.createElement('template');
  plantilla.innerHTML = svg;
  return plantilla.content.firstElementChild?.innerHTML ?? '';
}

/**
 * S1–S4 (DA-47, DA-76) / AC-10 — el panel de la portada deriva su estado de la sesión existente, no crea sesión ni llama
 * a Auth (no tiene formularios), enlaza a las pantallas de acceso, invita a crear la cuenta a la sesión anónima con su
 * cifra, lee el resumen solo con sesión y muestra «Ir al backoffice» al personal.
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
  };
}

function montar(op: { sesion: ReturnType<typeof sesionFalsa>; contar?: number | null; estados?: { estado: string }[] | null; configurado?: boolean }) {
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
    ],
  });
  const fixture = TestBed.createComponent(PanelAccesoComponent);
  fixture.detectChanges();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  return { fixture, raiz, porTestid, reportes };
}

async function esperar(fixture: ComponentFixture<PanelAccesoComponent>, condicion: () => boolean): Promise<void> {
  await vi.waitFor(async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    expect(condicion()).toBe(true);
  });
}

describe('qx-panel-acceso', () => {
  it('AC-10 E10.1: sin sesión enlaza a «Iniciar sesión» y «Crear cuenta», sin formularios ni llamadas a Auth o a la base', async () => {
    const sesion = sesionFalsa(null);
    const { fixture, raiz, porTestid, reportes } = montar({ sesion });
    await fixture.whenStable();
    expect(raiz.getAttribute('data-estado')).toBe('sin_sesion');
    expect(porTestid('lnk-ingresar-portada')?.getAttribute('href')).toBe('/ingresar');
    expect(porTestid('lnk-ingresar-portada')?.textContent).toContain('Iniciar sesión');
    expect(porTestid('lnk-crear-cuenta-portada')?.getAttribute('href')).toBe('/crear-cuenta');
    expect(porTestid('lnk-crear-cuenta-portada')?.textContent).toContain('Crear cuenta');
    expect(raiz.textContent).toContain('Puedes reportar sin cuenta; tus reportes quedan en este teléfono.');
    expect(raiz.querySelector('form, input, button')).toBeNull();
    expect(porTestid('input-correo-portada')).toBeNull();
    expect(sesion.asegurarSesion).not.toHaveBeenCalled();
    expect(reportes.contar).not.toHaveBeenCalled();
    expect(reportes.estados).not.toHaveBeenCalled();
  });

  it('AC-10 E10.2: anónima cuenta sus reportes (head) e invita «Crea tu cuenta para conservar tus N reportes» con «Ya tengo cuenta»', async () => {
    const sesion = sesionFalsa({ id: 'anon-1', is_anonymous: true });
    const { fixture, raiz, porTestid, reportes } = montar({ sesion, contar: 7 });
    await esperar(fixture, () => porTestid('resumen-portada')?.getAttribute('data-total') === '7');
    expect(raiz.getAttribute('data-estado')).toBe('anonima');
    expect(porTestid('resumen-portada')?.textContent).toContain('Tienes 7 reportes');
    expect(porTestid('invitacion-cuenta')?.textContent).toContain('Crea tu cuenta para conservar tus 7 reportes');
    expect(porTestid('invitacion-cuenta')?.querySelector('h3')).not.toBeNull();
    expect(porTestid('lnk-crear-cuenta-invitacion')?.getAttribute('href')).toBe('/crear-cuenta?volver=%2Fmis-reportes');
    expect(porTestid('lnk-ingresar-invitacion')?.textContent).toContain('Ya tengo cuenta');
    expect(porTestid('lnk-historial-portada')?.getAttribute('href')).toBe('/mis-reportes');
    expect(reportes.contar).toHaveBeenCalledTimes(1);
    expect(reportes.estados).not.toHaveBeenCalled();
    expect(sesion.asegurarSesion).not.toHaveBeenCalled();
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

  it('correo por confirmar: enlace para terminar de crear la cuenta, sin formulario de código', async () => {
    const sesion = sesionFalsa({ id: 'anon-1', is_anonymous: true, new_email: 'persona@example.com' });
    const { fixture, raiz, porTestid } = montar({ sesion, contar: 1 });
    await fixture.whenStable();
    expect(raiz.getAttribute('data-estado')).toBe('pendiente_confirmacion');
    expect(raiz.textContent).toContain('p***a@example.com');
    expect(porTestid('lnk-continuar-cuenta-portada')?.getAttribute('href')).toBe('/crear-cuenta');
    expect(porTestid('form-codigo-cuenta')).toBeNull();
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
    expect(porTestid('invitacion-cuenta')).toBeNull();
    expect(reportes.contar).not.toHaveBeenCalled();
    expect(raiz.textContent).not.toMatch(/score|señal|confianza|validador/i);
  });

  it('con correo: un reporte sin revisión, ninguno o sin lectura', async () => {
    for (const [estados, texto] of [
      [[{ estado: 'aprobado' }], '1 reporte · ninguno en revisión'],
      [[], 'Aún no tienes reportes'],
      [null, 'Tus reportes están guardados con tu cuenta'],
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

  it('la conversión confirmada en otra pestaña (misma persona) muestra «Correo confirmado»', async () => {
    const sesion = sesionFalsa({ id: 'anon-1', is_anonymous: true }, 'ciudadano');
    const { fixture, porTestid } = montar({ sesion, contar: 1 });
    await fixture.whenStable();
    sesion.usuario.set({ id: 'anon-1', is_anonymous: false, email: 'persona@example.com' });
    await esperar(fixture, () => porTestid('aviso-correo-confirmado') !== null);
    expect(porTestid('aviso-correo-confirmado')?.textContent).toContain(MENSAJE_CORREO_CONFIRMADO);
  });

  it('una lectura que falla deja el panel sin resumen; sin Supabase configurado no lee', async () => {
    const sesion = sesionFalsa({ id: 'u-1', is_anonymous: false, email: 'persona@example.com' }, 'ciudadano');
    const { fixture, porTestid, reportes } = montar({ sesion });
    reportes.estados.mockRejectedValueOnce(new Error('red'));
    sesion.rol.set('administrador');
    sesion.rol.set('ciudadano');
    await esperar(fixture, () => (porTestid('resumen-portada')?.textContent ?? '').length > 0);
    TestBed.resetTestingModule();
    const sinConfigurar = montar({ sesion: sesionFalsa({ id: 'anon-1', is_anonymous: true }), configurado: false });
    await sinConfigurar.fixture.whenStable();
    expect(sinConfigurar.reportes.contar).not.toHaveBeenCalled();
  });

  it('mientras la sesión carga muestra un esqueleto', () => {
    const { raiz, porTestid } = montar({ sesion: sesionFalsa(null, null, true) });
    expect(raiz.getAttribute('data-estado')).toBe('cargando');
    expect(porTestid('esqueleto')).not.toBeNull();
  });

  it('A-11: pinta los trazados locales (web.md §2) y solo toma de @ng-icons/lucide los íconos que ya pinta el shell', async () => {
    const avisos = vi.spyOn(console, 'warn');
    const icono = (raiz: HTMLElement, nombre: string) => raiz.querySelector(`ng-icon[name="${nombre}"]`);

    const sinSesion = montar({ sesion: sesionFalsa(null) });
    await sinSesion.fixture.whenStable();
    expect(trazadoPintado(icono(sinSesion.raiz, 'qxPersona'))).toBe(trazadoDe(qxPersona));
    expect(trazadoPintado(sinSesion.porTestid('lnk-ingresar-portada')?.querySelector('ng-icon'))).toBe(trazadoDe(qxIniciarSesion));
    expect(trazadoPintado(sinSesion.porTestid('lnk-crear-cuenta-portada')?.querySelector('ng-icon'))).toBe(trazadoDe(qxCrearCuenta));
    expect(trazadoPintado(icono(sinSesion.raiz, 'lucideShieldCheck'))).not.toBe('');

    TestBed.resetTestingModule();
    const anonima = montar({ sesion: sesionFalsa({ id: 'anon-1', is_anonymous: true }), contar: 2 });
    await esperar(anonima.fixture, () => anonima.porTestid('resumen-portada')?.getAttribute('data-total') === '2');
    expect(trazadoPintado(icono(anonima.raiz, 'qxTelefono'))).toBe(trazadoDe(qxTelefono));
    expect(trazadoPintado(anonima.porTestid('lnk-historial-portada')?.querySelector('ng-icon'))).not.toBe('');

    TestBed.resetTestingModule();
    const pendiente = montar({ sesion: sesionFalsa({ id: 'anon-1', is_anonymous: true, new_email: 'persona@example.com' }), contar: 1 });
    await pendiente.fixture.whenStable();
    expect(trazadoPintado(icono(pendiente.raiz, 'qxCorreo'))).toBe(trazadoDe(qxCorreo));

    // Un nombre sin registrar solo avisa por consola («No icon named …») y deja el ícono vacío.
    expect(avisos.mock.calls.flat().join(' ')).not.toMatch(/No icon named/);
    avisos.mockRestore();
  });

  it('los trazados locales de la cuenta son SVG de Lucide sin xmlns ni tamaño fijo y con el trazo configurable', () => {
    for (const svg of [qxPersona, qxIniciarSesion, qxCrearCuenta, qxTelefono, qxCorreo]) {
      const apertura = svg.slice(0, svg.indexOf('>') + 1);
      expect(apertura).toBe(
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)">',
      );
      expect(svg).not.toMatch(/xmlns|http:/);
    }
  });
});
