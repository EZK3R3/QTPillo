import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { Familia } from '@contratos/generated/ts/score_card.v3';

import { ETIQUETA_FAMILIA, variableFamilia } from './score-card.logica';

/**
 * `SignalChip` (§9.4): rectángulo `--qx-radius-sm` con el color de familia (§5.3) como borde
 * izquierdo de 3 px. La familia se nombra siempre en texto: el color no es la única señal.
 */
@Component({
  selector: 'qx-signal-chip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[style.--chip-color]': 'color()',
    '[attr.data-familia]': 'familia()',
    'data-testid': 'signal-chip',
  },
  template: `
    <span class="familia">{{ etiqueta() }}</span>
    @if (clave()) {
      <span class="clave">{{ clave() }}</span>
    }
  `,
  styles: `
    :host {
      display: inline-flex; align-items: baseline; gap: var(--qx-space-1); flex-wrap: wrap;
      padding: 1px var(--qx-space-2) 1px var(--qx-space-2);
      border-left: 3px solid var(--chip-color); border-radius: var(--qx-radius-sm);
      background: var(--qx-bg-subtle); max-width: 100%;
    }
    .familia { font: var(--qx-weight-bold) var(--qx-size-xs) / var(--qx-lh-xs) var(--qx-font); color: var(--qx-text); white-space: nowrap; }
    .clave { font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); color: var(--qx-text-muted); overflow-wrap: anywhere; }
  `,
})
export class SignalChipComponent {
  readonly familia = input.required<Familia>();
  /** Clave de la señal (`ia_generada_prob`…); opcional cuando el chip nombra solo la familia. */
  readonly clave = input('');

  protected readonly etiqueta = computed(() => ETIQUETA_FAMILIA[this.familia()] ?? this.familia());
  protected readonly color = computed(() => variableFamilia(this.familia()));
}
