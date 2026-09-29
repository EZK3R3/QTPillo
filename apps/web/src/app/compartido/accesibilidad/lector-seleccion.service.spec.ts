import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { LectorPaginaService, type ModoLectura } from './lector-pagina.service';
import { ANTIRREBOTE_GESTO_MS, ANTIRREBOTE_SELECCION_MS, LectorSeleccionService, VENTANA_REPETICION_MS } from './lector-seleccion.service';
import { PreferenciasAccesibilidadService } from './preferencias-accesibilidad.service';

describe('LectorSeleccionService (leer lo que selecciono)', () => {
  let lector: {
    prepararAudio: ReturnType<typeof vi.fn>;
    leerTexto: ReturnType<typeof vi.fn>;
    detener: ReturnType<typeof vi.fn>;
    leeLaSeleccion: ReturnType<typeof vi.fn>;
    modo: ReturnType<typeof signal<ModoLectura | null>>;
  };
  let raiz: HTMLElement;

  const $ = (id: string) => document.getElementById(id)!;
  function seleccionar(nodo: Node): void {
    const rango = document.createRange();
    rango.selectNodeContents(nodo);
    const sel = document.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(rango);
  }
  function deseleccionar(): void {
    document.getSelection()!.removeAllRanges();
    document.dispatchEvent(new Event('selectionchange'));
  }
  const soltar = (destino: Element = $('parrafo'), tipo = 'pointerup') => destino.dispatchEvent(new Event(tipo, { bubbles: true }));

  function montar(activa = true) {
    TestBed.configureTestingModule({ providers: [{ provide: LectorPaginaService, useValue: lector }] });
    const ajustes = TestBed.inject(PreferenciasAccesibilidadService);
    if (activa) ajustes.actualizar({ voz: { leer_seleccion: true } });
    const servicio = TestBed.inject(LectorSeleccionService);
    TestBed.tick();
    return { ajustes, servicio };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    lector = {
      prepararAudio: vi.fn(),
      leerTexto: vi.fn(async () => 'leyendo'),
      detener: vi.fn(),
      leeLaSeleccion: vi.fn(() => false),
      modo: signal<ModoLectura | null>(null),
    };
    raiz = document.createElement('main');
    raiz.innerHTML = `
      <p id="parrafo">Tu reporte está en revisión.</p>
      <p id="otro">Una persona lo decide.</p>
      <p id="letra">a</p>
      <div contenteditable="true"><span id="editable">Texto editable</span></div>
      <input id="clave" type="password" value="secreto">
      <div data-no-leer id="barra"><button id="pausar" type="button">Pausar</button><span id="estado">Leyendo la selección</span></div>
    `;
    document.body.appendChild(raiz);
  });

  afterEach(() => {
    document.getSelection()?.removeAllRanges();
    TestBed.resetTestingModule();
    raiz.remove();
    localStorage.clear();
    vi.useRealTimers();
  });

  it('sin la preferencia no escucha nada', () => {
    montar(false);
    seleccionar($('parrafo'));
    soltar();
    document.dispatchEvent(new Event('selectionchange'));
    vi.advanceTimersByTime(2000);
    expect(lector.prepararAudio).not.toHaveBeenCalled();
    expect(lector.leerTexto).not.toHaveBeenCalled();
  });

  it('al soltar el puntero reanuda el audio dentro del gesto y lee la selección tras 300 ms', () => {
    montar();
    seleccionar($('parrafo'));
    soltar();
    expect(lector.prepararAudio).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(ANTIRREBOTE_GESTO_MS - 1);
    expect(lector.leerTexto).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(lector.leerTexto).toHaveBeenCalledWith('Tu reporte está en revisión.', 'seleccion');
  });

  it('selectionchange espera 800 ms desde el último cambio; touchend y las teclas de selección son gestos', () => {
    montar();
    seleccionar($('parrafo'));
    document.dispatchEvent(new Event('selectionchange'));
    vi.advanceTimersByTime(500);
    seleccionar($('otro'));
    document.dispatchEvent(new Event('selectionchange'));
    vi.advanceTimersByTime(ANTIRREBOTE_SELECCION_MS - 1);
    expect(lector.leerTexto).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(lector.leerTexto).toHaveBeenLastCalledWith('Una persona lo decide.', 'seleccion');
    expect(lector.prepararAudio).not.toHaveBeenCalled();

    seleccionar($('parrafo'));
    soltar($('parrafo'), 'touchend');
    expect(lector.prepararAudio).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(ANTIRREBOTE_GESTO_MS);
    expect(lector.leerTexto).toHaveBeenLastCalledWith('Tu reporte está en revisión.', 'seleccion');

    seleccionar($('otro'));
    $('otro').dispatchEvent(new KeyboardEvent('keyup', { key: 'x', bubbles: true }));
    expect(lector.prepararAudio).toHaveBeenCalledTimes(1);
    for (const tecla of [{ key: 'ArrowRight', shiftKey: true }, { key: 'Shift' }, { key: 'a', ctrlKey: true }, { key: 'A', metaKey: true }]) {
      $('otro').dispatchEvent(new KeyboardEvent('keyup', { ...tecla, bubbles: true }));
    }
    expect(lector.prepararAudio).toHaveBeenCalledTimes(5);
    vi.advanceTimersByTime(ANTIRREBOTE_GESTO_MS);
    expect(lector.leerTexto).toHaveBeenLastCalledWith('Una persona lo decide.', 'seleccion');
  });

  it('ignora selecciones colapsadas, de un carácter, en campos editables o contraseñas y en el panel o la barra', () => {
    montar();
    soltar();
    seleccionar($('letra'));
    soltar();
    seleccionar($('editable'));
    soltar();
    seleccionar($('estado'));
    soltar();
    seleccionar($('parrafo'));
    $('clave').focus();
    soltar($('clave'));
    vi.advanceTimersByTime(1000);
    expect(lector.prepararAudio).not.toHaveBeenCalled();
    expect(lector.leerTexto).not.toHaveBeenCalled();

    // Un gesto hecho en la barra no programa nada, aunque la página tenga texto seleccionado.
    $('clave').blur();
    soltar($('pausar'));
    vi.advanceTimersByTime(1000);
    expect(lector.leerTexto).not.toHaveBeenCalled();
  });

  it('no repite la misma selección: solo si se deshizo y pasaron 2 s; una distinta la reemplaza', () => {
    montar();
    const leer = (nodo: Node, deshacer = false): void => {
      if (deshacer) deseleccionar();
      seleccionar(nodo);
      soltar();
      vi.advanceTimersByTime(ANTIRREBOTE_GESTO_MS);
    };
    leer($('parrafo'));
    expect(lector.leerTexto).toHaveBeenCalledTimes(1);

    // Sin deshacerla, un clic más tarde no la vuelve a leer.
    vi.advanceTimersByTime(5000);
    soltar();
    vi.advanceTimersByTime(ANTIRREBOTE_GESTO_MS);
    expect(lector.leerTexto).toHaveBeenCalledTimes(1);

    // Deshecha y vuelta a seleccionar pasados 2 s: se lee otra vez; enseguida de nuevo, no.
    leer($('parrafo'), true);
    expect(lector.leerTexto).toHaveBeenCalledTimes(2);
    leer($('parrafo'), true);
    expect(lector.leerTexto).toHaveBeenCalledTimes(2);

    // Una selección distinta se lee en el acto (el lector reemplaza la lectura en curso).
    leer($('otro'));
    expect(lector.leerTexto).toHaveBeenCalledTimes(3);
    expect(lector.leerTexto).toHaveBeenLastCalledWith('Una persona lo decide.', 'seleccion');
    vi.advanceTimersByTime(VENTANA_REPETICION_MS);
    leer($('otro'), true);
    expect(lector.leerTexto).toHaveBeenCalledTimes(4);
  });

  it('si el lector ya lee esa selección (la empezó Alt+Mayús+L y esto es soltar Mayús), no la vuelve a empezar', () => {
    montar();
    lector.leeLaSeleccion.mockReturnValue(true);
    seleccionar($('parrafo'));
    $('parrafo').dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', bubbles: true }));
    vi.advanceTimersByTime(ANTIRREBOTE_GESTO_MS);
    expect(lector.leeLaSeleccion).toHaveBeenCalledWith('Tu reporte está en revisión.');
    expect(lector.leerTexto).not.toHaveBeenCalled();
  });

  it('al desactivar la preferencia deja de escuchar y detiene una lectura de la selección', () => {
    const { ajustes } = montar();
    lector.modo.set('seleccion');
    ajustes.actualizar({ voz: { leer_seleccion: false } });
    TestBed.tick();
    expect(lector.detener).toHaveBeenCalledTimes(1);
    seleccionar($('parrafo'));
    soltar();
    vi.advanceTimersByTime(1000);
    expect(lector.leerTexto).not.toHaveBeenCalled();

    // Reactivarla vuelve a enganchar; con la página en curso, desactivarla no la detiene.
    ajustes.actualizar({ voz: { leer_seleccion: true } });
    TestBed.tick();
    lector.modo.set('pagina');
    soltar();
    vi.advanceTimersByTime(ANTIRREBOTE_GESTO_MS);
    expect(lector.leerTexto).toHaveBeenCalledTimes(1);
    ajustes.actualizar({ voz: { leer_seleccion: false } });
    TestBed.tick();
    expect(lector.detener).toHaveBeenCalledTimes(1);
  });
});
