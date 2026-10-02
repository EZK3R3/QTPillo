import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CAPTURA_ROUTES, VigilanciaMovidaComponent } from './captura.routes';
import { ReportarComponent } from './reportar.component';
import { VigilanciaComponent } from './vigilancia/vigilancia.component';

/** Doble de la vigilancia embebida: mismo selector; no enciende cámara ni detector. */
@Component({ selector: 'qx-vigilancia', changeDetection: ChangeDetectionStrategy.OnPush, template: `<div data-testid="vigilancia-doble"></div>` })
class VigilanciaDoble {}

/**
 * T2 — el deep-link `/reportar/vigilancia` no se elimina: conserva la pantalla de vigilancia pero antepone el aviso
 * «ahora vive dentro de Reportar» con enlace a `/reportar`.
 */
describe('CAPTURA_ROUTES — deep-link de vigilancia', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    TestBed.overrideComponent(VigilanciaMovidaComponent, { remove: { imports: [VigilanciaComponent] }, add: { imports: [VigilanciaDoble] } });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('la raíz sigue montando Reportar y vigilancia conserva la pantalla con aviso + enlace', () => {
    expect(CAPTURA_ROUTES.find((r) => r.path === '')?.component).toBe(ReportarComponent);
    const ruta = CAPTURA_ROUTES.find((r) => r.path === 'vigilancia');
    expect(ruta?.component).toBe(VigilanciaMovidaComponent);

    const fixture = TestBed.createComponent(VigilanciaMovidaComponent);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('[data-testid="vigilancia-movida"]')?.textContent).toContain('La vigilancia ahora vive dentro de Reportar');
    const enlace = host.querySelector<HTMLAnchorElement>('[data-testid="enlace-reportar"]');
    expect(enlace?.getAttribute('href')).toBe('/reportar');
    expect(host.querySelector('[data-testid="vigilancia-doble"]')).not.toBeNull();
  });
});
