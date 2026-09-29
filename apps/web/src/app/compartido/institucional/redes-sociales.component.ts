import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { CONTACTO_INSTITUCIONAL, type RedSocial } from './contacto-institucional';
import { nombreAccesibleRed } from './contacto-institucional.logica';

/**
 * Enlaces a las redes oficiales de Quipux, operador tecnológico de QTPillo, con un ícono de línea por red. Lo usan el
 * pie ciudadano y `/contacto`.
 *
 * Los íconos son SVG de 24 × 24 en la plantilla, con trazo `currentColor` y extremos redondos (el estilo de Lucide):
 * `@ng-icons/lucide` no trae marcas. LinkedIn, Instagram y Facebook son los trazados de marca que Lucide retiró
 * (licencia ISC, © Lucide Contributors); X es «brand-x» de Tabler Icons (licencia MIT, © Paweł Kuna).
 *
 * Cada enlace mide 44 × 44 px, abre en otra pestaña con `rel="noopener noreferrer"` y se nombra «Quipux en LinkedIn
 * (abre en otra pestaña)». Al pasar el puntero o con el foco toma el acento de marca y sube 2 px; con movimiento
 * reducido (del sistema o de los ajustes de QTPillo) no se mueve.
 */
@Component({
  selector: 'qx-redes-sociales',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (titulo()) {
      <p class="titulo" [id]="idTitulo()">{{ titulo() }}</p>
    }
    <ul
      role="list"
      [attr.aria-labelledby]="titulo() ? idTitulo() : null"
      [attr.aria-label]="titulo() ? null : 'Redes sociales de Quipux'"
      [attr.data-testid]="testid()"
    >
      @for (r of redes(); track r.red) {
        <li>
          <a [href]="r.url" target="_blank" rel="noopener noreferrer" [attr.data-testid]="prefijo() + '-' + r.red" [attr.data-red]="r.red">
            @switch (r.red) {
              @case ('linkedin') {
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z" />
                  <rect width="4" height="12" x="2" y="9" />
                  <circle cx="4" cy="4" r="2" />
                </svg>
              }
              @case ('instagram') {
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
                  <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
                  <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
                </svg>
              }
              @case ('facebook') {
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" />
                </svg>
              }
              @case ('x') {
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M4 4l11.733 16h4.267l-11.733-16z" />
                  <path d="M4 20l6.768-6.768m2.46-2.46l6.772-6.772" />
                </svg>
              }
            }
            <span class="qx-visually-hidden">{{ nombre(r) }}</span>
          </a>
        </li>
      }
    </ul>
  `,
  styles: `
    :host { display: block; }
    .titulo { margin: 0 0 var(--qx-space-2); font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    ul { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); margin: 0; padding: 0; list-style: none; }
    a {
      display: inline-flex; align-items: center; justify-content: center;
      inline-size: var(--qx-tap-min); block-size: var(--qx-tap-min);
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-pill);
      background: var(--qx-bg); color: var(--qx-text-body);
      transition: transform 160ms ease-out, color 160ms, border-color 160ms;
    }
    a:hover, a:focus-visible { color: var(--qx-text-link); border-color: var(--qx-text-link); transform: translateY(-2px); }
    a:focus-visible { border-radius: var(--qx-radius-pill); }
    svg {
      inline-size: 24px; block-size: 24px;
      fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round;
    }
    @media (prefers-reduced-motion: reduce) { a:hover, a:focus-visible { transform: none; } }
    :host-context([data-movimiento='reducido']) a:hover, :host-context([data-movimiento='reducido']) a:focus-visible { transform: none; }
    @media (forced-colors: active) { a { border-color: LinkText; color: LinkText; } }
  `,
})
export class RedesSocialesComponent {
  /** Redes a enlazar, en orden; por defecto, las oficiales de Quipux. */
  readonly redes = input<readonly RedSocial[]>(CONTACTO_INSTITUCIONAL.redes);
  /** Título visible de la lista; vacío = sin título (la lista se nombra «Redes sociales de Quipux»). */
  readonly titulo = input('');
  /** `data-testid` de la lista. */
  readonly testid = input('redes-sociales');
  /** Prefijo del `data-testid` de cada enlace (`<prefijo>-<red>`): distinto por página si la lista aparece dos veces. */
  readonly prefijo = input('red');

  protected readonly idTitulo = computed(() => `${this.testid()}-titulo`);
  protected readonly nombre = nombreAccesibleRed;
}
