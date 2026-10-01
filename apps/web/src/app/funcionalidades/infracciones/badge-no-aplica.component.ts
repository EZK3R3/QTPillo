import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Marca «No aplica» para una fila del corpus CNT con `aplica = false` en la base.
 * Solo se pinta cuando la fila NO aplica: `undefined` (columna ausente en un entorno viejo o
 * fila sin la clave) se trata como aplicable, igual que el valor por defecto. Texto siempre
 * visible (el color no es la única señal); `describe` apunta al id del párrafo que explica qué
 * significa. La fila sigue visible: «No aplica» no borra ni oculta el dato, solo avisa que hoy
 * no se considera.
 */
@Component({
  selector: 'qx-badge-no-aplica',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (aplica() === false) {
      <span class="badge" data-testid="badge-no-aplica" [attr.aria-describedby]="describe() || null">
        <span class="punto" aria-hidden="true"></span>No aplica
      </span>
    }
  `,
  styles: `
    :host { display: inline-flex; }
    .badge {
      display: inline-flex; align-items: center; gap: 6px; padding: 2px var(--qx-space-2) 2px 6px;
      border-radius: var(--qx-radius-pill); background: var(--qx-neutral-bg); color: var(--qx-text-body);
      box-shadow: inset 0 0 0 1px var(--qx-neutral);
      font: var(--qx-weight-bold) var(--qx-size-xs) / var(--qx-lh-xs) var(--qx-font); white-space: nowrap;
    }
    .punto { width: 6px; height: 6px; border-radius: 50%; background: var(--qx-neutral); }
  `,
})
export class BadgeNoAplicaComponent {
  readonly aplica = input(true);
  readonly describe = input('');
}
