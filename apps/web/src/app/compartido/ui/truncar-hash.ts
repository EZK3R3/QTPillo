/**
 * Presentación visual de un hash o identificador largo (§4.3): los 8 primeros y los 6 últimos
 * caracteres unidos por «…». El valor completo se conserva para `title` y el portapapeles.
 * Nunca se parte en dos líneas (el componente aplica `white-space: nowrap`).
 */
export function truncarHash(valor: string, inicio = 8, fin = 6): string {
  const limpio = valor.trim();
  if (limpio.length <= inicio + fin + 1) return limpio;
  return `${limpio.slice(0, inicio)}…${limpio.slice(-fin)}`;
}
