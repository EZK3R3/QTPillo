import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, input, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { CaptchaComponent, pedidorCaptcha } from '../../compartido/captcha/captcha.component';
import { URL_BACKOFFICE } from '../../compartido/clientes/navegacion-backoffice.service';
import { SesionService, type RolUsuario } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { urlBackoffice } from '../../compartido/superficie/superficie';
import { SUPERFICIE } from '../../compartido/superficie/superficie-activa';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { ALMACEN_COLA, crearAlmacenCola } from '../captura/servicios/almacen-cola';
import { AvisoReemplazoSesionComponent } from '../credenciales/aviso-reemplazo-sesion.component';
import { CampoContrasenaComponent } from '../credenciales/campo-contrasena.component';
import {
  MENSAJE_CONTRASENA_VACIA,
  destinoTrasAcceso,
  errorCredenciales,
  redireccionCorreo,
  resultadoEnvioNeutro,
  traducirErrorEntrada,
  type DestinoTrasAcceso,
} from '../credenciales/credenciales.logica';
import { TarjetaPuenteComponent } from '../credenciales/tarjeta-puente.component';
import { ReportesService } from '../seguimiento/reportes.service';
import { enmascararCorreo, textoEsperaReenvio, validarCorreo, type ErrorCuentaHumano } from './cuenta.logica';
import { FormCodigoComponent } from './form-codigo.component';
import { crearRelojReenvio } from './reloj-reenvio';
import { alTransitarCuenta } from './transicion-cuenta';

/** `formulario`: correo y contraseña; `confirmar`: código del correo sin confirmar (ACC-CONFIRMAR); `hecho`: con sesión. */
export type PasoIngresar = 'formulario' | 'confirmar' | 'hecho';

const MENSAJE_SIN_CONFIGURAR = 'El acceso con cuenta no está disponible en esta instalación. Inténtalo más tarde.';

/**
 * Iniciar sesión con correo y contraseña (`/ingresar?volver=`, DA-76, AC-02, AC-03, AC-04). Abrirla no llama a Auth.
 * - `entrarConContrasena` con el token `contrasena` del CAPTCHA; el error se traduce con `traducirErrorEntrada`:
 *   contraseña errónea, correo inexistente, cuenta sin contraseña o bloqueada → el mismo `ACC-CREDENCIALES` (E2.2).
 * - `ACC-CONFIRMAR` (correo sin confirmar, solo con la contraseña correcta): reenvía el código del alta
 *   (`reenviarCorreo('signup', …)`, respuesta neutra) y pide el código `email` aquí mismo; «Reenviar» a los 60 s (E2.3).
 * - Con sesión: `destinoTrasAcceso(rol, superficie, volver)` → navega a `volver` seguro o `/mis-reportes`; el personal
 *   ve `qx-tarjeta-puente` y nunca sale solo al backoffice (AC-03). Si Auth avisa que la contraseña es débil, la sesión
 *   queda creada y la pantalla sugiere cambiarla en Mi cuenta antes de continuar (E2.5).
 * - Sesión anónima con reportes o envíos pendientes: `qx-aviso-reemplazo-sesion` con casilla obligatoria y la
 *   alternativa «Crear cuenta con estos reportes» (AC-04 E4.1). Con otra cuenta abierta, aviso informativo (E4.2).
 * La contraseña vive solo en memoria del componente. Nunca muestra score, señales ni payload de custodia.
 */
@Component({
  selector: 'qx-ingresar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    AvisoComponent,
    AvisoReemplazoSesionComponent,
    BotonComponent,
    CampoContrasenaComponent,
    CaptchaComponent,
    FormCodigoComponent,
    TarjetaPuenteComponent,
  ],
  template: `
    <section class="qx-container-narrow pantalla" data-testid="pantalla-ingresar" [attr.data-paso]="paso()">
      <h1>Iniciar sesión</h1>
      @switch (paso()) {
        @case ('formulario') {
          <p class="intro">Entra con el correo y la contraseña de tu cuenta. Para reportar no necesitas cuenta.</p>

          @if (!supabase.configurado) {
            <qx-aviso tono="danger" titulo="Sin conexión configurada" testid="aviso-sin-configurar">{{ mensajeSinConfigurar }} (ACC-CONFIG)</qx-aviso>
          }

          @if (yaDentro()) {
            <qx-aviso tono="info" titulo="Ya iniciaste sesión" testid="aviso-ya-dentro">
              <p class="texto-aviso">Estás en la cuenta {{ correoActual() }}. Si entras con otra, esa sesión se cierra en este dispositivo.</p>
              <a routerLink="/mi-cuenta" data-testid="lnk-seguir-cuenta">Seguir con esta cuenta</a>
            </qx-aviso>
          }

          @if (anonima() && reportes() !== undefined) {
            <qx-aviso-reemplazo-sesion [reportes]="reportes() ?? null" [(confirmado)]="confirmaReemplazo" />
            @if (hayQuePerder()) {
              <p class="alternativa">
                ¿Prefieres conservarlos?
                <a routerLink="/crear-cuenta" [queryParams]="parametrosVolver()" data-testid="lnk-crear-cuenta-conversion">Crear cuenta con estos reportes</a>
              </p>
            }
          }

          <form class="formulario" novalidate data-testid="form-ingresar" (submit)="entrar($event)" aria-label="Iniciar sesión">
            <div class="campo">
              <label for="correo-ingresar">Correo</label>
              <input
                #campoCorreo
                id="correo-ingresar"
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
                [attr.aria-describedby]="errorCorreo() ? 'error-correo-ingresar' : null"
                data-testid="input-correo-ingresar"
              />
              @if (errorCorreo(); as e) {
                <p id="error-correo-ingresar" class="error" data-testid="error-correo-ingresar">{{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span></p>
              }
            </div>
            <qx-campo-contrasena #campoContrasena id="ingresar" etiqueta="Contraseña" modo="actual" [error]="errorContrasena()" [(valor)]="contrasena" />
            <qx-captcha />
            <p id="error-ingresar" class="error" aria-live="polite" data-testid="error-ingresar">
              @if (error(); as e) {
                {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
              }
            </p>
            <qx-boton tipo="submit" testid="btn-ingresar" [ocupado]="enviando()" [deshabilitado]="bloqueado()">Iniciar sesión</qx-boton>
          </form>

          <nav class="enlaces" aria-label="Otras opciones de acceso">
            <a routerLink="/recuperar-contrasena" data-testid="lnk-recuperar">¿Olvidaste tu contraseña?</a>
            <p>¿Aún no tienes cuenta? <a routerLink="/crear-cuenta" [queryParams]="parametrosVolver()" data-testid="lnk-crear-cuenta">Crear cuenta</a></p>
            <p>
              ¿Eres del equipo de validación?
              @if (entrarPersonalExterno(); as url) {
                <a [href]="url" data-testid="lnk-entrar-personal">Entra directo al backoffice</a>
              } @else {
                <a routerLink="/entrar" data-testid="lnk-entrar-personal">Entra directo al backoffice</a>
              }
            </p>
          </nav>
        }
        @case ('confirmar') {
          <h2 #titulo tabindex="-1">Confirma tu correo</h2>
          <p class="aviso-confirmar" data-testid="error-ingresar">
            @if (error(); as e) {
              {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
            }
          </p>
          <p class="detalle">Correo: <strong data-testid="correo-confirmar-ingresar">{{ correoPorConfirmar() }}</strong></p>
          <qx-form-codigo [correo]="correoPorConfirmar()" tipo="email" [enfocarAlAparecer]="false" (verificado)="alConfirmar()" />
          <div class="reenvio">
            <qx-boton
              variante="secundaria"
              testid="btn-reenviar-confirmacion"
              [ocupado]="reenviando()"
              [deshabilitado]="reloj.segundos() > 0"
              (pulsado)="reenviar()"
            >
              Reenviar código
            </qx-boton>
            <p class="espera" data-testid="espera-reenvio-ingresar">{{ textoEspera() }}</p>
          </div>
          <p class="error" aria-live="polite" data-testid="error-reenvio-ingresar">
            @if (errorReenvio(); as e) {
              {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
            }
          </p>
          <qx-captcha />
          <button type="button" class="enlace" data-testid="btn-volver-ingresar" (click)="volverAlFormulario()">Volver a iniciar sesión</button>
        }
        @case ('hecho') {
          @if (sesion.contrasenaDebil()) {
            <qx-aviso tono="warning" titulo="Te recomendamos cambiar tu contraseña" testid="aviso-contrasena-debil">
              <p class="texto-aviso">
                Ya entraste, pero tu contraseña no cumple la política de seguridad actual. Cámbiala cuando puedas en
                <a routerLink="/mi-cuenta">Mi cuenta</a>.
              </p>
            </qx-aviso>
          }
          @switch (destino()?.tipo) {
            @case ('puente') {
              <qx-tarjeta-puente (seguir)="seguir()" />
            }
            @case ('sin_acceso') {
              <h2 #titulo tabindex="-1">Tu cuenta no tiene acceso aquí</h2>
              <qx-aviso tono="warning" testid="aviso-sin-acceso">Esta cuenta no es del equipo de validación. Para reportar y seguir tus reportes, usa el portal ciudadano.</qx-aviso>
            }
            @default {
              <h2 #titulo tabindex="-1">Ya entraste a tu cuenta</h2>
              <qx-boton testid="btn-continuar-ingresar" (pulsado)="seguir()">Continuar</qx-boton>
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
    .intro, .detalle, .alternativa, .aviso-confirmar { margin: 0; }
    .intro { color: var(--qx-text-muted); }
    .formulario { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    .campo { display: flex; flex-direction: column; gap: var(--qx-space-1); }
    label { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    input[type='email'] {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border);
      border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text);
    }
    input[aria-invalid='true'] { border-color: var(--qx-danger); }
    .error { margin: 0; min-height: 1.5em; color: var(--qx-danger); font-size: var(--qx-size-sm); }
    .aviso-confirmar { color: var(--qx-text-body); }
    .codigo { font-family: var(--qx-font-mono); }
    .texto-aviso { margin: 0 0 var(--qx-space-2); font-size: var(--qx-size-sm); }
    .enlaces { display: flex; flex-direction: column; gap: var(--qx-space-1); }
    .enlaces p { margin: 0; }
    .enlaces a, .alternativa a, qx-aviso a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
    .reenvio { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-3); }
    .espera { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .enlace {
      align-self: flex-start; min-height: var(--qx-tap-min); padding: 0; border: 0; background: transparent; color: var(--qx-text-link);
      font: var(--qx-weight-bold) var(--qx-size-body) / var(--qx-lh-body) var(--qx-font); text-decoration: underline; cursor: pointer;
    }
  `,
})
export class IngresarComponent {
  /** `?volver=`: se valida con `destinoTrasAcceso` (nunca un origen ajeno, una página de credenciales ni del personal). */
  readonly volver = input<string | undefined>();

  protected readonly sesion = inject(SesionService);
  protected readonly supabase = inject(SupabaseService);
  private readonly superficie = inject(SUPERFICIE);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly reportesService = inject(ReportesService);
  private readonly almacen = inject(ALMACEN_COLA, { optional: true });
  private readonly baseBackoffice = inject(URL_BACKOFFICE).trim().replace(/\/+$/, '');
  private readonly captcha = viewChild(CaptchaComponent);
  private readonly campoCorreo = viewChild<ElementRef<HTMLInputElement>>('campoCorreo');
  private readonly campoContrasena = viewChild<CampoContrasenaComponent>('campoContrasena');
  private readonly titulo = viewChild<ElementRef<HTMLHeadingElement>>('titulo');
  private readonly pedirToken = pedidorCaptcha(() => this.captcha());
  protected readonly reloj = crearRelojReenvio();

  protected readonly mensajeSinConfigurar = MENSAJE_SIN_CONFIGURAR;
  protected readonly paso = signal<PasoIngresar>('formulario');
  protected readonly correo = signal('');
  protected readonly contrasena = signal('');
  protected readonly enviando = signal(false);
  protected readonly error = signal<ErrorCuentaHumano | null>(null);
  protected readonly errorCorreo = signal<ErrorCuentaHumano | null>(null);
  protected readonly errorContrasena = signal<ErrorCuentaHumano | null>(null);
  protected readonly correoPorConfirmar = signal('');
  protected readonly reenviando = signal(false);
  protected readonly errorReenvio = signal<ErrorCuentaHumano | null>(null);
  protected readonly destino = signal<DestinoTrasAcceso | null>(null);
  protected readonly textoEspera = computed(() => textoEsperaReenvio(this.reloj.segundos()));

  /** Reportes y envíos pendientes de la sesión anónima: `undefined` mientras se leen, `null` si no se pudieron leer. */
  protected readonly reportes = signal<number | null | undefined>(undefined);
  private readonly pendientes = signal<number | null | undefined>(undefined);
  protected readonly confirmaReemplazo = signal(false);

  protected readonly anonima = computed(() => this.sesion.tieneSesion() && this.sesion.esAnonimo());
  /** Otra cuenta abierta en el dispositivo (aviso informativo, sin casilla); no durante el propio envío. */
  protected readonly yaDentro = computed(() => !this.enviando() && this.sesion.tieneSesion() && !this.sesion.esAnonimo());
  protected readonly correoActual = computed(() => enmascararCorreo(this.sesion.usuario()?.email));
  protected readonly hayQuePerder = computed(() => {
    const reportes = this.reportes();
    const pendientes = this.pendientes();
    if (reportes === undefined || pendientes === undefined) return false;
    return reportes !== 0 || pendientes !== 0;
  });
  protected readonly bloqueado = computed(() => !this.supabase.configurado || (this.anonima() && !this.confirmaReemplazo()));
  protected readonly parametrosVolver = computed(() => {
    const volver = this.volver();
    return volver ? { volver } : {};
  });
  /** `/entrar` del personal: en el origen del backoffice si vive en otro dominio (`PUBLIC_BACKOFFICE_URL`). */
  protected readonly entrarPersonalExterno = computed(() => (this.baseBackoffice ? urlBackoffice(this.baseBackoffice, '/entrar') : null));

  private continuando = false;

  constructor() {
    void this.contarLoQueSeReemplaza();
    // Confirmación por enlace en otra pestaña mientras se espera el código: la sesión llega por el almacenamiento.
    alTransitarCuenta(this.sesion, (transicion) => {
      if (this.paso() === 'confirmar' && transicion === 'entro_con_cuenta') void this.alConfirmar();
    });
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  protected async entrar(evento: Event): Promise<void> {
    evento.preventDefault();
    if (this.enviando() || this.bloqueado()) return;
    const email = this.correo().trim();
    const errorCorreo = validarCorreo(email);
    const errorContrasena: ErrorCuentaHumano | null = this.contrasena() ? null : { codigo: 'ACC-DATOS', mensaje: MENSAJE_CONTRASENA_VACIA };
    this.errorCorreo.set(errorCorreo);
    this.errorContrasena.set(errorContrasena);
    this.error.set(null);
    if (errorCorreo) {
      this.campoCorreo()?.nativeElement.focus();
      return;
    }
    if (errorContrasena) {
      this.campoContrasena()?.enfocar();
      return;
    }
    this.enviando.set(true);
    try {
      const token = await this.pedirToken('contrasena');
      const rol = await this.sesion.entrarConContrasena(email, this.contrasena(), token);
      this.contrasena.set('');
      await this.resolverDestino(rol);
    } catch (e) {
      const error = traducirErrorEntrada(e);
      this.error.set(error);
      if (error.codigo === 'ACC-CONFIRMAR') {
        // Auth solo responde `email_not_confirmed` con la contraseña correcta: reenviar no revela nada.
        this.contrasena.set('');
        await this.enviarConfirmacion(email);
        this.correoPorConfirmar.set(email);
        this.irAPaso('confirmar');
      } else if (error.codigo === 'ACC-CREDENCIALES') {
        this.campoContrasena()?.enfocar();
      }
    } finally {
      this.enviando.set(false);
    }
  }

  protected async reenviar(): Promise<void> {
    if (this.reenviando() || this.reloj.segundos() > 0) return;
    await this.enviarConfirmacion(this.correoPorConfirmar());
  }

  protected volverAlFormulario(): void {
    this.error.set(null);
    this.errorReenvio.set(null);
    this.paso.set('formulario');
    afterNextRender(() => this.campoCorreo()?.nativeElement.focus(), { injector: this.injector });
  }

  /** Código `email` verificado aquí (o sesión llegada desde otra pestaña): la cuenta quedó confirmada y abierta. */
  protected async alConfirmar(): Promise<void> {
    if (this.continuando) return;
    this.continuando = true;
    const rol = this.sesion.rol() ?? (await this.sesion.refrescarRol());
    await this.resolverDestino(rol);
  }

  /** «Continuar» o «Seguir en el portal»: navega al destino ya validado. */
  protected seguir(): void {
    const destino = this.destino();
    if (destino && destino.tipo !== 'sin_acceso') void this.router.navigateByUrl(destino.destino);
  }

  private async resolverDestino(rol: RolUsuario | null): Promise<void> {
    const destino = destinoTrasAcceso(rol, this.superficie, this.volver());
    if (destino.tipo === 'navegar' && !this.sesion.contrasenaDebil()) {
      await this.router.navigateByUrl(destino.destino);
      return;
    }
    this.destino.set(destino);
    this.irAPaso('hecho');
  }

  /** Reenvío del código del alta (`signup`) con la respuesta neutra del alta; un error que no depende de la cuenta se dice. */
  private async enviarConfirmacion(email: string): Promise<void> {
    const redirigirA = redireccionCorreo(globalThis.location?.origin);
    if (!redirigirA) {
      this.errorReenvio.set(errorCredenciales('ACC-CONFIG'));
      this.reloj.liberar();
      return;
    }
    this.reenviando.set(true);
    let fallo: unknown = null;
    try {
      const token = await this.pedirToken('otp');
      await this.sesion.reenviarCorreo('signup', email, redirigirA, token);
    } catch (e) {
      fallo = e;
    } finally {
      this.reenviando.set(false);
    }
    const resultado = resultadoEnvioNeutro(fallo, 'alta');
    if (resultado.tipo === 'enviado') {
      this.errorReenvio.set(null);
      this.reloj.marcarEnvio();
    } else {
      this.errorReenvio.set({ codigo: resultado.codigo, mensaje: resultado.mensaje });
      this.reloj.liberar();
    }
  }

  private irAPaso(paso: PasoIngresar): void {
    this.paso.set(paso);
    afterNextRender(() => this.titulo()?.nativeElement.focus(), { injector: this.injector });
  }

  /** Con una sesión anónima, cuántos reportes enviados y envíos en cola tiene: deciden el aviso de reemplazo (AC-04). */
  private async contarLoQueSeReemplaza(): Promise<void> {
    try {
      await this.sesion.listo();
    } catch {
      return;
    }
    const uid = this.sesion.uid();
    if (!this.anonima() || !uid) return;
    const [reportes, pendientes] = await Promise.all([this.contarReportes(), this.contarPendientes(uid)]);
    this.pendientes.set(pendientes);
    this.reportes.set(reportes);
  }

  private async contarReportes(): Promise<number | null> {
    if (!this.supabase.configurado) return null;
    try {
      return await this.reportesService.contar();
    } catch {
      return null;
    }
  }

  private async contarPendientes(uid: string): Promise<number | null> {
    try {
      const almacen = this.almacen ?? crearAlmacenCola();
      return (await almacen.listar()).filter((entrada) => entrada.uid === uid).length;
    } catch {
      return null;
    }
  }
}
