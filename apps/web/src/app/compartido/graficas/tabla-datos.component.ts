import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';

import { construirCsv, nombreSeguroCsv } from '../descargas/csv.logica';
import { DESCARGAR_ARCHIVO } from '../descargas/descargar-archivo';
import { formatearNumero } from '../ui/formato-es-co';

/**
 * `porcentaje`: una tasa 0..1 (se multiplica por 100); `porcentaje_100`: un porcentaje que ya viene en 0..100, como
 * `pct_integros` y `pct_real` de las vistas de la base (se muestra tal cual).
 */
export type FormatoColumna = 'porcentaje' | 'porcentaje_100' | 'entero' | 'ms' | 'texto';

export interface ColumnaTabla {
  readonly clave: string;
  readonly etiqueta: string;
  readonly formato?: FormatoColumna;
}

export type FilaTabla = Readonly<Record<string, string | number | null | undefined>>;

/**
 * Celda en es-CO: tasas 0..1 como «83,3 %», porcentajes que ya vienen en 0..100 como «100,0 %», enteros con punto de
 * miles, milisegundos con unidad; vacío → «—». Un `numeric` de PostgREST que llega como texto se lee como número.
 */
export function formatearCelda(valor: string | number | null | undefined, formato: FormatoColumna = 'texto'): string {
  if (valor === null || valor === undefined || valor === '') return '—';
  if (formato === 'porcentaje_100' && typeof valor === 'string' && valor.trim() !== '' && Number.isFinite(Number(valor))) {
    return `${formatearNumero(Number(valor), 1)} %`;
  }
  if (typeof valor !== 'number') return String(valor);
  switch (formato) {
    case 'porcentaje':
      return Number.isFinite(valor) ? `${formatearNumero(valor * 100, 1)} %` : '—';
    case 'porcentaje_100':
      return Number.isFinite(valor) ? `${formatearNumero(valor, 1)} %` : '—';
    case 'entero':
      return formatearNumero(valor, 0);
    case 'ms':
      return `${formatearNumero(valor, 0)} ms`;
    default:
      return String(valor);
  }
}

/** Unidad que la cabecera del CSV declara según el formato (los valores del CSV van sin formatear). */
const UNIDAD_CSV: Readonly<Partial<Record<FormatoColumna, string>>> = { porcentaje: ' (0-1)', porcentaje_100: ' (%)', ms: ' (ms)' };

/**
 * CSV de una tabla (GR-07): metadatos (título, los del consumidor y la hora de generación), cabecera con la unidad de cada
 * columna y los valores sin formatear (una tasa 0..1 sale como `0.833`), todo por `construirCsv` (BOM, CRLF, celdas a
 * salvo de fórmulas).
 */
export function csvDeTabla(
  caption: string,
  columnas: readonly ColumnaTabla[],
  filas: readonly FilaTabla[],
  metadatos: readonly string[],
  generadoEn: Date,
): string {
  return construirCsv(
    columnas.map((c) => `${c.etiqueta}${(c.formato && UNIDAD_CSV[c.formato]) ?? ''}`),
    filas.map((f) => columnas.map((c) => f[c.clave])),
    [caption, ...metadatos, `Generado: ${generadoEn.toISOString()}`],
  );
}

let contador = 0;

/**
 * Tabla accesible asociada a una gráfica: los mismos datos, en texto, detrás de «Ver como tabla» con
 * `aria-expanded`. Es el camino que tiene una persona con lector de pantalla (o sin ver el gráfico) para
 * leer las cifras exactas; la gráfica solo resume. Con `descargable`, «Descargar CSV» entrega esas filas
 * (`csvDeTabla`) sin abrir la tabla ni pasar por la red. La tabla abierta se desplaza en horizontal dentro de una región
 * con nombre y enfocable (`tabindex="0"`), para desplazarla con el teclado.
 */
@Component({
  selector: 'qx-tabla-datos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="tabla-datos" [attr.data-testid]="testid()">
      <div class="acciones">
        <button
          type="button"
          class="alternar"
          [attr.aria-expanded]="abierta()"
          [attr.aria-controls]="id"
          [attr.data-testid]="testid() + '-alternar'"
          (click)="abierta.set(!abierta())"
        >
          {{ abierta() ? 'Ocultar tabla' : 'Ver como tabla' }}
        </button>
        @if (descargable()) {
          <button type="button" class="alternar" [attr.aria-label]="'Descargar CSV: ' + caption()" [attr.data-testid]="testid() + '-csv'" (click)="descargarCsv()">
            Descargar CSV
          </button>
        }
      </div>
      @if (abierta()) {
        <div class="envoltura" role="region" tabindex="0" [attr.aria-label]="caption()" [id]="id">
          <table>
            <caption>{{ caption() }}</caption>
            <thead>
              <tr>
                @for (c of columnas(); track c.clave) {
                  <th scope="col" [class.num]="esNumerica(c)">{{ c.etiqueta }}</th>
                }
              </tr>
            </thead>
            <tbody>
              @for (f of filas(); track $index) {
                <tr>
                  @for (c of columnas(); track c.clave) {
                    <td [class.num]="esNumerica(c)">{{ celda(f, c) }}</td>
                  }
                </tr>
              } @empty {
                <tr>
                  <td class="vacio" [attr.colspan]="columnas().length">Sin datos</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .alternar {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border-soft);
      border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text-link);
      font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); cursor: pointer;
    }
    .envoltura { overflow-x: auto; margin-top: var(--qx-space-2); }
    .envoltura:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); border-radius: var(--qx-radius-sm); }
    table { width: 100%; border-collapse: collapse; font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); }
    caption { text-align: left; padding: var(--qx-space-2) 0; color: var(--qx-text-muted); }
    th, td { padding: var(--qx-space-1) var(--qx-space-2); border-bottom: 1px solid var(--qx-border-soft); text-align: left; color: var(--qx-text-body); }
    th { color: var(--qx-text); font-weight: var(--qx-weight-bold); }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .vacio { text-align: center; color: var(--qx-text-muted); }
  `,
})
export class TablaDatosComponent {
  readonly caption = input.required<string>();
  readonly columnas = input.required<readonly ColumnaTabla[]>();
  readonly filas = input.required<readonly FilaTabla[]>();
  readonly testid = input('tabla-datos');
  /** Ofrece «Descargar CSV» (`<testid>-csv`) con las filas de la tabla. */
  readonly descargable = input(false);
  /** Nombre del archivo (se sanea y termina en `.csv`); vacío = el título de la tabla. */
  readonly nombreArchivo = input('');
  /** Líneas de metadatos del CSV (origen, periodo, filtros…), después del título. */
  readonly metadatosCsv = input<readonly string[]>([]);

  protected readonly abierta = signal(false);
  protected readonly id = `qx-tabla-datos-${++contador}`;
  private readonly descargar = inject(DESCARGAR_ARCHIVO);

  protected descargarCsv(): void {
    const csv = csvDeTabla(this.caption(), this.columnas(), this.filas(), this.metadatosCsv(), new Date());
    this.descargar(nombreSeguroCsv(this.nombreArchivo() || this.caption()), csv, 'text/csv;charset=utf-8');
  }

  protected celda(fila: FilaTabla, columna: ColumnaTabla): string {
    return formatearCelda(fila[columna.clave], columna.formato);
  }

  protected esNumerica(columna: ColumnaTabla): boolean {
    return columna.formato !== undefined && columna.formato !== 'texto';
  }
}
