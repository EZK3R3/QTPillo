import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideMail } from '@ng-icons/lucide';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { MENSAJE_CORREO_CONFIRMADO, MENSAJE_VINCULAR, resultadoAcceso } from '../cuenta/cuenta.logica';
import { FormCodigoComponent } from '../cuenta/form-codigo.component';

const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Invitación no intrusiva a conservar la sesión anónima con un correo (mismo uid, mismos reportes, DA-18).
 * El enlace vuelve a `/mi-cuenta`; el código de 6 dígitos se verifica aquí mismo (`email_change`). El mensaje
 * tras enviar es el mismo aunque el correo ya tenga reportes de otra sesión (E7.3).
 */
@Component({
  selector: 'qx-vincular-correo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, BotonComponent, FormCodigoComponent],
  viewProviders: [provideIcons({ lucideMail })],
  template: `
    <aside class="tarjeta" data-testid="vincular-correo" aria-labelledby="titulo-vincular">
      <h2 id="titulo-vincular"><ng-icon name="lucideMail" size="20" strokeWidth="1.5" aria-hidden="true" />Guarda tus reportes con tu correo</h2>
      <p>Si cambias de teléfono o borras los datos del navegador, podrás volver a verlos.</p>
      @if (confirmado()) {
        <p class="ok" role="status" data-testid="aviso-correo-confirmado">{{ mensajeConfirmado }}</p>
      } @else if (enviado(); as correo) {
        <p class="ok" role="status" data-testid="aviso-vincular-enviado">{{ mensaje() }}</p>
        <qx-form-codigo class="codigo" [correo]="correo" tipo="email_change" (verificado)="confirmado.set(true)" />
      } @else {
        <form class="fila" novalidate (submit)="enviar($event)">
          <label class="qx-visually-hidden" for="correo-vincular">Correo electrónico</label>
          <input id="correo-vincular" type="email" autocomplete="email" inputmode="email" placeholder="tu@correo.com" data-testid="input-correo" [value]="correo()" (input)="correo.set($any($event.target).value)" aria-describedby="vincular-estado" />
          <qx-boton tipo="submit" variante="secundaria" testid="btn-vincular-correo" [ocupado]="ocupado()">Enviar enlace y código</qx-boton>
        </form>
        <p id="vincular-estado" class="error" aria-live="polite" data-testid="error-vincular">{{ error() }}</p>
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
    .codigo { margin-top: var(--qx-space-3); }
    .error { min-height: 0; margin-top: var(--qx-space-1); color: var(--qx-danger); }
  `,
})
export class VincularCorreoComponent {
  private readonly sesion = inject(SesionService);

  protected readonly correo = signal('');
  protected readonly ocupado = signal(false);
  protected readonly enviado = signal('');
  protected readonly mensaje = signal(MENSAJE_VINCULAR);
  protected readonly error = signal('');
  protected readonly confirmado = signal(false);
  protected readonly mensajeConfirmado = MENSAJE_CORREO_CONFIRMADO;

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
      await this.sesion.vincularCorreo(correo, `${globalThis.location.origin}/mi-cuenta`);
      this.mostrarEnviado(correo, MENSAJE_VINCULAR);
    } catch (e) {
      const resultado = resultadoAcceso(e, MENSAJE_VINCULAR);
      if (resultado.tipo === 'enviado') this.mostrarEnviado(correo, resultado.mensaje);
      else this.error.set(`${resultado.mensaje} (${resultado.codigo})`);
    } finally {
      this.ocupado.set(false);
    }
  }

  private mostrarEnviado(correo: string, mensaje: string): void {
    this.mensaje.set(mensaje);
    this.enviado.set(correo);
  }
}
