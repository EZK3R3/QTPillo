import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { AtajosLectorService } from './atajos-lector.service';
import type { EstadoLector, ModoLectura } from './lector-pagina.service';
import { TOKEN_SESION_VOZ, VOZ_API_URL } from './motor-qtpillo';
import { REGISTRO_LECTOR, type LectorDeAtajos } from './registro-lector';

function dobleLector(estado: EstadoLector = 'inactivo', modo: ModoLectura | null = null) {
  return {
    estado: signal<EstadoLector>(estado),
    modo: signal<ModoLectura | null>(modo),
    leerSeleccionOPagina: vi.fn(async (): Promise<EstadoLector> => 'leyendo'),
    pausar: vi.fn(),
    continuar: vi.fn(),
    detener: vi.fn(),
  };
}

/** Alt+Mayús+<tecla física> sobre `destino` (por defecto `<body>`); devuelve el evento para ver si se previno. */
function atajo(code: string, extra: KeyboardEventInit = {}, destino: EventTarget = document.body): KeyboardEvent {
  const evento = new KeyboardEvent('keydown', { code, key: code.slice(3), altKey: true, shiftKey: true, bubbles: true, cancelable: true, ...extra });
  destino.dispatchEvent(evento);
  return evento;
}

describe('AtajosLectorService (Alt+Mayús+L, P y D en todas las pantallas)', () => {
  let registro: { lector: LectorDeAtajos | null };

  function montar(lector: ReturnType<typeof dobleLector> | null) {
    registro = { lector };
    TestBed.configureTestingModule({ providers: [{ provide: REGISTRO_LECTOR, useValue: registro }] });
    TestBed.inject(AtajosLectorService);
    return lector;
  }

  afterEach(() => {
    TestBed.resetTestingModule();
    document.getSelection()?.removeAllRanges();
    document.body.replaceChildren();
  });

  it('Alt+Mayús+L lee la selección o la página (lo decide el lector) y previene el atajo del navegador', () => {
    const lector = montar(dobleLector('leyendo', 'pagina'))!;
    const evento = atajo('KeyL');
    expect(lector.leerSeleccionOPagina).toHaveBeenCalledTimes(1);
    expect(evento.defaultPrevented).toBe(true);
    // Con Opción+Mayús en Mac el carácter cambia; la tecla física es la misma.
    atajo('KeyL', { key: 'Ò' });
    expect(lector.leerSeleccionOPagina).toHaveBeenCalledTimes(2);
  });

  it('con texto seleccionado dentro de un campo editable, Alt+Mayús+L no hace nada; con el cursor sin selección, sí', () => {
    const lector = montar(dobleLector())!;
    document.body.innerHTML = '<textarea>Mi borrador del motivo</textarea>';
    const area = document.querySelector('textarea')!;
    area.focus();
    area.setSelectionRange(0, 2);
    const evento = atajo('KeyL', {}, area);
    expect(lector.leerSeleccionOPagina).not.toHaveBeenCalled();
    expect(evento.defaultPrevented).toBe(false);
    area.setSelectionRange(3, 3);
    atajo('KeyL', {}, area);
    expect(lector.leerSeleccionOPagina).toHaveBeenCalledTimes(1);
  });

  it('Alt+Mayús+P pausa lo que suena o se prepara, continúa lo pausado y sin lectura no hace nada', () => {
    const lector = montar(dobleLector('leyendo', 'pagina'))!;
    expect(atajo('KeyP').defaultPrevented).toBe(true);
    expect(lector.pausar).toHaveBeenCalledTimes(1);
    lector.estado.set('preparando');
    atajo('KeyP');
    expect(lector.pausar).toHaveBeenCalledTimes(2);
    lector.estado.set('en_pausa');
    expect(atajo('KeyP').defaultPrevented).toBe(true);
    expect(lector.continuar).toHaveBeenCalledTimes(1);
    for (const estado of ['inactivo', 'error', 'sin_voz'] as const) {
      lector.estado.set(estado);
      expect(atajo('KeyP').defaultPrevented).toBe(false);
    }
    expect(lector.pausar).toHaveBeenCalledTimes(2);
    expect(lector.continuar).toHaveBeenCalledTimes(1);
  });

  it('Alt+Mayús+D detiene la lectura (o cierra la barra con una falla); sin lectura no hace nada', () => {
    const lector = montar(dobleLector('leyendo', 'seleccion'))!;
    expect(atajo('KeyD').defaultPrevented).toBe(true);
    expect(lector.detener).toHaveBeenCalledTimes(1);
    lector.estado.set('error');
    atajo('KeyD');
    expect(lector.detener).toHaveBeenCalledTimes(2);
    lector.modo.set(null);
    lector.estado.set('inactivo');
    expect(atajo('KeyD').defaultPrevented).toBe(false);
    expect(lector.detener).toHaveBeenCalledTimes(2);
  });

  it('sin el lector cargado, P y D no hacen nada ni previenen (no hay nada que pausar ni detener)', () => {
    montar(null);
    expect(atajo('KeyP').defaultPrevented).toBe(false);
    expect(atajo('KeyD').defaultPrevented).toBe(false);
  });

  it('otras combinaciones, IME, repetición o un evento ya atendido no hacen nada', () => {
    const lector = montar(dobleLector('leyendo', 'pagina'))!;
    atajo('KeyL', { ctrlKey: true });
    atajo('KeyL', { altKey: false });
    atajo('KeyD', { shiftKey: false });
    atajo('KeyP', { metaKey: true });
    atajo('KeyL', { isComposing: true });
    atajo('KeyP', { repeat: true });
    const atendido = new KeyboardEvent('keydown', { code: 'KeyD', altKey: true, shiftKey: true, bubbles: true, cancelable: true });
    atendido.preventDefault();
    document.body.dispatchEvent(atendido);
    expect(lector.leerSeleccionOPagina).not.toHaveBeenCalled();
    expect(lector.pausar).not.toHaveBeenCalled();
    expect(lector.detener).not.toHaveBeenCalled();
  });

  it('deja de escuchar al destruirse la aplicación', () => {
    const lector = montar(dobleLector('leyendo', 'pagina'))!;
    TestBed.resetTestingModule();
    atajo('KeyD');
    expect(lector.detener).not.toHaveBeenCalled();
  });

  it('sin lector creado, el primer Alt+Mayús+L lo carga con import() y lee (aquí no hay voz: lo dice)', async () => {
    registro = { lector: null };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: REGISTRO_LECTOR, useValue: registro },
        { provide: VOZ_API_URL, useValue: '' },
        { provide: TOKEN_SESION_VOZ, useValue: async () => null },
      ],
    });
    vi.stubGlobal('speechSynthesis', undefined);
    try {
      TestBed.inject(AtajosLectorService);
      document.body.innerHTML = '<main><p>Tu reporte está en revisión.</p></main>';
      expect(atajo('KeyL').defaultPrevented).toBe(true);
      await vi.waitFor(() => expect(registro.lector).not.toBeNull(), { timeout: 10_000 });
      const cargado = (): { estado(): string; aviso(): string | null } => registro.lector as unknown as { estado(): string; aviso(): string | null };
      await vi.waitFor(() => expect(cargado().aviso()).toBe('sin_sintesis'));
      expect(cargado().estado()).toBe('no_disponible');
      // Ya cargado, los demás atajos actúan en el mismo keydown.
      atajo('KeyD');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
