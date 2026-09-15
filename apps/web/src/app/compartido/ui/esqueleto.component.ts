import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/**
 * Esqueleto de carga (§9.5): barras con la forma del contenido, no un spinner.
 * La animación respeta `prefers-reduced-motion` por la regla global de styles.css.
 */
@Component({
  selector: 'qx-esqueleto',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="grupo" aria-hidden="true" data-testid="esqueleto">
      @for (barra of barras(); track $index) {
        <div class="barra" [style.width]="barra" [style.height]="alto()"></div>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .grupo { display: flex; flex-direction: column; gap: var(--qx-space-2); }
    .barra {
      border-radius: var(--qx-radius-sm);
      background: linear-gradient(90deg, var(--qx-bg-sunken) 0%, var(--qx-bg-subtle) 50%, var(--qx-bg-sunken) 100%);
      background-size: 200% 100%; animation: brillo 1.4s ease-in-out infinite;
    }
    @keyframes brillo { from { background-position: 200% 0; } to { background-position: -200% 0; } }
  `,
})
export class EsqueletoComponent {
  /** Número de barras. La última se acorta para imitar un párrafo. */
  readonly lineas = input(3);
  readonly alto = input('16px');
  readonly ancho = input('100%');

  protected readonly barras = computed(() => {
    const n = Math.max(1, this.lineas());
    return Array.from({ length: n }, (_, i) => (n > 1 && i === n - 1 ? '60%' : this.ancho()));
  });
}
