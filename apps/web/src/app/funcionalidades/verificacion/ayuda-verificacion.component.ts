import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { BotonComponent } from '../../compartido/ui/boton.component';
import { AYUDA_VERIFICACION } from './verificacion.logica';

/**
 * Modal «¿Cómo leer esta verificación?» (`@angular/cdk/dialog`): explicaciones ciudadanas bajo demanda
 * sobre cadena, evidencias, huellas, firma, sellos y referencia. El overlay vive fuera del documento
 * imprimible: cerrado no forma parte del PDF ni de la impresión ordinaria.
 */
@Component({
  selector: 'qx-ayuda-verificacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BotonComponent],
  host: { 'data-testid': 'dialogo-como-leer' },
  template: `
    <h2 id="qx-como-leer-titulo">¿Cómo leer esta verificación?</h2>
    @for (seccion of secciones; track seccion.titulo) {
      <section>
        <h3>{{ seccion.titulo }}</h3>
        @for (parrafo of seccion.parrafos; track parrafo) {
          <p>{{ parrafo }}</p>
        }
      </section>
    }
    <div class="acciones">
      <qx-boton variante="secundaria" testid="btn-cerrar-como-leer" (pulsado)="ref.close()">Entendido</qx-boton>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-3); width: min(520px, calc(100vw - 2 * var(--qx-space-4))); max-height: calc(100dvh - 2 * var(--qx-space-5)); overflow: auto; padding: var(--qx-space-5); border-radius: var(--qx-radius-lg); background: var(--qx-bg); color: var(--qx-text-body); box-shadow: var(--qx-shadow-3); border: 1px solid var(--qx-border-soft); }
    h2 { margin: 0; font-size: var(--qx-size-h3); }
    h3 { margin: 0 0 var(--qx-space-1); font-size: var(--qx-size-sm); }
    p { margin: 0; font-size: var(--qx-size-sm); }
    p + p { margin-top: var(--qx-space-1); }
    .acciones { display: flex; justify-content: flex-end; }
  `,
})
export class AyudaVerificacionComponent {
  protected readonly secciones = AYUDA_VERIFICACION;
  protected readonly ref = inject(DialogRef);
}

/**
 * Abre la ayuda si no está ya abierta (dedupe por `openDialogs`), con foco restaurado al cerrar.
 * Sin `data`: los textos salen de `AYUDA_VERIFICACION`.
 */
export function abrirAyudaVerificacion(dialog: Dialog): void {
  if (dialog.openDialogs.some((d) => d.componentInstance instanceof AyudaVerificacionComponent)) return;
  dialog.open(AyudaVerificacionComponent, {
    ariaLabelledBy: 'qx-como-leer-titulo',
    restoreFocus: true,
    backdropClass: 'cdk-overlay-dark-backdrop',
  });
}
