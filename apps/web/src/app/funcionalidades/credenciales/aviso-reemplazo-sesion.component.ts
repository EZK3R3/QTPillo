import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, signal, untracked } from '@angular/core';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { ALMACEN_COLA, crearAlmacenCola } from '../captura/servicios/almacen-cola';
import { textoReemplazo } from './credenciales.logica';

/**
 * Aviso antes de reemplazar la sesión anónima del dispositivo (AC-04, DA-76): al entrar con una cuenta, al abrir un
 * enlace de recuperación o de confirmación, la sesión anónima se cierra y con ella el seguimiento de sus reportes y
 * los envíos que esperan en la cola. Solo existe con una sesión anónima: cuenta los envíos de su `uid` en la cola
 * (`ALMACEN_COLA`, inyección opcional; sin él, `crearAlmacenCola()`), recibe de la página el conteo de reportes ya
 * enviados (`reportes`, de `v_mis_reportes`; `null` si no se pudo leer) y pinta `textoReemplazo` con una casilla
 * obligatoria que escribe `confirmado`.
 *
 * Sin nada que perder (0 reportes y 0 pendientes) no pinta nada y pone `confirmado` en `true`: la página puede
 * condicionar su botón a `confirmado` siempre que la sesión sea anónima. Si después aparecen reportes, vuelve a
 * `false` y muestra el aviso. Con otra cuenta abierta o sin sesión no pinta nada ni toca `confirmado`.
 */
@Component({
  selector: 'qx-aviso-reemplazo-sesion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent],
  template: `
    @if (texto(); as t) {
      <qx-aviso tono="warning" titulo="Se cerrará la sesión anónima de este dispositivo" testid="aviso-reemplazo-sesion">
        <p class="texto">{{ t }}</p>
        <label class="casilla">
          <input
            type="checkbox"
            aria-required="true"
            [checked]="confirmado()"
            (change)="confirmado.set(marcado($event))"
            data-testid="chk-reemplazar-sesion"
          />
          Entiendo que la sesión anónima de este dispositivo se cerrará
        </label>
      </qx-aviso>
    }
  `,
  styles: `
    :host { display: block; }
    .texto { margin: 0 0 var(--qx-space-2); }
    .casilla {
      display: flex; align-items: center; gap: var(--qx-space-2); min-height: var(--qx-tap-min);
      font-weight: var(--qx-weight-bold); color: var(--qx-text); cursor: pointer;
    }
    .casilla input { flex: none; width: 20px; height: 20px; margin: 0; }
  `,
})
export class AvisoReemplazoSesionComponent {
  /** Reportes ya enviados por la sesión anónima, leídos por la página; `null` si no se pudieron leer. */
  readonly reportes = input<number | null>(null);
  /** true cuando la persona marcó la casilla o cuando no hay nada que perder. */
  readonly confirmado = model(false);

  private readonly sesion = inject(SesionService);
  private readonly almacen = inject(ALMACEN_COLA, { optional: true });
  /** Envíos de esta sesión en la cola: `undefined` mientras se leen; `null` si no se pudieron leer. */
  private readonly pendientes = signal<number | null | undefined>(undefined);
  private readonly anonima = computed(() => this.sesion.tieneSesion() && this.sesion.esAnonimo());
  /** Texto del aviso; `null` = no hay aviso (sin sesión anónima, aún leyendo la cola o nada que perder). */
  protected readonly texto = computed(() => {
    const pendientes = this.pendientes();
    return this.anonima() && pendientes !== undefined ? textoReemplazo(pendientes, this.reportes()) : null;
  });
  private readonly nadaQuePerder = computed(() => this.anonima() && this.pendientes() !== undefined && this.texto() === null);
  private confirmadoSolo = false;

  constructor() {
    void this.contarPendientes();
    effect(() => {
      const libre = this.nadaQuePerder();
      const hayAviso = this.texto() !== null;
      untracked(() => {
        if (libre) {
          this.confirmadoSolo = true;
          this.confirmado.set(true);
        } else if (hayAviso && this.confirmadoSolo) {
          this.confirmadoSolo = false;
          this.confirmado.set(false);
        }
      });
    });
  }

  protected marcado(evento: Event): boolean {
    return (evento.target as HTMLInputElement).checked;
  }

  private async contarPendientes(): Promise<void> {
    await this.sesion.listo();
    const uid = this.sesion.uid();
    if (!this.anonima() || !uid) return;
    try {
      const almacen = this.almacen ?? crearAlmacenCola();
      this.pendientes.set((await almacen.listar()).filter((entrada) => entrada.uid === uid).length);
    } catch {
      this.pendientes.set(null);
    }
  }
}
