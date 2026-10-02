import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

import type { TarjetaAfirmacion } from './afirmaciones.logica';
import type { TarjetaRegistro } from './ficha-integrada.logica';
import type { IdGrupo } from './grupos.logica';
import { TarjetaAfirmacionComponent } from './tarjeta-afirmacion.component';
import { TarjetaRegistroComponent } from './tarjeta-registro.component';

/**
 * Panel «Lo que propone el sistema» de la mesa de decisión (DA-88): lo que el sistema afirma de este caso, junto a la
 * evidencia y a la vista sin desplazarse: la infracción a todo el ancho; vehículo y evaluación, hechos y custodia en
 * dos columnas; debajo, en la misma rejilla, los registros integrados del vehículo (DA-96: «Registro RUNT» y
 * «Propietario y SIMIT»), cuya fila toma el alto que sobra cuando el expediente estira el panel hasta la base de la
 * evidencia, y, si aplica, pico y placa en una línea. Cada «Detalle» abre su apartado.
 */
@Component({
  selector: 'qx-panel-afirmaciones',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TarjetaAfirmacionComponent, TarjetaRegistroComponent],
  host: { 'data-testid': 'panel-afirmaciones', '[style.grid-template-rows]': 'filas()' },
  template: `
    @for (t of afirmaciones(); track t.tipo) {
      <qx-tarjeta-afirmacion [tarjeta]="t" [class.ancha]="t.tipo === 'infraccion'" (verDetalle)="verDetalle.emit($event)" />
    }
    @for (r of registros(); track r.tipo) {
      <qx-tarjeta-registro [tarjeta]="r" (verDetalle)="verDetalle.emit('registros')" (reintentar)="reintentarRegistros.emit()" />
    }
    @if (picoPlaca(); as t) {
      <qx-tarjeta-afirmacion class="ancha" [tarjeta]="t" (verDetalle)="verDetalle.emit($event)" />
    }
  `,
  styles: `
    :host { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--qx-space-2); align-content: start; }
    .ancha { grid-column: 1 / -1; }
    @media (max-width: 339.98px) { :host { grid-template-columns: 1fr; } }
    /* DA-96: las tarjetas de registros llenan el hueco de escritorio; por debajo de 1024 px la ficha vive en su apartado. */
    @media (max-width: 1023.98px) { qx-tarjeta-registro { display: none; } }
  `,
})
export class PanelAfirmacionesComponent {
  readonly tarjetas = input.required<readonly TarjetaAfirmacion[]>();
  /** Tarjetas de los registros integrados (vacío = no se muestran). */
  readonly registros = input<readonly TarjetaRegistro[]>([]);
  readonly verDetalle = output<IdGrupo>();
  readonly reintentarRegistros = output();

  protected readonly afirmaciones = computed(() => this.tarjetas().filter((t) => t.tipo !== 'picoplaca'));
  protected readonly picoPlaca = computed(() => this.tarjetas().find((t) => t.tipo === 'picoplaca') ?? null);
  /**
   * Filas de la rejilla: la de los registros toma el alto que sobra (`1fr`) cuando el anfitrión estira el panel hasta
   * la base de la evidencia (escritorio); sin alto impuesto, `1fr` es su contenido. Las demás, su contenido.
   */
  protected readonly filas = computed(() => {
    if (!this.registros().length) return null;
    const resto = Math.max(0, this.afirmaciones().length - (this.afirmaciones().some((t) => t.tipo === 'infraccion') ? 1 : 0));
    const filas = [...(this.afirmaciones().some((t) => t.tipo === 'infraccion') ? ['auto'] : []), ...Array.from({ length: Math.ceil(resto / 2) }, () => 'auto'), 'minmax(auto, 1fr)'];
    if (this.picoPlaca()) filas.push('auto');
    return filas.join(' ');
  });
}
