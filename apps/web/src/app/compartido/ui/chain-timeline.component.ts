import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import type { DecisionRegistradaV1 } from '@contratos/generated/ts/decision_registrada.v1';

import { resumirFirmas, type VerificacionFirma } from '../custodia/firma.logica';
import type { ContextoCadena } from '../custodia/payload-custodia';
import { AvisoComponent } from './aviso.component';
import {
  ETIQUETA_ACCION_CUSTODIA,
  ETIQUETA_ACTOR,
  EventoCustodiaComponent,
  type EstadoPunto,
  type EventoCustodiaVista,
} from './evento-custodia.component';
import { formatearFechaHora } from './formato-es-co';
import { qxBase, qxClave, qxSello } from './iconos-expediente';

export { ETIQUETA_ACCION_CUSTODIA, ETIQUETA_ACTOR, type EstadoPunto, type EventoCustodiaVista };

/** Entrada operativa de `auditoria_log` (sin ip, user_agent ni actor_id): no está encadenada. */
export interface EventoAuditoriaVista {
  readonly id: string;
  readonly accion: string;
  readonly actorTipo: string;
  readonly ocurridoEn: string;
  readonly resultado: string;
}

/** Resultado de `verificar_cadena()` (lo recalcula la base; el cliente no recomputa hashes). */
export interface IntegridadCadena {
  readonly integra: boolean;
  readonly eventos: number;
  readonly primeraRuptura: number | null;
  readonly hashCabeza: string | null;
}

export interface SelloVista {
  readonly id: string;
  readonly objetivo: string;
  readonly proveedor: string;
  readonly estado: string;
  readonly solicitadoEn: string;
  readonly confirmadoEn: string | null;
  readonly hashSellado?: string | null;
}

/** Estado de la firma según `decision_registrada.v1`, o `sin_firma` cuando la decisión entró por INSERT directo. */
export type EstadoFirma = DecisionRegistradaV1['firma']['estado'] | 'sin_firma';
/** Estado del sello según `decision_registrada.v1`, o `sin_sello` con INSERT directo. */
export type EstadoSello = DecisionRegistradaV1['sello']['estado'] | 'sin_sello';

export const ETIQUETA_FIRMA: Readonly<Record<EstadoFirma, string>> = {
  firmada: 'Firmada',
  pendiente: 'Firma pendiente',
  sin_firma: 'Sin firma',
};

export const ETIQUETA_SELLO: Readonly<Record<EstadoSello, string>> = {
  pendiente: 'Sello de tiempo solicitado',
  no_solicitado: 'Sello de tiempo no solicitado',
  sin_sello: 'Sin sello de tiempo',
};

/** Sellos OpenTimestamps (guia-estados.md §6.2): qué significa cada estado; `pendiente` no es una alarma. */
export const EXPLICACION_SELLO: Readonly<Record<string, { readonly etiqueta: string; readonly texto: string }>> = {
  pendiente: { etiqueta: 'Solicitado', texto: 'El calendario confirma en horas; pendiente no es una alarma.' },
  confirmado: { etiqueta: 'Confirmado', texto: 'Quedó anclado en la cadena de bloques: prueba de existencia a esa fecha.' },
  fallido: { etiqueta: 'Fallido', texto: 'El calendario no confirmó el sello. Pedí a administración reintentarlo; la cadena sigue íntegra.' },
};

/** Palabra operativa del estado del sello (solicitado/confirmado/fallido). */
const ESTADO_SELLO: Readonly<Record<string, string>> = { pendiente: 'solicitado', confirmado: 'confirmado', fallido: 'fallido', no_solicitado: 'no solicitado', sin_sello: 'sin registrar' };

const OBJETIVO: Readonly<Record<string, string>> = { expediente: 'expediente', evidencia: 'evidencia' };

/** Acciones de `auditoria_log` más frecuentes en el expediente, en palabras del personal. */
export const ACCION_AUDITORIA: Readonly<Record<string, string>> = {
  'evidencia.url_firmada': 'Descarga de una evidencia',
  'api.decision_firmada': 'Decisión firmada por la API',
  'api.sello_solicitado': 'Sello de tiempo solicitado por la API',
  'api.decision_registrada': 'Decisión registrada por la API',
  'decision.aprobar': 'Decisión «aprobar» registrada',
  'decision.rechazar': 'Decisión «rechazar» registrada',
  'decision.devolver': 'Decisión «devolver» registrada',
  'decision.marcar_duplicado': 'Decisión «marcar duplicado» registrada',
  'verify.publico': 'Consulta de la verificación pública',
};

/** Color del punto: verde antes de la ruptura, rojo desde `primera_ruptura`, neutro sin verificación. */
export function estadoPunto(secuencia: number, integridad: IntegridadCadena | null): EstadoPunto {
  if (!integridad) return 'sin-verificar';
  if (integridad.integra || integridad.primeraRuptura === null) return 'integro';
  return secuencia >= integridad.primeraRuptura ? 'roto' : 'integro';
}

/**
 * `ChainTimeline` (§9.3): tres garantías separadas —integridad recalculada por la BASE (`verificar_cadena()`),
 * firma Ed25519 verificada en ESTE NAVEGADOR (`firmas`, por secuencia) y sello de tiempo—; después la línea vertical
 * con un `qx-evento-custodia` por evento (actor, hora del servidor, hash truncado, firma, guía y payload traducido)
 * y, aparte, la actividad operativa sin encadenar. `inmediata` es la respuesta literal de la API al registrar una
 * decisión (`decision_registrada.v1`): se muestra hasta que la recarga trae el mismo evento desde la base, que es la
 * fuente.
 */
@Component({
  selector: 'qx-chain-timeline',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, NgIcon, EventoCustodiaComponent],
  viewProviders: [provideIcons({ qxBase, qxClave, qxSello })],
  host: { 'data-testid': 'chain-timeline' },
  template: `
    @if (integridad(); as i) {
      @if (i.integra) {
        <qx-aviso tono="success" titulo="Cadena íntegra" testid="cadena-integra">
          Integridad comprobada para {{ i.eventos }} eventos.
        </qx-aviso>
      } @else {
        <qx-aviso tono="danger" titulo="Cadena rota" testid="cadena-rota">
          La comprobación falla desde el evento #{{ i.primeraRuptura }}. No decidas; contactá a administración con el número de expediente y el evento.
        </qx-aviso>
      }
    } @else {
      <qx-aviso tono="info" titulo="Integridad sin verificar" testid="cadena-sin-verificar">
        No pudimos consultar la verificación de la cadena en este momento.
      </qx-aviso>
    }

    <ul class="garantias" aria-label="Qué garantiza cada comprobación">
      <li>
        <ng-icon name="qxBase" size="20" strokeWidth="1.5" aria-hidden="true" />
        <div>
          <p class="rotulo">Historial sin alteraciones</p>
          <p>Se recalcula el enlace de cada evento con el anterior: nada se borró, reordenó ni alteró.</p>
        </div>
      </li>
      <li [attr.data-alarma]="resumen().alarmas ? 'true' : null">
        <ng-icon name="qxClave" size="20" strokeWidth="1.5" aria-hidden="true" />
        <div>
          <p class="rotulo">Firma de la decisión</p>
          <p data-testid="cadena-firma">{{ textoFirmas() }}</p>
        </div>
      </li>
      <li>
        <ng-icon name="qxSello" size="20" strokeWidth="1.5" aria-hidden="true" />
        <div>
          <p class="rotulo">Fecha certificada</p>
          <div data-testid="cadena-sellos">
            @for (s of sellos(); track s.id) {
              <p class="sello" [attr.data-estado]="s.estado" [attr.data-testid]="'sello-' + s.estado">
                Sello de tiempo {{ estadoSello(s.estado) }} para este {{ objetivo(s.objetivo) }}
                {{ s.confirmadoEn ? '· confirmado ' + fecha(s.confirmadoEn) : '· pedido ' + fecha(s.solicitadoEn) }}.
                <span class="nota">{{ sello(s.estado).texto }}</span>
              </p>
            } @empty {
              <p>No hay sello de tiempo registrado. Puede no estar configurado; consultá a administración si lo necesitás.</p>
            }
          </div>
        </div>
      </li>
    </ul>
    @if (resumen().alarmas) {
      <qx-aviso tono="danger" titulo="Firma con alarma" testid="cadena-firma-alarma">
        {{ resumen().alarmas === 1 ? 'Un evento firmado tiene una alarma' : resumen().alarmas + ' eventos firmados tienen alarmas' }}: la firma no verifica con la clave pública registrada o la clave no estaba vigente en ese instante. No confíes en esa decisión: escala a administración con el número y la secuencia.
      </qx-aviso>
    }

    <section class="historial" data-testid="seccion-cadena">
      <h3 class="subtitulo">
        <button
          type="button"
          class="control"
          data-testid="toggle-cadena"
          aria-controls="panel-historial-cadena"
          [attr.aria-expanded]="cadenaExpandida()"
          (click)="abrirCadena.emit()"
        >
          <span class="control-titulo">Eventos encadenados</span>
          <span class="control-resumen" data-testid="resumen-cadena">
            @if (ultimoEvento(); as e) {
              <span class="secuencia">#{{ e.secuencia }}</span> {{ accion(e.accion) }} · {{ actor(e.actorTipo) }} ·
              <time [attr.datetime]="e.ocurridoEn">{{ fecha(e.ocurridoEn) }}</time>
            } @else {
              La cadena todavía no tiene eventos visibles.
            }
          </span>
        </button>
      </h3>
      <div id="panel-historial-cadena" class="panel" [hidden]="!cadenaExpandida()">
        @if (eventos().length) {
          <div class="linea" role="list" aria-label="Eventos de la cadena de custodia">
            @for (e of eventos(); track e.secuencia) {
              <qx-evento-custodia
                [evento]="e"
                [punto]="punto(e.secuencia)"
                [ruptura]="e.secuencia === integridad()?.primeraRuptura"
                [firmas]="firmas()"
                [contexto]="contexto()"
              />
            }
          </div>
        } @else {
          <p class="vacio">La cadena todavía no tiene eventos visibles.</p>
        }
      </div>
    </section>

    @if (inmediataVisible(); as i) {
      <div class="inmediata" role="note" aria-label="Confirmación inmediata de la API de custodia" data-estado="sin-verificar" data-testid="evento-custodia-inmediato">
        <p class="titulo-inmediata">
          <span class="secuencia">#{{ i.custodia.secuencia }}</span> {{ accion('decision_registrada') }}
          <strong class="marca-inmediata">confirmación inmediata de la API</strong>
        </p>
        <p class="detalle">
          {{ actor('validador') }} · <time [attr.datetime]="i.creado_en">{{ fecha(i.creado_en) }}</time>
        </p>
        <p class="detalle">
          Decisión recibida; el historial aún se está actualizando. Firma:
          <span data-testid="inmediato-firma">{{ etiquetaFirma[i.firma.estado] }}</span> · sello:
          <span data-testid="inmediato-sello">{{ etiquetaSello[i.sello.estado] }}</span>. La base confirmará este evento al recargar el expediente.
        </p>
      </div>
    }

    <section class="historial" data-testid="seccion-actividad">
      <h3 class="subtitulo">
        <button
          type="button"
          class="control"
          data-testid="toggle-actividad"
          aria-controls="panel-historial-actividad"
          [attr.aria-expanded]="actividadExpandida()"
          (click)="abrirActividad.emit()"
        >
          <span class="control-titulo">Actividad operativa <span class="sin-hash">— registro de consultas y acciones; no es una comprobación de integridad</span></span>
          <span class="control-resumen" data-testid="resumen-actividad">
            @if (ultimaActividad(); as a) {
              <span class="punto-operativo" aria-hidden="true"></span>
              {{ accionAuditoria(a.accion) }} · {{ actor(a.actorTipo) }} ·
              <time [attr.datetime]="a.ocurridoEn">{{ fecha(a.ocurridoEn) }}</time> · {{ a.resultado }} ·
              <span class="total">{{ totalAuditoria() }} {{ totalAuditoria() === 1 ? 'registro' : 'registros' }}</span>
            } @else {
              Sin actividad operativa registrada.
            }
          </span>
        </button>
      </h3>
      <div id="panel-historial-actividad" class="panel" [hidden]="!actividadExpandida()">
        @if (auditoria().length) {
          <ol class="operativa" data-testid="auditoria-operativa">
            @for (a of auditoria(); track a.id) {
              <li>
                <span class="punto-operativo" aria-hidden="true"></span>
                {{ accionAuditoria(a.accion) }} · {{ actor(a.actorTipo) }} · <time [attr.datetime]="a.ocurridoEn">{{ fecha(a.ocurridoEn) }}</time> · {{ a.resultado }}
              </li>
            }
          </ol>
        }
        <p class="vacio">El historial completo se recorre en su ventana.</p>
        @if (eventos().length || auditoria().length) {
          <p class="vacio" data-testid="actividad-limite">Se muestran hasta 200 registros cargados; no es el historial completo.</p>
        }
      </div>
    </section>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-2); font-size: var(--qx-size-sm); }
    .garantias { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--qx-space-2); grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); }
    .garantias li { display: flex; gap: var(--qx-space-2); padding: var(--qx-space-2) var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .garantias li[data-alarma] { border-color: var(--qx-danger); }
    .garantias ng-icon { flex: none; color: var(--qx-text); }
    .garantias p { margin: 0; }
    .rotulo { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    [data-testid='cadena-firma'] { color: var(--qx-text-body); }
    .sello { margin: 0 0 2px; color: var(--qx-text-body); }
    .sello[data-estado='fallido'] strong { color: var(--qx-danger); }
    .sello[data-estado='confirmado'] strong { color: var(--qx-success); }
    .nota { color: var(--qx-text-muted); }
    .subtitulo { margin: var(--qx-space-2) 0 0; font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); }
    .sin-hash { font-weight: var(--qx-weight-regular); color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .linea { display: flex; flex-direction: column; }
    .inmediata { margin-left: 4px; padding-left: var(--qx-space-2); border-left: 2px dashed var(--qx-border); }
    .titulo-inmediata, .detalle { margin: 0; }
    .titulo-inmediata { color: var(--qx-text); }
    .detalle { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .secuencia { font-family: var(--qx-font-mono); color: var(--qx-text-muted); }
    .marca-inmediata { color: var(--qx-info); margin-left: var(--qx-space-1); font-size: var(--qx-size-xs); }
    .historial { display: flex; flex-direction: column; }
    .control { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; width: 100%; padding: var(--qx-space-1) var(--qx-space-2); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-sm); background: var(--qx-bg-subtle); color: var(--qx-text); font: inherit; text-align: left; cursor: pointer; }
    .control:hover { border-color: var(--qx-border); }
    .control-titulo { font-weight: var(--qx-weight-bold); font-size: var(--qx-size-sm); }
    .control-resumen { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .control-resumen .total { color: var(--qx-text-body); }
    .panel { padding: var(--qx-space-2) 0 0 var(--qx-space-2); }
    .punto-operativo { flex: none; display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--qx-text-muted); }
    .operativa { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
    .operativa li { display: flex; align-items: center; gap: var(--qx-space-2); padding: 2px 0; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .vacio { margin: 0; color: var(--qx-text-muted); }
  `,
})
export class ChainTimelineComponent {
  readonly eventos = input.required<readonly EventoCustodiaVista[]>();
  readonly auditoria = input<readonly EventoAuditoriaVista[]>([]);
  /** Total exacto de `auditoria_log` del reporte; el resumen lo muestra. `0` si la lectura accesoria falló. */
  readonly totalAuditoria = input(0);
  readonly integridad = input<IntegridadCadena | null>(null);
  readonly sellos = input<readonly SelloVista[]>([]);
  /** Respuesta literal de la API tras decidir (`decision_registrada.v1`); se oculta cuando la base ya trae ese evento. */
  readonly inmediata = input<DecisionRegistradaV1 | null>(null);
  /** Verificación Ed25519 en el navegador por secuencia; `null` si esta vista no verifica firmas. */
  readonly firmas = input<Readonly<Record<number, VerificacionFirma>> | null>(null);
  /** Datos del expediente para las alarmas del payload (número, origen, score vigente, órdenes de evidencia). */
  readonly contexto = input<ContextoCadena>({});
  /** Estado de cada historial, gobernado por el padre; activar el control abre su ventana. */
  readonly cadenaExpandida = input(false);
  readonly actividadExpandida = input(false);

  /** El control de una sección se activó: el padre abre (o deduplica) su ventana. */
  readonly abrirCadena = output<void>();
  readonly abrirActividad = output<void>();

  protected readonly fecha = formatearFechaHora;
  protected readonly etiquetaFirma = ETIQUETA_FIRMA;
  protected readonly etiquetaSello = ETIQUETA_SELLO;

  protected readonly resumen = computed(() =>
    resumirFirmas(
      this.eventos()
        .filter((e) => e.firmado)
        .map((e) => e.secuencia),
      this.firmas() ?? {},
    ),
  );
  /** Evento de custodia más reciente por secuencia máxima (aunque la lista no venga ordenada). */
  protected readonly ultimoEvento = computed<EventoCustodiaVista | null>(() => {
    const eventos = this.eventos();
    return eventos.length ? eventos.reduce((max, e) => (e.secuencia > max.secuencia ? e : max)) : null;
  });
  /** Actividad más reciente: la primera fila del historial ya ordenado (`ocurrido_en DESC, id DESC`). */
  protected readonly ultimaActividad = computed<EventoAuditoriaVista | null>(() => this.auditoria()[0] ?? null);
  protected readonly textoFirmas = computed(() => {
    const r = this.resumen();
    const decisionesSinFirma = this.eventos().filter((e) => e.accion === 'decision_registrada' && !e.firmado).length;
    if (!r.firmados) {
      if (decisionesSinFirma) return 'La decisión no tiene firma: la API no tenía clave configurada al decidir.';
      return this.eventos().length ? 'Sin firma: ningún evento firmado todavía (solo se firma la decisión humana).' : 'Pendiente';
    }
    if (!this.firmas()) return `${r.firmados} ${r.firmados === 1 ? 'evento firmado' : 'eventos firmados'}; esta vista no verifica firmas.`;
    const partes = [`Decisiones con firma comprobada: ${r.verificadas}/${r.firmados}`];
    if (r.pendientes) partes.push(`pendientes: ${r.pendientes}`);
    if (r.sinVerificar) partes.push(`no comprobables: ${r.sinVerificar}`);
    if (r.alarmas) partes.push(`con alerta: ${r.alarmas}`);
    return `${partes.join(' · ')}.`;
  });
  protected readonly inmediataVisible = computed<DecisionRegistradaV1 | null>(() => {
    const i = this.inmediata();
    if (!i) return null;
    const hash = i.custodia.hash.toLowerCase();
    const yaEnLaBase = this.eventos().some((e) => e.secuencia === i.custodia.secuencia || e.hash.toLowerCase() === hash);
    return yaEnLaBase ? null : i;
  });

  protected accion(clave: string): string {
    return ETIQUETA_ACCION_CUSTODIA[clave] ?? clave;
  }

  protected actor(clave: string): string {
    return ETIQUETA_ACTOR[clave] ?? clave;
  }

  protected accionAuditoria(clave: string): string {
    return ACCION_AUDITORIA[clave] ?? clave;
  }

  protected estadoSello(clave: string): string {
    return ESTADO_SELLO[clave] ?? clave;
  }

  protected objetivo(clave: string): string {
    return OBJETIVO[clave] ?? clave;
  }

  protected sello(estado: string): { readonly etiqueta: string; readonly texto: string } {
    return EXPLICACION_SELLO[estado] ?? { etiqueta: estado, texto: '' };
  }

  protected punto(secuencia: number): EstadoPunto {
    return estadoPunto(secuencia, this.integridad());
  }
}
