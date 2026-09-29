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
import { Router, RouterLink } from '@angular/router';

import { CaptchaComponent, pedidorCaptcha } from '../../compartido/captcha/captcha.component';
import { SesionService, type ResultadoComprobacionContrasena, type TipoEnlaceCorreo } from '../../compartido/clientes/sesion.service';
import { estaInstalada } from '../../compartido/pwa/instalacion.logica';
import { SUPERFICIE } from '../../compartido/superficie/superficie-activa';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { BotonComponent, MENSAJE_FALTAN_OBLIGATORIOS } from '../../compartido/ui/boton.component';
import { AvisoReemplazoSesionComponent } from './aviso-reemplazo-sesion.component';
import { CARGADOR_CONTRASENAS_COMUNES, CampoContrasenaComponent } from './campo-contrasena.component';
import {
  destinoTrasAcceso,
  enmascararCorreo,
  esErrorDeContrasenaNueva,
  traducirErrorContrasena,
  traducirErrorVerificacion,
  validarContrasenaNueva,
  type ErrorCredencialesHumano,
} from './credenciales.logica';
import { DestinoCredencialesComponent } from './destino-credenciales.component';
import { FormContrasenaNuevaComponent } from './form-contrasena-nueva.component';
import {
  CONTAR_REPORTES_PROPIOS,
  avisoOtraCuentaAbierta,
  consumirEnlaceCorreo,
  crearCierreCuentaAbierta,
  enfocarTituloDelPaso,
  protegerCuenta,
} from './paginas-credenciales';

/**
 * `enlace` → `listo` (`email`: en `portal` y `todo` con la contraseña en el mismo paso; en `backoffice`, el enlace mágico);
 * `enlace` → `contrasena` → `listo` (`email_change`, `invite`); `comprobar` si el correo quedó confirmado pero la
 * contraseña no se pudo guardar; `cerrada` si la persona no reconoce la cuenta y cierra su sesión; `error` si el enlace
 * no sirve.
 */
export type PasoConfirmar = 'enlace' | 'comprobar' | 'contrasena' | 'listo' | 'cerrada' | 'error';

/** Tipos de enlace que confirma esta página: alta y enlace mágico (`email`), conversión (`email_change`) e invitación. */
export const TIPOS_CONFIRMACION: readonly TipoEnlaceCorreo[] = ['email', 'email_change', 'invite'];

interface TextosConfirmacion {
  /** Título del paso `enlace`. */
  readonly titulo: string;
  /** Texto del botón que verifica el enlace. */
  readonly boton: string;
  /** Aviso `aviso-correo-confirmado` tras verificar. */
  readonly confirmado: string;
}

const TEXTOS: Readonly<Record<'email' | 'email_change' | 'invite', TextosConfirmacion>> = {
  email: {
    titulo: 'Confirma tu correo',
    boton: 'Confirmar',
    confirmado: 'Tu correo quedó confirmado y ya entraste con tu cuenta en este navegador.',
  },
  email_change: {
    titulo: 'Confirma tu correo',
    boton: 'Confirmar',
    confirmado: 'Tu correo quedó confirmado y tu cuenta conserva los reportes que ya habías enviado. Falta la contraseña con la que vas a entrar.',
  },
  invite: {
    titulo: 'Acepta la invitación',
    boton: 'Aceptar la invitación',
    confirmado: 'Aceptaste la invitación. Falta la contraseña con la que vas a entrar.',
  },
};

/** Confirmación del alta en `portal` y `todo`: la contraseña va en el mismo paso y el botón hace las dos cosas. */
const TEXTOS_ALTA: TextosConfirmacion = {
  titulo: 'Confirma tu correo',
  boton: 'Confirmar y guardar',
  confirmado: 'Tu correo quedó confirmado y tu contraseña quedó guardada. Ya entraste con tu cuenta en este navegador.',
};

/** E7.4: quien confirma fuera de la app instalada vuelve a ella y entra con su contraseña. */
export const TEXTO_VOLVER_A_LA_APP = '¿Creaste la cuenta desde la app instalada? Vuelve a la app e inicia sesión con tu contraseña.';

/** Etiqueta del campo de la contraseña al confirmar el alta. */
export const ETIQUETA_CONTRASENA_CUENTA = 'Contraseña de tu cuenta';

/** Explicación del campo: la contraseña que se escribe queda como la de la cuenta; si es la del alta, no cambia nada. */
export const TEXTO_CONTRASENA_CUENTA = 'Escribe la contraseña con la que entrarás. Si es la que elegiste al crear la cuenta, no cambia nada.';

/**
 * `/confirmar-correo#token_hash=…&type=email|email_change|invite` (DA-76, AC-07), en las tres superficies: el enlace de
 * los correos de alta, enlace mágico, cambio de correo e invitación. Como `/restablecer-contrasena`, lee el fragmento
 * con `consumirEnlaceCorreo` (el token pasa a memoria y la URL queda limpia antes de pintar) y no llama a Auth hasta
 * que la persona pulsa el botón (E1.3); entonces `SesionService.verificarEnlace(token_hash, tipo)`, una sola vez.
 *
 * - `email` en `portal` y `todo` (confirmación del alta): Auth conserva la contraseña de quien registró primero un correo
 *   sin confirmar, y la sesión que abre el enlace no necesita la contraseña actual para cambiarla. Por eso la contraseña
 *   va ANTES de confirmar, en el mismo paso `enlace`: `qx-campo-contrasena` (`id="comprobar"`, modo `nueva`), validada
 *   sin Auth (`validarContrasenaNueva` con la lista de comunes), y «Confirmar y guardar» hace en una sola acción
 *   `verificarEnlace(token, 'email')` y `comprobarContrasenaPropia(P)`, que asegura la contraseña de la cuenta: P (sin
 *   cambios si ya era la suya; si otro registró antes el correo, la suya deja de servir y Auth cierra sus sesiones) →
 *   `listo`; `ajena` → `protegerCuenta` (defensa). Si el correo quedó confirmado pero la contraseña no se pudo guardar
 *   (red, límite, o se parece al correo, que solo se conoce al verificar) → `comprobar`, con la contraseña en memoria y
 *   «Reintentar». Salir antes de pulsar no verifica nada. Salir en `comprobar` cierra la sesión de este dispositivo sin
 *   esperar ni bloquear la navegación; salir con la acción en curso la deja terminar y, si la contraseña no queda
 *   asegurada, cierra la sesión (nunca navega). Recargar deja el enlace ya usado (`ACC-ENLACE`).
 * - `email` en `backoffice` es el enlace mágico del personal (que no se registra solo): «Confirmar» → `listo`.
 * - `email_change` (la sesión anónima que se convierte en cuenta) e `invite` → `contrasena`: «Crea tu contraseña» con
 *   `qx-form-contrasena-nueva` (la cuenta aún no tiene contraseña: no se pide la actual) → `listo`.
 * - `comprobar` y `listo` muestran qué cuenta quedó abierta (el correo enmascarado) con «¿No es tu cuenta? Cerrar
 *   sesión» (cierra la de este dispositivo → `cerrada`).
 * - Fuera de la app instalada, «Vuelve a la app e inicia sesión con tu contraseña» (E7.4).
 * - `email` e `invite` reemplazan la sesión del navegador: con una anónima que tiene reportes o envíos pendientes,
 *   `qx-aviso-reemplazo-sesion` exige la casilla (AC-04). `email_change` es la misma sesión: nunca avisa (E4.3). Con otra
 *   cuenta con correo abierta, `aviso-otra-cuenta` (informativo, sin casilla) dice que al continuar se cerrará.
 * - Enlace roto → `ACC-ENLACE` sin Auth; vencido o usado → `ACC-CODIGO`; ambos ofrecen pedir otro por la superficie
 *   (`/ingresar` y `/crear-cuenta` en el portal, `/entrar` en el backoffice) o crear una contraseña nueva.
 */
@Component({
  selector: 'qx-confirmar-correo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AvisoComponent,
    AvisoReemplazoSesionComponent,
    BotonComponent,
    CampoContrasenaComponent,
    CaptchaComponent,
    DestinoCredencialesComponent,
    FormContrasenaNuevaComponent,
    RouterLink,
  ],
  template: `
    <section class="qx-container-narrow pantalla" data-testid="pantalla-confirmar-correo" [attr.data-paso]="paso()" [attr.data-tipo]="tipo">
      <h1>Confirmar el correo</h1>
      @switch (paso()) {
        @case ('enlace') {
          <h2 #titulo tabindex="-1">{{ textos.titulo }}</h2>
          <p class="texto">
            Abriste el enlace de tu correo. Lo usamos solo cuando pulsas «{{ textos.boton }}», para que ningún programa que revise
            tu correo lo gaste antes que tú.
          </p>
          @if (otraCuenta(); as aviso) {
            <qx-aviso tono="info" testid="aviso-otra-cuenta">{{ aviso }}</qx-aviso>
          }
          @if (avisarReemplazo()) {
            <qx-aviso-reemplazo-sesion [reportes]="reportes() ?? null" [(confirmado)]="reemplazoConfirmado" />
          }
          @if (error(); as e) {
            <qx-aviso tono="danger" testid="error-enlace">{{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span></qx-aviso>
          }
          @if (pideContrasena) {
            <form class="formulario" novalidate (submit)="confirmarYGuardar($event)" data-testid="form-comprobar-contrasena">
              <p class="texto">{{ textoContrasena }}</p>
              <qx-campo-contrasena id="comprobar" [etiqueta]="etiquetaContrasena" modo="nueva" [error]="errorClave()" [(valor)]="clave" />
              <qx-captcha />
              <div class="acciones">
                <qx-boton
                  tipo="submit"
                  testid="btn-continuar-enlace"
                  [ocupado]="procesando()"
                  [deshabilitado]="bloqueado()"
                  [motivo]="motivoBloqueo()"
                >
                  {{ textos.boton }}
                </qx-boton>
              </div>
            </form>
          } @else {
            <qx-captcha />
            <div class="acciones">
              <qx-boton
                testid="btn-continuar-enlace"
                [ocupado]="procesando()"
                [deshabilitado]="bloqueado()"
                [motivo]="motivoBloqueo()"
                (pulsado)="continuar()"
              >
                {{ textos.boton }}
              </qx-boton>
            </div>
          }
        }
        @case ('comprobar') {
          <h2 #titulo tabindex="-1">Falta guardar tu contraseña</h2>
          <p class="texto">
            Tu correo quedó confirmado, pero no pudimos guardar la contraseña. Inténtalo de nuevo; si sales de esta página,
            cerraremos la sesión en este dispositivo.
          </p>
          <form class="formulario" novalidate (submit)="reintentar($event)" data-testid="form-reintentar-contrasena">
            <qx-campo-contrasena
              id="comprobar"
              [etiqueta]="etiquetaContrasena"
              modo="nueva"
              [correo]="correo()"
              [error]="errorClave()"
              [(valor)]="clave"
            />
            <p class="error" aria-live="polite" data-testid="error-comprobar-contrasena">
              @if (errorComprobar(); as e) {
                {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
              }
            </p>
            <div class="acciones">
              <qx-boton tipo="submit" testid="btn-reintentar-comprobacion" [ocupado]="procesando()">Reintentar</qx-boton>
            </div>
          </form>
          @if (correoAbierto(); as cuenta) {
            <div class="cuenta-abierta">
              <p class="texto" data-testid="correo-cuenta-abierta">Cuenta abierta en este dispositivo: <strong>{{ cuenta }}</strong></p>
              <qx-boton
                variante="secundaria"
                testid="btn-no-es-mi-cuenta"
                [ocupado]="cierre.cerrando()"
                [deshabilitado]="procesando()"
                (pulsado)="noEsMiCuenta()"
              >
                ¿No es tu cuenta? Cerrar sesión
              </qx-boton>
              <p class="error" aria-live="polite" data-testid="error-no-es-mi-cuenta">
                @if (cierre.error(); as e) {
                  {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
                }
              </p>
            </div>
          }
        }
        @case ('contrasena') {
          <h2 #titulo tabindex="-1">Crea tu contraseña</h2>
          <qx-aviso tono="success" testid="aviso-correo-confirmado">{{ textos.confirmado }}</qx-aviso>
          <qx-form-contrasena-nueva [correo]="correo()" (guardada)="paso.set('listo')" />
        }
        @case ('listo') {
          @if (tipo === 'email') {
            <h2 #titulo tabindex="-1">Tu correo quedó confirmado</h2>
            <qx-aviso tono="success" testid="aviso-correo-confirmado">
              <p class="parrafo">{{ textos.confirmado }}</p>
              @if (!instalada) {
                <p class="parrafo" data-testid="aviso-volver-app">{{ textoVolver }}</p>
              }
            </qx-aviso>
          } @else {
            <h2 #titulo tabindex="-1">Tu cuenta quedó lista</h2>
            <qx-aviso tono="success" testid="aviso-contrasena-cambiada">
              <p class="parrafo">
                Tu contraseña quedó guardada: desde ahora entras con tu correo y esa contraseña. Cerramos tu sesión en los demás
                dispositivos.
              </p>
              @if (tipo === 'email_change' && !instalada) {
                <p class="parrafo" data-testid="aviso-volver-app">{{ textoVolver }}</p>
              }
            </qx-aviso>
          }
          @if (correoAbierto(); as cuenta) {
            <div class="cuenta-abierta">
              <p class="texto" data-testid="correo-cuenta-abierta">Cuenta abierta en este dispositivo: <strong>{{ cuenta }}</strong></p>
              <qx-boton variante="secundaria" testid="btn-no-es-mi-cuenta" [ocupado]="cierre.cerrando()" (pulsado)="noEsMiCuenta()">
                ¿No es tu cuenta? Cerrar sesión
              </qx-boton>
              <p class="error" aria-live="polite" data-testid="error-no-es-mi-cuenta">
                @if (cierre.error(); as e) {
                  {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
                }
              </p>
            </div>
          }
          <qx-destino-credenciales [destino]="destino()" />
        }
        @case ('cerrada') {
          <h2 #titulo tabindex="-1">Cerramos la sesión en este dispositivo</h2>
          <qx-aviso tono="info" testid="aviso-sesion-cerrada">
            La cuenta que abrió el enlace ya no está abierta en este navegador. Si tienes una cuenta, entra con tu correo y tu
            contraseña.
          </qx-aviso>
          @if (enBackoffice) {
            <a class="accion" routerLink="/entrar" data-testid="lnk-entrar-tras-cierre">Entrar al backoffice</a>
          } @else {
            <a class="accion" routerLink="/ingresar" data-testid="lnk-entrar-tras-cierre">Iniciar sesión</a>
          }
        }
        @case ('error') {
          <h2 #titulo tabindex="-1">No pudimos usar este enlace</h2>
          @if (error(); as e) {
            <qx-aviso tono="danger" testid="error-enlace">{{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span></qx-aviso>
          }
          <p class="texto">Los enlaces de los correos vencen en 1 hora y sirven una sola vez. Pide otro:</p>
          <ul class="enlaces">
            @if (enBackoffice) {
              <li><a routerLink="/entrar" data-testid="lnk-entrar-credenciales">Entrar al backoffice</a></li>
            } @else {
              <li>
                <a routerLink="/ingresar" data-testid="lnk-ingresar-credenciales">Iniciar sesión</a>, si ya creaste tu cuenta: si tu correo
                aún no está confirmado, te enviamos un código nuevo.
              </li>
              <li>
                <a routerLink="/crear-cuenta" data-testid="lnk-crear-cuenta-credenciales">Crear una cuenta</a>, si todavía no la tienes o
                estabas guardando tus reportes con tu correo.
              </li>
            }
            <li>
              <a routerLink="/recuperar-contrasena" data-testid="lnk-recuperar-credenciales">Crear una contraseña nueva</a>, si tu cuenta no
              tiene contraseña o la olvidaste.
            </li>
          </ul>
        }
      }
    </section>
  `,
  styles: `
    .pantalla { display: flex; flex-direction: column; gap: var(--qx-space-4); max-width: 34rem; padding-block: var(--qx-space-5); }
    h1, h2 { margin: 0; color: var(--qx-text); }
    h2 { font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    .texto { margin: 0; color: var(--qx-text-body); }
    .texto strong { overflow-wrap: anywhere; }
    .parrafo { margin: 0 0 var(--qx-space-1); }
    .parrafo:last-child { margin-bottom: 0; }
    .codigo { font-family: var(--qx-font-mono); }
    .acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .formulario { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    .error { margin: 0; color: var(--qx-danger); font-size: var(--qx-size-sm); }
    .cuenta-abierta { display: flex; flex-direction: column; align-items: flex-start; gap: var(--qx-space-2); }
    .accion { display: inline-flex; align-items: center; align-self: flex-start; min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
    .enlaces { display: flex; flex-direction: column; gap: var(--qx-space-2); margin: 0; padding-left: var(--qx-space-5); color: var(--qx-text-body); }
    .enlaces a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
  `,
})
export class ConfirmarCorreoComponent {
  protected readonly sesion = inject(SesionService);
  private readonly superficie = inject(SUPERFICIE);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly contarReportes = inject(CONTAR_REPORTES_PROPIOS);
  /** La lista de contraseñas comunes (`cargarContrasenasComunes` por defecto; chunk propio). */
  private readonly cargarComunes = inject(CARGADOR_CONTRASENAS_COMUNES);
  private readonly captcha = viewChild(CaptchaComponent);
  private readonly titulo = viewChild<ElementRef<HTMLElement>>('titulo');
  private readonly campoClave = viewChild(CampoContrasenaComponent);
  private readonly pedirToken = pedidorCaptcha(() => this.captcha());
  /** `token_hash` del enlace: solo en memoria y solo hasta usarlo. */
  private tokenHash: string | null = null;

  /** Tipo del enlace leído; `null` si el enlace no sirve. */
  protected readonly tipo: TipoEnlaceCorreo | null;
  /** Confirmación del alta en `portal` y `todo`: la contraseña va antes de confirmar y se guarda en la misma acción. */
  protected readonly pideContrasena: boolean;
  protected readonly textos: TextosConfirmacion;
  protected readonly enBackoffice = this.superficie === 'backoffice';
  protected readonly textoVolver = TEXTO_VOLVER_A_LA_APP;
  protected readonly etiquetaContrasena = ETIQUETA_CONTRASENA_CUENTA;
  protected readonly textoContrasena = TEXTO_CONTRASENA_CUENTA;
  /** Abierta como app instalada: ahí no hace falta decir «vuelve a la app». */
  protected readonly instalada: boolean;

  protected readonly paso = signal<PasoConfirmar>('enlace');
  protected readonly error = signal<ErrorCredencialesHumano | null>(null);
  /** Verificando el enlace o guardando la contraseña: una sola acción a la vez. */
  protected readonly procesando = signal(false);
  /** Reportes de la sesión anónima (`undefined` mientras se leen o si no aplica; `null` si la lectura falló). */
  protected readonly reportes = signal<number | null | undefined>(undefined);
  protected readonly reemplazoConfirmado = signal(false);
  /** `email` e `invite` abren otra sesión en este navegador; `email_change` confirma la misma (E4.3). */
  private readonly reemplaza: boolean;
  private readonly anonima = computed(() => this.sesion.tieneSesion() && this.sesion.esAnonimo());
  protected readonly avisarReemplazo = computed(() => this.reemplaza && this.anonima() && this.reportes() !== undefined);
  protected readonly bloqueado = computed(
    () => this.sesion.cargando() || (this.reemplaza && this.anonima() && (this.reportes() === undefined || !this.reemplazoConfirmado())),
  );
  protected readonly motivoBloqueo = computed(() => (this.avisarReemplazo() && !this.reemplazoConfirmado() ? MENSAJE_FALTAN_OBLIGATORIOS : null));
  /** Otra cuenta con correo abierta que la verificación reemplaza; mientras se procesa no nombra la nueva. */
  protected readonly otraCuenta = avisoOtraCuentaAbierta(
    () => this.sesion.usuario(),
    () => this.procesando(),
  );
  protected readonly correo = computed(() => this.sesion.usuario()?.email || null);
  /** El correo de la cuenta que quedó abierta, enmascarado. */
  protected readonly correoAbierto = computed(() => {
    const correo = this.correo();
    return correo ? enmascararCorreo(correo) : null;
  });
  protected readonly destino = computed(() => destinoTrasAcceso(this.sesion.rol(), this.superficie));

  /** La contraseña de la cuenta: solo en memoria, hasta guardarla, salir o cerrar la sesión. */
  protected readonly clave = signal('');
  protected readonly errorClave = signal<ErrorCredencialesHumano | null>(null);
  protected readonly errorComprobar = signal<ErrorCredencialesHumano | null>(null);
  protected readonly cierre = crearCierreCuentaAbierta(this.sesion);
  /** Cuenta que abrió el enlace y aún no tiene la contraseña asegurada; `null` antes de verificar y después. */
  private uidPorAsegurar: string | null = null;
  /** La página ya se destruyó (la persona salió): lo que responda Auth después no la hace avanzar ni navegar. */
  private destruida = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destruida = true;
      // Con la acción en curso, su continuación decide: termina y, si la contraseña no queda asegurada, cierra.
      if (this.paso() === 'comprobar' && !this.procesando()) this.cerrarSinAsegurar();
    });
    const documento = inject(DOCUMENT);
    const lectura = consumirEnlaceCorreo(documento, TIPOS_CONFIRMACION);
    const ventana = documento.defaultView;
    const navegador = ventana?.navigator as (Navigator & { readonly standalone?: boolean }) | undefined;
    this.instalada = estaInstalada(ventana?.matchMedia?.bind(ventana), { standalone: navegador?.standalone });
    this.tipo = lectura.valido ? lectura.tipo : null;
    this.pideContrasena = this.tipo === 'email' && !this.enBackoffice;
    this.textos = this.pideContrasena ? TEXTOS_ALTA : TEXTOS[this.tipo === 'email_change' || this.tipo === 'invite' ? this.tipo : 'email'];
    this.reemplaza = this.tipo === 'email' || this.tipo === 'invite';
    if (lectura.valido) {
      this.tokenHash = lectura.tokenHash;
      if (this.reemplaza) void this.leerReportes();
    } else {
      this.error.set(lectura.error);
      this.paso.set('error');
    }
    enfocarTituloDelPaso(this.paso, this.titulo);
  }

  /**
   * «Confirmar» (enlace mágico del backoffice), «Confirmar» de `email_change` o «Aceptar la invitación»: verifica el
   * enlace una sola vez y sigue según su tipo. La confirmación del alta en `portal` y `todo` usa `confirmarYGuardar`.
   */
  protected async continuar(): Promise<void> {
    const tokenHash = this.tokenHash;
    const tipo = this.tipo;
    if (tokenHash === null || tipo === null || this.procesando() || this.bloqueado()) return;
    this.procesando.set(true);
    this.error.set(null);
    try {
      if (!(await this.verificar(tokenHash, tipo))) return;
      this.paso.set(tipo === 'email' ? 'listo' : 'contrasena');
    } finally {
      this.procesando.set(false);
    }
  }

  /**
   * «Confirmar y guardar» (alta en `portal` y `todo`), una sola acción: valida la contraseña sin Auth (vacía, corta,
   * larga o común no llegan a Auth), verifica el enlace y asegura la contraseña de la cuenta (`asegurar`).
   */
  protected async confirmarYGuardar(evento: Event): Promise<void> {
    evento.preventDefault();
    const tokenHash = this.tokenHash;
    if (tokenHash === null || this.procesando() || this.bloqueado()) return;
    this.procesando.set(true);
    this.error.set(null);
    this.errorClave.set(null);
    try {
      const clave = this.clave();
      const validacion = validarContrasenaNueva(clave, null, await this.cargarComunes());
      // Salir antes de verificar no confirma nada.
      if (this.destruida) return;
      if (!validacion.valida) {
        this.mostrarErrorClave(validacion.error);
        return;
      }
      if (!(await this.verificar(tokenHash, 'email'))) return;
      this.uidPorAsegurar = this.sesion.uid();
      await this.asegurar(clave);
    } finally {
      this.procesando.set(false);
    }
  }

  /** Paso `comprobar`: vuelve a asegurar la contraseña (la misma, u otra si la persona la cambia), sin volver a verificar. */
  protected async reintentar(evento: Event): Promise<void> {
    evento.preventDefault();
    if (this.procesando()) return;
    this.procesando.set(true);
    this.errorComprobar.set(null);
    this.errorClave.set(null);
    try {
      await this.asegurar(this.clave());
    } finally {
      this.procesando.set(false);
    }
  }

  /** «¿No es tu cuenta? Cerrar sesión»: cierra la sesión de este dispositivo; si quedó cerrada, lo dice. */
  protected async noEsMiCuenta(): Promise<void> {
    await this.cierre.cerrar();
    if (this.cierre.cerrada()) {
      this.clave.set('');
      this.uidPorAsegurar = null;
      this.paso.set('cerrada');
    }
  }

  /** Verifica el enlace una sola vez; `false` si no se pudo (el error queda a la vista y el token se descarta si venció). */
  private async verificar(tokenHash: string, tipo: TipoEnlaceCorreo): Promise<boolean> {
    try {
      const token = await this.pedirToken('verificar');
      await this.sesion.verificarEnlace(tokenHash, tipo, token);
    } catch (e) {
      const error = traducirErrorVerificacion(e, 'enlace');
      this.error.set(error);
      if (error.codigo === 'ACC-CODIGO') {
        this.tokenHash = null;
        this.paso.set('error');
      }
      return false;
    }
    this.tokenHash = null;
    return true;
  }

  /**
   * Asegura la contraseña de la cuenta que acaba de confirmarse. Primero la valida también con el correo, que solo se
   * conoce al verificar: si se le parece → `comprobar` con el error en el campo, sin llamar a Auth. Después
   * `comprobarContrasenaPropia(P)`: `propia` → `listo`; `ajena` → `protegerCuenta`; error → `comprobar` con «Reintentar».
   * Si la persona ya salió: termina igual y, si la contraseña no quedó asegurada, cierra la sesión local (sin navegar).
   */
  private async asegurar(clave: string): Promise<void> {
    const validacion = validarContrasenaNueva(clave, this.correo(), await this.cargarComunes());
    if (!validacion.valida) {
      if (this.destruida) return this.cerrarSinAsegurar();
      this.paso.set('comprobar');
      this.mostrarErrorClave(validacion.error);
      return;
    }
    let resultado: ResultadoComprobacionContrasena;
    try {
      resultado = await this.sesion.comprobarContrasenaPropia(clave);
    } catch (e) {
      if (this.destruida) return this.cerrarSinAsegurar();
      const error = traducirErrorContrasena(e);
      this.paso.set('comprobar');
      if (esErrorDeContrasenaNueva(error)) this.mostrarErrorClave(error);
      else this.errorComprobar.set(error);
      return;
    }
    if (resultado === 'ajena') {
      if (this.destruida) return this.cerrarSinAsegurar();
      await this.proteger();
      return;
    }
    this.uidPorAsegurar = null;
    this.clave.set('');
    if (!this.destruida) this.paso.set('listo');
  }

  /**
   * Cierra la sesión de este dispositivo (`cerrarSesion('local')`, sin esperar ni bloquear la navegación; auth-js la
   * borra aunque el servidor falle) cuando la persona salió sin que la contraseña de la cuenta quedara asegurada. Solo si
   * la sesión sigue siendo la de la cuenta del enlace: no la que `protegerCuenta` o «¿No es tu cuenta?» ya cerraron ni
   * otra abierta después.
   */
  private cerrarSinAsegurar(): void {
    const uid = this.uidPorAsegurar;
    this.clave.set('');
    if (uid === null || this.sesion.uid() !== uid) return;
    this.uidPorAsegurar = null;
    void this.sesion.cerrarSesion('local').catch(() => undefined);
  }

  /** La cuenta guarda otra contraseña (defensa): cierra la sesión local y lleva a crear una nueva con un código. */
  private async proteger(): Promise<void> {
    const correo = this.correo() ?? '';
    this.clave.set('');
    this.uidPorAsegurar = null;
    await protegerCuenta(this.sesion, this.router, correo);
  }

  private mostrarErrorClave(error: ErrorCredencialesHumano): void {
    this.errorClave.set(error);
    afterNextRender({ write: () => this.campoClave()?.enfocar() }, { injector: this.injector });
  }

  private async leerReportes(): Promise<void> {
    await this.sesion.listo();
    if (this.anonima()) this.reportes.set(await this.contarReportes());
  }
}
