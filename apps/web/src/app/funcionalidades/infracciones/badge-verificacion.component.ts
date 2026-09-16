import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Marca «Pendiente de verificación» para un dato normativo con `verificado = false` en la base.
 * Solo se pinta cuando el dato NO está verificado. Texto siempre visible (el color no es la única
 * señal); `describe` apunta al id del párrafo que explica qué significa.
 */
@Component({
  selector: 'qx-badge-verificacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!verificado()) {
      <span class="badge" data-testid="badge-pendiente-verificacion" [attr.aria-describedby]="describe() || null">
        <span class="punto" aria-hidden="true"></span>Pendiente de verificación
      </span>
    }
  `,
  styles: `
    :host { display: inline-flex; }
    .badge {
      display: inline-flex; align-items: center; gap: 6px; padding: 2px var(--qx-space-2) 2px 6px;
      border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg); color: var(--qx-text-body);
      box-shadow: inset 0 0 0 1px var(--qx-warning-fill);
      font: var(--qx-weight-bold) var(--qx-size-xs) / var(--qx-lh-xs) var(--qx-font); white-space: nowrap;
    }
    .punto { width: 6px; height: 6px; border-radius: 50%; background: var(--qx-warning-fill); }
  `,
})
export class BadgeVerificacionComponent {
  readonly verificado = input(false);
  readonly describe = input('');
}
