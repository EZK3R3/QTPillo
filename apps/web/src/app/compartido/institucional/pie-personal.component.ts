import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';

import { SUPERFICIE, URL_PORTAL } from '../superficie/superficie-activa';
import { VERSION_WEB, lineaVersion } from './contacto-institucional.logica';
import { enlacesPiePersonal } from './rutas-publicas';

/**
 * Pie de la interfaz del backoffice: los documentos legales del portal ciudadano (términos, política de privacidad,
 * derechos de autor y accesibilidad) y la versión, agrupados en una sola banda compacta. En `todo` son enlaces del
 * router; en la superficie `backoffice` abren `PUBLIC_PORTAL_URL` en otra pestaña y, sin esa variable, el pie no pinta
 * nada. Nada ciudadano más: ni canales de atención ni franja de emergencias. `AppComponent` lo carga con
 * `@defer (on viewport)`.
 *
 * `conAsistente` (lo alimenta `mostrarAsistente` del shell) reserva bajo la banda el hueco del lanzador flotante
 * (`qx-asistente-lanzador`, 56 px fijo abajo a la derecha) para que ningún enlace quede debajo del botón; sin el
 * asistente en pantalla la banda queda compacta. El área táctil de los enlaces no se reduce (`--qx-tap-min`) y la
 * banda salta a una segunda línea en pantallas estrechas (`flex-wrap`).
 */
@Component({
  selector: 'qx-pie-personal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    @if (enlaces.length > 0) {
      <div class="qx-container pie-personal" [class.con-asistente]="conAsistente()" data-testid="pie-personal">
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
    /* Una sola banda: documentos, enlaces y versión en la misma fila, con las separaciones verticales mínimas. */
    .pie-personal {
      display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-1) var(--qx-space-4);
      padding-block: var(--qx-space-1) var(--qx-space-2);
    }
    /* Con el asistente en pantalla, la banda reserva su hueco (56 px) más la separación inferior (--qx-space-5). */
    .pie-personal.con-asistente { padding-block-end: calc(var(--qx-space-2) + 56px + var(--qx-space-5)); }
    .titulo, .version { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    ul { display: flex; flex-wrap: wrap; gap: 0 var(--qx-space-4); list-style: none; margin: 0; padding: 0; }
    a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); min-width: var(--qx-tap-min); }
    @media (max-width: 767px) {
      /* En móvil el lanzador sube por encima de la barra de navegación inferior: la reserva recoge ese desplazamiento. */
      .pie-personal.con-asistente {
        padding-block-end: calc(
          var(--qx-space-2) + var(--qx-tap-min) + 2 * var(--qx-space-1) + 1px + env(safe-area-inset-bottom, 0px) +
            var(--qx-space-2)
        );
      }
    }
  `,
})
export class PiePersonalComponent {
  /** El shell indica si el lanzador del asistente está en pantalla; con él, la banda reserva su hueco. */
  readonly conAsistente = input(false);
  protected readonly enlaces = enlacesPiePersonal(inject(SUPERFICIE), inject(URL_PORTAL));
  protected readonly version = lineaVersion(VERSION_WEB, new Date());
}
