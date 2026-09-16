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
import { AvisoComponent } from '../../compartido/ui/aviso.component';
import { ChainTimelineComponent } from '../../compartido/ui/chain-timeline.component';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../compartido/ui/estado-vacio.component';
import { EvidenceViewerComponent, type VistaEvidencia } from '../../compartido/ui/evidence-viewer.component';
import { construirCajas } from '../../compartido/ui/evidence-viewer.logica';
import { formatearFechaHora, formatearNumero } from '../../compartido/ui/formato-es-co';
import { HashComponent } from '../../compartido/ui/hash.component';
import { esEnlaceSeguro } from '../../compartido/ui/markdown-seguro.component';
import { PlateTagComponent } from '../../compartido/ui/plate-tag.component';
import { ScoreCardComponent } from '../../compartido/ui/score-card.component';
import { evidenciaDeterminante } from '../../compartido/ui/score-card.logica';
import { ATAJOS_EXPEDIENTE, ATAJOS_GENERALES, ATAJOS_VISOR, abrirAyudaAtajos, esTeclaDeAtajo } from './ayuda-atajos.component';
import { DecisionComponent, type DecisionRegistradaEvento } from './decision.component';
import { ETIQUETA_ACCION, ETIQUETA_CATEGORIA, type AccionDecision, type ContextoDecision } from './decision.logica';
import { EstadoChipComponent } from './estado-chip.component';
import { abrirMotivoOriginal } from './motivo-original.component';
import { NavegacionBackofficeComponent } from './navegacion-backoffice.component';
import { ETIQUETA_FUENTE, fraseProppuesta, hayGuardrailActivo, reglaSinCotejar } from './propuestas.logica';
import { BandejaService } from './servicios/bandeja.service';
import { EvidenciaOriginalService, type OriginalAbierto } from './servicios/evidencia-original.service';
import { ExpedienteService, type EvidenciaDerivada, type ExpedienteCompleto } from './servicios/expediente.service';

type EstadoCarga = 'cargando' | 'listo' | 'no-encontrado' | 'error';

const TECLAS_DECISION: Readonly<Record<string, AccionDecision>> = { a: 'aprobar', r: 'rechazar', d: 'devolver', u: 'marcar_duplicado' };

/**
 * Expediente (E8b) con el layout de §8.2: evidencia a la izquierda, argumento (score card y cadena)
 * a la derecha, decisión abajo y siempre visible. Autor: «ciudadano», nunca su id. Placas en claro
 * solo aquí (V/A) y «— ilegible —» cuando corresponde. Al cargar solo se descargan las redactadas; el mapa
 * forense se pide la primera vez que se abre su pestaña (N-04) y el original solo lo abre administración
 * con motivo por la API de custodia, como `blob:` revocado al vencer, al cambiar de pestaña o al salir (DA-06).
 */
@Component({
  selector: 'qx-expediente',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    NavegacionBackofficeComponent,
    EstadoChipComponent,
    HashComponent,
    EsqueletoComponent,
    EstadoVacioComponent,
    AvisoComponent,
    EvidenceViewerComponent,
    ScoreCardComponent,
    ChainTimelineComponent,
    PlateTagComponent,
    DecisionComponent,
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
          <qx-estado-vacio data-testid="expediente-no-encontrado" titulo="No encontramos ese expediente" frase="Puede que el enlace esté mal o que ya no esté disponible para tu rol.">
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
            <header class="cabecera" data-testid="expediente-cabecera">
              <a routerLink="/backoffice" class="volver" aria-keyshortcuts="b">← Bandeja</a>
              <h1 class="titulo"><span class="mono">{{ d.reporte.numeroExpediente ?? 'Sin expediente' }}</span></h1>
              <qx-estado-chip [estado]="d.reporte.estado" />
              <dl class="datos">
                <div><dt>Recibido (servidor)</dt><dd>{{ fecha(d.reporte.recibidoEn) }}</dd></div>
                <div><dt>Ciudad</dt><dd>{{ d.reporte.ciudad ?? 'Fuera de las ciudades activas' }}</dd></div>
                <div><dt>Tipo declarado</dt><dd>{{ d.reporte.tipoDeclarado ?? '—' }}</dd></div>
                <div><dt>Captura</dt><dd>{{ d.reporte.origenCaptura === 'live' ? 'En vivo' : d.reporte.origenCaptura }}</dd></div>
                <div><dt>Precisión GPS</dt><dd>{{ d.reporte.precisionGpsM !== null ? '± ' + fmt(d.reporte.precisionGpsM, 0) + ' m' : '—' }}</dd></div>
                <div><dt>Autor</dt><dd>ciudadano</dd></div>
              </dl>
            </header>

            <div class="columnas">
              <div class="columna">
                <section aria-labelledby="exp-evidencia">
                  <h2 id="exp-evidencia">Evidencia</h2>
                  @defer (on viewport) {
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
                    />
                  } @placeholder {
                    <qx-esqueleto [lineas]="1" alto="360px" />
                  }
                  <ul class="huellas" aria-label="Integridad de los originales">
                    @for (o of d.originales; track o.id) {
                      <li>
                        Evidencia {{ o.orden }} ·
                        <qx-hash [valor]="o.sha256" etiqueta="huella SHA-256" [copiable]="false" /> ·
                        {{ o.hashCoincide === true ? 'la huella del cliente coincide' : o.hashCoincide === false ? 'la huella del cliente NO coincide' : 'sin huella del cliente' }}
                      </li>
                    }
                  </ul>
                </section>

                <section aria-labelledby="exp-vehiculos">
                  <h2 id="exp-vehiculos">Vehículos</h2>
                  @if (d.vehiculos.length) {
                    <ul class="vehiculos" data-testid="vehiculos">
                      @for (v of vehiculosOrdenados(); track v.id) {
                        <li>
                          <strong>{{ v.esObjetivo ? 'Objetivo' : 'Otro' }}</strong> · {{ v.tipoVehiculo ?? 'tipo sin determinar' }} ·
                          <qx-plate-tag [placa]="v.placa" [legible]="v.placaLegible" [enmascarar]="false" />
                          @if (v.placaConfianza !== null && v.placaLegible) { · lectura {{ fmt(v.placaConfianza, 2) }} }
                        </li>
                      }
                    </ul>
                  } @else {
                    <p class="nota">Sin vehículos detectados.</p>
                  }
                </section>

                <section aria-labelledby="exp-propuestas" data-testid="propuestas">
                  <h2 id="exp-propuestas">Propuestas de clasificación</h2>
                  @if (sinCotejar()) {
                    <qx-aviso tono="warning" titulo="Regla sin cotejar" testid="aviso-regla-sin-cotejar-propuestas">
                      La regla aplicable no está verificada: ninguna sanción automática.
                    </qx-aviso>
                  }
                  @for (p of d.propuestas; track p.id) {
                    <article class="propuesta" [attr.data-fuente]="p.fuente" data-testid="propuesta">
                      <p class="frase"><strong>{{ etiquetaFuente[p.fuente] }}</strong> · {{ frase(p) }}</p>
                      @if (!p.esquemaValido) {
                        <qx-aviso tono="warning">La salida no cumplió su esquema: tómala solo como pista.</qx-aviso>
                      }
                      @if (p.motor) {
                        <p class="nota">
                          Regla {{ p.motor.reglaVerificada === true ? 'verificada' : p.motor.reglaVerificada === false ? 'sin verificar' : 'sin dato' }} ·
                          {{ p.motor.aplica === true ? 'aplica' : p.motor.aplica === false ? 'no aplica' : 'aplicación sin dato' }}
                          @if (p.motor.motivo) { · {{ p.motor.motivo }} }
                        </p>
                      }
                      <ul class="guardrails" [attr.aria-label]="'Guardrails de ' + etiquetaFuente[p.fuente]">
                        @for (g of p.guardrails; track g.clave) {
                          <li [class.activo]="g.activo">{{ g.etiqueta }}: {{ g.activo ? 'sí' : 'no' }}</li>
                        }
                      </ul>
                      @if (hayGuardrail(p)) {
                        <p class="nota alerta">Hay alertas activas: revisa la evidencia antes de confirmar.</p>
                      }
                      <details>
                        <summary>Razonamiento</summary>
                        <p class="razonamiento">{{ p.razonamiento }}</p>
                      </details>
                      @if (p.soportes.length) {
                        <details>
                          <summary>Soportes normativos ({{ p.soportes.length }})</summary>
                          <ul class="soportes">
                            @for (s of p.soportes; track $index) {
                              <li>
                                @if (s.url && enlaceSeguro(s.url)) {
                                  <a [href]="s.url" target="_blank" rel="noopener noreferrer">{{ s.titulo ?? s.referencia ?? s.url }}</a>
                                } @else {
                                  {{ s.titulo ?? s.referencia ?? 'Fuente sin título' }}
                                }
                                <blockquote>{{ s.fragmento }}</blockquote>
                              </li>
                            }
                          </ul>
                        </details>
                      }
                    </article>
                  } @empty {
                    <p class="nota">Sin propuestas registradas: clasifica manualmente.</p>
                  }
                  @if (!d.soportesDisponibles) {
                    <p class="nota">Los soportes normativos no están disponibles para tu rol en este momento.</p>
                  }
                </section>
              </div>

              <div class="columna">
                <section aria-labelledby="exp-score">
                  <h2 id="exp-score">Score anti-fraude</h2>
                  @if (d.score?.card; as card) {
                    @defer (on viewport) {
                      <qx-score-card [card]="card" [evidenciaId]="evidenciaScore()" (evidenciaCambio)="alElegirEnScore($event)" />
                    } @placeholder {
                      <qx-esqueleto [lineas]="8" />
                    }
                  } @else if (d.score) {
                    <qx-aviso tono="danger" titulo="Fallo del sistema: score card ilegible" testid="aviso-score-card-invalido">
                      El score vigente no cumple el contrato score_card.v3. No decidas con él; informa el expediente (SC-FORMA).
                    </qx-aviso>
                  } @else {
                    <qx-aviso tono="info" titulo="Sin score vigente" testid="aviso-sin-score">
                      El análisis no produjo un score para este expediente. Solo se puede devolver.
                    </qx-aviso>
                  }
                </section>

                <section aria-labelledby="exp-cadena">
                  <h2 id="exp-cadena">Cadena de custodia</h2>
                  <qx-chain-timeline [eventos]="d.custodia" [auditoria]="d.auditoria" [integridad]="d.integridad" [sellos]="d.sellos" [inmediata]="decisionInmediata()" />
                </section>

                <section aria-labelledby="exp-decisiones">
                  <h2 id="exp-decisiones">Decisiones registradas</h2>
                  @for (dec of d.decisiones; track dec.id) {
                    <p class="decision-previa" data-testid="decision-previa">
                      <strong>{{ etiquetaAccion[dec.accion] }}</strong> · {{ fecha(dec.creadoEn) }} · vía {{ dec.via }}
                      @if (dec.codigo) { · {{ dec.codigo }}{{ dec.literal ? ' lit. ' + dec.literal : '' }} }
                      @if (dec.categoria) { · {{ etiquetaCategoria[dec.categoria] }} }
                      <br />
                      @if (dec.motivo !== null) {
                        <span class="nota">{{ dec.motivo }}</span>
                      } @else {
                        <span class="nota" data-testid="decision-motivo-retirado">Motivo retirado por retención de datos</span>
                      }
                    </p>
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
    .cabecera { display: flex; align-items: center; flex-wrap: wrap; gap: var(--qx-space-2) var(--qx-space-3); margin-bottom: var(--qx-space-3); }
    .volver { font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); }
    .titulo { margin: 0; font-size: var(--qx-size-h2); line-height: var(--qx-lh-h2); }
    .mono { font-family: var(--qx-font-mono); }
    .datos { display: flex; flex-wrap: wrap; gap: var(--qx-space-1) var(--qx-space-4); width: 100%; margin: 0; font-size: var(--qx-size-sm); }
    .datos div { display: flex; gap: var(--qx-space-1); }
    dt { color: var(--qx-text-muted); }
    dd { margin: 0; color: var(--qx-text); }
    .columnas { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); gap: var(--qx-space-5); align-items: start; }
    .columna { display: flex; flex-direction: column; gap: var(--qx-space-4); min-width: 0; }
    h2 { margin: 0 0 var(--qx-space-2); font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    .nota { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .alerta { color: var(--qx-warning); }
    .huellas, .vehiculos, .guardrails, .soportes { list-style: none; margin: var(--qx-space-2) 0 0; padding: 0; font-size: var(--qx-size-sm); }
    .huellas li, .vehiculos li { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; padding: 2px 0; }
    .propuesta { padding: var(--qx-space-2) var(--qx-space-3); margin-bottom: var(--qx-space-2); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); font-size: var(--qx-size-sm); }
    .frase { margin: 0 0 var(--qx-space-1); color: var(--qx-text); }
    .guardrails { display: flex; flex-wrap: wrap; gap: 4px var(--qx-space-2); font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .guardrails .activo { color: var(--qx-warning); font-weight: var(--qx-weight-bold); }
    details { margin-top: var(--qx-space-1); }
    summary { cursor: pointer; font-weight: var(--qx-weight-bold); }
    .razonamiento { margin: var(--qx-space-1) 0 0; white-space: pre-line; }
    blockquote { margin: 4px 0 var(--qx-space-2); padding-left: var(--qx-space-2); border-left: 2px solid var(--qx-border); color: var(--qx-text-body); font-size: var(--qx-size-xs); }
    .decision-previa { margin: 0 0 var(--qx-space-2); font-size: var(--qx-size-sm); }
    .barra-decision { position: sticky; bottom: 0; z-index: 5; margin-top: var(--qx-space-4); padding: var(--qx-space-3) var(--qx-space-4); max-height: 55vh; overflow: auto; border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg) var(--qx-radius-lg) 0 0; background: var(--qx-bg); box-shadow: var(--qx-shadow-2); }
    .enlace { margin-left: var(--qx-space-2); border: 0; background: none; color: var(--qx-text-link); text-decoration: underline; cursor: pointer; }
    @media (max-width: 1023px) { .columnas { grid-template-columns: 1fr; } }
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

  protected readonly fmt = formatearNumero;
  protected readonly fecha = formatearFechaHora;
  protected readonly etiquetaFuente = ETIQUETA_FUENTE;
  protected readonly etiquetaAccion = ETIQUETA_ACCION;
  protected readonly etiquetaCategoria = ETIQUETA_CATEGORIA;
  protected readonly frase = fraseProppuesta;
  protected readonly hayGuardrail = hayGuardrailActivo;
  protected readonly enlaceSeguro = esEnlaceSeguro;

  protected readonly datos = signal<ExpedienteCompleto | null>(null);
  protected readonly estadoCarga = signal<EstadoCarga>('cargando');
  protected readonly urls = signal<Readonly<Record<string, string>>>({});
  protected readonly erroresImagen = signal<Readonly<Record<string, string>>>({});
  /** Evidencias originales cuyo mapa forense se está descargando (N-04). */
  protected readonly mapasCargando = signal<readonly string[]>([]);
  protected readonly evidenciaVisor = signal<string | null>(null);
  protected readonly evidenciaScore = signal<string | null>(null);
  /** Original abierto con motivo (uno a la vez); `null` cuando no hay ninguno. */
  protected readonly original = signal<OriginalAbierto | null>(null);
  protected readonly originalCargando = signal(false);
  protected readonly originalError = signal<string | null>(null);
  /** Respuesta literal de la API tras decidir, hasta que la recarga trae el evento desde la base. */
  protected readonly decisionInmediata = signal<DecisionRegistradaV1 | null>(null);

  private readonly decision = viewChild(DecisionComponent);
  /** Contador de solicitudes del original: una respuesta de una solicitud vieja se cierra y se descarta. */
  private solicitudOriginal = 0;

  protected readonly determinanteId = computed(() => {
    const card = this.datos()?.score?.card;
    return card ? (evidenciaDeterminante(card)?.evidencia_id ?? null) : null;
  });
  protected readonly sinCotejar = computed(() => reglaSinCotejar(this.datos()?.propuestas ?? []));
  protected readonly vehiculosOrdenados = computed(() =>
    [...(this.datos()?.vehiculos ?? [])].sort((a, b) => Number(b.esObjetivo) - Number(a.esObjetivo)),
  );
  protected readonly contexto = computed<ContextoDecision>(() => {
    const r = this.datos()?.reporte;
    return {
      reporteId: r?.id ?? '',
      estado: r?.estado ?? 'recibido',
      scoreVigenteId: r?.scoreVigenteId ?? null,
      esPropio: r?.esPropio ?? false,
    };
  });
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
    return d.originales.map((o) => {
      const derivadas = d.derivadas.filter((x) => x.derivadaDe === o.id);
      const redactada = derivadas.find((x) => x.tipo === 'redactada');
      const mapas = derivadas.filter((x) => x.tipo === 'mapa_forense');
      const idsPropios = new Set([o.id, ...derivadas.map((x) => x.id)]);
      const vehiculos = d.vehiculos.filter((v) => idsPropios.has(v.evidenciaId));
      const urlRedactada = redactada ? (urls[redactada.id] ?? null) : null;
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
        ),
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
      this.cerrarOriginal();
      this.liberarUrls();
    });
  }

  protected recargar(): void {
    void this.cargar(this.id(), false);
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
        const que = x.tipo === 'mapa_forense' ? 'el mapa forense' : 'la versión redactada';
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
