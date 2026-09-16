import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { AvisoComponent } from './aviso.component';
import { BotonComponent } from './boton.component';

export interface FilaResumen {
  readonly etiqueta: string;
  readonly valor: string;
}

export interface DatosConfirmacion {
  readonly titulo: string;
  readonly descripcion?: string;
  readonly filas?: readonly FilaResumen[];
  /** Texto ámbar persistente dentro del diálogo (irreversibilidad, no atomicidad…). */
  readonly aviso?: string;
  readonly textoConfirmar: string;
  readonly textoCancelar?: string;
  /** Tercera salida explícita (p. ej. «Salir y enviar después»); solo con `abrirEleccion`. */
  readonly textoAlternativa?: string;
  readonly peligro?: boolean;
}

/**
 * Confirmación modal sobre `@angular/cdk/dialog`: `alertdialog`, foco atrapado, foco inicial en
 * «Cancelar» (la opción segura), Escape o el fondo cancelan y el foco vuelve al disparador. Con
 * `textoAlternativa` muestra una tercera acción que no es ni confirmar ni cancelar.
 */
@Component({
  selector: 'qx-dialogo-confirmacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BotonComponent, AvisoComponent],
  host: { 'data-testid': 'dialogo-confirmacion' },
  template: `
    <h2 id="qx-dialogo-titulo" class="titulo">{{ datos.titulo }}</h2>
    @if (datos.descripcion) {
      <p id="qx-dialogo-descripcion" class="descripcion">{{ datos.descripcion }}</p>
    }
    @if (datos.filas?.length) {
      <dl class="resumen">
        @for (fila of datos.filas; track fila.etiqueta) {
          <div class="fila">
            <dt>{{ fila.etiqueta }}</dt>
            <dd>{{ fila.valor }}</dd>
          </div>
        }
      </dl>
    }
    @if (datos.aviso) {
      <qx-aviso tono="warning" testid="dialogo-aviso">{{ datos.aviso }}</qx-aviso>
    }
    <div class="acciones">
      <qx-boton variante="fantasma" testid="dialogo-cancelar" (pulsado)="ref.close(false)">
        {{ datos.textoCancelar ?? 'Cancelar' }}
      </qx-boton>
      @if (datos.textoAlternativa) {
        <qx-boton variante="secundaria" testid="dialogo-alternativa" (pulsado)="ref.close('alternativa')">
          {{ datos.textoAlternativa }}
        </qx-boton>
      }
      <qx-boton [variante]="datos.peligro ? 'peligro' : 'primaria'" testid="dialogo-confirmar" (pulsado)="ref.close(true)">
        {{ datos.textoConfirmar }}
      </qx-boton>
    </div>
  `,
  styles: `
    :host {
      display: flex; flex-direction: column; gap: var(--qx-space-4);
      width: min(560px, calc(100vw - 2 * var(--qx-space-4))); max-height: calc(100dvh - 2 * var(--qx-space-5));
      overflow: auto; padding: var(--qx-space-5); border-radius: var(--qx-radius-lg);
      background: var(--qx-bg); color: var(--qx-text-body); box-shadow: var(--qx-shadow-3);
      border: 1px solid var(--qx-border-soft);
    }
    .titulo { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    .descripcion { margin: 0; }
    .resumen { margin: 0; display: grid; gap: var(--qx-space-2); }
    .fila { display: grid; grid-template-columns: minmax(8rem, 30%) 1fr; gap: var(--qx-space-3); font-size: var(--qx-size-sm); }
    dt { color: var(--qx-text-muted); }
    dd { margin: 0; color: var(--qx-text); overflow-wrap: anywhere; }
    .acciones { display: flex; justify-content: flex-end; gap: var(--qx-space-2); flex-wrap: wrap; }
  `,
})
export class DialogoConfirmacionComponent {
  protected readonly datos = inject<DatosConfirmacion>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<ResultadoDialogo, DialogoConfirmacionComponent>>(DialogRef);
}

type ResultadoDialogo = boolean | 'alternativa';
export type EleccionDialogo = 'confirmar' | 'alternativa' | 'cancelar';

/** Abre la confirmación y resuelve `true` solo si la persona confirma explícitamente. */
export async function abrirConfirmacion(dialog: Dialog, datos: DatosConfirmacion): Promise<boolean> {
  return (await abrir(dialog, { ...datos, textoAlternativa: undefined })) === true;
}

/** Tres salidas: confirmar, la alternativa explícita, o cancelar (botón, Escape o fondo). */
export async function abrirEleccion(dialog: Dialog, datos: DatosConfirmacion & { readonly textoAlternativa: string }): Promise<EleccionDialogo> {
  const resultado = await abrir(dialog, datos);
  return resultado === true ? 'confirmar' : resultado === 'alternativa' ? 'alternativa' : 'cancelar';
}

async function abrir(dialog: Dialog, datos: DatosConfirmacion): Promise<ResultadoDialogo | undefined> {
  const ref = dialog.open<ResultadoDialogo, DatosConfirmacion, DialogoConfirmacionComponent>(DialogoConfirmacionComponent, {
    data: datos,
    role: 'alertdialog',
    ariaLabelledBy: 'qx-dialogo-titulo',
    ariaDescribedBy: datos.descripcion ? 'qx-dialogo-descripcion' : null,
    autoFocus: '[data-testid="dialogo-cancelar"]',
    restoreFocus: true,
    backdropClass: 'cdk-overlay-dark-backdrop',
  });
  return firstValueFrom(ref.closed, { defaultValue: undefined });
}
