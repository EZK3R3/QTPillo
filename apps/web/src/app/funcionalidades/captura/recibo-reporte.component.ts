import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideCloudOff } from '@ng-icons/lucide';

import { BotonComponent } from '../../compartido/ui/boton.component';
import { HashComponent } from '../../compartido/ui/hash.component';
import { IsologoComponent } from '../../compartido/ui/isologo.component';
import { StateBadgeComponent } from '../../compartido/ui/state-badge.component';
import { formatearFechaHora } from './formato';
import type { Recibo } from './modelo';

/**
 * Recibo del reporte: confirma lo que la base fijó (estado y hora de recepción) o, si quedó en el
 * dispositivo, lo dice sin alarma. `recibo-aviso` trae el mensaje humano de la ingesta (p. ej. el
 * límite de ingesta, DA-08) con su código; nunca muestra puntajes ni el detalle técnico.
 */
@Component({
  selector: 'qx-recibo-reporte',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon, BotonComponent, HashComponent, IsologoComponent, StateBadgeComponent],
  viewProviders: [provideIcons({ lucideCheck, lucideCloudOff })],
  template: `
    <article class="recibo" data-testid="recibo-reporte" [attr.data-reporte-id]="recibo().reporte_id" [attr.data-envio]="recibo().envio" aria-labelledby="titulo-recibo">
      <div class="cabeza">
        <qx-isologo variante="marca" [tamano]="28" etiqueta="" />
        <span>Recibo de tu reporte</span>
      </div>
      @if (recibo().envio === 'enviado') {
        <h2 id="titulo-recibo" tabindex="-1"><ng-icon name="lucideCheck" size="28" strokeWidth="1.5" aria-hidden="true" />Recibimos tu reporte</h2>
        <p>Aquí y en «Mis reportes» verás cada cambio de estado.</p>
      } @else {
        <h2 id="titulo-recibo" tabindex="-1"><ng-icon name="lucideCloudOff" size="28" strokeWidth="1.5" aria-hidden="true" />Guardado en tu dispositivo</h2>
        <p data-testid="recibo-aviso">{{ recibo().aviso ?? 'Se enviará cuando haya conexión. Puedes cerrar la app.' }}</p>
      }
      <dl class="datos">
        <div>
          <dt>Código de seguimiento</dt>
          <dd><qx-hash [valor]="recibo().reporte_id" etiqueta="código de seguimiento" /></dd>
        </div>
        <div>
          <dt>Estado</dt>
          <dd>
            @if (recibo().estado) {
              <qx-state-badge [estado]="recibo().estado" />
            } @else {
              Pendiente de envío
            }
          </dd>
        </div>
        <div>
          <dt>Recibido</dt>
          <dd>{{ recibido() }}</dd>
        </div>
        <div>
          <dt>Fotos</dt>
          <dd>{{ recibo().fotos }}</dd>
        </div>
        @if (recibo().precision_m !== null) {
          <div>
            <dt>Ubicación</dt>
            <dd>Registrada con precisión de ±{{ precision() }} m</dd>
          </div>
        }
      </dl>
      <div class="acciones">
        <a routerLink="/mis-reportes" class="ir" data-testid="btn-ver-mis-reportes">Ver mis reportes</a>
        <qx-boton variante="secundaria" testid="btn-reportar-otra" (pulsado)="otro.emit()">Reportar otra</qx-boton>
      </div>
    </article>
  `,
  styles: `
    :host { display: block; }
    .recibo { display: flex; flex-direction: column; gap: var(--qx-space-3); padding: var(--qx-space-5); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); background: var(--qx-bg); box-shadow: var(--qx-shadow-2); animation: imprimir 200ms ease-out both; }
    @keyframes imprimir { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
    .cabeza { display: flex; align-items: center; gap: var(--qx-space-2); padding-bottom: var(--qx-space-3); border-bottom: 1.5px dashed var(--qx-border-soft); font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); color: var(--qx-text-muted); }
    h2 { display: flex; align-items: center; gap: var(--qx-space-2); margin: 0; }
    h2 ng-icon { color: var(--qx-success); }
    p { margin: 0; }
    .datos { display: grid; gap: var(--qx-space-2); margin: 0; padding: var(--qx-space-3) 0; border-block: 1.5px dashed var(--qx-border-soft); }
    .datos div { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--qx-space-2); }
    dt { color: var(--qx-text-muted); }
    dd { margin: 0; color: var(--qx-text); font-weight: var(--qx-weight-bold); }
    .acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-3); }
    .ir { display: inline-flex; align-items: center; justify-content: center; min-height: var(--qx-tap-min); padding: var(--qx-space-2) var(--qx-space-5); border-radius: var(--qx-radius); background: var(--qx-btn-bg); color: var(--qx-btn-fg); font-weight: var(--qx-weight-bold); text-decoration: none; }
    .ir:hover { background: var(--qx-blue); color: var(--qx-white); }
  `,
})
export class ReciboReporteComponent {
  readonly recibo = input.required<Recibo>();
  readonly otro = output<void>();

  protected readonly precision = computed(() => Math.max(1, Math.round(this.recibo().precision_m ?? 0)));
  protected readonly recibido = computed(() => {
    const r = this.recibo();
    // Con un aviso de la ingesta (límite, sesión…) la espera no depende de la conexión.
    if (r.envio === 'pendiente') return r.aviso ? 'Cuando se envíe' : 'Cuando haya conexión';
    return formatearFechaHora(r.recibido_en) ?? 'Ya lo habíamos recibido';
  });
}
