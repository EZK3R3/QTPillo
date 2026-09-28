/**
 * Inventario del Centro de privacidad (R2.6): cruza el registro de almacenamiento con lo que el navegador guarda de
 * verdad para este sitio. Lógica pura: sin Angular ni `window` (el servicio del centro lee el navegador y pasa aquí
 * nombres y tamaños, nunca valores).
 *
 * - Cada entrada del registro que aplica a la superficie da una fila: `guardado`, `no_guardado`, `sin_datos` (cerrojos y
 *   canales entre pestañas, que no guardan nada) o `desconocido` (el navegador no deja listar ese almacén).
 * - Lo presente que no casa con ninguna entrada sale al final como «no declarado».
 * - Los patrones siguen la regla de `scripts/verificar-almacenamiento.mjs`: `<nombre>` = uno o más caracteres, `*` =
 *   cualquier resto.
 */
import type { Superficie } from '../superficie/superficie';
import type { Almacen, CategoriaAlmacenamiento, EntradaAlmacenamiento, RegistroAlmacenamiento } from './registro-almacenamiento';

/** Algo que el navegador guarda para este sitio: su almacén, su nombre y su tamaño en bytes (`null` si no se mide). */
export interface ElementoPresente {
  readonly almacen: Almacen;
  readonly clave: string;
  readonly bytes: number | null;
}

export type EstadoFila = 'guardado' | 'no_guardado' | 'sin_datos' | 'desconocido';

export interface FilaInventario {
  readonly clave: string;
  readonly almacen: Almacen;
  /** `null` = no declarado en el registro. */
  readonly categoria: CategoriaAlmacenamiento | null;
  readonly finalidad: string | null;
  readonly conservacion: string | null;
  readonly declarada: boolean;
  readonly patron: boolean;
  readonly estado: EstadoFila;
  /** Suma de los tamaños presentes; `null` si nada está guardado o algún tamaño no se pudo medir. */
  readonly bytes: number | null;
  /** Nombres concretos presentes (un patrón puede casar con varios). */
  readonly presentes: readonly string[];
  readonly valorVisible: boolean;
}

export const ETIQUETAS_ALMACEN: Readonly<Record<Almacen, string>> = {
  localStorage: 'Almacenamiento local del navegador',
  sessionStorage: 'Almacenamiento de esta pestaña',
  indexedDB: 'Base de datos del navegador (IndexedDB)',
  cacheStorage: 'Caché del navegador',
  webLocks: 'Cerrojo entre pestañas',
  broadcastChannel: 'Aviso entre pestañas',
};

export const ETIQUETAS_CATEGORIA: Readonly<Record<CategoriaAlmacenamiento, string>> = {
  necesaria: 'Necesaria',
  preferencia: 'Preferencia',
  medicion: 'Medición',
  coordinacion: 'Coordinación',
};

const ORDEN_CATEGORIA: readonly CategoriaAlmacenamiento[] = ['necesaria', 'preferencia', 'medicion', 'coordinacion'];

/** Almacenes que no guardan datos: nombres para coordinar pestañas. */
const SIN_DATOS: readonly Almacen[] = ['webLocks', 'broadcastChannel'];

/** RegExp anclada de una clave del registro: `<nombre>` = uno o más caracteres, `*` = cualquier resto. */
export function expresionClave(clave: string): RegExp {
  const fuente = clave
    .split(/(<[^<>]+>|\*)/)
    .map((parte) => (parte === '*' ? '.*' : /^<[^<>]+>$/.test(parte) ? '.+' : parte.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(`^${fuente}$`);
}

/** true si `nombre` es la clave de la entrada (exacta o por patrón). */
export function coincide(entrada: Pick<EntradaAlmacenamiento, 'clave' | 'patron'>, nombre: string): boolean {
  return entrada.patron ? expresionClave(entrada.clave).test(nombre) : entrada.clave === nombre;
}

/** La entrada se usa en esta superficie; en `todo` aplican todas. */
export function aplicaEnSuperficie(entrada: Pick<EntradaAlmacenamiento, 'superficie'>, superficie: Superficie): boolean {
  return superficie === 'todo' || entrada.superficie.includes(superficie);
}

/**
 * Filas del inventario. `listados` son los almacenes que el navegador dejó listar: de uno no listado no se afirma que
 * algo falte (`desconocido`).
 */
export function cruzarInventario(
  registro: RegistroAlmacenamiento,
  presentes: readonly ElementoPresente[],
  listados: ReadonlySet<Almacen>,
  superficie: Superficie,
): FilaInventario[] {
  const declaradas = registro.entradas
    .filter((entrada) => aplicaEnSuperficie(entrada, superficie))
    .map((entrada, orden) => ({ entrada, orden }))
    .sort((a, b) => ORDEN_CATEGORIA.indexOf(a.entrada.categoria) - ORDEN_CATEGORIA.indexOf(b.entrada.categoria) || a.orden - b.orden)
    .map(({ entrada }): FilaInventario => {
      const propios = presentes.filter((p) => p.almacen === entrada.almacen && coincide(entrada, p.clave));
      const sinDatos = SIN_DATOS.includes(entrada.almacen);
      const estado: EstadoFila = sinDatos ? 'sin_datos' : propios.length ? 'guardado' : listados.has(entrada.almacen) ? 'no_guardado' : 'desconocido';
      return {
        clave: entrada.clave,
        almacen: entrada.almacen,
        categoria: entrada.categoria,
        finalidad: entrada.finalidad,
        conservacion: entrada.conservacion,
        declarada: true,
        patron: entrada.patron,
        estado,
        bytes: sumarBytes(propios),
        presentes: propios.map((p) => p.clave),
        valorVisible: entrada.valor_visible,
      };
    });
  const noDeclaradas = presentes
    .filter((p) => !registro.entradas.some((e) => e.almacen === p.almacen && coincide(e, p.clave)))
    .map(
      (p): FilaInventario => ({
        clave: p.clave,
        almacen: p.almacen,
        categoria: null,
        finalidad: null,
        conservacion: null,
        declarada: false,
        patron: false,
        estado: 'guardado',
        bytes: p.bytes,
        presentes: [p.clave],
        valorVisible: false,
      }),
    );
  return [...declaradas, ...noDeclaradas];
}

function sumarBytes(elementos: readonly ElementoPresente[]): number | null {
  if (!elementos.length || elementos.some((e) => e.bytes === null)) return null;
  return elementos.reduce((total, e) => total + (e.bytes ?? 0), 0);
}

/** Lo que ocupa una entrada de `localStorage`/`sessionStorage`: nombre y valor en UTF-16 (2 bytes por unidad). */
export function bytesDeEntrada(clave: string, valor: string): number {
  return (clave.length + valor.length) * 2;
}

const NUMERO = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 });

/** «512 bytes», «1,5 kB», «2,3 MB», «4,7 GB» (base 1024, coma decimal). */
export function formatoBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}`;
  if (bytes < 1024 ** 2) return `${NUMERO.format(bytes / 1024)} kB`;
  if (bytes < 1024 ** 3) return `${NUMERO.format(bytes / 1024 ** 2)} MB`;
  return `${NUMERO.format(bytes / 1024 ** 3)} GB`;
}

/** Cookies de este sitio visibles para la página (`document.cookie`): QTPillo no escribe ninguna. */
export function contarCookies(cookies: string): number {
  return cookies
    .split(';')
    .map((parte) => parte.trim())
    .filter(Boolean).length;
}

/**
 * Nombres de `localStorage` que «Borrar todo» quita: los propios (`qtpillo.` o `qtpillo-`) y cualquiera que case con
 * una entrada del registro en ese almacén (incluida la sesión, `sb-<ref>-auth-token`). Lo ajeno no se toca.
 */
export function clavesParaBorrarTodo(registro: RegistroAlmacenamiento, nombres: readonly string[]): string[] {
  const locales = registro.entradas.filter((e) => e.almacen === 'localStorage');
  return nombres.filter((nombre) => /^qtpillo[.-]/.test(nombre) || locales.some((e) => coincide(e, nombre)));
}

/** Nombres exactos de las preferencias por almacén: lo que «Borrar mis preferencias» quita. */
export function clavesDePreferencia(registro: RegistroAlmacenamiento): { readonly local: string[]; readonly sesion: string[] } {
  const preferencias = registro.entradas.filter((e) => e.categoria === 'preferencia' && !e.patron);
  return {
    local: preferencias.filter((e) => e.almacen === 'localStorage').map((e) => e.clave),
    sesion: preferencias.filter((e) => e.almacen === 'sessionStorage').map((e) => e.clave),
  };
}
