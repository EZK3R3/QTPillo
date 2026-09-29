import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { DOCUMENTO } from './contenido/terminos';
import { TerminosComponent } from './terminos.component';

describe('TerminosComponent (/terminos)', () => {
  async function montar() {
    TestBed.configureTestingModule({ imports: [TerminosComponent], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(TerminosComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('conserva la pantalla del contrato I8 con el documento como h1 y su versión', async () => {
    const el = await montar();
    expect(el.querySelector('[data-testid="pantalla-terminos"]')).not.toBeNull();
    expect(el.querySelectorAll('h1')).toHaveLength(1);
    expect(el.querySelector('h1')?.textContent?.trim()).toBe(DOCUMENTO.titulo);
    expect(el.querySelector('[data-testid="documento-legal"]')?.getAttribute('data-documento')).toBe('terminos');
    expect(el.querySelector('[data-testid="documento-version"]')?.textContent?.trim()).toBe(DOCUMENTO.version);
    expect(el.querySelectorAll('[data-testid="documento-esencial"] li')).toHaveLength(DOCUMENTO.esencial.length);
  });

  it('los documentos relacionados son enlaces internos fuera del markdown', async () => {
    const el = await montar();
    const relacionados = el.querySelector('[data-testid="documentos-relacionados"]')!;
    expect(relacionados.closest('[data-testid="documento-texto"]')).toBeNull();
    expect([...relacionados.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '/privacidad/politica',
      '/derechos-de-autor',
      '/privacidad',
      '/contacto',
    ]);
  });
});
