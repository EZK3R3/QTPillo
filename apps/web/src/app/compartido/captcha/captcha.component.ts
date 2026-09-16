import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, inject, viewChild } from '@angular/core';

import { requiereCaptcha } from './captcha.logica';
import { PUERTO_CAPTCHA, type AccionCaptcha } from './puerto-captcha';

/**
 * Contenedor del CAPTCHA (DA-19): el proveedor pinta el widget dentro de `data-testid="captcha"`. Con el
 * adaptador nulo queda vacío y sin atributos ARIA (nada que anunciar). Las pantallas piden el token con
 * `obtenerToken(accion)` y lo pasan a `SesionService`; nunca hablan con el proveedor.
 */
@Component({
  selector: 'qx-captcha',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      #contenedor
      class="contenedor"
      data-testid="captcha"
      [attr.data-activo]="puerto.activo ? 'true' : 'false'"
      [attr.role]="puerto.activo ? 'group' : null"
      [attr.aria-label]="puerto.activo ? 'Verificación de seguridad' : null"
      [attr.aria-live]="puerto.activo ? 'polite' : null"
    ></div>
  `,
  styles: `
    :host { display: block; }
    .contenedor:empty { display: none; }
    .contenedor { display: flex; justify-content: center; min-height: 0; }
  `,
})
export class CaptchaComponent {
  protected readonly puerto = inject(PUERTO_CAPTCHA);
  private readonly contenedor = viewChild.required<ElementRef<HTMLElement>>('contenedor');

  /** true cuando hay proveedor y clave: el widget existe y Auth recibirá `captchaToken`. */
  get activo(): boolean {
    return this.puerto.activo;
  }

  /** Token de un solo uso para `accion`, o `null` con el adaptador nulo. */
  obtenerToken(accion: AccionCaptcha): Promise<string | null> {
    if (!this.puerto.activo) return Promise.resolve(null);
    return this.puerto.obtenerToken(accion, this.contenedor().nativeElement);
  }

  reiniciar(): void {
    this.puerto.reiniciar();
  }
}

/** Qué hace falta para decidir si una acción pide token: `tieneSesion` solo cuenta para `anonimo`. */
export interface ContextoCaptcha {
  readonly tieneSesion: boolean;
}

export type PedidorCaptcha = (accion: AccionCaptcha, contexto?: ContextoCaptcha) => Promise<string | null>;

/**
 * Crea, en el constructor de una pantalla, el pedidor de tokens ligado a su `viewChild(CaptchaComponent)`.
 * Aplica la política de `requiereCaptcha` y, si hace falta el token, espera a la primera pintura para que
 * el `viewChild` exista (las pantallas piden la sesión desde el constructor). Con el puerto inactivo
 * resuelve `null` sin esperar nada.
 */
export function pedidorCaptcha(captcha: () => CaptchaComponent | undefined): PedidorCaptcha {
  const puerto = inject(PUERTO_CAPTCHA);
  const pintado = new Promise<void>((resolver) => afterNextRender(() => resolver()));
  return async (accion, contexto = { tieneSesion: false }) => {
    if (!requiereCaptcha(accion, { activo: puerto.activo, tieneSesion: contexto.tieneSesion })) return null;
    await pintado;
    return (await captcha()?.obtenerToken(accion)) ?? null;
  };
}
