import { formatearNumero } from '../../../compartido/ui/formato-es-co';

/**
 * Presentación del comparador registral↔observado del vehículo objetivo
 * (CA-runt-comparador-alerta). Es una lógica PURA de presentación: el servidor
 * ya decidió `coincide`/`discrepa`/`indeterminado` y lo persistió; el front
 * NUNCA vuelve a comparar ni reinterpreta. La ficha registral es simulada
 * (mock) y se etiqueta como tal.
 */

export type ResultadoComparacion = 'coincide' | 'discrepa' | 'indeterminado';

export interface ConfianzasComparacion {
  readonly observado: number | null;
  readonly registral: number | null;
}

export interface ComparacionAtributo {
  readonly observado: string | null;
  readonly registral: string | null;
  readonly resultado: ResultadoComparacion;
  readonly confianzas?: ConfianzasComparacion | null;
}

export interface ComparacionVehiculo {
  readonly color: ComparacionAtributo;
  readonly marca: ComparacionAtributo;
  readonly clase: ComparacionAtributo | null;
  readonly fuente_ficha: string;
}

export type AtributoVehiculo = 'color' | 'marca' | 'clase';

/** Etiqueta del atributo en palabras del personal. */
export const ETIQUETA_ATRIBUTO: Readonly<Record<AtributoVehiculo, string>> = {
  color: 'Color',
  marca: 'Marca',
  clase: 'Clase',
};

/** Etiqueta del cotejo por atributo. */
export const ETIQUETA_RESULTADO: Readonly<Record<ResultadoComparacion, string>> = {
  coincide: 'Coincide',
  discrepa: 'Discrepa',
  indeterminado: 'Sin cotejo',
};

/** Sufijo de la ficha registral: es un simulacro (CA1), no una consulta real. */
export const ETIQUETA_FICHA_SIMULADA = '(registral, simulado)';

const RESULTADOS: readonly string[] = ['coincide', 'discrepa', 'indeterminado'];
const ATRIBUTOS: readonly AtributoVehiculo[] = ['color', 'marca', 'clase'];

function esAtributo(valor: unknown): valor is ComparacionAtributo {
  if (valor === null || typeof valor !== 'object') return false;
  const a = valor as Record<string, unknown>;
  if (typeof a['resultado'] !== 'string' || !RESULTADOS.includes(a['resultado'])) return false;
  for (const clave of ['observado', 'registral']) {
    const item = a[clave];
    if (item !== null && item !== undefined && typeof item !== 'string') return false;
  }
  return true;
}

/**
 * Valida la forma de `comparacion_vehiculo.v1` (jsonb crudo de la base). Un
 * JSONB que no cumple la forma devuelve `null`: la pantalla lo trata como
 * «sin comparación» en vez de mostrar datos a medias.
 */
export function leerComparacionVehiculo(valor: unknown): ComparacionVehiculo | null {
  if (valor === null || typeof valor !== 'object') return null;
  const v = valor as Record<string, unknown>;
  if (typeof v['fuente_ficha'] !== 'string') return null;
  if (!esAtributo(v['color']) || !esAtributo(v['marca'])) return null;
  if (v['clase'] !== null && v['clase'] !== undefined && !esAtributo(v['clase'])) return null;
  return {
    color: v['color'] as ComparacionAtributo,
    marca: v['marca'] as ComparacionAtributo,
    clase: (v['clase'] as ComparacionAtributo | null | undefined) ?? null,
    fuente_ficha: v['fuente_ficha'] as string,
  };
}

export interface FilaComparacion {
  readonly atributo: AtributoVehiculo;
  readonly etiqueta: string;
  readonly registral: string | null;
  readonly observado: string | null;
  readonly resultado: ResultadoComparacion;
  readonly confianzaObservado: string | null;
}

/** Filas de presentación registral (simulado) vs observado, por atributo. */
export function presentarComparacion(
  comparacion: ComparacionVehiculo | null,
): readonly FilaComparacion[] {
  if (!comparacion) return [];
  const filas: FilaComparacion[] = [];
  for (const atributo of ATRIBUTOS) {
    const dato = comparacion[atributo];
    if (!dato) continue;
    const confianza = dato.confianzas?.observado ?? null;
    filas.push({
      atributo,
      etiqueta: ETIQUETA_ATRIBUTO[atributo],
      registral: dato.registral,
      observado: dato.observado,
      resultado: dato.resultado,
      confianzaObservado: typeof confianza === 'number' ? formatearNumero(confianza, 2) : null,
    });
  }
  return filas;
}

/** Atributos con resultado `discrepa`, en orden fijo (color, marca, clase). */
export function atributosDiscrepantes(
  comparacion: ComparacionVehiculo | null,
): readonly AtributoVehiculo[] {
  if (!comparacion) return [];
  return ATRIBUTOS.filter((atributo) => comparacion[atributo]?.resultado === 'discrepa');
}
