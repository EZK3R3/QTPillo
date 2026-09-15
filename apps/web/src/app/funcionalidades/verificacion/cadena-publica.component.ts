import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';

import { HashComponent } from '../../compartido/ui/hash.component';
import { EtiquetaEnumComponent } from './etiqueta-enum.component';
import {
  ETIQUETA_ACCION,
  ETIQUETA_ACTOR,
  ETIQUETA_ZONA,
  contarEventos,
  etiquetar,
  formatearMinuto,
  type CadenaPublica,
} from './verificacion.logica';

/**
 * Cadena de custodia pública: génesis, cabeza, primer y último evento, y un desplegable nativo
 * (`<details>`) con la línea de eventos, punto y línea (§9.3). Sin payload ni actor: acción, tipo de
 * actor, hora al minuto y hash. Con la cadena rota los puntos quedan neutros: la salida pública no
 * dice dónde se rompe.
 */
@Component({
  selector: 'qx-cadena-publica',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HashComponent, EtiquetaEnumComponent],
  template: `
    <section class="bloque" aria-labelledby="titulo-cadena" data-testid="cadena-custodia">
      <h2 id="titulo-cadena">Cadena de custodia</h2>
      <dl class="datos">
        <div>
          <dt>Eventos</dt>
          <dd data-testid="cadena-eventos">{{ contar(cadena().eventos) }}</dd>
        </div>
        <div>
          <dt>Génesis</dt>
          <dd><qx-hash [valor]="cadena().hash_genesis" etiqueta="hash de génesis" /></dd>
        </div>
        <div>
          <dt>Cabeza</dt>
          <dd>
            @if (cadena().hash_cabeza; as cabeza) {
              <qx-hash [valor]="cabeza" etiqueta="hash de cabeza" />
            } @else {
              Sin eventos
            }
          </dd>
        </div>
        <div>
          <dt>Primer evento</dt>
          <dd><time [attr.datetime]="cadena().primer_evento_en">{{ minuto(cadena().primer_evento_en) }}</time></dd>
        </div>
        <div>
          <dt>Último evento</dt>
          <dd><time [attr.datetime]="cadena().ultimo_evento_en">{{ minuto(cadena().ultimo_evento_en) }}</time></dd>
        </div>
      </dl>
      <p class="zona">Horas en {{ zona }}, al minuto.</p>

      @if (cadena().eventos_detalle.length) {
        <details [open]="abierto()" (toggle)="alternar($event)" data-testid="cadena-detalle">
          <summary data-testid="btn-ver-eventos">Ver la línea de {{ contar(cadena().eventos_detalle.length) }}</summary>
          <ol class="linea" [attr.data-integra]="cadena().integra">
            @for (e of cadena().eventos_detalle; track e.secuencia) {
              <li data-testid="evento-publico">
                <span class="punto" aria-hidden="true"></span>
                <div class="contenido">
                  <p class="titulo">
                    <span class="secuencia">#{{ e.secuencia }}</span>
                    <qx-etiqueta-enum [etiqueta]="accion(e.accion)" />
                  </p>
                  <p class="detalle">
                    <qx-etiqueta-enum [etiqueta]="actor(e.actor_tipo)" />
                    <span aria-hidden="true">·</span>
                    <time [attr.datetime]="e.ocurrido_en">{{ minuto(e.ocurrido_en) }}</time>
                    <span aria-hidden="true">·</span>
                    <qx-hash [valor]="e.hash" [etiqueta]="'hash del evento ' + e.secuencia" />
                  </p>
                </div>
              </li>
            }
          </ol>
        </details>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .datos { margin: 0; display: grid; gap: var(--qx-space-1); }
    .datos div { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--qx-space-3); min-height: var(--qx-tap-min); }
    dt { min-width: 12ch; color: var(--qx-text-muted); font-size: var(--qx-size-sm); }
    dd { margin: 0; color: var(--qx-text); }
    .zona { margin: var(--qx-space-1) 0 0; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    details { margin-top: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); }
    summary { display: flex; align-items: center; min-height: var(--qx-tap-min); padding-inline: var(--qx-space-3); cursor: pointer; font-weight: var(--qx-weight-bold); color: var(--qx-text-link); }
    ol { list-style: none; margin: 0; padding: var(--qx-space-2) var(--qx-space-3) var(--qx-space-3); }
    li { position: relative; display: flex; gap: var(--qx-space-3); padding-bottom: var(--qx-space-2); }
    li::before { content: ''; position: absolute; left: 5px; top: 16px; bottom: 0; width: 2px; background: var(--qx-border-soft); }
    li:last-child::before { display: none; }
    .punto { flex: none; width: 12px; height: 12px; margin-top: 6px; border-radius: 50%; background: var(--qx-neutral-fill); position: relative; z-index: 1; }
    [data-integra='true'] .punto { background: var(--qx-success-fill); }
    .contenido { min-width: 0; }
    .titulo, .detalle { margin: 0; }
    .titulo { color: var(--qx-text); }
    .detalle { display: flex; flex-wrap: wrap; align-items: center; gap: 0 var(--qx-space-2); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .secuencia { font-family: var(--qx-font-mono); font-size: var(--qx-size-sm); color: var(--qx-text-muted); margin-right: var(--qx-space-1); }
  `,
})
export class CadenaPublicaComponent {
  readonly cadena = input.required<CadenaPublica>();
  /** Estado del desplegable; el documento lo abre antes de imprimir. */
  readonly abierto = model(false);

  protected readonly zona = ETIQUETA_ZONA;
  protected readonly minuto = formatearMinuto;
  protected readonly contar = contarEventos;

  protected accion(valor: string) {
    return etiquetar(ETIQUETA_ACCION, valor);
  }

  protected actor(valor: string) {
    return etiquetar(ETIQUETA_ACTOR, valor);
  }

  protected alternar(evento: Event): void {
    this.abierto.set((evento.target as HTMLDetailsElement).open);
  }
}
