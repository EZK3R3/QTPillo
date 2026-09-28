import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

import { DocumentoLegalComponent } from '../../compartido/ui/documento-legal.component';
import { EncabezadoPaginaComponent } from '../../compartido/ui/encabezado-pagina.component';
import type { Miga } from '../../compartido/ui/encabezado-pagina.logica';
import { DOCUMENTO } from './contenido/politica-privacidad';

/**
 * `/privacidad/politica` (R2.9, R2.12): Política de tratamiento de datos personales con `qx-documento-legal` (versión,
 * vigencia, huella SHA-256 del texto exacto, «Lo esencial», índice e «Imprimir»). Su versión es la que registra cada
 * decisión sobre la medición anónima. Los enlaces internos van en «Documentos relacionados», fuera del markdown.
 */
@Component({
  selector: 'qx-politica-privacidad',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DocumentoLegalComponent, EncabezadoPaginaComponent],
  template: `
    <div class="qx-container-narrow" data-testid="pantalla-privacidad-politica">
      <qx-encabezado-pagina
        [titulo]="documento.titulo"
        bajada="Cómo tratamos tus datos personales, para qué y cómo ejerces tus derechos."
        [migas]="migas"
      />
      <qx-documento-legal [documento]="documento">
        <section class="relacionados" aria-labelledby="politica-privacidad--relacionados" data-testid="documentos-relacionados">
          <h2 id="politica-privacidad--relacionados">Documentos relacionados</h2>
          <ul>
            <li><a routerLink="/privacidad" data-testid="relacionado-centro-privacidad">Centro de privacidad</a></li>
            <li><a routerLink="/terminos" data-testid="relacionado-terminos">Términos y condiciones de uso</a></li>
            <li><a routerLink="/derechos-de-autor" data-testid="relacionado-derechos-autor">Política de derechos de autor y autorización de uso</a></li>
            <li><a routerLink="/contacto" data-testid="relacionado-contacto">Atención a la ciudadanía</a></li>
          </ul>
        </section>
      </qx-documento-legal>
    </div>
  `,
  styles: `
    .relacionados h2 { margin: 0 0 var(--qx-space-2); font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    .relacionados ul { display: grid; margin: 0; padding: 0; list-style: none; }
    .relacionados a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); }
    @media print { .relacionados { display: none; } }
  `,
})
export class PoliticaComponent {
  protected readonly documento = DOCUMENTO;
  protected readonly migas: readonly Miga[] = [{ etiqueta: 'Centro de privacidad', ruta: '/privacidad' }];
}
