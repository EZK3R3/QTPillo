import { DIALOG_DATA } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject, type Signal } from '@angular/core';

import { BotonComponent } from '../ui/boton.component';

/** Lo que el aviso necesita del servicio: los segundos que faltan y las dos salidas. */
export interface DatosAvisoInactividad {
  readonly segundos: Signal<number>;
  seguir(): void;
  salir(): void;
}

/**
 * Aviso previo al cierre por inactividad del personal: modal de la CDK con `role="alertdialog"`, título y texto
 * enlazados (`CierreInactividadService` los fija al abrirlo) y el foco en «Seguir conectado». Escape o un clic fuera no
 * lo cierran: solo los dos botones deciden.
 */
@Component({
  selector: 'qx-aviso-inactividad',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BotonComponent],
  host: { 'data-testid': 'aviso-inactividad' },
  template: `
    <h2 id="qx-inactividad-titulo" class="titulo">¿Sigues ahí?</h2>
    <p id="qx-inactividad-texto" class="texto">
      Llevas un rato sin usar el backoffice. Para proteger los datos de los expedientes, cerraremos tu sesión en
      <strong data-testid="segundos-inactividad">{{ datos.segundos() }}</strong> {{ datos.segundos() === 1 ? 'segundo' : 'segundos' }}.
    </p>
    <div class="acciones">
      <qx-boton testid="btn-seguir-conectado" (pulsado)="datos.seguir()">Seguir conectado</qx-boton>
      <qx-boton variante="secundaria" testid="btn-salir-ahora" (pulsado)="datos.salir()">Cerrar sesión</qx-boton>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-3); width: min(440px, calc(100vw - 2 * var(--qx-space-4))); padding: var(--qx-space-5); border-radius: var(--qx-radius-lg); background: var(--qx-bg); color: var(--qx-text-body); box-shadow: var(--qx-shadow-3); border: 1px solid var(--qx-border-soft); }
    .titulo { margin: 0; font-size: var(--qx-size-h3); }
    .texto { margin: 0; }
    .acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); justify-content: flex-end; }
  `,
})
export class AvisoInactividadComponent {
  protected readonly datos = inject<DatosAvisoInactividad>(DIALOG_DATA);
}
