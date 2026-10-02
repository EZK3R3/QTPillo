import { Dialog } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { ATAJOS_GENERALES, abrirAyudaAtajos } from '../ayuda-atajos.component';
import { NavegacionBackofficeComponent } from '../navegacion-backoffice.component';
import { MapaTerritorialComponent } from './territorial/mapa-territorial.component';

/**
 * `/backoffice/mapa` (validador y administrador): la navegación del backoffice, el título y el mapa territorial
 * (municipios, comunas y barrios del Valle de Aburrá) con su lectura estratégica.
 */
@Component({
  selector: 'qx-mapa-vistas',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NavegacionBackofficeComponent, MapaTerritorialComponent],
  template: `
    <section class="qx-container backoffice" data-testid="pantalla-mapa-vistas">
      <qx-navegacion-backoffice (ayuda)="abrirAyuda()" />
      <h1>Mapa de reportes</h1>
      <qx-mapa-territorial />
    </section>
  `,
  styles: `
    h1 { margin: 0 0 var(--qx-space-4); }
  `,
})
export class MapaVistasComponent {
  private readonly dialog = inject(Dialog);

  protected abrirAyuda(): void {
    abrirAyudaAtajos(this.dialog, [ATAJOS_GENERALES]);
  }
}
