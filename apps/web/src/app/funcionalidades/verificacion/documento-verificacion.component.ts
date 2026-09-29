import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';

import { IsologoComponent } from '../../compartido/ui/isologo.component';
import { LogoComponent } from '../../compartido/ui/logo.component';
import { CONTEXTO_VERIFICACION } from './contexto-verificacion';

/**
 * Hoja de documento oficial de `/verificar/:expediente` (§8.3, §6.2): franja superior con el símbolo de QTPillo
 * centrado y línea divisoria, contenido a `--qx-container-narrow` y franja inferior con el logo completo y la
 * mención del operador, Quipux. Sin navegación ni menú; solo el enlace de salida abajo («Ir a QTPillo» en la
 * verificación pública; el de `CONTEXTO_VERIFICACION` dentro de otra interfaz, donde la hoja va incrustada sin alto de
 * página propio).
 */
@Component({
  selector: 'qx-documento-verificacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IsologoComponent, LogoComponent],
  host: { '[class.incrustado]': 'contexto.incrustado' },
  template: `
    <header class="franja superior" data-testid="franja-superior">
      <div class="qx-container-narrow linea">
        <qx-isologo variante="marca" [tamano]="72" etiqueta="QTPillo" />
      </div>
    </header>

    <!-- El <main id="contenido"> lo pone el layout raíz: aquí no se anida otro. -->
    <div class="qx-container-narrow cuerpo" data-testid="cuerpo-documento" [attr.aria-busy]="ocupado() ? 'true' : null">
      <ng-content />
    </div>

    <footer class="franja inferior" data-testid="franja-inferior">
      <div class="qx-container-narrow linea">
        <span class="firma">
          <qx-logo variante="marca" [alto]="24" />
          <span class="operador">Un producto de Quipux</span>
        </span>
        <a [routerLink]="contexto.salida.ruta" class="ir" data-testid="lnk-ir-qtpillo">{{ contexto.salida.etiqueta }}</a>
      </div>
    </footer>
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 100dvh; background: var(--qx-bg); }
    .linea { display: flex; align-items: center; }
    .superior .linea { justify-content: center; padding-block: var(--qx-space-4); border-bottom: 1px solid var(--qx-border); }
    .firma { display: inline-flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-2) var(--qx-space-3); }
    .operador { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .cuerpo { flex: 1; padding-block: var(--qx-space-6) var(--qx-space-7); }
    .inferior .linea { flex-wrap: wrap; justify-content: space-between; gap: var(--qx-space-3); padding-block: var(--qx-space-4); border-top: 1px solid var(--qx-border); }
    .ir { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
    :host(.incrustado) { min-height: 0; border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
    @media print {
      :host, :host(.incrustado) { min-height: 0; border: 0; }
      .ir { display: none; }
      .cuerpo { padding-block: var(--qx-space-4); }
    }
  `,
})
export class DocumentoVerificacionComponent {
  protected readonly contexto = inject(CONTEXTO_VERIFICACION);

  /** Contenido en carga: `aria-busy` en el `<main>`. */
  readonly ocupado = input(false);
}
