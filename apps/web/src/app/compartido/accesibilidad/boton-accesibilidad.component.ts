import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';

import { AtajosLectorService } from './atajos-lector.service';
import { qxAccesibilidad } from './iconos-accesibilidad';
import { PanelAccesibilidadService } from './panel-accesibilidad.service';

/**
 * Botón «Ajustes de accesibilidad» de la cabecera (contrato I5, `qx-boton-accesibilidad`, sin entradas), en la interfaz
 * ciudadana y en la del personal (backoffice y `/entrar`): 44 px, solo el ícono con su nombre accesible, al lado del
 * conmutador de tema. Abre el panel con `PanelAccesibilidadService.abrir(<este botón>)` para que el foco vuelva aquí al
 * cerrarlo. `AppComponent` lo carga diferido (`@defer (on idle)`): no entra en el bundle inicial. Al crearse activa los
 * atajos de teclado de la lectura en voz alta (`AtajosLectorService`: Alt+Mayús+L, P y D), en las dos cabeceras.
 */
@Component({
  selector: 'qx-boton-accesibilidad',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ qxAccesibilidad })],
  template: `
    <button
      #boton
      type="button"
      class="boton"
      aria-label="Ajustes de accesibilidad"
      title="Ajustes de accesibilidad"
      aria-haspopup="dialog"
      [attr.aria-expanded]="panel.abierto()"
      data-testid="btn-accesibilidad"
      (click)="panel.abrir(boton)"
    >
      <ng-icon name="qxAccesibilidad" size="24" strokeWidth="1.5" aria-hidden="true" />
    </button>
  `,
  styles: `
    :host { display: inline-flex; }
    .boton {
      display: inline-flex; align-items: center; justify-content: center;
      min-width: var(--qx-tap-min); min-height: var(--qx-tap-min);
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius);
      background: transparent; color: var(--qx-text-body); cursor: pointer;
    }
    .boton:hover { background: var(--qx-bg-subtle); color: var(--qx-text); }
  `,
})
export class BotonAccesibilidadComponent {
  protected readonly panel = inject(PanelAccesibilidadService);

  constructor() {
    inject(AtajosLectorService);
  }
}
