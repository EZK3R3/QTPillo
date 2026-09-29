import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, afterRenderEffect, computed, inject, signal } from '@angular/core';
import type { MetricasImpactoV1 } from '@contratos/generated/ts/metricas_impacto.v1';
import { use } from 'echarts/core';
import { install as SankeyChart } from 'echarts/lib/chart/sankey/install.js';

import { GraficaComponent } from '../../../../compartido/graficas/grafica.component';
import { MatrizCalorComponent } from '../../../../compartido/graficas/matriz-calor.component';
import { TablaDatosComponent } from '../../../../compartido/graficas/tabla-datos.component';
import { TarjetaKpiComponent } from '../../../../compartido/graficas/tarjeta-kpi.component';
import { leerPaletaGraficas, type PaletaGraficas } from '../../../../compartido/graficas/tema-graficas';
import { TemaService } from '../../../../compartido/tema/tema.service';
import { AvisoComponent } from '../../../../compartido/ui/aviso.component';
import { EsqueletoComponent } from '../../../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../../../compartido/ui/estado-vacio.component';
import { formatearFechaHora, formatearNumero } from '../../../../compartido/ui/formato-es-co';
import { CargaSeccion } from '../evaluacion/carga-seccion';
import { FiltrosMetricasComponent, type FiltrosMetricas, type NotasFiltros } from '../filtros/filtros-metricas.component';
import { AVISO_SIMULADO, ETIQUETA_ORIGEN, ORIGENES, sufijoOrigen, type OrigenDato } from '../metricas.logica';
import { OperacionService, type CiudadFiltro } from '../operacion/operacion.service';
import { rangoPorDefecto, type RangoFechas } from '../periodo.logica';
import { TablaMetricasComponent } from '../tabla-metricas.component';
import { ImpactoCiudadaniaComponent } from './ciudadania.component';
import {
  COLUMNAS_FLUJO,
  COLUMNAS_INFRACCIONES,
  COLUMNAS_VIAS,
  DIAS_IMPACTO,
  altoInfracciones,
  concordanciaVehiculos,
  ejesDecisiones,
  ejesVehiculos,
  filasFlujo,
  filasInfracciones,
  filasVias,
  impactoVacio,
  kpisImpacto,
  mensajeErrorImpacto,
  metadatosImpacto,
  nombreCsv,
  opcionFlujo,
  opcionInfracciones,
  resumenFlujo,
  resumenInfracciones,
  resumenPeriodoImpacto,
  textoIc,
  valorFraccion,
  valoresDecisiones,
  valoresVehiculos,
} from './impacto.logica';
import { ImpactoService } from './impacto.service';
import { ImpactoTerritorioComponent } from './territorio.component';

// GR-08, DD-7: el Sankey del recorrido se registra solo aquí, en el chunk diferido de esta vista (nunca en
// `echarts-modular.ts`, que comparten el mapa y las demás vistas). Por su ruta, como las series de `echarts-modular.ts`
// (src/tipos/librerias-echarts.d.ts).
use([SankeyChart]);

const SIN_ESTILO = { getPropertyValue: () => '' };

const NOTAS_FILTROS: NotasFiltros = {
  origen: 'Real y simulado nunca se mezclan.',
  periodo: 'Días de Bogotá por fecha de recepción.',
  ciudad: 'El ranking por comunas solo existe para Medellín.',
};

/**
 * Vista «Infracciones y ciudadanía» de `/backoffice/metricas` (`?vista=impacto`, IM-01..IM-09; validador y
 * administrador): `metricas_impacto.v1` por origen explícito (real por defecto), periodo de Bogotá (90 días al abrir) y
 * ciudad, con la fila de filtros `qx-filtros-metricas` (prefijo `im`). Indicadores, recorrido Recibidos → banda de la IA →
 * resultado (Sankey), infracciones por código (barras apiladas), vehículo declarado × detectado y decisiones acción ×
 * motivo (matrices), ciudadanía y placas en cantidades exactas (DA-80: nunca placas, listas ni rankings de placas o
 * personas) y el ranking por comunas del mapa territorial. Toda gráfica con su tabla; `simulado` etiquetado en cada bloque
 * y nunca mezclado con `real` (cambiar el origen vacía lo mostrado antes de pedir); los reportes sin origen van aparte
 * (DA-67). Cambiar el periodo o la ciudad relee conservando el cuadro. El contenedor lee `origenActual`.
 */
@Component({
  selector: 'qx-metricas-impacto',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AvisoComponent,
    EsqueletoComponent,
    EstadoVacioComponent,
    FiltrosMetricasComponent,
    GraficaComponent,
    ImpactoCiudadaniaComponent,
    ImpactoTerritorioComponent,
    MatrizCalorComponent,
    TablaDatosComponent,
    TablaMetricasComponent,
    TarjetaKpiComponent,
  ],
  template: `
    <div class="impacto" data-testid="panel-impacto" [attr.data-origen]="origen()">
      <p class="intro">
        Qué pasa con los reportes del piloto después de la IA y quién los hace: recorrido hasta la decisión, infracciones, vehículos,
        participación ciudadana, placas (solo cantidades) y comunas. Cifras exactas para validación y administración.
      </p>
      <qx-filtros-metricas prefijo="im" etiqueta="Filtros de infracciones y ciudadanía" [valor]="valorFiltros()" [mostrarCiudad]="true" [ciudades]="ciudades()" [notas]="notas" (cambio)="alCambiarFiltros($event)" />

      @if (simulado()) {
        <qx-aviso tono="warning" titulo="Datos simulados" testid="im-aviso-simulado">{{ avisoSimulado }}</qx-aviso>
      }

      @switch (carga.fuente().estado) {
        @case ('pendiente') {
          <qx-esqueleto [lineas]="6" alto="28px" />
        }
        @case ('error') {
          <qx-aviso tono="danger" testid="error-impacto">{{ mensajeError() }} ({{ codigoError() }})</qx-aviso>
        }
        @default {
          @if (datos(); as d) {
            <div class="contenido" [class.recargando]="carga.recargando()">
              <p class="nota" data-testid="im-periodo">{{ periodo() }} · calculado el {{ fechaHora(d.generado_en) }}</p>
              @if (d.universo.sin_origen > 0) {
                <qx-aviso tono="info" titulo="Reportes sin origen" testid="im-sin-origen">
                  {{ entero(d.universo.sin_origen) }} {{ d.universo.sin_origen === 1 ? 'reporte del rango aún no tiene' : 'reportes del rango aún no tienen' }} score vigente: no
                  tienen origen y no entran en ninguna cifra de esta vista. Son los mismos para real y simulado.
                </qx-aviso>
              }
              @if (vacio() || d.universo.reportes === 0) {
                <qx-estado-vacio [titulo]="vacio() ? 'Sin reportes en el rango' : 'Sin reportes de este origen'" [frase]="fraseVacia()" data-testid="estado-vacio-impacto" />
              } @else {
                <h3 class="titulo">Indicadores{{ sufijo() }}</h3>
                <div class="kpis" role="list" aria-label="Indicadores de infracciones y ciudadanía" data-testid="kpis-impacto">
                  @for (k of kpis(); track k.testid; let primero = $first) {
                    <qx-tarjeta-kpi role="listitem" [etiqueta]="k.etiqueta + sufijo()" [valor]="k.valor" [detalle]="k.detalle" [fuente]="fuente()" [origen]="d.origen" [principal]="primero" [testid]="k.testid">
                      @if (k.nPequeno) {
                        <span class="chip" data-testid="chip-n-pequeno">n pequeño</span>
                      }
                    </qx-tarjeta-kpi>
                  }
                </div>

                <section class="bloque" aria-labelledby="im-titulo-flujo" [attr.data-origen]="d.origen">
                  <h3 id="im-titulo-flujo">Recorrido de los reportes{{ sufijo() }}</h3>
                  @if (simulado()) {
                    <p class="simulado" data-testid="aviso-simulado">Simulado: no es evidencia del reto</p>
                  }
                  <qx-grafica [opciones]="opcionFlujo()" [titulo]="'Recibidos → banda sugerida por la IA → resultado' + sufijo()" [resumen]="resumenFlujo()" [alto]="380" testid="grafica-flujo">
                    <qx-tabla-datos [caption]="'Reportes por banda de la IA y resultado' + sufijo()" [columnas]="columnasFlujo" [filas]="filasFlujo()" [descargable]="true" [nombreArchivo]="csv('flujo')" [metadatosCsv]="metadatos()" testid="tabla-flujo" />
                  </qx-grafica>
                  <p class="nota">La aprobación de los indicadores se calcula entre aprobados y rechazados: un devuelto no es una decisión final.</p>
                </section>

                <section class="bloque" aria-labelledby="im-titulo-infracciones" [attr.data-origen]="d.origen">
                  <h3 id="im-titulo-infracciones">Infracciones propuestas por la IA{{ sufijo() }}</h3>
                  @if (simulado()) {
                    <p class="simulado" data-testid="aviso-simulado">Simulado: no es evidencia del reto</p>
                  }
                  @if (d.infracciones.codigos.length) {
                    <qx-grafica [opciones]="opcionInfracciones()" [titulo]="'Reportes por código propuesto y su resultado' + sufijo()" [resumen]="resumenInfracciones()" [alto]="altoInfracciones()" testid="grafica-infracciones">
                      <qx-tabla-datos [caption]="'Infracciones por código propuesto' + sufijo()" [columnas]="columnasInfracciones" [filas]="filasInfracciones()" [descargable]="true" [nombreArchivo]="csv('infracciones')" [metadatosCsv]="metadatos()" testid="tabla-infracciones" />
                    </qx-grafica>
                  } @else {
                    <p class="nota" data-testid="im-infracciones-vacio">Ningún reporte del periodo tiene una propuesta de código de la IA.</p>
                  }
                  <p class="nota" data-testid="im-sin-propuesta">
                    {{ entero(d.infracciones.sin_propuesta) }} {{ d.infracciones.sin_propuesta === 1 ? 'reporte' : 'reportes' }} sin propuesta de código. La propuesta es la de mayor
                    confianza del análisis vigente; «Aprobados con este código» cuenta las aprobaciones que la persona confirmó con ese código, tuvieran o no esa propuesta.
                  </p>
                </section>

                <section class="bloque" aria-labelledby="im-titulo-vehiculos" [attr.data-origen]="d.origen">
                  <h3 id="im-titulo-vehiculos">Vehículo declarado frente al detectado{{ sufijo() }}</h3>
                  @if (simulado()) {
                    <p class="simulado" data-testid="aviso-simulado">Simulado: no es evidencia del reto</p>
                  }
                  @if (d.vehiculos.length) {
                    <qx-matriz-calor
                      [caption]="'Reportes por tipo declarado por la persona (filas) y tipo detectado (columnas)' + sufijo()"
                      [filas]="ejesVehiculos().filas"
                      [columnas]="ejesVehiculos().columnas"
                      [valores]="valoresVehiculos()"
                      esquina="Declarado \\ Detectado"
                      [resaltarDiagonal]="true"
                      testid="matriz-vehiculos"
                    />
                    <p class="nota" data-testid="im-vehiculos-concordancia">{{ concordancia() }}</p>
                  } @else {
                    <p class="nota">Ningún reporte del periodo tiene tipo declarado ni vehículo detectado.</p>
                  }
                </section>

                <qx-impacto-ciudadania [datos]="d" [metadatos]="metadatos()" />

                <section class="bloque" aria-labelledby="im-titulo-decisiones" [attr.data-origen]="d.origen">
                  <h3 id="im-titulo-decisiones">Decisiones humanas{{ sufijo() }}</h3>
                  @if (simulado()) {
                    <p class="simulado" data-testid="aviso-simulado">Simulado: no es evidencia del reto</p>
                  }
                  @if (d.decisiones.length) {
                    <qx-matriz-calor
                      [caption]="'Decisiones por acción y categoría de motivo' + sufijo()"
                      [filas]="ejesDecisiones().filas"
                      [columnas]="ejesDecisiones().columnas"
                      [valores]="valoresDecisiones()"
                      esquina="Acción \\ Motivo"
                      testid="matriz-decisiones"
                    />
                    <qx-tabla-metricas [caption]="'Decisiones por vía' + sufijo()" [columnas]="columnasVias" [filas]="filasVias()" testid="tabla-vias" />
                  } @else {
                    <p class="nota" data-testid="im-decisiones-vacio">Ninguna decisión humana sobre los reportes del periodo.</p>
                  }
                </section>
              }
            </div>
          }
        }
      }

      <qx-impacto-territorio [origen]="origen()" [rango]="rango()" [ciudad]="ciudad()" />
    </div>
  `,
  styles: `
    :host { display: block; }
    .impacto, .contenido { display: flex; flex-direction: column; gap: var(--qx-space-4); }
    .contenido { transition: opacity .2s; }
    .recargando { opacity: .6; }
    .intro, .nota { margin: 0; max-width: 80ch; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .titulo, h3 { margin: 0; font-size: var(--qx-size-body); color: var(--qx-text); }
    .kpis { display: grid; grid-template-columns: repeat(auto-fill, minmax(13rem, 1fr)); gap: var(--qx-space-3); }
    .chip { align-self: flex-start; padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-pill); font-size: var(--qx-size-xs); color: var(--qx-text); }
    .bloque { display: flex; flex-direction: column; gap: var(--qx-space-3); padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
    .simulado { align-self: flex-start; margin: 0; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg); color: var(--qx-warning); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    @media (prefers-reduced-motion: reduce) { .contenido { transition: none; } }
  `,
})
export class MetricasImpactoComponent {
  private readonly servicio = inject(ImpactoService);
  private readonly operacion = inject(OperacionService);
  private readonly tema = inject(TemaService);
  private readonly documento = inject(DOCUMENT);

  protected readonly notas = NOTAS_FILTROS;
  protected readonly avisoSimulado = AVISO_SIMULADO;
  protected readonly fechaHora = formatearFechaHora;
  /** Cifra entera en es-CO, con punto de miles. */
  protected readonly entero = (n: number): string => formatearNumero(n, 0);
  protected readonly columnasFlujo = COLUMNAS_FLUJO;
  protected readonly columnasInfracciones = COLUMNAS_INFRACCIONES;
  protected readonly columnasVias = COLUMNAS_VIAS;

  protected readonly origen = signal<OrigenDato>('real');
  protected readonly rango = signal<RangoFechas>(rangoPorDefecto(new Date(), DIAS_IMPACTO));
  protected readonly ciudad = signal<string | null>(null);
  protected readonly ciudades = signal<readonly CiudadFiltro[]>([]);
  private readonly descripciones = signal<ReadonlyMap<string, string>>(new Map());
  /** Origen de lo que se muestra: el contenedor lo refleja en `data-origen` de `pantalla-metricas`. */
  readonly origenActual = this.origen.asReadonly();

  protected readonly carga = new CargaSeccion<MetricasImpactoV1>();
  protected readonly datos = this.carga.datos;
  private readonly paleta = signal<PaletaGraficas>(this.leerPaleta());

  protected readonly valorFiltros = computed<FiltrosMetricas>(() => ({ origen: this.origen(), desde: this.rango().desde, hasta: this.rango().hasta, ciudad: this.ciudad() }));
  protected readonly simulado = computed(() => this.origen() === 'simulado');
  protected readonly sufijo = computed(() => sufijoOrigen(this.origen()));
  protected readonly codigoError = computed(() => {
    const f = this.carga.fuente();
    return f.estado === 'error' ? f.codigo : '';
  });
  protected readonly mensajeError = computed(() => mensajeErrorImpacto(this.codigoError()));
  private readonly nombreCiudad = computed(() => this.ciudades().find((c) => c.codigoDane === this.datos()?.ciudad_id)?.nombre ?? null);

  // Mientras no hay datos los `computed` usan una respuesta sin cifras que la plantilla nunca pinta (exige `datos()`).
  private readonly d = computed(() => this.datos() ?? VACIO);
  protected readonly vacio = computed(() => impactoVacio(this.d()));
  protected readonly fraseVacia = computed(() =>
    this.vacio()
      ? `No hay reportes de origen «${ETIQUETA_ORIGEN[this.d().origen]}» recibidos en el rango ni reportes sin origen. Cambia el periodo, la ciudad o el origen.`
      : `Ningún reporte del rango tiene origen «${ETIQUETA_ORIGEN[this.d().origen]}»; los que aún no tienen score vigente se cuentan aparte.`,
  );
  protected readonly periodo = computed(() => resumenPeriodoImpacto(this.d(), this.nombreCiudad()));
  protected readonly fuente = computed(() => `Producción · ${this.periodo()}`);
  protected readonly metadatos = computed(() => metadatosImpacto(this.d(), this.nombreCiudad()));
  protected readonly kpis = computed(() => kpisImpacto(this.d(), this.descripciones()));
  protected readonly opcionFlujo = computed(() => opcionFlujo(this.d(), this.paleta()));
  protected readonly resumenFlujo = computed(() => resumenFlujo(this.d()));
  protected readonly filasFlujo = computed(() => filasFlujo(this.d()));
  protected readonly opcionInfracciones = computed(() => opcionInfracciones(this.d(), this.paleta()));
  protected readonly resumenInfracciones = computed(() => resumenInfracciones(this.d()));
  protected readonly filasInfracciones = computed(() => filasInfracciones(this.d(), this.descripciones()));
  protected readonly altoInfracciones = computed(() => altoInfracciones(this.d()));
  protected readonly ejesVehiculos = computed(() => ejesVehiculos(this.d()));
  protected readonly valoresVehiculos = computed(() => valoresVehiculos(this.d(), this.ejesVehiculos()));
  protected readonly concordancia = computed(() => {
    const f = concordanciaVehiculos(this.d());
    if (f.valor === null) return 'Ningún reporte tiene a la vez tipo declarado y vehículo detectado: la coincidencia no es calculable.';
    return `El tipo declarado coincide con el detectado en ${f.texto} reportes que tienen los dos (${valorFraccion(f)}; ${textoIc(f)}).`;
  });
  protected readonly ejesDecisiones = computed(() => ejesDecisiones(this.d()));
  protected readonly valoresDecisiones = computed(() => valoresDecisiones(this.d(), this.ejesDecisiones()));
  protected readonly filasVias = computed(() => filasVias(this.d()));

  constructor() {
    // Tras pintar con el tema nuevo, los tokens de <html> ya son los definitivos: el Sankey y las barras releen la paleta.
    afterRenderEffect(() => {
      this.tema.efectivo();
      this.paleta.set(this.leerPaleta());
    });
    void this.cargarCatalogos();
    this.cargar(true);
  }

  protected csv(tabla: string): string {
    return nombreCsv(tabla, this.d());
  }

  /** Origen, periodo o ciudad de la fila de filtros: el origen vacía antes de pedir; el resto conserva el cuadro. */
  protected alCambiarFiltros(cambio: Partial<FiltrosMetricas>): void {
    if (cambio.origen && (ORIGENES as readonly string[]).includes(cambio.origen) && cambio.origen !== this.origen()) {
      this.origen.set(cambio.origen);
      this.cargar(true);
      return;
    }
    const rango = { desde: cambio.desde ?? this.rango().desde, hasta: cambio.hasta ?? this.rango().hasta };
    const ciudad = cambio.ciudad !== undefined ? cambio.ciudad : this.ciudad();
    const mismoRango = rango.desde === this.rango().desde && rango.hasta === this.rango().hasta;
    if (mismoRango && ciudad === this.ciudad()) return;
    // El rango solo se reemplaza si cambia: el ranking por comunas no depende de la ciudad y no relee por ella.
    if (!mismoRango) this.rango.set(rango);
    this.ciudad.set(ciudad);
    this.cargar(false);
  }

  private cargar(vaciar: boolean): void {
    const filtro = { origen: this.origen(), rango: this.rango(), ciudadId: this.ciudad() };
    void this.carga.cargar(() => this.servicio.cargar(filtro), vaciar);
  }

  private async cargarCatalogos(): Promise<void> {
    const [ciudades, descripciones] = await Promise.all([this.operacion.ciudades(), this.servicio.descripciones()]);
    this.ciudades.set(ciudades);
    this.descripciones.set(descripciones);
  }

  private leerPaleta(): PaletaGraficas {
    const ventana = this.documento.defaultView;
    return leerPaletaGraficas(ventana?.getComputedStyle?.(this.documento.documentElement) ?? SIN_ESTILO);
  }
}

/** Respuesta sin cifras para los `computed` mientras no hay datos (nunca se pinta). */
const VACIO: MetricasImpactoV1 = {
  version: 1,
  origen: 'real',
  desde: '2026-01-01',
  hasta: '2026-01-01',
  ciudad_id: null,
  generado_en: '2026-01-01T00:00:00Z',
  universo: { reportes: 0, decididos: 0, sin_origen: 0 },
  flujo: [],
  infracciones: { sin_propuesta: 0, codigos: [] },
  vehiculos: [],
  ciudadania: {
    autores: 0,
    nuevos: 0,
    recurrentes: 0,
    anonimas: 0,
    registradas: 0,
    tramos: [
      { tramo: '1', autores: 0, reportes: 0, aprobados: 0, rechazados: 0 },
      { tramo: '2-3', autores: 0, reportes: 0, aprobados: 0, rechazados: 0 },
      { tramo: '4-9', autores: 0, reportes: 0, aprobados: 0, rechazados: 0 },
      { tramo: '10+', autores: 0, reportes: 0, aprobados: 0, rechazados: 0 },
    ],
    con_relato: 0,
    con_tipo_declarado: 0,
    avisos: [],
  },
  placas: {
    vehiculos_objetivo: 0,
    con_placa: 0,
    distintas: 0,
    reincidencia: [
      { tramo: '1', placas: 0 },
      { tramo: '2', placas: 0 },
      { tramo: '3+', placas: 0 },
    ],
    pares_autor_placa_repetidos: 0,
  },
  decisiones: [],
};
