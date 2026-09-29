import { ApplicationInitStatus, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { CLAVE_ACCESIBILIDAD, PREFERENCIAS_POR_DEFECTO } from './accesibilidad.logica';
import { LectorPaginaService } from './lector-pagina.service';
import { proveedoresAccesibilidad } from './proveedores-accesibilidad';

/** Activación diferida del lector de la selección desde el arranque (bundle inicial). */
describe('proveedoresAccesibilidad: lector de la selección guardado activo', () => {
  let lector: {
    prepararAudio: ReturnType<typeof vi.fn>;
    leerTexto: ReturnType<typeof vi.fn>;
    detener: ReturnType<typeof vi.fn>;
    leeLaSeleccion: ReturnType<typeof vi.fn>;
    modo: ReturnType<typeof signal>;
  };
  let parrafo: HTMLElement;
  const conSeleccion = JSON.stringify({ ...PREFERENCIAS_POR_DEFECTO, voz: { velocidad: 1, motor: 'automatica', leer_seleccion: true } });

  async function arrancar(): Promise<void> {
    TestBed.configureTestingModule({ providers: [...proveedoresAccesibilidad(), { provide: LectorPaginaService, useValue: lector }] });
    await TestBed.inject(ApplicationInitStatus).donePromise;
  }

  /** Selecciona el párrafo y suelta el puntero: con el servicio enganchado, reanuda el audio en el acto. */
  function gesto(): void {
    const rango = document.createRange();
    rango.selectNodeContents(parrafo);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(rango);
    parrafo.dispatchEvent(new Event('pointerup', { bubbles: true }));
  }

  beforeEach(() => {
    localStorage.clear();
    lector = { prepararAudio: vi.fn(), leerTexto: vi.fn(async () => 'leyendo'), detener: vi.fn(), leeLaSeleccion: vi.fn(() => false), modo: signal(null) };
    parrafo = document.createElement('p');
    parrafo.textContent = 'Texto de la página.';
    document.body.appendChild(parrafo);
  });

  afterEach(() => {
    document.getSelection()?.removeAllRanges();
    TestBed.resetTestingModule();
    parrafo.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('con la preferencia guardada, carga el activador cuando la aplicación está ociosa y engancha la selección', async () => {
    localStorage.setItem(CLAVE_ACCESIBILIDAD, conSeleccion);
    const ociosas: (() => void)[] = [];
    vi.stubGlobal('requestIdleCallback', (f: () => void) => ociosas.push(f));
    await arrancar();
    expect(ociosas).toHaveLength(1);
    gesto();
    expect(lector.prepararAudio).not.toHaveBeenCalled();
    ociosas[0]!();
    await vi.waitFor(
      () => {
        TestBed.tick();
        gesto();
        expect(lector.prepararAudio).toHaveBeenCalled();
      },
      { timeout: 10_000 },
    );
  });

  it('sin la preferencia no carga nada; si otra pestaña la activa, la carga (con setTimeout sin requestIdleCallback)', async () => {
    vi.stubGlobal('requestIdleCallback', undefined);
    vi.useFakeTimers();
    await arrancar();
    vi.advanceTimersByTime(5000);
    gesto();
    expect(lector.prepararAudio).not.toHaveBeenCalled();

    localStorage.setItem(CLAVE_ACCESIBILIDAD, conSeleccion);
    window.dispatchEvent(new StorageEvent('storage', { key: CLAVE_ACCESIBILIDAD }));
    window.dispatchEvent(new StorageEvent('storage', { key: CLAVE_ACCESIBILIDAD }));
    vi.advanceTimersByTime(1500);
    vi.useRealTimers();
    await vi.waitFor(
      () => {
        TestBed.tick();
        gesto();
        expect(lector.prepararAudio).toHaveBeenCalled();
      },
      { timeout: 10_000 },
    );
  });
});
