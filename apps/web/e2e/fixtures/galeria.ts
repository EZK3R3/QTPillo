import { variable } from './superficie';

/**
 * Modo de la galería del build servido (`PUBLIC_CAPTURA_GALERIA`, DA-61), con la precedencia de
 * scripts/generar-environment.mjs: la variable del proceso manda sobre apps/web/.env aunque esté vacía.
 *
 * Para correr los casos de la galería: `PUBLIC_CAPTURA_GALERIA=demo` en el proceso que lanza Playwright (el `webServer`
 * la hereda al generar el entorno) y sin otro `ng serve` escuchando en el puerto, porque fuera de CI Playwright lo
 * reutilizaría con el entorno con el que arrancó. Sin la variable, los casos «sin galería» exigen que no exista ningún
 * `<input type="file">` en la captura.
 */
export const GALERIA_DEMO = variable('PUBLIC_CAPTURA_GALERIA') === 'demo';
