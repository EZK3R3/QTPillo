import { ChangeDetectionStrategy, Component, output } from '@angular/core';

import { GUIA_ESTADOS } from '../../compartido/estados/estados-guia';
import { EstadoChipComponent } from './estado-chip.component';
import { ESTADOS_BANDEJA } from './servicios/bandeja.service';

/**
 * «Qué significa cada estado» de la bandeja (`<details>`, `leyenda-estados`): cada estado en el orden de
 * `ESTADOS_BANDEJA` con su significado y qué hacer de `estados-guia.ts`, y el botón de la guía completa, que avisa con
 * `guiaCompleta` (la bandeja abre el diálogo diferido). En móvil (< 768 px) el resumen y el botón miden 44 px y cada
 * estado ocupa una sola columna.
 */
@Component({
  selector: 'qx-leyenda-estados',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EstadoChipComponent],
  template: `
    <details class="leyenda" data-testid="leyenda-estados">
      <summary>Qué significa cada estado</summary>
      <dl>
        @for (ficha of fichas; track ficha.estado) {
          <div [attr.data-testid]="'leyenda-' + ficha.estado">
            <dt><qx-estado-chip [estado]="ficha.estado" /></dt>
            <dd>
              <p>{{ ficha.significado }}</p>
              <p><strong>Qué hacer:</strong> {{ ficha.que_hacer.join(' ') }}</p>
            </dd>
          </div>
        }
      </dl>
      <button type="button" class="guia-completa" (click)="guiaCompleta.emit()" data-testid="btn-guia-completa-bandeja">
        Guía completa: estados, corridas, eventos de la cadena y qué no hacer nunca
      </button>
    </details>
  `,
  styles: `
    :host { display: block; }
    .leyenda { margin-bottom: var(--qx-space-3); font-size: var(--qx-size-sm); }
    summary { display: inline-flex; align-items: center; min-height: 32px; cursor: pointer; font-weight: var(--qx-weight-bold); color: var(--qx-text-link); }
    dl { display: grid; gap: var(--qx-space-2); margin: var(--qx-space-2) 0 0; padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    dl div { display: grid; grid-template-columns: minmax(10rem, max-content) 1fr; gap: var(--qx-space-2); }
    dd { margin: 0; color: var(--qx-text-body); }
    dd p { margin: 0 0 2px; }
    .guia-completa { min-height: 32px; margin-top: var(--qx-space-2); padding: 0; border: 0; background: none; color: var(--qx-text-link); font: inherit; text-decoration: underline; cursor: pointer; }
    @media (max-width: 767.98px) {
      summary, .guia-completa { min-height: var(--qx-tap-min); }
      dl div { grid-template-columns: 1fr; }
    }
  `,
})
export class LeyendaEstadosComponent {
  /** Pide la guía completa de estados y eventos (la bandeja la abre en un diálogo diferido). */
  readonly guiaCompleta = output<void>();

  /** Fichas de la guía en el orden de la bandeja. */
  protected readonly fichas = ESTADOS_BANDEJA.map((estado) => GUIA_ESTADOS[estado]);
}
