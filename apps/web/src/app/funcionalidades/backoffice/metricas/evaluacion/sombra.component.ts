import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, afterRenderEffect, computed, inject, input, linkedSignal, signal } from '@angular/core';

import { GraficaComponent } from '../../../../compartido/graficas/grafica.component';
import { MatrizCalorComponent } from '../../../../compartido/graficas/matriz-calor.component';
import { TablaDatosComponent } from '../../../../compartido/graficas/tabla-datos.component';
import { TarjetaKpiComponent } from '../../../../compartido/graficas/tarjeta-kpi.component';
import { leerPaletaGraficas, type PaletaGraficas } from '../../../../compartido/graficas/tema-graficas';
import { TemaService } from '../../../../compartido/tema/tema.service';
import { AvisoComponent } from '../../../../compartido/ui/aviso.component';
import { EsqueletoComponent } from '../../../../compartido/ui/esqueleto.component';
import { formatearNumero } from '../../../../compartido/ui/formato-es-co';
import { ETIQUETA_ORIGEN, ETIQUETA_PARTICION, sufijoOrigen, type OrigenDato, type Particion } from '../metricas.logica';
import { TablaMetricasComponent } from '../tabla-metricas.component';
import { textoProcedencia } from './benchmark.logica';
import type { Fuente } from './mapa-evidencia.logica';
import { SombraCandidatosComponent } from './sombra-candidatos.component';
import {
  COLUMNAS_CURVA,
  COLUMNAS_SEGMENTOS,
  DETECTORES_SOMBRA,
  ETIQUETA_DETECTOR,
  ETIQUETA_EXCLUSION,
  corteMasCercano,
  excluidosUnicos,
  filasCurva,
  filasSegmentos,
  formatearCorte,
  localizacion,
  matrizConfusion,
  muestrasEvaluadas,
  opcionCurvaRecaptura,
  puntoEn,
  puntosCorte,
  textoCausa,
  textoFraccion,
  textoLatencias,
  type DetectorSombra,
  type SombraCargada,
} from './sombra.logica';

const SIN_ESTILO = { getPropertyValue: () => '' };

interface SeccionSombra {
  readonly detector: DetectorSombra;
  readonly titulo: string;
  readonly estado: 'ok' | 'vacio' | 'error';
  readonly codigo: string;
  readonly procedencia: string;
  readonly noOficial: boolean;
  readonly causas: readonly string[];
}

/**
 * Detectores en sombra (EV-12): por detector, la última corrida del origen y la partición que lo evaluó, con las
 * insignias «En sombra: no decide» (`insignia-sombra`) y, si el bloque lo declara, «No oficial» con sus causas
 * (`insignia-no-oficial`). Recaptura: curva de operación por corte (`grafica-curva-recaptura`, con el corte declarado y el
 * elegido), `selector-corte`, matriz 2×2 del corte elegido (`matriz-confusion-recaptura`), abstenciones, fallos,
 * cobertura, latencias y segmentos. Generada por IA y splicing: `qx-sombra-candidatos`; splicing añade la localización
 * (`sombra-splicing-localizacion`). Excluidos en `lista-excluidos`. Toda gráfica con su tabla; con `simulado`, sufijo e
 * insignia en cada una.
 */
@Component({
  selector: 'qx-evaluacion-sombra',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, EsqueletoComponent, GraficaComponent, MatrizCalorComponent, TablaDatosComponent, TablaMetricasComponent, TarjetaKpiComponent, SombraCandidatosComponent],
  template: `
    <div class="sombra" data-testid="panel-sombra" [attr.data-origen]="origen()" [class.recargando]="recargando()">
      <p class="nota">
        Modelos que se miden con el benchmark sin decidir nada en producción: sus cifras orientan, no califican reportes. Cada detector
        muestra su última corrida con el origen y la partición elegidos.
      </p>
      @switch (fuente().estado) {
        @case ('pendiente') {
          <qx-esqueleto [lineas]="6" alto="28px" />
        }
        @case ('error') {
          <qx-aviso tono="danger" testid="error-sombra">No pudimos leer los detectores en sombra ({{ codigoError() }}).</qx-aviso>
        }
        @default {
          @for (s of secciones(); track s.detector) {
            <section class="detector" [attr.data-testid]="'sombra-' + s.detector" [attr.data-origen]="origen()" [attr.aria-labelledby]="'titulo-sombra-' + s.detector">
              <h3 [id]="'titulo-sombra-' + s.detector">{{ s.titulo }}{{ sufijo() }}</h3>
              @if (s.estado === 'vacio') {
                <p class="nota" [attr.data-testid]="'sombra-' + s.detector + '-vacio'">{{ fraseVacia() }}</p>
              } @else if (s.estado === 'error') {
                <qx-aviso tono="warning">No pudimos leer este detector ({{ s.codigo }}).</qx-aviso>
              } @else {
                <div class="insignias">
                  <span class="insignia" data-testid="insignia-sombra">En sombra: no decide</span>
                  @if (s.noOficial) {
                    <span class="insignia" data-testid="insignia-no-oficial">No oficial</span>
                  }
                  @if (simulado()) {
                    <span class="insignia simulado" data-testid="aviso-simulado">Simulado</span>
                  }
                </div>
                <p class="nota">{{ s.procedencia }}</p>
                @if (s.causas.length) {
                  <p class="nota">No es oficial porque {{ s.causas.join('; ') }}.</p>
                }
                @switch (s.detector) {
                  @case ('recaptura') {
                    @if (recaptura(); as r) {
                      <label class="campo">
                        <span>Corte del detector</span>
                        <select (change)="elegirCorte($event)" data-testid="selector-corte">
                          @for (p of puntos(); track p.corte) {
                            <option [value]="p.corte" [selected]="p.corte === corte()">{{ corteTexto(p.corte) }}{{ p.corte === declarado() ? ' (declarado)' : '' }}</option>
                          }
                        </select>
                      </label>
                      <qx-grafica
                        [opciones]="opcionCurva()"
                        [titulo]="'Curva de operación por corte' + sufijo()"
                        resumen="Precisión, recall, F1 y cobertura del detector de recaptura según el corte, con el corte declarado y el elegido"
                        testid="grafica-curva-recaptura"
                      >
                        @if (simulado()) {
                          <p class="insignia simulado" data-testid="aviso-simulado">Simulado: no es evidencia del reto</p>
                        }
                        <qx-tabla-datos caption="Curva de operación: métricas y conteos por corte" [columnas]="columnasCurva" [filas]="filasCurva()" testid="tabla-curva-recaptura" />
                      </qx-grafica>
                      @if (punto(); as p) {
                        <qx-matriz-calor
                          [caption]="'Matriz de confusión en el corte ' + corteTexto(p.corte) + sufijo()"
                          [filas]="matriz().filas"
                          [columnas]="matriz().columnas"
                          [valores]="matriz().valores"
                          esquina="Real \\ Detector"
                          [resaltarDiagonal]="true"
                          testid="matriz-confusion-recaptura"
                        />
                        <dl class="cifras" data-testid="cifras-corte-recaptura">
                          <div><dt>Precisión</dt><dd>{{ fraccionTexto(p.precision) }}</dd></div>
                          <div><dt>Recall</dt><dd>{{ fraccionTexto(p.recall) }}</dd></div>
                          <div><dt>Cobertura</dt><dd>{{ tasa(p.cobertura) }}</dd></div>
                          <div><dt>Abstenciones · no evaluables · fallos</dt><dd>{{ entero(p.abstenciones) }} · {{ entero(p.noEvaluables) }} · {{ entero(p.fallos) }}</dd></div>
                          <div><dt>Muestras evaluadas</dt><dd>{{ fraccionTexto(evaluadas()) }}</dd></div>
                          <div><dt>Latencias</dt><dd>{{ latencias() }}</dd></div>
                        </dl>
                      }
                      @if (r.bloque.segmentos.length) {
                        <qx-tabla-metricas caption="Segmentos del dataset" [columnas]="columnasSegmentos" [filas]="segmentos()" testid="segmentos-recaptura" />
                      }
                    }
                  }
                  @case ('ia_generada') {
                    @if (iaGenerada(); as r) {
                      <qx-sombra-candidatos [resultados]="r.bloque.resultados" clave="ia" [simulado]="simulado()" [sufijo]="sufijo()" [metadatos]="metadatos()" />
                    }
                  }
                  @case ('splicing') {
                    @if (splicing(); as r) {
                      <div class="tarjetas" data-testid="sombra-splicing-localizacion" role="group" aria-label="Localización de la zona editada">
                        <qx-tarjeta-kpi etiqueta="IoU media" [valor]="tasa(ubicacion()!.iouMedia)" detalle="Solapamiento entre la zona marcada y la real" [origen]="origen()" testid="loc-iou-media" />
                        <qx-tarjeta-kpi etiqueta="IoU mediana" [valor]="tasa(ubicacion()!.iouP50)" [origen]="origen()" testid="loc-iou-p50" />
                        <qx-tarjeta-kpi etiqueta="Cobertura del mapa" [valor]="fraccionTexto(ubicacion()!.cobertura)" detalle="Muestras con mapa de las que tienen zona marcada" [origen]="origen()" testid="loc-cobertura" />
                      </div>
                      <qx-sombra-candidatos [resultados]="r.bloque.resultados" clave="splicing" [simulado]="simulado()" [sufijo]="sufijo()" [metadatos]="metadatos()" />
                    }
                  }
                }
              }
            </section>
          }
          @if (excluidos().length) {
            <section class="detector" data-testid="lista-excluidos" aria-labelledby="titulo-excluidos">
              <h3 id="titulo-excluidos">Candidatos excluidos de la evaluación</h3>
              <ul>
                @for (e of excluidos(); track e.candidato + e.causa) {
                  <li>{{ e.candidato }}: {{ etiquetaExclusion[e.causa] }}</li>
                }
              </ul>
            </section>
          }
        }
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .sombra { display: flex; flex-direction: column; gap: var(--qx-space-4); transition: opacity .2s; }
    .recargando { opacity: .6; }
    .detector { display: flex; flex-direction: column; gap: var(--qx-space-3); padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
    h3 { margin: 0; font-size: var(--qx-size-body); }
    .nota { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .insignias { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .insignia { align-self: flex-start; margin: 0; padding: 2px var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-pill); color: var(--qx-text); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    .simulado { border-color: transparent; background: var(--qx-warning-bg); color: var(--qx-warning); }
    .campo { display: flex; flex-direction: column; gap: 2px; max-width: 16rem; font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    select { min-height: var(--qx-tap-min); padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); font: inherit; font-weight: var(--qx-weight-regular); }
    .cifras { display: grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); gap: var(--qx-space-2); margin: 0; font-size: var(--qx-size-sm); }
    dt { color: var(--qx-text-muted); }
    dd { margin: 0; color: var(--qx-text); font-variant-numeric: tabular-nums; }
    .tarjetas { display: grid; grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr)); gap: var(--qx-space-3); }
    ul { margin: 0; padding-left: var(--qx-space-4); font-size: var(--qx-size-sm); }
    @media (prefers-reduced-motion: reduce) { .sombra { transition: none; } }
  `,
})
export class SombraComponent {
  readonly fuente = input.required<Fuente<SombraCargada>>();
  readonly origen = input<OrigenDato>('real');
  readonly particion = input<Particion>('test');
  readonly recargando = input(false);

  private readonly tema = inject(TemaService);
  private readonly documento = inject(DOCUMENT);
  private readonly paleta = signal<PaletaGraficas>(this.leerPaleta());

  protected readonly columnasCurva = COLUMNAS_CURVA;
  protected readonly columnasSegmentos = COLUMNAS_SEGMENTOS;
  protected readonly etiquetaExclusion = ETIQUETA_EXCLUSION;
  protected readonly corteTexto = formatearCorte;
  protected readonly fraccionTexto = textoFraccion;
  /** Cifra entera en es-CO, con punto de miles. */
  protected readonly entero = (n: number): string => formatearNumero(n, 0);

  protected readonly simulado = computed(() => this.origen() === 'simulado');
  protected readonly sufijo = computed(() => sufijoOrigen(this.origen()));
  protected readonly datos = computed(() => {
    const f = this.fuente();
    return f.estado === 'listo' ? f.datos : null;
  });
  protected readonly codigoError = computed(() => {
    const f = this.fuente();
    return f.estado === 'error' ? f.codigo : '';
  });
  protected readonly fraseVacia = computed(
    () =>
      `Ninguna corrida con origen «${ETIQUETA_ORIGEN[this.origen()]}» y partición «${ETIQUETA_PARTICION[this.particion()]}» evaluó este detector. Aparece al registrar una corrida del benchmark que lo incluya.`,
  );
  protected readonly metadatos = computed(() => [`Origen: ${ETIQUETA_ORIGEN[this.origen()]}`, `Partición: ${this.particion()}`, 'Detector en sombra: no decide']);

  protected readonly secciones = computed<SeccionSombra[]>(() => {
    const d = this.datos();
    return d
      ? DETECTORES_SOMBRA.map((detector) => {
          const r = d[detector];
          const base = { detector, titulo: ETIQUETA_DETECTOR[detector], codigo: '', procedencia: '', noOficial: false, causas: [] as string[] };
          if (r.estado === 'vacio') return { ...base, estado: 'vacio' as const };
          if (r.estado === 'error') return { ...base, estado: 'error' as const, codigo: r.codigo };
          return {
            ...base,
            estado: 'ok' as const,
            procedencia: textoProcedencia(r.procedencia),
            noOficial: r.bloque.oficialidad === 'no_oficial',
            causas: r.bloque.causas_no_oficialidad.map(textoCausa),
          };
        })
      : [];
  });

  protected readonly recaptura = computed(() => {
    const r = this.datos()?.recaptura;
    return r?.estado === 'ok' ? r : null;
  });
  protected readonly iaGenerada = computed(() => {
    const r = this.datos()?.ia_generada;
    return r?.estado === 'ok' ? r : null;
  });
  protected readonly splicing = computed(() => {
    const r = this.datos()?.splicing;
    return r?.estado === 'ok' ? r : null;
  });
  protected readonly excluidos = computed(() => excluidosUnicos(this.splicing()?.bloque.candidatos_excluidos, this.datos()?.excluidos));

  protected readonly puntos = computed(() => {
    const r = this.recaptura();
    return r ? puntosCorte(r.bloque) : [];
  });
  protected readonly declarado = computed(() => {
    const r = this.recaptura();
    return r ? corteMasCercano(r.bloque, r.bloque.corte_reporte) : null;
  });
  /** Corte elegido: el declarado hasta que la persona elija otro; vuelve al declarado si llega otro bloque. */
  protected readonly corte = linkedSignal(() => this.declarado());
  protected readonly punto = computed(() => {
    const r = this.recaptura();
    const corte = this.corte();
    return r && corte !== null ? puntoEn(r.bloque, corte) : null;
  });
  protected readonly matriz = computed(() => matrizConfusion(this.punto()!));
  protected readonly opcionCurva = computed(() => {
    const r = this.recaptura()!;
    const paleta = this.paleta();
    return opcionCurvaRecaptura(r.bloque, this.corte() ?? r.bloque.corte_reporte, { referencia: paleta.contexto, texto: paleta.textoSecundario, fondo: paleta.fondo });
  });
  protected readonly filasCurva = computed(() => filasCurva(this.recaptura()!.bloque));
  protected readonly segmentos = computed(() => filasSegmentos(this.recaptura()!.bloque.segmentos));
  protected readonly evaluadas = computed(() => muestrasEvaluadas(this.recaptura()!.bloque));
  protected readonly latencias = computed(() => textoLatencias(this.recaptura()!.bloque.latencias_ms));
  protected readonly ubicacion = computed(() => {
    const s = this.splicing();
    return s ? localizacion(s.bloque.localizacion) : null;
  });

  constructor() {
    // Tras pintar con el tema nuevo, los tokens de <html> ya son los definitivos: las líneas de referencia releen el color.
    afterRenderEffect(() => {
      this.tema.efectivo();
      this.paleta.set(this.leerPaleta());
    });
  }

  protected tasa(valor: number | null): string {
    return valor === null ? 'No calculable' : `${formatearNumero(valor * 100, 1)} %`;
  }

  protected elegirCorte(evento: Event): void {
    const texto = (evento.target as HTMLSelectElement).value;
    const valor = Number(texto);
    if (texto !== '' && Number.isFinite(valor)) this.corte.set(valor);
  }

  private leerPaleta(): PaletaGraficas {
    const ventana = this.documento.defaultView;
    return leerPaletaGraficas(ventana?.getComputedStyle?.(this.documento.documentElement) ?? SIN_ESTILO);
  }
}
