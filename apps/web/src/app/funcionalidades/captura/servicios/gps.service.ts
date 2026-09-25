import { DestroyRef, Injectable, inject, signal } from '@angular/core';

export type EstadoGps = 'inactivo' | 'buscando' | 'listo' | 'sin_permiso' | 'no_disponible';

export interface PosicionGps {
  readonly lat: number;
  readonly lon: number;
  /** Precisión horizontal en metros. */
  readonly precision_m: number;
  /** Altitud en metros si el dispositivo la da (solo va al EXIF del original, nunca a los metadatos). */
  readonly altitud_m?: number;
}

/**
 * Posición en vivo con `watchPosition` de alta precisión. El estado es visible antes de disparar:
 * sin coordenadas no hay reporte. Se provee por componente y deja de observar al destruirse.
 */
@Injectable()
export class GpsService {
  private readonly _estado = signal<EstadoGps>('inactivo');
  private readonly _posicion = signal<PosicionGps | null>(null);
  readonly estado = this._estado.asReadonly();
  readonly posicion = this._posicion.asReadonly();
  private vigilancia: number | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.detener());
  }

  iniciar(): void {
    if (!('geolocation' in navigator)) {
      this._estado.set('no_disponible');
      return;
    }
    this.detener();
    this._estado.set('buscando');
    this.vigilancia = navigator.geolocation.watchPosition(
      (p) => {
        const altitud = p.coords.altitude;
        this._posicion.set({
          lat: p.coords.latitude,
          lon: p.coords.longitude,
          precision_m: p.coords.accuracy,
          ...(typeof altitud === 'number' && Number.isFinite(altitud) && { altitud_m: altitud }),
        });
        this._estado.set('listo');
      },
      (error) => {
        if (error.code === error.PERMISSION_DENIED) {
          this._posicion.set(null);
          this._estado.set('sin_permiso');
        } else if (!this._posicion()) {
          this._estado.set(error.code === error.POSITION_UNAVAILABLE ? 'no_disponible' : 'buscando');
        }
      },
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 30_000 },
    );
  }

  detener(): void {
    if (this.vigilancia !== null) navigator.geolocation.clearWatch(this.vigilancia);
    this.vigilancia = null;
  }
}
