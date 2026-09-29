/**
 * Aplicador del arranque, lo único de la accesibilidad que va en el bundle inicial. Tiene su propio lector mínimo y
 * NO importa `accesibilidad.logica.ts`: un módulo que usa el bundle inicial arrastra a él todo lo que de ese módulo
 * usa cualquier chunk diferido (panel, servicio, páginas). `aplicador-accesibilidad.spec.ts` comprueba que pone
 * exactamente los mismos atributos que `aplicarAtributos(raiz, leerPreferencias(texto))` de la lógica completa.
 */

/** Clave de `localStorage` de las preferencias; `accesibilidad.logica.ts` la reexporta. */
export const CLAVE_ACCESIBILIDAD = 'qtpillo.accesibilidad';

/** Campo guardado → atributo de `<html>` y valores que lo activan (cualquier otro valor lo quita). */
const ATRIBUTOS: readonly (readonly [campo: string, atributo: string, activos: readonly unknown[]])[] = [
  ['texto', 'data-texto', ['grande', 'muy_grande', 'maximo']],
  ['contraste', 'data-contraste', ['alto']],
  ['espaciado', 'data-espaciado', ['amplio']],
  ['enlaces', 'data-enlaces', ['subrayados']],
  ['movimiento', 'data-movimiento', ['reducido']],
];

/** Lo que el aplicador usa del documento. */
export type DocumentoAplicable = Pick<Document, 'documentElement' | 'defaultView'>;

/**
 * Lee `qtpillo.accesibilidad` con fallo cerrado (sin almacenamiento, JSON roto, otra forma o `esquema` distinto de 1:
 * nada activo) y pone o quita los `data-*` de `<html>`. Devuelve lo leído (`{}` si no vale) para quien necesite otro
 * campo, como `voz.leer_seleccion`.
 */
export function aplicarPreferenciasGuardadas(documento: DocumentoAplicable): Readonly<Record<string, unknown>> {
  let guardadas: Record<string, unknown> = {};
  try {
    const valor: unknown = JSON.parse(documento.defaultView?.localStorage.getItem(CLAVE_ACCESIBILIDAD) ?? 'null');
    if (typeof valor === 'object' && valor !== null && (valor as { esquema?: unknown }).esquema === 1) guardadas = valor as Record<string, unknown>;
  } catch {
    /* almacenamiento no disponible o JSON roto: valores por defecto */
  }
  const raiz = documento.documentElement;
  for (const [campo, atributo, activos] of ATRIBUTOS) {
    const valor = guardadas[campo];
    if (activos.includes(valor)) raiz.setAttribute(atributo, String(valor));
    else raiz.removeAttribute(atributo);
  }
  if (guardadas['lectura_facil'] === true) raiz.setAttribute('data-lectura-facil', 'si');
  else raiz.removeAttribute('data-lectura-facil');
  return guardadas;
}

/**
 * Aplica lo guardado al arrancar y lo vuelve a aplicar cuando otra pestaña cambia los ajustes (evento `storage`); cada
 * vez entrega lo leído a `alLeer`. Devuelve la función que deja de escuchar.
 */
export function iniciarAplicador(documento: DocumentoAplicable, alLeer?: (guardadas: Readonly<Record<string, unknown>>) => void): () => void {
  const aplicar = (): void => {
    const guardadas = aplicarPreferenciasGuardadas(documento);
    alLeer?.(guardadas);
  };
  aplicar();
  const alAlmacenar = (e: StorageEvent): void => {
    if (e.key === CLAVE_ACCESIBILIDAD || e.key === null) aplicar();
  };
  documento.defaultView?.addEventListener('storage', alAlmacenar);
  return () => documento.defaultView?.removeEventListener('storage', alAlmacenar);
}
