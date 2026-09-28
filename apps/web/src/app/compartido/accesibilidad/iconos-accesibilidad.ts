/**
 * Íconos del botón de accesibilidad y de la barra del lector: trazados de Lucide (ISC, © Lucide Contributors; los
 * mismos que entrega `@ng-icons/lucide`) copiados sin el atributo `xmlns`.
 *
 * Por qué no se importan de `@ng-icons/lucide`: ese paquete es un único módulo que también usa el bundle inicial, y
 * todo ícono que use cualquier chunk diferido acaba en el inicial (web.md §2). Aquí viven solo en los chunks diferidos.
 * Para añadir uno, copiar su cadena de `ng-icons-lucide.mjs` sin `xmlns`.
 */

/** lucideAccessibility */
export const qxAccesibilidad = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><circle cx="16" cy="4" r="1"></circle><path d="m18 19 1-7-6 1"></path><path d="m5 8 3-3 5.5 3-2.36 3.5"></path><path d="M4.24 14.5a5 5 0 0 0 6.88 6"></path><path d="M13.76 17.5a5 5 0 0 0-6.88-6"></path></svg>';
/** lucidePause */
export const qxPausar = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><rect x="14" y="3" width="5" height="18" rx="1"></rect><rect x="5" y="3" width="5" height="18" rx="1"></rect></svg>';
/** lucidePlay */
export const qxContinuar = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"></path></svg>';
/** lucideCircleStop */
export const qxDetener = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><circle cx="12" cy="12" r="10"></circle><rect x="9" y="9" width="6" height="6" rx="1"></rect></svg>';
