import { LiveAnnouncer } from '@angular/cdk/a11y';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { ANUNCIO_PERMITIDA, ANUNCIO_SOLO_NECESARIO } from '../../compartido/privacidad/franja-privacidad.component';
import { PreferenciasPrivacidadService } from '../../compartido/privacidad/preferencias-privacidad.service';
import type { DecisionPrivacidad } from '../../compartido/privacidad/privacidad.logica';
import { EleccionMedicionComponent } from './eleccion-medicion.component';

describe('EleccionMedicionComponent («Tu elección»)', () => {
  const decision = signal<DecisionPrivacidad | null>(null);
  const decidir = vi.fn((medicion: boolean) =>
    decision.set({ esquema: 1, version_politica: '1.0', decidido_en: '2026-09-27T20:15:30.000Z', medicion }),
  );
  const announce = vi.fn().mockResolvedValue(undefined);

  async function montar(gpc = false) {
    TestBed.configureTestingModule({
      imports: [EleccionMedicionComponent],
      providers: [
        { provide: PreferenciasPrivacidadService, useValue: { decision, gpc, decidir } },
        { provide: LiveAnnouncer, useValue: { announce } },
      ],
    });
    const fixture = TestBed.createComponent(EleccionMedicionComponent);
    const decididos: boolean[] = [];
    fixture.componentInstance.decidido.subscribe((m) => decididos.push(m));
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement, decididos };
  }

  beforeEach(() => {
    decision.set(null);
    vi.clearAllMocks();
  });

  it('pendiente: lo dice, ofrece las dos opciones con el mismo peso y explica qué se mide y qué nunca', async () => {
    const { el } = await montar();
    expect(el.querySelector('[data-testid="privacidad-eleccion"]')?.getAttribute('data-estado')).toBe('pendiente');
    expect(el.querySelector('[data-testid="eleccion-estado"]')?.textContent).toContain('Todavía no has decidido');
    const permitir = el.querySelector<HTMLButtonElement>('[data-testid="btn-eleccion-permitir"]')!;
    const necesario = el.querySelector<HTMLButtonElement>('[data-testid="btn-eleccion-solo-necesario"]')!;
    expect(permitir.className).toBe(necesario.className);
    expect(el.querySelectorAll('[data-testid="eleccion-medimos"] li').length).toBeGreaterThan(3);
    expect(el.querySelector('[data-testid="eleccion-nunca"]')?.textContent).toContain('Fotos, ubicación ni placas');
    expect(el.querySelector('input')).toBeNull();
  });

  it('permitir y revocar: decide, anuncia, avisa al centro y muestra la fecha y la versión', async () => {
    const { fixture, el, decididos } = await montar();
    el.querySelector<HTMLButtonElement>('[data-testid="btn-eleccion-permitir"]')!.click();
    fixture.detectChanges();
    expect(decidir).toHaveBeenCalledWith(true);
    expect(announce).toHaveBeenCalledWith(ANUNCIO_PERMITIDA, 'polite');
    expect(el.querySelector('[data-testid="eleccion-estado"]')?.textContent).toMatch(/Permitiste la medición anónima el 27 de septiembre de 2026/);
    el.querySelector<HTMLButtonElement>('[data-testid="btn-eleccion-solo-necesario"]')!.click();
    fixture.detectChanges();
    expect(announce).toHaveBeenLastCalledWith(ANUNCIO_SOLO_NECESARIO, 'polite');
    expect(el.querySelector('[data-testid="privacidad-eleccion"]')?.getAttribute('data-estado')).toBe('solo_necesario');
    expect(decididos).toEqual([true, false]);
  });

  it('con GPC no ofrece opciones y dice por qué', async () => {
    const { el } = await montar(true);
    expect(el.querySelector('[data-testid="privacidad-eleccion"]')?.getAttribute('data-estado')).toBe('gpc');
    expect(el.querySelector('[data-testid="eleccion-estado"]')?.textContent).toContain('Control Global de Privacidad (GPC)');
    expect(el.querySelector('[data-testid="btn-eleccion-permitir"]')).toBeNull();
  });
});
