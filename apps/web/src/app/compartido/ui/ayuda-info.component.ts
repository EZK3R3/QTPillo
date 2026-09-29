import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';

import { qxInfo } from './iconos-expediente';

let contador = 0;

/**
 * Indicador de ayuda informativa reutilizable: un botón nativo con ícono de información que revela su explicación
 * en hover, en foco de teclado y en foco con puntero, atada por `aria-describedby` con `role="tooltip"` para que un
 * lector de pantalla la anuncie. No ejecuta ninguna acción: solo expone el texto de ayuda.
 *
 * El ícono es el trazado `qxInfo` (`lucideInfo`) de los chunks diferidos del backoffice; nunca el de admiración
 * (`qxAviso`), que comunica alerta, ni `qxDuda`, reservado a «Sin cotejo».
 */
@Component({
  selector: 'qx-ayuda-info',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ qxInfo })],
  host: { '[attr.data-testid]': 'testid() || "ayuda-info"' },
  template: `
    <span class="contenedor">
      <button
        type="button"
        class="disparador"
        [attr.aria-label]="texto()"
        [attr.aria-describedby]="idAyuda"
        [attr.data-testid]="testid() ? testid() + '-info' : null"
      >
        <ng-icon name="qxInfo" size="16" strokeWidth="1.5" aria-hidden="true" />
      </button>
      <span class="globo" role="tooltip" [id]="idAyuda">{{ texto() }}</span>
    </span>
  `,
  styles: `
    :host { display: inline-flex; vertical-align: middle; }
    .contenedor { position: relative; display: inline-flex; align-items: center; }
    .disparador {
      display: inline-flex; align-items: center; justify-content: center;
      min-width: 24px; min-height: 24px; padding: 0;
      border: 0; border-radius: var(--qx-radius-sm); background: none;
      color: var(--qx-text-muted); cursor: help;
    }
    .disparador:hover, .disparador:focus-visible { color: var(--qx-text-link); }
    .globo {
      display: none; position: absolute; left: 0; top: calc(100% + 4px); z-index: 1000;
      max-width: 16rem; padding: var(--qx-space-1) var(--qx-space-2);
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm);
      background: var(--qx-bg); color: var(--qx-text-body); box-shadow: var(--qx-shadow-2);
      font-size: var(--qx-size-xs); line-height: var(--qx-lh-xs); white-space: normal;
    }
    .contenedor:hover .globo, .contenedor:focus-within .globo, .disparador:focus-visible + .globo { display: inline-block; }
  `,
})
export class AyudaInfoComponent {
  readonly texto = input.required<string>();
  readonly testid = input('');

  protected readonly idAyuda = `qx-ayuda-${++contador}`;
}
