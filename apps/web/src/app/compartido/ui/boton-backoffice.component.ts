import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideLayoutDashboard } from '@ng-icons/lucide';

import { NavegacionBackofficeService } from '../clientes/navegacion-backoffice.service';
import { SesionService } from '../clientes/sesion.service';

/**
 * «Ir al backoffice» (S10) con tono institucional (azul oscuro de marca y borde), distinto de las acciones ciudadanas.
 * Solo existe si `SesionService.esBackoffice()` (rol de `perfiles.rol`, releído con cada sesión; nunca del JWT): para
 * ciudadanos y sesiones anónimas no hay botón en el DOM. Navega con `NavegacionBackofficeService.irAlBackoffice(volver)`.
 * `compacto` para la cabecera (en móvil solo el ícono con etiqueta accesible). `data-testid="btn-ir-backoffice"`.
 */
@Component({
  selector: 'qx-boton-backoffice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ lucideLayoutDashboard })],
  template: `
    @if (sesion.esBackoffice()) {
      <button
        type="button"
        class="institucional"
        [class.compacto]="compacto()"
        data-testid="btn-ir-backoffice"
        [attr.data-externo]="navegacion.externo() ? 'true' : 'false'"
        [attr.aria-busy]="yendo() ? 'true' : null"
        [disabled]="yendo()"
        (click)="ir()"
      >
        <ng-icon name="lucideLayoutDashboard" size="20" strokeWidth="1.5" aria-hidden="true" />
        <span class="texto">Ir al backoffice</span>
      </button>
    }
  `,
  styles: `
    :host { display: contents; }
    .institucional {
      display: inline-flex; align-items: center; justify-content: center; gap: var(--qx-space-2);
      min-height: var(--qx-tap-min); min-width: var(--qx-tap-min); padding: 0 var(--qx-space-4);
      border: 1px solid var(--qx-border); border-radius: var(--qx-radius);
      background: var(--qx-dark); color: var(--qx-white);
      font: var(--qx-weight-bold) var(--qx-size-body) / 1 var(--qx-font); cursor: pointer; white-space: nowrap;
    }
    .institucional:hover { background: var(--qx-blue); }
    .institucional:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); }
    .institucional:disabled { cursor: progress; opacity: 0.7; }
    .compacto { font-size: var(--qx-size-sm); padding: 0 var(--qx-space-3); }
    @media (max-width: 767px) {
      .compacto { padding: 0; }
      .compacto .texto { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    }
  `,
})
export class BotonBackofficeComponent {
  /** Ruta del backoffice a la que se quiere llegar. */
  readonly volver = input('/backoffice');
  /** Variante de cabecera. */
  readonly compacto = input(false);

  protected readonly sesion = inject(SesionService);
  protected readonly navegacion = inject(NavegacionBackofficeService);
  protected readonly yendo = signal(false);

  protected async ir(): Promise<void> {
    if (this.yendo()) return;
    this.yendo.set(true);
    try {
      await this.navegacion.irAlBackoffice(this.volver());
    } finally {
      this.yendo.set(false);
    }
  }
}
