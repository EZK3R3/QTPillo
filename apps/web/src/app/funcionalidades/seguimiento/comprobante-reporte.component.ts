import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronLeft, lucideEyeOff, lucideFingerprint, lucidePrinter, lucideShieldCheck } from '@ng-icons/lucide';

import { SesionService } from '../../compartido/clientes/sesion.service';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../compartido/ui/estado-vacio.component';
import { QrCodigoComponent } from '../../compartido/ui/qr-codigo.component';
import { StateBadgeComponent } from '../../compartido/ui/state-badge.component';
import { formatearFechaHora } from '../captura/formato';
import { DocumentoVerificacionComponent } from '../verificacion/documento-verificacion.component';
import { explicarEstado } from './linea-tiempo';
import { ErrorLectura, ReportesService, type FilaMisReportes } from './reportes.service';

type Carga = 'cargando' | 'listo' | 'no_encontrado' | 'error';

/** Última actualización que conoce el ciudadano: la decisión, el fin del análisis o el envío (todas del servidor). */
export function ultimaActualizacion(fila: Pick<FilaMisReportes, 'decision_creado_en' | 'analisis_finalizado_en' | 'analisis_creado_en'>): string | null {
  return fila.decision_creado_en ?? fila.analisis_finalizado_en ?? fila.analisis_creado_en ?? null;
}

/**
 * Comprobante ciudadano (`/mis-reportes/:id/comprobante`, `data.layout = 'documento'`, DA-48, S7): hoja imprimible con
 * las franjas de marca de QTPillo, el número de expediente legible, estado, fechas del servidor, el código con que se aprobó
 * (si se aprobó) y un QR a `/verificar/:expediente`, disponible desde la recepción (el número se asigna al recibir). Sale de
 * `v_mis_reportes` (la RLS solo deja ver lo propio): nunca score, señales, motivo, validador ni datos personales. Una
 * fila sin número (respaldo para datos anteriores al número al recibir) → aviso sin QR; ajeno, inexistente o abierto sin
 * sesión → «No encontramos este reporte» (aquí no se crea ninguna sesión: quien llega sin una nunca podrá ver el
 * reporte de otra). «Imprimir o guardar PDF» usa el diálogo del navegador; `@media print` oculta las acciones.
 */
@Component({
  selector: 'qx-comprobante-reporte',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    NgIcon,
    AvisoComponent,
    DocumentoVerificacionComponent,
    EsqueletoComponent,
    EstadoVacioComponent,
    QrCodigoComponent,
    StateBadgeComponent,
  ],
  viewProviders: [provideIcons({ lucideChevronLeft, lucideEyeOff, lucideFingerprint, lucidePrinter, lucideShieldCheck })],
  template: `
    <qx-documento-verificacion [ocupado]="carga() === 'cargando'">
      <article class="comprobante" data-testid="pantalla-comprobante" [attr.data-estado-carga]="carga()" aria-labelledby="titulo-comprobante">
        <nav class="acciones no-imprimir" aria-label="Acciones del comprobante">
          <a routerLink="/mis-reportes" class="volver" data-testid="lnk-volver-comprobante">
            <ng-icon name="lucideChevronLeft" size="20" strokeWidth="1.5" aria-hidden="true" />Mis reportes
          </a>
          @if (carga() === 'listo') {
            <button type="button" class="imprimir" data-testid="btn-imprimir-comprobante" (click)="imprimir()">
              <ng-icon name="lucidePrinter" size="20" strokeWidth="1.5" aria-hidden="true" />Imprimir o guardar PDF
            </button>
          }
        </nav>

        @switch (carga()) {
          @case ('cargando') {
            <h1 id="titulo-comprobante" class="qx-visually-hidden">Cargando el comprobante</h1>
            <div aria-busy="true"><qx-esqueleto [lineas]="6" /></div>
          }
          @case ('no_encontrado') {
            <h1 id="titulo-comprobante" class="qx-visually-hidden">Comprobante no disponible</h1>
            <qx-estado-vacio
              titulo="No encontramos este reporte"
              frase="Puede que el enlace esté incompleto o que el reporte pertenezca a otra sesión."
              data-testid="comprobante-no-encontrado"
            />
          }
          @case ('error') {
            <h1 id="titulo-comprobante" class="qx-visually-hidden">Comprobante no disponible</h1>
            <qx-estado-vacio titulo="No pudimos cargar el comprobante" [frase]="'Lo intentamos de nuevo en un momento. Código ' + codigo()" />
          }
          @default {
            @if (fila(); as f) {
              <header class="encabezado">
                <p class="antetitulo">QTPillo · Reporte ciudadano de tránsito</p>
                <h1 id="titulo-comprobante">Comprobante de reporte</h1>
              </header>

              @if (f.numero_expediente; as numero) {
                <section class="expediente" aria-labelledby="titulo-expediente">
                  <div class="datos-expediente">
                    <h2 id="titulo-expediente">Número de expediente</h2>
                    <p class="numero" data-testid="comprobante-expediente">{{ numero }}</p>
                    <p class="enlace-verificar">
                      Verifícalo en <a [routerLink]="['/verificar', numero]" data-testid="lnk-verificar-comprobante">{{ rutaVerificacion(numero) }}</a>
                    </p>
                  </div>
                  <figure class="qr">
                    <qx-qr-codigo [valor]="urlVerificacion(numero)" [tamano]="148" etiqueta="Código QR para verificar este expediente" />
                    <figcaption>Escanéalo para verificar</figcaption>
                  </figure>
                </section>
              } @else {
                <qx-aviso tono="info" titulo="Número de expediente no disponible" testid="aviso-sin-expediente">
                  El número de expediente se asigna al recibir el reporte y con él se habilita el código QR de verificación. Este
                  reporte no lo trae; vuelve a abrir el comprobante en un momento.
                </qx-aviso>
              }

              <dl class="datos" data-testid="comprobante-datos">
                <div>
                  <dt>Estado</dt>
                  <dd><qx-state-badge [estado]="f.estado" /></dd>
                </div>
                <div>
                  <dt>Qué significa</dt>
                  <dd>{{ explicacion() }}</dd>
                </div>
                <div>
                  <dt>Enviado</dt>
                  <dd>{{ fecha(f.analisis_creado_en) }}</dd>
                </div>
                <div>
                  <dt>Última actualización</dt>
                  <dd>{{ fecha(actualizado()) }}</dd>
                </div>
                @if (f.estado === 'aprobado' && f.decision_codigo_confirmado) {
                  <div>
                    <dt>Código con que se aprobó</dt>
                    <dd class="qx-mono" data-testid="comprobante-codigo">{{ f.decision_codigo_confirmado }}</dd>
                  </div>
                }
              </dl>

              <section class="garantias" aria-labelledby="titulo-garantias-comprobante">
                <h2 id="titulo-garantias-comprobante">Qué garantiza la verificación</h2>
                <ul>
                  <li>
                    <ng-icon name="lucideFingerprint" size="20" strokeWidth="1.5" aria-hidden="true" />
                    <span>Cada foto tiene una huella única calculada en tu teléfono. Si alguien cambiara un solo punto, dejaría de coincidir.</span>
                  </li>
                  <li>
                    <ng-icon name="lucideShieldCheck" size="20" strokeWidth="1.5" aria-hidden="true" />
                    <span>Cada paso del expediente queda encadenado con el anterior: cualquiera puede comprobar que no se alteró.</span>
                  </li>
                  <li>
                    <ng-icon name="lucideEyeOff" size="20" strokeWidth="1.5" aria-hidden="true" />
                    <span data-testid="comprobante-sin-datos">Este comprobante no contiene datos personales. La verificación pública tampoco muestra quién reportó.</span>
                  </li>
                </ul>
              </section>

              <p class="pie-comprobante">Fechas y estado según el registro del servidor, en hora de Colombia.</p>
            }
          }
        }
      </article>
    </qx-documento-verificacion>
  `,
  styles: `
    :host { display: block; }
    .comprobante { display: flex; flex-direction: column; gap: var(--qx-space-5); }
    h1, h2, p { margin: 0; }
    .acciones { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--qx-space-3); }
    .volver, .imprimir { display: inline-flex; align-items: center; gap: var(--qx-space-1); min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
    .volver { text-decoration: none; }
    .imprimir {
      padding: 0 var(--qx-space-4); border: 1px solid var(--qx-text-link); border-radius: var(--qx-radius); background: transparent;
      color: var(--qx-text-link); font: var(--qx-weight-bold) var(--qx-size-body) / 1 var(--qx-font); cursor: pointer;
    }
    .imprimir:hover { background: var(--qx-bg-subtle); }
    .imprimir:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); }
    .antetitulo { font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); letter-spacing: 0.04em; color: var(--qx-text-muted); text-transform: uppercase; }
    .encabezado h1 { margin-top: var(--qx-space-1); }
    .expediente {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--qx-space-4);
      padding: var(--qx-space-5); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-lg); background: var(--qx-bg-subtle);
    }
    .datos-expediente { display: flex; flex-direction: column; gap: var(--qx-space-2); min-width: 0; }
    .expediente h2 { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .numero { font: var(--qx-weight-bold) var(--qx-size-h2) / var(--qx-lh-h2) var(--qx-font-mono); color: var(--qx-text); letter-spacing: 0.04em; overflow-wrap: anywhere; }
    .enlace-verificar { font-size: var(--qx-size-sm); color: var(--qx-text-body); overflow-wrap: anywhere; }
    .qr { display: flex; flex-direction: column; align-items: center; gap: var(--qx-space-1); margin: 0; }
    figcaption { font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .datos { display: grid; gap: var(--qx-space-3); margin: 0; }
    .datos div { display: grid; gap: 2px; }
    dt { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    dd { margin: 0; color: var(--qx-text); }
    .garantias { padding-top: var(--qx-space-4); border-top: 1px solid var(--qx-border-soft); }
    .garantias h2 { font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    .garantias ul { display: grid; gap: var(--qx-space-3); margin: var(--qx-space-3) 0 0; padding: 0; list-style: none; }
    .garantias li { display: flex; gap: var(--qx-space-2); align-items: flex-start; color: var(--qx-text-body); }
    .garantias ng-icon { flex: none; margin-top: 2px; color: var(--qx-text-link); }
    .pie-comprobante { font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    @media (min-width: 640px) { .datos div { grid-template-columns: 12rem 1fr; } }
    @media print {
      .no-imprimir { display: none !important; }
      .expediente { break-inside: avoid; background: transparent; }
      .comprobante { gap: var(--qx-space-4); }
    }
  `,
})
export class ComprobanteReporteComponent {
  /** Parámetro `:id` de la ruta (withComponentInputBinding). */
  readonly id = input.required<string>();

  private readonly sesion = inject(SesionService);
  private readonly reportes = inject(ReportesService);

  protected readonly carga = signal<Carga>('cargando');
  protected readonly fila = signal<FilaMisReportes | null>(null);
  protected readonly codigo = signal('');
  protected readonly explicacion = computed(() => explicarEstado(this.fila()?.estado));
  protected readonly actualizado = computed(() => {
    const fila = this.fila();
    return fila ? ultimaActualizacion(fila) : null;
  });
  private solicitud = 0;

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.cargar(id));
    });
  }

  protected imprimir(): void {
    globalThis.print?.();
  }

  protected fecha(iso: string | null | undefined): string {
    return formatearFechaHora(iso) ?? '—';
  }

  protected rutaVerificacion(numero: string): string {
    return `${location.host}/verificar/${numero}`;
  }

  protected urlVerificacion(numero: string): string {
    return `${location.origin}/verificar/${encodeURIComponent(numero)}`;
  }

  private async cargar(id: string): Promise<void> {
    const n = ++this.solicitud;
    this.carga.set('cargando');
    try {
      await this.sesion.listo();
      if (n !== this.solicitud) return;
      // Sin sesión no hay nada que enseñar (la RLS filtra por `auth.uid()`): se dice y punto. Crear aquí una
      // cuenta anónima daría una identidad nueva a quien nunca podrá ver este reporte.
      if (!this.sesion.tieneSesion()) {
        this.carga.set('no_encontrado');
        return;
      }
      const fila = await this.reportes.fila(id);
      if (n !== this.solicitud) return;
      this.fila.set(fila);
      this.carga.set(fila ? 'listo' : 'no_encontrado');
    } catch (e) {
      if (n !== this.solicitud) return;
      this.codigo.set(e instanceof ErrorLectura ? e.codigo : 'LEC-RED');
      this.carga.set('error');
    }
  }
}
