import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, input, output, signal } from '@angular/core';

export type VarianteBoton = 'primaria' | 'secundaria' | 'peligro' | 'fantasma';

/** Texto único del mensaje de los botones bloqueados por campos obligatorios (§14, CA-afordancia). */
export const MENSAJE_FALTAN_OBLIGATORIOS = 'Faltan campos obligatorios';

/** Separación del mensaje respecto del borde superior del botón. */
const MARGEN_MENSAJE = 4;

let contador = 0;

/**
 * Botón de la marca (§14): 44 px mínimo, radio 8 px, Lato 700, foco visible.
 * `testid` se aplica al <button> interno para que los e2e puedan comprobar `disabled`/`aria-busy`.
 *
 * Con `motivo` (y el botón bloqueado, sin estar ocupado) se envuelve el <button> en un
 * `span.envoltorio` que explica el bloqueo en hover, en foco de teclado y en tap, atado con
 * `aria-describedby`. Sin motivo no hay mensaje y el comportamiento no cambia.
 *
 * El mensaje se pinta `position: fixed` y no absoluto dentro del envoltorio: la barra de decisión del
 * expediente (`position: sticky; overflow: auto`) recorta a sus descendientes posicionados, así que
 * elevar el envoltorio no basta para que el mensaje se lea íntegro por encima del fondo. Al revelarse
 * se fijan sus coordenadas (derecha/abajo) respecto de la ventana, con el envoltorio como referencia.
 * El foco que revela es el de teclado (`:focus-visible`): el de un click de puntero no mantiene el
 * mensaje al sacar el mouse ni impide que un segundo tap lo cierre.
 */
@Component({
  selector: 'qx-boton',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span
      class="envoltorio"
      [class.con-motivo]="mensaje()"
      [class.tocado]="tocado()"
      [attr.tabindex]="mensaje() ? 0 : null"
      [attr.data-testid]="testid() ? testid() + '-envoltorio' : null"
      (click)="alternar($event)"
      (keydown.enter)="alternar($event)"
      (pointerenter)="entrarPuntero($event)"
      (pointerleave)="salirPuntero($event)"
      (focusin)="enfocar($event)"
      (focusout)="perderFoco()"
    >
      <button
        [type]="tipo()"
        [class]="clases()"
        [class.pulsado]="presionado() === true"
        [disabled]="deshabilitado() || ocupado()"
        [attr.aria-busy]="ocupado() ? 'true' : null"
        [attr.aria-pressed]="presionado()"
        [attr.aria-keyshortcuts]="atajo()"
        [attr.aria-label]="etiqueta() || null"
        [attr.aria-describedby]="mensaje() ? idMensaje : null"
        [attr.data-testid]="testid() || null"
        (click)="pulsado.emit($event)"
      >
        <ng-content />
      </button>
      @if (mensaje(); as m) {
        <span
          class="mensaje"
          [class.visible]="revelado()"
          [style.right.px]="posicion().right"
          [style.bottom.px]="posicion().bottom"
          [id]="idMensaje"
          role="tooltip"
          [attr.data-testid]="testid() ? testid() + '-motivo' : null"
          >{{ m }}</span
        >
      }
    </span>
  `,
  styles: `
    :host { display: inline-flex; }
    :host([bloque]) { display: flex; }
    :host([bloque]) .envoltorio { width: 100%; }
    :host([bloque]) button { width: 100%; }
    .envoltorio { position: relative; display: inline-flex; }
    .envoltorio.con-motivo { cursor: not-allowed; }
    .envoltorio.con-motivo button { pointer-events: none; }
    button {
      display: inline-flex; align-items: center; justify-content: center; gap: var(--qx-space-2);
      min-height: var(--qx-tap-min); min-width: var(--qx-tap-min);
      padding: var(--qx-space-2) var(--qx-space-5);
      border: 1px solid transparent; border-radius: var(--qx-radius);
      font: var(--qx-weight-bold) var(--qx-size-body) / 1.2 var(--qx-font);
      cursor: pointer; transition: background-color 150ms, color 150ms, border-color 150ms;
    }
    button:disabled { cursor: not-allowed; opacity: 0.55; }
    .primaria { background: var(--qx-btn-bg); color: var(--qx-btn-fg); }
    .primaria:not(:disabled):hover { background: var(--qx-blue); color: var(--qx-white); }
    .secundaria { background: transparent; color: var(--qx-text-link); border-color: var(--qx-text-link); }
    .secundaria:not(:disabled):hover { background: var(--qx-bg-subtle); }
    .pulsado { background: var(--qx-btn-bg); color: var(--qx-btn-fg); border-color: var(--qx-btn-bg); }
    .peligro { background: var(--qx-danger-bg); color: var(--qx-danger); border-color: var(--qx-danger); }
    .peligro:not(:disabled):hover { background: var(--qx-danger-bg); border-color: var(--qx-danger); filter: brightness(0.97); }
    .fantasma { background: transparent; color: var(--qx-text-body); }
    .fantasma:not(:disabled):hover { background: var(--qx-bg-subtle); color: var(--qx-text); }
    .grande { min-height: 56px; font-size: var(--qx-size-h3); padding-inline: var(--qx-space-6); }
    .mensaje {
      display: none; position: fixed; z-index: 1000;
      padding: var(--qx-space-1) var(--qx-space-2); border: 1px solid var(--qx-border-soft);
      border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text-body);
      box-shadow: var(--qx-shadow-2); font-size: var(--qx-size-xs); line-height: var(--qx-lh-xs);
      white-space: nowrap; pointer-events: none;
    }
    .mensaje.visible { display: inline-block; }
  `,
})
export class BotonComponent {
  readonly variante = input<VarianteBoton>('primaria');
  readonly tipo = input<'button' | 'submit' | 'reset'>('button');
  readonly deshabilitado = input(false);
  /** Acción en curso: deshabilita y anuncia `aria-busy`. */
  readonly ocupado = input(false);
  readonly grande = input(false);
  /** Etiqueta accesible cuando el contenido es solo un ícono. */
  readonly etiqueta = input('');
  readonly testid = input('');
  /**
   * Motivo del bloqueo por campos obligatorios. Con texto (y el botón bloqueado, sin estar ocupado)
   * se muestra como mensaje en hover/focus/tap; vacío o sin bloqueo no muestra nada.
   */
  readonly motivo = input<string | null>(null);
  /** Estado pulsado para controles de selección; `null` no emite `aria-pressed`. */
  readonly presionado = input<boolean | null>(null);
  /** Atajo de teclado del control; `null` no emite `aria-keyshortcuts`. */
  readonly atajo = input<string | null>(null);

  readonly pulsado = output<MouseEvent>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly clases = computed(() => `${this.variante()}${this.grande() ? ' grande' : ''}`);
  protected readonly idMensaje = `qx-boton-motivo-${++contador}`;
  protected readonly tocado = signal(false);
  /** Hover con puntero; el táctil no lo activa (ahí manda el tap). */
  protected readonly sobrevolado = signal(false);
  protected readonly enfocado = signal(false);
  /** Coordenadas del mensaje `fixed` (a la derecha y encima del envoltorio), recalculadas al revelar. */
  protected readonly posicion = signal({ right: 0, bottom: 0 });
  protected readonly mensaje = computed(() => {
    const texto = (this.motivo() ?? '').trim();
    if (!texto || !this.deshabilitado() || this.ocupado()) return null;
    return texto;
  });
  /** El mensaje se revela mientras el control está señalado: hover, foco o tap. */
  protected readonly revelado = computed(() => this.mensaje() !== null && (this.tocado() || this.sobrevolado() || this.enfocado()));

  protected alternar(evento: Event): void {
    if (this.mensaje()) {
      const revelar = !this.tocado();
      this.tocado.set(revelar);
      if (revelar) this.recalcular(objetivo(evento));
    } else {
      this.tocado.set(false);
    }
  }

  /** En táctil el primer `pointerenter` no revela por hover: el tap lo maneja `alternar`. */
  protected entrarPuntero(evento: PointerEvent): void {
    if (evento.pointerType === 'touch') return;
    this.sobrevolado.set(true);
    this.recalcular(objetivo(evento));
  }

  /**
   * Al salir el puntero el mensaje se apaga. En táctil el puntero «se va» al levantar el dedo:
   * ahí manda el tap y el mensaje se conserva hasta el segundo tap (alternancia).
   */
  protected salirPuntero(evento: PointerEvent): void {
    if (evento.pointerType === 'touch') return;
    this.sobrevolado.set(false);
    this.tocado.set(false);
  }

  protected enfocar(evento: Event): void {
    // Solo el foco «visible» (teclado) revela: el foco que provoca un click de puntero no debe
    // mantener el mensaje tras sacar el mouse (síntoma reportado) ni impedir que el segundo tap lo cierre.
    const elemento = objetivo(evento) ?? this.host.nativeElement.querySelector<HTMLElement>('.envoltorio');
    if (!elemento || !focoVisible(elemento)) return;
    this.enfocado.set(true);
    this.recalcular(elemento);
  }

  /** Al perder el foco el mensaje se apaga; el hover y el tap siguen revelándolo mientras señalen el control. */
  protected perderFoco(): void {
    this.enfocado.set(false);
    this.tocado.set(false);
  }

  /** Mantiene el mensaje anclado si la página se desplaza o cambia de tamaño mientras está revelado. */
  @HostListener('window:scroll')
  @HostListener('window:resize')
  protected reposicionar(): void {
    if (this.revelado()) this.recalcular(null);
  }

  private recalcular(envoltorio: HTMLElement | null): void {
    const elemento = envoltorio ?? this.host.nativeElement.querySelector<HTMLElement>('.envoltorio');
    if (!elemento) return;
    const caja = elemento.getBoundingClientRect();
    this.posicion.set({
      right: Math.max(0, window.innerWidth - caja.right),
      bottom: Math.max(0, window.innerHeight - caja.top + MARGEN_MENSAJE),
    });
  }
}

/** El envoltorio que aloja el mensaje, para tomar su caja al recalcular la posición. */
function objetivo(evento: Event): HTMLElement | null {
  return evento.currentTarget instanceof HTMLElement ? evento.currentTarget : null;
}

/** Si el entorno no soporta `:focus-visible` (p. ej. jsdom), un foco normal se trata como visible. */
function focoVisible(elemento: HTMLElement): boolean {
  try {
    return elemento.matches(':focus-visible');
  } catch {
    return true;
  }
}
