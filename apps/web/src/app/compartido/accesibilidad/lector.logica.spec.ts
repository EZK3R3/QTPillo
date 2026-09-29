import {
  MAXIMO_FRASE,
  MAXIMO_SELECCION,
  MINIMO_PARTIR,
  elegirVoz,
  esAndroid,
  partirEnDos,
  planLectura,
  textoDeSeleccion,
  textoLegible,
  tramosDeTexto,
  trocear,
  vozDispositivoFiable,
  type SeleccionLeible,
  type VozSintesis,
} from './lector.logica';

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

describe('vozDispositivoFiable y esAndroid (DA-75)', () => {
  it('fiable = voz local es-* y no Android: la lista de Chrome para Android engaña (idiomas, no voces)', () => {
    const engañosa = [voz('es_US'), voz('es_ES'), voz('en_US')];
    expect(vozDispositivoFiable(engañosa, true)).toBe(false);
    expect(vozDispositivoFiable(engañosa, false)).toBe(true);
    expect(vozDispositivoFiable([voz('es-CO', false)], false)).toBe(false);
    expect(vozDispositivoFiable([], false)).toBe(false);
  });

  it('reconoce Android por la plataforma o por el agente de usuario', () => {
    expect(esAndroid('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36')).toBe(true);
    expect(esAndroid('Mozilla/5.0 (X11; Linux x86_64)', 'Android')).toBe(true);
    expect(esAndroid('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe(false);
    expect(esAndroid('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Windows')).toBe(false);
    expect(esAndroid('')).toBe(false);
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

  it('descarta las frases sin letras ni dígitos (separadores sueltos)', () => {
    expect(trocear('Inicio. — · | ... Fin 2.')).toEqual(['Inicio.', 'Fin 2.']);
    expect(trocear('• ·')).toEqual([]);
  });
});

describe('partirEnDos (422 lectura_demasiado_larga de la voz de QTPillo)', () => {
  it('prefiere el final de oración más cercano a la mitad, luego la coma y luego el espacio', () => {
    expect(partirEnDos('Tu reporte llegó al centro de control. Una persona lo revisa y decide pronto.')).toEqual([
      'Tu reporte llegó al centro de control.',
      'Una persona lo revisa y decide pronto.',
    ]);
    expect(partirEnDos('El valor del comparendo es alto, un millón doscientos mil pesos exactos')).toEqual([
      'El valor del comparendo es alto,',
      'un millón doscientos mil pesos exactos',
    ]);
    const [a, b] = partirEnDos('uno dos tres cuatro cinco seis siete ocho nueve diez once doce')!;
    expect(`${a} ${b}`).toBe('uno dos tres cuatro cinco seis siete ocho nueve diez once doce');
    expect(Math.abs(a.length - b.length)).toBeLessThanOrEqual(6);
  });

  it('un corte que deja una parte por debajo del mínimo no sirve; sin cortes, por la mitad; muy corta, null', () => {
    const [a, b] = partirEnDos(`Sí. ${'palabra '.repeat(8).trim()}`)!;
    expect(a.length).toBeGreaterThanOrEqual(MINIMO_PARTIR);
    expect(b.length).toBeGreaterThanOrEqual(MINIMO_PARTIR);
    expect(partirEnDos('a'.repeat(50))).toEqual(['a'.repeat(25), 'a'.repeat(25)]);
    expect(partirEnDos('Frase corta de treinta y nueve letras.')).toBeNull();
    expect(partirEnDos('Una frase de veinte.', 5)).toEqual(['Una frase', 'de veinte.']);
  });
});

describe('planLectura: tramos visibles por bloque visual y en orden', () => {
  function main(html: string, padre?: HTMLElement): HTMLElement {
    const el = document.createElement('main');
    el.innerHTML = html;
    (padre ?? document.body).appendChild(el);
    return el;
  }
  const todoVisible = (): boolean => true;
  const textos = (raiz: Element, esVisible: (el: Element) => boolean = todoVisible) => planLectura(raiz, esVisible).map((b) => b.frases.join(' '));
  afterEach(() => document.body.replaceChildren());

  it('regresión del diálogo de la CDK: un ancestro aria-hidden de la raíz (qx-root) no vacía el plan', () => {
    const raizApp = document.createElement('qx-root');
    raizApp.setAttribute('aria-hidden', 'true');
    document.body.appendChild(raizApp);
    const raiz = main('<h1>Mis reportes</h1><p>Primera frase.</p><p aria-hidden="true">Decorativo</p>', raizApp);
    expect(textos(raiz)).toEqual(['Mis reportes', 'Primera frase.']);
  });

  it('lee también div, span, botones, h4-h6, label, figcaption y el alt de las imágenes', () => {
    const raiz = main(`
      <h1>Título</h1>
      <div>Texto en un div.</div>
      <div><span>Uno</span><span>dos</span> <strong>tres</strong></div>
      <h4>Encabezado cuatro</h4><h5>Cinco</h5><h6>Seis</h6>
      <label>Etiqueta</label>
      <p>Pulsa <button type="button">Enviar</button><button type="button">Cancelar</button> para seguir.</p>
      <figure><img src="x.png" alt="Foto del vehículo"><figcaption>Pie de foto</figcaption></figure>
      <p>Logo <img src="y.png" alt=""> sin texto <span role="img" aria-label="aprobado">✓</span> listo.</p>
      <ul><li><p>Dentro de un elemento de lista.</p></li><li>Segundo.</li></ul>
      <dl><dt>Término</dt><dd>Definición.</dd></dl>
      <table><caption>Tabla</caption><tbody><tr><th>Col</th><td>Dato</td></tr></tbody></table>
    `);
    expect(textos(raiz)).toEqual([
      'Título',
      'Texto en un div.',
      'Unodos tres',
      'Encabezado cuatro',
      'Cinco',
      'Seis',
      'Etiqueta',
      'Pulsa Enviar Cancelar para seguir.',
      'Foto del vehículo',
      'Pie de foto',
      'Logo sin texto aprobado listo.',
      'Dentro de un elemento de lista.',
      'Segundo.',
      'Término',
      'Definición.',
      'Tabla',
      'Col',
      'Dato',
    ]);
  });

  it('con un bloque dentro de otro, el texto de antes y el de después son tramos distintos y en orden', () => {
    const raiz = main('<section>Antes del hijo <div>Hijo <p>Nieto</p> cola del hijo</div> después del hijo</section>');
    const plan = planLectura(raiz, todoVisible);
    expect(plan.map((b) => [b.elemento.tagName, b.frases.join(' ')])).toEqual([
      ['SECTION', 'Antes del hijo'],
      ['DIV', 'Hijo'],
      ['P', 'Nieto'],
      ['DIV', 'cola del hijo'],
      ['SECTION', 'después del hijo'],
    ]);
  });

  it('los hijos de flex y grid cuentan como bloques; los de inline-flex siguen en la línea', () => {
    const raiz = main(`
      <div style="display: flex"><span>Estado:</span><strong>En revisión</strong></div>
      <div style="display: grid">Suelto<em>Celda</em></div>
      <p>Mira <a style="display: inline-flex"><span>el detalle</span></a> aquí.</p>
    `);
    expect(textos(raiz)).toEqual(['Estado:', 'En revisión', 'Suelto', 'Celda', 'Mira el detalle aquí.']);
  });

  it('<br> separa palabras; display: contents es transparente', () => {
    const raiz = main('<p>Calle 10<br>Medellín</p><div style="display: contents"><span>Dentro</span></div>');
    expect(textos(raiz)).toEqual(['Calle 10 Medellín', 'Dentro']);
  });

  it('omite lo oculto, lo decorativo, lo marcado data-no-leer, los controles y lo que no es visible', () => {
    const raiz = main(`
      <h1 class="qx-visually-hidden">Solo para lectores de pantalla</h1>
      <p aria-hidden="true">Decorativo</p>
      <div hidden><p>Oculto</p></div>
      <div inert><p>Inerte</p></div>
      <div data-no-leer><p>Panel</p></div>
      <p style="display: none">Sin caja</p>
      <p>Visible <span aria-hidden="true">(icono)</span><svg><text>svg</text></svg>con   espacios.</p>
      <p class="invisible">Con visibility hidden</p>
      <p>Campo <input value="secreto"><textarea>borrador</textarea><select><option>Opción</option></select> fin.</p>
      <script>no();</script><style>p{}</style><template><p>Plantilla</p></template><noscript>Sin JS</noscript>
      <canvas>lienzo</canvas><video>video</video><audio>audio</audio><iframe>marco</iframe>
      <p>   </p>
      <p>— · —</p>
    `);
    const plan = planLectura(raiz, (el) => !el.classList.contains('invisible'));
    expect(plan.map((b) => b.frases.join(' '))).toEqual(['Visible con espacios.', 'Campo fin.']);
  });

  it('una imagen o un texto no visibles no se leen', () => {
    const raiz = main('<p><span class="invisible">Oculto</span> Visible <img class="invisible" alt="foto oculta"></p>');
    expect(textos(raiz, (el) => !el.classList.contains('invisible'))).toEqual(['Visible']);
  });

  it('sin estilo calculado (display vacío) usa el display por defecto de la etiqueta', () => {
    const raiz = main('<div>Uno<span>dos</span><button>tres</button><p>cuatro</p><x-y>cinco</x-y></div>');
    const plan = planLectura(raiz, todoVisible, { display: () => '' });
    expect(plan.map((b) => [b.elemento.tagName, b.frases.join(' ')])).toEqual([
      ['DIV', 'Unodos tres'],
      ['P', 'cuatro'],
      ['DIV', 'cinco'],
    ]);
  });

  it('cada tramo se parte con el máximo pedido y el texto directo de la raíz es su propio tramo', () => {
    const raiz = main(`Suelto en main. <p>${'Una frase bastante larga, con varias partes, para partir. '.repeat(3)}</p>`);
    const plan = planLectura(raiz, todoVisible, { maximo: 40 });
    expect(plan[0]).toMatchObject({ elemento: raiz, frases: ['Suelto en main.'] });
    expect(plan[1]!.frases.every((f) => f.length <= 40)).toBe(true);
  });

  it('textoLegible une los tramos; tramosDeTexto de una raíz flex blockifica sus hijos', () => {
    const raiz = main('<p>Uno <b>dos</b></p><p>tres</p>');
    expect(textoLegible(raiz)).toBe('Uno dos tres');
    const flex = document.createElement('div');
    flex.style.display = 'flex';
    flex.innerHTML = '<span>a</span><span>b</span>';
    document.body.appendChild(flex);
    expect(tramosDeTexto(flex, todoVisible).map((t) => t.texto)).toEqual(['a', 'b']);
  });
});

describe('textoDeSeleccion', () => {
  afterEach(() => document.body.replaceChildren());

  function seleccion(texto: string, nodo: Node, extra: Partial<SeleccionLeible> = {}): SeleccionLeible {
    return { isCollapsed: false, rangeCount: 1, anchorNode: nodo, focusNode: nodo, toString: () => texto, ...extra };
  }

  it('vacío sin selección, colapsada o sin rangos', () => {
    const p = document.createElement('p');
    expect(textoDeSeleccion(null)).toBe('');
    expect(textoDeSeleccion(undefined)).toBe('');
    expect(textoDeSeleccion(seleccion('Hola', p, { isCollapsed: true }))).toBe('');
    expect(textoDeSeleccion(seleccion('Hola', p, { rangeCount: 0 }))).toBe('');
  });

  it('normaliza los espacios de una selección real del documento', () => {
    document.body.innerHTML = '<main><p id="a">Tu reporte   está\n en revisión.</p></main>';
    const rango = document.createRange();
    rango.selectNodeContents(document.getElementById('a')!);
    const sel = document.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(rango);
    expect(textoDeSeleccion(sel, document.body)).toBe('Tu reporte está en revisión.');
    sel.removeAllRanges();
  });

  it('vacío si toca un campo editable, una contraseña o algo marcado data-no-leer', () => {
    document.body.innerHTML = `
      <p id="libre">Libre</p>
      <div contenteditable="true"><span id="editable">Editable</span></div>
      <div contenteditable="false"><span id="fijo">Fijo</span></div>
      <input id="clave" type="password" value="secreto">
      <div data-no-leer><span id="barra">Leyendo la página</span></div>
      <section id="comun"><p id="a">A</p><p id="b">B</p></section>
    `;
    const $ = (id: string) => document.getElementById(id)!;
    expect(textoDeSeleccion(seleccion('Editable', $('editable').firstChild!))).toBe('');
    expect(textoDeSeleccion(seleccion('Fijo', $('fijo').firstChild!))).toBe('Fijo');
    expect(textoDeSeleccion(seleccion('secreto', $('libre')), $('clave'))).toBe('');
    expect(textoDeSeleccion(seleccion('Leyendo', $('libre'), { focusNode: $('barra').firstChild }))).toBe('');
    $('comun').setAttribute('data-no-leer', '');
    const conRango = seleccion('A B', $('a'), { focusNode: $('b'), getRangeAt: () => ({ commonAncestorContainer: $('comun') }) });
    expect(textoDeSeleccion(conRango)).toBe('');
    // El foco en un botón de la barra no impide leer una selección de la página.
    expect(textoDeSeleccion(seleccion('Libre', $('libre')), $('barra'))).toBe('Libre');
  });

  it('el foco en una casilla, una opción o un botón no impide leer; en un campo de texto o una contraseña, sí', () => {
    document.body.innerHTML = `
      <p id="libre">Texto de la página</p>
      <input id="casilla" type="checkbox"><input id="opcion" type="RADIO"><input id="rango" type="range">
      <input id="boton" type="button" value="Ir"><input id="enviar" type="submit"><input id="color" type="color">
      <input id="texto" type="text"><input id="busqueda" type="search"><input id="correo" type="email">
      <input id="numero" type="number"><input id="fecha" type="date"><input id="sin-tipo"><input id="clave" type="password">
      <textarea id="area"></textarea><select id="lista"><option>Uno</option></select>
    `;
    const $ = (id: string) => document.getElementById(id)!;
    const sel = seleccion('Texto de la página', $('libre').firstChild!);
    for (const id of ['casilla', 'opcion', 'rango', 'boton', 'enviar', 'color']) expect(textoDeSeleccion(sel, $(id)), id).toBe('Texto de la página');
    for (const id of ['texto', 'busqueda', 'correo', 'numero', 'fecha', 'sin-tipo', 'clave', 'area', 'lista']) expect(textoDeSeleccion(sel, $(id)), id).toBe('');
    // Una selección que toca un campo de texto tampoco se lee; una que toca una casilla, sí.
    expect(textoDeSeleccion(seleccion('x', $('libre'), { focusNode: $('texto') }))).toBe('');
    expect(textoDeSeleccion(seleccion('Texto de la página', $('libre'), { focusNode: $('casilla') }))).toBe('Texto de la página');
  });

  it('corta en MAXIMO_SELECCION caracteres', () => {
    const p = document.createElement('p');
    const largo = textoDeSeleccion(seleccion('palabra '.repeat(4000), p));
    expect(MAXIMO_SELECCION).toBe(20_000);
    expect(largo.length).toBeLessThanOrEqual(MAXIMO_SELECCION);
    expect(largo.endsWith(' ')).toBe(false);
  });
});
