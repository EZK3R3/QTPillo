import { Dialog } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { DecisionRegistradaV1 } from '@contratos/generated/ts/decision_registrada.v1';

import { AccesoNoRegistrado } from '../../compartido/clientes/acceso-evidencia';
import { ETIQUETA_MOTIVO_ORIGINAL, traducirErrorApi } from '../../compartido/clientes/api-custodia.logica';
import { SesionService } from '../../compartido/clientes/sesion.service';
import { ETIQUETA_VERIFICACION, esAlarmaFirma, type VerificacionFirma } from '../../compartido/custodia/firma.logica';
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { ChainTimelineComponent } from '../../compartido/ui/chain-timeline.component';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../compartido/ui/estado-vacio.component';
import { EvidenceViewerComponent, type VistaEvidencia } from '../../compartido/ui/evidence-viewer.component';
import { construirCajas, leerPunto } from '../../compartido/ui/evidence-viewer.logica';
import { formatearFechaHora, formatearNumero } from '../../compartido/ui/formato-es-co';
import { lineasRecapturaParaTraza } from '../../compartido/ui/recaptura.logica';
import { ScoreCardComponent } from '../../compartido/ui/score-card.component';
import { evidenciaDeterminante } from '../../compartido/ui/score-card.logica';
import { ATAJOS_EXPEDIENTE, ATAJOS_GENERALES, ATAJOS_VISOR, abrirAyudaAtajos, esTeclaDeAtajo } from './ayuda-atajos.component';
import { DecisionComponent, type DecisionRegistradaEvento } from './decision.component';
import { ETIQUETA_ACCION, ETIQUETA_CATEGORIA, type AccionDecision, type ContextoDecision } from './decision.logica';
import { CabeceraExpedienteComponent } from './expediente/cabecera-expediente.component';
import { ContextoHechoComponent } from './expediente/contexto-hecho.component';
import { FichaInfraccionComponent } from './expediente/ficha-infraccion.component';
import { GuiaEstadoComponent } from './expediente/guia-estado.component';
import { fichasInfraccion } from './expediente/infraccion.logica';
import { MetadatosCapturaComponent } from './expediente/metadatos-captura.component';
import { PicoPlacaExplicadoComponent } from './expediente/pico-placa-explicado.component';
import { explicarPicoPlaca } from './expediente/picoplaca.logica';
import { ResumenCasoComponent } from './expediente/resumen-caso.component';
import { alertasPrimerVistazo, contextoCadena, resumenCaso } from './expediente/resumen.logica';
import { TrazabilidadAnalisisComponent } from './expediente/trazabilidad-analisis.component';
import { VehiculoObjetivoComponent } from './expediente/vehiculo-objetivo.component';
import { VisorSecuenciaComponent } from './expediente/visor-secuencia/visor-secuencia.component';
import { compararTipos, evidenciaPrincipal, hechoPorClave, objetivoDelExpediente } from './expediente/vehiculo.logica';
import { abrirMotivoOriginal } from './motivo-original.component';
import { NavegacionBackofficeComponent } from './navegacion-backoffice.component';
import { reglaSinCotejar } from './propuestas.logica';
import { BandejaService } from './servicios/bandeja.service';
import { EvidenciaOriginalService, type OriginalAbierto } from './servicios/evidencia-original.service';
import { ExpedienteService, type EvidenciaDerivada, type ExpedienteCompleto } from './servicios/expediente.service';

type EstadoCarga = 'cargando' | 'listo' | 'no-encontrado' | 'error';

const TECLAS_DECISION: Readonly<Record<string, AccionDecision>> = { a: 'aprobar', r: 'rechazar', d: 'devolver', u: 'marcar_duplicado' };

/** Vía por la que entró una decisión, en palabras (nunca el valor crudo). */
const VIA_DECISION: Readonly<Record<string, string>> = {
  backoffice: 'Registrada desde backoffice',
  api: 'Registrada desde el servicio de custodia',
  mcp: 'Registrada desde integración',
};

/** Secciones del índice, en orden de lectura (id del encabezado → texto). */
const SECCIONES: readonly { readonly id: string; readonly etiqueta: string }[] = [
  { id: 'exp-guia', etiqueta: 'Guía' },
  { id: 'exp-evidencia', etiqueta: 'Evidencia' },
  { id: 'exp-vehiculo', etiqueta: 'Vehículo' },
  { id: 'exp-infraccion', etiqueta: 'Infracción' },
  { id: 'exp-score', etiqueta: 'Evaluación de la evidencia' },
  { id: 'exp-captura', etiqueta: 'Captura' },
  { id: 'exp-contexto', etiqueta: 'Contexto' },
  { id: 'exp-analisis', etiqueta: 'Análisis' },
  { id: 'exp-cadena', etiqueta: 'Custodia e integridad' },
  { id: 'exp-decisiones', etiqueta: 'Decisiones' },
];

/**
 * Expediente (E8b, T14): cabecera, resumen «en diez segundos», guía del estado y dos columnas (§8.2) —la evidencia y
 * los hechos a la izquierda (visor con capas, vehículo objetivo con lupa, metadatos con procedencia, contexto), el
 * argumento a la derecha (infracción propuesta con su ficha oficial y pico y placa, score card, trazabilidad del
 * análisis, cadena con firmas verificadas en el navegador, decisiones)— y la decisión abajo, siempre visible. Las
 * secciones pesadas se cargan diferidas (`@defer`), el verificador Ed25519 con `import()` y la guía completa también.
 * Autor: «ciudadano», nunca su id. Placas en claro solo aquí (V/A). Al cargar solo se descargan las redactadas; el
 * mapa forense se pide al abrir su pestaña (N-04) y el original solo lo abre administración con motivo (DA-06).
 * En móvil (< 768 px) el índice deja de ser fijo, sus botones miden 44 px y la barra de decisión queda fija abajo (la
 * interfaz del backoffice no tiene barra de navegación inferior), más compacta.
 */
@Component({
  selector: 'qx-expediente',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    NavegacionBackofficeComponent,
    EsqueletoComponent,
    EstadoVacioComponent,
    AvisoComponent,
    EvidenceViewerComponent,
    ScoreCardComponent,
    ChainTimelineComponent,
    DecisionComponent,
    CabeceraExpedienteComponent,
    ResumenCasoComponent,
    GuiaEstadoComponent,
    FichaInfraccionComponent,
    PicoPlacaExplicadoComponent,
    VehiculoObjetivoComponent,
    MetadatosCapturaComponent,
    ContextoHechoComponent,
    TrazabilidadAnalisisComponent,
    VisorSecuenciaComponent,
  ],
  host: { '(document:keydown)': 'alTeclaGlobal($event)' },
  template: `
    <div class="qx-container backoffice" data-testid="expediente">
      <qx-navegacion-backoffice (ayuda)="abrirAyuda()" />
      @switch (estadoCarga()) {
        @case ('cargando') {
          <div data-testid="expediente-cargando"><qx-esqueleto [lineas]="10" alto="24px" /></div>
        }
        @case ('no-encontrado') {
          <qx-estado-vacio data-testid="expediente-no-encontrado" titulo="No encontramos ese expediente" frase="Puede que el enlace esté mal o que el expediente ya no esté disponible.">
            <a accion routerLink="/backoffice">Volver a la bandeja</a>
          </qx-estado-vacio>
        }
        @case ('error') {
          <qx-aviso tono="danger" titulo="No pudimos cargar el expediente" testid="expediente-error">
            Revisa tu conexión e inténtalo de nuevo (EXP-RED).
            <button type="button" class="enlace" (click)="recargar()">Reintentar</button>
          </qx-aviso>
        }
        @case ('listo') {
          @if (datos(); as d) {
            <nav class="indice" aria-label="Este expediente" data-testid="indice-expediente">
              <span class="indice-rotulo" data-testid="etiqueta-este-expediente">Este expediente</span>
              @for (s of seccionesDirectas; track s.id) {
                <button type="button" (click)="irA(s.id)">{{ s.etiqueta }}</button>
              }
              <details class="mas-secciones">
                <summary>Más secciones</summary>
                @for (s of seccionesRestantes; track s.id) {
                  <button type="button" (click)="irA(s.id)">{{ s.etiqueta }}</button>
                }
              </details>
            </nav>

            <qx-cabecera-expediente [reporte]="d.reporte" [version]="versionAnalisis()" />
            <qx-resumen-caso [tarjetas]="resumen()" [alertas]="alertas()" />

            <section aria-labelledby="exp-guia" class="guia">
              <h2 id="exp-guia" class="qx-visually-hidden" tabindex="-1">Guía de este estado</h2>
              <qx-guia-estado [estado]="d.reporte.estado" [accionesPresentes]="accionesCadena()" (abrirGuia)="abrirGuiaCompleta()" />
            </section>

            <div class="columnas">
              <div class="columna">
                <section aria-labelledby="exp-evidencia">
                  <h2 id="exp-evidencia" tabindex="-1">Evidencia</h2>
                  @defer (on viewport; on idle) {
                    <qx-evidence-viewer
                      [evidencias]="vistas()"
                      [determinanteId]="determinanteId()"
                      [seleccionadaId]="evidenciaVisor()"
                      [originalDisponible]="originalDisponible()"
                      [originalUrl]="originalUrl()"
                      [originalCargando]="originalCargando()"
                      [originalError]="originalError()"
                      [originalMotivo]="originalMotivo()"
                      (seleccionCambio)="alElegirEvidencia($event)"
                      (mapaSolicitado)="cargarMapa($event)"
                      (originalSolicitado)="solicitarOriginal($event)"
                      (originalCerrado)="cerrarOriginal()"
                      (ayudaSolicitada)="abrirAyuda()"
                    />
                  } @placeholder {
                    <qx-esqueleto [lineas]="1" alto="360px" />
                  }
                  @if (d.tieneClip) {
                    @defer (on viewport; on idle) {
                      <qx-visor-secuencia [reporteId]="d.reporte.id" />
                    } @placeholder {
                      <qx-esqueleto [lineas]="3" alto="72px" />
                    }
                  }
                </section>

                <section aria-labelledby="exp-vehiculo">
                  <h2 id="exp-vehiculo" tabindex="-1">Vehículo objetivo</h2>
                  @defer (on viewport; on idle) {
                    <qx-vehiculo-objetivo
                      [objetivo]="objetivo()"
                      [url]="lupaUrl()"
                      [anchoPx]="lupaDimensiones().ancho"
                      [altoPx]="lupaDimensiones().alto"
                      [punto]="lupaPunto()"
                      [comparacion]="comparacionTipos()"
                      [hechos]="hechos()"
                      [vehiculo]="vehiculoObjetivo()"
                      [consultaFallida]="vehiculosConsultaFallida()"
                    />
                  } @placeholder {
                    <qx-esqueleto [lineas]="4" />
                  }
                </section>

                <section aria-labelledby="exp-captura">
                  <h2 id="exp-captura" tabindex="-1">Metadatos de la captura</h2>
                  @defer (on viewport; on idle) {
                    <qx-metadatos-captura [reporte]="d.reporte" [originales]="d.originales" />
                  } @placeholder {
                    <qx-esqueleto [lineas]="6" />
                  }
                </section>

                <section aria-labelledby="exp-contexto">
                  <h2 id="exp-contexto" tabindex="-1">Contexto del hecho</h2>
                  @defer (on viewport; on idle) {
                    <qx-contexto-hecho [lectura]="d.contexto ?? sinLectura" />
                  } @placeholder {
                    <qx-esqueleto [lineas]="3" />
                  }
                </section>
              </div>

              <div class="columna">
                <section aria-labelledby="exp-infraccion" data-testid="propuestas">
                  <h2 id="exp-infraccion" tabindex="-1">{{ infraccionConfirmada() ? 'Infracción confirmada' : 'Infracción propuesta' }}</h2>
                  @if (sinCotejar()) {
                    <qx-aviso tono="warning" titulo="Regla sin cotejar" testid="aviso-regla-sin-cotejar-propuestas">
                      La regla aplicable no está verificada: ninguna sanción automática.
                    </qx-aviso>
                  }
                  @for (f of fichas(); track (f.confirmada ? 'h:' : 'p:') + f.codigo) {
                    <qx-ficha-infraccion [ficha]="f" [sinCotejar]="sinCotejar()" />
                  } @empty {
                    <p class="nota" data-testid="sin-propuestas">Sin propuestas registradas: clasifica manualmente con la evidencia y el catálogo.</p>
                  }
                  @if (!d.soportesDisponibles) {
                    <p class="nota">No pudimos consultar los soportes normativos en este momento.</p>
                  }
                  @if (d.catalogo && !d.catalogo.disponible) {
                    <p class="nota">La ficha oficial del catálogo no está disponible en este momento.</p>
                  }
                  @if (picoPlaca(); as pp) {
                    <h3 class="sub" id="exp-picoplaca">Pico y placa, explicado</h3>
                    @defer (on viewport; on idle) {
                      <qx-pico-placa-explicado [e]="pp" />
                    } @placeholder {
                      <qx-esqueleto [lineas]="3" />
                    }
                  }
                </section>

                <section aria-labelledby="exp-score">
                  <h2 id="exp-score" tabindex="-1">Evaluación de la evidencia</h2>
                  @if (errorAnalisisRecurrente() && d.score) {
                    <qx-aviso tono="info" titulo="Score de una corrida anterior" testid="aviso-score-historico">
                      Este score es de una corrida anterior; la corrida actual falló, por lo que no se usa para decidir este cierre.
                    </qx-aviso>
                  } @else if (d.score?.card; as card) {
                    @defer (on viewport; on idle) {
                      <qx-score-card [card]="card" [evidenciaId]="evidenciaScore()" (evidenciaCambio)="alElegirEnScore($event)" />
                    } @placeholder {
                      <qx-esqueleto [lineas]="8" />
                    }
                  } @else if (d.score) {
                    <qx-aviso tono="danger" titulo="No se puede usar esta evaluación" testid="aviso-score-card-invalido">
                      No se puede usar esta evaluación para decidir. No registres una decisión basada en ella; informa el expediente y el código SC-FORMA.
                    </qx-aviso>
                  } @else {
                    <qx-aviso tono="info" titulo="Sin evaluación vigente" testid="aviso-sin-score">
                      El análisis no produjo una evaluación para este expediente.
                      @if (d.reporte.estado === 'error_analisis') {
                        Solo se puede devolver.
                      } @else {
                        Se puede devolver para un nuevo análisis o rechazar como evidencia insuficiente.
                      }
                    </qx-aviso>
                  }
                </section>

                <section aria-labelledby="exp-analisis">
                  <h2 id="exp-analisis" tabindex="-1">Trazabilidad del análisis</h2>
                  <p class="bajada" data-testid="traza-bajada">Corridas y comprobaciones realizadas para este expediente</p>
                  @defer (on viewport; on idle) {
                    <qx-trazabilidad-analisis [lectura]="d.traza ?? sinTraza" [recapturas]="recapturasTraza()" [errorAnalisisRecurrente]="errorAnalisisRecurrente()" />
                  } @placeholder {
                    <qx-esqueleto [lineas]="3" />
                  }
                </section>

                <section aria-labelledby="exp-cadena">
                  <h2 id="exp-cadena" tabindex="-1">Cadena de custodia</h2>
                  @defer (on viewport; on idle) {
                    <qx-chain-timeline
                      [eventos]="d.custodia"
                      [auditoria]="d.auditoria"
                      [totalAuditoria]="d.totalAuditoria"
                      [integridad]="d.integridad"
                      [sellos]="d.sellos"
                      [inmediata]="decisionInmediata()"
                      [firmas]="firmas()"
                      [contexto]="contextoCadena()"
                      [cadenaExpandida]="cadenaAbierta()"
                      [actividadExpandida]="actividadAbierta()"
                      (abrirCadena)="abrirHistorialCadena()"
                      (abrirActividad)="abrirHistorialActividad()"
                    />
                  } @placeholder {
                    <qx-esqueleto [lineas]="6" />
                  }
                </section>

                <section aria-labelledby="exp-decisiones">
                  <h2 id="exp-decisiones" tabindex="-1">Decisiones registradas</h2>
                  @for (dec of d.decisiones; track dec.id) {
                    <div class="decision-previa" data-testid="decision-previa">
                      <p>
                        <strong>{{ etiquetaAccion[dec.accion] }}</strong> · {{ fecha(dec.creadoEn) }} · {{ viaDecision(dec.via) }}
                        @if (dec.codigo) {
                          · {{ dec.codigo }}{{ dec.literal ? ' lit. ' + dec.literal : '' }}
                        }
                        @if (dec.categoria) {
                          · {{ etiquetaCategoria[dec.categoria] }}
                        }
                        @if (firmaDecision(dec.id); as f) {
                          <span class="firma-decision" data-testid="decision-firma-verificada" [attr.data-estado]="f.estado" [class.alarma]="esAlarma(f.estado)" [class.ok]="f.estado === 'valida'">
                            {{ etiquetaVerificacion[f.estado] }}{{ f.estado === 'valida' ? ' ✓' : esAlarma(f.estado) ? ' ✗' : '' }}
                          </span>
                        } @else {
                          <span class="firma-decision" data-testid="decision-sin-firma">Sin firma</span>
                        }
                      </p>
                      @if (dec.motivo !== null) {
                        <p class="nota">{{ dec.motivo }}</p>
                      } @else {
                        <p class="nota" data-testid="decision-motivo-retirado">Motivo retirado por retención de datos</p>
                      }
                    </div>
                  } @empty {
                    <p class="nota">Todavía no hay decisiones humanas sobre este expediente.</p>
                  }
                </section>
              </div>
            </div>

            <div class="barra-decision">
              <qx-decision [contexto]="contexto()" [propuestas]="d.propuestas" [reglaSinCotejar]="sinCotejar()" (registrada)="alRegistrar($event)" (volverBandeja)="volverABandeja()" />
            </div>
          }
        }
      }
    </div>
  `,
  styles: `
    .indice { position: sticky; top: var(--qx-alto-cabecera); z-index: 4; display: flex; flex-wrap: wrap; align-items: center; gap: 2px; margin: 0 0 var(--qx-space-3); padding: 4px 0; background: var(--qx-bg); border-bottom: 1px solid var(--qx-border-soft); }
    .indice-rotulo { flex: none; padding-right: var(--qx-space-2); color: var(--qx-text-muted); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); text-transform: uppercase; letter-spacing: 0.04em; }
    .indice button { flex: none; min-height: 32px; padding: 0 var(--qx-space-2); border: 0; border-radius: var(--qx-radius-sm); background: none; color: var(--qx-text-link); font: inherit; font-size: var(--qx-size-sm); cursor: pointer; }
    .indice button:hover { background: var(--qx-bg-subtle); }
    .mas-secciones { position: relative; }
    .mas-secciones > summary { display: inline-flex; align-items: center; min-height: 32px; padding: 0 var(--qx-space-2); border-radius: var(--qx-radius-sm); color: var(--qx-text-link); font-size: var(--qx-size-sm); cursor: pointer; list-style: none; }
    .mas-secciones > summary::-webkit-details-marker { display: none; }
    .mas-secciones[open] > summary { background: var(--qx-bg-subtle); }
    .mas-secciones button { display: block; }
    .columnas { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); gap: var(--qx-space-5); align-items: start; }
    .columna { display: flex; flex-direction: column; gap: var(--qx-space-5); min-width: 0; }
    section { display: flex; flex-direction: column; gap: var(--qx-space-2); scroll-margin-top: calc(var(--qx-alto-cabecera) + 56px); }
    h2 { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); scroll-margin-top: calc(var(--qx-alto-cabecera) + 56px); }
    h2:focus { outline: none; }
    h2:focus-visible { box-shadow: var(--qx-focus-ring); border-radius: var(--qx-radius-sm); }
    .sub { margin: var(--qx-space-2) 0 0; font-size: var(--qx-size-sm); }
    .bajada { margin: 4px 0 0; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .nota { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .decision-previa { margin: 0 0 var(--qx-space-2); font-size: var(--qx-size-sm); }
    .decision-previa p { margin: 0; }
    .firma-decision { margin-left: 4px; font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); color: var(--qx-warning); }
    .firma-decision.ok { color: var(--qx-success); }
    .firma-decision.alarma { color: var(--qx-danger); }
    .barra-decision { position: sticky; bottom: 0; z-index: 5; margin-top: var(--qx-space-4); padding: var(--qx-space-3) var(--qx-space-4); max-height: 55vh; overflow: auto; border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg) var(--qx-radius-lg) 0 0; background: var(--qx-bg); box-shadow: var(--qx-shadow-2); }
    .enlace { margin-left: var(--qx-space-2); border: 0; background: none; color: var(--qx-text-link); text-decoration: underline; cursor: pointer; }
    @media (max-width: 1023px) { .columnas { grid-template-columns: 1fr; } }
    @media (max-width: 767.98px) {
      .indice { position: static; }
      .indice button { min-height: var(--qx-tap-min); }
      section, h2 { scroll-margin-top: 7.5rem; }
      .barra-decision { bottom: env(safe-area-inset-bottom); max-height: 45dvh; padding: var(--qx-space-2) var(--qx-space-3); }
    }
  `,
})
export class ExpedienteComponent {
  /** Parámetro de ruta `:id` (withComponentInputBinding). */
  readonly id = input.required<string>();

  private readonly servicio = inject(ExpedienteService);
  private readonly originalServicio = inject(EvidenciaOriginalService);
  private readonly sesion = inject(SesionService);
  private readonly bandeja = inject(BandejaService);
  private readonly dialog = inject(Dialog);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly fecha = formatearFechaHora;
  protected readonly fmt = formatearNumero;
  protected readonly etiquetaAccion = ETIQUETA_ACCION;
  protected readonly etiquetaCategoria = ETIQUETA_CATEGORIA;
  protected readonly etiquetaVerificacion = ETIQUETA_VERIFICACION;
  protected readonly esAlarma = esAlarmaFirma;
  /** Índice «Este expediente»: 6 destinos directos y el resto bajo «Más secciones» (10 en total). */
  protected readonly seccionesDirectas = SECCIONES.slice(0, 6);
  protected readonly seccionesRestantes = SECCIONES.slice(6);
  protected readonly sinLectura = { datos: null, disponible: false } as const;
  protected readonly sinTraza = { datos: null, disponible: false } as const;

  protected readonly datos = signal<ExpedienteCompleto | null>(null);
  protected readonly estadoCarga = signal<EstadoCarga>('cargando');
  protected readonly urls = signal<Readonly<Record<string, string>>>({});
  protected readonly erroresImagen = signal<Readonly<Record<string, string>>>({});
  /** Evidencias originales cuyo mapa de análisis se está descargando (N-04). */
  protected readonly mapasCargando = signal<readonly string[]>([]);
  protected readonly evidenciaVisor = signal<string | null>(null);
  protected readonly evidenciaScore = signal<string | null>(null);
  /** Original abierto con motivo (uno a la vez); `null` cuando no hay ninguno. */
  protected readonly original = signal<OriginalAbierto | null>(null);
  protected readonly originalCargando = signal(false);
  protected readonly originalError = signal<string | null>(null);
  /** Respuesta literal de la API tras decidir, hasta que la recarga trae el evento desde la base. */
  protected readonly decisionInmediata = signal<DecisionRegistradaV1 | null>(null);
  /** Verificación Ed25519 en el navegador por secuencia (vacío mientras verifica). */
  protected readonly firmas = signal<Readonly<Record<number, VerificacionFirma>>>({});
  /** Historiales: cada ventana repliega solo su propia sección al cerrarse. */
  protected readonly cadenaAbierta = signal(false);
  protected readonly actividadAbierta = signal(false);

  private readonly decision = viewChild(DecisionComponent);
  /** Contador de solicitudes del original: una respuesta de una solicitud vieja se cierra y se descarta. */
  private solicitudOriginal = 0;
  /** Contador de verificaciones de firmas: un resultado de una carga anterior se descarta. */
  private verificacionFirmas = 0;

  protected readonly determinanteId = computed(() => {
    const card = this.datos()?.score?.card;
    return card ? (evidenciaDeterminante(card)?.evidencia_id ?? null) : null;
  });
  /**
   * Observación de recaptura por foto para la trazabilidad. Se calcula una sola vez desde el mismo
   * snapshot `score_card.v3` que pinta el detalle de la evaluación (coherencia por construcción);
   * las fotos conocidas son los `originales` del expediente.
   */
  protected readonly recapturasTraza = computed(() => {
    const d = this.datos();
    return lineasRecapturaParaTraza(d?.score?.card ?? null, (d?.originales ?? []).map((o) => o.orden));
  });
  protected readonly sinCotejar = computed(() => reglaSinCotejar(this.datos()?.propuestas ?? []));
  protected readonly hechos = computed(() => this.datos()?.hechos?.datos ?? []);
  protected readonly fichas = computed(() => {
    const d = this.datos();
    return d ? fichasInfraccion(d.propuestas, d.catalogo?.datos ?? {}, this.hechos()) : [];
  });
  protected readonly infraccionConfirmada = computed(() => this.fichas().some((f) => f.confirmada));
  protected readonly versionAnalisis = computed(() => this.datos()?.traza?.datos?.corridas[0]?.version ?? null);
  protected readonly accionesCadena = computed(() => [...new Set((this.datos()?.custodia ?? []).map((e) => e.accion))]);
  protected readonly contextoCadena = computed(() => {
    const d = this.datos();
    return d ? contextoCadena(d) : {};
  });
  protected readonly resumen = computed(() => {
    const d = this.datos();
    return d ? resumenCaso(d, this.firmas()) : [];
  });
  /** Alertas por señal del primer vistazo (causa y acción por señal, no un contador). */
  protected readonly alertas = computed(() => {
    const d = this.datos();
    return d ? alertasPrimerVistazo(d, this.firmas(), this.vistas()) : [];
  });
  protected readonly principal = computed(() => evidenciaPrincipal(this.datos()?.originales ?? []));
  protected readonly objetivo = computed(() => {
    const d = this.datos();
    return d ? objetivoDelExpediente(d) : null;
  });
  protected readonly vehiculoObjetivo = computed(() => this.datos()?.vehiculos.find((v) => v.esObjetivo) ?? null);
  protected readonly vehiculosConsultaFallida = computed(() => this.datos()?.vehiculosConsultaFallida ?? false);
  protected readonly comparacionTipos = computed(() => {
    const d = this.datos();
    const neurocnt = hechoPorClave(this.hechos(), 'vehiculo.tipo')?.valor;
    return compararTipos([
      { fuente: 'declarado', valor: d?.reporte.tipoDeclarado },
      { fuente: 'dispositivo', valor: d?.reporte.metadatos?.objetivo?.clase, confianza: d?.reporte.metadatos?.objetivo?.confianza ?? null },
      { fuente: 'analisis', valor: this.vehiculoObjetivo()?.tipoVehiculo },
      { fuente: 'neurocnt', valor: typeof neurocnt === 'string' ? neurocnt : null, confianza: hechoPorClave(this.hechos(), 'vehiculo.tipo')?.confianza ?? null },
    ]);
  });
  /** Redactada de la evidencia del objetivo (la lupa nunca usa el original). */
  private readonly redactadaObjetivo = computed<EvidenciaDerivada | null>(() => {
    const o = this.objetivo();
    return o ? (this.datos()?.derivadas.find((x) => x.tipo === 'redactada' && x.derivadaDe === o.evidenciaId) ?? null) : null;
  });
  protected readonly lupaUrl = computed(() => {
    const r = this.redactadaObjetivo();
    return r ? (this.urls()[r.id] ?? null) : null;
  });
  protected readonly lupaDimensiones = computed(() => {
    const r = this.redactadaObjetivo();
    const o = this.datos()?.originales.find((x) => x.id === this.objetivo()?.evidenciaId);
    return { ancho: r?.anchoPx ?? o?.anchoPx ?? null, alto: r?.altoPx ?? o?.altoPx ?? null };
  });
  protected readonly lupaPunto = computed(() => {
    const d = this.datos();
    const o = this.objetivo();
    return d && o && o.evidenciaId === this.principal()?.id ? leerPunto(d.reporte.tapX, d.reporte.tapY) : null;
  });
  protected readonly picoPlaca = computed(() => {
    const d = this.datos();
    if (!d) return null;
    const motor = d.propuestas.find((p) => p.fuente === 'motor_reglas' && p.motor)?.motor ?? null;
    const aplica = d.propuestas.some((p) => p.codigo === 'C.14' && p.fuente !== 'humano') || (motor?.digito ?? null) !== null;
    if (!aplica) return null;
    const instante = d.contexto?.datos?.instante ?? d.reporte.capturadoEn ?? d.reporte.recibidoEn;
    return explicarPicoPlaca(motor, d.picoPlaca ?? null, instante);
  });
  protected readonly contexto = computed<ContextoDecision>(() => {
    const r = this.datos()?.reporte;
    return {
      reporteId: r?.id ?? '',
      estado: r?.estado ?? 'recibido',
      scoreVigenteId: r?.scoreVigenteId ?? null,
      esPropio: r?.esPropio ?? false,
      errorAnalisisRecurrente: r?.errorAnalisisRecurrente ?? false,
    };
  });
  /** El error de análisis es recurrente: la corrida vigente falló tras una devolución previa. */
  protected readonly errorAnalisisRecurrente = computed(() => this.datos()?.reporte.errorAnalisisRecurrente === true);
  /** Solo administración con la API de custodia configurada puede pedir el original (DA-06); la RLS y la API son la barrera. */
  protected readonly originalDisponible = computed(() => this.sesion.rol() === 'administrador' && this.originalServicio.disponible);
  protected readonly originalUrl = computed(() => {
    const o = this.original();
    return o && o.evidenciaId === this.evidenciaVisor() ? o.objectUrl : null;
  });
  protected readonly originalMotivo = computed(() => {
    const o = this.original();
    return o ? ETIQUETA_MOTIVO_ORIGINAL[o.motivo] : null;
  });

  protected readonly vistas = computed<VistaEvidencia[]>(() => {
    const d = this.datos();
    if (!d) return [];
    const urls = this.urls();
    const errores = this.erroresImagen();
    const mapasCargando = this.mapasCargando();
    const principal = this.principal();
    const hechos = this.hechos();
    return d.originales.map((o) => {
      const derivadas = d.derivadas.filter((x) => x.derivadaDe === o.id);
      const redactada = derivadas.find((x) => x.tipo === 'redactada');
      const mapas = derivadas.filter((x) => x.tipo === 'mapa_forense');
      const idsPropios = new Set([o.id, ...derivadas.map((x) => x.id)]);
      const vehiculos = d.vehiculos.filter((v) => idsPropios.has(v.evidenciaId));
      const urlRedactada = redactada ? (urls[redactada.id] ?? null) : null;
      const esPrincipal = o.id === principal?.id;
      const objetivoDispositivo = esPrincipal ? d.reporte.metadatos?.objetivo : undefined;
      return {
        id: o.id,
        orden: o.orden,
        redactadaUrl: urlRedactada,
        miniaturaUrl: urlRedactada,
        mapas: mapas.map((x, i) => ({ id: x.id, etiqueta: `Mapa ${i + 1}`, url: urls[x.id] ?? null })),
        mapaCargando: mapasCargando.includes(o.id),
        mapaError: mapas.map((x) => errores[x.id]).find((e) => !!e) ?? null,
        cajas: construirCajas(
          d.detecciones[o.id] ?? [],
          vehiculos.map((v) => ({ id: v.id, bbox: v.bbox, esObjetivo: v.esObjetivo, tipoVehiculo: v.tipoVehiculo })),
          {
            dispositivo: objetivoDispositivo
              ? { bbox: objetivoDispositivo.bbox, clase: objetivoDispositivo.clase, confianza: objetivoDispositivo.confianza }
              : null,
            hechos: hechos.flatMap((h) =>
              h.regiones
                .filter((r) => idsPropios.has(r.evidenciaId))
                .map((r, i) => ({ id: `${h.id}:${i}`, etiqueta: r.descripcion || h.clave, bbox: r.bbox, confianza: h.confianza })),
            ),
          },
        ),
        punto: esPrincipal ? leerPunto(d.reporte.tapX, d.reporte.tapY) : null,
        cargando: !!redactada && !urls[redactada.id] && !errores[redactada.id],
        error: redactada ? (errores[redactada.id] ?? null) : null,
      };
    });
  });

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.cargar(id, false));
    });
    this.destroyRef.onDestroy(() => {
      this.verificacionFirmas++;
      this.cerrarOriginal();
      this.liberarUrls();
    });
  }

  protected recargar(): void {
    void this.cargar(this.id(), false);
  }

  /** Firma verificada del evento `decision_registrada` de una decisión (por `payload.decision_id`). */
  protected firmaDecision(decisionId: string): VerificacionFirma | null {
    const evento = this.datos()?.custodia.find((e) => e.accion === 'decision_registrada' && e.payload?.['decision_id'] === decisionId);
    if (!evento?.firmado) return null;
    return this.firmas()[evento.secuencia] ?? { estado: 'verificando', kid: null, huella: null, motor: null };
  }

  /** Vía de una decisión en palabras; un valor fuera del catálogo se muestra tal cual. */
  protected viaDecision(via: string): string {
    return VIA_DECISION[via] ?? `Registrada desde ${via}`;
  }

  /** Lleva a una sección del expediente y le da el foco (para lectores de pantalla y teclado). */
  protected irA(id: string): void {
    const destino = document.getElementById(id);
    if (!destino) return;
    const reducido = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    (destino.closest('section') ?? destino).scrollIntoView?.({ behavior: reducido ? 'auto' : 'smooth', block: 'start' });
    destino.focus?.({ preventScroll: true });
  }

  protected async abrirGuiaCompleta(): Promise<void> {
    const { abrirGuiaEstados } = await import('./expediente/guia-estados-dialogo.component');
    abrirGuiaEstados(this.dialog, { pestana: 'estados', estado: this.datos()?.reporte.estado ?? null });
  }

  /**
   * Abre el historial de la cadena en su ventana (import diferido). El `DialogRef` repliega solo esta
   * sección al cerrarse —botón, Escape o fondo—; mientras esté abierta el control queda desplegado. No
   * recarga el expediente y no toca el historial de actividad.
   */
  protected async abrirHistorialCadena(): Promise<void> {
    const datos = this.datos();
    if (!datos || this.cadenaAbierta()) return;
    const { abrirHistorialCadena } = await import('./expediente/historiales-dialogo.component');
    const ref = abrirHistorialCadena(this.dialog, {
      tipo: 'custodia',
      eventos: datos.custodia,
      integridad: datos.integridad,
      firmas: this.firmas(),
      contexto: this.contextoCadena(),
    });
    if (!ref) return;
    this.cadenaAbierta.set(true);
    ref.closed.subscribe(() => this.cadenaAbierta.set(false));
  }

  /** Abre el historial de actividad operativa, paginado en su propia ventana. Independiente del de cadena. */
  protected async abrirHistorialActividad(): Promise<void> {
    const datos = this.datos();
    if (!datos || this.actividadAbierta()) return;
    const { abrirHistorialActividad } = await import('./expediente/historiales-dialogo.component');
    const ref = abrirHistorialActividad(this.dialog, { tipo: 'actividad', reporteId: datos.reporte.id });
    if (!ref) return;
    this.actividadAbierta.set(true);
    ref.closed.subscribe(() => this.actividadAbierta.set(false));
  }

  protected alElegirEvidencia(id: string): void {
    if (this.original() && this.original()?.evidenciaId !== id) this.cerrarOriginal();
    this.evidenciaVisor.set(id);
    this.evidenciaScore.set(id);
  }

  protected alElegirEnScore(id: string | null): void {
    this.evidenciaScore.set(id);
    if (id) this.alElegirEvidencia(id);
  }

  protected alRegistrar(evento: DecisionRegistradaEvento): void {
    this.decisionInmediata.set(evento.resultado.registrada);
    void this.cargar(this.id(), true);
  }

  protected volverABandeja(): void {
    this.bandeja.seleccionId.set(null);
    void this.router.navigateByUrl('/backoffice');
  }

  protected abrirAyuda(): void {
    abrirAyudaAtajos(this.dialog, [ATAJOS_EXPEDIENTE, ATAJOS_VISOR, ATAJOS_GENERALES]);
  }

  protected alTeclaGlobal(evento: KeyboardEvent): void {
    if (!esTeclaDeAtajo(evento) || this.dialog.openDialogs.length || this.estadoCarga() !== 'listo') return;
    if (evento.key === '?') {
      evento.preventDefault();
      this.abrirAyuda();
      return;
    }
    if (evento.key === 'b') {
      evento.preventDefault();
      this.volverABandeja();
      return;
    }
    if (evento.key === 'g') {
      evento.preventDefault();
      void this.abrirGuiaCompleta();
      return;
    }
    const accion = TECLAS_DECISION[evento.key];
    if (accion) {
      evento.preventDefault();
      this.decision()?.seleccionarAccion(accion);
    }
  }

  /**
   * N-04: el mapa forense de una evidencia se descarga (registrando el acceso) solo cuando alguien abre su
   * pestaña, y una sola vez: si ya está descargado o en curso no se vuelve a pedir.
   */
  protected async cargarMapa(evidenciaId: string): Promise<void> {
    const datos = this.datos();
    if (!datos || this.mapasCargando().includes(evidenciaId)) return;
    const urls = this.urls();
    const pendientes = datos.derivadas.filter((x) => x.tipo === 'mapa_forense' && x.derivadaDe === evidenciaId && !urls[x.id]);
    if (!pendientes.length) return;
    this.mapasCargando.update((lista) => [...lista, evidenciaId]);
    this.erroresImagen.update((actual) => {
      const copia = { ...actual };
      for (const x of pendientes) delete copia[x.id];
      return copia;
    });
    try {
      await this.descargarDerivadas(datos, pendientes);
    } finally {
      this.mapasCargando.update((lista) => lista.filter((x) => x !== evidenciaId));
    }
  }

  /** DA-06: diálogo de motivo → API de custodia → `blob:` revocado al vencer, al cambiar de pestaña o al salir. */
  protected async solicitarOriginal(evidenciaId: string): Promise<void> {
    if (!this.originalDisponible() || this.originalCargando()) return;
    const orden = this.datos()?.originales.find((o) => o.id === evidenciaId)?.orden ?? 0;
    const motivo = await abrirMotivoOriginal(this.dialog, { orden });
    if (!motivo) return;
    this.cerrarOriginal();
    const solicitud = ++this.solicitudOriginal;
    this.originalCargando.set(true);
    try {
      let abierto: OriginalAbierto | null = null;
      abierto = await this.originalServicio.abrirOriginal(evidenciaId, motivo, () => {
        if (abierto && this.original() === abierto) {
          this.original.set(null);
          this.originalError.set('El original se cerró al vencer la URL temporal (API-VENCIDO). Vuelve a pedirlo con su motivo.');
        }
      });
      if (solicitud !== this.solicitudOriginal || this.evidenciaVisor() !== evidenciaId) {
        abierto.cerrar();
        return;
      }
      this.original.set(abierto);
    } catch (e) {
      if (solicitud === this.solicitudOriginal) {
        const t = traducirErrorApi(e);
        this.originalError.set(`${t.mensaje} (${t.codigo})`);
      }
    } finally {
      if (solicitud === this.solicitudOriginal) this.originalCargando.set(false);
    }
  }

  /** Revoca el `blob:` del original y descarta cualquier solicitud en curso. Idempotente. */
  protected cerrarOriginal(): void {
    this.solicitudOriginal++;
    this.original()?.cerrar();
    this.original.set(null);
    this.originalError.set(null);
    this.originalCargando.set(false);
  }

  /** `silencioso`: refresca sin esqueleto (tras decidir, para conservar el aviso de resultado). */
  private async cargar(id: string, silencioso: boolean): Promise<void> {
    if (!silencioso) {
      this.estadoCarga.set('cargando');
      this.decisionInmediata.set(null);
    }
    try {
      const datos = await this.servicio.cargar(id);
      if (id !== this.id()) return;
      if (!datos) {
        this.cerrarOriginal();
        this.liberarUrls();
        this.datos.set(null);
        this.estadoCarga.set('no-encontrado');
        return;
      }
      const anterior = this.datos();
      this.datos.set(datos);
      this.estadoCarga.set('listo');
      void this.verificarFirmas(datos);
      if (!silencioso || anterior?.reporte.id !== datos.reporte.id) {
        this.cerrarOriginal();
        this.liberarUrls();
        this.evidenciaVisor.set(this.determinanteId() ?? datos.originales[0]?.id ?? null);
        this.evidenciaScore.set(null);
        void this.descargarImagenes(datos);
      }
    } catch {
      if (!silencioso) this.estadoCarga.set('error');
    }
  }

  /**
   * T15: verifica en el navegador la firma Ed25519 de cada evento firmado con la clave pública de `claves_firma`.
   * El verificador se carga con `import()` solo si hay firmas; nada sale a la red.
   */
  private async verificarFirmas(datos: ExpedienteCompleto): Promise<void> {
    const turno = ++this.verificacionFirmas;
    const firmados = datos.custodia.filter((e) => e.firmado);
    this.firmas.set({});
    if (!firmados.length) return;
    try {
      const { verificarFirmasCadena } = await import('../../compartido/custodia/verificador-firma');
      const resultado = await verificarFirmasCadena(
        firmados.map((e) => ({ secuencia: e.secuencia, hash: e.hash, firma: e.firma ?? '', claveFirmaId: e.claveFirmaId ?? null, ocurridoEn: e.ocurridoEn })),
        datos.claves ?? [],
      );
      if (turno === this.verificacionFirmas) this.firmas.set(resultado);
    } catch {
      if (turno === this.verificacionFirmas) {
        this.firmas.set(Object.fromEntries(firmados.map((e) => [e.secuencia, { estado: 'no_soportado', kid: null, huella: null, motor: null }] as const)));
      }
    }
  }

  /** Al cargar solo las redactadas (N-04): el mapa forense espera a que alguien lo pida. */
  private descargarImagenes(datos: ExpedienteCompleto): Promise<void> {
    return this.descargarDerivadas(
      datos,
      datos.derivadas.filter((x) => x.tipo === 'redactada'),
    );
  }

  private async descargarDerivadas(datos: ExpedienteCompleto, objetivos: readonly EvidenciaDerivada[]): Promise<void> {
    await Promise.all(
      objetivos.map(async (x) => {
        const que = x.tipo === 'mapa_forense' ? 'el mapa de análisis' : 'la imagen protegida';
        try {
          const url = await this.servicio.descargarDerivada(x);
          if (this.datos()?.reporte.id !== datos.reporte.id) {
            URL.revokeObjectURL(url);
            return;
          }
          this.urls.update((actual) => ({ ...actual, [x.id]: url }));
        } catch (e) {
          this.erroresImagen.update((actual) => ({
            ...actual,
            [x.id]:
              e instanceof AccesoNoRegistrado
                ? `No pudimos registrar el acceso a ${que} en la cadena de custodia y por eso no se muestra. Recarga el expediente (EXP-ACCESO).`
                : `No pudimos descargar ${que}. Recarga el expediente (EXP-IMG).`,
          }));
        }
      }),
    );
  }

  private liberarUrls(): void {
    for (const url of Object.values(this.urls())) URL.revokeObjectURL(url);
    this.urls.set({});
    this.erroresImagen.set({});
    this.mapasCargando.set([]);
  }
}
