import { InjectionToken, type InputSignal, type OutputRef, type Type } from '@angular/core';

import { entornoCaptura } from '../../../../environments/environment.captura';
import type { ModoGaleria } from '../../../../environments/environment.tipo';
import type { DisparoVisor } from '../modelo';
import type { ContextoEnvioClip } from '../vigilancia/envio-clip.component';

/**
 * Modo de la galería de la captura (`PUBLIC_CAPTURA_GALERIA`, DA-61): `demo` muestra «Subir desde galería»; vacío (por
 * defecto) no crea ni el botón ni el `<input type="file">`. Sale de `environment.captura.ts`, que solo importa la
 * captura: el valor viaja en el chunk lazy de `/reportar`, nunca en el bundle inicial. Inyectable para las pruebas.
 */
export const MODO_GALERIA = new InjectionToken<ModoGaleria>('MODO_GALERIA', {
  providedIn: 'root',
  factory: () => entornoCaptura.capturaGaleria,
});

/** Lo que `/reportar` usa del paso de galería (el componente real o su doble en las pruebas). */
export interface ComponenteGaleria {
  readonly archivo: InputSignal<File>;
  readonly lista: OutputRef<DisparoVisor>;
  readonly cancelar: OutputRef<void>;
}

/**
 * Carga del paso de galería con `import()`: su código (y el del panel, el formulario y los escenarios) vive en un chunk
 * propio que solo se pide al elegir un archivo en modo demo. Se crea con `ViewContainerRef.createComponent`, que ya usa
 * el router: ni `@defer` ni otra pieza del framework entran en el bundle inicial. Inyectable para las pruebas.
 */
export const CARGAR_GALERIA = new InjectionToken<() => Promise<Type<ComponenteGaleria>>>('CARGAR_GALERIA', {
  providedIn: 'root',
  factory: () => () => import('./galeria-captura.component').then((m) => m.GaleriaCapturaComponent),
});

/** Lo que `/reportar` usa del paso de Testimonio (el componente real o su doble en las pruebas). */
export interface ComponenteTestimonio {
  readonly archivo: InputSignal<File>;
  /** Contexto de envío (sesión, aviso, ubicación) con `origen_captura = galeria`. */
  readonly contexto: InputSignal<ContextoEnvioClip | null>;
  readonly cancelar: OutputRef<void>;
  readonly elegirOtro: OutputRef<File>;
  /** El video se confirmó recibido como reporte. */
  readonly enviado: OutputRef<{ readonly reporte_id: string; readonly numero_expediente?: string }>;
}

/**
 * Carga del paso de Testimonio con `import()`: un chunk propio (distinto del de la galería de fotos) que solo se pide
 * al elegir un video en modo demo. Inyectable para las pruebas.
 */
export const CARGAR_TESTIMONIO = new InjectionToken<() => Promise<Type<ComponenteTestimonio>>>('CARGAR_TESTIMONIO', {
  providedIn: 'root',
  factory: () => () => import('./testimonio-galeria.component').then((m) => m.TestimonioGaleriaComponent),
});
