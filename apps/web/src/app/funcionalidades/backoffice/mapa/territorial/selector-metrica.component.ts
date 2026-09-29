import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import { AYUDA_METRICA, ETIQUETA_METRICA, METRICAS, type MetricaTerritorial } from './mapa-territorial.logica';

let contador = 0;

/**
 * Métrica que colorea el mapa: un grupo de radios nativos (flechas para moverse, una sola marcada) con aspecto de
 * control segmentado. La ayuda de la métrica elegida queda debajo como texto.
 */
@Component({
  selector: 'qx-selector-metrica',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset class="selector" data-testid="selector-metrica" [attr.aria-describedby]="idAyuda">
      <legend>Colorear por</legend>
      <div class="opciones">
        @for (m of metricas; track m) {
          <label class="opcion" [class.activa]="metrica() === m">
            <input type="radio" [name]="nombre" [value]="m" [checked]="metrica() === m" (change)="cambio.emit(m)" [attr.data-testid]="'metrica-' + m" />
            <span>{{ etiqueta[m] }}</span>
          </label>
        }
      </div>
      <p class="ayuda" [id]="idAyuda">{{ ayuda[metrica()] }}</p>
    </fieldset>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .selector { margin: 0; padding: 0; border: 0; min-width: 0; }
    legend { padding: 0; margin-bottom: var(--qx-space-1); font: var(--qx-weight-bold) var(--qx-size-sm) / var(--qx-lh-sm) var(--qx-font); color: var(--qx-text); }
    .opciones { display: inline-flex; flex-wrap: wrap; gap: 2px; padding: 2px; border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); }
    .opcion { position: relative; display: inline-flex; align-items: center; min-height: 40px; padding: 0 var(--qx-space-3); border-radius: var(--qx-radius-sm); color: var(--qx-text-body); font-size: var(--qx-size-sm); cursor: pointer; }
    .opcion input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
    .opcion.activa { background: var(--qx-btn-bg); color: var(--qx-btn-fg); font-weight: var(--qx-weight-bold); }
    .opcion:has(input:focus-visible) { box-shadow: var(--qx-focus-ring); }
    .ayuda { margin: var(--qx-space-1) 0 0; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
  `,
})
export class SelectorMetricaComponent {
  readonly metrica = input.required<MetricaTerritorial>();
  readonly cambio = output<MetricaTerritorial>();

  protected readonly metricas = METRICAS;
  protected readonly etiqueta = ETIQUETA_METRICA;
  protected readonly ayuda = AYUDA_METRICA;
  protected readonly nombre = `metrica-${++contador}`;
  protected readonly idAyuda = `metrica-ayuda-${contador}`;
}
