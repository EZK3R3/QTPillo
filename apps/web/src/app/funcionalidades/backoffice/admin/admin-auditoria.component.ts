import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { formatearFechaHora } from '../../../compartido/ui/formato-es-co';
import { AuditoriaService, type FilaAuditoria } from '../servicios/auditoria.service';
import {
  ACTOR_TIPOS,
  MAX_DIAS_AUDITORIA,
  RESULTADOS_AUDITORIA,
  TAMANO_PAGINA_AUDITORIA,
  etiquetaAccion,
  filtroInicial,
  validarRangoAuditoria,
  type ActorTipo,
  type FiltroAuditoria,
  type ResultadoAuditoria,
} from './auditoria.logica';
import { EscrituraAdminService, type AvisoAdmin } from './escritura-admin.service';
import { SeccionAdminComponent } from './seccion-admin.component';

/**
 * Auditoría (E6.3): `auditoria_log` sin `ip`, `user_agent`, `actor_id` ni `detalle`. Filtros por
 * prefijo de acción, tipo de actor, resultado y rango de fechas de Bogotá (hasta 31 días); páginas de 25.
 */
@Component({
  selector: 'qx-admin-auditoria',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeccionAdminComponent, AvisoComponent, RouterLink],
  template: `
    <qx-seccion-admin
      ruta="auditoria"
      titulo="Auditoría"
      descripcion="Qué pasó y cuándo: acciones administrativas, accesos y decisiones. Sin direcciones IP, navegadores, identidad del actor ni detalle."
      frase="Muestra las acciones registradas en la auditoría con su fecha, actor, objeto y resultado; nunca la IP, el navegador, la identidad del actor ni el detalle."
      [cargando]="cargando()"
      [vacio]="!cargando() && filas().length === 0 && pagina() === 0"
    >
      <div cabecera class="cabecera">
        @if (aviso(); as a) {
          <qx-aviso [tono]="a.tono" [titulo]="a.titulo" [descartable]="true" (descartado)="aviso.set(null)" testid="admin-aviso">{{ a.texto }}</qx-aviso>
        }
        <form class="formulario" data-testid="form-filtros-auditoria" (submit)="filtrar($event)">
          <h3>Filtros</h3>
          <div class="campos">
            <div class="campo">
              <label for="aud-accion">Acción (prefijo)</label>
              <input id="aud-accion" type="text" autocomplete="off" placeholder="perfil." data-testid="input-accion" [value]="filtro().accion" (input)="editar({ accion: valor($event) })" />
            </div>
            <div class="campo">
              <label for="aud-actor">Tipo de actor</label>
              <select id="aud-actor" data-testid="select-actor-tipo" (change)="editar({ actorTipo: valor($event) })">
                <option value="" [selected]="filtro().actorTipo === ''">Todos</option>
                @for (t of actores; track t) {
                  <option [value]="t" [selected]="filtro().actorTipo === t">{{ t }}</option>
                }
              </select>
            </div>
            <div class="campo">
              <label for="aud-resultado">Resultado</label>
              <select id="aud-resultado" data-testid="select-resultado" (change)="editar({ resultado: valor($event) })">
                <option value="" [selected]="filtro().resultado === ''">Todos</option>
                @for (r of resultados; track r) {
                  <option [value]="r" [selected]="filtro().resultado === r">{{ r }}</option>
                }
              </select>
            </div>
            <div class="campo">
              <label for="aud-desde">Desde</label>
              <input id="aud-desde" type="date" data-testid="input-desde" [value]="filtro().desde" (input)="editar({ desde: valor($event) })" />
            </div>
            <div class="campo">
              <label for="aud-hasta">Hasta</label>
              <input id="aud-hasta" type="date" data-testid="input-hasta" [value]="filtro().hasta" (input)="editar({ hasta: valor($event) })" />
              <p class="ayuda">Fechas de Bogotá, ambas inclusive; hasta {{ maxDias }} días.</p>
            </div>
          </div>
          @if (errorRango(); as e) {
            <p class="errores" role="alert" data-testid="error-rango-auditoria">{{ e }}</p>
          }
          <div class="botones">
            <button type="submit" class="filtrar" [disabled]="cargando() || errorRango() !== null" data-testid="btn-filtrar-auditoria">Aplicar filtros</button>
          </div>
        </form>
      </div>

      <div class="envoltura">
        <table class="tabla" data-testid="tabla-auditoria">
          <thead>
            <tr>
              <th scope="col">Cuándo</th><th scope="col">Actor</th><th scope="col">Rol</th><th scope="col">Acción</th><th scope="col">Objeto</th><th scope="col">Expediente</th><th scope="col">Resultado</th><th scope="col">Duración</th>
            </tr>
          </thead>
          <tbody>
            @for (f of filas(); track f.id) {
              <tr>
                <td class="mono">{{ fecha(f.ocurridoEn) }}</td>
                <td>{{ f.actorTipo }}</td>
                <td>{{ f.rol ?? '—' }}</td>
                <td>{{ etiqueta(f.accion) }} <span class="mono">{{ f.accion }}</span></td>
                <td class="mono">{{ f.objetoTipo ?? '—' }}{{ f.objetoId ? ' · ' + f.objetoId.slice(0, 8) + '…' : '' }}</td>
                <td>
                  @if (f.reporteId) {
                    <a class="mono" [routerLink]="['/backoffice', f.reporteId]">{{ f.reporteId.slice(0, 8) }}…</a>
                  } @else {
                    —
                  }
                </td>
                <td [class.denegado]="f.resultado !== 'ok'">{{ f.resultado }}</td>
                <td class="mono">{{ f.duracionMs !== null ? f.duracionMs + ' ms' : '—' }}</td>
              </tr>
            } @empty {
              <tr><td colspan="8" class="nota">No hay más filas en esta página.</td></tr>
            }
          </tbody>
        </table>
      </div>
      <div class="paginacion">
        <span class="nota">Página {{ pagina() + 1 }} · {{ tamano }} por página</span>
        <button type="button" [disabled]="pagina() === 0 || cargando()" (click)="irA(pagina() - 1)" data-testid="btn-pagina-anterior">Anterior</button>
        <button type="button" [disabled]="!hayMas() || cargando()" (click)="irA(pagina() + 1)" data-testid="btn-pagina-siguiente">Siguiente</button>
      </div>
    </qx-seccion-admin>
  `,
  styles: `
    .cabecera { display: grid; gap: var(--qx-space-3); }
    .filtrar, .paginacion button {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm);
      background: var(--qx-bg); color: var(--qx-text-body); cursor: pointer; font-weight: var(--qx-weight-bold);
    }
    .filtrar { border-color: var(--qx-text-link); color: var(--qx-text-link); }
    .filtrar:disabled, .paginacion button:disabled { opacity: 0.55; cursor: not-allowed; }
    .denegado { color: var(--qx-danger); font-weight: var(--qx-weight-bold); }
    a { color: var(--qx-text-link); }
    p.errores { padding: 0; list-style: none; }
  `,
})
export class AdminAuditoriaComponent {
  private readonly servicio = inject(AuditoriaService);
  private readonly escritura = inject(EscrituraAdminService);

  protected readonly actores = ACTOR_TIPOS;
  protected readonly resultados = RESULTADOS_AUDITORIA;
  protected readonly tamano = TAMANO_PAGINA_AUDITORIA;
  protected readonly maxDias = MAX_DIAS_AUDITORIA;
  protected readonly fecha = formatearFechaHora;
  protected readonly etiqueta = etiquetaAccion;

  protected readonly cargando = signal(true);
  protected readonly aviso = signal<AvisoAdmin | null>(null);
  protected readonly filtro = signal<FiltroAuditoria>(filtroInicial());
  /** El filtro con el que se cargó la página actual; la paginación lo reutiliza aunque el formulario cambie. */
  private filtroAplicado: FiltroAuditoria = this.filtro();
  protected readonly pagina = signal(0);
  protected readonly filas = signal<FilaAuditoria[]>([]);
  protected readonly hayMas = signal(false);
  protected readonly errorRango = computed(() => validarRangoAuditoria(this.filtro().desde, this.filtro().hasta));

  constructor() {
    void this.cargar();
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement | HTMLSelectElement).value;
  }

  protected editar(cambio: Partial<Record<keyof FiltroAuditoria, string>>): void {
    this.filtro.update((f) => ({
      ...f,
      ...cambio,
      actorTipo: (cambio.actorTipo ?? f.actorTipo) as ActorTipo | '',
      resultado: (cambio.resultado ?? f.resultado) as ResultadoAuditoria | '',
    }));
  }

  protected filtrar(evento: Event): void {
    evento.preventDefault();
    if (this.errorRango()) return;
    this.filtroAplicado = this.filtro();
    this.pagina.set(0);
    void this.cargar();
  }

  protected irA(pagina: number): void {
    if (pagina < 0) return;
    this.pagina.set(pagina);
    void this.cargar();
  }

  private async cargar(): Promise<void> {
    this.cargando.set(true);
    try {
      const { filas, hayMas } = await this.servicio.pagina(this.filtroAplicado, this.pagina());
      this.filas.set(filas);
      this.hayMas.set(hayMas);
    } catch (e) {
      this.aviso.set(this.escritura.fallo(e, 'No pudimos cargar la auditoría'));
    } finally {
      this.cargando.set(false);
    }
  }
}
