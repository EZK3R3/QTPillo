import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

export type VarianteIsologo = 'marca' | 'positivo' | 'negativo' | 'heredado';

/** Proporción del símbolo (ancho / alto del viewBox recortado). */
export const PROPORCION_SIMBOLO = 715 / 452;

/**
 * Símbolo de QTPillo (la cara QT: la Q es el ojo abierto con la pupila, la T es la ceja asimétrica y la nariz, el arco
 * es el guiño, los tres trazos son el instante de la captura y la cola de la Q es la sonrisa) en SVG inline. Mismo
 * dibujo que `docs/marca/qtpillo-logo-positivo.svg`, recortado al símbolo; construcción y significado en
 * `docs/marca/ConstruccionLogo.md` y reglas de uso en `docs/arquitectura/diseno-marca.md` §6.
 * - `marca`: sigue el tema (estructura `--qx-logo-ink` y acento `--qx-logo-acento`: positivo en claro, blanco con el
 *   azul aclarado en oscuro).
 * - `positivo`: azul oscuro con el acento en azul eléctrico; `negativo`: blanco (sobre los fondos oscuros de marca);
 * - `heredado`: una tinta, `currentColor`.
 * `tamano` es el ANCHO en px (el símbolo es apaisado: el alto es `tamano / PROPORCION_SIMBOLO`).
 */
@Component({
  selector: 'qx-isologo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[style.--isologo-ancho.px]': 'tamano()', '[attr.data-variante]': 'variante()' },
  template: `
    <svg
      viewBox="40 40 715 452"
      fill="none"
      stroke-width="48"
      stroke-linecap="round"
      stroke-linejoin="round"
      [attr.role]="rolSvg()"
      [attr.aria-label]="etiqueta() || null"
      [attr.aria-hidden]="etiqueta() ? null : 'true'"
      [attr.width]="tamano()"
      [attr.height]="alto()"
    >
      <path
        class="tinta"
        d="M66.6 290.6a107.1 107.1 0 1 0 214.2 0a107.1 107.1 0 1 0-214.2 0M64 133.1A147.7 147.7 0 0 1 158.9 98.6H539.2A147.7 147.7 0 0 0 634.2 64M350.9 98.6V382.9M421.1 300.5A103.4 103.4 0 0 1 583.6 300.5M182.1 397.3A195.7 195.7 0 0 0 476.5 404.6"
      />
      <path class="acento" d="M637.1 193.9L664.8 145.9M675.4 252.9L730.5 247.1M650.2 318.6L687.3 359.8" />
      <circle class="pupila" cx="173.7" cy="290.6" r="51.7" />
    </svg>
  `,
  styles: `
    :host { display: inline-flex; line-height: 0; --isologo-tinta: currentColor; --isologo-acento: currentColor; }
    :host([data-variante='marca']) { --isologo-tinta: var(--qx-logo-ink); --isologo-acento: var(--qx-logo-acento); }
    :host([data-variante='positivo']) { --isologo-tinta: var(--qx-dark); --isologo-acento: var(--qx-blue); }
    :host([data-variante='negativo']) { --isologo-tinta: var(--qx-white); --isologo-acento: var(--qx-white); }
    svg { width: var(--isologo-ancho); height: auto; overflow: visible; }
    .tinta { stroke: var(--isologo-tinta); }
    .acento { stroke: var(--isologo-acento); }
    .pupila { fill: var(--isologo-acento); }
    @media (forced-colors: active) { .tinta, .acento { stroke: CanvasText; } .pupila { fill: CanvasText; } }
  `,
})
export class IsologoComponent {
  readonly variante = input<VarianteIsologo>('marca');
  /** Ancho en px. */
  readonly tamano = input(48);
  /** Etiqueta accesible; vacía cuando el texto adyacente ya nombra la marca. */
  readonly etiqueta = input('QTPillo');

  protected readonly rolSvg = computed(() => (this.etiqueta() ? 'img' : 'presentation'));
  protected readonly alto = computed(() => Math.round((this.tamano() / PROPORCION_SIMBOLO) * 10) / 10);
}
