import { MAXIMO_FRASE, elegirVoz, planLectura, textoLegible, trocear, type VozSintesis } from './lector.logica';

const voz = (lang: string, localService = true, name = `Voz ${lang}`): VozSintesis => ({ name, lang, localService });

describe('elegirVoz (R3.7, R3.8)', () => {
  it('solo voces locales en español: una remota nunca se elige aunque sea es-CO', () => {
    expect(elegirVoz([voz('es-CO', false), voz('en-US'), voz('pt-BR')])).toBeNull();
    expect(elegirVoz([])).toBeNull();
    expect(elegirVoz([voz('es-CO', false), voz('es-ES')])?.lang).toBe('es-ES');
  });

  it('prefiere es-CO, luego es-419, es-US, es-MX, es-ES y después cualquier otra variante', () => {
    const todas = [voz('es-AR'), voz('es-ES'), voz('es-MX'), voz('es-US'), voz('es-419'), voz('es-CO')];
    expect(elegirVoz(todas)?.lang).toBe('es-CO');
    expect(elegirVoz(todas.slice(0, 5))?.lang).toBe('es-419');
    expect(elegirVoz(todas.slice(0, 4))?.lang).toBe('es-US');
    expect(elegirVoz(todas.slice(0, 3))?.lang).toBe('es-MX');
    expect(elegirVoz(todas.slice(0, 2))?.lang).toBe('es-ES');
    expect(elegirVoz(todas.slice(0, 1))?.lang).toBe('es-AR');
  });

  it('acepta las formas de Android (es_CO) y el idioma sin región; el orden original desempata', () => {
    expect(elegirVoz([voz('es_US'), voz('es_CO')])?.lang).toBe('es_CO');
    expect(elegirVoz([voz('es')])?.lang).toBe('es');
    expect(elegirVoz([voz('es-CO', true, 'Primera'), voz('es-CO', true, 'Segunda')])?.name).toBe('Primera');
    expect(elegirVoz([voz('eus-ES'), voz('est')])).toBeNull();
  });
});

describe('trocear (≤ 200 caracteres por frase)', () => {
  it('parte por final de oración y colapsa espacios', () => {
    expect(trocear('  Hola.   ¿Tienes pico y placa?  Sí!  Uno; dos: tres…  cuatro  ')).toEqual([
      'Hola.',
      '¿Tienes pico y placa?',
      'Sí!',
      'Uno;',
      'dos:',
      'tres…',
      'cuatro',
    ]);
    expect(trocear('   ')).toEqual([]);
    expect(MAXIMO_FRASE).toBe(200);
  });

  it('una oración larga se parte por comas y, si no alcanza, por palabras, sin pasar del máximo', () => {
    const larga = Array.from({ length: 30 }, (_, i) => `parte número ${i + 1} de la oración`).join(', ') + '.';
    const frases = trocear(larga);
    expect(frases.length).toBeGreaterThan(1);
    expect(frases.every((f) => f.length <= MAXIMO_FRASE)).toBe(true);
    expect(frases.join(' ')).toBe(larga);

    const sinComas = Array.from({ length: 80 }, () => 'palabra').join(' ');
    const porPalabras = trocear(sinComas, 50);
    expect(porPalabras.every((f) => f.length <= 50 && !f.startsWith(' ') && !f.endsWith(' '))).toBe(true);
    expect(porPalabras.join(' ')).toBe(sinComas);
  });

  it('una palabra más larga que el máximo (una huella) se corta en trozos', () => {
    expect(trocear('a'.repeat(130), 50)).toEqual(['a'.repeat(50), 'a'.repeat(50), 'a'.repeat(30)]);
    expect(trocear(`Huella ${'b'.repeat(60)} fin.`, 50)).toEqual(['Huella', 'b'.repeat(50), 'b'.repeat(10), 'fin.']);
  });
});

describe('textoLegible y planLectura (omite lo oculto)', () => {
  function main(html: string): HTMLElement {
    const el = document.createElement('main');
    el.innerHTML = html;
    return el;
  }
  const todoVisible = () => true;

  it('lee h1-h3, párrafos, listas, definiciones y tablas en orden, una vez cada bloque', () => {
    const raiz = main(`
      <h1>Título</h1>
      <p>Primer párrafo.</p>
      <ul><li><p>Dentro de un elemento de lista.</p></li><li>Segundo.</li></ul>
      <dl><dt>Término</dt><dd>Definición.</dd></dl>
      <table><caption>Tabla</caption><tr><th>Col</th><td>Dato</td></tr></table>
      <div>Un div suelto no es un bloque.</div>
    `);
    const plan = planLectura(raiz, todoVisible);
    expect(plan.map((b) => b.elemento.tagName)).toEqual(['H1', 'P', 'LI', 'LI', 'DT', 'DD', 'CAPTION', 'TH', 'TD']);
    expect(plan[2]!.frases).toEqual(['Dentro de un elemento de lista.']);
  });

  it('omite lo oculto, lo decorativo, lo solo para lectores de pantalla y lo que no es visible', () => {
    const raiz = main(`
      <h1 class="qx-visually-hidden">Solo para lectores de pantalla</h1>
      <p aria-hidden="true">Decorativo</p>
      <div hidden><p>Oculto</p></div>
      <p>Visible <span aria-hidden="true">(icono)</span><svg><text>svg</text></svg>con   espacios.</p>
      <p class="invisible">Con display none</p>
      <p>   </p>
    `);
    const plan = planLectura(raiz, (el) => !el.classList.contains('invisible'));
    expect(plan).toHaveLength(1);
    expect(plan[0]!.frases).toEqual(['Visible con espacios.']);
    expect(textoLegible(raiz.querySelectorAll('p')[2]!)).toBe('Visible con espacios.');
  });

  it('cada bloque se parte con el máximo pedido', () => {
    const raiz = main(`<p>${'Una frase bastante larga, con varias partes, para partir. '.repeat(3)}</p>`);
    const [bloque] = planLectura(raiz, todoVisible, 40);
    expect(bloque!.frases.every((f) => f.length <= 40)).toBe(true);
  });
});
