import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Dialog } from '@angular/cdk/dialog';
import {
  ApplicationRef,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
  viewChildren,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { DecisionRegistradaV1 } from '@contratos/generated/ts/decision_registrada.v1';
import { NgIcon } from '@ng-icons/core';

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
import {
  qxAnalisis,
  qxBase,
  qxContraer,
  qxDecisiones,
  qxDocumento,
  qxExpandir,
  qxGuia,
  qxRespaldo,
  qxRetroalimentacion,
  qxVehiculo,
} from '../../compartido/ui/iconos-expediente';
import { ContenidoPlegableDirective, PlegableComponent } from '../../compartido/ui/plegable.component';
import { lineasRecapturaParaTraza } from '../../compartido/ui/recaptura.logica';
import { ScoreCardComponent } from '../../compartido/ui/score-card.component';
import { evidenciaDeterminante } from '../../compartido/ui/score-card.logica';
import { ATAJOS_EXPEDIENTE, ATAJOS_GENERALES, ATAJOS_VISOR, abrirAyudaAtajos, esTeclaDeAtajo } from './ayuda-atajos.component';
import { DecisionComponent, type DecisionRegistradaEvento } from './decision.component';
import { ETIQUETA_ACCION, ETIQUETA_CATEGORIA, type AccionDecision, type ContextoDecision } from './decision.logica';
import { comparacionDeTipos, tarjetasAfirmacion } from './expediente/afirmaciones.logica';
import { AlertasChipsComponent } from './expediente/alertas-chips.component';
import { CabeceraExpedienteComponent } from './expediente/cabecera-expediente.component';
import { CasosParecidosComponent } from './expediente/casos-parecidos.component';
import { origenCasosParecidos } from './expediente/casos-parecidos.logica';
import { ContextoHechoComponent } from './expediente/contexto-hecho.component';
import { FichaInfraccionComponent } from './expediente/ficha-infraccion.component';
import { codigoInfraccionExpediente, resumenRegistros, tarjetasRegistro, type ContextoRegistros } from './expediente/ficha-integrada.logica';
import {
  GRUPOS,
  alternarGrupo,
  alternarTodos,
  conGrupo,
  estadoDeVista,
  estadoUniforme,
  grupoDeAtajo,
  resumenesGrupos,
  todosAbiertos,
  type DefinicionGrupo,
  type EstadoGrupos,
  type IdGrupo,
} from './expediente/grupos.logica';
import { GuiaEstadoComponent } from './expediente/guia-estado.component';
import { fichasInfraccion } from './expediente/infraccion.logica';
import { MetadatosCapturaComponent } from './expediente/metadatos-captura.component';
import { PanelAfirmacionesComponent } from './expediente/panel-afirmaciones.component';
import { PicoPlacaExplicadoComponent } from './expediente/pico-placa-explicado.component';
import { explicarPicoPlaca } from './expediente/picoplaca.logica';
import { RegistrosIntegradosComponent } from './expediente/registros-integrados.component';
import { ResumenCasoComponent } from './expediente/resumen-caso.component';
import { RetroalimentacionEquipoComponent } from './expediente/retroalimentacion-equipo.component';
import { RetroalimentacionEstado } from './expediente/retroalimentacion.estado';
import { resumenRetro } from './expediente/retroalimentacion.logica';
import { alertasChips, alertasPrimerVistazo, contextoCadena, resumenCaso } from './expediente/resumen.logica';
import { TrazabilidadAnalisisComponent } from './expediente/trazabilidad-analisis.component';
import { VehiculoObjetivoComponent } from './expediente/vehiculo-objetivo.component';
import { evidenciaPrincipal, objetivoDelExpediente } from './expediente/vehiculo.logica';
import { VisorSecuenciaComponent } from './expediente/visor-secuencia/visor-secuencia.component';
import { ETIQUETA_VISTA, VistaExpedienteService, type ModoVista } from './expediente/vista-expediente.service';
import { abrirMotivoOriginal } from './motivo-original.component';
import { NavegacionBackofficeComponent } from './navegacion-backoffice.component';
import { reglaSinCotejar } from './propuestas.logica';
import { BandejaService } from './servicios/bandeja.service';
import { EvidenciaOriginalService, type OriginalAbierto } from './servicios/evidencia-original.service';
import { ExpedienteService, type EvidenciaDerivada, type ExpedienteCompleto } from './servicios/expediente.service';
import { FichaIntegradaService } from './servicios/ficha-integrada.service';

type EstadoCarga = 'cargando' | 'listo' | 'no-encontrado' | 'error';

const TECLAS_DECISION: Readonly<Record<string, AccionDecision>> = { a: 'aprobar', r: 'rechazar', d: 'devolver', u: 'marcar_duplicado' };

/** Vía por la que entró una decisión, en palabras (nunca el valor crudo). */
const VIA_DECISION: Readonly<Record<string, string>> = {
  backoffice: 'Registrada desde backoffice',
  api: 'Registrada desde el servicio de custodia',
  mcp: 'Registrada desde integración',
};

const ICONO_GRUPO: Readonly<Record<IdGrupo, string>> = {
  guia: qxGuia,
  infraccion: qxDocumento,
  vehiculo: qxVehiculo,
  evaluacion: qxRespaldo,
  analisis: qxAnalisis,
  decisiones: qxDecisiones,
  retroalimentacion: qxRetroalimentacion,
  registros: qxBase,
};

/**
 * Expediente como mesa de decisión (DA-88). Vista Simplificada (por defecto) o Detallada, guardada en el navegador
 * (`VistaExpedienteService`): arriba la cabecera en una línea y, en el primer pliegue, la evidencia junto al panel de
 * afirmaciones (infracción, vehículo y placa, evaluación con su medidor, hechos, custodia, los registros RUNT y SIMIT
 * del vehículo y pico y placa) con las alertas como chips; debajo, ocho apartados plegables con su resumen (guía,
 * infracción y contexto, vehículo y captura —con la secuencia anonimizada si el reporte trae un clip—, evaluación,
 * análisis y custodia, decisiones, retroalimentación y registros RUNT y SIMIT) cuyo contenido se crea al abrirlos por
 * primera vez —sin `@defer`: así un apartado abre al instante y la impresión los pinta todos en el acto; la ruta entera
 * sigue siendo diferida—; la Detallada los abre todos y suma «el caso en diez segundos». La decisión queda en la barra fija
 * de abajo (una fila; en móvil, «Decidir» con su hoja). Atajos: `v` alterna la vista, `e` expande o contrae todo y
 * `1`–`8` abren o pliegan un apartado y le dan el foco; al imprimir se abren todos. Cambiar de vista, abrir, plegar o
 * imprimir no lee de nuevo ni escribe nada: al cargar solo se registran los accesos de las redactadas y la ficha
 * integrada se pide una vez por reporte a la API (`FichaIntegradaService`, DA-96), sin esperar por ella; el mapa forense
 * se pide al abrir su pestaña (N-04) y el original solo lo abre administración con motivo (DA-06). Autor: «ciudadano»,
 * nunca su id. Placas en claro solo aquí (V/A).
 */
@Component({
  selector: 'qx-expediente',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [RetroalimentacionEstado, FichaIntegradaService],
  imports: [
    CasosParecidosComponent,
    RetroalimentacionEquipoComponent,
    RouterLink,
    NgIcon,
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
    RegistrosIntegradosComponent,
    VehiculoObjetivoComponent,
    MetadatosCapturaComponent,
    ContextoHechoComponent,
    TrazabilidadAnalisisComponent,
    PlegableComponent,
    ContenidoPlegableDirective,
    PanelAfirmacionesComponent,
    AlertasChipsComponent,
    VisorSecuenciaComponent,
  ],
  host: {
    '(document:keydown)': 'alTeclaGlobal($event)',
    '(window:beforeprint)': 'alImprimir()',
    '(window:afterprint)': 'trasImprimir()',
  },
  template: `
    <div class="qx-container backoffice" data-testid="expediente" [attr.data-vista]="modo()">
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
            <qx-cabecera-expediente [reporte]="d.reporte" [version]="versionAnalisis()" [modo]="modo()" (modoCambio)="cambiarVista($event)">
              <button qxAccionCabecera type="button" class="alternar-todos" data-testid="btn-alternar-grupos" aria-keyshortcuts="e" [title]="(todosAbiertos() ? 'Contraer' : 'Expandir') + ' todos los apartados (e)'" (click)="alternarTodos()">
                <ng-icon [svg]="todosAbiertos() ? iconoContraer : iconoExpandir" size="16" strokeWidth="1.5" aria-hidden="true" />
                <span class="qx-visually-hidden">{{ todosAbiertos() ? 'Contraer todos los apartados' : 'Expandir todos los apartados' }}</span>
              </button>
            </qx-cabecera-expediente>

            <div class="mesa" [class.con-alertas]="chips().length > 0" data-testid="mesa-decision">
              @if (chips().length) {
                <qx-alertas-chips class="alertas" [alertas]="chips()" (irAGrupo)="abrirGrupo($event)" />
              }
              <section class="evidencia" aria-labelledby="exp-evidencia">
                <h2 id="exp-evidencia" class="qx-visually-hidden" tabindex="-1">Evidencia</h2>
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
              </section>
              <section class="propuesta" aria-labelledby="exp-propuesta">
                <h2 id="exp-propuesta" class="qx-visually-hidden" tabindex="-1">Lo que afirma el sistema</h2>
                <qx-panel-afirmaciones [tarjetas]="tarjetas()" [registros]="tarjetasRegistros()" (verDetalle)="abrirGrupo($event)" (reintentarRegistros)="reintentarRegistros()" />
              </section>
            </div>

            @if (modo() === 'detallada') {
              <qx-resumen-caso class="resumen" [tarjetas]="resumen()" />
            }

            <div class="grupos" data-testid="grupos-expediente">
              <div class="columna-grupos">
                <qx-plegable clave="guia" testid="grupo-expediente" prefijo="grupo" [titulo]="g.guia.titulo" [ancla]="g.guia.ancla" [atajo]="g.guia.atajo" [icono]="iconoGrupo.guia" [resumen]="resumenes()?.guia ?? ''" [abierto]="grupos().guia" (abiertoChange)="ponerGrupo('guia', $event)">
                  <ng-template qxContenidoPlegable>
                    <qx-guia-estado [estado]="d.reporte.estado" [accionesPresentes]="accionesCadena()" (abrirGuia)="abrirGuiaCompleta()" />
                  </ng-template>
                </qx-plegable>

                <qx-plegable clave="infraccion" testid="grupo-expediente" prefijo="grupo" [titulo]="g.infraccion.titulo" [ancla]="g.infraccion.ancla" [atajo]="g.infraccion.atajo" [icono]="iconoGrupo.infraccion" [resumen]="resumenes()?.infraccion ?? ''" [abierto]="grupos().infraccion" (abiertoChange)="ponerGrupo('infraccion', $event)">
                  <ng-template qxContenidoPlegable>
                    <div class="contenido" data-testid="propuestas">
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
                      <qx-casos-parecidos [reporteId]="d.reporte.id" [origen]="origenCasos()" />
                      @if (!d.soportesDisponibles) {
                        <p class="nota">No pudimos consultar los soportes normativos en este momento.</p>
                      }
                      @if (d.catalogo && !d.catalogo.disponible) {
                        <p class="nota">La ficha oficial del catálogo no está disponible en este momento.</p>
                      }
                      @if (picoPlaca(); as pp) {
                        <h3 class="sub" id="exp-picoplaca" tabindex="-1">Pico y placa, explicado</h3>
                        <qx-pico-placa-explicado [e]="pp" />
                      }
                      <h3 class="sub" id="exp-contexto" tabindex="-1">Contexto del hecho</h3>
                      <qx-contexto-hecho [lectura]="d.contexto ?? sinLectura" />
                    </div>
                  </ng-template>
                </qx-plegable>

                <qx-plegable clave="vehiculo" testid="grupo-expediente" prefijo="grupo" [titulo]="g.vehiculo.titulo" [ancla]="g.vehiculo.ancla" [atajo]="g.vehiculo.atajo" [icono]="iconoGrupo.vehiculo" [resumen]="resumenes()?.vehiculo ?? ''" [abierto]="grupos().vehiculo" (abiertoChange)="ponerGrupo('vehiculo', $event)">
                  <ng-template qxContenidoPlegable>
                    <div class="contenido">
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
                      <h3 class="sub" id="exp-captura" tabindex="-1">Metadatos de la captura</h3>
                      <qx-metadatos-captura [reporte]="d.reporte" [originales]="d.originales" />
                      @if (d.tieneClip) {
                        <qx-visor-secuencia [reporteId]="d.reporte.id" />
                      }
                    </div>
                  </ng-template>
                </qx-plegable>

                <qx-plegable clave="evaluacion" testid="grupo-expediente" prefijo="grupo" [titulo]="g.evaluacion.titulo" [ancla]="g.evaluacion.ancla" [atajo]="g.evaluacion.atajo" [icono]="iconoGrupo.evaluacion" [resumen]="resumenes()?.evaluacion ?? ''" [abierto]="grupos().evaluacion" (abiertoChange)="ponerGrupo('evaluacion', $event)">
                  <ng-template qxContenidoPlegable>
                    <div class="contenido">
                      @if (errorAnalisisRecurrente() && d.score) {
                        <qx-aviso tono="info" titulo="Score de una corrida anterior" testid="aviso-score-historico">
                          Este score es de una corrida anterior; la corrida actual falló, por lo que no se usa para decidir este cierre.
                        </qx-aviso>
                      } @else if (d.score?.card; as card) {
                        <qx-score-card [card]="card" [evidenciaId]="evidenciaScore()" (evidenciaCambio)="alElegirEnScore($event)" />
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
                    </div>
                  </ng-template>
                </qx-plegable>
              </div>

              <div class="columna-grupos">
                <qx-plegable clave="analisis" testid="grupo-expediente" prefijo="grupo" [titulo]="g.analisis.titulo" [ancla]="g.analisis.ancla" [atajo]="g.analisis.atajo" [icono]="iconoGrupo.analisis" [resumen]="resumenes()?.analisis ?? ''" [abierto]="grupos().analisis" (abiertoChange)="ponerGrupo('analisis', $event)">
                  <ng-template qxContenidoPlegable>
                    <div class="contenido">
                      <p class="bajada" data-testid="traza-bajada">Corridas y comprobaciones realizadas para este expediente</p>
                      <qx-trazabilidad-analisis [lectura]="d.traza ?? sinTraza" [recapturas]="recapturasTraza()" [errorAnalisisRecurrente]="errorAnalisisRecurrente()" />
                      <h3 class="sub" id="exp-cadena" tabindex="-1">Cadena de custodia</h3>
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
                    </div>
                  </ng-template>
                </qx-plegable>

                <qx-plegable clave="decisiones" testid="grupo-expediente" prefijo="grupo" [titulo]="g.decisiones.titulo" [ancla]="g.decisiones.ancla" [atajo]="g.decisiones.atajo" [icono]="iconoGrupo.decisiones" [resumen]="resumenes()?.decisiones ?? ''" [abierto]="grupos().decisiones" (abiertoChange)="ponerGrupo('decisiones', $event)">
                  <ng-template qxContenidoPlegable>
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
                  </ng-template>
                </qx-plegable>

                <qx-plegable clave="retroalimentacion" testid="grupo-expediente" prefijo="grupo" [titulo]="g.retroalimentacion.titulo" [ancla]="g.retroalimentacion.ancla" [atajo]="g.retroalimentacion.atajo" [icono]="iconoGrupo.retroalimentacion" [resumen]="resumenes()?.retroalimentacion ?? ''" [abierto]="grupos().retroalimentacion" (abiertoChange)="ponerGrupo('retroalimentacion', $event)">
                  <ng-template qxContenidoPlegable>
                    <qx-retroalimentacion-equipo />
                  </ng-template>
                </qx-plegable>

                <qx-plegable clave="registros" testid="grupo-expediente" prefijo="grupo" [titulo]="g.registros.titulo" [ancla]="g.registros.ancla" [atajo]="g.registros.atajo" [icono]="iconoGrupo.registros" [resumen]="resumenes()?.registros ?? ''" [abierto]="grupos().registros" (abiertoChange)="ponerGrupo('registros', $event)">
                  <ng-template qxContenidoPlegable>
                    <qx-registros-integrados [estado]="ficha.estado()" [contexto]="contextoRegistros()" (reintentar)="reintentarRegistros()" />
                  </ng-template>
                </qx-plegable>

              </div>
            </div>

            <div class="barra-decision" data-testid="barra-decision">
              <qx-decision [contexto]="contexto()" [propuestas]="d.propuestas" [reglaSinCotejar]="sinCotejar()" [codigoSugerido]="retro.codigoSugerido()" (registrada)="alRegistrar($event)" (volverBandeja)="volverABandeja()" />
            </div>
          }
        }
      }
    </div>
  `,
  styleUrl: './expediente.component.css',
})
export class ExpedienteComponent {
  /** Parámetro de ruta `:id` (withComponentInputBinding). */
  readonly id = input.required<string>();

  private readonly servicio = inject(ExpedienteService);
  /** Retroalimentación del equipo de ESTE expediente (lectura al abrir; escritura solo con «Guardar»). */
  protected readonly retro = inject(RetroalimentacionEstado);
  /** Ficha integrada (RUNT y SIMIT) del vehículo objetivo de ESTE expediente: una consulta por reporte (DA-96). */
  protected readonly ficha = inject(FichaIntegradaService);
  private readonly originalServicio = inject(EvidenciaOriginalService);
  private readonly sesion = inject(SesionService);
  private readonly bandeja = inject(BandejaService);
  private readonly vista = inject(VistaExpedienteService);
  private readonly dialog = inject(Dialog);
  private readonly router = inject(Router);
  private readonly anunciador = inject(LiveAnnouncer);
  private readonly injector = inject(Injector);
  private readonly appRef = inject(ApplicationRef);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly fecha = formatearFechaHora;
  protected readonly fmt = formatearNumero;
  protected readonly etiquetaAccion = ETIQUETA_ACCION;
  protected readonly etiquetaCategoria = ETIQUETA_CATEGORIA;
  protected readonly etiquetaVerificacion = ETIQUETA_VERIFICACION;
  protected readonly esAlarma = esAlarmaFirma;
  protected readonly sinLectura = { datos: null, disponible: false } as const;
  protected readonly sinTraza = { datos: null, disponible: false } as const;
  /** Definición de cada apartado (título, ancla y atajo) por id. */
  protected readonly g = Object.fromEntries(GRUPOS.map((x) => [x.id, x])) as Readonly<Record<IdGrupo, DefinicionGrupo>>;
  protected readonly iconoGrupo = ICONO_GRUPO;
  protected readonly iconoExpandir = qxExpandir;
  protected readonly iconoContraer = qxContraer;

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

  /** Vista del expediente (preferencia del navegador). */
  protected readonly modo = this.vista.modo;
  /** Apartados abiertos: la vista fija el estado de partida y la persona abre o pliega cada uno. */
  protected readonly grupos = signal<EstadoGrupos>(estadoDeVista(this.vista.modo()));
  protected readonly todosAbiertos = computed(() => todosAbiertos(this.grupos()));
  /** Estado de los apartados antes de imprimir (se restaura al terminar). */
  private antesDeImprimir: EstadoGrupos | null = null;

  private readonly decision = viewChild(DecisionComponent);
  private readonly plegables = viewChildren(PlegableComponent);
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
  /** Alertas por señal del primer vistazo (causa y acción por señal); los chips no repiten el desfase de la cabecera. */
  protected readonly chips = computed(() => {
    const d = this.datos();
    return d ? alertasChips(alertasPrimerVistazo(d, this.firmas(), this.vistas())) : [];
  });
  protected readonly resumenes = computed(() => {
    const d = this.datos();
    return d
      ? { ...resumenesGrupos(d), retroalimentacion: resumenRetro(this.retro.items(), this.retro.disponible), registros: resumenRegistros(this.ficha.estado()) }
      : null;
  });
  protected readonly principal = computed(() => evidenciaPrincipal(this.datos()?.originales ?? []));
  /** Origen con el que se buscan los casos parecidos (el de la corrida vigente; DA-67). */
  protected readonly origenCasos = computed(() => origenCasosParecidos(this.datos()?.traza?.datos?.corridas ?? []));
  protected readonly objetivo = computed(() => {
    const d = this.datos();
    return d ? objetivoDelExpediente(d) : null;
  });
  protected readonly vehiculoObjetivo = computed(() => this.datos()?.vehiculos.find((v) => v.esObjetivo) ?? null);
  protected readonly vehiculosConsultaFallida = computed(() => this.datos()?.vehiculosConsultaFallida ?? false);
  protected readonly comparacionTipos = computed(() => {
    const d = this.datos();
    return d ? comparacionDeTipos(d) : { lecturas: [], consenso: null, discrepancia: false };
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
  /** Tarjetas del panel de afirmaciones (lo que el sistema afirma de este caso). */
  protected readonly tarjetas = computed(() => {
    const d = this.datos();
    return d ? tarjetasAfirmacion(d, this.firmas(), this.picoPlaca()) : [];
  });
  /** Lo que los registros necesitan del expediente: el código de su infracción (reincidencia) y la recepción. */
  protected readonly contextoRegistros = computed<ContextoRegistros>(() => {
    const d = this.datos();
    return { codigoInfraccion: d ? codigoInfraccionExpediente(d.propuestas) : null, recibidoEn: d?.reporte.recibidoEn ?? null };
  });
  /** Tarjetas «Registro RUNT» y «Propietario y SIMIT» del panel, en cualquier estado de la consulta. */
  protected readonly tarjetasRegistros = computed(() => tarjetasRegistro(this.ficha.estado(), this.contextoRegistros()));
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

  /** Cambia la vista (botones o `v`): fija el estado de los apartados, la guarda y la anuncia; no vuelve a leer nada. */
  protected cambiarVista(modo: ModoVista): void {
    this.vista.cambiar(modo);
    this.grupos.set(estadoDeVista(modo));
    this.anunciador.announce(`Vista ${ETIQUETA_VISTA[modo].toLowerCase()}`, 'polite');
  }

  protected ponerGrupo(id: IdGrupo, abierto: boolean): void {
    this.grupos.update((estado) => conGrupo(estado, id, abierto));
  }

  /** Abre un apartado y, si se pide, lo lleva a la vista y le da el foco (chips, «Detalle», atajos). */
  protected abrirGrupo(id: IdGrupo, enfocar = true): void {
    this.ponerGrupo(id, true);
    if (enfocar) this.llevarAGrupo(id);
  }

  protected alternarTodos(): void {
    const siguiente = alternarTodos(this.grupos());
    this.grupos.set(siguiente);
    this.anunciador.announce(todosAbiertos(siguiente) ? 'Todos los apartados abiertos' : 'Todos los apartados plegados', 'polite');
  }

  /** Antes de imprimir se abren todos los apartados y se pintan en el acto (el navegador imprime enseguida). */
  protected alImprimir(): void {
    if (this.estadoCarga() !== 'listo') return;
    this.antesDeImprimir ??= this.grupos();
    this.grupos.set(estadoUniforme(true));
    this.appRef.tick();
  }

  protected trasImprimir(): void {
    if (!this.antesDeImprimir) return;
    this.grupos.set(this.antesDeImprimir);
    this.antesDeImprimir = null;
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

  /** «Reintentar» de los registros: vuelve a consultar la ficha del reporte abierto (no recarga el expediente). */
  protected reintentarRegistros(): void {
    void this.ficha.reintentar();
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
    const tecla = evento.key;
    if (tecla === '?') {
      evento.preventDefault();
      this.abrirAyuda();
      return;
    }
    if (tecla === 'b') {
      evento.preventDefault();
      this.volverABandeja();
      return;
    }
    if (tecla === 'g') {
      evento.preventDefault();
      void this.abrirGuiaCompleta();
      return;
    }
    if (tecla === 'v') {
      evento.preventDefault();
      this.cambiarVista(this.modo() === 'simplificada' ? 'detallada' : 'simplificada');
      return;
    }
    if (tecla === 'e') {
      evento.preventDefault();
      this.alternarTodos();
      return;
    }
    const grupo = grupoDeAtajo(tecla);
    if (grupo) {
      evento.preventDefault();
      this.grupos.update((estado) => alternarGrupo(estado, grupo));
      this.llevarAGrupo(grupo);
      return;
    }
    const accion = TECLAS_DECISION[tecla];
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

  /** Lleva el apartado a la vista (sin animación con movimiento reducido) y le da el foco a su botón. */
  private llevarAGrupo(id: IdGrupo): void {
    afterNextRender(
      () => {
        const plegable = this.plegables().find((p) => p.clave() === id);
        if (!plegable) return;
        const reducido = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
        plegable.elemento.nativeElement.scrollIntoView?.({ behavior: reducido ? 'auto' : 'smooth', block: 'start' });
        plegable.enfocar();
      },
      { injector: this.injector },
    );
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
        void this.retro.cargar(datos.reporte.id, datos.reporte.esPropio === true);
        void this.ficha.cargar(datos.reporte.id);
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
