import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { NavegacionBackofficeService } from '../../compartido/clientes/navegacion-backoffice.service';
import { URL_PORTAL } from '../../compartido/superficie/superficie-activa';
import type { DestinoTrasAcceso } from './credenciales.logica';
import { DestinoCredencialesComponent, textoDestino } from './destino-credenciales.component';

/** AC-03 — cierre de las páginas de credenciales: enlace al destino, puente opcional o «sin acceso» explicado. */

function montar(destino: DestinoTrasAcceso, opciones: { portal?: string } = {}) {
  const navegacion = {
    externo: signal(false).asReadonly(),
    puedeIr: signal(true).asReadonly(),
    irAlBackoffice: vi.fn(async () => undefined),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: URL_PORTAL, useValue: opciones.portal ?? '' },
      { provide: NavegacionBackofficeService, useValue: navegacion },
    ],
  });
  const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  const fixture = TestBed.createComponent(DestinoCredencialesComponent);
  fixture.componentRef.setInput('destino', destino);
  fixture.detectChanges();
  const $ = (testid: string) => (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  return { fixture, $, navegar, navegacion };
}

describe('textoDestino', () => {
  it('nombra los destinos por defecto y deja «Continuar» para el resto', () => {
    expect(textoDestino('/mis-reportes')).toBe('Ir a Mis reportes');
    expect(textoDestino('/backoffice')).toBe('Ir al backoffice');
    expect(textoDestino('/backoffice/metricas')).toBe('Ir al backoffice');
    expect(textoDestino('/backofficex')).toBe('Continuar');
    expect(textoDestino('/reportar')).toBe('Continuar');
  });
});

describe('qx-destino-credenciales', () => {
  it('navegar: un enlace al destino, sin navegar solo', () => {
    const { $, navegar } = montar({ tipo: 'navegar', destino: '/mis-reportes' });
    const enlace = $('lnk-continuar-credenciales');
    expect(enlace?.tagName).toBe('A');
    expect(enlace?.getAttribute('href')).toBe('/mis-reportes');
    expect(enlace?.textContent?.trim()).toBe('Ir a Mis reportes');
    expect($('tarjeta-puente')).toBeNull();
    expect(navegar).not.toHaveBeenCalled();
  });

  it('navegar al backoffice (personal en su superficie)', () => {
    const { $ } = montar({ tipo: 'navegar', destino: '/backoffice' });
    expect($('lnk-continuar-credenciales')?.getAttribute('href')).toBe('/backoffice');
    expect($('lnk-continuar-credenciales')?.textContent?.trim()).toBe('Ir al backoffice');
  });

  it('puente (AC-03): la tarjeta con «Ir al backoffice»; «Seguir en el portal» navega al destino y nada es automático', () => {
    const { $, navegar } = montar({ tipo: 'puente', destino: '/mis-reportes' });
    expect($('tarjeta-puente')).not.toBeNull();
    expect($('btn-ir-backoffice')).not.toBeNull();
    expect($('lnk-continuar-credenciales')).toBeNull();
    expect(navegar).not.toHaveBeenCalled();
    $('btn-seguir-portal')?.click();
    expect(navegar).toHaveBeenCalledWith('/mis-reportes');
  });

  it('sin_acceso con el portal en otro origen: lo explica y enlaza su «Iniciar sesión»', () => {
    const { $ } = montar({ tipo: 'sin_acceso' }, { portal: 'https://portal.qtpillo.test' });
    const aviso = $('aviso-sin-acceso-credenciales');
    expect(aviso?.textContent).toContain('Esta cuenta no tiene acceso al backoffice');
    expect(aviso?.textContent).toContain('portal ciudadano');
    expect($('lnk-portal-credenciales')?.getAttribute('href')).toBe('https://portal.qtpillo.test/ingresar');
    expect($('lnk-continuar-credenciales')).toBeNull();
  });

  it('sin_acceso sin URL del portal: solo la explicación', () => {
    const { $ } = montar({ tipo: 'sin_acceso' });
    expect($('aviso-sin-acceso-credenciales')).not.toBeNull();
    expect($('lnk-portal-credenciales')).toBeNull();
  });

  it('si el rol llega después (E3.4), el cierre cambia de enlace a puente', () => {
    const { fixture, $ } = montar({ tipo: 'navegar', destino: '/mis-reportes' });
    fixture.componentRef.setInput('destino', { tipo: 'puente', destino: '/mis-reportes' });
    fixture.detectChanges();
    expect($('lnk-continuar-credenciales')).toBeNull();
    expect($('tarjeta-puente')).not.toBeNull();
  });
});
