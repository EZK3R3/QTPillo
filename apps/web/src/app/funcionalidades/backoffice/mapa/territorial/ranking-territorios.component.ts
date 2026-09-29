import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import type { FilaRanking } from './mapa-territorial.logica';

/**
 * Hasta diez territorios con valor publicado mayor que 0 en la métrica (menos si no hay tantos; un estado vacío que dice
 * por qué si no hay ninguno), sincronizados con el mapa: pasar el puntero o el foco
 * por una fila enfatiza su región (`enfasis`), una región enfatizada en el mapa marca su fila (`sobre`) y pulsar una
 * fila la selecciona (la seleccionada lleva `aria-pressed`). Nunca incluye lo oculto por privacidad ni un 0.
 */
@Component({
  selector: 'qx-ranking-territorios',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="ranking" [attr.aria-labelledby]="'titulo-ranking'" data-testid="ranking-territorios">
      <h3 id="titulo-ranking">{{ titulo() }}</h3>
      @if (filas().length) {
        <ol>
          @for (f of filas(); track f.id) {
            <li>
              <button
                type="button"
                class="fila"
                [class.sin-barra]="f.barra === null"
                [class.sobre]="sobre() === f.id"
                [attr.aria-pressed]="seleccionado() === f.id"
                (click)="elegir.emit(f.id)"
                (mouseenter)="enfasis.emit(f.id)"
                (mouseleave)="enfasis.emit(null)"
                (focus)="enfasis.emit(f.id)"
                (blur)="enfasis.emit(null)"
                [attr.data-testid]="'ranking-' + f.id"
              >
                <span class="posicion">{{ f.posicion }}</span>
                <span class="nombre">{{ f.nombre }}</span>
                <span class="valor">{{ f.texto }}</span>
                @if (f.barra !== null) {
                  <span class="pista" aria-hidden="true"><span class="barra" [style.width.%]="f.barra * 100"></span></span>
                }
              </button>
            </li>
          }
        </ol>
      } @else {
        <p class="vacio" data-testid="ranking-vacio">{{ vacio() }}</p>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    h3 { margin: 0 0 var(--qx-space-2); font: var(--qx-weight-bold) var(--qx-size-body) / var(--qx-lh-body) var(--qx-font); color: var(--qx-text); }
    ol { display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; }
    .fila {
      display: grid; grid-template-columns: 1.75rem minmax(0, 1fr) auto; grid-template-rows: auto auto; align-items: center; column-gap: var(--qx-space-2);
      width: 100%; min-height: var(--qx-tap-min); padding: var(--qx-space-1) var(--qx-space-2); border: 1px solid transparent; border-radius: var(--qx-radius-sm);
      background: transparent; color: var(--qx-text-body); font: var(--qx-weight-regular) var(--qx-size-sm) / var(--qx-lh-sm) var(--qx-font); text-align: left; cursor: pointer;
    }
    .fila.sin-barra { grid-template-rows: auto; }
    .fila:hover, .fila.sobre { background: var(--qx-bg-subtle); border-color: var(--qx-border-soft); }
    .fila[aria-pressed='true'] { border-color: var(--qx-text-link); box-shadow: inset 3px 0 0 var(--qx-text-link); background: var(--qx-bg-subtle); }
    .posicion { grid-row: 1 / -1; color: var(--qx-text-muted); font-variant-numeric: tabular-nums; text-align: right; }
    .nombre { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--qx-text); }
    .valor { font-weight: var(--qx-weight-bold); color: var(--qx-text); font-variant-numeric: tabular-nums; }
    .pista { grid-column: 2 / 4; height: 4px; border-radius: 2px; background: var(--qx-bg-sunken); overflow: hidden; }
    .barra { display: block; height: 100%; border-radius: 2px; background: var(--qx-mapa-sec-4); }
    .vacio { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
  `,
})
export class RankingTerritoriosComponent {
  readonly titulo = input('Territorios con más reportes');
  readonly filas = input.required<readonly FilaRanking[]>();
  /** Por qué la lista está vacía (depende de la métrica: `textoRankingVacio`). */
  readonly vacio = input('Ningún territorio tiene un valor publicado mayor que 0 en esta métrica.');
  readonly seleccionado = input<string | null>(null);
  /** Territorio enfatizado desde el mapa (puntero sobre su región). */
  readonly sobre = input<string | null>(null);
  readonly elegir = output<string>();
  readonly enfasis = output<string | null>();
}
