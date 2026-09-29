import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { CaptchaComponent, pedidorCaptcha } from '../../compartido/captcha/captcha.component';
import { SesionService, type ResultadoComprobacionContrasena } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { SUPERFICIE } from '../../compartido/superficie/superficie-activa';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { CARGADOR_CONTRASENAS_COMUNES, CampoContrasenaComponent } from '../credenciales/campo-contrasena.component';
import {
  MENSAJES_ENVIO_NEUTRO,
  destinoTrasAcceso,
  errorCredenciales,
  mismoCorreo,
  redireccionCorreo,
  resultadoEnvioNeutro,
  traducirErrorContrasena,
  validarContrasenaNueva,
  type ResultadoEnvioNeutro,
} from '../credenciales/credenciales.logica';
import { protegerCuenta } from '../credenciales/paginas-credenciales';
import { TarjetaPuenteComponent } from '../credenciales/tarjeta-puente.component';
import { ReportesService } from '../seguimiento/reportes.service';
import {
  aceptacionActual,
  enmascararCorreo,
  estadoCuenta,
  modoCrearCuenta,
  textoCuentaLista,
  textoEsperaReenvio,
  validarCorreo,
  type ErrorCuentaHumano,
  type ModoCrearCuenta,
  type TransicionCuenta,
} from './cuenta.logica';
import { FormCodigoComponent } from './form-codigo.component';
import { crearRelojReenvio } from './reloj-reenvio';
import { alTransitarCuenta } from './transicion-cuenta';

/** Pasos de `/crear-cuenta` (`data-paso`); `comprobar` solo aparece si, confirmado el correo, la contraseña no se pudo asegurar. */
export type PasoCrearCuenta = 'datos' | 'codigo' | 'comprobar' | 'contrasena' | 'listo';

/** Códigos que se pintan en el campo de la contraseña (el resto van al mensaje general del paso). */
const CODIGOS_DE_CONTRASENA: readonly string[] = [
  'ACC-CONTRASENA-CORTA',
  'ACC-CONTRASENA-LARGA',
  'ACC-CONTRASENA-COMUN',
  'ACC-CONTRASENA-DEBIL',
  'ACC-CONTRASENA-IGUAL',
];

/** «Ya confirmé» sin que Auth vea el correo confirmado todavía (el mismo texto con o sin un envío real). */
export const MENSAJE_SIN_CONFIRMAR = 'Todavía no vemos tu correo confirmado. Abre el enlace del correo o escribe el código.';

/**
 * Crear cuenta con correo y contraseña (`/crear-cuenta?volver=`, DA-76, AC-05, AC-06, AC-11, AC-12, AC-14). Tres modos,
 * según la sesión con que se abre (`modoCrearCuenta`), y los pasos (`data-paso`) `datos` → `codigo` → (`comprobar`) →
 * `contrasena` → `listo`, cada uno con su `<h2 tabindex="-1">`, que toma el foco al llegar.
 * - `alta` (sin sesión): correo, contraseña nueva y la casilla de autorización (Ley 1581, con los Términos y la Política
 *   en pestaña nueva) → `registrarse(email, password, redireccionCorreo(origin), aceptacionActual(), token otp)` → código
 *   `email` → contraseña asegurada → `listo`. Nada llega a Auth si falta la casilla o la contraseña no cumple la
 *   política. Auth conserva la contraseña de quien registró primero un correo sin confirmar (toma previa de la cuenta) y
 *   la sesión que abre el código cambia la contraseña sin la actual, así que al confirmarse el alta la página asegura la
 *   contraseña del paso 1, aún en memoria, con `comprobarContrasenaPropia` (si ya era la suya no cambia nada; si no, la
 *   del paso 1 reemplaza la anterior): `propia` → `listo`; `ajena` → `protegerCuenta` (defensa: cierra la sesión local y
 *   abre `/recuperar-contrasena` con el correo en el estado de navegación, nunca en la URL); un error (red, límite) →
 *   paso `comprobar` con «Reintentar» y «Crear una contraseña nueva». Salir en `comprobar` cierra la sesión de este
 *   dispositivo; salir con la comprobación en curso la deja terminar y cierra si la contraseña no quedó asegurada.
 * - `conversion` (sesión anónima): los mismos datos → `convertirAnonima(email, redirigirA, aceptacion)` (la contraseña
 *   del paso 1 queda solo en memoria) → código `email_change` → `fijarContrasena(contraseña del paso 1)` → `listo`
 *   con «Tus N reportes quedaron guardados con tu cuenta». Al recargar con el correo por confirmar
 *   (`pendiente_confirmacion`) reanuda en el código y, sin la contraseña en memoria, pide «Crea tu contraseña».
 *   «Ya confirmé» relee la sesión (`releerSesion`) tras confirmar por enlace en otro navegador. La cuenta anónima no
 *   tenía contraseña: no hay nada que asegurar antes de fijarla.
 * - `ya_tiene` (cuenta abierta): lo dice y enlaza a Mis reportes y Mi cuenta.
 * El envío responde siempre con el mensaje neutro del flujo (`resultadoEnvioNeutro`): una cuenta nueva, una existente,
 * el límite o una falla de envío se ven igual (AC-12). «Reenviar código» espera 60 s: en el alta, `reenviarCorreo('signup')`;
 * en la conversión vuelve a pedir el cambio con `convertirAnonima` (Auth reenvía el `email_change` por el correo actual,
 * que la sesión anónima no tiene). El éxito de la confirmación llega por el formulario del código o por la transición de
 * la sesión (`alTransitarCuenta`; en el alta, solo si la cuenta que entra es la del correo enviado), una sola vez.
 */
@Component({
  selector: 'qx-crear-cuenta',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    AvisoComponent,
    BotonComponent,
    CampoContrasenaComponent,
    CaptchaComponent,
    EsqueletoComponent,
    FormCodigoComponent,
    TarjetaPuenteComponent,
  ],
  template: `
    <section class="qx-container-narrow pantalla" data-testid="pantalla-crear-cuenta" [attr.data-modo]="modo()" [attr.data-paso]="paso()">
      <h1>Crear cuenta</h1>
      @if (!abierta()) {
        <qx-esqueleto [lineas]="4" alto="20px" />
      } @else if (modo() === 'ya_tiene' && paso() === 'datos') {
        <qx-aviso tono="info" titulo="Ya tienes una cuenta" testid="aviso-ya-tiene-cuenta">
          <p class="texto-aviso">Estás en la cuenta {{ correoSesion() }}. Para crear otra, primero cierra la sesión en Mi cuenta.</p>
        </qx-aviso>
        <nav class="enlaces" aria-label="Tu cuenta">
          <a routerLink="/mis-reportes" data-testid="lnk-mis-reportes-crear-cuenta">Ir a mis reportes</a>
          <a routerLink="/mi-cuenta" data-testid="lnk-mi-cuenta-crear-cuenta">Mi cuenta</a>
        </nav>
      } @else {
        @switch (paso()) {
          @case ('datos') {
            <h2 #titulo tabindex="-1">{{ modo() === 'conversion' ? 'Guarda tus reportes con una cuenta' : 'Tus datos de acceso' }}</h2>
            <p class="intro">
              @if (modo() === 'conversion') {
                Tu sesión de este teléfono pasa a ser tu cuenta: tus reportes siguen siendo tuyos y los ves desde cualquier dispositivo.
              } @else {
                Con una cuenta ves tus reportes desde cualquier dispositivo. Es opcional: puedes reportar sin cuenta.
              }
            </p>
            @if (!supabase.configurado) {
              <qx-aviso tono="danger" titulo="Sin conexión configurada" testid="aviso-sin-configurar">{{ mensajeSinConfigurar }} (ACC-CONFIG)</qx-aviso>
            }
            <form class="formulario" novalidate data-testid="form-crear-cuenta" (submit)="enviarDatos($event)" aria-label="Crear cuenta">
              <div class="campo">
                <label for="correo-crear-cuenta">Correo</label>
                <input
                  #campoCorreo
                  id="correo-crear-cuenta"
                  name="username"
                  type="email"
                  autocomplete="username"
                  inputmode="email"
                  autocapitalize="off"
                  spellcheck="false"
                  required
                  [value]="correo()"
                  (input)="correo.set(valor($event))"
                  [attr.aria-invalid]="errorCorreo() ? 'true' : null"
                  [attr.aria-describedby]="errorCorreo() ? 'error-correo-crear-cuenta' : null"
                  data-testid="input-correo-crear-cuenta"
                />
                @if (errorCorreo(); as e) {
                  <p id="error-correo-crear-cuenta" class="error" data-testid="error-correo-crear-cuenta">{{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span></p>
                }
              </div>
              <qx-campo-contrasena #campoContrasena id="crear-cuenta" etiqueta="Contraseña" modo="nueva" [correo]="correo()" [error]="errorContrasena()" [(valor)]="contrasena" />
              <div class="autorizacion">
                <div class="casilla">
                  <input
                    #campoAutorizacion
                    id="chk-autorizacion"
                    type="checkbox"
                    aria-required="true"
                    [checked]="autoriza()"
                    (change)="autoriza.set(marcado($event))"
                    [attr.aria-invalid]="errorAutorizacion() ? 'true' : null"
                    [attr.aria-describedby]="errorAutorizacion() ? 'detalle-autorizacion error-autorizacion' : 'detalle-autorizacion'"
                    data-testid="chk-autorizacion"
                  />
                  <label for="chk-autorizacion">
                    Autorizo el tratamiento de mi correo para crear y administrar mi cuenta, según la Ley 1581 de 2012, y acepto los
                    Términos y condiciones y la Política de tratamiento de datos personales.
                  </label>
                </div>
                <p id="detalle-autorizacion" class="detalle-autorizacion">
                  Léelos antes de aceptar:
                  <a href="/terminos" target="_blank" rel="noopener noreferrer">Términos y condiciones<span class="qx-visually-hidden"> (se abre en una pestaña nueva)</span></a>
                  ·
                  <a href="/privacidad/politica" target="_blank" rel="noopener noreferrer">Política de tratamiento de datos personales<span class="qx-visually-hidden"> (se abre en una pestaña nueva)</span></a>
                </p>
                @if (errorAutorizacion(); as e) {
                  <p id="error-autorizacion" class="error" data-testid="error-autorizacion">{{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span></p>
                }
              </div>
              <qx-captcha />
              <p class="error" aria-live="polite" data-testid="error-crear-cuenta">
                @if (error(); as e) {
                  {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
                }
              </p>
              <qx-boton tipo="submit" testid="btn-crear-cuenta" [ocupado]="enviando()" [deshabilitado]="!supabase.configurado">Crear cuenta</qx-boton>
            </form>
            <p class="nota">¿Ya tienes cuenta? <a routerLink="/ingresar" [queryParams]="parametrosVolver()" data-testid="lnk-ingresar-crear-cuenta">Inicia sesión</a></p>
          }
          @case ('codigo') {
            <h2 #titulo tabindex="-1">Confirma tu correo</h2>
            <p class="detalle">Correo: <strong data-testid="correo-enviado-cuenta">{{ correoEnviado() }}</strong></p>
            <qx-aviso tono="info" testid="aviso-envio-neutro">{{ mensajeEnvio() }}</qx-aviso>
            <qx-form-codigo
              [correo]="correoEnviado()"
              [tipo]="modo() === 'conversion' ? 'email_change' : 'email'"
              [bloqueado]="comprobandoClave()"
              [enfocarAlAparecer]="false"
              (verificado)="alConfirmarCorreo()"
            />
            <div class="acciones">
              <qx-boton
                variante="secundaria"
                testid="btn-reenviar-codigo"
                [ocupado]="reenviando()"
                [deshabilitado]="reloj.segundos() > 0 || comprobandoClave()"
                (pulsado)="reenviar()"
              >
                Reenviar código
              </qx-boton>
              <qx-boton variante="fantasma" testid="btn-cambiar-correo" [deshabilitado]="comprobandoClave()" (pulsado)="cambiarCorreo()">Cambiar correo</qx-boton>
              @if (modo() === 'conversion') {
                <qx-boton variante="fantasma" testid="btn-ya-confirme" [ocupado]="comprobando()" (pulsado)="yaConfirme()">Ya confirmé desde el enlace</qx-boton>
              }
            </div>
            <p class="espera" data-testid="espera-reenvio-cuenta">{{ textoEspera() }}</p>
            <div class="estado-codigo" aria-live="polite">
              @if (comprobandoClave()) {
                <p class="aviso-texto" data-testid="estado-comprobar-cuenta">Tu correo quedó confirmado. Guardando la contraseña de tu cuenta…</p>
              }
              @if (sinConfirmar()) {
                <p class="aviso-texto" data-testid="aviso-sin-confirmar">{{ mensajeSinConfirmar }}</p>
              }
              @if (errorCodigo(); as e) {
                <p class="error" data-testid="error-reenvio-cuenta">{{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span></p>
              }
            </div>
            <qx-captcha />
            @if (modo() === 'alta') {
              <p class="nota">
                ¿Confirmaste desde otro dispositivo?
                <a routerLink="/ingresar" [queryParams]="parametrosVolver()" data-testid="lnk-ingresar-codigo">Inicia sesión con tu correo y tu contraseña</a>
              </p>
            }
          }
          @case ('comprobar') {
            <h2 #titulo tabindex="-1">Tu correo quedó confirmado</h2>
            <p class="intro">
              Falta guardar la contraseña de tu cuenta para terminar. Si sales de esta página, cerraremos la sesión en este
              dispositivo.
            </p>
            <p class="error" aria-live="polite" data-testid="error-comprobar-cuenta">
              @if (errorComprobar(); as e) {
                {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
              }
            </p>
            <div class="acciones">
              <qx-boton testid="btn-reintentar-comprobacion" [ocupado]="comprobandoClave()" [deshabilitado]="saliendo()" (pulsado)="reintentarComprobacion()">
                Reintentar
              </qx-boton>
              <qx-boton
                variante="secundaria"
                testid="btn-crear-contrasena-nueva"
                [ocupado]="saliendo()"
                [deshabilitado]="comprobandoClave()"
                (pulsado)="crearContrasenaNueva()"
              >
                Crear una contraseña nueva
              </qx-boton>
            </div>
          }
          @case ('contrasena') {
            <h2 #titulo tabindex="-1">Crea tu contraseña</h2>
            <p class="intro">Tu correo quedó confirmado. Crea la contraseña con la que vas a entrar a tu cuenta.</p>
            <form class="formulario" novalidate data-testid="form-contrasena-cuenta" (submit)="enviarContrasena($event)" aria-label="Crea tu contraseña">
              <div class="campo">
                <label for="correo-cuenta-lectura">Correo</label>
                <input id="correo-cuenta-lectura" name="username" type="email" autocomplete="username" readonly [value]="correoCuenta()" data-testid="input-correo-contrasena-cuenta" />
              </div>
              <qx-campo-contrasena #campoNueva id="fijar-cuenta" etiqueta="Contraseña" modo="nueva" [correo]="correoCuenta()" [error]="errorNueva()" [(valor)]="contrasenaNueva" />
              <p class="error" aria-live="polite" data-testid="error-contrasena-cuenta">
                @if (errorFijar(); as e) {
                  {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
                }
              </p>
              <qx-boton tipo="submit" testid="btn-guardar-contrasena" [ocupado]="guardando()">Guardar contraseña</qx-boton>
            </form>
          }
          @case ('listo') {
            @if (destino().tipo === 'puente') {
              @if (textoListo(); as t) {
                <qx-aviso tono="success" testid="aviso-cuenta-lista">{{ t }}</qx-aviso>
              }
              <qx-tarjeta-puente (seguir)="continuar()" />
            } @else {
              <h2 #titulo tabindex="-1">Tu cuenta está lista</h2>
              @if (textoListo(); as t) {
                <qx-aviso tono="success" testid="aviso-cuenta-lista">{{ t }}</qx-aviso>
              }
              <qx-boton testid="btn-continuar-cuenta" (pulsado)="continuar()">Continuar</qx-boton>
            }
          }
        }
      }
    </section>
  `,
  styles: `
    .pantalla { display: flex; flex-direction: column; gap: var(--qx-space-4); max-width: 32rem; }
    h1, h2 { margin: 0; }
    h2 { font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    p { margin: 0; }
    .intro, .nota, .espera { color: var(--qx-text-muted); }
    .nota, .espera, .detalle-autorizacion { font-size: var(--qx-size-sm); }
    .formulario, .autorizacion { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    .autorizacion { gap: var(--qx-space-1); }
    .campo { display: flex; flex-direction: column; gap: var(--qx-space-1); }
    label { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    input[type='email'] {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border);
      border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); overflow-wrap: anywhere;
    }
    input[readonly] { background: var(--qx-bg-subtle); }
    input[aria-invalid='true'] { border-color: var(--qx-danger); }
    .casilla { display: flex; align-items: flex-start; gap: var(--qx-space-2); }
    .casilla input { flex: none; width: 24px; height: 24px; margin: 10px 0 0; }
    .casilla label { font-weight: var(--qx-weight-regular); padding: var(--qx-space-2) 0; }
    .detalle-autorizacion { color: var(--qx-text-body); }
    a { font-weight: var(--qx-weight-bold); }
    .detalle-autorizacion a, .nota a, .enlaces a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); }
    .enlaces { display: flex; flex-wrap: wrap; gap: var(--qx-space-4); }
    .detalle strong { overflow-wrap: anywhere; }
    .acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .error { min-height: 1.5em; color: var(--qx-danger); font-size: var(--qx-size-sm); }
    .aviso-texto { color: var(--qx-text-body); font-size: var(--qx-size-sm); }
    .codigo { font-family: var(--qx-font-mono); }
    .texto-aviso { font-size: var(--qx-size-sm); }
  `,
})
export class CrearCuentaComponent {
  /** `?volver=`: se valida con `destinoTrasAcceso` al terminar. */
  readonly volver = input<string | undefined>();

  protected readonly sesion = inject(SesionService);
  protected readonly supabase = inject(SupabaseService);
  private readonly superficie = inject(SUPERFICIE);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly reportesService = inject(ReportesService);
  /** La lista de contraseñas comunes (`cargarContrasenasComunes` por defecto; chunk propio). */
  private readonly cargarComunes = inject(CARGADOR_CONTRASENAS_COMUNES);
  private readonly captcha = viewChild(CaptchaComponent);
  private readonly titulo = viewChild<ElementRef<HTMLHeadingElement>>('titulo');
  private readonly campoCorreo = viewChild<ElementRef<HTMLInputElement>>('campoCorreo');
  private readonly campoAutorizacion = viewChild<ElementRef<HTMLInputElement>>('campoAutorizacion');
  private readonly campoContrasena = viewChild<CampoContrasenaComponent>('campoContrasena');
  private readonly campoNueva = viewChild<CampoContrasenaComponent>('campoNueva');
  private readonly pedirToken = pedidorCaptcha(() => this.captcha());
  protected readonly reloj = crearRelojReenvio();

  protected readonly mensajeSinConfigurar = errorCredenciales('ACC-CONFIG').mensaje;
  protected readonly mensajeSinConfirmar = MENSAJE_SIN_CONFIRMAR;
  /** false hasta leer la sesión persistida: el modo depende de ella. */
  protected readonly abierta = signal(false);
  protected readonly modo = signal<ModoCrearCuenta>('alta');
  protected readonly paso = signal<PasoCrearCuenta>('datos');

  // Paso `datos` (la contraseña solo vive aquí, en memoria, hasta fijarla o terminar).
  protected readonly correo = signal('');
  protected readonly contrasena = signal('');
  protected readonly autoriza = signal(false);
  protected readonly errorCorreo = signal<ErrorCuentaHumano | null>(null);
  protected readonly errorContrasena = signal<ErrorCuentaHumano | null>(null);
  protected readonly errorAutorizacion = signal<ErrorCuentaHumano | null>(null);
  protected readonly error = signal<ErrorCuentaHumano | null>(null);
  protected readonly enviando = signal(false);

  // Paso `codigo`.
  protected readonly correoEnviado = signal('');
  protected readonly mensajeEnvio = signal('');
  protected readonly reenviando = signal(false);
  protected readonly comprobando = signal(false);
  protected readonly sinConfirmar = signal(false);
  protected readonly errorCodigo = signal<ErrorCuentaHumano | null>(null);
  protected readonly textoEspera = computed(() => textoEsperaReenvio(this.reloj.segundos()));

  // Contraseña del alta asegurada tras confirmar (en el paso `codigo`; si falla, paso `comprobar`).
  protected readonly comprobandoClave = signal(false);
  protected readonly errorComprobar = signal<ErrorCuentaHumano | null>(null);
  /** Cerrando la sesión para crear una contraseña nueva: un solo camino a la vez. */
  protected readonly saliendo = signal(false);
  /** Cuenta del alta confirmada cuya contraseña aún no quedó asegurada; `null` antes de confirmar y después. */
  private uidPorAsegurar: string | null = null;
  /** La página ya se destruyó (la persona salió): lo que responda Auth después no la hace avanzar ni navegar. */
  private destruida = false;

  // Paso `contrasena`.
  protected readonly contrasenaNueva = signal('');
  protected readonly errorNueva = signal<ErrorCuentaHumano | null>(null);
  protected readonly errorFijar = signal<ErrorCuentaHumano | null>(null);
  protected readonly guardando = signal(false);

  // Paso `listo`.
  /** Reportes que conserva la cuenta convertida: `undefined` mientras se leen. */
  private readonly reportesConservados = signal<number | null | undefined>(undefined);
  protected readonly textoListo = computed(() => {
    const modo = this.modo();
    if (modo === 'ya_tiene') return null;
    if (modo === 'alta') return textoCuentaLista('alta', null);
    const reportes = this.reportesConservados();
    return reportes === undefined ? null : textoCuentaLista('conversion', reportes);
  });
  protected readonly destino = computed(() => destinoTrasAcceso(this.sesion.rol(), this.superficie, this.volver()));

  protected readonly correoSesion = computed(() => enmascararCorreo(this.sesion.usuario()?.email));
  protected readonly correoCuenta = computed(() => this.sesion.usuario()?.email || this.correoEnviado());
  protected readonly parametrosVolver = computed(() => {
    const volver = this.volver();
    return volver ? { volver } : {};
  });

  /** Una sola continuación por confirmación, llegue por el formulario del código o por la transición de la sesión. */
  private continuando = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destruida = true;
      // Correo confirmado y contraseña sin asegurar: salir cierra la sesión de este dispositivo. Con la comprobación en
      // curso, su continuación decide (termina y, si no queda asegurada, cierra).
      if (this.paso() === 'comprobar' && !this.comprobandoClave()) this.cerrarSinAsegurar();
    });
    void this.alAbrir();
    // Mientras la persona está en los datos, el modo sigue a la sesión (p. ej. entra con una cuenta en otra pestaña).
    effect(() => {
      const estado = estadoCuenta(this.sesion.usuario(), this.sesion.rol());
      const enDatos = this.abierta() && this.paso() === 'datos' && !this.enviando();
      untracked(() => {
        if (enDatos) this.modo.set(modoCrearCuenta(estado));
      });
    });
    alTransitarCuenta(this.sesion, (transicion) => this.alTransitar(transicion));
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  protected marcado(evento: Event): boolean {
    return (evento.target as HTMLInputElement).checked;
  }

  /** Paso `datos`: valida sin llamar a Auth y envía el alta o la conversión; la respuesta es siempre la neutra. */
  protected async enviarDatos(evento: Event): Promise<void> {
    evento.preventDefault();
    if (this.enviando() || !this.supabase.configurado) return;
    this.enviando.set(true);
    this.error.set(null);
    try {
      const email = this.correo().trim();
      const errorCorreo = validarCorreo(email);
      const validacion = validarContrasenaNueva(this.contrasena(), email, await this.cargarComunes());
      const errorContrasena = validacion.valida ? null : validacion.error;
      const errorAutorizacion = this.autoriza() ? null : errorCredenciales('ACC-AUTORIZACION');
      this.errorCorreo.set(errorCorreo);
      this.errorContrasena.set(errorContrasena);
      this.errorAutorizacion.set(errorAutorizacion);
      if (errorCorreo) return this.campoCorreo()?.nativeElement.focus();
      if (errorContrasena) return this.campoContrasena()?.enfocar();
      if (errorAutorizacion) return this.campoAutorizacion()?.nativeElement.focus();
      const redirigirA = redireccionCorreo(globalThis.location?.origin);
      if (!redirigirA) return this.error.set(errorCredenciales('ACC-CONFIG'));
      if (this.modo() === 'conversion') await this.convertir(email, redirigirA);
      else await this.darDeAlta(email, redirigirA);
    } finally {
      this.enviando.set(false);
    }
  }

  /**
   * «Reenviar código» (tras 60 s). Alta: `reenviarCorreo('signup', …)` con el token `otp`. Conversión: vuelve a pedir el
   * cambio con `convertirAnonima(correo, origen, versiones)`, porque Auth reenvía el `email_change` buscando la cuenta por
   * su correo actual y la sesión anónima no tiene (con `resend` respondería 200 sin enviar nada). El mismo aviso neutro.
   */
  protected async reenviar(): Promise<void> {
    if (this.reenviando() || this.comprobandoClave() || this.reloj.segundos() > 0) return;
    const redirigirA = redireccionCorreo(globalThis.location?.origin);
    if (!redirigirA) {
      this.errorCodigo.set(errorCredenciales('ACC-CONFIG'));
      return;
    }
    const conversion = this.modo() === 'conversion';
    this.reenviando.set(true);
    this.sinConfirmar.set(false);
    let fallo: unknown = null;
    try {
      if (conversion) {
        await this.sesion.convertirAnonima(this.correoEnviado(), redirigirA, aceptacionActual());
      } else {
        const token = await this.pedirToken('otp');
        await this.sesion.reenviarCorreo('signup', this.correoEnviado(), redirigirA, token);
      }
    } catch (e) {
      fallo = e;
    } finally {
      this.reenviando.set(false);
    }
    // El mismo aviso neutro que el primer envío (también ante 429 o 5xx); solo se dice lo que no depende de la cuenta.
    const resultado = resultadoEnvioNeutro(fallo, conversion ? 'conversion' : 'alta');
    if (resultado.tipo === 'enviado') {
      this.errorCodigo.set(null);
      this.reloj.marcarEnvio();
    } else {
      this.errorCodigo.set({ codigo: resultado.codigo, mensaje: resultado.mensaje });
      this.reloj.liberar();
    }
  }

  /** «Cambiar correo»: vuelve a los datos sin llamar a Auth, con lo escrito, y lleva el foco al correo. */
  protected cambiarCorreo(): void {
    if (this.comprobandoClave()) return;
    this.sinConfirmar.set(false);
    this.errorCodigo.set(null);
    this.reloj.liberar();
    this.paso.set('datos');
    afterNextRender(() => this.campoCorreo()?.nativeElement.focus(), { injector: this.injector });
  }

  /** «Ya confirmé» (conversión confirmada por enlace en otro navegador): relee la sesión sin volver a verificar. */
  protected async yaConfirme(): Promise<void> {
    if (this.comprobando()) return;
    this.comprobando.set(true);
    this.sinConfirmar.set(false);
    this.errorCodigo.set(null);
    try {
      await this.sesion.releerSesion();
      if (this.sesion.tieneSesion() && !this.sesion.esAnonimo()) await this.alConfirmarCorreo();
      else this.sinConfirmar.set(true);
    } catch (e) {
      this.errorCodigo.set(traducirErrorContrasena(e));
    } finally {
      this.comprobando.set(false);
    }
  }

  /**
   * El correo quedó confirmado (código verificado aquí, enlace en otra pestaña o «Ya confirmé»). Alta: asegura la
   * contraseña del paso 1 en la cuenta (`comprobarAlta`). Conversión: fija la contraseña del paso 1 si sigue en memoria;
   * si no (recarga), la pide en el paso `contrasena`.
   */
  protected async alConfirmarCorreo(): Promise<void> {
    if (this.continuando || this.paso() !== 'codigo') return;
    this.continuando = true;
    try {
      if (this.modo() !== 'conversion') {
        await this.comprobarAlta();
        return;
      }
      const clave = this.contrasena();
      if (clave) await this.guardarContrasena(clave);
      else this.irAPaso('contrasena');
    } finally {
      this.continuando = false;
    }
  }

  /** Paso `contrasena`: valida la contraseña nueva y la fija en la sesión ya confirmada. */
  protected async enviarContrasena(evento: Event): Promise<void> {
    evento.preventDefault();
    if (this.guardando()) return;
    this.guardando.set(true);
    try {
      const nueva = this.contrasenaNueva();
      const validacion = validarContrasenaNueva(nueva, this.correoCuenta(), await this.cargarComunes());
      this.errorFijar.set(null);
      if (!validacion.valida) {
        this.errorNueva.set(validacion.error);
        this.campoNueva()?.enfocar();
        return;
      }
      this.errorNueva.set(null);
      await this.guardarContrasena(nueva);
    } finally {
      this.guardando.set(false);
    }
  }

  /** `listo`: navega al destino por rol (o `qx-tarjeta-puente` lo hace con «Seguir en el portal»). */
  protected continuar(): void {
    const destino = this.destino();
    if (destino.tipo !== 'sin_acceso') void this.router.navigateByUrl(destino.destino);
  }

  /** Paso `comprobar`: vuelve a asegurar la contraseña del paso 1, que sigue en memoria. */
  protected async reintentarComprobacion(): Promise<void> {
    if (this.comprobandoClave() || this.saliendo()) return;
    await this.comprobarAlta();
  }

  /** Paso `comprobar`: «Crear una contraseña nueva» con un código, sin esperar la comprobación. */
  protected async crearContrasenaNueva(): Promise<void> {
    if (this.comprobandoClave() || this.saliendo()) return;
    await this.proteger();
  }

  /**
   * Alta confirmada: asegura en la cuenta la contraseña del paso 1, aún en memoria (`comprobarContrasenaPropia`). Auth
   * conserva la contraseña de quien registró primero un correo sin confirmar, y la sesión que abre el código no necesita
   * la actual: si ya era la del paso 1 no cambia nada; si no, la del paso 1 la reemplaza. `propia` → `listo`; `ajena` →
   * `proteger` (defensa); un error (red, límite, sesión) → paso `comprobar` con el error, «Reintentar» y «Crear una
   * contraseña nueva». Si la persona ya salió: termina igual y, si la contraseña no quedó asegurada, cierra la sesión de
   * este dispositivo (nunca navega).
   */
  private async comprobarAlta(): Promise<void> {
    this.comprobandoClave.set(true);
    this.errorComprobar.set(null);
    this.uidPorAsegurar ??= this.sesion.uid();
    let resultado: ResultadoComprobacionContrasena;
    try {
      resultado = await this.sesion.comprobarContrasenaPropia(this.contrasena());
    } catch (e) {
      if (this.destruida) return this.cerrarSinAsegurar();
      this.errorComprobar.set(traducirErrorContrasena(e));
      if (this.paso() !== 'comprobar') this.irAPaso('comprobar');
      return;
    } finally {
      this.comprobandoClave.set(false);
    }
    if (resultado === 'ajena') {
      if (this.destruida) return this.cerrarSinAsegurar();
      await this.proteger();
      return;
    }
    this.uidPorAsegurar = null;
    if (this.destruida) {
      this.contrasena.set('');
      return;
    }
    await this.terminar();
  }

  /**
   * Cierra la sesión de este dispositivo (`cerrarSesion('local')`, sin esperar ni bloquear la navegación; auth-js la
   * borra aunque el servidor falle) cuando la persona salió con el correo confirmado y la contraseña sin asegurar. Solo si
   * la sesión sigue siendo la de la cuenta del alta, no la que `proteger` ya cerró ni otra abierta después.
   */
  private cerrarSinAsegurar(): void {
    const uid = this.uidPorAsegurar;
    this.contrasena.set('');
    if (uid === null || this.sesion.uid() !== uid) return;
    this.uidPorAsegurar = null;
    void this.sesion.cerrarSesion('local').catch(() => undefined);
  }

  /**
   * La cuenta guarda otra contraseña, o la persona prefiere crear una nueva: borra la del paso 1 de la memoria, cierra
   * la sesión de este dispositivo y abre `/recuperar-contrasena` con el correo en el estado de navegación (nunca en la
   * URL), donde un código abre la sesión para crear la contraseña (`protegerCuenta`).
   */
  private async proteger(): Promise<void> {
    this.saliendo.set(true);
    const correo = this.correoEnviado();
    this.contrasena.set('');
    this.uidPorAsegurar = null;
    this.reloj.liberar();
    try {
      await protegerCuenta(this.sesion, this.router, correo);
    } finally {
      this.saliendo.set(false);
    }
  }

  private async darDeAlta(email: string, redirigirA: string): Promise<void> {
    const uidAntes = this.sesion.uid();
    let fallo: unknown = null;
    try {
      const token = await this.pedirToken('otp');
      await this.sesion.registrarse(email, this.contrasena(), redirigirA, aceptacionActual(), token);
    } catch (e) {
      fallo = e;
    }
    const resultado = resultadoEnvioNeutro(fallo, 'alta');
    if (resultado.tipo === 'error') return this.mostrarErrorEnvio(resultado);
    // Auth con la confirmación apagada devuelve la sesión: la cuenta quedó confirmada y, como tras el código, se
    // comprueba que guarda la contraseña del paso 1 (un alta anterior sin confirmar conserva la suya).
    if (!fallo && this.sesion.tieneSesion() && !this.sesion.esAnonimo() && this.sesion.uid() !== uidAntes) {
      this.correoEnviado.set(email);
      await this.comprobarAlta();
      return;
    }
    this.mostrarCodigo(email, resultado.mensaje);
  }

  private async convertir(email: string, redirigirA: string): Promise<void> {
    let fallo: unknown = null;
    try {
      await this.sesion.convertirAnonima(email, redirigirA, aceptacionActual());
    } catch (e) {
      fallo = e;
    }
    const resultado = resultadoEnvioNeutro(fallo, 'conversion');
    if (resultado.tipo === 'error') return this.mostrarErrorEnvio(resultado);
    this.mostrarCodigo(email, resultado.mensaje);
  }

  private mostrarErrorEnvio(resultado: Extract<ResultadoEnvioNeutro, { tipo: 'error' }>): void {
    const error: ErrorCuentaHumano = { codigo: resultado.codigo, mensaje: resultado.mensaje };
    if (CODIGOS_DE_CONTRASENA.includes(error.codigo)) {
      this.errorContrasena.set(error);
      this.campoContrasena()?.enfocar();
    } else if (error.codigo === 'ACC-DATOS') {
      this.errorCorreo.set(error);
      this.campoCorreo()?.nativeElement.focus();
    } else {
      this.error.set(error);
    }
  }

  private mostrarCodigo(email: string, mensaje: string): void {
    this.correoEnviado.set(email);
    this.mensajeEnvio.set(mensaje);
    this.sinConfirmar.set(false);
    this.errorCodigo.set(null);
    this.reloj.marcarEnvio();
    this.irAPaso('codigo');
  }

  private async guardarContrasena(nueva: string): Promise<void> {
    try {
      await this.sesion.fijarContrasena(nueva);
      await this.terminar();
    } catch (e) {
      const error = traducirErrorContrasena(e);
      // Reintentar no vuelve a verificar el correo: la sesión ya está confirmada.
      this.contrasenaNueva.set(nueva);
      if (CODIGOS_DE_CONTRASENA.includes(error.codigo)) {
        this.errorNueva.set(error);
        this.errorFijar.set(null);
      } else {
        this.errorNueva.set(null);
        this.errorFijar.set(error);
      }
      if (this.paso() !== 'contrasena') this.irAPaso('contrasena');
      else if (this.errorNueva()) this.campoNueva()?.enfocar();
    }
  }

  private async terminar(): Promise<void> {
    this.contrasena.set('');
    this.contrasenaNueva.set('');
    this.errorNueva.set(null);
    this.errorFijar.set(null);
    this.reloj.liberar();
    this.irAPaso('listo');
    if (this.modo() === 'conversion') this.reportesConservados.set(await this.contarReportes());
  }

  /**
   * Confirmación llegada por la sesión (enlace abierto en otra pestaña). Conversión: la misma sesión deja de ser anónima.
   * Alta: entra una cuenta, y solo cuenta si es la del correo enviado (otra cuenta que entre en otra pestaña no confirma
   * este alta ni se comprueba con su contraseña).
   */
  private alTransitar(transicion: TransicionCuenta): void {
    if (this.paso() !== 'codigo') return;
    if (this.modo() === 'conversion') {
      if (transicion === 'correo_confirmado') void this.alConfirmarCorreo();
      return;
    }
    if (transicion === 'entro_con_cuenta' && mismoCorreo(this.sesion.usuario()?.email, this.correoEnviado())) void this.alConfirmarCorreo();
  }

  private irAPaso(paso: PasoCrearCuenta): void {
    this.paso.set(paso);
    afterNextRender(() => this.titulo()?.nativeElement.focus(), { injector: this.injector });
  }

  /**
   * Al abrir, con la sesión ya leída: con el correo de una conversión por confirmar (`pendiente_confirmacion`, p. ej.
   * tras recargar) reanuda en el código con ese correo; la espera de «Reenviar» sale de `email_change_sent_at`.
   */
  private async alAbrir(): Promise<void> {
    try {
      await this.sesion.listo();
    } catch {
      /* sin sesión legible: se abre como alta */
    }
    const usuario = this.sesion.usuario();
    if (estadoCuenta(usuario, this.sesion.rol()) === 'pendiente_confirmacion' && usuario?.new_email) {
      this.modo.set('conversion');
      this.correoEnviado.set(usuario.new_email);
      this.mensajeEnvio.set(MENSAJES_ENVIO_NEUTRO.conversion);
      const enviadoEn = usuario.email_change_sent_at ? Date.parse(usuario.email_change_sent_at) : Number.NaN;
      if (Number.isFinite(enviadoEn)) this.reloj.marcarEnvio(enviadoEn);
      this.paso.set('codigo');
    }
    this.abierta.set(true);
  }

  private async contarReportes(): Promise<number | null> {
    try {
      return await this.reportesService.contar();
    } catch {
      return null;
    }
  }
}
