import { Component, computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';

import { SesionService } from '../clientes/sesion.service';
import { BotonCuentaComponent, RUTA_INGRESAR, RUTA_MI_CUENTA, qxIngresar, qxMiCuenta } from './boton-cuenta.component';

/** DA-76, AC-10 E10.3 — «Ingresar» sin cuenta (también con la sesión anónima), «Mi cuenta» con cuenta, nada mientras carga. */

@Component({ selector: 'qx-pantalla-prueba', template: '' })
class PantallaPruebaComponent {}

interface UsuarioPrueba {
  readonly id: string;
  readonly is_anonymous: boolean;
}

function montar(inicial: { cargando?: boolean; usuario?: UsuarioPrueba | null } = {}) {
  const cargando = signal(inicial.cargando ?? false);
  const usuario = signal<UsuarioPrueba | null>(inicial.usuario ?? null);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'ingresar', component: PantallaPruebaComponent },
        { path: 'mi-cuenta', component: PantallaPruebaComponent },
        { path: 'otra', component: PantallaPruebaComponent },
      ]),
      {
        provide: SesionService,
        useValue: {
          cargando,
          usuario,
          tieneSesion: computed(() => usuario() !== null),
          esAnonimo: computed(() => usuario()?.is_anonymous ?? true),
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(BotonCuentaComponent);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const $ = (testid: string) => host.querySelector<HTMLAnchorElement>(`[data-testid="${testid}"]`);
  const refrescar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  return { fixture, host, $, cargando, usuario, refrescar };
}

describe('qx-boton-cuenta', () => {
  it('mientras la sesión carga no pinta ningún enlace (sin parpadeo), pero el anfitrión sigue en el DOM', async () => {
    const { host, cargando, refrescar } = montar({ cargando: true });
    expect(host.getAttribute('data-estado')).toBe('cargando');
    expect(host.querySelector('a')).toBeNull();
    cargando.set(false);
    await refrescar();
    expect(host.getAttribute('data-estado')).toBe('ingresar');
    expect(host.querySelectorAll('a')).toHaveLength(1);
  });

  it.each([
    ['sin sesión', null],
    ['con la sesión anónima de reporte', { id: 'u-anon', is_anonymous: true }],
  ] as const)('%s: enlace «Ingresar» a /ingresar con ícono y el texto como nombre accesible', (_caso, usuario) => {
    const { $ } = montar({ usuario });
    const enlace = $('btn-cabecera-ingresar');
    expect(enlace?.tagName).toBe('A');
    expect(enlace?.getAttribute('href')).toBe(RUTA_INGRESAR);
    expect(enlace?.querySelector('.texto')?.textContent?.trim()).toBe('Ingresar');
    expect(enlace?.getAttribute('title')).toBe('Ingresar');
    expect(enlace?.getAttribute('aria-label')).toBeNull();
    const icono = enlace?.querySelector('ng-icon');
    expect(icono?.getAttribute('name')).toBe('qxIngresar');
    expect(icono?.getAttribute('aria-hidden')).toBe('true');
    expect($('btn-cabecera-cuenta')).toBeNull();
  });

  it('con una cuenta: «Mi cuenta» a /mi-cuenta', () => {
    const { $ } = montar({ usuario: { id: 'u-cuenta', is_anonymous: false } });
    const enlace = $('btn-cabecera-cuenta');
    expect(enlace?.getAttribute('href')).toBe(RUTA_MI_CUENTA);
    expect(enlace?.textContent?.trim()).toBe('Mi cuenta');
    expect(enlace?.querySelector('ng-icon')?.getAttribute('name')).toBe('qxMiCuenta');
    expect($('btn-cabecera-ingresar')).toBeNull();
  });

  it('sigue a la sesión: la anónima que se convierte en cuenta pasa a «Mi cuenta» y al cerrar vuelve a «Ingresar»', async () => {
    const { $, usuario, refrescar } = montar({ usuario: { id: 'u-1', is_anonymous: true } });
    expect($('btn-cabecera-ingresar')).not.toBeNull();
    usuario.set({ id: 'u-1', is_anonymous: false });
    await refrescar();
    expect($('btn-cabecera-cuenta')).not.toBeNull();
    expect($('btn-cabecera-ingresar')).toBeNull();
    usuario.set(null);
    await refrescar();
    expect($('btn-cabecera-ingresar')).not.toBeNull();
  });

  it('marca la página actual con aria-current y la clase activo', async () => {
    const { $, refrescar } = montar();
    await TestBed.inject(Router).navigateByUrl('/ingresar');
    await refrescar();
    expect($('btn-cabecera-ingresar')?.getAttribute('aria-current')).toBe('page');
    expect($('btn-cabecera-ingresar')?.classList.contains('activo')).toBe(true);
    await TestBed.inject(Router).navigateByUrl('/otra');
    await refrescar();
    expect($('btn-cabecera-ingresar')?.getAttribute('aria-current')).toBeNull();
    expect($('btn-cabecera-ingresar')?.classList.contains('activo')).toBe(false);
  });

  it('los íconos locales son trazados SVG sin xmlns (ninguna URL de esquema http en src) y sin tamaño fijo', () => {
    for (const svg of [qxIngresar, qxMiCuenta]) {
      expect(svg.startsWith('<svg viewBox="0 0 24 24"')).toBe(true);
      expect(svg).not.toMatch(/xmlns|http:|width=|height=/);
    }
  });
});
