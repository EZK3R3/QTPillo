import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronDown, lucideInfo, lucideTriangleAlert } from '@ng-icons/lucide';

import { CONTACTO_INSTITUCIONAL, LINEA_EMERGENCIAS } from './contacto-institucional';
import { VERSION_WEB, canalesDeAtencion, direccionCompleta, enlaceCanal, lineaVersion, textoRedes } from './contacto-institucional.logica';
import { ENLACES_OFICIALES } from './enlaces-oficiales';
import { rutasDelPie, testidRuta } from './rutas-publicas';

type IdSeccion = 'responsable' | 'canales' | 'politicas' | 'interes';

const SECCIONES: readonly { readonly id: IdSeccion; readonly titulo: string }[] = [
  { id: 'responsable', titulo: 'Responsable y sede' },
  { id: 'canales', titulo: 'Canales de atención' },
  { id: 'politicas', titulo: 'Políticas y ayuda' },
  { id: 'interes', titulo: 'Enlaces de interés' },
];

/** Desde este ancho el pie va en columnas; por debajo, cada sección se pliega (el corte de la navegación de escritorio). */
const CONSULTA_ESCRITORIO = '(min-width: 768px)';

/**
 * Pie de la interfaz ciudadana (modelo de la Res. 1519 de 2020, Anexo 2, §2.2.2 y §2.3, sin barra GOV.CO, marca país
 * ni escudo): franja de emergencias con la Línea 123 marcable, insignia «Datos de demostración», responsable del
 * tratamiento con su sede y horario, canales de atención, políticas y ayuda, enlaces oficiales de interés, versión y
 * operador tecnológico. En móvil cada sección es un `<details>` con `summary` de 44 px; desde 768 px, columnas con
 * `h2`. Sin `<nav>`: el `footer` ya es un punto de referencia y la página conserva sus dos navegaciones.
 *
 * Los canales son de demostración: se muestran como texto, nunca como `tel:` ni `mailto:` (`enlaceCanal`). Lo carga
 * `AppComponent` con `@defer (on viewport)`: no pesa en el bundle inicial.
 */
@Component({
  selector: 'qx-pie-portal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, RouterLink, NgIcon],
  viewProviders: [provideIcons({ lucideChevronDown, lucideInfo, lucideTriangleAlert })],
  template: `
    <div class="qx-container pie-portal" data-testid="pie-portal" [attr.data-disposicion]="escritorio() ? 'columnas' : 'plegable'">
      <div class="emergencia" data-testid="pie-emergencia">
        <ng-icon name="lucideTriangleAlert" size="24" strokeWidth="1.5" aria-hidden="true" />
        <p>
          <strong>¿Emergencia? </strong><a class="llamar" [href]="enlace123" data-testid="pie-tel-123">Llama al 123</a>. QTPillo no
          es un canal de emergencias.
        </p>
      </div>
      <div class="demostracion">
        <span class="insignia" data-testid="pie-demostracion">
          <ng-icon name="lucideInfo" size="20" strokeWidth="1.5" aria-hidden="true" />Datos de demostración
        </span>
        <p>Los datos de contacto de este pie son de demostración: no reciben mensajes ni llamadas.</p>
      </div>

      @if (escritorio()) {
        <div class="columnas">
          @for (seccion of secciones; track seccion.id) {
            <section [attr.aria-labelledby]="'pie-titulo-' + seccion.id" [attr.data-testid]="'pie-seccion-' + seccion.id">
              <h2 [id]="'pie-titulo-' + seccion.id">{{ seccion.titulo }}</h2>
              <ng-container *ngTemplateOutlet="contenido; context: { $implicit: seccion.id }" />
            </section>
          }
        </div>
      } @else {
        @for (seccion of secciones; track seccion.id) {
          <details [attr.data-testid]="'pie-seccion-' + seccion.id">
            <summary>
              <h2>{{ seccion.titulo }}</h2>
              <ng-icon name="lucideChevronDown" size="20" strokeWidth="1.5" aria-hidden="true" />
            </summary>
            <ng-container *ngTemplateOutlet="contenido; context: { $implicit: seccion.id }" />
          </details>
        }
      }

      <p class="version" data-testid="pie-version">
        QTPillo · {{ version }} · Operador tecnológico:
        <a [href]="contacto.operador.sitio" target="_blank" rel="noopener noreferrer" data-testid="pie-operador"
          >{{ contacto.operador.nombre }}<span class="qx-visually-hidden"> (abre en otra pestaña)</span></a
        >
      </p>
    </div>

    <ng-template #contenido let-id>
      @switch (id) {
        @case ('responsable') {
          <dl>
            <dt>Responsable del tratamiento de datos</dt>
            <dd data-testid="pie-responsable">{{ contacto.responsable }}</dd>
            <dt>Sede</dt>
            <dd data-testid="pie-sede">{{ direccion }}</dd>
            <dt>Código postal</dt>
            <dd>{{ contacto.sede.codigoPostal }}</dd>
            <dt>Horario</dt>
            <dd data-testid="pie-horario">{{ contacto.horario }}</dd>
          </dl>
        }
        @case ('canales') {
          <dl>
            @for (canal of canales; track canal.id) {
              <dt>{{ canal.etiqueta }}</dt>
              <dd [attr.data-testid]="'pie-' + canal.id">
                @if (canal.enlace) {
                  <a [href]="canal.enlace">{{ canal.valor }}</a>
                } @else {
                  {{ canal.valor }}
                }
              </dd>
            }
            <dt>Redes sociales</dt>
            <dd data-testid="pie-redes">{{ redes }}</dd>
          </dl>
        }
        @case ('politicas') {
          <ul>
            @for (ruta of politicas; track ruta.ruta) {
              <li>
                <a [routerLink]="ruta.ruta" [attr.data-testid]="'pie-' + testid(ruta.ruta)">{{ ruta.etiqueta }}</a>
              </li>
            }
          </ul>
        }
        @default {
          <ul>
            @for (enlace of interes; track enlace.id) {
              <li>
                <a [href]="enlace.url" target="_blank" rel="noopener noreferrer" [attr.data-testid]="'pie-enlace-' + enlace.id"
                  >{{ enlace.enPie }}<span class="qx-visually-hidden"> (abre en otra pestaña)</span></a
                >
              </li>
            }
          </ul>
        }
      }
    </ng-template>
  `,
  styles: `
    :host { display: block; }
    /* Abajo queda el hueco del lanzador del asistente (56 px, fijo abajo a la derecha): el último enlace nunca queda debajo. */
    .pie-portal { display: grid; gap: var(--qx-space-4); padding-block: var(--qx-space-5) calc(var(--qx-space-6) + 56px + var(--qx-space-2)); }
    .emergencia {
      display: flex; align-items: center; gap: var(--qx-space-3); padding: var(--qx-space-2) var(--qx-space-4);
      border-radius: var(--qx-radius); background: var(--qx-danger-bg); color: var(--qx-danger);
    }
    .emergencia p, .demostracion p { margin: 0; color: inherit; }
    .llamar { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); color: inherit; font-weight: var(--qx-weight-bold); }
    .demostracion { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-2) var(--qx-space-3); color: var(--qx-text-body); }
    .insignia {
      display: inline-flex; align-items: center; gap: var(--qx-space-1); padding: var(--qx-space-1) var(--qx-space-3);
      border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg); color: var(--qx-warning); font-weight: var(--qx-weight-bold);
    }
    h2 { margin: 0; font-size: var(--qx-size-body); line-height: var(--qx-lh-body); }
    .columnas { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--qx-space-5); }
    .columnas h2 { margin-bottom: var(--qx-space-2); }
    details { border-top: 1px solid var(--qx-border-soft); }
    summary { display: flex; align-items: center; justify-content: space-between; gap: var(--qx-space-2); min-height: var(--qx-tap-min); cursor: pointer; list-style: none; }
    summary::-webkit-details-marker { display: none; }
    details[open] summary ng-icon { transform: rotate(180deg); }
    details > dl, details > ul { margin-bottom: var(--qx-space-3); }
    dl { display: grid; gap: var(--qx-space-1); margin: 0; }
    dt { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    dd { margin: 0 0 var(--qx-space-2); color: var(--qx-text-body); overflow-wrap: anywhere; }
    ul { list-style: none; margin: 0; padding: 0; }
    li a, dd a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); min-width: var(--qx-tap-min); }
    .version { margin: 0; color: var(--qx-text-muted); }
  `,
})
export class PiePortalComponent {
  protected readonly contacto = CONTACTO_INSTITUCIONAL;
  protected readonly secciones = SECCIONES;
  protected readonly canales = canalesDeAtencion(CONTACTO_INSTITUCIONAL);
  protected readonly direccion = direccionCompleta(CONTACTO_INSTITUCIONAL.sede);
  protected readonly redes = textoRedes(CONTACTO_INSTITUCIONAL.redes, CONTACTO_INSTITUCIONAL.demostracion);
  protected readonly politicas = rutasDelPie();
  protected readonly interes = ENLACES_OFICIALES.filter((enlace) => enlace.enPie !== null);
  protected readonly enlace123 = enlaceCanal({ tipo: 'telefono', numero: LINEA_EMERGENCIAS }, CONTACTO_INSTITUCIONAL.demostracion);
  protected readonly version = lineaVersion(VERSION_WEB, new Date());
  protected readonly testid = testidRuta;

  /** Columnas desde 768 px; por debajo, secciones plegables. Sigue los cambios de tamaño. */
  protected readonly escritorio = signal(false);

  constructor() {
    const consulta = inject(DOCUMENT).defaultView?.matchMedia?.(CONSULTA_ESCRITORIO);
    if (!consulta) return;
    this.escritorio.set(consulta.matches);
    const alCambiar = (e: MediaQueryListEvent) => this.escritorio.set(e.matches);
    consulta.addEventListener?.('change', alCambiar);
    inject(DestroyRef).onDestroy(() => consulta.removeEventListener?.('change', alCambiar));
  }
}
