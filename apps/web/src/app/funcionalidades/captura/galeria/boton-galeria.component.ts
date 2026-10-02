import { ChangeDetectionStrategy, Component, ElementRef, input, output, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideImagePlus } from '@ng-icons/lucide';

import { ACEPTA_GALERIA, ACEPTA_TESTIMONIO_VIDEO } from './galeria.logica';

/** `accept` compartido de la galería secundaria: imágenes del contrato + videos de Testimonio. */
export const ACEPTA_GALERIA_UNIFICADA = `${ACEPTA_GALERIA},${ACEPTA_TESTIMONIO_VIDEO}`;

/**
 * «Aportar desde galería» (DA-61): acción secundaria, más discreta que el disparador en vivo, que abre el selector de
 * archivos del sistema. Acepta una foto o un video existente (el padre lo clasifica por MIME real: imagen → flujo de
 * galería; video → Testimonio). El `<input type="file">` va oculto, sin atributo `capture` (no abre la cámara) y con
 * `accept` limitado a los formatos admitidos. Solo se monta con `PUBLIC_CAPTURA_GALERIA=demo`.
 */
@Component({
  selector: 'qx-boton-galeria',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ lucideImagePlus })],
  template: `
    <button type="button" class="galeria" data-testid="btn-subir-galeria" [disabled]="deshabilitado()" (click)="abrir()">
      <ng-icon name="lucideImagePlus" size="20" strokeWidth="1.5" aria-hidden="true" />
      <span class="texto">
        <span class="etiqueta">Aportar desde galería</span>
        <span class="pista">Foto o video existente</span>
      </span>
    </button>
    <input #entrada hidden type="file" [accept]="acepta" data-testid="input-galeria" (change)="elegir($event)" />
  `,
  styles: `
    :host { display: flex; justify-content: center; }
    .galeria {
      display: inline-flex; align-items: center; gap: var(--qx-space-2);
      min-height: var(--qx-tap-min); padding: var(--qx-space-1) var(--qx-space-4);
      border: 1.5px dashed var(--qx-border); border-radius: var(--qx-radius);
      background: transparent; color: var(--qx-text-body);
      font: var(--qx-weight-bold) var(--qx-size-sm) / 1.2 var(--qx-font); cursor: pointer;
      transition: background-color 150ms, border-color 150ms;
    }
    .texto { display: flex; flex-direction: column; align-items: flex-start; }
    .pista { font-weight: 400; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .galeria:not(:disabled):hover { background: var(--qx-bg-subtle); border-color: var(--qx-text-link); }
    .galeria:focus-visible { box-shadow: var(--qx-focus-ring); }
    .galeria:disabled { opacity: 0.55; cursor: not-allowed; }
    @media (prefers-reduced-motion: reduce) { .galeria { transition: none; } }
  `,
})
export class BotonGaleriaComponent {
  readonly deshabilitado = input(false);
  /** El archivo elegido (nunca su nombre: la galería solo lee sus bytes). */
  readonly elegido = output<File>();

  protected readonly acepta = ACEPTA_GALERIA_UNIFICADA;
  private readonly entrada = viewChild.required<ElementRef<HTMLInputElement>>('entrada');

  protected abrir(): void {
    const entrada = this.entrada().nativeElement;
    // Permite volver a elegir el mismo archivo tras cancelar.
    entrada.value = '';
    entrada.click();
  }

  protected elegir(evento: Event): void {
    const entrada = evento.target as HTMLInputElement;
    const archivo = entrada.files?.[0];
    if (archivo) this.elegido.emit(archivo);
  }
}
