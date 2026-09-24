import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import {
  ETIQUETA_MOTIVO_ORIGINAL,
  MOTIVOS_ORIGINAL,
  esMotivoOriginal,
  type MotivoOriginal,
} from '../../compartido/clientes/api-custodia.logica';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { BotonComponent, MENSAJE_FALTAN_OBLIGATORIOS } from '../../compartido/ui/boton.component';

export interface DatosMotivoOriginal {
  /** Número de la evidencia dentro del reporte (para nombrarla sin ids). */
  readonly orden: number;
}

/**
 * Diálogo del motivo para abrir un original (DA-06): solo administración, uno de los tres motivos del
 * contrato y una confirmación explícita de que el acceso queda en la cadena con la identidad de la persona.
 * Resuelve el motivo elegido o `null` al cancelar (botón, Escape o fondo).
 */
@Component({
  selector: 'qx-motivo-original',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, BotonComponent],
  host: { 'data-testid': 'dialogo-motivo-original' },
  template: `
    <h2 id="qx-motivo-original-titulo" class="titulo">Abrir el original de la evidencia {{ datos.orden }}</h2>
    <p id="qx-motivo-original-descripcion" class="descripcion">
      El original contiene datos personales (rostros, placas, entorno). La API de custodia registra tu identidad y el motivo en la
      cadena antes de entregarlo, y la imagen se cierra sola al vencer la URL temporal.
    </p>
    <div class="campo">
      <label for="motivo-original">Motivo</label>
      <select id="motivo-original" (change)="elegir(valor($event))" data-testid="select-motivo-original">
        <option value="" [selected]="!motivo()">Elige un motivo</option>
        @for (m of motivos; track m) {
          <option [value]="m" [selected]="motivo() === m">{{ etiquetas[m] }}</option>
        }
      </select>
    </div>
    <label class="casilla" for="confirmo-original">
      <input id="confirmo-original" type="checkbox" [checked]="confirma()" (change)="confirma.set(marcado($event))" data-testid="chk-confirmo-original" />
      Confirmo que necesito el original para este motivo y acepto que el acceso quede registrado a mi nombre.
    </label>
    <qx-aviso tono="warning" testid="aviso-motivo-original">El acceso queda en la cadena de custodia y en la auditoría; no se puede borrar.</qx-aviso>
    <div class="acciones">
      <qx-boton variante="fantasma" testid="btn-cancelar-motivo-original" (pulsado)="ref.close(null)">Cancelar</qx-boton>
      <qx-boton testid="btn-confirmar-motivo-original" [deshabilitado]="!listo()" [motivo]="motivoBloqueo()" (pulsado)="confirmar()">Abrir el original</qx-boton>
    </div>
  `,
  styles: `
    :host {
      display: flex; flex-direction: column; gap: var(--qx-space-3);
      width: min(560px, calc(100vw - 2 * var(--qx-space-4))); max-height: calc(100dvh - 2 * var(--qx-space-5));
      overflow: auto; padding: var(--qx-space-5); border-radius: var(--qx-radius-lg);
      background: var(--qx-bg); color: var(--qx-text-body); box-shadow: var(--qx-shadow-3);
      border: 1px solid var(--qx-border-soft);
    }
    .titulo { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    .descripcion { margin: 0; font-size: var(--qx-size-sm); }
    .campo { display: flex; flex-direction: column; gap: 4px; font-size: var(--qx-size-sm); }
    label { font-weight: var(--qx-weight-bold); color: var(--qx-text); font-size: var(--qx-size-sm); }
    select { min-height: 36px; padding: 4px var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); font-size: var(--qx-size-sm); }
    .casilla { display: flex; align-items: flex-start; gap: var(--qx-space-2); min-height: 36px; font-weight: var(--qx-weight-regular); }
    .casilla input { width: 18px; height: 18px; flex: none; margin-top: 2px; }
    .acciones { display: flex; justify-content: flex-end; gap: var(--qx-space-2); flex-wrap: wrap; }
  `,
})
export class MotivoOriginalComponent {
  protected readonly datos = inject<DatosMotivoOriginal>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<MotivoOriginal | null, MotivoOriginalComponent>>(DialogRef);

  protected readonly motivos = MOTIVOS_ORIGINAL;
  protected readonly etiquetas = ETIQUETA_MOTIVO_ORIGINAL;
  protected readonly motivo = signal<MotivoOriginal | null>(null);
  protected readonly confirma = signal(false);
  protected readonly listo = computed(() => this.motivo() !== null && this.confirma());
  /** «Faltan campos obligatorios» solo mientras no se haya elegido el motivo (la casilla no es un «campo»). */
  protected readonly motivoBloqueo = computed(() => (this.motivo() === null ? MENSAJE_FALTAN_OBLIGATORIOS : null));

  protected elegir(valor: string): void {
    this.motivo.set(esMotivoOriginal(valor) ? valor : null);
    this.confirma.set(false);
  }

  protected confirmar(): void {
    const motivo = this.motivo();
    if (motivo && this.confirma()) this.ref.close(motivo);
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLSelectElement).value;
  }

  protected marcado(evento: Event): boolean {
    return (evento.target as HTMLInputElement).checked;
  }
}

/** Abre el diálogo y resuelve el motivo elegido, o `null` si la persona cancela. */
export async function abrirMotivoOriginal(dialog: Dialog, datos: DatosMotivoOriginal): Promise<MotivoOriginal | null> {
  const ref = dialog.open<MotivoOriginal | null, DatosMotivoOriginal, MotivoOriginalComponent>(MotivoOriginalComponent, {
    data: datos,
    role: 'dialog',
    ariaLabelledBy: 'qx-motivo-original-titulo',
    ariaDescribedBy: 'qx-motivo-original-descripcion',
    autoFocus: '[data-testid="select-motivo-original"]',
    restoreFocus: true,
    backdropClass: 'cdk-overlay-dark-backdrop',
  });
  const resultado = await firstValueFrom(ref.closed, { defaultValue: null });
  return esMotivoOriginal(resultado) ? resultado : null;
}
