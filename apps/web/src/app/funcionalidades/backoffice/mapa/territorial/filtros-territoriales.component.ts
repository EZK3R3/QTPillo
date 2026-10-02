import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, output, signal } from '@angular/core';
import type { PorOrigen } from '@contratos/generated/ts/mapa_territorial.v1';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown, lucideSlidersHorizontal } from '@ng-icons/lucide';

import { presentarEstado } from '../../../../compartido/ui/estados';
import { hoyEnBogota, sumarDias } from '../fechas-mapa.logica';
import type { EstadoTerritorial } from './estado-url';
import {
  AYUDA_ORIGEN,
  CLAVE_SIN_CLASIFICAR,
  ESTADOS_FILTRO_TERRITORIAL,
  ETIQUETA_ORIGEN,
  ETIQUETA_VEHICULO,
  ORIGENES_TERRITORIALES,
  TIPOS_VEHICULO_FILTRO,
  origenesCanonicos,
  textoCifraOrigen,
  validarFiltros,
  type EstadoFiltro,
  type OrigenTerritorial,
  type TipoVehiculoFiltro,
} from './mapa-territorial.logica';
import type { CodigoCatalogo } from './puerto-mapa-territorial';

/** Atajos de periodo: los últimos N días de Bogotá hasta hoy, ambos incluidos. */
export const PRESETS_PERIODO = [7, 30, 90, 365] as const;

let contador = 0;

/**
 * Fila de filtros del mapa territorial: periodo (atajos y fechas), orígenes con casillas (Reales por defecto, nunca
 * cero marcadas, la cifra de cada origen del alcance junto a su casilla) y, plegados en «Más filtros», estados, códigos
 * y tipos de vehículo. No consulta nada: emite `cambio` con la parte del estado que cambió y el contenedor lo lleva a
 * la URL y consulta con retardo. Unas fechas inválidas se quedan aquí con su error y no salen.
 */
@Component({
  selector: 'qx-filtros-territoriales',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ lucideChevronDown, lucideSlidersHorizontal })],
  template: `
    <form class="filtros" aria-label="Filtros del mapa territorial" (submit)="$event.preventDefault()" data-testid="filtros-territoriales">
      <div class="fila">
        <fieldset class="grupo periodo">
          <legend>Periodo</legend>
          <div class="atajos" role="group" aria-label="Atajos de periodo">
            @for (d of presets; track d) {
              <button type="button" class="chip" [attr.aria-pressed]="presetActivo() === d" (click)="aplicarPreset(d)" [attr.data-testid]="'preset-periodo-' + d">
                {{ d === 365 ? '1 año' : d + ' días' }}
              </button>
            }
          </div>
          <div class="fechas">
            <label class="campo">
              <span>Desde</span>
              <input type="date" [value]="desde()" (change)="cambiarFecha('desde', $event)" [attr.aria-invalid]="errorFechas() ? 'true' : null" [attr.aria-describedby]="errorFechas() ? idError : null" data-testid="filtro-t-desde" />
            </label>
            <label class="campo">
              <span>Hasta</span>
              <input type="date" [value]="hasta()" (change)="cambiarFecha('hasta', $event)" [attr.aria-invalid]="errorFechas() ? 'true' : null" [attr.aria-describedby]="errorFechas() ? idError : null" data-testid="filtro-t-hasta" />
            </label>
          </div>
          <p class="error" [id]="idError" aria-live="polite" data-testid="error-filtros-territoriales">{{ errorFechas() }}</p>
        </fieldset>

        <fieldset class="grupo origenes" data-testid="filtro-origenes">
          <legend>Origen de los datos</legend>
          <div class="casillas">
            @for (o of origenes; track o) {
              <label class="casilla" [title]="ayudaOrigen[o]">
                <input type="checkbox" [checked]="estado().origenes.includes(o)" (change)="alternarOrigen(o, $event)" [attr.data-testid]="'filtro-origen-' + o" />
                <span class="nombre">{{ etiquetaOrigen[o] }}</span>
                @if (cifraOrigen(o); as cifra) {
                  <span class="cifra" [attr.data-testid]="'cifra-origen-' + o">{{ cifra }}</span>
                }
              </label>
            }
          </div>
          <p class="ayuda" aria-live="polite" data-testid="aviso-ultimo-origen">{{ avisoUltimo() }}</p>
        </fieldset>

        <div class="mas">
          <button type="button" class="boton-mas" [attr.aria-expanded]="masAbierto()" [attr.aria-controls]="idMas" (click)="masAbierto.set(!masAbierto())" data-testid="btn-mas-filtros">
            <ng-icon name="lucideSlidersHorizontal" size="20" strokeWidth="1.5" aria-hidden="true" />
            Más filtros
            @if (activos()) {
              <span class="contador" data-testid="contador-filtros">{{ activos() }}</span>
            }
            <ng-icon class="flecha" [class.abierta]="masAbierto()" name="lucideChevronDown" size="20" strokeWidth="1.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div class="panel-mas" [id]="idMas" [hidden]="!masAbierto()" data-testid="panel-mas-filtros">
        <fieldset class="grupo">
          <legend>Estados <span class="ayuda">(ninguno = todos)</span></legend>
          <div class="casillas">
            @for (e of estados; track e) {
              <label class="casilla">
                <input type="checkbox" [checked]="estado().estados.includes(e)" (change)="alternar('estados', e, $event)" [attr.data-testid]="'filtro-t-estado-' + e" />
                {{ etiquetaEstado(e) }}
              </label>
            }
          </div>
        </fieldset>
        <fieldset class="grupo">
          <legend>Códigos de infracción <span class="ayuda">(ninguno = todos)</span></legend>
          <div class="casillas">
            @for (c of codigosFiltro(); track c.codigo) {
              <label class="casilla" [title]="c.descripcion">
                <input type="checkbox" [checked]="estado().codigos.includes(c.codigo)" (change)="alternar('codigos', c.codigo, $event)" [attr.data-testid]="'filtro-t-codigo-' + c.codigo" />
                {{ c.codigo === sinClasificar ? 'Sin clasificar' : c.codigo }}
              </label>
            }
          </div>
        </fieldset>
        <fieldset class="grupo">
          <legend>Tipo de vehículo <span class="ayuda">(ninguno = todos)</span></legend>
          <div class="casillas">
            @for (v of vehiculos; track v) {
              <label class="casilla">
                <input type="checkbox" [checked]="estado().vehiculos.includes(v)" (change)="alternar('vehiculos', v, $event)" [attr.data-testid]="'filtro-t-vehiculo-' + v" />
                {{ etiquetaVehiculo[v] }}
              </label>
            }
          </div>
        </fieldset>
        <div class="acciones">
          <button type="button" class="enlace" [disabled]="!activos()" (click)="limpiar()" data-testid="btn-limpiar-filtros">Quitar estos filtros</button>
        </div>
      </div>
    </form>
  `,
  styles: `
    :host { display: block; }
    .filtros { display: grid; gap: var(--qx-space-3); padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .fila { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--qx-space-3) var(--qx-space-5); }
    .grupo { margin: 0; padding: 0; border: 0; min-width: 0; }
    legend { padding: 0; margin-bottom: var(--qx-space-1); font: var(--qx-weight-bold) var(--qx-size-sm) / var(--qx-lh-sm) var(--qx-font); color: var(--qx-text); }
    .atajos, .casillas, .fechas { display: flex; flex-wrap: wrap; gap: var(--qx-space-1) var(--qx-space-2); }
    .fechas { margin-top: var(--qx-space-2); }
    .chip {
      min-height: 36px; padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-pill);
      background: var(--qx-bg); color: var(--qx-text-body); font: var(--qx-weight-regular) var(--qx-size-sm) / 1 var(--qx-font); cursor: pointer;
    }
    .chip[aria-pressed='true'] { border-color: var(--qx-text-link); box-shadow: inset 0 0 0 1px var(--qx-text-link); color: var(--qx-text); font-weight: var(--qx-weight-bold); }
    .campo { display: flex; flex-direction: column; gap: 2px; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    input[type='date'] {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius);
      background: var(--qx-bg); color: var(--qx-text); font: var(--qx-weight-regular) var(--qx-size-sm) / var(--qx-lh-sm) var(--qx-font);
    }
    input[aria-invalid='true'] { border-color: var(--qx-danger); }
    .casilla { display: inline-flex; align-items: center; gap: var(--qx-space-2); min-height: var(--qx-tap-min); padding-right: var(--qx-space-1); color: var(--qx-text-body); font-size: var(--qx-size-sm); cursor: pointer; }
    .casilla input { width: 18px; height: 18px; margin: 0; accent-color: var(--qx-text-link); }
    .cifra { padding: 0 var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-bg); border: 1px solid var(--qx-border-soft); color: var(--qx-text); font: var(--qx-weight-bold) var(--qx-size-xs) / 20px var(--qx-font); font-variant-numeric: tabular-nums; }
    .ayuda { margin: 0; font-weight: var(--qx-weight-regular); font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .ayuda:empty, .error:empty { display: none; }
    .error { margin: var(--qx-space-1) 0 0; font-size: var(--qx-size-xs); color: var(--qx-danger); }
    .mas { margin-left: auto; align-self: flex-end; }
    .boton-mas {
      display: inline-flex; align-items: center; gap: var(--qx-space-2); min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3);
      border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text);
      font: var(--qx-weight-bold) var(--qx-size-sm) / 1 var(--qx-font); cursor: pointer;
    }
    .contador { min-width: 20px; padding: 0 6px; border-radius: var(--qx-radius-pill); background: var(--qx-text-link); color: var(--qx-text-invert); font-size: var(--qx-size-xs); line-height: 20px; text-align: center; }
    .flecha { transition: transform 0.15s ease; }
    .flecha.abierta { transform: rotate(180deg); }
    .panel-mas { display: grid; gap: var(--qx-space-3); padding-top: var(--qx-space-3); border-top: 1px solid var(--qx-border-soft); }
    .panel-mas[hidden] { display: none; }
    .acciones { display: flex; justify-content: flex-end; }
    .enlace { min-height: var(--qx-tap-min); padding: 0 var(--qx-space-2); border: 0; background: none; color: var(--qx-text-link); font: var(--qx-weight-bold) var(--qx-size-sm) / 1 var(--qx-font); text-decoration: underline; cursor: pointer; }
    .enlace:disabled { color: var(--qx-text-muted); text-decoration: none; cursor: not-allowed; }
    @media (max-width: 767px) { .mas { margin-left: 0; } }
  `,
})
export class FiltrosTerritorialesComponent {
  readonly estado = input.required<EstadoTerritorial>();
  /** `meta.por_origen` de la última respuesta: la cifra de cada origen marcado junto a su casilla. */
  readonly porOrigen = input<PorOrigen | null>(null);
  readonly codigos = input<readonly CodigoCatalogo[]>([]);
  /** Día de hoy en Bogotá para los atajos (los specs lo fijan). */
  readonly hoy = input(hoyEnBogota());
  readonly cambio = output<Partial<EstadoTerritorial>>();

  protected readonly origenes = ORIGENES_TERRITORIALES;
  protected readonly etiquetaOrigen = ETIQUETA_ORIGEN;
  protected readonly ayudaOrigen = AYUDA_ORIGEN;
  protected readonly estados = ESTADOS_FILTRO_TERRITORIAL;
  protected readonly vehiculos = TIPOS_VEHICULO_FILTRO;
  protected readonly etiquetaVehiculo = ETIQUETA_VEHICULO;
  protected readonly presets = PRESETS_PERIODO;
  protected readonly sinClasificar = CLAVE_SIN_CLASIFICAR;
  protected readonly idMas = `filtros-mas-${++contador}`;
  protected readonly idError = `filtros-error-${contador}`;

  protected readonly masAbierto = signal(false);
  protected readonly avisoUltimo = signal('');
  /** Borrador de las fechas: una combinación inválida se queda aquí con su error. */
  protected readonly desde = linkedSignal(() => this.estado().desde);
  protected readonly hasta = linkedSignal(() => this.estado().hasta);
  protected readonly errorFechas = computed(() => {
    const errores = validarFiltros({ ...this.estado(), desde: this.desde(), hasta: this.hasta() }).filter((e) => ['desde', 'hasta', 'rango'].includes(e.campo));
    return errores.map((e) => e.mensaje).join(' ');
  });
  protected readonly presetActivo = computed(() => {
    const estado = this.estado();
    return this.presets.find((d) => estado.hasta === this.hoy() && estado.desde === sumarDias(this.hoy(), -(d - 1))) ?? null;
  });
  protected readonly activos = computed(() => {
    const e = this.estado();
    return e.estados.length + e.codigos.length + e.vehiculos.length;
  });
  protected readonly codigosFiltro = computed<readonly CodigoCatalogo[]>(() => [
    ...this.codigos(),
    { codigo: CLAVE_SIN_CLASIFICAR, descripcion: 'Reportes sin clasificación vigente' },
  ]);

  protected etiquetaEstado(estado: EstadoFiltro): string {
    return presentarEstado(estado).etiqueta;
  }

  protected cifraOrigen(origen: OrigenTerritorial): string | null {
    const por = this.porOrigen();
    return por ? textoCifraOrigen(por[origen]) : null;
  }

  protected aplicarPreset(dias: number): void {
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

  /** Nunca cero orígenes: desmarcar el último lo vuelve a marcar y lo explica. */
  protected alternarOrigen(origen: OrigenTerritorial, evento: Event): void {
    const casilla = evento.target as HTMLInputElement;
    const actuales = this.estado().origenes;
    const siguientes = casilla.checked ? [...actuales, origen] : actuales.filter((o) => o !== origen);
    if (!siguientes.length) {
      casilla.checked = true;
      this.avisoUltimo.set('Debe quedar al menos un origen marcado.');
      return;
    }
    this.avisoUltimo.set('');
    this.cambio.emit({ origenes: origenesCanonicos(siguientes) });
  }

  protected alternar(campo: 'estados' | 'codigos' | 'vehiculos', valor: string, evento: Event): void {
    const marcado = (evento.target as HTMLInputElement).checked;
    const actuales = this.estado()[campo] as readonly string[];
    const siguientes = marcado ? [...new Set([...actuales, valor])] : actuales.filter((v) => v !== valor);
    this.cambio.emit({ [campo]: siguientes } as Partial<EstadoTerritorial>);
  }

  protected limpiar(): void {
    this.cambio.emit({ estados: [] as EstadoFiltro[], codigos: [], vehiculos: [] as TipoVehiculoFiltro[] });
  }
}
