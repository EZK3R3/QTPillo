import { ChangeDetectionStrategy, Component, computed, inject, output, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { CARGADOR_CONTRASENAS_COMUNES, CampoContrasenaComponent } from '../credenciales/campo-contrasena.component';
import { errorCredenciales, traducirErrorContrasena, validarContrasenaNueva } from '../credenciales/credenciales.logica';
import type { ErrorCuentaHumano } from './cuenta.logica';

/** ACC-DATOS sin la contraseña actual: la cuenta puede no tener una (creada por enlace) y se crea desde la recuperación. */
export const MENSAJE_FALTA_ACTUAL =
  'Escribe tu contraseña actual. Si tu cuenta aún no tiene una o no la recuerdas, usa «¿Olvidaste tu contraseña?».';
export const MENSAJE_CONTRASENA_CAMBIADA = 'Cambiamos tu contraseña. Cerramos tu sesión en los demás dispositivos.';

/** Códigos que se muestran en el campo de la contraseña nueva (el resto van al mensaje general). */
const CODIGOS_DE_LA_NUEVA: readonly string[] = [
  'ACC-DATOS',
  'ACC-CONTRASENA-CORTA',
  'ACC-CONTRASENA-LARGA',
  'ACC-CONTRASENA-COMUN',
  'ACC-CONTRASENA-DEBIL',
  'ACC-CONTRASENA-IGUAL',
];

/**
 * Cambiar la contraseña desde Mi cuenta (DA-76, AC-09 E9.1 y E9.2): contraseña actual (`qx-campo-contrasena` `actual`)
 * y nueva (`nueva`, con las comprobaciones de la política) → `SesionService.fijarContrasena(nueva, actual)`, que manda
 * `current_password` y después cierra las demás sesiones. La nueva se valida antes de llamar a Auth
 * (`validarContrasenaNueva` con la lista de comunes) y no puede ser igual a la actual. Una actual incorrecta
 * (`ACC-CONTRASENA-ACTUAL`) queda en su campo, con el enlace a «¿Olvidaste tu contraseña?», que también sirve a una
 * cuenta sin contraseña. Las contraseñas viven solo en memoria del componente y se borran al guardar.
 */
@Component({
  selector: 'qx-cambiar-contrasena',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AvisoComponent, BotonComponent, CampoContrasenaComponent],
  template: `
    <section class="tarjeta" data-testid="cambiar-contrasena" aria-labelledby="titulo-cambiar-contrasena">
      <h2 id="titulo-cambiar-contrasena">Cambiar contraseña</h2>
      <p class="ayuda">Escribe tu contraseña actual y la nueva. Al cambiarla, cerramos tu sesión en los demás dispositivos.</p>
      <form class="formulario" novalidate data-testid="form-cambiar-contrasena" (submit)="cambiar($event)" aria-labelledby="titulo-cambiar-contrasena">
        <input class="usuario" type="email" name="username" autocomplete="username" [value]="correo()" readonly hidden />
        <qx-campo-contrasena #campoActual id="actual" etiqueta="Contraseña actual" modo="actual" [error]="errorActual()" [(valor)]="actual" />
        <qx-campo-contrasena #campoNueva id="nueva" etiqueta="Contraseña nueva" modo="nueva" [correo]="correo()" [error]="errorNueva()" [(valor)]="nueva" />
        <p class="error" aria-live="polite" data-testid="error-cambiar-contrasena">
          @if (error(); as e) {
            {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
          }
        </p>
        <qx-boton tipo="submit" testid="btn-cambiar-contrasena" [ocupado]="guardando()">Cambiar contraseña</qx-boton>
      </form>
      @if (cambiada()) {
        <qx-aviso tono="success" testid="aviso-contrasena-cambiada">{{ mensajeCambiada }}</qx-aviso>
      }
      <p class="nota">
        ¿No recuerdas tu contraseña actual o tu cuenta aún no tiene una?
        <a routerLink="/recuperar-contrasena" data-testid="lnk-recuperar-cambiar">¿Olvidaste tu contraseña?</a>
        Te enviamos un código para crear una nueva.
      </p>
    </section>
  `,
  styles: `
    :host { display: block; }
    .tarjeta { display: flex; flex-direction: column; gap: var(--qx-space-3); padding: var(--qx-space-4); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); }
    h2 { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    .ayuda, .nota { margin: 0; color: var(--qx-text-body); }
    .nota { font-size: var(--qx-size-sm); }
    .nota a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
    .formulario { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    .error { margin: 0; min-height: 1.5em; color: var(--qx-danger); font-size: var(--qx-size-sm); }
    .codigo { font-family: var(--qx-font-mono); }
  `,
})
export class CambiarContrasenaComponent {
  /** Se emite cuando la contraseña quedó cambiada. */
  readonly cambio = output<void>();

  private readonly sesion = inject(SesionService);
  /** La lista de contraseñas comunes (`cargarContrasenasComunes` por defecto; chunk propio). */
  private readonly cargarComunes = inject(CARGADOR_CONTRASENAS_COMUNES);
  private readonly campoActual = viewChild.required<CampoContrasenaComponent>('campoActual');
  private readonly campoNueva = viewChild.required<CampoContrasenaComponent>('campoNueva');

  protected readonly correo = computed(() => this.sesion.usuario()?.email ?? '');
  protected readonly actual = signal('');
  protected readonly nueva = signal('');
  protected readonly errorActual = signal<ErrorCuentaHumano | null>(null);
  protected readonly errorNueva = signal<ErrorCuentaHumano | null>(null);
  protected readonly error = signal<ErrorCuentaHumano | null>(null);
  protected readonly guardando = signal(false);
  protected readonly cambiada = signal(false);
  protected readonly mensajeCambiada = MENSAJE_CONTRASENA_CAMBIADA;

  protected async cambiar(evento: Event): Promise<void> {
    evento.preventDefault();
    if (this.guardando()) return;
    this.guardando.set(true);
    this.cambiada.set(false);
    this.error.set(null);
    try {
      const actual = this.actual();
      const nueva = this.nueva();
      const errorActual: ErrorCuentaHumano | null = actual ? null : { codigo: 'ACC-DATOS', mensaje: MENSAJE_FALTA_ACTUAL };
      const validacion = validarContrasenaNueva(nueva, this.correo(), await this.cargarComunes());
      let errorNueva: ErrorCuentaHumano | null = validacion.valida ? null : validacion.error;
      if (!errorNueva && actual && nueva === actual) errorNueva = errorCredenciales('ACC-CONTRASENA-IGUAL');
      this.errorActual.set(errorActual);
      this.errorNueva.set(errorNueva);
      if (errorActual) return this.enfocar('actual');
      if (errorNueva) return this.enfocar('nueva');

      await this.sesion.fijarContrasena(nueva, actual);
      this.actual.set('');
      this.nueva.set('');
      this.cambiada.set(true);
      this.cambio.emit();
    } catch (e) {
      const traducido = traducirErrorContrasena(e);
      if (traducido.codigo === 'ACC-CONTRASENA-ACTUAL') {
        this.errorActual.set(traducido);
        this.enfocar('actual');
      } else if (CODIGOS_DE_LA_NUEVA.includes(traducido.codigo)) {
        this.errorNueva.set(traducido);
        this.enfocar('nueva');
      } else {
        this.error.set(traducido);
      }
    } finally {
      this.guardando.set(false);
    }
  }

  private enfocar(campo: 'actual' | 'nueva'): void {
    (campo === 'actual' ? this.campoActual() : this.campoNueva()).enfocar();
  }
}
