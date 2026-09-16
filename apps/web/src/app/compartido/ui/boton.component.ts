import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

export type VarianteBoton = 'primaria' | 'secundaria' | 'peligro' | 'fantasma';

/**
 * Botón de la marca (§14): 44 px mínimo, radio 8 px, Lato 700, foco visible.
 * `testid` se aplica al <button> interno para que los e2e puedan comprobar `disabled`/`aria-busy`.
 */
@Component({
  selector: 'qx-boton',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      [type]="tipo()"
      [class]="clases()"
      [disabled]="deshabilitado() || ocupado()"
      [attr.aria-busy]="ocupado() ? 'true' : null"
      [attr.aria-label]="etiqueta() || null"
      [attr.data-testid]="testid() || null"
      (click)="pulsado.emit($event)"
    >
      <ng-content />
    </button>
  `,
  styles: `
    :host { display: inline-flex; }
    :host([bloque]) { display: flex; }
    :host([bloque]) button { width: 100%; }
    button {
      display: inline-flex; align-items: center; justify-content: center; gap: var(--qx-space-2);
      min-height: var(--qx-tap-min); min-width: var(--qx-tap-min);
      padding: var(--qx-space-2) var(--qx-space-5);
      border: 1px solid transparent; border-radius: var(--qx-radius);
      font: var(--qx-weight-bold) var(--qx-size-body) / 1.2 var(--qx-font);
      cursor: pointer; transition: background-color 150ms, color 150ms, border-color 150ms;
    }
    button:disabled { cursor: not-allowed; opacity: 0.55; }
    .primaria { background: var(--qx-btn-bg); color: var(--qx-btn-fg); }
    .primaria:not(:disabled):hover { background: var(--qx-blue); color: var(--qx-white); }
    .secundaria { background: transparent; color: var(--qx-text-link); border-color: var(--qx-text-link); }
    .secundaria:not(:disabled):hover { background: var(--qx-bg-subtle); }
    .peligro { background: var(--qx-danger-bg); color: var(--qx-danger); border-color: var(--qx-danger); }
    .peligro:not(:disabled):hover { background: var(--qx-danger-bg); border-color: var(--qx-danger); filter: brightness(0.97); }
    .fantasma { background: transparent; color: var(--qx-text-body); }
    .fantasma:not(:disabled):hover { background: var(--qx-bg-subtle); color: var(--qx-text); }
    .grande { min-height: 56px; font-size: var(--qx-size-h3); padding-inline: var(--qx-space-6); }
  `,
})
export class BotonComponent {
  readonly variante = input<VarianteBoton>('primaria');
  readonly tipo = input<'button' | 'submit' | 'reset'>('button');
  readonly deshabilitado = input(false);
  /** Acción en curso: deshabilita y anuncia `aria-busy`. */
  readonly ocupado = input(false);
  readonly grande = input(false);
  /** Etiqueta accesible cuando el contenido es solo un ícono. */
  readonly etiqueta = input('');
  readonly testid = input('');

  readonly pulsado = output<MouseEvent>();

  protected readonly clases = computed(() => `${this.variante()}${this.grande() ? ' grande' : ''}`);
}
