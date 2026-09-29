import { Location } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  NavigationCancel,
  NavigationCancellationCode,
  NavigationEnd,
  NavigationError,
  NavigationStart,
  ResolveEnd,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
  type ActivatedRouteSnapshot,
  type Event as EventoRouter,
} from '@angular/router';
import { filter, map } from 'rxjs';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBookOpen, lucideCamera, lucideHouse, lucideListChecks } from '@ng-icons/lucide';

import { environment } from '../environments/environment';
import { BotonAccesibilidadComponent } from './compartido/accesibilidad/boton-accesibilidad.component';
import { AsistenteLanzadorComponent } from './compartido/asistente/asistente-lanzador.component';
import { SesionService } from './compartido/clientes/sesion.service';
import { BotonMasComponent } from './compartido/institucional/boton-mas.component';
import { PiePersonalComponent } from './compartido/institucional/pie-personal.component';
import { PiePortalComponent } from './compartido/institucional/pie-portal.component';
import { FranjaPrivacidadComponent } from './compartido/privacidad/franja-privacidad.component';
import { PreferenciasPrivacidadService } from './compartido/privacidad/preferencias-privacidad.service';
import { ActualizacionPwaService } from './compartido/pwa/actualizacion-pwa.service';
import { AvisoActualizacionComponent } from './compartido/pwa/aviso-actualizacion.component';
import { AvisoInstalacionComponent } from './compartido/pwa/aviso-instalacion.component';
import { InstalacionPwaService } from './compartido/pwa/instalacion-pwa.service';
import { enFlujoDeCaptura } from './compartido/pwa/instalacion.logica';
import { SUPERFICIE } from './compartido/superficie/superficie-activa';
import { BotonBackofficeComponent } from './compartido/ui/boton-backoffice.component';
import { BotonCuentaComponent } from './compartido/ui/boton-cuenta.component';
import { BotonPortalComponent } from './compartido/ui/boton-portal.component';
import { LogoComponent } from './compartido/ui/logo.component';
import { TemaToggleComponent } from './compartido/ui/tema-toggle.component';

interface Enlace {
  readonly ruta: string;
  readonly etiqueta: string;
  readonly icono: string;
  readonly exacto?: boolean;
  /** `data-testid` cuando el derivado de la etiqueta chocaría con otro de la página. */
  readonly testid?: string;
}

const ENLACES_BASE: readonly Enlace[] = [
  { ruta: '/', etiqueta: 'Inicio', icono: 'lucideHouse', exacto: true },
  { ruta: '/reportar', etiqueta: 'Reportar', icono: 'lucideCamera' },
  { ruta: '/mis-reportes', etiqueta: 'Mis reportes', icono: 'lucideListChecks' },
  { ruta: '/infracciones', etiqueta: 'Infracciones', icono: 'lucideBookOpen' },
];

/**
 * Destino de «Verificar» en la cabecera y el pie: dentro de la interfaz del backoffice y con rol de validación,
 * `/backoffice/verificar` (no se sale al portal); sin rol (p. ej. `/entrar` sin sesión) o fuera del backoffice,
 * la verificación pública `/verificar`.
 */
export function rutaVerificacion(enBackoffice: boolean, conRolBackoffice: boolean): string {
  return enBackoffice && conRolBackoffice ? '/backoffice/verificar' : '/verificar';
}

/**
 * Navegación de la interfaz del backoffice (DA-54): sin rutas ciudadanas. Devuelve `[]` por la frontera de
 * deduplicación: «Bandeja» y «Verificar» viven una sola vez en la subnavegación del backoffice
 * (`navegacion-backoffice.component.ts`), no en la cabecera global. Así cada destino aparece una vez por pantalla
 * (CA-expediente-jerarquia-visual). El resto de la navegación (métricas, mapa, integración, verificar,
 * administración) también vive en esa subnavegación lazy.
 */
function enlacesBackoffice(): readonly Enlace[] {
  return [];
}

/** true si la URL es del backoffice: `/backoffice`, sus hijas o `/entrar` (acceso del personal). `/verificar` no. */
export function esRutaBackoffice(url: string): boolean {
  const ruta = url.split(/[?#]/, 1)[0] ?? '';
  return ruta === '/entrar' || ruta === '/backoffice' || ruta.startsWith('/backoffice/');
}

/** `data.layout` de la ruta hoja activa (p. ej. `'documento'` en `/verificar/:expediente`), o null. */
export function layoutDeHoja(raiz: ActivatedRouteSnapshot | null | undefined): string | null {
  let nodo = raiz;
  while (nodo?.firstChild) nodo = nodo.firstChild;
  const layout: unknown = nodo?.data['layout'];
  return typeof layout === 'string' ? layout : null;
}

/**
 * Páginas de credenciales (DA-76) y `/entrar`: ahí nunca hay asistente (AC-13 E13.4). Copia literal de
 * `RUTAS_DE_CREDENCIALES` (`funcionalidades/credenciales/credenciales.logica.ts`): importar esa lógica desde aquí la
 * metería entera en el bundle inicial. La spec comprueba que las dos listas coinciden.
 */
const RUTAS_SIN_ASISTENTE: readonly string[] = [
  '/ingresar',
  '/crear-cuenta',
  '/recuperar-contrasena',
  '/restablecer-contrasena',
  '/confirmar-correo',
  '/entrar',
];

/**
 * Pantallas donde el lanzador del asistente sí cabe: nunca en `/entrar` ni en las páginas de credenciales (el
 * `token_hash` de un enlace de correo no debe convivir con el asistente), ni en la interfaz del backoffice sin rol de
 * validación, ni en el expediente (`/backoffice/<id>`), cuya barra de decisión ocupa la esquina inferior derecha.
 */
export function asistenteVisibleEn(url: string, enBackoffice: boolean, conRolBackoffice: boolean): boolean {
  const ruta = url.split(/[?#]/, 1)[0] ?? '';
  const primerSegmento = `/${ruta.split('/', 2)[1] ?? ''}`.split(';', 1)[0];
  if (RUTAS_SIN_ASISTENTE.includes(primerSegmento) || (enBackoffice && !conRolBackoffice)) return false;
  return !/^\/backoffice\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ruta);
}

/**
 * URL con la que arranca la maquetación: la del router si ya navegó; si no, la del navegador (`Location.path()`,
 * `''` en la raíz), porque `router.url` vale `/` hasta que termina la navegación inicial.
 */
export function urlDeArranque(navegado: boolean, urlRouter: string, rutaNavegador: string): string {
  if (navegado) return urlRouter;
  if (!rutaNavegador) return '/';
  return rutaNavegador.startsWith('/') ? rutaNavegador : `/${rutaNavegador}`;
}

type EventoDeUrl = NavigationStart | NavigationEnd | NavigationCancel | NavigationError;

const esEventoDeUrl = (e: EventoRouter): e is EventoDeUrl =>
  e instanceof NavigationStart || e instanceof NavigationEnd || e instanceof NavigationCancel || e instanceof NavigationError;

/**
 * URL pedida al empezar, definitiva al terminar; al cancelar o fallar, la vigente del router. Una cancelación por
 * redirección (un guard que devuelve otra ruta) o por una navegación nueva devuelve `null`: la URL no cambia hasta el
 * `NavigationStart` siguiente, así la maquetación no pasa por `/` entre `/backoffice/**` y `/entrar`.
 */
export function urlDeEvento(e: EventoDeUrl, urlVigente: string): string | null {
  if (e instanceof NavigationStart) return e.url;
  if (e instanceof NavigationEnd) return e.urlAfterRedirects;
  if (
    e instanceof NavigationCancel &&
    (e.code === NavigationCancellationCode.Redirect || e.code === NavigationCancellationCode.SupersededByNewNavigation)
  ) {
    return null;
  }
  return urlVigente;
}

type EventoConEstado = ResolveEnd | NavigationEnd | NavigationCancel | NavigationError;

const esEventoConEstado = (e: EventoRouter): e is EventoConEstado =>
  e instanceof ResolveEnd || e instanceof NavigationEnd || e instanceof NavigationCancel || e instanceof NavigationError;

/**
 * Layout raíz: cabecera con el logo de QTPillo (`qx-logo`: símbolo y letras; solo el símbolo bajo 360 px, o bajo 768 px
 * en el backoffice, donde lo acompaña la etiqueta del entorno), «Ir al backoffice» (solo validador o administrador, rol
 * de `perfiles.rol`; tono institucional, carga diferida), conmutador de tema, navegación
 * (barra inferior de 44 px en móvil; enlaces en escritorio), <main> con el router y pie: una línea con el tratamiento
 * de datos (enlace a la Política de privacidad) y «Verificar un expediente», y debajo el pie institucional diferido
 * (`@defer (on viewport)`): `qx-pie-portal` en la interfaz ciudadana y `qx-pie-personal` en la del
 * backoffice. La barra móvil ciudadana suma «Más» (`qx-boton-mas`, un botón diferido `on idle` con su hueco reservado),
 * que abre la hoja con el resto de destinos.
 *
 * Avisos de la PWA (instalación y versión nueva, `compartido/pwa`): bajo <main> y sobre el pie; en
 * móvil quedan fijos encima de la navegación inferior sin taparla. No se pintan en modo documento
 * ni en el flujo de captura (`/reportar`): ahí una recarga perdería la captura en curso.
 *
 * Interfaz del backoffice (DA-54, `enBackoffice`): en la superficie `backoffice` siempre; en `todo`, en `/backoffice/**`
 * y `/entrar`. La cabecera dice que es el entorno del personal («Backoffice · validación», tono institucional), la
 * marca lleva a la bandeja, la cabecera global no repite «Bandeja»/«Verificar» (esos destinos viven una sola vez en la
 * subnavegación del backoffice; CA-expediente-jerarquia-visual), no hay «Ir al backoffice» ni se ofrece instalar la
 * PWA ciudadana, y «Ir al portal ciudadano» (`qx-boton-portal` diferido, en cabecera y pie) abre `PUBLIC_PORTAL_URL`
 * en la superficie `backoffice` o navega a `/` en `todo`. «Verificar un expediente» (pie) lleva a
 * `/backoffice/verificar` con rol de validación (`rutaVerificacion`). `/verificar` es pública y conserva la
 * maquetación ciudadana en `todo`.
 * En el móvil (< 768 px) la cabecera del personal no cabe en una fila de 320 px: se parte en dos (marca y etiqueta del
 * entorno; debajo, las acciones alineadas a la derecha) y deja de ser fija para no tapar el foco.
 *
 * Modo documento: si la ruta hoja declara `data.layout = 'documento'`, no se pintan cabecera,
 * navegación ni pie (el documento aporta sus franjas). Hay un único `<router-outlet>` para que el
 * cambio de modo no vuelva a crear la pantalla activa.
 *
 * Ranuras diferidas para no pesar en el bundle inicial: «Ajustes de accesibilidad» (`qx-boton-accesibilidad`,
 * `@defer (on idle)` junto al conmutador de tema, con su hueco reservado) en la cabecera de las dos interfaces, la
 * ciudadana y la del personal (también en `/entrar`), y la franja de privacidad (`qx-franja-privacidad`,
 * `@defer (on immediate)` entre la cabecera y `<main>`, con altura reservada) mientras
 * `PreferenciasPrivacidadService.pendiente()` sea verdadero, salvo en `/reportar`, en modo documento y en el backoffice
 * (`mostrarFranja`).
 *
 * Acciones de la cabecera (`.acciones`, juntas, 8 px entre botones): en la interfaz ciudadana, el personal (validador o
 * administrador) ve «Ir al backoffice» y el resto `qx-boton-cuenta` («Ingresar» sin cuenta o con la sesión anónima,
 * «Mi cuenta» con una), `@defer (on idle)` sobre `.qx-reserva-boton.reserva-cuenta` (44 px; 7,5 rem desde 1024 px, el
 * ancho del botón con texto), así la cabecera no salta al llegar. Luego «Ajustes de accesibilidad» y el tema, en las
 * dos interfaces. A 320 px la cabecera ciudadana cabe entera sin desplazamiento horizontal (WCAG 1.4.10): la marca es
 * solo el símbolo (unos 52 px con su margen) y las acciones, tres botones de 44 px, suman 148 px.
 *
 * Asistente (`qx-asistente-lanzador`, `@defer (on idle)`, sin hueco reservado: es fijo abajo a la derecha): solo con
 * `PUBLIC_API_URL`, fuera del modo documento, de `/reportar`, de `/entrar`, de las páginas de credenciales (DA-76) y del
 * expediente, sin avisos de la PWA en pantalla y, en la interfaz del backoffice, con rol de validación
 * (`mostrarAsistente`). Hasta que la persona envía una pregunta no hay ninguna llamada a la API.
 */
@Component({
  selector: 'qx-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.sin-barra-movil]': 'enBackoffice()' },
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    NgIcon,
    LogoComponent,
    TemaToggleComponent,
    AvisoInstalacionComponent,
    AvisoActualizacionComponent,
    BotonBackofficeComponent,
    BotonCuentaComponent,
    BotonPortalComponent,
    BotonAccesibilidadComponent,
    FranjaPrivacidadComponent,
    BotonMasComponent,
    PiePortalComponent,
    PiePersonalComponent,
    AsistenteLanzadorComponent,
  ],
  viewProviders: [provideIcons({ lucideHouse, lucideCamera, lucideListChecks, lucideBookOpen })],
  template: `
    <a class="saltar" href="#contenido">Ir al contenido</a>
    @if (!modoDocumento()) {
      <header class="cabecera" [class.personal]="enBackoffice()">
        <div class="qx-container fila">
          <a [routerLink]="enBackoffice() ? '/backoffice' : '/'" class="marca" data-testid="marca" [attr.aria-label]="enBackoffice() ? 'QTPillo, bandeja del backoffice' : 'QTPillo, inicio'">
            <qx-logo variante="marca" [alto]="28" [recorte]="enBackoffice() ? 'movil' : 'estrecho'" etiqueta="" />
          </a>
          @if (enBackoffice()) {
            <span class="entorno" data-testid="etiqueta-entorno">Backoffice · validación</span>
          }
          <nav class="nav nav-escritorio" aria-label="Principal">
            <ul>
              @for (enlace of enlaces(); track enlace.ruta) {
                <li>
                  <a
                    [routerLink]="enlace.ruta"
                    routerLinkActive="activo"
                    ariaCurrentWhenActive="page"
                    [routerLinkActiveOptions]="{ exact: !!enlace.exacto }"
                    [attr.data-testid]="enlace.testid ?? 'nav-' + enlace.etiqueta.toLowerCase().replace(' ', '-')"
                  >
                    <ng-icon [name]="enlace.icono" size="20" strokeWidth="1.5" aria-hidden="true" />
                    <span>{{ enlace.etiqueta }}</span>
                  </a>
                </li>
              }
            </ul>
          </nav>
          <!-- Acciones de la cabecera: en el móvil del backoffice bajan juntas a una segunda fila -->
          <div class="acciones">
            @if (enBackoffice()) {
              <!-- Carga diferida, como «Ir al backoffice»: la vuelta al portal no entra en el bundle inicial -->
              @defer {
                <qx-boton-portal [compacto]="true" />
              }
            } @else if (esBackoffice()) {
              <!-- Carga diferida: el botón y su navegación no entran en el bundle inicial -->
              @defer {
                <qx-boton-backoffice [compacto]="true" />
              }
            } @else {
              <!-- «Ingresar» o «Mi cuenta», diferido sobre un hueco de su mismo tamaño: la cabecera no salta al llegar -->
              @defer (on idle) {
                <qx-boton-cuenta />
              } @placeholder {
                <span class="qx-reserva-boton reserva-cuenta" aria-hidden="true" data-testid="reserva-cuenta"></span>
              }
            }
            <!--
              Carga diferida en las dos interfaces: el botón y el panel de accesibilidad no entran en el bundle inicial.
              Un bloque por interfaz: al cambiar de una a otra (superficie todo) se crea de nuevo, como el resto de la cabecera.
            -->
            @if (enBackoffice()) {
              @defer (on idle) {
                <qx-boton-accesibilidad />
              } @placeholder {
                <span class="qx-reserva-boton" aria-hidden="true" data-testid="reserva-accesibilidad"></span>
              }
            } @else {
              @defer (on idle) {
                <qx-boton-accesibilidad />
              } @placeholder {
                <span class="qx-reserva-boton" aria-hidden="true" data-testid="reserva-accesibilidad"></span>
              }
            }
            <qx-tema-toggle />
          </div>
        </div>
      </header>
    }

    @if (mostrarFranja()) {
      <!-- Franja de privacidad en el flujo, bajo la cabecera; la altura reservada evita que el contenido salte -->
      @defer (on immediate) {
        <qx-franja-privacidad />
      } @placeholder {
        <div class="qx-reserva-franja" aria-hidden="true" data-testid="reserva-franja"></div>
      }
    }

    <main id="contenido" class="contenido" [class.documento]="modoDocumento()" tabindex="-1">
      <router-outlet />
    </main>

    @if (hayAvisosPwa()) {
      <!-- Carga diferida: el código de los avisos no entra en el bundle inicial -->
      @defer {
        <aside class="avisos-pwa" aria-label="Avisos de la aplicación" data-testid="avisos-pwa">
          <qx-aviso-actualizacion />
          @if (!enBackoffice()) {
            <qx-aviso-instalacion />
          }
        </aside>
      }
    }

    @if (!modoDocumento()) {
      <footer class="pie" [class.con-asistente]="mostrarAsistente()">
        <div class="qx-container fila">
          @if (enBackoffice()) {
            <p class="sin-datos" data-testid="pie-sin-datos">Entorno del personal de validación. Cada acceso a una evidencia queda registrado.</p>
          } @else {
            <p class="sin-datos" data-testid="pie-sin-datos">
              Tratamos tus datos según la
              <a routerLink="/privacidad/politica" data-testid="pie-sin-datos-politica">Política de privacidad</a>. La
              verificación pública no muestra datos personales.
            </p>
          }
          <a [routerLink]="rutaVerificar()" class="verificar" data-testid="pie-verificar">Verificar un expediente</a>
          @if (enBackoffice()) {
            @defer {
              <qx-boton-portal testid="pie-ir-portal" />
            }
          }
        </div>
        <!-- Pie institucional diferido: llega al acercarse a la vista y no pesa en el bundle inicial -->
        @if (enBackoffice()) {
          @defer (on viewport) {
            <qx-pie-personal [conAsistente]="mostrarAsistente()" />
          } @placeholder {
            <div class="qx-reserva-pie compacta" aria-hidden="true"></div>
          }
        } @else {
          @defer (on viewport) {
            <qx-pie-portal />
          } @placeholder {
            <div class="qx-reserva-pie" aria-hidden="true" data-testid="reserva-pie"></div>
          }
        }
      </footer>

      <!-- La interfaz del backoffice no tiene barra inferior: su navegación vive en la subnavegación del backoffice. -->
      @if (!enBackoffice()) {
      <nav class="nav nav-movil" aria-label="Principal (móvil)">
        <ul>
          @for (enlace of enlaces(); track enlace.ruta) {
            <li>
              <a
                [routerLink]="enlace.ruta"
                routerLinkActive="activo"
                ariaCurrentWhenActive="page"
                [routerLinkActiveOptions]="{ exact: !!enlace.exacto }"
              >
                <ng-icon [name]="enlace.icono" size="24" strokeWidth="1.5" aria-hidden="true" />
                <span>{{ enlace.etiqueta }}</span>
              </a>
            </li>
          }
          <!-- «Más» es un botón diferido con su hueco reservado: la barra conserva sus cuatro enlaces y la hoja se carga al pulsarlo -->
          <li>
            @defer (on idle) {
              <qx-boton-mas />
            } @placeholder {
              <span class="qx-reserva-boton" aria-hidden="true"></span>
            }
          </li>
        </ul>
      </nav>
      }
    }

    @if (mostrarAsistente()) {
      <!-- Carga diferida: el lanzador llega en reposo y el panel con import() al primer clic -->
      @defer (on idle) {
        <qx-asistente-lanzador />
      }
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 100dvh; }
    .saltar { position: absolute; left: -999px; top: var(--qx-space-2); background: var(--qx-bg); padding: var(--qx-space-2) var(--qx-space-3); border-radius: var(--qx-radius); z-index: 20; }
    .saltar:focus { left: var(--qx-space-2); }
    .cabecera { border-bottom: 1px solid var(--qx-border-soft); background: var(--qx-bg); position: sticky; top: 0; z-index: 10; }
    .fila { display: flex; align-items: center; gap: var(--qx-space-4); min-height: 64px; }
    .marca { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); padding-inline: var(--qx-space-1); border-radius: var(--qx-radius); text-decoration: none; }
    .nav ul { display: flex; list-style: none; margin: 0; padding: 0; gap: var(--qx-space-1); }
    .nav a { display: inline-flex; align-items: center; gap: var(--qx-space-1); min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border-radius: var(--qx-radius); color: var(--qx-text-body); text-decoration: none; font-weight: var(--qx-weight-bold); }
    .nav a:hover { background: var(--qx-bg-subtle); color: var(--qx-text); }
    .nav a.activo { color: var(--qx-text-link); }
    .nav-escritorio { margin-left: auto; }
    .entorno {
      display: inline-flex; align-items: center; min-height: 32px; padding: 0 var(--qx-space-3); border-radius: var(--qx-radius);
      background: var(--qx-dark); color: var(--qx-white); font: var(--qx-weight-bold) var(--qx-size-sm) / 1 var(--qx-font); white-space: nowrap;
    }
    /* Los botones de la cabecera van juntos, a 8 px entre sí; en el móvil del backoffice bajan a una segunda fila. */
    .acciones { display: flex; flex: none; align-items: center; gap: var(--qx-space-2); }
    @media (min-width: 1024px) { .reserva-cuenta { inline-size: 7.5rem; } }
    .contenido { flex: 1; padding-block: var(--qx-space-5) var(--qx-space-6); }
    .contenido:focus { outline: none; }
    .pie { border-top: 1px solid var(--qx-border-soft); background: var(--qx-bg-subtle); }
    /* El aviso y la banda de documentos comparten una franja compacta: sin el alto mínimo de la cabecera. */
    .pie .fila { min-height: 0; flex-wrap: wrap; justify-content: space-between; padding-block: var(--qx-space-2) var(--qx-space-1); }
    .sin-datos { margin: 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .verificar { min-height: var(--qx-tap-min); display: inline-flex; align-items: center; font-weight: var(--qx-weight-bold); }
    .nav-movil { display: none; }
    @media (max-width: 767px) {
      .nav-escritorio { display: none; }
      .nav-movil { display: block; position: fixed; inset-inline: 0; bottom: 0; z-index: 10; background: var(--qx-bg); border-top: 1px solid var(--qx-border-soft); padding-bottom: env(safe-area-inset-bottom); }
      .nav-movil ul { justify-content: space-around; }
      .nav-movil a { flex-direction: column; gap: 2px; padding: var(--qx-space-1); min-width: var(--qx-tap-min); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-regular); }
      .contenido { padding-bottom: calc(var(--qx-space-8) + var(--qx-tap-min)); }
      .pie { padding-bottom: calc(var(--qx-tap-min) + var(--qx-space-3)); }
      .marca { margin-right: auto; }
      /*
       * Cabecera del backoffice en el móvil: marca, etiqueta del entorno y tres botones no caben en una fila de 320 px.
       * La fila se parte: la etiqueta se queda junto a la marca (su texto se divide en dos líneas si hace falta) y las
       * acciones bajan juntas, alineadas a la derecha. Con dos filas deja de ser fija para no tapar el foco (WCAG 2.4.11);
       * Bandeja y Verificar siguen en la barra inferior.
       */
      .cabecera.personal { position: static; }
      .personal .fila { flex-wrap: wrap; gap: var(--qx-space-2) var(--qx-space-3); padding-block: var(--qx-space-2); }
      .personal .entorno { flex: 1 1 0; max-width: max-content; justify-content: center; padding-block: var(--qx-space-1); white-space: normal; line-height: 1.2; text-align: center; }
      .personal .acciones { margin-left: auto; }
    }
    .contenido.documento { padding: 0; }
    .avisos-pwa {
      position: sticky; bottom: var(--qx-space-4); z-index: 9; display: grid; gap: var(--qx-space-2);
      width: min(100% - 2 * var(--qx-space-4), 480px); margin: 0 var(--qx-space-4) var(--qx-space-4) auto;
      pointer-events: none;
    }
    .avisos-pwa > * { pointer-events: auto; }
    @media (max-width: 767px) {
      .avisos-pwa {
        position: fixed; inset-inline: var(--qx-space-3); margin: 0; width: auto;
        bottom: calc(var(--qx-tap-min) + 2 * var(--qx-space-1) + 1px + env(safe-area-inset-bottom) + var(--qx-space-2));
      }
    }
    /*
     * Alto de la barra inferior del móvil, que heredan el lanzador del asistente y los avisos: 0 en la interfaz del
     * backoffice, que no tiene barra y tampoco reserva su espacio abajo.
     */
    @media (max-width: 767px) {
      :host { --qx-alto-barra-movil: calc(var(--qx-tap-min) + 2 * var(--qx-space-1) + 1px + env(safe-area-inset-bottom)); }
      :host(.sin-barra-movil) { --qx-alto-barra-movil: 0px; }
      :host(.sin-barra-movil) .contenido { padding-bottom: var(--qx-space-7); }
      :host(.sin-barra-movil) .pie { padding-bottom: 0; }
      :host(.sin-barra-movil) .avisos-pwa { bottom: calc(env(safe-area-inset-bottom) + var(--qx-space-3)); }
    }
  `,
})
export class AppComponent {
  private readonly sesion = inject(SesionService);
  private readonly router = inject(Router);
  private readonly instalacion = inject(InstalacionPwaService);
  private readonly actualizacion = inject(ActualizacionPwaService);
  private readonly privacidad = inject(PreferenciasPrivacidadService);

  /** Superficie de este despliegue (DA-54). */
  protected readonly esSuperficieBackoffice = inject(SUPERFICIE) === 'backoffice';

  /**
   * true cuando la ruta hoja es un documento. Se decide en `ResolveEnd` (estado futuro, antes de
   * activar la pantalla) y se confirma al terminar, cancelar o fallar la navegación. Sin zone.js.
   */
  protected readonly modoDocumento = toSignal(
    this.router.events.pipe(
      filter(esEventoConEstado),
      map((e) => layoutDeHoja(e instanceof ResolveEnd ? e.state.root : this.router.routerState.snapshot.root) === 'documento'),
    ),
    { initialValue: false },
  );

  /**
   * URL que decide la maquetación. Arranca en la ruta del navegador (`Location.path()`, sin la base) y no en
   * `router.url`, que vale `/` hasta que termina la navegación inicial: al recargar `/backoffice/**` en `todo` la
   * cabecera del personal se pinta desde el primer render, mientras `rolGuard` espera la sesión. Sigue la URL pedida
   * en `NavigationStart`, la definitiva en `NavigationEnd` y, si la navegación se cancela o falla, vuelve a la vigente.
   */
  private readonly url = toSignal(
    this.router.events.pipe(
      filter(esEventoDeUrl),
      map((e) => urlDeEvento(e, this.router.url)),
      filter((url): url is string => url !== null),
    ),
    { initialValue: urlDeArranque(this.router.navigated, this.router.url, inject(Location).path()) },
  );

  /** Interfaz del backoffice: la superficie `backoffice` entera o, en `todo`, las rutas del backoffice (DA-54). */
  protected readonly enBackoffice = computed(() => this.esSuperficieBackoffice || esRutaBackoffice(this.url()));

  /** En `/reportar` los avisos de la PWA esperan: no se interrumpe una captura. */
  protected readonly enCaptura = computed(() => enFlujoDeCaptura(this.url()));

  /**
   * Franja de privacidad: en la interfaz ciudadana mientras la decisión esté pendiente, salvo en `/reportar` (no se
   * interrumpe una captura) y en modo documento (se imprime o se comparte).
   */
  protected readonly mostrarFranja = computed(
    () => !this.enBackoffice() && this.privacidad.pendiente() && !this.enCaptura() && !this.modoDocumento(),
  );

  /** El contenedor de avisos solo existe si hay algo que avisar (sin landmark vacío). */
  protected readonly hayAvisosPwa = computed(
    () =>
      !this.modoDocumento() &&
      !this.enCaptura() &&
      ((this.instalacion.aviso() !== 'ninguno' && !this.enBackoffice()) || this.actualizacion.nuevaVersion()),
  );

  /** Rol de `perfiles.rol` (nunca del JWT): solo con validador o administrador existe «Ir al backoffice». */
  protected readonly esBackoffice = this.sesion.esBackoffice;

  /** «Verificar» de la cabecera y el pie: dentro del backoffice no se sale al portal. */
  protected readonly rutaVerificar = computed(() => rutaVerificacion(this.enBackoffice(), this.esBackoffice()));

  protected readonly enlaces = computed<readonly Enlace[]>(() => (this.enBackoffice() ? enlacesBackoffice() : ENLACES_BASE));

  /** Sin `PUBLIC_API_URL` no hay asistente. */
  private readonly asistenteConfigurado = environment.apiUrl.trim() !== '';

  /** Lanzador del asistente: ver la descripción del componente. */
  protected readonly mostrarAsistente = computed(
    () =>
      this.asistenteConfigurado &&
      !this.modoDocumento() &&
      !this.enCaptura() &&
      !this.hayAvisosPwa() &&
      asistenteVisibleEn(this.url(), this.enBackoffice(), this.esBackoffice()),
  );
}
