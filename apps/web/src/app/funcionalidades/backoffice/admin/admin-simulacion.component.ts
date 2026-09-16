import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { formatearFechaHora } from '../../../compartido/ui/formato-es-co';
import { HashComponent } from '../../../compartido/ui/hash.component';
import { AdminSimulacionService, TAMANO_PAGINA_SIMULACION, type AnalisisPendiente } from '../servicios/admin-simulacion.service';
import { EscrituraAdminService, type AvisoAdmin } from './escritura-admin.service';
import { SeccionAdminComponent } from './seccion-admin.component';

/**
 * Simulación (E6.2): corridas pendientes del worker que la administración puede reservar para el
 * simulador con `reservar_analisis_simulacion`. Una corrida reservada queda como simulada para
 * siempre y el worker deja de verla; por eso se confirma con ese aviso antes de cada reserva.
 */
@Component({
  selector: 'qx-admin-simulacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeccionAdminComponent, AvisoComponent, HashComponent, RouterLink],
  template: `
    <qx-seccion-admin
      ruta="simulacion"
      titulo="Simulación"
      descripcion="Corridas de análisis pendientes que el worker todavía no tomó. Reservar una la entrega al simulador."
      frase="Muestra las corridas de análisis pendientes que pueden reservarse para el simulador; una corrida reservada queda marcada como simulada."
      [cargando]="cargando()"
      [vacio]="!cargando() && filas().length === 0 && pagina() === 0"
    >
      <div cabecera class="cabecera">
        <qx-aviso tono="warning" titulo="Las corridas reservadas son simuladas" testid="aviso-simulacion">
          Una corrida reservada la procesa el simulador y todos sus resultados quedan como simulados; nunca cuentan como reales y el worker deja de verla. Si otro equipo está procesando corridas, avísale antes de reservar.
        </qx-aviso>
        @if (aviso(); as a) {
          <qx-aviso [tono]="a.tono" [titulo]="a.titulo" [descartable]="true" (descartado)="aviso.set(null)" testid="admin-aviso">{{ a.texto }}</qx-aviso>
        }
      </div>

      <div class="envoltura">
        <table class="tabla" data-testid="tabla-analisis-pendientes">
          <thead>
            <tr>
              <th scope="col">Corrida</th><th scope="col">Expediente</th><th scope="col">Versión</th><th scope="col">Creada</th>
              <th scope="col"><span class="qx-visually-hidden">Acción</span></th>
            </tr>
          </thead>
          <tbody>
            @for (a of filas(); track a.id) {
              <tr>
                <td><qx-hash [valor]="a.id" etiqueta="id de la corrida" [copiable]="false" /></td>
                <td><a class="mono" [routerLink]="['/backoffice', a.reporteId]">{{ a.reporteId.slice(0, 8) }}…</a></td>
                <td class="mono">v{{ a.version }}</td>
                <td>{{ fecha(a.creadoEn) }}</td>
                <td class="acciones">
                  <button type="button" class="aplicar" [disabled]="ocupado()" (click)="reservar(a)" data-testid="btn-reservar-simulacion">Reservar para simulación</button>
                </td>
              </tr>
            } @empty {
              <tr><td colspan="5" class="nota">No hay más corridas pendientes en esta página.</td></tr>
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
    .paginacion button {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm);
      background: var(--qx-bg); color: var(--qx-text-body); cursor: pointer;
    }
    .paginacion button:disabled { opacity: 0.55; cursor: not-allowed; }
    a { color: var(--qx-text-link); }
  `,
})
export class AdminSimulacionComponent {
  private readonly servicio = inject(AdminSimulacionService);
  private readonly escritura = inject(EscrituraAdminService);

  protected readonly tamano = TAMANO_PAGINA_SIMULACION;
  protected readonly fecha = formatearFechaHora;

  protected readonly cargando = signal(true);
  protected readonly ocupado = signal(false);
  protected readonly aviso = signal<AvisoAdmin | null>(null);
  protected readonly pagina = signal(0);
  protected readonly filas = signal<AnalisisPendiente[]>([]);
  protected readonly hayMas = signal(false);

  constructor() {
    void this.cargar();
  }

  protected irA(pagina: number): void {
    if (pagina < 0) return;
    this.pagina.set(pagina);
    void this.cargar();
  }

  protected async reservar(a: AnalisisPendiente): Promise<void> {
    const resultado = await this.escritura.ejecutar(
      {
        titulo: 'Reservar la corrida para simulación',
        filas: [
          { etiqueta: 'Corrida', valor: a.id },
          { etiqueta: 'Expediente', valor: a.reporteId },
        ],
        aviso: 'La corrida se procesará como simulada y el worker dejará de verla. Sus resultados nunca contarán como reales y la reserva no se deshace.',
        textoConfirmar: 'Reservar',
        peligro: true,
      },
      () => this.servicio.reservar(a.id),
      `Corrida ${a.id.slice(0, 8)}… reservada para el simulador.`,
      this.aviso,
      this.ocupado,
      'No se reservó la corrida',
    );
    if (resultado.hecho) await this.cargar();
  }

  private async cargar(): Promise<void> {
    this.cargando.set(true);
    try {
      const { filas, hayMas } = await this.servicio.pendientes(this.pagina());
      this.filas.set(filas);
      this.hayMas.set(hayMas);
    } catch (e) {
      this.aviso.set(this.escritura.fallo(e, 'No pudimos cargar las corridas pendientes'));
    } finally {
      this.cargando.set(false);
    }
  }
}
