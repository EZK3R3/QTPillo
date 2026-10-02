import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { createGlobalPositionStrategy } from '@angular/cdk/overlay';
import { ChangeDetectionStrategy, Component, Injector, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { BotonComponent } from '../../../compartido/ui/boton.component';
import type { AccionDecision } from '../decision.logica';

export interface AccionHoja {
  readonly accion: AccionDecision;
  readonly etiqueta: string;
  readonly bloqueada: boolean;
  /** Por qué está bloqueada (estado o autoría), o `null`. */
  readonly motivo: string | null;
}

export interface DatosHojaDecision {
  readonly acciones: readonly AccionHoja[];
}

const TESTID_HOJA: Readonly<Record<AccionDecision, string>> = {
  aprobar: 'btn-hoja-aprobar',
  rechazar: 'btn-hoja-rechazar',
  devolver: 'btn-hoja-devolver',
  marcar_duplicado: 'btn-hoja-duplicado',
};

/**
 * Hoja inferior de la decisión en móvil (DA-87): el botón «Decidir» de la barra la abre con las cuatro acciones del
 * mismo tamaño, una por fila, y el foco atrapado (diálogo de la CDK anclado abajo). Elegir una acción cierra la hoja
 * y prepara el formulario en la barra, con la misma lógica y el mismo contrato de siempre; Escape, el fondo o «Cerrar»
 * la cierran sin elegir. Una acción bloqueada sigue visible y dice por qué.
 */
@Component({
  selector: 'qx-hoja-decision',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BotonComponent],
  host: { 'data-testid': 'hoja-decision' },
  template: `
    <h2 id="qx-hoja-decision-titulo" class="titulo">Decidir</h2>
    <p class="ayuda">Elige la acción; después completas el motivo y la confirmas.</p>
    <div class="acciones" role="group" aria-labelledby="qx-hoja-decision-titulo">
      @for (a of datos.acciones; track a.accion) {
        <qx-boton bloque variante="secundaria" [deshabilitado]="a.bloqueada" [motivo]="a.motivo" [testid]="testid[a.accion]" (pulsado)="ref.close(a.accion)">
          {{ a.etiqueta }}
        </qx-boton>
      }
    </div>
    <qx-boton variante="fantasma" bloque testid="btn-cerrar-hoja-decision" (pulsado)="ref.close()">Cerrar</qx-boton>
  `,
  styles: `
    :host {
      display: flex; flex-direction: column; gap: var(--qx-space-2); width: 100vw; max-height: 80dvh; overflow: auto;
      padding: var(--qx-space-4) var(--qx-space-4) calc(var(--qx-space-4) + env(safe-area-inset-bottom));
      border-radius: var(--qx-radius-lg) var(--qx-radius-lg) 0 0; background: var(--qx-bg); color: var(--qx-text-body);
      box-shadow: var(--qx-shadow-3); border: 1px solid var(--qx-border-soft);
    }
    .titulo { margin: 0; font-size: var(--qx-size-h3); }
    .ayuda { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .acciones { display: grid; grid-template-columns: 1fr; grid-auto-rows: 1fr; gap: var(--qx-space-2); }
  `,
})
export class HojaDecisionComponent {
  protected readonly datos = inject<DatosHojaDecision>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<AccionDecision | undefined>>(DialogRef);
  protected readonly testid = TESTID_HOJA;
}

/** Abre la hoja anclada abajo y resuelve la acción elegida, o `null` si se cierra sin elegir. */
export async function abrirHojaDecision(dialog: Dialog, injector: Injector, datos: DatosHojaDecision): Promise<AccionDecision | null> {
  if (dialog.openDialogs.some((d) => d.componentInstance instanceof HojaDecisionComponent)) return null;
  const ref = dialog.open<AccionDecision | undefined, DatosHojaDecision, HojaDecisionComponent>(HojaDecisionComponent, {
    data: datos,
    ariaLabelledBy: 'qx-hoja-decision-titulo',
    autoFocus: 'first-tabbable',
    restoreFocus: true,
    backdropClass: 'cdk-overlay-dark-backdrop',
    width: '100vw',
    maxWidth: '100vw',
    positionStrategy: createGlobalPositionStrategy(injector).bottom('0').centerHorizontally(),
  });
  return (await firstValueFrom(ref.closed, { defaultValue: undefined })) ?? null;
}
