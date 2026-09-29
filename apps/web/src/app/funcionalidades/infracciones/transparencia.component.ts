import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChildren } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowRight,
  lucideEye,
  lucideEyeOff,
  lucideListChecks,
  lucideSparkles,
  lucideUserCheck,
} from '@ng-icons/lucide';

import { BotonComponent } from '../../compartido/ui/boton.component';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { HashComponent } from '../../compartido/ui/hash.component';
import { qxRevisar } from '../../compartido/ui/iconos-guia';
import { MarkdownSeguroComponent } from '../../compartido/ui/markdown-seguro.component';
import { PatronConvergenciaComponent } from '../../compartido/ui/patron-convergencia.component';
import { presentarEstado, type EstadoReporte } from '../../compartido/ui/estados';
import { CatalogoService } from './catalogo.service';

interface PasoRecorrido {
  readonly id: string;
  readonly corto: string;
  readonly titulo: string;
  readonly texto: string;
  readonly registro: readonly string[];
}

/**
 * El recorrido traduce el flujo de extremo a extremo de docs/arquitectura/arquitectura.md §4 a lenguaje
 * ciudadano. Explica QUÉ se hace y POR QUÉ, nunca CÓMO decide el análisis de autenticidad por dentro.
 */
const RECORRIDO: readonly PasoRecorrido[] = [
  {
    id: 'captura',
    corto: 'Captura',
    titulo: 'Tomas la foto en vivo',
    texto: 'La app abre la cámara y la foto se toma en ese momento: no hay opción de elegir imágenes guardadas. Tocas el vehículo para indicar a cuál te refieres.',
    registro: ['La ubicación y la precisión que reporta tu teléfono.', 'La hora de captura del dispositivo. La hora oficial de recepción la fija el servidor.'],
  },
  {
    id: 'huella',
    corto: 'Huella',
    titulo: 'Tu teléfono le saca una huella a cada foto',
    texto: 'Antes de enviarla se calcula una huella digital (SHA-256) de cada imagen. Funciona como una firma: si la foto cambiara aunque fuera un punto, la huella sería otra.',
    registro: ['La huella de cada foto, calculada en tu dispositivo.'],
  },
  {
    id: 'recepcion',
    corto: 'Recepción',
    titulo: 'La evidencia llega y se comprueba',
    texto: 'Al recibir tu reporte volvemos a calcular la huella y la comparamos con la de tu teléfono. La foto original se guarda en un espacio donde no se puede reemplazar ni editar.',
    registro: ['El primer eslabón de la cadena de custodia: qué llegó y cuándo, sin datos personales.'],
  },
  {
    id: 'terceros',
    corto: 'Terceros',
    titulo: 'Protegemos a otras personas',
    texto: 'Un proceso automático difumina los rostros y las placas de terceros. Quien revisa tu reporte trabaja con esa versión difuminada; el original no se toca.',
    registro: ['La versión difuminada, enlazada al original en la cadena de custodia.'],
  },
  {
    id: 'autenticidad',
    corto: 'Autenticidad',
    titulo: 'Revisamos que la foto sea auténtica',
    texto: 'Varias comprobaciones automáticas ayudan a detectar imágenes alteradas o que no corresponden a una captura real. No publicamos cómo funcionan por dentro: si lo hiciéramos, alguien podría estudiarlas para engañar al sistema.',
    registro: ['El resultado queda disponible solo para el equipo de validación.'],
  },
  {
    id: 'propuesta',
    corto: 'Propuesta IA',
    titulo: 'La IA propone un código oficial',
    texto: 'Con la imagen difuminada, la inteligencia artificial sugiere qué infracción podría ser, usando solo los códigos oficiales de la Resolución 3027 de 2010, y explica por qué. Es una propuesta: no aprueba ni sanciona.',
    registro: ['La propuesta y su explicación, identificadas con el modelo que las generó.'],
  },
  {
    id: 'decision',
    corto: 'Decisión',
    titulo: 'Una persona revisa antes de aprobar',
    texto: 'Si la evidencia se pudo comprobar, una persona del equipo de validación, distinta de quien reporta, revisa la evidencia y la propuesta. Aprueba, rechaza o pide un nuevo análisis, y siempre deja escrito el motivo. Ninguna infracción se aprueba sin esa revisión.',
    registro: ['La decisión, quién la tomó en su rol y el motivo.'],
  },
  {
    id: 'verificacion',
    corto: 'Verificación',
    titulo: 'Cualquiera puede verificar el expediente',
    texto: 'Tu reporte recibe su número de expediente y su código QR en cuanto llega. Con ellos cualquier persona comprueba, esté o no decidido el reporte, que la evidencia no se alteró, sin ver datos personales. La cadena se refuerza con un sello de tiempo y una firma digital.',
    registro: ['El sello de tiempo y la firma de la cadena de custodia.'],
  },
  {
    id: 'retencion',
    corto: 'Retención',
    titulo: 'Los datos no se guardan para siempre',
    texto: 'Las fotos originales y el expediente se eliminan o se anonimizan cuando se cumplen los plazos del aviso de tratamiento de datos. Las huellas se conservan, sin datos personales, para que la verificación siga funcionando.',
    registro: ['Un evento de retención con la huella de lo que se borró.'],
  },
];

const ESTADOS_VISIBLES: readonly EstadoReporte[] = ['recibido', 'en_analisis', 'en_revision', 'aprobado', 'rechazado', 'descartado'];
const FECHA = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Bogota' });

/** Transparencia del proceso para la ciudadanía, sin revelar el funcionamiento interno del análisis. */
@Component({
  selector: 'qx-transparencia',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    NgIcon,
    BotonComponent,
    EsqueletoComponent,
    HashComponent,
    MarkdownSeguroComponent,
    PatronConvergenciaComponent,
  ],
  viewProviders: [
    provideIcons({ lucideArrowRight, lucideEye, lucideEyeOff, lucideListChecks, lucideSparkles, lucideUserCheck, qxRevisar }),
  ],
  template: `
    <div class="qx-container-narrow" data-testid="pantalla-infracciones-transparencia">
      <a class="volver" routerLink="/infracciones">Infracciones</a>
      <h1>Así cuidamos tu reporte</h1>
      <p class="intro">Qué pasa con tu foto, quién decide, qué ves y qué no, y cómo tratamos tus datos.</p>

      <section aria-labelledby="titulo-recorrido" data-testid="recorrido-foto">
        <h2 id="titulo-recorrido">Qué pasa con tu foto</h2>
        <p class="ayuda">Recorre los pasos con los botones, las flechas del teclado o deslizando.</p>
        <div class="pista" role="tablist" aria-label="Pasos del recorrido">
          @for (p of pasos; track p.id; let i = $index) {
            <button
              #tab
              type="button"
              role="tab"
              class="punto"
              [id]="'tab-' + p.id"
              [class.hecho]="i < actual()"
              [attr.aria-selected]="i === actual()"
              aria-controls="panel-recorrido"
              [tabIndex]="i === actual() ? 0 : -1"
              [attr.data-testid]="'recorrido-paso-' + (i + 1)"
              [attr.aria-label]="'Paso ' + (i + 1) + ': ' + p.corto"
              (click)="ir(i)"
              (keydown)="alTeclear($event, i)"
            >
              <span class="bolita" aria-hidden="true">{{ i + 1 }}</span>
              <span class="rotulo">{{ p.corto }}</span>
            </button>
          }
        </div>
        <div
          id="panel-recorrido"
          role="tabpanel"
          class="panel"
          tabindex="0"
          data-testid="recorrido-panel"
          [attr.aria-labelledby]="'tab-' + paso().id"
          (pointerdown)="inicioX = $event.clientX"
          (pointerup)="alSoltar($event.clientX)"
        >
          <p class="contador">Paso {{ actual() + 1 }} de {{ pasos.length }}</p>
          <h3>{{ paso().titulo }}</h3>
          <p>{{ paso().texto }}</p>
          <h4>Qué queda registrado</h4>
          <ul>
            @for (r of paso().registro; track r) {
              <li>{{ r }}</li>
            }
          </ul>
          <div class="navegacion">
            <qx-boton variante="fantasma" testid="btn-paso-anterior" [deshabilitado]="actual() === 0" (pulsado)="ir(actual() - 1)">Anterior</qx-boton>
            <qx-boton variante="secundaria" testid="btn-paso-siguiente" [deshabilitado]="actual() === pasos.length - 1" (pulsado)="ir(actual() + 1)">Siguiente</qx-boton>
          </div>
        </div>
      </section>

      <section aria-labelledby="titulo-quien" data-testid="quien-decide">
        <h2 id="titulo-quien">Quién decide</h2>
        <div class="quien">
          <qx-patron-convergencia class="patron" [activo]="3" />
          <ul class="tarjetas">
            <li>
              <h3><ng-icon name="lucideSparkles" size="20" strokeWidth="1.5" aria-hidden="true" />La IA propone</h3>
              <p>Sugiere un código oficial y explica por qué. No aprueba ni rechaza nada.</p>
            </li>
            <li>
              <h3><ng-icon name="lucideUserCheck" size="20" strokeWidth="1.5" aria-hidden="true" />Una persona aprueba o rechaza</h3>
              <p>
                Si la evidencia se pudo comprobar, alguien con rol de validación, distinto de quien reporta, aprueba o rechaza y
                registra el motivo. Ninguna infracción se aprueba sin esa revisión.
              </p>
            </li>
            <li data-testid="cierres-automaticos">
              <h3><ng-icon name="qxRevisar" size="20" strokeWidth="1.5" aria-hidden="true" />El sistema cierra lo que no se puede comprobar</h3>
              <p>
                Si la foto no se puede comprobar, el reporte queda «No verificable». Si es una copia exacta de otra que ya llegó,
                queda «Ya reportado». Esos reportes no pasan a una persona y no son una acusación.
              </p>
            </li>
            <li>
              <h3><ng-icon name="lucideListChecks" size="20" strokeWidth="1.5" aria-hidden="true" />Tú haces seguimiento</h3>
              <p>Ves el estado de tu reporte en <a routerLink="/mis-reportes">Mis reportes</a>.</p>
            </li>
          </ul>
        </div>
      </section>

      <section aria-labelledby="titulo-ia" data-testid="seccion-ia">
        <h2 id="titulo-ia">La inteligencia artificial ayuda; ninguna infracción se aprueba sin que una persona la revise</h2>
        <div class="columnas">
          <div class="columna">
            <h3><ng-icon name="lucideSparkles" size="20" strokeWidth="1.5" aria-hidden="true" />Qué hace</h3>
            <ul>
              <li>Propone qué infracción podría ser, con los códigos oficiales de la Resolución 3027 de 2010, y explica por qué.</li>
              <li>Para proponer el código usa la foto difuminada: los rostros y las placas de otras personas no se ven.</li>
              <li>Ayuda a revisar las fotos, junto con otras comprobaciones automáticas.</li>
            </ul>
          </div>
          <div class="columna">
            <h3><ng-icon name="lucideUserCheck" size="20" strokeWidth="1.5" aria-hidden="true" />Qué no hace</h3>
            <ul>
              <li>No aprueba reportes ni pone multas.</li>
              <li>No reemplaza a la persona que revisa: su propuesta es una ayuda para esa revisión.</li>
              <li>No te acusa: «No verificable» significa que la evidencia no alcanzó para comprobarla.</li>
            </ul>
          </div>
        </div>
        <a class="cta" routerLink="/transparencia" data-testid="lnk-transparencia-cifras">
          Mira cómo va el piloto en Transparencia <ng-icon name="lucideArrowRight" size="20" strokeWidth="1.5" aria-hidden="true" />
        </a>
      </section>

      <section aria-labelledby="titulo-ves" data-testid="que-ves">
        <h2 id="titulo-ves">Qué ves tú y qué no</h2>
        <div class="columnas">
          <div class="columna">
            <h3><ng-icon name="lucideEye" size="20" strokeWidth="1.5" aria-hidden="true" />Lo que ves</h3>
            <ul>
              <li>
                El estado de tu reporte:
                <span class="estados">
                  @for (e of estados; track e.etiqueta) {
                    <span class="estado" [attr.data-tono]="e.tono" data-testid="estado-ejemplo"><span class="punto" aria-hidden="true"></span>{{ e.etiqueta }}</span>
                  }
                </span>
              </li>
              <li>El número de expediente de tu reporte, desde que lo recibimos.</li>
              <li>La verificación pública de cualquier expediente.</li>
            </ul>
          </div>
          <div class="columna">
            <h3><ng-icon name="lucideEyeOff" size="20" strokeWidth="1.5" aria-hidden="true" />Lo que no se muestra</h3>
            <ul>
              <li>Los resultados internos de las comprobaciones de autenticidad.</li>
              <li>Cómo se combinan esas comprobaciones.</li>
              <li>Rostros y placas de otras personas: se difuminan.</li>
            </ul>
            <p class="ayuda">
              Si esos detalles fueran públicos, alguien podría usarlos para fabricar evidencias que parezcan reales.
              Mantenerlos reservados protege a quienes reportan de buena fe.
            </p>
          </div>
        </div>
        <p class="ayuda">«No verificable» no es una acusación: significa que la evidencia no alcanzó para comprobarla.</p>
      </section>

      <section aria-labelledby="titulo-datos" data-testid="tus-datos">
        <h2 id="titulo-datos">Tus datos</h2>
        @switch (catalogo.estadoAviso()) {
          @case ('listo') {
            @if (catalogo.aviso(); as aviso) {
              <article class="aviso" data-testid="aviso-legal">
                <h3 data-testid="aviso-titulo">{{ aviso.titulo }}</h3>
                <dl>
                  <div><dt>Versión</dt><dd class="mono" data-testid="aviso-version">{{ aviso.version }}</dd></div>
                  <div><dt>Vigente desde</dt><dd>{{ fecha(aviso.vigente_desde) }}</dd></div>
                  @if (aviso.sha256) {
                    <div><dt>Huella del texto</dt><dd><qx-hash [valor]="aviso.sha256" etiqueta="huella del aviso" /></dd></div>
                  }
                </dl>
                <p class="ayuda">La huella permite comprobar que el aviso que aceptas al reportar es exactamente este texto.</p>
                <details data-testid="aviso-detalle">
                  <summary>Leer el aviso completo</summary>
                  <qx-markdown [contenido]="aviso.contenido_md" />
                </details>
              </article>
            } @else {
              <p>No hay un aviso de tratamiento de datos vigente publicado.</p>
            }
          }
          @case ('cargando') {
            <div aria-busy="true"><qx-esqueleto [lineas]="3" /></div>
          }
          @case ('inicial') {
            <div aria-busy="true"><qx-esqueleto [lineas]="3" /></div>
          }
          @default {
            <p data-testid="aviso-no-disponible">No pudimos cargar el aviso de tratamiento de datos. Lo verás completo antes de enviar tu primer reporte.</p>
          }
        }
        <h3>Tus derechos</h3>
        <p>Según la Ley 1581 de 2012 y el aviso vigente, puedes:</p>
        <ul class="derechos">
          <li>Conocer los datos que se tratan sobre ti.</li>
          <li>Actualizarlos y rectificarlos.</li>
          <li>Pedir que se supriman.</li>
          <li>Revocar la autorización que diste.</li>
        </ul>
        <p class="ayuda">Para ejercerlos, escribe al canal de atención del organismo de tránsito.</p>
      </section>

      <section aria-labelledby="titulo-verificar" data-testid="como-verificar">
        <h2 id="titulo-verificar">Cómo verificar un expediente</h2>
        <ol class="pasos-verificar">
          <li>Busca el número de expediente o escanea su código QR.</li>
          <li>Ábrelo en la página de verificación pública.</li>
          <li>Revisa que la cadena de custodia esté íntegra: cada evento enlazado, con su sello de tiempo y su firma.</li>
        </ol>
        <a class="cta" routerLink="/verificar" data-testid="lnk-verificar-expediente">
          Verificar un expediente <ng-icon name="lucideArrowRight" size="20" strokeWidth="1.5" aria-hidden="true" />
        </a>
      </section>
    </div>
  `,
  styles: `
    :host { display: block; }
    h1, h2, h3, h4, p { margin: 0; }
    section { margin-top: var(--qx-space-7); }
    h2 { margin-bottom: var(--qx-space-2); }
    h3 { display: flex; align-items: center; gap: var(--qx-space-2); font-size: var(--qx-size-body); line-height: var(--qx-lh-body); }
    .volver, .cta { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); }
    .intro { margin-top: var(--qx-space-2); }
    .ayuda { font-size: var(--qx-size-sm); color: var(--qx-text-muted); margin-top: var(--qx-space-2); }
    .pista { position: relative; display: flex; justify-content: space-between; margin-block: var(--qx-space-4); overflow-x: auto; }
    .pista::before { content: ''; position: absolute; left: 22px; right: 22px; top: 21px; border-top: 1.5px solid var(--qx-border); }
    .punto {
      position: relative; display: flex; flex-direction: column; align-items: center; gap: var(--qx-space-1);
      min-width: var(--qx-tap-min); min-height: var(--qx-tap-min); padding: 0; border: 0; background: none; color: var(--qx-text-muted); cursor: pointer;
    }
    .bolita {
      display: grid; place-items: center; width: 44px; height: 44px; border-radius: 50%; box-sizing: border-box;
      border: 1.5px solid var(--qx-border); background: var(--qx-bg); font-weight: var(--qx-weight-bold); transition: background-color 150ms, color 150ms;
    }
    .punto.hecho .bolita { border-color: var(--qx-text-link); color: var(--qx-text-link); }
    .punto[aria-selected='true'] .bolita { background: var(--qx-text-link); border-color: var(--qx-text-link); color: var(--qx-bg); }
    .punto[aria-selected='true'] { color: var(--qx-text); }
    .rotulo { display: none; font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    .panel { padding: var(--qx-space-5); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); touch-action: pan-y; }
    .panel h3 { font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); margin-block: var(--qx-space-1) var(--qx-space-2); }
    .panel h4 { margin-top: var(--qx-space-4); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .panel ul { margin: var(--qx-space-1) 0 0; padding-left: var(--qx-space-5); }
    .contador { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .navegacion { display: flex; justify-content: space-between; gap: var(--qx-space-3); margin-top: var(--qx-space-5); }
    .quien { display: grid; gap: var(--qx-space-5); }
    .patron { width: min(220px, 60vw); margin-inline: auto; }
    .tarjetas { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--qx-space-3); }
    .tarjetas li, .columna, .aviso { padding: var(--qx-space-4); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
    .tarjetas p { margin-top: var(--qx-space-1); }
    .columnas { display: grid; gap: var(--qx-space-3); }
    .columna ul, .derechos, .pasos-verificar { margin: var(--qx-space-2) 0 0; padding-left: var(--qx-space-5); display: grid; gap: var(--qx-space-2); }
    .estados { display: flex; flex-wrap: wrap; gap: var(--qx-space-1); margin-top: var(--qx-space-1); }
    .estado { display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px 2px 6px; border-radius: var(--qx-radius-pill); background: var(--qx-neutral-bg); color: var(--qx-text-body); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    .punto { width: 6px; height: 6px; border-radius: 50%; background: var(--qx-neutral-fill); }
    [data-tono='info'] .punto { background: var(--qx-info-fill); }
    [data-tono='warning'] .punto { background: var(--qx-warning-fill); }
    [data-tono='success'] .punto { background: var(--qx-success-fill); }
    [data-tono='danger'] .punto { background: var(--qx-danger-fill); }
    .aviso { margin-bottom: var(--qx-space-5); }
    dl { display: grid; gap: var(--qx-space-2); margin: var(--qx-space-3) 0 0; }
    dt { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    dd { margin: 0; }
    .mono { font-family: var(--qx-font-mono); }
    details { margin-top: var(--qx-space-4); }
    summary { display: flex; align-items: center; min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); color: var(--qx-text-link); cursor: pointer; }
    section > h3 { margin-top: var(--qx-space-3); }
    .cta { gap: var(--qx-space-2); margin-top: var(--qx-space-4); }
    @media (min-width: 640px) {
      .rotulo { display: block; }
      .columnas { grid-template-columns: 1fr 1fr; }
      .quien { grid-template-columns: 200px 1fr; align-items: center; }
      dl div { display: grid; grid-template-columns: 10rem 1fr; }
    }
  `,
})
export class TransparenciaComponent {
  protected readonly catalogo = inject(CatalogoService);

  protected readonly pasos = RECORRIDO;
  protected readonly estados = ESTADOS_VISIBLES.map((e) => presentarEstado(e));
  protected readonly actual = signal(0);
  protected readonly paso = computed(() => RECORRIDO[this.actual()] ?? RECORRIDO[0]!);
  protected inicioX: number | null = null;

  private readonly tabs = viewChildren('tab', { read: ElementRef });

  constructor() {
    void this.catalogo.cargarAviso();
  }

  protected ir(indice: number, enfocar = false): void {
    const destino = Math.max(0, Math.min(RECORRIDO.length - 1, indice));
    this.actual.set(destino);
    if (enfocar) (this.tabs()[destino]?.nativeElement as HTMLElement | undefined)?.focus();
  }

  /** Patrón de pestañas WAI-ARIA: flechas, Inicio y Fin mueven la selección y el foco. */
  protected alTeclear(evento: KeyboardEvent, indice: number): void {
    const destinos: Readonly<Record<string, number>> = {
      ArrowRight: indice + 1,
      ArrowDown: indice + 1,
      ArrowLeft: indice - 1,
      ArrowUp: indice - 1,
      Home: 0,
      End: RECORRIDO.length - 1,
    };
    const destino = destinos[evento.key];
    if (destino === undefined) return;
    evento.preventDefault();
    this.ir(destino, true);
  }

  protected alSoltar(x: number): void {
    if (this.inicioX === null) return;
    const delta = x - this.inicioX;
    this.inicioX = null;
    if (Math.abs(delta) < 48) return;
    this.ir(this.actual() + (delta < 0 ? 1 : -1));
  }

  protected fecha(valor: string): string {
    return FECHA.format(new Date(valor));
  }
}
