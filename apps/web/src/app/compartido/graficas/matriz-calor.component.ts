import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { clasificarMatriz, type EjeMatriz, type FormatoMatriz, type ValorMatriz } from './matriz-calor.logica';

/**
 * Matriz de calor como tabla accesible (GR-06, DD-8): cabeceras de fila y de columna, y en cada celda la cifra sobre
 * una pastilla del color de la superficie (contraste garantizado sea cual sea la clase), con el fondo de la celda en la
 * rampa de §3.4 por cuantiles de los valores > 0. El 0 va en el neutro, lo oculto por privacidad con trama y el texto
 * «Oculto», y lo sin dato con «—». Leyenda en HTML con el rango de cada clase. `resaltarDiagonal` marca las celdas cuya
 * fila y columna coinciden (aciertos de una matriz de confusión).
 */
@Component({
  selector: 'qx-matriz-calor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <figure [attr.data-testid]="testid()">
      <div class="envoltura" role="region" tabindex="0" [attr.aria-label]="caption()">
        <table>
          <caption>{{ caption() }}</caption>
          <thead>
            <tr>
              <th scope="col" class="esquina">{{ esquina() }}</th>
              @for (c of columnas(); track c.clave) {
                <th scope="col">{{ c.etiqueta }}</th>
              }
            </tr>
          </thead>
          <tbody>
            @for (f of filas(); track f.clave; let i = $index) {
              <tr>
                <th scope="row">{{ f.etiqueta }}</th>
                @for (celda of matriz().celdas[i]; track celda.columna) {
                  <td
                    [attr.data-tipo]="celda.tipo"
                    [attr.data-paso]="celda.paso"
                    [class.diagonal]="resaltarDiagonal() && celda.fila === celda.columna"
                    [attr.data-testid]="testid() + '-' + celda.fila + '-' + celda.columna"
                  >
                    <span class="cifra">{{ celda.texto }}</span>
                  </td>
                }
              </tr>
            } @empty {
              <tr>
                <td class="vacio" [attr.colspan]="columnas().length + 1">Sin datos</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      @if (matriz().clases.length || matriz().ceros || matriz().suprimidas) {
        <ul class="leyenda" aria-label="Escala de la matriz" [attr.data-testid]="testid() + '-leyenda'">
          @for (k of matriz().clases; track k.paso) {
            <li><span class="muestra" data-tipo="clase" [attr.data-paso]="k.paso" aria-hidden="true"></span>{{ k.etiqueta }}</li>
          }
          @if (matriz().ceros) {
            <li><span class="muestra" data-tipo="cero" aria-hidden="true"></span>0</li>
          }
          @if (matriz().suprimidas) {
            <li><span class="muestra" data-tipo="suprimida" aria-hidden="true"></span>Oculto por privacidad</li>
          }
        </ul>
      }
    </figure>
  `,
  styles: `
    :host { display: block; }
    figure { margin: 0; }
    .envoltura { overflow-x: auto; }
    .envoltura:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); border-radius: var(--qx-radius-sm); }
    table { border-collapse: separate; border-spacing: 2px; font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); }
    caption { text-align: left; padding-bottom: var(--qx-space-2); color: var(--qx-text-muted); }
    th { padding: var(--qx-space-1) var(--qx-space-2); color: var(--qx-text); font-weight: var(--qx-weight-bold); text-align: left; }
    thead th { vertical-align: bottom; }
    .esquina { color: var(--qx-text-muted); font-weight: var(--qx-weight-regular); }
    td { min-width: 3.5rem; padding: var(--qx-space-2); border-radius: var(--qx-radius-sm); text-align: center; }
    .cifra { display: inline-block; min-width: 1.5em; padding: 0 var(--qx-space-1); border-radius: var(--qx-radius-pill); background: var(--qx-bg); color: var(--qx-text); font-variant-numeric: tabular-nums; }
    .diagonal { outline: 2px solid var(--qx-text); outline-offset: -2px; }
    .vacio { color: var(--qx-text-muted); }
    [data-paso='1'] { background: var(--qx-mapa-sec-1); }
    [data-paso='2'] { background: var(--qx-mapa-sec-2); }
    [data-paso='3'] { background: var(--qx-mapa-sec-3); }
    [data-paso='4'] { background: var(--qx-mapa-sec-4); }
    [data-paso='5'] { background: var(--qx-mapa-sec-5); }
    [data-paso='6'] { background: var(--qx-mapa-sec-6); }
    [data-tipo='cero'] { background: var(--qx-mapa-cero); }
    [data-tipo='suprimida'] { background: repeating-linear-gradient(45deg, var(--qx-mapa-suprimido-trama) 0 2px, var(--qx-mapa-suprimido) 2px 6px); }
    [data-tipo='sin_dato'] { background: var(--qx-bg-subtle); }
    .leyenda { display: flex; flex-wrap: wrap; gap: var(--qx-space-1) var(--qx-space-3); margin: var(--qx-space-2) 0 0; padding: 0; list-style: none; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .leyenda li { display: inline-flex; align-items: center; gap: var(--qx-space-1); }
    .muestra { width: 14px; height: 14px; border-radius: var(--qx-radius-sm); }
  `,
})
export class MatrizCalorComponent {
  readonly caption = input.required<string>();
  readonly filas = input.required<readonly EjeMatriz[]>();
  readonly columnas = input.required<readonly EjeMatriz[]>();
  /** Valores alineados con `filas` × `columnas` (`valoresMatriz` los arma desde conteos sueltos). */
  readonly valores = input.required<readonly (readonly ValorMatriz[])[]>();
  readonly formato = input<FormatoMatriz>('entero');
  /** Texto de la celda de esquina: qué son las filas y qué las columnas («Propuesto \\ Confirmado»). */
  readonly esquina = input('');
  readonly resaltarDiagonal = input(false);
  readonly testid = input('matriz-calor');

  protected readonly matriz = computed(() => clasificarMatriz(this.filas(), this.columnas(), this.valores(), this.formato()));
}
