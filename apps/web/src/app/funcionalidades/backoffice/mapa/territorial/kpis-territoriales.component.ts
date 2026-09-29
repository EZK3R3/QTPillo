import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowDownRight, lucideArrowRight, lucideArrowUpRight } from '@ng-icons/lucide';

import { InsigniaOrigenComponent } from './insignia-origen.component';
import type { KpiTerritorial, OrigenTerritorial } from './mapa-territorial.logica';

const ICONO_TENDENCIA = { sube: 'lucideArrowUpRight', baja: 'lucideArrowDownRight', igual: 'lucideArrowRight' } as const;
const TEXTO_TENDENCIA = { sube: 'Sube', baja: 'Baja', igual: 'Estable' } as const;

/**
 * Tarjetas del alcance visible: total con su tendencia frente al periodo anterior (ícono y palabra, no solo color),
 * territorios con reportes, concentración en los tres primeros, fuera del área mapeada y reparto por origen. Las
 * cifras usan la tinta de texto; la insignia de origen acompaña al bloque cuando algún origen no es real.
 */
@Component({
  selector: 'qx-kpis-territoriales',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, InsigniaOrigenComponent],
  viewProviders: [provideIcons({ lucideArrowUpRight, lucideArrowDownRight, lucideArrowRight })],
  template: `
    <section class="kpis" aria-label="Resumen del alcance" data-testid="kpis-territoriales">
      <qx-insignia-origen [origenes]="origenes()" lugar="kpis" />
      <ul>
        @for (k of kpis(); track k.testid) {
          <li class="tarjeta" [attr.data-testid]="k.testid" [class.principal]="$first">
            <span class="titulo">{{ k.titulo }}</span>
            <span class="valor">{{ k.valor }}</span>
            <span class="detalle">
              @if (k.tendencia; as t) {
                <span class="tendencia" [attr.data-tendencia]="t" [attr.data-testid]="k.testid + '-tendencia'">
                  <ng-icon [name]="iconos[t]" size="16" strokeWidth="2" aria-hidden="true" />{{ textos[t] }}
                </span>
              }
              <span>{{ k.detalle }}</span>
            </span>
          </li>
        }
      </ul>
    </section>
  `,
  styles: `
    :host { display: block; }
    .kpis { display: grid; gap: var(--qx-space-2); }
    qx-insignia-origen:empty { display: none; }
    ul { display: grid; grid-template-columns: repeat(auto-fit, minmax(11.5rem, 1fr)); gap: var(--qx-space-2); margin: 0; padding: 0; list-style: none; }
    .tarjeta { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg); }
    .tarjeta.principal { border-color: var(--qx-border); background: var(--qx-bg-subtle); }
    .titulo { font: var(--qx-weight-bold) var(--qx-size-xs) / var(--qx-lh-xs) var(--qx-font); color: var(--qx-text-muted); }
    .valor { font: var(--qx-weight-bold) var(--qx-size-h3) / var(--qx-lh-h3) var(--qx-font); color: var(--qx-text); overflow-wrap: anywhere; }
    .detalle { font-size: var(--qx-size-xs); line-height: var(--qx-lh-xs); color: var(--qx-text-muted); }
    .tendencia {
      display: inline-flex; align-items: center; gap: 2px; margin-right: var(--qx-space-1); padding: 0 6px 0 4px; border: 1px solid var(--qx-border-soft);
      border-radius: var(--qx-radius-pill); background: var(--qx-bg); color: var(--qx-text); font-weight: var(--qx-weight-bold); line-height: 18px;
    }
  `,
})
export class KpisTerritorialesComponent {
  readonly kpis = input.required<readonly KpiTerritorial[]>();
  readonly origenes = input.required<readonly OrigenTerritorial[]>();

  protected readonly iconos = ICONO_TENDENCIA;
  protected readonly textos = TEXTO_TENDENCIA;
}
