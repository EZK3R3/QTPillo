import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { Fuente } from '@contratos/generated/ts/territorios_geojson.v1';

import { NOTA_MODIFICACIONES, URL_LICENCIA } from './mapa-territorial.logica';

/**
 * Atribución al pie del mapa (MT-69): cada fuente de `meta.fuentes` con su texto de atribución (el que pide quien publica
 * el dato, tal como llega de la base), conjunto, licencia enlazada a su texto legal y fecha de consulta, la nota
 * de modificaciones y la licencia del conjunto derivado con su enlace (GeoMedellín CC BY-SA 4.0 obliga a compartir igual;
 * DANE es CC BY 4.0). Los enlaces son navegación normal: no cargan recursos ni tocan la CSP.
 */
@Component({
  selector: 'qx-atribucion-mapa',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <footer class="atribucion" data-testid="atribucion-mapa">
      <p>
        <span class="rotulo">Límites territoriales:</span>
        @for (f of fuentes(); track f.codigo; let ultimo = $last) {
          <a [href]="f.url" target="_blank" rel="noopener noreferrer" [attr.data-testid]="'fuente-' + f.codigo">{{ f.atribucion }}</a>
          · {{ f.conjunto }} (@if (url(f.licencia); as enlace) {<a [href]="enlace" target="_blank" rel="noopener noreferrer license" [attr.data-testid]="'licencia-fuente-' + f.codigo">{{ f.licencia }}</a>} @else {<span>{{ f.licencia }}</span>}, consultado el {{ f.consultado_en }}){{ ultimo ? '.' : ';' }}
        }
      </p>
      <p data-testid="nota-modificaciones">{{ nota }}</p>
      <p>
        Conjunto derivado bajo
        @if (urlLicencia(); as url) {
          <a [href]="url" target="_blank" rel="noopener noreferrer license" data-testid="licencia-conjunto">{{ licencia() }}</a>.
        } @else {
          <span data-testid="licencia-conjunto">{{ licencia() }}</span>.
        }
        Sin mapa base ni teselas de terceros.
      </p>
    </footer>
  `,
  styles: `
    :host { display: block; }
    .atribucion { display: grid; gap: 2px; }
    .atribucion p { margin: 0; font-size: var(--qx-size-xs); line-height: var(--qx-lh-xs); color: var(--qx-text-muted); }
    .rotulo { font-weight: var(--qx-weight-bold); }
    a { color: var(--qx-text-link); }
  `,
})
export class AtribucionMapaComponent {
  readonly fuentes = input.required<readonly Fuente[]>();
  readonly licencia = input.required<string>();

  protected readonly nota = NOTA_MODIFICACIONES;
  protected readonly urlLicencia = computed(() => this.url(this.licencia()));

  protected url(licencia: string): string | null {
    return URL_LICENCIA[licencia] ?? null;
  }
}
