import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideHouse } from '@ng-icons/lucide';

import { SUPERFICIE, URL_PORTAL } from '../superficie/superficie-activa';

/** Destino en `todo` y `portal`: la portada, con el router. */
export const RUTA_PORTAL_LOCAL = '/';
/** `data-testid` por defecto (cabecera); el pie pasa `TESTID_PORTAL_PIE`. */
export const TESTID_PORTAL = 'lnk-ir-portal';
export const TESTID_PORTAL_PIE = 'pie-ir-portal';
export const TEXTO_PORTAL = 'Ir al portal ciudadano';

/**
 * «Ir al portal ciudadano» (DA-54): la vuelta desde la interfaz del backoffice. En la superficie `backoffice` abre
 * `PUBLIC_PORTAL_URL` (sin ella no hay enlace); en `todo` navega a `/` con el router (un clic con modificador abre la
 * pestaña nueva de siempre). `compacto` = botón de cabecera con borde (en móvil solo el ícono con texto accesible);
 * sin él, enlace del pie. Se carga con `@defer` desde `AppComponent`: no entra en el bundle inicial.
 */
@Component({
  selector: 'qx-boton-portal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ lucideHouse })],
  template: `
    @if (url) {
      <a [href]="url" [class.boton]="compacto()" [attr.data-testid]="testid()" (click)="ir($event)">
        @if (compacto()) {
          <ng-icon name="lucideHouse" size="20" strokeWidth="1.5" aria-hidden="true" />
        }
        <span class="texto">{{ texto }}</span>
      </a>
    }
  `,
  styles: `
    :host { display: contents; }
    a { display: inline-flex; align-items: center; gap: var(--qx-space-1); min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); white-space: nowrap; }
    .boton {
      justify-content: center; min-width: var(--qx-tap-min); padding: 0 var(--qx-space-3);
      border: 1px solid var(--qx-border); border-radius: var(--qx-radius); text-decoration: none;
    }
    .boton:hover { background: var(--qx-bg-subtle); }
    @media (max-width: 767px) {
      .boton { padding: 0; }
      .boton .texto { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    }
  `,
})
export class BotonPortalComponent {
  /** Variante de cabecera. */
  readonly compacto = input(false);
  readonly testid = input(TESTID_PORTAL);

  private readonly router = inject(Router);
  private readonly externo = inject(SUPERFICIE) === 'backoffice';
  protected readonly url = this.externo ? inject(URL_PORTAL) : RUTA_PORTAL_LOCAL;
  protected readonly texto = TEXTO_PORTAL;

  protected ir(e: MouseEvent): void {
    if (this.externo || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    void this.router.navigateByUrl(RUTA_PORTAL_LOCAL);
  }
}
