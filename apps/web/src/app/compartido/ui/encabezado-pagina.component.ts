import { Location } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronLeft, lucideChevronRight } from '@ng-icons/lucide';

import { destinoVolver, esClicSimple, trazarMigas, type Miga } from './encabezado-pagina.logica';

/**
 * Encabezado de una página ciudadana: migas (desde 768 px), «Volver» (en móvil), el único `h1` de la página, la
 * bajada y lo que la página proyecte debajo (una insignia, una acción). Las migas empiezan en «Inicio» y terminan
 * en la página actual, que no es enlace y lleva `aria-current="page"`.
 *
 * «Volver» lleva al padre de la página (o a `volver`). Con un clic simple y una navegación previa dentro de la app
 * vuelve con el historial, así quien llegó desde otra pantalla regresa a ella; sin navegación previa (enlace
 * compartido, recarga) va al padre. Con Ctrl, Cmd o el botón central se abre el padre en otra pestaña.
 */
@Component({
  selector: 'qx-encabezado-pagina',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, NgIcon],
  viewProviders: [provideIcons({ lucideChevronLeft, lucideChevronRight })],
  template: `
    <header class="encabezado" data-testid="encabezado-pagina">
      <nav class="migas" aria-label="Ruta de navegación" data-testid="migas">
        <ol>
          @for (miga of migasCompletas(); track miga.ruta) {
            <li>
              <a [routerLink]="miga.ruta">{{ miga.etiqueta }}</a>
              <ng-icon name="lucideChevronRight" size="20" strokeWidth="1.5" aria-hidden="true" />
            </li>
          }
          <li><span aria-current="page">{{ titulo() }}</span></li>
        </ol>
      </nav>
      @if (volverA(); as destino) {
        <a class="volver" [href]="hrefVolver()" data-testid="lnk-volver" (click)="alVolver($event, destino)">
          <ng-icon name="lucideChevronLeft" size="20" strokeWidth="1.5" aria-hidden="true" />
          Volver
        </a>
      }
      <h1 [id]="idTitulo()" data-testid="titulo-pagina">{{ titulo() }}</h1>
      @if (bajada()) {
        <p class="bajada" data-testid="bajada-pagina">{{ bajada() }}</p>
      }
      <ng-content />
    </header>
  `,
  styles: `
    :host { display: block; margin-bottom: var(--qx-space-5); }
    .encabezado { display: grid; gap: var(--qx-space-2); justify-items: start; }
    .migas ol { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-1); list-style: none; margin: 0; padding: 0; color: var(--qx-text-muted); }
    .migas li { display: inline-flex; align-items: center; gap: var(--qx-space-1); }
    .migas a { display: inline-flex; align-items: center; min-height: var(--qx-tap-min); min-width: var(--qx-tap-min); color: var(--qx-text-link); }
    .migas [aria-current] { color: var(--qx-text-body); }
    .volver { display: none; align-items: center; gap: var(--qx-space-1); min-height: var(--qx-tap-min); font-weight: var(--qx-weight-bold); text-decoration: none; }
    h1 { margin: 0; }
    .bajada { margin: 0; max-width: 65ch; color: var(--qx-text-body); }
    @media (max-width: 767px) {
      .migas { display: none; }
      .volver { display: inline-flex; }
    }
    @media print {
      .migas, .volver { display: none; }
    }
  `,
})
export class EncabezadoPaginaComponent {
  private readonly router = inject(Router);
  private readonly location = inject(Location);

  /** Texto del `h1`: una sola vez por página. */
  readonly titulo = input.required<string>();
  /** Bajada: una o dos frases que dicen para qué sirve la página. Vacía = sin párrafo. */
  readonly bajada = input('');
  /** Páginas entre «Inicio» y la actual, en orden (`/privacidad/politica` pasa el Centro de privacidad). */
  readonly migas = input<readonly Miga[]>([]);
  /** Destino de «Volver»: sin valor, el padre de la página; `null`, sin «Volver». */
  readonly volver = input<string | null | undefined>(undefined);
  /** `id` del `h1`, para que la página lo use en `aria-labelledby`. */
  readonly idTitulo = input('titulo-pagina');

  protected readonly migasCompletas = computed(() => trazarMigas(this.migas()));
  protected readonly volverA = computed(() => destinoVolver(this.volver(), this.migasCompletas()));
  /** Dirección real del enlace (con la base del documento): la que se abre en otra pestaña o se copia. */
  protected readonly hrefVolver = computed(() => {
    const destino = this.volverA();
    return destino === null ? null : this.location.prepareExternalUrl(destino);
  });

  protected alVolver(evento: MouseEvent, destino: string): void {
    if (!esClicSimple(evento)) return;
    evento.preventDefault();
    if (this.router.lastSuccessfulNavigation()?.previousNavigation) this.location.back();
    else void this.router.navigateByUrl(destino);
  }
}
