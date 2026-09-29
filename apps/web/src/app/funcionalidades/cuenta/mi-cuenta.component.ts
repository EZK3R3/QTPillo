import { Dialog } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

import { SesionService, type AlcanceCierre } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { BotonBackofficeComponent } from '../../compartido/ui/boton-backoffice.component';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { abrirConfirmacion } from '../../compartido/ui/dialogo-confirmacion.component';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { MENSAJE_SALIDA_OCUPADA, SalidaSesionService } from '../captura/servicios/salida-sesion.service';
import { CambiarContrasenaComponent } from './cambiar-contrasena.component';
import { DESCRIPCION_CUENTA, MENSAJE_CORREO_CONFIRMADO, enmascararCorreo, estadoCuenta, type TransicionCuenta } from './cuenta.logica';
import { InvitacionCuentaComponent } from './invitacion-cuenta.component';
import { alTransitarCuenta } from './transicion-cuenta';

export const MENSAJE_SALIDA_FALLIDA = 'No pudimos cerrar la sesión. Inténtalo de nuevo.';
/** A-08: «Cerrar sesión en todos los dispositivos» falló en Auth, pero la sesión de este dispositivo ya se cerró. */
export const MENSAJE_SALIDA_GLOBAL_PARCIAL =
  'Cerramos tu sesión en este dispositivo, pero no pudimos cerrarla en los demás. Vuelve a entrar e inténtalo de nuevo, o cambia tu contraseña para cerrarlas todas.';

/**
 * Aviso de un cierre de sesión que falló (A-08). auth-js 2.116 borra la sesión de este dispositivo aunque Auth falle o
 * no responda (`_signOut` con alcance `local` o `global`; solo la conserva si ni siquiera pudo leerla), así que el aviso
 * depende de si sigue abierta:
 * - sigue abierta: no se cerró nada y se puede repetir → `MENSAJE_SALIDA_FALLIDA`;
 * - `global` y ya no está: este dispositivo quedó fuera y los demás no → `MENSAJE_SALIDA_GLOBAL_PARCIAL`, con las dos
 *   salidas que sí funcionan: volver a entrar y repetir, o cambiar la contraseña (Auth cierra entonces las demás);
 * - `local` y ya no está: se cerró la de este dispositivo, que era lo pedido → sin aviso.
 */
export function avisoSalidaFallida(alcance: AlcanceCierre, sigueAbierta: boolean): string {
  if (sigueAbierta) return MENSAJE_SALIDA_FALLIDA;
  return alcance === 'global' ? MENSAJE_SALIDA_GLOBAL_PARCIAL : '';
}

/**
 * Mi cuenta (`/mi-cuenta`, DA-18, DA-76, AC-09). Lee la sesión que ya exista y nunca llama a `asegurarSesion()` ni a
 * Auth al abrirse; no tiene formularios de código.
 * - `sin_sesion`: enlaces a `/ingresar` y `/crear-cuenta` (la cuenta es opcional).
 * - `anonima`: `qx-invitacion-cuenta`. `pendiente_confirmacion`: enlace para terminar de crear la cuenta en
 *   `/crear-cuenta`, que reanuda en el código.
 * - `con_correo` / `personal`: correo enmascarado, `qx-cambiar-contrasena`, «Cerrar sesión» (solo este dispositivo,
 *   `SalidaSesionService.cerrarSesion('local')`) y «Cerrar sesión en todos los dispositivos» (`global`, solo tras
 *   confirmarlo en `qx-dialogo-confirmacion`), y cómo pedir la eliminación de la cuenta. El personal ve además «Ir al
 *   backoffice» (`qx-boton-backoffice`). Si Auth avisó que la contraseña es débil, sugiere cambiarla. Si el cierre
 *   falla, el aviso dice lo que de verdad quedó cerrado (`avisoSalidaFallida`).
 * Nunca muestra score, señales, pesos, umbrales ni payload de custodia.
 */
@Component({
  selector: 'qx-mi-cuenta',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AvisoComponent, BotonBackofficeComponent, BotonComponent, CambiarContrasenaComponent, EsqueletoComponent, InvitacionCuentaComponent],
  template: `
    <section class="qx-container-narrow pantalla" data-testid="pantalla-mi-cuenta">
      <h1>Mi cuenta</h1>

      @if (sesion.cargando()) {
        <qx-esqueleto [lineas]="3" alto="20px" />
      } @else {
        <p class="estado" role="status" data-testid="estado-cuenta" [attr.data-estado]="estado()">{{ descripcion() }}</p>

        @if (!supabase.configurado) {
          <qx-aviso tono="danger" titulo="Sin conexión configurada" testid="aviso-sin-configurar">
            El acceso con cuenta no está disponible en esta instalación (ACC-CONFIG).
          </qx-aviso>
        }

        @if (confirmado()) {
          <qx-aviso tono="success" testid="aviso-correo-confirmado">{{ mensajeConfirmado }}</qx-aviso>
        }

        @switch (estado()) {
          @case ('sin_sesion') {
            <div class="acceso">
              <a routerLink="/ingresar" [queryParams]="volverAqui" class="accion principal" data-testid="lnk-ingresar-mi-cuenta">Iniciar sesión</a>
              <a routerLink="/crear-cuenta" [queryParams]="volverAqui" class="accion secundaria" data-testid="lnk-crear-cuenta-mi-cuenta">Crear cuenta</a>
            </div>
            <p class="nota">Puedes reportar sin cuenta; tus reportes quedan en este teléfono.</p>
          }
          @case ('anonima') {
            <qx-invitacion-cuenta [volver]="'/mi-cuenta'" />
          }
          @case ('pendiente_confirmacion') {
            <p class="detalle" data-testid="correo-pendiente-cuenta">Te falta confirmar {{ correoEnmascarado() }}.</p>
            <a routerLink="/crear-cuenta" [queryParams]="volverAqui" class="accion principal" data-testid="lnk-continuar-alta-mi-cuenta">
              Terminar de crear mi cuenta
            </a>
          }
          @default {
            <p class="detalle">Correo: <strong data-testid="correo-cuenta">{{ correoEnmascarado() }}</strong></p>
            @if (estado() === 'personal') {
              <div class="personal">
                <p class="texto">Tu cuenta es del equipo de validación.</p>
                <qx-boton-backoffice />
              </div>
            }
            @if (sesion.contrasenaDebil()) {
              <qx-aviso tono="warning" titulo="Te recomendamos cambiar tu contraseña" testid="aviso-contrasena-debil-cuenta">
                Tu contraseña no cumple la política de seguridad actual. Cámbiala aquí abajo.
              </qx-aviso>
            }
            <qx-cambiar-contrasena />

            <section class="bloque" aria-labelledby="titulo-sesiones-cuenta">
              <h2 id="titulo-sesiones-cuenta">Sesiones</h2>
              <p class="texto">«Cerrar sesión» cierra solo la de este dispositivo. Si perdiste un teléfono o crees que alguien entró a tu cuenta, cierra la sesión en todos.</p>
              <div class="acciones-cuenta">
                <qx-boton variante="secundaria" testid="btn-cerrar-sesion-cuenta" [ocupado]="saliendo() === 'local'" [deshabilitado]="saliendo() !== null" (pulsado)="cerrarSesion()">
                  Cerrar sesión
                </qx-boton>
                <qx-boton variante="fantasma" testid="btn-cerrar-sesion-todos" [ocupado]="saliendo() === 'global'" [deshabilitado]="saliendo() !== null" (pulsado)="cerrarEnTodos()">
                  Cerrar sesión en todos los dispositivos
                </qx-boton>
              </div>
            </section>

            <section class="bloque" aria-labelledby="titulo-eliminar-cuenta" data-testid="eliminar-cuenta">
              <h2 id="titulo-eliminar-cuenta">Eliminar tu cuenta</h2>
              <p class="texto">
                Escríbenos desde el correo de tu cuenta por los canales de <a routerLink="/contacto">Atención a la ciudadanía</a> y la suprimimos con
                tus datos personales. La huella de las fotos y la cadena de custodia se conservan sin tu correo para que los expedientes sigan
                siendo verificables. Más detalles en la <a routerLink="/privacidad/politica">Política de tratamiento de datos personales</a>.
              </p>
            </section>
          }
        }

        @if (avisoSalida()) {
          <p class="aviso-salida" role="status" data-testid="aviso-salida-cuenta">{{ avisoSalida() }}</p>
        }
      }

      <nav class="acciones" aria-label="Accesos de la cuenta">
        <a routerLink="/mis-reportes" data-testid="lnk-mis-reportes-cuenta">Ir a mis reportes</a>
        <a routerLink="/" data-testid="lnk-inicio-cuenta">Volver al inicio</a>
      </nav>
    </section>
  `,
  styles: `
    .pantalla { display: flex; flex-direction: column; gap: var(--qx-space-4); }
    h1, h2 { margin: 0; }
    h2 { font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    p { margin: 0; }
    .nota { color: var(--qx-text-muted); font-size: var(--qx-size-sm); }
    .texto { color: var(--qx-text-body); }
    .estado { padding: var(--qx-space-3); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .acceso, .acciones-cuenta { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .accion {
      display: inline-flex; align-items: center; justify-content: center; align-self: flex-start; min-height: var(--qx-tap-min);
      padding: 0 var(--qx-space-5); border-radius: var(--qx-radius); font-weight: var(--qx-weight-bold); text-decoration: none;
    }
    .principal { background: var(--qx-btn-bg); color: var(--qx-btn-fg); }
    .secundaria { border: 1px solid var(--qx-border); background: var(--qx-bg); color: var(--qx-text-link); }
    .personal { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-3); }
    .bloque { display: flex; flex-direction: column; gap: var(--qx-space-2); padding-top: var(--qx-space-4); border-top: 1px solid var(--qx-border-soft); }
    .aviso-salida { color: var(--qx-warning); }
    .acciones { display: flex; gap: var(--qx-space-4); flex-wrap: wrap; }
    .acciones a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
  `,
})
export class MiCuentaComponent {
  protected readonly sesion = inject(SesionService);
  protected readonly supabase = inject(SupabaseService);
  private readonly salida = inject(SalidaSesionService);
  private readonly dialog = inject(Dialog);

  protected readonly volverAqui = { volver: '/mi-cuenta' };
  protected readonly estado = computed(() => estadoCuenta(this.sesion.usuario(), this.sesion.rol()));
  protected readonly descripcion = computed(() => DESCRIPCION_CUENTA[this.estado()]);
  protected readonly correoEnmascarado = computed(() => enmascararCorreo(this.sesion.usuario()?.email || this.sesion.usuario()?.new_email));

  protected readonly saliendo = signal<AlcanceCierre | null>(null);
  protected readonly avisoSalida = signal('');
  protected readonly confirmado = signal(false);
  protected readonly mensajeConfirmado = MENSAJE_CORREO_CONFIRMADO;

  constructor() {
    // La conversión confirmada en otra pestaña llega por el almacenamiento: la pantalla lo dice.
    alTransitarCuenta(this.sesion, (transicion: TransicionCuenta) => {
      if (transicion === 'correo_confirmado') this.confirmado.set(true);
    });
  }

  protected async cerrarSesion(): Promise<void> {
    await this.salir('local');
  }

  /** `global` solo tras confirmarlo: cierra la sesión en todos los dispositivos (AC-09 E9.3). */
  protected async cerrarEnTodos(): Promise<void> {
    if (this.saliendo()) return;
    const confirmado = await abrirConfirmacion(this.dialog, {
      titulo: '¿Cerrar sesión en todos los dispositivos?',
      descripcion:
        'Se cerrará tu sesión en este dispositivo y en cualquier otro donde hayas entrado con tu cuenta. Para volver a entrar necesitarás tu correo y tu contraseña.',
      textoConfirmar: 'Cerrar en todos',
      textoCancelar: 'Cancelar',
    });
    if (confirmado) await this.salir('global');
  }

  private async salir(alcance: AlcanceCierre): Promise<void> {
    if (this.saliendo()) return;
    this.saliendo.set(alcance);
    this.avisoSalida.set('');
    try {
      const resultado = await this.salida.cerrarSesion(alcance);
      if (resultado === 'ocupada') this.avisoSalida.set(MENSAJE_SALIDA_OCUPADA);
    } catch {
      // auth-js pudo cerrar ya la sesión local (SIGNED_OUT) aunque Auth fallara: el aviso sigue a lo que quedó.
      this.avisoSalida.set(avisoSalidaFallida(alcance, this.sesion.tieneSesion()));
    } finally {
      this.saliendo.set(null);
    }
  }
}
