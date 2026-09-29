import { LiveAnnouncer } from '@angular/cdk/a11y';
import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideDownload } from '@ng-icons/lucide';
import type { EstadisticasPublicasV1 } from '@contratos/generated/ts/estadisticas_publicas.v1';

import { formatearMomento } from '../../compartido/cifras/cifras.logica';
import { CITA_DATOS, CONDICIONES_REUTILIZACION, NOTA_DATOS_ABIERTOS, csvCifras, jsonCifras, nombreArchivo } from './cifras-publicas.logica';

type Formato = 'csv' | 'json';

const TIPO: Readonly<Record<Formato, string>> = { csv: 'text/csv;charset=utf-8', json: 'application/json;charset=utf-8' };

/**
 * «Datos abiertos»: las mismas cifras de la instantánea en CSV (RFC 4180, columna `suprimido`) y en JSON, generados en
 * el navegador a partir de lo que ya se cargó (sin otra petición), con la fuente, la fecha de cálculo y las condiciones de
 * reutilización de la Política de derechos de autor. Sin instantánea, los botones quedan deshabilitados y lo dicen.
 */
@Component({
  selector: 'qx-datos-abiertos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon],
  viewProviders: [provideIcons({ lucideDownload })],
  template: `
    <p>Descarga las cifras para usarlas en tus propios análisis. No contienen datos personales.</p>
    <div class="botones">
      <button type="button" class="descargar" [disabled]="!datos()" (click)="descargar('csv')" data-testid="btn-descargar-csv">
        <ng-icon name="lucideDownload" size="24" strokeWidth="1.5" aria-hidden="true" />
        Descargar CSV
      </button>
      <button type="button" class="descargar" [disabled]="!datos()" (click)="descargar('json')" data-testid="btn-descargar-json">
        <ng-icon name="lucideDownload" size="24" strokeWidth="1.5" aria-hidden="true" />
        Descargar JSON
      </button>
    </div>
    @if (datos()) {
      <dl class="ficha" data-testid="datos-abiertos-ficha">
        <div><dt>Fuente</dt><dd>{{ cita }}</dd></div>
        <div><dt>Fecha de cálculo</dt><dd>{{ generado() }}</dd></div>
        <div><dt>Formato</dt><dd>CSV separado por comas (RFC 4180), una fila por cifra, con la columna «suprimido»; JSON con la instantánea completa.</dd></div>
        <div><dt>Cómo leerlas</dt><dd>{{ nota }}</dd></div>
      </dl>
    } @else {
      <p class="nota" data-testid="datos-abiertos-sin-datos">Cuando haya cifras publicadas podrás descargarlas aquí.</p>
    }
    <p class="nota" data-testid="datos-abiertos-condiciones">
      {{ condiciones }} <a routerLink="/derechos-de-autor" data-testid="lnk-derechos-datos">Política de derechos de autor</a>.
    </p>
  `,
  styles: `
    :host { display: block; }
    p { margin: 0 0 var(--qx-space-3); }
    .botones { display: flex; flex-wrap: wrap; gap: var(--qx-space-3); margin-bottom: var(--qx-space-3); }
    .descargar {
      display: inline-flex; align-items: center; gap: var(--qx-space-2); min-block-size: var(--qx-tap-min); padding: 0 var(--qx-space-4);
      border: 1px solid var(--qx-text-link); border-radius: var(--qx-radius); background: transparent; color: var(--qx-text-link);
      font: inherit; font-weight: var(--qx-weight-bold); cursor: pointer;
    }
    .descargar:disabled { cursor: not-allowed; opacity: 0.55; }
    .ficha { display: grid; gap: var(--qx-space-2); margin: 0 0 var(--qx-space-3); }
    .ficha dt { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .ficha dd { margin: 0; color: var(--qx-text-body); }
    .nota { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
  `,
})
export class DatosAbiertosComponent {
  readonly datos = input<EstadisticasPublicasV1 | null>(null);

  private readonly documento = inject(DOCUMENT);
  private readonly anunciador = inject(LiveAnnouncer);

  protected readonly cita = CITA_DATOS;
  protected readonly condiciones = CONDICIONES_REUTILIZACION;
  protected readonly nota = NOTA_DATOS_ABIERTOS;
  protected readonly generado = computed(() => formatearMomento(this.datos()?.generado_en));

  /** Genera el archivo en el navegador y lo entrega con un enlace temporal que se revoca enseguida. */
  protected descargar(formato: Formato): void {
    const d = this.datos();
    if (!d || typeof URL.createObjectURL !== 'function') return;
    const contenido = formato === 'csv' ? csvCifras(d) : jsonCifras(d, new Date());
    const url = URL.createObjectURL(new Blob([contenido], { type: TIPO[formato] }));
    const enlace = this.documento.createElement('a');
    enlace.href = url;
    enlace.download = nombreArchivo(d, formato);
    enlace.hidden = true;
    this.documento.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    void this.anunciador.announce(`Descargaste ${enlace.download}.`);
  }
}
