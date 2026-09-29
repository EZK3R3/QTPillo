import { ChangeDetectionStrategy, Component, computed } from '@angular/core';

import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import {
  ARISTAS_DIAGRAMA,
  type AristaDiagrama,
  FRONTERAS_DIAGRAMA,
  type IdFrontera,
  LEYENDA_DIAGRAMA,
  NODOS_DIAGRAMA,
  type NodoDiagrama,
  NOTA_DIAGRAMA_GENERAL,
  RESUMEN_DIAGRAMA,
} from './simulacion-diagrama.logica';
import { NOTA_VIGENCIA_PIPELINE, PASOS_PIPELINE } from './simulacion-pipeline.logica';
import { SeccionAdminComponent } from './seccion-admin.component';

/** Caja del SVG con su centro ya resuelto (evita repetir la mitad en la plantilla). */
interface Caja {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly cx: number;
  readonly cy: number;
}

const caja = (x: number, y: number, w: number, h: number): Caja => ({ x, y, w, h, cx: x + w / 2, cy: y + h / 2 });

/**
 * Geometría del diagrama (lenguaje Archify: áreas de frontera con cajas y flechas, autoría propia adaptada a la
 * marca QTPillo). Vive en el componente porque es presentación; el contenido y las relaciones salen de
 * `simulacion-diagrama.logica.ts`. Flujo de izquierda a derecha con las etapas del análisis en serpentina.
 */
const REGIONES: Readonly<Record<IdFrontera, Caja>> = {
  origen: caja(16, 52, 168, 444),
  ingesta: caja(200, 52, 196, 444),
  analisis: caja(412, 52, 600, 444),
  'decision-cierre': caja(1028, 52, 156, 444),
};

const CAJAS: Readonly<Record<string, Caja>> = {
  'ciudadano-pwa': caja(32, 220, 136, 72),
  'api-ingesta': caja(216, 150, 164, 64),
  'cola-base': caja(216, 300, 164, 64),
  worker: caja(432, 104, 266, 64),
  integridad: caja(726, 104, 266, 64),
  contexto: caja(432, 216, 266, 64),
  forense: caja(726, 216, 266, 64),
  escena: caja(432, 328, 266, 64),
  puntaje: caja(726, 328, 266, 64),
  'pixelguard-neurocnt': caja(432, 430, 560, 56),
  validador: caja(1044, 140, 124, 68),
  decision: caja(1044, 250, 124, 68),
  retencion: caja(1044, 360, 124, 68),
};

/** Conectores punteados de la anotación PixelGuard/NeuroCNT hacia las etapas que alimentan de señales. */
const CONECTORES_ANOTACION: Readonly<Record<string, string>> = {
  'pixelguard-neurocnt->forense': 'M 706 430 Q 726 340 726 248',
  'pixelguard-neurocnt->escena': 'M 530 430 L 530 392',
  'pixelguard-neurocnt->puntaje': 'M 850 430 L 850 392',
};

const VACIA: Caja = caja(0, 0, 0, 0);

/**
 * Simulación (E6.2): representación principal del pipeline general como diagrama de cajas y flechas (lenguaje
 * Archify adaptado a QTPillo), con su leyenda y el texto paso a paso como alternativa accesible colapsada.
 * Es presentacional y estática: no inyecta servicios, no consulta ni escribe la base y no muestra el recorrido de
 * un expediente. El SVG es inline (sin scripts en línea, sin `on*` ni fuentes externas) para heredar los tokens `--qx-*`,
 * el tema claro/oscuro y no requerir relajar la CSP de producción. La reserva operativa ya no vive en esta ruta.
 */
@Component({
  selector: 'qx-admin-simulacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeccionAdminComponent, AvisoComponent],
  template: `
    <qx-seccion-admin
      ruta="simulacion"
      titulo="Simulación"
      descripcion="Cómo funciona, en general, el análisis de un expediente: una explicación paso a paso, sin datos reales."
      frase="Explica las fases generales del análisis con sus comprobaciones."
      [cargando]="false"
      [vacio]="sinContenido()"
    >
      <div cabecera class="cabecera">
        <qx-aviso tono="info" titulo="Una explicación general, no un caso real" testid="aviso-pipeline-general">
          Esto muestra cómo funciona el pipeline en general, no el estado de un expediente ni un análisis en tiempo real.
        </qx-aviso>
        @if (sinContenido()) {
          <qx-aviso tono="danger" titulo="No pudimos mostrar la explicación" testid="aviso-pipeline-no-disponible">
            Informá el problema a administración. Podés seguir usando el resto del Backoffice con normalidad.
          </qx-aviso>
        }
      </div>

      <figure class="figura">
        <div class="envoltura-diagrama">
          <svg
            class="diagrama"
            data-testid="diagrama-pipeline"
            role="img"
            [attr.aria-label]="resumen()"
            viewBox="0 0 1200 520"
            preserveAspectRatio="xMidYMid meet"
            width="100%"
          >
            <title>{{ resumen() }}</title>
            <desc>{{ resumen() }}</desc>
            <defs>
              <marker id="flecha" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M 0 0 L 10 5 L 0 10 z" class="punta-flujo" />
              </marker>
              <marker id="flecha-aporte" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                <path d="M 0 0 L 10 5 L 0 10 z" class="punta-aporte" />
              </marker>
            </defs>

            @for (f of fronteras(); track f.id) {
              <g [attr.data-testid]="'frontera-' + f.id" class="frontera" [attr.data-patron]="f.id">
                <rect
                  [attr.x]="region(f.id).x"
                  [attr.y]="region(f.id).y"
                  [attr.width]="region(f.id).w"
                  [attr.height]="region(f.id).h"
                  rx="14"
                />
                @if (f.id === 'decision-cierre') {
                  <rect
                    class="doble"
                    [attr.x]="region(f.id).x + 5"
                    [attr.y]="region(f.id).y + 5"
                    [attr.width]="region(f.id).w - 10"
                    [attr.height]="region(f.id).h - 10"
                    rx="10"
                  />
                }
                <text class="titulo-frontera" [attr.x]="region(f.id).x + 14" [attr.y]="region(f.id).y + 24">
                  {{ f.titulo }}
                </text>
              </g>
            }

            @for (a of aristas(); track a.desde + '->' + a.hasta) {
              @if (a.punteada) {
                <path
                  [attr.data-testid]="'arista-' + a.desde + '-' + a.hasta"
                  class="aporte"
                  [attr.d]="ruta(a)"
                  marker-end="url(#flecha-aporte)"
                >
                  <title>{{ a.etiqueta }}</title>
                </path>
              } @else {
                <line
                  [attr.data-testid]="'arista-' + a.desde + '-' + a.hasta"
                  class="flujo"
                  [attr.x1]="anclas(a).x1"
                  [attr.y1]="anclas(a).y1"
                  [attr.x2]="anclas(a).x2"
                  [attr.y2]="anclas(a).y2"
                  marker-end="url(#flecha)"
                >
                  <title>{{ a.etiqueta }}</title>
                </line>
              }
            }

            @for (n of nodos(); track n.id) {
              <g [attr.data-testid]="'nodo-' + n.id" [attr.class]="'nodo ' + claseNodo(n)" tabindex="0">
                <title>{{ n.titulo }}. {{ n.detalle }}</title>
                <rect class="caja" [attr.x]="caja(n.id).x" [attr.y]="caja(n.id).y" [attr.width]="caja(n.id).w" [attr.height]="caja(n.id).h" rx="8" />
                <text class="texto-caja" [attr.x]="caja(n.id).cx" [attr.y]="baseTexto(n)" text-anchor="middle">
                  @for (linea of lineas(n); track $index) {
                    <tspan [attr.x]="caja(n.id).cx" [attr.dy]="$index === 0 ? 0 : 14">{{ linea }}</tspan>
                  }
                </text>
              </g>
            }
          </svg>
        </div>
        <figcaption class="leyenda" data-testid="leyenda-diagrama">
          <span class="leyenda-titulo">Leyenda</span>
          <ul>
            @for (l of leyenda(); track l.simbolo) {
              <li><strong>{{ l.simbolo }}</strong> = {{ l.significado }}</li>
            }
          </ul>
          <p class="nota">{{ notaDiagrama() }}</p>
        </figcaption>
      </figure>

      <details class="alternativa" data-testid="descripcion-textual-pipeline">
        <summary>Ver descripción textual paso a paso</summary>
        <ol class="pipeline" data-testid="guia-pipeline" aria-label="Fases generales del análisis">
          @for (p of pasos(); track p.id) {
            <li [attr.data-testid]="'paso-pipeline-' + p.id">
              <h3>{{ $index + 1 }}. {{ p.titulo }}</h3>
              <p>{{ p.queHace }}</p>
              <p class="limite">{{ p.queNoHace }}</p>
              @if (p.comprobaciones.length) {
                <details>
                  <summary>Qué se comprueba en esta fase</summary>
                  <ul>
                    @for (c of p.comprobaciones; track c) {
                      <li>{{ c }}</li>
                    }
                  </ul>
                </details>
              }
            </li>
          }
        </ol>
        <p class="nota">{{ notaVigencia() }}</p>
      </details>
    </qx-seccion-admin>
  `,
  styles: `
    .cabecera { display: grid; gap: var(--qx-space-3); }
    .figura { margin: 0; display: grid; gap: var(--qx-space-3); }
    .envoltura-diagrama { overflow-x: auto; }
    .diagrama { display: block; width: 100%; height: auto; min-width: 640px; }

    .frontera rect { fill: var(--qx-bg-subtle); stroke: var(--qx-border); stroke-width: 1.5; }
    .frontera[data-patron='origen'] rect { stroke-dasharray: none; }
    .frontera[data-patron='ingesta'] rect { stroke-dasharray: 9 6; }
    .frontera[data-patron='analisis'] rect { stroke-width: 2; stroke-dasharray: none; }
    .frontera[data-patron='decision-cierre'] rect { stroke-dasharray: none; }
    .frontera .doble { fill: none; }
    .titulo-frontera { fill: var(--qx-text-muted); font-family: var(--qx-font); font-size: 12px; font-weight: var(--qx-weight-bold); letter-spacing: 0.04em; }

    .nodo { outline: none; }
    .nodo .caja { fill: var(--qx-bg); stroke: var(--qx-border-soft); stroke-width: 1.5; }
    .nodo.actor .caja { fill: var(--qx-info-bg); stroke: var(--qx-info-fill); }
    .nodo.etapa .caja { stroke: var(--qx-border); }
    .nodo.anotacion .caja { fill: var(--qx-bg-sunken); stroke-dasharray: 6 4; }
    .nodo:focus-visible { outline: 2px solid var(--qx-text-link); outline-offset: 2px; }
    .texto-caja { fill: var(--qx-text); font-family: var(--qx-font); font-size: 12px; font-weight: var(--qx-weight-bold); }
    .nodo.anotacion .texto-caja { font-weight: var(--qx-weight-regular); }

    .flujo { fill: none; stroke: var(--qx-text-link); stroke-width: 2; }
    .aporte { fill: none; stroke: var(--qx-info-fill); stroke-width: 2; stroke-dasharray: 7 5; }
    .punta-flujo { fill: var(--qx-text-link); }
    .punta-aporte { fill: var(--qx-info-fill); }

    .leyenda { display: grid; gap: var(--qx-space-1); }
    .leyenda-titulo { color: var(--qx-text-muted); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    .leyenda ul { display: flex; flex-wrap: wrap; gap: var(--qx-space-1) var(--qx-space-4); margin: 0; padding: 0; list-style: none; }
    .leyenda li { color: var(--qx-text-body); font-size: var(--qx-size-sm); }
    .leyenda strong { color: var(--qx-text); }

    .alternativa > summary { cursor: pointer; color: var(--qx-text-link); font-size: var(--qx-size-sm); }
    .pipeline { list-style: none; margin: var(--qx-space-3) 0 0; padding: 0 0 0 var(--qx-space-4); border-left: 2px solid var(--qx-border-soft); display: grid; gap: var(--qx-space-4); }
    .pipeline li { position: relative; }
    .pipeline li::before {
      content: ''; position: absolute; left: calc(-1 * var(--qx-space-4) - 5px); top: 6px; width: 8px; height: 8px;
      border-radius: 50%; background: var(--qx-info-fill);
    }
    .pipeline h3 { margin: 0 0 var(--qx-space-1); font-size: var(--qx-size-h3); }
    .pipeline p { margin: 0; }
    .pipeline details > summary { cursor: pointer; color: var(--qx-text-link); font-size: var(--qx-size-sm); }
    .limite, .nota { color: var(--qx-text-muted); font-size: var(--qx-size-xs); }

    @media (max-width: 720px) {
      .diagrama { min-width: 640px; }
    }
  `,
})
export class AdminSimulacionComponent {
  protected readonly nodos = computed(() => NODOS_DIAGRAMA);
  protected readonly fronteras = computed(() => FRONTERAS_DIAGRAMA);
  protected readonly aristas = computed(() => ARISTAS_DIAGRAMA);
  protected readonly leyenda = computed(() => LEYENDA_DIAGRAMA);
  protected readonly pasos = computed(() => PASOS_PIPELINE);
  protected readonly notaVigencia = computed(() => NOTA_VIGENCIA_PIPELINE);
  protected readonly notaDiagrama = computed(() => NOTA_DIAGRAMA_GENERAL);
  protected readonly resumen = computed(() => RESUMEN_DIAGRAMA);
  protected readonly sinContenido = computed(() => NODOS_DIAGRAMA.length === 0);

  protected caja(id: string): Caja {
    return CAJAS[id] ?? VACIA;
  }

  protected region(id: IdFrontera): Caja {
    return REGIONES[id];
  }

  protected claseNodo(nodo: NodoDiagrama): string {
    if (nodo.anotacion) return 'anotacion';
    if (nodo.etapas) return 'etapa';
    if (nodo.actor) return 'actor';
    return 'proceso';
  }

  /** Envuelve el título en líneas que quepan en la caja (máximo dos, con elipsis si hace falta). */
  protected lineas(nodo: NodoDiagrama): readonly string[] {
    const ancho = this.caja(nodo.id).w;
    const maximo = Math.max(10, Math.floor(ancho / 6.4));
    const lineas: string[] = [];
    let actual = '';
    for (const palabra of nodo.titulo.split(' ')) {
      const candidato = actual ? `${actual} ${palabra}` : palabra;
      if (actual && candidato.length > maximo) {
        lineas.push(actual);
        actual = palabra;
      } else {
        actual = candidato;
      }
    }
    if (actual) lineas.push(actual);
    if (lineas.length <= 2) return lineas;
    return [lineas[0], `${lineas.slice(1).join(' ').slice(0, maximo - 1)}…`];
  }

  protected baseTexto(nodo: NodoDiagrama): number {
    return this.caja(nodo.id).cy + (this.lineas(nodo).length > 1 ? -3 : 4);
  }

  /** Puntos de anclaje de una flecha sólida: vertical/abajo si el destino está debajo; si no, derecha→izquierda. */
  protected anclas(arista: AristaDiagrama): { x1: number; y1: number; x2: number; y2: number } {
    const origen = this.caja(arista.desde);
    const destino = this.caja(arista.hasta);
    if (Math.abs(destino.cx - origen.cx) < 12 || destino.y > origen.y + origen.h - 4) {
      return { x1: origen.cx, y1: origen.y + origen.h, x2: destino.cx, y2: destino.y };
    }
    return { x1: origen.x + origen.w, y1: origen.cy, x2: destino.x, y2: destino.cy };
  }

  /** Trazado de un conector punteado (anotación) o, en su defecto, la recta entre anclajes. */
  protected ruta(arista: AristaDiagrama): string {
    const fija = CONECTORES_ANOTACION[`${arista.desde}->${arista.hasta}`];
    if (fija) return fija;
    const { x1, y1, x2, y2 } = this.anclas(arista);
    return `M ${x1} ${y1} L ${x2} ${y2}`;
  }
}
