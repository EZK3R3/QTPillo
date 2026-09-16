import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { RUTA_ENTRAR } from '../../compartido/guards/rol.guard';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { EstadoVacioComponent } from '../../compartido/ui/estado-vacio.component';
import { MENSAJE_SALIDA_OCUPADA, SalidaSesionService } from '../captura/servicios/salida-sesion.service';

/**
 * «Sin acceso» (E2b): se pinta en la misma URL cuando la cuenta no tiene el rol que la ruta exige
 * (el `rolGuard` no coincide y el router cae en esta ruta hermana). Salida a `/` y a otra cuenta.
 */
@Component({
  selector: 'qx-sin-acceso',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, BotonComponent, EstadoVacioComponent],
  template: `
    <section class="qx-container-narrow" data-testid="pantalla-sin-acceso">
      <h1>Sin acceso</h1>
      <qx-estado-vacio
        titulo="Esta sección es solo para el personal autorizado"
        frase="Tu cuenta no tiene el rol que esta sección exige. Si crees que es un error, pide a una persona administradora que revise tu rol."
      >
        <div accion class="acciones">
          <a routerLink="/" class="salir" data-testid="btn-salir-inicio">Volver al inicio</a>
          <qx-boton variante="secundaria" testid="btn-otra-cuenta" (pulsado)="otraCuenta()">Entrar con otra cuenta</qx-boton>
        </div>
      </qx-estado-vacio>
      @if (aviso()) {
        <p class="aviso" role="status" data-testid="aviso-salida">{{ aviso() }}</p>
      }
    </section>
  `,
  styles: `
    h1 { margin: 0; }
    .acciones { display: flex; gap: var(--qx-space-3); align-items: center; flex-wrap: wrap; justify-content: center; }
    .aviso { text-align: center; color: var(--qx-warning); }
    .salir { min-height: var(--qx-tap-min); display: inline-flex; align-items: center; font-weight: var(--qx-weight-bold); }
  `,
})
export class SinAccesoComponent {
  private readonly salida = inject(SalidaSesionService);
  private readonly router = inject(Router);

  protected readonly aviso = signal('');

  protected async otraCuenta(): Promise<void> {
    const volver = this.router.url;
    this.aviso.set('');
    const estado = { navegar: true };
    try {
      const resultado = await this.salida.cerrarSesion();
      estado.navegar = resultado === 'salio';
      if (resultado === 'ocupada') this.aviso.set(MENSAJE_SALIDA_OCUPADA);
    } finally {
      if (estado.navegar) await this.router.navigate([RUTA_ENTRAR], { queryParams: { volver } });
    }
  }
}
