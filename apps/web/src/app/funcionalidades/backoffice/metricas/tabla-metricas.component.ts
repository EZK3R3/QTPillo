import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import { formatearCelda, type ColumnaTabla, type FilaTabla } from '../../../compartido/graficas/tabla-datos.component';

/**
 * Tabla visible de las pestañas Operación y Uso de la app (las cifras que no tienen gráfica): `caption` con el título,
 * cabeceras con `scope="col"`, la primera columna como cabecera de fila y las celdas en es-CO (`formatearCelda`). Sin
 * filas dice «Sin datos», nunca ceros de relleno. Se desplaza en horizontal dentro de su contenedor, que es una región
 * con nombre (el `caption`) y enfocable (`tabindex="0"`, foco visible con `--qx-focus-ring`): quien usa teclado puede
 * desplazarla con las flechas (WCAG 2.1.1, regla axe `scrollable-region-focusable`).
 */
@Component({
  selector: 'qx-tabla-metricas',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="envoltura" role="region" tabindex="0" [attr.aria-label]="caption()" [attr.data-testid]="testid()">
      <table>
        <caption>{{ caption() }}</caption>
        <thead>
          <tr>
            @for (c of columnas(); track c.clave) {
              <th scope="col" [class.num]="esNumerica(c)">{{ c.etiqueta }}</th>
            }
          </tr>
        </thead>
        <tbody>
          @for (f of filas(); track $index) {
            <tr>
              @for (c of columnas(); track c.clave; let primera = $first) {
                @if (primera) {
                  <th scope="row">{{ celda(f, c) }}</th>
                } @else {
                  <td [class.num]="esNumerica(c)">{{ celda(f, c) }}</td>
                }
              }
            </tr>
          } @empty {
            <tr>
              <td class="vacio" [attr.colspan]="columnas().length">Sin datos</td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
  styles: `
    :host { display: block; }
    .envoltura { overflow-x: auto; }
    .envoltura:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); border-radius: var(--qx-radius-sm); }
    table { width: 100%; border-collapse: collapse; font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); }
    caption { text-align: left; padding: 0 0 var(--qx-space-2); font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    th, td { padding: var(--qx-space-1) var(--qx-space-2); border-bottom: 1px solid var(--qx-border-soft); text-align: left; color: var(--qx-text-body); white-space: nowrap; }
    thead th { color: var(--qx-text); font-weight: var(--qx-weight-bold); }
    tbody th { font-weight: var(--qx-weight-regular); }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .vacio { text-align: center; color: var(--qx-text-muted); }
  `,
})
export class TablaMetricasComponent {
  readonly caption = input.required<string>();
  readonly columnas = input.required<readonly ColumnaTabla[]>();
  readonly filas = input.required<readonly FilaTabla[]>();
  readonly testid = input('tabla-metricas');

  protected celda(fila: FilaTabla, columna: ColumnaTabla): string {
    return formatearCelda(fila[columna.clave], columna.formato);
  }

  protected esNumerica(columna: ColumnaTabla): boolean {
    return columna.formato !== undefined && columna.formato !== 'texto';
  }
}
