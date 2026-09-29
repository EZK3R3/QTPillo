import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, output, viewChild } from '@angular/core';

import { BotonBackofficeComponent } from '../../compartido/ui/boton-backoffice.component';
import { BotonComponent } from '../../compartido/ui/boton.component';

/**
 * Puente opcional al backoffice (AC-03, DA-76): cuando una cuenta con rol de validación o administración termina de
 * entrar fuera de la superficie `backoffice` (`destinoTrasAcceso` → `puente`), la página pinta esta tarjeta en lugar de
 * redirigir sola. «Ir al backoffice» es `qx-boton-backoffice` (traspaso de sesión de DA-40 hacia `/backoffice`; solo
 * existe si `NavegacionBackofficeService.puedeIr()`); «Seguir en el portal» emite `seguir` y la página navega al
 * destino del puente. Es un paso nuevo: su `<h2 tabindex="-1">` toma el foco al aparecer.
 */
@Component({
  selector: 'qx-tarjeta-puente',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BotonBackofficeComponent, BotonComponent],
  template: `
    <section class="tarjeta" data-testid="tarjeta-puente" aria-labelledby="titulo-tarjeta-puente">
      <h2 #titulo id="titulo-tarjeta-puente" tabindex="-1">Tu cuenta tiene acceso al backoffice de validación</h2>
      <p class="texto">Puedes ir al backoffice a revisar reportes o seguir en el portal ciudadano.</p>
      <div class="acciones">
        <qx-boton-backoffice />
        <qx-boton variante="secundaria" testid="btn-seguir-portal" (pulsado)="seguir.emit()">Seguir en el portal</qx-boton>
      </div>
    </section>
  `,
  styles: `
    :host { display: block; }
    .tarjeta {
      display: flex; flex-direction: column; gap: var(--qx-space-3); padding: var(--qx-space-5);
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); background: var(--qx-bg-subtle);
    }
    h2 { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); color: var(--qx-text); }
    .texto { margin: 0; color: var(--qx-text-body); }
    .acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
  `,
})
export class TarjetaPuenteComponent {
  /** «Seguir en el portal»: la página navega al `destino` de `destinoTrasAcceso`. */
  readonly seguir = output<void>();

  private readonly titulo = viewChild.required<ElementRef<HTMLHeadingElement>>('titulo');

  constructor() {
    afterNextRender(() => this.titulo().nativeElement.focus());
  }
}
