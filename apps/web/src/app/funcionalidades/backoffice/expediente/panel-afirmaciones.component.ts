import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import type { TarjetaAfirmacion } from './afirmaciones.logica';
import type { IdGrupo } from './grupos.logica';
import { TarjetaAfirmacionComponent } from './tarjeta-afirmacion.component';

/**
 * Panel de afirmaciones de la mesa de decisión (DA-82): lo que el sistema afirma de este caso, junto a la evidencia y
 * a la vista sin desplazarse: la infracción a todo el ancho, vehículo y evaluación, hechos y custodia en dos columnas
 * y, si aplica, pico y placa en una línea. Cada «Detalle» abre su apartado.
 */
@Component({
  selector: 'qx-panel-afirmaciones',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TarjetaAfirmacionComponent],
  host: { 'data-testid': 'panel-afirmaciones' },
  template: `
    @for (t of tarjetas(); track t.tipo) {
      <qx-tarjeta-afirmacion [tarjeta]="t" [class.ancha]="t.tipo === 'infraccion' || t.tipo === 'picoplaca'" (verDetalle)="verDetalle.emit($event)" />
    }
  `,
  styles: `
    :host { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--qx-space-2); align-content: start; }
    .ancha { grid-column: 1 / -1; }
    @media (max-width: 339.98px) { :host { grid-template-columns: 1fr; } }
  `,
})
export class PanelAfirmacionesComponent {
  readonly tarjetas = input.required<readonly TarjetaAfirmacion[]>();
  readonly verDetalle = output<IdGrupo>();
}
