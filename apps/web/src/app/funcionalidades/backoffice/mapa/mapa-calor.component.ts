import { Dialog } from '@angular/cdk/dialog';
import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, afterRenderEffect, computed, inject, input, signal } from '@angular/core';

import { GraficaComponent } from '../../../compartido/graficas/grafica.component';
import { TablaDatosComponent } from '../../../compartido/graficas/tabla-datos.component';
import { leerPaletaGraficas, type PaletaGraficas } from '../../../compartido/graficas/tema-graficas';
import { TemaService } from '../../../compartido/tema/tema.service';
import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { BotonComponent, MENSAJE_FALTAN_OBLIGATORIOS } from '../../../compartido/ui/boton.component';
import { EsqueletoComponent } from '../../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../../compartido/ui/estado-vacio.component';
import { presentarEstado, type EstadoReporte } from '../../../compartido/ui/estados';
import { ATAJOS_GENERALES, abrirAyudaAtajos } from '../ayuda-atajos.component';
import type { ErrorHumano } from '../decision.logica';
import { NavegacionBackofficeComponent } from '../navegacion-backoffice.component';
import {
  COLUMNAS_CELDAS,
  ESTADOS_FILTRO,
  TAMANOS_CELDA_M,
  TAMANO_CELDA_POR_DEFECTO,
  avisoSupresion,
  construirGeoJsonMapa,
  etiquetaCelda,
  filasTablaCeldas,
  latitudCentro,
  nombreMapa,
  opcionMapa,
  rangoPorDefecto,
  resumenMapa,
  textoKMinimo,
  traducirErrorMapa,
  validarFiltroMapa,
  type ArgumentosMapaCalor,
  type RespuestaMapaCalor,
} from './mapa-calor.logica';
import { REGISTRAR_MAPA } from './registro-mapas';
import {
  AGRUPACIONES,
  AGRUPACION_POR_DEFECTO,
  ETIQUETA_AGRUPACION,
  ETIQUETA_GRANULARIDAD,
  GRANULARIDADES,
  GRANULARIDAD_POR_DEFECTO,
  agruparSerie,
  argumentosSerie,
  columnasTablaSerie,
  esAgrupacion,
  esGranularidad,
  filasTablaSerie,
  opcionSerieReportes,
  resumenSerie,
  type FilaSerie,
} from './serie-reportes.logica';
import { MapaService, type CiudadConLimite, type CodigoInfraccion } from './servicios/mapa.service';

const SIN_ESTILO = { getPropertyValue: () => '' };

/**
 * Mapa de calor y series (`/backoffice/mapa`, validador y administrador; DA-13 a DA-15). Los filtros se
 * validan aquí antes de llamar a la base y un filtro inválido bloquea el botón. Las celdas agregadas de
 * `mapa_calor_reportes` se dibujan sobre el límite de la ciudad como GeoJSON objeto registrado en ECharts,
 * sin teselas ni puntos; el `k_minimo` efectivo de `meta` se muestra siempre y las celdas suprimidas se
 * avisan. La serie de `serie_reportes` acompaña con los mismos filtros. Cada gráfica lleva su tabla. Con `incrustado`
 * (pestaña «Celdas» de `qx-mapa-vistas`) omite la navegación y el título, que ya pone la página.
 */
@Component({
  selector: 'qx-mapa-calor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NavegacionBackofficeComponent,
    EstadoVacioComponent,
    AvisoComponent,
    EsqueletoComponent,
    BotonComponent,
    GraficaComponent,
    TablaDatosComponent,
  ],
  template: `
    <section class="qx-container backoffice" data-testid="pantalla-mapa">
      @if (!incrustado()) {
        <qx-navegacion-backoffice (ayuda)="abrirAyuda()" />
        <h1>Mapa de calor</h1>
      }
      <p class="intro">
        Reportes agregados por celda sobre el límite de la ciudad, con el mínimo de reportes por celda que protege la ubicación de
        quienes reportan, y la serie de reportes por período. Nunca se muestran puntos individuales ni mapas de terceros.
      </p>

      <form class="filtros" aria-labelledby="titulo-filtros" (submit)="consultar($event)" data-testid="filtros-mapa">
        <h2 id="titulo-filtros">Filtros</h2>
        <div class="campos">
          <div class="campo">
            <label for="filtro-ciudad">Ciudad</label>
            <select id="filtro-ciudad" [disabled]="cargandoCatalogos()" (change)="ciudadId.set(valor($event))" data-testid="filtro-ciudad">
              @for (c of ciudades(); track c.codigoDane) {
                <option [value]="c.codigoDane" [selected]="c.codigoDane === ciudadId()">{{ c.nombre }}</option>
              } @empty {
                <option value="" selected>{{ cargandoCatalogos() ? 'Cargando…' : 'Sin ciudades con límite' }}</option>
              }
            </select>
          </div>
          <div class="campo">
            <label for="filtro-desde">Desde</label>
            <input id="filtro-desde" type="date" [value]="desde()" (change)="desde.set(valor($event))" data-testid="filtro-desde" />
          </div>
          <div class="campo">
            <label for="filtro-hasta">Hasta</label>
            <input id="filtro-hasta" type="date" [value]="hasta()" (change)="hasta.set(valor($event))" data-testid="filtro-hasta" />
          </div>
          <div class="campo">
            <label for="filtro-celda">Tamaño de celda</label>
            <select id="filtro-celda" (change)="tamanoCeldaM.set(numero($event))" data-testid="filtro-celda">
              @for (t of tamanos; track t) {
                <option [value]="t" [selected]="t === tamanoCeldaM()">{{ etiquetaCelda(t) }}</option>
              }
            </select>
          </div>
        </div>

        <div class="grupos">
          <fieldset class="grupo" data-testid="filtro-estados">
            <legend>Estados <span class="ayuda">(ninguno marcado = todos)</span></legend>
            <div class="opciones">
              @for (e of estadosFiltro; track e) {
                <label class="opcion">
                  <input type="checkbox" [checked]="estados().includes(e)" (change)="alternarEstado(e, marcado($event))" [attr.data-testid]="'filtro-estado-' + e" />
                  {{ etiquetaEstado(e) }}
                </label>
              }
            </div>
          </fieldset>
          <fieldset class="grupo" data-testid="filtro-codigos">
            <legend>Códigos de infracción <span class="ayuda">(ninguno marcado = todos)</span></legend>
            <div class="opciones">
              @for (c of codigosCatalogo(); track c.codigo) {
                <label class="opcion">
                  <input type="checkbox" [checked]="codigos().includes(c.codigo)" (change)="alternarCodigo(c.codigo, marcado($event))" [attr.data-testid]="'filtro-codigo-' + c.codigo" />
                  <code>{{ c.codigo }}</code> {{ c.descripcion }}
                </label>
              } @empty {
                <p class="ayuda">{{ cargandoCatalogos() ? 'Cargando el catálogo…' : 'Catálogo de infracciones no disponible.' }}</p>
              }
            </div>
          </fieldset>
        </div>

        @if (erroresFiltro().length) {
          <qx-aviso tono="warning" titulo="Revisa los filtros antes de consultar" testid="error-filtros">
            <ul class="lista-errores">
              @for (e of erroresFiltro(); track e.campo) {
                <li>{{ e.mensaje }}</li>
              }
            </ul>
          </qx-aviso>
        }
        <div class="acciones">
          <qx-boton tipo="submit" [deshabilitado]="!validacion().valido" [ocupado]="consultando()" [motivo]="motivoBloqueo()" testid="btn-aplicar-filtros">Consultar</qx-boton>
        </div>
      </form>

      @if (errorCatalogos(); as e) {
        <qx-aviso tono="danger" testid="error-catalogos">{{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span></qx-aviso>
      }

      <section class="resultado" aria-labelledby="titulo-celdas">
        <h2 id="titulo-celdas">Celdas</h2>
        @if (errorMapa(); as e) {
          <qx-aviso tono="danger" testid="error-mapa">{{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span></qx-aviso>
        }
        @if (consultando()) {
          <qx-esqueleto [lineas]="6" alto="40px" />
        } @else if (respuesta(); as r) {
          <p class="k-minimo" data-testid="k-minimo">{{ textoKMinimo(r.meta) }}</p>
          @if (avisoSuprimidas(); as aviso) {
            <qx-aviso tono="info" testid="aviso-suprimidas">{{ aviso }}</qx-aviso>
          }
          @if (opcionMapaActual(); as opcion) {
            <qx-grafica [opciones]="opcion" titulo="Reportes por celda" [resumen]="resumenMapa(r)" [alto]="480" testid="mapa-calor">
              <qx-tabla-datos caption="Reportes por celda publicada" [columnas]="columnasCeldas" [filas]="filasCeldas()" testid="tabla-celdas" />
            </qx-grafica>
          } @else {
            <qx-estado-vacio
              titulo="Sin celdas publicables"
              frase="Ninguna celda alcanza el mínimo de reportes en el rango y los filtros elegidos."
              data-testid="estado-vacio-mapa"
            />
          }
        } @else if (!errorMapa()) {
          <qx-estado-vacio
            titulo="Sin datos"
            frase="Esta pantalla no muestra celdas ni series hasta que consulte el mapa de calor con un filtro válido."
            data-testid="estado-vacio-mapa"
          />
        }
      </section>

      <section class="resultado" aria-labelledby="titulo-serie">
        <h2 id="titulo-serie">Serie de reportes</h2>
        <div class="controles">
          <div class="campo">
            <label for="selector-granularidad">Período</label>
            <select id="selector-granularidad" (change)="cambiarGranularidad(valor($event))" data-testid="selector-granularidad">
              @for (g of granularidades; track g) {
                <option [value]="g" [selected]="g === granularidad()">{{ etiquetaGranularidad[g] }}</option>
              }
            </select>
          </div>
          <div class="campo">
            <label for="select-agrupar">Agrupar por</label>
            <select id="select-agrupar" (change)="cambiarAgrupacion(valor($event))" data-testid="select-agrupar">
              @for (a of agrupaciones; track a) {
                <option [value]="a" [selected]="a === agruparPor()">{{ etiquetaAgrupacion[a] }}</option>
              }
            </select>
          </div>
        </div>
        @if (errorSerie(); as e) {
          <qx-aviso tono="danger" testid="error-serie">{{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span></qx-aviso>
        }
        @if (consultandoSerie()) {
          <qx-esqueleto [lineas]="4" alto="32px" />
        } @else if (filasSerie(); as filas) {
          @if (filas.length) {
            <qx-grafica [opciones]="opcionSerieActual()" titulo="Reportes por período" [resumen]="resumenSerieActual()" testid="grafica-serie">
              <qx-tabla-datos caption="Reportes por período" [columnas]="columnasSerie()" [filas]="filasTablaSerie()" testid="tabla-serie" />
            </qx-grafica>
          } @else {
            <qx-estado-vacio titulo="Sin reportes en el período" frase="No hay reportes con esos filtros en el rango elegido." data-testid="estado-vacio-serie" />
          }
        } @else if (!errorSerie()) {
          <p class="ayuda" data-testid="serie-pendiente">La serie se consulta con los mismos filtros del mapa.</p>
        }
      </section>
    </section>
  `,
  styles: `
    h1 { margin: 0 0 var(--qx-space-2); }
    h2 { margin: 0 0 var(--qx-space-2); font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    .intro { margin: 0 0 var(--qx-space-4); max-width: 80ch; }
    .filtros {
      display: grid; gap: var(--qx-space-3); padding: var(--qx-space-3); margin-bottom: var(--qx-space-4);
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-subtle);
    }
    .campos, .controles { display: flex; flex-wrap: wrap; gap: var(--qx-space-3); }
    .controles { margin-bottom: var(--qx-space-3); }
    .campo { display: flex; flex-direction: column; gap: var(--qx-space-1); font-size: var(--qx-size-sm); }
    .campo label, legend { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    select, input[type='date'] {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius);
      background: var(--qx-bg); color: var(--qx-text); font: var(--qx-weight-regular) var(--qx-size-sm) / var(--qx-lh-sm) var(--qx-font);
    }
    select:disabled { opacity: 0.55; cursor: not-allowed; }
    .grupos { display: grid; gap: var(--qx-space-3); grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); }
    .grupo { margin: 0; padding: var(--qx-space-2) var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg); font-size: var(--qx-size-sm); }
    legend { padding: 0 var(--qx-space-1); }
    .opciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-1) var(--qx-space-3); }
    .opcion { display: inline-flex; align-items: center; gap: var(--qx-space-2); min-height: var(--qx-tap-min); color: var(--qx-text-body); cursor: pointer; }
    .opcion input { width: 18px; height: 18px; margin: 0; accent-color: var(--qx-text-link); }
    .opcion code { font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); color: var(--qx-text); }
    .ayuda { margin: 0; font-weight: var(--qx-weight-regular); color: var(--qx-text-muted); }
    .lista-errores { margin: 0; padding-left: var(--qx-space-4); }
    .acciones { display: flex; justify-content: flex-end; }
    .resultado { margin-bottom: var(--qx-space-6); }
    .k-minimo { margin: 0 0 var(--qx-space-2); font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .codigo { color: var(--qx-text-muted); font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); }
    qx-aviso { margin-bottom: var(--qx-space-3); }
    qx-grafica { display: block; padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg); }
  `,
})
export class MapaCalorComponent {
  /** Dentro de la pestaña «Celdas»: la navegación del backoffice y el título los pone `qx-mapa-vistas`. */
  readonly incrustado = input(false);

  private readonly dialog = inject(Dialog);
  private readonly servicio = inject(MapaService);
  private readonly registrarMapa = inject(REGISTRAR_MAPA);
  private readonly tema = inject(TemaService);
  private readonly documento = inject(DOCUMENT);

  protected readonly tamanos = TAMANOS_CELDA_M;
  protected readonly estadosFiltro = ESTADOS_FILTRO;
  protected readonly granularidades = GRANULARIDADES;
  protected readonly agrupaciones = AGRUPACIONES;
  protected readonly etiquetaGranularidad = ETIQUETA_GRANULARIDAD;
  protected readonly etiquetaAgrupacion = ETIQUETA_AGRUPACION;
  protected readonly columnasCeldas = COLUMNAS_CELDAS;
  protected readonly etiquetaCelda = etiquetaCelda;
  protected readonly textoKMinimo = textoKMinimo;
  protected readonly resumenMapa = resumenMapa;

  // Catálogos
  protected readonly ciudades = signal<readonly CiudadConLimite[]>([]);
  protected readonly codigosCatalogo = signal<readonly CodigoInfraccion[]>([]);
  protected readonly cargandoCatalogos = signal(true);
  protected readonly errorCatalogos = signal<ErrorHumano | null>(null);

  // Filtros
  protected readonly ciudadId = signal('');
  protected readonly desde = signal(rangoPorDefecto().desde);
  protected readonly hasta = signal(rangoPorDefecto().hasta);
  protected readonly tamanoCeldaM = signal<number>(TAMANO_CELDA_POR_DEFECTO);
  protected readonly estados = signal<readonly EstadoReporte[]>([]);
  protected readonly codigos = signal<readonly string[]>([]);

  protected readonly validacion = computed(() =>
    validarFiltroMapa(
      {
        ciudadId: this.ciudadId(),
        desde: this.desde(),
        hasta: this.hasta(),
        tamanoCeldaM: this.tamanoCeldaM(),
        estados: this.estados(),
        codigos: this.codigos(),
      },
      this.ciudades().map((c) => c.codigoDane),
    ),
  );
  /** Mientras cargan los catálogos no hay ciudad y el aviso sería ruido. */
  protected readonly erroresFiltro = computed(() => {
    const validacion = this.validacion();
    return this.cargandoCatalogos() || validacion.valido ? [] : validacion.errores;
  });
  /** «Faltan campos obligatorios» solo cuando el bloqueo es por una fecha obligatoria vacía (no por rango). */
  protected readonly motivoBloqueo = computed(() =>
    this.erroresFiltro().some((e) => e.campo === 'desde' || e.campo === 'hasta') ? MENSAJE_FALTAN_OBLIGATORIOS : null,
  );

  // Mapa
  private readonly paleta = signal<PaletaGraficas>(this.leerPaleta());
  private version = 0;
  protected readonly consultando = signal(false);
  protected readonly errorMapa = signal<ErrorHumano | null>(null);
  protected readonly respuesta = signal<RespuestaMapaCalor | null>(null);
  private readonly mapaRegistrado = signal<{ readonly nombre: string; readonly latitud: number } | null>(null);
  protected readonly avisoSuprimidas = computed(() => {
    const r = this.respuesta();
    return r ? avisoSupresion(r.meta) : null;
  });
  protected readonly opcionMapaActual = computed(() => {
    const r = this.respuesta();
    const registro = this.mapaRegistrado();
    if (!r || !registro || r.features.length === 0) return null;
    return opcionMapa(registro.nombre, r, this.paleta(), registro.latitud);
  });
  protected readonly filasCeldas = computed(() => {
    const r = this.respuesta();
    return r ? filasTablaCeldas(r) : [];
  });

  // Serie
  private ultimosArgumentos: ArgumentosMapaCalor | null = null;
  protected readonly granularidad = signal(GRANULARIDAD_POR_DEFECTO);
  protected readonly agruparPor = signal(AGRUPACION_POR_DEFECTO);
  protected readonly consultandoSerie = signal(false);
  protected readonly errorSerie = signal<ErrorHumano | null>(null);
  protected readonly filasSerie = signal<readonly FilaSerie[] | null>(null);
  private readonly serieAgrupada = computed(() => agruparSerie(this.filasSerie() ?? [], this.agruparPor()));
  protected readonly opcionSerieActual = computed(() => opcionSerieReportes(this.serieAgrupada(), this.granularidad(), this.paleta()));
  protected readonly columnasSerie = computed(() => columnasTablaSerie(this.serieAgrupada()));
  protected readonly filasTablaSerie = computed(() => filasTablaSerie(this.serieAgrupada(), this.granularidad()));
  protected readonly resumenSerieActual = computed(() => resumenSerie(this.serieAgrupada(), this.granularidad()));

  constructor() {
    afterRenderEffect(() => {
      this.tema.efectivo();
      this.paleta.set(this.leerPaleta());
    });
    void this.cargarCatalogos();
  }

  protected abrirAyuda(): void {
    abrirAyudaAtajos(this.dialog, [ATAJOS_GENERALES]);
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement | HTMLSelectElement).value;
  }

  protected numero(evento: Event): number {
    return Number(this.valor(evento));
  }

  protected marcado(evento: Event): boolean {
    return (evento.target as HTMLInputElement).checked;
  }

  protected etiquetaEstado(estado: EstadoReporte): string {
    return presentarEstado(estado).etiqueta;
  }

  protected alternarEstado(estado: EstadoReporte, marcado: boolean): void {
    this.estados.update((actuales) => (marcado ? [...new Set([...actuales, estado])] : actuales.filter((e) => e !== estado)));
  }

  protected alternarCodigo(codigo: string, marcado: boolean): void {
    this.codigos.update((actuales) => (marcado ? [...new Set([...actuales, codigo])] : actuales.filter((c) => c !== codigo)));
  }

  /** Valida y, solo si todo está en orden, consulta el mapa y la serie con los mismos filtros. */
  protected async consultar(evento?: Event): Promise<void> {
    evento?.preventDefault();
    const validacion = this.validacion();
    if (!validacion.valido || this.consultando()) return;
    const argumentos = validacion.argumentos;
    const ciudad = this.ciudades().find((c) => c.codigoDane === argumentos.p_ciudad_id);
    if (!ciudad) return;
    this.ultimosArgumentos = argumentos;
    this.consultando.set(true);
    this.errorMapa.set(null);
    const [mapa] = await Promise.all([this.servicio.mapaCalor(argumentos).then((r) => ({ ok: true as const, r })).catch((e: unknown) => ({ ok: false as const, e })), this.consultarSerie(argumentos)]);
    if (mapa.ok) {
      const nombre = nombreMapa(mapa.r.meta, ++this.version);
      this.registrarMapa(nombre, construirGeoJsonMapa(ciudad.limite, mapa.r));
      this.mapaRegistrado.set({ nombre, latitud: latitudCentro(ciudad.limite) });
      this.respuesta.set(mapa.r);
    } else {
      this.respuesta.set(null);
      this.mapaRegistrado.set(null);
      this.errorMapa.set(traducirErrorMapa(mapa.e));
    }
    this.consultando.set(false);
  }

  /** La granularidad vuelve a la base; la agrupación es solo de presentación. */
  protected async cambiarGranularidad(valor: string): Promise<void> {
    if (!esGranularidad(valor) || valor === this.granularidad()) return;
    this.granularidad.set(valor);
    if (this.ultimosArgumentos) await this.consultarSerie(this.ultimosArgumentos);
  }

  protected cambiarAgrupacion(valor: string): void {
    if (esAgrupacion(valor)) this.agruparPor.set(valor);
  }

  private async consultarSerie(argumentos: ArgumentosMapaCalor): Promise<void> {
    this.consultandoSerie.set(true);
    this.errorSerie.set(null);
    try {
      this.filasSerie.set(await this.servicio.serie(argumentosSerie(argumentos, this.granularidad())));
    } catch (error) {
      this.filasSerie.set(null);
      this.errorSerie.set(traducirErrorMapa(error));
    } finally {
      this.consultandoSerie.set(false);
    }
  }

  private async cargarCatalogos(): Promise<void> {
    try {
      const [ciudades, codigos] = await Promise.all([this.servicio.ciudadesConLimite(), this.servicio.codigos()]);
      this.ciudades.set(ciudades);
      this.codigosCatalogo.set(codigos);
      if (!this.ciudadId() && ciudades.length) this.ciudadId.set(ciudades[0]!.codigoDane);
    } catch (error) {
      this.errorCatalogos.set(traducirErrorMapa(error));
    } finally {
      this.cargandoCatalogos.set(false);
    }
  }

  private leerPaleta(): PaletaGraficas {
    const ventana = this.documento.defaultView;
    const estilo = ventana?.getComputedStyle?.(this.documento.documentElement) ?? SIN_ESTILO;
    return leerPaletaGraficas(estilo);
  }
}
