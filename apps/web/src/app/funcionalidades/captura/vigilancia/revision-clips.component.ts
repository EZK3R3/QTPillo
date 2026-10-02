import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideTrash2 } from '@ng-icons/lucide';

import { EnvioClipComponent, type ContextoEnvioClip } from './envio-clip.component';
import type { ClipLocal } from './grabador-clip.service';

/**
 * Revisión de los clips de una sesión de vigilancia: por cada clip un `<video controls>` con su `blob:` (se
 * reproduce sin conexión), la duración y la posición, un botón para descartarlo y —cuando `/reportar` aporta
 * el contexto de envío— el envío del clip (`qx-envio-clip`) con su propio estado. Al descartar un clip revoca
 * su Object URL. El dueño (`VigilanciaComponent`) mantiene la lista y revoca lo que quede al salir.
 */
@Component({
  selector: 'qx-revision-clips',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, EnvioClipComponent],
  viewProviders: [provideIcons({ lucideTrash2 })],
  template: `
    <section class="revision" data-testid="revision-clips" aria-labelledby="titulo-clips">
      <h2 id="titulo-clips">Revisá tus clips</h2>
      @if (sesionCompleta()) {
        <p class="cierre" data-testid="sesion-completa" role="status">Sesión terminada: revisá tus clips</p>
      }
      @if (clips().length === 0) {
        <p class="vacio" data-testid="sin-clips">Todavía no capturaste clips en esta sesión.</p>
      } @else {
        <ul class="clips">
          @for (clip of clips(); track clip.id; let i = $index) {
            <li class="clip">
              <video
                controls
                playsinline
                preload="metadata"
                [src]="clip.url"
                [attr.data-testid]="'clip-video-' + (i + 1)"
                [attr.aria-label]="'Clip ' + (i + 1) + ' de la vigilancia'"
              ></video>
              <div class="pie">
                <span class="orden" aria-hidden="true">{{ i + 1 }}</span>
                <span class="duracion">{{ duracion(clip) }}</span>
                <button
                  type="button"
                  class="descartar"
                  [attr.data-testid]="'btn-descartar-clip-' + (i + 1)"
                  [attr.aria-label]="'Descartar el clip ' + (i + 1)"
                  (click)="quitar(clip)"
                >
                  <ng-icon name="lucideTrash2" size="20" strokeWidth="1.5" aria-hidden="true" />
                </button>
              </div>
              @if (contexto(); as ctx) {
                <qx-envio-clip [clip]="clip" [contexto]="ctx" [indice]="i + 1" (descartado)="quitar(clip)" />
              }
            </li>
          }
        </ul>
      }
      @if (!sesionCompleta() && clips().length > 0) {
        <button type="button" class="seguir" data-testid="btn-seguir-vigilando" (click)="continuar.emit()">Seguir vigilando</button>
      }
      <p class="privacidad" data-testid="privacidad-clips">
        @if (contexto()) {
          Se enviará 1 reporte por clip con sus momentos clave.
        } @else {
          Los clips se quedan en este dispositivo. No se envían a ningún lado.
        }
      </p>
    </section>
  `,
  styles: `
    :host { display: block; }
    .revision { display: flex; flex-direction: column; gap: var(--qx-space-4); }
    h2 { margin: 0; }
    .cierre, .vacio { margin: 0; color: var(--qx-text-muted); }
    .cierre { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .clips { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: var(--qx-space-3); margin: 0; padding: 0; list-style: none; }
    .clip { display: flex; flex-direction: column; gap: var(--qx-space-2); }
    .clip video { width: 100%; border-radius: var(--qx-radius); background: var(--qx-dark); }
    .pie { display: flex; align-items: center; gap: var(--qx-space-2); }
    .orden { min-width: 24px; padding: 0 6px; border-radius: var(--qx-radius-pill); background: var(--qx-dark); color: var(--qx-white); font-weight: var(--qx-weight-bold); text-align: center; }
    .duracion { color: var(--qx-text-muted); font-size: var(--qx-size-sm); }
    .descartar { margin-left: auto; display: grid; place-items: center; width: var(--qx-tap-min); height: var(--qx-tap-min); border: 0; border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-danger); box-shadow: var(--qx-shadow-2); cursor: pointer; }
    .seguir { align-self: flex-start; min-height: var(--qx-tap-min); padding: 0 var(--qx-space-4); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); font-weight: var(--qx-weight-bold); cursor: pointer; }
    .privacidad { margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-sm); }
  `,
})
export class RevisionClipsComponent {
  readonly clips = input.required<readonly ClipLocal[]>();
  readonly sesionCompleta = input(false);
  /** Contexto de envío (sesión, consentimiento, ubicación): sin él la revisión sigue siendo solo local. */
  readonly contexto = input<ContextoEnvioClip | null>(null);

  readonly descartar = output<string>();
  readonly continuar = output<void>();

  protected duracion(clip: ClipLocal): string {
    return `${clip.duracionS.toFixed(1)} s`;
  }

  /** Descarta un clip: revoca su Object URL y avisa al dueño para que lo quite de la lista. */
  protected quitar(clip: ClipLocal): void {
    URL.revokeObjectURL(clip.url);
    this.descartar.emit(clip.id);
  }
}
