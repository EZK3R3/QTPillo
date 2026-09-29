import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideX } from '@ng-icons/lucide';

import { HashComponent } from '../../compartido/ui/hash.component';
import { EtiquetaEnumComponent } from './etiqueta-enum.component';
import { ETIQUETA_TIPO_EVIDENCIA, etiquetar, formatearTamano, type EvidenciaVerificada } from './verificacion.logica';

/**
 * Evidencias registradas: tipo y orden, huella SHA-256 del servidor (referencia, no prueba), tamaño y
 * el resultado de la comparación con lo informado por el dispositivo: «coincide», «no coincide» o
 * «sin comparación disponible» (nunca la ausencia como coincidencia). Las purgadas conservan la
 * huella. Nunca hay imagen.
 */
@Component({
  selector: 'qx-evidencias-publicas',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, HashComponent, EtiquetaEnumComponent],
  viewProviders: [provideIcons({ lucideCheck, lucideX })],
  template: `
    <section class="bloque" aria-labelledby="titulo-evidencias" data-testid="evidencias-publicas">
      <h2 id="titulo-evidencias">Evidencias registradas <span class="conteo" data-testid="evidencias-conteo">{{ evidencias().length }}</span></h2>
      @if (evidencias().length) {
        <div class="desplazable" role="region" aria-labelledby="titulo-evidencias" tabindex="0">
          <table>
            <thead>
              <tr>
                <th scope="col">Tipo</th>
                <th scope="col">Huella SHA-256</th>
                <th scope="col" class="num">Tamaño</th>
                <th scope="col">Comprobación</th>
              </tr>
            </thead>
            <tbody>
              @for (e of evidencias(); track e.id) {
                <tr data-testid="evidencia-publica" [attr.data-tipo]="e.tipo">
                  <td class="tipo"><qx-etiqueta-enum [etiqueta]="tipo(e.tipo)" /> <span class="orden">#{{ e.orden }}</span></td>
                  <td><qx-hash [valor]="e.sha256" etiqueta="huella SHA-256 de la evidencia" /></td>
                  <td class="num">{{ tamano(e.tamano_bytes) }}</td>
                  <td class="comprobacion">
                    @if (e.hash_cliente_coincide === true) {
                      <span class="coincide" data-testid="huella-coincide">
                        <ng-icon name="lucideCheck" size="18" strokeWidth="1.5" aria-hidden="true" />Coincide con lo informado por el dispositivo
                      </span>
                    } @else if (e.hash_cliente_coincide === false) {
                      <span class="no-coincide" data-testid="huella-no-coincide">
                        <ng-icon name="lucideX" size="18" strokeWidth="1.5" aria-hidden="true" />No coincide con lo informado por el dispositivo
                      </span>
                    } @else {
                      <span class="sin-dato" data-testid="huella-sin-comparar">Sin comparación disponible</span>
                    }
                    @if (e.purgada) {
                      <span class="purgada" data-testid="evidencia-purgada">Archivo eliminado por retención, huella conservada</span>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else {
        <p class="vacio">Este expediente todavía no tiene evidencias registradas.</p>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .conteo { font-family: var(--qx-font-mono); font-size: var(--qx-size-body); color: var(--qx-text-muted); margin-left: var(--qx-space-2); }
    .desplazable { overflow-x: auto; border-radius: var(--qx-radius); }
    table { width: 100%; border-collapse: collapse; font-size: var(--qx-size-sm); }
    th { text-align: left; font-weight: var(--qx-weight-bold); color: var(--qx-text-muted); padding: var(--qx-space-2); border-bottom: 1px solid var(--qx-border); white-space: nowrap; }
    td { padding: var(--qx-space-1) var(--qx-space-2); border-bottom: 1px solid var(--qx-border-soft); vertical-align: middle; color: var(--qx-text-body); }
    .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .tipo { white-space: nowrap; color: var(--qx-text); }
    .orden { font-family: var(--qx-font-mono); color: var(--qx-text-muted); }
    .comprobacion { min-width: 18ch; }
    .comprobacion span { display: flex; align-items: center; gap: var(--qx-space-1); }
    .coincide { color: var(--qx-success); }
    .no-coincide { color: var(--qx-danger); }
    .sin-dato { color: var(--qx-text-muted); }
    .purgada { color: var(--qx-text-muted); }
    .vacio { color: var(--qx-text-muted); }
  `,
})
export class EvidenciasPublicasComponent {
  readonly evidencias = input.required<readonly EvidenciaVerificada[]>();

  protected readonly tamano = formatearTamano;

  protected tipo(valor: string) {
    return etiquetar(ETIQUETA_TIPO_EVIDENCIA, valor);
  }
}
