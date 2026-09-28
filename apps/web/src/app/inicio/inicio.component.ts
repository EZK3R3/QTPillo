import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  signal,
  viewChildren,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowRight,
  lucideBookOpen,
  lucideCamera,
  lucideCar,
  lucideEyeOff,
  lucideFingerprint,
  lucideListChecks,
  lucideQrCode,
  lucideScanEye,
  lucideUserCheck,
  lucideUserRound,
} from '@ng-icons/lucide';

import { BotonComponent } from '../compartido/ui/boton.component';
import { EsqueletoComponent } from '../compartido/ui/esqueleto.component';
import { IsologoComponent } from '../compartido/ui/isologo.component';
import { PatronConvergenciaComponent } from '../compartido/ui/patron-convergencia.component';
import { PanelAccesoComponent } from '../funcionalidades/cuenta/panel-acceso.component';
import { MODO_GALERIA } from '../funcionalidades/captura/galeria/modo-galeria';
import { RecordatorioPicoPlacaComponent } from '../funcionalidades/infracciones/recordatorio-pico-placa.component';
import { CifrasPortadaComponent } from '../funcionalidades/transparencia/cifras-portada.component';
import { ConsultaRapidaComponent } from './consulta-rapida.component';
import { SeguridadPrimeroComponent } from './seguridad-primero.component';

interface Paso {
  readonly titulo: string;
  readonly texto: string;
  readonly icono: string;
}

interface Garantia {
  readonly titulo: string;
  readonly texto: string;
  readonly icono: string;
}

interface Acceso {
  readonly ruta: string;
  readonly titulo: string;
  readonly texto: string;
  readonly icono: string;
  readonly testid: string;
}

/** Accesos del hub: historial, herramienta del día, verificación y catálogo. */
const ACCESOS: readonly Acceso[] = [
  { ruta: '/mis-reportes', titulo: 'Mi historial', texto: 'Sigue en qué va cada reporte.', icono: 'lucideListChecks', testid: 'lnk-mis-reportes' },
  { ruta: '/infracciones/pico-y-placa', titulo: 'Pico y placa hoy', texto: 'Consulta y recuerda tu dígito.', icono: 'lucideCar', testid: 'lnk-pico-y-placa-hoy' },
  { ruta: '/verificar', titulo: 'Verificar un expediente', texto: 'Comprueba que nada se alteró.', icono: 'lucideQrCode', testid: 'lnk-verificar' },
  { ruta: '/infracciones', titulo: 'Infracciones', texto: 'Códigos oficiales y valores.', icono: 'lucideBookOpen', testid: 'lnk-infracciones' },
];

const PASOS: readonly Paso[] = [
  {
    titulo: 'Capturas en vivo',
    texto: 'Abres la cámara desde la app, apuntas y tocas el vehículo. La foto es de este momento: no se eligen imágenes guardadas.',
    icono: 'lucideCamera',
  },
  {
    titulo: 'Protegemos la evidencia',
    texto: 'Tu teléfono le saca una huella única a cada foto. Si alguien cambiara un solo punto de la imagen, la huella dejaría de coincidir.',
    icono: 'lucideFingerprint',
  },
  {
    titulo: 'La IA analiza y propone',
    texto: 'Se comprueba que la imagen sea auténtica y la IA propone el código oficial de la infracción. Propone, no decide.',
    icono: 'lucideScanEye',
  },
  {
    titulo: 'Una persona aprueba o rechaza',
    texto: 'Ninguna infracción se aprueba sin que una persona del equipo de validación la revise. Tú sigues el estado de tu reporte en todo momento.',
    icono: 'lucideUserCheck',
  },
];

/**
 * La primera garantía depende del modo de la galería (DA-61): sin galería la evidencia solo nace en la cámara; con el
 * modo demo declarado (`PUBLIC_CAPTURA_GALERIA=demo`) también se puede subir una foto, y la portada no lo oculta.
 */
const GARANTIA_FOTO: Readonly<Record<'' | 'demo', Garantia>> = {
  '': { titulo: 'Foto en vivo', texto: 'La evidencia nace en la cámara del teléfono; así no se cuelan fotos viejas o editadas.', icono: 'lucideCamera' },
  demo: {
    titulo: 'Foto en vivo',
    texto: 'Foto en vivo por defecto; en esta demostración también puedes subir una foto de galería, que queda marcada como tal.',
    icono: 'lucideCamera',
  },
};

const GARANTIAS: readonly Garantia[] = [
  { titulo: 'Tu identidad no se publica', texto: 'La verificación pública de un expediente no muestra quién lo reportó.', icono: 'lucideEyeOff' },
  {
    titulo: 'La IA no sanciona',
    texto: 'La tecnología ayuda a revisar, pero ninguna infracción se aprueba sin que una persona la revise.',
    icono: 'lucideUserCheck',
  },
  { titulo: 'Todo se puede verificar', texto: 'Cualquier persona puede comprobar que la evidencia de un expediente no se alteró.', icono: 'lucideQrCode' },
];

/**
 * Portada = hub del ciudadano (R1, S1–S4, S9). Una sola acción principal dominante (Reportar), cuatro accesos (Mi
 * historial, Pico y placa hoy, Verificar, Infracciones) y, al lado, el panel de acceso (`qx-panel-acceso`: entrar o crear
 * cuenta con el correo, sin contraseña; saludo y resumen con sesión; «Ir al backoffice» para el personal) y el semáforo
 * de pico y placa del dígito recordado (`qx-recordatorio-pico-placa`). Panel y recordatorio se cargan diferidos: no
 * pesan en la portada ni retrasan el CTA. Abrirla NO crea sesión ni llama a Auth. Debajo: «Tu seguridad primero»
 * (`qx-seguridad-primero`), cómo funciona, lo que garantizamos, el resumen de cifras públicas (`qx-cifras-portada`,
 * `@defer (on viewport)` con espacio reservado) y la consulta rápida de pico y placa
 * (`qx-consulta-rapida`). Ninguno añade botones: la portada conserva un único CTA.
 */
@Component({
  selector: 'qx-inicio',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    NgIcon,
    BotonComponent,
    ConsultaRapidaComponent,
    EsqueletoComponent,
    IsologoComponent,
    PanelAccesoComponent,
    PatronConvergenciaComponent,
    RecordatorioPicoPlacaComponent,
    SeguridadPrimeroComponent,
    CifrasPortadaComponent,
  ],
  viewProviders: [
    provideIcons({
      lucideArrowRight,
      lucideBookOpen,
      lucideCamera,
      lucideCar,
      lucideEyeOff,
      lucideFingerprint,
      lucideListChecks,
      lucideQrCode,
      lucideScanEye,
      lucideUserCheck,
      lucideUserRound,
    }),
  ],
  template: `
    <div data-testid="pantalla-inicio">
      <section class="qx-container portada" aria-labelledby="titulo-inicio">
        <div class="principal">
          <p class="antetitulo">
            <qx-isologo variante="marca" [tamano]="48" etiqueta="" />
            <span>QTPillo · reporte ciudadano de tránsito</span>
          </p>
          <h1 id="titulo-inicio">Viste una infracción de tránsito. Repórtala con una foto que nadie puede alterar.</h1>
          <p class="entrada">
            Tomas la foto en vivo, tocas el vehículo y la envías. Protegemos la evidencia desde tu teléfono y cualquiera
            puede comprobar que no se modificó. Ninguna infracción se aprueba sin que una persona la revise. No te pedimos
            tu nombre.
          </p>
          <qx-boton class="cta-reportar" bloque variante="primaria" [grande]="true" testid="btn-reportar" (pulsado)="irAReportar()">
            <ng-icon name="lucideCamera" size="24" strokeWidth="1.5" aria-hidden="true" />
            Reportar
          </qx-boton>
          <nav class="accesos" aria-label="Accesos rápidos">
            <ul>
              @for (a of accesos; track a.ruta) {
                <li>
                  <a [routerLink]="a.ruta" [attr.data-testid]="a.testid">
                    <span class="icono-acceso" aria-hidden="true"><ng-icon [name]="a.icono" size="24" strokeWidth="1.5" /></span>
                    <span class="texto-acceso">
                      <span class="titulo-acceso">{{ a.titulo }}</span>
                      <span class="detalle-acceso">{{ a.texto }}</span>
                    </span>
                  </a>
                </li>
              }
            </ul>
          </nav>
          <a class="cuenta" routerLink="/mi-cuenta" data-testid="nav-mi-cuenta">
            <ng-icon name="lucideUserRound" size="20" strokeWidth="1.5" aria-hidden="true" />Mi cuenta
          </a>
        </div>

        <div class="lateral">
          <!-- Diferido: panel de acceso y recordatorio no pesan en la portada ni retrasan el CTA. -->
          @defer (on idle) {
            <qx-recordatorio-pico-placa />
            <qx-panel-acceso />
          } @placeholder {
            <div class="reserva" aria-hidden="true"><qx-esqueleto [lineas]="4" alto="20px" /></div>
          }
        </div>
      </section>

      <qx-seguridad-primero />

      <section class="qx-container como" aria-labelledby="titulo-como" data-testid="como-funciona">
        <div class="como-encabezado">
          <h2 id="titulo-como">Cómo funciona</h2>
          <p>Cuatro momentos. Muchas comprobaciones automáticas ayudan a revisar, y la aprobación siempre pasa por una persona.</p>
        </div>
        <div class="como-cuerpo">
          <qx-patron-convergencia class="patron" [activo]="pasoActivo()" />
          <ol class="pasos">
            @for (paso of pasos; track paso.titulo; let i = $index) {
              <li
                #paso
                class="paso"
                [class.activo]="pasoActivo() === i"
                [attr.data-indice]="i"
                [attr.data-testid]="'paso-' + (i + 1)"
                (pointerenter)="pasoActivo.set(i)"
              >
                <span class="numero" aria-hidden="true">{{ i + 1 }}</span>
                <div>
                  <h3><ng-icon [name]="paso.icono" size="20" strokeWidth="1.5" aria-hidden="true" />{{ paso.titulo }}</h3>
                  <p>{{ paso.texto }}</p>
                </div>
              </li>
            }
          </ol>
        </div>
        <a class="mas" routerLink="/infracciones/transparencia" data-testid="lnk-transparencia-inicio">
          Conoce en detalle qué pasa con tu foto <ng-icon name="lucideArrowRight" size="20" strokeWidth="1.5" aria-hidden="true" />
        </a>
      </section>

      <section class="qx-container garantias" aria-labelledby="titulo-garantias" data-testid="garantias">
        <h2 id="titulo-garantias">Lo que garantizamos</h2>
        <ul>
          @for (g of garantias; track g.titulo) {
            <li>
              <span class="icono"><ng-icon [name]="g.icono" size="24" strokeWidth="1.5" aria-hidden="true" /></span>
              <h3>{{ g.titulo }}</h3>
              <p>{{ g.texto }}</p>
            </li>
          }
        </ul>
      </section>

      <!-- Resumen de cifras públicas: llega al acercarse a la vista, con su espacio reservado -->
      @defer (on viewport) {
        <qx-cifras-portada />
      } @placeholder {
        <div class="qx-reserva-cifras" aria-hidden="true" data-testid="reserva-cifras"></div>
      }

      <qx-consulta-rapida />
    </div>
  `,
  styles: `
    :host { display: block; }
    section + section { margin-top: var(--qx-space-8); }
    .portada { display: grid; gap: var(--qx-space-6); padding-block: var(--qx-space-4) 0; }
    .principal { display: flex; flex-direction: column; align-items: flex-start; gap: var(--qx-space-4); min-width: 0; }
    .lateral { display: flex; flex-direction: column; gap: var(--qx-space-4); min-width: 0; }
    .reserva { padding: var(--qx-space-5); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); }
    .cta-reportar { align-self: stretch; }
    .antetitulo { display: flex; align-items: center; gap: var(--qx-space-3); margin: 0; font-weight: var(--qx-weight-bold); color: var(--qx-text-muted); }
    h1 { margin: 0; max-width: 22ch; }
    .entrada { margin: 0; max-width: 56ch; font-size: 18px; }
    .accesos { align-self: stretch; }
    .accesos ul { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--qx-space-2); margin: 0; padding: 0; list-style: none; }
    .accesos a {
      display: flex; align-items: flex-start; gap: var(--qx-space-2); height: 100%; box-sizing: border-box; min-height: 72px;
      padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg);
      background: var(--qx-bg); color: var(--qx-text-body); text-decoration: none; transition: border-color 150ms, box-shadow 150ms;
    }
    .accesos a:hover { border-color: var(--qx-text-link); box-shadow: var(--qx-shadow-1); }
    .accesos a:focus-visible { transition: none; }
    .icono-acceso { flex: none; display: grid; place-items: center; width: 40px; height: 40px; border-radius: 50%; background: var(--qx-bg-subtle); color: var(--qx-text-link); }
    .texto-acceso { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .titulo-acceso { font-weight: var(--qx-weight-bold); color: var(--qx-text); line-height: 1.25; }
    .detalle-acceso { font-size: var(--qx-size-sm); color: var(--qx-text-muted); line-height: var(--qx-lh-sm); }
    .cuenta, .mas {
      display: inline-flex; align-items: center; gap: var(--qx-space-2); min-height: var(--qx-tap-min);
      border-radius: var(--qx-radius); font-weight: var(--qx-weight-bold); text-decoration: none;
    }
    .como-encabezado p { max-width: 56ch; }
    h2, h3 { margin: 0; }
    .como-cuerpo { display: grid; gap: var(--qx-space-5); margin-block: var(--qx-space-5); }
    .patron { width: min(280px, 70vw); margin-inline: auto; }
    .pasos { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--qx-space-3); }
    .paso {
      display: flex; gap: var(--qx-space-3); padding: var(--qx-space-4); border-radius: var(--qx-radius);
      border: 1px solid var(--qx-border-soft); background: var(--qx-bg); transition: border-color 150ms, background-color 150ms;
    }
    .paso.activo { border-color: var(--qx-text-link); background: var(--qx-bg-subtle); }
    .paso h3 { display: flex; align-items: center; gap: var(--qx-space-2); font-size: var(--qx-size-body); line-height: var(--qx-lh-body); }
    .paso p { margin: var(--qx-space-1) 0 0; }
    .numero {
      flex: none; display: grid; place-items: center; width: 32px; height: 32px; border-radius: 50%;
      border: 1.5px solid var(--qx-text-link); color: var(--qx-text-link); font-weight: var(--qx-weight-bold);
    }
    .paso.activo .numero { background: var(--qx-text-link); color: var(--qx-bg); }
    .garantias ul { list-style: none; margin: var(--qx-space-5) 0 0; padding: 0; display: grid; gap: var(--qx-space-4); }
    .garantias li { padding: var(--qx-space-5); border-radius: var(--qx-radius); background: var(--qx-bg-subtle); }
    .garantias p { margin: var(--qx-space-1) 0 0; }
    .icono {
      display: inline-grid; place-items: center; width: 48px; height: 48px; margin-bottom: var(--qx-space-3);
      border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--qx-border), inset 0 0 0 7px var(--qx-bg-subtle), inset 0 0 0 8.5px var(--qx-border-soft);
      color: var(--qx-text-link);
    }
    .garantias h3 { font-size: var(--qx-size-body); line-height: var(--qx-lh-body); }
    @media (min-width: 640px) {
      .garantias ul { grid-template-columns: repeat(2, 1fr); }
      .cta-reportar { align-self: flex-start; min-width: 240px; }
    }
    @media (min-width: 960px) {
      .portada { grid-template-columns: minmax(0, 1.35fr) minmax(320px, 1fr); align-items: start; gap: var(--qx-space-7); }
      .lateral { position: sticky; top: 88px; }
      h1 { font-size: var(--qx-size-display); line-height: var(--qx-lh-display); }
      .como-cuerpo { grid-template-columns: 320px 1fr; align-items: center; gap: var(--qx-space-7); }
      .patron { width: 100%; position: sticky; top: 96px; }
      .garantias ul { grid-template-columns: repeat(4, 1fr); }
    }
  `,
})
export class InicioComponent {
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly pasos = PASOS;
  /** `environment.captura` viaja con MODO_GALERIA en chunks diferidos (portada y captura), nunca en el inicial. */
  protected readonly garantias: readonly Garantia[] = [GARANTIA_FOTO[inject(MODO_GALERIA)], ...GARANTIAS];
  protected readonly accesos = ACCESOS;
  protected readonly pasoActivo = signal<number | null>(0);

  private readonly elementosPaso = viewChildren('paso', { read: ElementRef });

  constructor() {
    // Al desplazarse, el paso que cruza la mitad de la pantalla se resalta en el patrón.
    afterNextRender(() => {
      if (typeof IntersectionObserver !== 'function') return;
      const observador = new IntersectionObserver(
        (entradas) => {
          for (const entrada of entradas) {
            if (entrada.isIntersecting) this.pasoActivo.set(Number((entrada.target as HTMLElement).dataset['indice']));
          }
        },
        { rootMargin: '-45% 0px -45% 0px' },
      );
      for (const el of this.elementosPaso()) observador.observe(el.nativeElement as HTMLElement);
      this.destroyRef.onDestroy(() => observador.disconnect());
    });
  }

  protected irAReportar(): void {
    void this.router.navigate(['/reportar']);
  }
}
