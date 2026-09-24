import { validarContraEsquema, type ErrorEsquema, type NombreEsquema } from '../../../compartido/contratos/validador-esquema';

/** Las diez claves del CHECK `configuraciones_clave_dominio`, en el orden de la pantalla. */
export const CLAVES_CONFIGURACION = [
  'pipeline',
  'pesos_senales',
  'umbrales_senales',
  'umbrales_score',
  'limites_captura',
  'limites_ingesta',
  'mapa_calor',
  'metas_reto',
  'dataset_limites',
  'integracion_demo',
] as const;

export type ClaveConfiguracion = (typeof CLAVES_CONFIGURACION)[number];

export const ESQUEMA_POR_CLAVE: Readonly<Record<ClaveConfiguracion, NombreEsquema>> = {
  pipeline: 'pipeline.v1',
  pesos_senales: 'pesos_senales.v2',
  umbrales_senales: 'umbrales_senales.v1',
  umbrales_score: 'umbrales_score.v1',
  limites_captura: 'limites_captura.v1',
  limites_ingesta: 'limites_ingesta.v1',
  mapa_calor: 'mapa_calor.v1',
  metas_reto: 'metas_reto.v1',
  dataset_limites: 'dataset_limites.v1',
  integracion_demo: 'integracion_demo.v1',
};

export const ETIQUETA_CLAVE: Readonly<Record<ClaveConfiguracion, string>> = {
  pipeline: 'Pipeline del motor',
  pesos_senales: 'Pesos de las señales',
  umbrales_senales: 'Umbrales de las señales',
  umbrales_score: 'Umbrales y bandas del score',
  limites_captura: 'Límites de captura',
  limites_ingesta: 'Límites de ingesta',
  mapa_calor: 'Mapa de calor (k mínimo)',
  metas_reto: 'Metas del reto',
  dataset_limites: 'Límite por muestra del corpus',
  integracion_demo: 'Modo demo de la consola de integración',
};

/** Claves que un perfil de ejecución referencia: rigen al publicar un perfil, no al publicarse. */
export const CLAVES_DEL_PERFIL: readonly ClaveConfiguracion[] = ['pipeline', 'pesos_senales', 'umbrales_senales', 'umbrales_score'];

/** Piso que aplica la base al k del mapa de calor: `greatest(5, k_minimo)`. */
export const PISO_K_MINIMO = 5;

export function esClaveConfiguracion(valor: unknown): valor is ClaveConfiguracion {
  return typeof valor === 'string' && (CLAVES_CONFIGURACION as readonly string[]).includes(valor);
}

/** Qué pasa al publicar: al instante, o cuando un perfil que la referencie se publique. */
export function avisoPublicacion(clave: ClaveConfiguracion): string {
  return CLAVES_DEL_PERFIL.includes(clave)
    ? 'Publicar crea la versión siguiente, pero el motor solo la usa cuando un perfil de ejecución la referencie y se publique. Las corridas en curso no cambian.'
    : 'Publicar crea la versión siguiente y rige al instante para todas las corridas y pantallas que leen esta clave.';
}

export type ResultadoJson =
  | { readonly ok: true; readonly valor: Record<string, unknown> }
  | { readonly ok: false; readonly codigo: 'ADM-JSON'; readonly mensaje: string };

/** El editor solo admite un objeto JSON: la base exige `jsonb_typeof = 'object'`. */
export function parsearJson(texto: string): ResultadoJson {
  let valor: unknown;
  try {
    valor = JSON.parse(texto);
  } catch (e) {
    const detalle = e instanceof Error ? e.message : '';
    return { ok: false, codigo: 'ADM-JSON', mensaje: detalle ? `El texto no es JSON válido: ${detalle}.` : 'El texto no es JSON válido.' };
  }
  if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) {
    return { ok: false, codigo: 'ADM-JSON', mensaje: 'El valor debe ser un objeto JSON ({ … }), no una lista ni un valor suelto.' };
  }
  return { ok: true, valor: valor as Record<string, unknown> };
}

/** Combinaciones familia/métrica/dimensión repetidas en `metas_reto`; JSON Schema no lo expresa. */
export function metasDuplicadas(valor: unknown): string[] {
  const metas = (valor as { metas?: unknown } | null)?.metas;
  if (!Array.isArray(metas)) return [];
  const vistas = new Map<string, number>();
  for (const meta of metas) {
    const m = (meta ?? {}) as Record<string, unknown>;
    const clave = ['familia', 'metrica', 'dimension_tipo', 'dimension_valor'].map((k) => String(m[k] ?? '')).join(' / ');
    vistas.set(clave, (vistas.get(clave) ?? 0) + 1);
  }
  return [...vistas.entries()].filter(([, n]) => n > 1).map(([clave]) => clave);
}

export interface CambioJson {
  /** JSON Pointer del valor que cambia (`/metas/0/objetivo`); `/` es la raíz. */
  readonly ruta: string;
  readonly tipo: 'agregado' | 'eliminado' | 'cambiado';
  readonly antes: unknown;
  readonly despues: unknown;
}

const esObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const escaparPuntero = (segmento: string): string => segmento.replace(/~/g, '~0').replace(/\//g, '~1');
const iguales = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Diferencias determinísticas entre dos valores JSON: claves ordenadas, listas por posición. */
export function diffJson(anterior: unknown, nuevo: unknown, ruta = ''): CambioJson[] {
  if (esObjeto(anterior) && esObjeto(nuevo)) {
    const claves = [...new Set([...Object.keys(anterior), ...Object.keys(nuevo)])].sort();
    return claves.flatMap((clave) => {
      const r = `${ruta}/${escaparPuntero(clave)}`;
      if (!(clave in anterior)) return [{ ruta: r, tipo: 'agregado' as const, antes: undefined, despues: nuevo[clave] }];
      if (!(clave in nuevo)) return [{ ruta: r, tipo: 'eliminado' as const, antes: anterior[clave], despues: undefined }];
      return diffJson(anterior[clave], nuevo[clave], r);
    });
  }
  if (Array.isArray(anterior) && Array.isArray(nuevo)) {
    const n = Math.max(anterior.length, nuevo.length);
    return Array.from({ length: n }, (_, i) => i).flatMap((i) => {
      const r = `${ruta}/${i}`;
      if (i >= anterior.length) return [{ ruta: r, tipo: 'agregado' as const, antes: undefined, despues: nuevo[i] }];
      if (i >= nuevo.length) return [{ ruta: r, tipo: 'eliminado' as const, antes: anterior[i], despues: undefined }];
      return diffJson(anterior[i], nuevo[i], r);
    });
  }
  return iguales(anterior, nuevo) ? [] : [{ ruta: ruta || '/', tipo: 'cambiado', antes: anterior, despues: nuevo }];
}

export function formatearJson(valor: unknown): string {
  return JSON.stringify(valor, null, 2);
}

/** Valor compacto para la tabla del diff; `undefined` (sin valor) se muestra como «—». */
export function formatearValorDiff(valor: unknown): string {
  if (valor === undefined) return '—';
  const texto = JSON.stringify(valor);
  return texto.length > 80 ? `${texto.slice(0, 77)}…` : texto;
}

/** `k_minimo` menor que el piso de la base; devuelve el valor para el aviso, o `null` si no aplica. */
export function kBajoPiso(clave: ClaveConfiguracion, valor: unknown): number | null {
  if (clave !== 'mapa_calor' || !esObjeto(valor)) return null;
  const k = valor['k_minimo'];
  return typeof k === 'number' && Number.isInteger(k) && k < PISO_K_MINIMO ? k : null;
}

/** Contrato de la clave más las reglas que JSON Schema no expresa (metas duplicadas). */
export async function validarConfiguracion(clave: ClaveConfiguracion, valor: unknown): Promise<ErrorEsquema[]> {
  const resultado = await validarContraEsquema(ESQUEMA_POR_CLAVE[clave], valor);
  const errores = [...resultado.errores];
  if (clave === 'metas_reto') {
    for (const repetida of metasDuplicadas(valor)) errores.push({ ruta: '/metas', mensaje: `Meta repetida: ${repetida}` });
  }
  return errores;
}
