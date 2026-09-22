import { ChangeDetectionStrategy, Component, type OnDestroy, type OnInit, inject, signal } from '@angular/core';

import { environment } from '../../../../environments/environment';
import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { BotonComponent } from '../../../compartido/ui/boton.component';
import { formatearFechaHora } from '../../../compartido/ui/formato-es-co';
import { SeccionAdminComponent } from '../admin/seccion-admin.component';
import { ETIQUETA_SALUD, type EstadoSalud } from './integracion.logica';
import { IntegracionService, type SaludIntegracion } from './integracion.service';

/**
 * Salud de los dos caminos de integración: el espejo REST de la API (`GET /v1/salud`) y el servidor MCP
 * (`GET /salud`, que además declara su versión, su transporte y la de FastMCP), más la última llamada de
 * integración que quedó auditada. Se refresca con `pollingMs` del entorno y con «Actualizar».
 *
 * Sin `PUBLIC_MCP_URL` el transporte MCP no existe en este despliegue: la tarjeta lo dice con el nombre exacto
 * de la variable en lugar de fingir un fallo.
 */
@Component({
  selector: 'qx-integracion-salud',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeccionAdminComponent, AvisoComponent, BotonComponent],
  template: `
    <qx-seccion-admin
      ruta="integracion-salud"
      titulo="Salud de la integración"
      descripcion="Estado de los dos caminos que usa un sistema externo y la última llamada que quedó auditada."
      frase="Muestra el estado y la latencia de la API y del servidor MCP."
      [cargando]="cargando() && salud() === null"
    >
      <div cabecera class="cabecera">
        @if (error(); as e) {
          <qx-aviso tono="danger" titulo="No pudimos leer la auditoría" testid="aviso-salud-error">{{ e }}</qx-aviso>
        }
        @if (!mcpConfigurado) {
          <qx-aviso tono="warning" titulo="Transporte MCP sin configurar" testid="aviso-mcp-sin-configurar">
            Este despliegue no tiene <code>PUBLIC_MCP_URL</code>: la consola solo puede usar el espejo REST. Define la variable con el origen del
            servidor MCP (y añádelo a <code>connect-src</code> de la CSP) para probar el camino de Innti.
          </qx-aviso>
        }
        <div class="acciones">
          <qx-boton variante="secundaria" testid="btn-refrescar-salud" [ocupado]="cargando()" (pulsado)="refrescar()">Actualizar</qx-boton>
          <span class="nota" data-testid="salud-medida-en">{{ salud() ? 'Medido ' + fecha(salud()!.medidaEn) : 'Sin medición todavía' }}</span>
        </div>
      </div>

      @if (salud(); as s) {
        <div class="tarjetas">
          @for (servicio of [s.api, s.mcp]; track servicio.nombre) {
            <article class="tarjeta" [attr.data-testid]="'tarjeta-salud-' + servicio.nombre" [attr.data-estado]="servicio.estado">
              <h3>{{ servicio.nombre === 'api' ? 'Espejo REST (services/api)' : 'Servidor MCP (services/mcp)' }}</h3>
              <p class="estado" [attr.data-testid]="'estado-salud-' + servicio.nombre">{{ etiqueta(servicio.estado) }}</p>
              <dl>
                <div><dt>Latencia</dt><dd>{{ servicio.estado === 'sin_configurar' ? '—' : servicio.latenciaMs + ' ms' }}</dd></div>
                <div><dt>HTTP</dt><dd>{{ servicio.httpEstado ?? '—' }}</dd></div>
                @if (servicio.detalle; as d) {
                  <div><dt>Versión</dt><dd>{{ d.version || '—' }}</dd></div>
                  <div><dt>Transporte</dt><dd>{{ d.transporte || '—' }}</dd></div>
                  <div><dt>FastMCP</dt><dd>{{ d.fastmcp || '—' }}</dd></div>
                }
              </dl>
              <p class="url mono">{{ servicio.url || 'sin URL configurada' }}</p>
            </article>
          }
        </div>

        <h3>Última llamada auditada</h3>
        @if (s.ultimaLlamada; as u) {
          <p data-testid="ultima-llamada">
            <strong>{{ u.accion }}</strong> · {{ u.resultado }} · {{ u.duracionMs === null ? '—' : u.duracionMs + ' ms' }} · {{ fecha(u.ocurridoEn) }}
          </p>
        } @else {
          <p class="nota" data-testid="ultima-llamada-vacia">Todavía no hay llamadas de integración visibles para tu rol.</p>
        }
      }
    </qx-seccion-admin>
  `,
  styles: `
    .cabecera { display: grid; gap: var(--qx-space-3); }
    .acciones { display: flex; align-items: center; gap: var(--qx-space-3); flex-wrap: wrap; }
    .tarjetas { display: grid; gap: var(--qx-space-3); grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); }
    .tarjeta { display: grid; gap: var(--qx-space-2); padding: var(--qx-space-4); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .tarjeta h3 { margin: 0; font-size: var(--qx-size-sm); }
    .estado { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); font-weight: var(--qx-weight-bold); }
    .tarjeta[data-estado='ok'] .estado { color: var(--qx-success); }
    .tarjeta[data-estado='degradado'] .estado { color: var(--qx-warning); }
    .tarjeta[data-estado='caido'] .estado { color: var(--qx-danger); }
    .tarjeta[data-estado='sin_configurar'] .estado { color: var(--qx-text-muted); }
    dl { display: grid; gap: 2px; margin: 0; font-size: var(--qx-size-sm); }
    dl > div { display: flex; gap: var(--qx-space-2); justify-content: space-between; }
    dt { color: var(--qx-text-muted); }
    dd { margin: 0; font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); }
    .url { margin: 0; color: var(--qx-text-muted); overflow-wrap: anywhere; }
    .mono { font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); }
    .nota { margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-sm); }
  `,
})
export class SaludComponent implements OnInit, OnDestroy {
  private readonly integracion = inject(IntegracionService);

  protected readonly salud = signal<SaludIntegracion | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal('');
  protected readonly mcpConfigurado = environment.mcpUrl !== '';

  private temporizador: ReturnType<typeof setInterval> | null = null;

  ngOnInit(): void {
    void this.refrescar();
    // Sondeo suave: el mismo intervalo de respaldo que usa el seguimiento ciudadano.
    this.temporizador = setInterval(() => void this.refrescar(), Math.max(5000, environment.pollingMs));
  }

  ngOnDestroy(): void {
    if (this.temporizador) clearInterval(this.temporizador);
  }

  protected async refrescar(): Promise<void> {
    this.cargando.set(true);
    try {
      this.salud.set(await this.integracion.salud());
      this.error.set('');
    } catch {
      this.error.set('No pudimos consultar la auditoría con tu sesión. El estado de los servicios sigue midiéndose.');
    } finally {
      this.cargando.set(false);
    }
  }

  protected etiqueta(estado: EstadoSalud): string {
    return ETIQUETA_SALUD[estado];
  }

  protected fecha(iso: string): string {
    return formatearFechaHora(iso);
  }
}
