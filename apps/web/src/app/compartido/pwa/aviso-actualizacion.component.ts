import { ChangeDetectionStrategy, Component, DOCUMENT, inject } from '@angular/core';
import { lucideRefreshCw } from '@ng-icons/lucide';

import { AvisoComponent } from '../ui/aviso.component';
import { BotonComponent } from '../ui/boton.component';
import { ActualizacionPwaService } from './actualizacion-pwa.service';

/**
 * Aviso de versión nueva (DA-46): nunca recarga sin confirmación. «Actualizar ahora» activa la
 * versión y recarga; «Después» lo oculta hasta la siguiente versión. El layout no lo pinta en el
 * flujo de captura (`/reportar`): aparece al salir de él.
 */
@Component({
  selector: 'qx-aviso-actualizacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, BotonComponent],
  template: `
    @if (actualizacion.nuevaVersion()) {
      <div class="tarjeta">
        <qx-aviso tono="info" testid="aviso-actualizacion" titulo="Hay una versión nueva de QTPillo" [iconoSvg]="icono">
          <p class="frase">Actualiza para tener las últimas mejoras. Tus reportes pendientes siguen guardados en este dispositivo.</p>
          <div class="acciones">
            <qx-boton testid="btn-actualizar" [ocupado]="actualizacion.aplicando()" (pulsado)="aplicar()">Actualizar ahora</qx-boton>
            <qx-boton testid="btn-posponer-actualizacion" variante="fantasma" (pulsado)="posponer()">Después</qx-boton>
          </div>
        </qx-aviso>
      </div>
    }
  `,
  styles: `
    :host { display: block; }
    .tarjeta {
      border-radius: var(--qx-radius-lg); background: var(--qx-bg); box-shadow: var(--qx-shadow-3);
      animation: entrada 240ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
    }
    .tarjeta qx-aviso { border-radius: var(--qx-radius-lg); padding: var(--qx-space-3) var(--qx-space-4); }
    .frase { margin: var(--qx-space-1) 0 0; }
    .acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); margin-top: var(--qx-space-3); }
    @keyframes entrada { from { opacity: 0; transform: translateY(12px); } }
    @media (prefers-reduced-motion: reduce) { .tarjeta { animation: none; } }
  `,
})
export class AvisoActualizacionComponent {
  protected readonly actualizacion = inject(ActualizacionPwaService);
  private readonly documento = inject(DOCUMENT);
  protected readonly icono = lucideRefreshCw;

  protected aplicar(): void {
    void this.actualizacion.aplicar();
  }

  protected posponer(): void {
    this.actualizacion.posponer();
    this.documento.getElementById('contenido')?.focus({ preventScroll: true });
  }
}
