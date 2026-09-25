import { ChangeDetectionStrategy, Component, ElementRef, input, output, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideImagePlus } from '@ng-icons/lucide';

import { ACEPTA_GALERIA } from './galeria.logica';

/**
 * «Subir desde galería» con la insignia «Modo demo» (DA-61): botón secundario, más discreto que el disparador en vivo,
 * que abre el selector de archivos del sistema. El `<input type="file">` va oculto, sin atributo `capture` (no abre la
 * cámara) y con `accept` limitado a los formatos del contrato. Solo se monta con `PUBLIC_CAPTURA_GALERIA=demo`.
 */
@Component({
  selector: 'qx-boton-galeria',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ lucideImagePlus })],
  template: `
    <button type="button" class="galeria" data-testid="btn-subir-galeria" [disabled]="deshabilitado()" (click)="abrir()">
      <ng-icon name="lucideImagePlus" size="20" strokeWidth="1.5" aria-hidden="true" />
      <span>Subir desde galería</span>
      <span class="demo" data-testid="insignia-modo-demo">Modo demo</span>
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
    .galeria:not(:disabled):hover { background: var(--qx-bg-subtle); border-color: var(--qx-text-link); }
    .galeria:focus-visible { box-shadow: var(--qx-focus-ring); }
    .galeria:disabled { opacity: 0.55; cursor: not-allowed; }
    .demo {
      padding: 1px var(--qx-space-2); border-radius: var(--qx-radius-pill);
      background: var(--qx-warning-bg); color: var(--qx-warning);
      font-size: var(--qx-size-xs); line-height: var(--qx-lh-xs); letter-spacing: 0.01em;
    }
    @media (prefers-reduced-motion: reduce) { .galeria { transition: none; } }
  `,
})
export class BotonGaleriaComponent {
  readonly deshabilitado = input(false);
  /** El archivo elegido (nunca su nombre: la galería solo lee sus bytes). */
  readonly elegido = output<File>();

  protected readonly acepta = ACEPTA_GALERIA;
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
