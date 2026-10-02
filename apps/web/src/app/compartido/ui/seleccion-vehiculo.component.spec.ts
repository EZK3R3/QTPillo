import { Component, signal, viewChild } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { vi } from 'vitest';

import type { Deteccion, EstadoDetector, ResultadoSeleccion } from '../../funcionalidades/captura/deteccion/deteccion';
import type { Ajuste, Tamano } from '../../funcionalidades/captura/servicios/tap';
import { SeleccionVehiculoComponent } from './seleccion-vehiculo.component';

/**
 * T12 — selección «lock-on»: cajas del detector, fijar al tocar o con Intro, seguimiento, marca manual de respaldo,
 * Escape, anuncio accesible y el resultado en coordenadas del fotograma con la forma de metadatos_captura.v1.objetivo.
 * El elemento mide 400×300 y el fotograma 800×600 (misma proporción): cover no recorta y las fracciones coinciden.
 */

const CARRO: Deteccion = { bbox: [0.1, 0.4, 0.3, 0.3], clase: 'car', confianza: 0.87 };
const MOTO: Deteccion = { bbox: [0.6, 0.5, 0.2, 0.3], clase: 'motorcycle', confianza: 0.64 };

@Component({
  imports: [SeleccionVehiculoComponent],
  template: `
    <div style="position: relative; width: 400px; height: 300px">
      <qx-seleccion-vehiculo [detecciones]="detecciones()" [fotograma]="fotograma()" [estadoDetector]="estado()" [ajuste]="ajuste()" [fuente]="fuente()" (seleccion)="emitidas.push($event)" (confirmado)="confirmadas.push($event)" />
    </div>
  `,
})
class AnfitrionComponent {
  readonly detecciones = signal<readonly Deteccion[]>([CARRO, MOTO]);
  readonly fotograma = signal<Tamano>({ ancho: 800, alto: 600 });
  readonly estado = signal<EstadoDetector>('listo');
  readonly ajuste = signal<Ajuste>('cover');
  readonly fuente = signal<HTMLImageElement | null>(null);
  readonly emitidas: (ResultadoSeleccion | null)[] = [];
  readonly confirmadas: (ResultadoSeleccion | null)[] = [];
  readonly seleccion = viewChild.required(SeleccionVehiculoComponent);
}

let fixture: ComponentFixture<AnfitrionComponent>;
let vibrar: ReturnType<typeof vi.fn>;

async function montar(parcial: { detecciones?: readonly Deteccion[]; estado?: EstadoDetector; ajuste?: Ajuste; fotograma?: Tamano } = {}) {
  vibrar = vi.fn(() => true);
  Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrar });
  fixture = TestBed.createComponent(AnfitrionComponent);
  const a = fixture.componentInstance;
  if (parcial.detecciones) a.detecciones.set(parcial.detecciones);
  if (parcial.estado) a.estado.set(parcial.estado);
  if (parcial.ajuste) a.ajuste.set(parcial.ajuste);
  if (parcial.fotograma) a.fotograma.set(parcial.fotograma);
  await fixture.whenStable();
  const zona = q<HTMLButtonElement>('zona-tap')!;
  vi.spyOn(zona, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300));
  return a;
}

const q = <T extends Element = HTMLElement>(id: string) => fixture.nativeElement.querySelector(`[data-testid="${id}"]`) as T | null;
const todos = (id: string) => [...fixture.nativeElement.querySelectorAll(`[data-testid="${id}"]`)] as HTMLElement[];
const ultima = () => fixture.componentInstance.emitidas.at(-1);

async function tocar(x: number, y: number) {
  q('zona-tap')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: x * 400, clientY: y * 300 }));
  await fixture.whenStable();
}

async function tecla(key: string) {
  const zona = q<HTMLButtonElement>('zona-tap')!;
  zona.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  if (key === 'Enter') zona.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
  await fixture.whenStable();
}

describe('qx-seleccion-vehiculo', () => {
  afterEach(() => {
    delete (navigator as unknown as Record<string, unknown>)['vibrate'];
    vi.restoreAllMocks();
  });

  it('dibuja una caja por vehículo con su etiqueta en español y el indicador de detección asistida', async () => {
    await montar();
    const cajas = todos('caja-vehiculo');
    expect(cajas).toHaveLength(2);
    expect(cajas.map((c) => c.textContent?.trim())).toEqual(['Carro · 87 %', 'Moto · 64 %']);
    expect(cajas[0]!.style.left).toBe('10%');
    expect(cajas[0]!.style.width).toBe('30%');
    expect(q('indicador-deteccion')!.textContent?.trim()).toBe('Detección asistida · toca el vehículo');
    expect(q('zona-tap')!.getAttribute('aria-label')).toContain('Intro recorre los 2 vehículos detectados');
    expect(q('objetivo-fijado')).toBeNull();
  });

  it('tocar dentro de una caja la fija: lock-on, vibración, anuncio y objetivo con la forma del contrato', async () => {
    await montar();
    await tocar(0.25, 0.55);
    const fijado = q('objetivo-fijado')!;
    expect(fijado.textContent?.trim()).toBe('Vehículo marcado · Carro 87 %');
    expect(todos('caja-vehiculo')).toHaveLength(1);
    expect(vibrar).toHaveBeenCalledWith(30);
    expect(q('anuncio-seleccion')!.textContent).toBe('Vehículo marcado: Carro, 87 %');
    expect(q('seleccion-vehiculo')!.getAttribute('data-modo')).toBe('objetivo');
    expect(ultima()).toEqual({
      tap: { x: 0.25, y: 0.55 },
      objetivo: { bbox: [0.1, 0.4, 0.3, 0.3], clase: 'car', confianza: 0.87, detector: 'efficientdet-lite0', seleccion: 'tap' },
    });
    expect(q('reticulo')).toBeNull();
  });

  it('tocar otra caja cambia de objetivo', async () => {
    await montar();
    await tocar(0.25, 0.55);
    await tocar(0.7, 0.6);
    expect(q('objetivo-fijado')!.textContent).toContain('Moto 64 %');
    expect(ultima()?.objetivo?.clase).toBe('motorcycle');
  });

  it('tocar fuera de las cajas deja la marca manual con el retículo y sin objetivo', async () => {
    await montar();
    await tocar(0.9, 0.1);
    expect(q('reticulo')).not.toBeNull();
    expect(q('objetivo-fijado')).toBeNull();
    expect(ultima()).toEqual({ tap: { x: 0.9, y: 0.1 } });
    expect(q('anuncio-seleccion')!.textContent).toBe('Punto marcado. Puedes tocar un vehículo detectado para fijarlo');
    expect(vibrar).not.toHaveBeenCalled();
  });

  it('el objetivo fijado sigue al vehículo y el tap se mueve con él', async () => {
    const a = await montar();
    await tocar(0.25, 0.55); // anclaje en el centro del carro
    a.detecciones.set([{ ...CARRO, bbox: [0.14, 0.42, 0.3, 0.3], confianza: 0.9 }, MOTO]);
    await fixture.whenStable();
    expect(ultima()).toEqual({
      tap: { x: 0.29, y: 0.57 },
      objetivo: { bbox: [0.14, 0.42, 0.3, 0.3], clase: 'car', confianza: 0.9, detector: 'efficientdet-lite0', seleccion: 'tap' },
    });
    expect(todos('caja-vehiculo')).toHaveLength(1);
    // Si el vehículo sale de cuadro, el objetivo se queda donde estaba.
    a.detecciones.set([MOTO]);
    await fixture.whenStable();
    expect(q('objetivo-fijado')).not.toBeNull();
    expect(fixture.componentInstance.seleccion().resultado()?.objetivo?.bbox).toEqual([0.14, 0.42, 0.3, 0.3]);
  });

  it('teclado: Intro recorre los vehículos de izquierda a derecha (selección detector), flechas pasan a manual y Escape quita', async () => {
    await montar({ detecciones: [MOTO, CARRO] });
    await tecla('Enter');
    expect(ultima()?.objetivo?.clase).toBe('car');
    expect(ultima()?.objetivo?.seleccion).toBe('detector');
    expect(ultima()?.tap).toEqual({ x: 0.25, y: 0.55 });
    await tecla('Enter');
    expect(ultima()?.objetivo?.clase).toBe('motorcycle');
    await tecla('Enter');
    expect(ultima()?.objetivo?.clase).toBe('car');
    await tecla('ArrowRight');
    expect(ultima()?.objetivo).toBeUndefined();
    expect(ultima()?.tap).toEqual({ x: 0.3, y: 0.55 });
    expect(q('reticulo')).not.toBeNull();
    await tecla('Escape');
    expect(ultima()).toBeNull();
    expect(q('reticulo')).toBeNull();
    expect(q('anuncio-seleccion')!.textContent).toBe('Marca quitada');
  });

  it('sin detector (no disponible o cargando) todo toque es manual y el indicador lo dice', async () => {
    const a = await montar({ detecciones: [], estado: 'no_disponible' });
    expect(q('indicador-deteccion')!.textContent?.trim()).toBe('Selección manual');
    expect(q('indicador-deteccion')!.getAttribute('data-estado')).toBe('no_disponible');
    await tocar(0.5, 0.5);
    expect(ultima()).toEqual({ tap: { x: 0.5, y: 0.5 } });
    expect(q('anuncio-seleccion')!.textContent).toBe('Punto marcado');
    await tecla('Enter');
    expect(ultima()).toEqual({ tap: { x: 0.5, y: 0.5 } });
    a.estado.set('cargando');
    await fixture.whenStable();
    expect(q('indicador-deteccion')!.textContent?.trim()).toBe('Detección asistida cargando…');
    expect(q('zona-tap')!.getAttribute('aria-label')).toContain('flechas');
  });

  it('limpiar() quita la marca y emite null; resultado() sin marca es null', async () => {
    await montar();
    const componente = fixture.componentInstance.seleccion();
    expect(componente.resultado()).toBeNull();
    await tocar(0.25, 0.55);
    componente.limpiar();
    await fixture.whenStable();
    expect(ultima()).toBeNull();
    expect(q('objetivo-fijado')).toBeNull();
    const emitidas = fixture.componentInstance.emitidas.length;
    componente.limpiar();
    expect(fixture.componentInstance.emitidas.length).toBe(emitidas);
  });

  it("ajuste 'contain': un toque en la franja se lleva al borde de la imagen", async () => {
    // Fotograma 4:3 vertical (600×800) en 400×300: imagen de 225×300 con franjas de 87,5 px.
    await montar({ detecciones: [], ajuste: 'contain', fotograma: { ancho: 600, alto: 800 } });
    await tocar(0.1, 0.5);
    expect(ultima()).toEqual({ tap: { x: 0, y: 0.5 } });
  });

  it('la lupa copia 2× la zona del fotograma alrededor del toque y se muestra un instante', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const drawImage = vi.fn();
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
      const a = await montar();
      const img = document.createElement('img');
      a.fuente.set(img);
      await fixture.whenStable();
      await tocar(0.25, 0.55);
      // Elemento 400×300 y fotograma 800×600: escala 0,5 → lado 112 / (0,5 × 2) = 112 px, centrado en (200, 330).
      expect(drawImage).toHaveBeenCalledWith(img, 144, 274, 112, 112, 0, 0, expect.any(Number), expect.any(Number));
      expect(q('lupa')!.classList.contains('visible')).toBe(true);
      // Caja del carro en 40,120 de 120×90 px con su rótulo encima (y 92..116): debajo no cabe (300 px de alto), así que
      // va a la derecha de la caja y bajo la línea del rótulo, que se extiende hacia ese lado. Nunca sobre el rótulo ni la caja.
      expect(q('lupa')!.style.left).toBe('168px');
      expect(q('lupa')!.style.top).toBe('124px');
      vi.advanceTimersByTime(1500);
      await fixture.whenStable();
      expect(q('lupa')!.classList.contains('visible')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('con la caja pegada arriba (rótulo dentro) la lupa va debajo de la caja y sigue al objetivo', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
    const arriba: Deteccion = { bbox: [0.3, 0.02, 0.3, 0.3], clase: 'car', confianza: 0.8 };
    const a = await montar({ detecciones: [arriba] });
    a.fuente.set(document.createElement('img'));
    await fixture.whenStable();
    await tocar(0.45, 0.17);
    expect(q('objetivo-fijado')!.querySelector('.rotulo')!.classList.contains('dentro')).toBe(true);
    // Caja en 120,6 de 120×90 px; toque en (180, 51): debajo, centrada en el toque.
    expect(q('lupa')!.style.left).toBe('124px');
    expect(q('lupa')!.style.top).toBe('104px');
    // El vehículo se desplaza 20 px a la derecha: la lupa lo acompaña sin pisarlo.
    a.detecciones.set([{ ...arriba, bbox: [0.35, 0.02, 0.3, 0.3] }]);
    await fixture.whenStable();
    expect(q('lupa')!.style.left).toBe('144px');
    expect(q('lupa')!.style.top).toBe('104px');
  });

  it('confirmado: se emite con el tap y con Intro, pero no al seguir el objetivo ni al limpiar', async () => {
    const a = await montar();
    expect(a.confirmadas).toHaveLength(0);
    await tocar(0.25, 0.55);
    expect(a.confirmadas).toHaveLength(1);
    expect(a.confirmadas.at(-1)?.objetivo?.clase).toBe('car');
    // El objetivo fijado se mueve: cambia `seleccion`, pero no hay un toque confirmado nuevo.
    a.detecciones.set([{ ...CARRO, bbox: [0.14, 0.42, 0.3, 0.3], confianza: 0.9 }, MOTO]);
    await fixture.whenStable();
    expect(a.confirmadas).toHaveLength(1);
    expect(a.emitidas.length).toBeGreaterThan(1);
    // Intro vuelve a confirmar.
    await tecla('Enter');
    expect(a.confirmadas).toHaveLength(2);
    // limpiar() solo emite `seleccion` null; no es un toque.
    a.seleccion().limpiar();
    await fixture.whenStable();
    expect(a.confirmadas).toHaveLength(2);
    expect(a.emitidas.at(-1)).toBeNull();
  });
});
