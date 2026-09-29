import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, inject, input, output, signal, viewChild } from '@angular/core';

import { CaptchaComponent, pedidorCaptcha } from '../../compartido/captcha/captcha.component';
import { SesionService, type TipoCodigoCorreo } from '../../compartido/clientes/sesion.service';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { traducirErrorVerificacion } from '../credenciales/credenciales.logica';
import { TEXTO_ENLACE_O_CODIGO, normalizarCodigo, type ErrorCuentaHumano } from './cuenta.logica';

/**
 * Formulario del código de 6 dígitos (DA-18, DA-76): `email` confirma el alta o el correo de una cuenta que entra sin
 * haberlo confirmado, `email_change` confirma el correo de la sesión anónima que se convierte en cuenta. Valida el
 * formato sin llamar a Auth (`ACC-CODIGO-FORMATO`), pide el token del CAPTCHA (`verificar`) si el puerto está activo y
 * traduce el error con `traducirErrorVerificacion`: vencido, usado, inválido o de una cuenta inexistente → el mismo
 * `ACC-CODIGO`. Por defecto toma el foco al aparecer; una página que enfoca el encabezado de su paso lo apaga con
 * `enfocarAlAparecer = false`.
 *
 * `verificado` se emite solo si el formulario sigue montado: `SesionService.verificarCodigo` cambia la sesión
 * (`usuario()`) antes de resolver, y un padre que retire este formulario con ese cambio ya no puede recibir el
 * output (emitir sobre un `OutputRef` destruido solo produce el aviso NG0953). Ese padre debe reaccionar a la
 * transición de la sesión (`alTransitarCuenta`).
 */
@Component({
  selector: 'qx-form-codigo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BotonComponent, CaptchaComponent],
  template: `
    <form class="formulario" novalidate data-testid="form-codigo-cuenta" [attr.data-tipo]="tipo()" (submit)="verificar($event)" aria-labelledby="ayuda-codigo-cuenta">
      <p id="ayuda-codigo-cuenta" class="ayuda">{{ ayuda }}</p>
      <div class="campo">
        <label for="codigo-cuenta">Código de 6 dígitos</label>
        <input
          #campo
          id="codigo-cuenta"
          type="text"
          inputmode="numeric"
          autocomplete="one-time-code"
          maxlength="7"
          [value]="codigo()"
          (input)="codigo.set(valor($event))"
          [disabled]="bloqueado()"
          [attr.aria-invalid]="error() ? 'true' : null"
          aria-describedby="error-codigo-cuenta"
          data-testid="input-codigo-cuenta"
        />
      </div>
      <qx-captcha />
      <p id="error-codigo-cuenta" class="error" aria-live="polite" data-testid="error-codigo-cuenta">
        @if (error(); as e) {
          {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
        }
      </p>
      <qx-boton tipo="submit" testid="btn-verificar-codigo" [ocupado]="verificando()" [deshabilitado]="bloqueado()">Verificar código</qx-boton>
    </form>
  `,
  styles: `
    :host { display: block; }
    .formulario { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    .ayuda { margin: 0; color: var(--qx-text-body); }
    .campo { display: flex; flex-direction: column; gap: var(--qx-space-1); }
    label { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    input {
      min-height: var(--qx-tap-min); max-width: 12rem; padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border);
      border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text);
      font-family: var(--qx-font-mono); font-size: var(--qx-size-h3); letter-spacing: 0.2em;
    }
    input[aria-invalid='true'] { border-color: var(--qx-danger); }
    input:disabled { opacity: 0.55; }
    .error { margin: 0; min-height: 1.5em; color: var(--qx-danger); font-size: var(--qx-size-sm); }
    .codigo { font-family: var(--qx-font-mono); }
  `,
})
export class FormCodigoComponent {
  /** Correo al que se envió el código (el que se verifica). */
  readonly correo = input.required<string>();
  readonly tipo = input<TipoCodigoCorreo>('email');
  /** Bloqueado hasta que la persona confirme un aviso previo. */
  readonly bloqueado = input(false);
  /** Lleva el foco al campo al aparecer; `false` cuando la página enfoca el encabezado de su paso (AC-14). */
  readonly enfocarAlAparecer = input(true);

  readonly verificado = output<void>();

  protected readonly ayuda = TEXTO_ENLACE_O_CODIGO;
  protected readonly codigo = signal('');
  protected readonly verificando = signal(false);
  protected readonly error = signal<ErrorCuentaHumano | null>(null);

  private readonly sesion = inject(SesionService);
  private readonly captcha = viewChild(CaptchaComponent);
  private readonly campo = viewChild.required<ElementRef<HTMLInputElement>>('campo');
  private readonly pedirToken = pedidorCaptcha(() => this.captcha());
  private destruido = false;

  constructor() {
    afterNextRender(() => {
      if (this.enfocarAlAparecer()) this.campo().nativeElement.focus();
    });
    inject(DestroyRef).onDestroy(() => (this.destruido = true));
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  protected async verificar(evento: Event): Promise<void> {
    evento.preventDefault();
    if (this.verificando() || this.bloqueado()) return;
    const normalizado = normalizarCodigo(this.codigo());
    if (!normalizado.valido) {
      this.error.set(normalizado.error);
      this.campo().nativeElement.focus();
      return;
    }
    this.verificando.set(true);
    this.error.set(null);
    try {
      const token = await this.pedirToken('verificar');
      await this.sesion.verificarCodigo(this.correo(), normalizado.codigo, this.tipo(), token);
      this.codigo.set('');
      // La sesión ya cambió dentro de verificarCodigo: si ese cambio retiró este formulario, no hay a quién avisar.
      if (!this.destruido) this.verificado.emit();
    } catch (e) {
      this.error.set(traducirErrorVerificacion(e, 'codigo'));
    } finally {
      this.verificando.set(false);
    }
  }
}
