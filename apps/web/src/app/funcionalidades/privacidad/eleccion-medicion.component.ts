import { LiveAnnouncer } from '@angular/cdk/a11y';
import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';

import { ANUNCIO_PERMITIDA, ANUNCIO_SOLO_NECESARIO } from '../../compartido/privacidad/franja-privacidad.component';
import { PreferenciasPrivacidadService } from '../../compartido/privacidad/preferencias-privacidad.service';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { MEDIMOS, NOTA_MEDICION, NUNCA_MEDIMOS, estadoEleccion, textoEleccion } from './centro-privacidad.logica';

/**
 * «Tu elección» del Centro de privacidad (R2.3, R2.6): qué se mide y qué nunca, la decisión vigente con su fecha y la
 * versión de la política, y las dos opciones con el mismo peso para cambiarla (revocar es tan fácil como permitir). Con
 * Global Privacy Control no se ofrecen: la medición queda apagada.
 */
@Component({
  selector: 'qx-eleccion-medicion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BotonComponent],
  template: `
    <section class="bloque" aria-labelledby="privacidad-eleccion-titulo" data-testid="privacidad-eleccion" [attr.data-estado]="estado()">
      <h2 id="privacidad-eleccion-titulo">Tu elección sobre la medición anónima</h2>
      <p class="estado" data-testid="eleccion-estado">{{ texto() }}</p>
      @if (!privacidad.gpc) {
        <div class="acciones">
          <qx-boton variante="secundaria" testid="btn-eleccion-permitir" (pulsado)="decidir(true)">Permitir medición anónima</qx-boton>
          <qx-boton variante="secundaria" testid="btn-eleccion-solo-necesario" (pulsado)="decidir(false)">Solo lo necesario</qx-boton>
        </div>
      }
      <div class="listas">
        <div>
          <h3>Qué medimos, solo si lo permites</h3>
          <ul data-testid="eleccion-medimos">
            @for (item of medimos; track item) {
              <li>{{ item }}</li>
            }
          </ul>
        </div>
        <div>
          <h3>Qué nunca medimos</h3>
          <ul data-testid="eleccion-nunca">
            @for (item of nunca; track item) {
              <li>{{ item }}</li>
            }
          </ul>
        </div>
      </div>
      <p class="nota">{{ nota }}</p>
    </section>
  `,
  styles: `
    :host { display: block; }
    .bloque { display: grid; gap: var(--qx-space-3); }
    h2, h3, p { margin: 0; }
    h3 { font-size: var(--qx-size-body); }
    .estado { padding: var(--qx-space-3) var(--qx-space-4); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); color: var(--qx-text); }
    .acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .listas { display: grid; gap: var(--qx-space-4); }
    ul { margin: var(--qx-space-2) 0 0; padding-left: var(--qx-space-5); color: var(--qx-text-body); }
    li + li { margin-top: var(--qx-space-1); }
    .nota { color: var(--qx-text-muted); }
    @media (min-width: 768px) { .listas { grid-template-columns: 1fr 1fr; } }
    @media print { .acciones { display: none; } }
  `,
})
export class EleccionMedicionComponent {
  protected readonly privacidad = inject(PreferenciasPrivacidadService);
  private readonly anunciador = inject(LiveAnnouncer);

  /** La persona decidió (el centro relee el inventario). */
  readonly decidido = output<boolean>();

  protected readonly medimos = MEDIMOS;
  protected readonly nunca = NUNCA_MEDIMOS;
  protected readonly nota = NOTA_MEDICION;
  protected readonly estado = computed(() => estadoEleccion(this.privacidad.decision(), this.privacidad.gpc));
  protected readonly texto = computed(() => textoEleccion(this.privacidad.decision(), this.privacidad.gpc));

  protected decidir(medicion: boolean): void {
    this.privacidad.decidir(medicion);
    void this.anunciador.announce(medicion ? ANUNCIO_PERMITIDA : ANUNCIO_SOLO_NECESARIO, 'polite');
    this.decidido.emit(medicion);
  }
}
