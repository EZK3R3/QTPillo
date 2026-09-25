import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import { ETIQUETAS_PROCEDENCIA, type FilaInformativa, type FilaParidad, type ProcedenciaVista } from './galeria.logica';

const TONOS: Readonly<Record<ProcedenciaVista, string>> = {
  camara: 'success',
  exif_archivo: 'success',
  gps_dispositivo: 'info',
  generado: 'warning',
  manual: 'manual',
  ausente: 'neutral',
};

/**
 * Panel «Lo que trae tu foto» (paridad de metadatos, DA-61): los mismos datos que registra una captura en vivo, lo que
 * se enviará y de dónde sale cada uno —«Del archivo», «Del dispositivo», «Generado», «Escrito por ti» o «No
 * disponible»— junto a cómo los obtiene la cámara en vivo. Arriba, cuántos venían en la foto. La exposición y el
 * software del archivo se muestran aparte, solo como información: no se envían. El texto de cada insignia es la señal;
 * el color solo la acompaña.
 */
@Component({
  selector: 'qx-paridad-metadatos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="paridad" data-testid="panel-paridad" aria-labelledby="titulo-paridad">
      <div class="cabeza">
        <h3 id="titulo-paridad">Lo que trae tu foto</h3>
        <p class="contador" data-testid="contador-paridad" [attr.data-presentes]="presentes()" [attr.data-total]="total()">
          {{ presentes() }} de {{ total() }} datos venían en la foto
        </p>
      </div>
      <div class="tabla" tabindex="0" role="region" aria-labelledby="titulo-paridad">
        <table>
          <caption class="qx-visually-hidden">Cada dato con lo que se enviará, de dónde sale y cómo lo obtiene una captura en vivo</caption>
          <thead>
            <tr>
              <th scope="col">Dato y lo que se enviará</th>
              <th scope="col">De dónde sale</th>
              <th scope="col">En una captura en vivo</th>
            </tr>
          </thead>
          <tbody>
            @for (f of filas(); track f.clave) {
              <tr data-testid="fila-paridad" [attr.data-campo]="f.clave" [attr.data-procedencia]="f.procedencia">
                <th scope="row"><span class="dato">{{ f.etiqueta }}</span><span class="valor">{{ f.valor ?? '—' }}</span></th>
                <td><span class="insignia" [attr.data-tono]="tono(f.procedencia)" data-testid="insignia-procedencia">{{ etiqueta(f.procedencia) }}</span></td>
                <td><span class="insignia" [attr.data-tono]="tono(f.en_vivo)">{{ etiqueta(f.en_vivo) }}</span></td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      @if (informativas().length) {
        <details class="informativas" data-testid="datos-informativos">
          <summary>Datos de la cámara que no se envían ({{ informativas().length }})</summary>
          <dl>
            @for (i of informativas(); track i.etiqueta) {
              <div>
                <dt>{{ i.etiqueta }}</dt>
                <dd>{{ i.valor }}</dd>
              </div>
            }
          </dl>
          <p class="nota">Solo informativos. El JPEG que se sube lleva únicamente fecha, ubicación, marca, modelo, orientación y el software de la aplicación.</p>
        </details>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .paridad { display: flex; flex-direction: column; gap: var(--qx-space-3); padding: var(--qx-space-4); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); background: var(--qx-bg); }
    .cabeza { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--qx-space-2); }
    h3 { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); color: var(--qx-text); }
    .contador { margin: 0; font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); color: var(--qx-text-muted); }
    .tabla { overflow-x: auto; border-radius: var(--qx-radius-sm); }
    .tabla:focus-visible { box-shadow: var(--qx-focus-ring); }
    table { width: 100%; border-collapse: collapse; font-size: var(--qx-size-sm); }
    th, td { padding: var(--qx-space-2) var(--qx-space-1); border-bottom: 1px solid var(--qx-border-soft); text-align: left; vertical-align: top; }
    thead th { font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); color: var(--qx-text-muted); }
    tbody th { font-weight: var(--qx-weight-regular); }
    .dato { display: block; font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .valor { display: block; color: var(--qx-text-body); overflow-wrap: anywhere; }
    .insignia { display: inline-block; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); font-size: var(--qx-size-xs); line-height: var(--qx-lh-xs); font-weight: var(--qx-weight-bold); white-space: nowrap; }
    [data-tono='success'] { background: var(--qx-success-bg); color: var(--qx-success); }
    [data-tono='info'] { background: var(--qx-info-bg); color: var(--qx-info); }
    [data-tono='warning'] { background: var(--qx-warning-bg); color: var(--qx-warning); }
    [data-tono='neutral'] { background: var(--qx-neutral-bg); color: var(--qx-neutral); }
    [data-tono='manual'] { background: var(--qx-bg-subtle); color: var(--qx-text-link); box-shadow: inset 0 0 0 1px var(--qx-text-link); }
    .informativas summary { min-height: var(--qx-tap-min); display: flex; align-items: center; cursor: pointer; font-weight: var(--qx-weight-bold); color: var(--qx-text-link); }
    .informativas summary:focus-visible { box-shadow: var(--qx-focus-ring); border-radius: var(--qx-radius-sm); }
    dl { display: grid; gap: var(--qx-space-1); margin: 0; }
    dl div { display: flex; justify-content: space-between; gap: var(--qx-space-3); font-size: var(--qx-size-sm); }
    dt { color: var(--qx-text-muted); }
    dd { margin: 0; color: var(--qx-text); font-weight: var(--qx-weight-bold); text-align: right; overflow-wrap: anywhere; }
    .nota { margin: var(--qx-space-2) 0 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
  `,
})
export class ParidadMetadatosComponent {
  readonly filas = input.required<readonly FilaParidad[]>();
  readonly informativas = input<readonly FilaInformativa[]>([]);
  /** Datos del panel que venían en el archivo (`datosDelArchivo`). */
  readonly presentes = input(0);
  readonly total = input(6);

  protected etiqueta(p: ProcedenciaVista): string {
    return ETIQUETAS_PROCEDENCIA[p];
  }

  protected tono(p: ProcedenciaVista): string {
    return TONOS[p];
  }
}
