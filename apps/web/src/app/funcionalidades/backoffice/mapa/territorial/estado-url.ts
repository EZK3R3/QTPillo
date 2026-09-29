import { MAXIMO_DIAS_RANGO, diasEntre, esFechaIso, rangoPorDefecto } from '../mapa-calor.logica';
import {
  ESTADOS_FILTRO_TERRITORIAL,
  METRICAS,
  METRICA_POR_DEFECTO,
  NIVELES,
  NIVEL_POR_DEFECTO,
  ORIGENES_POR_DEFECTO,
  ORIGENES_TERRITORIALES,
  TIPOS_VEHICULO_FILTRO,
  esCodigoFiltro,
  esIdTerritorio,
  nivelDeId,
  origenesCanonicos,
  type EstadoFiltro,
  type FiltrosTerritoriales,
  type MetricaTerritorial,
  type NivelTerritorial,
  type OrigenTerritorial,
  type TipoVehiculoFiltro,
} from './mapa-territorial.logica';

/**
 * Estado del mapa en la URL (`/backoffice/mapa?…`): todo lo que la persona eligió cabe en los parámetros y se puede
 * compartir o restaurar. Lectura estricta: un parámetro inválido vuelve a su valor por defecto y se avisa (nunca se
 * «adivina»). Escritura mínima: los valores por defecto no se escriben, salvo las fechas, que siempre viajan para que
 * un enlace muestre el mismo periodo otro día.
 */

export type VistaMapa = 'territorios' | 'celdas';
export const VISTAS_MAPA: readonly VistaMapa[] = ['territorios', 'celdas'];
export const VISTA_POR_DEFECTO: VistaMapa = 'territorios';

export const PARAMETROS_URL = ['vista', 'nivel', 'padre', 'metrica', 'desde', 'hasta', 'origenes', 'estados', 'codigos', 'vehiculos', 'sel'] as const;
export type ParametroUrl = (typeof PARAMETROS_URL)[number];

/** Etiqueta en español de cada parámetro para el aviso de valores corregidos. */
export const ETIQUETA_PARAMETRO: Readonly<Record<ParametroUrl, string>> = {
  vista: 'vista',
  nivel: 'nivel',
  padre: 'territorio de la vista',
  metrica: 'métrica',
  desde: 'fechas',
  hasta: 'fechas',
  origenes: 'orígenes',
  estados: 'estados',
  codigos: 'códigos',
  vehiculos: 'tipos de vehículo',
  sel: 'territorio seleccionado',
};

export interface EstadoTerritorial extends FiltrosTerritoriales {
  readonly vista: VistaMapa;
  readonly nivel: NivelTerritorial;
  /** Territorio cuyos descendientes forman el alcance; `null` = el nivel completo de la ciudad. */
  readonly padre: string | null;
  readonly metrica: MetricaTerritorial;
  /** Territorio seleccionado (panel de detalle); del nivel visible y dentro del alcance. */
  readonly sel: string | null;
}

export interface LecturaUrl {
  readonly estado: EstadoTerritorial;
  /** Parámetros presentes que no eran válidos y se reemplazaron por su valor por defecto. */
  readonly corregidos: readonly ParametroUrl[];
}

export function estadoPorDefecto(ahora: Date): EstadoTerritorial {
  const rango = rangoPorDefecto(ahora);
  return {
    vista: VISTA_POR_DEFECTO,
    nivel: NIVEL_POR_DEFECTO,
    padre: null,
    metrica: METRICA_POR_DEFECTO,
    desde: rango.desde,
    hasta: rango.hasta,
    origenes: ORIGENES_POR_DEFECTO,
    estados: [],
    codigos: [],
    vehiculos: [],
    sel: null,
  };
}

export function esVistaMapa(valor: unknown): valor is VistaMapa {
  return typeof valor === 'string' && (VISTAS_MAPA as readonly string[]).includes(valor);
}

/** Vista de `?vista=`; ausente o desconocida, Territorios. */
export function vistaDeUrl(valor: string | null): VistaMapa {
  return esVistaMapa(valor) ? valor : VISTA_POR_DEFECTO;
}

/** Lista separada por comas, sin vacíos ni repetidos, con todos los elementos permitidos; `null` si alguno no lo es. */
function lista<T extends string>(texto: string, permitido: (valor: string) => valor is T): T[] | null {
  const partes = texto.split(',').map((p) => p.trim());
  if (partes.some((p) => p === '') || new Set(partes).size !== partes.length || !partes.every(permitido)) return null;
  return partes;
}

const esOrigen = (v: string): v is OrigenTerritorial => (ORIGENES_TERRITORIALES as readonly string[]).includes(v);
const esEstado = (v: string): v is EstadoFiltro => (ESTADOS_FILTRO_TERRITORIAL as readonly string[]).includes(v);
const esVehiculo = (v: string): v is TipoVehiculoFiltro => (TIPOS_VEHICULO_FILTRO as readonly string[]).includes(v);
const esCodigo = (v: string): v is string => esCodigoFiltro(v);

/** El padre es de un nivel menor que el visible (un municipio para barrios también vale: son los de toda la ciudad). */
export function padreValido(padre: string, nivel: NivelTerritorial): boolean {
  return esIdTerritorio(padre) && nivelDeId(padre) < nivel;
}

/** La selección es del nivel visible y, si hay padre, desciende de él. */
export function seleccionValida(sel: string, nivel: NivelTerritorial, padre: string | null): boolean {
  return esIdTerritorio(sel) && nivelDeId(sel) === nivel && (padre === null || sel.startsWith(`${padre}-`));
}

/**
 * Lee el estado de los parámetros (`leer` = `ParamMap.get`). Cada parámetro presente e inválido vuelve a su valor
 * por defecto y queda en `corregidos`; un padre o una selección que dejan de encajar con el nivel también.
 */
export function leerEstadoUrl(leer: (nombre: ParametroUrl) => string | null, ahora: Date): LecturaUrl {
  const base = estadoPorDefecto(ahora);
  const corregidos = new Set<ParametroUrl>();
  const valor = <T>(nombre: ParametroUrl, porDefecto: T, convertir: (texto: string) => T | null): T => {
    const texto = leer(nombre);
    if (texto === null) return porDefecto;
    const convertido = convertir(texto);
    if (convertido === null) {
      corregidos.add(nombre);
      return porDefecto;
    }
    return convertido;
  };

  const vista = valor('vista', base.vista, (t) => (esVistaMapa(t) ? t : null));
  const nivel = valor('nivel', base.nivel, (t) => NIVELES.find((n) => String(n) === t) ?? null);
  const padre = valor<string | null>('padre', null, (t) => (padreValido(t, nivel) ? t : null));
  const metrica = valor('metrica', base.metrica, (t) => METRICAS.find((m) => m === t) ?? null);

  let desde = base.desde;
  let hasta = base.hasta;
  const textoDesde = leer('desde');
  const textoHasta = leer('hasta');
  if (textoDesde !== null || textoHasta !== null) {
    const candidatoDesde = textoDesde ?? base.desde;
    const candidatoHasta = textoHasta ?? base.hasta;
    const dias = esFechaIso(candidatoDesde) && esFechaIso(candidatoHasta) ? diasEntre(candidatoDesde, candidatoHasta) : -1;
    if (dias >= 0 && dias <= MAXIMO_DIAS_RANGO) {
      desde = candidatoDesde;
      hasta = candidatoHasta;
    } else {
      corregidos.add(textoDesde !== null ? 'desde' : 'hasta');
    }
  }

  const origenes = valor<readonly OrigenTerritorial[]>('origenes', base.origenes, (t) => {
    const leidos = lista(t, esOrigen);
    return leidos ? origenesCanonicos(leidos) : null;
  });
  const estados = valor<readonly EstadoFiltro[]>('estados', [], (t) => lista(t, esEstado));
  const codigos = valor<readonly string[]>('codigos', [], (t) => lista(t, esCodigo));
  const vehiculos = valor<readonly TipoVehiculoFiltro[]>('vehiculos', [], (t) => lista(t, esVehiculo));
  const sel = valor<string | null>('sel', null, (t) => (seleccionValida(t, nivel, padre) ? t : null));

  return {
    estado: { vista, nivel, padre, metrica, desde, hasta, origenes, estados, codigos, vehiculos, sel },
    corregidos: PARAMETROS_URL.filter((p) => corregidos.has(p)),
  };
}

/**
 * Parámetros para `router.navigate([], { queryParams, queryParamsHandling: 'merge' })`: `null` borra el parámetro. Lo
 * que vale el defecto no se escribe; las fechas siempre (con la vista de territorios).
 */
export function escribirEstadoUrl(estado: EstadoTerritorial): Record<ParametroUrl, string | null> {
  const unir = (valores: readonly string[]) => (valores.length ? valores.join(',') : null);
  const origenes = origenesCanonicos(estado.origenes);
  const soloReales = origenes.length === 1 && origenes[0] === 'real';
  return {
    vista: estado.vista === VISTA_POR_DEFECTO ? null : estado.vista,
    nivel: estado.nivel === NIVEL_POR_DEFECTO ? null : String(estado.nivel),
    padre: estado.padre,
    metrica: estado.metrica === METRICA_POR_DEFECTO ? null : estado.metrica,
    desde: estado.desde,
    hasta: estado.hasta,
    origenes: soloReales ? null : unir(origenes),
    estados: unir(estado.estados),
    codigos: unir(estado.codigos),
    vehiculos: unir(estado.vehiculos),
    sel: estado.sel,
  };
}

/** «Algunos parámetros de la dirección no eran válidos: se usan los valores por defecto de orígenes y nivel.» */
export function textoCorregidos(corregidos: readonly ParametroUrl[]): string | null {
  if (!corregidos.length) return null;
  const nombres = [...new Set(corregidos.map((p) => ETIQUETA_PARAMETRO[p]))];
  const listaTexto = nombres.length === 1 ? nombres[0] : `${nombres.slice(0, -1).join(', ')} y ${nombres.at(-1)}`;
  const solo = corregidos.includes('origenes') ? ' Orígenes: solo los reales.' : '';
  return `Algunos parámetros de la dirección no eran válidos: se usan los valores por defecto de ${listaTexto}.${solo}`;
}

/** Los filtros que cambian la consulta de agregados (no la métrica ni la selección). */
export function claveAgregados(estado: EstadoTerritorial): string {
  return JSON.stringify([
    estado.nivel,
    estado.padre,
    estado.desde,
    estado.hasta,
    origenesCanonicos(estado.origenes),
    estado.estados,
    estado.codigos,
    estado.vehiculos,
  ]);
}

/** Los filtros que cambian la consulta del detalle del territorio seleccionado. */
export function claveDetalle(estado: EstadoTerritorial): string | null {
  return estado.sel ? JSON.stringify([estado.sel, estado.desde, estado.hasta, origenesCanonicos(estado.origenes), estado.estados, estado.codigos, estado.vehiculos]) : null;
}

/**
 * Aplica un cambio y deja el estado coherente: cambiar de nivel o de padre quita el padre que ya no encaja y la
 * selección que queda fuera del alcance; los orígenes quedan en orden canónico y nunca vacíos.
 */
export function aplicarCambio(estado: EstadoTerritorial, cambio: Partial<EstadoTerritorial>): EstadoTerritorial {
  const siguiente = { ...estado, ...cambio };
  const padre = siguiente.padre && padreValido(siguiente.padre, siguiente.nivel) ? siguiente.padre : null;
  const sel = siguiente.sel && seleccionValida(siguiente.sel, siguiente.nivel, padre) ? siguiente.sel : null;
  const origenes = origenesCanonicos(siguiente.origenes);
  return { ...siguiente, padre, sel, origenes: origenes.length ? origenes : estado.origenes };
}
