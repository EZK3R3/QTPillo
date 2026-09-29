/**
 * Íconos del asistente: el símbolo de QTPillo (`qxAsistente`, el lanzador y la cabecera del panel) y trazados de Lucide
 * (ISC, © Lucide Contributors; los mismos que entrega `@ng-icons/lucide`) copiados sin el atributo `xmlns`. Lineales,
 * `currentColor`; en los de Lucide el grosor lo fija `strokeWidth="1.5"` de `ng-icon`, y el símbolo conserva el trazo
 * proporcional de la marca (48 unidades de su viewBox), sea cual sea el tamaño.
 *
 * Por qué no se importan de `@ng-icons/lucide`: ese paquete es un único módulo que también usa el bundle inicial, y todo
 * ícono que use cualquier chunk diferido acaba en el inicial (web.md §2). Aquí viven solo en los chunks diferidos del
 * lanzador y del panel. Para añadir uno, copiar su cadena de `ng-icons-lucide.mjs` sin `xmlns`.
 */

/**
 * Símbolo de QTPillo a una tinta (la cara QT de `qx-isologo`, mismo recorte `40 40 715 452`): el asistente habla con la
 * voz de la marca. Apaisado: dentro del cuadrado de `ng-icon` queda centrado a lo ancho.
 */
export const qxAsistente = '<svg viewBox="40 40 715 452" fill="none" stroke="currentColor" stroke-width="48" stroke-linecap="round" stroke-linejoin="round"><path d="M66.6 290.6a107.1 107.1 0 1 0 214.2 0a107.1 107.1 0 1 0-214.2 0M64 133.1A147.7 147.7 0 0 1 158.9 98.6H539.2A147.7 147.7 0 0 0 634.2 64M350.9 98.6V382.9M421.1 300.5A103.4 103.4 0 0 1 583.6 300.5M182.1 397.3A195.7 195.7 0 0 0 476.5 404.6M637.1 193.9L664.8 145.9M675.4 252.9L730.5 247.1M650.2 318.6L687.3 359.8"></path><circle cx="173.7" cy="290.6" r="51.7" fill="currentColor" stroke="none"></circle></svg>';
/** lucideX */
export const qxAsistenteCerrar = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>';
/** lucideSendHorizontal */
export const qxAsistenteEnviar = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><path d="M3.714 3.048a.498.498 0 0 0-.683.627l2.843 7.627a2 2 0 0 1 0 1.396l-2.842 7.627a.498.498 0 0 0 .682.627l18-8.5a.5.5 0 0 0 0-.904z"></path><path d="M6 12h16"></path></svg>';
/** lucideSquare */
export const qxAsistenteDetener = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><rect width="18" height="18" x="3" y="3" rx="2"></rect></svg>';
/** lucideSquarePen */
export const qxAsistenteNueva = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z"></path></svg>';
/** lucideVolume2 */
export const qxAsistenteEscuchar = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"></path><path d="M16 9a5 5 0 0 1 0 6"></path><path d="M19.364 18.364a9 9 0 0 0 0-12.728"></path></svg>';
/** lucideCopy */
export const qxAsistenteCopiar = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"></rect><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"></path></svg>';
/** lucideCheck */
export const qxAsistenteListo = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><path d="M20 6 9 17l-5-5"></path></svg>';
/** lucideArrowRight */
export const qxAsistenteIr = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><path d="M5 12h14"></path><path d="m12 5 7 7-7 7"></path></svg>';
/** lucideExternalLink */
export const qxAsistenteExterno = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><path d="M15 3h6v6"></path><path d="M10 14 21 3"></path><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path></svg>';
/** lucideBookOpenText */
export const qxAsistenteFuente = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><path d="M12 7v14"></path><path d="M16 12h2"></path><path d="M16 8h2"></path><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"></path><path d="M6 12h2"></path><path d="M6 8h2"></path></svg>';
/** lucideTriangleAlert */
export const qxAsistenteAlerta = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"></path><path d="M12 9v4"></path><path d="M12 17h.01"></path></svg>';
/** lucideRotateCcw */
export const qxAsistenteReintentar = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path><path d="M3 3v5h5"></path></svg>';
/** lucideShieldCheck: la nota de privacidad bajo la pregunta. */
export const qxAsistentePrivacidad = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"></path><path d="m9 12 2 2 4-4"></path></svg>';
/** lucideInfo: «Respuesta de la guía, sin IA». */
export const qxAsistenteInfo = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><circle cx="12" cy="12" r="10"></circle><path d="M12 16v-4"></path><path d="M12 8h.01"></path></svg>';

/** Los íconos del lanzador (su chunk no necesita los del panel). */
export const ICONOS_LANZADOR = { qxAsistente, qxAsistenteCerrar };

/** Todos los del panel. */
export const ICONOS_PANEL = {
  qxAsistente,
  qxAsistenteCerrar,
  qxAsistenteEnviar,
  qxAsistenteDetener,
  qxAsistenteNueva,
  qxAsistenteEscuchar,
  qxAsistenteCopiar,
  qxAsistenteListo,
  qxAsistenteIr,
  qxAsistenteExterno,
  qxAsistenteFuente,
  qxAsistenteAlerta,
  qxAsistenteReintentar,
  qxAsistentePrivacidad,
  qxAsistenteInfo,
};
