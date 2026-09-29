import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleCheck, lucideCircleDashed, lucideCircleMinus, lucideCircleX, lucideFlaskConical } from '@ng-icons/lucide';

/** Estado de una cifra frente a su meta; `sin_dato` = hay meta pero la cifra no es calculable. */
export type EstadoMetaKpi = 'cumple' | 'no_cumple' | 'sin_dato' | 'sin_meta';

export interface MetaKpi {
  readonly estado: EstadoMetaKpi;
  /** «Meta ≥ 100,0 % · Cumple la meta», «Sin meta»…: el estado siempre se dice en palabras, además del ícono. */
  readonly texto: string;
}

export type OrigenKpi = 'real' | 'simulado';

const ICONO_META: Readonly<Record<EstadoMetaKpi, string>> = {
  cumple: 'lucideCircleCheck',
  no_cumple: 'lucideCircleX',
  sin_dato: 'lucideCircleDashed',
  sin_meta: 'lucideCircleMinus',
};

/** `data-testid` del estado de meta: `meta-cumple`, `meta-no-cumple`, `meta-sin-dato` o `sin-meta` (los de Evaluación). */
export function testidMetaKpi(estado: EstadoMetaKpi): string {
  return estado === 'sin_meta' ? 'sin-meta' : `meta-${estado.replace('_', '-')}`;
}

/**
 * Tarjeta de una cifra (stat tile): etiqueta, valor grande con cifras proporcionales, detalle, fuente y estado frente a
 * la meta con ícono y texto (nunca solo color). Con origen `simulado` lleva la insignia «Simulado» (`aviso-simulado`).
 * El `data-testid` y el `data-origen` van en el propio elemento `qx-tarjeta-kpi`; dentro conserva la clase `.tarjeta`.
 * Lo que se proyecta (chips como «n pequeño» o «En sombra») va bajo el detalle.
 */
@Component({
  selector: 'qx-tarjeta-kpi',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ lucideCircleCheck, lucideCircleX, lucideCircleDashed, lucideCircleMinus, lucideFlaskConical })],
  host: { '[attr.data-testid]': 'testid()', '[attr.data-origen]': 'origen()' },
  template: `
    <div class="tarjeta" [class.principal]="principal()">
      <p class="etiqueta">{{ etiqueta() }}</p>
      @if (origen() === 'simulado') {
        <span class="simulado" data-testid="aviso-simulado"><ng-icon name="lucideFlaskConical" size="14" aria-hidden="true" />Simulado</span>
      }
      <p class="valor">{{ valor() }}</p>
      @if (detalle()) {
        <p class="pie">{{ detalle() }}</p>
      }
      <ng-content />
      @if (meta(); as m) {
        <p class="meta" [attr.data-testid]="testidMeta(m.estado)" [attr.data-estado]="m.estado">
          <ng-icon [name]="iconos[m.estado]" size="16" aria-hidden="true" />{{ m.texto }}
        </p>
      }
      @if (fuente()) {
        <p class="pie">{{ fuente() }}</p>
      }
    </div>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .tarjeta { display: flex; flex-direction: column; gap: var(--qx-space-1); height: 100%; box-sizing: border-box; padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .principal { border-color: var(--qx-border); }
    p { margin: 0; }
    .etiqueta { font: var(--qx-weight-bold) var(--qx-size-sm) / var(--qx-lh-sm) var(--qx-font); color: var(--qx-text-muted); }
    .valor { font: var(--qx-weight-bold) var(--qx-size-h2) / var(--qx-lh-h2) var(--qx-font); color: var(--qx-text); font-variant-numeric: proportional-nums lining-nums; overflow-wrap: anywhere; }
    .pie, .meta { font-size: var(--qx-size-xs); line-height: var(--qx-lh-xs); color: var(--qx-text-muted); }
    .meta, .simulado { display: inline-flex; align-items: center; gap: var(--qx-space-1); font-weight: var(--qx-weight-bold); }
    .meta[data-estado='cumple'] { color: var(--qx-success); }
    .meta[data-estado='no_cumple'] { color: var(--qx-danger); }
    .meta[data-estado='sin_dato'] { color: var(--qx-warning); }
    .simulado { align-self: flex-start; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg); color: var(--qx-warning); font-size: var(--qx-size-xs); }
  `,
})
export class TarjetaKpiComponent {
  readonly etiqueta = input.required<string>();
  /** Cifra ya formateada en es-CO («98,5 %», «3 de 4», «No calculable (n = 0)»). */
  readonly valor = input.required<string>();
  readonly detalle = input('');
  /** Procedencia de la cifra («Benchmark · 20 sept», «Producción · últimos 90 días»). */
  readonly fuente = input('');
  readonly meta = input<MetaKpi | null>(null);
  readonly origen = input<OrigenKpi | null>(null);
  /** Primera tarjeta de la fila: borde más marcado. */
  readonly principal = input(false);
  readonly testid = input('tarjeta-kpi');

  protected readonly iconos = ICONO_META;
  protected readonly testidMeta = testidMetaKpi;
}
