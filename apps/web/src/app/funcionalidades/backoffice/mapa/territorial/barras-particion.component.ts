import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { formatearNumero } from '../../../../compartido/ui/formato-es-co';
import type { FilaParticion } from './mapa-territorial.logica';

/**
 * Barras horizontales en HTML de una partición del detalle (infracción, estado, vehículo, origen): etiqueta, barra en
 * proporción al mayor valor publicado, cifra y porcentaje del territorio y, si lo hay, el cociente de localización.
 * Lo oculto por privacidad se escribe y se tramará, nunca como barra en 0. Es una tabla de dos columnas para el lector
 * de pantalla (`role="table"` implícito en `<table>`), con la barra decorativa.
 */
@Component({
  selector: 'qx-barras-particion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <table class="barras" [attr.data-testid]="testid()">
      <caption>{{ titulo() }}</caption>
      <thead class="oculto">
        <tr>
          <th scope="col">Categoría</th>
          <th scope="col">Reportes</th>
        </tr>
      </thead>
      <tbody>
        @for (f of visibles(); track f.clave) {
          <tr [attr.data-testid]="testid() + '-' + f.clave" [class.suprimida]="f.suprimido">
            <th scope="row">
              <span class="etiqueta">{{ f.etiqueta }}</span>
              <span class="pista" aria-hidden="true">
                @if (f.suprimido) {
                  <span class="barra trama"></span>
                } @else {
                  <span class="barra" [style.width.%]="ancho(f)"></span>
                }
              </span>
            </th>
            <td>
              <span class="cifra">{{ f.texto }}</span>
              @if (f.proporcion !== null && f.n) {
                <span class="porcentaje">{{ porcentaje(f.proporcion) }}</span>
              }
              @if (f.textoLq) {
                <span class="lq" [class.alto]="(f.lq ?? 0) >= 1.2" [attr.data-testid]="testid() + '-lq-' + f.clave">{{ f.textoLq }}</span>
              }
            </td>
          </tr>
        }
      </tbody>
    </table>
    @if (ocultasCero() > 0) {
      <p class="nota">{{ ocultasCero() }} {{ ocultasCero() === 1 ? 'categoría' : 'categorías' }} sin reportes no se muestran.</p>
    }
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .barras { width: 100%; border-collapse: collapse; font-size: var(--qx-size-sm); }
    caption { text-align: left; margin-bottom: var(--qx-space-1); font: var(--qx-weight-bold) var(--qx-size-sm) / var(--qx-lh-sm) var(--qx-font); color: var(--qx-text); }
    .oculto { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    th, td { padding: var(--qx-space-1) 0; vertical-align: top; }
    th { width: 62%; padding-right: var(--qx-space-2); font-weight: var(--qx-weight-regular); text-align: left; color: var(--qx-text-body); }
    td { text-align: right; white-space: nowrap; color: var(--qx-text); }
    .etiqueta { display: block; overflow-wrap: anywhere; }
    .pista { display: block; height: 6px; margin-top: 3px; border-radius: 3px; background: var(--qx-bg-sunken); overflow: hidden; }
    .barra { display: block; height: 100%; min-width: 2px; border-radius: 3px; background: var(--qx-mapa-sec-4); }
    .barra.trama { width: 100%; background: repeating-linear-gradient(-45deg, var(--qx-mapa-suprimido-trama) 0 1.5px, var(--qx-mapa-suprimido) 1.5px 4.5px); }
    .cifra { font-weight: var(--qx-weight-bold); font-variant-numeric: tabular-nums; }
    .suprimida .cifra { font-weight: var(--qx-weight-regular); font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .porcentaje { margin-left: var(--qx-space-1); font-size: var(--qx-size-xs); color: var(--qx-text-muted); font-variant-numeric: tabular-nums; }
    .lq { display: block; margin-top: 2px; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .lq.alto { color: var(--qx-text); font-weight: var(--qx-weight-bold); }
    .nota { margin: var(--qx-space-1) 0 0; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
  `,
})
export class BarrasParticionComponent {
  readonly titulo = input.required<string>();
  readonly filas = input.required<readonly FilaParticion[]>();
  readonly testid = input.required<string>();
  /** Esconde las categorías publicadas en 0 (se cuentan en una nota) para que la lista sea legible. */
  readonly ocultarCeros = input(false);

  protected readonly visibles = computed(() => (this.ocultarCeros() ? this.filas().filter((f) => f.suprimido || f.n !== 0) : this.filas()));
  protected readonly ocultasCero = computed(() => this.filas().length - this.visibles().length);
  private readonly maximo = computed(() => Math.max(0, ...this.filas().map((f) => (f.suprimido ? 0 : (f.n ?? 0)))));

  protected ancho(fila: FilaParticion): number {
    const maximo = this.maximo();
    return maximo > 0 ? ((fila.n ?? 0) / maximo) * 100 : 0;
  }

  protected porcentaje(proporcion: number): string {
    return `${formatearNumero(proporcion * 100, 0)} %`;
  }
}
