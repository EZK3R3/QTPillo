import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { HashComponent } from '../../../compartido/ui/hash.component';
import type { EvidenciaOriginal, ReporteExpediente } from '../servicios/expediente.service';
import { ETIQUETA_PROCEDENCIA, TONO_PROCEDENCIA, filasCaptura, huellaEvidencia } from './captura.logica';
import { evidenciaPrincipal } from './vehiculo.logica';

/**
 * Metadatos de la captura con procedencia (T14): cada dato con de dónde salió (sensor, archivo, dispositivo,
 * generado o escrito por la persona), lo completado por la PWA marcado como aviso, y la huella SHA-256 de cada
 * original (servidor frente a la que declaró el teléfono).
 */
@Component({
  selector: 'qx-metadatos-captura',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HashComponent],
  host: { 'data-testid': 'metadatos-captura' },
  template: `
    @if (!reporte().metadatos) {
      <p class="nota" data-testid="captura-sin-metadatos">
        Este reporte no declaró metadatos de captura (integración o ingesta anterior al contrato): la procedencia de cada dato no se conoce.
      </p>
    }
    <table>
      <caption class="qx-visually-hidden">Metadatos de la captura y su procedencia</caption>
      <thead><tr><th scope="col">Dato</th><th scope="col">Valor</th><th scope="col">Procedencia</th></tr></thead>
      <tbody>
        @for (f of filas(); track f.clave) {
          <tr data-testid="fila-captura" [attr.data-campo]="f.clave" [attr.data-procedencia]="f.procedencia" [attr.data-alerta]="f.alerta ? 'true' : null">
            <th scope="row">{{ f.etiqueta }}</th>
            <td>
              {{ f.valor }}
              @if (f.nota) {
                <span class="nota-fila">{{ f.nota }}</span>
              }
            </td>
            <td>
              @if (f.procedencia; as p) {
                <span class="insignia" [attr.data-tono]="tono[p]" data-testid="insignia-procedencia">{{ etiqueta[p] }}</span>
              }
            </td>
          </tr>
        }
      </tbody>
    </table>
    <h3 class="sub">Huella SHA-256 de los originales</h3>
    <ul class="huellas" aria-label="Integridad de los originales">
      @for (h of huellas(); track h.id) {
        <li data-testid="huella-evidencia" [attr.data-estado]="h.estado">
          <span class="orden">Evidencia {{ h.orden }}</span>
          <span>Servidor <qx-hash [valor]="h.servidor" etiqueta="huella SHA-256 del servidor" [copiable]="false" /></span>
          @if (h.cliente) {
            <span>Teléfono <qx-hash [valor]="h.cliente" etiqueta="huella SHA-256 del teléfono" [copiable]="false" /></span>
          }
          <span class="estado">{{ h.texto }}</span>
        </li>
      }
    </ul>
  `,
  styles: `
    :host { display: block; font-size: var(--qx-size-sm); }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 6px var(--qx-space-1); border-bottom: 1px solid var(--qx-border-soft); text-align: left; vertical-align: top; }
    thead th { font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    tbody th { width: 28%; font-weight: var(--qx-weight-regular); color: var(--qx-text-muted); }
    td { color: var(--qx-text); }
    tr[data-alerta] td:first-of-type { box-shadow: inset 3px 0 0 var(--qx-warning-fill); padding-left: var(--qx-space-2); }
    .nota-fila { display: block; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    tr[data-alerta] .nota-fila { color: var(--qx-warning); }
    .insignia { display: inline-block; padding: 1px var(--qx-space-2); border-radius: var(--qx-radius-pill); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); white-space: nowrap; }
    [data-tono='success'] { background: var(--qx-success-bg); color: var(--qx-success); }
    [data-tono='info'] { background: var(--qx-info-bg); color: var(--qx-info); }
    [data-tono='warning'] { background: var(--qx-warning-bg); color: var(--qx-warning); }
    [data-tono='neutral'] { background: var(--qx-neutral-bg); color: var(--qx-neutral); }
    [data-tono='manual'] { background: var(--qx-bg-subtle); color: var(--qx-text-link); box-shadow: inset 0 0 0 1px var(--qx-text-link); }
    .nota { margin: 0 0 var(--qx-space-2); color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .sub { margin: var(--qx-space-3) 0 var(--qx-space-1); font-size: var(--qx-size-sm); }
    .huellas { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--qx-space-1); }
    .huellas li { display: flex; flex-wrap: wrap; align-items: center; gap: 4px var(--qx-space-3); }
    .orden { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    [data-estado='coincide'] .estado { color: var(--qx-success); }
    [data-estado='no_coincide'] .estado { color: var(--qx-danger); font-weight: var(--qx-weight-bold); }
    [data-estado='sin_huella'] .estado { color: var(--qx-text-muted); }
  `,
})
export class MetadatosCapturaComponent {
  readonly reporte = input.required<ReporteExpediente>();
  readonly originales = input.required<readonly EvidenciaOriginal[]>();

  protected readonly etiqueta = ETIQUETA_PROCEDENCIA;
  protected readonly tono = TONO_PROCEDENCIA;
  protected readonly filas = computed(() => filasCaptura(this.reporte(), evidenciaPrincipal(this.originales())));
  protected readonly huellas = computed(() => this.originales().map((o) => ({ id: o.id, orden: o.orden, ...huellaEvidencia(o) })));
}
