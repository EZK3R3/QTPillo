import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBookOpen, lucideUserRound } from '@ng-icons/lucide';

import { SesionService } from '../compartido/clientes/sesion.service';
import { LogoComponent } from '../compartido/ui/logo.component';
import { SimboloVivoComponent } from '../compartido/ui/simbolo-vivo.component';
import { BotonReportarComponent } from './boton-reportar.component';

/** Acceso a la cuenta del héroe: a qué lleva, con qué nombre y en qué estado (`data-estado`). */
export interface AccesoCuenta {
  readonly estado: 'ingresar' | 'cuenta';
  readonly etiqueta: string;
  readonly ruta: string;
}

/**
 * Acceso a la cuenta en el héroe, con la misma lógica que `qx-boton-cuenta` de la cabecera: `null` mientras se lee la
 * sesión (no parpadea de un nombre al otro); «Iniciar sesión» a `/ingresar` sin sesión o con la sesión anónima del
 * teléfono, que no es una cuenta; «Mi cuenta» a `/mi-cuenta` con una cuenta. Solo lee el estado que ya existe: la
 * portada no crea sesión.
 */
export function accesoCuenta(cargando: boolean, tieneSesion: boolean, esAnonimo: boolean): AccesoCuenta | null {
  if (cargando) return null;
  return tieneSesion && !esAnonimo
    ? { estado: 'cuenta', etiqueta: 'Mi cuenta', ruta: '/mi-cuenta' }
    : { estado: 'ingresar', etiqueta: 'Iniciar sesión', ruta: '/ingresar' };
}

/**
 * Héroe de la portada (la primera impresión): el símbolo de QTPillo animado y las letras centrados, una sola frase de
 * propósito, el CTA «Reportar» (`qx-boton-reportar`, la acción dominante) y dos accesos directos debajo: «Consultar
 * infracciones» (`/infracciones`) y la cuenta (`accesoCuenta`: «Iniciar sesión» a `/ingresar` o «Mi cuenta» a
 * `/mi-cuenta`; mientras se lee la sesión, su hueco queda reservado). Detrás, anillos que se expanden desde el ojo como
 * la lente de una cámara (decorativos, sin animación con movimiento reducido).
 */
@Component({
  selector: 'qx-heroe',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon, LogoComponent, BotonReportarComponent, SimboloVivoComponent],
  viewProviders: [provideIcons({ lucideBookOpen, lucideUserRound })],
  template: `
    <section class="heroe" aria-labelledby="titulo-inicio" data-testid="heroe">
      <div class="anillos" aria-hidden="true"><i></i><i></i><i></i></div>
      <div class="qx-container contenido">
        <qx-simbolo-vivo class="simbolo" [atento]="atento()" />
        <qx-logo class="letras" forma="letras" variante="marca" [alto]="40" etiqueta="QTPillo" />
        <h1 id="titulo-inicio">¿Viste una infracción? <span class="acento">Repórtala.</span></h1>
        <p class="entrada">Tomas la foto en vivo, protegemos la evidencia y una persona revisa antes de aprobar. Sin dar tu nombre.</p>
        <qx-boton-reportar class="cta" (atento)="atento.set($event)" />
        <nav class="rapidos" aria-label="Accesos principales">
          <a routerLink="/infracciones" data-testid="lnk-infracciones">
            <ng-icon name="lucideBookOpen" size="22" strokeWidth="1.5" aria-hidden="true" />Consultar infracciones
          </a>
          @if (acceso(); as cuenta) {
            <a [routerLink]="cuenta.ruta" data-testid="nav-mi-cuenta" [attr.data-estado]="cuenta.estado">
              <ng-icon name="lucideUserRound" size="22" strokeWidth="1.5" aria-hidden="true" />{{ cuenta.etiqueta }}
            </a>
          } @else {
            <span class="reserva" aria-hidden="true" data-testid="reserva-acceso-cuenta"></span>
          }
        </nav>
      </div>
    </section>
  `,
  styles: `
    :host { display: block; }
    .heroe {
      position: relative; overflow: hidden; isolation: isolate;
      padding-block: var(--qx-space-5) var(--qx-space-7);
      background: radial-gradient(ellipse 70% 55% at 50% 22%, color-mix(in srgb, var(--qx-text-link) 11%, transparent), transparent 70%);
    }
    .contenido { display: flex; flex-direction: column; align-items: center; text-align: center; gap: var(--qx-space-4); }
    .simbolo { width: clamp(128px, 36vw, 188px); margin-bottom: var(--qx-space-1); }
    .letras { margin-top: calc(-1 * var(--qx-space-1)); }
    h1 { margin: var(--qx-space-2) 0 0; max-width: 16ch; font-size: clamp(28px, 7.4vw, 44px); line-height: 1.12; letter-spacing: -0.01em; }
    .acento { color: var(--qx-text-link); }
    .entrada { margin: 0; max-width: 40ch; font-size: 17px; color: var(--qx-text-body); }
    .cta { width: min(100%, 380px); margin-top: var(--qx-space-2); }
    .rapidos { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--qx-space-2); width: min(100%, 380px); }
    .rapidos a {
      display: flex; align-items: center; justify-content: center; gap: var(--qx-space-2); min-height: 52px;
      padding: var(--qx-space-2) var(--qx-space-3); border: 1.5px solid var(--qx-border-soft); border-radius: var(--qx-radius-lg);
      background: var(--qx-bg); color: var(--qx-text); font-weight: var(--qx-weight-bold); line-height: 1.2; text-decoration: none;
      transition: border-color 150ms, color 150ms, transform 150ms;
    }
    .rapidos a:hover { border-color: var(--qx-text-link); color: var(--qx-text-link); transform: translateY(-1px); }
    .rapidos ng-icon { flex: none; color: var(--qx-text-link); }
    .reserva { min-height: 52px; }
    /* Anillos de lente desde el ojo del símbolo */
    .anillos { position: absolute; z-index: -1; left: 50%; top: clamp(70px, 17vw, 108px); width: 0; height: 0; }
    .anillos i {
      position: absolute; left: -130px; top: -130px; width: 260px; height: 260px; border-radius: 50%;
      border: 1.5px solid color-mix(in srgb, var(--qx-text-link) 22%, transparent); opacity: 0;
    }
    @media (prefers-reduced-motion: no-preference) {
      .anillos i { animation: onda 6s cubic-bezier(0.2, 0.6, 0.3, 1) 1.6s infinite; }
      .anillos i:nth-child(2) { animation-delay: 3.6s; }
      .anillos i:nth-child(3) { animation-delay: 5.6s; }
    }
    @keyframes onda { 0% { transform: scale(0.35); opacity: 0.9; } 100% { transform: scale(2.3); opacity: 0; } }
    /* Pantallas bajas: el CTA y los accesos directos siguen en la primera vista, sobre el lanzador del asistente. */
    @media (max-height: 740px) and (max-width: 959px) {
      .heroe { padding-block: var(--qx-space-2) var(--qx-space-6); }
      .contenido { gap: var(--qx-space-3); }
      .simbolo { width: clamp(96px, 28vw, 128px); }
      .letras { zoom: 0.8; }
      h1 { margin-top: 0; font-size: clamp(26px, 6.6vw, 30px); }
      .entrada { font-size: var(--qx-size-body); }
    }
    @media (min-width: 960px) {
      .heroe { padding-block: var(--qx-space-7) var(--qx-space-8); }
      h1 { max-width: 22ch; }
      .entrada { font-size: 19px; }
    }
  `,
})
export class HeroeComponent {
  private readonly sesion = inject(SesionService);

  /** El CTA está señalado: el símbolo abre el ojo. */
  protected readonly atento = signal(false);
  protected readonly acceso = computed(() => accesoCuenta(this.sesion.cargando(), this.sesion.tieneSesion(), this.sesion.esAnonimo()));
}
