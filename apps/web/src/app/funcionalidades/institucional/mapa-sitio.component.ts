import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';

import { gruposMapaSitio, testidRuta } from '../../compartido/institucional/rutas-publicas';
import { EncabezadoPaginaComponent } from '../../compartido/ui/encabezado-pagina.component';

/**
 * `/mapa-del-sitio`: todas las páginas públicas por grupo, generadas de `RUTAS_PUBLICAS` (la misma lista del pie y de
 * la hoja «Más»), cada una una sola vez. La página actual lleva `aria-current="page"`.
 */
@Component({
  selector: 'qx-mapa-sitio',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RouterLinkActive, EncabezadoPaginaComponent],
  template: `
    <div class="qx-container-narrow" data-testid="pantalla-mapa-del-sitio">
      <qx-encabezado-pagina titulo="Mapa del sitio" bajada="Todas las páginas públicas de QTPillo en un solo lugar." />
      <div class="grupos">
        @for (g of grupos; track g.grupo) {
          <section [attr.aria-labelledby]="'mapa-titulo-' + g.grupo" [attr.data-testid]="'mapa-grupo-' + g.grupo">
            <h2 [id]="'mapa-titulo-' + g.grupo">{{ g.titulo }}</h2>
            <ul>
              @for (r of g.rutas; track r.ruta) {
                <li>
                  <a
                    [routerLink]="r.ruta"
                    routerLinkActive="activa"
                    ariaCurrentWhenActive="page"
                    [routerLinkActiveOptions]="{ exact: true }"
                    [attr.data-testid]="'mapa-' + testid(r.ruta)"
                    >{{ r.etiqueta }}</a
                  >
                </li>
              }
            </ul>
          </section>
        }
      </div>
    </div>
  `,
  styles: `
    :host { display: block; }
    .grupos { display: grid; gap: var(--qx-space-5); }
    h2 { margin: 0 0 var(--qx-space-2); font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    ul { list-style: none; margin: 0; padding: 0; }
    a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); min-width: var(--qx-tap-min); }
    a.activa { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    @media (min-width: 768px) {
      .grupos { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
  `,
})
export class MapaSitioComponent {
  protected readonly grupos = gruposMapaSitio();
  protected readonly testid = testidRuta;
}
