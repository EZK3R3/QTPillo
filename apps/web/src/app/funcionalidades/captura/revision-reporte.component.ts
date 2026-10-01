import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, output, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideImagePlus, lucideSend, lucideTrash2 } from '@ng-icons/lucide';

import { BotonComponent } from '../../compartido/ui/boton.component';
import { MAX_DESCRIPCION, TIPOS_VEHICULO, type DatosRevision, type FotoCapturada, type TipoVehiculo } from './modelo';

/**
 * Revisión antes de enviar: miniaturas sin recorte (se pueden quitar), tipo de vehículo y
 * descripción opcionales y la elección de excluir las fotos del entrenamiento (`revision-entrenamiento`), que parte de
 * la de la tarjeta de consentimiento y se cambia solo para este reporte. Una acción principal: enviar.
 */
@Component({
  selector: 'qx-revision-reporte',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, BotonComponent],
  viewProviders: [provideIcons({ lucideImagePlus, lucideSend, lucideTrash2 })],
  template: `
    <section class="revision" data-testid="paso-revision" aria-labelledby="titulo-revision">
      <h2 id="titulo-revision">Revisa tu reporte</h2>
      <p class="ayuda">Guardamos la huella de cada foto para comprobar que no se modifique después de enviarla.</p>
      @if (deGaleria()) {
        <p class="insignia-galeria" data-testid="insignia-galeria">Foto de galería</p>
      }

      <ul class="fotos" data-testid="miniaturas">
        @for (foto of fotos(); track foto.evidencia_id; let i = $index) {
          <li class="foto">
            <img [src]="foto.url" [alt]="'Foto ' + (i + 1) + ' de tu reporte'" />
            <span class="orden" aria-hidden="true">{{ i + 1 }}</span>
            <button type="button" class="quitar" data-testid="btn-quitar-foto" [attr.aria-label]="'Quitar la foto ' + (i + 1)" (click)="quitar.emit(foto.evidencia_id)">
              <ng-icon name="lucideTrash2" size="20" strokeWidth="1.5" aria-hidden="true" />
            </button>
          </li>
        }
        @if (fotos().length < limite()) {
          <li>
            <button type="button" class="agregar" data-testid="btn-otra-foto" (click)="otraFoto.emit()">
              <ng-icon name="lucideImagePlus" size="24" strokeWidth="1.5" aria-hidden="true" />
              <span>Tomar otra foto</span>
              <span class="cuenta">{{ fotos().length }} de {{ limite() }}</span>
            </button>
          </li>
        }
      </ul>

      <fieldset class="tipos">
        <legend>Tipo de vehículo <span class="opcional">(opcional)</span></legend>
        <div class="chips">
          @for (t of opciones; track t.etiqueta) {
            <label class="chip" [class.elegido]="tipo() === t.valor">
              <input type="radio" name="tipo-vehiculo" [checked]="tipo() === t.valor" (change)="tipo.set(t.valor)" />
              <span>{{ t.etiqueta }}</span>
            </label>
          }
        </div>
      </fieldset>

      <div class="campo">
        <label for="descripcion-reporte">Qué pasó <span class="opcional">(opcional)</span></label>
        <textarea
          id="descripcion-reporte"
          rows="3"
          data-testid="input-descripcion"
          [attr.maxlength]="max"
          [value]="descripcion()"
          aria-describedby="descripcion-ayuda descripcion-cuenta"
          (input)="escribir($event)"
        ></textarea>
        <div class="pie">
          <span id="descripcion-ayuda">No incluyas nombres, placas, teléfonos ni documentos.</span>
          <span id="descripcion-cuenta" [attr.aria-live]="restantes() <= 50 ? 'polite' : 'off'">{{ descripcion().length }} / {{ max }}</span>
        </div>
      </div>

      <label class="entrenamiento" data-testid="revision-entrenamiento" [attr.data-excluir]="excluir()">
        <input type="checkbox" data-testid="chk-revision-excluir-fotos" [checked]="excluir()" (change)="excluir.set(marcado($event))" />
        <span>
          <strong>Excluir mis fotos del entrenamiento</strong>
          <span class="estado">{{ excluir() ? 'Las fotos de este reporte no se usarán para entrenar ni mejorar el sistema.' : 'Las fotos difuminadas de este reporte ayudarán a entrenar y mejorar el sistema.' }}</span>
        </span>
      </label>

      <qx-boton bloque [grande]="true" testid="btn-enviar" [ocupado]="enviando()" [deshabilitado]="!fotos().length" (pulsado)="enviarReporte()">
        <ng-icon name="lucideSend" size="20" strokeWidth="1.5" aria-hidden="true" />Enviar reporte
      </qx-boton>
    </section>
  `,
  styles: `
    :host { display: block; }
    .revision { display: flex; flex-direction: column; gap: var(--qx-space-4); }
    h2, .ayuda { margin: 0; }
    .ayuda { color: var(--qx-text-muted); }
    .insignia-galeria { align-self: flex-start; margin: 0; padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-neutral-bg); color: var(--qx-neutral); font-size: var(--qx-size-xs); line-height: var(--qx-lh-xs); font-weight: var(--qx-weight-bold); }
    .fotos { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: var(--qx-space-3); margin: 0; padding: 0; list-style: none; }
    .foto { position: relative; aspect-ratio: 4 / 3; overflow: hidden; border-radius: var(--qx-radius); background: var(--qx-bg-sunken); }
    .foto img { width: 100%; height: 100%; object-fit: contain; }
    .orden { position: absolute; left: var(--qx-space-2); top: var(--qx-space-2); min-width: 24px; padding: 0 6px; border-radius: var(--qx-radius-pill); background: var(--qx-dark); color: var(--qx-white); font-weight: var(--qx-weight-bold); text-align: center; }
    .quitar { position: absolute; right: var(--qx-space-1); bottom: var(--qx-space-1); display: grid; place-items: center; width: var(--qx-tap-min); height: var(--qx-tap-min); border: 0; border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-danger); box-shadow: var(--qx-shadow-2); cursor: pointer; }
    .agregar { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--qx-space-1); width: 100%; aspect-ratio: 4 / 3; border: 1.5px dashed var(--qx-border); border-radius: var(--qx-radius); background: transparent; color: var(--qx-text-link); font-weight: var(--qx-weight-bold); cursor: pointer; }
    .cuenta { font-size: var(--qx-size-sm); font-weight: var(--qx-weight-regular); color: var(--qx-text-muted); }
    fieldset { margin: 0; padding: 0; border: 0; }
    legend, label[for] { margin-bottom: var(--qx-space-2); font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .opcional { font-weight: var(--qx-weight-regular); color: var(--qx-text-muted); }
    .chips { display: flex; flex-wrap: wrap; gap: var(--qx-space-2); }
    .chip { position: relative; display: inline-flex; align-items: center; min-height: var(--qx-tap-min); padding: 0 var(--qx-space-4); border: 1px solid var(--qx-border); border-radius: var(--qx-radius-pill); color: var(--qx-text-body); cursor: pointer; transition: background-color 150ms, border-color 150ms; }
    .chip input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; }
    .chip.elegido { border-color: var(--qx-text-link); background: var(--qx-bg-subtle); color: var(--qx-text-link); font-weight: var(--qx-weight-bold); }
    .chip:has(input:focus-visible), .entrenamiento:has(input:focus-visible) { box-shadow: var(--qx-focus-ring); }
    .campo { display: flex; flex-direction: column; }
    textarea { padding: var(--qx-space-3); border: 1px solid var(--qx-border); border-radius: var(--qx-radius); background: var(--qx-bg); color: var(--qx-text); resize: vertical; }
    .entrenamiento { display: flex; gap: var(--qx-space-3); padding: var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); cursor: pointer; }
    .entrenamiento input { flex: none; width: 24px; height: 24px; margin: 0; accent-color: var(--qx-text-link); }
    .estado { display: block; font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .pie { display: flex; justify-content: space-between; gap: var(--qx-space-3); margin-top: var(--qx-space-1); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
  `,
})
export class RevisionReporteComponent {
  readonly fotos = input.required<readonly FotoCapturada[]>();
  readonly limite = input(3);
  readonly enviando = input(false);
  /** Elección guardada con la aceptación del aviso: la casilla parte de ella. */
  readonly excluirPorDefecto = input(false);

  readonly quitar = output<string>();
  readonly otraFoto = output<void>();
  readonly enviar = output<DatosRevision>();

  protected readonly max = MAX_DESCRIPCION;
  protected readonly opciones: readonly { valor: TipoVehiculo | null; etiqueta: string }[] = [
    ...TIPOS_VEHICULO,
    { valor: null, etiqueta: 'No sé' },
  ];
  protected readonly tipo = signal<TipoVehiculo | null>(null);
  protected readonly descripcion = signal('');
  protected readonly excluir = linkedSignal(() => this.excluirPorDefecto());
  protected readonly restantes = computed(() => this.max - this.descripcion().length);
  /** La foto principal vino de la galería (modo demo): el reporte se declara `origen_captura = galeria`. */
  protected readonly deGaleria = computed(() => this.fotos()[0]?.metadatos?.via === 'galeria');

  protected escribir(evento: Event): void {
    this.descripcion.set((evento.target as HTMLTextAreaElement).value.slice(0, this.max));
  }

  protected marcado(evento: Event): boolean {
    return (evento.target as HTMLInputElement).checked;
  }

  protected enviarReporte(): void {
    this.enviar.emit({ tipo_vehiculo: this.tipo(), descripcion: this.descripcion(), excluir_fotos_entrenamiento: this.excluir() });
  }
}
