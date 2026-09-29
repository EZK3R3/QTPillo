import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCamera, lucideEyeOff, lucideQrCode, lucideUserCheck } from '@ng-icons/lucide';

import { MODO_GALERIA } from '../funcionalidades/captura/galeria/modo-galeria';

export interface Garantia {
  readonly titulo: string;
  readonly texto: string;
  readonly icono: string;
}

/**
 * La primera garantía depende del modo de la galería (DA-61): sin galería la evidencia solo nace en la cámara; con la
 * galería habilitada (`PUBLIC_CAPTURA_GALERIA=demo`) también se puede subir una foto, que queda marcada como tal, y la
 * portada no lo oculta.
 */
export const GARANTIA_FOTO: Readonly<Record<'' | 'demo', Garantia>> = {
  '': { titulo: 'Foto en vivo', texto: 'La evidencia nace en la cámara del teléfono: no se cuelan fotos viejas o editadas.', icono: 'lucideCamera' },
  demo: {
    titulo: 'Foto en vivo',
    texto: 'Por defecto, la foto nace en la cámara. Si eliges una de la galería, queda marcada como tal.',
    icono: 'lucideCamera',
  },
};

export const GARANTIAS: readonly Garantia[] = [
  { titulo: 'Tu identidad no se publica', texto: 'La verificación pública de un expediente no muestra quién reportó.', icono: 'lucideEyeOff' },
  { titulo: 'La IA no sanciona', texto: 'Ayuda a revisar, pero ninguna infracción se aprueba sin una persona.', icono: 'lucideUserCheck' },
  { titulo: 'Todo se puede verificar', texto: 'Cualquiera puede comprobar que la evidencia de un expediente no se alteró.', icono: 'lucideQrCode' },
];

/** «Lo que garantizamos» de la portada: cuatro compromisos cortos, cada uno con su ícono en el anillo de la marca. */
@Component({
  selector: 'qx-garantias-portada',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ lucideCamera, lucideEyeOff, lucideQrCode, lucideUserCheck })],
  template: `
    <section class="qx-container garantias" aria-labelledby="titulo-garantias" data-testid="garantias">
      <h2 id="titulo-garantias">Lo que garantizamos</h2>
      <ul>
        @for (g of garantias; track g.titulo) {
          <li>
            <span class="icono" aria-hidden="true"><ng-icon [name]="g.icono" size="24" strokeWidth="1.5" /></span>
            <h3>{{ g.titulo }}</h3>
            <p>{{ g.texto }}</p>
          </li>
        }
      </ul>
    </section>
  `,
  styles: `
    :host { display: block; }
    h2, h3, p { margin: 0; }
    ul { list-style: none; margin: var(--qx-space-5) 0 0; padding: 0; display: grid; gap: var(--qx-space-3); }
    li {
      display: grid; grid-template-columns: auto 1fr; column-gap: var(--qx-space-3); row-gap: var(--qx-space-1); align-items: start;
      padding: var(--qx-space-4); border-radius: var(--qx-radius-lg); background: var(--qx-bg-subtle);
      transition: transform 180ms ease-out, box-shadow 180ms;
    }
    li:hover { transform: translateY(-2px); box-shadow: var(--qx-shadow-2); }
    .icono {
      grid-row: span 2; display: grid; place-items: center; width: 48px; height: 48px; border-radius: 50%; color: var(--qx-text-link);
      box-shadow: inset 0 0 0 2px var(--qx-text-link), inset 0 0 0 7px var(--qx-bg-subtle), inset 0 0 0 8.5px var(--qx-border-soft);
    }
    h3 { font-size: var(--qx-size-body); line-height: var(--qx-lh-body); }
    p { color: var(--qx-text-body); }
    @media (min-width: 640px) { ul { grid-template-columns: repeat(2, 1fr); } }
    @media (min-width: 1100px) {
      ul { grid-template-columns: repeat(4, 1fr); }
      li { grid-template-columns: 1fr; }
      .icono { grid-row: auto; margin-bottom: var(--qx-space-2); }
    }
  `,
})
export class GarantiasPortadaComponent {
  protected readonly garantias: readonly Garantia[] = [GARANTIA_FOTO[inject(MODO_GALERIA)], ...GARANTIAS];
}
