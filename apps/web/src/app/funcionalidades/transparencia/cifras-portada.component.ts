import { ChangeDetectionStrategy, Component } from '@angular/core';

import { ResumenCifrasComponent } from './resumen-cifras.component';

/**
 * Resumen de cifras públicas de la portada (contrato I8, `qx-cifras-portada`, sin entradas). Nada se descarga ni se pide
 * al abrir la portada: el resumen (`qx-resumen-cifras`, con su lectura de `estadisticas_publicas`) llega con
 * `@defer (on viewport)` cuando el espacio reservado entra en pantalla.
 */
@Component({
  selector: 'qx-cifras-portada',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ResumenCifrasComponent],
  template: `
    @defer (on viewport) {
      <qx-resumen-cifras />
    } @placeholder {
      <div class="reserva" aria-hidden="true" data-testid="reserva-cifras-portada"></div>
    }
  `,
  styles: `
    :host { display: block; }
    .reserva { min-block-size: 12rem; }
  `,
})
export class CifrasPortadaComponent {}
