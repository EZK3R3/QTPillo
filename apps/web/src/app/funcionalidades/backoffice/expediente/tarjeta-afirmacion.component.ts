import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { NgIcon } from '@ng-icons/core';

import { formatearNumero } from '../../../compartido/ui/formato-es-co';
import {
  qxCadena,
  qxCalendario,
  qxChevron,
  qxDocumento,
  qxIa,
  qxRespaldo,
  qxRetroalimentacion,
  qxVehiculo,
} from '../../../compartido/ui/iconos-expediente';
import { MedidorScoreComponent } from '../../../compartido/ui/medidor-score.component';
import { PlateTagComponent } from '../../../compartido/ui/plate-tag.component';
import { SIN_PROPUESTA, type ObjetivoAfirmacion, type TarjetaAfirmacion, type TipoTarjeta } from './afirmaciones.logica';
import { ControlesRetroComponent } from './controles-retro.component';
import { RetroalimentacionEstado } from './retroalimentacion.estado';
import { ETIQUETA_VEREDICTO } from './retroalimentacion.logica';
import type { IdGrupo } from './grupos.logica';

const ICONO: Readonly<Record<TipoTarjeta, string>> = {
  infraccion: qxDocumento,
  vehiculo: qxVehiculo,
  hechos: qxIa,
  evaluacion: qxRespaldo,
  cadena: qxCadena,
  picoplaca: qxCalendario,
};

/**
 * Una tarjeta del panel de afirmaciones (DA-88): título corto con ícono, «Ver detalle» que abre el apartado donde vive
 * el detalle, y cada afirmación como valor destacado —placa en `qx-plate-tag` en claro (solo backoffice), medidor del
 * score con los umbrales del card— con su descripción, su fuente, su confianza estimada (barra y cifra, rotulada para
 * lectores de pantalla) y sus avisos cortos. Sin dato dice «Sin propuesta» y por qué; nunca desaparece. El tono es
 * borde e ícono, nunca solo color. Con la retroalimentación habilitada (validación o administración, reporte ajeno)
 * «Opinar» (`btn-retro-tarjeta-<tipo>`) muestra los controles ✓/✗/✎ de cada afirmación con objetivo; nada se guarda
 * sin «Guardar».
 */
@Component({
  selector: 'qx-tarjeta-afirmacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, ControlesRetroComponent, MedidorScoreComponent, PlateTagComponent],
  host: {
    'data-testid': 'afirmacion',
    '[attr.data-tipo]': 'tarjeta().tipo',
    '[attr.data-vacia]': 'tarjeta().vacia ? "true" : null',
    '[attr.data-tono]': 'tono()',
  },
  template: `
    <header class="cabeza">
      <h3 class="titulo"><ng-icon [svg]="icono()" size="16" strokeWidth="1.5" aria-hidden="true" />{{ tarjeta().titulo }}</h3>
      @if (opinable()) {
        <button type="button" class="detalle" [attr.data-testid]="'btn-retro-tarjeta-' + tarjeta().tipo" [attr.aria-pressed]="opinando()" [attr.aria-label]="'Opinar: ' + tarjeta().titulo" (click)="opinando.set(!opinando())">
          <ng-icon [svg]="iconoRetro" size="14" strokeWidth="1.5" aria-hidden="true" />Opinar
        </button>
      }
      <button type="button" class="detalle" (click)="verDetalle.emit(tarjeta().grupo)" [attr.aria-label]="'Ver detalle: ' + tarjeta().titulo" [attr.data-testid]="'btn-ver-detalle-' + tarjeta().tipo">
        Detalle<ng-icon [svg]="chevron" size="14" strokeWidth="1.5" aria-hidden="true" />
      </button>
    </header>
    @if (tarjeta().vacia) {
      <p class="vacia" data-testid="afirmacion-vacia"><strong>{{ sinPropuesta }}</strong> · {{ tarjeta().mensajeVacio }}</p>
    } @else {
      <ul
        class="lista"
        [attr.data-testid]="tarjeta().tipo === 'cadena' ? 'afirmacion-cadena' : null"
        [attr.data-integra]="tarjeta().tipo === 'cadena' ? (tarjeta().integra === null ? 'sin-verificar' : tarjeta().integra ? 'true' : 'false') : null"
      >
        @for (a of tarjeta().afirmaciones; track a.clave) {
          <li [attr.data-clave]="a.clave" [attr.data-tono]="a.tono" data-testid="afirmacion-linea">
            @if (a.formato === 'medidor' && a.medidor; as m) {
              <qx-medidor-score [valor]="m.valor" [umbralBajo]="m.umbralBajo" [umbralAlto]="m.umbralAlto" [etiqueta]="m.etiqueta" [tono]="m.tono" />
            }
            <div class="texto">
              <p class="valor">
                <span class="qx-visually-hidden">{{ a.rotulo }}: </span>
                @if (a.formato === 'placa') {
                  <qx-plate-tag [placa]="a.valor" [legible]="true" [enmascarar]="false" />
                } @else if (a.formato === 'medidor') {
                  <span class="qx-visually-hidden">{{ a.valor }}</span>
                } @else {
                  <span [class.rotulado]="rotulada(a.clave)">@if (rotulada(a.clave)) {<span class="rotulo" aria-hidden="true">{{ a.rotulo }}: </span>}{{ a.valor }}</span>
                }
              </p>
              @if (a.descripcion) {
                <p class="descripcion" [title]="a.descripcion">{{ a.descripcion }}</p>
              }
              @if (a.fuente || a.confianza !== null) {
                <p class="meta">
                  @if (a.fuente) {
                    <span class="fuente">{{ a.fuente }}</span>
                  }
                  @if (a.confianza !== null) {
                    <span class="confianza" title="Confianza estimada" data-testid="afirmacion-confianza">
                      <span class="barra" aria-hidden="true"><span class="lleno" [style.width.%]="a.confianza * 100"></span></span>
                      <span class="qx-visually-hidden">Confianza estimada</span>{{ fmt(a.confianza, 2) }}
                    </span>
                  }
                </p>
              }
              @if (a.marcas.length) {
                <p class="marcas">
                  @for (m of a.marcas; track m) {
                    <span class="marca" data-testid="afirmacion-marca">{{ m }}</span>
                  }
                </p>
              }
              @if (a.objetivo && opinable()) {
                @if (opinando()) {
                  <qx-controles-retro [objetivo]="a.objetivo" [rotulo]="a.rotulo" [sistema]="a.sistema" />
                } @else if (miOpinion(a.objetivo); as v) {
                  <p class="mia" data-testid="afirmacion-mi-opinion">Tu opinión: {{ v }}</p>
                }
              }
            </div>
          </li>
        }
      </ul>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 4px; min-width: 0; padding: var(--qx-space-2) var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-left: 3px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); font-size: var(--qx-size-sm); }
    :host([data-tono='ok']) { border-left-color: var(--qx-success-fill); }
    :host([data-tono='aviso']) { border-left-color: var(--qx-warning-fill); }
    :host([data-tono='alarma']) { border-left-color: var(--qx-danger-fill); }
    .cabeza { display: flex; align-items: center; justify-content: space-between; gap: var(--qx-space-2); }
    .titulo { display: inline-flex; align-items: center; gap: 6px; margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); text-transform: uppercase; letter-spacing: 0.04em; }
    .detalle { display: inline-flex; align-items: center; gap: 2px; min-height: 24px; padding: 0 4px; border: 0; border-radius: var(--qx-radius-sm); background: none; color: var(--qx-text-link); font: inherit; font-size: var(--qx-size-xs); cursor: pointer; }
    .detalle:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); }
    p { margin: 0; }
    .lista { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
    li { display: flex; align-items: center; gap: var(--qx-space-2); min-width: 0; }
    .texto { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
    .valor { color: var(--qx-text); font-size: var(--qx-size-body); font-weight: var(--qx-weight-bold); overflow-wrap: anywhere; }
    .rotulo { color: var(--qx-text-muted); font-weight: var(--qx-weight-regular); }
    li[data-tono='alarma'] .valor { color: var(--qx-danger); }
    li[data-tono='aviso'] .valor { color: var(--qx-warning); }
    .descripcion { overflow: hidden; color: var(--qx-text-body); font-size: var(--qx-size-xs); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
    .meta { display: flex; flex-wrap: wrap; align-items: center; gap: 2px var(--qx-space-2); color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .confianza { display: inline-flex; align-items: center; gap: 4px; font-variant-numeric: tabular-nums; }
    .barra { width: 40px; height: 5px; border-radius: var(--qx-radius-pill); background: var(--qx-bg-sunken); overflow: hidden; }
    .lleno { display: block; height: 100%; background: var(--qx-blue); }
    .marcas { display: flex; flex-wrap: wrap; gap: 4px; }
    .marca { padding: 0 6px; border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg); color: var(--qx-warning); font-size: var(--qx-size-xs); font-weight: var(--qx-weight-bold); }
    .vacia, .mia { color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .detalle[aria-pressed='true'] { background: var(--qx-bg-subtle); }
    .vacia strong { color: var(--qx-text); font-size: var(--qx-size-sm); }
    :host([data-tipo='picoplaca']) { flex-direction: row; align-items: center; flex-wrap: wrap; }
    :host([data-tipo='picoplaca']) .cabeza { flex: none; }
    :host([data-tipo='picoplaca']) .lista { flex: 1 1 16rem; order: -1; }
    :host([data-tipo='picoplaca']) .valor { font-size: var(--qx-size-sm); font-weight: var(--qx-weight-regular); }
    @media (max-width: 767.98px) { .detalle { min-height: var(--qx-tap-min); min-width: var(--qx-tap-min); justify-content: flex-end; } }
  `,
})
export class TarjetaAfirmacionComponent {
  readonly tarjeta = input.required<TarjetaAfirmacion>();
  readonly verDetalle = output<IdGrupo>();

  protected readonly fmt = formatearNumero;
  protected readonly sinPropuesta = SIN_PROPUESTA;
  protected readonly chevron = qxChevron;
  protected readonly iconoRetro = qxRetroalimentacion;
  private readonly retro = inject(RetroalimentacionEstado, { optional: true });
  protected readonly opinando = signal(false);
  /** Hay algo que opinar: la retroalimentación está habilitada y alguna afirmación tiene objetivo. */
  protected readonly opinable = computed(() => !!this.retro?.habilitada() && this.tarjeta().afirmaciones.some((a) => a.objetivo));
  protected readonly icono = computed(() => ICONO[this.tarjeta().tipo]);
  /** Tono del borde: el más grave de sus afirmaciones. */
  protected readonly tono = computed(() => {
    const tonos = this.tarjeta().afirmaciones.map((a) => a.tono);
    return tonos.includes('alarma') ? 'alarma' : tonos.includes('aviso') ? 'aviso' : tonos.length && tonos.every((t) => t === 'ok') ? 'ok' : null;
  });

  /** Los hechos, el color, la marca y los archivos llevan rótulo visible: su valor solo («sí», «Rojo») no se entiende. */
  protected rotulada(clave: string): boolean {
    return clave.startsWith('hecho:') || clave === 'color' || clave === 'marca' || clave === 'cotejo' || clave === 'firmas';
  }

  protected miOpinion(objetivo: ObjetivoAfirmacion): string | null {
    const propia = this.retro?.propiaDe(objetivo);
    return propia ? ETIQUETA_VEREDICTO[propia.veredicto] : null;
  }
}
