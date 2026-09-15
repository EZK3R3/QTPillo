import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideMail } from '@ng-icons/lucide';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { BotonComponent } from '../../compartido/ui/boton.component';

const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Invitación no intrusiva a conservar la sesión anónima con un correo (mismo uid, mismos reportes). */
@Component({
  selector: 'qx-vincular-correo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, BotonComponent],
  viewProviders: [provideIcons({ lucideMail })],
  template: `
    <aside class="tarjeta" data-testid="vincular-correo" aria-labelledby="titulo-vincular">
      <h2 id="titulo-vincular"><ng-icon name="lucideMail" size="20" strokeWidth="1.5" aria-hidden="true" />Guarda tus reportes con tu correo</h2>
      <p>Si cambias de teléfono o borras los datos del navegador, podrás volver a verlos.</p>
      @if (enviado()) {
        <p class="ok" role="status">Te enviamos un enlace a {{ enviado() }}. Ábrelo para confirmar.</p>
      } @else {
        <form class="fila" novalidate (submit)="enviar($event)">
          <label class="qx-visually-hidden" for="correo-vincular">Correo electrónico</label>
          <input id="correo-vincular" type="email" autocomplete="email" inputmode="email" placeholder="tu@correo.com" data-testid="input-correo" [value]="correo()" (input)="correo.set($any($event.target).value)" aria-describedby="vincular-estado" />
          <qx-boton tipo="submit" variante="secundaria" testid="btn-vincular-correo" [ocupado]="ocupado()">Enviar enlace</qx-boton>
        </form>
        <p id="vincular-estado" class="error" aria-live="polite">{{ error() }}</p>
      }
    </aside>
  `,
  styles: `
    :host { display: block; margin-top: var(--qx-space-6); }
    .tarjeta { padding: var(--qx-space-4); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); background: var(--qx-bg-subtle); }
    h2 { display: flex; align-items: center; gap: var(--qx-space-2); margin: 0 0 var(--qx-space-1); font-size: var(--qx-size-body); line-height: var(--qx-lh-body); }
    p { margin: 0; color: var(--qx-text-muted); }
    .fila { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); margin-top: var(--qx-space-3); }
    input { flex: 1 1 200px; min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); }
    .ok { margin-top: var(--qx-space-3); color: var(--qx-success); }
    .error { min-height: 0; margin-top: var(--qx-space-1); color: var(--qx-danger); }
  `,
})
export class VincularCorreoComponent {
  private readonly sesion = inject(SesionService);

  protected readonly correo = signal('');
  protected readonly ocupado = signal(false);
  protected readonly enviado = signal('');
  protected readonly error = signal('');

  protected async enviar(evento: Event): Promise<void> {
    evento.preventDefault();
    const correo = this.correo().trim();
    if (!CORREO.test(correo)) {
      this.error.set('Escribe un correo con el formato nombre@dominio.com');
      return;
    }
    this.ocupado.set(true);
    this.error.set('');
    try {
      await this.sesion.vincularCorreo(correo);
      this.enviado.set(correo);
    } catch {
      this.error.set('No pudimos enviar el enlace. Revisa el correo e inténtalo de nuevo.');
    } finally {
      this.ocupado.set(false);
    }
  }
}
