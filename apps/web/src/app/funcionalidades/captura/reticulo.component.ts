import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Retículo de la marca manual (modo tap clásico, y respaldo cuando el detector no está disponible): cuatro esquinas
 * de 2 px `--qx-blue` que convergen hacia el punto tocado, un anillo que se cierra sobre él y el punto central,
 * con las líneas del isologo. Un halo claro lo mantiene legible sobre la calle. La animación (220 ms) se anula con
 * `prefers-reduced-motion`.
 */
@Component({
  selector: 'qx-reticulo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[style.left.%]': 'x() * 100', '[style.top.%]': 'y() * 100', 'aria-hidden': 'true', 'data-testid': 'reticulo' },
  template: `
    <svg viewBox="0 0 64 64" width="88" height="88" fill="none" stroke-linecap="round" stroke-linejoin="round">
      @for (capa of capas; track capa) {
        <g [attr.class]="capa">
          <g class="esquinas">
            <path d="M6 20V6h14M44 6h14v14M58 44v14H44M20 58H6V44" />
          </g>
          <circle class="anillo" cx="32" cy="32" r="11" />
          <path class="lineas" d="M24 24l5 5M40 24l-5 5M24 40l5-5M40 40l-5-5" />
        </g>
      }
      <circle cx="32" cy="32" r="3" class="centro" />
    </svg>
  `,
  styles: `
    :host { position: absolute; width: 88px; height: 88px; transform: translate(-50%, -50%); pointer-events: none; }
    svg { display: block; overflow: visible; }
    path, circle { vector-effect: non-scaling-stroke; }
    .halo { stroke: var(--qx-white); stroke-width: 5; opacity: 0.7; }
    .trazo { stroke: var(--qx-blue); stroke-width: 2; }
    .centro { fill: var(--qx-blue); stroke: var(--qx-white); stroke-width: 1.5; animation: punto 220ms ease-out both; transform-origin: 32px 32px; }
    .esquinas { transform-origin: 32px 32px; animation: converger 220ms cubic-bezier(0.2, 0.9, 0.3, 1.2) both; }
    .anillo { transform-origin: 32px 32px; animation: cerrar 220ms ease-out both; }
    .lineas { animation: aparecer 220ms ease-out both; }
    @keyframes converger { from { transform: scale(1.5); opacity: 0; } to { transform: scale(1); opacity: 1; } }
    @keyframes cerrar { from { transform: scale(2.4); opacity: 0; } to { transform: scale(1); opacity: 1; } }
    @keyframes punto { from { transform: scale(0); } to { transform: scale(1); } }
    @keyframes aparecer { from { opacity: 0; } to { opacity: 1; } }
    @media (prefers-reduced-motion: reduce) { .esquinas, .anillo, .lineas, .centro { animation: none; } }
  `,
})
export class ReticuloComponent {
  /** Fracción 0..1 del ancho del visor. */
  readonly x = input.required<number>();
  /** Fracción 0..1 del alto del visor. */
  readonly y = input.required<number>();

  protected readonly capas = ['halo', 'trazo'] as const;
}
