import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { qxCrearCuenta, qxIniciarSesion } from '../../compartido/ui/iconos-credenciales';
import { TEXTO_INVITACION_CUENTA } from './cuenta.logica';
import { InvitacionCuentaComponent } from './invitacion-cuenta.component';

/** Hijos del `<svg>` que pinta un `ng-icon`, para compararlos con los del trazado local registrado. */
function trazadoPintado(icono: Element | null | undefined): string {
  return icono?.querySelector('svg')?.innerHTML ?? '';
}

function trazadoDe(svg: string): string {
  const plantilla = document.createElement('template');
  plantilla.innerHTML = svg;
  return plantilla.content.firstElementChild?.innerHTML ?? '';
}

/** AC-10 E10.2 / E10.4 — invitación a crear la cuenta: solo con la sesión anónima, enlaces con `volver`, sin Auth. */

function sesionFalsa(usuario: { id: string; is_anonymous: boolean } | null) {
  const actual = signal(usuario);
  return {
    actual,
    uid: computed(() => actual()?.id ?? null),
    tieneSesion: computed(() => actual() !== null),
    esAnonimo: computed(() => actual()?.is_anonymous ?? true),
  };
}

async function montar(op: { usuario?: { id: string; is_anonymous: boolean } | null; reportes?: number | null; volver?: string | null; nivel?: 2 | 3 } = {}) {
  const sesion = sesionFalsa(op.usuario === undefined ? { id: 'anon-1', is_anonymous: true } : op.usuario);
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: SesionService, useValue: sesion }] });
  const fixture = TestBed.createComponent(InvitacionCuentaComponent);
  if (op.reportes !== undefined) fixture.componentRef.setInput('reportes', op.reportes);
  if (op.volver !== undefined) fixture.componentRef.setInput('volver', op.volver);
  if (op.nivel !== undefined) fixture.componentRef.setInput('nivelTitulo', op.nivel);
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  return { fixture, raiz, sesion, porTestid: (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`) };
}

describe('qx-invitacion-cuenta', () => {
  it('con la sesión anónima invita con la cifra y enlaza a /crear-cuenta y /ingresar con volver', async () => {
    const { porTestid, raiz } = await montar({ reportes: 7, volver: '/mis-reportes' });
    const tarjeta = porTestid('invitacion-cuenta');
    expect(tarjeta).not.toBeNull();
    const titulo = raiz.querySelector('h2');
    expect(titulo?.textContent?.trim()).toBe('Crea tu cuenta para conservar tus 7 reportes');
    expect(tarjeta?.getAttribute('aria-labelledby')).toBe(titulo?.id);
    expect(tarjeta?.textContent).toContain(TEXTO_INVITACION_CUENTA);
    expect(porTestid('lnk-crear-cuenta-invitacion')?.getAttribute('href')).toBe('/crear-cuenta?volver=%2Fmis-reportes');
    expect(porTestid('lnk-ingresar-invitacion')?.getAttribute('href')).toBe('/ingresar?volver=%2Fmis-reportes');
    expect(porTestid('lnk-ingresar-invitacion')?.textContent).toContain('Ya tengo cuenta');
    expect(porTestid('lnk-crear-cuenta-invitacion')?.textContent).toContain('Crear cuenta');
  });

  it('sin volver ni cifra: enlaces limpios y título sin número', async () => {
    const { porTestid, raiz } = await montar();
    expect(raiz.querySelector('h2')?.textContent?.trim()).toBe('Crea tu cuenta para conservar tus reportes');
    expect(porTestid('lnk-crear-cuenta-invitacion')?.getAttribute('href')).toBe('/crear-cuenta');
    expect(porTestid('lnk-ingresar-invitacion')?.getAttribute('href')).toBe('/ingresar');
  });

  it('nivelTitulo 3 usa un h3 (dentro de un panel con su propio h2)', async () => {
    const { raiz } = await montar({ nivel: 3, reportes: 1 });
    expect(raiz.querySelector('h2')).toBeNull();
    expect(raiz.querySelector('h3')?.textContent?.trim()).toBe('Crea tu cuenta para conservar tu reporte');
  });

  it('sin sesión o con una cuenta no pinta nada; si la sesión anónima pasa a cuenta, desaparece', async () => {
    const sinSesion = await montar({ usuario: null });
    expect(sinSesion.porTestid('invitacion-cuenta')).toBeNull();
    TestBed.resetTestingModule();
    const conCuenta = await montar({ usuario: { id: 'u-1', is_anonymous: false } });
    expect(conCuenta.porTestid('invitacion-cuenta')).toBeNull();
    TestBed.resetTestingModule();
    const anonima = await montar();
    expect(anonima.porTestid('invitacion-cuenta')).not.toBeNull();
    anonima.sesion.actual.set({ id: 'anon-1', is_anonymous: false });
    await anonima.fixture.whenStable();
    expect(anonima.porTestid('invitacion-cuenta')).toBeNull();
  });

  it('A-11: los enlaces pintan los trazados locales (web.md §2), sin avisos de ícono ausente', async () => {
    const avisos = vi.spyOn(console, 'warn');
    const { porTestid } = await montar();
    const crear = porTestid('lnk-crear-cuenta-invitacion')?.querySelector('ng-icon');
    const ingresar = porTestid('lnk-ingresar-invitacion')?.querySelector('ng-icon');
    expect(trazadoPintado(crear)).toBe(trazadoDe(qxCrearCuenta));
    expect(trazadoPintado(ingresar)).toBe(trazadoDe(qxIniciarSesion));
    expect(crear?.getAttribute('aria-hidden')).toBe('true');
    expect(ingresar?.getAttribute('aria-hidden')).toBe('true');
    expect(avisos.mock.calls.flat().join(' ')).not.toMatch(/No icon named/);
    avisos.mockRestore();
  });

  it('dos invitaciones en la misma pantalla tienen títulos con id distinto', async () => {
    const primera = await montar();
    const segunda = TestBed.createComponent(InvitacionCuentaComponent);
    await segunda.whenStable();
    const id1 = primera.raiz.querySelector('h2')?.id;
    const id2 = (segunda.nativeElement as HTMLElement).querySelector('h2')?.id;
    expect(id1).toBeTruthy();
    expect(id1).not.toBe(id2);
  });
});
