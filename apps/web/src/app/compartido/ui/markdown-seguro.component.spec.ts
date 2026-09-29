import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';

import {
  MarkdownSeguroComponent,
  anclasDeTitulos,
  esEnlaceSeguro,
  esSoloEnlace,
  parsearEnLinea,
  parsearMarkdown,
  politicaHttps,
  slugAncla,
  textoPlano,
  type PoliticaEnlaces,
} from './markdown-seguro.component';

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

describe('elementos de lista que son solo un enlace (objetivo táctil de 44 px)', () => {
  it('esSoloEnlace: un único enlace seguro; texto, negrita, mezcla o enlace descartado no cuentan', () => {
    expect(esSoloEnlace(parsearEnLinea('[SIC](https://www.sic.gov.co/)'))).toBe(true);
    expect(esSoloEnlace(parsearEnLinea('Lee la [ley](https://www.sic.gov.co/) hoy'))).toBe(false);
    expect(esSoloEnlace(parsearEnLinea('[uno](https://a.co/) [dos](https://b.co/)'))).toBe(false);
    expect(esSoloEnlace(parsearEnLinea('**Solo negrita**'))).toBe(false);
    expect(esSoloEnlace(parsearEnLinea('[malo](javascript:alert(1))'))).toBe(false);
    expect(esSoloEnlace([])).toBe(false);
  });

  it('solo ese <li> lleva la clase solo-enlace; el enlace en medio de una frase sigue en línea', async () => {
    const fixture = TestBed.createComponent(MarkdownSeguroComponent);
    fixture.componentRef.setInput(
      'contenido',
      '- [Superintendencia de Industria y Comercio](https://www.sic.gov.co/)\n- Consulta la [SIC](https://www.sic.gov.co/) primero\n- Texto sin enlace',
    );
    fixture.detectChanges();
    await fixture.whenStable();
    const items = [...(fixture.nativeElement as HTMLElement).querySelectorAll('li')];
    expect(items.map((li) => li.classList.contains('solo-enlace'))).toEqual([true, false, false]);
    expect(items[0]?.querySelector('a')?.getAttribute('href')).toBe('https://www.sic.gov.co/');
    expect(items[2]?.hasAttribute('class')).toBe(false);
  });
});

describe('anclas de los títulos (opcionales)', () => {
  it('textoPlano une el texto visible de negritas y enlaces', () => {
    expect(textoPlano(parsearEnLinea('Tus **derechos** y la [ley](https://www.funcionpublica.gov.co/ley-1581) '))).toBe('Tus derechos y la ley');
  });

  it('slugAncla: minúsculas sin tildes, solo letras, números y guiones, estable y acotado', () => {
    expect(slugAncla('¿Qué datos tratamos y para qué?')).toBe('que-datos-tratamos-y-para-que');
    expect(slugAncla('Consultas (10 + 5 días hábiles)')).toBe('consultas-10-5-dias-habiles');
    expect(slugAncla('Ñandú Über')).toBe('nandu-uber');
    expect(slugAncla('¡¿…?!')).toBe('seccion');
    expect(slugAncla('')).toBe('seccion');
    // El corte a 60 cae justo después de un guion: se recorta para no terminar en guion.
    const largo = slugAncla(`${'abcde '.repeat(12)}final`);
    expect(largo).toBe(Array(10).fill('abcde').join('-'));
    expect(largo.length).toBe(59);
    expect(slugAncla('¿Qué datos tratamos y para qué?')).toBe(slugAncla('¿Qué datos tratamos y para qué?'));
  });

  it('anclasDeTitulos: id por título con el prefijo, null en lo demás y únicos aunque se repitan', () => {
    const bloques = parsearMarkdown('## Alcance\n\nTexto\n\n### Alcance\n\n- uno\n\n## Alcance 2\n\n## **Alcance**');
    expect(anclasDeTitulos(bloques, 'Términos')).toEqual([
      'terminos-alcance',
      null,
      'terminos-alcance-2',
      null,
      // «Alcance 2» ya estaba tomado por la repetición anterior: toma el siguiente libre.
      'terminos-alcance-2-2',
      'terminos-alcance-3',
    ]);
    expect(anclasDeTitulos(parsearMarkdown('Solo texto'), 'x')).toEqual([null]);
  });

  it('sin prefijoAnclas la salida es la de siempre: títulos sin id ni tabindex', async () => {
    const fixture = TestBed.createComponent(MarkdownSeguroComponent);
    fixture.componentRef.setInput('contenido', '## Uno\n\nTexto\n\n### Dos');
    fixture.detectChanges();
    await fixture.whenStable();
    const raiz = fixture.nativeElement as HTMLElement;
    for (const titulo of raiz.querySelectorAll('h2, h3')) {
      expect([...titulo.attributes].map((a) => a.name).filter((n) => !n.startsWith('_ngcontent'))).toEqual([]);
    }
    fixture.componentRef.setInput('prefijoAnclas', '');
    fixture.detectChanges();
    expect(raiz.querySelector('[id], [tabindex]')).toBeNull();
  });

  it('con prefijoAnclas cada h2 y h3 lleva su id y tabindex="-1"; lo demás no cambia', async () => {
    const md = '## Uno\n\nTexto con **negrita**.\n\n### Dos\n\n- punto';
    const sin = TestBed.createComponent(MarkdownSeguroComponent);
    sin.componentRef.setInput('contenido', md);
    sin.detectChanges();
    const con = TestBed.createComponent(MarkdownSeguroComponent);
    con.componentRef.setInput('contenido', md);
    con.componentRef.setInput('prefijoAnclas', 'politica-privacidad');
    con.detectChanges();
    await con.whenStable();
    const raiz = con.nativeElement as HTMLElement;
    expect(raiz.querySelector('h2')?.id).toBe('politica-privacidad-uno');
    expect(raiz.querySelector('h3')?.id).toBe('politica-privacidad-dos');
    expect([...raiz.querySelectorAll('h2, h3')].map((t) => t.getAttribute('tabindex'))).toEqual(['-1', '-1']);
    expect(raiz.querySelectorAll('[id]')).toHaveLength(2);
    // Quitados id y tabindex, el HTML es idéntico al de la versión sin anclas.
    for (const titulo of raiz.querySelectorAll('h2, h3')) {
      titulo.removeAttribute('id');
      titulo.removeAttribute('tabindex');
    }
    expect(raiz.innerHTML).toBe((sin.nativeElement as HTMLElement).innerHTML);
  });
});

describe('opciones del parser (política de enlaces y listas numeradas)', () => {
  /** Política de ejemplo: `/ruta` permitida → router; `https://sic.gov.co/…` → externo; todo lo demás, texto. */
  const politica: PoliticaEnlaces = (destino) => {
    if (destino === '/verificar' || destino === '/como-funciona') return { tipo: 'ruta', ruta: destino };
    if (destino.startsWith('https://www.sic.gov.co/')) return { tipo: 'enlace', href: destino };
    return null;
  };

  it('sin opciones, «1.» sigue siendo texto de párrafo y las rutas relativas quedan planas (comportamiento de siempre)', () => {
    expect(parsearMarkdown('1. Uno\n2. Dos')).toEqual([{ tipo: 'parrafo', contenido: [{ tipo: 'texto', texto: '1. Uno 2. Dos' }] }]);
    expect(parsearEnLinea('[ver](/verificar)')).toEqual([{ tipo: 'texto', texto: 'ver' }]);
    expect(politicaHttps('https://quipux.com')).toEqual({ tipo: 'enlace', href: 'https://quipux.com' });
    expect(politicaHttps('/verificar')).toBeNull();
  });

  it('la política decide: ruta interna, externo de la lista blanca o texto plano', () => {
    expect(parsearEnLinea('[Verificar](/verificar), [SIC](https://www.sic.gov.co/x), [otro](https://evil.test) y [panel](/backoffice)', politica)).toEqual([
      { tipo: 'ruta', texto: 'Verificar', ruta: '/verificar' },
      { tipo: 'texto', texto: ', ' },
      { tipo: 'enlace', texto: 'SIC', href: 'https://www.sic.gov.co/x' },
      { tipo: 'texto', texto: ', otro y panel' },
    ]);
    expect(esSoloEnlace(parsearEnLinea('[Verificar](/verificar)', politica))).toBe(true);
    expect(textoPlano(parsearEnLinea('Ve a [Verificar](/verificar)', politica))).toBe('Ve a Verificar');
  });

  it('listas numeradas: <ol> con su inicio; cambiar de viñetas a números cierra la lista', () => {
    const bloques = parsearMarkdown('Pasos:\n1. Abre\n2) Toma la foto\n- Nota\n\n3. Envía', { listasNumeradas: true, enlaces: politica });
    expect(bloques).toEqual([
      { tipo: 'parrafo', contenido: [{ tipo: 'texto', texto: 'Pasos:' }] },
      { tipo: 'lista', ordenada: true, inicio: 1, items: [[{ tipo: 'texto', texto: 'Abre' }], [{ tipo: 'texto', texto: 'Toma la foto' }]] },
      { tipo: 'lista', items: [[{ tipo: 'texto', texto: 'Nota' }]] },
      { tipo: 'lista', ordenada: true, inicio: 3, items: [[{ tipo: 'texto', texto: 'Envía' }]] },
    ]);
    expect(parsearMarkdown('- a\n1. b', { listasNumeradas: true })).toEqual([
      { tipo: 'lista', items: [[{ tipo: 'texto', texto: 'a' }]] },
      { tipo: 'lista', ordenada: true, inicio: 1, items: [[{ tipo: 'texto', texto: 'b' }]] },
    ]);
    // Los títulos también pasan por la política.
    expect(parsearMarkdown('## [Ir](/verificar)', { enlaces: politica })).toEqual([
      { tipo: 'titulo', nivel: 2, contenido: [{ tipo: 'ruta', texto: 'Ir', ruta: '/verificar' }] },
    ]);
  });
});

describe('MarkdownSeguroComponent: texto en línea', () => {
  it('el texto junto a una negrita o un enlace no arrastra espacios de la plantilla', async () => {
    const fixture = TestBed.createComponent(MarkdownSeguroComponent);
    fixture.componentRef.setInput('contenido', '**Sí**, hoy aplica: lee [la guía](https://quipux.com).');
    fixture.detectChanges();
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).querySelector('p')?.textContent).toBe('Sí, hoy aplica: lee la guía.');
  });
});

describe('MarkdownSeguroComponent con opciones', () => {
  @Component({ selector: 'qx-vacia-md', template: '' })
  class VaciaComponent {}

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', component: VaciaComponent }])] });
  });

  it('pinta la ruta interna con routerLink (sin target) y avisa al pulsarla; ol con start; testid configurable', async () => {
    const fixture = TestBed.createComponent(MarkdownSeguroComponent);
    const politica: PoliticaEnlaces = (d) => (d === '/verificar' ? { tipo: 'ruta', ruta: d } : politicaHttps(d));
    fixture.componentRef.setInput('contenido', 'Ve a [Verificar](/verificar) o [SIC](https://www.sic.gov.co/).\n\n3. Tres\n4. Cuatro\n\n1. Uno');
    fixture.componentRef.setInput('politicaEnlaces', politica);
    fixture.componentRef.setInput('listasNumeradas', true);
    fixture.componentRef.setInput('testid', 'asistente-respuesta-md');
    const seguidas: string[] = [];
    fixture.componentInstance.rutaSeguida.subscribe((ruta) => seguidas.push(ruta));
    fixture.detectChanges();
    await fixture.whenStable();
    const raiz = fixture.nativeElement as HTMLElement;
    expect(raiz.querySelector('[data-testid="asistente-respuesta-md"]')).not.toBeNull();
    expect(raiz.querySelector('[data-testid="markdown"]')).toBeNull();
    const [interno, externo] = [...raiz.querySelectorAll('a')];
    expect(interno?.getAttribute('href')).toBe('/verificar');
    expect(interno?.hasAttribute('target')).toBe(false);
    expect(externo?.getAttribute('target')).toBe('_blank');
    const listas = [...raiz.querySelectorAll('ol')];
    expect(listas.map((ol) => ol.getAttribute('start'))).toEqual(['3', null]);
    expect(raiz.querySelector('ul')).toBeNull();
    interno?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    await fixture.whenStable();
    expect(seguidas).toEqual(['/verificar']);
    expect(TestBed.inject(Router).url).toBe('/verificar');
  });
});
