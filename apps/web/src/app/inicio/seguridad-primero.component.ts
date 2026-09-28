import { ChangeDetectionStrategy, Component } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideTriangleAlert } from '@ng-icons/lucide';

/** Pautas de seguridad para reportar (texto base: «Antes de empezar: tu seguridad primero», `contenido/como-funciona.md`). */
export const PAUTAS_SEGURIDAD: readonly string[] = [
  'No reportes mientras conduces. Si vas manejando, pide ayuda a otra persona o detente en un lugar seguro.',
  'No discutas ni confrontes a nadie.',
  'Toma la foto solo desde el espacio público, como la calle o el andén. No entres a casas ni a parqueaderos privados y no te pares en la vía.',
  'Si sientes peligro, aléjate.',
];

/**
 * «Tu seguridad primero» de la portada: no reportar conduciendo, no confrontar, solo desde el espacio público y la Línea
 * 123 para emergencias. Sin botones (la portada conserva un único CTA): la Línea 123 es un enlace `tel:` de 44 px.
 * Componente propio para que la hoja de estilos de la portada siga bajo el presupuesto de 4 kB.
 */
@Component({
  selector: 'qx-seguridad-primero',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ lucideTriangleAlert })],
  template: `
    <section class="qx-container seguridad" aria-labelledby="titulo-seguridad" data-testid="seguridad-primero">
      <h2 id="titulo-seguridad">
        <ng-icon name="lucideTriangleAlert" size="24" strokeWidth="1.5" aria-hidden="true" />Tu seguridad primero
      </h2>
      <ul>
        @for (pauta of pautas; track $index) {
          <li>{{ pauta }}</li>
        }
      </ul>
      <p class="emergencia">
        Si hay un accidente, una persona herida o un peligro inmediato,
        <a class="llamar" href="tel:123" data-testid="lnk-llamar-123-inicio">llama al 123</a>. QTPillo no es un canal de
        emergencias.
      </p>
    </section>
  `,
  styles: `
    :host { display: block; margin-block: var(--qx-space-8); }
    .seguridad { display: grid; gap: var(--qx-space-3); }
    h2 { display: flex; align-items: center; gap: var(--qx-space-2); margin: 0; }
    h2 ng-icon { color: var(--qx-warning); }
    ul { display: grid; gap: var(--qx-space-2); margin: 0; padding-left: var(--qx-space-5); max-width: 70ch; }
    .emergencia {
      margin: 0; padding: var(--qx-space-3) var(--qx-space-4); border-radius: var(--qx-radius);
      background: var(--qx-danger-bg); color: var(--qx-danger); max-width: 70ch;
    }
    .llamar { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); color: inherit; font-weight: var(--qx-weight-bold); }
  `,
})
export class SeguridadPrimeroComponent {
  protected readonly pautas = PAUTAS_SEGURIDAD;
}
