import type { Database } from '@contratos/generated/database.types';

/**
 * Funciones puras del catálogo: año vigente, valor de una infracción y formatos es-CO.
 * Todo valor sale de las filas de la base; lo único que se calcula aquí es `cuantia_smldv × valor_smldv`
 * cuando falta la fila de `valores_comparendo`, y entonces el resultado se rotula como calculado.
 */

type Tablas = Database['public']['Tables'];

export type Infraccion = Pick<
  Tablas['infracciones']['Row'],
  | 'codigo'
  | 'descripcion'
  | 'categoria'
  | 'cuantia_smldv'
  | 'articulo_cnt'
  | 'inmoviliza'
  | 'fuente_normativa'
  | 'verificado'
  | 'vigente'
  | 'aplica'
>;
export type LiteralInfraccion = Pick<
  Tablas['infraccion_literales']['Row'],
  'codigo_infraccion' | 'literal' | 'descripcion' | 'fuente_normativa' | 'verificado' | 'aplica'
>;
export type ParametroAnual = Pick<
  Tablas['parametros_anuales']['Row'],
  'anio' | 'smmlv' | 'valor_smldv' | 'decreto' | 'fuente_url' | 'vigente_desde'
>;
export type ValorComparendo = Pick<
  Tablas['valores_comparendo']['Row'],
  | 'codigo_infraccion'
  | 'anio'
  | 'valor_teorico'
  | 'valor_medios_electronicos'
  | 'valor_descuento_50'
  | 'valor_descuento_25'
  | 'fuente_normativa'
  | 'verificado'
>;

export const ZONA_COLOMBIA = 'America/Bogota';

/** Año civil de un instante en la zona indicada (independiente de la zona del navegador). */
export function anioEnZona(ahora: Date, zona: string = ZONA_COLOMBIA): number {
  return Number(new Intl.DateTimeFormat('en-CA', { timeZone: zona, year: 'numeric' }).format(ahora));
}

/** Parámetro del año vigente: el mayor `anio` que no supera el año actual en Bogotá. */
export function seleccionarParametroVigente(
  parametros: readonly ParametroAnual[],
  ahora: Date,
  zona: string = ZONA_COLOMBIA,
): ParametroAnual | null {
  const actual = anioEnZona(ahora, zona);
  let elegido: ParametroAnual | null = null;
  for (const p of parametros) {
    if (p.anio <= actual && (elegido === null || p.anio > elegido.anio)) elegido = p;
  }
  return elegido;
}

export interface ValorInfraccion {
  readonly anio: number | null;
  /** Número de salarios mínimos diarios (adimensional). */
  readonly smldv: number;
  /** Valor en pesos del año vigente; null si no hay parámetro del año. */
  readonly cop: number | null;
  /** true si NO hay fila de `valores_comparendo` y el valor sale de `cuantia_smldv × valor_smldv`. */
  readonly calculado: boolean;
  readonly mediosElectronicos: number | null;
  readonly descuento50: number | null;
  readonly descuento25: number | null;
  readonly fuente: string | null;
  readonly verificado: boolean;
}

export function valorDeInfraccion(
  infraccion: Pick<Infraccion, 'codigo' | 'cuantia_smldv'>,
  valores: readonly ValorComparendo[],
  parametro: ParametroAnual | null,
): ValorInfraccion {
  const smldv = Number(infraccion.cuantia_smldv);
  const vacio = {
    anio: parametro?.anio ?? null,
    smldv,
    cop: null,
    calculado: false,
    mediosElectronicos: null,
    descuento50: null,
    descuento25: null,
    fuente: null,
    verificado: false,
  };
  if (!parametro) return vacio;

  const fila = valores.find((v) => v.codigo_infraccion === infraccion.codigo && v.anio === parametro.anio);
  if (fila) {
    return {
      ...vacio,
      cop: Number(fila.valor_teorico),
      mediosElectronicos: fila.valor_medios_electronicos === null ? null : Number(fila.valor_medios_electronicos),
      descuento50: fila.valor_descuento_50 === null ? null : Number(fila.valor_descuento_50),
      descuento25: fila.valor_descuento_25 === null ? null : Number(fila.valor_descuento_25),
      fuente: fila.fuente_normativa,
      verificado: fila.verificado,
    };
  }

  if (parametro.valor_smldv === null) return vacio;
  return {
    ...vacio,
    cop: Math.round(smldv * Number(parametro.valor_smldv) * 100) / 100,
    calculado: true,
    fuente: parametro.decreto,
    verificado: false,
  };
}

const COP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
const NUMERO = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 });

export function formatearCop(valor: number): string {
  return COP.format(valor);
}

export function formatearNumero(valor: number): string {
  return NUMERO.format(valor);
}

/** Búsqueda sin tildes ni mayúsculas. */
export function normalizarTexto(texto: string): string {
  return (texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

export function coincideBusqueda(
  infraccion: Pick<Infraccion, 'codigo' | 'descripcion' | 'articulo_cnt'>,
  literales: readonly Pick<LiteralInfraccion, 'descripcion'>[],
  consulta: string,
): boolean {
  const q = normalizarTexto(consulta);
  if (!q) return true;
  const campos = [infraccion.codigo, infraccion.codigo.replace('.', ''), infraccion.descripcion, infraccion.articulo_cnt, ...literales.map((l) => l.descripcion)];
  return campos.some((c) => normalizarTexto(c).includes(q));
}
