/**
 * Lógica pura de la lectura en voz alta: qué voz del dispositivo se usa y si es fiable, cómo se parte el texto, qué
 * se lee de la página (en orden y por bloque visual) y qué texto de una selección se puede leer.
 */

/** Lo que el lector usa de `SpeechSynthesisVoice`. */
export interface VozSintesis {
  readonly name: string;
  readonly lang: string;
  readonly localService: boolean;
}

/** Acentos del español en orden de preferencia; después, cualquier otra variante `es-*`. */
export const PREFERENCIA_IDIOMAS: readonly string[] = ['es-co', 'es-419', 'es-us', 'es-mx', 'es-es'];

/** Chrome corta los enunciados largos: ninguna frase pasa de 200 caracteres (la API de voz admite hasta 300). */
export const MAXIMO_FRASE = 200;

/** Tope de una selección que se lee (una página larga seleccionada entera). */
export const MAXIMO_SELECCION = 20_000;

/**
 * Lo que nunca se lee, ni ello ni su contenido: oculto para todos, solo para lectores de pantalla, decorativo, marcado
 * `data-no-leer` (el panel de ajustes y la barra del lector) o un control de formulario (su valor no se lee). El
 * `aria-hidden="true"` se mira aparte y solo dentro de la raíz: el diálogo de la CDK lo pone en `qx-root` al abrirse.
 */
const EXCLUIDO = [
  '[hidden]',
  '[inert]',
  '[data-no-leer]',
  '.qx-visually-hidden',
  '.cdk-visually-hidden',
  'script',
  'style',
  'template',
  'svg',
  'math',
  'noscript',
  'canvas',
  'video',
  'audio',
  'iframe',
  'object',
  'embed',
  'input',
  'textarea',
  'select',
  'option',
].join(', ');

/** `input` que no son de texto: casillas, opciones, botones, deslizadores, color, archivo, imagen y ocultos. */
const INPUT_NO_TEXTO = ['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image', 'hidden'];
/**
 * Campos editables de texto (text, search, email, url, tel, password, number, date…, `textarea`, `select` y
 * `[contenteditable]`): lo que se selecciona en ellos no se lee, y las contraseñas nunca. El foco en una casilla, una
 * opción o un botón (el interruptor del panel, por ejemplo) no impide leer la selección de la página.
 */
const EDITABLE = [
  `input${INPUT_NO_TEXTO.map((tipo) => `:not([type="${tipo}" i])`).join('')}`,
  'textarea',
  'select',
  '[contenteditable]:not([contenteditable="false"])',
].join(', ');
/** Donde una selección no se lee: campos editables y lo marcado `data-no-leer`. */
const SELECCION_NO_LEIBLE = `${EDITABLE}, [data-no-leer]`;

const normalizarIdioma = (idioma: string): string => idioma.trim().replace('_', '-').toLowerCase();
const esEspanol = (idioma: string): boolean => /^es(-|$)/.test(normalizarIdioma(idioma));
const colapsar = (texto: string): string => texto.replace(/\s+/g, ' ').trim();

/** La mejor voz local en español (es-CO primero) o `null` si no hay ninguna. Nunca una voz remota. */
export function elegirVoz<V extends VozSintesis>(voces: readonly V[]): V | null {
  const rango = (voz: V): number => {
    const posicion = PREFERENCIA_IDIOMAS.indexOf(normalizarIdioma(voz.lang));
    return posicion < 0 ? PREFERENCIA_IDIOMAS.length : posicion;
  };
  const candidatas = voces.filter((voz) => voz.localService === true && esEspanol(voz.lang));
  return [...candidatas].sort((a, b) => rango(a) - rango(b))[0] ?? null;
}

/**
 * true si la voz del dispositivo es fiable: hay una voz local es-* y no es Android. Chrome para Android lista idiomas
 * (`es_US`) y no voces instaladas: si falta el paquete de voz, lee el español con voz inglesa sin avisar.
 */
export function vozDispositivoFiable(voces: readonly VozSintesis[], esAndroid: boolean): boolean {
  return !esAndroid && elegirVoz(voces) !== null;
}

/** Android por `userAgentData.platform` o por el agente de usuario. */
export function esAndroid(agente: string, plataforma?: string | null): boolean {
  return plataforma === 'Android' || /\bAndroid\b/i.test(agente);
}

/** Une partes con espacios sin pasar de `maximo` caracteres por grupo (una parte más larga queda sola). */
function empacar(partes: readonly string[], maximo: number): string[] {
  const grupos: string[] = [];
  let actual = '';
  for (const parte of partes) {
    if (actual && actual.length + 1 + parte.length <= maximo) actual += ` ${parte}`;
    else {
      if (actual) grupos.push(actual);
      actual = parte;
    }
  }
  if (actual) grupos.push(actual);
  return grupos;
}

/** Tiene algo que pronunciar (una letra o un dígito): «·», «—» o «|» solos no se leen. */
const pronunciable = (frase: string): boolean => /[\p{L}\p{N}]/u.test(frase);

/**
 * Parte un texto en frases de hasta `maximo` caracteres: por final de oración; si una oración es más larga, por comas;
 * si aún no alcanza, por palabras; una palabra más larga que el máximo (una dirección, una huella) se corta. Las frases
 * sin letras ni dígitos se descartan.
 */
export function trocear(texto: string, maximo = MAXIMO_FRASE): string[] {
  const limpio = colapsar(texto);
  if (!limpio) return [];
  const frases: string[] = [];
  for (const oracion of limpio.split(/(?<=[.!?…;:])\s+/)) {
    if (oracion.length <= maximo) {
      frases.push(oracion);
      continue;
    }
    for (const clausula of empacar(oracion.split(/(?<=,)\s+/), maximo)) {
      if (clausula.length <= maximo) {
        frases.push(clausula);
        continue;
      }
      for (const trozo of empacar(clausula.split(' '), maximo)) {
        for (let inicio = 0; inicio < trozo.length; inicio += maximo) frases.push(trozo.slice(inicio, inicio + maximo));
      }
    }
  }
  return frases.filter(pronunciable);
}

/** Una parte nunca queda por debajo de esto al partir una frase que la voz de QTPillo rechazó por larga. */
export const MINIMO_PARTIR = 20;

/**
 * Parte una frase en dos por el mejor corte: final de oración; si no hay, coma; si no, espacio; el más cercano a la
 * mitad que deje las dos partes con al menos `minimo` caracteres. Sin ese corte, por la mitad. `null` si la frase es
 * tan corta que alguna parte quedaría por debajo del mínimo.
 */
export function partirEnDos(texto: string, minimo = MINIMO_PARTIR): [string, string] | null {
  const limpio = colapsar(texto);
  if (limpio.length < minimo * 2) return null;
  const mitad = limpio.length / 2;
  for (const separador of [/[.!?…;:](?=\s)/g, /,(?=\s)/g, /\s/g]) {
    let mejor: [string, string] | null = null;
    let distancia = Number.POSITIVE_INFINITY;
    for (const encontrado of limpio.matchAll(separador)) {
      const corte = encontrado.index + encontrado[0].length;
      const partes: [string, string] = [limpio.slice(0, corte).trim(), limpio.slice(corte).trim()];
      if (partes[0].length < minimo || partes[1].length < minimo || Math.abs(corte - mitad) >= distancia) continue;
      mejor = partes;
      distancia = Math.abs(corte - mitad);
    }
    if (mejor) return mejor;
  }
  const corte = Math.floor(mitad);
  return [limpio.slice(0, corte).trim(), limpio.slice(corte).trim()];
}

// ---------------------------------------------------------------------------------------------
// Plan de lectura de la página
// ---------------------------------------------------------------------------------------------

/** Cómo participa un elemento en la lectura. */
type Caja = 'bloque' | 'caja' | 'linea' | 'nada';

/** Etiquetas con `display` de bloque por defecto (respaldo cuando el estilo calculado llega vacío). */
const BLOQUES = new Set(
  (
    'ADDRESS ARTICLE ASIDE BLOCKQUOTE BODY CAPTION DD DETAILS DIALOG DIV DL DT FIELDSET FIGCAPTION FIGURE FOOTER FORM ' +
    'H1 H2 H3 H4 H5 H6 HEADER HGROUP HR HTML LEGEND LI MAIN MENU NAV OL P PRE SEARCH SECTION SUMMARY TABLE TBODY TD ' +
    'TFOOT TH THEAD TR UL'
  ).split(' '),
);
/** Etiquetas que son una caja en línea por defecto (`inline-block`): espacio antes y después. */
const CAJAS = new Set(['BUTTON', 'IMG', 'METER', 'PROGRESS']);

const displayPorEtiqueta = (elemento: Element): string =>
  BLOQUES.has(elemento.tagName.toUpperCase()) ? 'block' : CAJAS.has(elemento.tagName.toUpperCase()) ? 'inline-block' : 'inline';

/** Contenedor que «blockifica» a sus hijos (solo los de nivel de bloque: los `inline-*` siguen en la línea). */
const esContenedorFlexible = (display: string): boolean => /^(block\s+)?(flex|grid)$/.test(display);

function clasificar(display: string, padreFlexible: boolean): Caja {
  if (display === 'none') return 'nada';
  if (display === 'contents') return 'linea';
  if (padreFlexible) return 'bloque';
  if (display === 'inline' || display === 'inline flow' || display === 'ruby') return 'linea';
  if (display.startsWith('inline')) return 'caja';
  return 'bloque';
}

/** Un tramo de lectura: el bloque visual que lo contiene (el que se resalta) y sus frases. */
export interface BloqueLectura {
  readonly elemento: Element;
  readonly frases: readonly string[];
}

export interface OpcionesPlan {
  /** Largo máximo de cada frase (`MAXIMO_FRASE`). */
  readonly maximo?: number;
  /** `display` calculado; por defecto `getComputedStyle`. Vacío = se usa el de la etiqueta. */
  readonly display?: (elemento: Element) => string;
}

const displayCalculado = (elemento: Element): string => elemento.ownerDocument.defaultView?.getComputedStyle(elemento).display ?? '';

/** Texto sustituto de una imagen con significado (`img[alt]` o `role="img"` con nombre). */
function textoAlternativo(elemento: Element): string | null {
  if (elemento.tagName.toUpperCase() === 'IMG') return elemento.getAttribute('alt');
  if (elemento.getAttribute('role') === 'img') return elemento.getAttribute('aria-label');
  return null;
}

/**
 * Tramos de texto de `raiz` en orden del documento. Recorre los nodos de texto visibles (según `esVisible` de su
 * elemento) y los agrupa por el bloque visual más cercano (display block, flex, grid, list-item, table*, flow-root; los
 * hijos de un contenedor flex o grid cuentan como bloques). Si un bloque contiene otro, el texto de antes y el de
 * después del hijo son tramos distintos, en orden. Pone un espacio en los bordes de todo elemento que no es `inline`
 * y en cada `<br>`; lee el `alt` de las imágenes con texto. Omite todo `EXCLUIDO`, lo `aria-hidden="true"` dentro de la
 * raíz (no el de sus ancestros), lo que tiene `display: none` y lo que `esVisible` rechaza.
 */
export function tramosDeTexto(
  raiz: Element,
  esVisible: (elemento: Element) => boolean,
  display: (elemento: Element) => string = displayCalculado,
): { readonly elemento: Element; readonly texto: string }[] {
  const tramos: { elemento: Element; texto: string }[] = [];
  const visibles = new Map<Element, boolean>();
  const visible = (elemento: Element): boolean => {
    let valor = visibles.get(elemento);
    if (valor === undefined) visibles.set(elemento, (valor = esVisible(elemento)));
    return valor;
  };
  let bloque = raiz;
  let texto = '';
  const cerrar = (): void => {
    const limpio = colapsar(texto);
    if (limpio) tramos.push({ elemento: bloque, texto: limpio });
    texto = '';
  };

  const recorrer = (padre: Element, padreFlexible: boolean): void => {
    for (const nodo of Array.from(padre.childNodes)) {
      if (nodo.nodeType === 3) {
        if (visible(padre)) texto += nodo.textContent ?? '';
        continue;
      }
      if (nodo.nodeType !== 1) continue;
      const elemento = nodo as Element;
      if (elemento.matches(EXCLUIDO) || elemento.getAttribute('aria-hidden') === 'true') continue;
      if (elemento.tagName.toUpperCase() === 'BR') {
        texto += ' ';
        continue;
      }
      const propio = display(elemento).trim().toLowerCase() || displayPorEtiqueta(elemento);
      const caja = clasificar(propio, padreFlexible);
      if (caja === 'nada') continue;
      const alternativo = textoAlternativo(elemento);
      if (alternativo !== null) {
        if (alternativo.trim() && visible(elemento)) texto += ` ${alternativo} `;
        continue;
      }
      if (caja === 'bloque') {
        cerrar();
        const exterior = bloque;
        bloque = elemento;
        recorrer(elemento, esContenedorFlexible(propio));
        cerrar();
        bloque = exterior;
      } else if (caja === 'caja') {
        texto += ' ';
        recorrer(elemento, esContenedorFlexible(propio));
        texto += ' ';
      } else {
        recorrer(elemento, false);
      }
    }
  };

  const displayRaiz = display(raiz).trim().toLowerCase() || displayPorEtiqueta(raiz);
  recorrer(raiz, esContenedorFlexible(displayRaiz));
  cerrar();
  return tramos;
}

/** Texto legible de un elemento: sus tramos unidos con espacios. */
export function textoLegible(elemento: Element, esVisible: (elemento: Element) => boolean = () => true, opciones: OpcionesPlan = {}): string {
  return tramosDeTexto(elemento, esVisible, opciones.display)
    .map((t) => t.texto)
    .join(' ');
}

/**
 * Plan de lectura de `raiz` (normalmente `<main>`): cada tramo de `tramosDeTexto` con sus frases de `trocear`; los que
 * no tienen nada pronunciable no aparecen.
 */
export function planLectura(raiz: Element, esVisible: (elemento: Element) => boolean, opciones: OpcionesPlan = {}): BloqueLectura[] {
  const maximo = opciones.maximo ?? MAXIMO_FRASE;
  return tramosDeTexto(raiz, esVisible, opciones.display).flatMap(({ elemento, texto }) => {
    const frases = trocear(texto, maximo);
    return frases.length ? [{ elemento, frases }] : [];
  });
}

// ---------------------------------------------------------------------------------------------
// Selección
// ---------------------------------------------------------------------------------------------

/** Lo que se usa de `Selection`. */
export type SeleccionLeible = Pick<Selection, 'isCollapsed' | 'rangeCount' | 'anchorNode' | 'focusNode' | 'toString'> & {
  getRangeAt?(indice: number): Pick<Range, 'commonAncestorContainer'>;
};

const elementoDe = (nodo: Node | null | undefined): Element | null =>
  !nodo ? null : nodo.nodeType === 1 ? (nodo as Element) : (nodo.parentElement ?? null);

/**
 * Texto de una selección, con los espacios colapsados y hasta `MAXIMO_SELECCION` caracteres. Vacío si no hay selección,
 * está colapsada, el foco (`activo`) está en un campo editable (una contraseña, por ejemplo) o la selección toca un campo
 * editable o algo marcado `data-no-leer` (el panel de ajustes, la barra del lector). El foco en la barra no cuenta: queda
 * en «Pausar» mientras la persona selecciona otro texto con el dedo.
 */
export function textoDeSeleccion(seleccion: SeleccionLeible | null | undefined, activo?: Element | null): string {
  if (!seleccion || seleccion.isCollapsed || seleccion.rangeCount < 1) return '';
  if (activo?.closest(EDITABLE)) return '';
  const comun = seleccion.getRangeAt?.(0).commonAncestorContainer;
  for (const nodo of [seleccion.anchorNode, seleccion.focusNode, comun]) {
    if (elementoDe(nodo)?.closest(SELECCION_NO_LEIBLE)) return '';
  }
  const texto = colapsar(seleccion.toString());
  return texto.length > MAXIMO_SELECCION ? texto.slice(0, MAXIMO_SELECCION).trimEnd() : texto;
}
