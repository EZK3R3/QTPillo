import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import type { IDBPDatabase } from 'idb';
import { vi } from 'vitest';

import fixtureValido from '@contratos/examples/ingesta_reporte.v1.valido.json';
import {
  AlmacenColaIdb,
  AlmacenColaMemoria,
  NOMBRE_BD_COLA,
  VERSION_BD_COLA,
  completarEntrada,
  crearAlmacenCola,
  nombresObjeto,
  nombresObjetoDe,
  prepararEsquemaCola,
  type EntradaCola,
  type EsquemaCola,
} from './almacen-cola';

/** Puerto `AlmacenCola`: memoria (pruebas y modo privado antiguo) e IndexedDB con una base simulada. */

const base = fixtureValido.value as IngestaReporteV1;

function entrada(id: string, creadoEn: string): EntradaCola {
  return {
    reporte_id: id,
    uid: 'uid',
    payload: { ...base, reporte_id: id },
    blobs: [],
    estado: 'pendiente',
    intentos: 0,
    ultimo_codigo: null,
    ultimo_tipo: null,
    ultimo_mensaje: null,
    proximo_intento_en: 0,
    creado_en: creadoEn,
  };
}

/** Base `idb` mínima: un Map detrás de getAll/get/put/delete y un `objectStoreNames` que se puede llenar. */
function bdSimulada(conAlmacen = false) {
  const datos = new Map<string, EntradaCola>();
  const almacenes = new Set<string>(conAlmacen ? ['entradas'] : []);
  const createObjectStore = vi.fn((nombre: string) => {
    almacenes.add(nombre);
  });
  const bd = {
    objectStoreNames: { contains: (nombre: string) => almacenes.has(nombre) },
    createObjectStore,
    getAll: vi.fn(async () => [...datos.values()]),
    get: vi.fn(async (_almacen: string, clave: string) => datos.get(clave)),
    put: vi.fn(async (_almacen: string, valor: EntradaCola) => {
      datos.set(valor.reporte_id, valor);
      return valor.reporte_id;
    }),
    delete: vi.fn(async (_almacen: string, clave: string) => {
      datos.delete(clave);
    }),
  };
  return { bd: bd as unknown as IDBPDatabase<EsquemaCola>, mocks: bd, datos, almacenes };
}

describe('AlmacenColaMemoria', () => {
  it('lista por antigüedad, obtiene, sobrescribe y borra', async () => {
    const almacen = new AlmacenColaMemoria();
    await almacen.guardar(entrada('b', '2026-09-15T10:00:00Z'));
    await almacen.guardar(entrada('a', '2026-09-15T09:00:00Z'));
    expect((await almacen.listar()).map((e) => e.reporte_id)).toEqual(['a', 'b']);
    expect((await almacen.obtener('a'))?.creado_en).toBe('2026-09-15T09:00:00Z');
    await almacen.guardar({ ...entrada('a', '2026-09-15T09:00:00Z'), intentos: 3 });
    expect((await almacen.obtener('a'))?.intentos).toBe(3);
    expect(await almacen.listar()).toHaveLength(2);
    await almacen.borrar('a');
    expect(await almacen.obtener('a')).toBeUndefined();
    expect(await almacen.listar()).toHaveLength(1);
  });
});

describe('AlmacenColaIdb', () => {
  it('abre la base una sola vez y delega en el almacén `entradas`; lista por antigüedad', async () => {
    const { bd, mocks } = bdSimulada(true);
    const abrir = vi.fn(async () => bd);
    const almacen = new AlmacenColaIdb(abrir);

    await almacen.guardar(entrada('b', '2026-09-15T10:00:00Z'));
    await almacen.guardar(entrada('a', '2026-09-15T09:00:00Z'));
    expect(abrir).toHaveBeenCalledTimes(1);
    expect(mocks.put).toHaveBeenCalledWith('entradas', expect.objectContaining({ reporte_id: 'b' }));
    expect((await almacen.listar()).map((e) => e.reporte_id)).toEqual(['a', 'b']);
    expect(mocks.getAll).toHaveBeenCalledWith('entradas');
    expect((await almacen.obtener('a'))?.reporte_id).toBe('a');
    expect(mocks.get).toHaveBeenCalledWith('entradas', 'a');
    await almacen.borrar('a');
    expect(mocks.delete).toHaveBeenCalledWith('entradas', 'a');
    expect(await almacen.obtener('a')).toBeUndefined();
    expect(abrir).toHaveBeenCalledTimes(1);
  });

  it('prepararEsquemaCola crea `entradas` con clave reporte_id solo si no existe', () => {
    const nueva = bdSimulada(false);
    prepararEsquemaCola(nueva.bd);
    expect(nueva.mocks.createObjectStore).toHaveBeenCalledWith('entradas', { keyPath: 'reporte_id' });
    expect(nueva.almacenes.has('entradas')).toBe(true);

    const existente = bdSimulada(true);
    prepararEsquemaCola(existente.bd);
    expect(existente.mocks.createObjectStore).not.toHaveBeenCalled();
  });

  it('la base se llama qtpillo-cola, versión 1', () => {
    expect(NOMBRE_BD_COLA).toBe('qtpillo-cola');
    expect(VERSION_BD_COLA).toBe(1);
  });
});

/** DA-20 — nombre estable por foto: fijado al encolar; una entrada anterior al campo lo deriva de `ruta_storage`. */
describe('nombres de objeto de la entrada', () => {
  const NOMBRES = ['7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f.jpg', '8d2f3e4a-5b6c-4d7e-9f0a-1b2c3d4e5f60.webp'];

  it('nombresObjetoDe toma el último segmento de cada ruta en el orden del arreglo', () => {
    expect(nombresObjetoDe(base)).toEqual(NOMBRES);
    expect(nombresObjetoDe({ evidencias: [] })).toEqual([]);
  });

  it('nombresObjeto respeta los guardados si cuadran con las evidencias y si no los deriva', () => {
    const e = entrada('a', '2026-09-15T09:00:00Z');
    expect(nombresObjeto(e)).toEqual(NOMBRES);
    const guardados = ['11111111-2222-4333-8444-555555555555.jpg', NOMBRES[1] ?? ''];
    expect(nombresObjeto({ ...e, nombres_objeto: guardados })).toEqual(guardados);
    expect(nombresObjeto({ ...e, nombres_objeto: ['solo-uno.jpg'] })).toEqual(NOMBRES);
  });

  it('completarEntrada añade nombres_objeto solo cuando falta; los almacenes lo aplican al leer', async () => {
    const sinNombres = entrada('a', '2026-09-15T09:00:00Z');
    expect(sinNombres.nombres_objeto).toBeUndefined();
    expect(completarEntrada(sinNombres).nombres_objeto).toEqual(NOMBRES);
    const conNombres = { ...sinNombres, nombres_objeto: ['x.jpg', 'y.webp'] };
    expect(completarEntrada(conNombres)).toBe(conNombres);

    const memoria = new AlmacenColaMemoria();
    await memoria.guardar(sinNombres);
    expect((await memoria.obtener('a'))?.nombres_objeto).toEqual(NOMBRES);
    expect((await memoria.listar())[0]?.nombres_objeto).toEqual(NOMBRES);

    const { bd } = bdSimulada(true);
    const idb = new AlmacenColaIdb(async () => bd);
    await idb.guardar(sinNombres);
    expect((await idb.obtener('a'))?.nombres_objeto).toEqual(NOMBRES);
    expect((await idb.listar())[0]?.nombres_objeto).toEqual(NOMBRES);
    expect(await idb.obtener('no-existe')).toBeUndefined();
  });
});

describe('crearAlmacenCola', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  afterEach(() => {
    if (descriptor) Object.defineProperty(globalThis, 'indexedDB', descriptor);
    else delete (globalThis as unknown as Record<string, unknown>)['indexedDB'];
  });

  it('sin IndexedDB (jsdom, modo privado antiguo) usa memoria; con IndexedDB usa idb', () => {
    expect(typeof indexedDB).toBe('undefined');
    expect(crearAlmacenCola()).toBeInstanceOf(AlmacenColaMemoria);
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: {} });
    expect(crearAlmacenCola()).toBeInstanceOf(AlmacenColaIdb);
  });
});
