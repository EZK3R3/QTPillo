import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

import { DocumentoLegalComponent } from '../../compartido/ui/documento-legal.component';
import { EncabezadoPaginaComponent } from '../../compartido/ui/encabezado-pagina.component';
import { DOCUMENTO } from './contenido/derechos-autor';

/**
 * `/derechos-de-autor` (R2.11, R2.12): Política de derechos de autor y autorización de uso con `qx-documento-legal`
 * (versión, vigencia, huella SHA-256 del texto exacto, «Lo esencial», índice e «Imprimir»). Los enlaces internos van en
 * «Documentos relacionados», fuera del markdown.
 */
@Component({
  selector: 'qx-derechos-autor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DocumentoLegalComponent, EncabezadoPaginaComponent],
  template: `
    <div class="qx-container-narrow" data-testid="pantalla-derechos-de-autor">
      <qx-encabezado-pagina
        [titulo]="documento.titulo"
        bajada="A quién pertenecen el código, la marca, los íconos y las fuentes, y cómo se usan las fotos y las cifras."
      />
      <qx-documento-legal [documento]="documento">
        <section class="relacionados" aria-labelledby="derechos-autor--relacionados" data-testid="documentos-relacionados">
          <h2 id="derechos-autor--relacionados">Documentos relacionados</h2>
          <ul>
            <li><a routerLink="/terminos" data-testid="relacionado-terminos">Términos y condiciones de uso</a></li>
            <li><a routerLink="/privacidad/politica" data-testid="relacionado-politica">Política de tratamiento de datos personales</a></li>
            <li><a routerLink="/transparencia" data-testid="relacionado-cifras">Cifras públicas de QTPillo</a></li>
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
export class DerechosAutorComponent {
  protected readonly documento = DOCUMENTO;
}
