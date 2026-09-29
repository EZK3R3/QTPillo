/**
 * Lógica pura de la ruta entre objetos del diagrama de Simulación (E6.2): proyección de las conexiones
 * declaradas del `simulacion-candidate.json` y cálculo de la ruta dirigida mínima. Módulo sin Angular, sin red
 * y sin DOM: el componente le pone eventos, clases y animación; aquí solo viven los datos y el algoritmo.
 *
 * La ruta sigue la dirección de las flechas (`desde → hacia`) por BFS, así que «mínima» es «la de menos
 * conexiones declaradas», nunca cercanía espacial ni afín a la geometría del render. Los aportes punteados de
 * PixelGuard/NeuroCNT participan como cualquier arista —pueden integrar una ruta— y su trazo discontinuo lo
 * conserva el render: esta lógica jamás lo vuelve sólido. El desempate entre caminos de igual largo es
 * determinista: el orden de declaración de `connections` en el candidate.
 */

/** Una conexión declarada del pipeline: la clave estable del render (`data-edge-id`) y si es aporte punteado. */
export interface AristaDeclarada {
  readonly desde: string;
  readonly hacia: string;
  readonly clave: string;
  readonly aporte: boolean;
}

/** Resultado de una ruta: los ids de los nodos en orden y las claves de las conexiones seguidas. */
export interface RutaResultado {
  readonly nodos: readonly string[];
  readonly aristas: readonly string[];
}

/** Forma mínima del candidate que esta lógica necesita (solo conexiones); no duplica el modelo de nodos. */
export interface CandidateRuta {
  readonly connections: readonly {
    readonly id?: string;
    readonly from: string;
    readonly to: string;
    readonly variant?: string;
  }[];
}

/**
 * Proyecta las conexiones del candidate a aristas declaradas. La `clave` es el id de la conexión (el mismo
 * `data-edge-id` que trae el render); sin id, cae al índice declarado. `aporte` marca la variante discontinua
 * (PixelGuard/NeuroCNT), que participa de la ruta sin cambiar de estilo.
 */
export function aristasDesdeCandidate(candidate: CandidateRuta): readonly AristaDeclarada[] {
  return candidate.connections.map((conexion, indice) => ({
    desde: conexion.from,
    hacia: conexion.to,
    clave: conexion.id ?? String(indice),
    aporte: conexion.variant === 'dashed',
  }));
}

/** Clave estable de una arista dirigida; el par `desde→hacia` (en el candidate el par es único por conexión). */
export function claveArista(desde: string, hacia: string): string {
  return `${desde}→${hacia}`;
}

/** A igual clave, la primera arista declarada; sin claves repetidas, la lista queda igual. */
function deduplicarPorClave(aristas: readonly AristaDeclarada[]): AristaDeclarada[] {
  const vistas = new Set<string>();
  const unicas: AristaDeclarada[] = [];
  for (const arista of aristas) {
    if (vistas.has(arista.clave)) continue;
    vistas.add(arista.clave);
    unicas.push(arista);
  }
  return unicas;
}

/** Aristas salientes agrupadas por origen, conservando el orden de declaración (desempate determinista). */
function salidasPorNodo(aristas: readonly AristaDeclarada[]): Map<string, AristaDeclarada[]> {
  const salidas = new Map<string, AristaDeclarada[]>();
  for (const arista of aristas) {
    const delNodo = salidas.get(arista.desde);
    if (delNodo) delNodo.push(arista);
    else salidas.set(arista.desde, [arista]);
  }
  return salidas;
}

/**
 * Ruta dirigida mínima de `origenId` a `destinoId` siguiendo `desde → hacia`. Devuelve `null` si no hay camino
 * o si origen y destino son el mismo objeto (el componente conserva el origen sin llegar a calcular).
 */
export function calcularRutaDirigidaMinima(
  origenId: string,
  destinoId: string,
  aristas: readonly AristaDeclarada[],
): RutaResultado | null {
  if (origenId === destinoId) return null;
  const salidas = salidasPorNodo(deduplicarPorClave(aristas));

  const anterior = new Map<string, { readonly clave: string; readonly desde: string }>();
  const visitados = new Set<string>([origenId]);
  const cola: string[] = [origenId];
  for (let i = 0; i < cola.length && !anterior.has(destinoId); i++) {
    const actual = cola[i];
    for (const arista of salidas.get(actual) ?? []) {
      if (visitados.has(arista.hacia)) continue;
      visitados.add(arista.hacia);
      anterior.set(arista.hacia, { clave: arista.clave, desde: actual });
      cola.push(arista.hacia);
    }
  }
  if (!anterior.has(destinoId)) return null;

  const nodos: string[] = [destinoId];
  const claves: string[] = [];
  let cursor = destinoId;
  while (cursor !== origenId) {
    const paso = anterior.get(cursor) as { readonly clave: string; readonly desde: string };
    claves.push(paso.clave);
    cursor = paso.desde;
    nodos.push(cursor);
  }
  nodos.reverse();
  claves.reverse();
  return { nodos, aristas: claves };
}
