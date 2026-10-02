import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import type { RejillaDiaFranja } from './mapa-territorial.logica';

/**
 * Rejilla día de la semana × franja de seis horas (hora de recepción del servidor en Bogotá) como tabla HTML con
 * encabezados de fila y columna: cada celda lleva su cifra en texto; el sombreado es una mezcla del paso 4 de la rampa
 * con el fondo (la tinta sigue siendo la de texto) y lo no publicado lleva la trama.
 */
@Component({
  selector: 'qx-rejilla-dia-franja',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="envoltura">
      <table class="rejilla" data-testid="rejilla-dia-franja">
        <caption>Reportes por día y franja horaria (hora de recepción, Bogotá)</caption>
        <thead>
          <tr>
            <td></td>
            @for (f of rejilla().franjas; track f) {
              <th scope="col">{{ f }}</th>
            }
          </tr>
        </thead>
        <tbody>
          @for (fila of rejilla().filas; track $index; let d = $index) {
            <tr>
              <th scope="row">{{ rejilla().dias[d] }}</th>
              @for (c of fila; track $index; let f = $index) {
                <td [class.oculta]="c.suprimido" [style.--intensidad]="c.intensidad" [attr.title]="c.descripcion" [attr.data-testid]="'celda-' + (d + 1) + '-' + f">
                  @if (c.suprimido) {
                    <span class="pastilla">{{ c.texto }}</span>
                  } @else {
                    {{ c.texto }}
                  }
                </td>
              }
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .envoltura { overflow-x: auto; }
    .rejilla { width: 100%; min-width: 18rem; border-collapse: separate; border-spacing: 2px; font-size: var(--qx-size-xs); }
    caption { text-align: left; margin-bottom: var(--qx-space-1); font: var(--qx-weight-bold) var(--qx-size-sm) / var(--qx-lh-sm) var(--qx-font); color: var(--qx-text); }
    th { padding: 2px var(--qx-space-1); font-weight: var(--qx-weight-bold); color: var(--qx-text-muted); text-align: center; white-space: nowrap; }
    tbody th { text-align: left; }
    td {
      height: 30px; padding: 0 var(--qx-space-1); border-radius: 4px; text-align: center; color: var(--qx-text); font-variant-numeric: tabular-nums;
      background: color-mix(in srgb, var(--qx-mapa-sec-4) calc(var(--intensidad, 0) * 55%), var(--qx-bg-subtle));
    }
    .pastilla { padding: 1px 4px; border-radius: 3px; background: var(--qx-bg); color: var(--qx-text-body); }
    td.oculta {
      background: repeating-linear-gradient(-45deg, var(--qx-mapa-suprimido-trama) 0 1px, var(--qx-mapa-suprimido) 1px 5px);
    }
  `,
})
export class RejillaDiaFranjaComponent {
  readonly rejilla = input.required<RejillaDiaFranja>();
}
