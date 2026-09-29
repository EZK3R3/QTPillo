import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import type { EntradaLeyenda } from './mapa-territorial.logica';

let contador = 0;

/**
 * Leyenda de escala del mapa en HTML (no dentro del SVG): una muestra por clase de calor con su rango y cuántos
 * territorios caen en ella y, separados por una línea, «Sin reportes» (0 publicado, en su neutro), lo oculto por
 * privacidad (con la misma trama diagonal que el mapa y su texto «(n < k)») y lo sin dato. Es una lista
 * que el lector de pantalla recorre entera; los colores salen de los tokens `--qx-mapa-*`.
 */
@Component({
  selector: 'qx-leyenda-mapa',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="leyenda" data-testid="leyenda-mapa">
      <p class="titulo" [id]="idTitulo">{{ titulo() }}</p>
      <ul [attr.aria-labelledby]="idTitulo">
        @for (e of entradas(); track e.id; let i = $index) {
          <li [attr.data-testid]="'leyenda-' + e.id" [class.inicio-estados]="e.grupo === 'estado' && entradas()[i - 1]?.grupo === 'escala'">
            <span class="muestra" [class.trama]="e.trama" [style.--muestra]="'var(' + e.token + ')'" aria-hidden="true"></span>
            <span class="etiqueta">{{ e.etiqueta }}</span>
            <span class="cuenta">{{ e.cuenta }}<span class="oculto-visual"> {{ e.cuenta === 1 ? 'territorio' : 'territorios' }}</span></span>
          </li>
        }
      </ul>
    </div>
  `,
  styles: `
    :host { display: block; }
    .titulo { margin: 0 0 var(--qx-space-1); font: var(--qx-weight-bold) var(--qx-size-xs) / var(--qx-lh-xs) var(--qx-font); color: var(--qx-text-muted); text-transform: uppercase; letter-spacing: 0.04em; }
    ul { display: flex; flex-wrap: wrap; gap: var(--qx-space-1) var(--qx-space-3); margin: 0; padding: 0; list-style: none; }
    li { display: inline-flex; align-items: center; gap: var(--qx-space-1); font-size: var(--qx-size-sm); color: var(--qx-text-body); }
    li.inicio-estados { padding-left: var(--qx-space-3); border-left: 1px solid var(--qx-border-soft); }
    .muestra { flex: none; width: 20px; height: 14px; border-radius: 3px; background: var(--muestra); box-shadow: inset 0 0 0 1px var(--qx-border-soft); }
    .muestra.trama {
      background: repeating-linear-gradient(-45deg, var(--qx-mapa-suprimido-trama) 0 1.5px, var(--qx-mapa-suprimido) 1.5px 4.5px);
    }
    .oculto-visual { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .cuenta { min-width: 1.5em; padding: 0 5px; border-radius: var(--qx-radius-pill); background: var(--qx-bg-subtle); color: var(--qx-text-muted); font-size: var(--qx-size-xs); text-align: center; font-variant-numeric: tabular-nums; }
  `,
})
export class LeyendaMapaComponent {
  readonly titulo = input.required<string>();
  readonly entradas = input.required<readonly EntradaLeyenda[]>();

  protected readonly idTitulo = `leyenda-titulo-${++contador}`;
}
