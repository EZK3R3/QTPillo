import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, linkedSignal, output, signal } from '@angular/core';

import type { ExifLeido } from '../servicios/exif-lectura.service';
import { GpsService } from '../servicios/gps.service';
import { CIUDADES_CATALOGO, ESCENARIOS_DEMO, PRECISION_CIUDAD_M } from './escenarios-demo';
import {
  MENSAJES_FECHA,
  aLocalBogota,
  fechaElegida,
  fechaInicial,
  resolverMomento,
  ubicacionDeCiudad,
  ubicacionDeDispositivo,
  ubicacionDeEscenario,
  ubicacionDeExif,
  validarFecha,
  type Completado,
  type FechaElegida,
  type FuenteUbicacion,
  type UbicacionElegida,
} from './galeria.logica';

const AYUDA_FECHA: Readonly<Record<FechaElegida['origen'], string>> = {
  exif: 'Tomada de la foto (fecha y hora originales).',
  archivo: 'La foto no trae su fecha: usamos la del archivo. Corrígela si no es la hora del hecho.',
  ahora: 'La foto no trae su fecha: pusimos este momento. Corrígela si no es la hora del hecho.',
  escenario: 'Fecha del escenario de demostración elegido.',
  persona: 'Escrita por ti.',
};

/**
 * «Completa lo que falta» (galería, modo demo): la fecha y hora de la foto en la hora de Colombia (máximo, ahora) y
 * dónde ocurrió —la ubicación que trae la foto, la ubicación actual del teléfono, un escenario de demostración o el
 * centro de una ciudad del catálogo—. Cada valor lleva su procedencia; el componente emite `Completado` en cada cambio.
 * El GPS del teléfono se pide solo cuando la persona elige «Mi ubicación actual».
 */
@Component({
  selector: 'qx-completar-metadatos',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [GpsService],
  template: `
    <section class="completar" data-testid="completar-metadatos" aria-labelledby="titulo-completar">
      <h3 id="titulo-completar">Completa lo que falta</h3>

      <div class="campo">
        <label for="fecha-galeria">Fecha y hora de la foto <span class="suave">(hora de Colombia)</span></label>
        <input
          id="fecha-galeria"
          type="datetime-local"
          step="1"
          data-testid="input-fecha-galeria"
          [value]="fecha().valor"
          [max]="maximo()"
          [attr.aria-invalid]="errorFecha() ? 'true' : null"
          [attr.aria-describedby]="errorFecha() ? 'fecha-galeria-ayuda fecha-galeria-error' : 'fecha-galeria-ayuda'"
          (input)="escribirFecha($event)"
        />
        <span id="fecha-galeria-ayuda" class="ayuda" data-testid="ayuda-fecha-galeria" [attr.data-origen]="fecha().origen">
          {{ ayudaFecha() }}
        </span>
        @if (errorFecha(); as error) {
          <span id="fecha-galeria-error" class="error" role="alert" data-testid="error-fecha-galeria">{{ error }}</span>
        }
      </div>

      <fieldset class="ubicacion" data-testid="opciones-ubicacion">
        <legend>¿Dónde ocurrió?</legend>
        @if (exif().gps) {
          <label class="opcion">
            <input type="radio" name="fuente-ubicacion" value="exif" data-testid="opcion-ubicacion-exif" [checked]="fuente() === 'exif'" (change)="elegirFuente('exif')" />
            <span>Ubicación que trae la foto</span>
          </label>
        }
        <label class="opcion">
          <input type="radio" name="fuente-ubicacion" value="dispositivo" data-testid="opcion-ubicacion-dispositivo" [checked]="fuente() === 'dispositivo'" (change)="elegirFuente('dispositivo')" />
          <span>Mi ubicación actual</span>
        </label>
        @if (fuente() === 'dispositivo') {
          <p class="estado-gps" data-testid="estado-gps-galeria" [attr.data-estado]="gps.estado()" aria-live="polite">{{ textoGps() }}</p>
        }
        <label class="opcion">
          <input type="radio" name="fuente-ubicacion" value="escenario" data-testid="opcion-ubicacion-escenario" [checked]="fuente() === 'escenario'" (change)="elegirFuente('escenario')" />
          <span>Escenario de demostración</span>
        </label>
        @if (fuente() === 'escenario') {
          <div class="sub">
            <label for="escenario-galeria">Escenario</label>
            <select id="escenario-galeria" data-testid="select-escenario" aria-describedby="escenario-galeria-descripcion" (change)="elegirEscenario($event)">
              @for (e of escenarios; track e.clave) {
                <option [value]="e.clave" [selected]="e.clave === escenario()">{{ e.titulo }}</option>
              }
            </select>
            <span id="escenario-galeria-descripcion" class="ayuda">{{ descripcionEscenario() }} Ubicación, precisión y hora las fija el escenario.</span>
          </div>
        }
        <label class="opcion">
          <input type="radio" name="fuente-ubicacion" value="ciudad" data-testid="opcion-ubicacion-ciudad" [checked]="fuente() === 'ciudad'" (change)="elegirFuente('ciudad')" />
          <span>Centro de una ciudad</span>
        </label>
        @if (fuente() === 'ciudad') {
          <div class="sub">
            <label for="ciudad-galeria">Ciudad</label>
            <select id="ciudad-galeria" data-testid="select-ciudad" aria-describedby="ciudad-galeria-ayuda" (change)="elegirCiudad($event)">
              @for (c of ciudades; track c.codigo_dane) {
                <option [value]="c.codigo_dane" [selected]="c.codigo_dane === ciudad()">{{ c.nombre }}{{ c.activa ? '' : ' (sin cobertura)' }}</option>
              }
            </select>
            <span id="ciudad-galeria-ayuda" class="ayuda">Solo se sabe la ciudad: se declara una precisión de ±{{ precisionCiudad / 1000 }} km.</span>
          </div>
        }
      </fieldset>
    </section>
  `,
  styles: `
    :host { display: block; }
    .completar { display: flex; flex-direction: column; gap: var(--qx-space-4); }
    h3 { margin: 0; font-size: var(--qx-size-h3); line-height: var(--qx-lh-h3); color: var(--qx-text); }
    .campo, .sub { display: flex; flex-direction: column; gap: var(--qx-space-1); }
    label[for], legend { font-weight: var(--qx-weight-bold); color: var(--qx-text); }
    .suave { font-weight: var(--qx-weight-regular); color: var(--qx-text-muted); }
    input[type='datetime-local'], select {
      box-sizing: border-box; width: 100%; max-width: 100%;
      min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3);
      border: 1px solid var(--qx-border); border-radius: var(--qx-radius);
      background: var(--qx-bg); color: var(--qx-text); font: inherit;
    }
    input[aria-invalid='true'] { border-color: var(--qx-danger); }
    input:focus-visible, select:focus-visible { outline: none; box-shadow: var(--qx-focus-ring); }
    .ayuda { font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .error { font-size: var(--qx-size-sm); font-weight: var(--qx-weight-bold); color: var(--qx-danger); }
    /* min-width: 0 — un fieldset toma por defecto el ancho de su contenido (un <select> con un escenario largo): sin
       esto desborda la pantalla del teléfono. */
    fieldset { display: flex; flex-direction: column; gap: var(--qx-space-2); min-width: 0; margin: 0; padding: 0; border: 0; }
    legend { margin-bottom: var(--qx-space-2); padding: 0; }
    .opcion { display: flex; align-items: center; gap: var(--qx-space-3); min-height: var(--qx-tap-min); padding: 0 var(--qx-space-3); border: 1px solid var(--qx-border-soft); border-radius: var(--qx-radius); color: var(--qx-text-body); cursor: pointer; }
    .opcion:has(input:checked) { border-color: var(--qx-text-link); background: var(--qx-bg-subtle); color: var(--qx-text); font-weight: var(--qx-weight-bold); }
    .opcion:has(input:focus-visible) { box-shadow: var(--qx-focus-ring); }
    .opcion input { width: 20px; height: 20px; margin: 0; accent-color: var(--qx-text-link); }
    .sub { min-width: 0; margin-left: var(--qx-space-5); }
    .estado-gps { margin: 0 0 0 var(--qx-space-5); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .estado-gps[data-estado='listo'] { color: var(--qx-success); }
    .estado-gps[data-estado='sin_permiso'], .estado-gps[data-estado='no_disponible'] { color: var(--qx-danger); }
  `,
})
export class CompletarMetadatosComponent {
  readonly exif = input.required<ExifLeido>();
  readonly ultimaModificacion = input<number | null>(null);
  /** Lo completado hasta ahora, en cada cambio. */
  readonly cambio = output<Completado>();

  protected readonly gps = inject(GpsService);
  protected readonly escenarios = ESCENARIOS_DEMO;
  protected readonly ciudades = CIUDADES_CATALOGO;
  protected readonly precisionCiudad = PRECISION_CIUDAD_M;

  /** Reloj del formulario: el máximo de la fecha avanza solo. */
  protected readonly ahora = signal(new Date());
  protected readonly maximo = computed(() => aLocalBogota(this.ahora()));

  private readonly inicial = computed(() => fechaInicial(this.exif(), this.ultimaModificacion(), new Date()));
  protected readonly fecha = linkedSignal<FechaElegida>(() => this.inicial().fecha);
  protected readonly fuente = linkedSignal<FuenteUbicacion | null>(() => (this.exif().gps ? 'exif' : null));
  protected readonly escenario = signal(ESCENARIOS_DEMO[0]!.clave);
  protected readonly ciudad = signal(CIUDADES_CATALOGO[0]!.codigo_dane);

  private readonly validacion = computed(() => validarFecha(this.fecha().valor, this.ahora()));
  protected readonly errorFecha = computed(() => {
    const v = this.validacion();
    return 'error' in v ? MENSAJES_FECHA[v.error] : null;
  });
  protected readonly ayudaFecha = computed(() => {
    const texto = AYUDA_FECHA[this.fecha().origen];
    return this.inicial().exif_futura && this.fecha().origen !== 'persona'
      ? `${texto} La fecha que trae la foto es posterior a este momento y no se usó.`
      : texto;
  });
  protected readonly descripcionEscenario = computed(() => ESCENARIOS_DEMO.find((e) => e.clave === this.escenario())?.descripcion ?? '');

  protected readonly textoGps = computed(() => {
    const p = this.gps.posicion();
    switch (this.gps.estado()) {
      case 'listo':
        return `Ubicación del teléfono lista · ±${Math.max(1, Math.round(p?.precision_m ?? 0))} m`;
      case 'sin_permiso':
        return 'Sin permiso de ubicación: actívalo en el navegador o elige otra opción.';
      case 'no_disponible':
        return 'Este dispositivo no da su ubicación. Elige otra opción.';
      default:
        return 'Buscando tu ubicación…';
    }
  });

  private readonly ubicacion = computed<UbicacionElegida | null>(() => {
    switch (this.fuente()) {
      case 'exif': {
        const gps = this.exif().gps;
        return gps ? ubicacionDeExif(gps) : null;
      }
      case 'dispositivo': {
        const p = this.gps.posicion();
        return this.gps.estado() === 'listo' && p ? ubicacionDeDispositivo(p) : null;
      }
      case 'escenario': {
        const e = ESCENARIOS_DEMO.find((x) => x.clave === this.escenario());
        return e ? ubicacionDeEscenario(e) : null;
      }
      case 'ciudad': {
        const c = CIUDADES_CATALOGO.find((x) => x.codigo_dane === this.ciudad());
        return c ? ubicacionDeCiudad(c) : null;
      }
      default:
        return null;
    }
  });

  readonly completado = computed<Completado>(() => {
    const v = this.validacion();
    return {
      fecha: this.fecha(),
      instante: 'instante' in v ? v.instante : null,
      error_fecha: 'error' in v ? v.error : null,
      ubicacion: this.ubicacion(),
    };
  });

  constructor() {
    effect(() => this.cambio.emit(this.completado()));
    const reloj = setInterval(() => this.ahora.set(new Date()), 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(reloj));
  }

  protected escribirFecha(evento: Event): void {
    this.ahora.set(new Date());
    this.fecha.set(fechaElegida((evento.target as HTMLInputElement).value, 'persona'));
  }

  protected elegirFuente(fuente: FuenteUbicacion): void {
    this.fuente.set(fuente);
    if (fuente === 'dispositivo' && this.gps.estado() !== 'listo' && this.gps.estado() !== 'buscando') this.gps.iniciar();
    if (fuente === 'escenario') this.aplicarEscenario(this.escenario());
  }

  protected elegirEscenario(evento: Event): void {
    this.aplicarEscenario((evento.target as HTMLSelectElement).value);
  }

  protected elegirCiudad(evento: Event): void {
    this.ciudad.set((evento.target as HTMLSelectElement).value);
  }

  /** El escenario fija ubicación y precisión (vía `ubicacion`) y también la fecha y hora (procedencia `generado`). */
  private aplicarEscenario(clave: string): void {
    const e = ESCENARIOS_DEMO.find((x) => x.clave === clave);
    if (!e) return;
    const ahora = new Date();
    this.ahora.set(ahora);
    this.escenario.set(e.clave);
    this.fecha.set(fechaElegida(aLocalBogota(resolverMomento(e.momento, ahora)), 'escenario', e.clave));
  }
}
