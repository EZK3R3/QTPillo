import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight } from '@ng-icons/lucide';

import { RealtimeService, type Suscripcion } from '../../compartido/clientes/realtime.service';
import { SesionService } from '../../compartido/clientes/sesion.service';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../compartido/ui/estado-vacio.component';
import { StateBadgeComponent } from '../../compartido/ui/state-badge.component';
import { ColaPendientesComponent } from '../captura/cola-pendientes.component';
import { formatearFechaHora } from '../captura/formato';
import { ColaOfflineService } from '../captura/servicios/cola-offline.service';
import { ErrorLectura, ReportesService, type FilaMisReportes } from './reportes.service';
import { VincularCorreoComponent } from './vincular-correo.component';

const REFRESCO_MIN_MS = 5_000;

/** `/mis-reportes`: lista propia desde `v_mis_reportes` (solo el estado ciudadano), en vivo o por sondeo. */
@Component({
  selector: 'qx-mis-reportes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    NgIcon,
    BotonComponent,
    EsqueletoComponent,
    EstadoVacioComponent,
    StateBadgeComponent,
    ColaPendientesComponent,
    VincularCorreoComponent,
  ],
  viewProviders: [provideIcons({ lucideChevronRight })],
  template: `
    <section class="qx-container-narrow" data-testid="pantalla-mis-reportes">
      <header class="cabeza">
        <h1>Mis reportes</h1>
        <span class="modo" data-testid="modo-actualizacion" [attr.data-modo]="modo()">
          <span class="punto" aria-hidden="true"></span>{{ textoModo() }}
        </span>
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
          @if (filas().length === 0) {
            <qx-estado-vacio titulo="Aún no tienes reportes" frase="Cuando envíes uno, aquí verás en qué va.">
              <a accion routerLink="/reportar" class="cta" data-testid="btn-reportar-vacio">Reportar</a>
            </qx-estado-vacio>
          } @else {
            <ul class="lista" data-testid="lista-reportes">
              @for (fila of filas(); track fila.reporte_id) {
                <li>
                  <a class="item" [routerLink]="['/mis-reportes', fila.reporte_id]" data-testid="item-reporte" [attr.data-reporte-id]="fila.reporte_id">
                    <span class="linea">
                      <qx-state-badge [estado]="fila.estado" />
                      <span class="expediente">{{ fila.numero_expediente ?? 'Sin expediente todavía' }}</span>
                    </span>
                    <span class="fecha">{{ fecha(fila) }}</span>
                    <ng-icon class="flecha" name="lucideChevronRight" size="20" strokeWidth="1.5" aria-hidden="true" />
                  </a>
                </li>
              }
            </ul>
          }
        }
      }

      @if (sesion.esAnonimo() && sesion.tieneSesion()) {
        <qx-vincular-correo />
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .cabeza { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--qx-space-2); margin-bottom: var(--qx-space-4); }
    h1 { margin: 0; }
    .modo { display: inline-flex; align-items: center; gap: 6px; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .punto { width: 8px; height: 8px; border-radius: 50%; background: var(--qx-neutral-fill); }
    [data-modo='realtime'] .punto { background: var(--qx-success-fill); box-shadow: 0 0 0 3px var(--qx-success-bg); }
    .lista { display: flex; flex-direction: column; gap: var(--qx-space-2); margin: 0; padding: 0; list-style: none; }
    .item { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: var(--qx-space-1) var(--qx-space-3); min-height: 64px; padding: var(--qx-space-3) var(--qx-space-4); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text-body); text-decoration: none; transition: border-color 150ms, box-shadow 150ms; }
    .item:hover { border-color: var(--qx-border); box-shadow: var(--qx-shadow-1); }
    .linea { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-2); }
    .expediente { font-family: var(--qx-font-mono); font-size: var(--qx-size-sm); color: var(--qx-text); }
    .fecha { grid-column: 1; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .flecha { grid-column: 2; grid-row: 1 / span 2; color: var(--qx-text-muted); }
    .cta { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); padding: 0 var(--qx-space-5); border-radius: var(--qx-radius); background: var(--qx-btn-bg); color: var(--qx-btn-fg); font-weight: var(--qx-weight-bold); text-decoration: none; }
    .error-accion { display: flex; flex-direction: column; align-items: center; gap: var(--qx-space-2); }
    .codigo { font-family: var(--qx-font-mono); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
  `,
})
export class MisReportesComponent {
  protected readonly sesion = inject(SesionService);
  private readonly reportes = inject(ReportesService);
  private readonly realtime = inject(RealtimeService);
  private readonly cola = inject(ColaOfflineService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly estado = signal<'cargando' | 'listo' | 'error'>('cargando');
  protected readonly filas = signal<readonly FilaMisReportes[]>([]);
  protected readonly codigo = signal('');
  private readonly suscripcion = signal<Suscripcion | null>(null);
  private ultimoRefresco = 0;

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
      this.suscripcion()?.detener();
    });
  }

  protected async cargar(): Promise<void> {
    this.estado.set('cargando');
    let uid: string;
    try {
      uid = await this.sesion.asegurarSesion();
    } catch {
      this.codigo.set('SES-INI');
      this.estado.set('error');
      return;
    }
    await this.recargar();
    if (!this.suscripcion()) this.suscripcion.set(this.realtime.observarMisReportes(uid, () => this.recargar()));
  }

  private async recargar(): Promise<void> {
    this.ultimoRefresco = Date.now();
    try {
      this.filas.set(await this.reportes.listar());
      this.estado.set('listo');
    } catch (e) {
      if (this.estado() !== 'listo') {
        this.codigo.set(e instanceof ErrorLectura ? e.codigo : 'LEC-RED');
        this.estado.set('error');
      }
    }
  }

  protected fecha(fila: FilaMisReportes): string {
    const f = formatearFechaHora(fila.analisis_creado_en);
    return f ? `Enviado el ${f}` : 'Enviado';
  }
}
