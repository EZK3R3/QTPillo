import { ChangeDetectionStrategy, Component } from '@angular/core';
import type { Routes } from '@angular/router';
import { RouterLink } from '@angular/router';

import { proveedoresCaptura } from './proveedores';
import { ReportarComponent } from './reportar.component';
import { VigilanciaComponent } from './vigilancia/vigilancia.component';

/**
 * Deep-link conservado para `/reportar/vigilancia`: el modo vive ahora dentro de Reportar, pero la ruta no se elimina
 * (no se rompen marcadores ni pruebas). Antepone un aviso con enlace a `/reportar` y conserva la pantalla de vigilancia
 * tal cual, sin ingesta, cola ni sesión.
 */
@Component({
  selector: 'qx-vigilancia-movida',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, VigilanciaComponent],
  template: `
    <section class="aviso-movida" data-testid="vigilancia-movida">
      <p role="status">La vigilancia ahora vive dentro de Reportar, junto con la foto.</p>
      <a routerLink="/reportar" data-testid="enlace-reportar">Ir a Reportar</a>
    </section>
    <qx-vigilancia />
  `,
  styles: `
    .aviso-movida {
      display: flex;
      flex-direction: column;
      gap: var(--qx-space-2);
      margin: var(--qx-space-3) var(--qx-space-4);
      padding: var(--qx-space-3);
      border: 1px solid var(--qx-border-soft);
      border-radius: var(--qx-radius);
      background: var(--qx-bg-subtle);
    }
    .aviso-movida p { margin: 0; color: var(--qx-text-body); }
    .aviso-movida a { color: var(--qx-text-link); font-weight: var(--qx-weight-bold); min-height: var(--qx-tap-min); display: inline-flex; align-items: center; }
  `,
})
export class VigilanciaMovidaComponent {}

/**
 * `/reportar`. Los proveedores eligen el adaptador de ingesta según `environment.ingestaAdaptador`.
 * `vigilancia` cuelga sin esos proveedores: captura y revisa clips locales sin ingesta, cola ni sesión.
 */
export const CAPTURA_ROUTES: Routes = [
  {
    path: '',
    title: 'Reportar — QTPillo',
    providers: proveedoresCaptura(),
    component: ReportarComponent,
  },
  {
    path: 'vigilancia',
    title: 'Vigilancia — QTPillo',
    component: VigilanciaMovidaComponent,
  },
];
