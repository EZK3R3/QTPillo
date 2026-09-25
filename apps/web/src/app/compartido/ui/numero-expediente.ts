/**
 * Número público del expediente `QTP-AAAA-NNNNNN` (guia-estados.md §5): lo asigna la base al crear el reporte y no
 * cambia nunca. Aquí vive lo que comparten el portal (recibo, «Mis reportes») y el backoffice (bandeja): el patrón, el
 * saneado de lo que la persona escribe y la traducción de una búsqueda a filtros de PostgREST. Nada llega crudo a un
 * filtro: solo `[A-Z0-9-]`, sin comas, paréntesis ni comodines del usuario.
 */

export const PATRON_NUMERO_EXPEDIENTE = /^QTP-[0-9]{4}-[0-9]{6}$/;

export function esNumeroExpediente(valor: unknown): valor is string {
  return typeof valor === 'string' && PATRON_NUMERO_EXPEDIENTE.test(valor);
}

/** Solo caracteres de un número de expediente (`QTP-2026-000123`), en mayúsculas y con 20 como máximo. */
export function normalizarBusqueda(texto: string): string {
  return texto.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20);
}

/**
 * Cómo filtrar `numero_expediente` por lo que escribió la persona (ya normalizado):
 * - número completo → igualdad;
 * - solo dígitos → sufijo (`123` encuentra `QTP-2026-000123`) y, si son cuatro, también el año (`2026` → `QTP-2026-%`);
 * - cualquier otro fragmento (`QTP-2026`, `2026-0001`) → contiene.
 * `null` si no queda nada que buscar.
 */
export type FiltroExpediente = { readonly tipo: 'exacto'; readonly valor: string } | { readonly tipo: 'patrones'; readonly patrones: readonly string[] };

export function filtroBusquedaExpediente(texto: string): FiltroExpediente | null {
  const valor = normalizarBusqueda(texto);
  if (!valor || /^-+$/.test(valor)) return null;
  if (PATRON_NUMERO_EXPEDIENTE.test(valor)) return { tipo: 'exacto', valor };
  if (/^[0-9]+$/.test(valor)) {
    const patrones = [`%${valor}`];
    if (valor.length === 4) patrones.push(`QTP-${valor}-%`);
    return { tipo: 'patrones', patrones };
  }
  return { tipo: 'patrones', patrones: [`%${valor}%`] };
}

/** Lo mínimo del constructor de consultas de supabase-js que usa `aplicarFiltroExpediente`. */
export interface ConsultaFiltrable<T> {
  eq(columna: string, valor: string): T;
  ilike(columna: string, patron: string): T;
  or(filtros: string): T;
}

/** Aplica el filtro de `filtroBusquedaExpediente` sobre la columna `numero_expediente` (sin filtro si es `null`). */
export function aplicarFiltroExpediente<T extends ConsultaFiltrable<T>>(consulta: T, filtro: FiltroExpediente | null): T {
  if (!filtro) return consulta;
  if (filtro.tipo === 'exacto') return consulta.eq('numero_expediente', filtro.valor);
  const [unico, ...resto] = filtro.patrones;
  if (!resto.length && unico) return consulta.ilike('numero_expediente', unico);
  return consulta.or(filtro.patrones.map((p) => `numero_expediente.ilike.${p}`).join(','));
}
