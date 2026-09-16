import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { DecisionRegistradaV1 } from '@contratos/generated/ts/decision_registrada.v1';

import { AvisoComponent } from './aviso.component';
import { formatearFechaHora } from './formato-es-co';
import { HashComponent } from './hash.component';

/** Evento encadenado de `custodia_eventos` (sin payload ni actor_id). `firmado` = `firma` no nula (Ed25519). */
export interface EventoCustodiaVista {
  readonly secuencia: number;
  readonly accion: string;
  readonly actorTipo: string;
  readonly ocurridoEn: string;
  readonly hash: string;
  readonly firmado: boolean;
}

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

export const ETIQUETA_ACCION_CUSTODIA: Readonly<Record<string, string>> = {
  reporte_creado: 'Reporte creado',
  evidencia_recibida: 'Evidencia recibida',
  evidencia_verificada: 'Integridad de la evidencia verificada',
  analisis_encolado: 'Análisis encolado',
  analisis_iniciado: 'Análisis iniciado',
  analisis_completado: 'Análisis completado',
  analisis_fallido: 'Análisis fallido',
  analisis_reintentado: 'Análisis reintentado',
  evidencia_derivada_creada: 'Evidencia derivada creada',
  score_calculado: 'Score calculado',
  clasificacion_generada: 'Clasificación generada',
  expediente_asignado: 'Expediente asignado',
  estado_cambiado: 'Cambio de estado',
  decision_registrada: 'Decisión registrada',
  evidencia_accedida: 'Acceso a evidencia',
  sello_solicitado: 'Sello de tiempo solicitado',
  sello_confirmado: 'Sello de tiempo confirmado',
  duplicado_marcado: 'Marcado como duplicado',
  retencion_solicitada: 'Retención solicitada',
  retencion_evidencia_borrada: 'Evidencia borrada por retención',
  retencion_datos_anonimizados: 'Datos anonimizados por retención',
  reporte_purgado: 'Reporte purgado',
  neurocnt_estado: 'Estado de NeuroCNT',
};

export const ETIQUETA_ACTOR: Readonly<Record<string, string>> = {
  ciudadano: 'Ciudadano',
  validador: 'Validador',
  administrador: 'Administrador',
  sistema: 'Sistema',
  ia: 'IA',
  integracion: 'Integración',
  anonimo: 'Anónimo',
};

export type EstadoPunto = 'integro' | 'roto' | 'sin-verificar';

/** Color del punto: verde antes de la ruptura, rojo desde `primera_ruptura`, neutro sin verificación. */
export function estadoPunto(secuencia: number, integridad: IntegridadCadena | null): EstadoPunto {
  if (!integridad) return 'sin-verificar';
  if (integridad.integra || integridad.primeraRuptura === null) return 'integro';
  return secuencia >= integridad.primeraRuptura ? 'roto' : 'integro';
}

/**
 * `ChainTimeline` (§9.3): línea vertical con un punto por evento (secuencia · acción · actor ·
 * hora del servidor · hash truncado · «firmado» o «sin firma»), integridad según `verificar_cadena()`,
 * sellos y firma, y aparte la actividad operativa sin encadenar. `inmediata` es la respuesta literal de la API
 * al registrar una decisión (`decision_registrada.v1`): se muestra como confirmación inmediata hasta que la
 * recarga trae el mismo evento desde la base, que es la fuente.
 */
@Component({
  selector: 'qx-chain-timeline',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, HashComponent],
  host: { 'data-testid': 'chain-timeline' },
  template: `
    @if (integridad(); as i) {
      @if (i.integra) {
        <qx-aviso tono="success" titulo="Cadena íntegra" testid="cadena-integra">
          {{ i.eventos }} eventos verificados por la base.
          @if (i.hashCabeza) {
            Hash de cabeza <qx-hash [valor]="i.hashCabeza" etiqueta="hash de cabeza" [copiable]="false" />
          }
        </qx-aviso>
      } @else {
        <qx-aviso tono="danger" titulo="Cadena rota" testid="cadena-rota">
          La verificación falla desde el evento #{{ i.primeraRuptura }} de {{ i.eventos }}. Es un fallo del sistema: no decidas sin escalarlo.
        </qx-aviso>
      }
    } @else {
      <qx-aviso tono="info" titulo="Integridad sin verificar" testid="cadena-sin-verificar">
        No pudimos consultar la verificación de la cadena en este momento.
      </qx-aviso>
    }

    <dl class="resumen">
      <div>
        <dt>Firma Ed25519</dt>
        <dd data-testid="cadena-firma">{{ resumenFirma() }}</dd>
      </div>
      <div>
        <dt>Sello de tiempo</dt>
        <dd data-testid="cadena-sellos">
          @if (sellos().length) {
            @for (s of sellos(); track s.id) {
              <span class="sello">{{ s.proveedor }} · {{ s.objetivo }} · {{ s.estado }}{{ s.confirmadoEn ? ' ' + fecha(s.confirmadoEn) : '' }}</span>
            }
          } @else {
            Pendiente
          }
        </dd>
      </div>
    </dl>

    <h3 class="subtitulo">Eventos encadenados</h3>
    @if (eventos().length) {
      <ol class="linea">
        @for (e of eventos(); track e.secuencia) {
          <li [attr.data-estado]="punto(e.secuencia)" [class.ruptura]="e.secuencia === integridad()?.primeraRuptura" data-testid="evento-custodia">
            <span class="punto" aria-hidden="true"></span>
            <div class="contenido">
              <p class="titulo">
                <span class="secuencia">#{{ e.secuencia }}</span> {{ accion(e.accion) }}
                @if (e.secuencia === integridad()?.primeraRuptura) {
                  <strong class="marca-ruptura">Primera ruptura</strong>
                }
              </p>
              <p class="detalle">
                {{ actor(e.actorTipo) }} · <time [attr.datetime]="e.ocurridoEn">{{ fecha(e.ocurridoEn) }}</time> ·
                <qx-hash [valor]="e.hash" etiqueta="hash del evento" [copiable]="false" /> ·
                @if (e.firmado) {
                  <span class="firmado" data-testid="evento-firmado">firmado</span>
                } @else {
                  <span class="sin-firma" data-testid="evento-sin-firma">sin firma</span>
                }
              </p>
            </div>
          </li>
        }
      </ol>
    } @else {
      <p class="vacio">La cadena todavía no tiene eventos visibles.</p>
    }

    @if (inmediataVisible(); as i) {
      <ol class="linea inmediata" aria-label="Confirmación inmediata de la API de custodia">
        <li data-estado="sin-verificar" data-testid="evento-custodia-inmediato">
          <span class="punto" aria-hidden="true"></span>
          <div class="contenido">
            <p class="titulo">
              <span class="secuencia">#{{ i.custodia.secuencia }}</span> {{ accion('decision_registrada') }}
              <strong class="marca-inmediata">confirmación inmediata de la API</strong>
            </p>
            <p class="detalle">
              {{ actor('validador') }} · <time [attr.datetime]="i.creado_en">{{ fecha(i.creado_en) }}</time> ·
              <qx-hash [valor]="i.custodia.hash" etiqueta="hash del evento" [copiable]="false" /> ·
              <span data-testid="inmediato-firma">{{ etiquetaFirma[i.firma.estado] }}</span> ·
              <span data-testid="inmediato-sello">{{ etiquetaSello[i.sello.estado] }}</span>
            </p>
            <p class="detalle">La base confirmará este evento al recargar el expediente; hasta entonces no está verificado por la cadena.</p>
          </div>
        </li>
      </ol>
    }

    <h3 class="subtitulo">Actividad operativa <span class="sin-hash">sin encadenar: no verificable criptográficamente</span></h3>
    @if (auditoria().length) {
      <ol class="operativa" data-testid="auditoria-operativa">
        @for (a of auditoria(); track a.id) {
          <li>
            <span class="cuadro" aria-hidden="true"></span>
            {{ a.accion }} · {{ actor(a.actorTipo) }} · <time [attr.datetime]="a.ocurridoEn">{{ fecha(a.ocurridoEn) }}</time> · {{ a.resultado }}
          </li>
        }
      </ol>
    } @else {
      <p class="vacio">Sin actividad operativa registrada.</p>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--qx-space-2); font-size: var(--qx-size-sm); }
    .resumen { margin: 0; display: flex; flex-wrap: wrap; gap: var(--qx-space-1) var(--qx-space-4); }
    .resumen div { display: flex; gap: var(--qx-space-1); flex-wrap: wrap; }
    dt { color: var(--qx-text-muted); }
    dd { margin: 0; color: var(--qx-text); }
    .sello { display: block; }
    .subtitulo { margin: var(--qx-space-2) 0 0; font-size: var(--qx-size-sm); line-height: var(--qx-lh-sm); }
    .sin-hash { font-weight: var(--qx-weight-regular); color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    ol { list-style: none; margin: 0; padding: 0; }
    .linea li { position: relative; display: flex; gap: var(--qx-space-2); padding-bottom: var(--qx-space-2); }
    .linea li::before { content: ''; position: absolute; left: 5px; top: 14px; bottom: 0; width: 2px; background: var(--qx-border-soft); }
    .linea li:last-child::before { display: none; }
    .inmediata li { border-left: 2px dashed var(--qx-border); padding-left: var(--qx-space-2); margin-left: 4px; }
    .inmediata li::before { display: none; }
    .punto { flex: none; width: 12px; height: 12px; margin-top: 3px; border-radius: 50%; background: var(--qx-neutral-fill); position: relative; z-index: 1; }
    [data-estado='integro'] .punto { background: var(--qx-success-fill); }
    [data-estado='roto'] .punto { background: var(--qx-danger-fill); }
    .ruptura .contenido { border-left: 3px solid var(--qx-danger); padding-left: var(--qx-space-2); }
    .contenido { min-width: 0; }
    .titulo, .detalle { margin: 0; font-size: var(--qx-size-sm); }
    .titulo { color: var(--qx-text); }
    .detalle { color: var(--qx-text-muted); font-size: var(--qx-size-xs); display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
    .secuencia { font-family: var(--qx-font-mono); color: var(--qx-text-muted); }
    .marca-ruptura { color: var(--qx-danger); margin-left: var(--qx-space-1); }
    .marca-inmediata { color: var(--qx-info); margin-left: var(--qx-space-1); font-size: var(--qx-size-xs); }
    .sin-firma { color: var(--qx-warning); font-weight: var(--qx-weight-bold); }
    .operativa li { display: flex; align-items: center; gap: var(--qx-space-2); padding: 2px 0; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .cuadro { flex: none; width: 8px; height: 8px; border: 1.5px solid var(--qx-border); }
    .vacio { margin: 0; color: var(--qx-text-muted); }
  `,
})
export class ChainTimelineComponent {
  readonly eventos = input.required<readonly EventoCustodiaVista[]>();
  readonly auditoria = input<readonly EventoAuditoriaVista[]>([]);
  readonly integridad = input<IntegridadCadena | null>(null);
  readonly sellos = input<readonly SelloVista[]>([]);
  /** Respuesta literal de la API tras decidir (`decision_registrada.v1`); se oculta cuando la base ya trae ese evento. */
  readonly inmediata = input<DecisionRegistradaV1 | null>(null);

  protected readonly fecha = formatearFechaHora;
  protected readonly etiquetaFirma = ETIQUETA_FIRMA;
  protected readonly etiquetaSello = ETIQUETA_SELLO;
  protected readonly firmados = computed(() => this.eventos().filter((e) => e.firmado).length);
  protected readonly resumenFirma = computed(() => {
    const total = this.eventos().length;
    const firmados = this.firmados();
    if (firmados) return `${firmados} de ${total} eventos firmados`;
    return total ? 'Sin firma: ningún evento firmado todavía' : 'Pendiente';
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

  protected punto(secuencia: number): EstadoPunto {
    return estadoPunto(secuencia, this.integridad());
  }
}
