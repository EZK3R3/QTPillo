import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCar, lucideListChecks, lucideQrCode } from '@ng-icons/lucide';

import { EsqueletoComponent } from '../compartido/ui/esqueleto.component';
import { PanelAccesoComponent } from '../funcionalidades/cuenta/panel-acceso.component';
import { RecordatorioPicoPlacaComponent } from '../funcionalidades/infracciones/recordatorio-pico-placa.component';
import { ConsultaRapidaComponent } from './consulta-rapida.component';
import { GarantiasPortadaComponent } from './garantias-portada.component';
import { HeroeComponent } from './heroe.component';
import { PasosPortadaComponent } from './pasos-portada.component';
import { SeguridadPrimeroComponent } from './seguridad-primero.component';

interface Acceso {
  readonly ruta: string;
  readonly titulo: string;
  readonly texto: string;
  readonly icono: string;
  readonly testid: string;
}

/** Accesos bajo el héroe: historial, herramienta del día y verificación. «Consultar infracciones» vive en el héroe. */
export const ACCESOS: readonly Acceso[] = [
  { ruta: '/mis-reportes', titulo: 'Mis reportes', texto: 'Sigue en qué va cada uno.', icono: 'lucideListChecks', testid: 'lnk-mis-reportes' },
  { ruta: '/infracciones/pico-y-placa', titulo: 'Pico y placa hoy', texto: 'Consulta y recuerda tu dígito.', icono: 'lucideCar', testid: 'lnk-pico-y-placa-hoy' },
  { ruta: '/verificar', titulo: 'Verificar expediente', texto: 'Comprueba que nada se alteró.', icono: 'lucideQrCode', testid: 'lnk-verificar' },
];

/**
 * Portada = hub del ciudadano (R1, S1–S4, S9). La primera impresión es el héroe (`qx-heroe`): símbolo animado y letras
 * de QTPillo centrados, una frase, el CTA dominante «Reportar» y dos accesos directos (consultar infracciones y la
 * cuenta). Lo demás se reparte hacia abajo: tres accesos rápidos (Mis reportes, Pico y placa hoy, Verificar), «Tu
 * cuenta» con el panel de acceso (`qx-panel-acceso`) y el semáforo del dígito recordado (`qx-recordatorio-pico-placa`),
 * ambos diferidos (`@defer (on idle)`: no pesan en la portada ni retrasan el CTA), cómo funciona, lo que garantizamos,
 * «Tu seguridad primero» y la consulta rápida de pico y placa. Abrirla NO crea sesión ni llama a Auth. Un único botón
 * propio: `btn-reportar`. Las secciones entran con un desplazamiento suave al llegar a la vista (animación ligada al
 * scroll, solo si el navegador la soporta y sin movimiento reducido; sin cambiar la opacidad del texto).
 */
@Component({
  selector: 'qx-inicio',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    NgIcon,
    ConsultaRapidaComponent,
    EsqueletoComponent,
    GarantiasPortadaComponent,
    HeroeComponent,
    PanelAccesoComponent,
    PasosPortadaComponent,
    RecordatorioPicoPlacaComponent,
    SeguridadPrimeroComponent,
  ],
  viewProviders: [provideIcons({ lucideCar, lucideListChecks, lucideQrCode })],
  template: `
    <div class="inicio" data-testid="pantalla-inicio">
      <qx-heroe />

      <nav class="qx-container accesos revelar" aria-label="Accesos rápidos">
        <ul>
          @for (a of accesos; track a.ruta) {
            <li>
              <a [routerLink]="a.ruta" [attr.data-testid]="a.testid">
                <span class="icono-acceso" aria-hidden="true"><ng-icon [name]="a.icono" size="24" strokeWidth="1.5" /></span>
                <span class="titulo-acceso">{{ a.titulo }}</span>
                <span class="detalle-acceso">{{ a.texto }}</span>
              </a>
            </li>
          }
        </ul>
      </nav>

      <section class="qx-container cuenta revelar" aria-label="Tu cuenta" data-testid="seccion-cuenta">
        <!-- Diferido: panel de acceso y recordatorio no pesan en la portada ni retrasan el CTA. -->
        @defer (on idle) {
          <qx-panel-acceso />
          <qx-recordatorio-pico-placa />
        } @placeholder {
          <div class="reserva" aria-hidden="true"><qx-esqueleto [lineas]="3" alto="20px" /></div>
        }
      </section>

      <qx-pasos-portada class="bloque revelar" />
      <qx-garantias-portada class="bloque revelar" />
      <qx-seguridad-primero class="revelar" />
      <qx-consulta-rapida />
    </div>
  `,
  styles: `
    :host { display: block; }
    .inicio { margin-top: calc(-1 * var(--qx-space-5)); }
    .accesos ul { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--qx-space-2); margin: 0; padding: 0; list-style: none; }
    .accesos a {
      display: flex; flex-direction: column; align-items: center; gap: var(--qx-space-2); height: 100%; box-sizing: border-box;
      padding: var(--qx-space-3) var(--qx-space-2); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg);
      background: var(--qx-bg); color: var(--qx-text-body); text-align: center; text-decoration: none;
      transition: border-color 150ms, box-shadow 150ms, transform 150ms;
    }
    .accesos a:hover { border-color: var(--qx-text-link); box-shadow: var(--qx-shadow-1); transform: translateY(-2px); }
    .icono-acceso {
      display: grid; place-items: center; width: 48px; height: 48px; border-radius: 50%;
      background: color-mix(in srgb, var(--qx-text-link) 10%, transparent); color: var(--qx-text-link);
    }
    .titulo-acceso { font-weight: var(--qx-weight-bold); color: var(--qx-text); line-height: 1.25; }
    .detalle-acceso { display: none; font-size: var(--qx-size-sm); color: var(--qx-text-muted); line-height: var(--qx-lh-sm); }
    .cuenta { display: grid; gap: var(--qx-space-4); margin-top: var(--qx-space-7); }
    .reserva { padding: var(--qx-space-5); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg); }
    .bloque { margin-top: var(--qx-space-8); }
    @media (min-width: 640px) {
      .detalle-acceso { display: block; }
      .accesos a { padding: var(--qx-space-4); }
    }
    @media (min-width: 960px) {
      .accesos { max-width: 880px; }
      .cuenta { grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; }
    }
    /*
     * Entrada de las secciones ligada al scroll: solo desplazamiento (la opacidad del texto no cambia). La regla global de
     * «Movimiento reducido» acorta duraciones, que no aplican a una animación ligada al scroll: se apaga aquí también.
     */
    @supports (animation-timeline: view()) {
      @media (prefers-reduced-motion: no-preference) {
        .revelar { animation: revelar linear both; animation-timeline: view(); animation-range: entry 0% entry 90%; }
        :host-context([data-movimiento='reducido']) .revelar { animation: none; }
      }
    }
    @keyframes revelar { from { transform: translateY(40px) scale(0.98); } to { transform: none; } }
  `,
})
export class InicioComponent {
  protected readonly accesos = ACCESOS;
}
