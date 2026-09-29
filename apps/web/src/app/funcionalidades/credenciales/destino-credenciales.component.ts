import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { URL_PORTAL } from '../../compartido/superficie/superficie-activa';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { DESTINO_CUENTA, DESTINO_PERSONAL, type DestinoTrasAcceso } from './credenciales.logica';
import { TarjetaPuenteComponent } from './tarjeta-puente.component';

/** Texto del enlace al destino: nombra el lugar cuando es uno de los destinos por defecto. */
export function textoDestino(ruta: string): string {
  if (ruta === DESTINO_PERSONAL || ruta.startsWith(`${DESTINO_PERSONAL}/`)) return 'Ir al backoffice';
  if (ruta === DESTINO_CUENTA) return 'Ir a Mis reportes';
  return 'Continuar';
}

/**
 * Cierre de una página de credenciales que termina con una sesión de cuenta (DA-76, AC-03), según `destinoTrasAcceso`:
 * - `navegar`: enlace al destino. La página no redirige sola: el paso «listo» conserva su aviso hasta que la persona sigue.
 * - `puente`: `qx-tarjeta-puente` («Ir al backoffice» o «Seguir en el portal», que navega al destino); su título toma
 *   el foco al aparecer.
 * - `sin_acceso` (cuenta ciudadana en la superficie `backoffice`): lo explica y, si el portal vive en otro origen
 *   (`URL_PORTAL`), enlaza su «Iniciar sesión».
 */
@Component({
  selector: 'qx-destino-credenciales',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, RouterLink, TarjetaPuenteComponent],
  template: `
    @switch (destino().tipo) {
      @case ('navegar') {
        <a class="continuar" [routerLink]="ruta()" data-testid="lnk-continuar-credenciales">{{ texto() }}</a>
      }
      @case ('puente') {
        <qx-tarjeta-puente (seguir)="seguirEnElPortal()" />
      }
      @case ('sin_acceso') {
        <qx-aviso tono="info" titulo="Esta cuenta no tiene acceso al backoffice" testid="aviso-sin-acceso-credenciales">
          <p class="texto">
            El backoffice es solo para el equipo de validación. Con esta cuenta sigues tus reportes en el portal ciudadano, con el
            mismo correo y la misma contraseña.
          </p>
          @if (portal) {
            <a class="portal" [href]="portal + '/ingresar'" data-testid="lnk-portal-credenciales">Iniciar sesión en el portal ciudadano</a>
          }
        </qx-aviso>
      }
    }
  `,
  styles: `
    :host { display: block; }
    .continuar {
      display: inline-flex; align-items: center; justify-content: center; min-height: var(--qx-tap-min);
      padding: var(--qx-space-2) var(--qx-space-5); border-radius: var(--qx-radius);
      background: var(--qx-btn-bg); color: var(--qx-btn-fg); font-weight: var(--qx-weight-bold); text-decoration: none;
    }
    .continuar:hover { background: var(--qx-blue); color: var(--qx-white); }
    .texto { margin: 0 0 var(--qx-space-2); }
    .portal { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
  `,
})
export class DestinoCredencialesComponent {
  /** Resultado de `destinoTrasAcceso(sesion.rol(), superficie)`; cambia si el rol llega después (E3.4). */
  readonly destino = input.required<DestinoTrasAcceso>();

  protected readonly portal = inject(URL_PORTAL);
  private readonly router = inject(Router);

  protected readonly ruta = computed(() => {
    const destino = this.destino();
    return destino.tipo === 'sin_acceso' ? DESTINO_CUENTA : destino.destino;
  });
  protected readonly texto = computed(() => textoDestino(this.ruta()));

  /** «Seguir en el portal» de la tarjeta: navega al destino de la cuenta (nunca de forma automática). */
  protected seguirEnElPortal(): void {
    void this.router.navigateByUrl(this.ruta());
  }
}
