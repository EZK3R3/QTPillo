import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';

import { SesionService } from '../clientes/sesion.service';

/*
 * Íconos: trazados de Lucide (ISC, © Lucide Contributors; los mismos que entrega `@ng-icons/lucide`) copiados sin el
 * atributo `xmlns`. No se importan de `@ng-icons/lucide`: ese paquete es un único módulo que comparte el bundle inicial y
 * todo ícono que use un chunk diferido acaba en el inicial (web.md §2); aquí viven solo en el chunk de este botón.
 */
/** lucideLogIn */
export const qxIngresar =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><path d="m10 17 5-5-5-5"></path><path d="M15 12H3"></path><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"></path></svg>';
/** lucideUserRound */
export const qxMiCuenta =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><circle cx="12" cy="8" r="5"></circle><path d="M20 21a8 8 0 0 0-16 0"></path></svg>';

/** Qué muestra el botón: nada mientras se lee la sesión, «Ingresar» sin cuenta y «Mi cuenta» con una. */
export type EstadoBotonCuenta = 'cargando' | 'ingresar' | 'cuenta';

/** Ruta de cada enlace (portal y `todo`; en la superficie `backoffice` el botón no existe). */
export const RUTA_INGRESAR = '/ingresar';
export const RUTA_MI_CUENTA = '/mi-cuenta';

/**
 * Acceso a la cuenta de la cabecera ciudadana (`qx-boton-cuenta`, DA-76, AC-10 E10.3). Sin sesión o con la sesión
 * anónima de reporte: enlace «Ingresar» a `/ingresar`; con una cuenta: «Mi cuenta» a `/mi-cuenta`. Mientras
 * `SesionService.cargando()` no pinta ningún enlace (no parpadea de «Ingresar» a «Mi cuenta»), pero el anfitrión
 * conserva el hueco. Desde 1024 px muestra ícono y texto en 7,5 rem (caben los dos rótulos en los cuatro tamaños de
 * texto: el `rem` escala con ellos); por debajo, solo el ícono en 44 × 44 px con el texto como nombre accesible.
 * `AppComponent` lo carga con `@defer (on idle)` sobre una reserva del mismo tamaño (`.qx-reserva-boton` +
 * `.reserva-cuenta`); al personal le muestra «Ir al backoffice» en su lugar. Solo lee la sesión: abrirlo no llama a Auth.
 */
@Component({
  selector: 'qx-boton-cuenta',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, RouterLink, RouterLinkActive],
  viewProviders: [provideIcons({ qxIngresar, qxMiCuenta })],
  host: { '[attr.data-estado]': 'estado()' },
  template: `
    @switch (estado()) {
      @case ('ingresar') {
        <a
          class="boton"
          [routerLink]="rutaIngresar"
          routerLinkActive="activo"
          ariaCurrentWhenActive="page"
          title="Ingresar"
          data-testid="btn-cabecera-ingresar"
        >
          <ng-icon name="qxIngresar" size="24" strokeWidth="1.5" aria-hidden="true" />
          <span class="texto">Ingresar</span>
        </a>
      }
      @case ('cuenta') {
        <a
          class="boton"
          [routerLink]="rutaMiCuenta"
          routerLinkActive="activo"
          ariaCurrentWhenActive="page"
          title="Mi cuenta"
          data-testid="btn-cabecera-cuenta"
        >
          <ng-icon name="qxMiCuenta" size="24" strokeWidth="1.5" aria-hidden="true" />
          <span class="texto">Mi cuenta</span>
        </a>
      }
    }
  `,
  styles: `
    :host { display: inline-flex; flex: none; min-inline-size: var(--qx-tap-min); min-block-size: var(--qx-tap-min); }
    .boton {
      display: inline-flex; align-items: center; justify-content: center; gap: var(--qx-space-2);
      min-inline-size: var(--qx-tap-min); min-block-size: var(--qx-tap-min); padding: 0;
      border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius);
      color: var(--qx-text-body); text-decoration: none; white-space: nowrap;
      font: var(--qx-weight-bold) var(--qx-size-sm) / 1 var(--qx-font);
    }
    .boton:hover { background: var(--qx-bg-subtle); color: var(--qx-text); }
    .boton.activo { color: var(--qx-text-link); border-color: var(--qx-text-link); }
    .texto { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    @media (min-width: 1024px) {
      :host, .boton { min-inline-size: 7.5rem; }
      .boton { padding: 0 var(--qx-space-3); }
      .texto { position: static; width: auto; height: auto; overflow: visible; clip: auto; }
    }
  `,
})
export class BotonCuentaComponent {
  private readonly sesion = inject(SesionService);

  protected readonly rutaIngresar = RUTA_INGRESAR;
  protected readonly rutaMiCuenta = RUTA_MI_CUENTA;

  /** La sesión anónima de reporte no es una cuenta: sigue mostrando «Ingresar». */
  protected readonly estado = computed<EstadoBotonCuenta>(() => {
    if (this.sesion.cargando()) return 'cargando';
    return this.sesion.tieneSesion() && !this.sesion.esAnonimo() ? 'cuenta' : 'ingresar';
  });
}
