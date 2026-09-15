import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { presentarEstado } from './estados';

/**
 * `StateBadge` (§9.4): píldora con fondo `-bg`, texto `-fg` y punto de 6 px `-fill` del estado.
 * El texto siempre está presente: el color nunca es la única señal.
 */
@Component({
  selector: 'qx-state-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="badge" [attr.data-tono]="presentacion().tono" data-testid="badge-estado">
      <span class="punto" aria-hidden="true"></span>{{ presentacion().etiqueta }}
    </span>
  `,
  styles: `
    :host { display: inline-flex; }
    .badge {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 2px var(--qx-space-2) 2px 6px; border-radius: var(--qx-radius-pill);
      font: var(--qx-weight-bold) var(--qx-size-xs) / var(--qx-lh-xs) var(--qx-font);
      white-space: nowrap; letter-spacing: 0.01em;
    }
    .punto { width: 6px; height: 6px; border-radius: 50%; flex: none; }
    [data-tono='info'] { background: var(--qx-info-bg); color: var(--qx-info); }
    [data-tono='info'] .punto { background: var(--qx-info-fill); }
    [data-tono='warning'] { background: var(--qx-warning-bg); color: var(--qx-warning); }
    [data-tono='warning'] .punto { background: var(--qx-warning-fill); }
    [data-tono='success'] { background: var(--qx-success-bg); color: var(--qx-success); }
    [data-tono='success'] .punto { background: var(--qx-success-fill); }
    [data-tono='danger'] { background: var(--qx-danger-bg); color: var(--qx-danger); }
    [data-tono='danger'] .punto { background: var(--qx-danger-fill); }
    [data-tono='neutral'] { background: var(--qx-neutral-bg); color: var(--qx-neutral); }
    [data-tono='neutral'] .punto { background: var(--qx-neutral-fill); }
  `,
})
export class StateBadgeComponent {
  /** Valor de `estado_reporte`; null/desconocido se presenta neutro. */
  readonly estado = input<string | null | undefined>(null);

  protected readonly presentacion = computed(() => presentarEstado(this.estado()));
}
