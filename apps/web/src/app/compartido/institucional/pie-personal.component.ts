import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';

import { SUPERFICIE, URL_PORTAL } from '../superficie/superficie-activa';
import { VERSION_WEB, lineaVersion } from './contacto-institucional.logica';
import { enlacesPiePersonal } from './rutas-publicas';

/**
 * Pie de la interfaz del backoffice: los documentos legales del portal ciudadano (términos, política de privacidad,
 * derechos de autor y accesibilidad) y la versión. En `todo` son enlaces del router; en la superficie `backoffice`
 * abren `PUBLIC_PORTAL_URL` en otra pestaña y, sin esa variable, el pie no pinta nada. Nada ciudadano más: ni canales
 * de atención ni franja de emergencias. `AppComponent` lo carga con `@defer (on viewport)`.
 */
@Component({
  selector: 'qx-pie-personal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    @if (enlaces.length > 0) {
      <div class="qx-container pie-personal" data-testid="pie-personal">
        <p class="titulo" id="pie-personal-titulo">Documentos del portal ciudadano</p>
        <ul aria-labelledby="pie-personal-titulo">
          @for (enlace of enlaces; track enlace.ruta) {
            <li>
              @if (enlace.href) {
                <a [href]="enlace.href" target="_blank" rel="noopener noreferrer" [attr.data-testid]="enlace.testid"
                  >{{ enlace.etiqueta }}<span class="qx-visually-hidden"> (abre en otra pestaña)</span></a
                >
              } @else {
                <a [routerLink]="enlace.ruta" [attr.data-testid]="enlace.testid">{{ enlace.etiqueta }}</a>
              }
            </li>
          }
        </ul>
        <p class="version" data-testid="pie-personal-version">QTPillo · {{ version }}</p>
      </div>
    }
  `,
  styles: `
    :host { display: block; }
    /* Abajo queda el hueco del lanzador del asistente (56 px, fijo abajo a la derecha): el último enlace nunca queda debajo. */
    .pie-personal {
      display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-1) var(--qx-space-4);
      padding-block: var(--qx-space-2) calc(var(--qx-space-4) + 56px + var(--qx-space-5));
    }
    .titulo, .version { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    ul { display: flex; flex-wrap: wrap; gap: 0 var(--qx-space-4); list-style: none; margin: 0; padding: 0; }
    a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); min-width: var(--qx-tap-min); }
  `,
})
export class PiePersonalComponent {
  protected readonly enlaces = enlacesPiePersonal(inject(SUPERFICIE), inject(URL_PORTAL));
  protected readonly version = lineaVersion(VERSION_WEB, new Date());
}
