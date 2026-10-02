import { signal, type WritableSignal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it, vi, type Mock } from 'vitest';

import type { Deteccion, EstadoDetector } from '../deteccion/deteccion';
import { DetectorVehiculosService } from '../deteccion/detector-vehiculos.service';
import { CamaraService, type EstadoCamara } from '../servicios/camara.service';
import { GrabadorClipService, type ClipLocal } from './grabador-clip.service';
import { SesionVigilanciaService, type EstadoVigilancia } from './sesion-vigilancia.service';
import { VigilanciaComponent } from './vigilancia.component';

const DIRECTORIO = 'src/app/funcionalidades/captura/vigilancia';
const CARRO: Deteccion = { bbox: [0.1, 0.4, 0.3, 0.3], clase: 'car', confianza: 0.87 };

/**
 * Con CA-vigilancia-envio-clips la captura de Vigilancia SÍ envía por la ingesta existente (clip + fotogramas).
 * Sigue prohibido: la base directa, la medición de red, las llamadas crudas y cualquier dato personal o
 * contacto directo con el proveedor de procesamiento desde la interfaz (criterio 10 del CA).
 */
const PROHIBIDOS = /SupabaseService|PUERTO_MEDICION|HttpClient|XMLHttpRequest|sendBeacon|\bfetch\s*\(|innti|gemini/i;

interface Dobles {
  camara: { estado: WritableSignal<EstadoCamara>; iniciar: Mock; detener: Mock };
  detector: { estado: WritableSignal<EstadoDetector>; detecciones: WritableSignal<readonly Deteccion[]>; iniciar: Mock; pausar: Mock; reanudar: Mock };
  sesion: {
    estado: WritableSignal<EstadoVigilancia>;
    aviso: WritableSignal<string | null>;
    limiteDiario: WritableSignal<boolean>;
    restanteMs: WritableSignal<number>;
    iniciar: Mock;
    finalizar: Mock;
    registrarClip: Mock;
  };
  grabador: { iniciarAnillo: Mock; dispararClip: Mock; detenerAnillo: Mock; cortarClip: Mock; activo: Mock; pausarAnillo: Mock; reanudarAnillo: Mock };
}

function dobles(): Dobles {
  const sesionEstado = signal<EstadoVigilancia>('inactiva');
  const creados: ClipLocal[] = [];
  return {
    camara: {
      estado: signal<EstadoCamara>('activa'),
      iniciar: vi.fn(async (video: HTMLVideoElement) => {
        Object.defineProperty(video, 'srcObject', { configurable: true, value: {} });
      }),
      detener: vi.fn(),
    },
    detector: {
      estado: signal<EstadoDetector>('listo'),
      detecciones: signal<readonly Deteccion[]>([CARRO]),
      iniciar: vi.fn(async () => undefined),
      pausar: vi.fn(),
      reanudar: vi.fn(),
    },
    sesion: {
      estado: sesionEstado,
      aviso: signal<string | null>(null),
      limiteDiario: signal(false),
      restanteMs: signal(15 * 60 * 1000),
      iniciar: vi.fn(() => sesionEstado.set('vigilando')),
      finalizar: vi.fn(),
      registrarClip: vi.fn(),
    },
    grabador: {
      iniciarAnillo: vi.fn(() => true),
      dispararClip: vi.fn(async () => {
        const n = creados.length + 1;
        const clip: ClipLocal = {
          id: `clip-${n}`,
          blob: new Blob([`clip-${n}`], { type: 'video/webm' }),
          url: `blob:clip-${n}`,
          mime: 'video/webm',
          duracionS: 3,
          preRollS: 3,
          creadoEn: new Date(2026, 9, 1, 12, n).toISOString(),
        };
        creados.push(clip);
        return clip;
      }),
      detenerAnillo: vi.fn(),
      cortarClip: vi.fn(),
      activo: vi.fn(() => false),
      pausarAnillo: vi.fn(),
      reanudarAnillo: vi.fn(),
    },
  };
}

let fixture: ComponentFixture<VigilanciaComponent>;

const q = <T extends Element = HTMLElement>(id: string): T | null => fixture.nativeElement.querySelector(`[data-testid="${id}"]`) as T | null;

async function montar(): Promise<Dobles> {
  const d = dobles();
  TestBed.configureTestingModule({});
  TestBed.overrideComponent(VigilanciaComponent, {
    set: {
      providers: [
        { provide: CamaraService, useValue: d.camara },
        { provide: DetectorVehiculosService, useValue: d.detector },
        { provide: SesionVigilanciaService, useValue: d.sesion },
        { provide: GrabadorClipService, useValue: d.grabador },
      ],
    },
  });
  fixture = TestBed.createComponent(VigilanciaComponent);
  await fixture.whenStable();
  const zona = q<HTMLButtonElement>('zona-tap');
  if (zona) vi.spyOn(zona, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300));
  return d;
}

describe('privacidad de la vigilancia (criterio 10)', () => {
  it('ningún archivo de vigilancia contacta la base directa, el proveedor ni incluye PII', () => {
    const archivos = readdirSync(DIRECTORIO)
      .filter((nombre) => nombre.endsWith('.ts') && !nombre.endsWith('.spec.ts'))
      .sort();
    expect(archivos.length).toBeGreaterThanOrEqual(5);
    for (const archivo of archivos) {
      const fuente = readFileSync(`${DIRECTORIO}/${archivo}`, 'utf8');
      expect(PROHIBIDOS.test(fuente), `${archivo} contiene un símbolo prohibido`).toBe(false);
    }
  });

  it('todo el flujo no realiza ninguna llamada de red', async () => {
    const fetchEspia = vi.fn(async () => new Response(''));
    const beaconEspia = vi.fn(() => false);
    vi.stubGlobal('fetch', fetchEspia);
    Object.defineProperty(globalThis.navigator, 'sendBeacon', { configurable: true, value: beaconEspia });
    const abrirOriginal = XMLHttpRequest.prototype.open;
    const xhrEspia = vi.fn();
    XMLHttpRequest.prototype.open = xhrEspia as unknown as typeof XMLHttpRequest.prototype.open;

    try {
      await montar();
      q<HTMLButtonElement>('btn-iniciar-vigilancia')!.click();
      await fixture.whenStable();
      q('zona-tap')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: 100, clientY: 165 }));
      await fixture.whenStable();

      expect(fetchEspia).not.toHaveBeenCalled();
      expect(beaconEspia).not.toHaveBeenCalled();
      expect(xhrEspia).not.toHaveBeenCalled();
      // Nada de consentimiento ni captcha: es una ruta sin ingesta.
      expect(fixture.nativeElement.querySelector('[data-testid="btn-consentir"]')).toBeNull();
      expect(fixture.nativeElement.querySelector('[data-testid*="captcha"]')).toBeNull();
    } finally {
      XMLHttpRequest.prototype.open = abrirOriginal;
      vi.unstubAllGlobals();
    }
  });

  it('al salir de la pantalla se detiene cámara y anillo, se cierra la sesión y se revoca cada clip', async () => {
    const d = await montar();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:x') });
    const revocar = vi.fn();
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revocar });
    await fixture.whenStable();

    q<HTMLButtonElement>('btn-iniciar-vigilancia')!.click();
    await fixture.whenStable();
    // Dos toques confirmados para acumular dos clips con sus Object URLs.
    for (let i = 0; i < 2; i += 1) {
      const zona = q<HTMLButtonElement>('zona-tap');
      if (zona) vi.spyOn(zona, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300));
      q('zona-tap')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: 100, clientY: 165 }));
      await fixture.whenStable();
    }

    fixture.destroy();
    expect(d.grabador.detenerAnillo).toHaveBeenCalled();
    expect(d.camara.detener).toHaveBeenCalled();
    expect(d.sesion.finalizar).toHaveBeenCalled();
    expect(revocar).toHaveBeenCalledWith('blob:clip-1');
    expect(revocar).toHaveBeenCalledWith('blob:clip-2');
  });
});
