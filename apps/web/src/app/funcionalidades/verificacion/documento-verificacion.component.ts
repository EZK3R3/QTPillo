import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';

import { IsologoComponent } from '../../compartido/ui/isologo.component';
import { CONTEXTO_VERIFICACION } from './contexto-verificacion';

/**
 * Hoja de documento oficial de `/verificar/:expediente` (§8.3, §6.2): franja superior con el isologo
 * centrado y línea divisoria, contenido a `--qx-container-narrow` y franja inferior con el logo
 * completo. Sin navegación ni menú; solo el enlace de salida abajo («Ir a QTPillo» en la verificación pública; el
 * de `CONTEXTO_VERIFICACION` dentro de otra interfaz, donde la hoja va incrustada sin alto de página propio).
 */
@Component({
  selector: 'qx-documento-verificacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IsologoComponent],
  host: { '[class.incrustado]': 'contexto.incrustado' },
  template: `
    <header class="franja superior" data-testid="franja-superior">
      <div class="qx-container-narrow linea">
        <span class="contenedor-logo">
          <qx-isologo variante="marca" [tamano]="48" etiqueta="Quipux" />
        </span>
      </div>
    </header>

    <!-- El <main id="contenido"> lo pone el layout raíz: aquí no se anida otro. -->
    <div class="qx-container-narrow cuerpo" data-testid="cuerpo-documento" [attr.aria-busy]="ocupado() ? 'true' : null">
      <ng-content />
    </div>

    <footer class="franja inferior" data-testid="franja-inferior">
      <div class="qx-container-narrow linea">
        <span class="logo-completo" role="img" aria-label="Quipux">
          <qx-isologo variante="marca" [tamano]="40" etiqueta="" />
          <!-- Wordmark PROVISIONAL (mismo tratamiento que la cabecera de la app) -->
          <span class="wordmark" aria-hidden="true">QUIPUX</span>
        </span>
        <a [routerLink]="contexto.salida.ruta" class="ir" data-testid="lnk-ir-qtpillo">{{ contexto.salida.etiqueta }}</a>
      </div>
    </footer>
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 100dvh; background: var(--qx-bg); }
    .linea { display: flex; align-items: center; }
    .superior .linea { justify-content: center; padding-block: var(--qx-space-4); border-bottom: 1px solid var(--qx-border); }
    .contenedor-logo, .logo-completo { display: inline-flex; align-items: center; gap: var(--qx-space-2); padding: var(--qx-space-2); border-radius: var(--qx-radius); background: var(--qx-logo-bg); }
    .cuerpo { flex: 1; padding-block: var(--qx-space-6) var(--qx-space-7); }
    .inferior .linea { flex-wrap: wrap; justify-content: space-between; gap: var(--qx-space-3); padding-block: var(--qx-space-4); border-top: 1px solid var(--qx-border); }
    .wordmark { font: var(--qx-weight-bold) 18px / 1 var(--qx-font); letter-spacing: 0.18em; color: var(--qx-logo-ink); }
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
