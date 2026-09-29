import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideKeyboard, lucideLogOut } from '@ng-icons/lucide';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { SalidaSesionService } from '../captura/servicios/salida-sesion.service';
import { MENSAJE_SALIDA_OCUPADA } from '../captura/servicios/salida-sesion.service';
import { ETIQUETA_ROL } from './admin.logica';

/**
 * Subnavegación del backoffice: bandeja, métricas, mapa, integración, verificar, administración (solo administrador), rol,
 * atajos y salida. En móvil (< 768 px) cada enlace y botón mide 44 px de alto y los enlaces forman una sola fila que se
 * desplaza por sí misma, nunca la página.
 */
@Component({
  selector: 'qx-navegacion-backoffice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RouterLinkActive, NgIcon],
  viewProviders: [provideIcons({ lucideKeyboard, lucideLogOut })],
  host: { 'data-testid': 'navegacion-backoffice' },
  template: `
    <nav class="subnav" aria-label="Backoffice">
      <ul>
        <li>
          <a routerLink="/backoffice" routerLinkActive="activo" [routerLinkActiveOptions]="{ exact: true }" ariaCurrentWhenActive="page" data-testid="nav-bandeja">Bandeja</a>
        </li>
        <li>
          <a routerLink="/backoffice/metricas" routerLinkActive="activo" ariaCurrentWhenActive="page" data-testid="nav-metricas">Métricas</a>
        </li>
        <li>
          <a routerLink="/backoffice/mapa" routerLinkActive="activo" ariaCurrentWhenActive="page" data-testid="nav-mapa">Mapa</a>
        </li>
        <li>
          <a routerLink="/backoffice/integracion" routerLinkActive="activo" ariaCurrentWhenActive="page" data-testid="nav-integracion">Integración</a>
        </li>
        <li>
          <a routerLink="/backoffice/verificar" routerLinkActive="activo" ariaCurrentWhenActive="page" data-testid="nav-verificar">Verificar</a>
        </li>
        @if (esAdmin()) {
          <li>
            <a routerLink="/backoffice/admin" routerLinkActive="activo" ariaCurrentWhenActive="page" data-testid="nav-admin">Administración</a>
          </li>
        }
      </ul>
      <span class="rol" data-testid="rol-actual">{{ etiquetaRol() }}</span>
      <button type="button" (click)="ayuda.emit()" aria-keyshortcuts="?" data-testid="btn-atajos">
        <ng-icon name="lucideKeyboard" size="20" strokeWidth="1.5" aria-hidden="true" /> Atajos <kbd>?</kbd>
      </button>
      <button type="button" (click)="salir()" data-testid="btn-salir">
        <ng-icon name="lucideLogOut" size="20" strokeWidth="1.5" aria-hidden="true" /> Salir
      </button>
      @if (aviso()) {
        <p class="aviso" role="status" data-testid="aviso-salida">{{ aviso() }}</p>
      }
    </nav>
  `,
  styles: `
    .subnav { display: flex; align-items: center; flex-wrap: wrap; gap: var(--qx-space-2); padding-bottom: var(--qx-space-2); margin-bottom: var(--qx-space-3); border-bottom: 1px solid var(--qx-border-soft); font-size: var(--qx-size-sm); }
    ul { display: flex; flex-wrap: wrap; gap: var(--qx-space-1); list-style: none; margin: 0; padding: 0; }
    a { display: inline-flex; align-items: center; min-height: 32px; padding: 0 var(--qx-space-3); border-radius: var(--qx-radius); color: var(--qx-text-body); text-decoration: none; font-weight: var(--qx-weight-bold); }
    a.activo { color: var(--qx-text-link); background: var(--qx-bg-subtle); }
    .rol { margin-left: auto; color: var(--qx-text-muted); }
    button { display: inline-flex; align-items: center; gap: 4px; min-height: 32px; padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text-body); cursor: pointer; font-size: var(--qx-size-sm); }
    .aviso { flex-basis: 100%; margin: 0; color: var(--qx-warning); }
    kbd { padding: 0 4px; border: 1px solid var(--qx-border); border-radius: var(--qx-radius-sm); font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); }
    @media (max-width: 767.98px) {
      .subnav { gap: var(--qx-space-1) var(--qx-space-2); }
      ul { flex: 1 1 100%; flex-wrap: nowrap; gap: 0; overflow-x: auto; padding: 2px; }
      li { flex: none; }
      a, button { min-height: var(--qx-tap-min); }
      a { padding: 0 var(--qx-space-2); }
    }
  `,
})
export class NavegacionBackofficeComponent {
  readonly ayuda = output<void>();

  private readonly sesion = inject(SesionService);
  private readonly salida = inject(SalidaSesionService);
  private readonly router = inject(Router);

  protected readonly aviso = signal('');
  protected readonly esAdmin = computed(() => this.sesion.rol() === 'administrador');
  protected readonly etiquetaRol = computed(() => {
    const rol = this.sesion.rol();
    return rol ? ETIQUETA_ROL[rol] : '';
  });

  /** Si hay capturas de esta cuenta sin enviar en el dispositivo, pregunta antes (enviar después o descartar). */
  protected async salir(): Promise<void> {
    this.aviso.set('');
    const estado = { navegar: true };
    try {
      const resultado = await this.salida.cerrarSesion();
      estado.navegar = resultado === 'salio';
      if (resultado === 'ocupada') this.aviso.set(MENSAJE_SALIDA_OCUPADA);
    } finally {
      if (estado.navegar) await this.router.navigateByUrl('/');
    }
  }
}
