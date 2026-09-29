import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCamera } from '@ng-icons/lucide';

/**
 * CTA principal de la portada (`data-testid="btn-reportar"`): la única acción dominante. Un `<button>` que navega a
 * `/reportar`, con la cámara y los tres trazos de captura del símbolo de QTPillo. En reposo el halo respira y un brillo
 * lo recorre cada pocos segundos; con hover o foco los trazos destellan y el botón pasa al azul eléctrico. `atento`
 * avisa a la portada (el símbolo del héroe abre el ojo). Sin animación con movimiento reducido.
 */
@Component({
  selector: 'qx-boton-reportar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon],
  viewProviders: [provideIcons({ lucideCamera })],
  template: `
    <button
      type="button"
      class="cta"
      data-testid="btn-reportar"
      (click)="reportar()"
      (pointerenter)="atento.emit(true)"
      (pointerleave)="atento.emit(false)"
      (focus)="atento.emit(true)"
      (blur)="atento.emit(false)"
    >
      <span class="camara" aria-hidden="true">
        <ng-icon name="lucideCamera" size="26" strokeWidth="1.75" />
        <span class="rayos"><i></i><i></i><i></i></span>
      </span>
      <span class="texto">Reportar</span>
    </button>
  `,
  styles: `
    :host { display: block; }
    .cta {
      position: relative; isolation: isolate; overflow: hidden;
      display: flex; align-items: center; justify-content: center; gap: 20px;
      width: 100%; min-height: 64px; padding: var(--qx-space-2) var(--qx-space-6);
      border: 0; border-radius: var(--qx-radius-lg); cursor: pointer;
      background: var(--qx-btn-bg); color: var(--qx-btn-fg);
      font: var(--qx-weight-bold) 22px / 1 var(--qx-font); letter-spacing: 0.01em;
      box-shadow: 0 12px 28px -12px color-mix(in srgb, var(--qx-blue) 70%, transparent);
      transition: background-color 180ms, color 180ms, transform 180ms, box-shadow 180ms;
    }
    .cta:hover { background: var(--qx-blue); color: var(--qx-white); transform: translateY(-2px); }
    .cta:active { transform: translateY(0) scale(0.98); }
    .cta:focus-visible { box-shadow: var(--qx-focus-ring), 0 12px 28px -12px color-mix(in srgb, var(--qx-blue) 70%, transparent); }
    /* Brillo que recorre el botón */
    .cta::before {
      content: ''; position: absolute; inset: 0 auto 0 -60%; z-index: -1; width: 45%;
      background: linear-gradient(100deg, transparent, color-mix(in srgb, var(--qx-white) 26%, transparent), transparent);
      transform: skewX(-18deg) translateX(-120%); pointer-events: none;
    }
    .camara { position: relative; display: inline-grid; place-items: center; width: 40px; height: 40px; border-radius: 50%; background: color-mix(in srgb, currentColor 14%, transparent); }
    /* Los tres trazos de captura del símbolo, junto a la cámara */
    /* Los tres trazos de captura del símbolo salen de la cámara hacia arriba y a la derecha, como un destello. */
    .rayos { position: absolute; left: 50%; top: 50%; width: 0; height: 0; }
    .rayos i {
      --a: -50deg; position: absolute; left: 0; top: -1.25px; width: 7px; height: 2.5px; border-radius: 3px;
      background: currentColor; transform-origin: 0 50%; transform: rotate(var(--a)) translateX(24px); transition: transform 200ms ease-out;
    }
    .rayos i:nth-child(1) { --a: -84deg; }
    .rayos i:nth-child(3) { --a: -16deg; }
    .cta:is(:hover, :focus-visible) .rayos i { transform: rotate(var(--a)) translateX(24px) scaleX(1.6); }
    .texto { position: relative; }
    @media (prefers-reduced-motion: no-preference) {
      .cta { animation: respirar 2.8s ease-out 1.4s infinite; }
      .cta::before { animation: brillo 5.6s ease-in-out 1.8s infinite; }
      .cta:is(:hover, :focus-visible) { animation: none; }
      .rayos { animation: clic 5.6s ease-in-out 2.4s infinite; }
      .cta:is(:hover, :focus-visible) .rayos i { animation: destello 700ms ease-in-out infinite; }
    }
    @keyframes respirar {
      0% { box-shadow: 0 12px 28px -12px color-mix(in srgb, var(--qx-blue) 70%, transparent), 0 0 0 0 color-mix(in srgb, var(--qx-blue) 45%, transparent); }
      70%, 100% { box-shadow: 0 12px 28px -12px color-mix(in srgb, var(--qx-blue) 70%, transparent), 0 0 0 14px transparent; }
    }
    @keyframes brillo { 0%, 55% { transform: skewX(-18deg) translateX(-120%); } 85%, 100% { transform: skewX(-18deg) translateX(420%); } }
    @keyframes destello { 50% { opacity: 0.35; } }
    @keyframes clic { 0%, 92% { transform: scale(1); } 95% { transform: scale(0.8); } 98% { transform: scale(1.18); } 100% { transform: scale(1); } }
    @media (forced-colors: active) { .cta { border: 2px solid ButtonText; } .cta::before { display: none; } }
  `,
})
export class BotonReportarComponent {
  private readonly router = inject(Router);

  /** Hover o foco sobre el CTA. */
  readonly atento = output<boolean>();

  protected reportar(): void {
    void this.router.navigate(['/reportar']);
  }
}
