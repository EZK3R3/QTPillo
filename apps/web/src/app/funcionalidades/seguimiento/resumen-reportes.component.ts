import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { ETIQUETA_GRUPO, ORDEN_GRUPOS, type GrupoHistorial } from './historial.logica';

interface Segmento {
  readonly grupo: GrupoHistorial;
  readonly etiqueta: string;
  readonly cantidad: number;
}

/**
 * Resumen propio del historial (S6): total de reportes, una barra apilada por grupo (decorativa) y la leyenda con los
 * conteos, que es la que lleva la información. Solo conteos: nunca score, señales ni motivo. `data-grupo-<g>` expone
 * cada conteo para las pruebas.
 */
@Component({
  selector: 'qx-resumen-reportes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    'data-testid': 'resumen-reportes',
    '[attr.data-total]': 'total()',
    '[attr.data-grupo-enviados]': 'resumen().enviados',
    '[attr.data-grupo-en_revision]': 'resumen().en_revision',
    '[attr.data-grupo-decididos]': 'resumen().decididos',
    '[attr.data-grupo-archivados]': 'resumen().archivados',
    '[attr.data-grupo-con_incidencia]': 'resumen().con_incidencia',
  },
  template: `
    <section class="tarjeta" aria-labelledby="titulo-resumen">
      <h2 id="titulo-resumen" class="qx-visually-hidden">Resumen de tus reportes</h2>
      <p class="total">
        <span class="numero">{{ total() }}</span>
        <span class="texto">{{ total() === 1 ? 'reporte en tu historial' : 'reportes en tu historial' }}</span>
      </p>
      @if (total() > 0) {
        <div class="barra" aria-hidden="true">
          @for (s of segmentos(); track s.grupo) {
            @if (s.cantidad > 0) {
              <span class="segmento" [attr.data-grupo]="s.grupo" [style.flex-grow]="s.cantidad"></span>
            }
          }
        </div>
      }
      <ul class="leyenda">
        @for (s of segmentos(); track s.grupo) {
          <li [attr.data-grupo]="s.grupo" [class.cero]="s.cantidad === 0">
            <span class="punto" aria-hidden="true"></span>
            <span class="etiqueta">{{ s.etiqueta }}</span>
            <span class="cantidad">{{ s.cantidad }}</span>
          </li>
        }
      </ul>
    </section>
  `,
  styles: `
    :host { display: block; }
    .tarjeta { padding: var(--qx-space-4); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); background: var(--qx-bg-subtle); }
    .total { display: flex; align-items: baseline; gap: var(--qx-space-2); margin: 0; }
    .numero { font: var(--qx-weight-bold) var(--qx-size-h1) / 1 var(--qx-font); color: var(--qx-text); }
    .texto { color: var(--qx-text-body); }
    .barra { display: flex; gap: 2px; height: 8px; margin-top: var(--qx-space-3); border-radius: var(--qx-radius-pill); overflow: hidden; background: var(--qx-bg-sunken); }
    .segmento { flex-basis: 0; min-width: 6px; }
    .leyenda { display: flex; flex-wrap: wrap; gap: var(--qx-space-2) var(--qx-space-4); margin: var(--qx-space-3) 0 0; padding: 0; list-style: none; font-size: var(--qx-size-sm); }
    .leyenda li { display: inline-flex; align-items: center; gap: 6px; color: var(--qx-text-body); }
    .leyenda li.cero { color: var(--qx-text-muted); }
    .cantidad { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .cero .cantidad { color: var(--qx-text-muted); font-weight: var(--qx-weight-regular); }
    .punto { width: 10px; height: 10px; border-radius: 50%; flex: none; }
    [data-grupo='enviados'] { --grupo: var(--qx-info-fill); }
    [data-grupo='en_revision'] { --grupo: var(--qx-warning-fill); }
    [data-grupo='decididos'] { --grupo: var(--qx-success-fill); }
    [data-grupo='archivados'] { --grupo: var(--qx-neutral-fill); }
    [data-grupo='con_incidencia'] { --grupo: var(--qx-danger-fill); }
    .segmento, .punto { background: var(--grupo); }
  `,
})
export class ResumenReportesComponent {
  readonly resumen = input.required<Readonly<Record<GrupoHistorial, number>>>();

  protected readonly total = computed(() => ORDEN_GRUPOS.reduce((suma, g) => suma + this.resumen()[g], 0));
  protected readonly segmentos = computed<readonly Segmento[]>(() => {
    const resumen = this.resumen();
    return ORDEN_GRUPOS.map((grupo) => ({ grupo, etiqueta: ETIQUETA_GRUPO[grupo], cantidad: resumen[grupo] }));
  });
}
