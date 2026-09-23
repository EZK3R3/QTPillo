import { Dialog } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, ViewEncapsulation, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { ATAJOS_GENERALES, abrirAyudaAtajos } from './ayuda-atajos.component';
import { NavegacionBackofficeComponent } from './navegacion-backoffice.component';

/**
 * Cascarón de `/backoffice/verificar/**`: la navegación del backoffice y un `<router-outlet>` con las pantallas de la
 * verificación pública (`BuscarComponent`, `ExpedientePublicoComponent`), que aquí navegan dentro del backoffice por el
 * `CONTEXTO_VERIFICACION` que declara la ruta. Al imprimir solo sale el documento: la hoja de impresión, sin
 * encapsulación y acotada con `:has(qx-verificar-shell)`, oculta la navegación del backoffice y la cabecera, el pie,
 * la barra móvil y los avisos del layout raíz. Viaja con este chunk lazy: el bundle inicial no la carga.
 */
@Component({
  selector: 'qx-verificar-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, NavegacionBackofficeComponent],
  template: `
    <section class="qx-container" data-testid="pantalla-backoffice-verificar">
      <qx-navegacion-backoffice (ayuda)="abrirAyuda()" />
      <router-outlet />
    </section>
  `,
  encapsulation: ViewEncapsulation.None,
  styles: `
    @media print {
      qx-verificar-shell qx-navegacion-backoffice,
      qx-root:has(qx-verificar-shell) > :is(header.cabecera, footer.pie, nav.nav-movil, aside.avisos-pwa) { display: none; }
      qx-root:has(qx-verificar-shell) > main.contenido { padding: 0; }
    }
  `,
})
export class VerificarShellComponent {
  private readonly dialog = inject(Dialog);

  protected abrirAyuda(): void {
    abrirAyudaAtajos(this.dialog, [ATAJOS_GENERALES]);
  }
}
