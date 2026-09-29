import { FocusKeyManager, type FocusableOption } from '@angular/cdk/a11y';
import { Dialog } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Directive,
  ElementRef,
  Injector,
  computed,
  inject,
  input,
  linkedSignal,
  viewChild,
  viewChildren,
  type Signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';

import { EsqueletoComponent } from '../../../compartido/ui/esqueleto.component';
import { ATAJOS_GENERALES, abrirAyudaAtajos } from '../ayuda-atajos.component';
import { NavegacionBackofficeComponent } from '../navegacion-backoffice.component';
import { MetricasEvaluacionComponent } from './evaluacion.component';
import { VISTAS_METRICAS, vistaMetricas, type OrigenDato, type VistaMetricas } from './metricas.logica';
import { MetricasImpactoComponent } from './impacto/impacto.component';
import { MetricasOperacionComponent } from './operacion/operacion.component';
import { MetricasUsoComponent } from './uso/uso.component';

/** Lo que el contenedor lee de una vista con origen (Evaluación, Operación, Infracciones y ciudadanía) para `data-origen`. */
interface VistaConOrigen {
  readonly origenActual: Signal<OrigenDato>;
}

/**
 * Pestaña de vista navegable con flechas (`FocusKeyManager`): el `tabindex` itinerante (0 en la seleccionada, -1 en las
 * demás) se enlaza en la plantilla; Enter y Espacio la activan como cualquier botón.
 */
@Directive({ selector: '[qxPestanaVista]' })
export class PestanaVistaDirective implements FocusableOption {
  readonly vista = input.required<VistaMetricas>({ alias: 'qxPestanaVista' });
  private readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef);

  focus(): void {
    this.elemento.nativeElement.focus();
  }
}

/**
 * Métricas de la aplicación (`/backoffice/metricas`, validador y administrador) con cuatro vistas por `?vista=`: «Evaluación»
 * (predeterminada, sin parámetro; las corridas de evaluación con metas, evolución, vistas en vivo y corridas), «Operación»
 * (`metricas_operacion.v1`), «Infracciones y ciudadanía» (`metricas_impacto.v1`) y «Uso de la app» (`metricas_uso.v1`,
 * solo visitas que permitieron la medición). Las
 * pestañas son un `tablist` que se recorre con flechas, Inicio y Fin (`FocusKeyManager`) y se activa con Enter o Espacio;
 * cambiar de vista reescribe `?vista=` con `queryParamsHandling: 'merge'`. Cada vista llega diferida la primera vez que se
 * elige (`@if` sobre `visitadas` con `@defer (on immediate)`) y después se conserva oculta con su estado. Siempre hay
 * un solo `role="tabpanel"` en la página: el de Operación, Infracciones y ciudadanía o Uso cuando están activas, o el de la sección elegida dentro
 * de Evaluación (su contenedor es una región). `data-origen` de `pantalla-metricas` es el origen de lo que muestra la
 * vista activa.
 */
@Component({
  selector: 'qx-metricas',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Las cuatro vistas solo aparecen dentro de @defer: el compilador las carga con import() la primera vez que se eligen
  // (el Sankey de Infracciones y ciudadanía se registra en su propio chunk).
  imports: [
    NavegacionBackofficeComponent,
    EsqueletoComponent,
    PestanaVistaDirective,
    MetricasEvaluacionComponent,
    MetricasOperacionComponent,
    MetricasImpactoComponent,
    MetricasUsoComponent,
  ],
  template: `
    <section class="qx-container backoffice" data-testid="pantalla-metricas" [attr.data-origen]="origenVisible()" [attr.data-vista]="vista()">
      <qx-navegacion-backoffice (ayuda)="abrirAyuda()" />
      <h1>Métricas de la aplicación</h1>

      <div class="vistas" role="tablist" aria-label="Vistas de las métricas">
        @for (v of vistas; track v.id; let i = $index) {
          <button
            type="button"
            role="tab"
            [qxPestanaVista]="v.id"
            [id]="'tab-vista-' + v.id"
            [attr.aria-selected]="vista() === v.id"
            [attr.aria-controls]="'panel-vista-' + v.id"
            [tabindex]="vista() === v.id ? 0 : -1"
            (focus)="teclado.updateActiveItem(i)"
            (keydown)="alTeclear($event)"
            (click)="ir(v.id)"
            [attr.data-testid]="'tab-vista-' + v.id"
          >
            {{ v.etiqueta }}
          </button>
        }
      </div>

      <div id="panel-vista-evaluacion" role="region" aria-labelledby="tab-vista-evaluacion" [hidden]="vista() !== 'evaluacion'">
        @if (visitadas().has('evaluacion')) {
          @defer (on immediate) {
            <qx-metricas-evaluacion #evaluacion />
          } @loading {
            <qx-esqueleto [lineas]="6" alto="28px" />
          }
        }
      </div>
      <div
        id="panel-vista-operacion"
        [attr.role]="vista() === 'operacion' ? 'tabpanel' : null"
        [attr.aria-labelledby]="vista() === 'operacion' ? 'tab-vista-operacion' : null"
        [hidden]="vista() !== 'operacion'"
      >
        @if (visitadas().has('operacion')) {
          @defer (on immediate) {
            <qx-metricas-operacion #operacion />
          } @loading {
            <qx-esqueleto [lineas]="6" alto="28px" />
          }
        }
      </div>
      <div
        id="panel-vista-impacto"
        [attr.role]="vista() === 'impacto' ? 'tabpanel' : null"
        [attr.aria-labelledby]="vista() === 'impacto' ? 'tab-vista-impacto' : null"
        [hidden]="vista() !== 'impacto'"
        data-testid="panel-vista-impacto"
      >
        @if (visitadas().has('impacto')) {
          @defer (on immediate) {
            <qx-metricas-impacto #impacto />
          } @loading {
            <qx-esqueleto [lineas]="6" alto="28px" />
          }
        }
      </div>
      <div
        id="panel-vista-uso"
        [attr.role]="vista() === 'uso' ? 'tabpanel' : null"
        [attr.aria-labelledby]="vista() === 'uso' ? 'tab-vista-uso' : null"
        [hidden]="vista() !== 'uso'"
      >
        @if (visitadas().has('uso')) {
          @defer (on immediate) {
            <qx-metricas-uso />
          } @loading {
            <qx-esqueleto [lineas]="6" alto="28px" />
          }
        }
      </div>
    </section>
  `,
  styles: `
    h1 { margin: 0 0 var(--qx-space-2); }
    .vistas { display: flex; flex-wrap: wrap; gap: var(--qx-space-1); margin: 0 0 var(--qx-space-4); border-bottom: 2px solid var(--qx-border-soft); }
    .vistas button {
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-4); border: 0; border-bottom: 3px solid transparent; margin-bottom: -2px;
      background: transparent; color: var(--qx-text-body); font: var(--qx-weight-bold) var(--qx-size-body) / 1.2 var(--qx-font); cursor: pointer;
    }
    .vistas button[aria-selected='true'] { color: var(--qx-text-link); border-bottom-color: var(--qx-text-link); }
  `,
})
export class MetricasComponent {
  private readonly dialog = inject(Dialog);
  private readonly router = inject(Router);
  private readonly ruta = inject(ActivatedRoute);

  protected readonly vistas = VISTAS_METRICAS;

  /** Vista de `?vista=`; sin parámetro o con uno desconocido, Evaluación. */
  protected readonly vista = toSignal(this.ruta.queryParamMap.pipe(map((p) => vistaMetricas(p.get('vista')))), {
    initialValue: vistaMetricas(this.ruta.snapshot.queryParamMap.get('vista')),
  });

  /** Vistas elegidas al menos una vez: la primera vez llegan diferidas y después se conservan ocultas con su estado. */
  protected readonly visitadas = linkedSignal<VistaMetricas, ReadonlySet<VistaMetricas>>({
    source: this.vista,
    computation: (vista, previo) => new Set([...(previo?.value ?? []), vista]),
  });

  private readonly evaluacion = viewChild<VistaConOrigen>('evaluacion');
  private readonly operacion = viewChild<VistaConOrigen>('operacion');
  private readonly impacto = viewChild<VistaConOrigen>('impacto');
  /** Origen de lo que muestra la vista activa (`real` hasta que la vista llega); la vista de uso no tiene origen. */
  protected readonly origenVisible = computed<OrigenDato | null>(() => {
    switch (this.vista()) {
      case 'evaluacion':
        return this.evaluacion()?.origenActual() ?? 'real';
      case 'operacion':
        return this.operacion()?.origenActual() ?? 'real';
      case 'impacto':
        return this.impacto()?.origenActual() ?? 'real';
      default:
        return null;
    }
  });

  private readonly pestanas = viewChildren(PestanaVistaDirective);
  protected readonly teclado = new FocusKeyManager<PestanaVistaDirective>(this.pestanas, inject(Injector))
    .withHorizontalOrientation('ltr')
    .withHomeAndEnd()
    .withWrap();

  constructor() {
    inject(DestroyRef).onDestroy(() => this.teclado.destroy());
  }

  protected abrirAyuda(): void {
    abrirAyudaAtajos(this.dialog, [ATAJOS_GENERALES]);
  }

  /** Flechas, Inicio y Fin mueven el foco entre las pestañas; Enter y Espacio (clic del botón) activan la enfocada. */
  protected alTeclear(evento: KeyboardEvent): void {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(evento.key)) this.teclado.onKeydown(evento);
  }

  /** Evaluación deja la URL sin parámetro (la de siempre); las otras vistas la escriben en `?vista=`. */
  protected ir(vista: VistaMetricas): void {
    if (vista === this.vista()) return;
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { vista: vista === 'evaluacion' ? null : vista },
      queryParamsHandling: 'merge',
    });
  }
}
