import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import type { ExplicacionPicoPlaca } from './picoplaca.logica';

/**
 * Pico y placa explicado (T14): la frase del caso, la semana de la captura con los dígitos restringidos por día (el
 * día de la captura y los días en que el dígito del vehículo está restringido, marcados con texto) y una barra de 24 h
 * con la franja restringida y el momento de la captura.
 */
@Component({
  selector: 'qx-pico-placa-explicado',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'data-testid': 'pico-placa' },
  template: `
    <p class="frase" data-testid="pp-frase">{{ e().frase }}</p>
    <ul class="insignias">
      <li [attr.data-tono]="e().aplica === true ? 'aviso' : 'neutro'">{{ e().aplica === true ? 'Según la regla consultada: aplica; confirmá el tipo de vehículo' : e().aplica === false ? 'Según la regla consultada: no aplica; confirmá el tipo de vehículo' : 'Sin veredicto de la regla consultada' }}</li>
      <li [attr.data-tono]="e().verificada === false ? 'aviso' : 'neutro'">{{ e().verificada === true ? 'Regla verificada' : e().verificada === false ? 'Regla sin cotejar' : 'Verificación de la regla sin dato' }}</li>
      @if (e().tipo) {
        <li data-tono="neutro">Reglas para {{ e().tipo }}{{ e().tipoAsumido ? ' (tipo asumido)' : '' }}</li>
      }
    </ul>
    @if (e().semana.length) {
      <ol class="semana" aria-label="Semana de la captura: dígitos restringidos por día">
        @for (d of e().semana; track d.fecha) {
          <li [attr.data-captura]="d.esCaptura ? 'true' : null" [attr.data-restringido]="d.incluyeDigito ? 'true' : null" [attr.data-testid]="'pp-dia-' + d.diaSemana">
            <span class="dia">{{ d.etiqueta }} {{ +d.fecha.slice(8) }}</span>
            @if (d.digitos) {
              <span class="digitos">{{ d.digitos.join(' · ') }}</span>
            } @else {
              <span class="horario">Sin restricción</span>
            }
            @if (d.horario) {
              <span class="horario">{{ d.horario }}</span>
            }
            @if (d.noHabil) {
              <span class="marca">Festivo</span>
            }
            @if (d.esCaptura) {
              <span class="marca fuerte">Captura</span>
            }
            @if (d.incluyeDigito) {
              <span class="marca aviso">Su dígito</span>
            }
          </li>
        }
      </ol>
    }
    @if (e().barra; as b) {
      <div class="barra" data-testid="pp-barra" role="img" [attr.aria-label]="'Franja restringida y momento de la captura: ' + (b.dentro ? 'dentro' : 'fuera') + ' de la franja'">
        <span class="franja" [style.left.%]="b.inicio" [style.width.%]="b.fin - b.inicio"></span>
        <span class="momento" [style.left.%]="b.captura"></span>
      </div>
      <p class="escala" aria-hidden="true"><span>0 h</span><span>6 h</span><span>12 h</span><span>18 h</span><span>24 h</span></p>
    }
    @if (e().fuente) {
      <p class="nota">Fuente: {{ e().fuente }}</p>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-2); font-size: var(--qx-size-sm); }
    .frase { margin: 0; color: var(--qx-text); }
    .insignias { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 4px; }
    .insignias li { padding: 0 var(--qx-space-2); border-radius: var(--qx-radius-pill); border: 1px solid var(--qx-border-soft); background: var(--qx-bg-subtle); font-size: var(--qx-size-xs); color: var(--qx-text-body); }
    .insignias li[data-tono='aviso'] { background: var(--qx-warning-bg); border-color: var(--qx-warning-fill); color: var(--qx-warning); font-weight: var(--qx-weight-bold); }
    .semana { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
    .semana li { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 4px; border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm); background: var(--qx-bg); font-size: var(--qx-size-xs); }
    .semana li[data-restringido] { background: var(--qx-warning-bg); }
    .semana li[data-captura] { border: 2px solid var(--qx-text-link); }
    .dia { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .digitos { font-family: var(--qx-font-mono); color: var(--qx-text-body); overflow-wrap: anywhere; }
    .horario { color: var(--qx-text-muted); }
    .marca { color: var(--qx-text-muted); }
    .marca.fuerte { color: var(--qx-text-link); font-weight: var(--qx-weight-bold); }
    .marca.aviso { color: var(--qx-warning); font-weight: var(--qx-weight-bold); }
    .barra { position: relative; height: 12px; border-radius: var(--qx-radius-pill); background: var(--qx-bg-sunken); }
    .franja { position: absolute; top: 0; bottom: 0; background: var(--qx-warning-fill); border-radius: var(--qx-radius-pill); }
    .momento { position: absolute; top: -4px; width: 4px; height: 20px; margin-left: -2px; border-radius: 2px; background: var(--qx-text); }
    .escala { display: flex; justify-content: space-between; margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .nota { margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    @media (max-width: 560px) { .semana { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
  `,
})
export class PicoPlacaExplicadoComponent {
  readonly e = input.required<ExplicacionPicoPlaca>();
}
