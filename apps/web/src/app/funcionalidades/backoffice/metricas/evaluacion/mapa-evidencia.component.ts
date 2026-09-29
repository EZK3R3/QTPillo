import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleCheck, lucideCircleDashed, lucideCircleMinus, lucideCircleX } from '@ng-icons/lucide';

import { EsqueletoComponent } from '../../../../compartido/ui/esqueleto.component';
import type { OrigenDato } from '../metricas.logica';
import { COLUMNAS_EVIDENCIA, ETIQUETA_CHIP, type ChipCelda, type FilaMapa } from './mapa-evidencia.logica';

const TESTID_CHIP: Readonly<Record<ChipCelda, string>> = {
  sombra: 'chip-sombra',
  no_oficial: 'chip-no-oficial',
  n_pequeno: 'chip-n-pequeno',
  simulado: 'aviso-simulado',
};

const ICONO_META: Readonly<Record<string, string>> = {
  cumple: 'lucideCircleCheck',
  no_cumple: 'lucideCircleX',
  sin_dato: 'lucideCircleDashed',
  sin_meta: 'lucideCircleMinus',
};

/**
 * Mapa de evidencia (EV-03): una rejilla con roles de tabla (`role="table"`, filas, cabeceras de fila y de columna) que
 * en pantallas de 640 px o más se lee como tabla y en móvil como una tarjeta por fila, con el nombre de la columna sobre
 * cada celda. Cada celda `evidencia-<fila>-<columna>` lleva `data-estado` (`medido`, `sin_medicion`, `no_aplica` o
 * `pendiente` mientras su fuente carga), la cifra, x de n e IC, fecha y procedencia, o el porqué en palabras, y los chips
 * `chip-n-pequeno`, `chip-sombra`, `chip-no-oficial` y `aviso-simulado`. El estado de la meta va con ícono y texto.
 */
@Component({
  selector: 'qx-mapa-evidencia',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EsqueletoComponent, NgIcon],
  viewProviders: [provideIcons({ lucideCircleCheck, lucideCircleX, lucideCircleDashed, lucideCircleMinus })],
  template: `
    <div class="mapa" role="region" tabindex="0" [attr.aria-label]="titulo()" data-testid="mapa-evidencia" [attr.data-origen]="origen()" [class.recargando]="recargando()">
      <div role="table" [attr.aria-label]="titulo()" class="tabla">
        <div role="rowgroup">
          <div role="row" class="fila cabecera">
            <span role="columnheader">Métrica</span>
            @for (c of columnas; track c.id) {
              <span role="columnheader">{{ c.etiqueta }}</span>
            }
          </div>
        </div>
        <div role="rowgroup">
          @for (f of mapa(); track f.id) {
            <div role="row" class="fila" [attr.data-testid]="'evidencia-' + f.id" [attr.data-origen]="origen()">
              <span role="rowheader" class="metrica">
                <strong>{{ f.etiqueta }}</strong>
                <span class="tenue">{{ f.descripcion }}</span>
              </span>
              @for (c of columnas; track c.id) {
                @let celda = f.celdas[c.id];
                <div role="cell" class="celda" [attr.data-testid]="'evidencia-' + f.id + '-' + c.id" [attr.data-estado]="celda.estado">
                  <span class="columna" aria-hidden="true">{{ c.etiqueta }}</span>
                  @if (celda.estado === 'pendiente') {
                    <qx-esqueleto [lineas]="1" alto="14px" />
                  } @else {
                    <span class="valor">
                      @if (celda.estadoMeta) {
                        <ng-icon [name]="iconos[celda.estadoMeta]" size="14" aria-hidden="true" />
                      }
                      {{ celda.texto }}
                    </span>
                    @if (celda.detalle) {
                      <span class="tenue">{{ celda.detalle }}</span>
                    }
                    @if (celda.fecha || celda.procedencia) {
                      <span class="tenue">{{ celda.fecha }}{{ celda.fecha && celda.procedencia ? ' · ' : '' }}{{ celda.procedencia }}</span>
                    }
                    @if (celda.chips.length) {
                      <span class="chips">
                        @for (chip of celda.chips; track chip) {
                          <span class="chip" [class.simulado]="chip === 'simulado'" [attr.data-testid]="testidChip[chip]">{{ etiquetaChip[chip] }}</span>
                        }
                      </span>
                    }
                  }
                </div>
              }
            </div>
          }
        </div>
      </div>
    </div>
  `,
  styles: `
    :host { display: block; }
    .mapa { overflow-x: auto; transition: opacity .2s; }
    .mapa:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); border-radius: var(--qx-radius-sm); }
    .recargando { opacity: .6; }
    .fila { display: grid; grid-template-columns: minmax(10rem, 1.2fr) repeat(4, minmax(7.5rem, 1fr)); border-bottom: 1px solid var(--qx-border-soft); }
    .fila > * { padding: var(--qx-space-2); min-width: 0; font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); color: var(--qx-text-body); overflow-wrap: anywhere; }
    .cabecera > * { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .metrica, .celda { display: flex; flex-direction: column; gap: 2px; }
    .metrica strong { color: var(--qx-text); }
    .valor { display: inline-flex; align-items: center; gap: var(--qx-space-1); font-weight: var(--qx-weight-bold); color: var(--qx-text); font-variant-numeric: tabular-nums; }
    .tenue { font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    [data-estado='sin_medicion'] .valor, [data-estado='no_aplica'] .valor { font-weight: var(--qx-weight-regular); color: var(--qx-text-muted); }
    .columna { display: none; font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); color: var(--qx-text-muted); }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; }
    .chip { padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-pill); font-size: var(--qx-size-xs); color: var(--qx-text); }
    .simulado { border-color: transparent; background: var(--qx-warning-bg); color: var(--qx-warning); font-weight: var(--qx-weight-bold); }
    @media (max-width: 639.98px) {
      .cabecera { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
      .fila { display: flex; flex-direction: column; margin-bottom: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
      .celda { border-top: 1px solid var(--qx-border-soft); }
      .columna { display: block; }
    }
    @media (prefers-reduced-motion: reduce) { .mapa { transition: none; } }
  `,
})
export class MapaEvidenciaComponent {
  readonly mapa = input.required<readonly FilaMapa[]>();
  readonly origen = input<OrigenDato>('real');
  readonly titulo = input('Mapa de evidencia');
  /** Una fuente se está releyendo: el mapa se conserva a opacidad reducida. */
  readonly recargando = input(false);

  protected readonly columnas = COLUMNAS_EVIDENCIA;
  protected readonly etiquetaChip = ETIQUETA_CHIP;
  protected readonly testidChip = TESTID_CHIP;
  protected readonly iconos = ICONO_META;
}
