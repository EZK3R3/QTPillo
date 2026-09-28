import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { PanelAccesibilidadService } from './panel-accesibilidad.service';

@Component({ selector: 'qx-vacia', template: '' })
class VaciaComponent {}

const panelEnDom = () => document.querySelector<HTMLElement>('qx-panel-accesibilidad');

describe('PanelAccesibilidadService (contrato I4)', () => {
  let servicio: PanelAccesibilidadService;
  let origen: HTMLButtonElement;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'otra', component: VaciaComponent }])] });
    servicio = TestBed.inject(PanelAccesibilidadService);
    origen = document.createElement('button');
    origen.textContent = 'Ajustes de accesibilidad';
    document.body.appendChild(origen);
    origen.focus();
  });

  afterEach(() => {
    servicio.cerrar();
    origen.remove();
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  /** La primera apertura carga el diálogo y el panel con `import()`: en frío tarda más que el segundo por defecto. */
  async function abierto(): Promise<HTMLElement> {
    await vi.waitFor(() => expect(panelEnDom()).not.toBeNull(), { timeout: 10_000 });
    return panelEnDom()!;
  }

  it('abre el panel diferido como diálogo con título, marca abierto y un segundo abrir no duplica', async () => {
    expect(servicio.abierto()).toBe(false);
    servicio.abrir(origen);
    servicio.abrir(origen);
    expect(servicio.abierto()).toBe(true);
    const panel = await abierto();
    expect(document.querySelectorAll('qx-panel-accesibilidad')).toHaveLength(1);
    // El contenedor del diálogo recibe role y aria-labelledby en su propia detección de cambios.
    await vi.waitFor(() => expect(panel.closest('[role="dialog"]')?.getAttribute('aria-labelledby')).toBe('qx-titulo-panel-accesibilidad'));
    expect(panel.querySelector('#qx-titulo-panel-accesibilidad')?.textContent).toContain('Ajustes de accesibilidad');
  });

  it('Escape lo cierra y el foco vuelve al control que lo abrió', async () => {
    servicio.abrir(origen);
    const panel = await abierto();
    // La CDK reconoce Escape por keyCode (27), que jsdom no deduce de `key`.
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
    await vi.waitFor(() => expect(servicio.abierto()).toBe(false));
    await vi.waitFor(() => expect(panelEnDom()).toBeNull());
    await vi.waitFor(() => expect(document.activeElement).toBe(origen));
  });

  it('«Cerrar» y cerrar() lo cierran; navegar también', async () => {
    servicio.abrir(origen);
    (await abierto()).querySelector<HTMLButtonElement>('[data-testid="btn-cerrar-accesibilidad"]')!.click();
    await vi.waitFor(() => expect(servicio.abierto()).toBe(false));

    servicio.abrir(origen);
    await abierto();
    await TestBed.inject(Router).navigateByUrl('/otra');
    await vi.waitFor(() => expect(servicio.abierto()).toBe(false));
    await vi.waitFor(() => expect(panelEnDom()).toBeNull());
  });

  it('cerrar() mientras carga no llega a abrir nada', async () => {
    servicio.abrir();
    servicio.cerrar();
    expect(servicio.abierto()).toBe(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(panelEnDom()).toBeNull();
    expect(servicio.abierto()).toBe(false);
  });

  it('va centrado como todo diálogo y lleva la clase que en móvil lo ancla abajo (hoja inferior, por CSS)', async () => {
    servicio.abrir(origen);
    const panel = await abierto();
    expect(panel.closest('.cdk-overlay-pane')?.classList.contains('qx-panel-accesibilidad-hoja')).toBe(true);
    expect(panel.closest<HTMLElement>('.cdk-global-overlay-wrapper')?.style.alignItems).toBe('center');
  });
});
