import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowRight,
  lucideCamera,
  lucideCar,
  lucideCircleCheck,
  lucideChevronDown,
  lucideRoute,
  lucideScale,
  lucideSearch,
  lucideTriangleAlert,
} from '@ng-icons/lucide';

import { BotonComponent } from '../../compartido/ui/boton.component';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../compartido/ui/estado-vacio.component';
import { BadgeNoAplicaComponent } from './badge-no-aplica.component';
import { BadgeVerificacionComponent } from './badge-verificacion.component';
import { CatalogoService } from './catalogo.service';
import { CUIDADOS_AL_CAPTURAR, GUIA_FOTO, type GuiaFoto } from './guia-foto';
import {
  coincideBusqueda,
  formatearCop,
  formatearNumero,
  valorDeInfraccion,
  type Infraccion,
  type LiteralInfraccion,
  type ValorInfraccion,
} from './valores';

interface Ficha {
  readonly id: string;
  readonly infraccion: Infraccion;
  readonly literales: readonly LiteralInfraccion[];
  readonly valor: ValorInfraccion;
  readonly guia: GuiaFoto | null;
}

/** Catálogo público de las infracciones vigentes: valores del año, literales, fuentes y guía de foto. */
@Component({
  selector: 'qx-catalogo-infracciones',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon, BotonComponent, EsqueletoComponent, EstadoVacioComponent, BadgeVerificacionComponent, BadgeNoAplicaComponent],
  viewProviders: [
    provideIcons({
      lucideArrowRight,
      lucideCamera,
      lucideCar,
      lucideCircleCheck,
      lucideChevronDown,
      lucideRoute,
      lucideScale,
      lucideSearch,
      lucideTriangleAlert,
    }),
  ],
  template: `
    <section class="qx-container-narrow" data-testid="pantalla-infracciones" aria-labelledby="titulo-catalogo">
      <p class="antetitulo">Código Nacional de Tránsito</p>
      <h1 id="titulo-catalogo">Infracciones que puedes reportar</h1>
      <p class="intro">
        Estos son los códigos oficiales que QTPillo recibe. Cada dato dice de dónde sale y, si todavía no se ha
        cotejado con el texto oficial, lo marcamos.
      </p>
      @if (catalogo.parametroVigente(); as p) {
        <p class="anio" data-testid="catalogo-anio">
          Valores de {{ p.anio }}@if (p.valor_smldv !== null) {<span> · salario mínimo diario {{ cop(p.valor_smldv) }}</span>}
          <span class="decreto">({{ p.decreto }})</span>
        </p>
      }

      <nav class="atajos" aria-label="Más información">
        <a routerLink="/infracciones/pico-y-placa" data-testid="lnk-pico-y-placa">
          <ng-icon name="lucideCar" size="20" strokeWidth="1.5" aria-hidden="true" />Consulta de pico y placa
        </a>
        <a routerLink="/infracciones/transparencia" data-testid="lnk-transparencia">
          <ng-icon name="lucideRoute" size="20" strokeWidth="1.5" aria-hidden="true" />Qué pasa con tu foto
        </a>
      </nav>

      <div class="nota" role="note" data-testid="nota-verificacion">
        <qx-badge-verificacion />
        <p id="que-es-pendiente">
          Significa que el dato viene de una fuente registrada, pero aún no se ha cotejado con el texto oficial.
          Tómalo como referencia: ninguna sanción se decide de forma automática.
        </p>
      </div>

      <div class="nota" role="note" data-testid="nota-no-aplica">
        <qx-badge-no-aplica [aplica]="false" />
        <p id="que-no-aplica">
          Significa que el equipo decidió no considerarla por ahora. La conservamos como referencia y no
          puede producir un hallazgo positivo.
        </p>
      </div>

      <div class="buscador">
        <label for="buscar-infraccion">Buscar por código, palabra o artículo</label>
        <div class="campo">
          <ng-icon name="lucideSearch" size="20" strokeWidth="1.5" aria-hidden="true" />
          <input
            id="buscar-infraccion"
            type="search"
            autocomplete="off"
            enterkeyhint="search"
            placeholder="Ej.: C.02, casco, estacionar"
            data-testid="buscar-infraccion"
            [value]="consulta()"
            (input)="alBuscar($event)"
          />
        </div>
        @if (catalogo.estadoCatalogo() === 'listo') {
          <p class="conteo" aria-live="polite" data-testid="conteo-infracciones">
            {{ visibles().length }} de {{ fichas().length }} infracciones
          </p>
        }
      </div>

      @switch (catalogo.estadoCatalogo()) {
        @case ('listo') {
          @if (visibles().length) {
            <ul class="fichas">
              @for (f of visibles(); track f.id) {
                <li class="ficha" data-testid="tarjeta-infraccion" [attr.data-codigo]="f.infraccion.codigo" [class.abierta]="abierta(f.id)">
                  <h2 class="ficha-titulo">
                    <button
                      type="button"
                      class="desplegar"
                      [attr.aria-expanded]="abierta(f.id)"
                      [attr.aria-controls]="'panel-' + f.id"
                      [attr.data-testid]="'btn-desplegar-' + f.id"
                      (click)="alternar(f.id)"
                    >
                      <span class="codigo" data-testid="infraccion-codigo">{{ f.infraccion.codigo }}</span>
                      <span class="descripcion">{{ f.infraccion.descripcion }}</span>
                      <ng-icon class="chevron" name="lucideChevronDown" size="24" strokeWidth="1.5" aria-hidden="true" />
                    </button>
                  </h2>
                  <div class="resumen">
                    <p class="valor">
                      @if (f.valor.cop !== null) {
                        <span class="cop" data-testid="infraccion-valor-cop">{{ cop(f.valor.cop) }}</span>
                      } @else {
                        <span class="sin-valor">Sin valor en pesos para el año en curso</span>
                      }
                      <span class="smldv" data-testid="infraccion-valor-smldv">{{ numero(f.valor.smldv) }} SMLDV</span>
                    </p>
                    <p class="articulo" data-testid="infraccion-articulo">
                      <ng-icon name="lucideScale" size="20" strokeWidth="1.5" aria-hidden="true" />{{ f.infraccion.articulo_cnt }}
                    </p>
                    <div class="insignias">
                      <qx-badge-verificacion [verificado]="f.infraccion.verificado" describe="que-es-pendiente" />
                      <qx-badge-no-aplica [aplica]="f.infraccion.aplica" describe="que-no-aplica" />
                      @if (f.infraccion.inmoviliza) {
                        <span class="chip">Puede implicar inmovilización</span>
                      }
                    </div>
                  </div>

                  <div class="panel" [id]="'panel-' + f.id" [hidden]="!abierta(f.id)" data-testid="infraccion-panel">
                    <section>
                      <h3>Lo que dice la norma</h3>
                      <dl>
                        <div><dt>Categoría</dt><dd>{{ f.infraccion.categoria }}</dd></div>
                        <div><dt>Artículo</dt><dd>{{ f.infraccion.articulo_cnt }}</dd></div>
                        <div><dt>Inmovilización</dt><dd>{{ f.infraccion.inmoviliza ? 'Puede implicar inmovilización del vehículo' : 'No registra inmovilización' }}</dd></div>
                        <div><dt>Fuente</dt><dd>{{ f.infraccion.fuente_normativa }}</dd></div>
                      </dl>
                    </section>

                    <section>
                      <h3>Valor{{ f.valor.anio ? ' en ' + f.valor.anio : '' }}</h3>
                      <dl>
                        <div>
                          <dt>En salarios mínimos diarios</dt>
                          <dd class="mono">{{ numero(f.valor.smldv) }} SMLDV</dd>
                        </div>
                        @if (f.valor.cop !== null) {
                          <div>
                            <dt>En pesos</dt>
                            <dd>
                              <span class="mono">{{ cop(f.valor.cop) }}</span>
                              @if (f.valor.calculado) {
                                <span class="chip">Calculado: salarios diarios × salario mínimo diario del año</span>
                              }
                            </dd>
                          </div>
                        }
                        @if (f.valor.mediosElectronicos !== null) {
                          <div>
                            <dt>Por medios electrónicos</dt>
                            <dd><span class="mono">{{ cop(f.valor.mediosElectronicos) }}</span><small>Valor registrado para pago por canales electrónicos.</small></dd>
                          </div>
                        }
                        @if (f.valor.descuento50 !== null) {
                          <div>
                            <dt>Con descuento del 50 %</dt>
                            <dd><span class="mono">{{ cop(f.valor.descuento50) }}</span><small>Valor registrado con esa reducción.</small></dd>
                          </div>
                        }
                        @if (f.valor.descuento25 !== null) {
                          <div>
                            <dt>Con descuento del 25 %</dt>
                            <dd><span class="mono">{{ cop(f.valor.descuento25) }}</span><small>Valor registrado con esa reducción.</small></dd>
                          </div>
                        }
                        @if (f.valor.fuente) {
                          <div>
                            <dt>Fuente del valor</dt>
                            <dd>{{ f.valor.fuente }} <qx-badge-verificacion [verificado]="f.valor.verificado" describe="que-es-pendiente" /></dd>
                          </div>
                        }
                      </dl>
                      @if (f.valor.descuento50 !== null || f.valor.descuento25 !== null) {
                        <p class="aclaracion">Las condiciones para acceder a un descuento las fijan la norma vigente y el organismo de tránsito.</p>
                      }
                    </section>

                    @if (f.literales.length) {
                      <section>
                        <h3>Literales</h3>
                        <ul class="literales">
                          @for (l of f.literales; track l.literal) {
                            <li data-testid="infraccion-literal">
                              <span class="letra">lit. {{ l.literal }}</span>
                              <span>{{ l.descripcion }}</span>
                              <qx-badge-verificacion [verificado]="l.verificado" describe="que-es-pendiente" />
                              <qx-badge-no-aplica [aplica]="l.aplica" describe="que-no-aplica" />
                            </li>
                          }
                        </ul>
                      </section>
                    }

                    @if (f.guia; as guia) {
                      <section class="guia" data-testid="guia-foto">
                        <h3><ng-icon name="lucideCamera" size="20" strokeWidth="1.5" aria-hidden="true" />Qué debe verse en tu foto</h3>
                        <p class="aclaracion">
                          Orientación práctica para que tu evidencia sea útil@if (guia.literal) {<span> (literal {{ guia.literal }})</span>}. No es texto legal.
                        </p>
                        <ul class="checks">
                          @for (item of guia.debeVerse; track item) {
                            <li><ng-icon name="lucideCircleCheck" size="20" strokeWidth="1.5" aria-hidden="true" />{{ item }}</li>
                          }
                          @for (item of cuidados; track item) {
                            <li class="cuidado"><ng-icon name="lucideTriangleAlert" size="20" strokeWidth="1.5" aria-hidden="true" />{{ item }}</li>
                          }
                        </ul>
                        <div class="acciones">
                          <qx-boton variante="primaria" [testid]="'btn-reportar-' + f.id" (pulsado)="irAReportar()">Reportar</qx-boton>
                          @if (f.infraccion.codigo === 'C.14') {
                            <a routerLink="/infracciones/pico-y-placa">Consultar pico y placa <ng-icon name="lucideArrowRight" size="20" strokeWidth="1.5" aria-hidden="true" /></a>
                          }
                        </div>
                      </section>
                    }
                  </div>
                </li>
              }
            </ul>
          } @else {
            <qx-estado-vacio titulo="Sin coincidencias" frase="No encontramos infracciones con esa búsqueda. Prueba con el código, por ejemplo C.02, o con una palabra como casco.">
              <qx-boton accion variante="secundaria" testid="btn-limpiar-busqueda" (pulsado)="consulta.set('')">Limpiar búsqueda</qx-boton>
            </qx-estado-vacio>
          }
        }
        @case ('sin_configurar') {
          <qx-estado-vacio
            titulo="Catálogo no disponible en este entorno"
            frase="Esta instalación no está conectada a la base de datos. No mostramos valores para no inventarlos."
          />
        }
        @case ('sin_conexion') {
          <qx-estado-vacio titulo="Sin conexión" frase="Necesitas conexión para consultar el catálogo actualizado. Inténtalo de nuevo cuando tengas señal.">
            <qx-boton accion variante="secundaria" testid="btn-reintentar-catalogo" (pulsado)="reintentar()">Intentar de nuevo</qx-boton>
          </qx-estado-vacio>
        }
        @case ('error') {
          <qx-estado-vacio titulo="No pudimos cargar el catálogo" frase="Intenta de nuevo en un momento. Si continúa, el servicio puede estar en mantenimiento.">
            <qx-boton accion variante="secundaria" testid="btn-reintentar-catalogo" (pulsado)="reintentar()">Intentar de nuevo</qx-boton>
          </qx-estado-vacio>
        }
        @default {
          <div class="fichas" aria-busy="true" data-testid="catalogo-cargando">
            @for (i of [1, 2, 3, 4, 5]; track i) {
              <div class="ficha esqueleto"><qx-esqueleto [lineas]="3" /></div>
            }
            <span class="qx-visually-hidden" role="status">Cargando el catálogo</span>
          </div>
        }
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    h1, h2, h3, p { margin: 0; }
    .antetitulo, .anio, .conteo, .articulo, dt, .aclaracion { color: var(--qx-text-muted); }
    .antetitulo { font-weight: var(--qx-weight-bold); }
    .intro { margin-top: var(--qx-space-3); max-width: 60ch; }
    .anio, .conteo, .articulo, dt, .aclaracion, .nota p { font-size: var(--qx-size-sm); }
    .atajos { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); margin-block: var(--qx-space-5); }
    .atajos a, .acciones a {
      display: inline-flex; align-items: center; gap: var(--qx-space-2); min-height: var(--qx-tap-min); padding-inline: var(--qx-space-3);
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); font-weight: var(--qx-weight-bold); text-decoration: none;
    }
    .nota, .guia { padding: var(--qx-space-4); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .nota { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .nota p { flex: 1 1 24ch; }
    .buscador { margin-block: var(--qx-space-5) var(--qx-space-4); }
    label { display: block; font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .campo { display: flex; align-items: center; gap: var(--qx-space-2); padding-inline: var(--qx-space-3); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); color: var(--qx-text-muted); }
    .campo:focus-within { box-shadow: var(--qx-focus-ring); }
    input { flex: 1; min-height: var(--qx-tap-min); border: 0; background: none; color: var(--qx-text); outline: none; }
    .fichas, .literales, .checks { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--qx-space-3); }
    .ficha { border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
    .abierta { border-color: var(--qx-text-link); }
    .esqueleto { padding: var(--qx-space-4); }
    .desplegar {
      display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: var(--qx-space-3); width: 100%; min-height: var(--qx-tap-min);
      padding: var(--qx-space-4) var(--qx-space-4) var(--qx-space-2); border: 0; background: none; text-align: left; color: var(--qx-text); cursor: pointer;
    }
    .codigo, .smldv, .mono, .letra { font-family: var(--qx-font-mono); }
    .codigo { padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-sm); background: var(--qx-bg-sunken); }
    .abierta .chevron { transform: rotate(180deg); }
    .resumen { display: grid; gap: var(--qx-space-1); padding: 0 var(--qx-space-4) var(--qx-space-4); }
    .valor, .insignias, .acciones, dd, .literales li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-2); }
    .cop { font-size: var(--qx-size-h3); font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .articulo, .checks li { display: flex; gap: var(--qx-space-2); }
    .chip { padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-neutral-bg); color: var(--qx-neutral); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    .panel { display: grid; gap: var(--qx-space-5); padding: var(--qx-space-4); border-top: 1px solid var(--qx-border-soft); }
    .panel h3 { display: flex; gap: var(--qx-space-2); font-size: var(--qx-size-body); margin-bottom: var(--qx-space-2); }
    dl { margin: 0; display: grid; gap: var(--qx-space-2); }
    dd { margin: 0; }
    dd small { flex-basis: 100%; }
    .aclaracion, .checks, .acciones { margin-top: var(--qx-space-3); }
    .checks ng-icon { flex: none; color: var(--qx-success); }
    .checks .cuidado ng-icon { color: var(--qx-warning); }
    @media (min-width: 640px) { dl div { display: grid; grid-template-columns: 11rem 1fr; gap: var(--qx-space-3); } }
  `,
})
export class CatalogoComponent {
  protected readonly catalogo = inject(CatalogoService);
  private readonly router = inject(Router);

  protected readonly cuidados = CUIDADOS_AL_CAPTURAR;
  protected readonly consulta = signal('');
  private readonly abiertas = signal<ReadonlySet<string>>(new Set());

  protected readonly fichas = computed<readonly Ficha[]>(() => {
    const parametro = this.catalogo.parametroVigente();
    const literales = this.catalogo.literales();
    const valores = this.catalogo.valores();
    return this.catalogo.infracciones().map((infraccion) => ({
      id: infraccion.codigo.replace(/\W/g, ''),
      infraccion,
      literales: literales.filter((l) => l.codigo_infraccion === infraccion.codigo),
      valor: valorDeInfraccion(infraccion, valores, parametro),
      guia: GUIA_FOTO[infraccion.codigo] ?? null,
    }));
  });

  protected readonly visibles = computed(() =>
    this.fichas().filter((f) => coincideBusqueda(f.infraccion, f.literales, this.consulta())),
  );

  constructor() {
    void this.catalogo.cargarCatalogo();
  }

  protected abierta(id: string): boolean {
    return this.abiertas().has(id);
  }

  protected alternar(id: string): void {
    this.abiertas.update((actual) => {
      const siguiente = new Set(actual);
      if (siguiente.has(id)) siguiente.delete(id);
      else siguiente.add(id);
      return siguiente;
    });
  }

  protected alBuscar(evento: Event): void {
    this.consulta.set((evento.target as HTMLInputElement).value);
  }

  protected reintentar(): void {
    void this.catalogo.cargarCatalogo(true);
  }

  protected irAReportar(): void {
    void this.router.navigate(['/reportar']);
  }

  protected cop(valor: number): string {
    return formatearCop(valor);
  }

  protected numero(valor: number): string {
    return formatearNumero(valor);
  }
}
