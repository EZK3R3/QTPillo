import {
  cargarEsquemaConDependencias,
  validarContraEsquema,
  type ErrorEsquema,
  type NombreEsquema,
} from '../../../compartido/contratos/validador-esquema';

/** Las once claves del CHECK `configuraciones_clave_dominio`, en el orden de la pantalla. */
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
  'neurocnt_casos_referencia',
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
  neurocnt_casos_referencia: 'neurocnt_casos_referencia.v1',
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
  neurocnt_casos_referencia: 'Casos de referencia de la evaluación normativa',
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

/* --------------------------------------------------------------------------------------------- *
 * Ayuda de restricciones: los límites que la web ya valida, compilados en filas legibles para la
 * tabla de la pantalla. Se derivan del JSON Schema vigente en `packages/contracts/schemas` (fuente
 * única, DA-26): si un contrato cambia, la ayuda cambia con él. El compilador es puro: no muta los
 * schemas, no llama a la red y no evalúa texto.
 * --------------------------------------------------------------------------------------------- */

/** Schema JSON mínimo que el compilador de ayuda reconoce; el cargador entrega el JSON Schema completo. */
export type SchemaAyuda = Record<string, unknown>;

/** Una restricción del contrato ya legible para la tabla de ayuda. */
export interface FilaAyudaRestriccion {
  /** Ruta legible del campo (`metas[].objetivo`, `compuertas.*`); `(raíz)` para el objeto completo. */
  readonly campo: string;
  readonly clave: ClaveConfiguracion;
  /** Restricción con sus literales (`Mínimo 1`, `Solo acepta: a, b`). */
  readonly regla: string;
  /** Qué significa para quien edita el JSON. */
  readonly significado: string;
  /** Condición que la acota (`Cuando metrica no es p50_ms ni p95_ms`), o `null` si rige siempre. */
  readonly condicion: string | null;
}

/**
 * Instantánea autocontenida de la ayuda de una sola clave, lista para el diálogo contextual. El
 * contenedor captura la clave al iniciar la apertura y pasa este objeto como `DIALOG_DATA`: un cambio
 * de selector durante la carga no redirige el diálogo ni consulta signals de fondo.
 */
export interface AyudaConfiguracion {
  readonly clave: ClaveConfiguracion;
  /** Etiqueta legible de la clave (`ETIQUETA_CLAVE`); el título del diálogo la usa como contexto. */
  readonly etiqueta: string;
  /** Descripción raíz del schema principal, recortada; `null` si falta o está vacía. */
  readonly descripcion: string | null;
  /** Restricciones del contrato y reglas de negocio de la clave, en el orden de `compilarRestriccionesAyuda`. */
  readonly filas: readonly FilaAyudaRestriccion[];
}

/**
 * Reglas de negocio que JSON Schema no puede expresar y que la base sí comprueba (triggers de sumas
 * y de metas repetidas). Se muestran una sola vez, después de las filas derivadas de su clave, para
 * no duplicar la fuente: si la regla cambia, cambia aquí y en su spec.
 */
export const REGLAS_ADICIONALES_AYUDA: readonly FilaAyudaRestriccion[] = [
  {
    campo: 'familias',
    clave: 'pesos_senales',
    regla: 'La suma de los pesos de las familias debe ser exactamente 1,00',
    significado: 'Los pesos de las familias del ensemble suman exactamente 1,00 (lo comprueba la base al publicar).',
    condicion: null,
  },
  {
    campo: 'familias.*.senales',
    clave: 'pesos_senales',
    regla: 'Las señales de cada familia deben sumar exactamente 1,00',
    significado: 'Dentro de cada familia, los pesos de sus señales suman exactamente 1,00 (lo comprueba la base al publicar).',
    condicion: null,
  },
  {
    campo: 'metas[].familia + metrica + dimension_tipo + dimension_valor',
    clave: 'metas_reto',
    regla: 'La combinación de familia, métrica, dimension_tipo y dimension_valor no se repite',
    significado: 'No puede repetirse la misma combinación de familia, métrica y dimensión (lo comprueba la base al publicar).',
    condicion: null,
  },
];

const TIPO_LEGIBLE: Readonly<Record<string, string>> = {
  string: 'texto',
  integer: 'entero',
  number: 'número',
  boolean: 'booleano',
  object: 'objeto',
  array: 'lista',
  null: 'nulo',
};

function formatearLiteral(valor: unknown): string {
  return typeof valor === 'string' ? valor : JSON.stringify(valor) ?? String(valor);
}

function nombresTipo(tipo: unknown): string {
  const lista = Array.isArray(tipo) ? tipo : [tipo];
  return lista.map((t) => (typeof t === 'string' ? TIPO_LEGIBLE[t] ?? t : String(t))).join(' o ');
}

/** Enumera valores en prosa: `a, b y c` o `a ni b`. */
function enumerar(valores: readonly unknown[], conjuncion: 'y' | 'ni'): string {
  const textos = valores.map(formatearLiteral);
  if (textos.length <= 1) return textos.join('');
  return `${textos.slice(0, -1).join(', ')} ${conjuncion} ${textos[textos.length - 1]}`;
}

/** Predicado de un `if`: `Cuando version es v5`, `Cuando metrica no es p50_ms ni p95_ms`. */
function renderizarPredicado(condicional: SchemaAyuda): string | null {
  const propiedades = condicional['properties'];
  if (!esObjeto(propiedades)) return null;
  const partes: string[] = [];
  for (const [nombre, sub] of Object.entries(propiedades)) {
    if (!esObjeto(sub)) continue;
    if (Object.prototype.hasOwnProperty.call(sub, 'const')) {
      partes.push(`Cuando ${nombre} es ${formatearLiteral(sub['const'])}`);
      continue;
    }
    const enumeracion = sub['enum'];
    if (Array.isArray(enumeracion)) {
      partes.push(`Cuando ${nombre} es ${enumerar(enumeracion, 'y')}`);
      continue;
    }
    const negado = sub['not'];
    if (esObjeto(negado) && Array.isArray(negado['enum'])) {
      partes.push(`Cuando ${nombre} no es ${enumerar(negado['enum'], 'ni')}`);
    }
  }
  return partes.length > 0 ? partes.join(' y ') : null;
}

function combinarCondicion(actual: string | null, siguiente: string | null): string | null {
  if (!actual) return siguiente;
  if (!siguiente) return actual;
  return `${actual} y ${siguiente}`;
}

const unirPropiedad = (ruta: string, nombre: string): string => (ruta ? `${ruta}.${nombre}` : nombre);

function filaAyuda(
  clave: ClaveConfiguracion,
  ruta: string,
  regla: string,
  significado: string,
  condicion: string | null,
): FilaAyudaRestriccion {
  return { campo: ruta || '(raíz)', clave, regla, significado, condicion };
}

/** Emite una fila por cada palabra clave reconocida del nodo; el `description` del nodo manda sobre el texto generado. */
function emitirRestricciones(
  clave: ClaveConfiguracion,
  nodo: SchemaAyuda,
  ruta: string,
  condicion: string | null,
  filas: FilaAyudaRestriccion[],
): void {
  const descripcion = typeof nodo['description'] === 'string' ? nodo['description'].trim() : '';
  const agregar = (regla: string, significado: string): void => {
    filas.push(filaAyuda(clave, ruta, regla, descripcion || significado, condicion));
  };

  const tipo = nodo['type'];
  if (typeof tipo === 'string' || Array.isArray(tipo)) agregar(`Tipo: ${nombresTipo(tipo)}`, `Debe ser de tipo ${nombresTipo(tipo)}.`);

  if (Object.prototype.hasOwnProperty.call(nodo, 'const')) {
    agregar(`Solo acepta ${formatearLiteral(nodo['const'])}`, `Debe ser exactamente ${formatearLiteral(nodo['const'])}.`);
  }
  const enumeracion = nodo['enum'];
  if (Array.isArray(enumeracion)) agregar(`Solo acepta: ${enumeracion.map(formatearLiteral).join(', ')}`, 'Debe ser uno de los valores listados.');

  const minimo = nodo['minimum'];
  if (typeof minimo === 'number') agregar(`Mínimo ${minimo}`, `No puede ser menor que ${minimo}.`);
  const maximo = nodo['maximum'];
  if (typeof maximo === 'number') agregar(`Máximo ${maximo}`, `No puede ser mayor que ${maximo}.`);
  const minimoExclusivo = nodo['exclusiveMinimum'];
  if (typeof minimoExclusivo === 'number') agregar(`Mayor que ${minimoExclusivo}`, `Debe ser mayor que ${minimoExclusivo}.`);
  const maximoExclusivo = nodo['exclusiveMaximum'];
  if (typeof maximoExclusivo === 'number') agregar(`Menor que ${maximoExclusivo}`, `Debe ser menor que ${maximoExclusivo}.`);

  const longitudMinima = nodo['minLength'];
  if (typeof longitudMinima === 'number') agregar(`Longitud mínima ${longitudMinima}`, `Debe tener al menos ${longitudMinima} caracteres.`);
  const longitudMaxima = nodo['maxLength'];
  if (typeof longitudMaxima === 'number') agregar(`Longitud máxima ${longitudMaxima}`, `Debe tener como máximo ${longitudMaxima} caracteres.`);
  const patron = nodo['pattern'];
  if (typeof patron === 'string') agregar(`Patrón ${patron}`, `Debe cumplir el patrón ${patron}.`);

  const itemsMinimos = nodo['minItems'];
  if (typeof itemsMinimos === 'number') agregar(`Mínimo ${itemsMinimos} elementos`, `Debe contener al menos ${itemsMinimos} elementos.`);
  const itemsMaximos = nodo['maxItems'];
  if (typeof itemsMaximos === 'number') agregar(`Máximo ${itemsMaximos} elementos`, `Debe contener como máximo ${itemsMaximos} elementos.`);
  const propiedadesMinimas = nodo['minProperties'];
  if (typeof propiedadesMinimas === 'number') agregar(`Mínimo ${propiedadesMinimas} propiedades`, `Debe declarar al menos ${propiedadesMinimas} propiedades.`);
  const propiedadesMaximas = nodo['maxProperties'];
  if (typeof propiedadesMaximas === 'number') agregar(`Máximo ${propiedadesMaximas} propiedades`, `Debe declarar como máximo ${propiedadesMaximas} propiedades.`);

  if (nodo['uniqueItems'] === true) agregar('Elementos únicos', 'No puede repetir elementos.');
}

interface ContextoAyuda {
  /** Schema que posee los `$defs` locales mientras se recorre. */
  readonly raiz: SchemaAyuda;
  /** Índice por `$id` de los schemas de los que depende la clave. */
  readonly indice: ReadonlyMap<string, SchemaAyuda>;
  readonly condicion: string | null;
}

/** Resuelve un `$ref` local (`#/$defs/...`) o relativo a una dependencia indexada por `$id`. */
function resolverReferencia(
  ref: string,
  raiz: SchemaAyuda,
  indice: ReadonlyMap<string, SchemaAyuda>,
): { readonly destino: SchemaAyuda; readonly raiz: SchemaAyuda } | null {
  if (ref.startsWith('#/')) {
    let actual: unknown = raiz;
    for (const segmento of ref.slice(2).split('/')) {
      const nombre = segmento.replace(/~1/g, '/').replace(/~0/g, '~');
      if (!esObjeto(actual)) return null;
      actual = actual[nombre];
    }
    return esObjeto(actual) ? { destino: actual, raiz } : null;
  }
  const destino = indice.get(ref) ?? indice.get(ref.slice(ref.lastIndexOf('/') + 1));
  return destino ? { destino, raiz: destino } : null;
}

/** Recorre un nodo de schema y emite sus filas; las condiciones y alternativas se propagan a los hijos. */
function compilarNodo(
  clave: ClaveConfiguracion,
  nodo: SchemaAyuda,
  ruta: string,
  contexto: ContextoAyuda,
  filas: FilaAyudaRestriccion[],
): void {
  const ref = nodo['$ref'];
  if (typeof ref === 'string') {
    const resuelto = resolverReferencia(ref, contexto.raiz, contexto.indice);
    if (!resuelto) {
      filas.push(filaAyuda(clave, ruta, `Referencia ${ref}`, `Restricciones definidas en ${ref}.`, contexto.condicion));
      return;
    }
    compilarNodo(clave, resuelto.destino, ruta, { ...contexto, raiz: resuelto.raiz }, filas);
    return;
  }

  emitirRestricciones(clave, nodo, ruta, contexto.condicion, filas);

  const alternativas = nodo['oneOf'];
  if (Array.isArray(alternativas) && alternativas.length > 0) {
    filas.push(
      filaAyuda(clave, ruta, `Una de ${alternativas.length} alternativas`, `Debe cumplir una de las ${alternativas.length} alternativas.`, contexto.condicion),
    );
    alternativas.forEach((rama, indice) => {
      if (!esObjeto(rama)) return;
      const condicion = combinarCondicion(contexto.condicion, `Alternativa ${indice + 1} de ${alternativas.length}`);
      compilarNodo(clave, rama, ruta, { ...contexto, condicion }, filas);
    });
  }

  const condicionales = nodo['allOf'];
  if (Array.isArray(condicionales)) {
    for (const entrada of condicionales) {
      if (!esObjeto(entrada)) continue;
      const si = entrada['if'];
      const entonces = entrada['then'];
      if (!esObjeto(si) || !esObjeto(entonces)) continue;
      compilarNodo(clave, entonces, ruta, { ...contexto, condicion: combinarCondicion(contexto.condicion, renderizarPredicado(si)) }, filas);
    }
  }

  const requeridas = nodo['required'];
  if (Array.isArray(requeridas)) {
    for (const nombre of requeridas) {
      if (typeof nombre !== 'string') continue;
      filas.push(filaAyuda(clave, unirPropiedad(ruta, nombre), 'Obligatorio', 'Debe estar presente.', contexto.condicion));
    }
  }

  if (nodo['additionalProperties'] === false) {
    filas.push(filaAyuda(clave, ruta, 'No admite propiedades adicionales', 'Solo se permiten las propiedades declaradas.', contexto.condicion));
  }

  const nombres = nodo['propertyNames'];
  if (esObjeto(nombres)) emitirRestricciones(clave, nombres, `${ruta}[nombre]`, contexto.condicion, filas);

  const propiedades = nodo['properties'];
  if (esObjeto(propiedades)) {
    for (const [nombre, sub] of Object.entries(propiedades)) {
      if (!esObjeto(sub)) continue;
      compilarNodo(clave, sub, unirPropiedad(ruta, nombre), contexto, filas);
    }
  }

  const items = nodo['items'];
  if (esObjeto(items)) compilarNodo(clave, items, `${ruta}[]`, contexto, filas);

  const adicionales = nodo['additionalProperties'];
  if (esObjeto(adicionales)) compilarNodo(clave, adicionales, `${ruta}.*`, contexto, filas);
}

function compararFilas(a: FilaAyudaRestriccion, b: FilaAyudaRestriccion): number {
  if (a.campo !== b.campo) return a.campo < b.campo ? -1 : 1;
  if (a.regla !== b.regla) return a.regla < b.regla ? -1 : 1;
  const condicionA = a.condicion ?? '';
  const condicionB = b.condicion ?? '';
  return condicionA < condicionB ? -1 : condicionA > condicionB ? 1 : 0;
}

/** Compila las restricciones de una clave: filas del schema (ordenadas por campo y regla), sin reglas adicionales. */
export function compilarRestriccionesAyuda(
  clave: ClaveConfiguracion,
  schema: SchemaAyuda,
  indiceRefs: ReadonlyMap<string, SchemaAyuda>,
): FilaAyudaRestriccion[] {
  const filas: FilaAyudaRestriccion[] = [];
  compilarNodo(clave, schema, '', { raiz: schema, indice: indiceRefs, condicion: null }, filas);
  return filas.sort(compararFilas);
}

/** Índice de schemas por `$id` completo y por su último segmento (para `$ref` relativos por archivo). */
function indexarEsquemas(esquemas: readonly SchemaAyuda[]): Map<string, SchemaAyuda> {
  const indice = new Map<string, SchemaAyuda>();
  for (const esquema of esquemas) {
    const id = esquema['$id'];
    if (typeof id !== 'string') continue;
    indice.set(id, esquema);
    const base = id.slice(id.lastIndexOf('/') + 1);
    if (base) indice.set(base, esquema);
  }
  return indice;
}

/**
 * Carga y compila la ayuda de una sola clave: su schema principal, sus dependencias directas y sus
 * reglas de negocio externas (`REGLAS_ADICIONALES_AYUDA`), añadidas al final en el orden declarado.
 * Reutiliza el mismo cargador crudo del validador, no muta los schemas y no carga claves ajenas.
 * La descripción raíz se toma solo de `principal.description` (recortada); cualquier otra cosa es `null`.
 */
export async function cargarAyudaConfiguracion(clave: ClaveConfiguracion): Promise<AyudaConfiguracion> {
  const { principal, dependencias } = await cargarEsquemaConDependencias(ESQUEMA_POR_CLAVE[clave]);
  const schemaPrincipal = principal as unknown as SchemaAyuda;
  const indice = indexarEsquemas([schemaPrincipal, ...(dependencias as readonly unknown[] as SchemaAyuda[])]);
  const filas: FilaAyudaRestriccion[] = [...compilarRestriccionesAyuda(clave, schemaPrincipal, indice)];
  for (const adicional of REGLAS_ADICIONALES_AYUDA) {
    if (adicional.clave === clave) filas.push(adicional);
  }
  const bruta = schemaPrincipal['description'];
  const descripcion = typeof bruta === 'string' && bruta.trim() !== '' ? bruta.trim() : null;
  return { clave, etiqueta: ETIQUETA_CLAVE[clave], descripcion, filas };
}
