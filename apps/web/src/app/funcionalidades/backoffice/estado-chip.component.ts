import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { guiaEstado } from '../../compartido/estados/estados-guia';
import { presentarEstado } from '../../compartido/ui/estados';

/**
 * Estado del reporte en la densidad del backoffice: punto de 8 px con el color `-fill` del tono
 * (§5.1) y la etiqueta DEL PERSONAL (guia-estados.md §2.1, `estados-guia.ts`) en `--qx-text`. El portal sigue con la
 * etiqueta ciudadana (`qx-state-badge`). El significado del estado va en `title` (tooltip) y en `aria-description`;
 * la leyenda de la bandeja lo explica también en texto. El texto nombra siempre el estado (el color no es la única
 * señal) y el contraste del texto no depende de los pares `-fg`/`-bg` del tono.
 */
@Component({
  selector: 'qx-estado-chip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-tono]': 'tono()',
    '[attr.data-estado]': 'estado()',
    '[attr.title]': 'significado()',
    '[attr.aria-description]': 'significado()',
    'data-testid': 'estado-chip',
  },
  template: `<span class="punto" aria-hidden="true"></span>{{ etiqueta() }}`,
  styles: `
    :host {
      display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;
      font: var(--qx-weight-bold) var(--qx-size-xs) / var(--qx-lh-xs) var(--qx-font); color: var(--qx-text);
    }
    .punto { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--qx-neutral-fill); }
    :host([data-tono='info']) .punto { background: var(--qx-info-fill); }
    :host([data-tono='warning']) .punto { background: var(--qx-warning-fill); }
    :host([data-tono='success']) .punto { background: var(--qx-success-fill); }
    :host([data-tono='danger']) .punto { background: var(--qx-danger-fill); }
  `,
})
export class EstadoChipComponent {
  readonly estado = input<string | null | undefined>(null);

  private readonly guia = computed(() => guiaEstado(this.estado()));
  protected readonly tono = computed(() => presentarEstado(this.estado()).tono);
  protected readonly etiqueta = computed(() => this.guia()?.etiqueta_personal ?? 'Sin estado');
  protected readonly significado = computed(() => this.guia()?.significado ?? null);
}
