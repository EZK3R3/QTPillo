import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, afterRenderEffect, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { NGX_ECHARTS_CONFIG } from 'ngx-echarts';

import { GraficaComponent } from '../../../../compartido/graficas/grafica.component';
import { GraficaIntervalosComponent } from '../../../../compartido/graficas/intervalos.component';
import { formatearMs } from '../../../../compartido/graficas/intervalos.logica';
import { MatrizCalorComponent } from '../../../../compartido/graficas/matriz-calor.component';
import { TablaDatosComponent } from '../../../../compartido/graficas/tabla-datos.component';
import { TarjetaKpiComponent } from '../../../../compartido/graficas/tarjeta-kpi.component';
import { leerPaletaGraficas } from '../../../../compartido/graficas/tema-graficas';
import { TemaService } from '../../../../compartido/tema/tema.service';
import { AvisoComponent } from '../../../../compartido/ui/aviso.component';
import { EsqueletoComponent } from '../../../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../../../compartido/ui/estado-vacio.component';
import { formatearNumero } from '../../../../compartido/ui/formato-es-co';
import { textoFraccion } from '../estadistica.logica';
import { ETIQUETA_ORIGEN, sufijoOrigen, type OrigenDato } from '../metricas.logica';
import { formatearDia } from '../periodo.logica';
import { TablaMetricasComponent } from '../tabla-metricas.component';
import type { CeldaEvidencia, Fuente } from './mapa-evidencia.logica';
import {
  COLUMNAS_CODIGO_FUENTE,
  COLUMNAS_COSTO,
  COLUMNAS_ETAPAS,
  COLUMNAS_GUARDRAILS,
  COLUMNAS_SENALES,
  COLUMNAS_TRIAGE,
  SIN_COSTO,
  costoTotal,
  datosPlaca,
  filasCodigoPorFuente,
  filasCosto,
  filasEtapas,
  filasGuardrails,
  filasIntervalosEtapas,
  filasSenales,
  filasSospecha,
  filasTriage,
  matrizCodigos,
  opcionTriage,
  resumenTriage,
  textoUmbral,
  textoUsd,
} from './produccion-continua.logica';
import { aucDesdeTriage, type EvidenciaProduccion } from './produccion.logica';
import { SimuladorUmbralesComponent } from './simulador-umbrales.component';
import { umbralesVigentes, type UmbralesSimulados } from './simulador.logica';

const SIN_ESTILO = { getPropertyValue: () => '' };

/** El ECharts provisto a `ngx-echarts` admite registrar extensiones (el modular de la app; no un doble de pruebas). */
export function admiteRegistro(echarts: unknown): boolean {
  return typeof echarts === 'object' && echarts !== null && typeof (echarts as { use?: unknown }).use === 'function';
}

/** Tarjeta de respaldo (sin la evaluación continua): una celda de Producción del mapa de evidencia. */
export interface TarjetaRespaldo {
  readonly testid: string;
  readonly etiqueta: string;
  readonly celda: CeldaEvidencia;
}

/**
 * Subpestaña Producción (EV-06..EV-11, EV-15, EV-16): la evaluación continua del motor frente a la decisión humana del
 * periodo (`metricas_evaluacion_continua.v1`). Tarjetas (`prod-universo`, `prod-sospecha`, `triage-auc`, `prod-codigo`,
 * `prod-latencia`), histograma del score por resultado con los umbrales vigente (sólido) y simulado (discontinuo) y la zona
 * de descarte (`grafica-triage` + `tabla-triage` con CSV), precisión y recall de la sospecha con IC de Wilson
 * (`intervalos-sospecha`), simulador de umbrales, matriz propuesto × confirmado (`matriz-codigos`), latencias p50–p95 por
 * etapa en escala logarítmica (`intervalos-etapas`, `tabla-etapas`), salud de las señales (`tabla-senales`), guardrails,
 * costo y lectura de placa (`prod-guardrails`, `prod-costo`, `prod-placa`). Declara el sesgo de verificación
 * (`produccion-sesgo`). Con `simulado`, sufijo e insignia en cada bloque. Si la función no está disponible, el contenedor
 * entrega la evidencia de `metricas_operacion` y aquí se muestra el respaldo (`produccion-respaldo`). La zona de descarte
 * (`markArea`) se registra con `import('./zona-descarte.echarts')` la primera vez: hasta entonces el histograma se pinta sin
 * ella.
 */
@Component({
  selector: 'qx-evaluacion-produccion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AvisoComponent,
    EsqueletoComponent,
    EstadoVacioComponent,
    GraficaComponent,
    GraficaIntervalosComponent,
    MatrizCalorComponent,
    SimuladorUmbralesComponent,
    TablaDatosComponent,
    TablaMetricasComponent,
    TarjetaKpiComponent,
  ],
  template: `
    <div class="produccion" data-testid="panel-produccion" [attr.data-origen]="origen()" [class.recargando]="recargando()">
      @switch (fuente().estado) {
        @case ('pendiente') {
          <qx-esqueleto [lineas]="6" alto="28px" />
        }
        @case ('error') {
          <qx-aviso tono="danger" testid="error-produccion">No pudimos leer la producción del periodo ({{ codigoError() }}).</qx-aviso>
        }
        @default {
          <qx-aviso tono="warning" titulo="Sesgo de verificación" testid="produccion-sesgo">
            Solo cuenta lo que una persona aprobó o rechazó: lo que la IA descartó sin revisión no entra, así que sus falsos negativos no se
            miden. {{ criterio() }}
          </qx-aviso>
          @if (continua(); as d) {
            @if (d.universo.reportes === 0) {
              <qx-estado-vacio titulo="Sin reportes en el periodo" [frase]="fraseVacia()" data-testid="produccion-vacia" />
            } @else {
              <div class="tarjetas" role="list" aria-label="Producción del periodo">
                <qx-tarjeta-kpi role="listitem" [etiqueta]="'Reportes del periodo' + sufijo()" [valor]="entero(d.universo.reportes)" [detalle]="detalleUniverso()" [fuente]="periodo()" [origen]="origen()" testid="prod-universo" />
                <qx-tarjeta-kpi role="listitem" [etiqueta]="'Sospecha de la IA frente a la persona' + sufijo()" [valor]="sospechaTexto()" [detalle]="sospechaDetalle()" [origen]="origen()" testid="prod-sospecha">
                  @if (sospechaPequena()) {
                    <span class="chip" data-testid="prod-n-pequeno">n pequeño</span>
                  }
                </qx-tarjeta-kpi>
                <qx-tarjeta-kpi role="listitem" [etiqueta]="'AUC del score' + sufijo()" [valor]="aucTexto()" [detalle]="aucDetalle()" [origen]="origen()" testid="triage-auc">
                  @if (auc()?.nPequeno) {
                    <span class="chip" data-testid="prod-n-pequeno">n pequeño</span>
                  }
                </qx-tarjeta-kpi>
                <qx-tarjeta-kpi role="listitem" [etiqueta]="'Código confirmado igual al propuesto' + sufijo()" [valor]="codigoTexto()" [detalle]="codigoDetalle()" [origen]="origen()" testid="prod-codigo">
                  @if (codigoPequeno()) {
                    <span class="chip" data-testid="prod-n-pequeno">n pequeño</span>
                  }
                </qx-tarjeta-kpi>
                <qx-tarjeta-kpi role="listitem" [etiqueta]="'Latencia total p95' + sufijo()" [valor]="latenciaTexto()" [detalle]="latenciaDetalle()" [origen]="origen()" testid="prod-latencia" />
              </div>
              @if (d.universo.sin_origen > 0) {
                <p class="nota" data-testid="prod-sin-origen">{{ sinOrigenTexto() }}</p>
              }

              <section class="bloque" [attr.data-origen]="origen()" aria-labelledby="prod-titulo-triage">
                <h3 id="prod-titulo-triage">Distribución del score por resultado{{ sufijo() }}</h3>
                @if (simulado()) {
                  <span class="insignia" data-testid="aviso-simulado">Simulado</span>
                }
                <p class="nota" data-testid="prod-umbrales">{{ umbralesTexto() }}</p>
                <qx-grafica [opciones]="opcionTriage()" [titulo]="'Score vigente por resultado humano' + sufijo()" [resumen]="resumenTriage()" [alto]="320" testid="grafica-triage">
                  <qx-tabla-datos
                    [caption]="'Reportes por tramo de score y resultado' + sufijo()"
                    [columnas]="columnasTriage"
                    [filas]="filasTriage()"
                    [descargable]="true"
                    nombreArchivo="produccion-triage"
                    [metadatosCsv]="metadatos()"
                    testid="tabla-triage"
                  />
                </qx-grafica>
              </section>

              <section class="bloque" [attr.data-origen]="origen()" aria-labelledby="prod-titulo-sospecha">
                <h3 id="prod-titulo-sospecha">Sospecha de la IA frente a la persona{{ sufijo() }}</h3>
                @if (simulado()) {
                  <span class="insignia" data-testid="aviso-simulado">Simulado</span>
                }
                <p class="nota">
                  La IA sospecha cuando la banda no es «aceptar». Precisión: de lo que la IA marcó y una persona decidió, cuánto rechazó por
                  manipulación. Recall: de los rechazos por manipulación, cuántos marcó la IA. Intervalos de Wilson al 95 %.
                </p>
                @if (filasSospecha().length) {
                  <qx-grafica-intervalos
                    [caption]="'Precisión y recall de la sospecha' + sufijo()"
                    [filas]="filasSospecha()"
                    [series]="seriesSospecha"
                    [dominio]="dominioTasa"
                    columnaEtiqueta="Métrica"
                    columnaValor="Valor · x de n"
                    testid="intervalos-sospecha"
                  />
                } @else {
                  <p class="nota" data-testid="intervalos-sospecha">No calculable (n = 0): ninguna persona aprobó ni rechazó reportes con score en el periodo.</p>
                }
              </section>

              @if (vigente(); as v) {
                <qx-simulador-umbrales [bins]="d.triage" [vigente]="v" [(umbrales)]="simulados" [origen]="origen()" />
              }

              <section class="bloque" [attr.data-origen]="origen()" aria-labelledby="prod-titulo-codigo">
                <h3 id="prod-titulo-codigo">Código de infracción: propuesto frente a confirmado{{ sufijo() }}</h3>
                @if (simulado()) {
                  <span class="insignia" data-testid="aviso-simulado">Simulado</span>
                }
                @if (matriz(); as m) {
                  <qx-matriz-calor
                    [caption]="'Aprobaciones por código propuesto (filas) y confirmado (columnas)' + sufijo()"
                    [filas]="m.filas"
                    [columnas]="m.columnas"
                    [valores]="m.valores"
                    esquina="Propuesto \\ Confirmado"
                    [resaltarDiagonal]="true"
                    testid="matriz-codigos"
                  />
                  <qx-tabla-metricas [caption]="'Exactitud por fuente de la propuesta' + sufijo()" [columnas]="columnasCodigoFuente" [filas]="filasCodigoFuente()" testid="tabla-codigo-fuentes" />
                } @else {
                  <p class="nota" data-testid="matriz-codigos">Sin aprobaciones con código confirmado en el periodo.</p>
                }
              </section>

              <section class="bloque" [attr.data-origen]="origen()" aria-labelledby="prod-titulo-etapas">
                <h3 id="prod-titulo-etapas">Latencia por etapa{{ sufijo() }}</h3>
                @if (simulado()) {
                  <span class="insignia" data-testid="aviso-simulado">Simulado</span>
                }
                <qx-grafica-intervalos
                  [caption]="'Duración p50 (punto lleno) y p95 (punto hueco) de las ejecuciones correctas, escala logarítmica' + sufijo()"
                  [filas]="filasIntervalosEtapas()"
                  escala="log"
                  formato="ms"
                  [rotuloIntervalo]="null"
                  columnaEtiqueta="Etapa"
                  columnaValor="p50 · p95"
                  testid="intervalos-etapas"
                />
                <qx-tabla-metricas [caption]="'Ejecuciones, omisiones y fallos por etapa' + sufijo()" [columnas]="columnasEtapas" [filas]="filasEtapas()" testid="tabla-etapas" />
              </section>

              <section class="bloque" [attr.data-origen]="origen()" aria-labelledby="prod-titulo-senales">
                <h3 id="prod-titulo-senales">Salud de las señales{{ sufijo() }}</h3>
                @if (simulado()) {
                  <span class="insignia" data-testid="aviso-simulado">Simulado</span>
                }
                <p class="nota">
                  Política efectiva en el perfil más reciente del periodo. «En sombra» son mediciones que no se evalúan; los vetos cuentan evidencias,
                  no reportes. El puntaje de aprobados y rechazados por manipulación es la mediana del mínimo por reporte.
                </p>
                <qx-tabla-metricas [caption]="'Señales anti-fraude del periodo' + sufijo()" [columnas]="columnasSenales" [filas]="filasSenales()" testid="tabla-senales" />
              </section>

              <div class="rejilla">
                <section class="bloque" data-testid="prod-guardrails" [attr.data-origen]="origen()" aria-labelledby="prod-titulo-guardrails">
                  <h3 id="prod-titulo-guardrails">Guardrails de la clasificación{{ sufijo() }}</h3>
                  @if (simulado()) {
                    <span class="insignia" data-testid="aviso-simulado">Simulado</span>
                  }
                  <p class="nota">Tasas de alerta, no de acierto: no hay verdad de terreno sobre la inyección.</p>
                  <qx-tabla-metricas [caption]="'Alertas por fuente' + sufijo()" [columnas]="columnasGuardrails" [filas]="filasGuardrails()" testid="tabla-guardrails" />
                </section>
                <section class="bloque" data-testid="prod-costo" [attr.data-origen]="origen()" aria-labelledby="prod-titulo-costo">
                  <h3 id="prod-titulo-costo">Costo de los modelos{{ sufijo() }}</h3>
                  @if (simulado()) {
                    <span class="insignia" data-testid="aviso-simulado">Simulado</span>
                  }
                  <p class="nota">{{ costoTexto() }}</p>
                  @if (d.costo.componentes.length) {
                    <qx-tabla-metricas [caption]="'Consumo por componente' + sufijo()" [columnas]="columnasCosto" [filas]="filasCosto()" testid="tabla-costo" />
                  }
                </section>
                <section class="bloque" data-testid="prod-placa" [attr.data-origen]="origen()" aria-labelledby="prod-titulo-placa">
                  <h3 id="prod-titulo-placa">Lectura de placa{{ sufijo() }}</h3>
                  @if (simulado()) {
                    <span class="insignia" data-testid="aviso-simulado">Simulado</span>
                  }
                  <p class="nota">La decisión humana no confirma la placa: aquí hay tasas de lectura, no exactitud.</p>
                  <dl class="cifras">
                    @for (p of placa(); track p.clave) {
                      <div>
                        <dt>{{ p.etiqueta }}</dt>
                        <dd [attr.data-testid]="'prod-placa-' + p.clave">
                          {{ p.valor }}
                          @if (p.nPequeno) {
                            <span class="chip" data-testid="prod-n-pequeno">n pequeño</span>
                          }
                        </dd>
                      </div>
                    }
                  </dl>
                </section>
              </div>
            }
          } @else {
            <div class="respaldo" data-testid="produccion-respaldo">
              <qx-aviso tono="info" titulo="Evaluación continua no disponible" testid="aviso-produccion-respaldo">
                La distribución del score por resultado, el AUC, el simulador de umbrales, la matriz de códigos, las latencias por etapa y la salud de
                las señales se calculan con la función <code>metricas_evaluacion_continua</code>, que aún no está disponible en este entorno. Mientras
                tanto se muestra lo que dan las decisiones del periodo; aquí positivo es cualquier rechazo, no solo por manipulación.
              </qx-aviso>
              <div class="tarjetas" role="list" aria-label="Producción del periodo">
                @for (t of respaldo(); track t.testid) {
                  <qx-tarjeta-kpi role="listitem" [etiqueta]="t.etiqueta + sufijo()" [valor]="t.celda.texto" [detalle]="t.celda.detalle" [fuente]="t.celda.fecha" [origen]="origen()" [testid]="t.testid" />
                }
              </div>
            </div>
          }
        }
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .produccion, .respaldo { display: flex; flex-direction: column; gap: var(--qx-space-4); transition: opacity .2s; }
    .recargando { opacity: .6; }
    .tarjetas { display: grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: var(--qx-space-3); }
    .bloque { display: flex; flex-direction: column; gap: var(--qx-space-2); padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); min-width: 0; }
    h3 { margin: 0; font-size: var(--qx-size-body); }
    .nota { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .insignia, .chip { align-self: flex-start; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    .insignia { background: var(--qx-warning-bg); color: var(--qx-warning); }
    .chip { border: 1px solid var(--qx-border); color: var(--qx-text); }
    .rejilla { display: grid; grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr)); gap: var(--qx-space-3); }
    .cifras { display: grid; gap: var(--qx-space-1); margin: 0; font-size: var(--qx-size-sm); }
    dt { color: var(--qx-text-muted); }
    dd { margin: 0; color: var(--qx-text); font-variant-numeric: tabular-nums; }
    @media (prefers-reduced-motion: reduce) { .produccion, .respaldo { transition: none; } }
  `,
})
export class ProduccionComponent {
  readonly fuente = input.required<Fuente<EvidenciaProduccion>>();
  readonly origen = input<OrigenDato>('real');
  readonly recargando = input(false);
  /** Tarjetas del mapa de evidencia para el respaldo sin la evaluación continua. */
  readonly respaldo = input<readonly TarjetaRespaldo[]>([]);

  private readonly tema = inject(TemaService);
  private readonly documento = inject(DOCUMENT);
  private readonly configEcharts = inject(NGX_ECHARTS_CONFIG, { optional: true });
  private readonly estilo = signal(this.leerEstilo());
  /** `MarkAreaComponent` ya está registrado: el histograma puede pintar la zona de descarte. */
  private readonly zonaLista = signal(false);

  protected readonly columnasTriage = COLUMNAS_TRIAGE;
  protected readonly columnasCodigoFuente = COLUMNAS_CODIGO_FUENTE;
  protected readonly columnasEtapas = COLUMNAS_ETAPAS;
  protected readonly columnasSenales = COLUMNAS_SENALES;
  protected readonly columnasGuardrails = COLUMNAS_GUARDRAILS;
  protected readonly columnasCosto = COLUMNAS_COSTO;
  protected readonly seriesSospecha = ['Precisión', 'Recall'] as const;
  protected readonly dominioTasa = { min: 0, max: 1 };

  protected readonly simulado = computed(() => this.origen() === 'simulado');
  protected readonly sufijo = computed(() => sufijoOrigen(this.origen()));
  protected readonly datos = computed(() => {
    const f = this.fuente();
    return f.estado === 'listo' ? f.datos : null;
  });
  protected readonly continua = computed(() => this.datos()?.continua ?? null);
  protected readonly codigoError = computed(() => {
    const f = this.fuente();
    return f.estado === 'error' ? f.codigo : '';
  });
  protected readonly criterio = computed(() =>
    this.continua() ? 'Positivo es el rechazo por sospecha de manipulación; un rechazo por otro motivo cuenta como negativo.' : 'Con esta fuente, positivo es cualquier rechazo.',
  );
  protected readonly periodo = computed(() => {
    const d = this.datos();
    return d ? `${formatearDia(d.desde)} – ${formatearDia(d.hasta)}` : '';
  });
  protected readonly metadatos = computed(() => {
    const d = this.datos();
    return d ? [`Origen: ${ETIQUETA_ORIGEN[d.origen]}`, `Periodo: ${d.desde} a ${d.hasta}`, `Ciudad: ${d.ciudadId ?? 'todas'}`] : [];
  });
  protected readonly fraseVacia = computed(
    () => `Ningún reporte de origen «${ETIQUETA_ORIGEN[this.origen()]}» con score vigente se recibió en el periodo. ${this.sinOrigenTexto()}`.trim(),
  );
  protected readonly sinOrigenTexto = computed(() => {
    const n = this.continua()?.universo.sin_origen ?? 0;
    if (!n) return '';
    return `${this.entero(n)} ${n === 1 ? 'reporte del periodo aún no tiene' : 'reportes del periodo aún no tienen'} score vigente: sin origen, no entran en ninguna cifra de Producción.`;
  });
  protected readonly detalleUniverso = computed(() => {
    const u = this.continua()!.universo;
    return `${this.entero(u.con_decision)} con decisión humana · ${this.entero(u.reportes - u.con_decision)} sin ella`;
  });

  protected readonly vigente = computed(() => umbralesVigentes(this.continua()?.umbrales ?? []));
  /** Umbrales del simulador: los vigentes hasta que la persona los mueva; vuelven a ellos si llega otra respuesta. */
  protected readonly simulados = linkedSignal<UmbralesSimulados>(() => {
    const v = this.vigente();
    return { bajo: v?.bajo ?? 0, alto: v?.alto ?? 100 };
  });
  protected readonly umbralesTexto = computed(() => {
    const v = this.vigente();
    if (!v) return 'Sin umbrales: ningún score del periodo.';
    const otros = v.perfiles > 1 ? ` ${v.perfiles} perfiles puntuaron el periodo; cada barra usa la banda con que se calculó su score.` : '';
    return `Umbrales vigentes del perfil ${v.perfil}: bajo ${textoUmbral(v.bajoPerfil)} y alto ${textoUmbral(v.altoPerfil)} (línea continua); los simulados van en línea discontinua y la zona sombreada es el descarte automático.${otros}`;
  });
  protected readonly opcionTriage = computed(() => opcionTriage(this.continua()?.triage ?? [], this.vigente(), this.simulados(), this.estilo(), this.zonaLista()));
  protected readonly resumenTriage = computed(() => resumenTriage(this.continua()?.triage ?? [], this.vigente(), this.simulados()));
  protected readonly filasTriage = computed(() => filasTriage(this.continua()?.triage ?? []));

  private readonly sospecha = computed(() => this.datos()?.sospecha ?? null);
  protected readonly filasSospecha = computed(() => {
    const s = this.sospecha();
    return s ? filasSospecha(s) : [];
  });
  protected readonly sospechaTexto = computed(() => {
    const f1 = this.sospecha()?.f1;
    return f1 === null || f1 === undefined ? 'No calculable' : `F1 ${this.pct(f1)}`;
  });
  protected readonly sospechaDetalle = computed(() => {
    const s = this.sospecha();
    if (!s) return 'Ninguna persona aprobó ni rechazó reportes con score en el periodo.';
    return `Precisión ${textoFraccion(s.precision)} · Recall ${textoFraccion(s.recall)} · ${this.entero(s.sinVerificar)} sin verificar`;
  });
  protected readonly sospechaPequena = computed(() => {
    const s = this.sospecha();
    return !!s && (s.precision.nPequeno || s.recall.nPequeno);
  });

  protected readonly auc = computed(() => aucDesdeTriage(this.continua()?.triage ?? []));
  protected readonly aucTexto = computed(() => {
    const a = this.auc();
    return a ? formatearNumero(a.auc, 2) : 'No calculable';
  });
  protected readonly aucDetalle = computed(() => {
    const a = this.auc();
    if (!a) return 'Hacen falta rechazos por manipulación y reportes aprobados o rechazados por otro motivo en el periodo.';
    return `IC 95 % (Hanley-McNeil): ${formatearNumero(a.bajo, 2)}–${formatearNumero(a.alto, 2)} · ${this.entero(a.positivos)} rechazos por manipulación frente a ${this.entero(a.negativos)} legítimos`;
  });

  private readonly codigo = computed(() => this.datos()?.codigo ?? null);
  protected readonly codigoTexto = computed(() => {
    const c = this.codigo();
    return c?.exacta.valor != null ? this.pct(c.exacta.valor) : 'No calculable';
  });
  /** Exacta y top-k con su x de n y su IC de Wilson; el chip «n pequeño» si cualquiera de las dos lo tiene. */
  protected readonly codigoDetalle = computed(() => {
    const c = this.codigo();
    if (!c) return 'Sin aprobaciones con código confirmado en el periodo.';
    const topK = c.topK ? ` · entre las candidatas (top-k): ${textoFraccion(c.topK)}` : '';
    return `Exacta: ${textoFraccion(c.exacta)}${topK} · ${this.entero(c.sinPropuesta)} sin propuesta`;
  });
  protected readonly codigoPequeno = computed(() => {
    const c = this.codigo();
    return !!c && (c.exacta.nPequeno || !!c.topK?.nPequeno);
  });
  protected readonly matriz = computed(() => {
    const d = this.continua();
    return d ? matrizCodigos(d.clasificacion) : null;
  });
  protected readonly filasCodigoFuente = computed(() => filasCodigoPorFuente(this.continua()?.clasificacion ?? { aprobaciones: 0, pares: [] }));

  protected readonly latenciaTexto = computed(() => {
    const t = this.continua()?.total;
    return t?.p95_ms != null ? formatearMs(t.p95_ms) : 'Sin medición';
  });
  protected readonly latenciaDetalle = computed(() => {
    const t = this.continua()?.total;
    if (!t || t.p50_ms === null) return 'Ningún análisis completado en el periodo.';
    return `p50 ${formatearMs(t.p50_ms)} · ${this.entero(t.corridas)} análisis completados`;
  });
  protected readonly filasIntervalosEtapas = computed(() => {
    const d = this.continua();
    return d ? filasIntervalosEtapas(d.etapas, d.total) : [];
  });
  protected readonly filasEtapas = computed(() => filasEtapas(this.continua()?.etapas ?? []));
  protected readonly filasSenales = computed(() => filasSenales(this.continua()?.senales ?? []));
  protected readonly filasGuardrails = computed(() => filasGuardrails(this.continua()?.guardrails ?? []));
  protected readonly filasCosto = computed(() => filasCosto(this.continua()?.costo ?? { corridas: 0, componentes: [] }));
  protected readonly costoTexto = computed(() => {
    const c = this.continua()?.costo;
    if (!c) return '';
    const total = costoTotal(c);
    const corridas = `${this.entero(c.corridas)} ${c.corridas === 1 ? 'corrida de análisis' : 'corridas de análisis'} del origen (también las no vigentes)`;
    return total === null ? `${SIN_COSTO} · ${corridas}.` : `Total registrado: ${textoUsd(total)} · ${corridas}.`;
  });
  protected readonly placa = computed(() => {
    const d = this.continua();
    return d ? datosPlaca(d.placa) : [];
  });

  constructor() {
    // Tras pintar con el tema nuevo, los tokens de <html> ya son los definitivos: el histograma relee sus colores.
    afterRenderEffect(() => {
      this.tema.efectivo();
      this.estilo.set(this.leerEstilo());
    });
    if (admiteRegistro(this.configEcharts?.echarts)) void import('./zona-descarte.echarts').then(() => this.zonaLista.set(true));
  }

  protected entero(n: number): string {
    return formatearNumero(n, 0);
  }

  private pct(v: number): string {
    return `${formatearNumero(v * 100, 1)} %`;
  }

  private leerEstilo() {
    const estilo = this.documento.defaultView?.getComputedStyle?.(this.documento.documentElement) ?? SIN_ESTILO;
    const paleta = leerPaletaGraficas(estilo);
    return { contexto: paleta.contexto, texto: paleta.textoSecundario, zona: estilo.getPropertyValue('--qx-bg-sunken').trim() };
  }
}
