import { ChangeDetectionStrategy, Component, Injector, afterNextRender, computed, effect, inject, signal, untracked, viewChild, type ElementRef } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideListChecks, lucideMail, lucideShieldCheck, lucideSmartphone, lucideUserRound } from '@ng-icons/lucide';

import { CaptchaComponent, pedidorCaptcha } from '../../compartido/captcha/captcha.component';
import { SesionService } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { BotonBackofficeComponent } from '../../compartido/ui/boton-backoffice.component';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { correoValido } from '../acceso/acceso.logica';
import { resumirHistorial } from '../seguimiento/historial.logica';
import { ReportesService } from '../seguimiento/reportes.service';
import { VincularCorreoComponent } from '../seguimiento/vincular-correo.component';
import {
  MENSAJE_ACCESO_PORTADA,
  MENSAJE_CORREO_CONFIRMADO,
  enmascararCorreo,
  estadoCuenta,
  resultadoAcceso,
  type ErrorCuentaHumano,
  type EstadoCuenta,
} from './cuenta.logica';
import { FormCodigoComponent } from './form-codigo.component';
import { alTransitarCuenta } from './transicion-cuenta';

const RUTA_MIS_REPORTES = '/mis-reportes';

/** Resumen corto de la portada: total y en revisión (solo con una sesión que ya existe). */
interface ResumenPortada {
  readonly total: number;
  readonly enRevision: number | null;
}

/**
 * Panel de acceso de la portada (S1–S4, DA-47). Lee la sesión que ya exista y NUNCA crea una al abrirse: ningún
 * `POST /auth/v1/*` hasta que la persona envía su correo.
 * - `sin_sesion`: entrar o crear cuenta con el correo (`SesionService.entrarOCrearConCorreo`, `shouldCreateUser: true`,
 *   CAPTCHA `otp`), mensaje neutro único y `qx-form-codigo` (`email`); con la cuenta creada sigue a «Mis reportes».
 * - `anonima`: cuántos reportes tiene este teléfono (conteo `head`) y `qx-vincular-correo` (conserva el `uid`).
 * - `pendiente_confirmacion`: código `email_change` del correo recién vinculado.
 * - `con_correo`: saludo con el correo enmascarado y resumen (total, en revisión).
 * - `personal`: lo mismo y «Ir al backoffice» (`qx-boton-backoffice`).
 * Nunca muestra score, señales, motivo ni validador. `data-testid`: `panel-acceso` (`data-estado`), `input-correo-portada`,
 * `btn-enviar-acceso`, `aviso-acceso-enviado`, `error-acceso-portada`, `btn-otro-correo`, `resumen-portada`,
 * `saludo-portada`, `lnk-historial-portada`, `lnk-cuenta-portada`.
 */
@Component({
  selector: 'qx-panel-acceso',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    NgIcon,
    AvisoComponent,
    BotonBackofficeComponent,
    BotonComponent,
    CaptchaComponent,
    EsqueletoComponent,
    FormCodigoComponent,
    VincularCorreoComponent,
  ],
  viewProviders: [provideIcons({ lucideListChecks, lucideMail, lucideShieldCheck, lucideSmartphone, lucideUserRound })],
  host: { 'data-testid': 'panel-acceso', '[attr.data-estado]': 'sesion.cargando() ? "cargando" : estado()' },
  template: `
    <section class="panel" aria-labelledby="titulo-panel-acceso">
      @if (sesion.cargando()) {
        <h2 id="titulo-panel-acceso" class="qx-visually-hidden">Tu cuenta</h2>
        <qx-esqueleto [lineas]="3" alto="20px" />
      } @else {
        @switch (estado()) {
          @case ('sin_sesion') {
            <h2 id="titulo-panel-acceso"><ng-icon name="lucideMail" size="24" strokeWidth="1.5" aria-hidden="true" />Entra o crea tu cuenta</h2>
            <p class="texto">Con tu correo guardas tus reportes y los ves desde cualquier teléfono. Sin contraseñas: te enviamos un enlace y un código.</p>
            @if (enviadoA(); as destino) {
              <qx-aviso tono="info" testid="aviso-acceso-enviado">{{ mensajeEnviado }}</qx-aviso>
              <qx-form-codigo [correo]="destino" tipo="email" [bloqueado]="!supabase.configurado" />
              <button type="button" class="enlace" data-testid="btn-otro-correo" (click)="usarOtroCorreo()">Usar otro correo</button>
            } @else {
              <form class="formulario" novalidate (submit)="enviar($event)" aria-labelledby="titulo-panel-acceso">
                <label for="correo-portada">Tu correo</label>
                <div class="fila">
                  <input
                    #campoCorreo
                    id="correo-portada"
                    type="email"
                    autocomplete="email"
                    inputmode="email"
                    placeholder="tu@correo.com"
                    required
                    [value]="correo()"
                    (input)="correo.set(valor($event))"
                    aria-describedby="error-acceso-portada"
                    data-testid="input-correo-portada"
                  />
                  <qx-boton tipo="submit" testid="btn-enviar-acceso" [ocupado]="enviando()" [deshabilitado]="!supabase.configurado">Enviarme el enlace o código</qx-boton>
                </div>
                <qx-captcha />
                <p id="error-acceso-portada" class="error" aria-live="polite" data-testid="error-acceso-portada">
                  @if (error(); as e) {
                    {{ e.mensaje }} <span class="codigo">({{ e.codigo }})</span>
                  }
                </p>
              </form>
              <p class="nota"><ng-icon name="lucideShieldCheck" size="20" strokeWidth="1.5" aria-hidden="true" />¿Prefieres no dar tu correo? Puedes reportar sin cuenta; tus reportes quedan en este teléfono.</p>
            }
          }
          @case ('anonima') {
            <h2 id="titulo-panel-acceso"><ng-icon name="lucideSmartphone" size="24" strokeWidth="1.5" aria-hidden="true" />Tus reportes en este teléfono</h2>
            <p class="resumen" data-testid="resumen-portada" [attr.data-total]="resumen()?.total ?? null">{{ textoConteoAnonimo() }}</p>
            <qx-vincular-correo class="vincular" />
            <a routerLink="/mis-reportes" class="enlace-fuerte" data-testid="lnk-historial-portada">
              <ng-icon name="lucideListChecks" size="20" strokeWidth="1.5" aria-hidden="true" />Ver mi historial
            </a>
          }
          @case ('pendiente_confirmacion') {
            <h2 id="titulo-panel-acceso"><ng-icon name="lucideMail" size="24" strokeWidth="1.5" aria-hidden="true" />Confirma tu correo</h2>
            <p class="texto">Te enviamos un enlace y un código a <strong>{{ correoEnmascarado() }}</strong>.</p>
            <qx-form-codigo [correo]="correoPendiente()" tipo="email_change" />
          }
          @default {
            <h2 id="titulo-panel-acceso" data-testid="saludo-portada"><ng-icon name="lucideUserRound" size="24" strokeWidth="1.5" aria-hidden="true" />Hola, {{ correoEnmascarado() }}</h2>
            @if (confirmado()) {
              <qx-aviso tono="success" testid="aviso-correo-confirmado">{{ mensajeConfirmado }}</qx-aviso>
            }
            <p class="resumen" data-testid="resumen-portada" [attr.data-total]="resumen()?.total ?? null" [attr.data-en-revision]="resumen()?.enRevision ?? null">
              {{ textoResumen() }}
            </p>
            <div class="acciones">
              <a routerLink="/mis-reportes" class="enlace-fuerte" data-testid="lnk-historial-portada">
                <ng-icon name="lucideListChecks" size="20" strokeWidth="1.5" aria-hidden="true" />Mi historial
              </a>
              <a routerLink="/mi-cuenta" class="enlace-fuerte" data-testid="lnk-cuenta-portada">
                <ng-icon name="lucideUserRound" size="20" strokeWidth="1.5" aria-hidden="true" />Mi cuenta
              </a>
            </div>
            @if (estado() === 'personal') {
              <div class="personal">
                <p class="texto">Tu cuenta es del equipo de validación.</p>
                <qx-boton-backoffice />
              </div>
            }
          }
        }
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .panel { display: flex; flex-direction: column; gap: var(--qx-space-3); padding: var(--qx-space-5); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); background: var(--qx-bg); box-shadow: var(--qx-shadow-1); }
    h2 { display: flex; align-items: center; gap: var(--qx-space-2); margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); overflow-wrap: anywhere; }
    h2 ng-icon { flex: none; color: var(--qx-text-link); }
    p { margin: 0; }
    .texto { color: var(--qx-text-body); }
    .resumen { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .formulario { display: flex; flex-direction: column; gap: var(--qx-space-2); }
    label { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .fila { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); min-width: 0; }
    input[type='email'] {
      flex: 1 1 220px; min-width: 0; max-width: 100%; box-sizing: border-box;
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border);
      border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); font-size: var(--qx-size-body);
    }
    .error { min-height: 1.5em; color: var(--qx-danger); font-size: var(--qx-size-sm); }
    .codigo { font-family: var(--qx-font-mono); }
    .nota { display: flex; gap: var(--qx-space-2); align-items: flex-start; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .nota ng-icon { flex: none; }
    .vincular { margin-top: 0; }
    .acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2) var(--qx-space-4); }
    .enlace-fuerte { display: inline-flex; align-items: center; gap: var(--qx-space-2); min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); text-decoration: none; }
    .enlace {
      align-self: flex-start; min-height: var(--qx-tap-min); padding: 0; border: 0; background: transparent; color: var(--qx-text-link);
      font: var(--qx-weight-bold) var(--qx-size-body) / 1 var(--qx-font); text-decoration: underline; cursor: pointer;
    }
    .enlace:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); }
    .personal { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--qx-space-3); padding-top: var(--qx-space-3); border-top: 1px solid var(--qx-border-soft); }
  `,
})
export class PanelAccesoComponent {
  protected readonly sesion = inject(SesionService);
  protected readonly supabase = inject(SupabaseService);
  private readonly reportes = inject(ReportesService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly captcha = viewChild(CaptchaComponent);
  private readonly campoCorreo = viewChild<ElementRef<HTMLInputElement>>('campoCorreo');
  private readonly pedirToken = pedidorCaptcha(() => this.captcha());

  protected readonly estado = computed<EstadoCuenta>(() => estadoCuenta(this.sesion.usuario(), this.sesion.rol()));
  protected readonly correoEnmascarado = computed(() => enmascararCorreo(this.sesion.usuario()?.email || this.sesion.usuario()?.new_email));
  protected readonly correoPendiente = computed(() => this.sesion.usuario()?.new_email ?? '');

  protected readonly correo = signal('');
  protected readonly enviando = signal(false);
  protected readonly enviadoA = signal<string | null>(null);
  protected readonly error = signal<ErrorCuentaHumano | null>(null);
  protected readonly mensajeEnviado = MENSAJE_ACCESO_PORTADA;
  protected readonly confirmado = signal(false);
  protected readonly mensajeConfirmado = MENSAJE_CORREO_CONFIRMADO;

  protected readonly resumen = signal<ResumenPortada | null>(null);
  protected readonly textoConteoAnonimo = computed(() => {
    const total = this.resumen()?.total;
    if (total === undefined) return 'Tus reportes quedan ligados a este teléfono.';
    if (total === 0) return 'Aún no has enviado reportes desde este teléfono.';
    return total === 1 ? 'Tienes 1 reporte ligado a este teléfono.' : `Tienes ${total} reportes ligados a este teléfono.`;
  });
  protected readonly textoResumen = computed(() => {
    const r = this.resumen();
    if (!r) return 'Tus reportes están guardados con tu correo.';
    if (r.total === 0) return 'Aún no tienes reportes. Cuando envíes uno, aquí verás en qué va.';
    const total = r.total === 1 ? '1 reporte' : `${r.total} reportes`;
    return r.enRevision ? `${total} · ${r.enRevision} en revisión` : `${total} · ninguno en revisión`;
  });

  private solicitud = 0;

  constructor() {
    // El resumen se lee solo con una sesión que ya existe (nunca crea una): conteo `head` para la anónima y la columna
    // `estado` para las cuentas con correo. Se vuelve a leer cuando cambia la persona o su estado.
    effect(() => {
      const estado = this.estado();
      const uid = this.sesion.uid();
      untracked(() => void this.cargarResumen(estado, uid));
    });
    alTransitarCuenta(this.sesion, (transicion) => {
      if (transicion === 'correo_confirmado') this.confirmado.set(true);
      else if (this.enviadoA() !== null) void this.router.navigateByUrl(RUTA_MIS_REPORTES);
    });
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  protected usarOtroCorreo(): void {
    this.enviadoA.set(null);
    this.error.set(null);
    afterNextRender(() => this.campoCorreo()?.nativeElement.focus(), { injector: this.injector });
  }

  protected async enviar(evento: Event): Promise<void> {
    evento.preventDefault();
    if (this.enviando() || !this.supabase.configurado) return;
    const email = this.correo().trim();
    if (!correoValido(email)) {
      this.error.set({ codigo: 'ACC-DATOS', mensaje: 'Escribe un correo válido para recibir el enlace y el código.' });
      return;
    }
    this.enviando.set(true);
    this.error.set(null);
    try {
      const token = await this.pedirToken('otp');
      await this.sesion.entrarOCrearConCorreo(email, `${globalThis.location.origin}/mi-cuenta`, token);
      this.enviadoA.set(email);
    } catch (e) {
      const resultado = resultadoAcceso(e, MENSAJE_ACCESO_PORTADA);
      if (resultado.tipo === 'enviado') this.enviadoA.set(email);
      else this.error.set({ codigo: resultado.codigo, mensaje: resultado.mensaje });
    } finally {
      this.enviando.set(false);
    }
  }

  private async cargarResumen(estado: EstadoCuenta, uid: string | null): Promise<void> {
    const n = ++this.solicitud;
    this.resumen.set(null);
    if (!uid || !this.supabase.configurado || estado === 'sin_sesion') return;
    try {
      if (estado === 'anonima' || estado === 'pendiente_confirmacion') {
        const total = await this.reportes.contar();
        if (n === this.solicitud && total !== null) this.resumen.set({ total, enRevision: null });
        return;
      }
      const filas = await this.reportes.estados();
      if (n !== this.solicitud || filas === null) return;
      const grupos = resumirHistorial(filas);
      this.resumen.set({ total: filas.length, enRevision: grupos.en_revision });
    } catch {
      // Sin red: el panel sigue sin resumen.
    }
  }
}
