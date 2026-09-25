import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';

import { AvisoComponent } from '../../../compartido/ui/aviso.component';
import { BotonComponent } from '../../../compartido/ui/boton.component';
import { EsqueletoComponent } from '../../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../../compartido/ui/estado-vacio.component';
import { SeleccionVehiculoComponent } from '../../../compartido/ui/seleccion-vehiculo.component';
import type { ResultadoSeleccion } from '../deteccion/deteccion';
import { DetectorVehiculosService } from '../deteccion/detector-vehiculos.service';
import type { DisparoVisor } from '../modelo';
import { espejoExif } from '../servicios/exif-escritura';
import { construirMetadatosGaleria, leerDispositivo, type NavegadorDispositivo } from '../servicios/metadatos-captura';
import type { Tamano } from '../servicios/tap';
import { CompletarMetadatosComponent } from './completar-metadatos.component';
import {
  completo,
  datosDelArchivo,
  datosExifFinales,
  escenarioDe,
  esConvertido,
  filasInformativas,
  filasParidad,
  procedenciasFinales,
  validarFecha,
  MENSAJES_FECHA,
  type Completado,
} from './galeria.logica';
import { ErrorGaleria, GaleriaService, type FotoGaleria } from './galeria.service';
import { ParidadMetadatosComponent } from './paridad-metadatos.component';

type Estado = 'leyendo' | 'error' | 'lista' | 'construyendo';

/**
 * Captura desde la galería (modo demo, DA-61): abre el archivo elegido (formato por sus bytes, EXIF, píxeles orientados
 * con `createImageBitmap`), muestra la foto completa (`object-fit: contain`) con la misma selección «lock-on» del
 * vehículo que el visor en vivo —detector en modo IMAGE o tap manual—, el panel «Lo que trae tu foto» y el formulario
 * «Completa lo que falta». «Usar esta foto» exige vehículo marcado, fecha válida (no posterior a ahora) y ubicación;
 * escribe la lista blanca EXIF en el JPEG final, arma `metadatos_captura.v1` de la vía `galeria` y emite un
 * `DisparoVisor` como el del visor: el resto del flujo (hash, revisión, cola offline, ingesta) es el mismo.
 */
@Component({
  selector: 'qx-captura-galeria',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AvisoComponent, BotonComponent, CompletarMetadatosComponent, EsqueletoComponent, EstadoVacioComponent, ParidadMetadatosComponent, SeleccionVehiculoComponent],
  providers: [GaleriaService, DetectorVehiculosService],
  template: `
    <section class="galeria" data-testid="paso-galeria" [attr.data-estado]="estado()" aria-labelledby="titulo-galeria">
      <div class="cabeza">
        <h2 id="titulo-galeria" tabindex="-1" #titulo>Foto de galería</h2>
        <span class="demo" data-testid="insignia-galeria-demo">Modo demo</span>
      </div>
      <qx-aviso tono="warning" testid="aviso-galeria">
        Una foto de galería se registra como tal: el análisis la trata con más cautela que una tomada en vivo con la cámara.
      </qx-aviso>

      @switch (estado()) {
        @case ('leyendo') {
          <div aria-busy="true" data-testid="galeria-cargando"><qx-esqueleto [lineas]="6" /></div>
        }
        @case ('error') {
          <qx-estado-vacio titulo="No pudimos usar esta foto" [frase]="error()?.mensaje ?? ''" data-testid="error-galeria">
            <div accion class="accion-error">
              <qx-boton testid="btn-volver-camara" (pulsado)="cancelar.emit()">Volver a la cámara</qx-boton>
              <span class="codigo">Código {{ error()?.codigo }}</span>
            </div>
          </qx-estado-vacio>
        }
        @default {
          <div class="lienzo" data-testid="galeria-imagen">
            <img #foto [src]="url()" alt="Foto elegida de la galería" (load)="alCargarImagen(foto)" />
            <qx-seleccion-vehiculo
              [detecciones]="detector.detecciones()"
              [fotograma]="fotograma()"
              ajuste="contain"
              [estadoDetector]="detector.estado()"
              [fuente]="foto"
              (seleccion)="seleccion.set($event)"
            />
          </div>
          <p class="instruccion" data-testid="instruccion-galeria" aria-live="polite">{{ instruccion() }}</p>

          <qx-paridad-metadatos [filas]="filas()" [informativas]="informativas()" [presentes]="delArchivo().presentes" [total]="delArchivo().total" />

          @if (abierta(); as f) {
            <qx-completar-metadatos [exif]="f.exif" [ultimaModificacion]="f.ultimaModificacion" (cambio)="completado.set($event)" />
          }

          <div class="acciones">
            <qx-boton bloque [grande]="true" testid="btn-usar-foto-galeria" [deshabilitado]="!puedeUsar()" [ocupado]="estado() === 'construyendo'" (pulsado)="usar()">
              Usar esta foto
            </qx-boton>
            <qx-boton bloque variante="fantasma" testid="btn-cancelar-galeria" (pulsado)="cancelar.emit()">Volver a la cámara</qx-boton>
          </div>
          @if (fallo()) {
            <p class="fallo" role="alert" data-testid="fallo-galeria">{{ fallo() }}</p>
          }
        }
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .galeria { display: flex; flex-direction: column; gap: var(--qx-space-4); }
    .cabeza { display: flex; flex-wrap: wrap; align-items: center; gap: var(--qx-space-2); }
    h2 { margin: 0; }
    .demo { padding: 2px var(--qx-space-2); border-radius: var(--qx-radius-pill); background: var(--qx-warning-bg); color: var(--qx-warning); font-size: var(--qx-size-xs); line-height: var(--qx-lh-xs); font-weight: var(--qx-weight-bold); }
    .lienzo { position: relative; overflow: hidden; height: min(62dvh, 600px); min-height: 300px; border-radius: var(--qx-radius-lg); background: var(--qx-dark); }
    .lienzo img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
    .instruccion { margin: 0; text-align: center; color: var(--qx-text); }
    .acciones { display: flex; flex-direction: column; gap: var(--qx-space-2); }
    .accion-error { display: flex; flex-direction: column; align-items: center; gap: var(--qx-space-2); }
    .codigo { font-family: var(--qx-font-mono); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    .fallo { margin: 0; text-align: center; color: var(--qx-danger); }
  `,
})
export class GaleriaCapturaComponent {
  /** Archivo elegido en el selector (solo sus bytes; nunca su nombre). */
  readonly archivo = input.required<File>();
  /** La foto lista, con la misma forma que un disparo del visor en vivo. */
  readonly lista = output<DisparoVisor>();
  readonly cancelar = output<void>();

  protected readonly detector = inject(DetectorVehiculosService);
  private readonly galeria = inject(GaleriaService);
  private readonly titulo = viewChild<ElementRef<HTMLElement>>('titulo');
  /** Plataforma y modelo por UA Client Hints (el dispositivo que envía; nunca el User-Agent completo). */
  private readonly dispositivo = leerDispositivo(typeof navigator === 'undefined' ? null : (navigator as unknown as NavegadorDispositivo));

  protected readonly estado = signal<Estado>('leyendo');
  protected readonly error = signal<{ mensaje: string; codigo: string } | null>(null);
  protected readonly abierta = signal<FotoGaleria | null>(null);
  protected readonly url = signal<string | null>(null);
  protected readonly fotograma = signal<Tamano>({ ancho: 0, alto: 0 });
  protected readonly seleccion = signal<ResultadoSeleccion | null>(null);
  protected readonly completado = signal<Completado | null>(null);
  protected readonly fallo = signal('');

  private readonly exif = computed(() => this.abierta()?.exif ?? { presente: false });
  protected readonly filas = computed(() => filasParidad(this.exif(), this.completado()));
  protected readonly informativas = computed(() => filasInformativas(this.exif()));
  protected readonly delArchivo = computed(() => datosDelArchivo(this.exif()));

  protected readonly puedeUsar = computed(() => this.estado() === 'lista' && this.seleccion() !== null && completo(this.completado()));

  protected readonly instruccion = computed(() => {
    if (this.estado() === 'construyendo') return 'Preparando la foto…';
    if (!this.seleccion()) return 'Toca el vehículo en la foto';
    const c = this.completado();
    if (c?.error_fecha) return MENSAJES_FECHA[c.error_fecha];
    if (!c?.ubicacion) return 'Elige dónde ocurrió';
    return 'Listo. Usa esta foto';
  });

  constructor() {
    const destroy = inject(DestroyRef);
    let generacion = 0;
    effect(() => {
      const archivo = this.archivo();
      untracked(() => void this.abrir(archivo, ++generacion, () => generacion));
    });
    afterNextRender(() => this.titulo()?.nativeElement.focus());
    destroy.onDestroy(() => {
      generacion++;
      this.soltar();
    });
  }

  protected alCargarImagen(imagen: HTMLImageElement): void {
    const tamano = { ancho: imagen.naturalWidth, alto: imagen.naturalHeight };
    this.fotograma.set(tamano);
    if (tamano.ancho > 0 && tamano.alto > 0) void this.detector.detectarImagen(imagen, tamano);
  }

  protected async usar(): Promise<void> {
    const foto = this.abierta();
    const seleccion = this.seleccion();
    const c = this.completado();
    if (!foto || !seleccion || !completo(c) || this.estado() !== 'lista') return;
    // La hora se revalida al usar la foto: nunca posterior a este instante.
    const revalidada = validarFecha(c.fecha.valor, new Date());
    if ('error' in revalidada) {
      this.fallo.set(MENSAJES_FECHA[revalidada.error]);
      return;
    }
    this.estado.set('construyendo');
    this.fallo.set('');
    try {
      const instante = revalidada.instante;
      const ubicacion = c.ubicacion;
      const datos = datosExifFinales(foto.exif, instante, ubicacion);
      const imagen = await this.galeria.codificar(foto, datos);
      const escenario = escenarioDe(c);
      const metadatos = construirMetadatosGaleria({
        dispositivo: await this.dispositivo,
        archivo: { mime_origen: foto.mime, exif_presente: foto.exif.presente, convertido: esConvertido(foto.mime) },
        exif: espejoExif(datos),
        procedencia: procedenciasFinales(foto.exif, c, ubicacion),
        ...(escenario && { escenario_demo: escenario }),
      });
      this.lista.emit({
        imagen,
        tap: seleccion.tap,
        posicion: {
          lat: ubicacion.lat,
          lon: ubicacion.lon,
          precision_m: ubicacion.precision_m,
          ...(ubicacion.altitud_m !== undefined && { altitud_m: ubicacion.altitud_m }),
        },
        capturada_en: instante.toISOString(),
        metadatos,
        ...(seleccion.objetivo && { objetivo: seleccion.objetivo }),
      });
      this.estado.set('lista');
    } catch (e) {
      this.estado.set('lista');
      this.fallo.set(e instanceof ErrorGaleria ? `${e.mensajeHumano} Código ${e.codigo}.` : 'No pudimos preparar la foto. Inténtalo de nuevo.');
    }
  }

  private async abrir(archivo: File, generacion: number, vigente: () => number): Promise<void> {
    this.soltar();
    this.estado.set('leyendo');
    this.error.set(null);
    this.seleccion.set(null);
    this.completado.set(null);
    try {
      const foto = await this.galeria.abrir(archivo);
      if (generacion !== vigente()) {
        this.galeria.liberar(foto);
        return;
      }
      this.abierta.set(foto);
      this.url.set(URL.createObjectURL(foto.base.blob));
      this.fotograma.set({ ancho: foto.base.ancho, alto: foto.base.alto });
      this.estado.set('lista');
    } catch (e) {
      if (generacion !== vigente()) return;
      const error = e instanceof ErrorGaleria ? e : new ErrorGaleria('GAL-DECODIFICAR');
      this.error.set({ mensaje: error.mensajeHumano, codigo: error.codigo });
      this.estado.set('error');
    }
  }

  private soltar(): void {
    const url = this.url();
    if (url) URL.revokeObjectURL(url);
    this.url.set(null);
    this.galeria.liberar(this.abierta());
    this.abierta.set(null);
  }
}
