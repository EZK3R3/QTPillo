import { ChangeDetectionStrategy, Component, ElementRef, computed, signal, viewChildren } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideCamera,
  lucideChevronLeft,
  lucideChevronRight,
  lucideEyeOff,
  lucideFingerprint,
  lucideHourglass,
  lucideInbox,
  lucideQrCode,
  lucideScanEye,
  lucideSparkles,
  lucideUserCheck,
} from '@ng-icons/lucide';

export interface PasoRecorrido {
  readonly id: string;
  readonly corto: string;
  readonly titulo: string;
  readonly texto: string;
  readonly registro: readonly string[];
  readonly icono: string;
}

/**
 * El recorrido traduce el flujo de extremo a extremo de docs/arquitectura/arquitectura.md §4 a lenguaje
 * ciudadano. Explica QUÉ se hace y POR QUÉ, nunca CÓMO decide el análisis de autenticidad por dentro.
 */
export const RECORRIDO: readonly PasoRecorrido[] = [
  {
    id: 'captura',
    corto: 'Captura',
    titulo: 'Tomas la foto en vivo',
    texto: 'La app abre la cámara y la foto se toma en ese momento: no hay opción de elegir imágenes guardadas. Tocas el vehículo para indicar a cuál te refieres.',
    registro: ['La ubicación y la precisión que reporta tu teléfono.', 'La hora de captura del dispositivo. La hora oficial de recepción la fija el servidor.'],
    icono: 'lucideCamera',
  },
  {
    id: 'huella',
    corto: 'Huella',
    titulo: 'Tu teléfono le saca una huella a cada foto',
    texto: 'Antes de enviarla se calcula una huella digital (SHA-256) de cada imagen. Funciona como una firma: si la foto cambiara aunque fuera un punto, la huella sería otra.',
    registro: ['La huella de cada foto, calculada en tu dispositivo.'],
    icono: 'lucideFingerprint',
  },
  {
    id: 'recepcion',
    corto: 'Recepción',
    titulo: 'La evidencia llega y se comprueba',
    texto: 'Al recibir tu reporte volvemos a calcular la huella y la comparamos con la de tu teléfono. La foto original se guarda en un espacio donde no se puede reemplazar ni editar.',
    registro: ['El primer eslabón de la cadena de custodia: qué llegó y cuándo, sin datos personales.'],
    icono: 'lucideInbox',
  },
  {
    id: 'terceros',
    corto: 'Terceros',
    titulo: 'Protegemos a otras personas',
    texto: 'Un proceso automático difumina los rostros y las placas de terceros. Quien revisa tu reporte trabaja con esa versión difuminada; el original no se toca.',
    registro: ['La versión difuminada, enlazada al original en la cadena de custodia.'],
    icono: 'lucideEyeOff',
  },
  {
    id: 'autenticidad',
    corto: 'Autenticidad',
    titulo: 'Revisamos que la foto sea auténtica',
    texto: 'Varias comprobaciones automáticas ayudan a detectar imágenes alteradas o que no corresponden a una captura real. No publicamos cómo funcionan por dentro: si lo hiciéramos, alguien podría estudiarlas para engañar al sistema.',
    registro: ['El resultado queda disponible solo para el equipo de validación.'],
    icono: 'lucideScanEye',
  },
  {
    id: 'propuesta',
    corto: 'Propuesta IA',
    titulo: 'La IA propone un código oficial',
    texto: 'Con la imagen difuminada, la inteligencia artificial sugiere qué infracción podría ser, usando solo los códigos oficiales de la Resolución 3027 de 2010, y explica por qué. Es una propuesta: no aprueba ni sanciona.',
    registro: ['La propuesta y su explicación, identificadas con el modelo que las generó.'],
    icono: 'lucideSparkles',
  },
  {
    id: 'decision',
    corto: 'Decisión',
    titulo: 'Una persona revisa antes de aprobar',
    texto: 'Si la evidencia se pudo comprobar, una persona del equipo de validación, distinta de quien reporta, revisa la evidencia y la propuesta. Aprueba, rechaza o pide un nuevo análisis, y siempre deja escrito el motivo. Ninguna infracción se aprueba sin esa revisión.',
    registro: ['La decisión, quién la tomó en su rol y el motivo.'],
    icono: 'lucideUserCheck',
  },
  {
    id: 'verificacion',
    corto: 'Verificación',
    titulo: 'Cualquiera puede verificar el expediente',
    texto: 'Tu reporte recibe su número de expediente y su código QR en cuanto llega. Con ellos cualquier persona comprueba, esté o no decidido el reporte, que la evidencia no se alteró, sin ver datos personales. La cadena se refuerza con un sello de tiempo y una firma digital.',
    registro: ['El sello de tiempo y la firma de la cadena de custodia.'],
    icono: 'lucideQrCode',
  },
  {
    id: 'retencion',
    corto: 'Retención',
    titulo: 'Los datos no se guardan para siempre',
    texto: 'Las fotos originales y el expediente se eliminan o se anonimizan cuando se cumplen los plazos del aviso de tratamiento de datos. Las huellas se conservan, sin datos personales, para que la verificación siga funcionando.',
    registro: ['Un evento de retención con la huella de lo que se borró.'],
    icono: 'lucideHourglass',
  },
];

/**
 * «Qué pasa con tu foto»: los nueve pasos como pestañas WAI-ARIA (`role="tab"`, flechas, Inicio y Fin) sobre una barra
 * de progreso con el trazo redondo de la marca. En el móvil las fichas se desplazan de lado (la activa se centra sola);
 * cada paso muestra su ícono, qué pasa y qué queda registrado, y se recorre también con «Anterior»/«Siguiente» o
 * deslizando el panel. La tarjeta entra con un desplazamiento suave al cambiar de paso (sin movimiento reducido).
 */
@Component({
  selector: 'qx-recorrido-foto',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [
    provideIcons({
      lucideCamera,
      lucideChevronLeft,
      lucideChevronRight,
      lucideEyeOff,
      lucideFingerprint,
      lucideHourglass,
      lucideInbox,
      lucideQrCode,
      lucideScanEye,
      lucideSparkles,
      lucideUserCheck,
    }),
  ],
  template: `
    <div class="progreso" aria-hidden="true"><span class="relleno" [style.width.%]="avance()"></span></div>
    <div class="fichas" role="tablist" aria-label="Pasos del recorrido">
      @for (p of pasos; track p.id; let i = $index) {
        <button
          #tab
          type="button"
          role="tab"
          class="ficha"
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
          <span class="numero" aria-hidden="true">{{ i + 1 }}</span>
          <span class="rotulo" aria-hidden="true">{{ p.corto }}</span>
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
      @for (p of [paso()]; track p.id) {
        <div class="contenido">
          <div class="encabezado">
            <span class="icono" aria-hidden="true" [attr.data-icono]="p.icono"><ng-icon [name]="p.icono" size="26" strokeWidth="1.5" /></span>
            <div>
              <p class="contador">Paso {{ actual() + 1 }} de {{ pasos.length }}</p>
              <h3>{{ p.titulo }}</h3>
            </div>
          </div>
          <p class="texto">{{ p.texto }}</p>
          <h4>Qué queda registrado</h4>
          <ul class="registro">
            @for (r of p.registro; track r) {
              <li>{{ r }}</li>
            }
          </ul>
        </div>
      }
      <div class="navegacion">
        <button type="button" class="nav anterior" data-testid="btn-paso-anterior" [disabled]="actual() === 0" (click)="ir(actual() - 1)">
          <ng-icon name="lucideChevronLeft" size="20" strokeWidth="1.75" aria-hidden="true" />Anterior
        </button>
        <button
          type="button"
          class="nav siguiente"
          data-testid="btn-paso-siguiente"
          [disabled]="actual() === pasos.length - 1"
          (click)="ir(actual() + 1)"
        >
          Siguiente<ng-icon name="lucideChevronRight" size="20" strokeWidth="1.75" aria-hidden="true" />
        </button>
      </div>
    </div>
  `,
  styles: `
    :host { display: block; }
    h3, h4, p { margin: 0; }
    .progreso { height: 6px; margin-block: var(--qx-space-4) var(--qx-space-3); border-radius: 6px; background: var(--qx-bg-sunken); overflow: hidden; }
    .relleno { display: block; height: 100%; border-radius: 6px; background: var(--qx-text-link); transition: width 280ms ease-out; }
    .fichas { display: flex; gap: var(--qx-space-2); overflow-x: auto; padding: 4px 2px var(--qx-space-2); scroll-snap-type: x proximity; scrollbar-width: thin; }
    @media (min-width: 768px) { .fichas { flex-wrap: wrap; overflow: visible; } }
    .ficha {
      flex: none; display: inline-flex; align-items: center; gap: var(--qx-space-2); min-height: var(--qx-tap-min);
      padding: 0 var(--qx-space-3) 0 6px; border: 1.5px solid var(--qx-border-soft); border-radius: var(--qx-radius-pill);
      background: var(--qx-bg); color: var(--qx-text-body); font: inherit; font-weight: var(--qx-weight-bold); cursor: pointer;
      scroll-snap-align: center; transition: background-color 160ms, border-color 160ms, color 160ms;
    }
    .ficha:hover { border-color: var(--qx-text-link); }
    .numero {
      display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%;
      background: var(--qx-bg-subtle); color: var(--qx-text-muted); font-size: var(--qx-size-sm);
    }
    .ficha.hecho { border-color: color-mix(in srgb, var(--qx-text-link) 45%, transparent); }
    .ficha.hecho .numero { background: color-mix(in srgb, var(--qx-text-link) 14%, transparent); color: var(--qx-text-link); }
    .ficha[aria-selected='true'] { border-color: var(--qx-btn-bg); background: var(--qx-btn-bg); color: var(--qx-btn-fg); }
    .ficha[aria-selected='true'] .numero { background: var(--qx-text-link); color: var(--qx-white); }
    .panel { margin-top: var(--qx-space-2); padding: var(--qx-space-5); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); background: var(--qx-bg-subtle); touch-action: pan-y; }
    .encabezado { display: flex; align-items: center; gap: var(--qx-space-3); }
    .icono {
      flex: none; display: grid; place-items: center; width: 52px; height: 52px; border-radius: 50%; color: var(--qx-text-link);
      background: var(--qx-bg); box-shadow: inset 0 0 0 2px var(--qx-text-link);
    }
    .contador { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    h3 { font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    .texto { margin-top: var(--qx-space-3); }
    h4 { margin-top: var(--qx-space-4); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .registro { display: grid; gap: var(--qx-space-1); margin: var(--qx-space-2) 0 0; padding: 0; list-style: none; }
    /* Viñeta con el trazo corto y redondo del símbolo */
    .registro li { position: relative; padding-left: var(--qx-space-5); }
    .registro li::before { content: ''; position: absolute; left: 2px; top: 0.72em; width: 10px; height: 3px; border-radius: 3px; background: var(--qx-text-link); }
    .navegacion { display: flex; justify-content: space-between; gap: var(--qx-space-3); margin-top: var(--qx-space-5); }
    .nav {
      display: inline-flex; align-items: center; gap: var(--qx-space-1); min-height: var(--qx-tap-min); padding: 0 var(--qx-space-4);
      border: 1.5px solid var(--qx-text-link); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text-link);
      font: inherit; font-weight: var(--qx-weight-bold); cursor: pointer;
    }
    .nav.anterior { border-color: transparent; background: none; color: var(--qx-text-body); }
    .nav:disabled { opacity: 0.45; cursor: not-allowed; }
    @media (prefers-reduced-motion: no-preference) {
      .contenido { animation: entrar 260ms ease-out; }
    }
    @keyframes entrar { from { transform: translateX(14px); } to { transform: none; } }
  `,
})
export class RecorridoFotoComponent {
  protected readonly pasos = RECORRIDO;
  protected readonly actual = signal(0);
  protected readonly paso = computed(() => RECORRIDO[this.actual()] ?? RECORRIDO[0]!);
  /** Porcentaje de la barra: el paso actual incluido. */
  protected readonly avance = computed(() => Math.round(((this.actual() + 1) / RECORRIDO.length) * 1000) / 10);
  protected inicioX: number | null = null;

  private readonly tabs = viewChildren('tab', { read: ElementRef });

  protected ir(indice: number, enfocar = false): void {
    const destino = Math.max(0, Math.min(RECORRIDO.length - 1, indice));
    this.actual.set(destino);
    const tab = this.tabs()[destino]?.nativeElement as HTMLElement | undefined;
    if (enfocar) tab?.focus();
    // La ficha activa queda a la vista en la fila desplazable, sin mover la página.
    tab?.scrollIntoView?.({ block: 'nearest', inline: 'center', behavior: 'smooth' });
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
}
