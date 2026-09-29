import type { Page } from '@playwright/test';
import type { DetalleTerritorialV1 } from '@contratos/generated/ts/detalle_territorial.v1';
import type { Cifra, MapaTerritorialV1 } from '@contratos/generated/ts/mapa_territorial.v1';
import type { Feature, TerritoriosGeojsonV1 } from '@contratos/generated/ts/territorios_geojson.v1';

import {
  DETALLE_SUPRIMIDO,
  GEOJSON_BARRIOS_C14,
  GEOJSON_COMUNAS,
  GEOJSON_MUNICIPIOS,
  MAPA_BARRIOS_C14,
  detalleComuna1,
  mapaComunas,
  mapaMunicipios,
  mapaMunicipiosRaizOculta,
} from '../../src/app/funcionalidades/backoffice/mapa/territorial/mapa-territorial.fixtures';
import type { OrigenTerritorial } from '../../src/app/funcionalidades/backoffice/mapa/territorial/mapa-territorial.logica';
import { CIUDAD_SINTETICA, INFRACCIONES_SINTETICAS, LIMITE_CON_CRS, claveSesion, registrarNoPrevistas, sesionSintetica } from './mapa-calor';

export { CIUDAD_SINTETICA, GEOJSON_COMUNAS, claveSesion, sesionSintetica };

/**
 * Fixtures e2e del mapa territorial (`/backoffice/mapa`, pestaña «Territorios»): la sesión sintética del validador de
 * `mapa-calor.ts` y PostgREST interceptado con los datos SINTÉTICOS de `mapa-territorial.fixtures.ts` (los mismos que
 * usan los specs de Vitest). Las respuestas se arman para los argumentos de cada llamada: el nivel y el padre pedidos,
 * el periodo, los orígenes (siempre coherentes con `por_origen`) y el eco de los filtros; los barrios de ejemplo (comuna
 * 14) se reasignan a la comuna pedida. Registra cada llamada a las tres RPC para que el spec compruebe argumentos.
 */

export type Args = Record<string, unknown>;

export interface RegistroTerritorial {
  /** Argumentos de cada POST a `rpc/territorios_geojson`, en orden. */
  readonly geojson: Args[];
  /** Argumentos de cada POST a `rpc/mapa_territorial_reportes`, en orden. */
  readonly mapa: Args[];
  /** Argumentos de cada POST a `rpc/detalle_territorial_reportes`, en orden. */
  readonly detalle: Args[];
  readonly escrituras: string[];
  readonly authRed: string[];
  readonly sinFixture: string[];
  /** Peticiones a `*.supabase.co` que ninguna ruta concreta atiende: se abortan y el spec exige que no haya. */
  readonly noPrevistas: string[];
  /** Hosts distintos de localhost a los que la página intentó llegar. */
  readonly hostsExternos: Set<string>;
}

/** Respuesta propia de una RPC para un escenario: el cuerpo (con estado 200) o un error de PostgREST. */
export type RespuestaRpc = unknown | { readonly error: { readonly status: number; readonly cuerpo: unknown } };

/** Datos para responder al detalle: las geometrías servidas y la última respuesta de agregados. */
export interface ContextoDetalle {
  readonly propiedades: ReadonlyMap<string, Feature['properties']>;
  readonly ultimoMapa: MapaTerritorialV1 | null;
}

export interface EscenarioTerritorial {
  /** Sustituye la respuesta de `mapa_territorial_reportes` (por defecto, `agregadosSinteticos`). */
  readonly mapa?: (args: Args) => RespuestaRpc;
  /**
   * Sustituye la respuesta de `detalle_territorial_reportes` (por defecto, `detalleSintetico`); puede devolver una
   * promesa para retener la respuesta hasta que el spec la libere.
   */
  readonly detalle?: (args: Args, contexto: ContextoDetalle) => RespuestaRpc | Promise<RespuestaRpc>;
}

const OCULTA: Cifra = { n: null, suprimido: true };
const publicada = (n: number): Cifra => ({ n, suprimido: false });
const PADRE_EJEMPLO = 'M05001-C14';

export const origenesDe = (args: Args): OrigenTerritorial[] => ((args['p_origenes'] as OrigenTerritorial[] | undefined) ?? ['real']);

/** Reparte una cifra entre los orígenes marcados respetando k = 5 (0 o al menos 5); oculta, todos ocultos. */
export function repartir(total: Cifra, origenes: readonly OrigenTerritorial[]): MapaTerritorialV1['meta']['por_origen'] {
  const reparto: MapaTerritorialV1['meta']['por_origen'] = { real: null, simulado: null, sin_origen: null };
  if (total.suprimido) {
    for (const o of origenes) reparto[o] = OCULTA;
    return reparto;
  }
  const resto = origenes.length - 1;
  const alcanza = total.n >= 5 * (resto + 1);
  origenes.forEach((o, i) => (reparto[o] = publicada(i === 0 ? (alcanza ? total.n - 5 * resto : total.n) : alcanza ? 5 : 0)));
  return reparto;
}

/** `YYYY-MM-DD` ± días, en UTC. */
function mover(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

type Filtros = MapaTerritorialV1['meta']['filtros'];

/** Eco de los filtros de la petición (lo que la base devuelve en `meta.filtros`). */
function filtrosDe(args: Args): Filtros {
  return {
    estados: (args['p_estados'] as Filtros['estados'] | undefined) ?? null,
    codigos: (args['p_codigos'] as Filtros['codigos'] | undefined) ?? null,
    tipos_vehiculo: (args['p_tipos_vehiculo'] as Filtros['tipos_vehiculo'] | undefined) ?? null,
  };
}

/** Periodo, orígenes y eco de filtros de la petición sobre una respuesta de agregados. */
function conPeticion(mapa: MapaTerritorialV1, args: Args, porOrigen?: MapaTerritorialV1['meta']['por_origen']): MapaTerritorialV1 {
  const origenes = origenesDe(args);
  const desde = String(args['p_desde']);
  const hasta = String(args['p_hasta']);
  const dias = Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000) + 1;
  return {
    ...mapa,
    meta: {
      ...mapa.meta,
      desde,
      hasta,
      anterior_desde: mover(desde, -dias),
      anterior_hasta: mover(desde, -1),
      origenes: [...origenes],
      por_origen: porOrigen ?? repartir(mapa.meta.reportes_alcance, origenes),
      filtros: filtrosDe(args),
    },
  };
}

/** Comuna pedida como padre de los barrios (`M05001-Cxx`); `null` si el padre es un municipio o no hay. */
const comunaPadre = (args: Args): string | null => {
  const padre = (args['p_padre_id'] as string | undefined) ?? null;
  return padre?.includes('-C') ? padre : null;
};

/** Los barrios de ejemplo (comuna 14) como hijos de la comuna pedida: ids, padres y alcance. */
function reasignarBarrios<T>(valor: T, comuna: string): T {
  if (comuna === PADRE_EJEMPLO) return valor;
  return JSON.parse(JSON.stringify(valor).replaceAll(`"${PADRE_EJEMPLO}`, `"${comuna}`)) as T;
}

/** GeoJSON sintético del nivel y el padre pedidos. */
export function geojsonSintetico(args: Args): TerritoriosGeojsonV1 {
  const padre = (args['p_padre_id'] as string | undefined) ?? null;
  switch (Number(args['p_nivel'])) {
    case 1:
      return GEOJSON_MUNICIPIOS;
    case 2:
      return { ...GEOJSON_COMUNAS, meta: { ...GEOJSON_COMUNAS.meta, padre_id: padre } };
    default: {
      const comuna = comunaPadre(args);
      if (comuna) return reasignarBarrios(GEOJSON_BARRIOS_C14, comuna);
      return { ...GEOJSON_BARRIOS_C14, meta: { ...GEOJSON_BARRIOS_C14.meta, padre_id: padre } };
    }
  }
}

/** Agregados sintéticos del nivel, el padre, el periodo y los orígenes pedidos. */
export function agregadosSinteticos(args: Args): MapaTerritorialV1 {
  const padre = (args['p_padre_id'] as string | undefined) ?? null;
  const origenes = origenesDe(args);
  switch (Number(args['p_nivel'])) {
    case 1:
      return conPeticion(mapaMunicipios(), args);
    case 2: {
      const comunas = mapaComunas(origenes);
      return conPeticion({ ...comunas, meta: { ...comunas.meta, padre_id: padre, alcance_id: padre ?? 'M05001' } }, args, comunas.meta.por_origen);
    }
    default: {
      const comuna = comunaPadre(args);
      const barrios = comuna
        ? reasignarBarrios(MAPA_BARRIOS_C14, comuna)
        : { ...MAPA_BARRIOS_C14, meta: { ...MAPA_BARRIOS_C14.meta, padre_id: padre, alcance_id: padre ?? 'M05001' } };
      return conPeticion(barrios, args);
    }
  }
}

/**
 * Nivel 1 con la partición raíz protegida: un municipio oculto y, por eso, ocultos el total del alcance (= dentro), su
 * reparto por origen y los reportes filtrados; los de fuera del área siguen publicados (6) pero sin porcentaje.
 */
export function agregadosRaizOculta(args: Args): MapaTerritorialV1 {
  const raiz = mapaMunicipiosRaizOculta(origenesDe(args));
  return conPeticion(raiz, args, raiz.meta.por_origen);
}

/**
 * Detalle sintético del territorio pedido: suprimido si lo está en `ultimoMapa` (la última respuesta de agregados), si
 * no el detalle publicado de la comuna 1 con la identidad del territorio pedido tomada de su feature.
 */
export function detalleSintetico(args: Args, propiedades: ReadonlyMap<string, Feature['properties']>, ultimoMapa: MapaTerritorialV1 | null): DetalleTerritorialV1 {
  const id = String(args['p_territorio_id']);
  const origenes = origenesDe(args);
  const p = propiedades.get(id);
  const territorio = p
    ? { id, nombre: p.nombre, tipo: p.tipo, nivel: p.nivel, padre_id: p.padre_id, area_km2: p.area_km2 }
    : { ...DETALLE_SUPRIMIDO.territorio, id };
  const meta = { desde: String(args['p_desde']), hasta: String(args['p_hasta']), origenes: [...origenes], k_minimo: 5, filtros: filtrosDe(args) };
  const fila = ultimoMapa?.territorios.find((t) => t.id === id);
  if (fila?.suprimido) return { ...DETALLE_SUPRIMIDO, territorio, meta };
  return { ...detalleComuna1(origenes), territorio, meta };
}

/** Respuestas de PostgREST por recurso (lo que devolvería la base con la RLS del validador). */
function respuestasTablas(): Readonly<Record<string, unknown[]>> {
  return {
    perfiles: [{ rol: 'validador' }],
    infracciones: INFRACCIONES_SINTETICAS.map((i) => ({ codigo: i.codigo, descripcion: i.descripcion })),
    // La pestaña «Celdas» (mapa de calor incrustado) lee las ciudades con límite.
    ciudades: [{ codigo_dane: CIUDAD_SINTETICA.codigo_dane, nombre: CIUDAD_SINTETICA.nombre, limite: LIMITE_CON_CRS }],
  };
}

const esError = (r: RespuestaRpc): r is { readonly error: { readonly status: number; readonly cuerpo: unknown } } =>
  typeof r === 'object' && r !== null && 'error' in r && typeof (r as { error: unknown }).error === 'object';

/**
 * Intercepta Auth (se bloquea y se registra), PostgREST (tablas y las tres RPC con los fixtures) y Storage (bloqueado).
 * Registra además todo host externo para que el spec exija que solo se hable con `self` y `*.supabase.co`.
 */
export async function interceptarTerritorial(page: Page, escenario: EscenarioTerritorial = {}): Promise<RegistroTerritorial> {
  const registro: RegistroTerritorial = {
    geojson: [],
    mapa: [],
    detalle: [],
    escrituras: [],
    authRed: [],
    sinFixture: [],
    noPrevistas: [],
    hostsExternos: new Set(),
  };
  const tablas = respuestasTablas();
  const propiedades = new Map<string, Feature['properties']>();
  let ultimoMapa: MapaTerritorialV1 | null = null;

  page.on('request', (peticion) => {
    const url = new URL(peticion.url());
    if (!/^(localhost|127\.0\.0\.1)$/.test(url.hostname)) registro.hostsExternos.add(url.hostname);
  });

  // Primero la ruta comodín: en Playwright gana la última registrada, así que Auth, PostgREST y Storage (abajo) siguen
  // respondiendo con fixtures y aquí solo cae lo que ninguna atiende. Nada llega al proyecto real.
  await registrarNoPrevistas(page, registro.noPrevistas);

  await page.route('**/auth/v1/**', async (route) => {
    registro.authRed.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    await route.abort('blockedbyclient');
  });

  await page.route('**/rest/v1/**', async (route) => {
    const peticion = route.request();
    const recurso = new URL(peticion.url()).pathname.replace(/^.*\/rest\/v1\//, '');
    const metodo = peticion.method();
    const args = (): Args => (peticion.postDataJSON() ?? {}) as Args;
    const responder = async (respuesta: RespuestaRpc) => {
      if (esError(respuesta)) {
        await route.fulfill({ status: respuesta.error.status, contentType: 'application/json; charset=utf-8', body: JSON.stringify(respuesta.error.cuerpo) });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(respuesta) });
    };

    if (metodo === 'POST' && recurso === 'rpc/territorios_geojson') {
      const a = args();
      registro.geojson.push(a);
      const geo = geojsonSintetico(a);
      for (const f of geo.features) propiedades.set(f.id, f.properties);
      await responder(geo);
      return;
    }
    if (metodo === 'POST' && recurso === 'rpc/mapa_territorial_reportes') {
      const a = args();
      registro.mapa.push(a);
      const respuesta = escenario.mapa ? escenario.mapa(a) : agregadosSinteticos(a);
      if (!esError(respuesta)) ultimoMapa = respuesta as MapaTerritorialV1;
      await responder(respuesta);
      return;
    }
    if (metodo === 'POST' && recurso === 'rpc/detalle_territorial_reportes') {
      const a = args();
      registro.detalle.push(a);
      await responder(escenario.detalle ? await escenario.detalle(a, { propiedades, ultimoMapa }) : detalleSintetico(a, propiedades, ultimoMapa));
      return;
    }
    if (metodo !== 'GET' && metodo !== 'HEAD') {
      registro.escrituras.push(`${metodo} ${recurso}`);
      await route.abort('blockedbyclient');
      return;
    }
    const filas = tablas[recurso];
    if (!filas) registro.sinFixture.push(recurso);
    const objeto = (peticion.headers()['accept'] ?? '').includes('vnd.pgrst.object');
    const cuerpo = objeto ? (filas?.[0] ?? null) : (filas ?? []);
    await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(cuerpo) });
  });

  await page.route('**/storage/v1/**', async (route) => {
    registro.escrituras.push(`${route.request().method()} storage`);
    await route.abort('blockedbyclient');
  });

  return registro;
}
