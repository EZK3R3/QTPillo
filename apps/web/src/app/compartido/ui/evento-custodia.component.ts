import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';

import { ETIQUETA_VERIFICACION, EXPLICACION_VERIFICACION, esAlarmaFirma, huellaCorta, type VerificacionFirma } from '../custodia/firma.logica';
import { describirEvento, type ContextoCadena, type ValorPayload } from '../custodia/payload-custodia';
import { GUIA_EVENTOS_CUSTODIA, type AccionCustodia } from '../estados/estados-guia';
import { formatearFechaHora } from './formato-es-co';
import { HashComponent } from './hash.component';
import { truncarHash } from './truncar-hash';
import { qxAdministrador, qxAviso, qxClave, qxIa, qxIntegracion, qxInvalida, qxSistema, qxUsuario, qxValida, qxValidador, qxVerificando } from './iconos-expediente';

/** Evento encadenado de `custodia_eventos` (sin actor_id). `firmado` = `firma` no nula (Ed25519). */
export interface EventoCustodiaVista {
  readonly secuencia: number;
  readonly accion: string;
  readonly actorTipo: string;
  readonly ocurridoEn: string;
  readonly hash: string;
  readonly firmado: boolean;
  /** Payload sin datos personales (lo garantiza `custodia_payload_valido()`); ausente = no se leyó. */
  readonly payload?: ValorPayload;
  readonly claveFirmaId?: string | null;
}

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

const ICONO_ACTOR: Readonly<Record<string, string>> = {
  ciudadano: 'qxUsuario',
  anonimo: 'qxUsuario',
  validador: 'qxValidador',
  administrador: 'qxAdministrador',
  sistema: 'qxSistema',
  ia: 'qxIa',
  integracion: 'qxIntegracion',
};

export type EstadoPunto = 'integro' | 'roto' | 'sin-verificar';

/** Estado de la firma de un evento tal como se pinta. `no-aplica`: el evento no es de los que se firman. */
export type PresentacionFirma = 'no-aplica' | 'sin-firma' | 'sin-verificar' | VerificacionFirma['estado'];

/**
 * Qué se pinta como firma de un evento: solo `decision_registrada` se firma; sin firma en una decisión es un aviso
 * (la API no tenía clave), no una alarma. Con firma: el resultado de la verificación en el navegador, «verificando»
 * mientras llega, o «sin verificar» si quien pinta la cadena no pidió verificar.
 */
export function presentacionFirma(
  evento: Pick<EventoCustodiaVista, 'accion' | 'firmado' | 'secuencia'>,
  firmas: Readonly<Record<number, VerificacionFirma>> | null,
): PresentacionFirma {
  if (!evento.firmado) return evento.accion === 'decision_registrada' ? 'sin-firma' : 'no-aplica';
  if (!firmas) return 'sin-verificar';
  return firmas[evento.secuencia]?.estado ?? 'verificando';
}

/**
 * Un evento de `qx-chain-timeline` (§9.3): punto con el color de la integridad, ícono del actor, secuencia, acción,
 * hora del servidor, hash truncado y el estado de la firma verificada en el navegador; «Qué significa» despliega la
 * guía del evento (guia-estados.md §4), su payload traducido y las alarmas comprobables. Host `role="listitem"`.
 */
@Component({
  selector: 'qx-evento-custodia',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, HashComponent],
  viewProviders: [
    provideIcons({ qxUsuario, qxValidador, qxAdministrador, qxSistema, qxIa, qxIntegracion, qxValida, qxInvalida, qxVerificando, qxAviso, qxClave }),
  ],
  host: {
    role: 'listitem',
    'data-testid': 'evento-custodia',
    '[attr.data-estado]': 'punto()',
    '[attr.data-accion]': 'evento().accion',
    '[attr.data-alarma]': 'hayAlarma() ? "true" : null',
    '[class.ruptura]': 'ruptura()',
  },
  template: `
    <span class="punto" aria-hidden="true"></span>
    <div class="contenido">
      <p class="titulo">
        <ng-icon class="actor" [name]="iconoActor()" size="16" strokeWidth="1.5" aria-hidden="true" />
        <span class="secuencia">#{{ evento().secuencia }}</span>
        <span>{{ etiquetaAccion() }}</span>
        @if (ruptura()) {
          <strong class="marca roja">Primera ruptura</strong>
        }
        @if (detalle().alarmas.length) {
          <strong class="marca roja" data-testid="evento-alarma">
            <ng-icon name="qxAviso" size="14" strokeWidth="1.5" aria-hidden="true" /> {{ detalle().alarmas.length === 1 ? 'Alarma' : detalle().alarmas.length + ' alarmas' }}
          </strong>
        }
      </p>
      <p class="linea">
        {{ etiquetaActor() }} · <time [attr.datetime]="evento().ocurridoEn">{{ fecha(evento().ocurridoEn) }}</time> ·
        <qx-hash [valor]="evento().hash" etiqueta="hash del evento" [copiable]="false" />
        @switch (firma()) {
          @case ('no-aplica') {}
          @case ('sin-firma') {
            · <span class="firma aviso" data-testid="evento-sin-firma" data-firma="sin-firma">
              <ng-icon name="qxAviso" size="14" strokeWidth="1.5" aria-hidden="true" /> Sin firma
            </span>
          }
          @case ('sin-verificar') {
            · <span class="firma" data-testid="evento-firmado" data-firma="sin-verificar">
              <ng-icon name="qxClave" size="14" strokeWidth="1.5" aria-hidden="true" /> Firmado (sin verificar aquí)
            </span>
          }
          @default {
            · <span class="firma" data-testid="evento-firmado" [attr.data-firma]="firma()" [class.ok]="firma() === 'valida'" [class.alarma]="firmaEsAlarma()" [class.aviso]="firmaEsAviso()">
              <ng-icon [name]="iconoFirma()" size="14" strokeWidth="1.5" aria-hidden="true" [class.gira]="firma() === 'verificando'" />
              <span [attr.data-testid]="testidFirma()">{{ etiquetaFirma() }}</span>
              @if (verificacion()?.kid; as kid) {
                <span class="kid" [title]="'Huella ' + (verificacion()?.huella ?? '')">· {{ kid }} · {{ huellaCorta(verificacion()?.huella) }}</span>
              }
            </span>
          }
        }
      </p>
      <details class="mas" data-testid="evento-detalle">
        <summary>Qué significa</summary>
        @if (guia(); as g) {
          <p class="texto">{{ g.significado }}</p>
          <p class="texto"><span class="rotulo">Emisor:</span> {{ g.emisor }}</p>
        }
        @if (detalle().lineas.length) {
          <dl class="payload" aria-label="Datos del evento (sin datos personales)">
            @for (l of detalle().lineas; track l.etiqueta) {
              <div>
                <dt>{{ l.etiqueta }}</dt>
                <dd [class.mono]="l.mono" [title]="l.mono ? l.valor : ''">{{ l.mono ? truncar(l.valor) : l.valor }}</dd>
              </div>
            }
          </dl>
        }
        @if (firma() !== 'no-aplica') {
          <p class="texto">{{ explicacionFirma() }}</p>
        } @else {
          <p class="texto nota">Este evento no se firma: solo la decisión humana lleva firma Ed25519. Su integridad la garantiza el encadenamiento.</p>
        }
        @if (guia(); as g) {
          <p class="texto"><span class="rotulo">Qué revisar:</span> {{ g.que_revisar }}</p>
          <p class="texto"><span class="rotulo">Señales de alarma:</span> {{ g.alarmas }}</p>
        }
        @for (a of detalle().alarmas; track a) {
          <p class="texto roja" role="alert">{{ a }}</p>
        }
      </details>
    </div>
  `,
  styles: `
    :host { position: relative; display: flex; gap: var(--qx-space-2); padding-bottom: var(--qx-space-2); }
    :host::before { content: ''; position: absolute; left: 5px; top: 14px; bottom: 0; width: 2px; background: var(--qx-border-soft); }
    :host(:last-child)::before { display: none; }
    .punto { flex: none; width: 12px; height: 12px; margin-top: 4px; border-radius: 50%; background: var(--qx-neutral-fill); position: relative; z-index: 1; }
    :host([data-estado='integro']) .punto { background: var(--qx-success-fill); }
    :host([data-estado='roto']) .punto { background: var(--qx-danger-fill); }
    :host(.ruptura) .contenido, :host([data-alarma]) .contenido { border-left: 3px solid var(--qx-danger); padding-left: var(--qx-space-2); }
    .contenido { min-width: 0; flex: 1; }
    .titulo, .linea, .texto { margin: 0; }
    .titulo { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; color: var(--qx-text); font-size: var(--qx-size-sm); }
    .actor { color: var(--qx-text-muted); }
    .secuencia { font-family: var(--qx-font-mono); color: var(--qx-text-muted); }
    .marca { display: inline-flex; align-items: center; gap: 2px; font-size: var(--qx-size-xs); }
    .roja { color: var(--qx-danger); }
    .linea { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .firma { display: inline-flex; align-items: center; gap: 4px; font-weight: var(--qx-weight-bold); color: var(--qx-text-body); }
    .firma.ok { color: var(--qx-success); }
    .firma.alarma { color: var(--qx-danger); }
    .firma.aviso { color: var(--qx-warning); }
    .kid { font-weight: var(--qx-weight-regular); color: var(--qx-text-muted); font-family: var(--qx-font-mono); }
    .gira { animation: girar 1s linear infinite; }
    @keyframes girar { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .gira { animation: none; } }
    .mas { margin-top: 2px; font-size: var(--qx-size-xs); }
    .mas summary { display: inline-flex; align-items: center; min-height: 24px; cursor: pointer; color: var(--qx-text-link); }
    .mas[open] { padding: var(--qx-space-2); border-radius: var(--qx-radius-sm); background: var(--qx-bg-subtle); }
    .mas .texto { margin-top: 4px; color: var(--qx-text-body); }
    .rotulo { font-weight: var(--qx-weight-bold); }
    .nota { color: var(--qx-text-muted); }
    .payload { display: grid; gap: 2px; margin: var(--qx-space-1) 0 0; }
    .payload div { display: grid; grid-template-columns: minmax(8rem, 40%) 1fr; gap: var(--qx-space-2); }
    .payload dt { color: var(--qx-text-muted); }
    .payload dd { margin: 0; color: var(--qx-text); overflow-wrap: anywhere; }
    .mono { font-family: var(--qx-font-mono); }
  `,
})
export class EventoCustodiaComponent {
  readonly evento = input.required<EventoCustodiaVista>();
  readonly punto = input<EstadoPunto>('sin-verificar');
  readonly ruptura = input(false);
  /** Verificaciones por secuencia; `null` si quien pinta la cadena no verifica firmas. */
  readonly firmas = input<Readonly<Record<number, VerificacionFirma>> | null>(null);
  readonly contexto = input<ContextoCadena>({});

  protected readonly fecha = formatearFechaHora;
  protected readonly huellaCorta = huellaCorta;
  protected readonly truncar = (v: string) => (v.length > 24 ? truncarHash(v) : v);

  protected readonly guia = computed(() => (GUIA_EVENTOS_CUSTODIA as Readonly<Record<string, (typeof GUIA_EVENTOS_CUSTODIA)[AccionCustodia]>>)[this.evento().accion] ?? null);
  protected readonly etiquetaAccion = computed(() => ETIQUETA_ACCION_CUSTODIA[this.evento().accion] ?? this.evento().accion);
  protected readonly etiquetaActor = computed(() => ETIQUETA_ACTOR[this.evento().actorTipo] ?? this.evento().actorTipo);
  protected readonly iconoActor = computed(() => ICONO_ACTOR[this.evento().actorTipo] ?? 'qxSistema');
  protected readonly detalle = computed(() => describirEvento({ ...this.evento(), payload: this.evento().payload ?? {} }, this.contexto()));
  protected readonly firma = computed(() => presentacionFirma(this.evento(), this.firmas()));
  protected readonly verificacion = computed(() => this.firmas()?.[this.evento().secuencia] ?? null);
  protected readonly firmaEsAlarma = computed(() => {
    const f = this.firma();
    return f !== 'no-aplica' && f !== 'sin-firma' && f !== 'sin-verificar' && esAlarmaFirma(f);
  });
  protected readonly firmaEsAviso = computed(() => this.firma() === 'clave_desconocida' || this.firma() === 'no_soportado');
  protected readonly hayAlarma = computed(() => this.firmaEsAlarma() || this.detalle().alarmas.length > 0);
  protected readonly iconoFirma = computed(() => {
    const f = this.firma();
    if (f === 'valida') return 'qxValida';
    if (f === 'verificando') return 'qxVerificando';
    return this.firmaEsAlarma() ? 'qxInvalida' : 'qxAviso';
  });
  protected readonly etiquetaFirma = computed(() => {
    const f = this.firma();
    if (f === 'no-aplica' || f === 'sin-firma' || f === 'sin-verificar') return '';
    return `${ETIQUETA_VERIFICACION[f]}${f === 'valida' ? ' ✓' : f === 'clave_fuera_de_vigencia' ? ' ⚠' : this.firmaEsAlarma() ? ' ✗' : ''}`;
  });
  protected readonly testidFirma = computed(() => {
    const f = this.firma();
    if (f === 'valida') return 'firma-verificada';
    if (f === 'verificando') return 'firma-verificando';
    if (f === 'clave_fuera_de_vigencia') return 'firma-fuera-de-vigencia';
    return this.firmaEsAlarma() ? 'firma-invalida' : 'firma-no-verificable';
  });
  protected readonly explicacionFirma = computed(() => {
    const f = this.firma();
    if (f === 'sin-firma') {
      return 'Sin firma: la API no tenía clave configurada o registrada al decidir. La decisión sigue siendo válida y su integridad la garantiza la cadena; avisa a administración para configurar la clave.';
    }
    if (f === 'sin-verificar') return 'El evento lleva firma Ed25519; esta vista no la verificó.';
    if (f === 'no-aplica') return '';
    return EXPLICACION_VERIFICACION[f];
  });
}
