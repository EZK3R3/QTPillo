/**
 * Registro de almacenamiento del navegador (R2.1, DA-64). La fuente única es `registro-almacenamiento.json`: todo lo que
 * QTPillo guarda o usa en el dispositivo (localStorage, sessionStorage, IndexedDB, cachés del service worker, cerrojos y
 * canales entre pestañas) con su categoría, finalidad, conservación y superficie. Este módulo solo le pone tipos.
 *
 * `scripts/verificar-almacenamiento.mjs` (en `pnpm --filter web check`) valida la forma del JSON y termina con exit 1 si
 * el código de `src/` usa una clave `qtpillo.*`/`qtpillo-*`, abre una base IndexedDB o escribe una clave que no está
 * declarada, o si escribe en `document.cookie`: QTPillo no usa cookies. Por eso la aserción de tipo de
 * `REGISTRO_ALMACENAMIENTO` es segura mientras `check` esté en verde.
 *
 * Solo lo importan piezas diferidas (centro de privacidad, copia de los datos): el JSON no entra en el bundle inicial.
 */
import type { Superficie } from '../superficie/superficie';

import registro from './registro-almacenamiento.json';

/** Dónde vive la entrada. `webLocks` y `broadcastChannel` son nombres de coordinación entre pestañas: no guardan datos. */
export const ALMACENES = ['localStorage', 'sessionStorage', 'indexedDB', 'cacheStorage', 'webLocks', 'broadcastChannel'] as const;
export type Almacen = (typeof ALMACENES)[number];

/**
 * `necesaria`: sin ella el servicio que pediste no funciona (sesión, aviso aceptado, reportes sin enviar, tu decisión de
 * privacidad). `preferencia`: recuerda una elección tuya. `medicion`: estadística de uso, solo con permiso expreso.
 * `coordinacion`: nombres que sincronizan pestañas, sin datos.
 */
export const CATEGORIAS_ALMACENAMIENTO = ['necesaria', 'preferencia', 'medicion', 'coordinacion'] as const;
export type CategoriaAlmacenamiento = (typeof CATEGORIAS_ALMACENAMIENTO)[number];

/** Interfaz que escribe o usa la entrada (DA-54). En la superficie `todo` aplican las dos. */
export type SuperficieAlmacenamiento = Exclude<Superficie, 'todo'>;

export interface EntradaAlmacenamiento {
  /**
   * Nombre exacto o, con `patron`, un patrón: cada `<nombre>` representa uno o más caracteres (`sb-<ref>-auth-token`)
   * y `*` cualquier resto, incluso vacío (`ngsw:*`). Una misma clave puede aparecer en dos almacenes distintos.
   */
  readonly clave: string;
  readonly patron: boolean;
  readonly almacen: Almacen;
  readonly categoria: CategoriaAlmacenamiento;
  /** Para qué se guarda, en lenguaje sencillo y en segunda persona (es-CO). */
  readonly finalidad: string;
  /** Cuánto se conserva y qué la borra. */
  readonly conservacion: string;
  readonly superficie: readonly SuperficieAlmacenamiento[];
  /**
   * `true`: el centro de privacidad puede mostrar el valor guardado. `false`: solo su presencia y su tamaño (sesiones,
   * fotos y ubicación de la cola, cachés y nombres de coordinación).
   */
  readonly valor_visible: boolean;
}

export interface RegistroAlmacenamiento {
  readonly version: 1;
  readonly entradas: readonly EntradaAlmacenamiento[];
}

/** El registro validado por `scripts/verificar-almacenamiento.mjs`. */
export const REGISTRO_ALMACENAMIENTO = registro as RegistroAlmacenamiento;
