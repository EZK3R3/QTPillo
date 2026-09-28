import { InjectionToken } from '@angular/core';
import type { EventoUso as EventoContrato } from '@contratos/generated/ts/eventos_uso.v1';

/**
 * Evento de uso tal como lo registra una pantalla o un servicio (una vista, un paso de la captura, un error de la
 * interfaz, un vital, una preferencia de accesibilidad, un resultado de verificación): un evento de `eventos_uso.v1` sin
 * `ruta` ni `ms_desde_carga`, que pone la medición. Cada tipo lleva exactamente sus campos.
 */
export type EventoPantalla = EventoContrato extends infer T ? (T extends unknown ? Omit<T, 'ruta' | 'ms_desde_carga'> : never) : never;

/** Nombre del contrato I6 para el evento que recibe `registrar` (el mismo `EventoPantalla`). */
export type EventoUso = EventoPantalla;

/** Puerto de medición de uso (contrato I6): anónimo, opcional y sin efectos visibles para quien usa la app. */
export interface PuertoMedicion {
  /** Encola el evento si la persona permitió la medición; si no, lo descarta. Nunca lanza, nunca espera la red. */
  registrar(evento: EventoPantalla): void;
}

/** Adaptador nulo: descarta todo evento (pruebas, superficie `backoffice`). */
export const MEDICION_NULA: PuertoMedicion = {
  registrar: () => undefined,
};

/**
 * Puerto que inyectan las pantallas y servicios instrumentados. Por defecto el adaptador nulo; `proveedoresMedicion()`
 * (contrato I7) lo apunta a `MedicionService` en las superficies `portal` y `todo`.
 */
export const PUERTO_MEDICION = new InjectionToken<PuertoMedicion>('PUERTO_MEDICION', {
  providedIn: 'root',
  factory: () => MEDICION_NULA,
});
