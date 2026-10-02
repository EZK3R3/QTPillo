import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Dialog } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import type { PreferenciaEntrenamientoV1 } from '@contratos/generated/ts/preferencia_entrenamiento.v1';

import { BotonComponent } from '../../compartido/ui/boton.component';
import { abrirConfirmacion } from '../../compartido/ui/dialogo-confirmacion.component';
import { DATOS_EXCLUIR_FOTOS, presentarPreferencia, traducirErrorEntrenamiento, type CodigoEntrenamiento } from './entrenamiento.logica';
import { EntrenamientoService } from './entrenamiento.service';

/**
 * «Uso de tus fotos» en `/mis-reportes/:id` (DA-94, RD-05): el estado (`estado-exclusion-entrenamiento`, data-excluidas)
 * y, mientras no estén excluidas, «Excluir mis fotos del entrenamiento» (`btn-excluir-fotos-entrenamiento`), que pide
 * una confirmación irreversible antes de llamar a `excluir_reporte_entrenamiento`. Sin la función en el entorno, se
 * oculta entera. Errores con su código `ENT-*`.
 */
@Component({
  selector: 'qx-preferencia-entrenamiento',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BotonComponent],
  template: `
    @if (disponible) {
      <section class="uso" aria-labelledby="titulo-uso-fotos" data-testid="preferencia-entrenamiento">
        <h2 id="titulo-uso-fotos">Uso de tus fotos</h2>
        @if (vista(); as v) {
          <p class="estado" data-testid="estado-exclusion-entrenamiento" [attr.data-excluidas]="v.excluidas">
            <strong>{{ v.titulo }}</strong>
            <span>{{ v.detalle }}</span>
          </p>
          @if (!v.excluidas) {
            <qx-boton variante="secundaria" testid="btn-excluir-fotos-entrenamiento" [ocupado]="excluyendo()" (pulsado)="excluir()">Excluir mis fotos del entrenamiento</qx-boton>
          }
        } @else if (!error()) {
          <p class="nota" data-testid="entrenamiento-cargando">Consultando el uso de tus fotos…</p>
        }
        @if (error(); as e) {
          <p class="error" role="status" data-testid="entrenamiento-error">{{ e.mensaje }} ({{ e.codigo }})</p>
        }
      </section>
    }
  `,
  styles: `
    :host { display: block; }
    .uso { display: flex; flex-direction: column; align-items: flex-start; gap: var(--qx-space-2); margin-top: var(--qx-space-6); padding: var(--qx-space-4); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); }
    h2 { margin: 0; font-size: var(--qx-size-body); }
    p { margin: 0; }
    .estado { display: flex; flex-direction: column; gap: 2px; }
    .estado span, .nota { color: var(--qx-text-muted); font-size: var(--qx-size-sm); }
    .error { color: var(--qx-danger); font-size: var(--qx-size-sm); }
  `,
})
export class PreferenciaEntrenamientoComponent {
  readonly reporteId = input.required<string>();

  private readonly servicio = inject(EntrenamientoService);
  private readonly dialog = inject(Dialog);
  private readonly anunciador = inject(LiveAnnouncer);
  protected readonly disponible = this.servicio.disponible;
  protected readonly preferencia = signal<PreferenciaEntrenamientoV1 | null>(null);
  protected readonly error = signal<{ readonly codigo: CodigoEntrenamiento; readonly mensaje: string } | null>(null);
  protected readonly excluyendo = signal(false);
  protected readonly vista = computed(() => {
    const p = this.preferencia();
    return p ? presentarPreferencia(p) : null;
  });
  private turno = 0;

  constructor() {
    effect(() => {
      const id = this.reporteId();
      untracked(() => void this.leer(id));
    });
  }

  private async leer(id: string): Promise<void> {
    if (!this.disponible) return;
    const turno = ++this.turno;
    this.preferencia.set(null);
    this.error.set(null);
    try {
      const p = await this.servicio.preferencia(id);
      if (turno === this.turno) this.preferencia.set(p);
    } catch (e) {
      if (turno === this.turno) this.error.set(traducirErrorEntrenamiento(e));
    }
  }

  /** Acción explícita con confirmación irreversible; sin confirmar no llama a nada. */
  protected async excluir(): Promise<void> {
    if (this.excluyendo() || this.preferencia()?.fotos_excluidas) return;
    if (!(await abrirConfirmacion(this.dialog, DATOS_EXCLUIR_FOTOS))) return;
    const id = this.reporteId();
    this.excluyendo.set(true);
    this.error.set(null);
    try {
      const p = await this.servicio.excluir(id);
      if (id === this.reporteId()) this.preferencia.set(p);
      this.anunciador.announce('Excluiste las fotos de este reporte del entrenamiento', 'polite');
    } catch (e) {
      this.error.set(traducirErrorEntrenamiento(e));
    } finally {
      this.excluyendo.set(false);
    }
  }
}
