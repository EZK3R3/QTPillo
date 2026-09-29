import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideListChecks, lucideShieldCheck } from '@ng-icons/lucide';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { BotonBackofficeComponent } from '../../compartido/ui/boton-backoffice.component';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { qxCorreo, qxCrearCuenta, qxIniciarSesion, qxPersona, qxTelefono } from '../../compartido/ui/iconos-credenciales';
import { resumirHistorial } from '../seguimiento/historial.logica';
import { ReportesService } from '../seguimiento/reportes.service';
import { MENSAJE_CORREO_CONFIRMADO, enmascararCorreo, estadoCuenta, type EstadoCuenta } from './cuenta.logica';
import { InvitacionCuentaComponent } from './invitacion-cuenta.component';
import { alTransitarCuenta } from './transicion-cuenta';

/** Resumen corto de la portada: total y en revisión (solo con una sesión que ya existe). */
interface ResumenPortada {
  readonly total: number;
  readonly enRevision: number | null;
}

/**
 * Panel de acceso de la portada (S1–S4, DA-47, DA-76). Lee la sesión que ya exista y NUNCA crea una ni llama a Auth:
 * no tiene formularios. Se carga diferido con `@defer (on idle)`.
 * - `sin_sesion`: enlaces «Iniciar sesión» (`/ingresar`) y «Crear cuenta» (`/crear-cuenta`) y la nota de que se puede
 *   reportar sin cuenta.
 * - `anonima`: cuántos reportes tiene este teléfono (conteo `head`) y `qx-invitacion-cuenta` con esa cifra.
 * - `pendiente_confirmacion`: enlace para terminar de crear la cuenta en `/crear-cuenta` (reanuda en el código).
 * - `con_correo`: saludo con el correo enmascarado y resumen (total, en revisión).
 * - `personal`: lo mismo y «Ir al backoffice» (`qx-boton-backoffice`).
 * Nunca muestra score, señales, motivo ni validador. Íconos (web.md §2): los que ya pinta el shell
 * (`lucideListChecks`, `lucideShieldCheck`) salen de `@ng-icons/lucide`; el resto, de los trazados locales de
 * `compartido/ui/iconos-credenciales.ts`, para no engordar el bundle inicial.
 */
@Component({
  selector: 'qx-panel-acceso',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon, AvisoComponent, BotonBackofficeComponent, EsqueletoComponent, InvitacionCuentaComponent],
  viewProviders: [provideIcons({ lucideListChecks, lucideShieldCheck, qxCorreo, qxCrearCuenta, qxIniciarSesion, qxPersona, qxTelefono })],
  host: { 'data-testid': 'panel-acceso', '[attr.data-estado]': 'sesion.cargando() ? "cargando" : estado()' },
  template: `
    <section class="panel" aria-labelledby="titulo-panel-acceso">
      @if (sesion.cargando()) {
        <h2 id="titulo-panel-acceso" class="qx-visually-hidden">Tu cuenta</h2>
        <qx-esqueleto [lineas]="3" alto="20px" />
      } @else {
        @switch (estado()) {
          @case ('sin_sesion') {
            <h2 id="titulo-panel-acceso"><ng-icon name="qxPersona" size="24" strokeWidth="1.5" aria-hidden="true" />Entra o crea tu cuenta</h2>
            <p class="texto">Con una cuenta guardas tus reportes y los ves desde cualquier teléfono. Entras con tu correo y una contraseña.</p>
            <div class="acciones">
              <a routerLink="/ingresar" class="accion principal" data-testid="lnk-ingresar-portada">
                <ng-icon name="qxIniciarSesion" size="20" strokeWidth="1.5" aria-hidden="true" />Iniciar sesión
              </a>
              <a routerLink="/crear-cuenta" class="accion secundaria" data-testid="lnk-crear-cuenta-portada">
                <ng-icon name="qxCrearCuenta" size="20" strokeWidth="1.5" aria-hidden="true" />Crear cuenta
              </a>
            </div>
            <p class="nota"><ng-icon name="lucideShieldCheck" size="20" strokeWidth="1.5" aria-hidden="true" />Puedes reportar sin cuenta; tus reportes quedan en este teléfono.</p>
          }
          @case ('anonima') {
            <h2 id="titulo-panel-acceso"><ng-icon name="qxTelefono" size="24" strokeWidth="1.5" aria-hidden="true" />Tus reportes en este teléfono</h2>
            <p class="resumen" data-testid="resumen-portada" [attr.data-total]="resumen()?.total ?? null">{{ textoConteoAnonimo() }}</p>
            <qx-invitacion-cuenta [reportes]="resumen()?.total ?? null" [volver]="'/mis-reportes'" [nivelTitulo]="3" />
            <a routerLink="/mis-reportes" class="enlace-fuerte" data-testid="lnk-historial-portada">
              <ng-icon name="lucideListChecks" size="20" strokeWidth="1.5" aria-hidden="true" />Ver mi historial
            </a>
          }
          @case ('pendiente_confirmacion') {
            <h2 id="titulo-panel-acceso"><ng-icon name="qxCorreo" size="24" strokeWidth="1.5" aria-hidden="true" />Confirma tu correo</h2>
            <p class="texto">Te falta confirmar {{ correoEnmascarado() }} para terminar de crear tu cuenta.</p>
            <a routerLink="/crear-cuenta" class="accion principal" data-testid="lnk-continuar-cuenta-portada">Terminar de crear mi cuenta</a>
          }
          @default {
            <h2 id="titulo-panel-acceso" data-testid="saludo-portada"><ng-icon name="qxPersona" size="24" strokeWidth="1.5" aria-hidden="true" />Hola, {{ correoEnmascarado() }}</h2>
            @if (confirmado()) {
              <qx-aviso tono="success" testid="aviso-correo-confirmado">{{ mensajeConfirmado }}</qx-aviso>
            }
            <p class="resumen" data-testid="resumen-portada" [attr.data-total]="resumen()?.total ?? null" [attr.data-en-revision]="resumen()?.enRevision ?? null">
              {{ textoResumen() }}
            </p>
            <div class="enlaces">
              <a routerLink="/mis-reportes" class="enlace-fuerte" data-testid="lnk-historial-portada">
                <ng-icon name="lucideListChecks" size="20" strokeWidth="1.5" aria-hidden="true" />Mi historial
              </a>
              <a routerLink="/mi-cuenta" class="enlace-fuerte" data-testid="lnk-cuenta-portada">
                <ng-icon name="qxPersona" size="20" strokeWidth="1.5" aria-hidden="true" />Mi cuenta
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
    .acciones, .enlaces { display: flex; flex-wrap: wrap; gap: var(--qx-space-2) var(--qx-space-4); }
    .acciones { gap: var(--qx-space-2); }
    .accion {
      display: inline-flex; align-items: center; justify-content: center; align-self: flex-start; gap: var(--qx-space-2);
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-4); border-radius: var(--qx-radius);
      font-weight: var(--qx-weight-bold); text-decoration: none;
    }
    .principal { background: var(--qx-btn-bg); color: var(--qx-btn-fg); }
    .secundaria { border: 1px solid var(--qx-border); background: var(--qx-bg); color: var(--qx-text-link); }
    .nota { display: flex; gap: var(--qx-space-2); align-items: flex-start; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .nota ng-icon { flex: none; }
    .enlace-fuerte { display: inline-flex; align-items: center; gap: var(--qx-space-2); min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); text-decoration: none; }
    .personal { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--qx-space-3); padding-top: var(--qx-space-3); border-top: 1px solid var(--qx-border-soft); }
  `,
})
export class PanelAccesoComponent {
  protected readonly sesion = inject(SesionService);
  private readonly supabase = inject(SupabaseService);
  private readonly reportes = inject(ReportesService);

  protected readonly estado = computed<EstadoCuenta>(() => estadoCuenta(this.sesion.usuario(), this.sesion.rol()));
  protected readonly correoEnmascarado = computed(() => enmascararCorreo(this.sesion.usuario()?.email || this.sesion.usuario()?.new_email));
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
    if (!r) return 'Tus reportes están guardados con tu cuenta.';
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
    // La conversión confirmada en otra pestaña llega por el almacenamiento: el panel lo dice.
    alTransitarCuenta(this.sesion, (transicion) => {
      if (transicion === 'correo_confirmado') this.confirmado.set(true);
    });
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
