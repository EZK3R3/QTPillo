import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, output } from '@angular/core';
import type { ScoreCardV3, Senal } from '@contratos/generated/ts/score_card.v3';

import { AvisoComponent } from './aviso.component';
import { formatearNumero } from './formato-es-co';
import { leerObservacionRecaptura, type ObservacionRecapturaVista } from './recaptura.logica';
import {
  ETIQUETA_FAMILIA,
  ETIQUETA_MOTIVO_OMISION,
  evidenciaDeterminante,
  frasePrincipal,
  ordenarPorPenalizacion,
  presentarBanda,
  resolverOmitidasEvidencia,
  resolverOmitidasGlobal,
  resumirFamilias,
  type OmitidaVista,
  variableFamilia,
  verificarAritmetica,
} from './score-card.logica';
import { SignalChipComponent } from './signal-chip.component';

interface VetoVista {
  /** Explicación humana de la comprobación que impuso el tope (nunca la clave técnica). */
  readonly explicacion: string;
  readonly orden: number | null;
}

/**
 * `ScoreCard` (§9.1) como boletín: número grande con banda, frase explicada, selector
 * reporte/evidencia, barra apilada por familia, señales por penalización descendente,
 * «Omitidas» y «Vetos» siempre presentes y el pie `Σ contribución = score bruto` verificado con
 * la tolerancia del trigger. Sin calibración nunca se muestra probabilidad.
 */
@Component({
  selector: 'qx-score-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SignalChipComponent, AvisoComponent],
  host: { 'data-testid': 'score-card' },
  template: `
    <header class="cabecera">
      <div class="total">
        <span class="numero" data-testid="score-total">{{ fmt(card().score, 0) }}</span>
        <span class="sobre">/100</span>
        <button
          type="button"
          class="ayuda"
          aria-label="Qué significa la puntuación global"
          aria-describedby="sc-ayuda-global"
          data-testid="score-ayuda-boton"
        >?</button>
        <span id="sc-ayuda-global" role="tooltip" class="tooltip" data-testid="score-ayuda-tooltip">Puntuación global de la evaluación. Índice heurístico de 0 a 100 sobre las comprobaciones evaluadas, ponderado por el perfil de análisis. No es un porcentaje de acierto del análisis, ni un porcentaje de autenticidad de la imagen, ni una probabilidad de fraude.</span>
        <span class="banda" [attr.data-tono]="banda().tono" [title]="banda().detalle" data-testid="score-banda">{{ banda().etiqueta }}</span>
      </div>
      <div class="barra" role="img" [attr.aria-label]="descripcionBarra()">
        <span class="relleno" [attr.data-tono]="banda().tono" [style.width.%]="card().score"></span>
        <span class="marca" [style.left.%]="card().umbral_bajo"></span>
        <span class="marca" [style.left.%]="card().umbral_alto"></span>
      </div>
      <p class="frase" data-testid="score-frase">{{ frase() }}</p>
      <dl class="meta">
        <div>
          <dt>Calibración</dt>
          <dd data-testid="score-calibracion">
            @if (card().calibrado) {
              Calibrado
            } @else {
              No calibrado
            }
          </dd>
        </div>
        <div><dt>Comprobaciones disponibles</dt><dd>{{ card().senales_evaluadas }} de {{ card().senales_catalogo }}</dd></div>
        @if (card().probabilidad_plagio !== null) {
          <div><dt>Posible coincidencia con otra evidencia</dt><dd>estimación {{ fmt(card().probabilidad_plagio, 2) }}</dd></div>
        }
      </dl>
      <p class="nota">Este puntaje no es una probabilidad de fraude.</p>
      @if (card().revision_sugerida) {
        <qx-aviso tono="warning" titulo="Revisión sugerida" testid="aviso-revision-sugerida">
          Las evidencias dan resultados distintos: revisalas por separado antes de decidir.
        </qx-aviso>
      }
      @if (!aritmetica().cuadra) {
        <qx-aviso tono="danger" titulo="No se puede usar esta evaluación" testid="aviso-aritmetica">
          No se puede usar esta evaluación para decidir. No registres una decisión basada en ella; informa el expediente y el código SC-SUMA.
        </qx-aviso>
      }
    </header>

    <div class="selector" role="group" aria-label="Vista de la evaluación">
      <button type="button" [attr.aria-pressed]="seleccion() === null" (click)="elegir(null)" data-testid="score-vista-agregada">
        Resultado global
      </button>
      @for (ev of card().evidencias; track ev.evidencia_id) {
        <button
          type="button"
          [attr.aria-pressed]="seleccion() === ev.evidencia_id"
          (click)="elegir(ev.evidencia_id)"
          [attr.data-testid]="'score-vista-evidencia-' + ev.orden"
        >
          Evidencia {{ ev.orden }} · {{ fmt(ev.score, 0) }}
          @if (ev.evidencia_id === determinanteId()) {
            <span class="determinante">Evidencia que fija el resultado global</span>
          }
        </button>
      }
    </div>

    @if (evidenciaActual(); as ev) {
      <section class="familias" aria-label="Aspectos que redujeron la evaluación">
        <div class="apilada" role="img" aria-label="Aspectos que redujeron la evaluación">
          @for (f of familias(); track f.familia) {
            <span [style.width.%]="f.contribucion" [style.background]="colorFamilia(f.familia)"></span>
          }
        </div>
        <ul class="leyenda">
          @for (f of familias(); track f.familia) {
            <li>
              <span class="muestra" [style.background]="colorFamilia(f.familia)"></span>
              {{ etiquetaFamilia[f.familia] }} · {{ f.senales }} {{ f.senales === 1 ? 'comprobación' : 'comprobaciones' }}
            </li>
          }
        </ul>
      </section>
      <div class="envoltura">
        <table class="tabla" data-testid="tabla-senales">
          <caption class="qx-visually-hidden">Comprobaciones de la evidencia {{ ev.orden }} por penalización descendente</caption>
          <thead>
            <tr>
              <th scope="col">Qué se observó</th>
              <th scope="col" class="num">Resultado</th>
              <th scope="col" class="num">Cuánto influyó</th>
              <th scope="col">Si pudo evaluarse</th>
            </tr>
          </thead>
          <tbody>
            @for (s of senales(); track s.clave) {
              <tr [class.inactiva]="s.estado_evaluacion !== 'evaluada'" data-testid="fila-senal">
                <td>
                  <qx-signal-chip [familia]="s.familia" />
                  <p class="explicacion">{{ s.explicacion }}</p>
                </td>
                <td class="num">{{ valorCrudo(s) }}</td>
                <td class="num penaliza">
                  <span class="mini" [style.width.%]="anchoPenalizacion(s)"></span>{{ fmt(s.penalizacion, 2) }}
                </td>
                <td class="medicion">
                  {{ medicion(s) }}
                  @if (observacionRecaptura(s); as o) {
                    <p class="observacion" data-testid="observacion-recaptura">{{ o.texto }} {{ o.aclaracion }}</p>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    } @else {
      <section aria-labelledby="sc-agregado">
        <h3 id="sc-agregado" class="subtitulo">Resultado global</h3>
        <p class="nota">Lo define la evidencia con menor puntaje. Las diferencias entre evidencias requieren revisión.</p>
        <div class="envoltura">
          <table class="tabla" data-testid="tabla-evidencias-score">
            <caption class="qx-visually-hidden">Resultado por evidencia</caption>
            <thead>
              <tr>
                <th scope="col">Evidencia</th>
                <th scope="col" class="num">Resultado</th>
                <th scope="col">Banda</th>
              </tr>
            </thead>
            <tbody>
              @for (ev of card().evidencias; track ev.evidencia_id) {
                <tr>
                  <td>Evidencia {{ ev.orden }}@if (ev.evidencia_id === determinanteId()) { <span class="determinante">Evidencia que fija el resultado global</span> }</td>
                  <td class="num">{{ fmt(ev.score, 2) }}</td>
                  <td>{{ bandaDe(ev.score) }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </section>
    }

    <div class="bloques">
      <section class="bloque" data-testid="score-vetos" aria-labelledby="sc-vetos">
        <h3 id="sc-vetos" class="subtitulo">Límites del puntaje</h3>
        @if (vetos().length) {
          <ul>
            @for (v of vetos(); track $index) {
              <li>Límite aplicado al puntaje: {{ v.explicacion }}@if (v.orden !== null) { · evidencia {{ v.orden }} }</li>
            }
          </ul>
        } @else {
          <p class="vacio">Ninguno</p>
        }
      </section>
      <section class="bloque" data-testid="score-omitidas" aria-labelledby="sc-omitidas">
        <h3 id="sc-omitidas" class="subtitulo">Comprobaciones no evaluadas</h3>
        @if (omitidas().length) {
          <ul>
            @for (o of omitidas(); track $index) {
              <li>{{ o.nombre }} — {{ o.motivo }} · {{ o.estado === 'fallida' ? 'Fallida' : 'Omitida' }}@if (o.orden !== null) { · evidencia {{ o.orden }} }</li>
            }
          </ul>
        } @else {
          <p class="vacio">Ninguna</p>
        }
      </section>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-3); font-size: var(--qx-size-sm); }
    .total { position: relative; display: flex; align-items: baseline; gap: var(--qx-space-2); flex-wrap: wrap; }
    .numero { font: var(--qx-weight-bold) var(--qx-size-display) / 1 var(--qx-font); color: var(--qx-text); }
    .sobre { color: var(--qx-text-muted); }
    /* Ayuda sutil junto al número global: solo el «?» en reposo; el texto completo aparece en hover y foco. */
    .ayuda {
      align-self: center; width: 20px; min-width: 20px; height: 20px; min-height: 20px; padding: 0;
      border: 1px solid var(--qx-border-soft); border-radius: 50%; background: var(--qx-bg);
      color: var(--qx-text-muted); cursor: help; font-size: var(--qx-size-xs); line-height: 1;
      font-weight: var(--qx-weight-bold);
    }
    .ayuda:hover, .ayuda:focus-visible { border-color: var(--qx-text-link); color: var(--qx-text-link); }
    .tooltip {
      position: absolute; top: calc(100% + 4px); left: 0; z-index: 5; max-width: 32rem; margin: 0;
      padding: var(--qx-space-2); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm);
      background: var(--qx-bg-subtle); color: var(--qx-text-body); font-size: var(--qx-size-xs);
      opacity: 0; visibility: hidden;
    }
    /* El texto completo aparece al pasar el mouse y al enfocar con teclado, nunca solo con el title nativo. */
    .ayuda:hover + .tooltip, .ayuda:focus-visible + .tooltip { opacity: 1; visibility: visible; }
    .banda { padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); font-weight: var(--qx-weight-bold); font-size: var(--qx-size-xs); }
    [data-tono='danger'].banda { background: var(--qx-danger-bg); color: var(--qx-danger); }
    [data-tono='warning'].banda { background: var(--qx-warning-bg); color: var(--qx-warning); }
    [data-tono='success'].banda { background: var(--qx-success-bg); color: var(--qx-success); }
    .barra { position: relative; height: 8px; margin-top: var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-bg-sunken); }
    .relleno { position: absolute; inset: 0 auto 0 0; border-radius: inherit; }
    .relleno[data-tono='danger'] { background: var(--qx-danger-fill); }
    .relleno[data-tono='warning'] { background: var(--qx-warning-fill); }
    .relleno[data-tono='success'] { background: var(--qx-success-fill); }
    .marca { position: absolute; top: -3px; bottom: -3px; width: 2px; background: var(--qx-text); }
    .frase { margin: var(--qx-space-2) 0 0; color: var(--qx-text); font-size: var(--qx-size-sm); }
    .meta { margin: var(--qx-space-2) 0 0; display: flex; flex-wrap: wrap; gap: var(--qx-space-1) var(--qx-space-4); }
    .meta div { display: flex; gap: var(--qx-space-1); }
    dt { color: var(--qx-text-muted); }
    dd { margin: 0; color: var(--qx-text); }
    .mono { font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); }
    .selector { display: flex; flex-wrap: wrap; gap: var(--qx-space-1); }
    .selector button { min-height: 32px; padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text-body); cursor: pointer; font-size: var(--qx-size-sm); }
    .selector button[aria-pressed='true'] { border-color: var(--qx-text-link); color: var(--qx-text-link); font-weight: var(--qx-weight-bold); }
    .determinante { margin-left: var(--qx-space-1); padding: 0 var(--qx-space-1); border-radius: var(--qx-radius-sm); background: var(--qx-info-bg); color: var(--qx-info); font-size: var(--qx-size-xs); }
    .apilada { display: flex; height: 12px; border-radius: var(--qx-radius-sm); overflow: hidden; background: var(--qx-bg-sunken); }
    .leyenda { list-style: none; margin: var(--qx-space-2) 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--qx-space-1) var(--qx-space-3); font-size: var(--qx-size-xs); }
    .muestra { display: inline-block; width: 10px; height: 10px; margin-right: 4px; border-radius: 2px; vertical-align: middle; }
    .envoltura { position: relative; overflow-x: auto; }
    .tabla { width: 100%; border-collapse: collapse; }
    th, td { padding: var(--qx-space-1) var(--qx-space-2); border-bottom: 1px solid var(--qx-border-soft); text-align: left; vertical-align: top; }
    th { font-size: var(--qx-size-xs); color: var(--qx-text-muted); font-weight: var(--qx-weight-bold); }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .inactiva { color: var(--qx-text-muted); }
    .explicacion { margin: 2px 0 0; font-size: var(--qx-size-xs); color: var(--qx-text-body); max-width: 42ch; }
    .penaliza { position: relative; }
    .mini { display: inline-block; height: 6px; margin-right: 4px; border-radius: 2px; background: var(--qx-danger-fill); vertical-align: middle; max-width: 48px; }
    .medicion { font-size: var(--qx-size-xs); }
    .observacion { margin: 2px 0 0; color: var(--qx-text-muted); }
    .pie { font-weight: var(--qx-weight-bold); color: var(--qx-success); }
    .ko { color: var(--qx-danger); font-weight: var(--qx-weight-bold); }
    .subtitulo { margin: 0; font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); }
    .nota, .vacio { margin: 0; color: var(--qx-text-muted); }
    .bloques { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: var(--qx-space-3); }
    .bloque { padding: var(--qx-space-2) var(--qx-space-3); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .bloque ul { margin: var(--qx-space-1) 0 0; padding-left: var(--qx-space-4); }
    @media (max-width: 767.98px) {
      .selector button { min-height: var(--qx-tap-min); }
      .ayuda { width: var(--qx-tap-min); min-width: var(--qx-tap-min); height: var(--qx-tap-min); min-height: var(--qx-tap-min); }
    }
  `,
})
export class ScoreCardComponent {
  readonly card = input.required<ScoreCardV3>();
  /** Evidencia a mostrar; null = vista agregada del reporte. */
  readonly evidenciaId = input<string | null>(null);
  readonly evidenciaCambio = output<string | null>();

  protected readonly fmt = formatearNumero;
  protected readonly etiquetaFamilia = ETIQUETA_FAMILIA;
  protected readonly colorFamilia = variableFamilia;

  protected readonly seleccion = linkedSignal(() => this.evidenciaId());
  protected readonly aritmetica = computed(() => verificarAritmetica(this.card()));
  protected readonly banda = computed(() => presentarBanda(this.card().score, this.card().umbral_bajo, this.card().umbral_alto));
  protected readonly frase = computed(() => frasePrincipal(this.card()));
  protected readonly determinanteId = computed(() => evidenciaDeterminante(this.card())?.evidencia_id ?? null);
  protected readonly evidenciaActual = computed(
    () => this.card().evidencias.find((e) => e.evidencia_id === this.seleccion()) ?? null,
  );
  protected readonly senales = computed(() => ordenarPorPenalizacion(this.evidenciaActual()?.senales ?? []));
  protected readonly familias = computed(() => resumirFamilias(this.evidenciaActual()?.senales ?? []));
  protected readonly maxPenalizacion = computed(() => Math.max(0, ...this.senales().map((s) => s.penalizacion)));
  protected readonly descripcionBarra = computed(() => {
    const c = this.card();
    return `Resultado ${formatearNumero(c.score, 1)}/100; zonas de evaluación baja, media y alta`;
  });

  private readonly ordenPorEvidencia = computed(
    () => new Map(this.card().evidencias.map((e) => [e.evidencia_id, e.orden] as const)),
  );

  protected readonly vetos = computed<VetoVista[]>(() => {
    const ev = this.evidenciaActual();
    const porEvidencia = ev
      ? ev.vetos.map((v) => ({ veto: v, orden: ev.orden, senales: ev.senales }))
      : this.card().vetos.map((v) => ({
          veto: v,
          orden: this.ordenPorEvidencia().get(v.evidencia_id) ?? null,
          senales: this.card().evidencias.find((e) => e.evidencia_id === v.evidencia_id)?.senales ?? [],
        }));
    return porEvidencia.map(({ veto, orden, senales }) => ({
      explicacion: senales.find((s) => s.clave === veto.clave)?.explicacion ?? 'una comprobación de la evaluación',
      orden,
    }));
  });

  protected readonly omitidas = computed<OmitidaVista[]>(() => {
    const ev = this.evidenciaActual();
    return ev ? resolverOmitidasEvidencia(ev) : resolverOmitidasGlobal(this.card());
  });

  protected elegir(evidenciaId: string | null): void {
    this.seleccion.set(evidenciaId);
    this.evidenciaCambio.emit(evidenciaId);
  }

  protected bandaDe(score: number): string {
    return presentarBanda(score, this.card().umbral_bajo, this.card().umbral_alto).etiqueta;
  }

  protected valorCrudo(s: Senal): string {
    // La recaptura no expone su indicador numérico (no calibrado): solo la observación en palabras.
    if (s.familia === 'recaptura') return '—';
    if (s.valor !== null) return formatearNumero(s.valor, 3);
    if (s.valor_bool !== null) return s.valor_bool ? 'Sí' : 'No';
    return '—';
  }

  /** Observación de recaptura en lenguaje claro para la fila de su familia; `null` en las demás. */
  protected observacionRecaptura(s: Senal): ObservacionRecapturaVista | null {
    return s.familia === 'recaptura' ? leerObservacionRecaptura(s) : null;
  }

  protected medicion(s: Senal): string {
    const confianza = s.confianza !== null ? ` · confianza estimada ${formatearNumero(s.confianza, 2)}` : '';
    if (s.estado_evaluacion === 'evaluada') return `Evaluada${confianza}`;
    // Shadow: el detector se ejecutó y se registra para medirlo, pero no pesa en el score ni en la decisión.
    if (s.estado_evaluacion === 'shadow') return `En observación (no cuenta en el score)${confianza}`;
    const motivo = s.motivo_omision ? ETIQUETA_MOTIVO_OMISION[s.motivo_omision] : 'sin motivo';
    return `${s.estado_evaluacion === 'omitida' ? 'Omitida' : 'Fallida'}: ${motivo}`;
  }

  protected anchoPenalizacion(s: Senal): number {
    const max = this.maxPenalizacion();
    return max > 0 ? Math.round((s.penalizacion / max) * 100) : 0;
  }
}
