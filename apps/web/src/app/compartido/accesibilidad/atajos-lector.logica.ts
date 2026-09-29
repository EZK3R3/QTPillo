/**
 * Atajos de teclado de la lectura en voz alta, en todas las pantallas (portal y backoffice): Alt+Mayús+L escucha la
 * selección o, si no hay, la página; Alt+Mayús+P pausa o continúa; Alt+Mayús+D detiene. En Mac, Opción en lugar de Alt.
 * Lógica pura y pequeña: la usa el servicio de atajos, que llega diferido con el botón de accesibilidad, sin el lector.
 */

/** Qué pide cada atajo. */
export type AccionAtajo = 'leer' | 'pausar' | 'detener';

/**
 * Tecla física (`KeyboardEvent.code`) de cada atajo. Se compara `code` y no `key`: en Mac, Opción+Mayús cambia el
 * carácter que llega en `key` (un símbolo que depende de la distribución), y `code` no.
 */
const TECLAS: Readonly<Record<string, AccionAtajo>> = { KeyL: 'leer', KeyP: 'pausar', KeyD: 'detener' };

/** Valor de `aria-keyshortcuts` de cada acción (sintaxis de ARIA: modificadores en inglés). */
export const ARIA_ATAJOS: Readonly<Record<AccionAtajo, string>> = {
  leer: 'Alt+Shift+L',
  pausar: 'Alt+Shift+P',
  detener: 'Alt+Shift+D',
};

/** Cómo se escribe cada atajo para las personas (teclado en español). */
export const TECLAS_ATAJOS: Readonly<Record<AccionAtajo, string>> = {
  leer: 'Alt + Mayús + L',
  pausar: 'Alt + Mayús + P',
  detener: 'Alt + Mayús + D',
};

/** Lo que el atajo mira del evento. */
export type TeclaPulsada = Pick<KeyboardEvent, 'code' | 'altKey' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'isComposing' | 'repeat'>;

/**
 * La acción del atajo o `null`: exactamente Alt y Mayús (sin Ctrl ni Cmd; AltGr llega como Ctrl+Alt y no cuenta), la
 * tecla física L, P o D, y ni composición de texto (IME) ni repetición por tecla sostenida.
 */
export function interpretarAtajo(e: TeclaPulsada): AccionAtajo | null {
  if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey || e.isComposing || e.repeat) return null;
  return TECLAS[e.code] ?? null;
}

/** `input` que no son de texto: casillas, opciones, botones, deslizadores, color, archivo, imagen y ocultos. */
const INPUT_NO_TEXTO = ['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image', 'hidden'];

/**
 * Campos editables de texto (text, search, email, url, tel, password, number, date…, `textarea`, `select` y
 * `[contenteditable]`). Lo que se selecciona en ellos no se lee y las contraseñas nunca; el foco en una casilla, una
 * opción o un botón no cuenta. Lo comparten `lector.logica.ts` y los atajos.
 */
export const SELECTOR_CAMPO_EDITABLE = [
  `input${INPUT_NO_TEXTO.map((tipo) => `:not([type="${tipo}" i])`).join('')}`,
  'textarea',
  'select',
  '[contenteditable]:not([contenteditable="false"])',
].join(', ');

/**
 * true si la persona tiene texto seleccionado dentro del campo editable con el foco (un `input` de texto, un
 * `textarea` o un `[contenteditable]`): entonces Alt+Mayús+L no hace nada (ni lee el campo ni la página). Un tipo de
 * `input` que no expone su selección (email o number en Chrome) cuenta como sin selección.
 */
export function seleccionEnCampo(activo: Element | null | undefined, seleccion: Pick<Selection, 'isCollapsed' | 'anchorNode'> | null | undefined): boolean {
  if (!activo?.matches(SELECTOR_CAMPO_EDITABLE)) return false;
  const etiqueta = activo.tagName.toUpperCase();
  if (etiqueta === 'INPUT' || etiqueta === 'TEXTAREA') {
    const campo = activo as HTMLInputElement;
    try {
      return campo.selectionStart !== null && campo.selectionStart !== campo.selectionEnd;
    } catch {
      return false;
    }
  }
  if (etiqueta === 'SELECT') return false;
  return !!seleccion && !seleccion.isCollapsed && !!seleccion.anchorNode && activo.contains(seleccion.anchorNode);
}
