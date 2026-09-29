import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { DOCUMENTO } from './contenido/politica-privacidad';
import { PoliticaComponent } from './politica.component';

describe('PoliticaComponent (/privacidad/politica)', () => {
  async function montar() {
    TestBed.configureTestingModule({ imports: [PoliticaComponent], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(PoliticaComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('conserva la pantalla del contrato I8 con el documento como h1, su versión y la miga al centro', async () => {
    const el = await montar();
    expect(el.querySelector('[data-testid="pantalla-privacidad-politica"]')).not.toBeNull();
    expect(el.querySelectorAll('h1')).toHaveLength(1);
    expect(el.querySelector('h1')?.textContent?.trim()).toBe(DOCUMENTO.titulo);
    expect(el.querySelector('[data-testid="documento-legal"]')?.getAttribute('data-documento')).toBe('politica-privacidad');
    expect(el.querySelector('[data-testid="documento-version"]')?.textContent?.trim()).toBe(DOCUMENTO.version);
    expect([...el.querySelectorAll('[data-testid="migas"] a')].map((a) => a.getAttribute('href'))).toEqual(['/', '/privacidad']);
  });

  it('los enlaces del texto son solo https y los relacionados van fuera del markdown', async () => {
    const el = await montar();
    const externos = [...el.querySelectorAll('[data-testid="documento-texto"] a')].map((a) => a.getAttribute('href') ?? '');
    expect(externos.length).toBeGreaterThan(0);
    expect(externos.every((href) => href.startsWith('https://'))).toBe(true);
    const relacionados = el.querySelector('[data-testid="documentos-relacionados"]')!;
    expect([...relacionados.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '/privacidad',
      '/terminos',
      '/derechos-de-autor',
      '/contacto',
    ]);
  });
});
