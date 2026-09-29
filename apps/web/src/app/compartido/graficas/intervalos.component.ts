import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import {
  ROTULO_IC,
  atributoSerie,
  dibujarFilas,
  dominioIntervalos,
  marcasEje,
  type Dominio,
  type EscalaIntervalos,
  type FilaIntervalos,
  type FormatoIntervalos,
} from './intervalos.logica';

/**
 * Intervalos como tabla accesible (GR-05, DD-8): una fila por categoría con su etiqueta, la pista donde se dibuja cada
 * punto con la línea de su intervalo (IC 95 % o p50–p95) sobre un eje lineal o logarítmico, y las cifras en texto. La
 * columna de la pista es decorativa (`aria-hidden` en su cabecera y en cada celda, así el lector de pantalla recorre dos
 * columnas que cuadran: la etiqueta y las cifras); la escala logarítmica se dice en el `caption`. Color de serie solo en
 * las marcas (`--qx-grafica-*`); el texto usa los tokens de texto. Leyenda en HTML solo con dos series o más. La tabla se
 * desplaza en horizontal dentro de una región con nombre y enfocable (`tabindex="0"`).
 */
@Component({
  selector: 'qx-grafica-intervalos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <figure [attr.data-testid]="testid()" [attr.data-escala]="escala()">
      @if (series().length >= 2) {
        <ul class="leyenda" aria-label="Series">
          @for (s of series(); track $index) {
            <li><span class="punto" [attr.data-serie]="$index" aria-hidden="true"></span>{{ s }}</li>
          }
        </ul>
      }
      <div class="envoltura" role="region" tabindex="0" [attr.aria-label]="captionCompleto()">
        <table>
          <caption>{{ captionCompleto() }}</caption>
          <thead>
            <tr>
              <th scope="col">{{ columnaEtiqueta() }}</th>
              <th scope="col" class="pista" aria-hidden="true">
                <span class="carril">
                  @for (t of eje(); track t.valor; let primero = $first; let ultimo = $last) {
                    <span class="marca" [class.inicio]="primero" [class.fin]="ultimo" [style.left.%]="t.posicion">{{ t.etiqueta }}</span>
                  }
                </span>
              </th>
              <th scope="col" class="num">{{ columnaValor() }}</th>
            </tr>
          </thead>
          <tbody>
            @for (f of dibujadas(); track f.clave) {
              <tr [attr.data-testid]="testid() + '-' + f.clave">
                <th scope="row">{{ f.etiqueta }}</th>
                <td class="pista" aria-hidden="true">
                  <span class="carril">
                    @for (t of eje(); track t.valor) {
                      <span class="rejilla" [style.left.%]="t.posicion"></span>
                    }
                    @for (m of f.marcas; track $index) {
                      @if (m.inicio !== null) {
                        <span class="ic" [attr.data-serie]="serie(m.serie)" [style.left.%]="m.inicio" [style.width.%]="m.ancho"></span>
                      }
                      @if (m.x !== null) {
                        <span class="punto" [class.hueco]="m.hueco" [attr.data-serie]="serie(m.serie)" [style.left.%]="m.x"></span>
                      }
                    }
                  </span>
                </td>
                <td class="num">{{ f.texto }}</td>
              </tr>
            } @empty {
              <tr>
                <td class="vacio" colspan="3">Sin datos</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </figure>
  `,
  styles: `
    :host { display: block; --anillo: var(--qx-bg); }
    figure { margin: 0; }
    .envoltura { overflow-x: auto; }
    .envoltura:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); border-radius: var(--qx-radius-sm); }
    table { width: 100%; border-collapse: collapse; font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); }
    caption { text-align: left; padding-bottom: var(--qx-space-2); color: var(--qx-text-muted); }
    th, td { padding: var(--qx-space-1) var(--qx-space-2); border-bottom: 1px solid var(--qx-border-soft); text-align: left; color: var(--qx-text-body); font-weight: var(--qx-weight-regular); }
    thead th { color: var(--qx-text); font-weight: var(--qx-weight-bold); vertical-align: bottom; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .vacio { text-align: center; color: var(--qx-text-muted); }
    .pista { width: 55%; min-width: 10rem; }
    .carril { position: relative; display: block; height: 24px; margin: 0 6px; }
    .marca { position: absolute; bottom: 0; transform: translateX(-50%); font-size: var(--qx-size-xs); color: var(--qx-text-muted); font-weight: var(--qx-weight-regular); white-space: nowrap; }
    .marca.inicio { transform: none; }
    .marca.fin { transform: translateX(-100%); }
    .rejilla, .ic, .punto { position: absolute; top: 50%; }
    .rejilla { top: 0; bottom: 0; width: 1px; background: var(--qx-border-soft); }
    .ic { height: 2px; margin-top: -1px; background: var(--c); }
    .punto { box-sizing: border-box; width: 10px; height: 10px; margin: -5px 0 0 -5px; border-radius: 50%; background: var(--c); box-shadow: 0 0 0 2px var(--anillo); }
    .hueco { background: var(--anillo); border: 2px solid var(--c); }
    [data-serie='0'] { --c: var(--qx-grafica-1); }
    [data-serie='1'] { --c: var(--qx-grafica-2); }
    [data-serie='2'] { --c: var(--qx-grafica-3); }
    [data-serie='3'] { --c: var(--qx-grafica-4); }
    [data-serie='4'] { --c: var(--qx-grafica-5); }
    [data-serie='c'] { --c: var(--qx-grafica-contexto); }
    .leyenda { display: flex; flex-wrap: wrap; gap: var(--qx-space-1) var(--qx-space-3); margin: 0 0 var(--qx-space-2); padding: 0; list-style: none; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .leyenda li { display: inline-flex; align-items: center; gap: var(--qx-space-1); }
    .leyenda .punto { position: static; margin: 0; }
  `,
})
export class GraficaIntervalosComponent {
  readonly caption = input.required<string>();
  readonly filas = input.required<readonly FilaIntervalos[]>();
  readonly escala = input<EscalaIntervalos>('lineal');
  readonly formato = input<FormatoIntervalos>('porcentaje');
  /** Extremos fijos del eje (p. ej. 0..1 para una tasa); sin ellos se calculan de los datos. */
  readonly dominio = input<Partial<Dominio> | null>(null);
  /** Nombres de las series en orden (la leyenda aparece con dos o más). */
  readonly series = input<readonly string[]>([]);
  readonly columnaEtiqueta = input('Categoría');
  readonly columnaValor = input('Valor');
  /** Nombre del intervalo en las cifras por defecto (`IC 95 %`); `null` las deja solo con los puntos (p50–p95). */
  readonly rotuloIntervalo = input<string | null>(ROTULO_IC);
  readonly testid = input('grafica-intervalos');

  /** El `caption` dice la escala logarítmica cuando aplica (la cabecera de la pista es decorativa). */
  protected readonly captionCompleto = computed(() => {
    const caption = this.caption();
    return this.escala() === 'log' && !/escala logarítmica/i.test(caption) ? `${caption} (escala logarítmica)` : caption;
  });
  private readonly dominioEfectivo = computed(() => dominioIntervalos(this.filas(), this.escala(), this.formato(), this.dominio()));
  protected readonly eje = computed(() => marcasEje(this.dominioEfectivo(), this.escala(), this.formato()));
  protected readonly dibujadas = computed(() =>
    dibujarFilas(this.filas(), this.dominioEfectivo(), this.escala(), this.formato(), this.rotuloIntervalo()),
  );
  protected readonly serie = atributoSerie;
}
