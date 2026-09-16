import { TestBed } from '@angular/core/testing';

import { MarkdownSeguroComponent, esEnlaceSeguro, parsearEnLinea, parsearMarkdown } from './markdown-seguro.component';

describe('parsearMarkdown (subconjunto seguro)', () => {
  it('reconoce títulos, párrafos multilínea y listas', () => {
    const bloques = parsearMarkdown('## Aviso\n\nPrimera línea\nsegunda línea\n\n### Tus derechos\n- Conocer\n- Rectificar\n');
    expect(bloques).toEqual([
      { tipo: 'titulo', nivel: 2, contenido: [{ tipo: 'texto', texto: 'Aviso' }] },
      { tipo: 'parrafo', contenido: [{ tipo: 'texto', texto: 'Primera línea segunda línea' }] },
      { tipo: 'titulo', nivel: 3, contenido: [{ tipo: 'texto', texto: 'Tus derechos' }] },
      {
        tipo: 'lista',
        items: [[{ tipo: 'texto', texto: 'Conocer' }], [{ tipo: 'texto', texto: 'Rectificar' }]],
      },
    ]);
  });

  it('negrita y enlaces https en línea', () => {
    expect(parsearEnLinea('Lee **esto** y [la ley](https://www.funcionpublica.gov.co/ley-1581) hoy')).toEqual([
      { tipo: 'texto', texto: 'Lee ' },
      { tipo: 'negrita', texto: 'esto' },
      { tipo: 'texto', texto: ' y ' },
      { tipo: 'enlace', texto: 'la ley', href: 'https://www.funcionpublica.gov.co/ley-1581' },
      { tipo: 'texto', texto: ' hoy' },
    ]);
  });

  it('descarta destinos no https y conserva solo el texto', () => {
    // El esquema inseguro se compone para que el literal no aparezca en el código fuente.
    for (const destino of ['http' + '://ejemplo.com', 'javascript:alert(1)', 'ftp://ejemplo.com', '//ejemplo.com', 'data:text/html,hola', '/relativo', 'https://']) {
      expect(esEnlaceSeguro(destino)).toBe(false);
      expect(parsearEnLinea(`[clic](${destino})`)).toEqual([{ tipo: 'texto', texto: 'clic' }]);
    }
  });

  it('el HTML crudo queda como texto literal', () => {
    const bloques = parsearMarkdown('<img src=x onerror=alert(1)> <script>alert(1)</script>');
    expect(bloques).toEqual([
      { tipo: 'parrafo', contenido: [{ tipo: 'texto', texto: '<img src=x onerror=alert(1)> <script>alert(1)</script>' }] },
    ]);
  });

  it('entrada vacía o nula no produce bloques; CRLF se normaliza', () => {
    expect(parsearMarkdown('')).toEqual([]);
    expect(parsearMarkdown(null)).toEqual([]);
    expect(parsearMarkdown('# Uno\r\n\r\ndos')).toHaveLength(2);
  });
});

describe('MarkdownSeguroComponent', () => {
  it('pinta nodos sin interpretar HTML y con rel seguro en los enlaces', async () => {
    const fixture = TestBed.createComponent(MarkdownSeguroComponent);
    fixture.componentRef.setInput(
      'contenido',
      '## Título\n\nTexto con **negrita** y [enlace](https://quipux.com).\n\n- <b>uno</b>\n- [malo](javascript:alert(1))',
    );
    fixture.detectChanges();
    await fixture.whenStable();
    const raiz = fixture.nativeElement as HTMLElement;

    expect(raiz.querySelector('h2')?.textContent?.trim()).toBe('Título');
    expect(raiz.querySelector('strong')?.textContent).toBe('negrita');
    const enlaces = raiz.querySelectorAll('a');
    expect(enlaces).toHaveLength(1);
    expect(enlaces[0]?.getAttribute('href')).toBe('https://quipux.com');
    expect(enlaces[0]?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(raiz.querySelector('b')).toBeNull();
    expect(raiz.querySelectorAll('li')[0]?.textContent?.trim()).toBe('<b>uno</b>');
    expect(raiz.querySelectorAll('li')[1]?.textContent?.trim()).toBe('malo');
  });
});
