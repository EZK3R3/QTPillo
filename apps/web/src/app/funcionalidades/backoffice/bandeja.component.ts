import { Dialog } from '@angular/cdk/dialog';
import { FocusKeyManager, type FocusableOption } from '@angular/cdk/a11y';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Directive,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideRefreshCw } from '@ng-icons/lucide';

import { environment } from '../../../environments/environment';
import { GUIA_ESTADOS, etiquetaPersonal } from '../../compartido/estados/estados-guia';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { CopiarTextoComponent } from '../../compartido/ui/copiar-texto.component';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../compartido/ui/estado-vacio.component';
import type { EstadoReporte } from '../../compartido/ui/estados';
import { formatearFechaCorta, formatearFechaHora, formatearNumero } from '../../compartido/ui/formato-es-co';
import { presentarDecisionUmbral, type PresentacionBanda } from '../../compartido/ui/score-card.logica';
import { ATAJOS_BANDEJA, ATAJOS_GENERALES, abrirAyudaAtajos, esTeclaDeAtajo } from './ayuda-atajos.component';
import { EstadoChipComponent } from './estado-chip.component';
import { NavegacionBackofficeComponent } from './navegacion-backoffice.component';
import {
  BandejaService,
  ESTADOS_BANDEJA,
  TAMANO_PAGINA,
  normalizarBusqueda,
  type FilaBandeja,
  type PaginaBandeja,
} from './servicios/bandeja.service';

/**
 * Fila navegable por teclado (`FocusKeyManager`). El `tabindex` itinerante (0 en la fila activa, -1 en
 * las demás) se enlaza en la plantilla de la bandeja para que la fila activa quede siempre en el orden
 * de tabulación y la regla de lint vea el foco declarado en el mismo elemento que el `(click)`.
 */
@Directive({
  selector: '[qxFilaBandeja]',
  host: { '[class.activa]': 'activa()' },
})
export class FilaBandejaDirective implements FocusableOption {
  readonly fila = input.required<FilaBandeja>({ alias: 'qxFilaBandeja' });
  readonly activa = input(false);

  private readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef);

  focus(): void {
    this.elemento.nativeElement.focus();
  }
}

/**
 * Bandeja de validación (E8a): conteos por estado como filtros, búsqueda por expediente, orden por
 * antigüedad, paginación con `range()`, columnas densas y filas navegables por teclado. Se actualiza por
 * sondeo cada `environment.pollingMs` (`PUBLIC_POLLING_MS`) conservando la selección.
 */
@Component({
  selector: 'qx-bandeja',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    NgIcon,
    FilaBandejaDirective,
    NavegacionBackofficeComponent,
    EstadoChipComponent,
    AvisoComponent,
    CopiarTextoComponent,
    EsqueletoComponent,
    EstadoVacioComponent,
  ],
  viewProviders: [provideIcons({ lucideRefreshCw })],
  host: { '(document:keydown)': 'alTeclaGlobal($event)' },
  template: `
    <section class="qx-container backoffice" data-testid="bandeja">
      <qx-navegacion-backoffice (ayuda)="abrirAyuda()" />
      <header class="encabezado">
        <h1>Bandeja de validación</h1>
        <p class="actualizacion" aria-live="polite" data-testid="bandeja-actualizacion">
          @if (actualizando()) {
            Actualizando…
          } @else if (ultimaActualizacion()) {
            Actualizada {{ fecha(ultimaActualizacion()) }} · cada {{ segundosPolling }} s
          }
        </p>
        <button type="button" class="actualizar" (click)="recargar()" [attr.aria-busy]="actualizando()" aria-keyshortcuts="r" data-testid="btn-actualizar">
          <ng-icon name="lucideRefreshCw" size="20" strokeWidth="1.5" aria-hidden="true" /> Actualizar
        </button>
      </header>

      <div class="filtros" role="group" aria-label="Filtrar por estado">
        @for (estado of estados; track estado) {
          <button type="button" class="chip" [attr.aria-pressed]="bandeja.filtroEstado() === estado" (click)="filtrar(estado)" [attr.data-testid]="'filtro-' + estado">
            <qx-estado-chip [estado]="estado" />
            <span class="conteo">{{ conteos()[estado] ?? '–' }}</span>
          </button>
        }
      </div>

      <details class="leyenda" data-testid="leyenda-estados">
        <summary>Qué significa cada estado</summary>
        <dl>
          @for (ficha of leyenda; track ficha.estado) {
            <div [attr.data-testid]="'leyenda-' + ficha.estado">
              <dt><qx-estado-chip [estado]="ficha.estado" /></dt>
              <dd>
                <p>{{ ficha.significado }}</p>
                <p><strong>Qué hacer:</strong> {{ ficha.que_hacer.join(' ') }}</p>
              </dd>
            </div>
          }
        </dl>
        <button type="button" class="guia-completa" (click)="abrirGuiaCompleta()" data-testid="btn-guia-completa-bandeja">
          Guía completa: estados, corridas, eventos de la cadena y qué no hacer nunca
        </button>
      </details>

      <div class="buscar">
        <label for="buscar-expediente">Buscar por número de expediente</label>
        <input
          #buscador
          id="buscar-expediente"
          type="search"
          placeholder="QTP-2026-000123"
          aria-keyshortcuts="/"
          aria-describedby="ayuda-buscar-expediente"
          [value]="textoBusqueda()"
          (input)="buscar(valor($event))"
          data-testid="input-buscar-expediente"
        />
        <span id="ayuda-buscar-expediente" class="ayuda-buscar">Número completo, sus últimos dígitos (123) o el año (2026)</span>
      </div>

      @if (error(); as e) {
        <qx-aviso tono="danger" testid="bandeja-error">{{ e }}</qx-aviso>
      }

      @if (!pagina()) {
        @if (cargando()) {
          <qx-esqueleto [lineas]="8" alto="32px" />
        }
      } @else if (pagina(); as p) {
        @if (p.filas.length) {
          <div class="envoltura">
            <table class="tabla" aria-describedby="ayuda-teclado-bandeja">
              <caption class="qx-visually-hidden">Expedientes en «{{ etiquetaFiltro() }}», del más antiguo al más reciente</caption>
              <thead>
                <tr>
                  <th scope="col">Expediente</th>
                  <th scope="col">Estado</th>
                  <th scope="col">Recibido</th>
                  <th scope="col">Ciudad</th>
                  <th scope="col">Tipo declarado</th>
                  <th scope="col">Score</th>
                  <th scope="col">Revisión sugerida</th>
                  <th scope="col" class="num">Evidencias</th>
                </tr>
              </thead>
              <tbody>
                @for (fila of p.filas; track fila.id; let i = $index) {
                  <tr
                    [attr.tabindex]="activo() === i ? 0 : -1"
                    [attr.aria-current]="activo() === i ? 'true' : null"
                    [qxFilaBandeja]="fila"
                    [activa]="activo() === i"
                    (click)="abrir(fila.id, i)"
                    (keydown.enter)="abrir(fila.id, i)"
                    (keydown)="alTecladoTabla($event)"
                    (focus)="enfocar(i)"
                    [attr.data-testid]="'fila-bandeja-' + i"
                  >
                    <td class="mono">
                      <span class="numero">
                        <a [routerLink]="['/backoffice', fila.id]" tabindex="-1" data-testid="bandeja-numero-expediente">{{ fila.expediente ?? 'Sin expediente' }}</a>
                        @if (fila.expediente; as numero) {
                          <qx-copiar-texto [valor]="numero" [compacto]="true" testid="btn-copiar-expediente" />
                        }
                      </span>
                    </td>
                    <td><qx-estado-chip [estado]="fila.estado" /></td>
                    <td class="nowrap">{{ fechaCorta(fila.recibidoEn) }}</td>
                    <td>{{ fila.ciudad ?? '—' }}</td>
                    <td>{{ fila.tipoDeclarado ?? '—' }}</td>
                    <td>
                      @if (fila.score !== null && fila.decisionUmbral) {
                        <span class="banda" [attr.data-tono]="banda(fila)?.tono">
                          <span class="barra" aria-hidden="true"><span [style.width.%]="fila.score"></span></span>
                          {{ fmt(fila.score, 0) }} · {{ banda(fila)?.etiqueta }}
                        </span>
                      } @else {
                        <span class="muted">Sin score</span>
                      }
                    </td>
                    <td>
                      @if (fila.revisionSugerida) {
                        <span class="sugerida">Sí</span>
                      } @else {
                        <span class="muted">No</span>
                      }
                    </td>
                    <td class="num">{{ fila.evidencias }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <p id="ayuda-teclado-bandeja" class="ayuda">↑/↓ o j/k para moverte, Enter para abrir, / para buscar, ? para ver todos los atajos.</p>
          <nav class="paginacion" aria-label="Paginación">
            <button type="button" (click)="irAPagina(bandeja.pagina() - 1)" [disabled]="bandeja.pagina() === 0" data-testid="btn-pagina-anterior">Anterior</button>
            <span data-testid="bandeja-pagina">Página {{ bandeja.pagina() + 1 }} de {{ totalPaginas() }} · {{ p.total }} expedientes</span>
            <button type="button" (click)="irAPagina(bandeja.pagina() + 1)" [disabled]="bandeja.pagina() + 1 >= totalPaginas()" data-testid="btn-pagina-siguiente">Siguiente</button>
          </nav>
        } @else {
          <qx-estado-vacio data-testid="bandeja-vacia" titulo="Nada por aquí" [frase]="fraseVacia()" />
        }
      }
    </section>
  `,
  styles: `
    .encabezado { display: flex; align-items: center; flex-wrap: wrap; gap: var(--qx-space-3); }
    h1 { margin: 0; font-size: var(--qx-size-h2); line-height: var(--qx-lh-h2); }
    .actualizacion { margin: 0 0 0 auto; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .actualizar, .paginacion button { display: inline-flex; align-items: center; gap: 4px; min-height: 32px; padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text-body); cursor: pointer; font-size: var(--qx-size-sm); }
    .paginacion button:disabled { opacity: 0.5; cursor: not-allowed; }
    .filtros { display: flex; flex-wrap: wrap; gap: var(--qx-space-1); margin: var(--qx-space-3) 0; }
    .chip { display: inline-flex; align-items: center; gap: var(--qx-space-1); min-height: 32px; padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-pill); background: var(--qx-bg); cursor: pointer; }
    .chip[aria-pressed='true'] { border-color: var(--qx-text-link); box-shadow: inset 0 0 0 1px var(--qx-text-link); }
    .conteo { font: var(--qx-weight-bold) var(--qx-size-sm) / 1 var(--qx-font); color: var(--qx-text); font-variant-numeric: tabular-nums; }
    .buscar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-2); margin-bottom: var(--qx-space-3); font-size: var(--qx-size-sm); }
    .ayuda-buscar { font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .leyenda { margin-bottom: var(--qx-space-3); font-size: var(--qx-size-sm); }
    .leyenda summary { display: inline-flex; align-items: center; min-height: 32px; cursor: pointer; font-weight: var(--qx-weight-bold); color: var(--qx-text-link); }
    .leyenda dl { display: grid; gap: var(--qx-space-2); margin: var(--qx-space-2) 0 0; padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .leyenda dl div { display: grid; grid-template-columns: minmax(10rem, max-content) 1fr; gap: var(--qx-space-2); }
    .leyenda dd { margin: 0; color: var(--qx-text-body); }
    .leyenda dd p { margin: 0 0 2px; }
    .guia-completa { min-height: 32px; margin-top: var(--qx-space-2); padding: 0; border: 0; background: none; color: var(--qx-text-link); font: inherit; text-decoration: underline; cursor: pointer; }
    .numero { display: inline-flex; align-items: center; gap: 2px; }
    .buscar label { font-weight: var(--qx-weight-bold); }
    .buscar input { min-height: 36px; width: 16rem; max-width: 100%; padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); font-family: var(--qx-font-mono); font-size: var(--qx-size-sm); }
    .envoltura { overflow-x: auto; }
    .tabla { width: 100%; border-collapse: collapse; font-size: var(--qx-size-sm); }
    th, td { height: 32px; padding: 2px var(--qx-space-2); border-bottom: 1px solid var(--qx-border-soft); text-align: left; }
    th { font-size: var(--qx-size-xs); color: var(--qx-text-muted); background: var(--qx-bg-subtle); }
    tbody tr { cursor: pointer; }
    tbody tr:hover { background: var(--qx-bg-subtle); }
    tbody tr.activa { background: var(--qx-info-bg); }
    .mono { font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); white-space: nowrap; }
    .mono a { color: var(--qx-text-link); }
    .nowrap { white-space: nowrap; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .muted { color: var(--qx-text-muted); }
    .banda { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; font-weight: var(--qx-weight-bold); }
    .barra { width: 48px; height: 6px; border-radius: var(--qx-radius-pill); background: var(--qx-bg-sunken); overflow: hidden; }
    .barra span { display: block; height: 100%; }
    [data-tono='danger'] { color: var(--qx-danger); } [data-tono='danger'] .barra span { background: var(--qx-danger-fill); }
    [data-tono='warning'] { color: var(--qx-warning); } [data-tono='warning'] .barra span { background: var(--qx-warning-fill); }
    [data-tono='success'] { color: var(--qx-success); } [data-tono='success'] .barra span { background: var(--qx-success-fill); }
    .sugerida { color: var(--qx-warning); font-weight: var(--qx-weight-bold); }
    .ayuda { margin: var(--qx-space-2) 0; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .paginacion { display: flex; align-items: center; gap: var(--qx-space-3); font-size: var(--qx-size-sm); }
  `,
})
export class BandejaComponent {
  protected readonly bandeja = inject(BandejaService);
  private readonly router = inject(Router);
  private readonly dialog = inject(Dialog);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly estados = ESTADOS_BANDEJA;
  /** Leyenda de estados en el orden de la bandeja, alimentada por la guía (`estados-guia.ts`). */
  protected readonly leyenda = ESTADOS_BANDEJA.map((estado) => GUIA_ESTADOS[estado]);
  protected readonly fmt = formatearNumero;
  protected readonly fecha = formatearFechaHora;
  protected readonly fechaCorta = formatearFechaCorta;
  protected readonly segundosPolling = Math.round(environment.pollingMs / 1000);

  protected readonly conteos = signal<Partial<Record<EstadoReporte, number>>>({});
  protected readonly pagina = signal<PaginaBandeja | null>(null);
  protected readonly cargando = signal(true);
  protected readonly actualizando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly ultimaActualizacion = signal<string | null>(null);
  protected readonly activo = signal(-1);
  protected readonly textoBusqueda = linkedSignal(() => this.bandeja.busqueda());

  protected readonly totalPaginas = computed(() => Math.max(1, Math.ceil((this.pagina()?.total ?? 0) / TAMANO_PAGINA)));
  protected readonly etiquetaFiltro = computed(() => etiquetaPersonal(this.bandeja.filtroEstado()));
  protected readonly fraseVacia = computed(() =>
    this.bandeja.busqueda()
      ? `Ningún expediente en «${this.etiquetaFiltro()}» coincide con «${this.bandeja.busqueda()}».`
      : `No hay expedientes en «${this.etiquetaFiltro()}». Cuando el análisis termine, aparecerán aquí.`,
  );

  private readonly filas = viewChildren(FilaBandejaDirective);
  private readonly buscador = viewChild<ElementRef<HTMLInputElement>>('buscador');
  private readonly teclado = new FocusKeyManager<FilaBandejaDirective>(this.filas, this.injector)
    .withVerticalOrientation()
    .withHomeAndEnd()
    .withWrap(false);
  private temporizadorBusqueda: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.teclado.change.pipe(takeUntilDestroyed()).subscribe((indice) => this.seleccionar(indice));
    void this.recargar(true);
    const intervalo = setInterval(() => void this.recargar(), environment.pollingMs);
    this.destroyRef.onDestroy(() => {
      clearInterval(intervalo);
      if (this.temporizadorBusqueda) clearTimeout(this.temporizadorBusqueda);
      this.teclado.destroy();
    });
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  protected banda(fila: FilaBandeja): PresentacionBanda | null {
    return fila.decisionUmbral ? presentarDecisionUmbral(fila.decisionUmbral) : null;
  }

  protected async recargar(esqueleto = false): Promise<void> {
    if (this.actualizando()) return;
    this.actualizando.set(true);
    if (esqueleto) {
      this.cargando.set(true);
      this.pagina.set(null);
    }
    try {
      const [conteos, pagina] = await Promise.all([
        this.bandeja.conteos(),
        this.bandeja.listar({ estado: this.bandeja.filtroEstado(), busqueda: this.bandeja.busqueda(), pagina: this.bandeja.pagina() }),
      ]);
      this.conteos.set(conteos);
      this.pagina.set(pagina);
      this.error.set(null);
      this.ultimaActualizacion.set(new Date().toISOString());
      afterNextRender(() => this.restaurarSeleccion(), { injector: this.injector });
    } catch {
      this.error.set('No pudimos actualizar la bandeja. Lo intentaremos de nuevo en el próximo ciclo (BAN-RED).');
    } finally {
      this.actualizando.set(false);
      this.cargando.set(false);
    }
  }

  protected filtrar(estado: EstadoReporte): void {
    if (this.bandeja.filtroEstado() === estado) return;
    this.bandeja.filtroEstado.set(estado);
    this.reiniciarSeleccion();
    void this.recargar(true);
  }

  protected buscar(texto: string): void {
    this.textoBusqueda.set(texto);
    if (this.temporizadorBusqueda) clearTimeout(this.temporizadorBusqueda);
    this.temporizadorBusqueda = setTimeout(() => {
      const normalizada = normalizarBusqueda(texto);
      if (normalizada === this.bandeja.busqueda()) return;
      this.bandeja.busqueda.set(normalizada);
      this.reiniciarSeleccion();
      void this.recargar(true);
    }, 350);
  }

  protected irAPagina(pagina: number): void {
    const destino = Math.max(0, Math.min(pagina, this.totalPaginas() - 1));
    if (destino === this.bandeja.pagina()) return;
    this.reiniciarSeleccion();
    this.bandeja.pagina.set(destino);
    void this.recargar(true);
  }

  protected abrir(id: string, indice: number): void {
    this.bandeja.seleccionId.set(id);
    this.bandeja.seleccionIndice.set(indice);
    void this.router.navigate(['/backoffice', id]);
  }

  protected enfocar(indice: number): void {
    if (this.teclado.activeItemIndex !== indice) this.teclado.updateActiveItem(indice);
    this.seleccionar(indice);
  }

  protected alTecladoTabla(evento: KeyboardEvent): void {
    if (evento.key === 'j' || evento.key === 'k') {
      evento.preventDefault();
      if (evento.key === 'j') this.teclado.setNextItemActive();
      else this.teclado.setPreviousItemActive();
      return;
    }
    if (evento.key !== 'Enter') this.teclado.onKeydown(evento);
  }

  protected alTeclaGlobal(evento: KeyboardEvent): void {
    if (!esTeclaDeAtajo(evento) || this.dialog.openDialogs.length) return;
    const dentroDeTabla = this.host.nativeElement.querySelector('tbody')?.contains(evento.target as Node) ?? false;
    switch (evento.key) {
      case '/':
        evento.preventDefault();
        this.buscador()?.nativeElement.focus();
        break;
      case '?':
        evento.preventDefault();
        this.abrirAyuda();
        break;
      case 'r':
        evento.preventDefault();
        void this.recargar();
        break;
      case 'g':
        evento.preventDefault();
        void this.abrirGuiaCompleta();
        break;
      case 'j':
      case 'k':
      case 'ArrowDown':
      case 'ArrowUp':
        if (!dentroDeTabla && this.filas().length) {
          evento.preventDefault();
          this.teclado.setActiveItem(Math.max(0, this.activo()));
        }
        break;
    }
  }

  protected abrirAyuda(): void {
    abrirAyudaAtajos(this.dialog, [ATAJOS_BANDEJA, ATAJOS_GENERALES]);
  }

  /** Guía de estados y eventos (T14): chunk propio, se carga solo al pedirla. */
  protected async abrirGuiaCompleta(): Promise<void> {
    const { abrirGuiaEstados } = await import('./expediente/guia-estados-dialogo.component');
    abrirGuiaEstados(this.dialog, { pestana: 'estados', estado: this.bandeja.filtroEstado() });
  }

  private seleccionar(indice: number): void {
    const fila = this.pagina()?.filas[indice];
    if (!fila) return;
    this.activo.set(indice);
    this.bandeja.seleccionIndice.set(indice);
    this.bandeja.seleccionId.set(fila.id);
  }

  private reiniciarSeleccion(): void {
    this.bandeja.pagina.set(0);
    this.bandeja.seleccionId.set(null);
    this.bandeja.seleccionIndice.set(0);
    this.activo.set(-1);
  }

  private restaurarSeleccion(): void {
    const filas = this.pagina()?.filas ?? [];
    if (!filas.length) {
      this.activo.set(-1);
      return;
    }
    const porId = filas.findIndex((f) => f.id === this.bandeja.seleccionId());
    const indice = porId >= 0 ? porId : Math.min(this.bandeja.seleccionIndice(), filas.length - 1);
    const tieneFoco = this.host.nativeElement.querySelector('tbody')?.contains(document.activeElement) ?? false;
    if (tieneFoco) this.teclado.setActiveItem(indice);
    else this.teclado.updateActiveItem(indice);
    this.seleccionar(indice);
  }
}
