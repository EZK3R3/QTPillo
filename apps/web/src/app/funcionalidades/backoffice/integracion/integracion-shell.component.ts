import { Dialog } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, type OnDestroy, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

import { SesionService } from '../../../compartido/clientes/sesion.service';
import { ATAJOS_GENERALES, abrirAyudaAtajos } from '../ayuda-atajos.component';
import { NavegacionBackofficeComponent } from '../navegacion-backoffice.component';
import { ClaveApiService } from './clave-api.service';

export interface SeccionIntegracion {
  readonly ruta: string;
  readonly etiqueta: string;
  /** `true` = solo administrador (el `rolGuard` de la ruta es quien decide; aquí solo se oculta). */
  readonly soloAdmin: boolean;
}

/** Secciones de la consola, en el orden de la navegación. */
export const SECCIONES_INTEGRACION: readonly SeccionIntegracion[] = [
  { ruta: '.', etiqueta: 'Salud', soloAdmin: false },
  { ruta: 'auditoria', etiqueta: 'Auditoría', soloAdmin: false },
  { ruta: 'envios', etiqueta: 'Envíos', soloAdmin: false },
  { ruta: 'clientes', etiqueta: 'Clientes', soloAdmin: true },
  { ruta: 'playground', etiqueta: 'Playground', soloAdmin: true },
  { ruta: 'escenarios', etiqueta: 'Escenarios', soloAdmin: true },
];

/**
 * Cascarón de `/backoffice/integracion` (validador y administrador): navegación del backoffice, las secciones
 * de la consola y un `<router-outlet>`. Provee `ClaveApiService`, así que la api key que se escriba en el
 * playground muere con esta ruta; al destruirse el cascarón se limpia además de forma explícita.
 */
@Component({
  selector: 'qx-integracion-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RouterLinkActive, RouterOutlet, NavegacionBackofficeComponent],
  template: `
    <section class="qx-container backoffice" data-testid="pantalla-integracion">
      <qx-navegacion-backoffice (ayuda)="abrirAyuda()" />
      <h1>Consola de integración</h1>
      <p class="intro">
        Aquí se ve, con datos reales, cómo un sistema externo consulta un expediente, verifica su integridad y decide con un validador humano
        de QTPillo: por MCP (Innti) o por el espejo REST (SSDD/Dei). Toda llamada deja su fila en la auditoría.
      </p>
      <nav class="secciones" aria-label="Secciones de la consola de integración">
        <ul>
          @for (s of visibles(); track s.ruta) {
            <li>
              <a
                [routerLink]="[s.ruta]"
                routerLinkActive="activa"
                [routerLinkActiveOptions]="{ exact: s.ruta === '.' }"
                ariaCurrentWhenActive="page"
                [attr.data-testid]="'tab-integracion-' + (s.ruta === '.' ? 'salud' : s.ruta)"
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
    h1 { margin: 0 0 var(--qx-space-2); }
    .intro { margin: 0 0 var(--qx-space-3); max-width: 90ch; color: var(--qx-text-muted); font-size: var(--qx-size-sm); }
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
export class IntegracionShellComponent implements OnDestroy {
  private readonly dialog = inject(Dialog);
  private readonly sesion = inject(SesionService);
  private readonly claves = inject(ClaveApiService);

  protected readonly visibles = computed(() => {
    const admin = this.sesion.rol() === 'administrador';
    return SECCIONES_INTEGRACION.filter((s) => admin || !s.soloAdmin);
  });

  protected abrirAyuda(): void {
    abrirAyudaAtajos(this.dialog, [ATAJOS_GENERALES]);
  }

  /** Salir de la consola borra la api key de la memoria de la pestaña. */
  ngOnDestroy(): void {
    this.claves.limpiar();
  }
}
