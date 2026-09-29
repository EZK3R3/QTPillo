import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import { ETIQUETA_CAPA, type CapaOverlay } from './evidence-viewer.logica';

/**
 * Leyenda conmutable de las capas del visor (T14): una muestra con el mismo trazo que el lienzo y un interruptor por
 * capa presente en la evidencia. El color nunca es la única señal: cada capa lleva su nombre.
 */
@Component({
  selector: 'qx-capas-visor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'data-testid': 'capas-visor' },
  template: `
    <ul class="capas" aria-label="Capas sobre la evidencia">
      @for (capa of capas(); track capa) {
        <li>
          <button
            type="button"
            role="switch"
            [attr.aria-checked]="!ocultas().includes(capa)"
            [attr.data-capa]="capa"
            [attr.data-testid]="'toggle-capa-' + capa"
            (click)="alternar.emit(capa)"
          >
            <span class="muestra" aria-hidden="true"></span>{{ etiqueta[capa] }}
          </button>
        </li>
      }
    </ul>
  `,
  styles: `
    .capas { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--qx-space-1); }
    button {
      min-height: 32px; display: inline-flex; align-items: center; gap: 6px; padding: 0 var(--qx-space-2);
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-pill); background: var(--qx-bg);
      color: var(--qx-text-muted); cursor: pointer; font-size: var(--qx-size-xs);
    }
    button[aria-checked='true'] { color: var(--qx-text); border-color: var(--qx-border); font-weight: var(--qx-weight-bold); }
    button[aria-checked='false'] .muestra { opacity: 0.35; }
    .muestra { flex: none; width: 14px; height: 10px; border: 2px solid var(--qx-border); border-radius: 2px; }
    [data-capa='punto'] .muestra { width: 10px; border-radius: 50%; border-color: var(--qx-purple); box-shadow: 0 0 0 1px var(--qx-white); }
    [data-capa='dispositivo'] .muestra { border-color: var(--qx-purple); }
    [data-capa='hechos'] .muestra { border-color: var(--qx-orange); border-style: dashed; }
    [data-capa='analisis'] .muestra { border-color: var(--qx-blue); }
    @media (max-width: 767.98px) { button { min-height: var(--qx-tap-min); } }
  `,
})
export class CapasVisorComponent {
  readonly capas = input.required<readonly CapaOverlay[]>();
  readonly ocultas = input<readonly CapaOverlay[]>([]);
  readonly alternar = output<CapaOverlay>();

  protected readonly etiqueta = ETIQUETA_CAPA;
}
