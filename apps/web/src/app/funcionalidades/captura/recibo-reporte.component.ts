import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideCloudOff } from '@ng-icons/lucide';

import { BotonComponent } from '../../compartido/ui/boton.component';
import { CopiarTextoComponent } from '../../compartido/ui/copiar-texto.component';
import { IsologoComponent } from '../../compartido/ui/isologo.component';
import { StateBadgeComponent } from '../../compartido/ui/state-badge.component';
import { InvitacionCuentaComponent } from '../cuenta/invitacion-cuenta.component';
import { formatearFechaHora } from './formato';
import type { Recibo } from './modelo';

/**
 * Recibo del reporte: confirma lo que la base fijó (número de expediente, estado y hora de recepción) o, si quedó en el
 * dispositivo, lo dice sin alarma. El número `QTP-AAAA-NNNNNN` se muestra grande, en mono, con botón copiar y enlace a
 * `/verificar/<número>`; en la cola offline aún no existe: se asigna al sincronizar. `recibo-aviso` trae el mensaje humano de la ingesta (p. ej. el
 * límite de ingesta, DA-08) con su código; nunca muestra puntajes ni el detalle técnico. Enviado con la sesión anónima,
 * invita a crear una cuenta para conservar los reportes (`qx-invitacion-cuenta`, DA-76): la captura nunca la pide.
 */
@Component({
  selector: 'qx-recibo-reporte',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon, BotonComponent, CopiarTextoComponent, IsologoComponent, StateBadgeComponent, InvitacionCuentaComponent],
  viewProviders: [provideIcons({ lucideCheck, lucideCloudOff })],
  template: `
    <article class="recibo" data-testid="recibo-reporte" [attr.data-reporte-id]="recibo().reporte_id" [attr.data-envio]="recibo().envio" aria-labelledby="titulo-recibo">
      <div class="cabeza">
        <qx-isologo variante="marca" [tamano]="28" etiqueta="" />
        <span>Recibo de tu reporte</span>
        @if (recibo().galeria) {
          <span class="insignia-galeria" data-testid="recibo-galeria">Foto de galería</span>
        }
      </div>
      @if (recibo().envio === 'enviado') {
        <h2 id="titulo-recibo" tabindex="-1"><ng-icon name="lucideCheck" size="28" strokeWidth="1.5" aria-hidden="true" />Recibimos tu reporte</h2>
        <p>Aquí y en «Mis reportes» verás cada cambio de estado.</p>
      } @else {
        <h2 id="titulo-recibo" tabindex="-1"><ng-icon name="lucideCloudOff" size="28" strokeWidth="1.5" aria-hidden="true" />Guardado en tu dispositivo</h2>
        <p data-testid="recibo-aviso">{{ recibo().aviso ?? 'Se enviará cuando haya conexión. Puedes cerrar la app.' }}</p>
      }
      @if (recibo().numero_expediente; as numero) {
        <section class="expediente" aria-labelledby="titulo-numero-expediente" data-testid="recibo-expediente">
          <h3 id="titulo-numero-expediente">Número de expediente</h3>
          <p class="numero" data-testid="recibo-numero-expediente">{{ numero }}</p>
          <p class="uso">Úsalo para consultar y verificar tu reporte.</p>
          <div class="acciones-numero">
            <qx-copiar-texto [valor]="numero" texto="Copiar número" testid="btn-copiar-expediente" />
            <a [routerLink]="['/verificar', numero]" class="verificar" data-testid="lnk-verificar-recibo">Verificar mi reporte</a>
          </div>
        </section>
      } @else {
        <p class="sin-numero" data-testid="recibo-sin-expediente">
          @if (recibo().envio === 'pendiente') {
            El número de expediente se asigna al sincronizar. Lo verás en «Mis reportes».
          } @else {
            Verás el número de expediente en «Mis reportes».
          }
        </p>
      }
      <dl class="datos">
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
    @if (recibo().envio === 'enviado') {
      <qx-invitacion-cuenta class="invitacion" [volver]="'/mis-reportes'" />
    }
  `,
  styles: `
    :host { display: block; }
    .recibo { display: flex; flex-direction: column; gap: var(--qx-space-3); padding: var(--qx-space-5); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); background: var(--qx-bg); box-shadow: var(--qx-shadow-2); animation: imprimir 200ms ease-out both; }
    @keyframes imprimir { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
    .insignia-galeria { margin-left: auto; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-neutral-bg); color: var(--qx-neutral); font-size: var(--qx-size-xs); line-height: var(--qx-lh-xs); }
    .cabeza { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-2); padding-bottom: var(--qx-space-3); border-bottom: 1.5px dashed var(--qx-border-soft); font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); color: var(--qx-text-muted); }
    h2 { display: flex; align-items: center; gap: var(--qx-space-2); margin: 0; }
    h2 ng-icon { color: var(--qx-success); }
    p { margin: 0; }
    .datos { display: grid; gap: var(--qx-space-2); margin: 0; padding: var(--qx-space-3) 0; border-block: 1.5px dashed var(--qx-border-soft); }
    .datos div { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--qx-space-2); }
    dt { color: var(--qx-text-muted); }
    dd { margin: 0; color: var(--qx-text); font-weight: var(--qx-weight-bold); }
    .acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-3); }
    .expediente { display: flex; flex-direction: column; gap: var(--qx-space-2); padding: var(--qx-space-4); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .expediente h3 { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .numero { font-family: var(--qx-font-mono); font-size: var(--qx-size-h2); line-height: var(--qx-lh-h2); font-weight: var(--qx-weight-bold); color: var(--qx-text); letter-spacing: 0.02em; overflow-wrap: anywhere; }
    .uso, .sin-numero { color: var(--qx-text-muted); font-size: var(--qx-size-sm); }
    .acciones-numero { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-3); }
    .verificar { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); color: var(--qx-text-link); }
    .ir { display: inline-flex; align-items: center; justify-content: center; min-height: var(--qx-tap-min); padding: var(--qx-space-2) var(--qx-space-5); border-radius: var(--qx-radius); background: var(--qx-btn-bg); color: var(--qx-btn-fg); font-weight: var(--qx-weight-bold); text-decoration: none; }
    .ir:hover { background: var(--qx-blue); color: var(--qx-white); }
    .invitacion { margin-top: var(--qx-space-4); }
    .invitacion:empty { display: none; }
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
