/**
 * Lógica pura del encabezado de página (`qx-encabezado-pagina`) y de la navegación dentro de una página: migas,
 * destino de «Volver» y qué clics resuelve la app sin dejar actuar al navegador. Sin Angular ni `window`.
 */

/** Página antecesora en las migas: su nombre visible y su ruta absoluta de la app. */
export interface Miga {
  readonly etiqueta: string;
  readonly ruta: string;
}

/** Raíz de las migas de las páginas ciudadanas. */
export const MIGA_INICIO: Miga = { etiqueta: 'Inicio', ruta: '/' };

/**
 * Migas completas hasta el padre de la página: «Inicio» primero y después las intermedias en orden. Una intermedia
 * que repite la raíz se omite para que «Inicio» no aparezca dos veces. La página actual no es una miga: el
 * componente la añade al final como texto con `aria-current="page"`.
 */
export function trazarMigas(intermedias: readonly Miga[]): readonly Miga[] {
  return [MIGA_INICIO, ...intermedias.filter((miga) => miga.ruta !== MIGA_INICIO.ruta)];
}

/**
 * Destino de «Volver»: `null` lo quita; una ruta explícita manda; sin ella, el padre de la página (la última miga,
 * o «Inicio» si no hay intermedias).
 */
export function destinoVolver(explicito: string | null | undefined, migas: readonly Miga[]): string | null {
  if (explicito === null) return null;
  return explicito ?? migas.at(-1)?.ruta ?? MIGA_INICIO.ruta;
}

/** Lo que importa de un clic para decidir quién lo resuelve. */
export type ClicEnlace = Pick<MouseEvent, 'button' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>;

/**
 * true si la app puede resolver el clic sobre un enlace: botón principal y sin modificadores. Con Ctrl, Cmd, Mayús,
 * Alt o el botón central el navegador abre la dirección del enlace en otra pestaña o ventana, como cualquier enlace.
 */
export function esClicSimple(evento: ClicEnlace): boolean {
  return evento.button === 0 && !evento.ctrlKey && !evento.metaKey && !evento.shiftKey && !evento.altKey;
}
