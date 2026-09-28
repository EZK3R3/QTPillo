import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, Injector, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideCircleHelp,
  lucideEye,
  lucideFileText,
  lucideLock,
  lucideMail,
  lucideRoute,
  lucideShieldCheck,
  lucideUserRound,
} from '@ng-icons/lucide';

import { qxAccesibilidad } from '../accesibilidad/iconos-accesibilidad';
import { PanelAccesibilidadService } from '../accesibilidad/panel-accesibilidad.service';
import { entradasHoja } from './rutas-publicas';

/** Datos de la hoja: el botón «Más» que la abrió, que recibe el foco al cerrarla. */
export interface DatosHojaMas {
  readonly origen: HTMLElement;
}

/** Ícono de cada destino (todos ya usados en la app: ninguno engorda el bundle inicial). */
const ICONOS: Readonly<Record<string, string>> = {
  '/verificar': 'lucideShieldCheck',
  '/mi-cuenta': 'lucideUserRound',
  '/como-funciona': 'lucideCircleHelp',
  '/privacidad': 'lucideLock',
  '/terminos': 'lucideFileText',
  '/transparencia': 'lucideEye',
  '/contacto': 'lucideMail',
  '/mapa-del-sitio': 'lucideRoute',
};

/**
 * Hoja «Más» de la navegación móvil (`@angular/cdk/dialog`, anclada abajo): Verificar, Mi cuenta, Cómo funciona,
 * Ajustes de accesibilidad, Centro de privacidad, Términos, Transparencia, Contacto y Mapa del sitio, en el orden de
 * `entradasHoja()`. Foco atrapado, Escape o el fondo la cierran y el foco vuelve al botón «Más». Elegir un destino
 * cierra la hoja; «Ajustes de accesibilidad» la cierra y abre el panel con el botón «Más» como origen del foco.
 */
@Component({
  selector: 'qx-hoja-mas',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon],
  viewProviders: [
    provideIcons({
      lucideCircleHelp,
      lucideEye,
      lucideFileText,
      lucideLock,
      lucideMail,
      lucideRoute,
      lucideShieldCheck,
      lucideUserRound,
      qxAccesibilidad,
    }),
  ],
  host: { 'data-testid': 'hoja-mas' },
  template: `
    <h2 id="qx-hoja-mas-titulo" class="titulo">Más opciones</h2>
    <ul class="lista">
      @for (entrada of entradas; track entrada.testid) {
        <li>
          @if (entrada.tipo === 'ruta') {
            <a class="opcion" [routerLink]="entrada.ruta" [attr.data-testid]="entrada.testid" (click)="cerrar()">
              <ng-icon [name]="icono(entrada.ruta)" size="24" strokeWidth="1.5" aria-hidden="true" />
              {{ entrada.etiqueta }}
            </a>
          } @else {
            <button type="button" class="opcion" aria-haspopup="dialog" [attr.data-testid]="entrada.testid" (click)="ajustesAccesibilidad()">
              <ng-icon name="qxAccesibilidad" size="24" strokeWidth="1.5" aria-hidden="true" />
              {{ entrada.etiqueta }}
            </button>
          }
        </li>
      }
    </ul>
    <button type="button" class="cerrar" data-testid="mas-cerrar" (click)="cerrar()">Cerrar</button>
  `,
  styles: `
    :host {
      display: block; box-sizing: border-box; width: 100%; max-height: 85dvh; overflow: auto;
      padding: var(--qx-space-4) var(--qx-space-4) calc(var(--qx-space-4) + env(safe-area-inset-bottom));
      border-radius: var(--qx-radius-lg) var(--qx-radius-lg) 0 0; background: var(--qx-bg); color: var(--qx-text-body);
      box-shadow: var(--qx-shadow-3);
    }
    .titulo { margin: 0 0 var(--qx-space-2); font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); }
    .lista { display: grid; list-style: none; margin: 0; padding: 0; }
    .opcion {
      display: flex; align-items: center; gap: var(--qx-space-3); box-sizing: border-box; width: 100%; min-height: 48px;
      padding: var(--qx-space-2); border: 0; border-radius: var(--qx-radius); background: transparent; color: var(--qx-text);
      font: var(--qx-weight-bold) var(--qx-size-body) / var(--qx-lh-body) var(--qx-font); text-align: left; text-decoration: none; cursor: pointer;
    }
    .opcion:hover { background: var(--qx-bg-subtle); }
    .opcion ng-icon { flex: none; color: var(--qx-text-link); }
    .cerrar {
      display: flex; align-items: center; justify-content: center; width: 100%; min-height: var(--qx-tap-min); margin-top: var(--qx-space-3);
      border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: transparent; color: var(--qx-text-body);
      font: var(--qx-weight-bold) var(--qx-size-body) / 1.2 var(--qx-font); cursor: pointer;
    }
  `,
})
export class HojaMasComponent {
  private readonly ref = inject<DialogRef<void, HojaMasComponent>>(DialogRef);
  private readonly datos = inject<DatosHojaMas>(DIALOG_DATA);
  private readonly panel = inject(PanelAccesibilidadService);

  protected readonly entradas = entradasHoja();

  protected icono(ruta: string): string {
    return ICONOS[ruta] ?? 'lucideRoute';
  }

  protected cerrar(): void {
    this.ref.close();
  }

  /** Cierra la hoja (el foco vuelve a «Más») y abre el panel de accesibilidad con «Más» como origen. */
  protected ajustesAccesibilidad(): void {
    this.ref.close();
    this.panel.abrir(this.datos.origen);
  }
}

/** Clase del panel de la hoja: `styles.css` la ancla abajo (el diálogo del CDK se centra por defecto). */
export const CLASE_HOJA_INFERIOR = 'qx-hoja-inferior';

/**
 * Abre la hoja anclada abajo, con fondo oscuro, y devuelve el foco a `origen` al cerrarla. No importa
 * `@angular/cdk/overlay`: su entrada pública arrastra el módulo de desplazamiento del CDK y, con él, código de
 * `@angular/core` y de rxjs que acaba en el bundle inicial. El anclaje es una regla de `styles.css` sobre la clase del
 * panel.
 */
export function abrirHojaMas(injector: Injector, origen: HTMLElement): DialogRef<void, HojaMasComponent> {
  return injector.get(Dialog).open<void, DatosHojaMas, HojaMasComponent>(HojaMasComponent, {
    data: { origen },
    ariaLabelledBy: 'qx-hoja-mas-titulo',
    restoreFocus: origen,
    backdropClass: 'cdk-overlay-dark-backdrop',
    panelClass: CLASE_HOJA_INFERIOR,
    width: '100%',
    maxWidth: '100vw',
  });
}
