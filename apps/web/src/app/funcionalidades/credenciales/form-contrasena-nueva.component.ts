import { ChangeDetectionStrategy, Component, DestroyRef, Injector, afterNextRender, inject, input, output, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { CARGADOR_CONTRASENAS_COMUNES, CampoContrasenaComponent } from './campo-contrasena.component';
import { esErrorDeContrasenaNueva, traducirErrorContrasena, validarContrasenaNueva, type ErrorCredencialesHumano } from './credenciales.logica';

/**
 * Paso «Crea tu contraseña» de las páginas que llegan por el enlace de un correo (restablecer y confirmar, DA-76): la
 * sesión ya existe (recuperación, cambio de correo o invitación) y la cuenta fija su contraseña sin la actual.
 *
 * El correo de la cuenta va de solo lectura con `autocomplete="username"`, para que el gestor de contraseñas guarde la
 * nueva con la cuenta correcta (D6, WCAG 3.3.7 y 3.3.8: sin repetirla y con pegar permitido). Al enviar valida con
 * `validarContrasenaNueva` y la lista de comunes (`CARGADOR_CONTRASENAS_COMUNES`) sin llamar a Auth; después
 * `SesionService.fijarContrasena(nueva)`. Los errores de la contraseña escrita van a su campo (con el foco); los demás
 * (sesión perdida, red, límite, CAPTCHA) al mensaje general, y `ACC-SESION` ofrece pedir un correo nuevo.
 * `guardada` se emite solo si el formulario sigue montado (el cambio de sesión no debe dejar un output destruido).
 */
@Component({
  selector: 'qx-form-contrasena-nueva',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BotonComponent, CampoContrasenaComponent, RouterLink],
  template: `
    <form class="formulario" novalidate (submit)="guardar($event)" data-testid="form-contrasena-nueva">
      @if (correo(); as c) {
        <div class="campo">
          <label for="correo-cuenta-nueva">Correo de la cuenta</label>
          <input id="correo-cuenta-nueva" name="username" type="email" autocomplete="username" readonly [value]="c" data-testid="input-correo-cuenta" />
        </div>
      }
      <qx-campo-contrasena id="enlace" etiqueta="Contraseña nueva" modo="nueva" [correo]="correo()" [error]="errorCampo()" [(valor)]="contrasena" />
      <div class="error" aria-live="polite" data-testid="error-guardar-contrasena">
        @if (errorGeneral(); as e) {
          <p>{{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span></p>
          @if (e.codigo === 'ACC-SESION') {
            <a routerLink="/recuperar-contrasena" data-testid="lnk-pedir-correo-nuevo">Pedir un correo nuevo</a>
          }
        }
      </div>
      <qx-boton tipo="submit" testid="btn-guardar-contrasena" [ocupado]="guardando()">{{ textoBoton() }}</qx-boton>
    </form>
  `,
  styles: `
    :host { display: block; }
    .formulario { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    .campo { display: flex; flex-direction: column; gap: var(--qx-space-1); }
    label { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    input {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border); border-radius: var(--qx-radius);
      background: var(--qx-bg-sunken); color: var(--qx-text);
    }
    .error { color: var(--qx-danger); font-size: var(--qx-size-sm); }
    .error p { margin: 0; }
    .error a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
    .codigo { font-family: var(--qx-font-mono); }
  `,
})
export class FormContrasenaNuevaComponent {
  /** Correo de la cuenta de la sesión (el del enlace), si se conoce. */
  readonly correo = input<string | null>(null);
  readonly textoBoton = input('Guardar contraseña');
  /** La contraseña quedó guardada; Auth ya cerró las sesiones de los demás dispositivos. */
  readonly guardada = output<void>();

  /** Solo en memoria hasta guardarla (nunca en almacenamiento). */
  protected readonly contrasena = signal('');
  protected readonly guardando = signal(false);
  protected readonly errorCampo = signal<ErrorCredencialesHumano | null>(null);
  protected readonly errorGeneral = signal<ErrorCredencialesHumano | null>(null);

  private readonly sesion = inject(SesionService);
  private readonly cargarComunes = inject(CARGADOR_CONTRASENAS_COMUNES);
  private readonly injector = inject(Injector);
  private readonly campo = viewChild.required(CampoContrasenaComponent);
  private destruido = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.destruido = true));
  }

  protected async guardar(evento: Event): Promise<void> {
    evento.preventDefault();
    if (this.guardando()) return;
    this.guardando.set(true);
    this.errorCampo.set(null);
    this.errorGeneral.set(null);
    try {
      const validacion = validarContrasenaNueva(this.contrasena(), this.correo(), await this.cargarComunes());
      if (!validacion.valida) {
        this.mostrarError(validacion.error);
        return;
      }
      await this.sesion.fijarContrasena(this.contrasena());
      this.contrasena.set('');
      if (!this.destruido) this.guardada.emit();
    } catch (e) {
      this.mostrarError(traducirErrorContrasena(e));
    } finally {
      this.guardando.set(false);
    }
  }

  /** El error de la contraseña escrita va a su campo y le lleva el foco tras pintarlo; el resto, al mensaje general. */
  private mostrarError(error: ErrorCredencialesHumano): void {
    if (!esErrorDeContrasenaNueva(error)) {
      this.errorGeneral.set(error);
      return;
    }
    this.errorCampo.set(error);
    afterNextRender({ write: () => this.campo().enfocar() }, { injector: this.injector });
  }
}
