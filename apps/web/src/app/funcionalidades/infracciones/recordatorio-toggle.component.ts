import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBellRing, lucideSmartphone } from '@ng-icons/lucide';

import { RecordatorioPicoPlacaService } from './recordatorio-pico-placa.service';
import { mismoRecordatorio, tipoLegible, type RecordatorioDigito } from './recordatorio.logica';

const POSICION: Readonly<Record<RecordatorioDigito['posicion'], string>> = { ultimo: 'último dígito', primero: 'primer dígito' };

/**
 * «Recordar mi dígito en este teléfono» (DA-40, S8) en `/infracciones/pico-y-placa`. Opcional: solo guarda si la persona
 * marca la casilla, y solo el dígito que decide la restricción, su posición, el tipo y la ciudad (nunca la placa).
 * «Olvidar» lo borra. `candidato` sale de la consulta en curso; si ya hay uno guardado distinto se ofrece reemplazarlo.
 * `data-testid`: `recordatorio-toggle`, `chk-recordar-digito`, `recordatorio-guardado`, `btn-olvidar-digito`,
 * `btn-actualizar-digito`.
 */
@Component({
  selector: 'qx-recordatorio-toggle',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ lucideBellRing, lucideSmartphone })],
  template: `
    @if (candidato() || guardado()) {
      <section class="recordar" data-testid="recordatorio-toggle" aria-labelledby="titulo-recordar">
        <h2 id="titulo-recordar"><ng-icon name="lucideBellRing" size="20" strokeWidth="1.5" aria-hidden="true" />Aviso en la portada</h2>
        <label class="casilla" for="chk-recordar-digito">
          <input
            id="chk-recordar-digito"
            type="checkbox"
            data-testid="chk-recordar-digito"
            [checked]="guardado() !== null"
            [disabled]="!guardado() && !candidato()"
            aria-describedby="ayuda-recordar"
            (change)="alCambiar($event)"
          />
          Recordar mi dígito en este teléfono
        </label>
        <p id="ayuda-recordar" class="ayuda">
          <ng-icon name="lucideSmartphone" size="20" strokeWidth="1.5" aria-hidden="true" />
          @if (candidato(); as c) {
            Guardamos solo el {{ posicion(c) }} ({{ c.digito }}), el tipo de vehículo y la ciudad para decirte en la portada si hoy tienes
            pico y placa. La placa nunca se guarda.
          } @else {
            Solo guardamos un dígito, el tipo de vehículo y la ciudad. La placa nunca se guarda.
          }
        </p>
        <div aria-live="polite">
          @if (guardado(); as g) {
            <div class="guardado" data-testid="recordatorio-guardado">
              <span>Recordamos tu {{ posicion(g) }} <strong class="mono">{{ g.digito }}</strong> ({{ tipo(g) }}).</span>
              <button type="button" class="enlace" data-testid="btn-olvidar-digito" (click)="servicio.olvidar()">Olvidar</button>
            </div>
            @if (candidato(); as c) {
              @if (!igual()) {
                <button type="button" class="enlace" data-testid="btn-actualizar-digito" (click)="servicio.guardar(c)">
                  Recordar el dígito {{ c.digito }} ({{ tipo(c) }}) en su lugar
                </button>
              }
            }
          }
        </div>
      </section>
    }
  `,
  styles: `
    :host { display: block; }
    .recordar { display: grid; gap: var(--qx-space-2); margin-top: var(--qx-space-5); padding: var(--qx-space-4); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); background: var(--qx-bg-subtle); }
    h2 { display: flex; align-items: center; gap: var(--qx-space-2); margin: 0; font-size: var(--qx-size-body); line-height: var(--qx-lh-body); }
    .casilla { display: flex; align-items: center; gap: var(--qx-space-2); min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); color: var(--qx-text); cursor: pointer; }
    .casilla input { width: 22px; height: 22px; margin: 0; accent-color: var(--qx-text-link); }
    .ayuda { display: flex; gap: var(--qx-space-2); align-items: flex-start; margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .ayuda ng-icon { flex: none; }
    .guardado { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-2); color: var(--qx-text-body); }
    .mono { font-family: var(--qx-font-mono); }
    .enlace {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-2); border: 0; border-radius: var(--qx-radius); background: transparent;
      color: var(--qx-text-link); font: var(--qx-weight-bold) var(--qx-size-body) / 1 var(--qx-font); text-decoration: underline; cursor: pointer; text-align: left;
    }
    .enlace:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); }
  `,
})
export class RecordatorioToggleComponent {
  /** Lo que se guardaría con la consulta en curso (sin placa), o `null` si no hay una consulta válida. */
  readonly candidato = input<RecordatorioDigito | null>(null);

  protected readonly servicio = inject(RecordatorioPicoPlacaService);
  protected readonly guardado = this.servicio.recordatorio;
  protected readonly igual = computed(() => mismoRecordatorio(this.guardado(), this.candidato()));

  protected alCambiar(evento: Event): void {
    const marcado = (evento.target as HTMLInputElement).checked;
    const candidato = this.candidato();
    if (marcado && candidato) this.servicio.guardar(candidato);
    else if (!marcado) this.servicio.olvidar();
  }

  protected posicion(r: RecordatorioDigito): string {
    return POSICION[r.posicion];
  }

  protected tipo(r: RecordatorioDigito): string {
    return tipoLegible(r.tipo_vehiculo);
  }
}
