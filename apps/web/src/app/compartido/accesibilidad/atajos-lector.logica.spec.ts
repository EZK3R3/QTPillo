import { ARIA_ATAJOS, SELECTOR_CAMPO_EDITABLE, TECLAS_ATAJOS, interpretarAtajo, seleccionEnCampo, type TeclaPulsada } from './atajos-lector.logica';

const tecla = (code: string, extra: Partial<TeclaPulsada> = {}): TeclaPulsada => ({
  code,
  altKey: true,
  shiftKey: true,
  ctrlKey: false,
  metaKey: false,
  isComposing: false,
  repeat: false,
  ...extra,
});

describe('interpretarAtajo (Alt+Mayús+L, P y D)', () => {
  it('Alt+Mayús con la tecla física L, P o D', () => {
    expect(interpretarAtajo(tecla('KeyL'))).toBe('leer');
    expect(interpretarAtajo(tecla('KeyP'))).toBe('pausar');
    expect(interpretarAtajo(tecla('KeyD'))).toBe('detener');
  });

  it('mira la tecla física y no el carácter: Opción+Mayús en Mac o una distribución que cambia el carácter sirven igual', () => {
    const conCaracter = (code: string, key: string) => interpretarAtajo({ ...tecla(code), key } as TeclaPulsada);
    expect(conCaracter('KeyL', 'Ò')).toBe('leer');
    expect(conCaracter('KeyP', '∏')).toBe('pausar');
    expect(conCaracter('KeyD', 'Î')).toBe('detener');
    // En Dvorak la tecla física KeyL escribe «n»: el atajo sigue en la misma posición.
    expect(conCaracter('KeyL', 'N')).toBe('leer');
  });

  it('otras combinaciones no son el atajo: sin Alt o sin Mayús, con Ctrl (también AltGr) o Cmd, otra tecla, IME o repetición', () => {
    expect(interpretarAtajo(tecla('KeyL', { altKey: false }))).toBeNull();
    expect(interpretarAtajo(tecla('KeyL', { shiftKey: false }))).toBeNull();
    expect(interpretarAtajo(tecla('KeyL', { ctrlKey: true }))).toBeNull();
    expect(interpretarAtajo(tecla('KeyL', { metaKey: true }))).toBeNull();
    expect(interpretarAtajo(tecla('KeyX'))).toBeNull();
    expect(interpretarAtajo(tecla('Digit1'))).toBeNull();
    expect(interpretarAtajo(tecla('KeyL', { isComposing: true }))).toBeNull();
    expect(interpretarAtajo(tecla('KeyP', { repeat: true }))).toBeNull();
  });

  it('nombres para ARIA y para las personas', () => {
    expect(ARIA_ATAJOS).toEqual({ leer: 'Alt+Shift+L', pausar: 'Alt+Shift+P', detener: 'Alt+Shift+D' });
    expect(TECLAS_ATAJOS).toEqual({ leer: 'Alt + Mayús + L', pausar: 'Alt + Mayús + P', detener: 'Alt + Mayús + D' });
  });
});

describe('seleccionEnCampo', () => {
  afterEach(() => document.body.replaceChildren());

  function campo(html: string): HTMLElement {
    document.body.innerHTML = html;
    return document.body.firstElementChild as HTMLElement;
  }

  it('input de texto, contraseña o textarea con texto seleccionado: sí; con el cursor sin selección: no', () => {
    for (const html of ['<input type="text" value="Calle 10 # 20">', '<input type="password" value="secreta123">', '<textarea>Mi borrador</textarea>']) {
      const el = campo(html) as HTMLInputElement;
      el.setSelectionRange(0, 4);
      expect(seleccionEnCampo(el, null), html).toBe(true);
      el.setSelectionRange(2, 2);
      expect(seleccionEnCampo(el, null), html).toBe(false);
    }
  });

  it('contenteditable: según la selección del documento dentro del campo', () => {
    const editable = campo('<div contenteditable="true"><p>Nota del caso</p></div><p id="fuera">Fuera</p>');
    const texto = editable.querySelector('p')!.firstChild!;
    expect(seleccionEnCampo(editable, { isCollapsed: false, anchorNode: texto })).toBe(true);
    expect(seleccionEnCampo(editable, { isCollapsed: true, anchorNode: texto })).toBe(false);
    expect(seleccionEnCampo(editable, { isCollapsed: false, anchorNode: document.getElementById('fuera')!.firstChild })).toBe(false);
    expect(seleccionEnCampo(editable, null)).toBe(false);
  });

  it('fuera de un campo editable, en una casilla, un botón o una lista: no', () => {
    const p = campo('<p>Texto</p>');
    expect(seleccionEnCampo(p, { isCollapsed: false, anchorNode: p.firstChild })).toBe(false);
    expect(seleccionEnCampo(campo('<input type="checkbox">'), null)).toBe(false);
    expect(seleccionEnCampo(campo('<input type="BUTTON" value="Ir">'), null)).toBe(false);
    expect(seleccionEnCampo(campo('<select><option>Uno</option></select>'), null)).toBe(false);
    expect(seleccionEnCampo(null, null)).toBe(false);
    expect(seleccionEnCampo(document.body, null)).toBe(false);
  });

  it('un input que no expone su selección (lanza al leerla) cuenta como sin selección', () => {
    const el = campo('<input type="email" value="persona@correo.co">');
    Object.defineProperty(el, 'selectionStart', {
      get: () => {
        throw new DOMException('no admite selección', 'InvalidStateError');
      },
    });
    expect(seleccionEnCampo(el, null)).toBe(false);
  });

  it('el selector compartido excluye los tipos que no son de texto sin importar mayúsculas', () => {
    expect(campo('<input type="Checkbox">').matches(SELECTOR_CAMPO_EDITABLE)).toBe(false);
    expect(campo('<input>').matches(SELECTOR_CAMPO_EDITABLE)).toBe(true);
    expect(campo('<input type="search">').matches(SELECTOR_CAMPO_EDITABLE)).toBe(true);
  });
});
