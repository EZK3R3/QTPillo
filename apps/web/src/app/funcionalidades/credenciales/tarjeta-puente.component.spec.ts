import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { NavegacionBackofficeService } from '../../compartido/clientes/navegacion-backoffice.service';
import { TarjetaPuenteComponent } from './tarjeta-puente.component';

/** AC-03 (E3.1, E3.2) — `qx-tarjeta-puente`: «Ir al backoffice» (DA-40) y «Seguir en el portal», nunca una redirección sola. */

function montar(puedeIr: boolean) {
  const navegacion = {
    externo: signal(true).asReadonly(),
    // Como el servicio real: rol del personal y superficie distinta de backoffice.
    puedeIr: signal(puedeIr).asReadonly(),
    irAlBackoffice: vi.fn(async () => undefined),
  };
  TestBed.configureTestingModule({ providers: [{ provide: NavegacionBackofficeService, useValue: navegacion }] });
  const fixture = TestBed.createComponent(TarjetaPuenteComponent);
  const seguir = vi.fn();
  fixture.componentInstance.seguir.subscribe(seguir);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const $ = (testid: string) => el.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  return { fixture, el, $, navegacion, seguir };
}

describe('qx-tarjeta-puente', () => {
  it('con rol del personal: título, «Ir al backoffice» hacia /backoffice y «Seguir en el portal» que emite seguir', async () => {
    const { fixture, el, $, navegacion, seguir } = montar(true);
    const tarjeta = $('tarjeta-puente');
    const titulo = el.querySelector('h2');
    expect(titulo?.textContent?.trim()).toBe('Tu cuenta tiene acceso al backoffice de validación');
    expect(tarjeta?.getAttribute('aria-labelledby')).toBe(titulo?.id);
    expect($('btn-ir-backoffice')?.textContent).toContain('Ir al backoffice');
    $('btn-ir-backoffice')?.click();
    await fixture.whenStable();
    expect(navegacion.irAlBackoffice).toHaveBeenCalledWith('/backoffice');
    expect(seguir).not.toHaveBeenCalled();
    $('btn-seguir-portal')?.click();
    expect(seguir).toHaveBeenCalledTimes(1);
    expect($('btn-seguir-portal')?.textContent?.trim()).toBe('Seguir en el portal');
  });

  it('es un paso nuevo: su título toma el foco al aparecer', () => {
    const { el } = montar(true);
    const titulo = el.querySelector('h2');
    expect(titulo?.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(titulo);
  });

  it('sin permiso para ir al backoffice sigue ofreciendo «Seguir en el portal»', () => {
    const { $, seguir } = montar(false);
    expect($('btn-ir-backoffice')).toBeNull();
    $('btn-seguir-portal')?.click();
    expect(seguir).toHaveBeenCalledTimes(1);
  });
});
