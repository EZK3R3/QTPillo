import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, signal } from '@angular/core';

import { PreferenciasAccesibilidadService } from '../../../compartido/accesibilidad/preferencias-accesibilidad.service';
import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import candidate from './simulacion-candidate.json';
import {
  DESCRIPCION_DIAGRAMA,
  NODOS_DIAGRAMA,
  NOTA_DIAGRAMA_GENERAL,
  TITULO_DIAGRAMA,
} from './simulacion-diagrama.logica';
import {
  type AristaDeclarada,
  type RutaResultado,
  aristasDesdeCandidate,
  calcularRutaDirigidaMinima,
} from './simulacion-ruta.logica';
import { SeccionAdminComponent } from './seccion-admin.component';

/**
 * Simulación (E6.2): el SVG **auténtico** que genera Archify a partir de `simulacion-candidate.json`, con la
 * interacción de exploración reimplementada en Angular (NO el visor de Archify): un toque enfoca un objeto y
 * resalta su vecindad; dos toques trazan la ruta dirigida mínima o dicen que no hay ruta. El dibujo —cajas,
 * fronteras, rutas ortogonales y flechas— sigue sin autoría aquí: se integra el export depurado y solo se le
 * añaden atributos de interacción y accesibilidad.
 *
 * Sin scripts inline: solo eventos de plantilla (`(click)`, `(keydown)`, `(change)`), `signals`, clases `--qx-*` y
 * Web Animations (`animate()`) para el trazo breve. La CSP de producción queda intacta (`script-src 'self'`,
 * `font-src 'self'`, `img-src 'self'`). Los nodos son operables con teclado (Tab, Enter, Espacio) y hay una
 * selección textual equivalente (dos `select` nativos). El resultado vive en una región `role="status"`.
 *
 * La ruta la calcula `simulacion-ruta.logica.ts` (BFS dirigido, sin Angular); el candidate es la fuente de las
 * conexiones y de las etiquetas accesibles, y el SVG su espejo. Los aportes punteados (PixelGuard/NeuroCNT)
 * participan de la vecindad y de la ruta sin volverse sólidos. El trazo es finito (700 ms, una pasada), nunca
 * automático, cancelable y deshabilitado si la preferencia de movimiento reducido está activa.
 */
@Component({
  selector: 'qx-admin-simulacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SeccionAdminComponent, AvisoComponent],
  host: { '(document:keydown.escape)': 'limpiar()' },
  template: `
    <qx-seccion-admin
      ruta="simulacion"
      titulo="Simulación"
      descripcion="Cómo funciona, en general, el análisis de un expediente: una explicación interactiva, sin datos reales."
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
            role="group"
            [attr.aria-label]="titulo()"
            aria-describedby="qx-diagrama-desc"
            viewBox="0 0 1540 590"
            preserveAspectRatio="xMidYMid meet"
            width="100%"
          >
            <title id="qx-diagrama-titulo">Diagrama general del pipeline de análisis de QTPillo</title>
            <desc id="qx-diagrama-desc">{{ descripcionDiagrama() }}</desc>

            <defs>
              <marker id="qx-arch-arrowhead" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
                <polygon points="0 0, 10 3.5, 0 7" class="m-default" />
              </marker>
              <marker id="qx-arch-arrowhead-emphasis" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
                <polygon points="0 0, 10 3.5, 0 7" class="m-emphasis" />
              </marker>
              <marker id="qx-arch-arrowhead-security" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
                <polygon points="0 0, 10 3.5, 0 7" class="m-security" />
              </marker>
              <marker id="qx-arch-arrowhead-dashed" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
                <polygon points="0 0, 10 3.5, 0 7" class="m-dashed" />
              </marker>
              <pattern id="qx-arch-grid" width="40" height="40" patternUnits="userSpaceOnUse">
                <path d="M 40 0 L 0 0 0 40" class="c-grid" stroke-width="0.5" />
              </pattern>
            </defs>

            <rect width="100%" height="100%" fill="url(#qx-arch-grid)" />

            <rect data-graph-role="structural-frame" data-composition-frame-kind="region" data-composition-frame-id="0" data-testid="frontera-origen" data-composition-frame-label="Origen ciudadano" x="10" y="50" width="250" height="120" rx="12" class="c-region" stroke-width="1" />
            <rect data-graph-role="structural-frame" data-composition-frame-kind="region" data-composition-frame-id="1" data-testid="frontera-ingesta" data-composition-frame-label="Ingesta y cola" x="258" y="50" width="250" height="236" rx="12" class="c-region" stroke-width="1" />
            <rect data-graph-role="structural-frame" data-composition-frame-kind="region" data-composition-frame-id="2" data-testid="frontera-analisis" data-composition-frame-label="Análisis automático" x="506" y="50" width="746" height="468" rx="12" class="c-region" stroke-width="1" />
            <rect data-graph-role="structural-frame" data-composition-frame-kind="region" data-composition-frame-id="3" data-testid="frontera-decision-cierre" data-composition-frame-label="Decisión y cierre" x="1250" y="50" width="250" height="352" rx="12" class="c-region" stroke-width="1" />

            <g data-graph-role="automatic-crossover" style="--step:0">
              <path data-graph-role="automatic-crossover-underlay" d="M 230 115 L 288 115" fill="none" stroke="var(--mask)" stroke-width="5.8" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="ciudadano-pwa" data-edge-to="api-ingesta" data-edge-label="reporta" data-edge-key="0" data-edge-id="reporta" d="M 230 115 L 288 115" class="a-emphasis" stroke-width="1.8" marker-end="url(#qx-arch-arrowhead-emphasis)" [class.es-conexion-vecindad]="conexionVecindad('reporta')" [class.es-conexion-ruta]="conexionRuta('reporta')" [class.es-atenuado]="conexionAtenuada('reporta')" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:1">
              <path data-graph-role="automatic-crossover-underlay" d="M 383 150 L 383 196" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="api-ingesta" data-edge-to="cola-base" data-edge-label="encola" data-edge-key="1" data-edge-id="encola" d="M 383 150 L 383 196" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" [class.es-conexion-vecindad]="conexionVecindad('encola')" [class.es-conexion-ruta]="conexionRuta('encola')" [class.es-atenuado]="conexionAtenuada('encola')" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:2">
              <path data-graph-role="automatic-crossover-underlay" d="M 478 231 L 499 231 Q 507 231 507 223 L 507 123 Q 507 115 515 115 L 536 115" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="cola-base" data-edge-to="worker" data-edge-label="toma el trabajo" data-edge-key="2" data-edge-id="toma-trabajo" d="M 478 231 L 499 231 Q 507 231 507 223 L 507 123 Q 507 115 515 115 L 536 115" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" [class.es-conexion-vecindad]="conexionVecindad('toma-trabajo')" [class.es-conexion-ruta]="conexionRuta('toma-trabajo')" [class.es-atenuado]="conexionAtenuada('toma-trabajo')" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:3">
              <path data-graph-role="automatic-crossover-underlay" d="M 726 115 L 784 115" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="worker" data-edge-to="integridad" data-edge-label="verifica" data-edge-key="3" data-edge-id="verifica" d="M 726 115 L 784 115" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" [class.es-conexion-vecindad]="conexionVecindad('verifica')" [class.es-conexion-ruta]="conexionRuta('verifica')" [class.es-atenuado]="conexionAtenuada('verifica')" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:4">
              <path data-graph-role="automatic-crossover-underlay" d="M 879 150 L 879 196" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="integridad" data-edge-to="contexto" data-edge-label="continúa" data-edge-key="4" data-edge-id="c1" d="M 879 150 L 879 196" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" [class.es-conexion-vecindad]="conexionVecindad('c1')" [class.es-conexion-ruta]="conexionRuta('c1')" [class.es-atenuado]="conexionAtenuada('c1')" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:5">
              <path data-graph-role="automatic-crossover-underlay" d="M 784 224 L 726 224" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="contexto" data-edge-to="forense" data-edge-label="continúa" data-edge-key="5" data-edge-id="c2" d="M 784 224 L 726 224" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" [class.es-conexion-vecindad]="conexionVecindad('c2')" [class.es-conexion-ruta]="conexionRuta('c2')" [class.es-atenuado]="conexionAtenuada('c2')" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:6">
              <path data-graph-role="automatic-crossover-underlay" d="M 631 266 L 631 312" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="forense" data-edge-to="escena" data-edge-label="continúa" data-edge-key="6" data-edge-id="c3" d="M 631 266 L 631 312" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" [class.es-conexion-vecindad]="conexionVecindad('c3')" [class.es-conexion-ruta]="conexionRuta('c3')" [class.es-atenuado]="conexionAtenuada('c3')" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:7">
              <path data-graph-role="automatic-crossover-underlay" d="M 726 340 L 784 340" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="escena" data-edge-to="puntaje" data-edge-label="continúa" data-edge-key="7" data-edge-id="c4" d="M 726 340 L 784 340" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" [class.es-conexion-vecindad]="conexionVecindad('c4')" [class.es-conexion-ruta]="conexionRuta('c4')" [class.es-atenuado]="conexionAtenuada('c4')" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:8">
              <path data-graph-role="automatic-crossover-underlay" d="M 974 340 L 1119 340 Q 1127 340 1127 332 L 1127 123 Q 1127 115 1135 115 L 1280 115" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="puntaje" data-edge-to="validador" data-edge-label="entrega señales" data-edge-key="8" data-edge-id="entrega" d="M 974 340 L 1119 340 Q 1127 340 1127 332 L 1127 123 Q 1127 115 1135 115 L 1280 115" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" [class.es-conexion-vecindad]="conexionVecindad('entrega')" [class.es-conexion-ruta]="conexionRuta('entrega')" [class.es-atenuado]="conexionAtenuada('entrega')" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:9">
              <path data-graph-role="automatic-crossover-underlay" d="M 1375 150 L 1375 196" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="validador" data-edge-to="decision" data-edge-label="decide" data-edge-key="9" data-edge-id="decide" d="M 1375 150 L 1375 196" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" [class.es-conexion-vecindad]="conexionVecindad('decide')" [class.es-conexion-ruta]="conexionRuta('decide')" [class.es-atenuado]="conexionAtenuada('decide')" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:10">
              <path data-graph-role="automatic-crossover-underlay" d="M 1375 266 L 1375 312" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="decision" data-edge-to="retencion" data-edge-label="cierra" data-edge-key="10" data-edge-id="cierra" d="M 1375 266 L 1375 312" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" [class.es-conexion-vecindad]="conexionVecindad('cierra')" [class.es-conexion-ruta]="conexionRuta('cierra')" [class.es-atenuado]="conexionAtenuada('cierra')" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:11">
              <path data-graph-role="automatic-crossover-underlay" d="M 1127 498 L 1127 514 Q 1127 522 1119 522 L 520 522 Q 512 522 512 514 L 512 239 Q 512 231 520 231 L 536 231" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="pixelguard-neurocnt" data-edge-to="forense" data-edge-label="aporta señales" data-edge-key="11" data-edge-id="aporte-forense" d="M 1127 498 L 1127 514 Q 1127 522 1119 522 L 520 522 Q 512 522 512 514 L 512 239 Q 512 231 520 231 L 536 231" class="a-dashed" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead-dashed)" [class.es-conexion-vecindad]="conexionVecindad('aporte-forense')" [class.es-conexion-ruta]="conexionRuta('aporte-forense')" [class.es-atenuado]="conexionAtenuada('aporte-forense')" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:12">
              <path data-graph-role="automatic-crossover-underlay" d="M 1032 463 L 758 463 Q 750 463 750 455 L 750 362 Q 750 354 742 354 L 726 354" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="pixelguard-neurocnt" data-edge-to="escena" data-edge-label="aporta señales" data-edge-key="12" data-edge-id="aporte-escena" d="M 1032 463 L 758 463 Q 750 463 750 455 L 750 362 Q 750 354 742 354 L 726 354" class="a-dashed" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead-dashed)" [class.es-conexion-vecindad]="conexionVecindad('aporte-escena')" [class.es-conexion-ruta]="conexionRuta('aporte-escena')" [class.es-atenuado]="conexionAtenuada('aporte-escena')" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:13">
              <path data-graph-role="automatic-crossover-underlay" d="M 1127 428 L 1127 412 Q 1127 404 1119 404 L 1006 404 Q 998 404 998 396 L 998 362 Q 998 354 990 354 L 974 354" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="pixelguard-neurocnt" data-edge-to="puntaje" data-edge-label="aporta señales" data-edge-key="13" data-edge-id="aporte-puntaje" d="M 1127 428 L 1127 412 Q 1127 404 1119 404 L 1006 404 Q 998 404 998 396 L 998 362 Q 998 354 990 354 L 974 354" class="a-dashed" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead-dashed)" [class.es-conexion-vecindad]="conexionVecindad('aporte-puntaje')" [class.es-conexion-ruta]="conexionRuta('aporte-puntaje')" [class.es-atenuado]="conexionAtenuada('aporte-puntaje')" />
            </g>

            <g id="node-ciudadano-pwa" class="nodo-operable" data-testid="nodo-ciudadano-pwa" data-node-id="ciudadano-pwa" data-node-label="Ciudadano con la PWA" data-node-kind="frontend" data-node-sublabel="Reporta y sincroniza offline" data-node-context="Origen ciudadano" role="button" tabindex="0" [attr.aria-label]="etiquetaDe('ciudadano-pwa')" (click)="elegirObjeto('ciudadano-pwa')" (keydown)="alTecla($event, 'ciudadano-pwa')" [class.es-foco]="esFoco('ciudadano-pwa')" [class.es-vecino]="esVecino('ciudadano-pwa')" [class.es-extremo-origen]="esExtremoOrigen('ciudadano-pwa')" [class.es-extremo-destino]="esExtremoDestino('ciudadano-pwa')" [class.es-atenuado]="nodoAtenuado('ciudadano-pwa')">
              <title>Ciudadano con la PWA · Reporta y sincroniza offline · Origen ciudadano</title>
              <rect x="40" y="80" width="190" height="70" rx="6" class="c-mask" />
              <rect x="40" y="80" width="190" height="70" rx="6" class="c-frontend" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="person" class="semantic-sigil s-frontend" transform="translate(46 86) scale(0.6875)">
                <circle cx="8" cy="4.5" r="2.5" /><path d="M3 14v-2a5 5 0 0 1 10 0v2" />
              </g>
              <text data-node-label="" x="135" y="113" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Ciudadano con la PWA</text>
              <text x="135" y="129" class="t-muted" font-size="9" text-anchor="middle">Reporta y sincroniza offline</text>
              <rect class="zona-tactil" data-testid="zona-tactil-ciudadano-pwa" x="32" y="72" width="206" height="86" rx="6" />
            </g>
            <g id="node-api-ingesta" class="nodo-operable" data-testid="nodo-api-ingesta" data-node-id="api-ingesta" data-node-label="API e ingesta" data-node-kind="backend" data-node-sublabel="Recibe el aviso y abre el caso" data-node-context="Ingesta y cola" role="button" tabindex="0" [attr.aria-label]="etiquetaDe('api-ingesta')" (click)="elegirObjeto('api-ingesta')" (keydown)="alTecla($event, 'api-ingesta')" [class.es-foco]="esFoco('api-ingesta')" [class.es-vecino]="esVecino('api-ingesta')" [class.es-extremo-origen]="esExtremoOrigen('api-ingesta')" [class.es-extremo-destino]="esExtremoDestino('api-ingesta')" [class.es-atenuado]="nodoAtenuado('api-ingesta')">
              <title>API e ingesta · Recibe el aviso y abre el caso · Ingesta y cola</title>
              <rect x="288" y="80" width="190" height="70" rx="6" class="c-mask" />
              <rect x="288" y="80" width="190" height="70" rx="6" class="c-backend" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="backend" class="semantic-sigil s-backend" transform="translate(294 86) scale(0.6875)">
                <path d="M6 3 3 8l3 5M10 3l3 5-3 5" />
              </g>
              <text data-node-label="" x="383" y="113" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">API e ingesta</text>
              <text x="383" y="129" class="t-muted" font-size="9" text-anchor="middle">Recibe el aviso y abre el caso</text>
              <rect class="zona-tactil" data-testid="zona-tactil-api-ingesta" x="280" y="72" width="206" height="86" rx="6" />
            </g>
            <g id="node-cola-base" class="nodo-operable" data-testid="nodo-cola-base" data-node-id="cola-base" data-node-label="Cola y base de datos" data-node-kind="database" data-node-sublabel="Guarda y encola el análisis" data-node-context="Ingesta y cola" role="button" tabindex="0" [attr.aria-label]="etiquetaDe('cola-base')" (click)="elegirObjeto('cola-base')" (keydown)="alTecla($event, 'cola-base')" [class.es-foco]="esFoco('cola-base')" [class.es-vecino]="esVecino('cola-base')" [class.es-extremo-origen]="esExtremoOrigen('cola-base')" [class.es-extremo-destino]="esExtremoDestino('cola-base')" [class.es-atenuado]="nodoAtenuado('cola-base')">
              <title>Cola y base de datos · Guarda y encola el análisis · Ingesta y cola</title>
              <rect x="288" y="196" width="190" height="70" rx="6" class="c-mask" />
              <rect x="288" y="196" width="190" height="70" rx="6" class="c-database" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="database" class="semantic-sigil s-database" transform="translate(294 202) scale(0.6875)">
                <ellipse cx="8" cy="4" rx="5" ry="2" />
                <path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" />
              </g>
              <text data-node-label="" x="383" y="229" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Cola y base de datos</text>
              <text x="383" y="245" class="t-muted" font-size="9" text-anchor="middle">Guarda y encola el análisis</text>
              <rect class="zona-tactil" data-testid="zona-tactil-cola-base" x="280" y="188" width="206" height="86" rx="6" />
            </g>
            <g id="node-worker" class="nodo-operable" data-testid="nodo-worker" data-node-id="worker" data-node-label="Worker de análisis" data-node-kind="backend" data-node-sublabel="Ejecuta las etapas en orden" data-node-context="Análisis automático" role="button" tabindex="0" [attr.aria-label]="etiquetaDe('worker')" (click)="elegirObjeto('worker')" (keydown)="alTecla($event, 'worker')" [class.es-foco]="esFoco('worker')" [class.es-vecino]="esVecino('worker')" [class.es-extremo-origen]="esExtremoOrigen('worker')" [class.es-extremo-destino]="esExtremoDestino('worker')" [class.es-atenuado]="nodoAtenuado('worker')">
              <title>Worker de análisis · Ejecuta las etapas en orden · Análisis automático</title>
              <rect x="536" y="80" width="190" height="70" rx="6" class="c-mask" />
              <rect x="536" y="80" width="190" height="70" rx="6" class="c-backend" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="backend" class="semantic-sigil s-backend" transform="translate(542 86) scale(0.6875)">
                <path d="M6 3 3 8l3 5M10 3l3 5-3 5" />
              </g>
              <text data-node-label="" x="631" y="113" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Worker de análisis</text>
              <text x="631" y="129" class="t-muted" font-size="9" text-anchor="middle">Ejecuta las etapas en orden</text>
              <rect class="zona-tactil" data-testid="zona-tactil-worker" x="528" y="72" width="206" height="86" rx="6" />
            </g>
            <g id="node-integridad" class="nodo-operable" data-testid="nodo-integridad" data-node-id="integridad" data-node-label="Integridad de la foto" data-node-kind="backend" data-node-sublabel="Integridad · Metadatos" data-node-context="Análisis automático" role="button" tabindex="0" [attr.aria-label]="etiquetaDe('integridad')" (click)="elegirObjeto('integridad')" (keydown)="alTecla($event, 'integridad')" [class.es-foco]="esFoco('integridad')" [class.es-vecino]="esVecino('integridad')" [class.es-extremo-origen]="esExtremoOrigen('integridad')" [class.es-extremo-destino]="esExtremoDestino('integridad')" [class.es-atenuado]="nodoAtenuado('integridad')">
              <title>Integridad de la foto · Integridad · Metadatos · Análisis automático</title>
              <rect x="784" y="80" width="190" height="70" rx="6" class="c-mask" />
              <rect x="784" y="80" width="190" height="70" rx="6" class="c-backend" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="backend" class="semantic-sigil s-backend" transform="translate(790 86) scale(0.6875)">
                <path d="M6 3 3 8l3 5M10 3l3 5-3 5" />
              </g>
              <text data-node-label="" x="879" y="113" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Integridad de la foto</text>
              <text x="879" y="129" class="t-muted" font-size="9" text-anchor="middle">Integridad · Metadatos</text>
              <rect class="zona-tactil" data-testid="zona-tactil-integridad" x="776" y="72" width="206" height="86" rx="6" />
            </g>
            <g id="node-contexto" class="nodo-operable" data-testid="nodo-contexto" data-node-id="contexto" data-node-label="Momento y lugar" data-node-kind="backend" data-node-sublabel="Contexto geotemporal" data-node-context="Análisis automático" role="button" tabindex="0" [attr.aria-label]="etiquetaDe('contexto')" (click)="elegirObjeto('contexto')" (keydown)="alTecla($event, 'contexto')" [class.es-foco]="esFoco('contexto')" [class.es-vecino]="esVecino('contexto')" [class.es-extremo-origen]="esExtremoOrigen('contexto')" [class.es-extremo-destino]="esExtremoDestino('contexto')" [class.es-atenuado]="nodoAtenuado('contexto')">
              <title>Momento y lugar · Contexto geotemporal · Análisis automático</title>
              <rect x="784" y="196" width="190" height="70" rx="6" class="c-mask" />
              <rect x="784" y="196" width="190" height="70" rx="6" class="c-backend" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="backend" class="semantic-sigil s-backend" transform="translate(790 202) scale(0.6875)">
                <path d="M6 3 3 8l3 5M10 3l3 5-3 5" />
              </g>
              <text data-node-label="" x="879" y="229" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Momento y lugar</text>
              <text x="879" y="245" class="t-muted" font-size="9" text-anchor="middle">Contexto geotemporal</text>
              <rect class="zona-tactil" data-testid="zona-tactil-contexto" x="776" y="188" width="206" height="86" rx="6" />
            </g>
            <g id="node-forense" class="nodo-operable" data-testid="nodo-forense" data-node-id="forense" data-node-label="Manipulación o reuso" data-node-kind="backend" data-node-sublabel="Duplicados · IA · Empalme" data-node-context="Análisis automático" role="button" tabindex="0" [attr.aria-label]="etiquetaDe('forense')" (click)="elegirObjeto('forense')" (keydown)="alTecla($event, 'forense')" [class.es-foco]="esFoco('forense')" [class.es-vecino]="esVecino('forense')" [class.es-extremo-origen]="esExtremoOrigen('forense')" [class.es-extremo-destino]="esExtremoDestino('forense')" [class.es-atenuado]="nodoAtenuado('forense')">
              <title>Manipulación o reuso · Duplicados · IA · Empalme · Análisis automático</title>
              <rect x="536" y="196" width="190" height="70" rx="6" class="c-mask" />
              <rect x="536" y="196" width="190" height="70" rx="6" class="c-backend" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="backend" class="semantic-sigil s-backend" transform="translate(542 202) scale(0.6875)">
                <path d="M6 3 3 8l3 5M10 3l3 5-3 5" />
              </g>
              <text data-node-label="" x="631" y="229" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Manipulación o reuso</text>
              <text x="631" y="245" class="t-muted" font-size="9" text-anchor="middle">Duplicados · IA · Empalme</text>
              <rect class="zona-tactil" data-testid="zona-tactil-forense" x="528" y="188" width="206" height="86" rx="6" />
            </g>
            <g id="node-escena" class="nodo-operable" data-testid="nodo-escena" data-node-id="escena" data-node-label="Datos protegidos y escena" data-node-kind="backend" data-node-sublabel="Redacción · Placa · RUNT" data-node-context="Análisis automático" role="button" tabindex="0" [attr.aria-label]="etiquetaDe('escena')" (click)="elegirObjeto('escena')" (keydown)="alTecla($event, 'escena')" [class.es-foco]="esFoco('escena')" [class.es-vecino]="esVecino('escena')" [class.es-extremo-origen]="esExtremoOrigen('escena')" [class.es-extremo-destino]="esExtremoDestino('escena')" [class.es-atenuado]="nodoAtenuado('escena')">
              <title>Datos protegidos y escena · Redacción · Placa · RUNT · Análisis automático</title>
              <rect x="536" y="312" width="190" height="70" rx="6" class="c-mask" />
              <rect x="536" y="312" width="190" height="70" rx="6" class="c-backend" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="backend" class="semantic-sigil s-backend" transform="translate(542 318) scale(0.6875)">
                <path d="M6 3 3 8l3 5M10 3l3 5-3 5" />
              </g>
              <text data-node-label="" x="631" y="345" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Datos protegidos y escena</text>
              <text x="631" y="361" class="t-muted" font-size="9" text-anchor="middle">Redacción · Placa · RUNT</text>
              <rect class="zona-tactil" data-testid="zona-tactil-escena" x="528" y="304" width="206" height="86" rx="6" />
            </g>
            <g id="node-puntaje" class="nodo-operable" data-testid="nodo-puntaje" data-node-id="puntaje" data-node-label="Puntaje explicable" data-node-kind="backend" data-node-sublabel="Señales ponderadas" data-node-context="Análisis automático" role="button" tabindex="0" [attr.aria-label]="etiquetaDe('puntaje')" (click)="elegirObjeto('puntaje')" (keydown)="alTecla($event, 'puntaje')" [class.es-foco]="esFoco('puntaje')" [class.es-vecino]="esVecino('puntaje')" [class.es-extremo-origen]="esExtremoOrigen('puntaje')" [class.es-extremo-destino]="esExtremoDestino('puntaje')" [class.es-atenuado]="nodoAtenuado('puntaje')">
              <title>Puntaje explicable · Señales ponderadas · Análisis automático</title>
              <rect x="784" y="312" width="190" height="70" rx="6" class="c-mask" />
              <rect x="784" y="312" width="190" height="70" rx="6" class="c-backend" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="backend" class="semantic-sigil s-backend" transform="translate(790 318) scale(0.6875)">
                <path d="M6 3 3 8l3 5M10 3l3 5-3 5" />
              </g>
              <text data-node-label="" x="879" y="345" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Puntaje explicable</text>
              <text x="879" y="361" class="t-muted" font-size="9" text-anchor="middle">Señales ponderadas</text>
              <rect class="zona-tactil" data-testid="zona-tactil-puntaje" x="776" y="304" width="206" height="86" rx="6" />
            </g>
            <g id="node-validador" class="nodo-operable" data-testid="nodo-validador" data-node-id="validador" data-node-label="Persona validadora" data-node-kind="external" data-node-sublabel="Revisa y decide con motivo" data-node-context="Decisión y cierre" role="button" tabindex="0" [attr.aria-label]="etiquetaDe('validador')" (click)="elegirObjeto('validador')" (keydown)="alTecla($event, 'validador')" [class.es-foco]="esFoco('validador')" [class.es-vecino]="esVecino('validador')" [class.es-extremo-origen]="esExtremoOrigen('validador')" [class.es-extremo-destino]="esExtremoDestino('validador')" [class.es-atenuado]="nodoAtenuado('validador')">
              <title>Persona validadora · Revisa y decide con motivo · Decisión y cierre</title>
              <rect x="1280" y="80" width="190" height="70" rx="6" class="c-mask" />
              <rect x="1280" y="80" width="190" height="70" rx="6" class="c-external" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="person" class="semantic-sigil s-external" transform="translate(1286 86) scale(0.6875)">
                <circle cx="8" cy="4.5" r="2.5" /><path d="M3 14v-2a5 5 0 0 1 10 0v2" />
              </g>
              <text data-node-label="" x="1375" y="113" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Persona validadora</text>
              <text x="1375" y="129" class="t-muted" font-size="9" text-anchor="middle">Revisa y decide con motivo</text>
              <rect class="zona-tactil" data-testid="zona-tactil-validador" x="1272" y="72" width="206" height="86" rx="6" />
            </g>
            <g id="node-decision" class="nodo-operable" data-testid="nodo-decision" data-node-id="decision" data-node-label="Decisión" data-node-kind="backend" data-node-sublabel="Aprueba, rechaza, devuelve" data-node-context="Decisión y cierre" role="button" tabindex="0" [attr.aria-label]="etiquetaDe('decision')" (click)="elegirObjeto('decision')" (keydown)="alTecla($event, 'decision')" [class.es-foco]="esFoco('decision')" [class.es-vecino]="esVecino('decision')" [class.es-extremo-origen]="esExtremoOrigen('decision')" [class.es-extremo-destino]="esExtremoDestino('decision')" [class.es-atenuado]="nodoAtenuado('decision')">
              <title>Decisión · Aprueba, rechaza, devuelve · Decisión y cierre</title>
              <rect x="1280" y="196" width="190" height="70" rx="6" class="c-mask" />
              <rect x="1280" y="196" width="190" height="70" rx="6" class="c-backend" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="backend" class="semantic-sigil s-backend" transform="translate(1286 202) scale(0.6875)">
                <path d="M6 3 3 8l3 5M10 3l3 5-3 5" />
              </g>
              <text data-node-label="" x="1375" y="229" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Decisión</text>
              <text x="1375" y="245" class="t-muted" font-size="9" text-anchor="middle">Aprueba, rechaza, devuelve</text>
              <rect class="zona-tactil" data-testid="zona-tactil-decision" x="1272" y="188" width="206" height="86" rx="6" />
            </g>
            <g id="node-retencion" class="nodo-operable" data-testid="nodo-retencion" data-node-id="retencion" data-node-label="Retención" data-node-kind="database" data-node-sublabel="Borra y anonimiza" data-node-context="Decisión y cierre" role="button" tabindex="0" [attr.aria-label]="etiquetaDe('retencion')" (click)="elegirObjeto('retencion')" (keydown)="alTecla($event, 'retencion')" [class.es-foco]="esFoco('retencion')" [class.es-vecino]="esVecino('retencion')" [class.es-extremo-origen]="esExtremoOrigen('retencion')" [class.es-extremo-destino]="esExtremoDestino('retencion')" [class.es-atenuado]="nodoAtenuado('retencion')">
              <title>Retención · Borra y anonimiza · Decisión y cierre</title>
              <rect x="1280" y="312" width="190" height="70" rx="6" class="c-mask" />
              <rect x="1280" y="312" width="190" height="70" rx="6" class="c-database" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="database" class="semantic-sigil s-database" transform="translate(1286 318) scale(0.6875)">
                <ellipse cx="8" cy="4" rx="5" ry="2" />
                <path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" />
              </g>
              <text data-node-label="" x="1375" y="345" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Retención</text>
              <text x="1375" y="361" class="t-muted" font-size="9" text-anchor="middle">Borra y anonimiza</text>
              <rect class="zona-tactil" data-testid="zona-tactil-retencion" x="1272" y="304" width="206" height="86" rx="6" />
            </g>
            <g id="node-pixelguard-neurocnt" class="nodo-operable" data-testid="nodo-pixelguard-neurocnt" data-node-id="pixelguard-neurocnt" data-node-label="PixelGuard · NeuroCNT" data-node-kind="external" data-node-sublabel="Aportan señales, no deciden" data-node-context="Análisis automático" role="button" tabindex="0" [attr.aria-label]="etiquetaDe('pixelguard-neurocnt')" (click)="elegirObjeto('pixelguard-neurocnt')" (keydown)="alTecla($event, 'pixelguard-neurocnt')" [class.es-foco]="esFoco('pixelguard-neurocnt')" [class.es-vecino]="esVecino('pixelguard-neurocnt')" [class.es-extremo-origen]="esExtremoOrigen('pixelguard-neurocnt')" [class.es-extremo-destino]="esExtremoDestino('pixelguard-neurocnt')" [class.es-atenuado]="nodoAtenuado('pixelguard-neurocnt')">
              <title>PixelGuard · NeuroCNT · Aportan señales, no deciden · Análisis automático</title>
              <rect x="1032" y="428" width="190" height="70" rx="6" class="c-mask" />
              <rect x="1032" y="428" width="190" height="70" rx="6" class="c-external" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="external" class="semantic-sigil s-external" transform="translate(1038 434) scale(0.6875)">
                <rect x="2.5" y="5" width="8.5" height="8" rx="1.5" />
                <path d="M8 2.5h5.5V8M13.5 2.5 7.5 8.5" />
              </g>
              <text data-node-label="" x="1127" y="461" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">PixelGuard · NeuroCNT</text>
              <text x="1127" y="477" class="t-muted" font-size="9" text-anchor="middle">Aportan señales, no deciden</text>
              <rect class="zona-tactil" data-testid="zona-tactil-pixelguard-neurocnt" x="1024" y="420" width="206" height="86" rx="6" />
            </g>

            <g data-edge-from="ciudadano-pwa" data-edge-to="api-ingesta" data-edge-label="reporta" data-edge-key="0" data-edge-id="reporta" [class.es-conexion-vecindad]="conexionVecindad('reporta')" [class.es-conexion-ruta]="conexionRuta('reporta')" [class.es-atenuado]="conexionAtenuada('reporta')">
              <rect x="237.2" y="95" width="43.6" height="14" rx="3" class="c-mask" />
              <text x="259" y="105" class="t-edge-emphasis" font-size="8" text-anchor="middle">reporta</text>
            </g>
            <g data-edge-from="api-ingesta" data-edge-to="cola-base" data-edge-label="encola" data-edge-key="1" data-edge-id="encola" [class.es-conexion-vecindad]="conexionVecindad('encola')" [class.es-conexion-ruta]="conexionRuta('encola')" [class.es-atenuado]="conexionAtenuada('encola')">
              <rect x="338.20000000000005" y="166" width="38.8" height="14" rx="3" class="c-mask" />
              <text x="357.6" y="176" class="t-edge-default" font-size="8" text-anchor="middle">encola</text>
            </g>
            <g data-edge-from="cola-base" data-edge-to="worker" data-edge-label="toma el trabajo" data-edge-key="2" data-edge-id="toma-trabajo" [class.es-conexion-vecindad]="conexionVecindad('toma-trabajo')" [class.es-conexion-ruta]="conexionRuta('toma-trabajo')" [class.es-atenuado]="conexionAtenuada('toma-trabajo')">
              <rect x="466" y="153" width="82" height="14" rx="3" class="c-mask" />
              <text x="507" y="163" class="t-edge-default" font-size="8" text-anchor="middle">toma el trabajo</text>
            </g>
            <g data-edge-from="worker" data-edge-to="integridad" data-edge-label="verifica" data-edge-key="3" data-edge-id="verifica" [class.es-conexion-vecindad]="conexionVecindad('verifica')" [class.es-conexion-ruta]="conexionRuta('verifica')" [class.es-atenuado]="conexionAtenuada('verifica')">
              <rect x="730.8" y="95" width="48.4" height="14" rx="3" class="c-mask" />
              <text x="755" y="105" class="t-edge-default" font-size="8" text-anchor="middle">verifica</text>
            </g>
            <g data-edge-from="integridad" data-edge-to="contexto" data-edge-label="continúa" data-edge-key="4" data-edge-id="c1" [class.es-conexion-vecindad]="conexionVecindad('c1')" [class.es-conexion-ruta]="conexionRuta('c1')" [class.es-atenuado]="conexionAtenuada('c1')">
              <rect x="824.5999999999999" y="166" width="48.4" height="14" rx="3" class="c-mask" />
              <text x="848.8" y="176" class="t-edge-default" font-size="8" text-anchor="middle">continúa</text>
            </g>
            <g data-edge-from="contexto" data-edge-to="forense" data-edge-label="continúa" data-edge-key="5" data-edge-id="c2" [class.es-conexion-vecindad]="conexionVecindad('c2')" [class.es-conexion-ruta]="conexionRuta('c2')" [class.es-atenuado]="conexionAtenuada('c2')">
              <rect x="730.8" y="204" width="48.4" height="14" rx="3" class="c-mask" />
              <text x="755" y="214" class="t-edge-default" font-size="8" text-anchor="middle">continúa</text>
            </g>
            <g data-edge-from="forense" data-edge-to="escena" data-edge-label="continúa" data-edge-key="6" data-edge-id="c3" [class.es-conexion-vecindad]="conexionVecindad('c3')" [class.es-conexion-ruta]="conexionRuta('c3')" [class.es-atenuado]="conexionAtenuada('c3')">
              <rect x="576.5999999999999" y="282" width="48.4" height="14" rx="3" class="c-mask" />
              <text x="600.8" y="292" class="t-edge-default" font-size="8" text-anchor="middle">continúa</text>
            </g>
            <g data-edge-from="escena" data-edge-to="puntaje" data-edge-label="continúa" data-edge-key="7" data-edge-id="c4" [class.es-conexion-vecindad]="conexionVecindad('c4')" [class.es-conexion-ruta]="conexionRuta('c4')" [class.es-atenuado]="conexionAtenuada('c4')">
              <rect x="730.8" y="320" width="48.4" height="14" rx="3" class="c-mask" />
              <text x="755" y="330" class="t-edge-default" font-size="8" text-anchor="middle">continúa</text>
            </g>
            <g data-edge-from="puntaje" data-edge-to="validador" data-edge-label="entrega señales" data-edge-key="8" data-edge-id="entrega" [class.es-conexion-vecindad]="conexionVecindad('entrega')" [class.es-conexion-ruta]="conexionRuta('entrega')" [class.es-atenuado]="conexionAtenuada('entrega')">
              <rect x="1086" y="207.5" width="82" height="14" rx="3" class="c-mask" />
              <text x="1127" y="217.5" class="t-edge-default" font-size="8" text-anchor="middle">entrega señales</text>
            </g>
            <g data-edge-from="validador" data-edge-to="decision" data-edge-label="decide" data-edge-key="9" data-edge-id="decide" [class.es-conexion-vecindad]="conexionVecindad('decide')" [class.es-conexion-ruta]="conexionRuta('decide')" [class.es-atenuado]="conexionAtenuada('decide')">
              <rect x="1330.1999999999998" y="166" width="38.8" height="14" rx="3" class="c-mask" />
              <text x="1349.6" y="176" class="t-edge-default" font-size="8" text-anchor="middle">decide</text>
            </g>
            <g data-edge-from="decision" data-edge-to="retencion" data-edge-label="cierra" data-edge-key="10" data-edge-id="cierra" [class.es-conexion-vecindad]="conexionVecindad('cierra')" [class.es-conexion-ruta]="conexionRuta('cierra')" [class.es-atenuado]="conexionAtenuada('cierra')">
              <rect x="1330.1999999999998" y="282" width="38.8" height="14" rx="3" class="c-mask" />
              <text x="1349.6" y="292" class="t-edge-default" font-size="8" text-anchor="middle">cierra</text>
            </g>
            <g data-edge-from="pixelguard-neurocnt" data-edge-to="forense" data-edge-label="aporta señales" data-edge-key="11" data-edge-id="aporte-forense" [class.es-conexion-vecindad]="conexionVecindad('aporte-forense')" [class.es-conexion-ruta]="conexionRuta('aporte-forense')" [class.es-atenuado]="conexionAtenuada('aporte-forense')">
              <rect x="780.9" y="502" width="77.2" height="14" rx="3" class="c-mask" />
              <text x="819.5" y="512" class="t-edge-dashed" font-size="8" text-anchor="middle">aporta señales</text>
            </g>
            <g data-edge-from="pixelguard-neurocnt" data-edge-to="escena" data-edge-label="aporta señales" data-edge-key="12" data-edge-id="aporte-escena" [class.es-conexion-vecindad]="conexionVecindad('aporte-escena')" [class.es-conexion-ruta]="conexionRuta('aporte-escena')" [class.es-atenuado]="conexionAtenuada('aporte-escena')">
              <rect x="711.4" y="388.5" width="77.2" height="14" rx="3" class="c-mask" />
              <text x="750" y="398.5" class="t-edge-dashed" font-size="8" text-anchor="middle">aporta señales</text>
            </g>
            <g data-edge-from="pixelguard-neurocnt" data-edge-to="puntaje" data-edge-label="aporta señales" data-edge-key="13" data-edge-id="aporte-puntaje" [class.es-conexion-vecindad]="conexionVecindad('aporte-puntaje')" [class.es-conexion-ruta]="conexionRuta('aporte-puntaje')" [class.es-atenuado]="conexionAtenuada('aporte-puntaje')">
              <rect x="1023.9" y="384" width="77.2" height="14" rx="3" class="c-mask" />
              <text x="1062.5" y="394" class="t-edge-dashed" font-size="8" text-anchor="middle">aporta señales</text>
            </g>

            <g data-graph-role="structural-frame-label" data-composition-frame-id="0" data-composition-frame-kind="region" data-composition-frame-label="Origen ciudadano">
              <rect data-graph-role="structural-frame-label-mask" x="14" y="59" width="105.38065476129032" height="17" rx="3" class="c-mask" />
              <text data-boundary-label="" x="18" y="72.93548487096774" class="t-cloud" font-size="9.935484870967741" font-weight="600">Origen ciudadano</text>
            </g>
            <g data-graph-role="structural-frame-label" data-composition-frame-id="1" data-composition-frame-kind="region" data-composition-frame-label="Ingesta y cola">
              <rect data-graph-role="structural-frame-label-mask" x="262" y="59" width="93.45807291612903" height="17" rx="3" class="c-mask" />
              <text data-boundary-label="" x="266" y="72.93548487096774" class="t-cloud" font-size="9.935484870967741" font-weight="600">Ingesta y cola</text>
            </g>
            <g data-graph-role="structural-frame-label" data-composition-frame-id="2" data-composition-frame-kind="region" data-composition-frame-label="Análisis automático">
              <rect data-graph-role="structural-frame-label-mask" x="510" y="59" width="123.26452752903225" height="17" rx="3" class="c-mask" />
              <text data-boundary-label="" x="514" y="72.93548487096774" class="t-cloud" font-size="9.935484870967741" font-weight="600">Análisis automático</text>
            </g>
            <g data-graph-role="structural-frame-label" data-composition-frame-id="3" data-composition-frame-kind="region" data-composition-frame-label="Decisión y cierre">
              <rect data-graph-role="structural-frame-label-mask" x="1254" y="59" width="111.34194568387096" height="17" rx="3" class="c-mask" />
              <text data-boundary-label="" x="1258" y="72.93548487096774" class="t-cloud" font-size="9.935484870967741" font-weight="600">Decisión y cierre</text>
            </g>

            <g data-legend="" data-testid="leyenda-diagrama">
              <text x="40" y="554" class="t-primary" font-size="12" font-weight="650">Leyenda</text>
              <g data-legend-semantic-kind="frontend" data-legend-x="40" data-legend-baseline="574" data-legend-width="83">
                <rect x="40" y="565" width="16" height="10" rx="2.5" class="c-frontend" stroke-width="1" />
                <text x="62" y="574" class="t-muted" font-size="10" font-weight="500">Frontend</text>
              </g>
              <g data-legend-semantic-kind="backend" data-legend-x="145" data-legend-baseline="574" data-legend-width="78">
                <rect x="145" y="565" width="16" height="10" rx="2.5" class="c-backend" stroke-width="1" />
                <text x="167" y="574" class="t-muted" font-size="10" font-weight="500">Backend</text>
              </g>
              <g data-legend-semantic-kind="database" data-legend-x="245" data-legend-baseline="574" data-legend-width="108">
                <rect x="245" y="565" width="16" height="10" rx="2.5" class="c-database" stroke-width="1" />
                <text x="267" y="574" class="t-muted" font-size="10" font-weight="500">Base de datos</text>
              </g>
              <g data-legend-semantic-kind="external" data-legend-x="375" data-legend-baseline="574" data-legend-width="78">
                <rect x="375" y="565" width="16" height="10" rx="2.5" class="c-external" stroke-width="1" />
                <text x="397" y="574" class="t-muted" font-size="10" font-weight="500">Externo</text>
              </g>
              <g data-legend-interaccion="vecindad" data-legend-x="520" data-legend-baseline="574">
                <rect x="520" y="565" width="16" height="10" rx="2.5" class="c-vecindad" stroke-width="1" />
                <text x="542" y="574" class="t-muted" font-size="10" font-weight="500">Vecindad</text>
              </g>
              <g data-legend-interaccion="ruta" data-legend-x="625" data-legend-baseline="574">
                <rect x="625" y="565" width="16" height="10" rx="2.5" class="c-ruta" stroke-width="1" />
                <text x="647" y="574" class="t-muted" font-size="10" font-weight="500">Ruta</text>
              </g>
              <g data-legend-interaccion="aporte" data-legend-x="705" data-legend-baseline="574">
                <rect x="705" y="565" width="16" height="10" rx="2.5" class="c-aporte" stroke-width="1" />
                <text x="727" y="574" class="t-muted" font-size="10" font-weight="500">Aporte punteado</text>
              </g>
            </g>
          </svg>
        </div>
        <figcaption class="nota">{{ notaGeneral() }}</figcaption>
      </figure>

      <div class="controles">
        <div class="fila-controles">
          <label class="campo">
            <span class="etiqueta">Objeto</span>
            <select data-testid="selector-textual-origen" (change)="elegirDesdeSelect($event, 'origen')">
              <option value="" [selected]="origenId() === null">Elegir objeto</option>
              @for (objeto of objetos; track objeto.id) {
                <option [value]="objeto.id" [selected]="objeto.id === origenId()">{{ objeto.etiqueta }}</option>
              }
            </select>
          </label>
          <label class="campo">
            <span class="etiqueta">Destino</span>
            <select data-testid="selector-textual-destino" [disabled]="origenId() === null" (change)="elegirDesdeSelect($event, 'destino')">
              <option value="" [selected]="destinoId() === null">Elegir destino</option>
              @for (objeto of objetos; track objeto.id) {
                <option [value]="objeto.id" [selected]="objeto.id === destinoId()">{{ objeto.etiqueta }}</option>
              }
            </select>
          </label>
          <button type="button" data-testid="btn-reproducir-trazo" [disabled]="trazoDeshabilitado()" [attr.title]="movimientoReducidoEfectivo() ? tituloTrazoDeshabilitado : null" (click)="reproducirTrazo()">
            {{ trazoEnCurso() ? 'Reproduciendo…' : 'Reproducir trazo' }}
          </button>
          <button type="button" data-testid="btn-limpiar-seleccion" (click)="limpiar()">Limpiar</button>
        </div>
        <div class="resultado" data-testid="resultado-ruta" role="status" aria-live="polite">{{ mensajeResultado() }}</div>
        <p class="regla" data-testid="regla-reinicio">{{ textoRegla }}</p>
        <p class="nota" data-testid="nota-significado">{{ textoNota }}</p>
      </div>
    </qx-seccion-admin>
  `,
  styles: `
    .cabecera { display: grid; gap: var(--qx-space-3); }
    .figura { margin: 0; display: grid; gap: var(--qx-space-3); }
    .envoltura-diagrama { overflow-x: auto; }
    .diagrama { display: block; width: 100%; height: auto; min-width: 640px; }
    .nota { margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }

    /*
     * Variables de tema del SVG de Archify remapeadas a los tokens de QTPillo. El SVG las consume en sus clases de
     * pintura (conservadas del export); aquí solo se sustituye su VALOR por el token, de modo que el diagrama sigue el
     * tema efectivo (claro, oscuro manual y alto contraste) y no fija ningún color literal.
     */
    .diagrama {
      --bg: var(--qx-bg);
      --grid: var(--qx-border-soft);
      --canvas-dot: var(--qx-border-soft);
      --text: var(--qx-text);
      --text-muted: var(--qx-text-muted);
      --text-dim: var(--qx-text-muted);
      --text-faint: var(--qx-text-muted);
      --panel: var(--qx-bg-subtle);
      --panel-border: var(--qx-border);
      --lane-fill: var(--qx-bg-subtle);
      --lane-stroke: var(--qx-border);
      --arrow: var(--qx-text-link);
      --arrow-emphasis: var(--qx-purple);
      --mask: var(--qx-bg);
      --frontend-fill: var(--qx-info-bg);
      --frontend-stroke: var(--qx-info-fill);
      --backend-fill: var(--qx-success-bg);
      --backend-stroke: var(--qx-success);
      --database-fill: var(--qx-bg-sunken);
      --database-stroke: var(--qx-info);
      --cloud-fill: var(--qx-warning-bg);
      --cloud-stroke: var(--qx-warning-fill);
      --security-fill: var(--qx-danger-bg);
      --security-stroke: var(--qx-danger-fill);
      --messagebus-fill: var(--qx-warning-bg);
      --messagebus-stroke: var(--qx-warning-fill);
      --external-fill: var(--qx-neutral-bg);
      --external-stroke: var(--qx-text-muted);
    }

    .diagrama text { font-family: var(--qx-font); }
    .c-grid { stroke: var(--grid); fill: none; }
    .c-mask { fill: var(--mask); stroke: none; }
    .c-frontend { fill: var(--frontend-fill); stroke: var(--frontend-stroke); }
    .c-backend { fill: var(--backend-fill); stroke: var(--backend-stroke); }
    .c-database { fill: var(--database-fill); stroke: var(--database-stroke); }
    .c-cloud { fill: var(--cloud-fill); stroke: var(--cloud-stroke); }
    .c-security { fill: var(--security-fill); stroke: var(--security-stroke); }
    .c-messagebus { fill: var(--messagebus-fill); stroke: var(--messagebus-stroke); }
    .c-external { fill: var(--external-fill); stroke: var(--external-stroke); }
    .c-region { fill: color-mix(in srgb, var(--qx-warning-fill) 7%, transparent); stroke: var(--qx-border); stroke-dasharray: 8, 4; }
    .c-vecindad { fill: var(--qx-info-bg); stroke: var(--qx-info); }
    .c-ruta { fill: var(--qx-purple); stroke: var(--qx-purple); }
    .c-aporte { fill: none; stroke: var(--database-stroke); stroke-dasharray: 4, 4; }

    .t-primary { fill: var(--text); }
    .t-muted { fill: var(--text-muted); }
    .t-dim { fill: var(--text-dim); }
    .t-cloud { fill: var(--cloud-stroke); }
    .t-edge-default { fill: var(--arrow); }
    .t-edge-emphasis { fill: var(--arrow-emphasis); }
    .t-edge-dashed { fill: var(--database-stroke); }

    .a-default { stroke: var(--arrow); fill: none; }
    .a-emphasis { stroke: var(--arrow-emphasis); fill: none; }
    .a-dashed { stroke: var(--database-stroke); fill: none; stroke-dasharray: 4, 4; }
    .m-default { fill: var(--arrow); }
    .m-emphasis { fill: var(--arrow-emphasis); }
    .m-dashed { fill: var(--database-stroke); }

    .semantic-sigil { fill: none; stroke: currentcolor; stroke-width: 1.35; stroke-linecap: round; stroke-linejoin: round; opacity: 0.76; }
    .semantic-sigil > * { vector-effect: non-scaling-stroke; }
    .s-frontend { color: var(--frontend-stroke); }
    .s-backend { color: var(--backend-stroke); }
    .s-database { color: var(--database-stroke); }
    .s-external { color: var(--external-stroke); }

    /* Interacción: diferencias por forma y color, nunca por convertir el punteado en sólido. */
    .nodo-operable { cursor: pointer; }
    .nodo-operable:focus-visible { outline: 2px solid var(--qx-text-link); outline-offset: 2px; }
    .nodo-operable:focus-visible rect:not(.c-mask):not(.zona-tactil) { stroke: var(--qx-text-link); stroke-width: 3; }
    .es-foco rect:not(.c-mask):not(.zona-tactil) { stroke: var(--qx-text-link); stroke-width: 3; }
    .es-vecino rect:not(.c-mask):not(.zona-tactil) { stroke: var(--qx-info); stroke-width: 2.5; }
    .es-extremo-origen rect:not(.c-mask):not(.zona-tactil) { stroke: var(--qx-success); stroke-width: 3; }
    .es-extremo-destino rect:not(.c-mask):not(.zona-tactil) { stroke: var(--qx-purple); stroke-width: 3; }
    .es-atenuado { opacity: 0.3; }
    .es-conexion-vecindad { stroke: var(--qx-info); stroke-width: 2.6; }
    .es-conexion-ruta { stroke: var(--qx-purple); stroke-width: 3; }
    .es-conexion-vecindad .t-edge-default, .es-conexion-vecindad .t-edge-emphasis, .es-conexion-vecindad .t-edge-dashed { fill: var(--qx-info); }
    .es-conexion-ruta .t-edge-default, .es-conexion-ruta .t-edge-emphasis, .es-conexion-ruta .t-edge-dashed { fill: var(--qx-purple); }
    .zona-tactil { fill: transparent; pointer-events: all; }

    .controles { display: grid; gap: var(--qx-space-3); }
    .fila-controles { display: flex; flex-wrap: wrap; gap: var(--qx-space-3); align-items: end; }
    .campo { display: grid; gap: var(--qx-space-1); }
    .controles .etiqueta { font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .controles select, .controles button {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-2); border: 1px solid var(--qx-border-soft);
      border-radius: var(--qx-radius-sm); background: var(--qx-bg); color: var(--qx-text-body); font: inherit; cursor: pointer;
    }
    .controles button { font-weight: var(--qx-weight-bold); }
    .controles select:disabled, .controles button:disabled { opacity: 0.55; cursor: not-allowed; }
    .resultado {
      padding: var(--qx-space-2) var(--qx-space-3); border-left: 3px solid var(--qx-text-link);
      background: var(--qx-bg-subtle); border-radius: var(--qx-radius-sm); color: var(--qx-text-body); font-size: var(--qx-size-sm);
    }
    .regla { margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }

    @media (max-width: 720px) {
      .diagrama { min-width: 640px; }
    }
  `,
})
export class AdminSimulacionComponent {
  protected readonly sinContenido = computed(() => NODOS_DIAGRAMA.length === 0);
  protected readonly titulo = computed(() => TITULO_DIAGRAMA);
  protected readonly descripcionDiagrama = computed(() => DESCRIPCION_DIAGRAMA);
  protected readonly notaGeneral = computed(() => NOTA_DIAGRAMA_GENERAL);

  protected readonly objetos = OBJETOS;
  protected readonly textoRegla = TEXTO_REGLA_REINICIO;
  protected readonly textoNota = TEXTO_NOTA_SIGNIFICADO;
  protected readonly tituloTrazoDeshabilitado = TITULO_TRAZO_DESHABILITADO;

  private readonly preferencias = inject(PreferenciasAccesibilidadService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly documento = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly origenId = signal<string | null>(null);
  protected readonly destinoId = signal<string | null>(null);
  protected readonly fase = signal<Fase>('reposo');
  protected readonly ruta = signal<RutaResultado | null>(null);
  protected readonly trazoEnCurso = signal(false);

  private readonly avisoMismoOrigen = signal<string | null>(null);
  private readonly animaciones = signal<Animation[]>([]);
  private readonly sistemaReducido = signal(this.leerSistemaReducido());

  protected readonly movimientoReducidoEfectivo = computed(() => this.sistemaReducido() || this.preferencias.movimientoReducido());

  /** Vecinos por cualquier conexión incidente (entrante o saliente): la vecindad de un toque. */
  private readonly nodosVecinos = computed<readonly string[]>(() => {
    const id = this.origenId();
    if (!id) return [];
    const vecinos = new Set<string>();
    for (const arista of ARISTAS) {
      if (arista.desde === id) vecinos.add(arista.hacia);
      else if (arista.hacia === id) vecinos.add(arista.desde);
    }
    return [...vecinos];
  });

  /** Conexiones incidentes de la vecindad, en el orden de declaración. */
  private readonly clavesIncidentes = computed<readonly string[]>(() => {
    const id = this.origenId();
    if (!id) return [];
    return ARISTAS.filter((arista) => arista.desde === id || arista.hacia === id).map((arista) => arista.clave);
  });

  /** Claves que el trazo debe animar en la fase actual (vecindad o ruta). */
  private readonly clavesResaltadas = computed<readonly string[]>(() => {
    if (this.fase() === 'origen') return this.clavesIncidentes();
    if (this.fase() === 'resultado-ruta') return this.ruta()?.aristas ?? [];
    return [];
  });

  protected readonly trazoDeshabilitado = computed(() => this.movimientoReducidoEfectivo() || this.clavesResaltadas().length === 0);

  protected readonly mensajeResultado = computed(() => {
    const conserva = this.avisoMismoOrigen();
    if (conserva) return conserva;
    const fase = this.fase();
    if (fase === 'reposo') return 'Sin selección. Elegí un objeto del diagrama o de la lista textual.';
    const origen = this.etiquetaDe(this.origenId() ?? '');
    if (fase === 'origen') {
      const vecinos = this.nodosVecinos().map((id) => this.etiquetaDe(id)).join(', ');
      return `Origen ${origen}. Vecinos: ${vecinos}. Elegí un destino para ver la ruta.`;
    }
    const destino = this.etiquetaDe(this.destinoId() ?? '');
    if (fase === 'resultado-ruta') {
      const pasos = (this.ruta()?.nodos ?? []).map((id) => this.etiquetaDe(id)).join(' → ');
      return `Ruta desde ${origen} hasta ${destino}: ${pasos} (${this.ruta()?.aristas.length ?? 0} conexiones).`;
    }
    return `No hay ruta siguiendo las flechas desde ${origen} hasta ${destino}.`;
  });

  constructor() {
    this.escucharSistemaReducido();
  }

  protected etiquetaDe(id: string): string {
    return ETIQUETAS.get(id) ?? id;
  }

  protected esFoco(id: string): boolean {
    return this.fase() === 'origen' && this.origenId() === id;
  }

  protected esVecino(id: string): boolean {
    const fase = this.fase();
    if (fase === 'origen') return this.nodosVecinos().includes(id);
    if (fase === 'resultado-ruta') return this.ruta()?.nodos.includes(id) === true && id !== this.origenId() && id !== this.destinoId();
    return false;
  }

  protected esExtremoOrigen(id: string): boolean {
    const fase = this.fase();
    return (fase === 'resultado-ruta' || fase === 'resultado-sin-ruta') && this.origenId() === id;
  }

  protected esExtremoDestino(id: string): boolean {
    const fase = this.fase();
    return (fase === 'resultado-ruta' || fase === 'resultado-sin-ruta') && this.destinoId() === id;
  }

  protected nodoAtenuado(id: string): boolean {
    if (this.fase() === 'reposo') return false;
    return !this.esFoco(id) && !this.esVecino(id) && !this.esExtremoOrigen(id) && !this.esExtremoDestino(id);
  }

  protected conexionVecindad(clave: string): boolean {
    return this.fase() === 'origen' && this.clavesIncidentes().includes(clave);
  }

  protected conexionRuta(clave: string): boolean {
    return this.fase() === 'resultado-ruta' && this.ruta()?.aristas.includes(clave) === true;
  }

  protected conexionAtenuada(clave: string): boolean {
    if (this.fase() === 'reposo') return false;
    return !this.conexionVecindad(clave) && !this.conexionRuta(clave);
  }

  protected alTecla(evento: KeyboardEvent, id: string): void {
    if (evento.key === 'Enter' || evento.key === ' ' || evento.key === 'Spacebar') {
      evento.preventDefault();
      this.elegirObjeto(id);
    }
  }

  protected elegirObjeto(id: string): void {
    this.cancelarTrazo();
    if (this.fase() === 'origen') {
      if (id === this.origenId()) {
        this.avisoMismoOrigen.set(`Origen ${this.etiquetaDe(id)} conservado. Elegí un destino distinto.`);
        return;
      }
      this.calcularResultado(id);
      return;
    }
    this.origenId.set(id);
    this.destinoId.set(null);
    this.ruta.set(null);
    this.avisoMismoOrigen.set(null);
    this.fase.set('origen');
  }

  protected elegirDesdeSelect(evento: Event, cual: 'origen' | 'destino'): void {
    const valor = (evento.target as HTMLSelectElement).value;
    if (!valor) {
      if (cual === 'origen') this.limpiar();
      return;
    }
    this.elegirObjeto(valor);
  }

  protected limpiar(): void {
    this.cancelarTrazo();
    this.origenId.set(null);
    this.destinoId.set(null);
    this.ruta.set(null);
    this.avisoMismoOrigen.set(null);
    this.fase.set('reposo');
  }

  protected reproducirTrazo(): void {
    if (this.movimientoReducidoEfectivo()) return;
    const elementos = this.elementosArista(this.clavesResaltadas());
    this.cancelarTrazo();
    const animaciones = elementos
      .filter((elemento) => typeof elemento.animate === 'function')
      .map((elemento) =>
        elemento.animate(
          [
            { strokeDasharray: '6 6', strokeDashoffset: '12' },
            { strokeDasharray: '6 6', strokeDashoffset: '0' },
          ],
          { duration: 700, iterations: 1, fill: 'none' },
        ),
      );
    if (!animaciones.length) return;
    this.animaciones.set(animaciones);
    this.trazoEnCurso.set(true);
    void Promise.all(animaciones.map((animacion) => animacion.finished.catch(() => undefined))).then(() => {
      if (this.animaciones() === animaciones) {
        this.animaciones.set([]);
        this.trazoEnCurso.set(false);
      }
    });
  }

  private calcularResultado(destinoId: string): void {
    const resultado = calcularRutaDirigidaMinima(this.origenId() ?? destinoId, destinoId, ARISTAS);
    this.destinoId.set(destinoId);
    this.avisoMismoOrigen.set(null);
    this.ruta.set(resultado);
    this.fase.set(resultado ? 'resultado-ruta' : 'resultado-sin-ruta');
  }

  private cancelarTrazo(): void {
    for (const animacion of this.animaciones()) animacion.cancel();
    if (this.animaciones().length) this.animaciones.set([]);
    if (this.trazoEnCurso()) this.trazoEnCurso.set(false);
  }

  private elementosArista(claves: readonly string[]): SVGPathElement[] {
    const raiz = this.host.nativeElement;
    return claves
      .map((clave) => raiz.querySelector<SVGPathElement>(`path[data-edge-id="${clave}"]`))
      .filter((elemento): elemento is SVGPathElement => elemento !== null);
  }

  private leerSistemaReducido(): boolean {
    try {
      return this.documento.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    } catch {
      return false;
    }
  }

  private escucharSistemaReducido(): void {
    const consulta = this.documento.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!consulta || typeof consulta.addEventListener !== 'function') return;
    const alCambiar = (evento: MediaQueryListEvent): void => this.sistemaReducido.set(evento.matches);
    consulta.addEventListener('change', alCambiar);
    this.destroyRef.onDestroy(() => consulta.removeEventListener('change', alCambiar));
  }
}

type Fase = 'reposo' | 'origen' | 'resultado-ruta' | 'resultado-sin-ruta';

/** Fuente de las 14 conexiones declaradas: la misma que usa el render como espejo. */
const ARISTAS: readonly AristaDeclarada[] = aristasDesdeCandidate(candidate);

/** Componentes del candidate: id técnico y etiqueta comprensible para `aria-label` y la selección textual. */
const OBJETOS: readonly { readonly id: string; readonly etiqueta: string }[] = candidate.components.map((componente) => ({
  id: componente.id,
  etiqueta: componente.label,
}));

const ETIQUETAS: ReadonlyMap<string, string> = new Map(OBJETOS.map((objeto) => [objeto.id, objeto.etiqueta]));

/** Regla única y visible que explica el paso de selección a consulta tras un resultado. */
export const TEXTO_REGLA_REINICIO =
  'Después de un resultado, elegir cualquier objeto inicia una consulta nueva desde ese objeto.';

/** Nota anti-causalidad: una ruta describe conexiones declaradas, no el estado de un expediente. */
export const TEXTO_NOTA_SIGNIFICADO =
  'Las flechas describen el pipeline general. La ruta no indica causalidad, estado de un expediente ni información en tiempo real. La flecha punteada indica aporte de señal, no decisión.';

/** Motivo del botón de trazo deshabilitado bajo movimiento reducido. */
export const TITULO_TRAZO_DESHABILITADO = 'Animación desactivada por preferencia de movimiento reducido';
