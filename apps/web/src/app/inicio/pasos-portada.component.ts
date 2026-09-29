import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowRight, lucideCamera, lucideFingerprint, lucideScanEye, lucideUserCheck } from '@ng-icons/lucide';

export interface PasoPortada {
  readonly titulo: string;
  readonly texto: string;
  readonly icono: string;
}

/**
 * Los cuatro momentos de un reporte. Veracidad: ninguna infracción se aprueba sin que una persona la revise; no se
 * promete que una persona tome cada decisión (el sistema cierra solo los «No verificable» y los duplicados exactos).
 */
export const PASOS_PORTADA: readonly PasoPortada[] = [
  { titulo: 'Capturas en vivo', texto: 'Abres la cámara, apuntas y tocas el vehículo.', icono: 'lucideCamera' },
  { titulo: 'Protegemos la evidencia', texto: 'Tu teléfono le saca una huella única a cada foto: si algo cambia, se nota.', icono: 'lucideFingerprint' },
  { titulo: 'La IA revisa y propone', texto: 'Comprueba que la foto sea auténtica y sugiere el código oficial. No decide.', icono: 'lucideScanEye' },
  { titulo: 'Una persona aprueba o rechaza', texto: 'Ninguna infracción se aprueba sin revisión humana. Sigues tu reporte en todo momento.', icono: 'lucideUserCheck' },
];

/**
 * «Cómo funciona» de la portada: los cuatro momentos como una línea de tiempo con el trazo redondo de la marca (vertical
 * en el móvil, horizontal desde 960 px) y el enlace al recorrido completo `/infracciones/transparencia`.
 */
@Component({
  selector: 'qx-pasos-portada',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon],
  viewProviders: [provideIcons({ lucideArrowRight, lucideCamera, lucideFingerprint, lucideScanEye, lucideUserCheck })],
  template: `
    <section class="qx-container como" aria-labelledby="titulo-como" data-testid="como-funciona">
      <h2 id="titulo-como">Cómo funciona</h2>
      <p class="bajada">Cuatro momentos. La tecnología ayuda a revisar; la aprobación siempre pasa por una persona.</p>
      <ol class="pasos">
        @for (paso of pasos; track paso.titulo; let i = $index) {
          <li class="paso" [attr.data-testid]="'paso-' + (i + 1)">
            <span class="marca" aria-hidden="true">
              <ng-icon [name]="paso.icono" size="22" strokeWidth="1.5" />
              <span class="numero">{{ i + 1 }}</span>
            </span>
            <div>
              <h3>{{ paso.titulo }}</h3>
              <p>{{ paso.texto }}</p>
            </div>
          </li>
        }
      </ol>
      <a class="mas" routerLink="/infracciones/transparencia" data-testid="lnk-transparencia-inicio">
        Conoce en detalle qué pasa con tu foto <ng-icon name="lucideArrowRight" size="20" strokeWidth="1.5" aria-hidden="true" />
      </a>
    </section>
  `,
  styles: `
    :host { display: block; }
    .como { display: grid; gap: var(--qx-space-3); }
    h2, h3, p { margin: 0; }
    .bajada { max-width: 56ch; color: var(--qx-text-muted); }
    .pasos { position: relative; list-style: none; margin: var(--qx-space-3) 0 0; padding: 0; display: grid; gap: var(--qx-space-5); }
    /* El trazo que une los pasos: redondo y en el acento, como los trazos del símbolo */
    .pasos::before {
      content: ''; position: absolute; left: 23px; top: 24px; bottom: 24px; width: 3px; border-radius: 3px;
      background: linear-gradient(var(--qx-text-link), color-mix(in srgb, var(--qx-text-link) 25%, transparent));
    }
    .paso { position: relative; display: flex; gap: var(--qx-space-4); align-items: flex-start; }
    .marca {
      position: relative; flex: none; display: grid; place-items: center; width: 48px; height: 48px; border-radius: 50%;
      background: var(--qx-bg); color: var(--qx-text-link); box-shadow: inset 0 0 0 2px var(--qx-text-link);
    }
    .numero {
      position: absolute; right: -6px; bottom: -4px; display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%;
      background: var(--qx-text-link); color: var(--qx-bg); font: var(--qx-weight-bold) var(--qx-size-xs) / 1 var(--qx-font);
    }
    h3 { font-size: var(--qx-size-body); line-height: var(--qx-lh-body); }
    .paso p { color: var(--qx-text-body); }
    .mas {
      display: inline-flex; align-items: center; gap: var(--qx-space-2); justify-self: start; min-height: var(--qx-tap-min);
      border-radius: var(--qx-radius); font-weight: var(--qx-weight-bold); text-decoration: none;
    }
    .mas ng-icon { transition: transform 150ms; }
    .mas:hover ng-icon { transform: translateX(4px); }
    @media (min-width: 960px) {
      .pasos { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--qx-space-5); }
      .pasos::before { left: 24px; right: 12%; top: 23px; bottom: auto; width: auto; height: 3px; background: linear-gradient(90deg, var(--qx-text-link), color-mix(in srgb, var(--qx-text-link) 25%, transparent)); }
      .paso { flex-direction: column; }
    }
  `,
})
export class PasosPortadaComponent {
  protected readonly pasos = PASOS_PORTADA;
}
