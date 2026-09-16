import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

export type VarianteIsologo = 'marca' | 'positivo' | 'negativo' | 'heredado';

/**
 * Isologo Quipux (la X) en SVG inline. Mismo dibujo que public/icons/isologo.svg (PROVISIONAL,
 * construido desde la descripción de la guía): al llegar el archivo oficial se reemplazan ambos.
 * - `marca`: tinta de logo según el tema (azul eléctrico en claro, blanco en oscuro).
 * - `positivo`: azul eléctrico; `negativo`: blanco (solo sobre los fondos oscuros autorizados por la guía);
 * - `heredado`: currentColor.
 * Tamaño mínimo en web: 47 px cuando va solo (§6.1).
 */
@Component({
  selector: 'qx-isologo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[style.--isologo-tamano.px]': 'tamano()', '[attr.data-variante]': 'variante()' },
  template: `
    <svg
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      stroke-width="2.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      [attr.role]="rolSvg()"
      [attr.aria-label]="etiqueta() || null"
      [attr.aria-hidden]="etiqueta() ? null : 'true'"
      [attr.width]="tamano()"
      [attr.height]="tamano()"
    >
      <line x1="32" y1="32" x2="18.5" y2="18.5" />
      <line x1="32" y1="32" x2="48.5" y2="15.5" />
      <line x1="32" y1="32" x2="15.5" y2="48.5" />
      <line x1="32" y1="32" x2="45.5" y2="45.5" />
      <circle cx="32" cy="32" r="2.25" fill="currentColor" stroke="none" />
      <circle cx="13" cy="13" r="7" />
      <circle cx="13" cy="13" r="2.25" fill="currentColor" stroke="none" />
      <circle cx="51" cy="13" r="3" />
      <circle cx="13" cy="51" r="3" />
      <polygon points="44,50 50,44 56,56" />
    </svg>
  `,
  styles: `
    :host { display: inline-flex; line-height: 0; }
    :host([data-variante='marca']) { color: var(--qx-logo-ink); }
    :host([data-variante='positivo']) { color: var(--qx-blue); }
    :host([data-variante='negativo']) { color: var(--qx-white); }
    svg { width: var(--isologo-tamano); height: var(--isologo-tamano); }
  `,
})
export class IsologoComponent {
  readonly variante = input<VarianteIsologo>('marca');
  readonly tamano = input(48);
  /** Etiqueta accesible; vacía cuando el texto adyacente ya nombra la marca. */
  readonly etiqueta = input('Quipux');

  protected readonly rolSvg = computed(() => (this.etiqueta() ? 'img' : 'presentation'));
}
