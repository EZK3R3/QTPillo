/**
 * Íconos de las piezas institucionales diferidas (botón «Más»): trazados de Lucide (ISC, © Lucide Contributors; los
 * mismos que entrega `@ng-icons/lucide`) copiados sin el atributo `xmlns`.
 *
 * Por qué no se importan de `@ng-icons/lucide`: ese paquete es un único módulo que también usa el bundle inicial, y
 * todo ícono que use cualquier chunk diferido acaba en el inicial (web.md §2). Aquí viven solo en los chunks diferidos.
 * Para añadir uno, copiar su cadena de `ng-icons-lucide.mjs` sin `xmlns`.
 */

/** lucideEllipsis */
export const qxMas = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><circle cx="12" cy="12" r="1"></circle><circle cx="19" cy="12" r="1"></circle><circle cx="5" cy="12" r="1"></circle></svg>';
