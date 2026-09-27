import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';

import type { VerificacionFirma } from '../../../compartido/custodia/firma.logica';
import type { ContextoCadena } from '../../../compartido/custodia/payload-custodia';
import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { BotonComponent } from '../../../compartido/ui/boton.component';
import {
  ACCION_AUDITORIA,
  ETIQUETA_ACTOR,
  estadoPunto,
  type EstadoPunto,
  type EventoAuditoriaVista,
  type IntegridadCadena,
} from '../../../compartido/ui/chain-timeline.component';
import { EventoCustodiaComponent, type EventoCustodiaVista } from '../../../compartido/ui/evento-custodia.component';
import { formatearFechaHora } from '../../../compartido/ui/formato-es-co';
import { ExpedienteService, TAMANO_PAGINA_ACTIVIDAD } from '../servicios/expediente.service';

/** Historial de custodia: se dibuja con los eventos ya cargados por el expediente, sin otra lectura. */
export interface DatosHistorialCustodia {
  readonly tipo: 'custodia';
  readonly eventos: readonly EventoCustodiaVista[];
  readonly integridad: IntegridadCadena | null;
  readonly firmas: Readonly<Record<number, VerificacionFirma>> | null;
  readonly contexto: ContextoCadena;
}

/** Historial de actividad operativa: la ventana pagina contra `auditoria_log` por su cuenta. */
export interface DatosHistorialActividad {
  readonly tipo: 'actividad';
  readonly reporteId: string;
}

export type DatosHistorial = DatosHistorialCustodia | DatosHistorialActividad;

/**
 * Ventana de un historial del expediente (T14): con `tipo: 'custodia'` muestra la cadena completa
 * (firmas verificadas en el navegador) y con `tipo: 'actividad'` recorre `auditoria_log` por páginas de
 * 200 con conteo exacto y orden estable. Una falla de actividad se avisa y se puede reintentar; nunca se
 * convierte en «sin actividad». El cierre no escribe nada.
 */
@Component({
  selector: 'qx-historiales-dialogo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, BotonComponent, EventoCustodiaComponent],
  host: { '[attr.data-testid]': 'hostTestid()' },
  template: `
    @if (custodia(); as c) {
      <h2 id="qx-historial-cadena-titulo" class="titulo">Eventos encadenados</h2>
      <p class="nota">La cadena completa, del más reciente al más antiguo. Su integridad la recalcula la base; cada firma se verifica en este navegador.</p>
      @if (eventosCadena().length) {
        <div class="linea" role="list" aria-label="Eventos de la cadena de custodia">
          @for (e of eventosCadena(); track e.secuencia) {
            <qx-evento-custodia
              [evento]="e"
              [punto]="punto(e.secuencia)"
              [ruptura]="e.secuencia === c.integridad?.primeraRuptura"
              [firmas]="c.firmas"
              [contexto]="c.contexto"
            />
          }
        </div>
      } @else {
        <p class="vacio">La cadena todavía no tiene eventos visibles.</p>
      }
    } @else {
      <h2 id="qx-historial-actividad-titulo" class="titulo">Actividad operativa</h2>
      <p class="nota">Registros sin encadenar: no verificables criptográficamente.</p>
      @if (error(); as e) {
        <qx-aviso tono="danger" [titulo]="e" testid="actividad-error">
          Se conserva la página que ya tenías. <button type="button" class="enlace" data-testid="actividad-reintentar" (click)="reintentar()">Reintentar</button>
        </qx-aviso>
      }
      @if (filas().length) {
        <p class="rango" data-testid="pagina-actividad">{{ rango() }}</p>
        <ol class="operativa" data-testid="actividad-operativa">
          @for (a of filas(); track a.id) {
            <li>
              <span class="punto-operativo" aria-hidden="true"></span>
              {{ accionAuditoria(a.accion) }} · {{ actor(a.actorTipo) }} ·
              <time [attr.datetime]="a.ocurridoEn">{{ fecha(a.ocurridoEn) }}</time> · {{ a.resultado }}
            </li>
          }
        </ol>
      } @else if (!error()) {
        <p class="vacio" data-testid="actividad-vacia">Sin actividad operativa registrada.</p>
      }
      <div class="paginacion">
        <qx-boton variante="secundaria" testid="actividad-anterior" [deshabilitado]="!hayAnterior()" [ocupado]="cargando()" (pulsado)="irA(pagina() - 1)">Anterior</qx-boton>
        <qx-boton variante="secundaria" testid="actividad-siguiente" [deshabilitado]="!haySiguiente()" [ocupado]="cargando()" (pulsado)="irA(pagina() + 1)">Siguiente</qx-boton>
      </div>
    }
    <div class="acciones">
      <qx-boton variante="fantasma" testid="btn-cerrar-historial" (pulsado)="ref.close()">Cerrar</qx-boton>
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-3); width: min(720px, calc(100vw - 2 * var(--qx-space-4))); max-height: calc(100dvh - 2 * var(--qx-space-5)); overflow: hidden; padding: var(--qx-space-5); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); background: var(--qx-bg); color: var(--qx-text-body); box-shadow: var(--qx-shadow-3); font-size: var(--qx-size-sm); }
    .titulo { flex: none; margin: 0; font-size: var(--qx-size-h3); color: var(--qx-text); }
    .nota { flex: none; margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .linea { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; overflow-y: auto; }
    .rango { margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    ol { list-style: none; margin: 0; padding: 0; }
    .operativa { flex: 1 1 auto; min-height: 0; overflow: auto; }
    .operativa li { display: flex; align-items: center; gap: var(--qx-space-2); padding: 2px 0; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .punto-operativo { flex: none; display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--qx-text-muted); }
    .vacio { margin: 0; color: var(--qx-text-muted); }
    .paginacion, .acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .acciones { flex: none; justify-content: flex-end; }
    .enlace { border: 0; background: none; color: var(--qx-text-link); text-decoration: underline; cursor: pointer; font: inherit; }
  `,
})
export class HistorialesDialogoComponent implements OnInit {
  protected readonly datos = inject<DatosHistorial>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<void, HistorialesDialogoComponent>>(DialogRef);
  private readonly servicio = inject(ExpedienteService);

  protected readonly fecha = formatearFechaHora;

  protected readonly hostTestid = computed(() => (this.datos.tipo === 'custodia' ? 'dialogo-historial-cadena' : 'dialogo-historial-actividad'));
  protected readonly custodia = computed<DatosHistorialCustodia | null>(() => (this.datos.tipo === 'custodia' ? this.datos : null));
  /** Cadena en orden descendente por `secuencia` (el evento más reciente primero); no muta el input. */
  protected readonly eventosCadena = computed<readonly EventoCustodiaVista[]>(() =>
    [...(this.custodia()?.eventos ?? [])].sort((a, b) => b.secuencia - a.secuencia),
  );

  protected readonly pagina = signal(0);
  /** Última página pedida (aunque haya fallado): el reintento vuelve a intentarla, no la que se muestra. */
  private readonly solicitada = signal(0);
  protected readonly filas = signal<readonly EventoAuditoriaVista[]>([]);
  protected readonly total = signal(0);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly inicio = computed(() => (this.filas().length ? this.pagina() * TAMANO_PAGINA_ACTIVIDAD + 1 : 0));
  protected readonly fin = computed(() => this.pagina() * TAMANO_PAGINA_ACTIVIDAD + this.filas().length);
  protected readonly hayAnterior = computed(() => this.pagina() > 0);
  protected readonly haySiguiente = computed(() => (this.pagina() + 1) * TAMANO_PAGINA_ACTIVIDAD < this.total());
  protected readonly rango = computed(() => `${this.inicio()}–${this.fin()} de ${this.total()}`);

  ngOnInit(): void {
    if (this.datos.tipo === 'actividad') void this.cargar(0);
  }

  /** ¿Esta ventana es la de la cadena? Lo consultan las guardias anti-doble-apertura. */
  esCustodia(): boolean {
    return this.datos.tipo === 'custodia';
  }

  protected irA(pagina: number): void {
    if (pagina < 0 || this.cargando()) return;
    void this.cargar(pagina);
  }

  protected reintentar(): void {
    void this.cargar(this.solicitada());
  }

  protected punto(secuencia: number): EstadoPunto {
    return estadoPunto(secuencia, this.custodia()?.integridad ?? null);
  }

  protected actor(clave: string): string {
    return ETIQUETA_ACTOR[clave] ?? clave;
  }

  protected accionAuditoria(clave: string): string {
    return ACCION_AUDITORIA[clave] ?? clave;
  }

  /** Carga una página; el número de página solo avanza tras una respuesta exitosa. */
  private async cargar(pagina: number): Promise<void> {
    const datos = this.datos;
    if (datos.tipo !== 'actividad' || this.cargando()) return;
    this.solicitada.set(pagina);
    this.cargando.set(true);
    try {
      const resultado = await this.servicio.actividadOperativa(datos.reporteId, pagina);
      this.filas.set(resultado.filas);
      this.total.set(resultado.total);
      this.pagina.set(resultado.pagina);
      this.error.set(null);
    } catch {
      this.error.set('No pudimos cargar la actividad operativa');
    } finally {
      this.cargando.set(false);
    }
  }
}

/**
 * Abre la ventana de la cadena. Deduplica solo otra ventana de cadena: la de actividad puede coexistir.
 * Devuelve `null` si ya había una cadena abierta (en ese caso no se abre nada).
 */
export function abrirHistorialCadena(
  dialog: Dialog,
  datos: DatosHistorialCustodia,
): DialogRef<void, HistorialesDialogoComponent> | null {
  return abrirHistorial(dialog, datos, 'qx-historial-cadena-titulo');
}

/** Abre la ventana de actividad. Deduplica solo otra ventana de actividad. */
export function abrirHistorialActividad(
  dialog: Dialog,
  datos: DatosHistorialActividad,
): DialogRef<void, HistorialesDialogoComponent> | null {
  return abrirHistorial(dialog, datos, 'qx-historial-actividad-titulo');
}

function abrirHistorial(
  dialog: Dialog,
  datos: DatosHistorial,
  ariaLabelledBy: string,
): DialogRef<void, HistorialesDialogoComponent> | null {
  const esCadena = datos.tipo === 'custodia';
  const yaAbierto = dialog.openDialogs.some(
    (d) => d.componentInstance instanceof HistorialesDialogoComponent && d.componentInstance.esCustodia() === esCadena,
  );
  if (yaAbierto) return null;
  return dialog.open<void, DatosHistorial, HistorialesDialogoComponent>(HistorialesDialogoComponent, {
    data: datos,
    ariaLabelledBy,
    restoreFocus: true,
    backdropClass: 'cdk-overlay-dark-backdrop',
  });
}
