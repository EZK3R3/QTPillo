import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { ErrorMcpOauth, McpOauthService, type ConfirmacionPendienteMcp } from './mcp-oauth.service';

/**
 * Pantallas públicas del personal para la conexión OAuth de OpenCode:
 * - `/autorizar-mcp?transaccion=<opaco>`: resumen fijo (sin metadata del cliente) y consentimiento explícito.
 * - `/confirmar-decision`: solo las pendientes del uid autenticado; cada tarjeta muestra expediente y acción.
 *
 * Nunca persiste la sesión ni los tokens, no interpola HTML remoto y no revela motivo, api key ni datos personales.
 * Sin sesión real navega a `/entrar` con `volver` validado por `destinoSeguro`.
 */
@Component({
  selector: 'qx-mcp-oauth',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, BotonComponent],
  template: `
    @if (modo === 'autorizar') {
      <section class="qx-container-narrow pantalla" data-testid="pantalla-autorizar-mcp">
        <h1>Conectar OpenCode con QTPillo</h1>
        @if (!servicio.configurado) {
          <qx-aviso tono="danger" titulo="Sin conexión configurada" testid="aviso-mcp-sin-configurar">
            Esta instalación no tiene el servidor MCP configurado.
          </qx-aviso>
        } @else if (cargando()) {
          <p role="status">Comprobando la solicitud…</p>
        } @else if (error(); as e) {
          <qx-aviso tono="danger" titulo="No pudimos continuar" [testid]="'aviso-mcp-' + e">
            La solicitud de conexión expiró o no es válida. Vuelve a intentarlo desde OpenCode.
          </qx-aviso>
        } @else {
          <p class="intro">
            Vas a permitir que tu agente de OpenCode consulte y decida expedientes en tu nombre, con tus roles y
            alcances actuales. Cada aprobación o rechazo te pedirá una confirmación aparte.
          </p>
          <div class="acciones">
            <qx-boton testid="btn-conectar-opencode" [ocupado]="enviando()" [deshabilitado]="!vigente()" (pulsado)="conectar()">
              Conectar OpenCode
            </qx-boton>
            <qx-boton variante="secundaria" testid="btn-cancelar-conexion" [deshabilitado]="enviando()" (pulsado)="rechazar()">
              Cancelar
            </qx-boton>
          </div>
        }
      </section>
    } @else {
      <section class="qx-container-narrow pantalla" data-testid="pantalla-confirmar-decision">
        <h1>Confirmar decisiones pendientes</h1>
        <p class="intro">
          Estas decisiones las inició tu agente de OpenCode. Confirma el expediente y la acción para que se registren;
          después vuelve a OpenCode y repite la misma acción.
        </p>
        @if (error(); as e) {
          <qx-aviso tono="danger" titulo="No pudimos cargar las confirmaciones" [testid]="'aviso-mcp-' + e">
            Vuelve a intentarlo en unos segundos.
          </qx-aviso>
        } @else if (confirmaciones().length === 0) {
          <qx-aviso tono="info" testid="sin-confirmaciones">No tienes decisiones pendientes de confirmar.</qx-aviso>
        } @else {
          @for (c of confirmaciones(); track c.id) {
            <article class="tarjeta" [attr.data-testid]="'confirmacion-' + c.id">
              <p class="expediente">{{ c.numero_expediente }}</p>
              <p class="accion">{{ c.accion === 'aprobar' ? 'Aprobar' : 'Rechazar' }}</p>
              <div class="acciones">
                <qx-boton testid="btn-confirmar-{{ c.id }}" [ocupado]="ocupada() === c.id" (pulsado)="confirmar(c.id)">
                  Confirmar
                </qx-boton>
                <qx-boton variante="secundaria" testid="btn-cancelar-{{ c.id }}" [deshabilitado]="ocupada() === c.id" (pulsado)="cancelar(c.id)">
                  Cancelar
                </qx-boton>
              </div>
            </article>
          }
        }
      </section>
    }
  `,
  styles: `
    .pantalla { display: flex; flex-direction: column; gap: var(--qx-space-4); max-width: 36rem; }
    h1 { margin: 0; }
    .intro { margin: 0; color: var(--qx-text-muted); }
    .acciones { display: flex; gap: var(--qx-space-2); flex-wrap: wrap; }
    .tarjeta { display: flex; flex-direction: column; gap: var(--qx-space-2); padding: var(--qx-space-4);
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
    .expediente { margin: 0; font-family: var(--qx-font-mono); font-weight: var(--qx-weight-bold); }
    .accion { margin: 0; color: var(--qx-text-muted); }
  `,
})
export class McpOauthComponent {
  /** `autorizar` (conexión) o `confirmar` (decisiones pendientes); lo fija `data.mode` en la ruta. */
  readonly modo: 'autorizar' | 'confirmar' = (inject(ActivatedRoute).snapshot.data['mode'] as 'autorizar' | 'confirmar') ?? 'confirmar';

  protected readonly servicio = inject(McpOauthService);
  private readonly sesion = inject(SesionService);
  private readonly router = inject(Router);
  private readonly ruta = inject(ActivatedRoute);

  protected readonly cargando = signal(true);
  protected readonly enviando = signal(false);
  protected readonly vigente = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly confirmaciones = signal<ConfirmacionPendienteMcp[]>([]);
  protected readonly ocupada = signal<string | null>(null);

  private readonly transaccion = this.ruta.snapshot.queryParamMap.get('transaccion') ?? '';

  constructor() {
    void this.iniciar();
  }

  private async iniciar(): Promise<void> {
    await this.sesion.listo();
    if (!this.sesion.tieneSesion() || this.sesion.esAnonimo()) {
      await this.router.navigateByUrl(`/entrar?volver=${encodeURIComponent(this.router.url)}`);
      return;
    }
    if (this.modo === 'autorizar') await this.comprobarTransaccion();
    else await this.cargarConfirmaciones();
  }

  private async comprobarTransaccion(): Promise<void> {
    if (!this.transaccion) {
      this.cargando.set(false);
      this.error.set('sin_transaccion');
      return;
    }
    try {
      const { valido } = await this.servicio.vigente(this.transaccion);
      this.vigente.set(valido);
      if (!valido) this.error.set('expirado');
    } catch (e) {
      this.error.set(this.codigo(e));
    } finally {
      this.cargando.set(false);
    }
  }

  private async cargarConfirmaciones(): Promise<void> {
    try {
      const { confirmaciones } = await this.servicio.pendientes();
      this.confirmaciones.set(Array.isArray(confirmaciones) ? confirmaciones : []);
    } catch (e) {
      this.error.set(this.codigo(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected async conectar(): Promise<void> {
    if (this.enviando() || !this.vigente()) return;
    this.enviando.set(true);
    try {
      const { redirect_uri } = await this.servicio.aprobar(this.transaccion);
      globalThis.location.assign(redirect_uri);
    } catch (e) {
      this.error.set(this.codigo(e));
    } finally {
      this.enviando.set(false);
    }
  }

  protected async rechazar(): Promise<void> {
    try {
      await this.servicio.cancelar(this.transaccion);
    } catch {
      /* la cancelación es best-effort: el error no aporta al usuario */
    }
    this.error.set('cancelada');
  }

  protected async confirmar(id: string): Promise<void> {
    if (this.ocupada()) return;
    this.ocupada.set(id);
    try {
      await this.servicio.confirmar(id);
      this.confirmaciones.update((lista) => lista.filter((c) => c.id !== id));
    } catch (e) {
      this.error.set(this.codigo(e));
    } finally {
      this.ocupada.set(null);
    }
  }

  protected async cancelar(id: string): Promise<void> {
    if (this.ocupada()) return;
    this.ocupada.set(id);
    try {
      await this.servicio.cancelarConfirmacion(id);
      this.confirmaciones.update((lista) => lista.filter((c) => c.id !== id));
    } catch (e) {
      this.error.set(this.codigo(e));
    } finally {
      this.ocupada.set(null);
    }
  }

  private codigo(e: unknown): string {
    return e instanceof ErrorMcpOauth ? e.codigo : 'error';
  }
}
