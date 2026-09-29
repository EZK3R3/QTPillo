import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  input,
} from '@angular/core';

/** Desplazamiento máximo de la pupila dentro del ojo, en unidades del viewBox (hueco interior 83 − radio 51,7 − margen). */
export const MIRADA_MAXIMA = 22;

/**
 * Hacia dónde mira la pupila: el vector del centro del ojo al puntero, acotado a `MIRADA_MAXIMA`. `distancia` es la
 * distancia en px a la que la pupila llega al tope (más cerca, se mueve en proporción).
 */
export function mirada(dx: number, dy: number, distancia = 240): { x: number; y: number } {
  const largo = Math.hypot(dx, dy);
  if (!largo) return { x: 0, y: 0 };
  const alcance = (Math.min(largo, distancia) / distancia) * MIRADA_MAXIMA;
  return { x: Math.round((dx / largo) * alcance * 10) / 10, y: Math.round((dy / largo) * alcance * 10) / 10 };
}

/** true si la persona pidió menos movimiento: la preferencia de QTPillo (`data-movimiento`) o la del sistema. */
export function movimientoReducido(documento: Document): boolean {
  if (documento.documentElement.dataset['movimiento'] === 'reducido') return true;
  return documento.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/**
 * Símbolo de QTPillo animado (decorativo: `aria-hidden`; la marca la nombra el texto de al lado): el héroe de la portada
 * y la ilustración de «Quién decide» en `/infracciones/transparencia`. Al entrar se dibujan los trazos (ojo, ceja, nariz, sonrisa y guiño), aparece la pupila y destellan los tres
 * trazos de captura; después, cada 7 s, el ojo parpadea como un obturador y los trazos hacen «clic». Con un puntero fino
 * la pupila sigue al puntero; en pantallas táctiles mira a un lado y al otro de vez en cuando. `atento` (el CTA
 * «Reportar» con hover o foco) abre el ojo y adelanta los trazos: «lo vi».
 *
 * Sin animación con `prefers-reduced-motion` o con «Movimiento reducido» de QTPillo: el estado de reposo es el símbolo
 * completo, y el seguimiento del puntero no se activa.
 */
@Component({
  selector: 'qx-simbolo-vivo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.atento]': 'atento()', 'aria-hidden': 'true', 'data-testid': 'simbolo-vivo' },
  template: `
    <svg viewBox="40 40 715 452" fill="none" stroke-width="48" stroke-linecap="round" stroke-linejoin="round" focusable="false">
      <g class="ojo">
        <path class="trazo t1" pathLength="1" d="M66.6 290.6a107.1 107.1 0 1 0 214.2 0a107.1 107.1 0 1 0-214.2 0" />
        <g class="mirada"><g class="dilatar"><circle class="pupila" cx="173.7" cy="290.6" r="51.7" /></g></g>
      </g>
      <path class="trazo t2" pathLength="1" d="M64 133.1A147.7 147.7 0 0 1 158.9 98.6H539.2A147.7 147.7 0 0 0 634.2 64" />
      <path class="trazo t3" pathLength="1" d="M350.9 98.6V382.9" />
      <path class="trazo t4" pathLength="1" d="M182.1 397.3A195.7 195.7 0 0 0 476.5 404.6" />
      <path class="trazo t5" pathLength="1" d="M421.1 300.5A103.4 103.4 0 0 1 583.6 300.5" />
      <g class="rayos">
        <path class="rayo r1" pathLength="1" d="M637.1 193.9L664.8 145.9" />
        <path class="rayo r2" pathLength="1" d="M675.4 252.9L730.5 247.1" />
        <path class="rayo r3" pathLength="1" d="M650.2 318.6L687.3 359.8" />
      </g>
    </svg>
  `,
  styles: `
    :host { display: block; --tinta: var(--qx-logo-ink); --acento: var(--qx-logo-acento); }
    svg { display: block; width: 100%; height: auto; overflow: visible; }
    .trazo { stroke: var(--tinta); }
    .rayo { stroke: var(--acento); transform-box: fill-box; }
    .r1 { transform-origin: 0% 100%; } .r2 { transform-origin: 0% 50%; } .r3 { transform-origin: 0% 0%; }
    .pupila { fill: var(--acento); transform-box: fill-box; transform-origin: center; }
    .ojo, .dilatar { transform-box: fill-box; transform-origin: center; }
    .dilatar, .rayos { transition: transform 200ms ease-out; }
    .rayos { transform-box: fill-box; transform-origin: 0% 50%; }
    .mirada { transform: translate(var(--mirada-x, 0px), var(--mirada-y, 0px)); transition: transform 160ms ease-out; }
    :host(.atento) .dilatar { transform: scale(1.14); }
    :host(.atento) .rayos { transform: translateX(10px) scale(1.18); }
    @media (prefers-reduced-motion: no-preference) {
      .trazo, .rayo { stroke-dasharray: 1; animation: dibujar 720ms cubic-bezier(0.65, 0, 0.35, 1) both; }
      .t2 { animation-delay: 140ms; } .t3 { animation-delay: 300ms; } .t4 { animation-delay: 420ms; } .t5 { animation-delay: 560ms; }
      .rayo { animation: dibujar 320ms cubic-bezier(0.34, 1.56, 0.64, 1) 1000ms both, clic 7s ease-in-out 3.2s infinite; }
      .r2 { animation-delay: 1080ms, 3.25s; } .r3 { animation-delay: 1160ms, 3.3s; }
      .pupila { animation: asomar 460ms cubic-bezier(0.34, 1.56, 0.64, 1) 640ms both; }
      .ojo { animation: parpadeo 7s ease-in-out 3s infinite; }
      @media (hover: none) { .mirada { animation: mirar 11s ease-in-out 4s infinite; } }
    }
    @keyframes dibujar { from { stroke-dashoffset: 1; opacity: 0; } 2% { opacity: 1; } to { stroke-dashoffset: 0; opacity: 1; } }
    @keyframes asomar { from { transform: scale(0); } to { transform: scale(1); } }
    @keyframes parpadeo { 0%, 88%, 94%, 100% { transform: scaleY(1); } 91% { transform: scaleY(0.1); } }
    @keyframes clic { 0%, 93% { transform: scale(1); } 95% { transform: scale(0.5); } 97.5% { transform: scale(1.25); } 100% { transform: scale(1); } }
    @keyframes mirar {
      0%, 18%, 100% { transform: translate(0, 0); }
      26%, 40% { transform: translate(-20px, 6px); }
      50%, 64% { transform: translate(20px, -6px); }
      74% { transform: translate(0, 0); }
    }
    @media (forced-colors: active) { .trazo, .rayo { stroke: CanvasText; } .pupila { fill: CanvasText; } }
  `,
})
export class SimboloVivoComponent {
  /** El CTA de la portada está señalado (hover o foco): ojo atento. */
  readonly atento = input(false);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly documento = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    afterNextRender(() => this.seguirPuntero());
  }

  /** Con un puntero fino (ratón o lápiz) y sin movimiento reducido, la pupila mira hacia el puntero. */
  private seguirPuntero(): void {
    const ventana = this.documento.defaultView;
    if (!ventana?.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return;
    let pendiente = 0;
    let ultimo: PointerEvent | null = null;
    const aplicar = (): void => {
      pendiente = 0;
      const el = this.host.nativeElement;
      if (!ultimo || movimientoReducido(this.documento)) {
        el.style.removeProperty('--mirada-x');
        el.style.removeProperty('--mirada-y');
        return;
      }
      const caja = el.getBoundingClientRect();
      // Centro del ojo: (173,7 − 40) / 715 del ancho y (290,6 − 40) / 452 del alto del símbolo.
      const cx = caja.left + caja.width * 0.187;
      const cy = caja.top + caja.height * 0.554;
      const { x, y } = mirada(ultimo.clientX - cx, ultimo.clientY - cy);
      el.style.setProperty('--mirada-x', `${x}px`);
      el.style.setProperty('--mirada-y', `${y}px`);
    };
    const alMover = (e: PointerEvent): void => {
      ultimo = e;
      if (!pendiente) pendiente = ventana.requestAnimationFrame(aplicar);
    };
    ventana.addEventListener('pointermove', alMover, { passive: true });
    this.destroyRef.onDestroy(() => {
      ventana.removeEventListener('pointermove', alMover);
      if (pendiente) ventana.cancelAnimationFrame(pendiente);
    });
  }
}
