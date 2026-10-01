import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';

import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { AyudaInfoComponent } from '../../../compartido/ui/ayuda-info.component';
import { formatearNumero } from '../../../compartido/ui/formato-es-co';
import { PlateTagComponent } from '../../../compartido/ui/plate-tag.component';
import type { VehiculoExpediente } from '../servicios/expediente.service';
import type { HechoVisual } from './modelo';
import {
  atributosDiscrepantes,
  ETIQUETA_FICHA_SIMULADA,
  ETIQUETA_RESULTADO,
  presentarComparacion,
} from './comparacion-vehiculo.logica';
import {
  ETIQUETA_FAMILIA,
  ETIQUETA_FUENTE_TIPO,
  describirHecho,
  hechoPorClave,
  presentarLecturaPlaca,
  recorteLupa,
  type ComparacionTipos,
  type ObjetivoVehiculo,
} from './vehiculo.logica';
import { qxAviso, qxDuda, qxValida } from '../../../compartido/ui/iconos-expediente';

const ORIGEN_CAJA: Readonly<Record<ObjetivoVehiculo['fuente'], string>> = {
  analisis: 'Caja del análisis del servidor',
  dispositivo: 'Caja que eligió el detector del dispositivo',
  tap: 'Zona alrededor del punto que tocó el ciudadano',
};

/**
 * Vehículo objetivo (T14): lupa sobre la redactada alrededor del objetivo (caja del análisis, del dispositivo o zona
 * del tap), el tipo según cada fuente con coincidencias y discrepancias, posición y casco de NeuroCNT, y la placa en
 * claro (backoffice). La lupa muestra la misma imagen escalada: no recorta, filtra ni recodifica la evidencia.
 */
@Component({
  selector: 'qx-vehiculo-objetivo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, AvisoComponent, PlateTagComponent, AyudaInfoComponent],
  viewProviders: [provideIcons({ qxValida, qxAviso, qxDuda })],
  host: { 'data-testid': 'vehiculo-objetivo' },
  template: `
    <div class="rejilla">
      <figure class="lupa-marco">
        @if (lupa(); as l) {
          <div class="lupa" [style.aspect-ratio]="l.aspecto" [attr.data-fuente]="objetivo()?.fuente" data-testid="lupa-objetivo">
            <img [src]="url()" alt="Ampliación del vehículo objetivo sobre la imagen protegida" draggable="false" [style.left.%]="l.imagen.izquierda" [style.top.%]="l.imagen.arriba" [style.width.%]="l.imagen.ancho" />
            <span class="caja" aria-hidden="true" [style.left.%]="l.marco.izquierda" [style.top.%]="l.marco.arriba" [style.width.%]="l.marco.ancho" [style.height.%]="l.marco.alto"></span>
            @if (l.punto; as p) {
              <span class="punto" aria-hidden="true" [style.left.%]="p.x" [style.top.%]="p.y"></span>
            }
          </div>
          <figcaption>Zona ampliada de la imagen protegida · {{ origenCaja() }}</figcaption>
        } @else {
          <div class="vacia" data-testid="lupa-vacia">
            {{ objetivo() ? 'No se puede ampliar la imagen.' : 'No hay un vehículo señalado automáticamente; revisá la imagen completa.' }}
          </div>
        }
      </figure>

      <div class="datos">
        <table class="fuentes">
          <caption class="qx-visually-hidden">Tipo de vehículo según cada fuente</caption>
          <thead><tr><th scope="col">Fuente</th><th scope="col">Tipo</th><th scope="col">Cotejo</th></tr></thead>
          <tbody>
            @for (f of comparacion().lecturas; track f.fuente) {
              <tr [attr.data-testid]="'tipo-' + f.fuente" [attr.data-coincide]="f.coincide">
                <th scope="row">{{ fuente[f.fuente] }}</th>
                <td>
                  {{ f.familia ? familia[f.familia] : f.original }}
                  @if (f.confianza !== null) {
                    <qx-ayuda-info [texto]="'Confianza estimada: ' + fmt(f.confianza, 2)" [testid]="'ayuda-tipo-' + f.fuente" />
                  }
                </td>
                <td class="cotejo">
                  @if (f.coincide === true) {
                    <ng-icon name="qxValida" size="16" strokeWidth="1.5" aria-hidden="true" /> Coincide
                  } @else if (f.coincide === false) {
                    <ng-icon name="qxAviso" size="16" strokeWidth="1.5" aria-hidden="true" /> Discrepa
                  } @else {
                    <ng-icon name="qxDuda" size="16" strokeWidth="1.5" aria-hidden="true" /> Sin cotejo
                  }
                </td>
              </tr>
            } @empty {
              <tr><td colspan="3" class="nota">Ninguna fuente determinó el tipo de vehículo.</td></tr>
            }
          </tbody>
        </table>
        @if (comparacion().discrepancia) {
          <qx-aviso tono="warning" titulo="Las fuentes no coinciden en el tipo" testid="aviso-discrepancia-tipo">
            Mira la evidencia: un tipo equivocado cambia la infracción (por ejemplo, casco solo aplica a motocicletas).
          </qx-aviso>
        }
        <dl class="hechos">
          @for (h of hechosVista(); track h.clave) {
            <div [attr.data-testid]="'vehiculo-' + h.clave">
              <dt>{{ h.nombre }}</dt>
              <dd>{{ h.valor }} <span class="nota">{{ h.nota }}</span> @if (h.ayuda) { <qx-ayuda-info [texto]="h.ayuda" [testid]="'ayuda-' + h.clave" /> }</dd>
            </div>
          }
          <div data-testid="vehiculo-placa">
            <dt>Placa</dt>
            <dd>
              @if (placa().estado === 'obtenida') {
                <qx-plate-tag [placa]="placa().texto" [legible]="true" [enmascarar]="false" />
                @if (placa().confianza !== null) {
                  <qx-ayuda-info [texto]="'Confianza de lectura estimada: ' + fmt(placa().confianza, 2)" testid="ayuda-placa" />
                }
              } @else {
                <span class="nota" data-testid="placa-mensaje">{{ placa().mensaje }}</span>
              }
            </dd>
          </div>
        </dl>
        @if (filasComparacion().length) {
          <table class="cotejo-atributos" data-testid="comparacion-vehiculo">
            <caption class="qx-visually-hidden">Comparación de atributos observados contra la ficha registral simulada</caption>
            <thead>
              <tr><th scope="col">Atributo</th><th scope="col">Registral {{ fichaSimulada }}</th><th scope="col">Observado</th><th scope="col">Cotejo</th></tr>
            </thead>
            <tbody>
              @for (f of filasComparacion(); track f.atributo) {
                <tr [attr.data-testid]="'comparacion-' + f.atributo" [attr.data-resultado]="f.resultado">
                  <th scope="row">{{ f.etiqueta }}</th>
                  <td>{{ f.registral ?? '—' }}</td>
                  <td>
                    {{ f.observado ?? '—' }}
                    @if (f.confianzaObservado) { <span class="nota">(confianza {{ f.confianzaObservado }})</span> }
                  </td>
                  <td class="cotejo" [attr.data-resultado]="f.resultado">{{ resultado[f.resultado] }}</td>
                </tr>
              }
            </tbody>
          </table>
        }
        @if (discrepanciaVehiculo()) {
          <qx-aviso tono="warning" titulo="Los atributos observados no coinciden con la ficha registral (simulada)" testid="aviso-discrepancia-vehiculo">
            Revisá la evidencia y la información registral antes de decidir. Esta diferencia no demuestra que la foto sea falsa ni que la placa esté clonada.
          </qx-aviso>
        }
      </div>
    </div>
  `,
  styles: `
    .rejilla { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); gap: var(--qx-space-3); align-items: start; font-size: var(--qx-size-sm); }
    figure { margin: 0; }
    .lupa { position: relative; overflow: hidden; max-height: 320px; border-radius: var(--qx-radius); background: var(--qx-bg-sunken); animation: acercar 180ms ease-out; }
    .lupa img { position: absolute; max-width: none; height: auto; user-select: none; }
    .caja { position: absolute; border: 2px solid var(--qx-blue); border-radius: 2px; box-shadow: 0 0 0 1px var(--qx-white); }
    .lupa[data-fuente='dispositivo'] .caja { border-color: var(--qx-purple); }
    .lupa[data-fuente='tap'] .caja { border-style: dashed; border-color: var(--qx-purple); }
    .punto { position: absolute; width: 16px; height: 16px; margin: -8px 0 0 -8px; border: 2px solid var(--qx-purple); border-radius: 50%; box-shadow: 0 0 0 2px var(--qx-white); }
    figcaption { margin-top: 4px; font-size: var(--qx-size-xs); color: var(--qx-text-muted); }
    .vacia { display: grid; place-items: center; min-height: 140px; padding: var(--qx-space-3); border: 1px dashed var(--qx-border); border-radius: var(--qx-radius); color: var(--qx-text-muted); text-align: center; }
    .datos { display: flex; flex-direction: column; gap: var(--qx-space-2); min-width: 0; }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 4px var(--qx-space-1); border-bottom: 1px solid var(--qx-border-soft); text-align: left; vertical-align: top; }
    thead th { font-size: var(--qx-size-xs); color: var(--qx-text-muted); font-weight: var(--qx-weight-bold); }
    tbody th { font-weight: var(--qx-weight-regular); color: var(--qx-text-body); }
    .cotejo { white-space: nowrap; }
    .cotejo ng-icon { vertical-align: -3px; }
    tr[data-coincide='true'] .cotejo { color: var(--qx-success); }
    tr[data-coincide='false'] .cotejo { color: var(--qx-warning); font-weight: var(--qx-weight-bold); }
    .nota { color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .cotejo-atributos { margin-top: var(--qx-space-1); }
    tr[data-resultado='coincide'] .cotejo { color: var(--qx-success); }
    tr[data-resultado='discrepa'] .cotejo { color: var(--qx-warning); font-weight: var(--qx-weight-bold); }
    .hechos { display: grid; gap: var(--qx-space-1); margin: 0; }
    .hechos div { display: grid; grid-template-columns: 9rem 1fr; gap: var(--qx-space-2); align-items: center; }
    dt { color: var(--qx-text-muted); }
    dd { margin: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; color: var(--qx-text); }
    @keyframes acercar { from { transform: scale(1.06); opacity: 0.4; } to { transform: none; opacity: 1; } }
    @media (prefers-reduced-motion: reduce) { .lupa { animation: none; } }
    @media (max-width: 720px) { .rejilla { grid-template-columns: 1fr; } }
  `,
})
export class VehiculoObjetivoComponent {
  readonly objetivo = input<ObjetivoVehiculo | null>(null);
  /** `blob:` de la redactada de la evidencia del objetivo, o `null` mientras no hay. */
  readonly url = input<string | null>(null);
  readonly anchoPx = input<number | null>(null);
  readonly altoPx = input<number | null>(null);
  readonly punto = input<{ x: number; y: number } | null>(null);
  readonly comparacion = input.required<ComparacionTipos>();
  readonly hechos = input<readonly HechoVisual[]>([]);
  /** Vehículo objetivo de `vehiculos_reporte` (placa y lectura), si existe. */
  readonly vehiculo = input<VehiculoExpediente | null>(null);
  /** La consulta de `vehiculos_reporte` falló: se informa el estado real, no una lista vacía. */
  readonly consultaFallida = input(false);

  protected readonly fmt = formatearNumero;
  protected readonly familia = ETIQUETA_FAMILIA;
  protected readonly fuente = ETIQUETA_FUENTE_TIPO;
  protected readonly resultado = ETIQUETA_RESULTADO;
  protected readonly fichaSimulada = ETIQUETA_FICHA_SIMULADA;
  protected readonly placa = computed(() => presentarLecturaPlaca(this.vehiculo(), this.consultaFallida()));
  /** Comparación registral↔observado ya decidida por el servidor (o `null`). */
  protected readonly comparacionVehiculo = computed(() => this.vehiculo()?.comparacionVehiculo ?? null);
  protected readonly filasComparacion = computed(() => presentarComparacion(this.comparacionVehiculo()));
  protected readonly discrepanciaVehiculo = computed(() => atributosDiscrepantes(this.comparacionVehiculo()).length > 0);
  protected readonly origenCaja = computed(() => {
    const o = this.objetivo();
    return o ? ORIGEN_CAJA[o.fuente] : '';
  });
  protected readonly lupa = computed(() => {
    const o = this.objetivo();
    const ancho = this.anchoPx();
    const alto = this.altoPx();
    if (!o || !this.url() || !ancho || !alto) return null;
    return recorteLupa(o.bbox, ancho, alto, this.punto());
  });
  protected readonly hechosVista = computed(() => {
    const filas: { clave: string; nombre: string; valor: string; nota: string; ayuda: string }[] = [];
    for (const clave of ['vehiculo.posicion', 'conductor.casco', 'personas.cantidad']) {
      const h = hechoPorClave(this.hechos(), clave);
      if (!h) continue;
      const d = describirHecho(h);
      filas.push({
        clave: clave.replace('.', '-'),
        nombre: d.nombre,
        valor: d.valor,
        nota: 'Detectado por el análisis visual',
        ayuda: `Confianza estimada: ${formatearNumero(h.confianza, 2)}`,
      });
    }
    return filas;
  });
}
