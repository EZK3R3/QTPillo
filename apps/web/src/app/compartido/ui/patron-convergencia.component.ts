import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';

const CONSULTA_REDUCIDO = '(prefers-reduced-motion: reduce)';

/** true si el sistema pide movimiento reducido. Sin `matchMedia` (SSR, jsdom) se asume que no. */
export function prefiereMovimientoReducido(ventana: { matchMedia?: Window['matchMedia'] } | undefined = globalThis as unknown as Window): boolean {
  try {
    return typeof ventana?.matchMedia === 'function' && ventana.matchMedia(CONSULTA_REDUCIDO).matches;
  } catch {
    return false;
  }
}

const limitar = (v: number) => Math.max(-1, Math.min(1, v));

/**
 * Patrón de convergencia (diseno-marca §7): el isologo convertido en diagrama. Cuatro nodos
 * (expansión arriba a la izquierda, conexión abajo a la derecha, como la X de la marca) cuyas líneas
 * convergen en un punto central rodeado de arcos: muchas comprobaciones convergen en una decisión humana.
 *
 * Decorativo (`aria-hidden`). Interacción sutil: las líneas se trazan al entrar en pantalla, un pulso
 * recorre cada línea hacia el centro y los arcos siguen levemente al puntero. Todo se desactiva con
 * `prefers-reduced-motion` y se pausa fuera de vista con `IntersectionObserver`.
 * `activo` (0-3) resalta un nodo; el 3 también resalta el centro (la decisión).
 */
@Component({
  selector: 'qx-patron-convergencia',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'aria-hidden': 'true',
    'data-testid': 'patron-convergencia',
    '[class.animado]': 'animado()',
    '[class.visible]': 'visible()',
    '[class.reducido]': 'movimientoReducido()',
    '[attr.data-activo]': 'activo()',
    '[style.--px]': 'desplazamiento().x',
    '[style.--py]': 'desplazamiento().y',
    '[style.--progreso]': 'progreso()',
  },
  template: `
    <svg viewBox="0 0 240 240" fill="none" focusable="false">
      <g class="arcos">
        <circle class="arco a1" cx="120" cy="120" r="36" pathLength="100" />
        <circle class="arco a2" cx="120" cy="120" r="64" pathLength="100" />
        <circle class="arco a3" cx="120" cy="120" r="94" pathLength="100" />
      </g>
      <g class="rama n0" [class.activa]="activo() === 0">
        <line class="linea" x1="44" y1="44" x2="120" y2="120" pathLength="1" />
        <line class="pulso" x1="44" y1="44" x2="120" y2="120" pathLength="1" />
        <g class="nodo"><circle class="anillo" cx="44" cy="44" r="17" /><circle class="relleno" cx="44" cy="44" r="6" /></g>
      </g>
      <g class="rama n1" [class.activa]="activo() === 1">
        <line class="linea" x1="196" y1="44" x2="120" y2="120" pathLength="1" />
        <line class="pulso p1" x1="196" y1="44" x2="120" y2="120" pathLength="1" />
        <g class="nodo"><circle class="relleno" cx="196" cy="44" r="9" /></g>
      </g>
      <g class="rama n2" [class.activa]="activo() === 2">
        <line class="linea" x1="44" y1="196" x2="120" y2="120" pathLength="1" />
        <line class="pulso p2" x1="44" y1="196" x2="120" y2="120" pathLength="1" />
        <g class="nodo"><circle class="relleno" cx="44" cy="196" r="9" /></g>
      </g>
      <g class="rama n3" [class.activa]="activo() === 3">
        <line class="linea" x1="196" y1="196" x2="120" y2="120" pathLength="1" />
        <line class="pulso p3" x1="196" y1="196" x2="120" y2="120" pathLength="1" />
        <g class="nodo"><polygon class="relleno" points="184,206 206,184 214,214" /></g>
      </g>
      <g class="centro" [class.activa]="activo() === 3">
        <circle class="halo" cx="120" cy="120" r="15" />
        <circle class="nucleo" cx="120" cy="120" r="6" />
      </g>
    </svg>
  `,
  styles: `
    :host { display: block; aspect-ratio: 1; max-width: 100%; color: var(--qx-border); --px: 0; --py: 0; --progreso: 1; }
    svg { display: block; width: 100%; height: 100%; overflow: visible; }
    .arcos { transform: translate(calc(var(--px) * 7px), calc(var(--py) * 7px)); transition: transform 180ms ease-out; }
    .nodo { transform: translate(calc(var(--px) * -3px), calc(var(--py) * -3px)); transition: transform 180ms ease-out; }
    .arco { stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; }
    .a1 { stroke-dasharray: 20 5; opacity: 0.7; }
    .a2 { stroke-dasharray: 34 8 12 8; opacity: 0.5; }
    .a3 { stroke-dasharray: 46 14; opacity: 0.35; }
    .linea {
      stroke: currentColor; stroke-width: 1.5; stroke-linecap: round;
      stroke-dasharray: 1; stroke-dashoffset: calc(1 - var(--progreso));
      transition: stroke-dashoffset 200ms ease-out, stroke 150ms;
    }
    .pulso { display: none; stroke: var(--qx-text-link); stroke-width: 3; stroke-linecap: round; stroke-dasharray: 0.06 0.94; stroke-dashoffset: 1; }
    :host(.animado) .pulso { display: inline; animation: fluir 3.2s linear infinite; animation-play-state: paused; }
    :host(.animado.visible) .pulso { animation-play-state: running; }
    .p1 { animation-delay: 0.8s !important; }
    .p2 { animation-delay: 1.6s !important; }
    .p3 { animation-delay: 2.4s !important; }
    @keyframes fluir { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0.06; } }
    .anillo { stroke: var(--qx-text-link); stroke-width: 1.5; }
    .relleno { transform-box: fill-box; transform-origin: center; transition: transform 150ms ease-out; }
    .n0 .relleno { fill: var(--qx-cyan); }
    .n1 .relleno { fill: var(--qx-green); }
    .n2 .relleno { fill: var(--qx-orange); }
    .n3 .relleno { fill: var(--qx-purple); }
    .rama.activa .linea { stroke: var(--qx-text-link); stroke-width: 2.5; }
    .rama.activa .relleno { transform: scale(1.25); }
    .halo { stroke: var(--qx-text-link); stroke-width: 1.5; opacity: 0.45; transition: opacity 150ms; }
    .nucleo { fill: var(--qx-text-link); }
    .centro.activa .halo { opacity: 1; stroke-width: 2.5; }
    :host(.reducido) *, :host(.reducido) { transition: none !important; animation: none !important; }
  `,
})
export class PatronConvergenciaComponent {
  /** Nodo resaltado (0-3) o null. */
  readonly activo = input<number | null>(null);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);

  readonly movimientoReducido = signal(prefiereMovimientoReducido());
  /** false mientras el patrón está fuera de la ventana: pausa el pulso y deja de seguir al puntero. */
  readonly visible = signal(true);
  /** 0-1: cuánto de cada línea está trazado. Con movimiento reducido siempre 1. */
  readonly progreso = signal(1);
  readonly desplazamiento = signal({ x: 0, y: 0 });
  readonly animado = computed(() => !this.movimientoReducido());

  private cuadroPendiente = 0;

  constructor() {
    afterNextRender(() => this.iniciar());
  }

  private iniciar(): void {
    const consulta = typeof matchMedia === 'function' ? matchMedia(CONSULTA_REDUCIDO) : null;
    if (consulta) {
      const alCambiar = () => {
        this.movimientoReducido.set(consulta.matches);
        if (consulta.matches) this.reposar();
      };
      consulta.addEventListener?.('change', alCambiar);
      this.destroyRef.onDestroy(() => consulta.removeEventListener?.('change', alCambiar));
    }

    if (typeof IntersectionObserver === 'function') {
      if (!this.movimientoReducido()) this.progreso.set(0);
      const observador = new IntersectionObserver(
        (entradas) => {
          for (const entrada of entradas) {
            this.visible.set(entrada.isIntersecting);
            if (this.movimientoReducido()) this.progreso.set(1);
            else this.progreso.update((p) => Math.max(p, Math.min(1, entrada.intersectionRatio * 1.8)));
          }
        },
        { threshold: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6] },
      );
      observador.observe(this.host.nativeElement);
      this.destroyRef.onDestroy(() => observador.disconnect());
    }

    const alMover = (evento: PointerEvent) => this.alMoverPuntero(evento);
    addEventListener('pointermove', alMover, { passive: true });
    this.destroyRef.onDestroy(() => {
      removeEventListener('pointermove', alMover);
      if (this.cuadroPendiente && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.cuadroPendiente);
    });
  }

  /** Sigue al puntero en toda la ventana, relativo al centro del patrón y acotado a ±1. */
  alMoverPuntero(evento: Pick<PointerEvent, 'clientX' | 'clientY' | 'pointerType'>): void {
    if (this.movimientoReducido() || !this.visible() || evento.pointerType === 'touch') return;
    const caja = this.host.nativeElement.getBoundingClientRect();
    if (!caja.width || !caja.height) return;
    const alcance = Math.max(caja.width, 320);
    const x = limitar((evento.clientX - (caja.left + caja.width / 2)) / alcance);
    const y = limitar((evento.clientY - (caja.top + caja.height / 2)) / alcance);
    const aplicar = () => {
      this.cuadroPendiente = 0;
      this.desplazamiento.set({ x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 });
    };
    if (typeof requestAnimationFrame !== 'function') return aplicar();
    if (!this.cuadroPendiente) this.cuadroPendiente = requestAnimationFrame(aplicar);
  }

  private reposar(): void {
    this.progreso.set(1);
    this.desplazamiento.set({ x: 0, y: 0 });
  }
}
