import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { BotonComponent } from '../../../compartido/ui/boton.component';
import type { AyudaConfiguracion } from './configuraciones.logica';

/** Id estable del título: la guardia del helper impide que haya más de una instancia abierta a la vez. */
const TITULO_ID = 'qx-ayuda-configuracion-titulo';

/**
 * Ayuda contextual de una configuración: el título nombra la clave, la descripción raíz de su contrato
 * introduce el contexto y una tabla lista las restricciones de esa única clave. Reutiliza el patrón del
 * diálogo de atajos (`DIALOG_DATA`, `DialogRef`, backdrop oscuro y restauración de foco). El contenido
 * es una instantánea: no hay selector ni cambio de clave dentro del diálogo.
 */
@Component({
  selector: 'qx-ayuda-configuracion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BotonComponent],
  host: { 'data-testid': 'dialogo-ayuda-configuracion' },
  template: `
    <h2 [id]="tituloId" class="titulo">¿Cómo funciona {{ ayuda.etiqueta }}?</h2>
    @if (ayuda.descripcion) {
      <p class="descripcion" data-testid="descripcion-ayuda-configuracion">{{ ayuda.descripcion }}</p>
    }
    <p class="nota">
      Las reglas provienen del contrato vigente de esta clave, el mismo con el que se valida el valor.
    </p>
    <div class="envoltura">
      <table class="tabla" data-testid="tabla-ayuda-configuracion">
        <caption class="qx-visually-hidden">Restricciones de {{ ayuda.etiqueta }}</caption>
        <thead>
          <tr><th scope="col">Campo</th><th scope="col">Regla</th><th scope="col">Condición</th><th scope="col">Qué significa</th></tr>
        </thead>
        <tbody>
          @for (f of ayuda.filas; track f.campo + '|' + f.regla + '|' + (f.condicion ?? '')) {
            <tr>
              <td class="mono">{{ f.campo }}</td>
              <td>{{ f.regla }}</td>
              <td>{{ f.condicion ?? '—' }}</td>
              <td>{{ f.significado }}</td>
            </tr>
          } @empty {
            <tr><td colspan="4" class="nota">No hay restricciones para mostrar.</td></tr>
          }
        </tbody>
      </table>
    </div>
    <div class="acciones">
      <qx-boton variante="secundaria" testid="btn-cerrar-ayuda-configuracion" (pulsado)="ref.close()">Cerrar</qx-boton>
    </div>
  `,
  styles: `
    :host {
      display: flex; flex-direction: column; gap: var(--qx-space-3);
      width: min(1120px, calc(100vw - 2 * var(--qx-space-5))); max-height: calc(100dvh - 2 * var(--qx-space-5));
      overflow: auto; padding: var(--qx-space-5); border-radius: var(--qx-radius-lg);
      background: var(--qx-bg); color: var(--qx-text-body); box-shadow: var(--qx-shadow-3);
      border: 1px solid var(--qx-border-soft);
    }
    .titulo { margin: 0; font-size: var(--qx-size-h3); }
    .descripcion, .nota { margin: 0; font-size: var(--qx-size-sm); }
    .nota { color: var(--qx-text-muted); }
    .envoltura { overflow-x: auto; }
    .tabla { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: var(--qx-size-sm); }
    .tabla th, .tabla td { padding: var(--qx-space-1) var(--qx-space-2); border-bottom: 1px solid var(--qx-border-soft); text-align: left; vertical-align: top; }
    .tabla th { font-size: var(--qx-size-xs); color: var(--qx-text-muted); background: var(--qx-bg-subtle); }
    .tabla th:nth-child(1) { width: 30%; }
    .tabla th:nth-child(2) { width: 20%; }
    .tabla th:nth-child(3) { width: 16%; }
    .tabla th:nth-child(4) { width: 34%; }
    .mono { font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); overflow-wrap: break-word; }
    .acciones { display: flex; justify-content: flex-end; }
  `,
})
export class AyudaConfiguracionComponent {
  protected readonly ayuda = inject<AyudaConfiguracion>(DIALOG_DATA);
  protected readonly ref = inject(DialogRef);
  protected readonly tituloId = TITULO_ID;
}

/** Abre la ayuda contextual de una clave; una segunda instancia abierta se ignora, como en Ayuda de atajos. */
export function abrirAyudaConfiguracion(dialog: Dialog, ayuda: AyudaConfiguracion): void {
  if (dialog.openDialogs.some((d) => d.componentInstance instanceof AyudaConfiguracionComponent)) return;
  dialog.open(AyudaConfiguracionComponent, {
    data: ayuda,
    ariaLabelledBy: TITULO_ID,
    restoreFocus: true,
    backdropClass: 'cdk-overlay-dark-backdrop',
  });
}
