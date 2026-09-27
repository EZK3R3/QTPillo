import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';

export type VarianteBoton = 'primaria' | 'secundaria' | 'peligro' | 'fantasma';

/** Texto único del mensaje de los botones bloqueados por campos obligatorios (§14, CA-afordancia). */
export const MENSAJE_FALTAN_OBLIGATORIOS = 'Faltan campos obligatorios';

let contador = 0;

/**
 * Botón de la marca (§14): 44 px mínimo, radio 8 px, Lato 700, foco visible.
 * `testid` se aplica al <button> interno para que los e2e puedan comprobar `disabled`/`aria-busy`.
 *
 * Con `motivo` (y el botón bloqueado, sin estar ocupado) se envuelve el <button> en un
 * `span.envoltorio` que explica el bloqueo en hover, en focus y en tap, atado con `aria-describedby`.
 * Sin motivo no hay mensaje y el comportamiento no cambia.
 */
@Component({
  selector: 'qx-boton',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span
      class="envoltorio"
      [class.con-motivo]="mensaje()"
      [class.tocado]="tocado()"
      [attr.tabindex]="mensaje() ? 0 : null"
      [attr.data-testid]="testid() ? testid() + '-envoltorio' : null"
      (click)="alternar()"
      (keydown.enter)="alternar()"
    >
      <button
        [type]="tipo()"
        [class]="clases()"
        [class.pulsado]="presionado() === true"
        [disabled]="deshabilitado() || ocupado()"
        [attr.aria-busy]="ocupado() ? 'true' : null"
        [attr.aria-pressed]="presionado()"
        [attr.aria-keyshortcuts]="atajo()"
        [attr.aria-label]="etiqueta() || null"
        [attr.aria-describedby]="mensaje() ? idMensaje : null"
        [attr.data-testid]="testid() || null"
        (click)="pulsado.emit($event)"
      >
        <ng-content />
      </button>
      @if (mensaje(); as m) {
        <span class="mensaje" [id]="idMensaje" role="tooltip" [attr.data-testid]="testid() ? testid() + '-motivo' : null">{{ m }}</span>
      }
    </span>
  `,
  styles: `
    :host { display: inline-flex; }
    :host([bloque]) { display: flex; }
    :host([bloque]) .envoltorio { width: 100%; }
    :host([bloque]) button { width: 100%; }
    .envoltorio { position: relative; display: inline-flex; }
    .envoltorio.con-motivo { cursor: not-allowed; }
    .envoltorio.con-motivo button { pointer-events: none; }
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
    .pulsado { background: var(--qx-btn-bg); color: var(--qx-btn-fg); border-color: var(--qx-btn-bg); }
    .peligro { background: var(--qx-danger-bg); color: var(--qx-danger); border-color: var(--qx-danger); }
    .peligro:not(:disabled):hover { background: var(--qx-danger-bg); border-color: var(--qx-danger); filter: brightness(0.97); }
    .fantasma { background: transparent; color: var(--qx-text-body); }
    .fantasma:not(:disabled):hover { background: var(--qx-bg-subtle); color: var(--qx-text); }
    .grande { min-height: 56px; font-size: var(--qx-size-h3); padding-inline: var(--qx-space-6); }
    .mensaje {
      display: none; position: absolute; right: 0; bottom: calc(100% + var(--qx-space-1)); z-index: 1;
      padding: var(--qx-space-1) var(--qx-space-2); border: 1px solid var(--qx-border-soft);
      border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text-body);
      box-shadow: var(--qx-shadow-2); font-size: var(--qx-size-xs); line-height: var(--qx-lh-xs);
      white-space: nowrap; pointer-events: none;
    }
    .envoltorio.con-motivo:hover .mensaje,
    .envoltorio.con-motivo:focus-within .mensaje,
    .envoltorio.con-motivo.tocado .mensaje { display: block; }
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
  /**
   * Motivo del bloqueo por campos obligatorios. Con texto (y el botón bloqueado, sin estar ocupado)
   * se muestra como mensaje en hover/focus/tap; vacío o sin bloqueo no muestra nada.
   */
  readonly motivo = input<string | null>(null);
  /** Estado pulsado para controles de selección; `null` no emite `aria-pressed`. */
  readonly presionado = input<boolean | null>(null);
  /** Atajo de teclado del control; `null` no emite `aria-keyshortcuts`. */
  readonly atajo = input<string | null>(null);

  readonly pulsado = output<MouseEvent>();

  protected readonly clases = computed(() => `${this.variante()}${this.grande() ? ' grande' : ''}`);
  protected readonly idMensaje = `qx-boton-motivo-${++contador}`;
  protected readonly tocado = signal(false);
  protected readonly mensaje = computed(() => {
    const texto = (this.motivo() ?? '').trim();
    if (!texto || !this.deshabilitado() || this.ocupado()) return null;
    return texto;
  });

  protected alternar(): void {
    if (this.mensaje()) this.tocado.update((v) => !v);
    else this.tocado.set(false);
  }
}
