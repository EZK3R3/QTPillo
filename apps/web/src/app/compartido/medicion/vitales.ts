import { eventoVital } from './medicion.logica';
import type { EventoPantalla } from './puerto-medicion';

/** Lo mínimo de una medición de `web-vitals` que usa QTPillo: el nombre y el valor. */
export interface MedicionVital {
  readonly name: string;
  readonly value: number;
}

type Suscriptor = (informar: (medicion: MedicionVital) => void) => void;

/** Las cinco funciones de `web-vitals` que se enganchan. */
export interface ModuloVitales {
  readonly onLCP: Suscriptor;
  readonly onINP: Suscriptor;
  readonly onCLS: Suscriptor;
  readonly onFCP: Suscriptor;
  readonly onTTFB: Suscriptor;
}

export type CargadorVitales = () => Promise<ModuloVitales>;

/** `web-vitals` llega con `import()` en su propio chunk y solo cuando la persona permitió la medición. */
const cargarWebVitals: CargadorVitales = () => import('web-vitals');

/**
 * Engancha LCP, INP, CLS, FCP y TTFB de la biblioteca `web-vitals` (la que usa Chrome) y entrega cada medición como un
 * evento `vital` (`eventoVital`: milisegundos con un decimal; CLS sin unidad). La biblioteca informa al terminar cada
 * métrica y, para CLS e INP, también cuando la página se oculta. Devuelve `false` si no se pudo cargar; nunca lanza.
 */
export async function iniciarVitales(registrar: (evento: EventoPantalla) => void, cargar: CargadorVitales = cargarWebVitals): Promise<boolean> {
  try {
    const modulo = await cargar();
    const informar = (medicion: MedicionVital): void => {
      const evento = eventoVital(medicion.name, medicion.value);
      if (evento) registrar(evento);
    };
    modulo.onLCP(informar);
    modulo.onINP(informar);
    modulo.onCLS(informar);
    modulo.onFCP(informar);
    modulo.onTTFB(informar);
    return true;
  } catch {
    return false;
  }
}
