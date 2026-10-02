import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import type { DetalleTerritorialV1 } from '@contratos/generated/ts/detalle_territorial.v1';
import type { MapaTerritorialV1 } from '@contratos/generated/ts/mapa_territorial.v1';
import type { ResumenTerritorialV1 } from '@contratos/generated/ts/resumen_territorial.v1';
import type { TerritoriosGeojsonV1 } from '@contratos/generated/ts/territorios_geojson.v1';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight, lucideDownload, lucideRotateCcw } from '@ng-icons/lucide';

import { PreferenciasAccesibilidadService } from '../../../../compartido/accesibilidad/preferencias-accesibilidad.service';
import { GraficaComponent, type EventoGrafica } from '../../../../compartido/graficas/grafica.component';
import { TablaDatosComponent } from '../../../../compartido/graficas/tabla-datos.component';
import { leerPaletaGraficas } from '../../../../compartido/graficas/tema-graficas';
import { TemaService } from '../../../../compartido/tema/tema.service';
import { AvisoComponent } from '../../../../compartido/ui/aviso.component';
import { EsqueletoComponent } from '../../../../compartido/ui/esqueleto.component';
import type { ErrorHumano } from '../../decision.logica';
import { REGISTRAR_MAPA } from '../registro-mapas';
import { AtribucionMapaComponent } from './atribucion-mapa.component';
import { DetalleTerritorioComponent } from './detalle-territorio.component';
import { PARAMETROS_RETIRADOS, aplicarCambio, claveAgregados, claveDetalle, escribirEstadoUrl, leerEstadoUrl, textoCorregidos, type EstadoTerritorial } from './estado-url';
import { EstrategiaTerritorialComponent } from './estrategia-territorial.component';
import { lecturaEstrategica, mismoCorteResumen } from './estrategia-territorial.logica';
import { FiltrosTerritorialesComponent } from './filtros-territoriales.component';
import { InsigniaOrigenComponent } from './insignia-origen.component';
import { KpisTerritorialesComponent } from './kpis-territoriales.component';
import { LeyendaMapaComponent } from './leyenda-mapa.component';
import {
  AVISO_SOLO_REALES,
  COLUMNAS_TERRITORIOS,
  ETIQUETA_METRICA,
  ETIQUETA_NIVEL,
  NIVELES,
  argumentosAgregados,
  argumentosDetalle,
  argumentosGeojson,
  clasificar,
  construirCsv,
  describirAlcance,
  destinoProfundizar,
  filasTablaTerritorios,
  geoJsonRegistrable,
  kpisTerritoriales,
  leerPaletaMapa,
  leyendaMapa,
  migasDePan,
  mismoCorte,
  nivelDeId,
  nombreArchivoCsv,
  nombreRegistro,
  nombreTerritorio,
  opcionMapaTerritorial,
  rankingTerritorios,
  resumenMapaTerritorial,
  textoRankingVacio,
  tituloLeyenda,
  traducirErrorTerritorial,
  type ColoresSerie,
  type Miga,
  type MetricaTerritorial,
  type NivelTerritorial,
  type PaletaMapa,
} from './mapa-territorial.logica';
import { DESCARGAR_ARCHIVO, PUERTO_MAPA_TERRITORIAL, RETARDO_FILTROS_MS, type CodigoCatalogo } from './puerto-mapa-territorial';
import { RankingTerritoriosComponent } from './ranking-territorios.component';
import { SelectorMetricaComponent } from './selector-metrica.component';

const SIN_ESTILO = { getPropertyValue: () => '' };
/** Parámetros que al cambiar mueven la vista (nivel o padre): esos cambios entran en el historial del navegador. */
const CAMBIAN_VISTA: readonly (keyof EstadoTerritorial)[] = ['nivel', 'padre'];

/**
 * Mapa territorial (`/backoffice/mapa`; validador y administrador; DA-73, DA-97): reportes agregados por municipio,
 * comuna y barrio del Valle de Aburrá, sin mapa base ni teselas (el GeoJSON de la base se registra como objeto), con el
 * nombre de cada territorio sobre el mapa y una «Lectura estratégica» del alcance. El estado vive en la URL
 * (`estado-url.ts`) y cada cambio consulta el agregado y el resumen tras un breve retardo; una respuesta que llega
 * después de otra más nueva se descarta y el error del resumen solo afecta a sus tarjetas. Mientras se recarga, lo
 * anterior queda atenuado en su sitio. Una cifra no publicada lleva trama y etiqueta y nunca se muestra como 0; las
 * insignias de origen acompañan al mapa, los KPIs, la tabla, el detalle, las tarjetas y el CSV cuando algún origen
 * marcado no es real o hay más de uno.
 */
@Component({
  selector: 'qx-mapa-territorial',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgIcon,
    AvisoComponent,
    EsqueletoComponent,
    GraficaComponent,
    TablaDatosComponent,
    AtribucionMapaComponent,
    DetalleTerritorioComponent,
    EstrategiaTerritorialComponent,
    FiltrosTerritorialesComponent,
    InsigniaOrigenComponent,
    KpisTerritorialesComponent,
    LeyendaMapaComponent,
    RankingTerritoriosComponent,
    SelectorMetricaComponent,
  ],
  viewProviders: [provideIcons({ lucideChevronRight, lucideDownload, lucideRotateCcw })],
  template: `
    <div class="territorial" data-testid="pantalla-mapa-territorial" [attr.data-origenes]="estado().origenes.join(',')" [attr.data-nivel]="estado().nivel">
      <p class="intro">
        Dónde se concentran los reportes: municipios del Valle de Aburrá, comunas y corregimientos de Medellín y sus barrios y veredas,
        con una lectura estratégica de lo que cambia y dónde conviene actuar.
      </p>

      <qx-filtros-territoriales [estado]="estado()" [porOrigen]="respuesta()?.meta?.por_origen ?? null" [codigos]="codigos()" (cambio)="cambiar($event)" />

      <div class="avisos">
        @if (avisoUrl(); as aviso) {
          <qx-aviso tono="warning" [descartable]="true" (descartado)="avisoUrl.set(null)" testid="aviso-url-corregida">{{ aviso }}</qx-aviso>
        }
        @if (soloReales()) {
          <qx-aviso tono="info" testid="aviso-solo-reales">{{ avisoSoloReales }}</qx-aviso>
        }
        @if (errorCatalogo(); as e) {
          <qx-aviso tono="warning" testid="error-catalogo-territorial">{{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span></qx-aviso>
        }
        @if (error() ?? errorGeo(); as e) {
          <qx-aviso tono="danger" testid="error-mapa-territorial">{{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span></qx-aviso>
        }
        @if (sinReportes()) {
          <qx-aviso tono="info" titulo="Sin reportes" testid="aviso-sin-reportes">No hay reportes en el periodo con estos filtros en {{ alcance() }}.</qx-aviso>
        }
      </div>

      @if (vista(); as v) {
        <div class="resultado" [class.recargando]="cargando()" [attr.aria-busy]="cargando()">
          <qx-kpis-territoriales [kpis]="v.kpis" [origenes]="v.respuesta.meta.origenes" />

          <div class="principal">
            <section class="tarjeta tarjeta-mapa" aria-labelledby="titulo-mapa">
              <header class="cabecera-mapa">
                <div class="titulos">
                  <nav class="migas" aria-label="Nivel territorial" data-testid="migas">
                    <ol>
                      @for (m of migas(); track m.etiqueta) {
                        <li>
                          @if (m.actual) {
                            <span aria-current="location" data-testid="miga-actual">{{ m.etiqueta }}</span>
                          } @else {
                            <button type="button" class="miga" (click)="irAMiga(m)" [attr.data-testid]="'miga-' + m.nivel">{{ m.etiqueta }}</button>
                            <ng-icon name="lucideChevronRight" size="16" strokeWidth="1.5" aria-hidden="true" />
                          }
                        </li>
                      }
                    </ol>
                  </nav>
                  <h2 id="titulo-mapa">{{ tituloMapa() }}</h2>
                  <qx-insignia-origen [origenes]="v.respuesta.meta.origenes" lugar="mapa" />
                </div>
                <div class="herramientas">
                  <button type="button" class="herramienta" (click)="restablecer()" data-testid="btn-restablecer-vista">
                    <ng-icon name="lucideRotateCcw" size="20" strokeWidth="1.5" aria-hidden="true" />Restablecer vista
                  </button>
                  <button type="button" class="herramienta" (click)="descargarCsv()" data-testid="btn-descargar-csv">
                    <ng-icon name="lucideDownload" size="20" strokeWidth="1.5" aria-hidden="true" />CSV
                  </button>
                </div>
              </header>

              <div class="controles">
                <label class="campo">
                  <span>Nivel</span>
                  <select (change)="cambiarNivel($event)" data-testid="selector-nivel">
                    @for (n of niveles; track n) {
                      <option [value]="n" [selected]="n === estado().nivel">{{ etiquetaNivel[n] }}</option>
                    }
                  </select>
                </label>
                <qx-selector-metrica [metrica]="estado().metrica" (cambio)="cambiar({ metrica: $event })" />
              </div>

              <qx-grafica
                [opciones]="v.opcion"
                [resumen]="v.resumen"
                [alto]="altoMapa"
                [resaltado]="estado().sel"
                [enfasis]="enfasis()"
                (eventoClic)="alHacerClic($event)"
                (eventoDobleClic)="alHacerDobleClic($event)"
                (eventoSobre)="sobre.set($event.nombre || null)"
                (eventoFuera)="sobre.set(null)"
                testid="mapa-territorial"
              >
                <qx-leyenda-mapa [titulo]="v.tituloLeyenda" [entradas]="v.leyenda" />
                <p class="ayuda-mapa">Rueda o pellizco para acercar y arrastrar para moverse. Un clic muestra el detalle; doble clic entra a las comunas o los barrios.</p>
                <div class="tabla">
                  <qx-insignia-origen [origenes]="v.respuesta.meta.origenes" lugar="tabla" />
                  <qx-tabla-datos [caption]="'Cifras de ' + alcance()" [columnas]="columnas" [filas]="v.filasTabla" testid="tabla-territorios" />
                </div>
              </qx-grafica>
              <qx-atribucion-mapa [fuentes]="v.geo.meta.fuentes" [licencia]="v.geo.meta.licencia_conjunto" />
            </section>

            <aside class="lateral" aria-label="Clasificación y búsqueda de territorios">
              <div class="tarjeta">
                <label class="campo buscar">
                  <span>Ir a un territorio</span>
                  <select (change)="elegirDesdeLista($event)" data-testid="selector-territorio">
                    <option value="" [selected]="!estado().sel">Ninguno seleccionado</option>
                    @for (t of territoriosOrdenados(); track t.id) {
                      <option [value]="t.id" [selected]="t.id === estado().sel">{{ t.nombre }}</option>
                    }
                  </select>
                </label>
              </div>
              <div class="tarjeta">
                <qx-ranking-territorios
                  [titulo]="tituloRanking()"
                  [vacio]="rankingVacio()"
                  [filas]="v.ranking"
                  [seleccionado]="estado().sel"
                  [sobre]="sobre()"
                  (elegir)="alternarSeleccion($event)"
                  (enfasis)="enfasis.set($event)"
                />
              </div>
            </aside>
          </div>

          @if (estado().sel; as sel) {
            <qx-detalle-territorio
              [territorioId]="sel"
              [detalle]="detalle()"
              [cargando]="cargandoDetalle()"
              [error]="errorDetalle()"
              [nombreProvisional]="nombreDe(sel)"
              [tipoProvisional]="propiedades(sel)?.tipo ?? ''"
              [tieneHijos]="propiedades(sel)?.tiene_hijos ?? false"
              [origenes]="estado().origenes"
              [totalAlcance]="totalAlcanceDetalle()"
              [colores]="coloresSerie()"
              (cerrar)="cambiar({ sel: null })"
              (profundizar)="profundizar(sel)"
            />
          } @else {
            <p class="pista" data-testid="pista-detalle">Selecciona un territorio en el mapa, en la clasificación, en las tarjetas o en «Ir a un territorio» para ver su detalle.</p>
          }

          @if (lecturaPanel(); as lp) {
            <qx-estrategia-territorial
              [lectura]="lp"
              [origenes]="v.respuesta.meta.origenes"
              [alcance]="alcance()"
              [errorResumen]="errorResumen()"
              [seleccionado]="estado().sel"
              [sobre]="sobre()"
              (elegir)="alternarSeleccion($event)"
              (enfasis)="enfasis.set($event)"
            />
          }
        </div>
      } @else if (!error() && !errorGeo()) {
        <div class="cargando" data-testid="cargando-mapa-territorial">
          <qx-esqueleto [lineas]="2" alto="72px" />
          <qx-esqueleto [lineas]="1" [alto]="altoMapa + 'px'" />
        </div>
      }

      <p class="oculto-visual" aria-live="polite" data-testid="anuncio-mapa">{{ anuncio() }}</p>
    </div>
  `,
  styles: `
    :host { display: block; }
    .territorial { display: grid; gap: var(--qx-space-4); }
    .intro { margin: 0; max-width: 80ch; color: var(--qx-text-body); }
    .avisos { display: grid; gap: var(--qx-space-2); }
    .avisos:empty { display: none; }
    .codigo { font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); }
    .resultado { display: grid; gap: var(--qx-space-4); transition: opacity 0.15s ease; }
    .resultado.recargando { opacity: 0.55; }
    .principal { display: grid; grid-template-columns: minmax(0, 1fr) minmax(16rem, 20rem); gap: var(--qx-space-4); align-items: start; }
    .tarjeta { display: grid; gap: var(--qx-space-3); min-width: 0; padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); background: var(--qx-bg); }
    .tarjeta-mapa { padding: var(--qx-space-4); }
    .cabecera-mapa { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: var(--qx-space-2); }
    .titulos { display: grid; gap: var(--qx-space-1); min-width: 0; }
    h2 { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); color: var(--qx-text); }
    .migas ol { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; margin: 0; padding: 0; list-style: none; font-size: var(--qx-size-sm); }
    .migas li { display: inline-flex; align-items: center; gap: 2px; color: var(--qx-text-muted); }
    .migas [aria-current] { color: var(--qx-text); font-weight: var(--qx-weight-bold); }
    .miga { min-height: 32px; padding: 0 var(--qx-space-1); border: 0; background: none; color: var(--qx-text-link); font: inherit; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
    .herramientas { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .herramienta {
      display: inline-flex; align-items: center; gap: var(--qx-space-1); min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3);
      border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text);
      font: var(--qx-weight-bold) var(--qx-size-sm) / 1 var(--qx-font); cursor: pointer;
    }
    .controles { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--qx-space-3) var(--qx-space-4); }
    .campo { display: flex; flex-direction: column; gap: var(--qx-space-1); font: var(--qx-weight-bold) var(--qx-size-sm) / var(--qx-lh-sm) var(--qx-font); color: var(--qx-text); }
    select {
      min-height: var(--qx-tap-min); max-width: 100%; padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius);
      background: var(--qx-bg); color: var(--qx-text); font: var(--qx-weight-regular) var(--qx-size-sm) / var(--qx-lh-sm) var(--qx-font);
    }
    qx-grafica { display: block; }
    qx-leyenda-mapa { margin-top: var(--qx-space-2); }
    .ayuda-mapa { margin: var(--qx-space-2) 0; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .tabla { display: grid; gap: var(--qx-space-1); justify-items: start; }
    .lateral { display: grid; gap: var(--qx-space-3); min-width: 0; }
    .buscar select { width: 100%; }
    .pista { margin: 0; padding: var(--qx-space-3); border: 1px dashed var(--qx-border); border-radius: var(--qx-radius); color: var(--qx-text-muted); font-size: var(--qx-size-sm); text-align: center; }
    .cargando { display: grid; gap: var(--qx-space-3); }
    .oculto-visual { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    @media (max-width: 1023px) { .principal { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 767px) { .tarjeta-mapa { padding: var(--qx-space-2); } .herramientas { width: 100%; } }
  `,
})
export class MapaTerritorialComponent {
  private readonly router = inject(Router);
  private readonly ruta = inject(ActivatedRoute);
  private readonly puerto = inject(PUERTO_MAPA_TERRITORIAL);
  private readonly registrarMapa = inject(REGISTRAR_MAPA);
  private readonly descargar = inject(DESCARGAR_ARCHIVO);
  private readonly retardo = inject(RETARDO_FILTROS_MS);
  private readonly tema = inject(TemaService);
  private readonly ajustes = inject(PreferenciasAccesibilidadService);
  private readonly documento = inject(DOCUMENT);

  protected readonly niveles = NIVELES;
  protected readonly etiquetaNivel = ETIQUETA_NIVEL;
  protected readonly columnas = COLUMNAS_TERRITORIOS;
  protected readonly avisoSoloReales = AVISO_SOLO_REALES;
  protected readonly altoMapa = this.documento.defaultView?.matchMedia?.('(max-width: 767px)').matches ? 380 : 540;

  // ── Estado (la URL manda) ──────────────────────────────────────────────────────────
  private readonly ahora = new Date();
  private readonly parametros = toSignal(this.ruta.queryParamMap, { initialValue: this.ruta.snapshot.queryParamMap });
  private readonly lectura = computed(() => leerEstadoUrl((nombre) => this.parametros().get(nombre), this.ahora));
  protected readonly estado = computed(() => this.lectura().estado, { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) });
  protected readonly avisoUrl = signal<string | null>(null);

  // ── Datos ──────────────────────────────────────────────────────────────────────────
  protected readonly codigos = signal<readonly CodigoCatalogo[]>([]);
  protected readonly errorCatalogo = signal<ErrorHumano | null>(null);
  private readonly geo = signal<TerritoriosGeojsonV1 | null>(null);
  private readonly nombreMapa = signal<string | null>(null);
  protected readonly respuesta = signal<MapaTerritorialV1 | null>(null);
  private readonly resumen = signal<ResumenTerritorialV1 | null>(null);
  protected readonly errorResumen = signal<ErrorHumano | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<ErrorHumano | null>(null);
  protected readonly errorGeo = signal<ErrorHumano | null>(null);
  protected readonly detalle = signal<DetalleTerritorialV1 | null>(null);
  protected readonly cargandoDetalle = signal(false);
  protected readonly errorDetalle = signal<ErrorHumano | null>(null);
  private readonly nombres = signal<ReadonlyMap<string, string>>(new Map());
  protected readonly sobre = signal<string | null>(null);
  protected readonly enfasis = signal<string | null>(null);
  protected readonly anuncio = signal('');
  private readonly paleta = signal<PaletaMapa>(leerPaletaMapa(SIN_ESTILO));
  protected readonly coloresSerie = signal<ColoresSerie>({ barra: '', eje: '', texto: '', oculto: '', trama: '' });

  private versionGeo = 0;
  private versionAgregados = 0;
  private versionDetalle = 0;
  private temporizadorAgregados: ReturnType<typeof setTimeout> | undefined;
  private temporizadorDetalle: ReturnType<typeof setTimeout> | undefined;
  private primeraConsulta = true;

  private readonly grafica = viewChild(GraficaComponent);

  // ── Derivados ──────────────────────────────────────────────────────────────────────
  protected readonly alcance = computed(() => describirAlcance(this.estado().nivel, this.estado().padre, this.nombres()));
  protected readonly migas = computed(() => migasDePan(this.estado().nivel, this.estado().padre, this.nombres()));
  protected readonly soloReales = computed(() => {
    const origenes = this.estado().origenes;
    return origenes.length === 1 && origenes[0] === 'real';
  });
  protected readonly tituloMapa = computed(() => `${ETIQUETA_METRICA[this.estado().metrica]} · ${this.primeraMayuscula(this.alcance())}`);
  protected readonly tituloRanking = computed(() => this.tituloDeRanking(this.estado().metrica));
  protected readonly rankingVacio = computed(() => textoRankingVacio(this.estado().metrica));
  private readonly propiedadesPorId = computed(() => new Map((this.geo()?.features ?? []).map((f) => [f.id, f.properties] as const)));
  protected readonly territoriosOrdenados = computed(() =>
    (this.respuesta()?.territorios ?? []).map((t) => ({ id: t.id, nombre: nombreTerritorio(t.id, this.nombres()) })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
  );

  /**
   * Total del alcance para «X % del alcance» del detalle: solo si el detalle y el agregado responden al mismo corte
   * (periodo, orígenes y filtros); mientras uno de los dos se actualiza, no se mezclan.
   */
  protected readonly totalAlcanceDetalle = computed(() => {
    const detalle = this.detalle();
    const respuesta = this.respuesta();
    if (!detalle || !respuesta || !mismoCorte(detalle.meta, respuesta.meta)) return null;
    return respuesta.meta.reportes_alcance.n;
  });

  /** La respuesta y la geometría son del mismo alcance (al cambiar de nivel una llega antes que la otra). */
  private readonly coherentes = computed(() => {
    const geo = this.geo();
    const respuesta = this.respuesta();
    if (!geo || !respuesta || !this.nombreMapa()) return null;
    if (geo.meta.nivel !== respuesta.meta.nivel || geo.meta.padre_id !== respuesta.meta.padre_id) return null;
    return { geo, respuesta };
  });
  protected readonly sinReportes = computed(() => {
    const r = this.coherentes()?.respuesta;
    return !!r && r.meta.territorios_suprimidos === 0 && r.meta.territorios_con_reportes === 0;
  });

  protected readonly vista = computed(() => {
    const datos = this.coherentes();
    if (!datos) return null;
    const { geo, respuesta } = datos;
    const metrica = this.estado().metrica;
    const clasificacion = clasificar(respuesta, metrica);
    const nombres = this.nombres();
    const alcance = this.alcance();
    return {
      geo,
      respuesta,
      opcion: opcionMapaTerritorial({ nombreMapa: this.nombreMapa()!, geo, respuesta, clasificacion, paleta: this.paleta() }),
      resumen: resumenMapaTerritorial(respuesta, clasificacion, nombres, alcance),
      leyenda: leyendaMapa(clasificacion),
      tituloLeyenda: tituloLeyenda(metrica),
      ranking: rankingTerritorios(clasificacion, nombres),
      kpis: kpisTerritoriales(respuesta, this.nombreAlcance()),
      filasTabla: filasTablaTerritorios(respuesta, nombres),
    };
  });

  /**
   * Lectura estratégica, aparte de la opción del mapa: la llegada del resumen o del catálogo no vuelve a pintar el mapa
   * (ni toca su zoom). Solo usa el resumen de la misma consulta que el mapa; mientras uno de los dos llega, sus tarjetas
   * esperan.
   */
  protected readonly lecturaPanel = computed(() => {
    const datos = this.coherentes();
    if (!datos) return null;
    const { geo, respuesta } = datos;
    const resumen = this.resumen();
    return lecturaEstrategica({
      mapa: respuesta,
      nombres: this.nombres(),
      areas: new Map(geo.features.map((f) => [f.id, f.properties.area_km2] as const)),
      catalogo: this.codigos(),
      resumen: resumen && mismoCorteResumen(resumen.meta, respuesta.meta) ? resumen : null,
    });
  });

  constructor() {
    const inicial = this.lectura();
    const aviso = textoCorregidos(inicial.corregidos);
    if (aviso) this.avisoUrl.set(aviso);
    // Un parámetro inválido o uno retirado (`?vista=` de un enlace guardado) se limpia de la URL al cargar.
    if (aviso || PARAMETROS_RETIRADOS.some((p) => this.parametros().has(p))) this.navegar(inicial.estado, true);

    // Colores del mapa y de la serie desde los tokens vigentes (tema y alto contraste).
    afterRenderEffect(() => {
      this.tema.efectivo();
      this.ajustes.preferencias();
      const estilo = this.documento.defaultView?.getComputedStyle?.(this.documento.documentElement) ?? SIN_ESTILO;
      this.paleta.set(leerPaletaMapa(estilo));
      const graficas = leerPaletaGraficas(estilo);
      const token = (nombre: string) => estilo.getPropertyValue(nombre).trim();
      this.coloresSerie.set({
        barra: token('--qx-mapa-sec-4'),
        eje: graficas.borde,
        texto: graficas.textoSecundario,
        oculto: token('--qx-mapa-suprimido'),
        trama: token('--qx-mapa-suprimido-trama'),
      });
    });

    const claveGeo = computed(() => `${this.estado().nivel}|${this.estado().padre ?? ''}`);
    effect(() => {
      claveGeo();
      untracked(() => void this.cargarGeo(this.estado()));
    });
    const claveAg = computed(() => claveAgregados(this.estado()));
    effect(() => {
      claveAg();
      untracked(() => this.programarAgregados(this.estado()));
    });
    const claveDet = computed(() => claveDetalle(this.estado()));
    effect(() => {
      claveDet();
      untracked(() => this.programarDetalle(this.estado()));
    });

    void this.cargarCatalogo();
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.temporizadorAgregados);
      clearTimeout(this.temporizadorDetalle);
      this.versionAgregados++;
      this.versionDetalle++;
      this.versionGeo++;
    });
  }

  // ── Acciones ───────────────────────────────────────────────────────────────────────

  protected cambiar(cambio: Partial<EstadoTerritorial>): void {
    const siguiente = aplicarCambio(this.estado(), cambio);
    const mueveVista = CAMBIAN_VISTA.some((c) => c in cambio && cambio[c] !== this.estado()[c]);
    this.navegar(siguiente, !mueveVista);
  }

  protected cambiarNivel(evento: Event): void {
    const nivel = Number((evento.target as HTMLSelectElement).value) as NivelTerritorial;
    this.cambiar({ nivel, padre: null, sel: null });
  }

  protected irAMiga(miga: Miga): void {
    this.cambiar({ nivel: miga.nivel, padre: miga.padre, sel: null });
  }

  protected alternarSeleccion(id: string): void {
    this.cambiar({ sel: this.estado().sel === id ? null : id });
  }

  protected elegirDesdeLista(evento: Event): void {
    const valor = (evento.target as HTMLSelectElement).value;
    this.cambiar({ sel: valor || null });
  }

  protected alHacerClic(evento: EventoGrafica): void {
    if (!this.respuesta()?.territorios.some((t) => t.id === evento.nombre)) return;
    this.alternarSeleccion(evento.nombre);
  }

  protected alHacerDobleClic(evento: EventoGrafica): void {
    if (this.propiedades(evento.nombre)?.tiene_hijos) this.profundizar(evento.nombre);
  }

  protected profundizar(id: string): void {
    const destino = destinoProfundizar(id, this.propiedades(id)?.tiene_hijos ?? false);
    if (destino) this.cambiar({ ...destino, sel: null });
  }

  protected restablecer(): void {
    this.grafica()?.restablecerVista();
  }

  protected descargarCsv(): void {
    const datos = this.coherentes();
    if (!datos) return;
    const csv = construirCsv(datos.respuesta, this.nombres(), {
      alcance: this.primeraMayuscula(this.alcance()),
      fuentes: datos.geo.meta.fuentes,
      licenciaConjunto: datos.geo.meta.licencia_conjunto,
      generadoEn: new Date(),
    });
    this.descargar(nombreArchivoCsv(datos.respuesta), csv, 'text/csv;charset=utf-8');
  }

  protected propiedades(id: string) {
    return this.propiedadesPorId().get(id) ?? null;
  }

  protected nombreDe(id: string): string {
    return nombreTerritorio(id, this.nombres());
  }

  // ── Consultas ──────────────────────────────────────────────────────────────────────

  /**
   * Escribe el estado en la URL. Los cambios dentro de la misma vista (p. ej. «Colorear por») reemplazan la entrada del
   * historial y se marcan `scroll: 'manual'` para que la restauración global (`scrollPositionRestoration: 'top'` en
   * `app.config.ts`) no lleve la página al tope: la posición vertical se conserva sin tocar la política global. Los
   * cambios que mueven la vista (nivel o padre) entran al historial y sí van al tope.
   */
  private navegar(estado: EstadoTerritorial, reemplazar: boolean): void {
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: escribirEstadoUrl(estado),
      queryParamsHandling: 'merge',
      replaceUrl: reemplazar,
      scroll: reemplazar ? 'manual' : undefined,
    });
  }

  private async cargarGeo(estado: EstadoTerritorial): Promise<void> {
    const version = ++this.versionGeo;
    try {
      const geo = await this.puerto.geojson(argumentosGeojson(estado.nivel, estado.padre));
      if (version !== this.versionGeo) return;
      const nombre = nombreRegistro(geo);
      this.registrarMapa(nombre, geoJsonRegistrable(geo));
      this.agregarNombres(geo);
      this.nombreMapa.set(nombre);
      this.geo.set(geo);
      this.errorGeo.set(null);
      if (estado.nivel === 3 && estado.padre && nivelDeId(estado.padre) === 2 && !this.nombres().has(estado.padre)) {
        // Enlace directo a los barrios de una comuna: su nombre (migas, títulos) está en el nivel 2.
        void this.puerto.geojson(argumentosGeojson(2, null)).then((comunas) => this.agregarNombres(comunas), () => undefined);
      }
    } catch (error) {
      if (version !== this.versionGeo) return;
      this.errorGeo.set(traducirErrorTerritorial(error));
    }
  }

  private programarAgregados(estado: EstadoTerritorial): void {
    clearTimeout(this.temporizadorAgregados);
    const version = ++this.versionAgregados;
    const espera = this.primeraConsulta ? 0 : this.retardo;
    this.primeraConsulta = false;
    this.cargando.set(true);
    this.temporizadorAgregados = setTimeout(() => {
      void this.cargarAgregados(estado, version);
      void this.cargarResumen(estado, version);
    }, espera);
  }

  private async cargarAgregados(estado: EstadoTerritorial, version: number): Promise<void> {
    try {
      const respuesta = await this.puerto.agregados(argumentosAgregados(estado.nivel, estado.padre, estado));
      if (version !== this.versionAgregados) return;
      this.respuesta.set(respuesta);
      this.error.set(null);
      this.anuncio.set(`Mapa actualizado: ${respuesta.meta.territorios_con_reportes} de ${respuesta.meta.territorios_total} territorios con reportes.`);
    } catch (error) {
      if (version !== this.versionAgregados) return;
      this.respuesta.set(null);
      this.error.set(traducirErrorTerritorial(error));
      this.anuncio.set('No se pudo actualizar el mapa.');
    } finally {
      if (version === this.versionAgregados) this.cargando.set(false);
    }
  }

  /**
   * Resumen del alcance con los mismos argumentos y la misma versión que el agregado: una respuesta vieja se descarta y
   * un error solo deja sin datos a las tarjetas que dependen de él.
   */
  private async cargarResumen(estado: EstadoTerritorial, version: number): Promise<void> {
    try {
      const resumen = await this.puerto.resumen(argumentosAgregados(estado.nivel, estado.padre, estado));
      if (version !== this.versionAgregados) return;
      this.resumen.set(resumen);
      this.errorResumen.set(null);
    } catch (error) {
      if (version !== this.versionAgregados) return;
      this.resumen.set(null);
      this.errorResumen.set(traducirErrorTerritorial(error));
    }
  }

  private programarDetalle(estado: EstadoTerritorial): void {
    clearTimeout(this.temporizadorDetalle);
    const version = ++this.versionDetalle;
    this.errorDetalle.set(null);
    if (!estado.sel) {
      this.detalle.set(null);
      this.cargandoDetalle.set(false);
      return;
    }
    if (this.detalle()?.territorio.id !== estado.sel) this.detalle.set(null);
    this.cargandoDetalle.set(true);
    this.temporizadorDetalle = setTimeout(() => void this.cargarDetalle(estado, version), this.retardo);
  }

  private async cargarDetalle(estado: EstadoTerritorial, version: number): Promise<void> {
    try {
      const detalle = await this.puerto.detalle(argumentosDetalle(estado.sel!, estado));
      if (version !== this.versionDetalle) return;
      this.detalle.set(detalle);
    } catch (error) {
      if (version !== this.versionDetalle) return;
      this.detalle.set(null);
      this.errorDetalle.set(traducirErrorTerritorial(error));
    } finally {
      if (version === this.versionDetalle) this.cargandoDetalle.set(false);
    }
  }

  private async cargarCatalogo(): Promise<void> {
    try {
      this.codigos.set(await this.puerto.codigos());
    } catch (error) {
      this.errorCatalogo.set({ ...traducirErrorTerritorial(error), mensaje: 'El catálogo de códigos no está disponible: el filtro por código solo ofrece «Sin clasificar».' });
    }
  }

  private agregarNombres(geo: TerritoriosGeojsonV1): void {
    this.nombres.update((actuales) => new Map([...actuales, ...geo.features.map((f) => [f.id, f.properties.nombre] as const)]));
  }

  private nombreAlcance(): string {
    const { nivel, padre } = this.estado();
    if (nivel === 1) return 'el Valle de Aburrá';
    if (nivel === 3 && padre && nivelDeId(padre) === 2) return nombreTerritorio(padre, this.nombres());
    return nombreTerritorio('M05001', this.nombres());
  }

  private tituloDeRanking(metrica: MetricaTerritorial): string {
    switch (metrica) {
      case 'reportes':
        return 'Con más reportes';
      case 'densidad':
        return 'Con más reportes por km²';
      case 'variacion':
        return 'Donde más subieron';
      case 'aprobacion':
        return 'Con mayor tasa de aprobación';
      case 'descarte':
        return 'Con más descarte por IA';
    }
  }

  private primeraMayuscula(texto: string): string {
    return texto.charAt(0).toUpperCase() + texto.slice(1);
  }

}
