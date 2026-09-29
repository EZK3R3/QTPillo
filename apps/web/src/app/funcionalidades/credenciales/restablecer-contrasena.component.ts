import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';

import { CaptchaComponent, pedidorCaptcha } from '../../compartido/captcha/captcha.component';
import { SesionService } from '../../compartido/clientes/sesion.service';
import { SUPERFICIE } from '../../compartido/superficie/superficie-activa';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { BotonComponent, MENSAJE_FALTAN_OBLIGATORIOS } from '../../compartido/ui/boton.component';
import { AvisoReemplazoSesionComponent } from './aviso-reemplazo-sesion.component';
import { destinoTrasAcceso, enmascararCorreo, traducirErrorVerificacion, type ErrorCredencialesHumano } from './credenciales.logica';
import { DestinoCredencialesComponent } from './destino-credenciales.component';
import { FormContrasenaNuevaComponent } from './form-contrasena-nueva.component';
import {
  CONTAR_REPORTES_PROPIOS,
  avisoOtraCuentaAbierta,
  consumirEnlaceCorreo,
  crearCierreCuentaAbierta,
  enfocarTituloDelPaso,
} from './paginas-credenciales';

/**
 * `enlace` (botón) → `contrasena` → `listo`; `error` si el enlace no sirve (roto, vencido o usado); `cerrada` si la
 * persona no reconoce la cuenta que abrió el enlace y cierra su sesión.
 */
export type PasoRestablecer = 'enlace' | 'contrasena' | 'listo' | 'cerrada' | 'error';

/**
 * `/restablecer-contrasena#token_hash=…&type=recovery` (DA-76, AC-08), en las tres superficies: el enlace del correo de
 * recuperación. Al construirse lee el fragmento con `consumirEnlaceCorreo` (el token pasa a memoria y la URL queda sin
 * fragmento antes de pintar, E17.3) y NO llama a Auth (E1.3): un escáner de correo que abre el enlace no lo gasta.
 *
 * Paso `enlace`: «Continuar» → token `verificar` del CAPTCHA → `SesionService.verificarEnlace(token_hash, 'recovery')`
 * (una sola llamada aunque se pulse dos veces). Si hay una sesión anónima con reportes o envíos pendientes,
 * `qx-aviso-reemplazo-sesion` exige la casilla antes (AC-04): la sesión de recuperación la reemplaza. Con otra cuenta con
 * correo abierta en el dispositivo, `aviso-otra-cuenta` (informativo, sin casilla) dice que al continuar se cerrará.
 * Enlace roto → `ACC-ENLACE` sin Auth; vencido o usado → `ACC-CODIGO`; los dos llevan a pedir otro en
 * `/recuperar-contrasena`. Red, límite o CAPTCHA dejan reintentar.
 *
 * Paso `contrasena`: `qx-form-contrasena-nueva` (correo de solo lectura y contraseña nueva, sin la actual: la sesión de
 * recuperación está exenta). Paso `listo`: «Cerramos tu sesión en los demás dispositivos», el correo enmascarado de la
 * cuenta que quedó abierta con «¿No es tu cuenta? Cerrar sesión» (cierra la de este dispositivo → paso `cerrada`) y el
 * destino por rol y superficie. Foco al `<h2>` de cada paso.
 */
@Component({
  selector: 'qx-restablecer-contrasena',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AvisoComponent,
    AvisoReemplazoSesionComponent,
    BotonComponent,
    CaptchaComponent,
    DestinoCredencialesComponent,
    FormContrasenaNuevaComponent,
    RouterLink,
  ],
  template: `
    <section class="qx-container-narrow pantalla" data-testid="pantalla-restablecer-contrasena" [attr.data-paso]="paso()">
      <h1>Crear una contraseña nueva</h1>
      @switch (paso()) {
        @case ('enlace') {
          <h2 #titulo tabindex="-1">Continúa para crear tu contraseña nueva</h2>
          <p class="texto">
            Abriste el enlace de recuperación de tu correo. Lo usamos solo cuando pulsas «Continuar», para que ningún programa que
            revise tu correo lo gaste antes que tú.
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
          <qx-captcha />
          <div class="acciones">
            <qx-boton
              testid="btn-continuar-enlace"
              [ocupado]="verificando()"
              [deshabilitado]="bloqueado()"
              [motivo]="motivoBloqueo()"
              (pulsado)="continuar()"
            >
              Continuar
            </qx-boton>
          </div>
        }
        @case ('contrasena') {
          <h2 #titulo tabindex="-1">Crea tu contraseña nueva</h2>
          <p class="texto">La usarás para entrar desde ahora. Puedes pegarla desde tu gestor de contraseñas.</p>
          <qx-form-contrasena-nueva [correo]="correo()" (guardada)="paso.set('listo')" />
        }
        @case ('listo') {
          <h2 #titulo tabindex="-1">Tu contraseña nueva quedó guardada</h2>
          <qx-aviso tono="success" testid="aviso-contrasena-cambiada">
            Ya puedes entrar con tu correo y tu contraseña nueva. Cerramos tu sesión en los demás dispositivos y te enviamos un
            aviso por correo.
          </qx-aviso>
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
          <p class="texto">Los enlaces de recuperación vencen en 1 hora y sirven una sola vez. Pide otro con el correo de tu cuenta.</p>
          <a class="accion" routerLink="/recuperar-contrasena" data-testid="lnk-pedir-otro-enlace">Pedir un enlace nuevo</a>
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
    .cuenta-abierta { display: flex; flex-direction: column; align-items: flex-start; gap: var(--qx-space-2); }
    .error { margin: 0; color: var(--qx-danger); font-size: var(--qx-size-sm); }
    .error:empty { display: none; }
    .codigo { font-family: var(--qx-font-mono); }
    .acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .accion { display: inline-flex; align-items: center; align-self: flex-start; min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
  `,
})
export class RestablecerContrasenaComponent {
  protected readonly sesion = inject(SesionService);
  private readonly superficie = inject(SUPERFICIE);
  private readonly contarReportes = inject(CONTAR_REPORTES_PROPIOS);
  private readonly captcha = viewChild(CaptchaComponent);
  private readonly titulo = viewChild<ElementRef<HTMLElement>>('titulo');
  private readonly pedirToken = pedidorCaptcha(() => this.captcha());
  /** `token_hash` del enlace: solo en memoria y solo hasta usarlo (nunca en la URL, el almacenamiento ni los registros). */
  private tokenHash: string | null = null;

  protected readonly enBackoffice = this.superficie === 'backoffice';
  protected readonly paso = signal<PasoRestablecer>('enlace');
  protected readonly error = signal<ErrorCredencialesHumano | null>(null);
  protected readonly verificando = signal(false);
  /** Reportes de la sesión anónima (`undefined` mientras se leen o sin sesión anónima; `null` si la lectura falló). */
  protected readonly reportes = signal<number | null | undefined>(undefined);
  protected readonly reemplazoConfirmado = signal(false);
  private readonly anonima = computed(() => this.sesion.tieneSesion() && this.sesion.esAnonimo());
  protected readonly avisarReemplazo = computed(() => this.anonima() && this.reportes() !== undefined);
  protected readonly bloqueado = computed(
    () => this.sesion.cargando() || (this.anonima() && (this.reportes() === undefined || !this.reemplazoConfirmado())),
  );
  protected readonly motivoBloqueo = computed(() => (this.avisarReemplazo() && !this.reemplazoConfirmado() ? MENSAJE_FALTAN_OBLIGATORIOS : null));
  /** Otra cuenta con correo abierta que la sesión de recuperación reemplaza; mientras se verifica no nombra la nueva. */
  protected readonly otraCuenta = avisoOtraCuentaAbierta(
    () => this.sesion.usuario(),
    () => this.verificando(),
  );
  /** Correo de la cuenta de la sesión de recuperación (se conoce tras verificar). */
  protected readonly correo = computed(() => this.sesion.usuario()?.email || null);
  /** El mismo correo, enmascarado, en el paso `listo`: la persona ve qué cuenta quedó abierta. */
  protected readonly correoAbierto = computed(() => {
    const correo = this.correo();
    return correo ? enmascararCorreo(correo) : null;
  });
  protected readonly cierre = crearCierreCuentaAbierta(this.sesion);
  protected readonly destino = computed(() => destinoTrasAcceso(this.sesion.rol(), this.superficie));

  constructor() {
    const lectura = consumirEnlaceCorreo(inject(DOCUMENT), ['recovery']);
    if (lectura.valido) {
      this.tokenHash = lectura.tokenHash;
      void this.leerReportes();
    } else {
      this.error.set(lectura.error);
      this.paso.set('error');
    }
    enfocarTituloDelPaso(this.paso, this.titulo);
  }

  /** «Continuar»: verifica el enlace (una sola vez) y abre la sesión de recuperación. */
  protected async continuar(): Promise<void> {
    const tokenHash = this.tokenHash;
    if (tokenHash === null || this.verificando() || this.bloqueado()) return;
    this.verificando.set(true);
    this.error.set(null);
    try {
      const token = await this.pedirToken('verificar');
      await this.sesion.verificarEnlace(tokenHash, 'recovery', token);
      this.tokenHash = null;
      this.paso.set('contrasena');
    } catch (e) {
      const error = traducirErrorVerificacion(e, 'enlace');
      this.error.set(error);
      if (error.codigo === 'ACC-CODIGO') {
        this.tokenHash = null;
        this.paso.set('error');
      }
    } finally {
      this.verificando.set(false);
    }
  }

  /** «¿No es tu cuenta? Cerrar sesión»: cierra la sesión de este dispositivo; si quedó cerrada, lo dice. */
  protected async noEsMiCuenta(): Promise<void> {
    await this.cierre.cerrar();
    if (this.cierre.cerrada()) this.paso.set('cerrada');
  }

  private async leerReportes(): Promise<void> {
    await this.sesion.listo();
    if (this.anonima()) this.reportes.set(await this.contarReportes());
  }
}
