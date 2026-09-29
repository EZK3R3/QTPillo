import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';

import { CaptchaComponent, pedidorCaptcha } from '../../compartido/captcha/captcha.component';
import { SesionService } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { SUPERFICIE } from '../../compartido/superficie/superficie-activa';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { BotonComponent, MENSAJE_FALTAN_OBLIGATORIOS } from '../../compartido/ui/boton.component';
import { correoValido } from '../acceso/acceso.logica';
import { AvisoReemplazoSesionComponent } from './aviso-reemplazo-sesion.component';
import { CARGADOR_CONTRASENAS_COMUNES, CampoContrasenaComponent } from './campo-contrasena.component';
import {
  MENSAJE_ENVIO_NEUTRO_RECUPERACION,
  MENSAJE_PROTEGER_CUENTA,
  destinoTrasAcceso,
  errorCredenciales,
  esErrorDeContrasenaNueva,
  leerEstadoRecuperar,
  normalizarCodigo,
  redireccionCorreo,
  resultadoEnvioNeutro,
  segundosParaReenviar,
  traducirErrorContrasena,
  traducirErrorVerificacion,
  validarContrasenaNueva,
  type ErrorCredencialesHumano,
  type EstadoRecuperar,
  type ResultadoEnvioNeutro,
} from './credenciales.logica';
import { DestinoCredencialesComponent } from './destino-credenciales.component';
import { CONTAR_REPORTES_PROPIOS, ESTADO_NAVEGACION, avisoOtraCuentaAbierta, enfocarTituloDelPaso } from './paginas-credenciales';

/**
 * Ícono de «Código verificado»: el trazado de `lucideCircleCheck` (Lucide, ISC, © Lucide Contributors; el mismo que
 * entrega `@ng-icons/lucide`) sin `xmlns`. Las páginas diferidas no importan `@ng-icons/lucide`: ese paquete es un único
 * módulo que comparte el bundle inicial (web.md §2); aquí vive solo en el chunk de esta página.
 */
export const qxCodigoVerificado =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><circle cx="12" cy="12" r="10"></circle><path d="m9 12 2 2 4-4"></path></svg>';

/** `correo` (pedir el correo) → `codigo` (código de 6 dígitos y contraseña nueva) → `listo`. */
export type PasoRecuperar = 'correo' | 'codigo' | 'listo';

/** ACC-DATOS del correo escrito, detectado sin llamar a Auth. */
export const ERROR_CORREO_RECUPERAR: ErrorCredencialesHumano = {
  codigo: 'ACC-DATOS',
  mensaje: 'Escribe un correo válido, por ejemplo nombre@dominio.com.',
};
/** Anuncio de «Pedir otro correo»: neutro, como el primer envío (AC-12). */
export const ANUNCIO_OTRO_CORREO = 'Si hay una cuenta con ese correo, te enviamos otro código y otro enlace.';
/** Anuncio único al terminar la espera de 60 s (la cuenta regresiva visible no se anuncia cada segundo). */
export const ANUNCIO_PUEDE_PEDIR_OTRO = 'Ya puedes pedir otro correo.';

/**
 * `/recuperar-contrasena` (DA-76, AC-08), en las tres superficies. Paso `correo`: el correo → token `otp` del CAPTCHA →
 * `SesionService.pedirRecuperacion(correo, redireccionCorreo(origen), token)`. La respuesta es SIEMPRE el mismo paso y
 * el mismo texto neutro (`resultadoEnvioNeutro(e, 'recuperacion')`): cuenta existente, inexistente, límite (429) o fallo
 * de envío (5xx) no se distinguen (E8.2, AC-12). Solo se dicen los errores que no dependen de la cuenta (red, CAPTCHA,
 * configuración); un origen que no sirve de `RedirectTo` o Supabase sin configurar dan `ACC-CONFIG` sin llamar a Auth.
 *
 * Paso `codigo`: correo de solo lectura (`autocomplete=username`, para el gestor de contraseñas), código de 6 dígitos y
 * contraseña nueva. Formato del código y contraseña se validan sin Auth; después `verificarCodigo(correo, código,
 * 'recovery', token verificar)` y `fijarContrasena(nueva)`. Si guardar falla, reintentar no vuelve a verificar (E8.3);
 * si la sesión de recuperación se perdió (`ACC-SESION`), el código vuelve a pedirse. «Pedir otro correo» espera 60 s
 * con una cuenta regresiva visible que solo se anuncia al terminar. Con una sesión anónima que tiene reportes o envíos
 * pendientes, `qx-aviso-reemplazo-sesion` exige la casilla antes de verificar (AC-04): la verificación la reemplaza.
 *
 * Paso `listo`: «Cerramos tu sesión en los demás dispositivos» (Auth las revoca al cambiar la contraseña, E8.4) y el
 * destino de `destinoTrasAcceso(rol, superficie)` con `qx-destino-credenciales`. Foco al `<h2>` de cada paso.
 *
 * Proteger una cuenta recién confirmada (DA-76): `/crear-cuenta` y `/confirmar-correo` abren esta página con el estado de
 * navegación `{ motivo: 'proteger', correo }` (`ESTADO_NAVEGACION`, leído y retirado del historial en el constructor:
 * nunca en la URL) cuando la contraseña de la cuenta no es la que la persona escribió o no la recuerda. Entonces el
 * correo llega prellenado y de solo lectura (con «Cambiar correo»), `aviso-proteger-cuenta` lo explica sin afirmar nada
 * sobre quién registró el correo, «Enviar código» queda listo y el foco va al título. Con otra cuenta con correo abierta
 * en el dispositivo, `aviso-otra-cuenta` (informativo) dice que al continuar se cerrará, hasta verificar el código.
 */
@Component({
  selector: 'qx-recuperar-contrasena',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, AvisoReemplazoSesionComponent, BotonComponent, CampoContrasenaComponent, CaptchaComponent, DestinoCredencialesComponent, NgIcon],
  viewProviders: [provideIcons({ qxCodigoVerificado })],
  template: `
    <section class="qx-container-narrow pantalla" data-testid="pantalla-recuperar-contrasena" [attr.data-paso]="paso()">
      <h1>Recuperar la contraseña</h1>
      @switch (paso()) {
        @case ('correo') {
          <h2 #titulo tabindex="-1">¿Cuál es el correo de tu cuenta?</h2>
          @if (proteger) {
            <qx-aviso tono="info" testid="aviso-proteger-cuenta">{{ mensajeProteger }}</qx-aviso>
          }
          @if (otraCuenta(); as aviso) {
            <qx-aviso tono="info" testid="aviso-otra-cuenta">{{ aviso }}</qx-aviso>
          }
          <p class="texto">Te enviaremos un código de 6 dígitos y un enlace para crear una contraseña nueva.</p>
          <form class="formulario" novalidate (submit)="enviar($event)" data-testid="form-recuperar">
            <div class="campo">
              <label for="correo-recuperar">Correo</label>
              <div class="fila">
                <input
                  #campoCorreo
                  id="correo-recuperar"
                  name="email"
                  type="email"
                  inputmode="email"
                  autocomplete="username"
                  spellcheck="false"
                  autocapitalize="off"
                  [readOnly]="correoFijo()"
                  [value]="correo()"
                  (input)="correo.set(valor($event))"
                  [attr.aria-invalid]="errorCorreo() ? 'true' : null"
                  [attr.aria-describedby]="errorCorreo() ? 'error-correo-recuperar' : null"
                  data-testid="input-correo-recuperar"
                />
                @if (correoFijo()) {
                  <qx-boton variante="secundaria" testid="btn-editar-correo-recuperar" (pulsado)="editarCorreo()">Cambiar correo</qx-boton>
                }
              </div>
              @if (errorCorreo(); as e) {
                <p id="error-correo-recuperar" class="error" data-testid="error-correo-recuperar">
                  {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
                </p>
              }
            </div>
            <qx-captcha />
            <p class="error" aria-live="polite" data-testid="error-recuperar">
              @if (errorGeneral(); as e) {
                {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
              }
            </p>
            <qx-boton tipo="submit" testid="btn-enviar-recuperacion" [ocupado]="ocupado() === 'enviar'">Enviar código</qx-boton>
          </form>
        }
        @case ('codigo') {
          <h2 #titulo tabindex="-1">Revisa tu correo</h2>
          <qx-aviso tono="info" testid="aviso-recuperacion-neutro">{{ mensajeNeutro }}</qx-aviso>
          @if (otraCuenta(); as aviso) {
            <qx-aviso tono="info" testid="aviso-otra-cuenta">{{ aviso }}</qx-aviso>
          }
          <form class="formulario" novalidate (submit)="cambiar($event)" data-testid="form-codigo-recuperar">
            <div class="campo">
              <label for="correo-cuenta-recuperar">Correo</label>
              <div class="fila">
                <input
                  id="correo-cuenta-recuperar"
                  name="username"
                  type="email"
                  autocomplete="username"
                  readonly
                  [value]="correoEnviado()"
                  data-testid="input-correo-cuenta-recuperar"
                />
                @if (!verificado()) {
                  <qx-boton variante="secundaria" testid="btn-cambiar-correo-recuperar" (pulsado)="cambiarCorreo()">Cambiar correo</qx-boton>
                }
              </div>
            </div>
            @if (verificado()) {
              <p class="verificado" data-testid="codigo-verificado-recuperar">
                <ng-icon name="qxCodigoVerificado" size="20" strokeWidth="1.5" aria-hidden="true" />
                Código verificado. Solo falta guardar la contraseña nueva.
              </p>
            } @else {
              <div class="campo">
                <label for="codigo-recuperar">Código de 6 dígitos</label>
                <p id="ayuda-codigo-recuperar" class="ayuda">Está en el correo. Si lo abres en este dispositivo, también puedes usar su enlace.</p>
                <input
                  #campoCodigo
                  id="codigo-recuperar"
                  name="codigo"
                  class="codigo-seis"
                  type="text"
                  inputmode="numeric"
                  autocomplete="one-time-code"
                  [value]="codigo()"
                  (input)="codigo.set(valor($event))"
                  [attr.aria-invalid]="errorCodigo() ? 'true' : null"
                  [attr.aria-describedby]="errorCodigo() ? 'ayuda-codigo-recuperar error-codigo-recuperar' : 'ayuda-codigo-recuperar'"
                  data-testid="input-codigo-recuperar"
                />
                @if (errorCodigo(); as e) {
                  <p id="error-codigo-recuperar" class="error" data-testid="error-codigo-recuperar">
                    {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
                  </p>
                }
              </div>
            }
            <qx-campo-contrasena
              id="recuperar"
              etiqueta="Contraseña nueva"
              modo="nueva"
              [correo]="correoEnviado()"
              [error]="errorContrasena()"
              [(valor)]="contrasena"
            />
            @if (avisarReemplazo()) {
              <qx-aviso-reemplazo-sesion [reportes]="reportes() ?? null" [(confirmado)]="reemplazoConfirmado" />
            }
            <qx-captcha />
            <p class="error" aria-live="polite" data-testid="error-recuperar">
              @if (errorGeneral(); as e) {
                {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
              }
            </p>
            <qx-boton
              tipo="submit"
              testid="btn-cambiar-contrasena-codigo"
              [ocupado]="ocupado() === 'cambiar'"
              [deshabilitado]="bloqueado()"
              [motivo]="motivoBloqueo()"
            >
              Guardar contraseña nueva
            </qx-boton>
          </form>
          @if (!verificado()) {
            <div class="reenvio">
              <p class="ayuda">¿No te llegó? Revisa el correo no deseado o pide otro.</p>
              <qx-boton
                variante="secundaria"
                testid="btn-reenviar-recuperacion"
                [ocupado]="ocupado() === 'reenviar'"
                [deshabilitado]="segundos() > 0"
                (pulsado)="reenviar()"
              >
                Pedir otro correo
              </qx-boton>
              @if (segundos() > 0) {
                <p class="ayuda" role="timer" data-testid="espera-reenvio-recuperacion">Podrás pedir otro en {{ segundos() }} s.</p>
              }
              <p class="qx-visually-hidden" aria-live="polite">{{ anuncio() }}</p>
            </div>
          }
        }
        @case ('listo') {
          <h2 #titulo tabindex="-1">Tu contraseña nueva quedó guardada</h2>
          <qx-aviso tono="success" testid="aviso-contrasena-cambiada">
            Ya puedes entrar con tu correo y tu contraseña nueva. Cerramos tu sesión en los demás dispositivos y te enviamos un
            aviso por correo.
          </qx-aviso>
          <qx-destino-credenciales [destino]="destino()" />
        }
      }
    </section>
  `,
  styles: `
    .pantalla { display: flex; flex-direction: column; gap: var(--qx-space-4); max-width: 34rem; padding-block: var(--qx-space-5); }
    h1, h2 { margin: 0; color: var(--qx-text); }
    h2 { font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    .texto, .ayuda { margin: 0; color: var(--qx-text-body); }
    .ayuda { font-size: var(--qx-size-sm); }
    .formulario { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    .campo { display: flex; flex-direction: column; gap: var(--qx-space-1); }
    .fila { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .fila input { flex: 1 1 12rem; min-width: 0; }
    label { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    input {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border); border-radius: var(--qx-radius);
      background: var(--qx-bg); color: var(--qx-text);
    }
    input[readonly] { background: var(--qx-bg-sunken); }
    input[aria-invalid='true'] { border-color: var(--qx-danger); }
    .codigo-seis { max-width: 12rem; font-family: var(--qx-font-mono); font-size: var(--qx-size-h3); letter-spacing: 0.2em; }
    .error { margin: 0; color: var(--qx-danger); font-size: var(--qx-size-sm); }
    .codigo { font-family: var(--qx-font-mono); }
    .verificado { display: flex; align-items: center; gap: var(--qx-space-2); margin: 0; color: var(--qx-success); font-weight: var(--qx-weight-bold); }
    .reenvio { display: flex; flex-direction: column; align-items: flex-start; gap: var(--qx-space-2); }
  `,
})
export class RecuperarContrasenaComponent {
  protected readonly sesion = inject(SesionService);
  private readonly supabase = inject(SupabaseService);
  private readonly superficie = inject(SUPERFICIE);
  private readonly documento = inject(DOCUMENT);
  private readonly contarReportes = inject(CONTAR_REPORTES_PROPIOS);
  private readonly cargarComunes = inject(CARGADOR_CONTRASENAS_COMUNES);
  private readonly injector = inject(Injector);
  private readonly captcha = viewChild(CaptchaComponent);
  private readonly titulo = viewChild<ElementRef<HTMLElement>>('titulo');
  private readonly campoCorreo = viewChild<ElementRef<HTMLInputElement>>('campoCorreo');
  private readonly campoCodigo = viewChild<ElementRef<HTMLInputElement>>('campoCodigo');
  private readonly campoContrasena = viewChild(CampoContrasenaComponent);
  private readonly pedirToken = pedidorCaptcha(() => this.captcha());

  protected readonly mensajeNeutro = MENSAJE_ENVIO_NEUTRO_RECUPERACION;
  protected readonly mensajeProteger = MENSAJE_PROTEGER_CUENTA;
  /** Estado `proteger` con que la abrieron `/crear-cuenta` o `/confirmar-correo`; `null` si se abrió sin él. */
  protected readonly proteger: EstadoRecuperar | null;
  protected readonly paso = signal<PasoRecuperar>('correo');
  protected readonly correo = signal('');
  /** El correo llegó con `proteger`: de solo lectura hasta «Cambiar correo». */
  protected readonly correoFijo = signal(false);
  /** Correo del último envío: el que se muestra de solo lectura y el que verifica el código. */
  protected readonly correoEnviado = signal('');
  protected readonly codigo = signal('');
  /** Solo en memoria hasta guardarla. */
  protected readonly contrasena = signal('');
  /** La sesión de recuperación ya existe: reintentar solo vuelve a fijar la contraseña (E8.3). */
  protected readonly verificado = signal(false);
  /** Verificando el código: la sesión de recuperación llega antes de terminar y el aviso de otra cuenta no la nombra. */
  private readonly verificandoCodigo = signal(false);
  /** Aviso de otra cuenta con correo abierta en el dispositivo, que el código reemplaza; ninguno tras verificar aquí. */
  protected readonly otraCuenta = avisoOtraCuentaAbierta(
    () => (this.verificado() ? null : this.sesion.usuario()),
    () => this.verificandoCodigo(),
  );
  protected readonly ocupado = signal<'enviar' | 'reenviar' | 'cambiar' | null>(null);
  protected readonly errorCorreo = signal<ErrorCredencialesHumano | null>(null);
  protected readonly errorCodigo = signal<ErrorCredencialesHumano | null>(null);
  protected readonly errorContrasena = signal<ErrorCredencialesHumano | null>(null);
  protected readonly errorGeneral = signal<ErrorCredencialesHumano | null>(null);
  protected readonly anuncio = signal('');

  private readonly enviadoEn = signal<number | null>(null);
  private readonly ahora = signal(Date.now());
  private reloj: ReturnType<typeof setInterval> | null = null;
  protected readonly segundos = computed(() => segundosParaReenviar(this.enviadoEn(), this.ahora()));

  /** Reportes de la sesión anónima (`undefined` mientras se leen o sin sesión anónima; `null` si la lectura falló). */
  protected readonly reportes = signal<number | null | undefined>(undefined);
  protected readonly reemplazoConfirmado = signal(false);
  private readonly anonima = computed(() => this.sesion.tieneSesion() && this.sesion.esAnonimo());
  protected readonly avisarReemplazo = computed(() => this.anonima() && this.reportes() !== undefined);
  /** Verificar el código reemplaza la sesión anónima: sin la casilla (o sin los conteos leídos) no se puede. */
  protected readonly bloqueado = computed(() => this.anonima() && (this.reportes() === undefined || !this.reemplazoConfirmado()));
  protected readonly motivoBloqueo = computed(() => (this.avisarReemplazo() && !this.reemplazoConfirmado() ? MENSAJE_FALTAN_OBLIGATORIOS : null));
  protected readonly destino = computed(() => destinoTrasAcceso(this.sesion.rol(), this.superficie));

  constructor() {
    this.proteger = leerEstadoRecuperar(inject(ESTADO_NAVEGACION)());
    if (this.proteger) {
      this.correo.set(this.proteger.correo);
      this.correoFijo.set(true);
      // Llega por una navegación que siguió a una acción en otra página: el foco va al título del paso.
      this.enfocarTrasPintar(() => this.titulo()?.nativeElement.focus());
    }
    enfocarTituloDelPaso(this.paso, this.titulo);
    void this.leerReportes();
    inject(DestroyRef).onDestroy(() => this.detenerReloj());
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  /** «Cambiar correo» del correo que llegó prellenado: lo deja editable y le lleva el foco. */
  protected editarCorreo(): void {
    this.correoFijo.set(false);
    this.enfocarTrasPintar(() => this.campoCorreo()?.nativeElement.focus());
  }

  /** Paso `correo`: pide el correo de recuperación y pasa al código con el mensaje neutro. */
  protected async enviar(evento: Event): Promise<void> {
    evento.preventDefault();
    if (this.ocupado()) return;
    const email = this.correo().trim();
    this.errorGeneral.set(null);
    if (!correoValido(email)) {
      this.errorCorreo.set(ERROR_CORREO_RECUPERAR);
      this.enfocarTrasPintar(() => this.campoCorreo()?.nativeElement.focus());
      return;
    }
    this.errorCorreo.set(null);
    const redirigirA = this.redireccion();
    if (redirigirA === null) return;
    this.ocupado.set('enviar');
    try {
      const resultado = await this.solicitar(email, redirigirA);
      if (resultado.tipo === 'error') {
        this.errorGeneral.set({ codigo: resultado.codigo, mensaje: resultado.mensaje });
        return;
      }
      this.correoEnviado.set(email);
      this.verificado.set(false);
      this.codigo.set('');
      this.errorCodigo.set(null);
      this.errorContrasena.set(null);
      this.anuncio.set('');
      this.paso.set('codigo');
    } finally {
      this.ocupado.set(null);
    }
  }

  /** «Pedir otro correo» (tras 60 s): el mismo correo, el mismo origen y el mismo resultado neutro. */
  protected async reenviar(): Promise<void> {
    if (this.ocupado() || this.segundos() > 0) return;
    this.errorGeneral.set(null);
    const redirigirA = this.redireccion();
    if (redirigirA === null) return;
    this.ocupado.set('reenviar');
    this.anuncio.set('');
    try {
      const resultado = await this.solicitar(this.correoEnviado(), redirigirA);
      if (resultado.tipo === 'error') this.errorGeneral.set({ codigo: resultado.codigo, mensaje: resultado.mensaje });
      else this.anuncio.set(ANUNCIO_OTRO_CORREO);
    } finally {
      this.ocupado.set(null);
    }
  }

  /** «Cambiar correo»: vuelve al paso `correo` con el correo escrito. */
  protected cambiarCorreo(): void {
    this.errorGeneral.set(null);
    this.errorCorreo.set(null);
    this.paso.set('correo');
  }

  /** Paso `codigo`: valida sin Auth, verifica el código (una sola vez) y fija la contraseña nueva. */
  protected async cambiar(evento: Event): Promise<void> {
    evento.preventDefault();
    if (this.ocupado() || this.bloqueado()) return;
    this.ocupado.set('cambiar');
    this.errorGeneral.set(null);
    try {
      const codigo = this.verificado() ? null : normalizarCodigo(this.codigo());
      const validacion = validarContrasenaNueva(this.contrasena(), this.correoEnviado(), await this.cargarComunes());
      this.errorCodigo.set(codigo?.valido === false ? codigo.error : null);
      this.errorContrasena.set(validacion.valida ? null : validacion.error);
      if (codigo?.valido === false) {
        this.enfocarTrasPintar(() => this.campoCodigo()?.nativeElement.focus());
        return;
      }
      if (!validacion.valida) {
        this.enfocarTrasPintar(() => this.campoContrasena()?.enfocar());
        return;
      }
      if (codigo !== null && !(await this.verificar(codigo.codigo))) return;
      await this.fijar();
    } finally {
      this.ocupado.set(null);
    }
  }

  /** Abre la sesión de recuperación con el código; `false` si no se pudo (el error ya quedó a la vista). */
  private async verificar(codigo: string): Promise<boolean> {
    this.verificandoCodigo.set(true);
    try {
      const token = await this.pedirToken('verificar');
      await this.sesion.verificarCodigo(this.correoEnviado(), codigo, 'recovery', token);
    } catch (e) {
      const error = traducirErrorVerificacion(e, 'codigo');
      if (error.codigo !== 'ACC-CODIGO') {
        this.errorGeneral.set(error);
        return false;
      }
      this.errorCodigo.set(error);
      this.enfocarTrasPintar(() => this.campoCodigo()?.nativeElement.focus());
      return false;
    } finally {
      this.verificandoCodigo.set(false);
    }
    this.verificado.set(true);
    this.codigo.set('');
    return true;
  }

  private async fijar(): Promise<void> {
    try {
      await this.sesion.fijarContrasena(this.contrasena());
    } catch (e) {
      const error = traducirErrorContrasena(e);
      if (esErrorDeContrasenaNueva(error)) {
        this.errorContrasena.set(error);
        this.enfocarTrasPintar(() => this.campoContrasena()?.enfocar());
      } else {
        // Sin la sesión de recuperación (vencida o revocada) hace falta un código nuevo.
        if (error.codigo === 'ACC-SESION') this.verificado.set(false);
        this.errorGeneral.set(error);
      }
      return;
    }
    this.contrasena.set('');
    this.detenerReloj();
    this.paso.set('listo');
  }

  /** Pide el correo; el resultado es el neutro (siempre igual) o un error que no depende de la cuenta. */
  private async solicitar(email: string, redirigirA: string): Promise<ResultadoEnvioNeutro> {
    let fallo: unknown = null;
    try {
      const token = await this.pedirToken('otp');
      await this.sesion.pedirRecuperacion(email, redirigirA, token);
    } catch (e) {
      fallo = e;
    }
    const resultado = resultadoEnvioNeutro(fallo, 'recuperacion');
    if (resultado.tipo === 'enviado') this.iniciarEspera();
    return resultado;
  }

  /** `RedirectTo` de los correos (el origen desnudo); sin él, o sin Supabase configurado, `ACC-CONFIG` sin Auth. */
  private redireccion(): string | null {
    const redirigirA = redireccionCorreo(this.documento.defaultView?.location.origin);
    if (redirigirA !== null && this.supabase.configurado) return redirigirA;
    this.errorGeneral.set(errorCredenciales('ACC-CONFIG'));
    return null;
  }

  private iniciarEspera(): void {
    const ahora = Date.now();
    this.enviadoEn.set(ahora);
    this.ahora.set(ahora);
    if (this.reloj !== null) return;
    this.reloj = setInterval(() => {
      this.ahora.set(Date.now());
      if (this.segundos() > 0) return;
      this.detenerReloj();
      this.anuncio.set(ANUNCIO_PUEDE_PEDIR_OTRO);
    }, 1000);
  }

  private detenerReloj(): void {
    if (this.reloj === null) return;
    clearInterval(this.reloj);
    this.reloj = null;
  }

  private async leerReportes(): Promise<void> {
    await this.sesion.listo();
    if (this.anonima()) this.reportes.set(await this.contarReportes());
  }

  /** Lleva el foco a un campo cuando su error ya está pintado (así el lector lo lee con el campo). */
  private enfocarTrasPintar(enfocar: () => void): void {
    afterNextRender({ write: enfocar }, { injector: this.injector });
  }
}
