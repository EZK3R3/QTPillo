import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { DocumentoLegalComponent } from './documento-legal.component';
import type { DocumentoLegal } from './documento-legal.logica';

const DOCUMENTO: DocumentoLegal = {
  id: 'terminos',
  titulo: 'Términos y condiciones',
  version: '2026-09-v1',
  vigenteDesde: '2026-09-26',
  esencial: ['QTPillo es un piloto.', 'Ninguna infracción se aprueba sin que una persona la revise.'],
  contenido: '## Alcance\n\nTexto del alcance.\n\n### Detalle\n\nMás texto.\n\n## Tus deberes\n\n- Reportar desde el espacio público.',
};

@Component({
  selector: 'qx-anfitrion-documento',
  imports: [DocumentoLegalComponent],
  template: `
    <qx-documento-legal [documento]="documento()">
      <p data-testid="relacionados">Documentos relacionados</p>
    </qx-documento-legal>
  `,
})
class AnfitrionComponent {
  readonly documento = signal<DocumentoLegal>(DOCUMENTO);
}

describe('DocumentoLegalComponent', () => {
  const scrollOriginal = Element.prototype.scrollIntoView;
  let desplazar: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    desplazar = vi.fn();
    Element.prototype.scrollIntoView = desplazar as unknown as Element['scrollIntoView'];
    TestBed.configureTestingModule({ imports: [AnfitrionComponent], providers: [provideRouter([])] });
  });

  afterEach(() => {
    Element.prototype.scrollIntoView = scrollOriginal;
    delete document.documentElement.dataset['movimiento'];
    vi.restoreAllMocks();
  });

  async function montar(): Promise<{ fixture: ComponentFixture<AnfitrionComponent>; el: HTMLElement }> {
    const fixture = TestBed.createComponent(AnfitrionComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  async function huellaLista(fixture: ComponentFixture<AnfitrionComponent>, el: HTMLElement): Promise<HTMLElement> {
    const dd = () => el.querySelector<HTMLElement>('[data-testid="documento-huella"]')!;
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(dd().getAttribute('data-estado')).not.toBe('calculando');
    });
    return dd();
  }

  it('muestra versión, vigencia civil con <time>, «Lo esencial» y lo proyectado al final', async () => {
    const { el } = await montar();
    expect(el.querySelector('[data-testid="documento-legal"]')?.getAttribute('data-documento')).toBe('terminos');
    expect(el.querySelector('[data-testid="documento-version"]')?.textContent?.trim()).toBe('2026-09-v1');
    const tiempo = el.querySelector('[data-testid="documento-vigente-desde"] time');
    expect(tiempo?.getAttribute('datetime')).toBe('2026-09-26');
    expect(tiempo?.textContent?.trim()).toBe('26 de septiembre de 2026');
    const esencial = el.querySelector('[data-testid="documento-esencial"]')!;
    expect(esencial.querySelector('h2')?.textContent?.trim()).toBe('Lo esencial');
    expect(esencial.getAttribute('aria-labelledby')).toBe(esencial.querySelector('h2')?.id);
    expect([...esencial.querySelectorAll('li')].map((li) => li.textContent?.trim())).toEqual(DOCUMENTO.esencial);
    const relacionados = el.querySelector('[data-testid="relacionados"]');
    expect(relacionados?.closest('[data-testid="documento-legal"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="documento-texto"] qx-markdown')).not.toBeNull();
  });

  it('huella SHA-256 del texto exacto como «Huella del documento», con el valor completo para imprimir', async () => {
    const { fixture, el } = await montar();
    const dd = await huellaLista(fixture, el);
    expect(dd.getAttribute('data-estado')).toBe('lista');
    expect(dd.previousElementSibling?.textContent?.trim()).toBe('Huella del documento');
    // SHA-256 de DOCUMENTO.contenido calculado con node:crypto (createHash('sha256').update(texto, 'utf8')).
    const esperada = '115cc6a471fb14b8d08002f7237126c83904b90a796d00525787f4f791e0d9d8';
    expect(dd.querySelector('[data-testid="hash-valor"]')?.getAttribute('title')).toBe(esperada);
    expect(dd.querySelector('.huella-completa')?.textContent?.trim()).toBe(esperada);
    expect(dd.querySelector('[data-testid="hash-copiar"]')?.getAttribute('aria-label')).toBe('Copiar huella del documento');
  });

  it('si WebCrypto falla, lo dice sin huella; al cambiar el texto la recalcula', async () => {
    const digest = vi.spyOn(crypto.subtle, 'digest').mockRejectedValueOnce(new Error('sin WebCrypto'));
    const { fixture, el } = await montar();
    const dd = await huellaLista(fixture, el);
    expect(dd.getAttribute('data-estado')).toBe('no_disponible');
    expect(dd.textContent?.trim()).toBe('No disponible en este navegador');
    expect(dd.querySelector('[data-testid="hash-valor"]')).toBeNull();

    fixture.componentInstance.documento.set({ ...DOCUMENTO, contenido: 'abc' });
    fixture.detectChanges();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(el.querySelector('[data-testid="hash-valor"]')?.getAttribute('title')).toBe(
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      );
    });
    expect(digest).toHaveBeenCalledTimes(2);
  });

  it('«Imprimir» abre el diálogo de impresión del navegador', async () => {
    const imprimir = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const { el } = await montar();
    el.querySelector<HTMLButtonElement>('[data-testid="btn-imprimir"]')!.click();
    expect(imprimir).toHaveBeenCalledTimes(1);
  });

  it('índice: los títulos de nivel 2 con la ruta actual y el fragmento, nunca un href="#…"', async () => {
    const { el } = await montar();
    const indice = el.querySelector('[data-testid="documento-indice"]')!;
    expect(indice.querySelector('h2')?.textContent?.trim()).toBe('En este documento');
    const enlaces = [...indice.querySelectorAll('a')];
    expect(enlaces.map((a) => a.textContent?.trim())).toEqual(['Alcance', 'Tus deberes']);
    expect(enlaces.map((a) => a.getAttribute('data-testid'))).toEqual(['indice-terminos-alcance', 'indice-terminos-tus-deberes']);
    for (const a of enlaces) expect(a.getAttribute('href')).toMatch(/^\/[^#]*#terminos-/);
    // Los ids del índice existen en el texto: son los que qx-markdown puso a los h2.
    const titulos = [...el.querySelectorAll('[data-testid="documento-texto"] h2')].map((h) => h.id);
    expect(titulos).toEqual(['terminos-alcance', 'terminos-tus-deberes']);
  });

  it('clic simple en el índice: desplaza hasta el título, le pasa el foco y no navega', async () => {
    const { el } = await montar();
    const enlace = el.querySelector<HTMLAnchorElement>('[data-testid="indice-terminos-tus-deberes"]')!;
    const evento = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    enlace.dispatchEvent(evento);
    expect(evento.defaultPrevented).toBe(true);
    const titulo = document.getElementById('terminos-tus-deberes');
    expect(document.activeElement).toBe(titulo);
    expect(desplazar).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
  });

  it('con movimiento reducido el salto no se anima', async () => {
    document.documentElement.dataset['movimiento'] = 'reducido';
    const { el } = await montar();
    el.querySelector<HTMLAnchorElement>('[data-testid="indice-terminos-alcance"]')!.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }),
    );
    expect(desplazar).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' });
  });

  it('con Ctrl el enlace queda para el navegador; sin el título en la página no hace nada', async () => {
    const { el } = await montar();
    const enlace = el.querySelector<HTMLAnchorElement>('[data-testid="indice-terminos-alcance"]')!;
    // Registra si la app anuló el clic y después lo anula para que jsdom no intente navegar.
    const anulados: boolean[] = [];
    const alBurbujear = (e: Event) => {
      anulados.push(e.defaultPrevented);
      e.preventDefault();
    };
    document.addEventListener('click', alBurbujear);
    try {
      enlace.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true }));
      // El título desapareció (el texto cambió a mitad): el clic simple tampoco hace nada.
      document.getElementById('terminos-alcance')?.removeAttribute('id');
      enlace.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    } finally {
      document.removeEventListener('click', alBurbujear);
    }
    expect(anulados).toEqual([false, false]);
    expect(desplazar).not.toHaveBeenCalled();
  });

  it('sin títulos de nivel 2 no hay índice', async () => {
    const fixture = TestBed.createComponent(AnfitrionComponent);
    fixture.componentInstance.documento.set({ ...DOCUMENTO, contenido: 'Un solo párrafo.' });
    fixture.detectChanges();
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="documento-indice"]')).toBeNull();
  });
});
