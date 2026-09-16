import { Dialog } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

import { ATAJOS_GENERALES, abrirAyudaAtajos } from '../ayuda-atajos.component';
import { NavegacionBackofficeComponent } from '../navegacion-backoffice.component';
import { SECCIONES_ADMIN } from './admin.routes';

/**
 * Cascarón de administración (solo administrador): navegación del backoffice, título, las ocho secciones
 * como enlaces con `aria-current` y un `<router-outlet>` anidado para la sección activa. La RLS es la
 * barrera real; aquí solo se oculta.
 */
@Component({
  selector: 'qx-admin-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RouterLinkActive, RouterOutlet, NavegacionBackofficeComponent],
  template: `
    <section class="qx-container backoffice" data-testid="pantalla-admin">
      <qx-navegacion-backoffice (ayuda)="abrirAyuda()" />
      <h1>Administración</h1>
      <nav class="secciones" aria-label="Secciones de administración">
        <ul>
          @for (s of secciones; track s.ruta) {
            <li>
              <a
                [routerLink]="['/backoffice/admin', s.ruta]"
                routerLinkActive="activa"
                ariaCurrentWhenActive="page"
                [attr.data-testid]="'tab-' + s.ruta"
              >
                {{ s.etiqueta }}
              </a>
            </li>
          }
        </ul>
      </nav>
      <router-outlet />
    </section>
  `,
  styles: `
    h1 { margin: 0 0 var(--qx-space-3); }
    .secciones { margin-bottom: var(--qx-space-4); border-bottom: 1px solid var(--qx-border-soft); }
    ul { display: flex; flex-wrap: wrap; gap: var(--qx-space-1); list-style: none; margin: 0; padding: 0; }
    a {
      display: inline-flex; align-items: center; min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3);
      border-bottom: 3px solid transparent; color: var(--qx-text-body); text-decoration: none;
      font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold);
    }
    a.activa { color: var(--qx-text-link); border-bottom-color: var(--qx-text-link); }
  `,
})
export class AdminShellComponent {
  protected readonly secciones = SECCIONES_ADMIN;

  private readonly dialog = inject(Dialog);

  protected abrirAyuda(): void {
    abrirAyudaAtajos(this.dialog, [ATAJOS_GENERALES]);
  }
}
