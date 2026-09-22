import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

import {
  ETIQUETA_GRUPO,
  ORDEN_GRUPOS,
  PRESETS_DIAS,
  esFechaCivil,
  hayFiltros,
  presetActivo,
  rangoUltimosDias,
  type FiltrosHistorial,
  type GrupoHistorial,
  type PresetDias,
} from './historial.logica';

/**
 * Filtros del historial (S5): chips de grupo con su conteo (`aria-pressed`, 44 px), presets de 7/30/90 días y un rango
 * de fechas propio. No guarda estado: recibe los filtros vigentes (leídos de la URL) y emite los nuevos en `cambio`.
 * `data-testid`: `filtro-grupo-<g>` (y `filtro-grupo-todos`), `filtro-dias-<n>` (y `filtro-dias-todo`), `filtro-desde`,
 * `filtro-hasta`, `btn-limpiar-filtros`.
 */
@Component({
  selector: 'qx-filtros-historial',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="filtros" data-testid="filtros-historial">
      <div class="fila" role="group" aria-label="Filtrar por estado">
        <button type="button" class="chip" data-testid="filtro-grupo-todos" [attr.aria-pressed]="filtros().grupo === null" (click)="elegirGrupo(null)">
          Todos <span class="conteo">{{ total() }}</span>
        </button>
        @for (g of grupos; track g) {
          <button
            type="button"
            class="chip"
            [attr.data-grupo]="g"
            [attr.data-testid]="'filtro-grupo-' + g"
            [attr.aria-pressed]="filtros().grupo === g"
            (click)="elegirGrupo(g)"
          >
            <span class="punto" aria-hidden="true"></span>{{ etiqueta(g) }} <span class="conteo">{{ resumen()[g] }}</span>
          </button>
        }
      </div>

      <div class="fila" role="group" aria-label="Filtrar por fecha de envío">
        <button type="button" class="chip" data-testid="filtro-dias-todo" [attr.aria-pressed]="sinRango()" (click)="elegirPreset(null)">Siempre</button>
        @for (d of presets; track d) {
          <button type="button" class="chip" [attr.data-testid]="'filtro-dias-' + d" [attr.aria-pressed]="preset() === d" (click)="elegirPreset(d)">
            {{ d }} días
          </button>
        }
      </div>

      <div class="rango">
        <div class="campo">
          <label for="filtro-desde">Desde</label>
          <input id="filtro-desde" type="date" data-testid="filtro-desde" [value]="filtros().desde ?? ''" [attr.max]="filtros().hasta ?? hoy()" (change)="cambiarFecha('desde', $event)" />
        </div>
        <div class="campo">
          <label for="filtro-hasta">Hasta</label>
          <input id="filtro-hasta" type="date" data-testid="filtro-hasta" [value]="filtros().hasta ?? ''" [attr.min]="filtros().desde" [attr.max]="hoy()" (change)="cambiarFecha('hasta', $event)" />
        </div>
        @if (activos()) {
          <button type="button" class="limpiar" data-testid="btn-limpiar-filtros" (click)="cambio.emit({ grupo: null, desde: null, hasta: null })">Quitar filtros</button>
        }
      </div>
    </div>
  `,
  styles: `
    :host { display: block; }
    .filtros { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    .fila { display: flex; gap: var(--qx-space-2); overflow-x: auto; padding-bottom: 2px; scrollbar-width: thin; }
    .chip {
      flex: none; display: inline-flex; align-items: center; gap: 6px; min-height: var(--qx-tap-min); padding: 0 var(--qx-space-4);
      border: 1px solid var(--qx-border); border-radius: var(--qx-radius-pill); background: var(--qx-bg); color: var(--qx-text-body);
      font: var(--qx-weight-regular) var(--qx-size-sm) / 1 var(--qx-font); cursor: pointer; white-space: nowrap;
    }
    .chip:hover { border-color: var(--qx-text-link); }
    .chip:focus-visible, .limpiar:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); }
    .chip[aria-pressed='true'] { background: var(--qx-btn-bg); border-color: var(--qx-btn-bg); color: var(--qx-btn-fg); font-weight: var(--qx-weight-bold); }
    .conteo { font-weight: var(--qx-weight-bold); }
    .punto { width: 8px; height: 8px; border-radius: 50%; background: var(--grupo); box-shadow: 0 0 0 1px var(--qx-bg); }
    [data-grupo='enviados'] { --grupo: var(--qx-info-fill); }
    [data-grupo='en_revision'] { --grupo: var(--qx-warning-fill); }
    [data-grupo='decididos'] { --grupo: var(--qx-success-fill); }
    [data-grupo='archivados'] { --grupo: var(--qx-neutral-fill); }
    [data-grupo='con_incidencia'] { --grupo: var(--qx-danger-fill); }
    .rango { display: flex; flex-wrap: wrap; align-items: flex-end; gap: var(--qx-space-3); }
    .campo { display: flex; flex-direction: column; gap: var(--qx-space-1); flex: 1 1 140px; }
    label { font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    input[type='date'] { min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); }
    .limpiar {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 0; border-radius: var(--qx-radius); background: transparent;
      color: var(--qx-text-link); font: var(--qx-weight-bold) var(--qx-size-body) / 1 var(--qx-font); text-decoration: underline; cursor: pointer;
    }
  `,
})
export class FiltrosHistorialComponent {
  readonly filtros = input.required<FiltrosHistorial>();
  readonly resumen = input.required<Readonly<Record<GrupoHistorial, number>>>();
  /** Hoy en Bogotá (`YYYY-MM-DD`): base de los presets y tope de las fechas. */
  readonly hoy = input.required<string>();

  readonly cambio = output<FiltrosHistorial>();

  protected readonly grupos = ORDEN_GRUPOS;
  protected readonly presets = PRESETS_DIAS;
  protected readonly total = computed(() => ORDEN_GRUPOS.reduce((suma, g) => suma + this.resumen()[g], 0));
  protected readonly preset = computed(() => presetActivo(this.filtros(), this.hoy()));
  protected readonly sinRango = computed(() => this.filtros().desde === null && this.filtros().hasta === null);
  protected readonly activos = computed(() => hayFiltros(this.filtros()));

  protected etiqueta(grupo: GrupoHistorial): string {
    return ETIQUETA_GRUPO[grupo];
  }

  protected elegirGrupo(grupo: GrupoHistorial | null): void {
    this.cambio.emit({ ...this.filtros(), grupo });
  }

  protected elegirPreset(dias: PresetDias | null): void {
    const rango = dias === null ? { desde: null, hasta: null } : rangoUltimosDias(dias, this.hoy());
    this.cambio.emit({ ...this.filtros(), ...rango });
  }

  protected cambiarFecha(campo: 'desde' | 'hasta', evento: Event): void {
    const valor = (evento.target as HTMLInputElement).value;
    this.cambio.emit({ ...this.filtros(), [campo]: esFechaCivil(valor) ? valor : null });
  }
}
