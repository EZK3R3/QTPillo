import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideFlaskConical, lucideTriangleAlert } from '@ng-icons/lucide';

import { AVISO_MEZCLA, insigniasOrigen, type OrigenTerritorial } from './mapa-territorial.logica';

/**
 * Insignias de origen de un bloque del mapa territorial (DA-73): «Origen: Reales + Simulados» mientras algún origen
 * marcado no sea real y «Mezcla de orígenes: no son métricas oficiales» mientras haya más de uno. Texto con ícono,
 * nunca solo color. Con solo reales no pinta nada. `lugar` distingue los `data-testid` (mapa, kpis, tabla, detalle).
 */
@Component({
  selector: 'qx-insignia-origen',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ lucideFlaskConical, lucideTriangleAlert })],
  template: `
    @if (insignias().texto; as texto) {
      <span class="insignia" [attr.data-testid]="'insignia-origen-' + lugar()">
        <ng-icon name="lucideFlaskConical" size="16" strokeWidth="1.5" aria-hidden="true" />{{ texto }}
      </span>
    }
    @if (insignias().mezcla) {
      <span class="insignia mezcla" [attr.data-testid]="'aviso-mezcla-' + lugar()">
        <ng-icon name="lucideTriangleAlert" size="16" strokeWidth="1.5" aria-hidden="true" />{{ avisoMezcla }}
      </span>
    }
  `,
  styles: `
    :host { display: inline-flex; flex-wrap: wrap; gap: var(--qx-space-1); }
    :host(:empty) { display: none; }
    .insignia {
      display: inline-flex; align-items: center; gap: var(--qx-space-1); padding: 2px var(--qx-space-2);
      border: 1px solid var(--qx-warning-fill); border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg);
      color: var(--qx-warning); font: var(--qx-weight-bold) var(--qx-size-xs) / var(--qx-lh-xs) var(--qx-font);
    }
    .mezcla { border-color: var(--qx-danger-fill); background: var(--qx-danger-bg); color: var(--qx-danger); }
  `,
})
export class InsigniaOrigenComponent {
  readonly origenes = input.required<readonly OrigenTerritorial[]>();
  readonly lugar = input.required<string>();

  protected readonly insignias = computed(() => insigniasOrigen(this.origenes()));
  protected readonly avisoMezcla = AVISO_MEZCLA;
}
