import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';

import type { TarjetaResumen } from './resumen.logica';
import { qxDocumento, qxRespaldo, qxTareas, qxVehiculo } from '../../../compartido/ui/iconos-expediente';

const ICONO: Readonly<Record<TarjetaResumen['clave'], string>> = {
  que: 'qxDocumento',
  vehiculo: 'qxVehiculo',
  respaldo: 'qxRespaldo',
  accion: 'qxTareas',
};

/**
 * «El caso en diez segundos» (T14): qué se denuncia, sobre qué vehículo, con qué respaldo y qué te toca. Cada tarjeta
 * lleva a su sección. El tono es un borde y un texto, nunca solo color.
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
          <button type="button" class="ir" (click)="ir.emit(t.seccion)" [attr.aria-label]="'Ver el detalle de «' + t.titulo + '»'">Ver detalle</button>
        </li>
      }
    </ul>
  `,
  styles: `
    .tarjetas { list-style: none; margin: 0 0 var(--qx-space-3); padding: 0; display: grid; gap: var(--qx-space-2); grid-template-columns: repeat(4, minmax(0, 1fr)); }
    li {
      display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: var(--qx-space-2) var(--qx-space-3);
      border: 1px solid var(--qx-border-soft); border-top: 3px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg-subtle);
    }
    li[data-tono='ok'] { border-top-color: var(--qx-success-fill); }
    li[data-tono='aviso'] { border-top-color: var(--qx-warning-fill); }
    li[data-tono='alarma'] { border-top-color: var(--qx-danger-fill); }
    p { margin: 0; }
    .titulo { display: flex; align-items: center; gap: 6px; font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); color: var(--qx-text-muted); text-transform: uppercase; letter-spacing: 0.04em; }
    .valor { font-size: var(--qx-size-body); font-weight: var(--qx-weight-bold); color: var(--qx-text); overflow-wrap: anywhere; }
    [data-tono='alarma'] .valor { color: var(--qx-danger); }
    .detalle { flex: 1; font-size: var(--qx-size-xs); color: var(--qx-text-body); }
    .ir { align-self: flex-start; min-height: 32px; padding: 0; border: 0; background: none; color: var(--qx-text-link); font-size: var(--qx-size-xs); text-decoration: underline; cursor: pointer; }
    @media (max-width: 1100px) { .tarjetas { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 560px) { .tarjetas { grid-template-columns: 1fr; } }
  `,
})
export class ResumenCasoComponent {
  readonly tarjetas = input.required<readonly TarjetaResumen[]>();
  readonly ir = output<string>();

  protected readonly icono = ICONO;
}
