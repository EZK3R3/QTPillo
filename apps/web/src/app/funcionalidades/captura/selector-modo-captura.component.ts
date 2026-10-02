import { ChangeDetectionStrategy, Component, ElementRef, input, output, viewChildren } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCamera, lucideVideo } from '@ng-icons/lucide';

/** Modos de captura del reporte: foto en vivo o vigilancia de clip. */
export type ModoCaptura = 'foto' | 'vigilancia';

/**
 * Selector compacto del modo de captura (CA-captura-unificada-modos): un único control segmentado con dos opciones
 * (`Foto` | `Vigilancia`) que reemplaza los dos botones principales que competían. El estado activo se comunica por
 * texto en negrita, fondo (`--qx-bg-subtle`) y borde (`--qx-text-link`), nunca solo por color; cada opción mide el
 * objetivo táctil mínimo (`--qx-tap-min`, 44 px) y el grupo es operable por teclado (flechas) con `role="radiogroup"`.
 * No incluye ningún disparador: el control principal contextual vive en cada hijo (`qx-visor-camara` / `qx-vigilancia`).
 * El anuncio (`aria-live`) de "Modo X activo" lo hace el contenedor que escucha `cambio`.
 */
@Component({
  selector: 'qx-selector-modo-captura',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ lucideCamera, lucideVideo })],
  template: `
    <div
      class="selector"
      role="radiogroup"
      aria-label="Modo de captura"
      data-testid="selector-modo"
      [attr.data-modo]="modo()"
    >
      <button
        #opcion
        type="button"
        role="radio"
        class="opcion"
        data-testid="modo-foto"
        [class.activa]="modo() === 'foto'"
        [attr.aria-checked]="modo() === 'foto'"
        [attr.tabindex]="modo() === 'foto' ? 0 : -1"
        (click)="elegir('foto')"
        (keydown)="alTeclear($event)"
      >
        <ng-icon name="lucideCamera" size="20" strokeWidth="1.5" aria-hidden="true" />
        <span class="etiqueta">Foto</span>
      </button>
      <button
        #opcion
        type="button"
        role="radio"
        class="opcion"
        data-testid="modo-vigilancia"
        [class.activa]="modo() === 'vigilancia'"
        [attr.aria-checked]="modo() === 'vigilancia'"
        [attr.tabindex]="modo() === 'vigilancia' ? 0 : -1"
        (click)="elegir('vigilancia')"
        (keydown)="alTeclear($event)"
      >
        <ng-icon name="lucideVideo" size="20" strokeWidth="1.5" aria-hidden="true" />
        <span class="etiqueta">Vigilancia</span>
      </button>
    </div>
  `,
  styles: `
    :host { display: block; }
    .selector {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--qx-space-1);
      width: 100%;
      padding: var(--qx-space-1);
      border: 1px solid var(--qx-border-soft);
      border-radius: var(--qx-radius);
      background: var(--qx-bg);
    }
    .opcion {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: var(--qx-space-2);
      min-height: var(--qx-tap-min);
      padding: var(--qx-space-1) var(--qx-space-3);
      border: 1.5px solid transparent;
      border-radius: var(--qx-radius);
      background: transparent;
      color: var(--qx-text-body);
      font: var(--qx-weight-bold) var(--qx-size-md) / 1.2 var(--qx-font);
      cursor: pointer;
      transition: background-color 150ms, border-color 150ms, color 150ms;
    }
    .opcion.activa {
      background: var(--qx-bg-subtle);
      border-color: var(--qx-text-link);
      color: var(--qx-text);
    }
    .opcion:focus-visible { box-shadow: var(--qx-focus-ring); }
    @media (prefers-reduced-motion: reduce) { .opcion { transition: none; } }
  `,
})
export class SelectorModoCapturaComponent {
  /** Modo activo (lo gobierna el contenedor). */
  readonly modo = input.required<ModoCaptura>();
  /** Se emite solo al cambiar de modo. */
  readonly cambio = output<ModoCaptura>();

  private readonly opciones = viewChildren<ElementRef<HTMLButtonElement>>('opcion');

  protected elegir(modo: ModoCaptura): void {
    if (modo === this.modo()) return;
    this.cambio.emit(modo);
  }

  /** Flechas: cambia al otro modo y mueve el foco (patrón de radiogroup). */
  protected alTeclear(evento: KeyboardEvent): void {
    const flechas = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
    if (!flechas.includes(evento.key)) return;
    evento.preventDefault();
    const siguiente: ModoCaptura = this.modo() === 'foto' ? 'vigilancia' : 'foto';
    this.cambio.emit(siguiente);
    const indice = siguiente === 'foto' ? 0 : 1;
    this.opciones()[indice]?.nativeElement.focus();
  }
}
