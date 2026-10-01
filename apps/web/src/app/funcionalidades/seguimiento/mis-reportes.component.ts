import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight, lucideFileText, lucideSearchX, lucideUserRound } from '@ng-icons/lucide';
import { map } from 'rxjs';

import { RealtimeService, type Suscripcion } from '../../compartido/clientes/realtime.service';
import { SesionService } from '../../compartido/clientes/sesion.service';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../compartido/ui/estado-vacio.component';
import { normalizarBusqueda } from '../../compartido/ui/numero-expediente';
import { StateBadgeComponent } from '../../compartido/ui/state-badge.component';
import { ColaPendientesComponent } from '../captura/cola-pendientes.component';
import { formatearFechaHora } from '../captura/formato';
import { ColaOfflineService } from '../captura/servicios/cola-offline.service';
import { MENSAJE_CORREO_CONFIRMADO } from '../cuenta/cuenta.logica';
import { InvitacionCuentaComponent } from '../cuenta/invitacion-cuenta.component';
import { alTransitarCuenta } from '../cuenta/transicion-cuenta';
import { FiltrosHistorialComponent } from './filtros-historial.component';
import {
  DESCRIPCION_GRUPO,
  ETIQUETA_GRUPO,
  aParams,
  filtrarHistorial,
  hayFiltros,
  hoyEnBogota,
  leerFiltrosDeParams,
  resumirHistorial,
  type FiltrosHistorial,
} from './historial.logica';
import { ErrorLectura, ReportesService, TAMANO_LOTE_MIS_REPORTES, type FilaMisReportes } from './reportes.service';
import { ResumenReportesComponent } from './resumen-reportes.component';

const REFRESCO_MIN_MS = 5_000;

/**
 * `/mis-reportes`: historial propio desde `v_mis_reportes` (solo el estado ciudadano), en vivo o por sondeo.
 * Resumen por grupo (`qx-resumen-reportes`), filtros por grupo y fecha (`qx-filtros-historial`) aplicados en el cliente
 * sobre la misma lectura y reflejados en `?estado=&desde=&hasta=` (sin datos personales), y un enlace al comprobante
 * de cada reporte con expediente. Cada fila muestra su número de expediente (asignado al recibir) y la búsqueda por número
 * filtra en el servidor sobre mis filas (número completo, últimos dígitos o año, saneado). Nunca score, señales, motivo
 * ni validador.
 * Es de solo lectura: nunca crea una sesión (el cupo de sesiones anónimas por IP de Auth queda para quien reporta). Sin
 * sesión muestra el estado vacío con «Reportar»; si la sesión aparece o cambia (otra pestaña, ingreso, salida), relee
 * la lista y vuelve a suscribirse con el uid nuevo.
 * Trae los `TAMANO_LOTE_MIS_REPORTES` más recientes y «Ver más reportes» pide el lote siguiente; el resumen, los filtros
 * y el conteo cuentan los reportes cargados. Los eventos de Realtime se agrupan en `RealtimeService`.
 * Con la sesión anónima invita a crear una cuenta (`qx-invitacion-cuenta`, DA-76) con el número de reportes de la lista;
 * si la conversión se confirma en otra pestaña, la invitación desaparece con la sesión anónima y la pantalla muestra
 * «Correo confirmado» (`alTransitarCuenta`).
 */
@Component({
  selector: 'qx-mis-reportes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    NgIcon,
    AvisoComponent,
    BotonComponent,
    EsqueletoComponent,
    EstadoVacioComponent,
    StateBadgeComponent,
    ColaPendientesComponent,
    FiltrosHistorialComponent,
    ResumenReportesComponent,
    InvitacionCuentaComponent,
  ],
  viewProviders: [provideIcons({ lucideChevronRight, lucideFileText, lucideSearchX, lucideUserRound })],
  template: `
    <section class="qx-container-narrow" data-testid="pantalla-mis-reportes">
      <header class="cabeza">
        <h1>Mis reportes</h1>
        @if (sesion.tieneSesion()) {
          <span class="modo" data-testid="modo-actualizacion" [attr.data-modo]="modo()">
            <span class="punto" aria-hidden="true"></span>{{ textoModo() }}
          </span>
        }
        <a routerLink="/mi-cuenta" class="cuenta" data-testid="nav-mi-cuenta">
          <ng-icon name="lucideUserRound" size="20" strokeWidth="1.5" aria-hidden="true" />Mi cuenta
        </a>
      </header>
      <qx-cola-pendientes />

      @switch (estado()) {
        @case ('cargando') {
          <div aria-busy="true"><qx-esqueleto [lineas]="5" alto="56px" /></div>
        }
        @case ('error') {
          <qx-estado-vacio titulo="No pudimos cargar tus reportes" frase="Revisa tu conexión. Lo intentamos de nuevo en un momento.">
            <div accion class="error-accion">
              <qx-boton (pulsado)="cargar()">Intentar de nuevo</qx-boton>
              <span class="codigo">Código {{ codigo() }}</span>
            </div>
          </qx-estado-vacio>
        }
        @default {
          @if (filas().length === 0 && !busqueda()) {
            <qx-estado-vacio titulo="Aún no tienes reportes" [frase]="fraseSinReportes()" [attr.data-sin-sesion]="!sesion.tieneSesion()" data-testid="mis-reportes-vacio">
              <a accion routerLink="/reportar" class="cta" data-testid="btn-reportar-vacio">Reportar</a>
            </qx-estado-vacio>
          } @else {
            <div class="buscar">
              <label for="buscar-mis-reportes">Buscar por número de expediente</label>
              <input
                id="buscar-mis-reportes"
                type="search"
                inputmode="text"
                autocomplete="off"
                placeholder="QTP-2026-000123"
                aria-describedby="ayuda-buscar-mis-reportes"
                [value]="textoBusqueda()"
                (input)="buscar(valor($event))"
                data-testid="input-buscar-mis-reportes"
              />
              <span id="ayuda-buscar-mis-reportes" class="ayuda-buscar">Número completo o sus últimos dígitos</span>
            </div>
            @if (busqueda() && filas().length === 0) {
              <qx-estado-vacio titulo="Ningún reporte con ese número" [frase]="'Revisa el número «' + busqueda() + '» e inténtalo de nuevo.'" data-testid="busqueda-sin-resultados">
                <button accion type="button" class="cta" data-testid="btn-limpiar-busqueda" (click)="buscar('', true)">
                  <ng-icon name="lucideSearchX" size="20" strokeWidth="1.5" aria-hidden="true" />Ver todos mis reportes
                </button>
              </qx-estado-vacio>
            } @else {
              <qx-resumen-reportes class="resumen" [resumen]="resumen()" />
              <qx-filtros-historial class="filtros" [filtros]="filtros()" [resumen]="resumen()" [hoy]="hoy" (cambio)="cambiarFiltros($event)" />
              <p class="conteo-filtrado" role="status" data-testid="conteo-historial">{{ textoConteo() }}</p>
              @if (visibles().length === 0) {
                <qx-estado-vacio titulo="Ningún reporte con estos filtros" [frase]="fraseVacia()" data-testid="historial-vacio-filtrado">
                  <button accion type="button" class="cta" data-testid="btn-limpiar-filtros-vacio" (click)="cambiarFiltros({ grupo: null, desde: null, hasta: null })">
                    <ng-icon name="lucideSearchX" size="20" strokeWidth="1.5" aria-hidden="true" />Ver todos mis reportes
                  </button>
                </qx-estado-vacio>
              } @else {
                <ul class="lista" data-testid="lista-reportes">
                  @for (fila of visibles(); track fila.reporte_id) {
                    <li class="fila-reporte">
                      <a class="item" [routerLink]="['/mis-reportes', fila.reporte_id]" data-testid="item-reporte" [attr.data-reporte-id]="fila.reporte_id">
                        <span class="linea">
                          <qx-state-badge [estado]="fila.estado" />
                          <span class="expediente" data-testid="item-numero-expediente">{{ fila.numero_expediente ?? 'Número pendiente' }}</span>
                        </span>
                        <span class="fecha">{{ fecha(fila) }}</span>
                        <ng-icon class="flecha" name="lucideChevronRight" size="20" strokeWidth="1.5" aria-hidden="true" />
                      </a>
                      @if (fila.numero_expediente) {
                        <a
                          class="comprobante"
                          [routerLink]="['/mis-reportes', fila.reporte_id, 'comprobante']"
                          data-testid="lnk-comprobante"
                          [attr.data-reporte-id]="fila.reporte_id"
                          [attr.aria-label]="'Comprobante del expediente ' + fila.numero_expediente"
                        >
                          <ng-icon name="lucideFileText" size="20" strokeWidth="1.5" aria-hidden="true" /><span aria-hidden="true">Comprobante</span>
                        </a>
                      }
                    </li>
                  }
                </ul>
                @if (hayMas()) {
                  <button type="button" class="ver-mas" data-testid="btn-ver-mas-reportes" [attr.aria-busy]="cargandoMas()" [disabled]="cargandoMas()" (click)="verMas()">
                    Ver más reportes
                  </button>
                }
              }
            }
          }
        }
      }

      @if (sesion.esAnonimo() && sesion.tieneSesion()) {
        <qx-invitacion-cuenta class="invitacion" [reportes]="reportesInvitacion()" [volver]="'/mis-reportes'" />
      } @else if (correoConfirmado()) {
        <qx-aviso class="aviso-confirmado" tono="success" testid="aviso-correo-confirmado">{{ mensajeConfirmado }}</qx-aviso>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .cabeza { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--qx-space-2); margin-bottom: var(--qx-space-4); }
    h1 { margin: 0; }
    .modo { display: inline-flex; align-items: center; gap: 6px; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .punto { width: 8px; height: 8px; border-radius: 50%; background: var(--qx-neutral-fill); }
    .cuenta { display: inline-flex; align-items: center; gap: var(--qx-space-1); min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); text-decoration: none; }
    [data-modo='realtime'] .punto { background: var(--qx-success-fill); box-shadow: 0 0 0 3px var(--qx-success-bg); }
    .resumen { margin-bottom: var(--qx-space-4); }
    .buscar { display: flex; flex-direction: column; gap: var(--qx-space-1); margin-bottom: var(--qx-space-4); }
    .buscar label { font-weight: var(--qx-weight-bold); }
    .buscar input { min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); font-family: var(--qx-font-mono); font-size: var(--qx-size-body); }
    .ayuda-buscar { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .filtros { margin-bottom: var(--qx-space-3); }
    .conteo-filtrado { margin: 0 0 var(--qx-space-3); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .lista { display: flex; flex-direction: column; gap: var(--qx-space-2); margin: 0; padding: 0; list-style: none; }
    .fila-reporte { display: flex; gap: var(--qx-space-2); align-items: stretch; }
    .fila-reporte .item { flex: 1; min-width: 0; }
    .comprobante {
      flex: none; display: inline-flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
      min-width: 72px; min-height: var(--qx-tap-min); padding: var(--qx-space-2); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius);
      color: var(--qx-text-link); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); text-decoration: none; background: var(--qx-bg);
    }
    .comprobante:hover { border-color: var(--qx-text-link); }
    .item { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: var(--qx-space-1) var(--qx-space-3); min-height: 64px; padding: var(--qx-space-3) var(--qx-space-4); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text-body); text-decoration: none; transition: border-color 150ms, box-shadow 150ms; }
    .item:hover { border-color: var(--qx-border); box-shadow: var(--qx-shadow-1); }
    .linea { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-2); }
    .expediente { font-family: var(--qx-font-mono); font-size: var(--qx-size-sm); color: var(--qx-text); }
    .fecha { grid-column: 1; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .flecha { grid-column: 2; grid-row: 1 / span 2; color: var(--qx-text-muted); }
    .cta { display: inline-flex; align-items: center; gap: var(--qx-space-2); border: 0; cursor: pointer; font-size: var(--qx-size-body); min-height: var(--qx-tap-min); padding: 0 var(--qx-space-5); border-radius: var(--qx-radius); background: var(--qx-btn-bg); color: var(--qx-btn-fg); font-weight: var(--qx-weight-bold); text-decoration: none; }
    .error-accion { display: flex; flex-direction: column; align-items: center; gap: var(--qx-space-2); }
    .codigo { font-family: var(--qx-font-mono); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .ver-mas { display: block; margin: var(--qx-space-4) auto 0; min-height: var(--qx-tap-min); padding: 0 var(--qx-space-5); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text-link); font-size: var(--qx-size-body); font-weight: var(--qx-weight-bold); cursor: pointer; }
    .ver-mas:disabled { cursor: progress; }
    .aviso-confirmado, .invitacion { margin-top: var(--qx-space-6); }
    .invitacion:empty { display: none; }
  `,
})
export class MisReportesComponent {
  protected readonly sesion = inject(SesionService);
  private readonly reportes = inject(ReportesService);
  private readonly realtime = inject(RealtimeService);
  private readonly cola = inject(ColaOfflineService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);
  private readonly ruta = inject(ActivatedRoute);

  protected readonly estado = signal<'cargando' | 'listo' | 'error'>('cargando');
  protected readonly filas = signal<readonly FilaMisReportes[]>([]);
  protected readonly codigo = signal('');
  protected readonly correoConfirmado = signal(false);
  protected readonly mensajeConfirmado = MENSAJE_CORREO_CONFIRMADO;
  private readonly suscripcion = signal<Suscripcion | null>(null);
  /** Lote pedido (crece con «Ver más reportes») y si quedan reportes después de él. */
  private readonly limite = signal(TAMANO_LOTE_MIS_REPORTES);
  protected readonly hayMas = signal(false);
  protected readonly cargandoMas = signal(false);
  /** true cuando la sesión persistida (si la hay) ya se leyó: antes, «sin sesión» todavía no es un hecho. */
  private readonly sesionLeida = signal(false);
  /** uid cuya lista se muestra (o `null` sin sesión); `undefined` antes de la primera lectura. */
  private uidMostrado: string | null | undefined = undefined;
  private ultimoRefresco = 0;
  /** Búsqueda por número vigente (ya saneada) y lo que la persona escribe. */
  protected readonly busqueda = signal('');
  protected readonly textoBusqueda = signal('');
  private temporizadorBusqueda: ReturnType<typeof setTimeout> | null = null;

  /** Hoy en Bogotá: base de los presets de fecha. */
  protected readonly hoy = hoyEnBogota();
  /** Filtros vigentes, leídos de la URL (params inválidos → sin ese filtro). */
  protected readonly filtros = toSignal(
    this.ruta.queryParamMap.pipe(map((p) => leerFiltrosDeParams((clave) => p.get(clave)))),
    { initialValue: leerFiltrosDeParams((clave) => this.ruta.snapshot.queryParamMap.get(clave)) },
  );
  protected readonly resumen = computed(() => resumirHistorial(this.filas()));
  /** Reportes de la sesión anónima para la invitación: la lista completa (sin búsqueda) ya los cuenta. */
  protected readonly reportesInvitacion = computed(() => (this.estado() === 'listo' && !this.busqueda() ? this.filas().length : null));
  protected readonly visibles = computed(() => filtrarHistorial(this.filas(), this.filtros()));
  protected readonly fraseSinReportes = computed(() =>
    this.sesion.tieneSesion()
      ? 'Cuando envíes uno, aquí verás en qué va.'
      : 'Cuando envíes uno desde este dispositivo, aquí verás en qué va. Si tienes cuenta, ingresa para ver los tuyos.',
  );
  protected readonly textoConteo = computed(() => {
    const total = this.filas().length;
    if (!hayFiltros(this.filtros())) {
      if (this.hayMas()) return `Mostrando tus ${total} reportes más recientes`;
      return total === 1 ? 'Mostrando tu único reporte' : `Mostrando tus ${total} reportes`;
    }
    return `Mostrando ${this.visibles().length} de ${total} ${total === 1 ? 'reporte' : 'reportes'}`;
  });
  protected readonly fraseVacia = computed(() => {
    const { grupo, desde, hasta } = this.filtros();
    const conRango = desde !== null || hasta !== null;
    if (grupo) return `No tienes reportes «${ETIQUETA_GRUPO[grupo]}»${conRango ? ' en esas fechas' : ''}. ${DESCRIPCION_GRUPO[grupo]}`;
    return 'No enviaste reportes en esas fechas. Prueba con un rango más amplio.';
  });

  protected readonly modo = computed(() => this.suscripcion()?.modo() ?? 'conectando');
  protected readonly textoModo = computed(() => {
    switch (this.modo()) {
      case 'realtime':
        return 'En vivo';
      case 'polling':
        return 'Actualización periódica';
      case 'detenido':
        return 'Sin actualizar';
      default:
        return 'Conectando';
    }
  });

  constructor() {
    this.cola.iniciar();
    void this.cargar();
    // Otra pestaña, el ingreso o la salida cambian la sesión: la lista y la suscripción siguen al uid vigente.
    effect(() => {
      const uid = this.sesion.uid();
      if (this.sesionLeida()) untracked(() => void this.seguirSesion(uid));
    });
    alTransitarCuenta(this.sesion, (transicion) => {
      if (transicion === 'correo_confirmado') this.correoConfirmado.set(true);
    });

    // Un envío confirmado por la cola aparece sin esperar a Realtime ni al sondeo.
    effect(() => {
      if (this.cola.ultimoEnvio().length) untracked(() => void this.recargar());
    });

    const alVolver = () => {
      if (document.visibilityState === 'visible' && Date.now() - this.ultimoRefresco > REFRESCO_MIN_MS) void this.recargar();
    };
    window.addEventListener('focus', alVolver);
    document.addEventListener('visibilitychange', alVolver);
    this.destroyRef.onDestroy(() => {
      window.removeEventListener('focus', alVolver);
      document.removeEventListener('visibilitychange', alVolver);
      if (this.temporizadorBusqueda) clearTimeout(this.temporizadorBusqueda);
      this.suscripcion()?.detener();
    });
  }

  /** Primera carga y «Intentar de nuevo»: espera la sesión persistida y muestra la lista del uid vigente. */
  protected async cargar(): Promise<void> {
    this.estado.set('cargando');
    await this.sesion.listo();
    this.sesionLeida.set(true);
    await this.seguirSesion(this.sesion.uid(), true);
  }

  /**
   * Muestra la lista de `uid` (o el estado vacío sin sesión) y se suscribe a sus cambios; no hace nada si ya muestra ese
   * uid, salvo con `forzar`. Nunca crea una sesión.
   */
  private async seguirSesion(uid: string | null, forzar = false): Promise<void> {
    if (!forzar && uid === this.uidMostrado) return;
    this.uidMostrado = uid;
    this.suscripcion()?.detener();
    this.suscripcion.set(null);
    this.limite.set(TAMANO_LOTE_MIS_REPORTES);
    this.hayMas.set(false);
    this.filas.set([]);
    if (!uid) {
      this.estado.set('listo');
      return;
    }
    this.estado.set('cargando');
    await this.recargar();
    if (uid === this.uidMostrado && !this.suscripcion()) {
      this.suscripcion.set(this.realtime.observarMisReportes(uid, () => this.recargar()));
    }
  }

  private async recargar(): Promise<void> {
    const uid = this.uidMostrado;
    if (!uid) return;
    this.ultimoRefresco = Date.now();
    try {
      const lote = await this.reportes.listar(this.busqueda(), this.limite());
      if (uid !== this.uidMostrado) return;
      this.filas.set(lote.filas);
      this.hayMas.set(lote.hayMas);
      this.estado.set('listo');
    } catch (e) {
      if (uid === this.uidMostrado && this.estado() !== 'listo') {
        this.codigo.set(e instanceof ErrorLectura ? e.codigo : 'LEC-RED');
        this.estado.set('error');
      }
    }
  }

  /** «Ver más reportes»: amplía el lote y relee (la lista conserva el orden del más reciente al más antiguo). */
  protected async verMas(): Promise<void> {
    if (this.cargandoMas()) return;
    this.cargandoMas.set(true);
    this.limite.update((n) => n + TAMANO_LOTE_MIS_REPORTES);
    try {
      await this.recargar();
    } finally {
      this.cargandoMas.set(false);
    }
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  /** Búsqueda por número con espera de 350 ms (inmediata al limpiar); el filtro se aplica en el servidor. */
  protected buscar(texto: string, inmediata = false): void {
    this.textoBusqueda.set(texto);
    if (this.temporizadorBusqueda) clearTimeout(this.temporizadorBusqueda);
    const aplicar = () => {
      const normalizada = normalizarBusqueda(texto);
      if (normalizada === this.busqueda()) return;
      this.busqueda.set(normalizada);
      this.limite.set(TAMANO_LOTE_MIS_REPORTES);
      void this.recargar();
    };
    if (inmediata) aplicar();
    else this.temporizadorBusqueda = setTimeout(aplicar, 350);
  }

  /** Los filtros viven en la URL: se reemplaza la entrada del historial para que «atrás» no recorra cada chip. */
  protected cambiarFiltros(filtros: FiltrosHistorial): void {
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: aParams(filtros), queryParamsHandling: 'merge', replaceUrl: true });
  }

  protected fecha(fila: FilaMisReportes): string {
    const f = formatearFechaHora(fila.analisis_creado_en);
    return f ? `Enviado el ${f}` : 'Enviado';
  }
}
