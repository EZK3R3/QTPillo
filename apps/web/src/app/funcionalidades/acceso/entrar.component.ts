import { ChangeDetectionStrategy, Component, computed, inject, input, signal, viewChild, type ElementRef } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { CaptchaComponent, pedidorCaptcha } from '../../compartido/captcha/captcha.component';
import { SesionService } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import type { Superficie } from '../../compartido/superficie/superficie';
import { SUPERFICIE, URL_PORTAL } from '../../compartido/superficie/superficie-activa';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { IsologoComponent } from '../../compartido/ui/isologo.component';
import { ALMACEN_COLA, crearAlmacenCola } from '../captura/servicios/almacen-cola';
import { CampoContrasenaComponent } from '../credenciales/campo-contrasena.component';
import {
  MENSAJE_CONTRASENA_VACIA,
  errorCredenciales,
  redireccionCorreo,
  resultadoEnvioNeutro,
  traducirErrorEntrada,
  type ErrorCredencialesHumano,
} from '../credenciales/credenciales.logica';
import { ERROR_TRASPASO, MENSAJE_ENLACE_ENVIADO, correoValido, destinoSeguro } from './acceso.logica';

/** ACC-DATOS bajo el correo al entrar con contraseña y al pedir el enlace (sin llamar a Auth). */
export const MENSAJE_CORREO_ENTRAR = 'Escribe un correo válido, por ejemplo nombre@dominio.com.';

/**
 * Error de `entrarConContrasena` en `/entrar` (DA-76): el mapa común de `traducirErrorEntrada`, salvo `ACC-CONFIRMAR`.
 * `/entrar` no confirma correos con código (eso vive en `/ingresar`, del portal), así que un correo sin confirmar recibe
 * el mismo `ACC-CREDENCIALES` neutro que una contraseña errónea o una cuenta inexistente; «¿Olvidaste tu contraseña?»
 * es la salida (la recuperación también confirma el correo).
 */
export function errorEntradaPersonal(error: unknown): ErrorCredencialesHumano {
  const traducido = traducirErrorEntrada(error);
  return traducido.codigo === 'ACC-CONFIRMAR' ? errorCredenciales('ACC-CREDENCIALES') : traducido;
}

/**
 * Error de «Enviarme un enlace» en `/entrar` (A-07, AC-12): `null` = el mismo aviso neutro de «enviado»
 * (`MENSAJE_ENLACE_ENVIADO`); si no, el error que la pantalla dice. El enlace solo sale hacia cuentas existentes
 * (`shouldCreateUser: false`), como la recuperación, así que sigue su misma política (`resultadoEnvioNeutro`): Auth
 * responde 422 a un correo sin cuenta y solo con una cuenta llega a enviar, donde aplica su límite (429, también el
 * de 60 s por correo) o falla el envío (5xx); decir cualquiera de esas respuestas revelaría que la cuenta existe. Solo
 * se dicen los errores que no dependen de la cuenta: sin conexión, CAPTCHA, datos y configuración.
 */
export function errorEnlaceEntrar(error: unknown): ErrorCredencialesHumano | null {
  const resultado = resultadoEnvioNeutro(error, 'recuperacion');
  return resultado.tipo === 'enviado' ? null : { codigo: resultado.codigo, mensaje: resultado.mensaje };
}

/**
 * «¿Eres ciudadano? Ir al portal»: `/ingresar` del portal. En la superficie `backoffice`, en `PUBLIC_PORTAL_URL` (sin esa
 * variable no hay enlace); en `todo`, la ruta de la misma app.
 */
export function enlacePortalEntrar(superficie: Superficie, portalUrl: string): { readonly externo: boolean; readonly url: string } | null {
  if (superficie !== 'backoffice') return { externo: false, url: '/ingresar' };
  return portalUrl ? { externo: true, url: `${portalUrl}/ingresar` } : null;
}

/**
 * Entrada del personal (validador/administrador) con la misma cuenta de correo y contraseña de la ciudadanía (DA-76):
 * contraseña (`qx-campo-contrasena` con «Mostrar» y el aviso de Bloq Mayús) o enlace mágico solo para cuentas
 * existentes, cuyo `RedirectTo` es el origen desnudo (`redireccionCorreo(location.origin)`; la plantilla del correo lo
 * lleva a `/confirmar-correo`). Los mensajes no revelan si el correo existe: `ACC-CREDENCIALES` con la contraseña y
 * el mismo aviso de «enviado» con el enlace, también ante el límite o un fallo del envío (`errorEnlaceEntrar`).
 * «¿Olvidaste tu contraseña?» lleva a `/recuperar-contrasena` de la misma superficie y «¿Eres ciudadano? Ir al portal»,
 * al `/ingresar` del portal (`enlacePortalEntrar`). Si en el dispositivo hay una sesión anónima (ciudadano), avisa —con
 * el número de envíos en cola si se puede leer— y exige confirmación antes de reemplazarla. Con el CAPTCHA activo
 * (DA-19) pide un token `contrasena` u `otp` antes de llamar a Auth; sin clave no hay widget ni token.
 *
 * Traspaso desde el portal (DA-40): mientras `SesionService` aplica el fragmento capturado en el arranque la pantalla
 * muestra «Abriendo el backoffice…» (`role="status"`) y, con la sesión aplicada, sigue a `volver`. Si el traspaso se
 * rechaza, ACC-TRASPASO con «Entrar de nuevo» (lleva el foco al correo) y «Volver al portal». Si el navegador ya tenía
 * la sesión de otra cuenta, el fragmento no se aplica solo: «Vas a entrar como …» pide elegir entre entrar con la cuenta
 * del traspaso (`confirmarTraspaso`, y después sigue a `volver`) o seguir con la sesión abierta (`rechazarTraspaso`).
 */
@Component({
  selector: 'qx-entrar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, BotonComponent, CampoContrasenaComponent, CaptchaComponent, IsologoComponent, RouterLink],
  template: `
    @if (abriendo()) {
      <section class="qx-container-narrow abriendo" data-testid="pantalla-entrar" [attr.data-traspaso]="sesion.traspaso()">
        <div class="tarjeta" role="status" aria-live="polite" data-testid="estado-traspaso" [attr.data-estado]="sesion.traspaso()">
          <qx-isologo variante="marca" [tamano]="48" etiqueta="" />
          <h1>Abriendo el backoffice…</h1>
          <p class="intro">Continuamos con la sesión que abriste en el portal. No cierres esta pestaña.</p>
          <div class="progreso" aria-hidden="true"><span></span></div>
        </div>
      </section>
    } @else {
    <section class="qx-container-narrow pantalla" data-testid="pantalla-entrar" [attr.data-traspaso]="sesion.traspaso()">
      <h1>Entrar al backoffice</h1>
      <p class="intro">Acceso para el personal de validación y administración. Para reportar una infracción no necesitas cuenta.</p>

      @if (inactividad() === '1' && !sesion.tieneSesion()) {
        <qx-aviso tono="info" titulo="Cerramos tu sesión por inactividad" testid="aviso-cierre-inactividad">
          Tras 30 minutos sin actividad cerramos la sesión del personal para proteger los datos de los expedientes. Vuelve a
          entrar para seguir.
        </qx-aviso>
      }

      @if (sesion.traspaso() === 'confirmar' && sesion.conflictoTraspaso(); as conflicto) {
        <qx-aviso tono="warning" titulo="Vas a cambiar de cuenta" testid="aviso-traspaso-confirmar">
          <p class="texto-aviso">
            Vas a entrar como <strong data-testid="traspaso-cuenta-entrante">{{ conflicto.entrante }}</strong>. En este navegador ya
            hay una sesión abierta de <strong data-testid="traspaso-cuenta-actual">{{ conflicto.actual }}</strong>, que se cerrará.
            Si no abriste el backoffice desde el portal hace un momento, no continúes.
          </p>
          <div class="acciones">
            <qx-boton testid="btn-confirmar-traspaso" [ocupado]="confirmandoTraspaso()" (pulsado)="confirmarTraspaso()">
              Entrar como {{ conflicto.entrante }}
            </qx-boton>
            <qx-boton variante="secundaria" testid="btn-rechazar-traspaso" [deshabilitado]="confirmandoTraspaso()" (pulsado)="rechazarTraspaso()">
              Seguir como {{ conflicto.actual }}
            </qx-boton>
          </div>
        </qx-aviso>
      }

      @if (sesion.traspaso() === 'rechazado' && !traspasoDescartado()) {
        <qx-aviso tono="danger" titulo="No pudimos continuar desde el portal" testid="aviso-traspaso-rechazado">
          <p class="texto-aviso">{{ errorTraspaso.mensaje }} <span class="codigo">({{ errorTraspaso.codigo }})</span></p>
          <div class="acciones">
            <qx-boton variante="secundaria" testid="btn-entrar-de-nuevo" (pulsado)="entrarDeNuevo()">Entrar de nuevo</qx-boton>
            @if (portalUrl) {
              <a class="enlace-accion" [href]="portalUrl" data-testid="lnk-volver-portal">Volver al portal</a>
            } @else if (superficie !== 'backoffice') {
              <a class="enlace-accion" routerLink="/" data-testid="lnk-volver-portal">Volver al portal</a>
            }
          </div>
        </qx-aviso>
      }

      @if (yaDentro() && sesion.traspaso() !== 'confirmar') {
        <qx-aviso tono="success" titulo="Ya tienes una sesión del personal" testid="aviso-ya-dentro">
          <a [routerLink]="destino()">Continuar</a>
        </qx-aviso>
      }

      @if (anonima()) {
        <qx-aviso tono="warning" titulo="Esta sesión anónima se reemplazará" testid="aviso-sesion-anonima">
          <p class="texto-aviso">
            En este dispositivo hay una sesión anónima de reporte.
            @if (pendientes() !== null && pendientes()! > 0) {
              Tiene {{ pendientes() }} {{ pendientes() === 1 ? 'reporte pendiente' : 'reportes pendientes' }} de envío:
            }
            si entras con una cuenta del personal, los envíos pendientes de esa sesión no podrán completarse. Envíalos antes de continuar.
          </p>
          <label class="casilla" for="chk-reemplazar">
            <input id="chk-reemplazar" type="checkbox" [checked]="confirmaReemplazo()" (change)="confirmaReemplazo.set(marcado($event))" data-testid="chk-reemplazar-anonima" />
            Entiendo: reemplazar la sesión anónima
          </label>
        </qx-aviso>
      }

      @if (!supabase.configurado) {
        <qx-aviso tono="danger" titulo="Sin conexión configurada" testid="aviso-sin-configurar">
          Esta instalación no tiene Supabase configurado (ACC-CONFIG).
        </qx-aviso>
      }

      <form class="formulario" novalidate (submit)="entrar($event)" data-testid="form-entrar">
        <div class="campo">
          <label for="correo">Correo</label>
          <input
            #correoInput
            id="correo"
            type="email"
            autocomplete="username"
            inputmode="email"
            autocapitalize="off"
            spellcheck="false"
            required
            [value]="correo()"
            (input)="correo.set(valor($event))"
            [attr.aria-invalid]="errorCorreo() ? 'true' : null"
            [attr.aria-describedby]="errorCorreo() ? 'error-correo-entrar' : null"
            data-testid="input-correo"
          />
          @if (errorCorreo(); as e) {
            <p id="error-correo-entrar" class="error-campo" data-testid="error-correo-entrar">{{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span></p>
          }
        </div>
        <qx-campo-contrasena #campoContrasena id="entrar" etiqueta="Contraseña" modo="actual" [error]="errorContrasena()" [(valor)]="contrasena" />
        <qx-captcha />
        <p class="error" aria-live="polite" data-testid="error-acceso">
          @if (error(); as e) {
            {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
          }
        </p>
        <div class="acciones">
          <qx-boton tipo="submit" testid="btn-entrar" [ocupado]="enviando() === 'contrasena'" [deshabilitado]="bloqueado()">Entrar</qx-boton>
          <qx-boton variante="secundaria" testid="btn-enlace" [ocupado]="enviando() === 'enlace'" [deshabilitado]="bloqueado()" (pulsado)="enviarEnlace()">
            Enviarme un enlace
          </qx-boton>
        </div>
      </form>

      @if (enlaceEnviado()) {
        <qx-aviso tono="info" testid="aviso-enlace-enviado">{{ mensajeEnlace }}</qx-aviso>
      }

      <nav class="enlaces" aria-label="Otras opciones de acceso">
        <a routerLink="/recuperar-contrasena" data-testid="lnk-recuperar-entrar">¿Olvidaste tu contraseña?</a>
        @if (enlacePortal; as portal) {
          <p>
            ¿Eres ciudadano?
            @if (portal.externo) {
              <a [href]="portal.url" data-testid="lnk-portal-entrar">Ir al portal</a>
            } @else {
              <a [routerLink]="portal.url" data-testid="lnk-portal-entrar">Ir al portal</a>
            }
          </p>
        }
      </nav>
    </section>
    }
  `,
  styles: `
    .pantalla { display: flex; flex-direction: column; gap: var(--qx-space-4); max-width: 32rem; }
    h1 { margin: 0; }
    .intro { margin: 0; color: var(--qx-text-muted); }
    .formulario { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    .campo { display: flex; flex-direction: column; gap: var(--qx-space-1); }
    label { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    input[type='email'] {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border);
      border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text);
    }
    input[aria-invalid='true'] { border-color: var(--qx-danger); }
    .error { margin: 0; min-height: 1.5em; color: var(--qx-danger); font-size: var(--qx-size-sm); }
    .error-campo { margin: 0; color: var(--qx-danger); font-size: var(--qx-size-sm); }
    .codigo { font-family: var(--qx-font-mono); }
    .acciones { display: flex; gap: var(--qx-space-2); flex-wrap: wrap; }
    .texto-aviso { margin: 0 0 var(--qx-space-2); font-size: var(--qx-size-sm); }
    .casilla { display: flex; align-items: center; gap: var(--qx-space-2); font-weight: var(--qx-weight-bold); min-height: var(--qx-tap-min); }
    .casilla input { width: 20px; height: 20px; }
    .enlace-accion { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); font-weight: var(--qx-weight-bold); }
    .enlaces { display: flex; flex-direction: column; gap: var(--qx-space-1); }
    .enlaces p { margin: 0; }
    .enlaces a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
    .abriendo { display: grid; place-items: center; min-height: 50dvh; }
    .tarjeta {
      display: flex; flex-direction: column; align-items: center; gap: var(--qx-space-3); text-align: center;
      padding: var(--qx-space-6); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg);
    }
    .progreso { width: 12rem; height: 4px; border-radius: 2px; background: var(--qx-bg-subtle); overflow: hidden; }
    .progreso span { display: block; width: 40%; height: 100%; background: var(--qx-dark); animation: avance 1.2s ease-in-out infinite; }
    @keyframes avance { from { transform: translateX(-100%); } to { transform: translateX(250%); } }
    @media (prefers-reduced-motion: reduce) { .progreso span { animation: none; width: 100%; } }
  `,
})
export class EntrarComponent {
  /** Query param `volver`, validado con `destinoSeguro`. */
  readonly volver = input<string | undefined>();
  /** `?inactividad=1`: la sesión se cerró por inactividad (`CierreInactividadService`); se dice por qué. */
  readonly inactividad = input<string | undefined>();

  protected readonly supabase = inject(SupabaseService);
  protected readonly sesion = inject(SesionService);
  protected readonly superficie = inject(SUPERFICIE);
  protected readonly portalUrl = inject(URL_PORTAL);
  private readonly router = inject(Router);
  private readonly almacen = inject(ALMACEN_COLA, { optional: true });
  private readonly captcha = viewChild(CaptchaComponent);
  private readonly correoInput = viewChild<ElementRef<HTMLInputElement>>('correoInput');
  private readonly campoContrasena = viewChild<CampoContrasenaComponent>('campoContrasena');
  private readonly pedirToken = pedidorCaptcha(() => this.captcha());

  protected readonly mensajeEnlace = MENSAJE_ENLACE_ENVIADO;
  protected readonly errorTraspaso = ERROR_TRASPASO;
  /** «¿Eres ciudadano? Ir al portal»; `null` en la superficie `backoffice` sin `PUBLIC_PORTAL_URL`. */
  protected readonly enlacePortal = enlacePortalEntrar(this.superficie, this.portalUrl);
  protected readonly traspasoDescartado = signal(false);
  protected readonly confirmandoTraspaso = signal(false);
  private readonly salio = signal(false);
  /** «Abriendo el backoffice…» mientras se aplica el traspaso y hasta salir hacia `volver`. */
  protected readonly abriendo = computed(() => this.sesion.traspaso() === 'aplicando' || (this.sesion.traspaso() === 'ok' && !this.salio()));
  protected readonly correo = signal('');
  /** La contraseña vive solo en memoria de la pantalla (`qx-campo-contrasena`), nunca en almacenamiento. */
  protected readonly contrasena = signal('');
  protected readonly enviando = signal<'contrasena' | 'enlace' | null>(null);
  /** Error bajo el formulario: el de la contraseña (`errorEntradaPersonal`) o el del enlace (`errorEnlaceEntrar`). */
  protected readonly error = signal<ErrorCredencialesHumano | null>(null);
  protected readonly errorCorreo = signal<ErrorCredencialesHumano | null>(null);
  protected readonly errorContrasena = signal<ErrorCredencialesHumano | null>(null);
  protected readonly enlaceEnviado = signal(false);
  protected readonly confirmaReemplazo = signal(false);
  protected readonly pendientes = signal<number | null>(null);

  protected readonly destino = computed(() => destinoSeguro(this.volver()));
  protected readonly anonima = computed(() => this.sesion.tieneSesion() && this.sesion.esAnonimo());
  protected readonly yaDentro = computed(() => this.sesion.tieneSesion() && !this.sesion.esAnonimo() && this.sesion.esBackoffice());
  protected readonly bloqueado = computed(() => !this.supabase.configurado || (this.anonima() && !this.confirmaReemplazo()));

  constructor() {
    void this.contarPendientes();
    void this.continuarTraspaso();
  }

  /** «Entrar de nuevo» tras un traspaso rechazado: cierra el aviso y lleva el foco al correo. */
  protected entrarDeNuevo(): void {
    this.traspasoDescartado.set(true);
    queueMicrotask(() => this.correoInput()?.nativeElement.focus());
  }

  /** «Entrar como …»: aplica el traspaso que reemplaza la sesión abierta y, con éxito, sigue a `volver`. */
  protected async confirmarTraspaso(): Promise<void> {
    if (this.confirmandoTraspaso()) return;
    this.confirmandoTraspaso.set(true);
    try {
      await this.sesion.confirmarTraspaso();
      await this.continuarTraspaso();
    } finally {
      this.confirmandoTraspaso.set(false);
    }
  }

  /** «Seguir como …»: se queda con la sesión abierta y descarta el traspaso. */
  protected rechazarTraspaso(): void {
    this.sesion.rechazarTraspaso();
  }

  /** Con el traspaso aplicado sigue a `volver` (validado); si el router no navega, muestra la pantalla de entrada. */
  private async continuarTraspaso(): Promise<void> {
    await this.sesion.listo();
    if (this.sesion.traspaso() !== 'ok') return;
    try {
      await this.router.navigateByUrl(this.destino());
    } finally {
      this.salio.set(true);
    }
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  protected marcado(evento: Event): boolean {
    return (evento.target as HTMLInputElement).checked;
  }

  protected async entrar(evento: Event): Promise<void> {
    evento.preventDefault();
    if (this.enviando() || this.bloqueado()) return;
    const email = this.correo().trim();
    this.error.set(null);
    this.errorCorreo.set(correoValido(email) ? null : { codigo: 'ACC-DATOS', mensaje: MENSAJE_CORREO_ENTRAR });
    this.errorContrasena.set(this.contrasena() ? null : { codigo: 'ACC-DATOS', mensaje: MENSAJE_CONTRASENA_VACIA });
    if (this.errorCorreo()) {
      this.correoInput()?.nativeElement.focus();
      return;
    }
    if (this.errorContrasena()) {
      this.campoContrasena()?.enfocar();
      return;
    }
    this.enviando.set('contrasena');
    try {
      const token = await this.pedirToken('contrasena');
      await this.sesion.entrarConContrasena(email, this.contrasena(), token);
      this.contrasena.set('');
      await this.router.navigateByUrl(this.destino());
    } catch (e) {
      const error = errorEntradaPersonal(e);
      this.error.set(error);
      if (error.codigo === 'ACC-CREDENCIALES') this.campoContrasena()?.enfocar();
    } finally {
      this.enviando.set(null);
    }
  }

  protected async enviarEnlace(): Promise<void> {
    if (this.enviando() || this.bloqueado()) return;
    const email = this.correo().trim();
    this.error.set(null);
    this.errorContrasena.set(null);
    if (!correoValido(email)) {
      this.errorCorreo.set({ codigo: 'ACC-DATOS', mensaje: MENSAJE_CORREO_ENTRAR });
      this.correoInput()?.nativeElement.focus();
      return;
    }
    this.errorCorreo.set(null);
    // Origen desnudo (DA-76): la plantilla del correo le añade `/confirmar-correo`. Otro origen → ACC-CONFIG sin Auth.
    const redirigirA = redireccionCorreo(globalThis.location?.origin);
    if (!redirigirA) {
      this.error.set(errorCredenciales('ACC-CONFIG'));
      return;
    }
    this.enviando.set('enlace');
    try {
      const token = await this.pedirToken('otp');
      await this.sesion.entrarConEnlace(email, redirigirA, token);
      this.enlaceEnviado.set(true);
    } catch (e) {
      // Cuenta inexistente, límite (429) o fallo del envío → el mismo aviso de «enviado»: no se revela si la cuenta existe.
      const error = errorEnlaceEntrar(e);
      if (error) this.error.set(error);
      else this.enlaceEnviado.set(true);
    } finally {
      this.enviando.set(null);
    }
  }

  private async contarPendientes(): Promise<void> {
    await this.sesion.listo();
    if (!this.anonima()) return;
    try {
      const almacen = this.almacen ?? crearAlmacenCola();
      this.pendientes.set((await almacen.listar()).length);
    } catch {
      this.pendientes.set(null);
    }
  }
}
