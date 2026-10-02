import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { SesionService } from '../../../compartido/clientes/sesion.service';
import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { BotonComponent } from '../../../compartido/ui/boton.component';
import { formatearFechaHora } from '../../../compartido/ui/formato-es-co';
import { ErrorAdmin } from '../admin.logica';
import { RESULTADOS_AUDITORIA, TAMANO_PAGINA_AUDITORIA_INTEGRACION, etiquetaAccion, filtroInicial, validarRangoAuditoria } from '../admin/auditoria.logica';
import { SeccionAdminComponent } from '../admin/seccion-admin.component';
import { AdminIntegracionService, type ClienteIntegracion } from '../servicios/admin-integracion.service';
import { IntegracionService, type FilaAuditoriaIntegracion, type FiltroAuditoriaIntegracion } from './integracion.service';

/**
 * Auditoría de integración: solo las acciones `integracion.*` y `mcp.*`, filtrables por cliente, resultado y
 * rango de fechas (hasta 31 días).
 *
 * Privacidad (E6): ni el SELECT ni los filtros usan `ip`, `user_agent`, `actor_id` ni `detalle` (la base solo deja
 * leer las demás columnas). Qué filas ve cada rol lo decide la RLS: el validador, las llamadas ligadas a un expediente
 * (las mismas que ve en la actividad del expediente); la administración, todas las llamadas de integración.
 */
@Component({
  selector: 'qx-auditoria-integracion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeccionAdminComponent, AvisoComponent, BotonComponent],
  template: `
    <qx-seccion-admin
      ruta="integracion-auditoria"
      titulo="Auditoría de integración"
      [descripcion]="descripcion()"
      frase="Muestra las llamadas de integración con su acción, resultado y duración."
      [cargando]="cargando()"
      [vacio]="!cargando() && filas().length === 0"
    >
      <div cabecera class="cabecera">
        @if (error(); as e) {
          <qx-aviso tono="danger" titulo="No pudimos leer la auditoría" testid="aviso-auditoria-integracion">{{ e }}</qx-aviso>
        }
        <form class="filtros" data-testid="filtros-auditoria-integracion" (submit)="aplicar($event)">
          <div class="campo">
            <label for="auditoria-desde">Desde</label>
            <input id="auditoria-desde" type="date" data-testid="input-auditoria-desde" [value]="filtro().desde" (change)="cambiar('desde', valor($event))" />
          </div>
          <div class="campo">
            <label for="auditoria-hasta">Hasta</label>
            <input id="auditoria-hasta" type="date" data-testid="input-auditoria-hasta" [value]="filtro().hasta" (change)="cambiar('hasta', valor($event))" />
          </div>
          <div class="campo">
            <label for="auditoria-cliente">Cliente de integración</label>
            <select id="auditoria-cliente" data-testid="select-auditoria-cliente" (change)="cambiar('clienteId', valor($event))">
              <option value="" [selected]="filtro().clienteId === ''">Todos</option>
              @for (c of clientes(); track c.id) {
                <option [value]="c.id" [selected]="filtro().clienteId === c.id">{{ c.nombre }}</option>
              }
            </select>
          </div>
          <div class="campo">
            <label for="auditoria-resultado">Resultado</label>
            <select id="auditoria-resultado" data-testid="select-auditoria-resultado" (change)="cambiar('resultado', valor($event))">
              <option value="" [selected]="filtro().resultado === ''">Todos</option>
              @for (r of resultados; track r) {
                <option [value]="r" [selected]="filtro().resultado === r">{{ r }}</option>
              }
            </select>
          </div>
          <div class="campo boton">
            <qx-boton tipo="submit" variante="secundaria" testid="btn-filtrar-auditoria-integracion" [ocupado]="cargando()">Filtrar</qx-boton>
          </div>
        </form>
        @if (errorRango(); as r) {
          <p class="errores" data-testid="error-rango-auditoria">{{ r }}</p>
        }
      </div>

      <div class="envoltura">
        <table class="tabla" data-testid="tabla-auditoria-integracion">
          <thead>
            <tr>
              <th scope="col">Cuándo</th>
              <th scope="col">Acción</th>
              <th scope="col">Cliente</th>
              <th scope="col">Objeto</th>
              <th scope="col">Resultado</th>
              <th scope="col">Duración</th>
            </tr>
          </thead>
          <tbody>
            @for (f of filas(); track f.id) {
              <tr [attr.data-testid]="'fila-auditoria-' + f.id" [attr.data-resultado]="f.resultado">
                <td class="mono">{{ fecha(f.ocurridoEn) }}</td>
                <td><span class="mono">{{ f.accion }}</span><br /><span class="nota">{{ etiqueta(f.accion) }}</span></td>
                <td>{{ nombreCliente(f.clienteIntegracionId) }}</td>
                <td class="mono">{{ f.objetoTipo ?? '—' }}</td>
                <td>{{ f.resultado }}</td>
                <td class="mono">{{ f.duracionMs === null ? '—' : f.duracionMs + ' ms' }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      <div class="paginacion">
        <qx-boton variante="secundaria" testid="btn-auditoria-anterior" [deshabilitado]="pagina() === 0 || cargando()" (pulsado)="mover(-1)">Anterior</qx-boton>
        <span class="nota">Página {{ pagina() + 1 }} · {{ tamano }} por página</span>
        <qx-boton variante="secundaria" testid="btn-auditoria-siguiente" [deshabilitado]="!hayMas() || cargando()" (pulsado)="mover(1)">Siguiente</qx-boton>
      </div>
    </qx-seccion-admin>
  `,
  styles: `
    .cabecera { display: grid; gap: var(--qx-space-3); }
    .filtros { display: grid; gap: var(--qx-space-3); grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); align-items: end; }
    .campo { min-width: 0; }
    .campo.boton { align-self: end; }
    input, select {
      box-sizing: border-box; width: 100%; min-width: 0; min-height: var(--qx-tap-min); padding: var(--qx-space-2); border: 1px solid var(--qx-border);
      border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text-body); font: inherit;
    }
  `,
})
export class AuditoriaIntegracionComponent {
  private readonly integracion = inject(IntegracionService);
  private readonly adminIntegracion = inject(AdminIntegracionService);
  private readonly sesion = inject(SesionService);

  protected readonly resultados = RESULTADOS_AUDITORIA;
  protected readonly tamano = TAMANO_PAGINA_AUDITORIA_INTEGRACION;
  protected readonly filtro = signal<FiltroAuditoriaIntegracion>(filtroInicialIntegracion());
  protected readonly filas = signal<FilaAuditoriaIntegracion[]>([]);
  protected readonly clientes = signal<ClienteIntegracion[]>([]);
  protected readonly cargando = signal(true);
  protected readonly hayMas = signal(false);
  protected readonly pagina = signal(0);
  protected readonly error = signal('');
  protected readonly errorRango = signal<string | null>(null);

  private readonly esAdmin = computed(() => this.sesion.rol() === 'administrador');

  protected readonly descripcion = computed(() =>
    this.esAdmin()
      ? 'Todas las llamadas de los sistemas externos, por MCP y por el espejo REST. Sin IP, sin agente y sin el detalle de la llamada.'
      : 'Las llamadas de integración ligadas a expedientes, las mismas que ves en la actividad de cada expediente. Sin IP, sin agente y sin el detalle de la llamada.',
  );

  constructor() {
    void this.cargar();
    if (this.esAdmin()) void this.cargarClientes();
  }

  private async cargarClientes(): Promise<void> {
    try {
      this.clientes.set(await this.adminIntegracion.clientes());
    } catch {
      this.clientes.set([]);
    }
  }

  private async cargar(): Promise<void> {
    const rango = validarRangoAuditoria(this.filtro().desde, this.filtro().hasta);
    this.errorRango.set(rango);
    if (rango) return;
    this.cargando.set(true);
    try {
      const { filas, hayMas } = await this.integracion.auditoriaIntegracion(this.filtro(), this.pagina());
      this.filas.set(filas);
      this.hayMas.set(hayMas);
      this.error.set('');
    } catch (e) {
      this.filas.set([]);
      const admin = ErrorAdmin.desde(e);
      this.error.set(`${admin.message} (${admin.codigo})`);
    } finally {
      this.cargando.set(false);
    }
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement | HTMLSelectElement).value;
  }

  protected cambiar<K extends keyof FiltroAuditoriaIntegracion>(clave: K, valor: string): void {
    this.filtro.update((f) => ({ ...f, [clave]: valor }) as FiltroAuditoriaIntegracion);
  }

  protected aplicar(evento: Event): void {
    evento.preventDefault();
    this.pagina.set(0);
    void this.cargar();
  }

  protected mover(delta: number): void {
    this.pagina.update((p) => Math.max(0, p + delta));
    void this.cargar();
  }

  protected fecha(iso: string): string {
    return formatearFechaHora(iso);
  }

  protected etiqueta(accion: string): string {
    return etiquetaAccion(accion);
  }

  protected nombreCliente(id: string | null): string {
    if (!id) return '—';
    return this.clientes().find((c) => c.id === id)?.nombre ?? id.slice(0, 8);
  }
}

/** Filtro inicial de la consola: el mismo rango de siete días de la auditoría general, sin cliente ni resultado. */
export function filtroInicialIntegracion(hoy: Date = new Date()): FiltroAuditoriaIntegracion {
  const base = filtroInicial(hoy);
  return { desde: base.desde, hasta: base.hasta, clienteId: '', resultado: '' };
}
