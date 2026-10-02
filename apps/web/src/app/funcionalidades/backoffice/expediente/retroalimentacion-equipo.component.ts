import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { RetroalimentacionEstado } from './retroalimentacion.estado';
import { presentarItem } from './retroalimentacion.logica';

/**
 * Apartado 7 «Retroalimentación del equipo» (DA-88): lo que el equipo confirmó o corrigió de lo que propuso el
 * sistema, sin identificar a nadie —«Tú» u «Otra persona del equipo»—, primero lo vigente y después lo reemplazado.
 * Solo lee (`retroalimentaciones_reporte`); las opiniones se registran desde las tarjetas con «Opinar».
 */
@Component({
  selector: 'qx-retroalimentacion-equipo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'data-testid': 'retroalimentacion-equipo' },
  template: `
    @if (!retro.disponible) {
      <p class="nota" data-testid="retro-no-disponible">La retroalimentación del equipo no está disponible en este entorno.</p>
    } @else if (retro.errorCarga(); as e) {
      <p class="nota error" role="status" data-testid="retro-error-carga">No pudimos leer la retroalimentación del equipo ({{ e.codigo }}). {{ e.mensaje }}</p>
    } @else if (items() === null) {
      <p class="nota" data-testid="retro-cargando">Consultando la retroalimentación del equipo…</p>
    } @else {
      @if (retro.propio()) {
        <p class="nota" data-testid="retro-reporte-propio">Este reporte es tuyo: puedes leer lo que opinó el equipo, pero no opinar.</p>
      } @else if (retro.habilitada()) {
        <p class="nota">Usa «Opinar» en las tarjetas de arriba para confirmar o corregir lo que propuso el sistema.</p>
      }
      @if (items()!.length) {
        <ul class="lista">
          @for (i of items(); track i.id) {
            <li data-testid="retro-item" [attr.data-vigente]="i.vigente" [attr.data-campo]="i.campo">
              <p class="cabeza">
                <strong data-testid="retro-autor">{{ i.autor }}</strong>
                <span>· {{ i.campo }}: {{ i.veredicto }}</span>
                @if (!i.vigente) {
                  <span class="chip">Reemplazada</span>
                }
              </p>
              @if (i.valor) {
                <p>Valor corregido: <strong data-testid="retro-valor">{{ i.valor }}</strong></p>
              }
              @if (i.comentario) {
                <p class="comentario">«{{ i.comentario }}»</p>
              } @else if (i.anonimizada) {
                <p class="nota">Comentario retirado por la retención de datos.</p>
              }
              <p class="nota">{{ i.fecha }}</p>
            </li>
          }
        </ul>
      } @else {
        <p class="nota" data-testid="retro-vacia">Todavía no hay retroalimentación del equipo sobre este expediente.</p>
      }
    }
  `,
  styles: `
    :host { display: block; font-size: var(--qx-size-sm); }
    p { margin: 0; }
    .nota { color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .error { color: var(--qx-danger); }
    .lista { list-style: none; margin: var(--qx-space-2) 0 0; padding: 0; display: grid; gap: var(--qx-space-2); }
    li { display: grid; gap: 2px; padding: var(--qx-space-2); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm); background: var(--qx-bg); }
    li[data-vigente='false'] { opacity: 0.8; border-style: dashed; }
    .cabeza { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; color: var(--qx-text); }
    .chip { padding: 0 6px; border-radius: var(--qx-radius-pill); background: var(--qx-bg-sunken); color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .comentario { color: var(--qx-text-body); overflow-wrap: anywhere; }
  `,
})
export class RetroalimentacionEquipoComponent {
  protected readonly retro = inject(RetroalimentacionEstado);
  /** Vigentes primero y, dentro de cada grupo, de la más reciente a la más antigua. */
  protected readonly items = computed(() => {
    const lista = this.retro.items();
    if (!lista) return null;
    return [...lista]
      .sort((a, b) => Number(b.vigente) - Number(a.vigente) || b.creado_en.localeCompare(a.creado_en))
      .map(presentarItem);
  });
}
