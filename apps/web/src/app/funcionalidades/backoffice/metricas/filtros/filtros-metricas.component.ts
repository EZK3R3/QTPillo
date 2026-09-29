import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, output } from '@angular/core';

import { ETIQUETA_ORIGEN, ORIGENES, type OrigenDato } from '../metricas.logica';
import type { CiudadFiltro } from '../operacion/operacion.service';
import { MENSAJE_RANGO, diaBogota, problemaRango, sumarDias } from '../periodo.logica';

/** Lo que filtra una vista de métricas: origen explícito, días de Bogotá (ambos incluidos) y ciudad DANE opcional. */
export interface FiltrosMetricas {
  readonly origen: OrigenDato;
  readonly desde: string;
  readonly hasta: string;
  /** Código DANE de 5 dígitos; `null` = todas las ciudades. */
  readonly ciudad: string | null;
}

/** Qué afecta cada filtro, rotulado bajo su nombre (EV-02); vacío = sin rótulo. */
export interface NotasFiltros {
  readonly origen?: string;
  readonly periodo?: string;
  readonly ciudad?: string;
}

/** Atajos de periodo: los últimos N días de Bogotá hasta hoy, ambos incluidos. */
export const ATAJOS_PERIODO = [7, 30, 90, 365] as const;

let contador = 0;

/**
 * Fila de filtros reutilizable de las vistas de métricas (EV-02, IM-01): atajos de periodo primero (chips con
 * `aria-pressed`), fechas desde / hasta, origen y, si se pide, ciudad; cada grupo con la nota de lo que afecta. No
 * consulta: emite `cambio` con lo que cambió. Unas fechas que la base rechazaría (`problemaRango`) se quedan aquí con su
 * mensaje y no salen. `data-testid` con prefijo (`ev`, `im`…): `<p>-atajo-<N>`, `<p>-desde`, `<p>-hasta`,
 * `<p>-selector-origen`, `<p>-selector-ciudad`, `<p>-error-filtro` y `<p>-filtros` en el formulario.
 */
@Component({
  selector: 'qx-filtros-metricas',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="filtros" [attr.aria-label]="etiqueta()" (submit)="$event.preventDefault()" [attr.data-testid]="prefijo() + '-filtros'">
      @if (mostrarPeriodo()) {
        <fieldset>
          <legend>Periodo</legend>
          <div class="fila" role="group" aria-label="Atajos de periodo">
            @for (d of atajos; track d) {
              <button type="button" class="chip" [attr.aria-pressed]="atajoActivo() === d" (click)="aplicarAtajo(d)" [attr.data-testid]="prefijo() + '-atajo-' + d">
                {{ d === 365 ? '1 año' : d + ' días' }}
              </button>
            }
          </div>
          <div class="fila">
            <label class="campo">
              <span>Desde</span>
              <input type="date" [value]="desde()" (change)="cambiarFecha('desde', $event)" [attr.aria-invalid]="errorFechas() ? 'true' : null" [attr.aria-describedby]="idError" [attr.data-testid]="prefijo() + '-desde'" />
            </label>
            <label class="campo">
              <span>Hasta</span>
              <input type="date" [value]="hasta()" (change)="cambiarFecha('hasta', $event)" [attr.aria-invalid]="errorFechas() ? 'true' : null" [attr.aria-describedby]="idError" [attr.data-testid]="prefijo() + '-hasta'" />
            </label>
          </div>
          @if (notas().periodo) {
            <p class="nota">{{ notas().periodo }}</p>
          }
          <p class="error" [id]="idError" aria-live="polite" [attr.data-testid]="prefijo() + '-error-filtro'">{{ errorFechas() }}</p>
        </fieldset>
      }
      <label class="campo">
        <span>Origen de los datos</span>
        <select (change)="cambiarOrigen($event)" [attr.data-testid]="prefijo() + '-selector-origen'">
          @for (o of origenes; track o) {
            <option [value]="o" [selected]="valor().origen === o">{{ etiquetaOrigen[o] }}</option>
          }
        </select>
        @if (notas().origen) {
          <span class="nota">{{ notas().origen }}</span>
        }
      </label>
      @if (mostrarCiudad()) {
        <label class="campo">
          <span>Ciudad</span>
          <select (change)="cambiarCiudad($event)" [attr.data-testid]="prefijo() + '-selector-ciudad'">
            <option value="" [selected]="valor().ciudad === null">Todas las ciudades</option>
            @for (c of ciudades(); track c.codigoDane) {
              <option [value]="c.codigoDane" [selected]="valor().ciudad === c.codigoDane">{{ c.nombre }}</option>
            }
          </select>
          @if (notas().ciudad) {
            <span class="nota">{{ notas().ciudad }}</span>
          }
        </label>
      }
    </form>
  `,
  styles: `
    :host { display: block; }
    .filtros { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--qx-space-3) var(--qx-space-5); }
    fieldset { margin: 0; padding: 0; border: 0; min-width: 0; }
    legend, .campo > span:first-child { font: var(--qx-weight-bold) var(--qx-size-sm) / var(--qx-lh-sm) var(--qx-font); color: var(--qx-text); }
    .fila { display: flex; flex-wrap: wrap; gap: var(--qx-space-1) var(--qx-space-2); margin-top: var(--qx-space-1); }
    .campo { display: flex; flex-direction: column; gap: 2px; min-width: 9rem; }
    .fila .campo > span:first-child { font-weight: var(--qx-weight-regular); font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .chip { min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-pill); background: var(--qx-bg); color: var(--qx-text-body); font: var(--qx-weight-regular) var(--qx-size-sm) / 1 var(--qx-font); cursor: pointer; }
    .chip[aria-pressed='true'] { border-color: var(--qx-text-link); box-shadow: inset 0 0 0 1px var(--qx-text-link); color: var(--qx-text); font-weight: var(--qx-weight-bold); }
    input, select { min-height: var(--qx-tap-min); padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); font: var(--qx-weight-regular) var(--qx-size-sm) / var(--qx-lh-sm) var(--qx-font); }
    input[aria-invalid='true'] { border-color: var(--qx-danger); }
    .nota, .error { margin: var(--qx-space-1) 0 0; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .error { color: var(--qx-danger); }
    .error:empty { display: none; }
  `,
})
export class FiltrosMetricasComponent {
  readonly valor = input.required<FiltrosMetricas>();
  /** Prefijo de los `data-testid` (`ev` en Evaluación, `im` en Infracciones y ciudadanía). */
  readonly prefijo = input('ev');
  readonly etiqueta = input('Filtros de las métricas');
  readonly mostrarPeriodo = input(true);
  readonly mostrarCiudad = input(false);
  readonly ciudades = input<readonly CiudadFiltro[]>([]);
  readonly notas = input<NotasFiltros>({});
  /** Día de hoy en Bogotá para los atajos (los specs lo fijan). */
  readonly hoy = input(diaBogota(new Date()));
  readonly cambio = output<Partial<FiltrosMetricas>>();

  protected readonly atajos = ATAJOS_PERIODO;
  protected readonly origenes = ORIGENES;
  protected readonly etiquetaOrigen = ETIQUETA_ORIGEN;
  protected readonly idError = `filtros-metricas-error-${++contador}`;

  /** Borrador de las fechas: una combinación inválida se queda aquí con su mensaje. */
  protected readonly desde = linkedSignal(() => this.valor().desde);
  protected readonly hasta = linkedSignal(() => this.valor().hasta);
  protected readonly errorFechas = computed(() => {
    const problema = problemaRango({ desde: this.desde(), hasta: this.hasta() });
    return problema ? MENSAJE_RANGO[problema] : '';
  });
  protected readonly atajoActivo = computed(() => {
    const { desde, hasta } = this.valor();
    const hoy = this.hoy();
    return this.atajos.find((d) => hasta === hoy && desde === sumarDias(hoy, -(d - 1))) ?? null;
  });

  protected aplicarAtajo(dias: number): void {
    const hasta = this.hoy();
    const desde = sumarDias(hasta, -(dias - 1));
    this.desde.set(desde);
    this.hasta.set(hasta);
    this.cambio.emit({ desde, hasta });
  }

  protected cambiarFecha(campo: 'desde' | 'hasta', evento: Event): void {
    (campo === 'desde' ? this.desde : this.hasta).set((evento.target as HTMLInputElement).value);
    if (!this.errorFechas()) this.cambio.emit({ desde: this.desde(), hasta: this.hasta() });
  }

  protected cambiarOrigen(evento: Event): void {
    const valor = (evento.target as HTMLSelectElement).value;
    const origen = ORIGENES.find((o) => o === valor);
    if (origen && origen !== this.valor().origen) this.cambio.emit({ origen });
  }

  protected cambiarCiudad(evento: Event): void {
    const valor = (evento.target as HTMLSelectElement).value;
    const ciudad = /^\d{5}$/.test(valor) ? valor : null;
    if (ciudad !== this.valor().ciudad) this.cambio.emit({ ciudad });
  }
}
