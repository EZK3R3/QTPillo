import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import type { Etiqueta } from './verificacion.logica';

/** Etiqueta humana de un valor de enum o, si no la tiene, el valor crudo en mono. */
@Component({
  selector: 'qx-etiqueta-enum',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (etiqueta().crudo) {
      <code class="qx-mono" data-testid="valor-crudo">{{ etiqueta().texto }}</code>
    } @else {
      <span>{{ etiqueta().texto }}</span>
    }
  `,
  styles: `
    :host { display: inline; }
    code { color: var(--qx-text-body); white-space: nowrap; }
  `,
})
export class EtiquetaEnumComponent {
  readonly etiqueta = input.required<Etiqueta>();
}
