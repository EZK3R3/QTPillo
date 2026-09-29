import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';

import type { AlertaPrioritaria, TarjetaResumen } from './resumen.logica';
import { qxDocumento, qxRespaldo, qxTareas, qxVehiculo } from '../../../compartido/ui/iconos-expediente';

const ICONO: Readonly<Record<TarjetaResumen['clave'], string>> = {
  que: 'qxDocumento',
  vehiculo: 'qxVehiculo',
  respaldo: 'qxRespaldo',
  accion: 'qxTareas',
};

/**
 * «El caso en diez segundos» (T14): qué se denuncia, sobre qué vehículo, con qué respaldo y qué te toca. El tono es un
 * borde y un texto, nunca solo color. Sin «Ver detalle» por tarjeta (CA-expediente-jerarquia-visual): la navegación
 * vive en el índice «Este expediente». La tarjeta de respaldo lista las alertas reales por señal, con causa y acción.
 */
@Component({
  selector: 'qx-resumen-caso',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ qxDocumento, qxVehiculo, qxRespaldo, qxTareas })],
  host: { 'data-testid': 'resumen-caso' },
  template: `
    <h2 class="qx-visually-hidden">El caso en diez segundos</h2>
    <ul class="tarjetas">
      @for (t of tarjetas(); track t.clave) {
        <li [attr.data-tono]="t.tono" [attr.data-testid]="'resumen-' + t.clave">
          <p class="titulo"><ng-icon [name]="icono[t.clave]" size="16" strokeWidth="1.5" aria-hidden="true" />{{ t.titulo }}</p>
          <p class="valor">{{ t.valor }}</p>
          <p class="detalle">{{ t.detalle }}</p>
          @if (t.clave === 'respaldo' && alertas().length) {
            <ul class="alertas" data-testid="resumen-alertas" aria-label="Alertas que requieren atención">
              @for (a of alertas(); track $index) {
                <li [attr.data-requiere]="a.requiereAtencion ? 'true' : 'false'">
                  <span class="prefijo">{{ a.requiereAtencion ? 'Requiere atención' : 'A tener en cuenta' }}</span>
                  <span class="causa">{{ a.causa }}</span>
                  <span class="separador" aria-hidden="true">—</span>
                  <span class="accion">{{ a.accion }}</span>
                  @if (a.referencia) {
                    <span class="referencia" data-testid="alerta-referencia">{{ a.referencia }}</span>
                  }
                  @if (a.detalle) {
                    <span class="detalle-alerta" data-testid="alerta-detalle">{{ a.detalle }}</span>
                  }
                </li>
              }
            </ul>
          }
        </li>
      }
    </ul>
  `,
  styles: `
    .tarjetas { list-style: none; margin: 0 0 var(--qx-space-3); padding: 0; display: grid; gap: var(--qx-space-2); grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .tarjetas > li {
      display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: var(--qx-space-2) var(--qx-space-3);
      border: 1px solid var(--qx-border-soft); border-top: 3px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg-subtle);
    }
    .tarjetas > li[data-tono='ok'] { border-top-color: var(--qx-success-fill); }
    .tarjetas > li[data-tono='aviso'] { border-top-color: var(--qx-warning-fill); }
    .tarjetas > li[data-tono='alarma'] { border-top-color: var(--qx-danger-fill); }
    p { margin: 0; }
    .titulo { display: flex; align-items: center; gap: 6px; font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); color: var(--qx-text-muted); text-transform: uppercase; letter-spacing: 0.04em; }
    .valor { font-size: var(--qx-size-body); font-weight: var(--qx-weight-bold); color: var(--qx-text); overflow-wrap: anywhere; }
    [data-tono='alarma'] .valor { color: var(--qx-danger); }
    .detalle { flex: 1; font-size: var(--qx-size-xs); color: var(--qx-text-body); }
    .alertas { list-style: none; margin: 4px 0 0; padding: 0; display: grid; gap: 4px; }
    .alertas > li { display: block; font-size: var(--qx-size-xs); color: var(--qx-text-body); overflow-wrap: anywhere; }
    .prefijo { font-weight: var(--qx-weight-bold); }
    .alertas > li[data-requiere='true'] .prefijo { color: var(--qx-danger); }
    .alertas > li[data-requiere='false'] .prefijo { color: var(--qx-text-muted); }
    .separador { color: var(--qx-text-muted); }
    .referencia, .detalle-alerta { color: var(--qx-text-muted); }
    .detalle-alerta::before { content: ' · '; }
    @media (max-width: 1100px) { .tarjetas { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 560px) { .tarjetas { grid-template-columns: 1fr; } }
    @media (max-width: 767.98px) { .ir { min-height: var(--qx-tap-min); } }
  `,
})
export class ResumenCasoComponent {
  readonly tarjetas = input.required<readonly TarjetaResumen[]>();
  /** Alertas por señal del primer vistazo (causa y acción ya resueltas por la lógica). */
  readonly alertas = input<readonly AlertaPrioritaria[]>([]);

  protected readonly icono = ICONO;
}
