import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { presentarEstado } from '../../compartido/ui/estados';

/**
 * Estado del reporte en la densidad del backoffice: punto de 8 px con el color `-fill` del tono
 * (§5.1) y la etiqueta en `--qx-text`. El texto nombra siempre el estado (el color no es la única
 * señal) y el contraste del texto no depende de los pares `-fg`/`-bg` del tono.
 */
@Component({
  selector: 'qx-estado-chip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-tono]': 'presentacion().tono', 'data-testid': 'estado-chip' },
  template: `<span class="punto" aria-hidden="true"></span>{{ presentacion().etiqueta }}`,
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

  protected readonly presentacion = computed(() => presentarEstado(this.estado()));
}
