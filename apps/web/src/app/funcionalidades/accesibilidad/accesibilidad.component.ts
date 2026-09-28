import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

import { PanelAccesibilidadComponent } from '../../compartido/accesibilidad/panel-accesibilidad.component';
import { DocumentoLegalComponent } from '../../compartido/ui/documento-legal.component';
import { EncabezadoPaginaComponent } from '../../compartido/ui/encabezado-pagina.component';
import { DECLARACION_ACCESIBILIDAD } from './contenido/declaracion';

/** Páginas que la declaración menciona y que no se pueden enlazar desde el texto (`qx-markdown` solo enlaza `https://`). */
const RELACIONADAS = [
  { ruta: '/como-funciona', etiqueta: 'Cómo funciona, en lectura fácil', testid: 'lnk-como-funciona' },
  { ruta: '/mapa-del-sitio', etiqueta: 'Mapa del sitio', testid: 'lnk-mapa-sitio' },
  { ruta: '/contacto', etiqueta: 'Atención a la ciudadanía', testid: 'lnk-contacto' },
] as const;

/**
 * `/accesibilidad`: la declaración de accesibilidad (`qx-documento-legal`, texto de `contenido/declaracion.ts`) con los
 * ajustes de accesibilidad incrustados antes del documento, para cambiarlos aquí mismo, y los enlaces a las páginas que
 * la declaración menciona. Pública, sin sesión; solo en `portal` y `todo`.
 */
@Component({
  selector: 'qx-declaracion-accesibilidad',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, EncabezadoPaginaComponent, DocumentoLegalComponent, PanelAccesibilidadComponent],
  template: `
    <div class="qx-container-narrow" data-testid="pantalla-accesibilidad">
      <qx-encabezado-pagina
        [titulo]="declaracion.titulo"
        bajada="Qué hacemos para que QTPillo se pueda usar sin barreras y cómo nos avisas si encuentras una."
      />

      <section class="ajustes" aria-labelledby="titulo-ajustes" data-testid="ajustes-accesibilidad">
        <h2 id="titulo-ajustes">Tus ajustes</h2>
        <qx-panel-accesibilidad [incrustado]="true" />
      </section>

      <qx-documento-legal [documento]="declaracion">
        <section aria-labelledby="titulo-relacionadas" data-testid="accesibilidad-relacionadas">
          <h2 id="titulo-relacionadas">Páginas relacionadas</h2>
          <ul>
            @for (pagina of relacionadas; track pagina.ruta) {
              <li><a [routerLink]="pagina.ruta" [attr.data-testid]="pagina.testid">{{ pagina.etiqueta }}</a></li>
            }
          </ul>
        </section>
      </qx-documento-legal>
    </div>
  `,
  styles: `
    .ajustes {
      margin-bottom: var(--qx-space-6); padding: var(--qx-space-4) var(--qx-space-5);
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); background: var(--qx-bg-subtle);
    }
    h2 { margin: 0 0 var(--qx-space-3); font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    ul { margin: 0; padding-left: var(--qx-space-5); }
    li a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); }
  `,
})
export class AccesibilidadComponent {
  protected readonly declaracion = DECLARACION_ACCESIBILIDAD;
  protected readonly relacionadas = RELACIONADAS;
}
