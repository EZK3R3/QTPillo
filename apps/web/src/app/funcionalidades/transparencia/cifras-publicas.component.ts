import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import type { EstadisticasPublicasV1 } from '@contratos/generated/ts/estadisticas_publicas.v1';

import { NOTA_REDONDEO, estadoCifras, formatearMomento, textoIntegridad, type ErrorTransparencia } from '../../compartido/cifras/cifras.logica';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../compartido/ui/estado-vacio.component';
import { barrasPorCodigo, mesesCifras, tarjetasCifras, textoMedianaDecision } from './cifras-publicas.logica';

/**
 * «QTPillo en cifras»: tarjetas del piloto (con el dato de los últimos 30 días), expedientes íntegros «X de Y», mediana
 * hasta la primera decisión, aprobados por código y los últimos meses. Barras CSS decorativas (`aria-hidden`) junto a
 * su cifra en texto, y cada grupo también como tabla dentro de «Ver los datos en tabla». Una cifra oculta no lleva
 * pista ni barra: solo su texto, para que nada gráfico la haga pasar por cero. Sin ECharts ni porcentajes.
 * Estados honestos: cargando, error (`TRA-*` con «Intentar de nuevo»), sin instantánea todavía y cifras suprimidas por
 * privacidad (en el remoto de desarrollo es lo esperado con pocos reportes reales).
 */
@Component({
  selector: 'qx-cifras-publicas',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EsqueletoComponent, EstadoVacioComponent],
  template: `
    @if (cargando()) {
      <qx-esqueleto [lineas]="5" alto="24px" />
    } @else if (error(); as e) {
      <qx-estado-vacio titulo="No pudimos traer las cifras" [frase]="e.mensaje" data-testid="cifras-error">
        <div accion class="accion">
          <button type="button" class="reintentar" (click)="reintentar.emit()" data-testid="btn-reintentar-cifras">Intentar de nuevo</button>
          <span class="codigo">Código {{ e.codigo }}</span>
        </div>
      </qx-estado-vacio>
    } @else {
      @switch (estado()) {
        @case ('sin_datos') {
          <qx-estado-vacio
            titulo="Aún no hay cifras publicadas"
            frase="Las cifras del piloto se calculan cada hora. Vuelve más tarde."
            data-testid="cifras-sin-datos"
          />
        }
        @case ('suprimida') {
          <qx-estado-vacio
            titulo="Aún no hay suficientes datos"
            [frase]="fraseSuprimida()"
            data-testid="cifras-suprimidas"
          />
          <p class="nota" data-testid="cifras-generado">Cálculo del {{ generado() }}.</p>
        }
        @case ('lista') {
          @if (datos(); as d) {
            <p class="nota nota-arriba" data-testid="nota-redondeo">{{ notaRedondeo }} Las que podrían identificar a alguien se ocultan.</p>
            <ul class="tarjetas" aria-label="Cifras del piloto">
              @for (t of tarjetas(); track t.testid) {
                <li class="tarjeta" [attr.data-testid]="t.testid" [attr.data-suprimida]="t.suprimida">
                  <span class="titulo">{{ t.titulo }}</span>
                  <span class="valor" [class.valor-texto]="t.suprimida">{{ t.valor }}</span>
                  <span class="detalle">{{ t.detalle }}</span>
                </li>
              }
              <li class="tarjeta" data-testid="cifra-integridad" [attr.data-suprimida]="integridad() === null">
                <span class="titulo">Expedientes con la cadena de custodia íntegra</span>
                <span class="valor" [class.valor-texto]="integridad() === null">{{ integridad() ?? 'Oculta por privacidad' }}</span>
                <span class="detalle">
                  De los expedientes verificados, cuántos tienen la cadena de custodia completa y sin alteraciones. Como las demás cifras, van
                  redondeadas: una diferencia pequeña puede no notarse.
                </span>
              </li>
              <li class="tarjeta" data-testid="cifra-mediana-decision">
                <span class="titulo">Tiempo típico hasta la decisión de una persona</span>
                <span class="valor valor-texto">{{ mediana() }}</span>
                <span class="detalle">Mediana de los últimos 90 días, desde que recibimos el reporte.</span>
              </li>
            </ul>

            <h3>Aprobados por tipo de infracción</h3>
            <ul class="barras" data-testid="barras-codigo">
              @for (b of codigos(); track b.testid) {
                <li [attr.data-testid]="b.testid" [attr.data-suprimida]="b.suprimida">
                  <span class="etiqueta">{{ b.etiqueta }}</span>
                  @if (!b.suprimida) {
                    <span class="pista" aria-hidden="true"><span class="barra" [style.width.%]="(b.proporcion ?? 0) * 100"></span></span>
                  }
                  <span class="cifra">{{ b.texto }}</span>
                </li>
              }
            </ul>
            <details class="tabla" data-testid="tabla-codigos">
              <summary>Ver los datos en tabla</summary>
              <table>
                <caption>Reportes aprobados por código de infracción</caption>
                <thead><tr><th scope="col">Código</th><th scope="col">Aprobados</th></tr></thead>
                <tbody>
                  @for (b of codigos(); track b.testid) {
                    <tr><th scope="row">{{ b.etiqueta }}</th><td>{{ b.texto }}</td></tr>
                  }
                </tbody>
              </table>
            </details>

            @if (meses().length) {
              <h3>Por mes</h3>
              <ul class="barras meses" data-testid="barras-mes">
                @for (m of meses(); track m.mes) {
                  <li [attr.data-testid]="'mes-' + m.mes">
                    <span class="etiqueta">{{ m.etiqueta }}</span>
                    <span class="par">
                      @if (!m.recibidos.suprimida) {
                        <span class="pista" aria-hidden="true"><span class="barra" [style.width.%]="(m.recibidos.proporcion ?? 0) * 100"></span></span>
                      }
                      <span class="cifra" [class.oculta]="m.recibidos.suprimida">Recibidos: {{ m.recibidos.texto }}</span>
                      @if (!m.aprobados.suprimida) {
                        <span class="pista" aria-hidden="true"><span class="barra aprobados" [style.width.%]="(m.aprobados.proporcion ?? 0) * 100"></span></span>
                      }
                      <span class="cifra" [class.oculta]="m.aprobados.suprimida">Aprobados: {{ m.aprobados.texto }}</span>
                    </span>
                  </li>
                }
              </ul>
              <details class="tabla" data-testid="tabla-meses">
                <summary>Ver los datos en tabla</summary>
                <table>
                  <caption>Reportes recibidos y aprobados por mes</caption>
                  <thead><tr><th scope="col">Mes</th><th scope="col">Recibidos</th><th scope="col">Aprobados</th></tr></thead>
                  <tbody>
                    @for (m of meses(); track m.mes) {
                      <tr><th scope="row">{{ m.etiqueta }}</th><td>{{ m.recibidos.texto }}</td><td>{{ m.aprobados.texto }}</td></tr>
                    }
                  </tbody>
                </table>
              </details>
            }

            <p class="nota" data-testid="nota-k">
              Para proteger la privacidad no publicamos una cifra con menos de {{ d.k }} reportes ni la que permitiría deducir otra oculta: aparecen
              como «oculta por privacidad». Las demás son aproximadas, redondeadas al múltiplo de 5 más cercano, así que las partes pueden no sumar
              su total. Solo contamos reportes reales.
            </p>
            <p class="nota" data-testid="cifras-generado">Cálculo del {{ generado() }}. Las cifras se actualizan cada hora.</p>
          }
        }
      }
    }
  `,
  styles: `
    :host { display: block; }
    h3 { margin: var(--qx-space-5) 0 var(--qx-space-2); font-size: var(--qx-size-body); }
    .tarjetas { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 14rem), 1fr)); gap: var(--qx-space-3); margin: 0; padding: 0; list-style: none; }
    .tarjeta { display: flex; flex-direction: column; gap: var(--qx-space-1); padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .titulo { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .valor { font-size: var(--qx-size-h2); line-height: var(--qx-lh-h2); font-weight: var(--qx-weight-bold); color: var(--qx-text); font-variant-numeric: tabular-nums; }
    .valor-texto { font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    .detalle, .nota, .codigo { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .nota { margin: var(--qx-space-3) 0 0; }
    .nota-arriba { margin: 0 0 var(--qx-space-3); }
    .barras { display: grid; gap: var(--qx-space-3); margin: 0; padding: 0; list-style: none; }
    .barras li { display: grid; gap: var(--qx-space-1); }
    .etiqueta { color: var(--qx-text-body); }
    .par { display: grid; gap: var(--qx-space-1); }
    .pista { display: block; block-size: 12px; border-radius: var(--qx-radius-pill); background: var(--qx-bg-sunken); overflow: hidden; }
    .barra { display: block; block-size: 100%; background: var(--qx-text-link); }
    .barra.aprobados { background: var(--qx-success); }
    .cifra { font-weight: var(--qx-weight-bold); color: var(--qx-text); font-variant-numeric: tabular-nums; }
    [data-suprimida='true'] .cifra, .cifra.oculta { font-weight: var(--qx-weight-regular); color: var(--qx-text-muted); }
    .tabla { margin-top: var(--qx-space-3); }
    summary { display: flex; align-items: center; min-block-size: var(--qx-tap-min); color: var(--qx-text-link); font-weight: var(--qx-weight-bold); cursor: pointer; }
    table { inline-size: 100%; border-collapse: collapse; font-size: var(--qx-size-sm); }
    caption { text-align: start; padding-block: var(--qx-space-2); color: var(--qx-text-muted); }
    th, td { padding: var(--qx-space-1) var(--qx-space-2); border-bottom: 1px solid var(--qx-border-soft); text-align: start; color: var(--qx-text-body); }
    .accion { display: flex; flex-direction: column; align-items: center; gap: var(--qx-space-2); }
    .reintentar { min-block-size: var(--qx-tap-min); padding: 0 var(--qx-space-4); border: 1px solid var(--qx-text-link); border-radius: var(--qx-radius); background: transparent; color: var(--qx-text-link); font: inherit; font-weight: var(--qx-weight-bold); cursor: pointer; }
  `,
})
export class CifrasPublicasComponent {
  readonly datos = input<EstadisticasPublicasV1 | null>(null);
  readonly cargando = input(false);
  readonly error = input<ErrorTransparencia | null>(null);
  readonly reintentar = output<void>();

  protected readonly notaRedondeo = NOTA_REDONDEO;
  protected readonly estado = computed(() => estadoCifras(this.datos()));
  protected readonly tarjetas = computed(() => (this.datos() ? tarjetasCifras(this.datos() as EstadisticasPublicasV1) : []));
  protected readonly codigos = computed(() => (this.datos() ? barrasPorCodigo(this.datos() as EstadisticasPublicasV1) : []));
  protected readonly meses = computed(() => (this.datos() ? mesesCifras(this.datos() as EstadisticasPublicasV1) : []));
  protected readonly integridad = computed(() => (this.datos() ? textoIntegridad(this.datos() as EstadisticasPublicasV1) : null));
  protected readonly mediana = computed(() => (this.datos() ? textoMedianaDecision(this.datos() as EstadisticasPublicasV1) : ''));
  protected readonly generado = computed(() => formatearMomento(this.datos()?.generado_en));
  protected readonly fraseSuprimida = computed(
    () =>
      `Todavía no hay suficientes reportes reales para publicar cifras sin arriesgar la privacidad de nadie. Publicamos una cifra cuando reúne al menos ${this.datos()?.k ?? 5} reportes.`,
  );
}
