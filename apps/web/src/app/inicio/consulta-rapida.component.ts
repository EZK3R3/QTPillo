import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCar } from '@ng-icons/lucide';

import { IsologoComponent } from '../compartido/ui/isologo.component';

/**
 * Banda «Consulta rápida» del cierre de la portada: fondo oscuro de marca, símbolo de QTPillo en negativo, acceso
 * sólido a pico y placa y enlace al catálogo de infracciones. Componente propio para que cada hoja de estilos quede
 * bajo el presupuesto de 4 kB por componente (`angular.json`).
 */
@Component({
  selector: 'qx-consulta-rapida',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon, IsologoComponent],
  viewProviders: [provideIcons({ lucideCar })],
  template: `
    <section class="banda" aria-labelledby="titulo-consulta" data-testid="consulta-rapida">
      <div class="qx-container banda-fila">
        <qx-isologo class="simbolo" variante="negativo" [tamano]="88" etiqueta="" />
        <div class="banda-texto">
          <h2 id="titulo-consulta">Consulta rápida</h2>
          <p>¿Tu vehículo tiene pico y placa hoy? Revísalo en segundos. La placa no sale de tu teléfono.</p>
        </div>
        <div class="banda-acciones">
          <a class="solido" routerLink="/infracciones/pico-y-placa" data-testid="lnk-pico-y-placa-inicio">
            <ng-icon name="lucideCar" size="24" strokeWidth="1.5" aria-hidden="true" />Consultar pico y placa
          </a>
          <a routerLink="/infracciones">Ver infracciones y valores</a>
        </div>
      </div>
    </section>
  `,
  styles: `
    :host { display: block; margin-top: var(--qx-space-8); }
    .banda { background: var(--qx-dark); color: var(--qx-white); padding-block: var(--qx-space-6); }
    .banda-fila { display: flex; flex-direction: column; gap: var(--qx-space-4); }
    .simbolo { align-self: flex-start; }
    h2, p { color: var(--qx-white); margin: 0; }
    p { margin-top: var(--qx-space-1); }
    .banda-acciones { display: flex; flex-wrap: wrap; gap: var(--qx-space-3); }
    a {
      display: inline-flex; align-items: center; gap: var(--qx-space-2); min-height: var(--qx-tap-min);
      padding-inline: var(--qx-space-3); border-radius: var(--qx-radius); font-weight: var(--qx-weight-bold); text-decoration: none;
      color: var(--qx-white);
    }
    a.solido { background: var(--qx-white); color: var(--qx-dark); padding-inline: var(--qx-space-5); }
    a:focus-visible { outline: 2px solid var(--qx-white); outline-offset: 2px; }
    @media (min-width: 960px) {
      .banda-fila { flex-direction: row; align-items: center; }
      .banda-texto { flex: 1; }
    }
  `,
})
export class ConsultaRapidaComponent {}
