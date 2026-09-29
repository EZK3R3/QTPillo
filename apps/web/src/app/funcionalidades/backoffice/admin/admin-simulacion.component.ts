import { ChangeDetectionStrategy, Component, computed } from '@angular/core';

import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import {
  DESCRIPCION_DIAGRAMA,
  NODOS_DIAGRAMA,
  NOTA_DIAGRAMA_GENERAL,
  TITULO_DIAGRAMA,
} from './simulacion-diagrama.logica';
import { SeccionAdminComponent } from './seccion-admin.component';

/**
 * Simulación (E6.2): representación principal del pipeline general como el SVG **auténtico** que genera Archify
 * (tipo `architecture`, calidad `showcase`) a partir de `simulacion-candidate.json`. El dibujo —cajas, fronteras,
 * rutas ortogonales y flechas— NO se autoría aquí: se ejecuta el generador y se integra su export depurado.
 *
 * Integración (ver `README.md`): inline con las variables de tema de Archify remapeadas a los tokens `--qx-*`, de
 * modo que el diagrama sigue el tema efectivo de QTPillo (`data-theme` manual, alto contraste y `prefers-color-scheme`),
 * sin fuentes incrustadas, sin scripts inline, sin manejadores ni HEX: la CSP de producción queda intacta
 * (`script-src 'self'`, `font-src 'self'`, `img-src 'self'`).
 *
 * Es presentacional y estática: no inyecta servicios, no consulta ni escribe la base y no muestra el recorrido de un
 * expediente. La reserva operativa ya no vive en esta ruta. El modelo lógico (`simulacion-diagrama.logica.ts`) se
 * conserva como validador de contenido y fuente del texto accesible; la fuente reproducible del dibujo es el
 * `simulacion-candidate.json` versionado.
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
              <path data-edge-from="ciudadano-pwa" data-edge-to="api-ingesta" data-edge-label="reporta" data-edge-key="0" data-edge-id="reporta" d="M 230 115 L 288 115" class="a-emphasis" stroke-width="1.8" marker-end="url(#qx-arch-arrowhead-emphasis)" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:1">
              <path data-graph-role="automatic-crossover-underlay" d="M 383 150 L 383 196" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="api-ingesta" data-edge-to="cola-base" data-edge-label="encola" data-edge-key="1" data-edge-id="encola" d="M 383 150 L 383 196" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:2">
              <path data-graph-role="automatic-crossover-underlay" d="M 478 231 L 499 231 Q 507 231 507 223 L 507 123 Q 507 115 515 115 L 536 115" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="cola-base" data-edge-to="worker" data-edge-label="toma el trabajo" data-edge-key="2" data-edge-id="toma-trabajo" d="M 478 231 L 499 231 Q 507 231 507 223 L 507 123 Q 507 115 515 115 L 536 115" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:3">
              <path data-graph-role="automatic-crossover-underlay" d="M 726 115 L 784 115" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="worker" data-edge-to="integridad" data-edge-label="verifica" data-edge-key="3" data-edge-id="verifica" d="M 726 115 L 784 115" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:4">
              <path data-graph-role="automatic-crossover-underlay" d="M 879 150 L 879 196" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="integridad" data-edge-to="contexto" data-edge-label="continúa" data-edge-key="4" data-edge-id="c1" d="M 879 150 L 879 196" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:5">
              <path data-graph-role="automatic-crossover-underlay" d="M 784 224 L 726 224" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="contexto" data-edge-to="forense" data-edge-label="continúa" data-edge-key="5" data-edge-id="c2" d="M 784 224 L 726 224" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:6">
              <path data-graph-role="automatic-crossover-underlay" d="M 631 266 L 631 312" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="forense" data-edge-to="escena" data-edge-label="continúa" data-edge-key="6" data-edge-id="c3" d="M 631 266 L 631 312" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:7">
              <path data-graph-role="automatic-crossover-underlay" d="M 726 340 L 784 340" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="escena" data-edge-to="puntaje" data-edge-label="continúa" data-edge-key="7" data-edge-id="c4" d="M 726 340 L 784 340" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:8">
              <path data-graph-role="automatic-crossover-underlay" d="M 974 340 L 1119 340 Q 1127 340 1127 332 L 1127 123 Q 1127 115 1135 115 L 1280 115" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="puntaje" data-edge-to="validador" data-edge-label="entrega señales" data-edge-key="8" data-edge-id="entrega" d="M 974 340 L 1119 340 Q 1127 340 1127 332 L 1127 123 Q 1127 115 1135 115 L 1280 115" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:9">
              <path data-graph-role="automatic-crossover-underlay" d="M 1375 150 L 1375 196" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="validador" data-edge-to="decision" data-edge-label="decide" data-edge-key="9" data-edge-id="decide" d="M 1375 150 L 1375 196" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:10">
              <path data-graph-role="automatic-crossover-underlay" d="M 1375 266 L 1375 312" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="decision" data-edge-to="retencion" data-edge-label="cierra" data-edge-key="10" data-edge-id="cierra" d="M 1375 266 L 1375 312" class="a-default" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead)" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:11">
              <path data-graph-role="automatic-crossover-underlay" d="M 1127 498 L 1127 514 Q 1127 522 1119 522 L 520 522 Q 512 522 512 514 L 512 239 Q 512 231 520 231 L 536 231" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="pixelguard-neurocnt" data-edge-to="forense" data-edge-label="aporta señales" data-edge-key="11" data-edge-id="aporte-forense" d="M 1127 498 L 1127 514 Q 1127 522 1119 522 L 520 522 Q 512 522 512 514 L 512 239 Q 512 231 520 231 L 536 231" class="a-dashed" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead-dashed)" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:12">
              <path data-graph-role="automatic-crossover-underlay" d="M 1032 463 L 758 463 Q 750 463 750 455 L 750 362 Q 750 354 742 354 L 726 354" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="pixelguard-neurocnt" data-edge-to="escena" data-edge-label="aporta señales" data-edge-key="12" data-edge-id="aporte-escena" d="M 1032 463 L 758 463 Q 750 463 750 455 L 750 362 Q 750 354 742 354 L 726 354" class="a-dashed" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead-dashed)" />
            </g>
            <g data-graph-role="automatic-crossover" style="--step:13">
              <path data-graph-role="automatic-crossover-underlay" d="M 1127 428 L 1127 412 Q 1127 404 1119 404 L 1006 404 Q 998 404 998 396 L 998 362 Q 998 354 990 354 L 974 354" fill="none" stroke="var(--mask)" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
              <path data-edge-from="pixelguard-neurocnt" data-edge-to="puntaje" data-edge-label="aporta señales" data-edge-key="13" data-edge-id="aporte-puntaje" d="M 1127 428 L 1127 412 Q 1127 404 1119 404 L 1006 404 Q 998 404 998 396 L 998 362 Q 998 354 990 354 L 974 354" class="a-dashed" stroke-width="1.5" marker-end="url(#qx-arch-arrowhead-dashed)" />
            </g>

            <g id="node-ciudadano-pwa" data-testid="nodo-ciudadano-pwa" data-node-id="ciudadano-pwa" data-node-label="Ciudadano con la PWA" data-node-kind="frontend" data-node-sublabel="Reporta y sincroniza offline" data-node-context="Origen ciudadano">
              <title>Ciudadano con la PWA · Reporta y sincroniza offline · Origen ciudadano</title>
              <rect x="40" y="80" width="190" height="70" rx="6" class="c-mask" />
              <rect x="40" y="80" width="190" height="70" rx="6" class="c-frontend" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="person" class="semantic-sigil s-frontend" transform="translate(46 86) scale(0.6875)">
                <circle cx="8" cy="4.5" r="2.5" /><path d="M3 14v-2a5 5 0 0 1 10 0v2" />
              </g>
              <text data-node-label="" x="135" y="113" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Ciudadano con la PWA</text>
              <text x="135" y="129" class="t-muted" font-size="9" text-anchor="middle">Reporta y sincroniza offline</text>
            </g>
            <g id="node-api-ingesta" data-testid="nodo-api-ingesta" data-node-id="api-ingesta" data-node-label="API e ingesta" data-node-kind="backend" data-node-sublabel="Recibe el aviso y abre el caso" data-node-context="Ingesta y cola">
              <title>API e ingesta · Recibe el aviso y abre el caso · Ingesta y cola</title>
              <rect x="288" y="80" width="190" height="70" rx="6" class="c-mask" />
              <rect x="288" y="80" width="190" height="70" rx="6" class="c-backend" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="backend" class="semantic-sigil s-backend" transform="translate(294 86) scale(0.6875)">
                <path d="M6 3 3 8l3 5M10 3l3 5-3 5" />
              </g>
              <text data-node-label="" x="383" y="113" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">API e ingesta</text>
              <text x="383" y="129" class="t-muted" font-size="9" text-anchor="middle">Recibe el aviso y abre el caso</text>
            </g>
            <g id="node-cola-base" data-testid="nodo-cola-base" data-node-id="cola-base" data-node-label="Cola y base de datos" data-node-kind="database" data-node-sublabel="Guarda y encola el análisis" data-node-context="Ingesta y cola">
              <title>Cola y base de datos · Guarda y encola el análisis · Ingesta y cola</title>
              <rect x="288" y="196" width="190" height="70" rx="6" class="c-mask" />
              <rect x="288" y="196" width="190" height="70" rx="6" class="c-database" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="database" class="semantic-sigil s-database" transform="translate(294 202) scale(0.6875)">
                <ellipse cx="8" cy="4" rx="5" ry="2" />
                <path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" />
              </g>
              <text data-node-label="" x="383" y="229" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Cola y base de datos</text>
              <text x="383" y="245" class="t-muted" font-size="9" text-anchor="middle">Guarda y encola el análisis</text>
            </g>
            <g id="node-worker" data-testid="nodo-worker" data-node-id="worker" data-node-label="Worker de análisis" data-node-kind="backend" data-node-sublabel="Ejecuta las etapas en orden" data-node-context="Análisis automático">
              <title>Worker de análisis · Ejecuta las etapas en orden · Análisis automático</title>
              <rect x="536" y="80" width="190" height="70" rx="6" class="c-mask" />
              <rect x="536" y="80" width="190" height="70" rx="6" class="c-backend" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="backend" class="semantic-sigil s-backend" transform="translate(542 86) scale(0.6875)">
                <path d="M6 3 3 8l3 5M10 3l3 5-3 5" />
              </g>
              <text data-node-label="" x="631" y="113" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Worker de análisis</text>
              <text x="631" y="129" class="t-muted" font-size="9" text-anchor="middle">Ejecuta las etapas en orden</text>
            </g>
            <g id="node-integridad" data-testid="nodo-integridad" data-node-id="integridad" data-node-label="Integridad de la foto" data-node-kind="backend" data-node-sublabel="Integridad · Metadatos" data-node-context="Análisis automático">
              <title>Integridad de la foto · Integridad · Metadatos · Análisis automático</title>
              <rect x="784" y="80" width="190" height="70" rx="6" class="c-mask" />
              <rect x="784" y="80" width="190" height="70" rx="6" class="c-backend" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="backend" class="semantic-sigil s-backend" transform="translate(790 86) scale(0.6875)">
                <path d="M6 3 3 8l3 5M10 3l3 5-3 5" />
              </g>
              <text data-node-label="" x="879" y="113" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Integridad de la foto</text>
              <text x="879" y="129" class="t-muted" font-size="9" text-anchor="middle">Integridad · Metadatos</text>
            </g>
            <g id="node-contexto" data-testid="nodo-contexto" data-node-id="contexto" data-node-label="Momento y lugar" data-node-kind="backend" data-node-sublabel="Contexto geotemporal" data-node-context="Análisis automático">
              <title>Momento y lugar · Contexto geotemporal · Análisis automático</title>
              <rect x="784" y="196" width="190" height="70" rx="6" class="c-mask" />
              <rect x="784" y="196" width="190" height="70" rx="6" class="c-backend" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="backend" class="semantic-sigil s-backend" transform="translate(790 202) scale(0.6875)">
                <path d="M6 3 3 8l3 5M10 3l3 5-3 5" />
              </g>
              <text data-node-label="" x="879" y="229" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Momento y lugar</text>
              <text x="879" y="245" class="t-muted" font-size="9" text-anchor="middle">Contexto geotemporal</text>
            </g>
            <g id="node-forense" data-testid="nodo-forense" data-node-id="forense" data-node-label="Manipulación o reuso" data-node-kind="backend" data-node-sublabel="Duplicados · IA · Empalme" data-node-context="Análisis automático">
              <title>Manipulación o reuso · Duplicados · IA · Empalme · Análisis automático</title>
              <rect x="536" y="196" width="190" height="70" rx="6" class="c-mask" />
              <rect x="536" y="196" width="190" height="70" rx="6" class="c-backend" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="backend" class="semantic-sigil s-backend" transform="translate(542 202) scale(0.6875)">
                <path d="M6 3 3 8l3 5M10 3l3 5-3 5" />
              </g>
              <text data-node-label="" x="631" y="229" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Manipulación o reuso</text>
              <text x="631" y="245" class="t-muted" font-size="9" text-anchor="middle">Duplicados · IA · Empalme</text>
            </g>
            <g id="node-escena" data-testid="nodo-escena" data-node-id="escena" data-node-label="Datos protegidos y escena" data-node-kind="backend" data-node-sublabel="Redacción · Placa · RUNT" data-node-context="Análisis automático">
              <title>Datos protegidos y escena · Redacción · Placa · RUNT · Análisis automático</title>
              <rect x="536" y="312" width="190" height="70" rx="6" class="c-mask" />
              <rect x="536" y="312" width="190" height="70" rx="6" class="c-backend" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="backend" class="semantic-sigil s-backend" transform="translate(542 318) scale(0.6875)">
                <path d="M6 3 3 8l3 5M10 3l3 5-3 5" />
              </g>
              <text data-node-label="" x="631" y="345" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Datos protegidos y escena</text>
              <text x="631" y="361" class="t-muted" font-size="9" text-anchor="middle">Redacción · Placa · RUNT</text>
            </g>
            <g id="node-puntaje" data-testid="nodo-puntaje" data-node-id="puntaje" data-node-label="Puntaje explicable" data-node-kind="backend" data-node-sublabel="Señales ponderadas" data-node-context="Análisis automático">
              <title>Puntaje explicable · Señales ponderadas · Análisis automático</title>
              <rect x="784" y="312" width="190" height="70" rx="6" class="c-mask" />
              <rect x="784" y="312" width="190" height="70" rx="6" class="c-backend" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="backend" class="semantic-sigil s-backend" transform="translate(790 318) scale(0.6875)">
                <path d="M6 3 3 8l3 5M10 3l3 5-3 5" />
              </g>
              <text data-node-label="" x="879" y="345" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Puntaje explicable</text>
              <text x="879" y="361" class="t-muted" font-size="9" text-anchor="middle">Señales ponderadas</text>
            </g>
            <g id="node-validador" data-testid="nodo-validador" data-node-id="validador" data-node-label="Persona validadora" data-node-kind="external" data-node-sublabel="Revisa y decide con motivo" data-node-context="Decisión y cierre">
              <title>Persona validadora · Revisa y decide con motivo · Decisión y cierre</title>
              <rect x="1280" y="80" width="190" height="70" rx="6" class="c-mask" />
              <rect x="1280" y="80" width="190" height="70" rx="6" class="c-external" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="person" class="semantic-sigil s-external" transform="translate(1286 86) scale(0.6875)">
                <circle cx="8" cy="4.5" r="2.5" /><path d="M3 14v-2a5 5 0 0 1 10 0v2" />
              </g>
              <text data-node-label="" x="1375" y="113" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Persona validadora</text>
              <text x="1375" y="129" class="t-muted" font-size="9" text-anchor="middle">Revisa y decide con motivo</text>
            </g>
            <g id="node-decision" data-testid="nodo-decision" data-node-id="decision" data-node-label="Decisión" data-node-kind="backend" data-node-sublabel="Aprueba, rechaza, devuelve" data-node-context="Decisión y cierre">
              <title>Decisión · Aprueba, rechaza, devuelve · Decisión y cierre</title>
              <rect x="1280" y="196" width="190" height="70" rx="6" class="c-mask" />
              <rect x="1280" y="196" width="190" height="70" rx="6" class="c-backend" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="backend" class="semantic-sigil s-backend" transform="translate(1286 202) scale(0.6875)">
                <path d="M6 3 3 8l3 5M10 3l3 5-3 5" />
              </g>
              <text data-node-label="" x="1375" y="229" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Decisión</text>
              <text x="1375" y="245" class="t-muted" font-size="9" text-anchor="middle">Aprueba, rechaza, devuelve</text>
            </g>
            <g id="node-retencion" data-testid="nodo-retencion" data-node-id="retencion" data-node-label="Retención" data-node-kind="database" data-node-sublabel="Borra y anonimiza" data-node-context="Decisión y cierre">
              <title>Retención · Borra y anonimiza · Decisión y cierre</title>
              <rect x="1280" y="312" width="190" height="70" rx="6" class="c-mask" />
              <rect x="1280" y="312" width="190" height="70" rx="6" class="c-database" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="database" class="semantic-sigil s-database" transform="translate(1286 318) scale(0.6875)">
                <ellipse cx="8" cy="4" rx="5" ry="2" />
                <path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" />
              </g>
              <text data-node-label="" x="1375" y="345" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">Retención</text>
              <text x="1375" y="361" class="t-muted" font-size="9" text-anchor="middle">Borra y anonimiza</text>
            </g>
            <g id="node-pixelguard-neurocnt" data-testid="nodo-pixelguard-neurocnt" data-node-id="pixelguard-neurocnt" data-node-label="PixelGuard · NeuroCNT" data-node-kind="external" data-node-sublabel="Aportan señales, no deciden" data-node-context="Análisis automático">
              <title>PixelGuard · NeuroCNT · Aportan señales, no deciden · Análisis automático</title>
              <rect x="1032" y="428" width="190" height="70" rx="6" class="c-mask" />
              <rect x="1032" y="428" width="190" height="70" rx="6" class="c-external" stroke-width="1.5" />
              <g aria-hidden="true" data-semantic-sigil="external" class="semantic-sigil s-external" transform="translate(1038 434) scale(0.6875)">
                <rect x="2.5" y="5" width="8.5" height="8" rx="1.5" />
                <path d="M8 2.5h5.5V8M13.5 2.5 7.5 8.5" />
              </g>
              <text data-node-label="" x="1127" y="461" class="t-primary" font-size="11" font-weight="600" text-anchor="middle">PixelGuard · NeuroCNT</text>
              <text x="1127" y="477" class="t-muted" font-size="9" text-anchor="middle">Aportan señales, no deciden</text>
            </g>

            <g data-edge-from="ciudadano-pwa" data-edge-to="api-ingesta" data-edge-label="reporta" data-edge-key="0" data-edge-id="reporta">
              <rect x="237.2" y="95" width="43.6" height="14" rx="3" class="c-mask" />
              <text x="259" y="105" class="t-edge-emphasis" font-size="8" text-anchor="middle">reporta</text>
            </g>
            <g data-edge-from="api-ingesta" data-edge-to="cola-base" data-edge-label="encola" data-edge-key="1" data-edge-id="encola">
              <rect x="338.20000000000005" y="166" width="38.8" height="14" rx="3" class="c-mask" />
              <text x="357.6" y="176" class="t-edge-default" font-size="8" text-anchor="middle">encola</text>
            </g>
            <g data-edge-from="cola-base" data-edge-to="worker" data-edge-label="toma el trabajo" data-edge-key="2" data-edge-id="toma-trabajo">
              <rect x="466" y="153" width="82" height="14" rx="3" class="c-mask" />
              <text x="507" y="163" class="t-edge-default" font-size="8" text-anchor="middle">toma el trabajo</text>
            </g>
            <g data-edge-from="worker" data-edge-to="integridad" data-edge-label="verifica" data-edge-key="3" data-edge-id="verifica">
              <rect x="730.8" y="95" width="48.4" height="14" rx="3" class="c-mask" />
              <text x="755" y="105" class="t-edge-default" font-size="8" text-anchor="middle">verifica</text>
            </g>
            <g data-edge-from="integridad" data-edge-to="contexto" data-edge-label="continúa" data-edge-key="4" data-edge-id="c1">
              <rect x="824.5999999999999" y="166" width="48.4" height="14" rx="3" class="c-mask" />
              <text x="848.8" y="176" class="t-edge-default" font-size="8" text-anchor="middle">continúa</text>
            </g>
            <g data-edge-from="contexto" data-edge-to="forense" data-edge-label="continúa" data-edge-key="5" data-edge-id="c2">
              <rect x="730.8" y="204" width="48.4" height="14" rx="3" class="c-mask" />
              <text x="755" y="214" class="t-edge-default" font-size="8" text-anchor="middle">continúa</text>
            </g>
            <g data-edge-from="forense" data-edge-to="escena" data-edge-label="continúa" data-edge-key="6" data-edge-id="c3">
              <rect x="576.5999999999999" y="282" width="48.4" height="14" rx="3" class="c-mask" />
              <text x="600.8" y="292" class="t-edge-default" font-size="8" text-anchor="middle">continúa</text>
            </g>
            <g data-edge-from="escena" data-edge-to="puntaje" data-edge-label="continúa" data-edge-key="7" data-edge-id="c4">
              <rect x="730.8" y="320" width="48.4" height="14" rx="3" class="c-mask" />
              <text x="755" y="330" class="t-edge-default" font-size="8" text-anchor="middle">continúa</text>
            </g>
            <g data-edge-from="puntaje" data-edge-to="validador" data-edge-label="entrega señales" data-edge-key="8" data-edge-id="entrega">
              <rect x="1086" y="207.5" width="82" height="14" rx="3" class="c-mask" />
              <text x="1127" y="217.5" class="t-edge-default" font-size="8" text-anchor="middle">entrega señales</text>
            </g>
            <g data-edge-from="validador" data-edge-to="decision" data-edge-label="decide" data-edge-key="9" data-edge-id="decide">
              <rect x="1330.1999999999998" y="166" width="38.8" height="14" rx="3" class="c-mask" />
              <text x="1349.6" y="176" class="t-edge-default" font-size="8" text-anchor="middle">decide</text>
            </g>
            <g data-edge-from="decision" data-edge-to="retencion" data-edge-label="cierra" data-edge-key="10" data-edge-id="cierra">
              <rect x="1330.1999999999998" y="282" width="38.8" height="14" rx="3" class="c-mask" />
              <text x="1349.6" y="292" class="t-edge-default" font-size="8" text-anchor="middle">cierra</text>
            </g>
            <g data-edge-from="pixelguard-neurocnt" data-edge-to="forense" data-edge-label="aporta señales" data-edge-key="11" data-edge-id="aporte-forense">
              <rect x="780.9" y="502" width="77.2" height="14" rx="3" class="c-mask" />
              <text x="819.5" y="512" class="t-edge-dashed" font-size="8" text-anchor="middle">aporta señales</text>
            </g>
            <g data-edge-from="pixelguard-neurocnt" data-edge-to="escena" data-edge-label="aporta señales" data-edge-key="12" data-edge-id="aporte-escena">
              <rect x="711.4" y="388.5" width="77.2" height="14" rx="3" class="c-mask" />
              <text x="750" y="398.5" class="t-edge-dashed" font-size="8" text-anchor="middle">aporta señales</text>
            </g>
            <g data-edge-from="pixelguard-neurocnt" data-edge-to="puntaje" data-edge-label="aporta señales" data-edge-key="13" data-edge-id="aporte-puntaje">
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
            </g>
          </svg>
        </div>
        <figcaption class="nota">{{ notaGeneral() }}</figcaption>
      </figure>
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
}
