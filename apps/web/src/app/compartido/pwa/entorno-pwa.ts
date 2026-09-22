import { DOCUMENT, InjectionToken, inject } from '@angular/core';

/**
 * Lo que la PWA lee del navegador, detrás de un token para que las pruebas lo sustituyan.
 * `almacen` es null si `localStorage` no está disponible (ventana privada, datos bloqueados).
 */
export interface EntornoPwa {
  readonly ventana: Window | null;
  readonly userAgent: string;
  readonly maxTouchPoints: number;
  readonly standalone: boolean | undefined;
  readonly matchMedia: ((consulta: string) => { readonly matches: boolean }) | undefined;
  readonly almacen: Pick<Storage, 'getItem' | 'setItem'> | null;
  readonly ahora: () => number;
  /** Pide recargar el documento; `false` si no hay ventana que recargar (nada que hacer, el botón sigue disponible). */
  readonly recargar: () => boolean;
}

function almacenSeguro(ventana: Window | null): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return ventana?.localStorage ?? null;
  } catch {
    return null;
  }
}

export const ENTORNO_PWA = new InjectionToken<EntornoPwa>('ENTORNO_PWA', {
  providedIn: 'root',
  factory: () => {
    const ventana = inject(DOCUMENT).defaultView;
    const navegador = ventana?.navigator as (Navigator & { standalone?: boolean }) | undefined;
    return {
      ventana,
      userAgent: navegador?.userAgent ?? '',
      maxTouchPoints: navegador?.maxTouchPoints ?? 0,
      standalone: navegador?.standalone,
      matchMedia: ventana?.matchMedia ? (q: string) => ventana.matchMedia(q) : undefined,
      almacen: almacenSeguro(ventana),
      ahora: () => Date.now(),
      recargar: () => {
        if (!ventana) return false;
        ventana.location.reload();
        return true;
      },
    };
  },
});
