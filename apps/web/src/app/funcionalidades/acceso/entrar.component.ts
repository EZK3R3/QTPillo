import { ChangeDetectionStrategy, Component, computed, inject, input, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { CaptchaComponent, pedidorCaptcha } from '../../compartido/captcha/captcha.component';
import { SesionService } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { ALMACEN_COLA, crearAlmacenCola } from '../captura/servicios/almacen-cola';
import {
  MENSAJE_ENLACE_ENVIADO,
  correoValido,
  destinoSeguro,
  traducirErrorAcceso,
  type ErrorAccesoHumano,
} from './acceso.logica';

/**
 * Entrada del personal (validador/administrador): correo + contraseña o enlace mágico solo para
 * cuentas existentes. Los mensajes no revelan si el correo existe. Si en el dispositivo hay una
 * sesión anónima (ciudadano), avisa —con el número de envíos en cola si se puede leer— y exige
 * confirmación antes de reemplazarla. Con el CAPTCHA activo (DA-19) pide un token `contrasena` u `otp`
 * antes de llamar a Auth; sin clave no hay widget ni token.
 */
@Component({
  selector: 'qx-entrar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, BotonComponent, CaptchaComponent, RouterLink],
  template: `
    <section class="qx-container-narrow pantalla" data-testid="pantalla-entrar">
      <h1>Entrar al backoffice</h1>
      <p class="intro">Acceso para el personal de validación y administración. Para reportar una infracción no necesitas cuenta.</p>

      @if (yaDentro()) {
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
          <input id="correo" type="email" autocomplete="username" required [value]="correo()" (input)="correo.set(valor($event))" data-testid="input-correo" />
        </div>
        <div class="campo">
          <label for="contrasena">Contraseña</label>
          <input id="contrasena" type="password" autocomplete="current-password" required [value]="contrasena()" (input)="contrasena.set(valor($event))" data-testid="input-contrasena" />
        </div>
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
    </section>
  `,
  styles: `
    .pantalla { display: flex; flex-direction: column; gap: var(--qx-space-4); max-width: 32rem; }
    h1 { margin: 0; }
    .intro { margin: 0; color: var(--qx-text-muted); }
    .formulario { display: flex; flex-direction: column; gap: var(--qx-space-3); }
    .campo { display: flex; flex-direction: column; gap: var(--qx-space-1); }
    label { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    input[type='email'], input[type='password'] {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border);
      border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text);
    }
    .error { margin: 0; min-height: 1.5em; color: var(--qx-danger); font-size: var(--qx-size-sm); }
    .codigo { font-family: var(--qx-font-mono); }
    .acciones { display: flex; gap: var(--qx-space-2); flex-wrap: wrap; }
    .texto-aviso { margin: 0 0 var(--qx-space-2); font-size: var(--qx-size-sm); }
    .casilla { display: flex; align-items: center; gap: var(--qx-space-2); font-weight: var(--qx-weight-bold); min-height: var(--qx-tap-min); }
    .casilla input { width: 20px; height: 20px; }
  `,
})
export class EntrarComponent {
  /** Query param `volver`, validado con `destinoSeguro`. */
  readonly volver = input<string | undefined>();

  protected readonly supabase = inject(SupabaseService);
  private readonly sesion = inject(SesionService);
  private readonly router = inject(Router);
  private readonly almacen = inject(ALMACEN_COLA, { optional: true });
  private readonly captcha = viewChild(CaptchaComponent);
  private readonly pedirToken = pedidorCaptcha(() => this.captcha());

  protected readonly mensajeEnlace = MENSAJE_ENLACE_ENVIADO;
  protected readonly correo = signal('');
  protected readonly contrasena = signal('');
  protected readonly enviando = signal<'contrasena' | 'enlace' | null>(null);
  protected readonly error = signal<ErrorAccesoHumano | null>(null);
  protected readonly enlaceEnviado = signal(false);
  protected readonly confirmaReemplazo = signal(false);
  protected readonly pendientes = signal<number | null>(null);

  protected readonly destino = computed(() => destinoSeguro(this.volver()));
  protected readonly anonima = computed(() => this.sesion.tieneSesion() && this.sesion.esAnonimo());
  protected readonly yaDentro = computed(() => this.sesion.tieneSesion() && !this.sesion.esAnonimo() && this.sesion.esBackoffice());
  protected readonly bloqueado = computed(() => !this.supabase.configurado || (this.anonima() && !this.confirmaReemplazo()));

  constructor() {
    void this.contarPendientes();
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
    if (!correoValido(email) || !this.contrasena()) {
      this.error.set({ codigo: 'ACC-DATOS', mensaje: 'Escribe tu correo y tu contraseña.' });
      return;
    }
    this.enviando.set('contrasena');
    this.error.set(null);
    try {
      const token = await this.pedirToken('contrasena');
      await this.sesion.entrarConContrasena(email, this.contrasena(), token);
      this.contrasena.set('');
      await this.router.navigateByUrl(this.destino());
    } catch (e) {
      this.error.set(traducirErrorAcceso(e));
    } finally {
      this.enviando.set(null);
    }
  }

  protected async enviarEnlace(): Promise<void> {
    if (this.enviando() || this.bloqueado()) return;
    const email = this.correo().trim();
    if (!correoValido(email)) {
      this.error.set({ codigo: 'ACC-DATOS', mensaje: 'Escribe un correo válido para recibir el enlace.' });
      return;
    }
    this.enviando.set('enlace');
    this.error.set(null);
    try {
      const token = await this.pedirToken('otp');
      await this.sesion.entrarConEnlace(email, new URL(this.destino(), globalThis.location.origin).toString(), token);
      this.enlaceEnviado.set(true);
    } catch (e) {
      const traducido = traducirErrorAcceso(e);
      // Credenciales/usuario inexistente → mismo mensaje de «enviado»: no se revela si la cuenta existe.
      if (traducido.codigo === 'ACC-CREDENCIALES') this.enlaceEnviado.set(true);
      else this.error.set(traducido);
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
