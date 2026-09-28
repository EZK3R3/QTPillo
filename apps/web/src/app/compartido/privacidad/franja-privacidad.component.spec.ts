import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { ANUNCIO_PERMITIDA, ANUNCIO_SOLO_NECESARIO, FranjaPrivacidadComponent } from './franja-privacidad.component';
import { PreferenciasPrivacidadService } from './preferencias-privacidad.service';

/** Mismo vocabulario que prohíben los e2e en `/` y `/mis-reportes` (texto y atributos). */
const VOCABULARIO_MOTOR = /\b(score|puntaje|umbral(es)?|confianza|señal(es)?|senal(es)?)\b/iu;

@Component({
  imports: [FranjaPrivacidadComponent],
  template: `<qx-franja-privacidad /><main id="contenido" tabindex="-1">Contenido</main>`,
})
class AnfitrionComponent {}

describe('FranjaPrivacidadComponent (I2)', () => {
  const decidir = vi.fn();
  const announce = vi.fn().mockResolvedValue(undefined);

  async function montar() {
    TestBed.configureTestingModule({
      imports: [AnfitrionComponent],
      providers: [
        provideRouter([]),
        { provide: PreferenciasPrivacidadService, useValue: { decidir } },
        { provide: LiveAnnouncer, useValue: { announce } },
      ],
    });
    const fixture = TestBed.createComponent(AnfitrionComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  afterEach(() => {
    decidir.mockReset();
    announce.mockClear();
  });

  it('región «Tu privacidad» en el flujo con el texto veraz, «Configurar» y dos opciones del mismo peso', async () => {
    const el = await montar();
    const franja = el.querySelector<HTMLElement>('[data-testid="franja-privacidad"]')!;
    expect(franja.tagName).toBe('SECTION');
    expect(franja.getAttribute('role')).toBe('region');
    expect(franja.getAttribute('aria-label')).toBe('Tu privacidad');
    const texto = el.querySelector('[data-testid="franja-texto"]')!.textContent!.replace(/\s+/g, ' ').trim();
    expect(texto).toContain('QTPillo no usa cookies.');
    expect(texto).toContain('Guardamos en este dispositivo solo lo necesario para funcionar.');
    expect(texto).toContain('¿Nos ayudas a mejorar con una medición anónima?');
    const configurar = el.querySelector<HTMLAnchorElement>('[data-testid="franja-configurar"]')!;
    expect(configurar.getAttribute('href')).toBe('/privacidad');
    expect(configurar.closest('p')).not.toBeNull();

    const permitir = el.querySelector<HTMLButtonElement>('[data-testid="btn-permitir-medicion"]')!;
    const necesario = el.querySelector<HTMLButtonElement>('[data-testid="btn-solo-necesario"]')!;
    expect(permitir.textContent?.trim()).toBe('Permitir medición anónima');
    expect(necesario.textContent?.trim()).toBe('Solo lo necesario');
    expect(permitir.className).toBe(necesario.className);
    expect(permitir.type).toBe('button');
  });

  it('sin casillas, sin cierre sin decidir y sin vocabulario del motor ni porcentajes', async () => {
    const el = await montar();
    const franja = el.querySelector<HTMLElement>('[data-testid="franja-privacidad"]')!;
    expect(franja.querySelectorAll('input')).toHaveLength(0);
    expect(franja.querySelectorAll('button')).toHaveLength(2);
    expect(franja.querySelector('[aria-label*="errar" i]')).toBeNull();
    const atributos = [...franja.querySelectorAll('*')].flatMap((n) => [...n.attributes].map((a) => a.value));
    const volcado = [franja.textContent ?? '', ...atributos].join('\n');
    expect(volcado).not.toMatch(VOCABULARIO_MOTOR);
    expect(volcado).not.toContain('%');
  });

  it('«Permitir medición anónima» decide true y lo anuncia; el foco pasa a <main> para no perderse', async () => {
    const el = await montar();
    const permitir = el.querySelector<HTMLButtonElement>('[data-testid="btn-permitir-medicion"]')!;
    permitir.focus();
    permitir.click();
    expect(decidir).toHaveBeenCalledWith(true);
    expect(announce).toHaveBeenCalledWith(ANUNCIO_PERMITIDA, 'polite');
    expect(document.activeElement?.id).toBe('contenido');
  });

  it('«Solo lo necesario» decide false y lo anuncia; sin foco en la franja no lo mueve', async () => {
    const el = await montar();
    const otro = document.createElement('button');
    document.body.appendChild(otro);
    otro.focus();
    el.querySelector<HTMLButtonElement>('[data-testid="btn-solo-necesario"]')!.click();
    expect(decidir).toHaveBeenCalledWith(false);
    expect(announce).toHaveBeenCalledWith(ANUNCIO_SOLO_NECESARIO, 'polite');
    expect(document.activeElement).toBe(otro);
    otro.remove();
  });
});
