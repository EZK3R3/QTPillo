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
 * «El caso en diez segundos» (T14): qué propone el análisis, sobre qué vehículo, con qué respaldo y qué te toca. El tono es un
 * borde y un texto, nunca solo color. Sin «Ver detalle» por tarjeta (CA-expediente-jerarquia-visual): la navegación
 * vive en el índice «Este expediente». Las tarjetas son síntesis; las alertas reales por señal viven en un bloque de
 * ancho completo inmediatamente debajo, con causa y acción completas (CA-expediente-detalle-compacto).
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
        </li>
      }
    </ul>
    <!-- CA-expediente-detalle-compacto T2: las alertas completas salen de la tarjeta de respaldo a un bloque de ancho
         completo, inmediatamente debajo de la grilla. Sin scroll interno, sin tipografía menor y sin truncado. -->
    @if (alertas().length) {
      <section class="bloque-alertas" data-testid="bloque-alertas-expediente" aria-labelledby="titulo-alertas-expediente">
        <h3 id="titulo-alertas-expediente" class="titulo-bloque">Alertas de este expediente</h3>
        <ul class="alertas" data-testid="resumen-alertas" aria-label="Alertas que requieren atención">
          @for (a of alertas(); track $index) {
            <li [attr.data-requiere]="a.requiereAtencion ? 'true' : 'false'">
              <span class="prefijo" data-testid="alerta-prefijo">{{ a.requiereAtencion ? 'Requiere atención' : 'A tener en cuenta' }}</span>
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
      </section>
    }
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
    /* Bloque de alertas: ancho completo, sin recortes ni scroll interno; solo crece con la cantidad de alertas. */
    .bloque-alertas {
      display: flex; flex-direction: column; gap: var(--qx-space-1); margin: 0 0 var(--qx-space-3);
      padding: var(--qx-space-2) var(--qx-space-3); border: 1px solid var(--qx-border-soft);
      border-radius: var(--qx-radius); background: var(--qx-bg-subtle);
    }
    .titulo-bloque { margin: 0; font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); color: var(--qx-text-muted); text-transform: uppercase; letter-spacing: 0.04em; }
    .alertas { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--qx-space-1); }
    /* T3: cada tramo es un span propio sobre una fila con separación real; el prefijo abre su propia línea. */
    .alertas > li { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 6px; row-gap: 2px; font-size: var(--qx-size-sm); color: var(--qx-text-body); overflow-wrap: anywhere; }
    .prefijo { display: block; flex-basis: 100%; font-weight: var(--qx-weight-bold); }
    .alertas > li[data-requiere='true'] .prefijo { color: var(--qx-danger); }
    .alertas > li[data-requiere='false'] .prefijo { color: var(--qx-text-muted); }
    /* Guion causa—acción con espacios visibles a ambos lados, nunca pegado. */
    .separador { margin: 0 6px; color: var(--qx-text-muted); }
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
