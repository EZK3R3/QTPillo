import { Dialog } from '@angular/cdk/dialog';
import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { PanelAccesibilidadService } from '../accesibilidad/panel-accesibilidad.service';
import { BotonMasComponent } from './boton-mas.component';
import { problemasDeVocabulario, volcarTextoYAtributos } from './vocabulario.fixtures';

@Component({ selector: 'qx-pantalla-prueba', template: '<p>pantalla</p>' })
class PantallaPruebaComponent {}

/** Escape como lo lee `@angular/cdk/dialog` (por `keyCode`), que jsdom no deriva de `key`. */
function escape(): KeyboardEvent {
  const evento = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  Object.defineProperty(evento, 'keyCode', { get: () => 27 });
  return evento;
}

describe('BotonMasComponent y HojaMasComponent (R1.9)', () => {
  const panel = { abierto: signal(false), abrir: vi.fn(), cerrar: vi.fn() };

  beforeEach(() => {
    panel.abrir.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: PantallaPruebaComponent }]),
        { provide: PanelAccesibilidadService, useValue: panel },
      ],
    });
  });

  afterEach(() => {
    TestBed.inject(Dialog).closeAll();
  });

  async function montar() {
    const fixture = TestBed.createComponent(BotonMasComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const boton = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-testid="nav-mas"]')!;
    return { fixture, boton };
  }

  const hojaEnDom = () => document.querySelector<HTMLElement>('[data-testid="hoja-mas"]');

  async function abrirHoja(fixture: ComponentFixture<BotonMasComponent>, boton: HTMLButtonElement): Promise<HTMLElement> {
    boton.focus();
    boton.click();
    await vi.waitFor(() => expect(hojaEnDom()).not.toBeNull());
    fixture.detectChanges();
    await fixture.whenStable();
    return hojaEnDom()!;
  }

  it('«Más» es un botón con texto visible, aria-haspopup="dialog" y aria-expanded en falso', async () => {
    const { boton } = await montar();
    expect(boton.tagName).toBe('BUTTON');
    expect(boton.getAttribute('type')).toBe('button');
    expect(boton.textContent?.trim()).toBe('Más');
    expect(boton.getAttribute('aria-label')).toBe('Más opciones');
    expect(boton.getAttribute('aria-haspopup')).toBe('dialog');
    expect(boton.getAttribute('aria-expanded')).toBe('false');
    // Trazado de Lucide local (iconos-institucional.ts): no engorda el bundle inicial.
    expect(boton.querySelector('ng-icon')?.getAttribute('name')).toBe('qxMas');
  });

  it('abre la hoja: diálogo modal con título, los nueve destinos en orden, foco dentro y aria-expanded en verdadero', async () => {
    const { fixture, boton } = await montar();
    const hoja = await abrirHoja(fixture, boton);
    expect(boton.getAttribute('aria-expanded')).toBe('true');
    const dialogo = hoja.closest('[role="dialog"]')!;
    // Anclada abajo por la clase del panel (regla de styles.css), sin importar @angular/cdk/overlay.
    expect(dialogo.closest('.cdk-overlay-pane')?.classList.contains('qx-hoja-inferior')).toBe(true);
    // Modal para las tecnologías de apoyo: el CDK oculta con aria-hidden todo lo que queda fuera del diálogo.
    expect((fixture.nativeElement as HTMLElement).closest('[aria-hidden="true"]')).not.toBeNull();
    expect(document.getElementById(dialogo.getAttribute('aria-labelledby') ?? '')?.textContent).toBe('Más opciones');
    const entradas = [...hoja.querySelectorAll<HTMLElement>('.lista a, .lista button')].map((e) => [
      e.getAttribute('data-testid'),
      e.getAttribute('href'),
    ]);
    expect(entradas).toEqual([
      ['mas-verificar', '/verificar'],
      ['mas-mi-cuenta', '/mi-cuenta'],
      ['mas-como-funciona', '/como-funciona'],
      ['mas-ajustes-accesibilidad', null],
      ['mas-privacidad', '/privacidad'],
      ['mas-terminos', '/terminos'],
      ['mas-transparencia', '/transparencia'],
      ['mas-contacto', '/contacto'],
      ['mas-mapa-del-sitio', '/mapa-del-sitio'],
    ]);
    // El foco entra al diálogo. Sin maquetación (jsdom) el CDK no ve elementos tabulables y enfoca el contenedor; en un
    // navegador enfoca el primer destino.
    await vi.waitFor(() => expect(dialogo.contains(document.activeElement)).toBe(true));
    // El foco queda atrapado: el contenedor trae las anclas de la trampa de foco del CDK.
    expect(dialogo.parentElement?.querySelectorAll('.cdk-focus-trap-anchor').length ?? 0).toBeGreaterThan(0);
    // Pulsar otra vez mientras está abierta no abre otra.
    boton.click();
    expect(TestBed.inject(Dialog).openDialogs).toHaveLength(1);
  });

  it('Escape la cierra, el foco vuelve a «Más» y aria-expanded vuelve a falso', async () => {
    const { fixture, boton } = await montar();
    const hoja = await abrirHoja(fixture, boton);
    hoja.dispatchEvent(escape());
    await vi.waitFor(() => expect(hojaEnDom()).toBeNull());
    fixture.detectChanges();
    expect(boton.getAttribute('aria-expanded')).toBe('false');
    await vi.waitFor(() => expect(document.activeElement).toBe(boton));
  });

  it('«Cerrar» la cierra', async () => {
    const { fixture, boton } = await montar();
    (await abrirHoja(fixture, boton)).querySelector<HTMLButtonElement>('[data-testid="mas-cerrar"]')!.click();
    await vi.waitFor(() => expect(hojaEnDom()).toBeNull());
  });

  it('elegir un destino navega y cierra la hoja', async () => {
    const { fixture, boton } = await montar();
    (await abrirHoja(fixture, boton)).querySelector<HTMLAnchorElement>('[data-testid="mas-contacto"]')!.click();
    await vi.waitFor(() => expect(hojaEnDom()).toBeNull());
    await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/contacto'));
    fixture.detectChanges();
    expect(boton.getAttribute('aria-expanded')).toBe('false');
  });

  it('«Ajustes de accesibilidad» cierra la hoja y abre el panel con «Más» como origen del foco', async () => {
    const { fixture, boton } = await montar();
    const hoja = await abrirHoja(fixture, boton);
    const ajustes = hoja.querySelector<HTMLButtonElement>('[data-testid="mas-ajustes-accesibilidad"]')!;
    expect(ajustes.getAttribute('aria-haspopup')).toBe('dialog');
    ajustes.click();
    await vi.waitFor(() => expect(hojaEnDom()).toBeNull());
    expect(panel.abrir).toHaveBeenCalledWith(boton);
  });

  it('si la hoja no se puede abrir, lleva al mapa del sitio, que lista los mismos destinos', async () => {
    const { fixture, boton } = await montar();
    vi.spyOn(TestBed.inject(Dialog), 'open').mockImplementation(() => {
      throw new Error('sin hoja');
    });
    boton.click();
    await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/mapa-del-sitio'));
    fixture.detectChanges();
    expect(boton.getAttribute('aria-expanded')).toBe('false');
  });

  it('texto y atributos de la hoja sin vocabulario del motor, jerga técnica ni porcentajes', async () => {
    const { fixture, boton } = await montar();
    const hoja = await abrirHoja(fixture, boton);
    expect(problemasDeVocabulario(volcarTextoYAtributos(hoja))).toEqual([]);
    expect(problemasDeVocabulario(volcarTextoYAtributos(boton))).toEqual([]);
  });
});
