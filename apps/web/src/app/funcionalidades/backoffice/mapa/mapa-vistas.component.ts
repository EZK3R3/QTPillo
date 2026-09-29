import { FocusKeyManager, type FocusableOption } from '@angular/cdk/a11y';
import { Dialog } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Directive,
  ElementRef,
  Injector,
  inject,
  input,
  linkedSignal,
  viewChildren,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';

import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideTriangleAlert } from '@ng-icons/lucide';

import { EsqueletoComponent } from '../../../compartido/ui/esqueleto.component';
import { ATAJOS_GENERALES, abrirAyudaAtajos } from '../ayuda-atajos.component';
import { NavegacionBackofficeComponent } from '../navegacion-backoffice.component';
import { MapaCalorComponent } from './mapa-calor.component';
import { VISTAS_MAPA, vistaDeUrl, type VistaMapa } from './territorial/estado-url';
import { MapaTerritorialComponent } from './territorial/mapa-territorial.component';

const ETIQUETA_VISTA: Readonly<Record<VistaMapa, string>> = { territorios: 'Territorios', celdas: 'Celdas' };
export const AVISO_CELDAS = 'Todos los orígenes: no son métricas oficiales';

/** Pestaña navegable con flechas (`FocusKeyManager`); Enter y Espacio la activan como cualquier botón. */
@Directive({ selector: '[qxPestanaMapa]' })
export class PestanaMapaDirective implements FocusableOption {
  readonly vista = input.required<VistaMapa>({ alias: 'qxPestanaMapa' });
  private readonly elemento = inject<ElementRef<HTMLElement>>(ElementRef);

  focus(): void {
    this.elemento.nativeElement.focus();
  }
}

/**
 * `/backoffice/mapa` (validador y administrador) con dos vistas por `?vista=`: «Territorios» (predeterminada: municipios,
 * comunas y barrios del Valle de Aburrá) y «Celdas» (el mapa de calor hexagonal, sin cambios, incrustado). Las pestañas
 * son un `tablist` con `tabindex` itinerante que se recorre con flechas, Inicio y Fin; cada vista llega diferida la
 * primera vez que se elige y después se conserva oculta con su estado. Cambiar de vista reescribe `?vista=` y conserva
 * los demás parámetros. Las celdas agregan todos los orígenes, así que su pestaña lleva la insignia fija «Todos los
 * orígenes: no son métricas oficiales».
 */
@Component({
  selector: 'qx-mapa-vistas',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, NavegacionBackofficeComponent, EsqueletoComponent, PestanaMapaDirective, MapaTerritorialComponent, MapaCalorComponent],
  viewProviders: [provideIcons({ lucideTriangleAlert })],
  template: `
    <section class="qx-container backoffice" data-testid="pantalla-mapa-vistas" [attr.data-vista]="vista()">
      <qx-navegacion-backoffice (ayuda)="abrirAyuda()" />
      <h1>Mapa de reportes</h1>

      <div class="vistas" role="tablist" aria-label="Vistas del mapa">
        @for (v of vistas; track v; let i = $index) {
          <button
            type="button"
            role="tab"
            [qxPestanaMapa]="v"
            [id]="'tab-mapa-' + v"
            [attr.aria-selected]="vista() === v"
            [attr.aria-controls]="'panel-mapa-' + v"
            [tabindex]="vista() === v ? 0 : -1"
            (focus)="teclado.updateActiveItem(i)"
            (keydown)="alTeclear($event)"
            (click)="ir(v)"
            [attr.data-testid]="'tab-mapa-' + v"
          >
            {{ etiqueta[v] }}
          </button>
        }
      </div>

      @for (v of vistas; track v) {
        <div [id]="'panel-mapa-' + v" role="tabpanel" [attr.aria-labelledby]="'tab-mapa-' + v" [hidden]="vista() !== v" [attr.data-testid]="'panel-mapa-' + v">
          @if (visitadas().has(v)) {
            @defer (on immediate) {
              @if (v === 'territorios') {
                <qx-mapa-territorial />
              } @else {
                <p class="insignia-celdas" data-testid="insignia-origen-celdas">
                  <ng-icon name="lucideTriangleAlert" size="16" strokeWidth="1.5" aria-hidden="true" />{{ avisoCeldas }}
                </p>
                <qx-mapa-calor [incrustado]="true" />
              }
            } @loading {
              <qx-esqueleto [lineas]="6" alto="28px" />
            }
          }
        </div>
      }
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
    .insignia-celdas {
      display: inline-flex; align-items: center; gap: var(--qx-space-1); margin: 0 0 var(--qx-space-3); padding: 2px var(--qx-space-2);
      border: 1px solid var(--qx-danger-fill); border-radius: var(--qx-radius-pill); background: var(--qx-danger-bg); color: var(--qx-danger);
      font: var(--qx-weight-bold) var(--qx-size-xs) / var(--qx-lh-xs) var(--qx-font);
    }
  `,
})
export class MapaVistasComponent {
  private readonly dialog = inject(Dialog);
  private readonly router = inject(Router);
  private readonly ruta = inject(ActivatedRoute);

  protected readonly vistas = VISTAS_MAPA;
  /** El mapa de celdas cuenta todos los orígenes (real, simulado y sin origen): no son cifras oficiales (DA-12). */
  protected readonly avisoCeldas = AVISO_CELDAS;
  protected readonly etiqueta = ETIQUETA_VISTA;

  /** Vista de `?vista=`; sin parámetro o con uno desconocido, Territorios. */
  protected readonly vista = toSignal(this.ruta.queryParamMap.pipe(map((p) => vistaDeUrl(p.get('vista')))), {
    initialValue: vistaDeUrl(this.ruta.snapshot.queryParamMap.get('vista')),
  });

  /** Vistas elegidas al menos una vez: se conservan ocultas con su estado. */
  protected readonly visitadas = linkedSignal<VistaMapa, ReadonlySet<VistaMapa>>({
    source: this.vista,
    computation: (vista, previo) => new Set([...(previo?.value ?? []), vista]),
  });

  private readonly pestanas = viewChildren(PestanaMapaDirective);
  protected readonly teclado = new FocusKeyManager<PestanaMapaDirective>(this.pestanas, inject(Injector)).withHorizontalOrientation('ltr').withHomeAndEnd().withWrap();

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

  /** Territorios deja la URL sin `vista` (la de siempre); Celdas la escribe. */
  protected ir(vista: VistaMapa): void {
    if (vista === this.vista()) return;
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { vista: vista === 'territorios' ? null : vista }, queryParamsHandling: 'merge' });
  }
}
