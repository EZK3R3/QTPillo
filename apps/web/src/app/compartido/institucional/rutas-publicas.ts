import type { Superficie } from '../superficie/superficie';

/**
 * Rutas públicas de la interfaz ciudadana (`portal` y `todo`): fuente única del pie, de la hoja «Más» y del mapa del
 * sitio. Solo rutas estáticas (sin `:id`) y registradas en `app.routes.ts`; la spec lo comprueba. Las posiciones del pie
 * y de la hoja son el orden de aparición (1, 2, 3…); `null` = no aparece ahí.
 */

export type GrupoRuta = 'servicios' | 'informacion' | 'politicas' | 'atencion';

export interface RutaPublica {
  /** Ruta absoluta de la app. */
  readonly ruta: string;
  readonly etiqueta: string;
  readonly grupo: GrupoRuta;
  /** Posición en el pie ciudadano; null = no va en el pie. */
  readonly enPie: number | null;
  /** Posición en la hoja «Más»; null = no va en la hoja. */
  readonly enHoja: number | null;
}

/** Títulos de los grupos del mapa del sitio, en su orden. */
export const GRUPOS_RUTAS: readonly { readonly grupo: GrupoRuta; readonly titulo: string }[] = [
  { grupo: 'servicios', titulo: 'Servicios' },
  { grupo: 'informacion', titulo: 'Información' },
  { grupo: 'politicas', titulo: 'Políticas' },
  { grupo: 'atencion', titulo: 'Atención y ayuda' },
];

export const RUTAS_PUBLICAS: readonly RutaPublica[] = [
  { ruta: '/', etiqueta: 'Inicio', grupo: 'servicios', enPie: null, enHoja: null },
  { ruta: '/reportar', etiqueta: 'Reportar una infracción', grupo: 'servicios', enPie: null, enHoja: null },
  { ruta: '/mis-reportes', etiqueta: 'Mis reportes', grupo: 'servicios', enPie: null, enHoja: null },
  { ruta: '/verificar', etiqueta: 'Verificar un expediente', grupo: 'servicios', enPie: null, enHoja: 1 },
  { ruta: '/mi-cuenta', etiqueta: 'Mi cuenta', grupo: 'servicios', enPie: null, enHoja: 2 },
  { ruta: '/infracciones', etiqueta: 'Infracciones y valores', grupo: 'informacion', enPie: null, enHoja: null },
  { ruta: '/infracciones/pico-y-placa', etiqueta: 'Pico y placa', grupo: 'informacion', enPie: null, enHoja: null },
  { ruta: '/como-funciona', etiqueta: 'Cómo funciona', grupo: 'informacion', enPie: null, enHoja: 3 },
  { ruta: '/infracciones/transparencia', etiqueta: 'Así cuidamos tu reporte', grupo: 'informacion', enPie: 7, enHoja: null },
  { ruta: '/transparencia', etiqueta: 'Transparencia', grupo: 'informacion', enPie: 6, enHoja: 7 },
  { ruta: '/terminos', etiqueta: 'Términos y condiciones', grupo: 'politicas', enPie: 1, enHoja: 6 },
  { ruta: '/privacidad/politica', etiqueta: 'Política de privacidad y tratamiento de datos', grupo: 'politicas', enPie: 2, enHoja: null },
  { ruta: '/derechos-de-autor', etiqueta: 'Derechos de autor', grupo: 'politicas', enPie: 3, enHoja: null },
  { ruta: '/privacidad', etiqueta: 'Centro de privacidad', grupo: 'atencion', enPie: 4, enHoja: 5 },
  { ruta: '/accesibilidad', etiqueta: 'Accesibilidad', grupo: 'atencion', enPie: 5, enHoja: null },
  { ruta: '/contacto', etiqueta: 'Contacto y PQRSD', grupo: 'atencion', enPie: 8, enHoja: 8 },
  { ruta: '/mapa-del-sitio', etiqueta: 'Mapa del sitio', grupo: 'atencion', enPie: 9, enHoja: 9 },
];

/** «Ajustes de accesibilidad» en la hoja «Más»: una acción (abre el panel), no una ruta. */
export const AJUSTES_ACCESIBILIDAD = { etiqueta: 'Ajustes de accesibilidad', enHoja: 4 } as const;

/** Documentos que el pie del personal enlaza en el portal ciudadano, en orden. */
export const RUTAS_PIE_PERSONAL: readonly string[] = ['/terminos', '/privacidad/politica', '/derechos-de-autor', '/accesibilidad'];

/** Entrada de la hoja «Más»: una ruta o la acción de accesibilidad. */
export type EntradaHoja =
  | { readonly tipo: 'ruta'; readonly ruta: string; readonly etiqueta: string; readonly testid: string }
  | { readonly tipo: 'ajustes-accesibilidad'; readonly etiqueta: string; readonly testid: string };

/** Sufijo estable de `data-testid` para una ruta: `/` → `inicio`; `/privacidad/politica` → `privacidad-politica`. */
export function testidRuta(ruta: string): string {
  const limpia = ruta.replace(/^\/+|\/+$/g, '');
  return limpia ? limpia.replace(/\//g, '-') : 'inicio';
}

/** Ruta pública por su ruta; lanza si no existe (error de programación, lo detecta la spec). */
export function rutaPublica(ruta: string): RutaPublica {
  const encontrada = RUTAS_PUBLICAS.find((r) => r.ruta === ruta);
  if (!encontrada) throw new Error(`Ruta pública desconocida: ${ruta}`);
  return encontrada;
}

/** Enlaces del pie ciudadano, en su orden. */
export function rutasDelPie(): RutaPublica[] {
  return RUTAS_PUBLICAS.filter((r) => r.enPie !== null).sort((a, b) => (a.enPie ?? 0) - (b.enPie ?? 0));
}

/** Entradas de la hoja «Más» en su orden, con la acción de accesibilidad en su posición. */
export function entradasHoja(): EntradaHoja[] {
  const rutas = RUTAS_PUBLICAS.filter((r) => r.enHoja !== null).map((r) => ({
    posicion: r.enHoja ?? 0,
    entrada: { tipo: 'ruta', ruta: r.ruta, etiqueta: r.etiqueta, testid: `mas-${testidRuta(r.ruta)}` } as EntradaHoja,
  }));
  const accion = {
    posicion: AJUSTES_ACCESIBILIDAD.enHoja,
    entrada: { tipo: 'ajustes-accesibilidad', etiqueta: AJUSTES_ACCESIBILIDAD.etiqueta, testid: 'mas-ajustes-accesibilidad' } as EntradaHoja,
  };
  return [...rutas, accion].sort((a, b) => a.posicion - b.posicion).map((e) => e.entrada);
}

/** Enlace del pie del personal: `href` absoluto al portal en la superficie `backoffice`; null = enlace del router. */
export interface EnlacePiePersonal {
  readonly ruta: string;
  readonly etiqueta: string;
  readonly testid: string;
  readonly href: string | null;
}

/**
 * Documentos legales del pie del personal. En `todo` (y `portal`) son rutas de esta misma app; en `backoffice` llevan al
 * portal ciudadano (`PUBLIC_PORTAL_URL`, sin barra final) y, sin esa URL, no hay ninguno.
 */
export function enlacesPiePersonal(superficie: Superficie, urlPortal: string): EnlacePiePersonal[] {
  if (superficie === 'backoffice' && !urlPortal) return [];
  return RUTAS_PIE_PERSONAL.map((ruta) => ({
    ruta,
    etiqueta: rutaPublica(ruta).etiqueta,
    testid: `pie-personal-${testidRuta(ruta)}`,
    href: superficie === 'backoffice' ? `${urlPortal}${ruta}` : null,
  }));
}

/** Grupos del mapa del sitio: cada ruta pública una vez, en el orden de la lista, bajo el título de su grupo. */
export function gruposMapaSitio(): { readonly grupo: GrupoRuta; readonly titulo: string; readonly rutas: readonly RutaPublica[] }[] {
  return GRUPOS_RUTAS.map(({ grupo, titulo }) => ({ grupo, titulo, rutas: RUTAS_PUBLICAS.filter((r) => r.grupo === grupo) }));
}
