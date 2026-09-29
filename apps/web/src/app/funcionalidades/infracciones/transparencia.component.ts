import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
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

import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { HashComponent } from '../../compartido/ui/hash.component';
import { qxRevisar } from '../../compartido/ui/iconos-guia';
import { MarkdownSeguroComponent } from '../../compartido/ui/markdown-seguro.component';
import { SimboloVivoComponent } from '../../compartido/ui/simbolo-vivo.component';
import { presentarEstado, type EstadoReporte } from '../../compartido/ui/estados';
import { CatalogoService } from './catalogo.service';
import { RecorridoFotoComponent } from './recorrido-foto.component';

const ESTADOS_VISIBLES: readonly EstadoReporte[] = ['recibido', 'en_analisis', 'en_revision', 'aprobado', 'rechazado', 'descartado'];
const FECHA = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Bogota' });

/** Transparencia del proceso para la ciudadanía, sin revelar el funcionamiento interno del análisis. */
@Component({
  selector: 'qx-transparencia',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    NgIcon,
    EsqueletoComponent,
    HashComponent,
    MarkdownSeguroComponent,
    RecorridoFotoComponent,
    SimboloVivoComponent,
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
        <qx-recorrido-foto />
      </section>

      <section aria-labelledby="titulo-quien" data-testid="quien-decide">
        <h2 id="titulo-quien">Quién decide</h2>
        <div class="quien">
          <qx-simbolo-vivo class="simbolo" />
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
                    <span class="estado" [attr.data-tono]="e.tono" data-testid="estado-ejemplo"><span class="estado-punto" aria-hidden="true"></span>{{ e.etiqueta }}</span>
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
    .quien { display: grid; gap: var(--qx-space-5); }
    .simbolo { width: min(200px, 56vw); margin-inline: auto; }
    .tarjetas { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--qx-space-3); }
    .tarjetas li, .columna, .aviso { padding: var(--qx-space-4); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); }
    .tarjetas li { background: var(--qx-bg); transition: border-color 160ms, transform 160ms; }
    .tarjetas li:hover { border-color: var(--qx-text-link); transform: translateY(-1px); }
    .tarjetas p { margin-top: var(--qx-space-1); }
    .tarjetas h3 ng-icon, .columna h3 ng-icon { color: var(--qx-text-link); }
    .columnas { display: grid; gap: var(--qx-space-3); }
    .columna ul, .derechos, .pasos-verificar { margin: var(--qx-space-2) 0 0; padding: 0; list-style: none; display: grid; gap: var(--qx-space-2); }
    /* Viñeta con el trazo corto y redondo del símbolo; los pasos de verificación, numerados en círculo */
    .columna li, .derechos li { position: relative; padding-left: var(--qx-space-5); }
    .columna li::before, .derechos li::before {
      content: ''; position: absolute; left: 2px; top: 0.72em; width: 10px; height: 3px; border-radius: 3px; background: var(--qx-text-link);
    }
    .pasos-verificar { counter-reset: paso; }
    .pasos-verificar li { counter-increment: paso; position: relative; min-height: 28px; padding-left: 40px; }
    .pasos-verificar li::before {
      content: counter(paso); position: absolute; left: 0; top: -1px; display: grid; place-items: center; width: 28px; height: 28px;
      border-radius: 50%; background: var(--qx-text-link); color: var(--qx-bg); font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold);
    }
    .estados { display: flex; flex-wrap: wrap; gap: var(--qx-space-1); margin-top: var(--qx-space-1); }
    .estado { display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px 2px 6px; border-radius: var(--qx-radius-pill); background: var(--qx-neutral-bg); color: var(--qx-text-body); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    .estado-punto { width: 6px; height: 6px; border-radius: 50%; background: var(--qx-neutral-fill); }
    [data-tono='info'] .estado-punto { background: var(--qx-info-fill); }
    [data-tono='warning'] .estado-punto { background: var(--qx-warning-fill); }
    [data-tono='success'] .estado-punto { background: var(--qx-success-fill); }
    [data-tono='danger'] .estado-punto { background: var(--qx-danger-fill); }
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
      .columnas { grid-template-columns: 1fr 1fr; }
      .quien { grid-template-columns: 200px 1fr; align-items: center; }
      dl div { display: grid; grid-template-columns: 10rem 1fr; }
    }
  `,
})
export class TransparenciaComponent {
  protected readonly catalogo = inject(CatalogoService);

  protected readonly estados = ESTADOS_VISIBLES.map((e) => presentarEstado(e));

  constructor() {
    void this.catalogo.cargarAviso();
  }

  protected fecha(valor: string): string {
    return FECHA.format(new Date(valor));
  }
}
