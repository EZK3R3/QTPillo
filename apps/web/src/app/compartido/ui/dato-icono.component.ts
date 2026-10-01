import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { NgIcon } from '@ng-icons/core';

let contador = 0;

export type TonoDato = 'neutro' | 'ok' | 'aviso' | 'alarma';

/**
 * Dato con ícono y sin rótulo visible (el rótulo se asume con el valor: «Medellín» ya dice que es la ciudad). Conserva
 * el nombre accesible «<rótulo>: <valor>» (`role="group"` con `aria-label`; el texto visible queda fuera del árbol para
 * no leerse dos veces) y muestra un globo con ese nombre, o con `detalle` si lo hay (descripción accesible), al pasar el
 * puntero y al enfocar con teclado; Escape lo oculta sin mover el foco (WCAG 1.4.13). Es enfocable para que el globo
 * sea alcanzable con teclado, pero no ejecuta ninguna acción.
 */
@Component({
  selector: 'qx-dato-icono',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  template: `
    <span
      class="dato"
      tabindex="0"
      role="group"
      [attr.aria-label]="nombre()"
      [attr.aria-describedby]="detalle() ? idGlobo : null"
      [attr.data-tono]="tono()"
      [attr.data-testid]="testid() || null"
      [class.solo-icono-movil]="soloIconoEnMovil()"
      (keydown.escape)="oculto.set(true)"
      (blur)="oculto.set(false)"
      (mouseleave)="oculto.set(false)"
    >
      <ng-icon [svg]="icono()" size="16" strokeWidth="1.5" aria-hidden="true" />
      <span class="valor" aria-hidden="true">{{ valor() }}</span>
      <span class="globo" role="tooltip" [id]="idGlobo" [class.oculto]="oculto()" [class.fin]="alinear() === 'fin'">{{ detalle() || nombre() }}</span>
    </span>
  `,
  styles: `
    :host { display: inline-flex; min-width: 0; }
    .dato {
      position: relative; display: inline-flex; align-items: center; gap: 4px; min-width: 0; min-height: 24px; padding: 0 4px;
      border-radius: var(--qx-radius-sm); color: var(--qx-text); font-size: var(--qx-size-sm); white-space: nowrap; cursor: default;
    }
    .dato:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); }
    ng-icon { flex: none; color: var(--qx-text-muted); }
    .valor { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    [data-tono='ok'] ng-icon { color: var(--qx-success); }
    [data-tono='aviso'] { color: var(--qx-warning); font-weight: var(--qx-weight-bold); }
    [data-tono='aviso'] ng-icon { color: var(--qx-warning); }
    [data-tono='alarma'] { color: var(--qx-danger); font-weight: var(--qx-weight-bold); }
    [data-tono='alarma'] ng-icon { color: var(--qx-danger); }
    .globo {
      display: none; position: absolute; left: 0; top: calc(100% + 4px); z-index: 20; width: max-content; max-width: 20rem;
      padding: var(--qx-space-1) var(--qx-space-2); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm);
      background: var(--qx-bg); color: var(--qx-text-body); box-shadow: var(--qx-shadow-2);
      font-size: var(--qx-size-xs); font-weight: var(--qx-weight-regular); line-height: var(--qx-lh-xs); white-space: normal;
    }
    .globo.fin { left: auto; right: 0; }
    .dato:hover .globo, .dato:focus-visible .globo { display: block; }
    .dato .globo.oculto { display: none; }
    @media (max-width: 767.98px) {
      .dato { padding: 0 2px; }
      .solo-icono-movil .valor { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    }
    @media print { .globo { display: none !important; } }
  `,
})
export class DatoIconoComponent {
  /** Trazado SVG sin `xmlns` (como los de `iconos-expediente.ts`). */
  readonly icono = input.required<string>();
  readonly rotulo = input.required<string>();
  readonly valor = input.required<string>();
  /** Texto ampliado del globo (p. ej. las fechas completas); sin él, el globo repite el nombre accesible. */
  readonly detalle = input<string | null>(null);
  readonly tono = input<TonoDato>('neutro');
  /** `fin` abre el globo hacia la izquierda (datos pegados al borde derecho). */
  readonly alinear = input<'inicio' | 'fin'>('inicio');
  /** Va en el elemento con el nombre accesible. */
  readonly testid = input('');
  /** Bajo 768 px muestra solo el ícono (el valor sigue en el nombre accesible y en el globo). */
  readonly soloIconoEnMovil = input(false);

  protected readonly nombre = computed(() => `${this.rotulo()}: ${this.valor()}`);
  protected readonly oculto = signal(false);
  protected readonly idGlobo = `qx-dato-${++contador}`;
}
