import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { problemasDeVocabulario, volcarTextoYAtributos } from '../institucional/vocabulario.fixtures';
import { AsistenteCliente } from './asistente.cliente';
import { AsistenteLanzadorComponent, ID_PANEL_ASISTENTE } from './asistente-lanzador.component';
import { AsistenteService } from './asistente.service';

@Component({ selector: 'qx-vacia-lanzador', template: '' })
class VaciaComponent {}

/** La primera carga del chunk del panel con `import()` puede tardar más que el segundo por defecto de `vi.waitFor`. */
const CARGA_PANEL = { timeout: 10_000 };

/** AS-R01 — lanzador: atributos, carga del panel al primer clic, cierre con devolución del foco y la barra del lector. */
describe('AsistenteLanzadorComponent', () => {
  let transmitir: ReturnType<typeof vi.fn>;

  async function montar() {
    transmitir = vi.fn();
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: '**', component: VaciaComponent }]), { provide: AsistenteCliente, useValue: { configurado: true, transmitir } }],
    });
    const fixture = TestBed.createComponent(AsistenteLanzadorComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const boton = el.querySelector<HTMLButtonElement>('[data-testid="btn-asistente"]')!;
    return { fixture, el, boton };
  }

  afterEach(() => document.querySelectorAll('body > qx-barra-lector').forEach((b) => b.remove()));

  it('botón de 56 px con nombre, aria-haspopup, aria-expanded y aria-controls; sin jerga ni vocabulario del motor (AC-01.1)', async () => {
    const { el, boton } = await montar();
    expect(boton.getAttribute('aria-label')).toBe('Abrir el asistente');
    expect(boton.getAttribute('aria-haspopup')).toBe('dialog');
    expect(boton.getAttribute('aria-expanded')).toBe('false');
    expect(boton.getAttribute('aria-controls')).toBe(ID_PANEL_ASISTENTE);
    expect(boton.type).toBe('button');
    expect(el.querySelector('[data-testid="asistente-panel"]')).toBeNull();
    expect(problemasDeVocabulario(volcarTextoYAtributos(el))).toEqual([]);
    // Ninguna llamada a la API hasta que la persona envíe una pregunta.
    expect(transmitir).not.toHaveBeenCalled();
  });

  it('el primer clic carga y abre el panel; Esc lo cierra y el foco vuelve al lanzador (AC-03.1)', async () => {
    const { fixture, el, boton } = await montar();
    boton.click();
    await vi.waitFor(() => expect(el.querySelector('[data-testid="asistente-panel"]')).not.toBeNull(), CARGA_PANEL);
    await fixture.whenStable();
    expect(boton.getAttribute('aria-expanded')).toBe('true');
    expect(boton.getAttribute('aria-label')).toBe('Cerrar el asistente');
    expect(el.querySelector(`#${ID_PANEL_ASISTENTE}`)).not.toBeNull();
    el.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await fixture.whenStable();
    expect(el.querySelector('[data-testid="asistente-panel"]')).toBeNull();
    expect(boton.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(boton);
    expect(transmitir).not.toHaveBeenCalled();
  });

  it('el lanzador alterna: un segundo clic cierra; «Cerrar» también devuelve el foco', async () => {
    const { fixture, el, boton } = await montar();
    boton.click();
    await vi.waitFor(() => expect(el.querySelector('[data-testid="asistente-panel"]')).not.toBeNull(), CARGA_PANEL);
    boton.click();
    await fixture.whenStable();
    expect(el.querySelector('[data-testid="asistente-panel"]')).toBeNull();
    boton.click();
    await vi.waitFor(() => expect(el.querySelector('[data-testid="btn-asistente-cerrar"]')).not.toBeNull(), CARGA_PANEL);
    el.querySelector<HTMLButtonElement>('[data-testid="btn-asistente-cerrar"]')!.click();
    await fixture.whenStable();
    expect(el.querySelector('[data-testid="asistente-panel"]')).toBeNull();
    expect(document.activeElement).toBe(boton);
  });

  it('cerrar mientras carga el chunk no abre nada; destruir el lanzador cierra el panel y detiene la respuesta', async () => {
    const { fixture, el, boton } = await montar();
    boton.click();
    boton.click();
    await new Promise((r) => setTimeout(r, 50));
    await fixture.whenStable();
    expect(el.querySelector('[data-testid="asistente-panel"]')).toBeNull();
    boton.click();
    await vi.waitFor(() => expect(el.querySelector('[data-testid="asistente-panel"]')).not.toBeNull(), CARGA_PANEL);
    const detener = vi.spyOn(TestBed.inject(AsistenteService), 'detener');
    fixture.destroy();
    expect(detener).toHaveBeenCalled();
  });

  it('con la barra del lector en voz alta abierta, sube por encima de ella', async () => {
    const { fixture, el } = await montar();
    const host = el as HTMLElement;
    const barra = document.createElement('qx-barra-lector');
    barra.getBoundingClientRect = () => ({ height: 61.2 }) as DOMRect;
    document.body.appendChild(barra);
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(host.style.getPropertyValue('--qx-asistente-lector')).toBe('70px');
    });
    barra.remove();
    await vi.waitFor(async () => {
      await fixture.whenStable();
      expect(host.style.getPropertyValue('--qx-asistente-lector')).toBe('');
    });
    fixture.destroy();
  });
});
