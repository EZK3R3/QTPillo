import { InjectionToken } from '@angular/core';

/**
 * Dónde se usan las pantallas de verificación. La navegación interna (buscar → documento, «Verificar otro») y el enlace
 * de salida del documento salen de aquí, así que las mismas pantallas sirven en `/verificar` (pública) y dentro de otra
 * interfaz (el backoffice declara su contexto en su ruta con `providers`). El enlace que se comparte fuera (QR y
 * «Copiar enlace», `urlVerificacion`) es siempre el público y no depende del contexto.
 */
export interface ContextoVerificacion {
  /** Ruta de la búsqueda; el documento de un expediente es `<base>/<número>`. */
  readonly base: string;
  /** Enlace de la franja inferior del documento. */
  readonly salida: { readonly ruta: string; readonly etiqueta: string };
  /** true: el documento va dentro de la interfaz que lo aloja (sin alto de página propio). */
  readonly incrustado: boolean;
}

/** Verificación pública: `/verificar/**`, documento a página completa con «Ir a QTPillo». */
export const CONTEXTO_VERIFICACION_PUBLICO: ContextoVerificacion = {
  base: '/verificar',
  salida: { ruta: '/', etiqueta: 'Ir a QTPillo' },
  incrustado: false,
};

export const CONTEXTO_VERIFICACION = new InjectionToken<ContextoVerificacion>('CONTEXTO_VERIFICACION', {
  providedIn: 'root',
  factory: () => CONTEXTO_VERIFICACION_PUBLICO,
});
