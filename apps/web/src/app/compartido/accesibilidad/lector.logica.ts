/**
 * Lógica pura de «Escuchar esta página»: qué voz se usa, cómo se parte el texto y qué bloques de `<main>` se leen.
 * Solo voces del propio dispositivo (`localService === true`): el texto nunca se envía a un servicio de voz remoto.
 */

/** Lo que el lector usa de `SpeechSynthesisVoice`. */
export interface VozSintesis {
  readonly name: string;
  readonly lang: string;
  readonly localService: boolean;
}

/** Acentos del español en orden de preferencia; después, cualquier otra variante `es-*`. */
export const PREFERENCIA_IDIOMAS: readonly string[] = ['es-co', 'es-419', 'es-us', 'es-mx', 'es-es'];

/** Chrome corta los enunciados largos: ninguna frase pasa de 200 caracteres. */
export const MAXIMO_FRASE = 200;

/** Bloques de texto que se leen, en orden del documento. */
export const SELECTOR_BLOQUES = 'h1, h2, h3, p, li, dt, dd, caption, th, td';

/** Lo que nunca se lee: oculto para todos, fuera de pantalla o decorativo. */
const OCULTO = '[aria-hidden="true"], [hidden], [inert], .qx-visually-hidden, script, style, template, svg';

const normalizarIdioma = (idioma: string): string => idioma.trim().replace('_', '-').toLowerCase();
const esEspanol = (idioma: string): boolean => /^es(-|$)/.test(normalizarIdioma(idioma));

/** La mejor voz local en español (es-CO primero) o `null` si no hay ninguna: entonces no se habla. */
export function elegirVoz<V extends VozSintesis>(voces: readonly V[]): V | null {
  const rango = (voz: V): number => {
    const posicion = PREFERENCIA_IDIOMAS.indexOf(normalizarIdioma(voz.lang));
    return posicion < 0 ? PREFERENCIA_IDIOMAS.length : posicion;
  };
  const candidatas = voces.filter((voz) => voz.localService === true && esEspanol(voz.lang));
  return [...candidatas].sort((a, b) => rango(a) - rango(b))[0] ?? null;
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

/**
 * Parte un texto en frases de hasta `maximo` caracteres: por final de oración; si una oración es más larga, por comas;
 * si aún no alcanza, por palabras; una palabra más larga que el máximo (una dirección, una huella) se corta.
 */
export function trocear(texto: string, maximo = MAXIMO_FRASE): string[] {
  const limpio = texto.replace(/\s+/g, ' ').trim();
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
  return frases;
}

/** Texto visible de un bloque: sin lo oculto ni lo decorativo, con los espacios colapsados. */
export function textoLegible(elemento: Element): string {
  const partes: string[] = [];
  const recorrer = (nodo: Node): void => {
    for (const hijo of Array.from(nodo.childNodes)) {
      if (hijo.nodeType === 3) partes.push(hijo.textContent ?? '');
      else if (hijo.nodeType === 1 && !(hijo as Element).matches(OCULTO)) recorrer(hijo);
    }
  };
  recorrer(elemento);
  return partes.join('').replace(/\s+/g, ' ').trim();
}

/** Un bloque que se lee y sus frases. */
export interface BloqueLectura {
  readonly elemento: Element;
  readonly frases: readonly string[];
}

/**
 * Plan de lectura de `raiz` (normalmente `<main>`): los bloques de `SELECTOR_BLOQUES` más externos (un `li` con un `p`
 * dentro se lee una vez), visibles según `esVisible`, fuera de todo lo oculto y con texto, cada uno en frases.
 */
export function planLectura(raiz: Element, esVisible: (elemento: Element) => boolean, maximo = MAXIMO_FRASE): BloqueLectura[] {
  const bloques: BloqueLectura[] = [];
  for (const elemento of Array.from(raiz.querySelectorAll(SELECTOR_BLOQUES))) {
    const contenedor = elemento.parentElement?.closest(SELECTOR_BLOQUES);
    if (contenedor && raiz.contains(contenedor)) continue;
    if (elemento.closest(OCULTO) || !esVisible(elemento)) continue;
    const frases = trocear(textoLegible(elemento), maximo);
    if (frases.length) bloques.push({ elemento, frases });
  }
  return bloques;
}
