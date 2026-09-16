import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { CaptchaComponent, pedidorCaptcha } from '../../compartido/captcha/captcha.component';
import { SesionService } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { correoValido } from '../acceso/acceso.logica';
import { ALMACEN_COLA, crearAlmacenCola } from '../captura/servicios/almacen-cola';
import { MENSAJE_SALIDA_OCUPADA, SalidaSesionService } from '../captura/servicios/salida-sesion.service';
import { VincularCorreoComponent } from '../seguimiento/vincular-correo.component';
import {
  DESCRIPCION_CUENTA,
  MENSAJE_ACCESO_CIUDADANO,
  MENSAJE_CORREO_CONFIRMADO,
  enmascararCorreo,
  errorDeEnlace,
  estadoCuenta,
  resultadoAcceso,
  traeSesionEnlace,
  type ErrorCuentaHumano,
  type TransicionCuenta,
} from './cuenta.logica';
import { FormCodigoComponent } from './form-codigo.component';
import { alTransitarCuenta } from './transicion-cuenta';

const RUTA_MIS_REPORTES = '/mis-reportes';

/**
 * Mi cuenta (`/mi-cuenta`, DA-18). Lee la sesión que ya exista y nunca llama a `asegurarSesion()`.
 * - `sin_sesion`: entrar con correo (enlace y código de 6 dígitos, `shouldCreateUser: false`); mensajes neutros (E7.3).
 * - `anonima`: vincular correo (`qx-vincular-correo`) o entrar con un correo que ya guarda reportes; si la cola tiene
 *   envíos de este `uid`, avisa y exige la casilla antes de reemplazar la sesión.
 * - `pendiente_confirmacion`: código `email_change` para el correo recién vinculado.
 * - `con_correo` / `personal`: correo enmascarado, cerrar sesión por `SalidaSesionService`, enlace al backoffice.
 * El éxito de un código se detecta por la transición de la sesión (`alTransitarCuenta`), no por el output del
 * formulario: `verificarCodigo` cambia `usuario()` antes de resolver y ese cambio retira el formulario de la pantalla.
 * El enlace mágico vuelve aquí (`#access_token=…`, flujo implícito): con la sesión creada sigue a «Mis reportes».
 * No muestra score, señales, pesos, umbrales ni payload de custodia.
 */
@Component({
  selector: 'qx-mi-cuenta',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AvisoComponent, BotonComponent, CaptchaComponent, EsqueletoComponent, FormCodigoComponent, VincularCorreoComponent],
  template: `
    <section class="qx-container-narrow pantalla" data-testid="pantalla-mi-cuenta">
      <h1>Mi cuenta</h1>
      <p class="intro">
        Tus reportes se guardan con la sesión de este dispositivo. Vincular un correo permite volver a verlos desde otro dispositivo
        o después de borrar los datos del navegador.
      </p>

      @if (sesion.cargando()) {
        <qx-esqueleto [lineas]="3" alto="20px" />
      } @else {
        <p class="estado" role="status" data-testid="estado-cuenta" [attr.data-estado]="estado()">{{ descripcion() }}</p>

        @if (!supabase.configurado) {
          <qx-aviso tono="danger" titulo="Sin conexión configurada" testid="aviso-sin-configurar">
            Esta instalación no tiene Supabase configurado (ACC-CONFIG).
          </qx-aviso>
        }

        @if (errorEnlace(); as e) {
          <qx-aviso tono="warning" titulo="El enlace no sirvió" testid="aviso-enlace-cuenta">{{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span></qx-aviso>
        }

        @switch (estado()) {
          @case ('anonima') {
            <qx-vincular-correo />
            @if (pendientes() > 0) {
              <qx-aviso tono="warning" titulo="Tienes envíos pendientes en este teléfono" testid="aviso-pendientes-cuenta">
                <p class="texto-aviso">
                  Hay {{ pendientes() }} {{ pendientes() === 1 ? 'reporte pendiente' : 'reportes pendientes' }} de envío ligados a esta sesión.
                  Se enviarán solos cuando haya conexión. Si entras con un correo, esta sesión se reemplaza y esos envíos no podrán completarse.
                </p>
                <label class="casilla" for="chk-pendientes-cuenta">
                  <input id="chk-pendientes-cuenta" type="checkbox" [checked]="confirmaPendientes()" (change)="confirmaPendientes.set(marcado($event))" data-testid="chk-pendientes-cuenta" />
                  Entiendo: entrar con un correo reemplaza esta sesión
                </label>
              </qx-aviso>
            }
            @if (!entrarConCorreo()) {
              <button type="button" class="enlace" data-testid="lnk-entrar-con-correo" (click)="pedirEntrar()">¿Ya guardaste tus reportes con un correo? Entra con él</button>
            }
          }
          @case ('pendiente_confirmacion') {
            <p class="detalle" data-testid="correo-pendiente-cuenta">Te enviamos un enlace y un código a <strong>{{ correoEnmascarado() }}</strong>.</p>
            <qx-form-codigo [correo]="correoPendiente()" tipo="email_change" />
          }
          @case ('con_correo') {
            @if (confirmado()) {
              <qx-aviso tono="success" testid="aviso-correo-confirmado">{{ mensajeConfirmado }}</qx-aviso>
            }
            <p class="detalle">Correo: <strong data-testid="correo-cuenta">{{ correoEnmascarado() }}</strong></p>
            <qx-boton variante="secundaria" testid="btn-cerrar-sesion-cuenta" [ocupado]="saliendo()" (pulsado)="cerrarSesion()">Cerrar sesión</qx-boton>
          }
          @case ('personal') {
            <p class="detalle">Correo: <strong data-testid="correo-cuenta">{{ correoEnmascarado() }}</strong></p>
            <div class="acciones-cuenta">
              <a routerLink="/backoffice" class="cta" data-testid="lnk-backoffice-cuenta">Ir al backoffice</a>
              <qx-boton variante="secundaria" testid="btn-cerrar-sesion-cuenta" [ocupado]="saliendo()" (pulsado)="cerrarSesion()">Cerrar sesión</qx-boton>
            </div>
          }
        }

        @if (avisoSalida()) {
          <p class="aviso-salida" role="status" data-testid="aviso-salida-cuenta">{{ avisoSalida() }}</p>
        }

        @if (mostrarEntrar()) {
          <form class="formulario" novalidate data-testid="form-entrar-cuenta" (submit)="enviarAcceso($event)" aria-labelledby="titulo-entrar-cuenta">
            <h2 id="titulo-entrar-cuenta">Entrar con tu correo</h2>
            <p class="ayuda">Te enviaremos un enlace y un código de 6 dígitos. No necesitas contraseña.</p>
            <div class="campo">
              <label for="correo-cuenta">Correo</label>
              <input
                #campoCorreo
                id="correo-cuenta"
                type="email"
                autocomplete="email"
                inputmode="email"
                required
                [value]="correo()"
                (input)="correo.set(valor($event))"
                aria-describedby="error-acceso-cuenta"
                data-testid="input-correo-cuenta"
              />
            </div>
            <qx-captcha />
            <p id="error-acceso-cuenta" class="error" aria-live="polite" data-testid="error-acceso-cuenta">
              @if (errorAcceso(); as e) {
                {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
              }
            </p>
            <qx-boton tipo="submit" testid="btn-enviar-acceso-cuenta" [ocupado]="enviando()" [deshabilitado]="bloqueado()">Enviarme el enlace y el código</qx-boton>
          </form>
          @if (enviadoA(); as destino) {
            <qx-aviso tono="info" testid="aviso-acceso-enviado">{{ mensajeEnviado() }}</qx-aviso>
            <qx-form-codigo [correo]="destino" tipo="email" [bloqueado]="bloqueado()" />
          }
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
    .intro, .ayuda, .detalle { margin: 0; }
    .intro, .ayuda { color: var(--qx-text-muted); }
    .estado { margin: 0; padding: var(--qx-space-3); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .formulario { display: flex; flex-direction: column; gap: var(--qx-space-3); padding: var(--qx-space-4); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); }
    .campo { display: flex; flex-direction: column; gap: var(--qx-space-1); }
    label { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    input[type='email'] {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border);
      border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text);
    }
    .error { margin: 0; min-height: 1.5em; color: var(--qx-danger); font-size: var(--qx-size-sm); }
    .codigo { font-family: var(--qx-font-mono); }
    .enlace { align-self: flex-start; min-height: var(--qx-tap-min); padding: 0; border: 0; background: transparent; color: var(--qx-text-link); font: var(--qx-weight-bold) var(--qx-size-body) / var(--qx-lh-body) var(--qx-font); text-align: left; cursor: pointer; text-decoration: underline; }
    .texto-aviso { margin: 0 0 var(--qx-space-2); font-size: var(--qx-size-sm); }
    .casilla { display: flex; align-items: center; gap: var(--qx-space-2); font-weight: var(--qx-weight-bold); min-height: var(--qx-tap-min); }
    .casilla input { width: 20px; height: 20px; }
    .acciones-cuenta { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-3); }
    .cta { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); padding: 0 var(--qx-space-5); border-radius: var(--qx-radius); background: var(--qx-btn-bg); color: var(--qx-btn-fg); font-weight: var(--qx-weight-bold); text-decoration: none; }
    .aviso-salida { margin: 0; color: var(--qx-warning); }
    .acciones { display: flex; gap: var(--qx-space-4); flex-wrap: wrap; }
    .acciones a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
  `,
})
export class MiCuentaComponent {
  protected readonly sesion = inject(SesionService);
  protected readonly supabase = inject(SupabaseService);
  private readonly salida = inject(SalidaSesionService);
  private readonly router = inject(Router);
  private readonly ruta = inject(ActivatedRoute);
  private readonly injector = inject(Injector);
  private readonly almacen = inject(ALMACEN_COLA, { optional: true });
  private readonly captcha = viewChild(CaptchaComponent);
  private readonly campoCorreo = viewChild<ElementRef<HTMLInputElement>>('campoCorreo');
  private readonly pedirToken = pedidorCaptcha(() => this.captcha());

  protected readonly estado = computed(() => estadoCuenta(this.sesion.usuario(), this.sesion.rol()));
  protected readonly descripcion = computed(() => DESCRIPCION_CUENTA[this.estado()]);
  protected readonly correoEnmascarado = computed(() => enmascararCorreo(this.sesion.usuario()?.email || this.sesion.usuario()?.new_email));
  protected readonly correoPendiente = computed(() => this.sesion.usuario()?.new_email ?? '');

  protected readonly entrarConCorreo = signal(false);
  protected readonly mostrarEntrar = computed(() => this.estado() === 'sin_sesion' || (this.estado() === 'anonima' && this.entrarConCorreo()));
  protected readonly correo = signal('');
  protected readonly enviando = signal(false);
  protected readonly errorAcceso = signal<ErrorCuentaHumano | null>(null);
  protected readonly enviadoA = signal<string | null>(null);
  protected readonly mensajeEnviado = signal(MENSAJE_ACCESO_CIUDADANO);

  protected readonly pendientes = signal(0);
  protected readonly confirmaPendientes = signal(false);
  protected readonly bloqueado = computed(
    () => !this.supabase.configurado || (this.estado() === 'anonima' && this.pendientes() > 0 && !this.confirmaPendientes()),
  );

  protected readonly saliendo = signal(false);
  protected readonly avisoSalida = signal('');
  protected readonly confirmado = signal(false);
  protected readonly mensajeConfirmado = MENSAJE_CORREO_CONFIRMADO;
  protected readonly errorEnlace = signal<ErrorCuentaHumano | null>(null);

  constructor() {
    void this.alAbrir();
    alTransitarCuenta(this.sesion, (transicion) => this.alTransitar(transicion));
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  protected marcado(evento: Event): boolean {
    return (evento.target as HTMLInputElement).checked;
  }

  protected pedirEntrar(): void {
    this.entrarConCorreo.set(true);
    afterNextRender(() => this.campoCorreo()?.nativeElement.focus(), { injector: this.injector });
  }

  protected async enviarAcceso(evento: Event): Promise<void> {
    evento.preventDefault();
    if (this.enviando() || this.bloqueado()) return;
    const email = this.correo().trim();
    if (!correoValido(email)) {
      this.errorAcceso.set({ codigo: 'ACC-DATOS', mensaje: 'Escribe un correo válido para recibir el enlace y el código.' });
      return;
    }
    this.enviando.set(true);
    this.errorAcceso.set(null);
    this.enviadoA.set(null);
    try {
      const token = await this.pedirToken('otp');
      await this.sesion.entrarConEnlace(email, `${globalThis.location.origin}/mi-cuenta`, token);
      this.mostrarEnviado(email, MENSAJE_ACCESO_CIUDADANO);
    } catch (e) {
      const resultado = resultadoAcceso(e);
      if (resultado.tipo === 'enviado') this.mostrarEnviado(email, resultado.mensaje);
      else this.errorAcceso.set({ codigo: resultado.codigo, mensaje: resultado.mensaje });
    } finally {
      this.enviando.set(false);
    }
  }

  /**
   * La sesión pasó a una cuenta con correo desde un estado sin ella:
   * - `correo_confirmado` (anónima o pendiente de confirmación → con correo, mismo `uid`): el correo vinculado quedó
   *   confirmado (código `email_change`, aquí o en `qx-vincular-correo`);
   * - `entro_con_cuenta` con el formulario de entrar en uso (`enviadoA`): la persona entró con su cuenta (código
   *   `email` o enlace en otra pestaña) y sigue a «Mis reportes».
   * `con_correo` → `personal` (el rol llega después) no es una transición.
   */
  private alTransitar(transicion: TransicionCuenta): void {
    if (transicion === 'correo_confirmado') this.confirmado.set(true);
    else if (this.enviadoA() !== null) void this.router.navigateByUrl(RUTA_MIS_REPORTES);
  }

  protected async cerrarSesion(): Promise<void> {
    if (this.saliendo()) return;
    this.saliendo.set(true);
    this.avisoSalida.set('');
    try {
      const resultado = await this.salida.cerrarSesion();
      if (resultado === 'ocupada') this.avisoSalida.set(MENSAJE_SALIDA_OCUPADA);
    } catch {
      this.avisoSalida.set('No pudimos cerrar la sesión. Inténtalo de nuevo.');
    } finally {
      this.saliendo.set(false);
    }
  }

  private mostrarEnviado(email: string, mensaje: string): void {
    this.mensajeEnviado.set(mensaje);
    this.enviadoA.set(email);
  }

  /**
   * Al abrir: si se vuelve de un enlace (`#access_token=…` o `#error=…`), espera a que Auth lo procese
   * (`listo()`), limpia el fragmento y, con la sesión de la cuenta ya creada, sigue a «Mis reportes».
   * Después cuenta los envíos pendientes de la sesión anónima. Nunca crea una sesión.
   */
  private async alAbrir(): Promise<void> {
    const fragmentoRuta = this.ruta.snapshot.fragment;
    const hash = fragmentoRuta ? `#${fragmentoRuta}` : (globalThis.location?.hash ?? '');
    const errorEnlace = errorDeEnlace(hash);
    const traeSesion = traeSesionEnlace(hash);
    this.errorEnlace.set(errorEnlace);
    await this.sesion.listo();
    if ((errorEnlace || traeSesion) && globalThis.location?.hash) {
      globalThis.history.replaceState(globalThis.history.state, '', `${globalThis.location.pathname}${globalThis.location.search}`);
    }
    if (traeSesion && this.sesion.tieneSesion() && !this.sesion.esAnonimo()) {
      await this.router.navigateByUrl(RUTA_MIS_REPORTES, { replaceUrl: true });
      return;
    }
    await this.contarPendientes();
  }

  private async contarPendientes(): Promise<void> {
    const uid = this.sesion.uid();
    if (this.estado() !== 'anonima' || !uid) return;
    try {
      const almacen = this.almacen ?? crearAlmacenCola();
      this.pendientes.set((await almacen.listar()).filter((e) => e.uid === uid).length);
    } catch {
      this.pendientes.set(0);
    }
  }
}
