import { TestBed } from '@angular/core/testing';

import { CONTACTO_INSTITUCIONAL } from './contacto-institucional';
import { RedesSocialesComponent } from './redes-sociales.component';
import { problemasDeVocabulario, volcarTextoYAtributos } from './vocabulario.fixtures';

async function montar(entradas: Record<string, unknown> = {}) {
  const fixture = TestBed.createComponent(RedesSocialesComponent);
  for (const [nombre, valor] of Object.entries(entradas)) fixture.componentRef.setInput(nombre, valor);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

const normalizar = (texto: string | null | undefined) => (texto ?? '').replace(/\s+/g, ' ').trim();

describe('RedesSocialesComponent (qx-redes-sociales)', () => {
  it('las cuatro redes oficiales de Quipux en orden, con su dirección https:// y su data-testid', async () => {
    const el = await montar();
    const enlaces = [...el.querySelectorAll<HTMLAnchorElement>('a')];
    expect(enlaces.map((a) => [a.getAttribute('data-testid'), a.getAttribute('href')])).toEqual([
      ['red-linkedin', 'https://www.linkedin.com/company/quipux/'],
      ['red-instagram', 'https://www.instagram.com/quipux/'],
      ['red-facebook', 'https://www.facebook.com/Quipux.co/'],
      ['red-x', 'https://x.com/quipux_co'],
    ]);
    expect(el.querySelector('ul')?.getAttribute('data-testid')).toBe('redes-sociales');
    expect(el.querySelectorAll('li')).toHaveLength(4);
  });

  it('cada enlace abre en otra pestaña con rel seguro y un nombre accesible que dice que la cuenta es de Quipux', async () => {
    const el = await montar();
    const enlaces = [...el.querySelectorAll<HTMLAnchorElement>('a')];
    for (const a of enlaces) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(enlaces.map((a) => normalizar(a.textContent))).toEqual([
      'Quipux en LinkedIn (abre en otra pestaña)',
      'Quipux en Instagram (abre en otra pestaña)',
      'Quipux en Facebook (abre en otra pestaña)',
      'Quipux en X (abre en otra pestaña)',
    ]);
    for (const a of enlaces) expect(a.querySelector('.qx-visually-hidden')?.textContent, a.dataset['red']).toMatch(/^Quipux en .+ \(abre en otra pestaña\)$/);
  });

  it('un ícono SVG de línea por red, decorativo, en el espacio de nombres SVG y sin la librería de íconos', async () => {
    const el = await montar();
    const iconos = [...el.querySelectorAll('a svg')];
    expect(iconos).toHaveLength(4);
    for (const svg of iconos) {
      expect(svg).toBeInstanceOf(SVGSVGElement);
      expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('focusable')).toBe('false');
      expect(svg.querySelector('path, rect, circle, line')).toBeInstanceOf(SVGElement);
    }
    expect(el.querySelector('ng-icon')).toBeNull();
    expect(el.querySelector('img')).toBeNull();
  });

  it('sin título, la lista se nombra «Redes sociales de Quipux»; con título, la lista lo usa como nombre', async () => {
    const sin = await montar();
    expect(sin.querySelector('.titulo')).toBeNull();
    expect(sin.querySelector('ul')?.getAttribute('aria-label')).toBe('Redes sociales de Quipux');
    expect(sin.querySelector('ul')?.hasAttribute('aria-labelledby')).toBe(false);

    TestBed.resetTestingModule();
    const con = await montar({ titulo: 'Síguenos en las redes de Quipux', testid: 'pie-redes' });
    const titulo = con.querySelector('.titulo');
    expect(normalizar(titulo?.textContent)).toBe('Síguenos en las redes de Quipux');
    expect(titulo?.id).toBe('pie-redes-titulo');
    const lista = con.querySelector('ul');
    expect(lista?.getAttribute('aria-labelledby')).toBe('pie-redes-titulo');
    expect(lista?.hasAttribute('aria-label')).toBe(false);
    expect(lista?.getAttribute('data-testid')).toBe('pie-redes');
  });

  it('el prefijo cambia el data-testid de cada enlace y la entrada redes limita la lista', async () => {
    const el = await montar({ prefijo: 'contacto-red', redes: CONTACTO_INSTITUCIONAL.redes.slice(0, 2) });
    expect([...el.querySelectorAll('a')].map((a) => a.getAttribute('data-testid'))).toEqual(['contacto-red-linkedin', 'contacto-red-instagram']);
  });

  it('texto y atributos sin vocabulario del motor, jerga técnica ni porcentajes', async () => {
    const el = await montar({ titulo: 'Síguenos en las redes de Quipux' });
    expect(problemasDeVocabulario(volcarTextoYAtributos(el))).toEqual([]);
  });
});
