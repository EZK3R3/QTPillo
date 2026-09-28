import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

import { DocumentoLegalComponent } from '../../compartido/ui/documento-legal.component';
import { EncabezadoPaginaComponent } from '../../compartido/ui/encabezado-pagina.component';
import { DOCUMENTO } from './contenido/terminos';

/**
 * `/terminos` (R2.10, R2.12): Términos y condiciones de uso con `qx-documento-legal` (versión, vigencia, huella SHA-256
 * del texto exacto, «Lo esencial», índice e «Imprimir»). Los enlaces internos van en «Documentos relacionados», fuera del
 * markdown, que solo enlaza `https://`.
 */
@Component({
  selector: 'qx-terminos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DocumentoLegalComponent, EncabezadoPaginaComponent],
  template: `
    <div class="qx-container-narrow" data-testid="pantalla-terminos">
      <qx-encabezado-pagina
        [titulo]="documento.titulo"
        bajada="Las reglas de uso de QTPillo: qué puedes esperar del servicio y qué se espera de ti."
      />
      <qx-documento-legal [documento]="documento">
        <section class="relacionados" aria-labelledby="terminos--relacionados" data-testid="documentos-relacionados">
          <h2 id="terminos--relacionados">Documentos relacionados</h2>
          <ul>
            <li><a routerLink="/privacidad/politica" data-testid="relacionado-politica">Política de tratamiento de datos personales</a></li>
            <li><a routerLink="/derechos-de-autor" data-testid="relacionado-derechos-autor">Política de derechos de autor y autorización de uso</a></li>
            <li><a routerLink="/privacidad" data-testid="relacionado-centro-privacidad">Centro de privacidad</a></li>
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
export class TerminosComponent {
  protected readonly documento = DOCUMENTO;
}
