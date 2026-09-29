import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import type { VarianteIsologo } from './isologo.component';

/** `horizontal`: símbolo + letras (el logo completo); `letras`: solo «QTPillo». */
export type FormaLogo = 'horizontal' | 'letras';

/** Recorte de cada forma sobre el dibujo del logo completo (unidades de `docs/marca/qtpillo-logo-positivo.svg`). */
const CAJAS: Readonly<Record<FormaLogo, { readonly viewBox: string; readonly proporcion: number }>> = {
  horizontal: { viewBox: '40 40 2086 452', proporcion: 2086 / 452 },
  letras: { viewBox: '879 95 1247 382', proporcion: 1247 / 382 },
};

/**
 * Logo de QTPillo en SVG inline: el símbolo (la cara QT, ver `qx-isologo`) y las letras «QTPillo» dibujadas con los
 * mismos trazos redondos. Mismo dibujo que `docs/marca/qtpillo-logo-*.svg` y `qtpillo-letras-*.svg`.
 * Variantes como `qx-isologo`: `marca` sigue el tema, `positivo`, `negativo` (blanco) y `heredado` (`currentColor`).
 * `alto` fija la altura en px; el ancho sale de la proporción de la forma. Con `etiqueta` vacía el SVG es decorativo
 * (el enlace o el texto que lo rodea ya nombra la marca). Con `recorte`, el logo horizontal muestra solo el símbolo por
 * debajo de un ancho: `estrecho` bajo 360 px (la cabecera ciudadana no cabe en 320 px con las letras y tres botones) y
 * `movil` bajo 768 px (la cabecera del backoffice, donde la etiqueta del entorno ya acompaña a la marca).
 */
@Component({
  selector: 'qx-logo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-variante]': 'variante()',
    '[attr.data-forma]': 'forma()',
    '[attr.data-recorte]': 'recorte()',
    '[style.--logo-alto.px]': 'alto()',
  },
  template: `
    <svg
      [attr.viewBox]="caja().viewBox"
      preserveAspectRatio="xMinYMid slice"
      fill="none"
      stroke-linecap="round"
      stroke-linejoin="round"
      [attr.role]="etiqueta() ? 'img' : 'presentation'"
      [attr.aria-label]="etiqueta() || null"
      [attr.aria-hidden]="etiqueta() ? null : 'true'"
      [attr.width]="ancho()"
      [attr.height]="alto()"
    >
      @if (forma() === 'horizontal') {
        <path
          class="tinta"
          stroke-width="48"
          d="M66.6 290.6a107.1 107.1 0 1 0 214.2 0a107.1 107.1 0 1 0-214.2 0M64 133.1A147.7 147.7 0 0 1 158.9 98.6H539.2A147.7 147.7 0 0 0 634.2 64M350.9 98.6V382.9M421.1 300.5A103.4 103.4 0 0 1 583.6 300.5M182.1 397.3A195.7 195.7 0 0 0 476.5 404.6"
        />
        <path class="acento" stroke-width="48" d="M637.1 193.9L664.8 145.9M675.4 252.9L730.5 247.1M650.2 318.6L687.3 359.8" />
        <circle class="pupila" cx="173.7" cy="290.6" r="51.7" />
      }
      <path
        class="tinta"
        stroke-width="30"
        d="M894.5 245.9a135 135 0 1 0 270 0a135 135 0 1 0-270 0M1064.5 376.3L1119.5 461.3M1224.5 110.9H1384.5M1304.5 110.9V380.9M1469.5 380.9V110.9H1544.5A70 70 0 0 1 1544.5 250.9H1469.5M1706.5 225.9V380.9M1796.5 110.9V380.9M1886.5 110.9V380.9M1948.5 299.9a81 81 0 1 0 162 0a81 81 0 1 0-162 0"
      />
      <circle class="punto" cx="1706.5" cy="133.9" r="20" />
    </svg>
  `,
  styles: `
    :host { display: inline-flex; line-height: 0; --logo-tinta: currentColor; --logo-acento: currentColor; }
    :host([data-variante='marca']) { --logo-tinta: var(--qx-logo-ink); --logo-acento: var(--qx-logo-acento); }
    :host([data-variante='positivo']) { --logo-tinta: var(--qx-dark); --logo-acento: var(--qx-blue); }
    :host([data-variante='negativo']) { --logo-tinta: var(--qx-white); --logo-acento: var(--qx-white); }
    svg { overflow: hidden; }
    /* Bajo el ancho del recorte, el logo horizontal se reduce al símbolo (el viewBox se corta por la derecha). */
    @media (max-width: 359px) { :host([data-recorte='estrecho'][data-forma='horizontal']) svg { width: calc(var(--logo-alto) * 715 / 452); } }
    @media (max-width: 767px) { :host([data-recorte='movil'][data-forma='horizontal']) svg { width: calc(var(--logo-alto) * 715 / 452); } }
    .tinta { stroke: var(--logo-tinta); }
    .acento { stroke: var(--logo-acento); }
    .pupila { fill: var(--logo-acento); }
    .punto { fill: var(--logo-tinta); }
    @media (forced-colors: active) { .tinta, .acento { stroke: CanvasText; } .pupila, .punto { fill: CanvasText; } }
  `,
})
export class LogoComponent {
  readonly variante = input<VarianteIsologo>('marca');
  readonly forma = input<FormaLogo>('horizontal');
  /** Alto en px. */
  readonly alto = input(32);
  /** Etiqueta accesible; vacía cuando el texto o el enlace adyacente ya nombra la marca. */
  readonly etiqueta = input('QTPillo');
  /** Solo el símbolo bajo 360 px (`estrecho`) o bajo 768 px (`movil`). */
  readonly recorte = input<'ninguno' | 'estrecho' | 'movil'>('ninguno');

  protected readonly caja = computed(() => CAJAS[this.forma()]);
  protected readonly ancho = computed(() => Math.round(this.alto() * this.caja().proporcion * 10) / 10);
}
