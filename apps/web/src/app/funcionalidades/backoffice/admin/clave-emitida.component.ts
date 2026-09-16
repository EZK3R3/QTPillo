import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';

import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { BotonComponent } from '../../../compartido/ui/boton.component';

/**
 * La api key recién creada o rotada, UNA sola vez (E4.1). Vive en el signal del componente padre y
 * desaparece al cerrar, al navegar o al destruir la vista; no se registra, no se persiste y nunca
 * pasa por `LiveAnnouncer` (solo se anuncia «Clave copiada»). Cerrar exige confirmar que se guardó.
 */
@Component({
  selector: 'qx-clave-emitida',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, BotonComponent],
  host: { 'data-testid': 'clave-emitida', role: 'region', 'aria-labelledby': 'clave-emitida-titulo' },
  template: `
    <h3 id="clave-emitida-titulo">Clave de {{ nombre() }} · prefijo {{ prefijo() }}</h3>
    <qx-aviso tono="warning" titulo="Se muestra una sola vez" testid="aviso-clave-una-vez">
      Cópiala ahora y guárdala en el gestor de secretos del cliente. QTPillo solo conserva su huella: si se pierde, habrá que rotarla y la anterior dejará de funcionar.
    </qx-aviso>
    <output class="clave" data-testid="output-api-key" [attr.aria-label]="'Clave de ' + nombre()">{{ clave() }}</output>
    <div class="botones">
      <qx-boton variante="secundaria" testid="btn-copiar-clave" (pulsado)="copiar()">{{ copiada() ? 'Copiada' : 'Copiar clave' }}</qx-boton>
      <span class="qx-visually-hidden" aria-live="polite">{{ anuncio() }}</span>
    </div>
    <label class="casilla">
      <input type="checkbox" data-testid="chk-clave-guardada" [checked]="guardada()" (change)="guardada.set(marcado($event))" />
      La guardé en un lugar seguro
    </label>
    <qx-boton testid="btn-cerrar-clave" [deshabilitado]="!guardada()" (pulsado)="cerrado.emit()">Cerrar y ocultar la clave</qx-boton>
  `,
  styles: `
    :host {
      display: grid; gap: var(--qx-space-3); padding: var(--qx-space-4);
      border: 1px solid var(--qx-warning-fill); border-radius: var(--qx-radius); background: var(--qx-bg);
    }
    h3 { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    .clave {
      display: block; padding: var(--qx-space-3); border-radius: var(--qx-radius-sm); background: var(--qx-bg-subtle);
      font-family: var(--qx-font-mono); font-size: var(--qx-size-sm); overflow-wrap: anywhere; user-select: all;
    }
    .botones { display: flex; gap: var(--qx-space-2); align-items: center; }
    .casilla { display: flex; align-items: center; gap: var(--qx-space-2); min-height: var(--qx-tap-min); font-size: var(--qx-size-sm); }
    .casilla input { width: 20px; height: 20px; accent-color: var(--qx-text-link); }
  `,
})
export class ClaveEmitidaComponent {
  readonly clave = input.required<string>();
  readonly prefijo = input.required<string>();
  readonly nombre = input.required<string>();

  readonly cerrado = output<void>();

  protected readonly copiada = signal(false);
  protected readonly guardada = signal(false);
  protected readonly anuncio = signal('');

  protected marcado(evento: Event): boolean {
    return (evento.target as HTMLInputElement).checked;
  }

  protected async copiar(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.clave());
      this.copiada.set(true);
      this.anuncio.set('Clave copiada');
    } catch {
      this.anuncio.set('No pudimos copiar. Selecciona la clave y cópiala manualmente');
    }
  }
}
